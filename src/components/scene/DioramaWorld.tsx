import { useEffect, useLayoutEffect, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { GEO_POLYGONS } from '../../data/geoPolygons';
import { inferRegionFromCoords } from '../../data/presets';
import {
  DECORATIVE_CORRIDORS,
  ROAD_RAIL_SHIELDS,
  ROUTE_NODES,
  buildRealRouteWaypoints,
  type CorridorKind,
  type RouteNodeId,
} from '../../data/realRoutes';
import { translate, type TranslationKey } from '../../i18n/translations';
import type { Locale, RegionId, TimeOfDay } from '../../types/trip';
import type { WeatherCondition } from '../../utils/weather';
import {
  GEO_ORIGIN_LAT,
  GEO_ORIGIN_LNG,
  GEO_SCALE,
  LAND_BASE_Y,
  getTerrainElevationAt,
  latLonToScene,
  latLonToXZ,
  mercatorY,
} from '../../utils/geo';
import {
  ASO_CRATER,
  LANDMARK_SITES,
  SOLID_MATERIAL,
  ball,
  box,
  buildModel,
  clay,
  curvedRoof,
  cylinder,
  disc,
  groundHeight,
  lampMaterial,
  palmTree,
  pineTree,
  pitchedRoof,
  rod,
  roundTree,
  sakuraTree,
  seededRandom,
  snowyPine,
  tint,
  type Part,
} from './Landmarks';

export type RoadLayerVisibility = Record<CorridorKind, boolean>;

export const DEFAULT_ROAD_LAYERS: RoadLayerVisibility = {
  highway: true,
  national: true,
  rail: true,
  local_rail: true,
};

export interface DioramaWorldProps {
  timeOfDay: TimeOfDay;
  /** Weather that tints the sea, rivers, roads and storm lighting. */
  activeWeather?: WeatherCondition | null;
  /** Language of the region names on the map. */
  locale: Locale;
  /** Names of countries, islands, cities and route shields. On by default. */
  showLabels?: boolean;
  /** Which road & rail tiers are visible on the 3D diorama. */
  roadLayers?: RoadLayerVisibility;
  pickMode: boolean;
  onPickLocation?: (coords: [number, number, number], region: RegionId) => void;
}

/** A point on the ground plane: [x, z]. */
type Ground = [x: number, z: number];

/* -------------------------------------------------------------------------------------------------
 * Landmasses: real coastlines in Web Mercator scene units
 * ---------------------------------------------------------------------------------------------- */

type LandTheme = 'korea' | 'kyushu' | 'japan' | 'hokkaido' | 'okinawa';

interface Outline {
  /** Open ring: the last point connects back to the first one. */
  coast: Ground[];
  min: Ground;
  max: Ground;
}

interface Landmass extends Outline {
  name: string;
  theme: LandTheme;
}

function outlineOf(coast: Ground[]): Outline {
  const xs = coast.map(([x]) => x);
  const zs = coast.map(([, z]) => z);
  return { coast, min: [Math.min(...xs), Math.min(...zs)], max: [Math.max(...xs), Math.max(...zs)] };
}

/** Deeper than the target pastels (#95d18c, #8fd086, #a2cf9a): sunlight and tone mapping lift them by day. */
const GRASS: Record<LandTheme, string> = {
  korea: '#72c56c',
  kyushu: '#69c462',
  japan: '#84c37e',
  hokkaido: '#9fcfa6',
  okinawa: '#6fcb74',
};

/** Kyushu's own islands (Goto, Iki, Amakusa) lie west of this line; unnamed ones beyond it are Honshu's. */
const KYUSHU_ISLANDS_MAX_X = 6;
/** Everything south of this line (Okinawa, Amami) is subtropical. */
const SUBTROPICS_MIN_Z = 35;
/** Hokkaido lies north of this line, on the far side of the Tsugaru Strait. */
const HOKKAIDO_MAX_Z = -42.5;

function themeOf(country: 'korea' | 'japan', name: string, max: Ground): LandTheme {
  if (country === 'korea') return 'korea';
  if (name === 'hokkaido') return 'hokkaido';
  if (max[1] > SUBTROPICS_MIN_Z) return 'okinawa';
  return name === 'kyushu' || (name === 'japan-island' && max[0] < KYUSHU_ISLANDS_MAX_X) ? 'kyushu' : 'japan';
}

const LANDMASSES: Landmass[] = GEO_POLYGONS.map(({ country, name, points }) => {
  const coast = points.map(([lng, lat]): Ground => latLonToXZ(lat, lng));
  const [first, last] = [coast[0], coast[coast.length - 1]];
  if (first[0] === last[0] && first[1] === last[1]) coast.pop();
  const outline = outlineOf(coast);
  return { name, theme: themeOf(country, name, outline.max), ...outline };
});

function isInside({ coast, min, max }: Outline, x: number, z: number): boolean {
  if (x < min[0] || x > max[0] || z < min[1] || z > max[1]) return false;
  let inside = false;
  for (let i = 0, j = coast.length - 1; i < coast.length; j = i++) {
    const [xi, zi] = coast[i];
    const [xj, zj] = coast[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const landmassAt = (x: number, z: number) => LANDMASSES.find((land) => isInside(land, x, z));

function nearestCoastPoint({ coast }: Outline, x: number, z: number): Ground {
  let nearest: Ground = coast[0];
  let best = Infinity;
  for (let i = 0; i < coast.length; i++) {
    const [ax, az] = coast[i];
    const [bx, bz] = coast[(i + 1) % coast.length];
    const dx = bx - ax;
    const dz = bz - az;
    const along = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1);
    const t = THREE.MathUtils.clamp(along, 0, 1);
    const px = ax + dx * t;
    const pz = az + dz * t;
    const distance = (px - x) ** 2 + (pz - z) ** 2;
    if (distance < best) {
      best = distance;
      nearest = [px, pz];
    }
  }
  return nearest;
}

function coastDistance(land: Outline, x: number, z: number): number {
  const [px, pz] = nearestCoastPoint(land, x, z);
  return Math.hypot(px - x, pz - z);
}

/* -------------------------------------------------------------------------------------------------
 * Ground queries
 * ---------------------------------------------------------------------------------------------- */

/** Distance to the edge of the nearest landmark; negative inside its footprint. */
function landmarkClearance(x: number, z: number): number {
  return Math.min(
    ...LANDMARK_SITES.map(({ coords, footprint }) => Math.hypot(coords[0] - x, coords[2] - z) - footprint),
  );
}

/** Uphill direction and steepness, by central differences. */
function groundSlope(x: number, z: number): Ground {
  const e = 0.01;
  return [
    (groundHeight(x + e, z) - groundHeight(x - e, z)) / (2 * e),
    (groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e),
  ];
}

/* -------------------------------------------------------------------------------------------------
 * Land meshes
 * ---------------------------------------------------------------------------------------------- */

const CLIFF = '#d4c49e';
const CLIFF_FOOT = '#c0a980';
const SEABED = -0.18;
const BEVEL = 0.05;

function createLand({ coast, theme }: Landmass): Part {
  // Shapes live in XY. Rotating by -90° around X sends (X, Y, Z) to (X, Z, -Y), so shape-y is -z:
  // north (negative z) ends up at the top, as on any map.
  const shape = new THREE.Shape();
  coast.forEach(([x, z], index) => (index === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: LAND_BASE_Y - SEABED - BEVEL * 2,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, SEABED + BEVEL, 0);

  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const grass = new THREE.Color(GRASS[theme]);
  const cliff = new THREE.Color(CLIFF);
  const foot = new THREE.Color(CLIFF_FOOT);
  const color = new THREE.Color();
  // Group 0 holds the flat faces, group 1 the walls.
  const [lids] = geometry.groups;
  for (let i = 0; i < position.count; i++) {
    if (i >= lids.start && i < lids.start + lids.count) color.copy(grass);
    else color.lerpColors(foot, cliff, THREE.MathUtils.smoothstep(position.getY(i), 0, LAND_BASE_Y - BEVEL));
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.deleteAttribute('uv');
  geometry.clearGroups();
  return geometry;
}

const LAND_GEOMETRY = buildModel(LANDMASSES.map(createLand));

interface Relief {
  land: string;
  center: [lat: number, lng: number];
  /** Half size of the patch in scene units. */
  reach: Ground;
  step: number;
  /** Colors by height above the plateau, from the first slopes to the summit. */
  bands: [height: number, color: string][];
}

/** Patches cover the peaks of `getTerrainElevationAt`; the far foothills are under a pixel high. */
const RELIEFS: Relief[] = [
  {
    // Mt. Aso, Kuju, Yufu and Tsurumidake
    land: 'kyushu',
    center: [33.09, 131.2],
    reach: [2.6, 3.2],
    step: 0.03,
    bands: [[0.1, '#7cc478'], [0.32, '#68b069'], [0.5, '#8fae6c'], [0.62, '#a8946f'], [0.7, '#8a7568']],
  },
  {
    // Kirishima, Sakurajima & Mt. Unzen
    land: 'kyushu',
    center: [32.15, 130.52],
    reach: [2.2, 2.8],
    step: 0.045,
    bands: [[0.1, '#7cc478'], [0.28, '#6fae6a'], [0.4, '#a08c70'], [0.48, '#7f6d66']],
  },
  {
    // Hallasan
    land: 'jeju',
    center: [33.3617, 126.5292],
    reach: [1.6, 1.6],
    step: 0.04,
    bands: [[0.1, '#7fc67c'], [0.3, '#5fa968'], [0.42, '#7d9c70'], [0.52, '#8b8b80']],
  },
  {
    // Jirisan, Deogyusan, Mudeungsan & Palgongsan
    land: 'korea-mainland',
    center: [35.56, 127.85],
    reach: [3.2, 3.0],
    step: 0.055,
    bands: [[0.09, '#80c67e'], [0.26, '#62ab6b'], [0.42, '#4f9560']],
  },
  {
    // Baekdudaegan, Taebaeksan, Seoraksan & Bukhansan
    land: 'korea-mainland',
    center: [37.52, 128.15],
    reach: [3.6, 5.7],
    step: 0.06,
    bands: [[0.09, '#80c67e'], [0.28, '#62ab6b'], [0.4, '#7ba277'], [0.48, '#b9bcae']],
  },
  {
    // Mt. Daisen (Chugoku) & Kii Mountains (Omine)
    land: 'honshu',
    center: [34.85, 134.72],
    reach: [4.6, 2.8],
    step: 0.06,
    bands: [[0.1, '#80bd7d'], [0.28, '#5f9c67'], [0.42, '#77937d']],
  },
  {
    // Shikoku Mountains (Mt. Ishizuchi)
    land: 'shikoku',
    center: [33.77, 133.12],
    reach: [1.8, 1.4],
    step: 0.045,
    bands: [[0.1, '#80bd7d'], [0.28, '#5e9b66'], [0.44, '#7a9482']],
  },
  {
    // Mt. Fuji & Hakone
    land: 'honshu',
    center: [35.34, 138.82],
    reach: [2.4, 2.2],
    step: 0.036,
    bands: [[0.12, '#84bd80'], [0.34, '#5f9b6c'], [0.52, '#7d83a0'], [0.74, '#8b93b4'], [0.8, '#ffffff'], [1.15, '#ffffff']],
  },
  {
    // Japanese Alps
    land: 'honshu',
    center: [36.289, 137.648],
    reach: [2.3, 2.3],
    step: 0.045,
    bands: [[0.1, '#80bd7d'], [0.3, '#5b9a68'], [0.46, '#83949a'], [0.56, '#a3adba'], [0.62, '#ffffff']],
  },
  {
    // Tohoku spine: Bandai, Zao, Iwate & Hakkoda
    land: 'honshu',
    center: [39.12, 140.62],
    reach: [2.4, 5.4],
    step: 0.06,
    bands: [[0.1, '#82be81'], [0.28, '#5d9b6b'], [0.42, '#8b9ba6'], [0.48, '#e8eef5']],
  },
  {
    // Hokkaido: Mt. Yotei, Daisetsuzan, Hidaka & Akan
    land: 'hokkaido',
    center: [43.28, 142.45],
    reach: [5.4, 3.6],
    step: 0.06,
    bands: [[0.1, '#93c69f'], [0.28, '#6fa886'], [0.42, '#9db3b8'], [0.52, '#ffffff']],
  },
];

/** Slopes lower than this stay hidden under the flat grass, which has the same color there. */
const RELIEF_FADE = 0.006;

function createRelief({ land: name, center, reach, step, bands }: Relief): Part {
  const land = LANDMASSES.find((candidate) => candidate.name === name);
  if (!land) throw new Error(`Unknown landmass: ${name}`);
  const [centerX, centerZ] = latLonToXZ(...center);
  const columns = Math.ceil((reach[0] * 2) / step) + 1;
  const rows = Math.ceil((reach[1] * 2) / step) + 1;

  const stops: [number, THREE.Color][] = [
    [0.01, new THREE.Color(GRASS[land.theme])],
    ...bands.map(([height, color]): [number, THREE.Color] => [height, new THREE.Color(color)]),
  ];
  const color = new THREE.Color();
  const normal = new THREE.Vector3();
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const rising: boolean[] = [];
  const onLand: boolean[] = [];

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      let x = centerX - reach[0] + column * step;
      let z = centerZ - reach[1] + row * step;
      let y = groundHeight(x, z);
      const rise = y - LAND_BASE_Y;
      const visible = rise > RELIEF_FADE;
      const inside = visible && isInside(land, x, z);
      rising.push(visible);
      onLand.push(inside);

      const [slopeX, slopeZ] = groundSlope(x, z);
      normal.set(-slopeX, 1, -slopeZ).normalize();

      // Ragged color borders, so forest and snow lines do not look like contour lines.
      const ragged = rise + Math.sin(x * 23 + Math.sin(z * 17) * 2) * Math.sin(z * 21 + 1.3) * 0.09 * rise;
      const upper = stops.findIndex(([height]) => height > ragged);
      if (upper === 0) color.copy(stops[0][1]);
      else if (upper < 0) color.copy(stops[stops.length - 1][1]);
      else {
        const [lowHeight, low] = stops[upper - 1];
        const [highHeight, high] = stops[upper];
        color.lerpColors(low, high, (ragged - lowHeight) / (highHeight - lowHeight));
      }

      if (!visible) {
        y = LAND_BASE_Y - 0.03;
      } else if (!inside) {
        // Pulled back onto the real shoreline, where a cliff wall takes over.
        [x, z] = nearestCoastPoint(land, x, z);
        y = Math.max(LAND_BASE_Y - 0.01, groundHeight(x, z));
      }
      positions.push(x, y, z);
      normals.push(normal.x, normal.y, normal.z);
      colors.push(color.r, color.g, color.b);
    }
  }

  const indices: number[] = [];
  for (let row = 0; row < rows - 1; row++) {
    for (let column = 0; column < columns - 1; column++) {
      const a = row * columns + column;
      const cell = [a, a + 1, a + columns, a + columns + 1];
      if (!cell.some((index) => onLand[index])) continue;
      // Past the coast and past the foothills at once: nothing to draw out there.
      if (cell.some((index) => !rising[index] && !isInside(land, positions[index * 3], positions[index * 3 + 2]))) continue;
      const [topLeft, topRight, bottomLeft, bottomRight] = cell;
      indices.push(topLeft, bottomLeft, topRight, topRight, bottomLeft, bottomRight);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

const RELIEF_GEOMETRIES = RELIEFS.map(createRelief);

/** Cliffs that close the gap between the flat coast and hills reaching the shoreline. */
function createCoastWalls(): Part {
  const positions: number[] = [];
  const bottom = LAND_BASE_Y - 0.02;
  for (const name of new Set(RELIEFS.map(({ land }) => land))) {
    for (const { coast } of LANDMASSES.filter((land) => land.name === name)) {
      coast.forEach(([ax, az], index) => {
        const [bx, bz] = coast[(index + 1) % coast.length];
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.03));
        for (let step = 0; step < steps; step++) {
          const at = (t: number): [x: number, top: number, z: number] => {
            const x = THREE.MathUtils.lerp(ax, bx, t);
            const z = THREE.MathUtils.lerp(az, bz, t);
            return [x, groundHeight(x, z), z];
          };
          const [x0, top0, z0] = at(step / steps);
          const [x1, top1, z1] = at((step + 1) / steps);
          if (Math.max(top0, top1) < LAND_BASE_Y + RELIEF_FADE) continue;
          positions.push(x0, bottom, z0, x1, bottom, z1, x0, top0, z0, x0, top0, z0, x1, bottom, z1, x1, top1, z1);
        }
      });
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return tint(geometry, CLIFF);
}

const COAST_WALLS = createCoastWalls();
const WALL_MATERIAL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide });

/** Rocky rim around the glowing crater of Mt. Aso. */
const CRATER_Y = groundHeight(ASO_CRATER[0], ASO_CRATER[2]);
const CRATER_RIM = (() => {
  const profile = [
    [0.15, -0.04],
    [0.105, 0.012],
    [0.08, 0.042],
    [0.066, 0.05],
    [0.056, 0.04],
    [0.047, 0.016],
    [0, 0.012],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const rim = new THREE.LatheGeometry(profile, 18).toNonIndexed();
  rim.computeVertexNormals();
  rim.translate(ASO_CRATER[0], CRATER_Y, ASO_CRATER[2]);
  return tint(rim, '#7d6a62', 0.12);
})();

/**
 * Real-scale cartographic ground map (2048x2048, shared across all land & relief meshes with 0
 * extra draw calls):
 * - R channel: 24 metropolitan urban ground footprints (warm stone-cream + micro city block grid)
 * - G channel: major agricultural plains (sunlit golden-sage rice paddy patchwork)
 * - B channel: iconic coastal sandy beaches
 */
const LAND_DETAIL_BOX = { x: -47, z: -77.5, size: 150, pixels: 2048 };

const URBAN_ZONES: [lat: number, lng: number, radius: number, strength: number][] = [
  // South Korea metros
  [37.55, 126.99, 1.35, 1.0], // Seoul Metro
  [37.45, 126.68, 0.72, 0.85], // Incheon
  [37.27, 127.03, 0.65, 0.8], // Suwon / Yongin
  [36.35, 127.38, 0.68, 0.82], // Daejeon
  [35.87, 128.60, 0.78, 0.88], // Daegu
  [35.16, 129.06, 0.98, 0.95], // Busan
  [35.54, 129.31, 0.56, 0.78], // Ulsan
  [35.15, 126.85, 0.65, 0.8], // Gwangju
  [35.82, 127.15, 0.45, 0.7], // Jeonju
  [33.50, 126.53, 0.42, 0.72], // Jeju City
  // Japan metros
  [33.59, 130.40, 0.82, 0.92], // Fukuoka
  [33.88, 130.84, 0.60, 0.82], // Kitakyushu
  [32.80, 130.71, 0.52, 0.78], // Kumamoto
  [34.40, 132.46, 0.70, 0.85], // Hiroshima
  [34.66, 133.92, 0.58, 0.76], // Okayama
  [34.69, 135.50, 1.42, 1.0], // Osaka Metro
  [34.70, 135.20, 0.68, 0.88], // Kobe
  [35.00, 135.76, 0.74, 0.88], // Kyoto
  [35.17, 136.90, 1.18, 0.95], // Nagoya / Chukyo
  [35.68, 139.75, 1.95, 1.0], // Greater Tokyo
  [35.46, 139.62, 0.95, 0.92], // Yokohama / Kawasaki
  [38.26, 140.88, 0.68, 0.82], // Sendai
  [43.06, 141.35, 0.85, 0.9], // Sapporo
  [26.22, 127.69, 0.52, 0.82], // Naha
];

const FARM_PLAINS: [lat: number, lng: number, radius: number][] = [
  [35.82, 126.92, 1.8], // Honam / Gimje Plain
  [35.24, 128.86, 1.1], // Gimhae / Nakdong Delta
  [36.75, 126.82, 1.5], // Chungnam Naepo Plain
  [33.25, 130.42, 1.2], // Tsukushi / Saga Plain
  [35.22, 136.75, 1.4], // Nobi Plain
  [36.15, 139.75, 2.3], // Kanto Plain
  [37.75, 139.02, 1.6], // Echigo / Niigata Plain
  [38.35, 140.98, 1.2], // Sendai Plain
  [43.22, 141.68, 1.7], // Ishikari Plain
  [42.92, 143.20, 1.9], // Tokachi Plain
];

const SANDY_BEACHES: [lat: number, lng: number, radius: number][] = [
  [35.16, 129.16, 0.28], // Haeundae / Gwangalli
  [37.80, 128.90, 0.32], // Gyeongpo / Gangneung
  [33.40, 126.26, 0.34], // Jeju Hyeopjae / Aewol
  [33.54, 126.67, 0.28], // Jeju Hamdeok
  [33.58, 130.26, 0.34], // Itoshima / Momochi
  [35.31, 139.46, 0.36], // Shonan / Kamakura
  [33.68, 135.35, 0.30], // Shirahama
  [26.45, 127.80, 0.45], // Okinawa Emerald Coast
];

function createLandDetailMap(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LAND_DETAIL_BOX.pixels;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const unit = LAND_DETAIL_BOX.pixels / LAND_DETAIL_BOX.size;
    const toPx = (lat: number, lng: number): [number, number] => {
      const [x, z] = latLonToXZ(lat, lng);
      return [(x - LAND_DETAIL_BOX.x) * unit, (z - LAND_DETAIL_BOX.z) * unit];
    };
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'lighter';

    const paintRadial = (lat: number, lng: number, radius: number, color: string) => {
      const [px, py] = toPx(lat, lng);
      const r = radius * unit;
      const g = ctx.createRadialGradient(px, py, r * 0.12, px, py, r);
      g.addColorStop(0, color);
      g.addColorStop(0.55, color.replace(/[\d.]+\)$/, '0.45)'));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    };

    for (const [lat, lng, radius, strength] of URBAN_ZONES) {
      paintRadial(lat, lng, radius, `rgba(255,0,0,${strength})`);
    }
    for (const [lat, lng, radius] of FARM_PLAINS) {
      paintRadial(lat, lng, radius, 'rgba(0,220,0,0.85)');
    }
    for (const [lat, lng, radius] of SANDY_BEACHES) {
      paintRadial(lat, lng, radius, 'rgba(0,0,255,0.9)');
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  return texture;
}

const landUniforms = {
  uLandDetail: { value: createLandDetailMap() },
  uLandNight: { value: 0 },
};

/** Grass, urban footprints, agricultural patchwork plains, beaches, and mountain rock. */
const LAND_MATERIAL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
LAND_MATERIAL.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, landUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vGround;\nvarying float vGroundY;')
    .replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvGround = position.xz;\nvGroundY = position.y;',
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec2 vGround;
      varying float vGroundY;
      uniform sampler2D uLandDetail;
      uniform float uLandNight;`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float broad = sin(vGround.x * 0.9 + sin(vGround.y * 0.7) * 1.7) * sin(vGround.y * 1.1 + sin(vGround.x * 0.6) * 1.5);
      float fine = sin(vGround.x * 3.7 + sin(vGround.y * 2.9) * 1.3) * sin(vGround.y * 4.3 + sin(vGround.x * 3.1));
      diffuseColor.rgb *= 1.0 + broad * 0.045 + fine * 0.025;

      // Only tint flat lowlands and foothills (leave steep cliffs & high alpine peaks natural).
      float flatMask = smoothstep(${(LAND_BASE_Y - 0.05).toFixed(2)}, ${(LAND_BASE_Y + 0.02).toFixed(2)}, vGroundY)
        * (1.0 - smoothstep(${(LAND_BASE_Y + 0.16).toFixed(2)}, ${(LAND_BASE_Y + 0.34).toFixed(2)}, vGroundY));
      vec2 detailUv = (vGround - vec2(${LAND_DETAIL_BOX.x.toFixed(1)}, ${LAND_DETAIL_BOX.z.toFixed(1)})) / ${LAND_DETAIL_BOX.size.toFixed(1)};
      vec3 landDetail = texture2D(uLandDetail, detailUv).rgb * flatMask;

      // Agricultural plains: subtle sunlit golden-sage rice paddy patchwork.
      float fieldX = step(0.5, fract(vGround.x * 4.5 + floor(vGround.y * 4.5) * 0.37));
      float fieldY = step(0.5, fract(vGround.y * 4.5));
      float fieldTone = mix(0.95, 1.08, fieldX * 0.6 + fieldY * 0.4);
      vec3 farmColor = mix(diffuseColor.rgb, vec3(0.62, 0.77, 0.44) * fieldTone, 0.48);
      diffuseColor.rgb = mix(diffuseColor.rgb, farmColor, smoothstep(0.08, 0.85, landDetail.g) * (1.0 - landDetail.r * 0.7));

      // Coastal sandy beaches.
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.87, 0.71), smoothstep(0.18, 0.9, landDetail.b) * 0.58);

      // Metropolitan urban ground footprints + close-up miniature city block street grid.
      float urban = smoothstep(0.14, 0.86, landDetail.r);
      float eyeDist = length(vViewPosition);
      float blockFade = 1.0 - smoothstep(14.0, 38.0, eyeDist);
      vec2 grid = abs(fract(vGround * 14.0) - 0.5);
      float streetLine = 1.0 - smoothstep(0.38, 0.47, max(grid.x, grid.y));
      vec3 urbanBase = mix(vec3(0.82, 0.82, 0.79), vec3(0.28, 0.33, 0.42), uLandNight);
      vec3 urbanBlock = mix(urbanBase * 0.91, urbanBase * 1.05, streetLine * blockFade);
      diffuseColor.rgb = mix(diffuseColor.rgb, urbanBlock, urban * 0.74);
      // Warm evening metropolitan glow in urban cores.
      diffuseColor.rgb += vec3(0.95, 0.68, 0.32) * urban * uLandNight * (0.14 + (1.0 - streetLine) * 0.14 * blockFade);`,
    );
};

/* -------------------------------------------------------------------------------------------------
 * Highways and railways
 * ---------------------------------------------------------------------------------------------- */

/** Four-tier height stack so national roads, expressways, local rail and high-speed rail never flicker. */
const LIFT: Record<CorridorKind, number> = {
  national: 0.017,
  highway: 0.023,
  local_rail: 0.027,
  rail: 0.032,
};
const ROAD_STEP = 0.03;

/** Even steps along a corridor, with its corners rounded off a little. */
function resample(points: [number, number, number][]): Ground[] {
  const line: Ground[] = [[points[0][0], points[0][2]]];
  for (let i = 1; i < points.length; i++) {
    const [ax, , az] = points[i - 1];
    const [bx, , bz] = points[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / ROAD_STEP));
    for (let step = 1; step <= steps; step++) {
      line.push([ax + ((bx - ax) * step) / steps, az + ((bz - az) * step) / steps]);
    }
  }
  return line.map(([x, z], i) => {
    if (i === 0 || i === line.length - 1) return [x, z];
    const [ax, az] = line[i - 1];
    const [bx, bz] = line[i + 1];
    return [(ax + x * 2 + bx) / 4, (az + z * 2 + bz) / 4];
  });
}

const CORRIDORS = DECORATIVE_CORRIDORS.map(({ kind, points, isTunnel, isBridge }) => ({
  kind,
  line: resample(points),
  isTunnel: Boolean(isTunnel),
  isBridge: Boolean(isBridge),
}));

/** Distance covered up to each point of a line. */
function travelled(line: Ground[]): number[] {
  let total = 0;
  return line.map(([x, z], i) => {
    if (i > 0) total += Math.hypot(x - line[i - 1][0], z - line[i - 1][1]);
    return total;
  });
}

/** Vertices that the shader of `stripMaterial` pushes outwards along `aSide`, by half a line width. */
class StripBuilder {
  private readonly positions: number[] = [];
  private readonly sides: number[] = [];
  private readonly along: number[] = [];
  private readonly across: number[] = [];
  private readonly indices: number[] = [];

  /** `side` is a direction on the ground plane, which the vertex follows up and down the slope. */
  vertex([x, z]: Ground, y: number, [sideX, sideZ]: Ground, along = 0, across = 0): number {
    const [slopeX, slopeZ] = groundSlope(x, z);
    this.positions.push(x, y, z);
    this.sides.push(sideX, slopeX * sideX + slopeZ * sideZ, sideZ);
    this.along.push(along);
    this.across.push(across);
    return this.along.length - 1;
  }

  triangle(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(this.sides, 3));
    geometry.setAttribute('aAlong', new THREE.Float32BufferAttribute(this.along, 1));
    geometry.setAttribute('aAcross', new THREE.Float32BufferAttribute(this.across, 1));
    geometry.setIndex(this.indices);
    return geometry;
  }
}

/**
 * Ribbons that keep a readable width at every zoom level, as on Google Maps. They stay level with the
 * land across the sea too, so a line never seems to end at the shore.
 */
function createStrips(lines: Ground[][], lift: number): THREE.BufferGeometry {
  const builder = new StripBuilder();
  for (const line of lines) {
    const along = travelled(line);
    const last = line.length - 1;
    line.forEach((point, i) => {
      const [ax, az] = line[Math.max(0, i - 1)];
      const [bx, bz] = line[Math.min(last, i + 1)];
      const length = Math.hypot(bx - ax, bz - az) || 1;
      const [tx, tz] = [(bx - ax) / length, (bz - az) / length];
      // Ends reach half a width further, which closes the notch where two corridors meet at an angle.
      const cap = i === 0 ? -1 : i === last ? 1 : 0;
      const y = groundHeight(...point) + lift;
      const left = builder.vertex(point, y, [tz + tx * cap, -tx + tz * cap], along[i], -1);
      const right = builder.vertex(point, y, [-tz + tx * cap, tx + tz * cap], along[i], 1);
      if (i === 0) return;
      builder.triangle(left - 2, right - 2, left);
      builder.triangle(left, right - 2, right);
    });
  }
  return builder.build();
}

/** Junctions of the main expressway, national highway, high-speed rail & metro lines. */
const HUBS: RouteNodeId[] = [
  'seoul', 'icn_t1', 'daejeon', 'daegu', 'busan', 'gwangju', 'gangneung', 'jeonju', 'yeosu', 'cju_airport',
  'hakata', 'kumamoto_station', 'beppu_station', 'oita', 'nagasaki', 'kagoshima_chuo',
  'hiroshima', 'okayama', 'matsue', 'shin_osaka', 'kix_airport', 'sannomiya', 'kyoto', 'nara',
  'nagoya', 'kanazawa', 'tokyo', 'yokohama', 'hnd_airport', 'nrt_airport', 'niigata',
  'sendai', 'shin_aomori', 'hakodate', 'sapporo', 'cts_airport', 'asahikawa', 'kokusai_dori', 'nago',
];

function createHubDots(): THREE.BufferGeometry {
  const builder = new StripBuilder();
  const SEGMENTS = 24;
  for (const hub of HUBS) {
    const [lat, lng] = ROUTE_NODES[hub];
    const center = latLonToXZ(lat, lng);
    const y = groundHeight(...center) + LIFT.rail;
    const middle = builder.vertex(center, y, [0, 0], 0, 0);
    const rim = Array.from({ length: SEGMENTS }, (_, i) => {
      const angle = (i / SEGMENTS) * Math.PI * 2;
      return builder.vertex(center, y, [Math.cos(angle), Math.sin(angle)], 0, 1);
    });
    rim.forEach((vertex, i) => builder.triangle(middle, rim[(i + 1) % SEGMENTS], vertex));
  }
  return builder.build();
}

type StripStyle = 'casing' | 'highway' | 'national' | 'rail' | 'local_rail' | 'tunnel' | 'hub';

/** Shared animated uniforms for highway lanes, national roads, railway sleepers, night glow, and weather sheen. */
const networkUniforms = {
  uNetTime: { value: 0 },
  uNetNight: { value: 0 },
  uNetWet: { value: 0 },
  uNetSnow: { value: 0 },
};

/**
 * Miniature-diorama 4-tier road & rail ribbons. Width adapts to camera distance, while the fragment
 * shader draws expressway lane dividers, national highway shoulders, high-speed & commuter railway
 * sleepers/rails, wet sheen, frost, and night flow.
 */
function stripMaterial(
  width: number,
  layer: number,
  style: StripStyle = 'casing',
  dashed = false,
): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, networkUniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 aSide;\nattribute float aAlong;\nattribute float aAcross;\nvarying float vAlong;\nvarying float vAcross;\nvarying float vEye;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float eyeDistance = distance(cameraPosition, position);
        transformed += aSide * clamp(eyeDistance * 0.0021, 0.012, 0.31) * ${(width / 2).toFixed(3)};
        // The depth buffer gets coarser with the square of the distance, so the layers spread apart.
        float layerGap = max(0.0012, eyeDistance * (0.00012 + eyeDistance * 0.0000012));
        transformed.y += ${layer.toFixed(1)} * layerGap + eyeDistance * eyeDistance * 0.0000025;
        vAlong = aAlong;
        vAcross = aAcross;
        vEye = eyeDistance;`,
      );

    let fragDetail = '';
    if (style === 'highway') {
      fragDetail = `
        float edgeDist = abs(vAcross);
        // Subtle crowned asphalt depth: slightly brighter center, shaded shoulders.
        float crown = 1.0 - smoothstep(0.55, 1.0, edgeDist) * 0.16;
        diffuseColor.rgb *= crown;
        // Distance-adaptive center dashed lane markings (clean from street zoom to regional view).
        float laneStep = 0.085 * exp2(max(0.0, ceil(log2(max(vEye, 1.0) / 8.0))));
        float laneFade = 1.0 - smoothstep(42.0, 92.0, vEye);
        float centerMask = 1.0 - smoothstep(0.05, 0.14, edgeDist);
        float dashMask = step(0.42, fract(vAlong / laneStep));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.98, 0.90), centerMask * dashMask * 0.78 * laneFade);
        // Nighttime warm expressway illumination & gentle moving traffic stream.
        float traffic = smoothstep(0.84, 0.99, sin(vAlong * 10.0 - uNetTime * 2.2) * 0.5 + 0.5);
        diffuseColor.rgb += vec3(1.0, 0.78, 0.38) * (0.14 + traffic * 0.24) * (1.0 - edgeDist * 0.5) * uNetNight;
        // Wet rain specular reflection & winter snow frost dusting.
        float wetSheen = (1.0 - smoothstep(0.0, 0.75, edgeDist)) * (0.12 + 0.08 * sin(vAlong * 18.0 + uNetTime * 1.4));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.78 + vec3(0.32, 0.42, 0.55) * wetSheen, uNetWet * 0.75);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.93, 0.98), smoothstep(0.45, 0.95, edgeDist) * uNetSnow * 0.65);
      `;
    } else if (style === 'national') {
      fragDetail = `
        float edgeDist = abs(vAcross);
        float laneStep = 0.075 * exp2(max(0.0, ceil(log2(max(vEye, 1.0) / 7.0))));
        float laneFade = 1.0 - smoothstep(32.0, 74.0, vEye);
        float centerMask = 1.0 - smoothstep(0.04, 0.12, edgeDist);
        float dashMask = step(0.48, fract(vAlong / laneStep));
        // Subtle warm-slate dashed divider on ivory national highway surface.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.46, 0.32), centerMask * dashMask * 0.55 * laneFade);
        diffuseColor.rgb += vec3(0.95, 0.74, 0.48) * 0.12 * uNetNight;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.84, uNetWet * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 1.0), uNetSnow * 0.45);
      `;
    } else if (style === 'rail') {
      fragDetail = `
        float railAcross = abs(vAcross);
        float tieStep = 0.045 * exp2(max(0.0, ceil(log2(max(vEye, 1.0) / 6.0))));
        float detailFade = 1.0 - smoothstep(48.0, 105.0, vEye);
        // Alternating railway sleepers/ties across the bed + crisp dual metallic steel rails.
        float sleeper = step(0.48, fract(vAlong / tieStep));
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.76, diffuseColor.rgb * 1.18, sleeper * detailFade);
        float dualRail = 1.0 - smoothstep(0.06, 0.17, abs(railAcross - 0.54));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.98, 1.0), dualRail * 0.85 * detailFade);
        // High-speed electric rail shimmer at night.
        float railPulse = smoothstep(0.82, 0.99, sin(vAlong * 8.0 - uNetTime * 3.1) * 0.5 + 0.5);
        diffuseColor.rgb += vec3(0.35, 0.82, 1.0) * (0.12 + railPulse * 0.28) * uNetNight;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.94, 1.0), uNetSnow * 0.35);
      `;
    } else if (style === 'local_rail') {
      fragDetail = `
        float railAcross = abs(vAcross);
        float tieStep = 0.038 * exp2(max(0.0, ceil(log2(max(vEye, 1.0) / 5.5))));
        float detailFade = 1.0 - smoothstep(38.0, 88.0, vEye);
        // Crisp commuter/JR tie ticks + mint-white rail sheen.
        float sleeper = step(0.52, fract(vAlong / tieStep));
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.78, vec3(0.88, 0.99, 0.94), sleeper * 0.45 * detailFade);
        float dualRail = 1.0 - smoothstep(0.05, 0.16, abs(railAcross - 0.55));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 1.0, 0.95), dualRail * 0.7 * detailFade);
        float metroPulse = smoothstep(0.84, 0.99, sin(vAlong * 12.0 - uNetTime * 2.4) * 0.5 + 0.5);
        diffuseColor.rgb += vec3(0.28, 0.95, 0.68) * (0.12 + metroPulse * 0.22) * uNetNight;
      `;
    } else if (style === 'tunnel') {
      fragDetail = `
        diffuseColor.rgb += vec3(0.25, 0.78, 1.0) * 0.18 * uNetNight;
      `;
    } else if (style === 'hub') {
      fragDetail = `
        float r = abs(vAcross);
        // Crisp station plaza core with inner ring and soft night station glow.
        float core = 1.0 - smoothstep(0.26, 0.42, r);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.46, 0.82), core * 0.72);
        diffuseColor.rgb += vec3(0.95, 0.86, 0.58) * (1.0 - r * 0.5) * 0.22 * uNetNight;
      `;
    }

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vAlong;\nvarying float vAcross;\nvarying float vEye;\nuniform float uNetTime;\nuniform float uNetNight;\nuniform float uNetWet;\nuniform float uNetSnow;',
      )
      .replace(
        '#include <clipping_planes_fragment>',
        dashed
          ? `// Dashes double in length whenever they would get too fine to tell apart.
          float dash = 0.06 * exp2(max(0.0, ceil(log2(max(vEye, 1.0) / 10.0))));
          if (fract(vAlong / dash) > 0.6) discard;
          #include <clipping_planes_fragment>`
          : '#include <clipping_planes_fragment>',
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${fragDetail}`);
  };
  material.customProgramCacheKey = () => `strip-${width}-${layer}-${style}-${dashed}`;
  return material;
}

const linesOf = (kind: CorridorKind, tunnels = false) =>
  CORRIDORS.filter((corridor) => corridor.kind === kind && corridor.isTunnel === tunnels).map(({ line }) => line);
const NATIONAL_STRIPS = createStrips(linesOf('national'), LIFT.national);
const HIGHWAY_STRIPS = createStrips(linesOf('highway'), LIFT.highway);
const LOCAL_RAIL_STRIPS = createStrips(linesOf('local_rail'), LIFT.local_rail);
const RAIL_STRIPS = createStrips(linesOf('rail'), LIFT.rail);
const TUNNEL_STRIPS = createStrips(linesOf('rail', true), LIFT.rail);
const HUB_DOTS = createHubDots();

type StripColors = Record<TimeOfDay, string>;

const NATIONAL_CASING: StripColors = { day: '#b86843', sunset: '#9a5338', night: '#523124' };
const NATIONAL_FILL: StripColors = { day: '#fff7ea', sunset: '#fae3c6', night: '#a88c74' };
const HIGHWAY_CASING: StripColors = { day: '#b45309', sunset: '#9a3412', night: '#451a03' };
const HIGHWAY_FILL: StripColors = { day: '#f59e0b', sunset: '#f59e2d', night: '#8f5f1e' };
const LOCAL_RAIL_CASING: StripColors = { day: '#065f46', sunset: '#065f46', night: '#064e3b' };
const LOCAL_RAIL_FILL: StripColors = { day: '#10b981', sunset: '#34d399', night: '#10b981' };
const RAIL_CASING: StripColors = { day: '#1e40af', sunset: '#1d4ed8', night: '#172554' };
const RAIL_FILL: StripColors = { day: '#38bdf8', sunset: '#5cc3f0', night: '#3b82f6' };
const HUB_CASING: StripColors = { day: '#334155', sunset: '#475569', night: '#0f172a' };
const HUB_FILL: StripColors = { day: '#ffffff', sunset: '#fff7ed', night: '#e2e8f0' };

const NETWORK: {
  layerKey: CorridorKind | 'hub';
  geometry: THREE.BufferGeometry;
  material: THREE.MeshBasicMaterial;
  colors: StripColors;
}[] = [
  { layerKey: 'national', geometry: NATIONAL_STRIPS, material: stripMaterial(1.32, 0, 'casing'), colors: NATIONAL_CASING },
  { layerKey: 'national', geometry: NATIONAL_STRIPS, material: stripMaterial(0.84, 1, 'national'), colors: NATIONAL_FILL },
  { layerKey: 'highway', geometry: HIGHWAY_STRIPS, material: stripMaterial(1.85, 2, 'casing'), colors: HIGHWAY_CASING },
  { layerKey: 'highway', geometry: HIGHWAY_STRIPS, material: stripMaterial(1.22, 3, 'highway'), colors: HIGHWAY_FILL },
  { layerKey: 'local_rail', geometry: LOCAL_RAIL_STRIPS, material: stripMaterial(1.18, 4, 'casing'), colors: LOCAL_RAIL_CASING },
  { layerKey: 'local_rail', geometry: LOCAL_RAIL_STRIPS, material: stripMaterial(0.64, 5, 'local_rail'), colors: LOCAL_RAIL_FILL },
  { layerKey: 'rail', geometry: RAIL_STRIPS, material: stripMaterial(1.55, 6, 'casing'), colors: RAIL_CASING },
  { layerKey: 'rail', geometry: RAIL_STRIPS, material: stripMaterial(0.82, 7, 'rail'), colors: RAIL_FILL },
  { layerKey: 'rail', geometry: TUNNEL_STRIPS, material: stripMaterial(1.45, 6, 'casing', true), colors: RAIL_CASING },
  { layerKey: 'rail', geometry: TUNNEL_STRIPS, material: stripMaterial(0.72, 7, 'tunnel', true), colors: RAIL_FILL },
  { layerKey: 'hub', geometry: HUB_DOTS, material: stripMaterial(3.0, 8, 'casing'), colors: HUB_CASING },
  { layerKey: 'hub', geometry: HUB_DOTS, material: stripMaterial(2.0, 9, 'hub'), colors: HUB_FILL },
];

function Network({
  timeOfDay,
  activeWeather,
  lit,
  roadLayers,
}: {
  timeOfDay: TimeOfDay;
  activeWeather?: WeatherCondition | null;
  lit: boolean;
  roadLayers: RoadLayerVisibility;
}) {
  useLayoutEffect(() => {
    NETWORK.forEach(({ material, colors }) => material.color.set(colors[timeOfDay]));
    networkUniforms.uNetNight.value = timeOfDay === 'night' ? 1 : timeOfDay === 'sunset' ? 0.45 : 0;
    landUniforms.uLandNight.value = timeOfDay === 'night' ? 1 : timeOfDay === 'sunset' ? 0.35 : 0;
    networkUniforms.uNetWet.value =
      activeWeather === 'rain' || activeWeather === 'heavy_rain' || activeWeather === 'thunder'
        ? 1
        : activeWeather === 'sleet'
          ? 0.6
          : 0;
    networkUniforms.uNetSnow.value =
      activeWeather === 'snow' ? 1 : activeWeather === 'sleet' ? 0.55 : 0;
  }, [timeOfDay, activeWeather]);

  useFrame(({ clock }) => {
    networkUniforms.uNetTime.value = clock.elapsedTime;
  });

  const anyVisible =
    roadLayers.highway || roadLayers.national || roadLayers.rail || roadLayers.local_rail;

  return (
    <>
      {NETWORK.map(({ layerKey, geometry, material }, index) => {
        const visible = layerKey === 'hub' ? anyVisible : roadLayers[layerKey];
        return <mesh key={index} geometry={geometry} material={material} visible={visible} />;
      })}
      <mesh geometry={BRIDGES} material={SOLID_MATERIAL} castShadow receiveShadow />
      {BRIDGE_LAMPS && <mesh geometry={BRIDGE_LAMPS} material={lampMaterial(lit)} />}
    </>
  );
}

/** Suspension bridges over the straits, plain decks over bays, plus warm pylon/deck lamps. */
function createBridges(): { solid: THREE.BufferGeometry; lamps: THREE.BufferGeometry | null } {
  const parts: Part[] = [];
  const lampParts: Part[] = [];
  for (const { line, isBridge, isTunnel } of CORRIDORS) {
    if (isTunnel) continue;
    if (isBridge) {
      // Airport islands bring their own ground, so the deck ends at their shore.
      const built = createBridge(line.filter((point) => landmarkClearance(...point) > 0), true);
      parts.push(...built.solid);
      lampParts.push(...built.lamps);
      continue;
    }
    let run: Ground[] = [];
    line.forEach((point, index) => {
      const overWater = !landmassAt(...point) && landmarkClearance(...point) > 0;
      if (overWater) run.push(point);
      if (run.length === 0 || (overWater && index < line.length - 1)) return;
      // A step or two past a cliff edge needs no bridge.
      if (run.length > 2) {
        // One extra point on each side lands the deck on both shores.
        const first = line.indexOf(run[0]);
        const built = createBridge(line.slice(Math.max(0, first - 1), first + run.length + 1), false);
        parts.push(...built.solid);
        lampParts.push(...built.lamps);
      }
      run = [];
    });
  }
  return {
    solid: buildModel(parts),
    lamps: lampParts.length > 0 ? buildModel(lampParts) : null,
  };
}

function createBridge(span: Ground[], suspended: boolean): { solid: Part[]; lamps: Part[] } {
  const parts: Part[] = [];
  const lamps: Part[] = [];
  if (span.length < 2) return { solid: parts, lamps };
  /** Bottom of the deck, whose top lies just below the ribbon of the road. */
  const deck = (point: Ground) => groundHeight(...point) + LIFT.highway - 0.018;
  span.forEach((point, i) => {
    if (i === 0) return;
    const [ax, az] = span[i - 1];
    const [bx, bz] = point;
    const length = Math.hypot(bx - ax, bz - az);
    const turn = -Math.atan2(bz - az, bx - ax);
    parts.push(box('#e6ebf0', [length + 0.01, 0.016, 0.05], (ax + bx) / 2, deck(point), (az + bz) / 2, turn));
    // The main span of a suspension bridge hangs free.
    const progress = i / (span.length - 1);
    const hangs = suspended && progress > 0.22 && progress < 0.78;
    if (i % 2 === 1 && i < span.length - 1 && !hangs) {
      parts.push(cylinder('#c3ccd6', [0.008, 0.011, deck(point) + 0.1], bx, -0.1, bz, 8));
    }
  });
  if (!suspended) return { solid: parts, lamps };

  const along = travelled(span);
  const length = along[along.length - 1];
  /** Pylons of the short bridges stay in proportion. */
  const towerHeight = THREE.MathUtils.clamp(length * 0.35, 0.07, 0.17);
  /** `t` runs from shore to shore along the deck, `side` picks one of its edges. */
  const at = (t: number, side: number, lift: number): [number, number, number] => {
    const distance = t * length;
    const next = THREE.MathUtils.clamp(along.findIndex((value) => value >= distance), 1, span.length - 1);
    const [[ax, az], [bx, bz]] = [span[next - 1], span[next]];
    const step = along[next] - along[next - 1];
    const part = (distance - along[next - 1]) / step;
    const x = THREE.MathUtils.lerp(ax, bx, part);
    const z = THREE.MathUtils.lerp(az, bz, part);
    const offset = (side * 0.026) / step;
    return [x + (bz - az) * offset, lift, z - (bx - ax) * offset];
  };
  const level = (t: number) => {
    const [x, , z] = at(t, 0, 0);
    return deck([x, z]) + 0.016;
  };
  /** Main cable: straight to the anchors, sagging between the pylons. */
  const cable = (t: number) => {
    if (t < 0.27) return level(t) + (towerHeight * t) / 0.27;
    if (t > 0.73) return level(t) + (towerHeight * (1 - t)) / 0.27;
    return level(t) + 0.02 + (towerHeight - 0.02) * ((t - 0.5) / 0.23) ** 2;
  };
  const SEGMENTS = 22;
  for (const side of [1, -1]) {
    for (const t of [0.27, 0.73]) {
      const pylonTop = level(t) + towerHeight;
      parts.push(rod('#f4f7fa', at(t, side, -0.1), at(t, side, pylonTop), 0.006));
      const [lx, ly, lz] = at(t, side, pylonTop + 0.006);
      lamps.push(ball('#ffdfa0', 0.009, lx, ly, lz));
    }
    for (let i = 0; i < SEGMENTS; i++) {
      const [t0, t1] = [i / SEGMENTS, (i + 1) / SEGMENTS];
      parts.push(rod('#5e9fd0', at(t0, side, cable(t0)), at(t1, side, cable(t1)), 0.0024));
      if (i > 0) parts.push(rod('#a9c9e2', at(t0, side, level(t0)), at(t0, side, cable(t0) + 0.001), 0.001));
      if (i % 4 === 2) {
        const [dx, dy, dz] = at(t0, side, level(t0) + 0.008);
        lamps.push(ball('#ffe8b5', 0.0065, dx, dy, dz));
      }
    }
  }
  for (const t of [0.27, 0.73]) {
    const top = level(t) + towerHeight - 0.01;
    parts.push(rod('#f4f7fa', at(t, 1, top), at(t, -1, top), 0.005));
  }
  return { solid: parts, lamps };
}

const { solid: BRIDGES, lamps: BRIDGE_LAMPS } = createBridges();

/* -------------------------------------------------------------------------------------------------
 * Rivers and lakes
 * ---------------------------------------------------------------------------------------------- */

interface River {
  /** GPS positions from the upper course down to the sea, clear of every landmark. */
  course: [lat: number, lng: number][];
  /** Full width near the mouth in scene units; the upper course is narrower. */
  width: number;
  /** How far the river swings to either side of its course. */
  winding: number;
}

const RIVERS: River[] = [
  {
    // Han, past Jamsil, Hannam and Yeouido to Gimpo
    course: [
      [37.54, 127.18], [37.53, 127.06], [37.537, 127.022], [37.512, 126.992], [37.52, 126.94], [37.57, 126.82],
      [37.65, 126.68],
    ],
    width: 0.085,
    winding: 0.01,
  },
  {
    // Nakdong, east of Gimhae Airport to its delta
    course: [
      [36.12, 128.35], [35.82, 128.48], [35.42, 128.58], [35.34, 128.8], [35.24, 128.965], [35.18, 128.978], [35.1, 128.94],
    ],
    width: 0.075,
    winding: 0.045,
  },
  { course: [[36.46, 127.28], [36.32, 127.05], [36.02, 126.73]], width: 0.055, winding: 0.05 }, // Geum
  { course: [[35.24, 126.92], [35.12, 126.76], [34.96, 126.64], [34.81, 126.44]], width: 0.048, winding: 0.035 }, // Yeongsan
  { course: [[35.42, 127.32], [35.22, 127.48], [35.02, 127.76], [34.94, 127.80]], width: 0.042, winding: 0.03 }, // Seomjin
  { course: [[35.75, 139.8], [35.71, 139.798], [35.65, 139.77]], width: 0.04, winding: 0.006 }, // Sumida
  { course: [[36.22, 139.28], [36.05, 139.88], [35.88, 140.42], [35.74, 140.85]], width: 0.062, winding: 0.035 }, // Tone
  {
    // Yodo, which drains Lake Biwa through Uji
    course: [[35.03, 135.9], [34.965, 135.91], [34.89, 135.82], [34.86, 135.68], [34.72, 135.51], [34.68, 135.42]],
    width: 0.05,
    winding: 0.015,
  },
  { course: [[35.68, 137.45], [35.42, 137.02], [35.22, 136.72], [35.04, 136.72]], width: 0.054, winding: 0.025 }, // Kiso
  { course: [[36.58, 138.22], [37.16, 138.72], [37.55, 138.86], [37.93, 139.07]], width: 0.058, winding: 0.04 }, // Shinano
  { course: [[39.65, 141.15], [39.15, 141.18], [38.75, 141.28], [38.43, 141.32]], width: 0.05, winding: 0.03 }, // Kitakami
  { course: [[34.04, 133.88], [34.06, 134.25], [34.08, 134.58]], width: 0.046, winding: 0.02 }, // Yoshino (Shikoku)
  { course: [[33.47, 130.42], [33.53, 130.43], [33.565, 130.41], [33.592, 130.388], [33.61, 130.388]], width: 0.022, winding: 0.006 }, // Naka
  { course: [[33.32, 130.94], [33.33, 130.65], [33.24, 130.46], [33.12, 130.36]], width: 0.038, winding: 0.024 }, // Chikugo
  {
    // Shirakawa, from the foot of Mt. Aso around the south of Kumamoto
    course: [
      [32.88, 130.95], [32.868, 130.86], [32.82, 130.79], [32.765, 130.745], [32.758, 130.69], [32.75, 130.6],
    ],
    width: 0.028,
    winding: 0.012,
  },
  { course: [[43.68, 142.36], [43.45, 141.88], [43.22, 141.58], [43.25, 141.34]], width: 0.062, winding: 0.04 }, // Ishikari (Hokkaido)
];

/** Shoreline of Lake Biwa, clockwise from Otsu. The railways along both shores set its limits. */
const BIWA_SHORE: [lat: number, lng: number][] = [
  [35.024, 135.898], [35.045, 135.91], [35.075, 135.92], [35.105, 135.932], [35.135, 135.944], [35.17, 135.962],
  [35.205, 135.975], [35.235, 135.988], [35.262, 136.0], [35.29, 136.03], [35.322, 136.078], [35.35, 136.062],
  [35.39, 136.05], [35.43, 136.062], [35.458, 136.082], [35.482, 136.115], [35.458, 136.134], [35.478, 136.16],
  [35.5, 136.172], [35.478, 136.19], [35.43, 136.205], [35.39, 136.24], [35.345, 136.248], [35.3, 136.23],
  [35.268, 136.195], [35.23, 136.165], [35.195, 136.14], [35.175, 136.095], [35.15, 136.06], [35.135, 136.01],
  [35.13, 135.972], [35.1, 135.956], [35.07, 135.948], [35.045, 135.932], [35.028, 135.914],
];

/** Below the highways and railways, which all cross over the water. */
const WATER_LIFT = 0.012;
const LAKE_STEP = 0.05;
/** Width of the shallows around a lake. */
const LAKE_SHALLOWS = 0.13;

const smoothCurve = (points: Ground[], closed: boolean) =>
  new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), closed, 'centripetal');

const evenPoints = (curve: THREE.CatmullRomCurve3, step: number): Ground[] =>
  curve.getSpacedPoints(Math.ceil(curve.getLength() / step)).map(({ x, z }): Ground => [x, z]);

const LAKE_BIWA: Outline = outlineOf(
  evenPoints(smoothCurve(BIWA_SHORE.map(([lat, lng]) => latLonToXZ(lat, lng)), true), LAKE_STEP).slice(0, -1),
);

/** Additional lakes: Kasumigaura (Kanto) and Toya (Hokkaido), alongside Lake Biwa. */
const EXTRA_LAKES: Outline[] = [
  // Lake Kasumigaura
  [
    [36.08, 140.32], [36.11, 140.42], [36.04, 140.50], [35.96, 140.52],
    [35.94, 140.42], [35.99, 140.34],
  ],
  // Lake Toya
  [
    [42.63, 140.82], [42.62, 140.89], [42.57, 140.91], [42.55, 140.84],
    [42.58, 140.79],
  ],
].map((shore) =>
  outlineOf(
    evenPoints(smoothCurve(shore.map(([lat, lng]) => latLonToXZ(lat, lng)), true), LAKE_STEP).slice(0, -1),
  ),
);

const ALL_LAKES: Outline[] = [LAKE_BIWA, ...EXTRA_LAKES];

/** Bends a line around the landmarks in its way. Between two of them it keeps to the middle. */
function skirtLandmarks(line: Ground[], reach: number): Ground[] {
  let bent = line;
  for (let pass = 0; pass < 6; pass++) {
    const pushed = bent.map(([x, z]): Ground => {
      let [shiftX, shiftZ] = [0, 0];
      for (const { coords, footprint } of LANDMARK_SITES) {
        const [dx, dz] = [x - coords[0], z - coords[2]];
        const distance = Math.hypot(dx, dz) || 1;
        const missing = Math.max(0, footprint + reach - distance);
        shiftX += (dx / distance) * missing;
        shiftZ += (dz / distance) * missing;
      }
      return [x + shiftX * 0.7, z + shiftZ * 0.7];
    });
    bent = pushed.map(([x, z], i): Ground => {
      if (i === 0 || i === pushed.length - 1) return [x, z];
      return [(pushed[i - 1][0] + x * 2 + pushed[i + 1][0]) / 4, (pushed[i - 1][1] + z * 2 + pushed[i + 1][1]) / 4];
    });
  }
  return bent;
}

/** Inland part of a river, down to the point where it leaves the coast and the direction it leaves in. */
function traceRiver({ course, width, winding }: River): { line: Ground[]; mouth: Ground; seaward: Ground } {
  const straight = evenPoints(smoothCurve(course.map(([lat, lng]) => latLonToXZ(lat, lng)), false), ROAD_STEP);
  const last = straight.length - 1;
  const meandering = straight.map(([x, z], i): Ground => {
    const [ax, az] = straight[Math.max(0, i - 1)];
    const [bx, bz] = straight[Math.min(last, i + 1)];
    const length = Math.hypot(bx - ax, bz - az) || 1;
    const distance = i * ROAD_STEP;
    const swing = winding * Math.sin((i / last) * Math.PI) ** 0.5 * (Math.sin(distance * 5.2) + 0.5 * Math.sin(distance * 11.3 + 1));
    return [x + ((bz - az) / length) * swing, z - ((bx - ax) / length) * swing];
  });

  const free = skirtLandmarks(meandering, width / 2 + 0.008);
  const firstAtSea = free.findIndex(([x, z]) => !landmassAt(x, z));
  const line = firstAtSea < 0 ? free : free.slice(0, firstAtSea);
  const [endX, endZ] = line[line.length - 1];
  const land = landmassAt(endX, endZ);
  if (!land) throw new Error('A river has to rise on land');
  const mouth = nearestCoastPoint(land, endX, endZ);
  const distance = Math.hypot(mouth[0] - endX, mouth[1] - endZ);
  const steps = Math.ceil(distance / ROAD_STEP);
  for (let step = 1; step <= steps; step++) {
    line.push([THREE.MathUtils.lerp(endX, mouth[0], step / steps), THREE.MathUtils.lerp(endZ, mouth[1], step / steps)]);
  }
  // Swings round to the coast instead of turning on the spot.
  for (let pass = 0; pass < 12; pass++) {
    for (let i = Math.max(1, line.length - 14); i < line.length - 1; i++) {
      line[i] = [(line[i - 1][0] + line[i + 1][0]) / 2, (line[i - 1][1] + line[i + 1][1]) / 2];
    }
  }
  const [beforeX, beforeZ] = line[Math.max(0, line.length - 4)];
  const run = Math.hypot(mouth[0] - beforeX, mouth[1] - beforeZ) || 1;
  return { line, mouth, seaward: [(mouth[0] - beforeX) / run, (mouth[1] - beforeZ) / run] };
}

const RIVER_LINES = RIVERS.map((river) => ({ ...traceRiver(river), width: river.width }));

/** Half the width of a river, `progress` of the way from its source to the sea. */
const riverReach = (width: number, progress: number) => (width / 2) * THREE.MathUtils.lerp(0.15, 1, Math.min(1, progress * 1.6) ** 0.7);

/** Where the water spills over the edge of the land: distance beyond the coast and height, down to the sea. */
const RIVER_MOUTH: [out: number, y: number][] = [
  [0.034, LAND_BASE_Y + 0.004],
  [0.053, LAND_BASE_Y - BEVEL + 0.004],
  [0.058, 0.004],
];

/** All rivers and lakes as one mesh. `aEdge` runs from 0 in midstream to 1 on the bank. */
function createInlandWater(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const sides: number[] = [];
  const edges: number[] = [];
  const indices: number[] = [];
  const vertex = ([x, z]: Ground, y: number, edge: number, side: [number, number, number], normal: [number, number, number]) => {
    positions.push(x, y, z);
    normals.push(...normal);
    sides.push(...side);
    edges.push(edge);
    return edges.length - 1;
  };

  for (const { line, mouth, seaward, width } of RIVER_LINES) {
    const last = line.length - 1;
    const cross = (point: Ground, y: number, [tx, tz]: Ground, reach: number, normal: [number, number, number]) => {
      const [slopeX, slopeZ] = groundSlope(...point);
      for (const across of [-1, 0, 1]) {
        const [sideX, sideZ] = [-tz * across * reach, tx * across * reach];
        vertex(point, y, across, [sideX, slopeX * sideX + slopeZ * sideZ, sideZ], normal);
      }
      const row = edges.length - 3;
      return (previous: number) => {
        for (const column of [0, 1]) {
          const [a, b, c, d] = [previous + column, previous + column + 1, row + column, row + column + 1];
          indices.push(a, b, c, c, b, d);
        }
      };
    };
    line.forEach((point, i) => {
      const [ax, az] = line[Math.max(0, i - 1)];
      const [bx, bz] = line[Math.min(last, i + 1)];
      const length = Math.hypot(bx - ax, bz - az) || 1;
      const [slopeX, slopeZ] = groundSlope(...point);
      const normal = new THREE.Vector3(-slopeX, 1, -slopeZ).normalize();
      const y = groundHeight(...point) + WATER_LIFT;
      const connect = cross(point, y, [(bx - ax) / length, (bz - az) / length], riverReach(width, i / last), normal.toArray());
      if (i > 0) connect(edges.length - 6);
    });
    RIVER_MOUTH.forEach(([out, y], i) => {
      const point: Ground = [mouth[0] + seaward[0] * out, mouth[1] + seaward[1] * out];
      const fall = (i + 1) / RIVER_MOUTH.length;
      const normal = new THREE.Vector3(seaward[0] * fall, 1.05 - fall, seaward[1] * fall).normalize();
      cross(point, y, seaward, (width / 2) * (1 + fall * 0.35), normal.toArray())(edges.length - 6);
    });
  }

  // The shore slopes down through a band of shallows into every lake.
  const up: [number, number, number] = [0, 1, 0];
  for (const lake of ALL_LAKES) {
    const { coast } = lake;
    const lakeY = groundHeight(...coast[0]) + WATER_LIFT;
    const shore = coast.map((point) => vertex(point, lakeY, 1, [0, 0, 0], up));
    const inner = coast.map(([x, z], i): Ground => {
      const [ax, az] = coast[(i + coast.length - 1) % coast.length];
      const [bx, bz] = coast[(i + 1) % coast.length];
      const length = Math.hypot(bx - ax, bz - az) || 1;
      const [nx, nz] = [-(bz - az) / length, (bx - ax) / length];
      // Narrow bays have no room for the full width.
      for (let depth = LAKE_SHALLOWS; depth > 0.01; depth *= 0.85) {
        const point: Ground = [x + nx * depth, z + nz * depth];
        if (isInside(lake, ...point) && coastDistance(lake, ...point) > depth * 0.86) return point;
      }
      return [x + nx * 0.01, z + nz * 0.01];
    });
    const deep = inner.map((point) => vertex(point, lakeY, 0, [0, 0, 0], up));
    coast.forEach((_, i) => {
      const next = (i + 1) % coast.length;
      indices.push(shore[i], deep[i], shore[next], shore[next], deep[i], deep[next]);
    });
    // Shapes live in XY: with y = -z, a counterclockwise triangle faces up.
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(inner.map(([x, z]) => new THREE.Vector2(x, -z)), [])) {
      indices.push(deep[a], deep[b], deep[c]);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(sides, 3));
  geometry.setAttribute('aEdge', new THREE.Float32BufferAttribute(edges, 1));
  geometry.setIndex(indices);
  return geometry;
}

const INLAND_WATER = createInlandWater();

const INLAND_WATER_LOOK: Record<TimeOfDay, { deep: string; shallow: string; bank: string; glint: string; glow: number }> = {
  day: { deep: '#1f9fd2', shallow: '#62cfe4', bank: '#efe3b8', glint: '#ffffff', glow: 0.16 },
  sunset: { deep: '#4f93ad', shallow: '#c9b183', bank: '#e0bd8c', glint: '#ffc27a', glow: 0.2 },
  night: { deep: '#22488c', shallow: '#4c7cc0', bank: '#5d7396', glint: '#bcd4ff', glow: 0.22 },
};

/* -------------------------------------------------------------------------------------------------
 * Lighthouses
 * ---------------------------------------------------------------------------------------------- */

interface Lighthouse {
  x: number;
  y: number;
  z: number;
  striped: boolean;
  /** Way the keeper's house faces: inland. */
  turn: number;
}

/** Room between the tower and the edge of the cliff, wherever the cape is broad enough. */
const LIGHTHOUSE_SETBACK = 0.095;

/** On top of the cape nearest to a GPS position. */
function capeLighthouse(name: string, lat: number, lng: number, striped: boolean): Lighthouse {
  const [x, z] = latLonToXZ(lat, lng);
  const lands = LANDMASSES.filter((land) => land.name === name);
  let best = { cost: Infinity, spot: [x, z] as Ground, coast: [x, z] as Ground };
  for (let dx = -0.4; dx <= 0.4; dx += 0.02) {
    for (let dz = -0.4; dz <= 0.4; dz += 0.02) {
      const spot: Ground = [x + dx, z + dz];
      const land = lands.find((candidate) => isInside(candidate, ...spot));
      if (!land) continue;
      const coast = nearestCoastPoint(land, ...spot);
      const edge = Math.hypot(coast[0] - spot[0], coast[1] - spot[1]);
      const cost = Math.hypot(dx, dz) + Math.max(0, LIGHTHOUSE_SETBACK - edge) * 6;
      if (cost < best.cost) best = { cost, spot, coast };
    }
  }
  if (best.cost === Infinity) throw new Error(`No cape of ${name} near ${lat}, ${lng}`);
  const { spot, coast } = best;
  return { x: spot[0], y: groundHeight(...spot), z: spot[1], striped, turn: Math.atan2(coast[1] - spot[1], spot[0] - coast[0]) };
}

/** On a rock of its own, out at sea. */
function reefLighthouse(lat: number, lng: number, striped: boolean): Lighthouse {
  const [x, z] = latLonToXZ(lat, lng);
  return { x, y: 0.16, z, striped, turn: Math.PI / 2 };
}

const LIGHTHOUSES: Lighthouse[] = [
  capeLighthouse('marado', 33.116, 126.268, false),
  reefLighthouse(35.082, 129.137, true), // Oryukdo, Busan
  capeLighthouse('kyushu', 30.994, 130.66, false), // Cape Sata
  capeLighthouse('shikoku', 33.247, 134.176, false), // Cape Muroto
  capeLighthouse('hokkaido', 41.815, 141.184, true), // Cape Esan, east of Hakodate
];

const LIGHTHOUSE_SCALE = 0.26;
/** Grows with the viewing distance, or it would vanish from the overview. */
const LIGHTHOUSE_GROWTH = { near: 8, far: 95, factor: 2.6 };
const LANTERN_Y = 0.745;

/** Tower, keeper's house and the rock below them, about one unit tall. The house stands towards +x. */
function createLighthouse(striped: boolean): THREE.BufferGeometry {
  const rock = new THREE.CylinderGeometry(0.34, 0.46, 1.7, 9, 5).toNonIndexed();
  const position = rock.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    // The same corner always moves the same way, so the facets stay closed.
    const rough = 1 + 0.1 * Math.sin(x * 23 + y * 9) * Math.sin(z * 19 - y * 13);
    position.setXYZ(i, x * rough + 0.06, y, z * rough);
  }
  rock.translate(0, -0.84, 0);
  rock.computeVertexNormals();

  const BANDS = 5;
  const HEIGHT = 0.66;
  const radius = (t: number) => THREE.MathUtils.lerp(0.125, 0.078, t);
  return buildModel([
    tint(rock, '#a3947c', 0.12),
    disc('#8fc27f', 0.31, 0.29, 0.06, 0.013, 0),
    cylinder('#d9d3c6', [0.15, 0.165, 0.035], 0, 0.005, 0),
    ...Array.from({ length: BANDS }, (_, band) =>
      cylinder(
        striped && band % 2 === 0 ? '#e0402f' : '#fbf8f1',
        [radius((band + 1) / BANDS), radius(band / BANDS), HEIGHT / BANDS],
        0,
        0.03 + (band * HEIGHT) / BANDS,
        0,
        18,
      ),
    ),
    box('#6b7a88', [0.02, 0.09, 0.05], 0.116, 0.035, 0),
    cylinder(striped ? '#fbf8f1' : '#4a5667', [0.112, 0.092, 0.03], 0, 0.685, 0, 18),
    ...Array.from({ length: 8 }, (_, i) => {
      const angle = (i / 8) * Math.PI * 2;
      return cylinder('#dfe5ea', [0.005, 0.005, 0.05], Math.cos(angle) * 0.102, 0.714, Math.sin(angle) * 0.102, 5);
    }),
    cylinder('#e0402f', [0, 0.085, 0.09], 0, 0.8, 0, 18),
    ball('#4a5667', 0.016, 0, 0.895, 0),
    clay('#fbf8f1', [0.16, 0.1, 0.13], 0.25, 0, 0.02),
    ...pitchedRoof({ slab: '#d9583f', gable: '#fbf8f1' }, [0.13, 0.06, 0.16], 0.018, 0.25, 0.1, 0.02, Math.PI / 2),
  ]);
}

const LIGHTHOUSE_TOWERS = [true, false].map((striped) => ({
  geometry: createLighthouse(striped),
  sites: LIGHTHOUSES.filter((lighthouse) => lighthouse.striped === striped),
}));

const LANTERN = buildModel([
  cylinder('#ffe9a8', [0.06, 0.06, 0.085], 0, 0.715, 0),
  box('#ffe7a3', [0.05, 0.035, 0.004], 0.25, 0.04, 0.086),
]);

const BEAM_LENGTH = 3.4;

/**
 * Two opposite beams and a halo around the lantern. Drawn on black for additive blending; nested shells
 * add up to a bright core with soft edges.
 */
const LIGHTHOUSE_BEAMS = (() => {
  const light = new THREE.Color('#ffc98c');
  const color = new THREE.Color();
  const shell = (source: THREE.BufferGeometry, brightness: (x: number) => number): Part => {
    const geometry = tint(source, '#000000');
    const position = geometry.getAttribute('position');
    const colors = geometry.getAttribute('color');
    for (let i = 0; i < position.count; i++) {
      color.copy(light).multiplyScalar(brightness(position.getX(i)));
      colors.setXYZ(i, color.r, color.g, color.b);
    }
    return geometry.translate(0, LANTERN_Y, 0);
  };
  return buildModel([
    ...[1, -1].flatMap((side) =>
      [0.36, 0.29, 0.22, 0.15, 0.09].map((spread) => {
        const cone = new THREE.CylinderGeometry(spread, 0.03, BEAM_LENGTH, 18, 6, true);
        cone.translate(0, BEAM_LENGTH / 2, 0);
        // Dips a little, towards the ships.
        cone.rotateZ(-side * (Math.PI / 2 + 0.05));
        return shell(cone, (x) => 0.024 * Math.max(0, 1 - Math.abs(x) / BEAM_LENGTH) ** 1.8);
      }),
    ),
    ...[0.09, 0.12, 0.15, 0.18, 0.21, 0.24].map((radius) => shell(new THREE.IcosahedronGeometry(radius, 3), () => 0.012)),
  ]);
})();

const BEAM_MATERIAL = new THREE.MeshBasicMaterial({
  vertexColors: true,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  fog: false,
  toneMapped: false,
});

const BEAM_STRENGTH: Record<TimeOfDay, number> = { day: 0, sunset: 0.75, night: 1 };

const lighthouseObject = new THREE.Object3D();

function Lighthouses({ timeOfDay, lit }: { timeOfDay: TimeOfDay; lit: boolean }) {
  const towers = useRef<(THREE.InstancedMesh | null)[]>([]);
  const lanterns = useRef<THREE.InstancedMesh>(null);
  const beams = useRef<THREE.InstancedMesh>(null);

  useFrame(({ camera, clock }) => {
    const { near, far, factor } = LIGHTHOUSE_GROWTH;
    const pose = ({ x, y, z }: Lighthouse, turn: number) => {
      const distance = Math.hypot(camera.position.x - x, camera.position.y - y, camera.position.z - z);
      lighthouseObject.position.set(x, y, z);
      lighthouseObject.rotation.y = turn;
      lighthouseObject.scale.setScalar(
        LIGHTHOUSE_SCALE * THREE.MathUtils.lerp(1, factor, THREE.MathUtils.smoothstep(distance, near, far)),
      );
      lighthouseObject.updateMatrix();
      return lighthouseObject.matrix;
    };
    LIGHTHOUSE_TOWERS.forEach(({ sites }, index) => {
      const mesh = towers.current[index];
      if (!mesh) return;
      sites.forEach((lighthouse, i) => mesh.setMatrixAt(i, pose(lighthouse, lighthouse.turn)));
      mesh.instanceMatrix.needsUpdate = true;
    });
    LIGHTHOUSES.forEach((lighthouse, i) => {
      lanterns.current?.setMatrixAt(i, pose(lighthouse, lighthouse.turn));
      beams.current?.setMatrixAt(i, pose(lighthouse, clock.elapsedTime * 0.55 + i * 1.9));
    });
    for (const mesh of [lanterns.current, beams.current]) if (mesh) mesh.instanceMatrix.needsUpdate = true;
    // Squeezed into a few pixels, the beams would glare on the overview.
    const zoomedOut = THREE.MathUtils.smoothstep(camera.position.y, near, far);
    const strength = lit ? Math.max(BEAM_STRENGTH[timeOfDay], 0.65) : 0;
    BEAM_MATERIAL.color.setScalar(strength * THREE.MathUtils.lerp(1, 0.4, zoomedOut));
  });

  return (
    <>
      {LIGHTHOUSE_TOWERS.map(({ geometry, sites }, index) => (
        <instancedMesh
          key={index}
          ref={(mesh) => {
            towers.current[index] = mesh;
          }}
          args={[geometry, SOLID_MATERIAL, sites.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      ))}
      <instancedMesh
        ref={lanterns}
        args={[LANTERN, undefined, LIGHTHOUSES.length]}
        material={lampMaterial(lit)}
        frustumCulled={false}
      />
      <instancedMesh
        ref={beams}
        args={[LIGHTHOUSE_BEAMS, BEAM_MATERIAL, LIGHTHOUSES.length]}
        visible={lit}
        renderOrder={2}
        frustumCulled={false}
      />
    </>
  );
}

/* -------------------------------------------------------------------------------------------------
 * Scattered towns and forests
 * ---------------------------------------------------------------------------------------------- */

interface Placement {
  x: number;
  z: number;
  scale: number;
  turn: number;
}

/** Spatial hash: thousands of "is anything closer than r?" checks stay instant. */
class NeighborGrid {
  private readonly cells = new Map<string, Ground[]>();

  constructor(private readonly size: number) {}

  add(x: number, z: number) {
    const key = `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;
    const cell = this.cells.get(key);
    if (cell) cell.push([x, z]);
    else this.cells.set(key, [[x, z]]);
  }

  /** `radius` must not exceed the cell size. */
  hasWithin(x: number, z: number, radius: number): boolean {
    const column = Math.floor(x / this.size);
    const row = Math.floor(z / this.size);
    for (let i = column - 1; i <= column + 1; i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        if (this.cells.get(`${i},${j}`)?.some(([px, pz]) => Math.hypot(px - x, pz - z) < radius)) return true;
      }
    }
    return false;
  }
}

/** Roads, railways and river banks, which nothing may stand on. */
const reserved = new NeighborGrid(0.25);
CORRIDORS.forEach(({ line }) => line.forEach(([x, z]) => reserved.add(x, z)));
RIVER_LINES.forEach(({ line, width }) =>
  line.forEach(([x, z], i) => {
    const [ax, az] = line[Math.max(0, i - 1)];
    const [bx, bz] = line[Math.min(line.length - 1, i + 1)];
    const reach = riverReach(width, i / (line.length - 1)) / (Math.hypot(bx - ax, bz - az) || 1);
    for (const across of [-reach, 0, reach]) reserved.add(x - (bz - az) * across, z + (bx - ax) * across);
  }),
);
ALL_LAKES.forEach((lake) => lake.coast.forEach(([x, z]) => reserved.add(x, z)));

/** True where a road, a river or a lake lies within `radius`. */
const isReserved = (x: number, z: number, radius: number) =>
  reserved.hasWithin(x, z, radius) || ALL_LAKES.some((lake) => isInside(lake, x, z));

const occupied = new NeighborGrid(0.4);
LIGHTHOUSES.forEach(({ x, z }) => occupied.add(x, z));

interface Town {
  center: [lat: number, lng: number];
  houses: number;
  radius: number;
  scale: number;
}

const TOWNS: Town[] = [
  // Korea
  { center: [37.55, 126.99], houses: 90, radius: 0.5, scale: 0.13 },
  { center: [37.55, 127.0], houses: 46, radius: 1.05, scale: 0.26 },
  { center: [37.45, 126.7], houses: 18, radius: 0.4, scale: 0.32 },
  { center: [37.27, 127.02], houses: 14, radius: 0.4, scale: 0.32 },
  { center: [36.35, 127.39], houses: 16, radius: 0.45, scale: 0.34 },
  { center: [35.87, 128.6], houses: 20, radius: 0.5, scale: 0.34 },
  { center: [35.16, 129.05], houses: 60, radius: 0.5, scale: 0.18 },
  { center: [35.82, 127.15], houses: 10, radius: 0.34, scale: 0.3 },
  { center: [37.76, 128.88], houses: 8, radius: 0.28, scale: 0.28 },
  { center: [38.2, 128.56], houses: 6, radius: 0.24, scale: 0.26 },
  { center: [35.16, 126.85], houses: 14, radius: 0.4, scale: 0.34 },
  { center: [33.49, 126.53], houses: 7, radius: 0.28, scale: 0.3 },
  // Kyushu
  { center: [33.583, 130.405], houses: 46, radius: 0.34, scale: 0.15 },
  { center: [33.5, 130.5], houses: 14, radius: 0.32, scale: 0.18 },
  { center: [33.86, 130.82], houses: 18, radius: 0.36, scale: 0.26 },
  { center: [33.31, 130.52], houses: 9, radius: 0.26, scale: 0.24 },
  { center: [32.8, 130.72], houses: 34, radius: 0.32, scale: 0.16 },
  { center: [32.95, 131.1], houses: 7, radius: 0.2, scale: 0.18 },
  { center: [33.077, 131.14], houses: 6, radius: 0.09, scale: 0.13 },
  { center: [33.265, 131.36], houses: 12, radius: 0.22, scale: 0.13 },
  { center: [33.272, 131.488], houses: 14, radius: 0.13, scale: 0.12 },
  { center: [33.235, 131.6], houses: 12, radius: 0.26, scale: 0.24 },
  { center: [32.75, 129.88], houses: 10, radius: 0.28, scale: 0.26 },
  { center: [31.6, 130.55], houses: 10, radius: 0.26, scale: 0.26 },
  { center: [31.91, 131.42], houses: 8, radius: 0.26, scale: 0.26 },
  { center: [34.2, 129.29], houses: 3, radius: 0.16, scale: 0.26 },
  // Western Honshu and Shikoku
  { center: [34.4, 132.46], houses: 16, radius: 0.45, scale: 0.36 },
  { center: [34.66, 133.92], houses: 12, radius: 0.36, scale: 0.34 },
  { center: [33.84, 132.77], houses: 9, radius: 0.35, scale: 0.36 },
  { center: [34.32, 134.04], houses: 8, radius: 0.3, scale: 0.32 },
  { center: [35.46, 133.06], houses: 7, radius: 0.28, scale: 0.32 },
  // Kansai: small houses among the landmarks, larger ones in the suburbs
  { center: [34.68, 135.5], houses: 90, radius: 0.55, scale: 0.17 },
  { center: [34.7, 135.55], houses: 36, radius: 1.0, scale: 0.32 },
  { center: [34.7, 135.2], houses: 22, radius: 0.32, scale: 0.18 },
  { center: [35.0, 135.76], houses: 60, radius: 0.42, scale: 0.15 },
  { center: [34.68, 135.82], houses: 12, radius: 0.26, scale: 0.18 },
  // Chubu
  { center: [35.17, 136.9], houses: 44, radius: 0.55, scale: 0.24 },
  { center: [36.56, 136.65], houses: 14, radius: 0.32, scale: 0.26 },
  { center: [36.26, 136.9], houses: 6, radius: 0.12, scale: 0.15 },
  { center: [34.97, 138.38], houses: 9, radius: 0.3, scale: 0.3 },
  { center: [36.65, 138.19], houses: 8, radius: 0.3, scale: 0.32 },
  { center: [37.9, 139.04], houses: 12, radius: 0.36, scale: 0.34 },
  // Kanto
  { center: [35.68, 139.75], houses: 130, radius: 0.55, scale: 0.16 },
  { center: [35.7, 139.65], houses: 70, radius: 1.3, scale: 0.34 },
  { center: [35.45, 139.6], houses: 26, radius: 0.4, scale: 0.24 },
  { center: [35.66, 138.57], houses: 9, radius: 0.28, scale: 0.26 },
  // Tohoku
  { center: [38.26, 140.87], houses: 16, radius: 0.42, scale: 0.36 },
  { center: [39.7, 141.14], houses: 8, radius: 0.32, scale: 0.34 },
  { center: [40.82, 140.74], houses: 8, radius: 0.32, scale: 0.34 },
  // Hokkaido
  { center: [43.06, 141.35], houses: 48, radius: 0.6, scale: 0.24 },
  { center: [41.8, 140.75], houses: 12, radius: 0.3, scale: 0.26 },
  { center: [43.77, 142.37], houses: 12, radius: 0.36, scale: 0.32 },
  { center: [42.92, 143.2], houses: 8, radius: 0.32, scale: 0.34 },
  // Okinawa
  { center: [26.22, 127.7], houses: 22, radius: 0.3, scale: 0.17 },
  { center: [26.33, 127.79], houses: 10, radius: 0.24, scale: 0.18 },
  { center: [26.6, 127.98], houses: 6, radius: 0.2, scale: 0.18 },
  // Smaller cities and the outer islands
  { center: [35.84, 129.21], houses: 9, radius: 0.28, scale: 0.28 },
  { center: [34.76, 127.67], houses: 8, radius: 0.24, scale: 0.26 },
  { center: [24.36, 124.16], houses: 5, radius: 0.16, scale: 0.18 },
  { center: [24.8, 125.29], houses: 5, radius: 0.16, scale: 0.18 },
  { center: [38.02, 138.37], houses: 5, radius: 0.18, scale: 0.22 },
  { center: [34.34, 134.89], houses: 5, radius: 0.18, scale: 0.22 },
];

const COAST_CLEARANCE = 0.05;

const HOUSES: Placement[] = TOWNS.flatMap(({ center, houses, radius, scale }, town) => {
  const random = seededRandom(town + 100);
  const [centerX, centerZ] = latLonToXZ(...center);
  const gap = scale * 0.3;
  const placed: Placement[] = [];
  for (let attempt = 0; attempt < houses * 30 && placed.length < houses; attempt++) {
    const angle = random() * Math.PI * 2;
    const reach = radius * random() ** 0.7;
    const x = centerX + Math.cos(angle) * reach;
    const z = centerZ + Math.sin(angle) * reach;
    const size = scale * (0.8 + random() * 0.4);
    const land = landmassAt(x, z);
    if (
      land &&
      coastDistance(land, x, z) > COAST_CLEARANCE &&
      landmarkClearance(x, z) > size * 0.16 + 0.015 &&
      !isReserved(x, z, size * 0.16 + 0.012) &&
      !occupied.hasWithin(x, z, gap)
    ) {
      occupied.add(x, z);
      placed.push({ x, z, scale: size, turn: Math.round(random() * 4) * (Math.PI / 2) + 0.2 });
    }
  }
  return placed;
});

function createHouse(wall: string, roof: string): THREE.BufferGeometry {
  return buildModel([
    clay(wall, [0.24, 0.2, 0.18], 0, -0.05, 0),
    ...pitchedRoof({ slab: roof, gable: wall }, [0.18, 0.09, 0.23], 0.03, 0, 0.145, 0, Math.PI / 2),
    box('#a4673f', [0.045, 0.085, 0.01], 0, 0, 0.09),
  ]);
}

function createTower(wall: string, trim: string): THREE.BufferGeometry {
  return buildModel([
    clay(wall, [0.18, 0.4, 0.18], 0, -0.05, 0),
    ...[0.08, 0.15, 0.22, 0.29].map((y) => box(trim, [0.184, 0.022, 0.184], 0, y, 0)),
    box(trim, [0.08, 0.035, 0.08], 0.02, 0.345, 0),
  ]);
}

const HOUSE_WINDOWS = buildModel([
  box('#ffe7a3', [0.05, 0.05, 0.01], -0.072, 0.05, 0.089),
  box('#ffe7a3', [0.05, 0.05, 0.01], 0.072, 0.05, 0.089),
]);
const TOWER_WINDOWS = buildModel(
  [0.082, 0.152, 0.222, 0.292].map((y) => box('#ffe7a3', [0.187, 0.017, 0.12], 0, y, 0)),
);

const HOUSE_VARIANTS = [
  { geometry: createHouse('#fff4e2', '#e07a5a'), windows: HOUSE_WINDOWS },
  { geometry: createTower('#f7f5f0', '#a9c6dc'), windows: TOWER_WINDOWS },
  { geometry: createHouse('#f5f8fb', '#5c8fb3'), windows: HOUSE_WINDOWS },
].map((variant, index) => ({ ...variant, items: HOUSES.filter((_, i) => i % 3 === index) }));

interface Forest {
  land: string;
  count: number;
  scale: number;
}

const FORESTS: Forest[] = [
  { land: 'korea-mainland', count: 420, scale: 0.42 },
  { land: 'jeju', count: 20, scale: 0.32 },
  { land: 'kyushu', count: 420, scale: 0.34 },
  { land: 'tsushima', count: 12, scale: 0.3 },
  { land: 'korea-island', count: 16, scale: 0.34 },
  { land: 'ulleungdo', count: 5, scale: 0.26 },
  { land: 'japan-island', count: 70, scale: 0.32 },
  { land: 'shikoku', count: 130, scale: 0.44 },
  { land: 'honshu', count: 850, scale: 0.5 },
  { land: 'hokkaido', count: 540, scale: 0.52 },
  { land: 'okinawa', count: 46, scale: 0.3 },
  { land: 'ganghwa', count: 8, scale: 0.26 },
  { land: 'baengnyeongdo', count: 6, scale: 0.24 },
  { land: 'awaji', count: 16, scale: 0.3 },
  { land: 'sado', count: 18, scale: 0.32 },
  { land: 'miyako', count: 8, scale: 0.24 },
  { land: 'ishigaki', count: 14, scale: 0.26 },
];

/** Bare rock and snow start here. */
const TREE_LINE = 0.36;

type TreeKind = 'pine' | 'round' | 'sakura' | 'maple' | 'snowy' | 'palm';

interface Tree extends Placement {
  kind: TreeKind;
}

/** Saplings around the landmarks: a full-size tree would tower over a miniature castle. */
const treeSize = (scale: number, x: number, z: number) =>
  scale * THREE.MathUtils.lerp(0.3, 1, THREE.MathUtils.smoothstep(landmarkClearance(x, z), 0.1, 1.2));

/** Claims the spot for a tree, unless something else is in the way. */
function claimSpot(land: Landmass, x: number, z: number, size: number): boolean {
  if (
    landmarkClearance(x, z) <= 0.04 + size * 0.2 ||
    groundHeight(x, z) >= LAND_BASE_Y + TREE_LINE ||
    coastDistance(land, x, z) <= 0.03 + size * 0.2 ||
    isReserved(x, z, size * 0.2 + 0.02) ||
    occupied.hasWithin(x, z, size * 0.42)
  ) {
    return false;
  }
  occupied.add(x, z);
  return true;
}

/** A place known for one kind of tree. */
interface Grove {
  kind: TreeKind;
  center: [lat: number, lng: number];
  /** In scene units. */
  radius: number;
  count: number;
  scale: number;
}

const GROVES: Grove[] = [
  // Autumn leaves
  { kind: 'maple', center: [35.03, 135.65], radius: 0.45, count: 26, scale: 0.36 }, // Arashiyama, Kyoto
  { kind: 'maple', center: [35.08, 135.8], radius: 0.4, count: 20, scale: 0.34 }, // Ohara, Kyoto
  { kind: 'maple', center: [36.75, 139.55], radius: 1.05, count: 58, scale: 0.46 }, // Nikko
  { kind: 'maple', center: [35.86, 139.1], radius: 0.7, count: 30, scale: 0.42 }, // Okutama and Chichibu
  { kind: 'maple', center: [38.05, 128.36], radius: 0.95, count: 52, scale: 0.38 }, // Seoraksan
  { kind: 'maple', center: [37.72, 128.5], radius: 0.8, count: 34, scale: 0.38 }, // Odaesan, Gangwon
  { kind: 'maple', center: [35.33, 127.7], radius: 1.15, count: 60, scale: 0.36 }, // Jirisan
  { kind: 'maple', center: [35.78, 129.32], radius: 0.42, count: 22, scale: 0.34 }, // Tohamsan, Gyeongju
  // Cherry blossoms
  { kind: 'sakura', center: [32.82, 130.72], radius: 0.6, count: 30, scale: 0.32 }, // Kumamoto
  { kind: 'sakura', center: [35.86, 129.19], radius: 0.45, count: 24, scale: 0.34 }, // Gyeongju
  { kind: 'sakura', center: [35.17, 128.7], radius: 0.45, count: 26, scale: 0.34 }, // Jinhae
  { kind: 'sakura', center: [35.22, 129.08], radius: 0.45, count: 16, scale: 0.32 }, // Busan
  { kind: 'sakura', center: [34.98, 135.74], radius: 0.6, count: 28, scale: 0.34 }, // Kyoto
  { kind: 'sakura', center: [35.7, 139.7], radius: 0.95, count: 40, scale: 0.38 }, // Tokyo
  { kind: 'sakura', center: [41.82, 140.74], radius: 0.5, count: 26, scale: 0.38 }, // Hakodate
];

function plantGrove({ kind, center, radius, count, scale }: Grove, seed: number): Tree[] {
  const random = seededRandom(seed + 900);
  const [centerX, centerZ] = latLonToXZ(...center);
  const trees: Tree[] = [];
  for (let attempt = 0; attempt < count * 30 && trees.length < count; attempt++) {
    const angle = random() * Math.PI * 2;
    // Thins out towards the edge of the grove.
    const reach = radius * random() ** 0.75;
    const x = centerX + Math.cos(angle) * reach;
    const z = centerZ + Math.sin(angle) * reach;
    const land = landmassAt(x, z);
    const size = treeSize(scale * (0.75 + random() * 0.5), x, z);
    if (land && claimSpot(land, x, z, size)) trees.push({ kind, x, z, scale: size, turn: random() * Math.PI * 2 });
  }
  return trees;
}

/** Palms along the beaches. */
const PALM_COASTS: { land: string; count: number; scale: number }[] = [
  { land: 'jeju', count: 56, scale: 0.36 },
  { land: 'okinawa', count: 70, scale: 0.3 },
  { land: 'miyako', count: 8, scale: 0.22 },
  { land: 'ishigaki', count: 14, scale: 0.22 },
];

function plantPalms({ land: name, count, scale }: (typeof PALM_COASTS)[number], seed: number): Tree[] {
  const random = seededRandom(seed + 1300);
  const lands = LANDMASSES.filter((land) => land.name === name);
  const trees: Tree[] = [];
  for (let attempt = 0; attempt < count * 40 && trees.length < count; attempt++) {
    const land = lands[attempt % lands.length];
    const x = THREE.MathUtils.lerp(land.min[0], land.max[0], random());
    const z = THREE.MathUtils.lerp(land.min[1], land.max[1], random());
    if (!isInside(land, x, z) || coastDistance(land, x, z) > 0.2) continue;
    const size = treeSize(scale * (0.8 + random() * 0.45), x, z);
    if (claimSpot(land, x, z, size)) trees.push({ kind: 'palm', x, z, scale: size, turn: random() * Math.PI * 2 });
  }
  return trees;
}

/** Groves color the wild trees around them as well, so that they have no hard edge. */
function treeKind(x: number, z: number, index: number, chance: number): TreeKind {
  if (z > SUBTROPICS_MIN_Z) return index % 4 === 0 ? 'round' : 'palm';
  const grove = GROVES.find(({ center, radius }) => {
    const [centerX, centerZ] = latLonToXZ(...center);
    return Math.hypot(centerX - x, centerZ - z) < radius * (0.6 + chance);
  });
  if (grove) return grove.kind;
  if (z < HOKKAIDO_MAX_Z) return index % 7 === 0 ? 'pine' : 'snowy';
  // Elsewhere, cherry trees gather around the landmarks and are a rare accent in the wild.
  const accent = landmarkClearance(x, z) < 0.9 ? 3 : 17;
  if (index % accent === 0) return 'sakura';
  return index % 5 < 3 ? 'pine' : 'round';
}

function plantForest({ land: name, count, scale }: Forest, seed: number): Tree[] {
  const random = seededRandom(seed + 500);
  const lands = LANDMASSES.filter((land) => land.name === name);
  const trees: Tree[] = [];
  for (let attempt = 0; attempt < count * 40 && trees.length < count; attempt++) {
    const land = lands[attempt % lands.length];
    const x = THREE.MathUtils.lerp(land.min[0], land.max[0], random());
    const z = THREE.MathUtils.lerp(land.min[1], land.max[1], random());
    // Groves with clearings in between read better than evenly sprinkled trees.
    const grove = Math.sin(x * 1.9 + Math.sin(z * 1.3) * 1.6) * Math.sin(z * 2.1 + Math.sin(x * 1.1) * 1.4);
    if (grove < random() * 0.9 - 0.45 || !isInside(land, x, z)) continue;
    const size = treeSize(scale * (0.75 + random() * 0.5), x, z);
    if (claimSpot(land, x, z, size)) {
      trees.push({ kind: treeKind(x, z, trees.length, random()), x, z, scale: size, turn: random() * Math.PI * 2 });
    }
  }
  return trees;
}

/** The famous groves come first, before the wild forests take up the room. */
const TREES: Tree[] = [...GROVES.flatMap(plantGrove), ...PALM_COASTS.flatMap(plantPalms), ...FORESTS.flatMap(plantForest)];

/** Each part of the country is drawn on its own, so that close-ups skip all the others. */
function chunkOf({ x, z }: Placement): number {
  if (z > SUBTROPICS_MIN_Z) return 0;
  if (z < HOKKAIDO_MAX_Z) return 1;
  if (z < -20 && x > 40) return 2;
  return x < 0 ? 3 : x < 15 ? 4 : x < 42 ? 5 : 6;
}

function intoChunks<Item extends Placement>(items: Item[]): Item[][] {
  const chunks = new Map<number, Item[]>();
  for (const item of items) {
    const chunk = chunks.get(chunkOf(item));
    if (chunk) chunk.push(item);
    else chunks.set(chunkOf(item), [item]);
  }
  return [...chunks.values()];
}

const mapleTree = (): Part[] => [
  cylinder('#6b4438', [0.022, 0.038, 0.2], 0, 0, 0, 6),
  ball('#f2663a', 0.15, 0, 0.29, 0, 0.88),
  ball('#e64a30', 0.115, 0.1, 0.24, 0.05, 0.85),
  ball('#ffa03f', 0.105, -0.1, 0.25, 0.03, 0.85),
  ball('#ffb84a', 0.09, 0.03, 0.39, -0.02, 0.85),
  ball('#ee5232', 0.085, -0.03, 0.25, 0.11, 0.85),
  ball('#f98a3c', 0.08, 0.02, 0.26, -0.12, 0.85),
];

const TREE_MODELS: Record<TreeKind, THREE.BufferGeometry> = {
  pine: buildModel(pineTree()),
  round: buildModel(roundTree()),
  sakura: buildModel(sakuraTree()),
  maple: buildModel(mapleTree()),
  snowy: buildModel(snowyPine()),
  palm: buildModel(palmTree()),
};

/** Shades multiplied onto the paint of a model, so that no two neighbours look quite the same. */
const LEAF_SHADES = ['#ffffff', '#f1ffe2', '#dcefe2', '#fff3d2', '#e6f2ea'];
const TREE_SHADES: Record<TreeKind, string[]> = {
  pine: LEAF_SHADES,
  round: LEAF_SHADES,
  sakura: ['#ffffff', '#fff0f5', '#ffe3ec'],
  // Amber, vermilion and crimson
  maple: ['#ffffff', '#ffd9c4', '#f7a596', '#ffeec2', '#d98078'],
  snowy: ['#ffffff', '#eaf4ff', '#dcebf5'],
  palm: LEAF_SHADES,
};

/** Of their own, because instances with shades need another shader than those without. */
const TREE_MATERIAL = SOLID_MATERIAL.clone();

const TREE_GROUPS = (Object.keys(TREE_MODELS) as TreeKind[]).flatMap((kind) =>
  intoChunks(TREES.filter((tree) => tree.kind === kind)).map((items) => ({
    geometry: TREE_MODELS[kind],
    shades: TREE_SHADES[kind],
    items,
  })),
);

const HOUSE_GROUPS = HOUSE_VARIANTS.flatMap(({ geometry, windows, items }) =>
  intoChunks(items).map((chunk) => ({ geometry, windows, items: chunk })),
);

function Scatter({
  geometry,
  items,
  material = SOLID_MATERIAL,
  shadows = true,
  shades,
}: {
  geometry: THREE.BufferGeometry;
  items: Placement[];
  material?: THREE.Material;
  shadows?: boolean;
  shades?: string[];
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    if (!mesh.current) return;
    const object = new THREE.Object3D();
    items.forEach(({ x, z, scale, turn }, index) => {
      object.position.set(x, groundHeight(x, z) - 0.002, z);
      object.rotation.y = turn;
      object.scale.setScalar(scale);
      object.updateMatrix();
      mesh.current?.setMatrixAt(index, object.matrix);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  }, [items]);

  useLayoutEffect(() => {
    if (!mesh.current || !shades) return;
    const colors = shades.map((shade) => new THREE.Color(shade));
    // Turns are random already.
    items.forEach(({ turn }, index) => mesh.current?.setColorAt(index, colors[Math.floor(turn * 1000) % colors.length]));
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [items, shades]);

  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, items.length]}
      geometry={geometry}
      material={material}
      castShadow={shadows}
      receiveShadow={shadows}
    />
  );
}

/* -------------------------------------------------------------------------------------------------
 * Ocean
 * ---------------------------------------------------------------------------------------------- */

const OCEAN_SIZE = 640;

interface OceanLook {
  deep: string;
  shallow: string;
  foam: number;
  glow: number;
  sparkle: string;
  /** Color of the light that the waves catch, and how much of it. */
  glint: string;
  shimmer: number;
  /** Strength of the sun's reflection. */
  sheen: number;
  /** Meridians and parallels. */
  grid: string;
  gridOpacity: number;
}

const OCEAN_LOOK: Record<TimeOfDay, OceanLook> = {
  day: {
    deep: '#2fb2d3', shallow: '#74e5dc', foam: 0.5, glow: 0.34, sparkle: '#ffffff',
    glint: '#dffcff', shimmer: 0.34, sheen: 0.4, grid: '#ffffff', gridOpacity: 0.08,
  },
  sunset: {
    deep: '#4a9fb5', shallow: '#9ad6c8', foam: 0.4, glow: 0.28, sparkle: '#ffe2b0',
    glint: '#ffc58a', shimmer: 0.3, sheen: 0.9, grid: '#ffe6c8', gridOpacity: 0.1,
  },
  night: {
    deep: '#33607a', shallow: '#5b9fae', foam: 0.16, glow: 0.12, sparkle: '#bcd4ff',
    glint: '#8fb4ff', shimmer: 0.16, sheen: 0.8, grid: '#a9c8ff', gridOpacity: 0.12,
  },
};

/** Width of the shallow-water halo around every coast. */
const SHALLOWS_WIDTH = 1.3;
/** Square on the ground plane covered by the shore map, from Hokkaido down to Ishigaki. */
const SHORE_MAP = { x: -47, z: -77.5, size: 150, pixels: 3072 };

/**
 * Closeness to the nearest coast: 1 at the shoreline, 0 from `SHALLOWS_WIDTH` outwards. Stroking the
 * coastlines with ever narrower, brighter lines is a cheap way to draw that distance field.
 */
function createShoreMap(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SHORE_MAP.pixels;
  const context = canvas.getContext('2d');
  if (context) {
    const unit = SHORE_MAP.pixels / SHORE_MAP.size;
    context.fillStyle = '#000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.beginPath();
    for (const { coast } of LANDMASSES) {
      coast.forEach(([x, z], index) => {
        const px = (x - SHORE_MAP.x) * unit;
        const py = (z - SHORE_MAP.z) * unit;
        if (index === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
      });
      context.closePath();
    }
    context.lineJoin = 'round';
    const STEPS = 48;
    for (let step = 1; step <= STEPS; step++) {
      const closeness = step / STEPS;
      const level = Math.round(closeness * 255);
      context.strokeStyle = `rgb(${level}, ${level}, ${level})`;
      context.lineWidth = Math.max(1, 2 * SHALLOWS_WIDTH * (1 - closeness) * unit);
      context.stroke();
    }
    context.fillStyle = '#fff';
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  return texture;
}

/**
 * Seamless tile of water: the slope of small waves in red and green, and in blue the bright web that
 * sunlight draws through them.
 */
function createRippleTexture(): THREE.CanvasTexture {
  const SIZE = 256;
  const CELLS = 7;
  const random = seededRandom(11);
  const focal = Array.from({ length: CELLS * CELLS }, (): Ground => [random(), random()]);
  // Whole numbers of waves across the tile, so that it repeats.
  const waves = Array.from({ length: 14 }, () => ({
    kx: Math.round((random() - 0.5) * 14),
    kz: Math.round((random() - 0.5) * 14) || 3,
    phase: random() * Math.PI * 2,
  }));

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (context) {
    const image = context.createImageData(SIZE, SIZE);
    for (let row = 0; row < SIZE; row++) {
      for (let column = 0; column < SIZE; column++) {
        const [u, v] = [column / SIZE, row / SIZE];
        let slopeX = 0;
        let slopeZ = 0;
        for (const { kx, kz, phase } of waves) {
          const slope = Math.cos((u * kx + v * kz) * Math.PI * 2 + phase) / Math.hypot(kx, kz);
          slopeX += slope * kx;
          slopeZ += slope * kz;
        }

        // Light gathers halfway between neighbouring cells.
        const cellX = Math.floor(u * CELLS);
        const cellZ = Math.floor(v * CELLS);
        let nearest = Infinity;
        let second = Infinity;
        for (let i = cellX - 1; i <= cellX + 1; i++) {
          for (let j = cellZ - 1; j <= cellZ + 1; j++) {
            const [px, pz] = focal[((j + CELLS) % CELLS) * CELLS + ((i + CELLS) % CELLS)];
            const distance = Math.hypot(i + px - u * CELLS, j + pz - v * CELLS);
            if (distance < nearest) [nearest, second] = [distance, nearest];
            else if (distance < second) second = distance;
          }
        }
        const web = (1 - THREE.MathUtils.smoothstep(second - nearest, 0, 0.34)) ** 1.6;

        const offset = (row * SIZE + column) * 4;
        image.data[offset] = 127.5 + slopeX * 26;
        image.data[offset + 1] = 127.5 + slopeZ * 26;
        image.data[offset + 2] = web * 255;
        image.data[offset + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** Shared by the ocean, the rivers and the lakes. */
const rippleUniforms = {
  uRipples: { value: createRippleTexture() },
  /** Scroll offsets of the two layers of ripples. */
  uDrift: { value: new THREE.Vector4() },
};

const RIPPLE_PARS = `
      uniform sampler2D uRipples;
      uniform vec4 uDrift;
      // Slope of the waves in xy, web of light in z. Two layers sliding across each other never seem to repeat.
      vec3 ripples(vec2 at) {
        vec3 a = texture2D(uRipples, at + uDrift.xy).rgb;
        vec3 b = texture2D(uRipples, mat2(0.8, 0.6, -0.6, 0.8) * at * 0.83 + uDrift.zw).rgb;
        return vec3(a.xy + b.xy - 1.0, min(a.z, b.z));
      }`;

const oceanUniforms = {
  uTime: { value: 0 },
  uShore: { value: createShoreMap() },
  uShallow: { value: new THREE.Color() },
  uFoam: { value: 0 },
  uGlint: { value: new THREE.Color() },
  uGrid: { value: new THREE.Color() },
  uGridOpacity: { value: 0 },
  uSheen: { value: 1 },
};

const glsl = (value: number) => value.toFixed(6);

const OCEAN_MATERIAL = new THREE.MeshStandardMaterial({ roughness: 0.42 });
OCEAN_MATERIAL.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, oceanUniforms, rippleUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vSea;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = (modelMatrix * vec4(position, 1.0)).xz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec2 vSea;
      uniform float uTime;
      uniform sampler2D uShore;
      uniform vec3 uShallow;
      uniform float uFoam;
      uniform vec3 uGlint;
      uniform vec3 uGrid;
      uniform float uGridOpacity;
      uniform float uSheen;
      ${RIPPLE_PARS}`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float swell = sin(vSea.x * 0.55 + uTime * 0.35 + sin(vSea.y * 0.45 + uTime * 0.2) * 1.4);
      float seaDistance = distance(vSea, cameraPosition.xz);
      float eyeDistance = length(vViewPosition);
      float seaFade = 1.0 - smoothstep(45.0, 140.0, seaDistance);
      diffuseColor.rgb *= 1.0 + swell * 0.04 * seaFade;

      vec2 shoreUv = (vSea - vec2(${SHORE_MAP.x.toFixed(1)}, ${SHORE_MAP.z.toFixed(1)})) / ${SHORE_MAP.size.toFixed(1)};
      float shore = texture2D(uShore, shoreUv).r;

      // Ripples up close, broad waves from afar: each fades out before it gets too fine to see.
      vec3 fine = ripples(vSea / 2.1) * (1.0 - smoothstep(6.0, 24.0, eyeDistance));
      vec3 broad = ripples(vSea / 15.0) * smoothstep(5.0, 24.0, eyeDistance) * (1.0 - smoothstep(70.0, 190.0, eyeDistance));
      float web = fine.z * (0.5 + shore * 0.3) + broad.z * 0.7;

      // Meridians and parallels every two degrees, engraved into the deep sea as on a globe.
      vec2 degrees2 = vec2(
        vSea.x / ${glsl(GEO_SCALE)} + ${glsl(GEO_ORIGIN_LNG)},
        degrees(2.0 * atan(exp(${glsl(mercatorY(GEO_ORIGIN_LAT))} - vSea.y / ${glsl((GEO_SCALE * 180) / Math.PI)}))) - 90.0
      ) / 2.0;
      vec2 gridPixel = fwidth(degrees2);
      vec2 gridLine = 1.0 - smoothstep(0.5, 1.4, abs(fract(degrees2 - 0.5) - 0.5) / gridPixel);
      gridLine *= 1.0 - smoothstep(0.02, 0.08, gridPixel);
      float graticule = max(gridLine.x, gridLine.y) * (1.0 - smoothstep(0.0, 0.35, shore));

      diffuseColor.rgb = mix(diffuseColor.rgb, uShallow, smoothstep(0.0, 0.95, shore) * 0.85);
      diffuseColor.rgb += uGlint * web * diffuseColor.rgb;
      diffuseColor.rgb = mix(diffuseColor.rgb, uGrid, graticule * uGridOpacity);
      // Two thin lines of foam travel outwards from every beach and dissolve.
      float wave = fract((1.0 - shore) * 2.2 - uTime * 0.1);
      float foam = smoothstep(0.0, 0.06, wave) * (1.0 - smoothstep(0.06, 0.2, wave));
      diffuseColor.rgb += foam * smoothstep(0.25, 0.95, shore) * uFoam;`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      vec2 tilt = fine.xy * 0.1 + broad.xy * 0.045;
      normal = normalize(normal + (viewMatrix * vec4(tilt.x, 0.0, tilt.y, 0.0)).xyz);`,
    )
    .replace(
      '#include <lights_physical_fragment>',
      '#include <lights_physical_fragment>\nmaterial.specularColor *= uSheen;',
    )
    .replace(
      '#include <fog_fragment>',
      `#include <fog_fragment>
      // Melts into the horizon just before the edge of the plane, whatever the zoom.
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(${(OCEAN_SIZE * 0.36).toFixed(1)}, ${(OCEAN_SIZE * 0.49).toFixed(1)}, seaDistance));`,
    );
};

const inlandUniforms = {
  uShallow: { value: new THREE.Color() },
  uBank: { value: new THREE.Color() },
  uGlint: { value: new THREE.Color() },
};

/** Glossier than the sea. Like the roads, rivers keep a readable width at every zoom level. */
const INLAND_WATER_MATERIAL = new THREE.MeshStandardMaterial({ roughness: 0.2 });
INLAND_WATER_MATERIAL.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, inlandUniforms, rippleUniforms);
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      '#include <common>\nattribute vec3 aSide;\nattribute float aEdge;\nvarying float vEdge;\nvarying vec2 vWater;',
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float eyeDistance = distance(cameraPosition, position);
      transformed += aSide * clamp(eyeDistance * 0.04, 1.0, 4.0);
      // Rises with the roads above it, as the depth buffer gets coarser.
      transformed.y += eyeDistance * eyeDistance * 0.0000017;
      vEdge = aEdge;
      vWater = transformed.xz;`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying float vEdge;
      varying vec2 vWater;
      uniform vec3 uShallow;
      uniform vec3 uBank;
      uniform vec3 uGlint;
      ${RIPPLE_PARS}`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float edge = abs(vEdge);
      vec3 water = ripples(vWater / 1.7) * (1.0 - smoothstep(5.0, 30.0, length(vViewPosition)));
      diffuseColor.rgb = mix(diffuseColor.rgb, uShallow, smoothstep(0.15, 0.95, edge));
      diffuseColor.rgb += uGlint * water.z * 0.13;
      // From afar only the water itself is left, or a thin river would turn to sand.
      float sand = smoothstep(0.84, 0.92, edge) * (1.0 - smoothstep(12.0, 45.0, length(vViewPosition)));
      diffuseColor.rgb = mix(diffuseColor.rgb, uBank, sand);`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.9, sand);',
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      normal = normalize(normal + (viewMatrix * vec4(water.x, 0.0, water.y, 0.0)).xyz * 0.16 * (1.0 - sand));`,
    );
};

function getWaterWeatherTint(weather?: WeatherCondition | null): {
  tint: string;
  mix: number;
  sheenScale: number;
} {
  switch (weather) {
    case 'thunder':
      return { tint: '#33485c', mix: 0.52, sheenScale: 0.35 };
    case 'heavy_rain':
      return { tint: '#435b70', mix: 0.45, sheenScale: 0.4 };
    case 'rain':
      return { tint: '#547287', mix: 0.32, sheenScale: 0.55 };
    case 'fog':
      return { tint: '#8ca6b5', mix: 0.38, sheenScale: 0.45 };
    case 'snow':
    case 'sleet':
      return { tint: '#9ab6cc', mix: 0.35, sheenScale: 0.6 };
    case 'cloudy':
      return { tint: '#638094', mix: 0.2, sheenScale: 0.72 };
    default:
      return { tint: '#ffffff', mix: 0, sheenScale: 1 };
  }
}

function InlandWater({
  timeOfDay,
  activeWeather,
}: {
  timeOfDay: TimeOfDay;
  activeWeather?: WeatherCondition | null;
}) {
  useLayoutEffect(() => {
    const { deep, shallow, bank, glint, glow } = INLAND_WATER_LOOK[timeOfDay];
    const { tint: weatherTint, mix, sheenScale } = getWaterWeatherTint(activeWeather);
    const tintColor = new THREE.Color(weatherTint);
    INLAND_WATER_MATERIAL.color.set(deep).lerp(tintColor, mix);
    INLAND_WATER_MATERIAL.emissive.set(deep).lerp(tintColor, mix).multiplyScalar(glow * sheenScale);
    inlandUniforms.uShallow.value.set(shallow).lerp(tintColor, mix * 0.8);
    inlandUniforms.uBank.value.set(bank);
    inlandUniforms.uGlint.value.set(glint).multiplyScalar(sheenScale);
  }, [timeOfDay, activeWeather]);

  return <mesh geometry={INLAND_WATER} material={INLAND_WATER_MATERIAL} receiveShadow />;
}

const OCEAN_GEOMETRY = new THREE.PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE).rotateX(-Math.PI / 2);

const SPARKLES: { x: number; z: number; phase: number; size: number }[] = (() => {
  const random = seededRandom(42);
  const sparkles: { x: number; z: number; phase: number; size: number }[] = [];
  while (sparkles.length < 340) {
    const x = -44 + random() * 144;
    const z = -82 + random() * 160;
    if (LANDMASSES.some((land) => isInside(land, x, z) || coastDistance(land, x, z) < 0.6)) continue;
    sparkles.push({ x, z, phase: random() * Math.PI * 2, size: 0.8 + random() * 0.9 });
  }
  return sparkles;
})();

const SPARKLE_GEOMETRY = new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2);

function Ocean({
  timeOfDay,
  activeWeather,
}: {
  timeOfDay: TimeOfDay;
  activeWeather?: WeatherCondition | null;
}) {
  const look = OCEAN_LOOK[timeOfDay];
  const surface = useRef<THREE.Mesh>(null);
  const sparkles = useRef<THREE.InstancedMesh>(null);
  const matrix = useRef(new THREE.Matrix4());
  const { tint: weatherTint, mix, sheenScale } = getWaterWeatherTint(activeWeather);

  useLayoutEffect(() => {
    const tintColor = new THREE.Color(weatherTint);
    OCEAN_MATERIAL.color.set(look.deep).lerp(tintColor, mix).multiplyScalar(0.72);
    // A little self-illumination keeps the clouds' shadows on the water soft.
    OCEAN_MATERIAL.emissive.set(look.deep).lerp(tintColor, mix).multiplyScalar(look.glow * sheenScale);
    oceanUniforms.uShallow.value.set(look.shallow).lerp(tintColor, mix * 0.75).multiplyScalar(0.85);
    oceanUniforms.uFoam.value = look.foam * (activeWeather === 'thunder' || activeWeather === 'heavy_rain' ? 1.35 : 1);
    oceanUniforms.uGlint.value.set(look.glint).multiplyScalar(look.shimmer * sheenScale);
    oceanUniforms.uGrid.value.set(look.grid);
    oceanUniforms.uGridOpacity.value = look.gridOpacity * sheenScale;
    oceanUniforms.uSheen.value = look.sheen * sheenScale;
  }, [look, weatherTint, mix, sheenScale, activeWeather]);

  useFrame(({ clock, camera }) => {
    const time = clock.elapsedTime;
    oceanUniforms.uTime.value = time;
    // Tiles repeat at whole numbers; staying below one keeps the offsets precise.
    rippleUniforms.uDrift.value.set((time * 0.021) % 1, (time * 0.013) % 1, (time * -0.016) % 1, (time * 0.019) % 1);
    // Slides along with the camera, so its edge always lies beyond the fog.
    surface.current?.position.set(camera.position.x, 0, camera.position.z);

    if (sparkles.current) {
      SPARKLES.forEach(({ x, z, phase, size }, index) => {
        const glint = Math.max(0, Math.sin(time * 0.9 + phase)) ** 2 * size;
        matrix.current.makeScale(0.2 * glint, 1, 0.022 * glint).setPosition(x + Math.sin(time * 0.3 + phase) * 0.15, 0.016, z);
        sparkles.current?.setMatrixAt(index, matrix.current);
      });
      sparkles.current.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group>
      <mesh ref={surface} geometry={OCEAN_GEOMETRY} material={OCEAN_MATERIAL} receiveShadow frustumCulled={false} />
      <instancedMesh
        ref={sparkles}
        args={[undefined, undefined, SPARKLES.length]}
        geometry={SPARKLE_GEOMETRY}
        frustumCulled={false}
        renderOrder={1}
      >
        <meshBasicMaterial color={look.sparkle} transparent opacity={0.7} depthWrite={false} />
      </instancedMesh>
    </group>
  );
}

/* -------------------------------------------------------------------------------------------------
 * Ships
 * ---------------------------------------------------------------------------------------------- */

interface ShipModel {
  solid: THREE.BufferGeometry;
  lamps: THREE.BufferGeometry;
}

/** Level slice of a ship's hull. The bow points along +x. */
function hullSlice(color: string, inset: number, bottom: number, top: number): Part {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5 + inset, -0.16 + inset);
  shape.lineTo(0.2, -0.16 + inset);
  shape.quadraticCurveTo(0.44, -0.13 + inset, 0.6 - inset * 1.6, 0);
  shape.quadraticCurveTo(0.44, 0.13 - inset, 0.2, 0.16 - inset);
  shape.lineTo(-0.5 + inset, 0.16 - inset);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false, curveSegments: 8 });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bottom, 0);
  return tint(geometry, color);
}

const FERRY_LAMPS = buildModel([
  ...[-0.29, -0.19, -0.09, 0.01, 0.11].flatMap((x) => [
    box('#fff0bd', [0.045, 0.028, 0.004], x, 0.241, 0.119),
    box('#fff0bd', [0.045, 0.028, 0.004], x, 0.241, -0.119),
  ]),
  ball('#ff6b57', 0.014, 0.03, 0.56, 0),
]);

const createFerry = (keel: string, stripe: string, glass: string): ShipModel => ({
  solid: buildModel([
    hullSlice(keel, 0.02, -0.06, 0.07),
    hullSlice('#ffffff', 0, 0.07, 0.19),
    hullSlice(stripe, -0.004, 0.115, 0.135),
    hullSlice('#e9c79a', 0.02, 0.19, 0.196),
    clay('#ffffff', [0.58, 0.12, 0.23], -0.1, 0.19, 0),
    box(glass, [0.5, 0.04, 0.236], -0.1, 0.235, 0),
    clay('#ffffff', [0.42, 0.09, 0.19], -0.12, 0.305, 0),
    box(glass, [0.36, 0.032, 0.196], -0.12, 0.335, 0),
    clay('#ffffff', [0.12, 0.075, 0.2], 0.1, 0.305, 0),
    box('#35506b', [0.012, 0.035, 0.16], 0.162, 0.33, 0),
    cylinder(stripe, [0.045, 0.055, 0.13], -0.22, 0.39, 0),
    cylinder('#ffffff', [0.047, 0.05, 0.03], -0.22, 0.44, 0),
    cylinder('#3a4354', [0.046, 0.046, 0.018], -0.22, 0.515, 0),
    cylinder('#ffffff', [0.006, 0.008, 0.16], 0.03, 0.39, 0, 6),
    ...[-0.3, -0.14, 0.02].flatMap((x) => [
      ball('#ff8a3c', 0.022, x, 0.225, 0.13, 0.8),
      ball('#ff8a3c', 0.022, x, 0.225, -0.13, 0.8),
    ]),
    curvedRoof('#ffffff', { base: [0.14, 0.22], top: [0.1, 0.16], height: 0.02, lift: 0 }, 0.1, 0.38, 0),
  ]),
  lamps: FERRY_LAMPS,
});

/** Sail in the plane of the hull, bellied out to one side by the wind. */
function sail(color: string, foot: Ground, head: Ground, clew: Ground): Part {
  const ROWS = 6;
  const positions: number[] = [];
  // The corners span the sail: u from the foot to the head, v from the luff to the clew.
  const at = (u: number, v: number): [number, number, number] => {
    const width = (1 - u) * v;
    return [
      foot[0] + (head[0] - foot[0]) * u + (clew[0] - foot[0]) * width,
      foot[1] + (head[1] - foot[1]) * u + (clew[1] - foot[1]) * width,
      0.09 * Math.sin(v * Math.PI) * Math.sin((u * 0.85 + 0.1) * Math.PI),
    ];
  };
  for (const flip of [false, true]) {
    for (let i = 0; i < ROWS; i++) {
      for (let j = 0; j < ROWS; j++) {
        const [a, b] = [at(i / ROWS, j / ROWS), at(i / ROWS, (j + 1) / ROWS)];
        const [c, d] = [at((i + 1) / ROWS, j / ROWS), at((i + 1) / ROWS, (j + 1) / ROWS)];
        if (flip) positions.push(...a, ...c, ...b, ...b, ...c, ...d);
        else positions.push(...a, ...b, ...c, ...b, ...d, ...c);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return tint(geometry, color);
}

const SAILBOAT: ShipModel = {
  solid: buildModel([
    hullSlice('#2f6f9f', 0.03, -0.06, 0.05),
    hullSlice('#ffffff', 0, 0.05, 0.12),
    hullSlice('#d9a86c', 0.02, 0.12, 0.126),
    clay('#ffffff', [0.26, 0.06, 0.15], -0.02, 0.12, 0),
    rod('#e8ddc8', [0.08, 0.1, 0], [0.08, 1.12, 0], 0.012),
    rod('#e8ddc8', [0.08, 0.24, 0], [-0.44, 0.24, 0], 0.01),
    sail('#ffffff', [0.06, 0.27], [0.06, 1.08], [-0.42, 0.27]),
    sail('#fff1e6', [0.56, 0.16], [0.1, 0.96], [0.12, 0.2]),
  ]),
  lamps: ball('#fff0bd', 0.022, 0.08, 1.14, 0),
};

/** Open V trailing behind the stern, painted white on black: it dissolves towards every edge. */
const WAKE_GEOMETRY = buildModel(
  [1, -1].map((side) => {
    const [LENGTH, WIDTH] = [0.4, 0.055];
    const arm = tint(new THREE.PlaneGeometry(LENGTH, WIDTH, 6, 2).rotateX(-Math.PI / 2), '#ffffff');
    const position = arm.getAttribute('position');
    const colors = arm.getAttribute('color');
    for (let i = 0; i < position.count; i++) {
      const along = position.getX(i) / LENGTH + 0.5;
      const foam = (1 - (Math.abs(position.getZ(i)) / WIDTH) * 2) * along ** 1.4;
      colors.setXYZ(i, foam, foam, foam);
    }
    arm.translate(-LENGTH / 2, 0, 0);
    arm.rotateY(side * 0.5);
    return arm;
  }),
);

/** One long V spreading from the hull, and small waves that run down between its arms. */
const WAKE_COUNT = 5;

/** Additive, so that the shade of an instance works as its opacity and one draw call does for a whole wake. */
const WAKE_MATERIAL = new THREE.MeshBasicMaterial({
  vertexColors: true,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
  fog: false,
});

interface Voyage {
  model: ShipModel;
  lane: THREE.CatmullRomCurve3;
  scale: number;
  /** Seconds for a round trip. */
  period: number;
  /** Share of the round trip already covered at the start. */
  start: number;
  /** How far the ship rolls, and how far it leans away from the wind. */
  roll: number;
  heel: number;
  wake: number;
}

const FERRY_VOYAGE: Voyage = {
  model: createFerry('#d93a34', '#e4483f', '#5c9ed0'),
  // Sea part of the real Busan ↔ Hakata crossing, from harbour mouth to harbour mouth
  lane: smoothCurve(
    buildRealRouteWaypoints(latLonToScene(35.1155, 129.0495), latLonToScene(33.6063, 130.3986), 'ferry')
      .filter(([x, y, z]) => y < LAND_BASE_Y / 2 && LANDMASSES.every((land) => !isInside(land, x, z) && coastDistance(land, x, z) > 0.22))
      .map(([x, , z]): Ground => [x, z]),
    false,
  ),
  scale: 0.4,
  period: 150,
  start: 0.2,
  roll: 0.03,
  heel: 0,
  wake: 0.55,
};

const VOYAGES: Voyage[] = [
  FERRY_VOYAGE,
  {
    ...FERRY_VOYAGE,
    model: createFerry('#1f6f8f', '#17a2a8', '#4f88b8'),
    // Wando ↔ Jeju
    lane: smoothCurve(
      ([[34.2, 126.88], [34.05, 126.81], [33.82, 126.68], [33.59, 126.56]] as const).map(([lat, lng]) => latLonToXZ(lat, lng)),
      false,
    ),
    scale: 0.36,
    period: 110,
    start: 0.05,
  },
  {
    model: SAILBOAT,
    // Around the Harima Sea, the eastern Seto Inland Sea
    lane: smoothCurve(
      ([[34.62, 134.62], [34.55, 134.75], [34.44, 134.66], [34.42, 134.52], [34.52, 134.5]] as const).map(([lat, lng]) => latLonToXZ(lat, lng)),
      true,
    ),
    scale: 0.24,
    period: 170,
    start: 0.1,
    roll: 0.04,
    heel: 0.13,
    wake: 0.35,
  },
];

const wakeMatrix = new THREE.Matrix4();
const wakeColor = new THREE.Color();

function Ship({ model, lane, scale, period, start, roll, heel, wake, lit }: Voyage & { lit: boolean }) {
  const ship = useRef<THREE.Group>(null);
  const hull = useRef<THREE.Group>(null);
  const wakes = useRef<THREE.InstancedMesh>(null);
  const tangent = useRef(new THREE.Vector3());

  useFrame(({ clock }, delta) => {
    const time = clock.elapsedTime;
    const phase = (time / period + start) * Math.PI * 2;
    // Ferries ease out of one harbour and into the other, turning around while they are nearly still.
    const progress = lane.closed ? (time / period + start) % 1 : 0.5 - 0.5 * Math.cos(phase);
    const heading = lane.closed || Math.sin(phase) >= 0 ? 1 : -1;
    const speed = lane.closed ? 1 : Math.abs(Math.sin(phase));
    if (ship.current && hull.current) {
      lane.getPointAt(progress, ship.current.position);
      lane.getTangentAt(progress, tangent.current).multiplyScalar(heading);
      const course = Math.atan2(-tangent.current.z, tangent.current.x);
      const turn = THREE.MathUtils.euclideanModulo(course - ship.current.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
      ship.current.rotation.y += turn * (1 - Math.exp(-Math.min(delta, 0.1) * 0.8));
      hull.current.position.y = Math.sin(time * 1.3) * 0.012;
      hull.current.rotation.x = heel + Math.sin(time * 1.1) * roll;
      hull.current.rotation.z = Math.sin(time * 0.9 + 1) * 0.018;
    }
    if (wakes.current) {
      wakeMatrix.makeScale(4.4, 1, 1.9 + Math.sin(time * 1.7) * 0.06).setPosition(-0.1, 0, 0);
      wakes.current.setMatrixAt(0, wakeMatrix);
      wakes.current.setColorAt(0, wakeColor.setScalar(wake * speed));
      for (let index = 1; index < WAKE_COUNT; index++) {
        const life = (time * 0.32 + index / (WAKE_COUNT - 1)) % 1;
        wakeMatrix.makeScale(0.4 + life * 0.5, 1, 0.45 + life * 1.1).setPosition(-0.44 - life * 0.9, 0, 0);
        wakes.current.setMatrixAt(index, wakeMatrix);
        wakes.current.setColorAt(index, wakeColor.setScalar(Math.sin(life * Math.PI) * 0.5 * wake * speed));
      }
      wakes.current.instanceMatrix.needsUpdate = true;
      if (wakes.current.instanceColor) wakes.current.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group ref={ship} scale={scale}>
      <group ref={hull}>
        <mesh geometry={model.solid} material={SOLID_MATERIAL} castShadow receiveShadow />
        <mesh geometry={model.lamps} material={lampMaterial(lit)} />
      </group>
      <instancedMesh
        ref={wakes}
        args={[WAKE_GEOMETRY, WAKE_MATERIAL, WAKE_COUNT]}
        position={[0, 0.05, 0]}
        renderOrder={1}
        frustumCulled={false}
      />
    </group>
  );
}

/* -------------------------------------------------------------------------------------------------
 * Labels and scene
 * ---------------------------------------------------------------------------------------------- */

type LabelSide = 'right' | 'left' | 'top' | 'bottom';

interface MapLabel {
  id: string;
  /** Own wording where the shared one names two places at once. */
  text: TranslationKey | Record<Locale, string>;
  kind: 'country' | 'territory' | 'city';
  /** Tier 1 shows at every zoom, tier 2 up to the regional overview. */
  tier: 1 | 2;
  position: [number, number, number];
  /** Preferred place of the name, seen from its dot. */
  side: LabelSide;
}

function mapLabel(
  id: string,
  text: MapLabel['text'],
  kind: MapLabel['kind'],
  tier: MapLabel['tier'],
  [lat, lng]: [lat: number, lng: number],
  side: LabelSide = 'right',
): MapLabel {
  return { id, text, kind, tier, side, position: latLonToScene(lat, lng, 0.04) };
}

/** In order of importance: the first ones get the best spots. */
const MAP_LABELS: MapLabel[] = [
  mapLabel('korea', { ko: '대한민국', en: 'SOUTH KOREA', ja: '大韓民国' }, 'country', 1, [36.62, 128.2]),
  mapLabel('japan', 'map.japan', 'country', 1, [37.25, 139.87]),

  mapLabel('dokdo', 'map.dokdo', 'territory', 1, [37.2422, 131.8644]),
  mapLabel('ulleungdo', 'map.ulleungdo', 'territory', 1, [37.506, 130.857], 'top'),
  mapLabel('baengnyeongdo', 'map.baengnyeongdo', 'territory', 1, [37.968, 124.663], 'left'),
  mapLabel('jeju', { ko: '제주도', en: 'Jeju Island', ja: '済州島' }, 'territory', 1, [33.38, 126.55], 'top'),
  mapLabel('marado', 'map.marado', 'territory', 1, [33.116, 126.268], 'bottom'),
  mapLabel('tsushima', 'map.tsushima', 'territory', 1, [34.42, 129.33], 'left'),
  mapLabel('okinawa', 'map.okinawa', 'territory', 1, [26.45, 127.95]),
  mapLabel('miyako-ishigaki', 'map.miyakoIshigaki', 'territory', 1, [24.55, 124.75], 'top'),
  mapLabel('sado', 'map.sado', 'territory', 1, [38.04, 138.37], 'left'),

  mapLabel('seoul', { ko: '서울', en: 'Seoul', ja: 'ソウル' }, 'city', 1, [37.5665, 126.978]),
  mapLabel('busan', 'map.busan', 'city', 1, [35.18, 129.07]),
  mapLabel('fukuoka', 'map.fukuoka', 'city', 1, [33.5897, 130.4207], 'left'),
  mapLabel('osaka', { ko: '오사카', en: 'Osaka', ja: '大阪' }, 'city', 1, [34.7335, 135.5002]),
  mapLabel('awaji', 'map.awaji', 'territory', 1, [34.42, 134.86], 'bottom'),
  mapLabel('tokyo', { ko: '도쿄', en: 'Tokyo', ja: '東京' }, 'city', 1, [35.6812, 139.7671]),
  mapLabel('sapporo', { ko: '삿포로', en: 'Sapporo', ja: '札幌' }, 'city', 1, [43.0687, 141.3508]),
  mapLabel('naha', { ko: '나하', en: 'Naha', ja: '那覇' }, 'city', 1, [26.215, 127.6862], 'left'),

  mapLabel('incheon', 'map.incheon', 'city', 2, [37.456, 126.705], 'left'),
  mapLabel('gangneung', 'map.gangneung', 'city', 2, [37.7645, 128.899]),
  mapLabel('daejeon', 'map.daejeon', 'city', 2, [36.35, 127.38], 'left'),
  mapLabel('jeonju', 'map.jeonju', 'city', 2, [35.82, 127.15], 'left'),
  mapLabel('daegu', 'map.daegu', 'city', 2, [35.87, 128.6], 'left'),
  mapLabel('gyeongju', 'map.gyeongju', 'city', 2, [35.84, 129.21]),
  mapLabel('gwangju', 'map.gwangju', 'city', 2, [35.1378, 126.7934], 'left'),
  mapLabel('yeosu', 'map.yeosu', 'city', 2, [34.76, 127.67], 'bottom'),
  mapLabel('nagasaki', 'map.nagasaki', 'city', 2, [32.75, 129.88], 'left'),
  mapLabel('kumamoto', 'map.kumamoto', 'city', 2, [32.7904, 130.6889]),
  mapLabel('beppu', { ko: '벳푸', en: 'Beppu', ja: '別府' }, 'city', 2, [33.2794, 131.5002]),
  mapLabel('kagoshima', 'map.kagoshima', 'city', 2, [31.6, 130.55]),
  mapLabel('hiroshima', 'map.hiroshima', 'city', 2, [34.3978, 132.4752], 'top'),
  mapLabel('shikoku', 'map.shikoku', 'territory', 2, [33.72, 133.5], 'bottom'),
  mapLabel('kyoto', { ko: '교토', en: 'Kyoto', ja: '京都' }, 'city', 2, [34.9858, 135.7588], 'top'),
  mapLabel('nagoya', 'map.nagoya', 'city', 2, [35.1709, 136.8815]),
  mapLabel('kanazawa', 'map.kanazawa', 'city', 2, [36.56, 136.65], 'left'),
  mapLabel('sendai', 'map.sendai', 'city', 2, [38.2602, 140.8824]),
  mapLabel('aomori', 'map.aomori', 'city', 2, [40.8, 140.6934]),
  mapLabel('hakodate', 'map.hakodate', 'city', 2, [41.78, 140.735], 'left'),
];

/** Tier 2 fades out between these viewing distances. */
const TIER_2_FADE: [from: number, to: number] = [135, 145];

/** Pixels between a place and its name. Islands get more room, so that the name does not cover them. */
const CITY_GAP = 6;
const ISLAND_GAP = 18;
/** Pixels between two names. */
const LABEL_GAP = 2;

type Offset = [left: number, top: number];

/** Places around the dot in order of preference, first touching it and then one row further out. */
function labelOffsets(side: LabelSide, gap: number, width: number, height: number): Offset[] {
  const right = gap;
  const left = -gap - width;
  const above = -gap - height;
  const below = gap;
  const middle = -width / 2;
  const row = height + LABEL_GAP;
  const near: Record<LabelSide, Offset> = {
    right: [right, -height / 2],
    left: [left, -height / 2],
    top: [middle, above],
    bottom: [middle, below],
  };
  const others = (Object.keys(near) as LabelSide[]).filter((key) => key !== side);
  return [
    near[side],
    ...others.map((key) => near[key]),
    [right - 2, above + 4],
    [right - 2, below - 4],
    [left + 2, above + 4],
    [left + 2, below - 4],
    [middle, above - row],
    [middle, below + row],
    [right, above - row / 2],
    [right, below + row / 2],
    [left, above - row / 2],
    [left, below + row / 2],
  ];
}

type Box = [left: number, top: number, right: number, bottom: number];

const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

const LABEL_LOOK: Record<TimeOfDay, { pill: string; country: string; ring: string; halo: string }> = {
  day: {
    pill: 'bg-white/85 text-slate-700',
    country: 'text-slate-700',
    ring: 'ring-slate-900/10',
    halo: 'rgba(255, 255, 255, 0.95)',
  },
  sunset: {
    pill: 'bg-orange-50/85 text-stone-800',
    country: 'text-stone-800',
    ring: 'ring-orange-950/15',
    halo: 'rgba(255, 243, 230, 0.95)',
  },
  night: {
    pill: 'bg-slate-900/75 text-slate-100',
    country: 'text-slate-100',
    ring: 'ring-white/15',
    halo: 'rgba(10, 18, 40, 0.9)',
  },
};

/** Red over blue, like the emblem of the Korean flag; Japanese islands get a plain sea-green badge. */
const KOREAN_BADGE = 'linear-gradient(#e11d48 50%, #1d4ed8 50%)';
const ISLAND_BADGE = '#0d9488';
const KOREAN_TERRITORIES = new Set(['dokdo', 'ulleungdo', 'baengnyeongdo', 'jeju', 'marado']);

interface LabelState {
  anchor: HTMLDivElement | null;
  name: HTMLDivElement | null;
  /** Text the size was measured for; measuring forces a layout, so it happens once per text. */
  measured: string | null;
  width: number;
  height: number;
  /** Index into `labelOffsets`. */
  spot: number;
}

const labelPoint = new THREE.Vector3();
const labelView = new THREE.Vector3();

/** Zoom distances at which route shields fade in (cleanly hidden from full overview). */
const SHIELD_TIER_1_FADE: [from: number, to: number] = [56, 74];
const SHIELD_TIER_2_FADE: [from: number, to: number] = [20, 32];

const SHIELD_POSITIONS = ROAD_RAIL_SHIELDS.map((shield) => ({
  ...shield,
  position: latLonToScene(shield.lat, shield.lng, 0.05),
}));

const SHIELD_BADGE_STYLE: Record<CorridorKind, string> = {
  highway: 'bg-amber-600/92 text-white ring-amber-200/80',
  national: 'bg-orange-50/92 text-amber-950 ring-amber-700/55',
  rail: 'bg-sky-700/92 text-white ring-sky-200/80',
  local_rail: 'bg-emerald-700/92 text-white ring-emerald-200/80',
};

/** Names of countries, islands, main cities and road/rail shields, arranged so they never overlap. */
function MapLabels({
  timeOfDay,
  locale,
  roadLayers,
}: {
  timeOfDay: TimeOfDay;
  locale: Locale;
  roadLayers: RoadLayerVisibility;
}) {
  const states = useRef<LabelState[]>(
    MAP_LABELS.map(() => ({ anchor: null, name: null, measured: null, width: 0, height: 0, spot: 0 })),
  );
  const shieldStates = useRef<LabelState[]>(
    SHIELD_POSITIONS.map(() => ({ anchor: null, name: null, measured: null, width: 0, height: 0, spot: 0 })),
  );
  const look = LABEL_LOOK[timeOfDay];

  useFrame(({ camera, size }) => {
    camera.getWorldDirection(labelView);
    const zoom = camera.position.y / Math.max(0.1, -labelView.y);
    const tier2 = 1 - THREE.MathUtils.smoothstep(zoom, ...TIER_2_FADE);
    const shieldT1 = 1 - THREE.MathUtils.smoothstep(zoom, ...SHIELD_TIER_1_FADE);
    const shieldT2 = 1 - THREE.MathUtils.smoothstep(zoom, ...SHIELD_TIER_2_FADE);
    const taken: Box[] = [];

    MAP_LABELS.forEach(({ kind, tier, side, position }, index) => {
      const state = states.current[index];
      const { anchor, name } = state;
      if (!anchor || !name) return;
      if (state.measured !== name.textContent) {
        state.width = name.offsetWidth;
        state.height = name.offsetHeight;
        // Drei hides labels behind the camera, where they have no size.
        if (state.width > 0) state.measured = name.textContent;
      }

      labelPoint.set(...position).project(camera);
      let opacity = tier === 1 ? 1 : tier2;
      if (opacity > 0.01 && labelPoint.z < 1) {
        const { width, height } = state;
        const x = ((labelPoint.x + 1) / 2) * size.width;
        const y = ((1 - labelPoint.y) / 2) * size.height;
        const offsets: Offset[] = kind === 'country' ? [[-width / 2, -height / 2]] : labelOffsets(side, kind === 'city' ? CITY_GAP : ISLAND_GAP, width, height);
        // The current spot may touch its neighbours; a new one must keep a gap. That stops flickering.
        const crowding = offsets.map(([left, top], spot) => {
          const gap = spot === state.spot ? 0 : LABEL_GAP;
          const area: Box = [x + left - gap, y + top - gap, x + left + width + gap, y + top + height + gap];
          return taken.reduce((sum, box) => sum + overlap(area, box), 0);
        });
        const least = Math.min(...crowding);
        state.spot = crowding.indexOf(least);
        // Tier 1 always shows. A crowded name of tier 2 waits for a closer look.
        if (tier === 2 && least > 0) opacity = 0;
        else {
          const [left, top] = offsets[state.spot];
          taken.push([x + left, y + top, x + left + width, y + top + height]);
          name.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
        }
      }
      anchor.style.opacity = opacity.toFixed(2);
      anchor.style.visibility = opacity < 0.01 ? 'hidden' : 'visible';
    });

    // Route & rail shields appear smoothly as the user zooms into a region, yielding to city labels.
    SHIELD_POSITIONS.forEach(({ kind, tier, position }, index) => {
      const state = shieldStates.current[index];
      const { anchor, name } = state;
      if (!anchor || !name) return;
      if (!roadLayers[kind]) {
        anchor.style.opacity = '0';
        anchor.style.visibility = 'hidden';
        return;
      }
      if (state.measured !== name.textContent) {
        state.width = name.offsetWidth;
        state.height = name.offsetHeight;
        if (state.width > 0) state.measured = name.textContent;
      }
      labelPoint.set(...position).project(camera);
      let opacity = tier === 1 ? shieldT1 : shieldT2;
      if (opacity > 0.01 && labelPoint.z < 1 && state.width > 0) {
        const { width, height } = state;
        const x = ((labelPoint.x + 1) / 2) * size.width;
        const y = ((1 - labelPoint.y) / 2) * size.height;
        const left = -width / 2;
        const top = -height / 2;
        const outOfFrame =
          x + left < 24 ||
          x + left + width > size.width - 24 ||
          y + top < 24 ||
          y + top + height > size.height - 24;
        const area: Box = [x + left - 4, y + top - 4, x + left + width + 4, y + top + height + 4];
        const hits = outOfFrame ? 1 : taken.reduce((sum, box) => sum + overlap(area, box), 0);
        if (hits > 0) {
          opacity = 0;
        } else {
          taken.push([x + left, y + top, x + left + width, y + top + height]);
          name.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
        }
      } else {
        opacity = 0;
      }
      anchor.style.opacity = opacity.toFixed(2);
      anchor.style.visibility = opacity < 0.01 ? 'hidden' : 'visible';
    });
  });

  return (
    <>
      {MAP_LABELS.map(({ id, text, kind, tier, position }, index) => {
        const isKorean = KOREAN_TERRITORIES.has(id);
        const badge = isKorean ? KOREAN_BADGE : ISLAND_BADGE;
        const ring = id === 'dokdo' ? 'ring-rose-500/70' : isKorean ? 'ring-blue-600/45' : 'ring-teal-600/45';
        return (
          // The class goes on drei's own wrapper, which would otherwise swallow clicks on small islands.
          <Html key={id} position={position} wrapperClass="pointer-events-none" pointerEvents="none" zIndexRange={[4, 0]}>
            <div
              ref={(element) => {
                states.current[index].anchor = element;
              }}
              className="pointer-events-none relative size-0 select-none"
              style={{ transition: 'opacity 160ms' }}
            >
              {kind === 'city' && (
                <span className="absolute -top-0.5 -left-0.5 size-1 rounded-full bg-white ring-1 ring-slate-700/80" />
              )}
              <div
                ref={(element) => {
                  states.current[index].name = element;
                }}
                className={
                  kind === 'country'
                    ? `absolute top-0 left-0 text-[14px] font-extrabold tracking-[0.22em] whitespace-nowrap ${look.country}`
                    : `absolute top-0 left-0 flex items-center gap-1 rounded-full whitespace-nowrap shadow-sm ring-1 ${look.pill} ${
                        kind === 'territory' ? ring : look.ring
                      } ${
                        tier === 1
                          ? 'px-1.5 py-0.5 text-[11px] leading-[14px] font-bold'
                          : 'px-1.5 py-px text-[10px] leading-[13px] font-semibold'
                      }`
                }
                style={{
                  transition: 'transform 160ms ease-out',
                  textShadow: kind === 'country' ? `0 0 3px ${look.halo}, 0 0 3px ${look.halo}, 0 0 6px ${look.halo}` : undefined,
                }}
              >
                {kind === 'territory' && <span className="size-1.5 rounded-full" style={{ background: badge }} />}
                {typeof text === 'string' ? translate(locale, text) : text[locale]}
              </div>
            </div>
          </Html>
        );
      })}

      {SHIELD_POSITIONS.map(({ id, kind, code, label, position }, index) => (
        <Html key={id} position={position} wrapperClass="pointer-events-none" pointerEvents="none" zIndexRange={[3, 0]}>
          <div
            ref={(element) => {
              shieldStates.current[index].anchor = element;
            }}
            className="pointer-events-none relative size-0 select-none"
            style={{ opacity: 0, visibility: 'hidden', transition: 'opacity 160ms' }}
          >
            <div
              ref={(element) => {
                shieldStates.current[index].name = element;
              }}
              className={`absolute top-0 left-0 flex items-center gap-1 rounded-md px-1.5 py-px text-[9.5px] leading-[13px] font-bold whitespace-nowrap shadow-sm ring-1 ${SHIELD_BADGE_STYLE[kind]}`}
            >
              <span className="font-extrabold tracking-tight opacity-90">{code}</span>
              <span>{label[locale]}</span>
            </div>
          </div>
        </Html>
      ))}
    </>
  );
}

/** Pointer travel (px) above which a click is really the end of a camera drag. */
const DRAG_TOLERANCE = 6;

const roundCoord = (value: number) => Number(value.toFixed(3));

export function DioramaWorld({
  timeOfDay,
  activeWeather = null,
  locale,
  showLabels = true,
  roadLayers = DEFAULT_ROAD_LAYERS,
  pickMode,
  onPickLocation,
}: DioramaWorldProps) {
  const lit =
    timeOfDay !== 'day' ||
    activeWeather === 'fog' ||
    activeWeather === 'heavy_rain' ||
    activeWeather === 'thunder';

  useEffect(() => {
    if (!pickMode) return;
    return () => {
      document.body.style.cursor = '';
    };
  }, [pickMode]);

  // Only the ground carries handlers: the sea is ignored, trees and landmarks never block a pick.
  const pickHandlers = pickMode
    ? {
        // `move` rather than `over`: crossing from the grass onto a hill emits an `out` with no new `over`.
        onPointerMove: () => {
          document.body.style.cursor = 'crosshair';
        },
        onPointerOut: () => {
          document.body.style.cursor = '';
        },
        onClick: (event: ThreeEvent<MouseEvent>) => {
          event.stopPropagation();
          if (event.delta > DRAG_TOLERANCE) return;
          const { x, z } = event.point;
          onPickLocation?.(
            [roundCoord(x), roundCoord(getTerrainElevationAt(x, z)), roundCoord(z)],
            inferRegionFromCoords(x, z),
          );
        },
      }
    : {};

  return (
    <group>
      <Ocean timeOfDay={timeOfDay} activeWeather={activeWeather} />
      {VOYAGES.map((voyage, index) => (
        <Ship key={index} {...voyage} lit={lit} />
      ))}
      <Lighthouses timeOfDay={timeOfDay} lit={lit} />

      <group {...pickHandlers}>
        <mesh geometry={LAND_GEOMETRY} material={LAND_MATERIAL} castShadow receiveShadow />
        {RELIEF_GEOMETRIES.map((geometry, index) => (
          <mesh key={index} geometry={geometry} material={LAND_MATERIAL} castShadow receiveShadow />
        ))}
        <mesh geometry={COAST_WALLS} material={WALL_MATERIAL} receiveShadow />
        <mesh geometry={CRATER_RIM} material={SOLID_MATERIAL} castShadow receiveShadow />
      </group>

      <mesh position={[ASO_CRATER[0], CRATER_Y + 0.018, ASO_CRATER[2]]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.046, 24]} />
        <meshStandardMaterial
          color="#ff7a3d"
          emissive="#ff5a1f"
          emissiveIntensity={timeOfDay === 'day' ? 0.8 : 1.8}
          roughness={0.7}
        />
      </mesh>
      <pointLight
        color="#ff7a3d"
        position={[ASO_CRATER[0], CRATER_Y + 0.16, ASO_CRATER[2]]}
        intensity={lit ? 0.16 : 0.05}
        distance={0.9}
        decay={1.6}
      />

      <InlandWater timeOfDay={timeOfDay} activeWeather={activeWeather} />
      <Network
        timeOfDay={timeOfDay}
        activeWeather={activeWeather}
        lit={lit}
        roadLayers={roadLayers}
      />

      {TREE_GROUPS.map(({ geometry, items, shades }, index) => (
        <Scatter key={index} geometry={geometry} items={items} material={TREE_MATERIAL} shades={shades} />
      ))}
      {HOUSE_GROUPS.map(({ geometry, windows, items }, index) => (
        <group key={index}>
          <Scatter geometry={geometry} items={items} />
          <Scatter geometry={windows} items={items} material={lampMaterial(lit)} shadows={false} />
        </group>
      ))}

      {showLabels && <MapLabels timeOfDay={timeOfDay} locale={locale} roadLayers={roadLayers} />}
    </group>
  );
}
