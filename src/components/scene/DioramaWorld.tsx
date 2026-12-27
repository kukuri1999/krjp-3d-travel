import { useEffect, useLayoutEffect, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { GEO_POLYGONS } from '../../data/geoPolygons';
import { inferRegionFromCoords } from '../../data/presets';
import {
  DECORATIVE_CORRIDORS,
  ROUTE_NODES,
  buildRealRouteWaypoints,
  type RouteNodeId,
} from '../../data/realRoutes';
import { translate, type TranslationKey } from '../../i18n/translations';
import type { Locale, RegionId, TimeOfDay } from '../../types/trip';
import { LAND_BASE_Y, getTerrainElevationAt, latLonToScene, latLonToXZ } from '../../utils/geo';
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

export interface DioramaWorldProps {
  timeOfDay: TimeOfDay;
  /** Language of the region names on the map. */
  locale: Locale;
  /** Names of countries, islands and cities. On by default. */
  showLabels?: boolean;
  pickMode: boolean;
  onPickLocation?: (coords: [number, number, number], region: RegionId) => void;
}

/** A point on the ground plane: [x, z]. */
type Ground = [x: number, z: number];

/* -------------------------------------------------------------------------------------------------
 * Landmasses: real coastlines in Web Mercator scene units
 * ---------------------------------------------------------------------------------------------- */

type LandTheme = 'korea' | 'kyushu' | 'japan' | 'hokkaido' | 'okinawa';

interface Landmass {
  name: string;
  theme: LandTheme;
  /** Open ring: the last point connects back to the first one. */
  coast: Ground[];
  min: Ground;
  max: Ground;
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

  const xs = coast.map(([x]) => x);
  const zs = coast.map(([, z]) => z);
  const min: Ground = [Math.min(...xs), Math.min(...zs)];
  const max: Ground = [Math.max(...xs), Math.max(...zs)];
  return { name, theme: themeOf(country, name, max), coast, min, max };
});

function isInside({ coast, min, max }: Landmass, x: number, z: number): boolean {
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

function nearestCoastPoint({ coast }: Landmass, x: number, z: number): Ground {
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

function coastDistance(land: Landmass, x: number, z: number): number {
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
    // Kirishima and Sakurajima
    land: 'kyushu',
    center: [31.59, 130.66],
    reach: [1.6, 1.6],
    step: 0.04,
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
    // Jirisan
    land: 'korea-mainland',
    center: [35.34, 127.73],
    reach: [1.8, 1.8],
    step: 0.045,
    bands: [[0.1, '#80c67e'], [0.28, '#62ab6b'], [0.44, '#4f9560']],
  },
  {
    // Baekdudaegan and Seoraksan
    land: 'korea-mainland',
    center: [37.6, 128.43],
    reach: [2.3, 5.7],
    step: 0.055,
    bands: [[0.1, '#80c67e'], [0.28, '#62ab6b'], [0.4, '#7ba277'], [0.48, '#b9bcae']],
  },
  {
    // Mt. Fuji
    land: 'honshu',
    center: [35.3606, 138.7274],
    reach: [2.1, 2.1],
    step: 0.035,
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
    // Daisetsuzan, Hokkaido
    land: 'hokkaido',
    center: [43.663, 142.854],
    reach: [2.5, 2.5],
    step: 0.05,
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

/** Grass and rock with faint, slowly varying patches of light and dark meadow. */
const LAND_MATERIAL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
LAND_MATERIAL.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float broad = sin(vGround.x * 0.9 + sin(vGround.y * 0.7) * 1.7) * sin(vGround.y * 1.1 + sin(vGround.x * 0.6) * 1.5);
      float fine = sin(vGround.x * 3.7 + sin(vGround.y * 2.9) * 1.3) * sin(vGround.y * 4.3 + sin(vGround.x * 3.1));
      diffuseColor.rgb *= 1.0 + broad * 0.045 + fine * 0.025;`,
    );
};

/* -------------------------------------------------------------------------------------------------
 * Highways and railways
 * ---------------------------------------------------------------------------------------------- */

/** Railways run a little above the highways, so crossings never flicker. */
const LIFT = { highway: 0.022, rail: 0.028 };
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
  private readonly indices: number[] = [];

  /** `side` is a direction on the ground plane, which the vertex follows up and down the slope. */
  vertex([x, z]: Ground, y: number, [sideX, sideZ]: Ground, along = 0): number {
    const [slopeX, slopeZ] = groundSlope(x, z);
    this.positions.push(x, y, z);
    this.sides.push(sideX, slopeX * sideX + slopeZ * sideZ, sideZ);
    this.along.push(along);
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
      const left = builder.vertex(point, y, [tz + tx * cap, -tx + tz * cap], along[i]);
      const right = builder.vertex(point, y, [-tz + tx * cap, tx + tz * cap], along[i]);
      if (i === 0) return;
      builder.triangle(left - 2, right - 2, left);
      builder.triangle(left, right - 2, right);
    });
  }
  return builder.build();
}

/** Junctions of the main lines. */
const HUBS: RouteNodeId[] = [
  'seoul', 'daejeon', 'daegu', 'busan', 'gwangju', 'gangneung', 'hakata', 'kumamoto_station', 'beppu_station',
  'hiroshima', 'shin_osaka', 'kyoto', 'nagoya', 'tokyo', 'sendai', 'sapporo', 'kokusai_dori',
];

function createHubDots(): THREE.BufferGeometry {
  const builder = new StripBuilder();
  const SEGMENTS = 24;
  for (const hub of HUBS) {
    const [lat, lng] = ROUTE_NODES[hub];
    const center = latLonToXZ(lat, lng);
    const y = groundHeight(...center) + LIFT.rail;
    const middle = builder.vertex(center, y, [0, 0]);
    const rim = Array.from({ length: SEGMENTS }, (_, i) => {
      const angle = (i / SEGMENTS) * Math.PI * 2;
      return builder.vertex(center, y, [Math.cos(angle), Math.sin(angle)]);
    });
    rim.forEach((vertex, i) => builder.triangle(middle, rim[(i + 1) % SEGMENTS], vertex));
  }
  return builder.build();
}

/**
 * Unlit, so the map colors stay the same on every slope. `width` is relative; `layer` stacks casings,
 * fills and hubs without flicker.
 */
function stripMaterial(width: number, layer: number, dashed = false): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 aSide;\nattribute float aAlong;\nvarying float vAlong;\nvarying float vEye;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float eyeDistance = distance(cameraPosition, position);
        transformed += aSide * clamp(eyeDistance * 0.002, 0.011, 0.3) * ${(width / 2).toFixed(3)};
        // The depth buffer gets coarser with the square of the distance, so the layers spread apart.
        float layerGap = max(0.0012, eyeDistance * (0.00012 + eyeDistance * 0.0000012));
        transformed.y += ${layer.toFixed(1)} * layerGap + eyeDistance * eyeDistance * 0.0000025;
        vAlong = aAlong;
        vEye = eyeDistance;`,
      );
    if (!dashed) return;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlong;\nvarying float vEye;')
      .replace(
        '#include <clipping_planes_fragment>',
        // Dashes double in length whenever they would get too fine to tell apart.
        `float dash = 0.06 * exp2(max(0.0, ceil(log2(vEye / 10.0))));
        if (fract(vAlong / dash) > 0.6) discard;`,
      );
  };
  material.customProgramCacheKey = () => `strip-${width}-${layer}-${dashed}`;
  return material;
}

const linesOf = (kind: 'rail' | 'highway', tunnels = false) =>
  CORRIDORS.filter((corridor) => corridor.kind === kind && corridor.isTunnel === tunnels).map(({ line }) => line);
const HIGHWAY_STRIPS = createStrips(linesOf('highway'), LIFT.highway);
const RAIL_STRIPS = createStrips(linesOf('rail'), LIFT.rail);
const TUNNEL_STRIPS = createStrips(linesOf('rail', true), LIFT.rail);
const HUB_DOTS = createHubDots();

type StripColors = Record<TimeOfDay, string>;

const HIGHWAY_CASING: StripColors = { day: '#f59e0b', sunset: '#e88a10', night: '#94601c' };
const HIGHWAY_FILL: StripColors = { day: '#fbbf24', sunset: '#fbbf45', night: '#e3aa56' };
const RAIL_CASING: StripColors = { day: '#2563eb', sunset: '#2f5fd6', night: '#2a4fb4' };
const RAIL_FILL: StripColors = { day: '#38bdf8', sunset: '#5cc3f0', night: '#62b2ec' };
const HUB_CASING: StripColors = { day: '#475569', sunset: '#4b4a5e', night: '#1e293b' };
const HUB_FILL: StripColors = { day: '#ffffff', sunset: '#fff7ed', night: '#dbe5f3' };

const NETWORK: { geometry: THREE.BufferGeometry; material: THREE.MeshBasicMaterial; colors: StripColors }[] = [
  { geometry: HIGHWAY_STRIPS, material: stripMaterial(1.7, 0), colors: HIGHWAY_CASING },
  { geometry: HIGHWAY_STRIPS, material: stripMaterial(1.05, 1), colors: HIGHWAY_FILL },
  { geometry: RAIL_STRIPS, material: stripMaterial(1.4, 2), colors: RAIL_CASING },
  { geometry: RAIL_STRIPS, material: stripMaterial(0.65, 3), colors: RAIL_FILL },
  { geometry: TUNNEL_STRIPS, material: stripMaterial(1.4, 2, true), colors: RAIL_CASING },
  { geometry: TUNNEL_STRIPS, material: stripMaterial(0.65, 3, true), colors: RAIL_FILL },
  { geometry: HUB_DOTS, material: stripMaterial(3.1, 4), colors: HUB_CASING },
  { geometry: HUB_DOTS, material: stripMaterial(2, 5), colors: HUB_FILL },
];

function Network({ timeOfDay }: { timeOfDay: TimeOfDay }) {
  useLayoutEffect(() => {
    NETWORK.forEach(({ material, colors }) => material.color.set(colors[timeOfDay]));
  }, [timeOfDay]);

  return (
    <>
      {NETWORK.map(({ geometry, material }, index) => (
        <mesh key={index} geometry={geometry} material={material} />
      ))}
      <mesh geometry={BRIDGES} material={SOLID_MATERIAL} castShadow receiveShadow />
    </>
  );
}

/** Suspension bridges over the straits, and plain decks wherever another line cuts across a bay. */
function createBridges(): THREE.BufferGeometry {
  const parts: Part[] = [];
  for (const { line, isBridge, isTunnel } of CORRIDORS) {
    if (isTunnel) continue;
    if (isBridge) {
      // Airport islands bring their own ground, so the deck ends at their shore.
      parts.push(...createBridge(line.filter((point) => landmarkClearance(...point) > 0), true));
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
        parts.push(...createBridge(line.slice(Math.max(0, first - 1), first + run.length + 1), false));
      }
      run = [];
    });
  }
  return buildModel(parts);
}

function createBridge(span: Ground[], suspended: boolean): Part[] {
  const parts: Part[] = [];
  if (span.length < 2) return parts;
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
  if (!suspended) return parts;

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
    for (const t of [0.27, 0.73]) parts.push(rod('#f4f7fa', at(t, side, -0.1), at(t, side, level(t) + towerHeight), 0.006));
    for (let i = 0; i < SEGMENTS; i++) {
      const [t0, t1] = [i / SEGMENTS, (i + 1) / SEGMENTS];
      parts.push(rod('#5e9fd0', at(t0, side, cable(t0)), at(t1, side, cable(t1)), 0.0024));
      if (i > 0) parts.push(rod('#a9c9e2', at(t0, side, level(t0)), at(t0, side, cable(t0) + 0.001), 0.001));
    }
  }
  for (const t of [0.27, 0.73]) {
    const top = level(t) + towerHeight - 0.01;
    parts.push(rod('#f4f7fa', at(t, 1, top), at(t, -1, top), 0.005));
  }
  return parts;
}

const BRIDGES = createBridges();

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

const occupiedRoads = new NeighborGrid(0.25);
CORRIDORS.forEach(({ line }) => line.forEach(([x, z]) => occupiedRoads.add(x, z)));
const occupied = new NeighborGrid(0.4);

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
      !occupiedRoads.hasWithin(x, z, size * 0.16 + 0.012) &&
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
  { land: 'hokkaido', count: 420, scale: 0.52 },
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

function plantForest({ land: name, count, scale }: Forest, seed: number): Placement[] {
  const random = seededRandom(seed + 500);
  const lands = LANDMASSES.filter((land) => land.name === name);
  const trees: Placement[] = [];
  for (let attempt = 0; attempt < count * 40 && trees.length < count; attempt++) {
    const land = lands[attempt % lands.length];
    const x = THREE.MathUtils.lerp(land.min[0], land.max[0], random());
    const z = THREE.MathUtils.lerp(land.min[1], land.max[1], random());
    // Groves with clearings in between read better than evenly sprinkled trees.
    const grove = Math.sin(x * 1.9 + Math.sin(z * 1.3) * 1.6) * Math.sin(z * 2.1 + Math.sin(x * 1.1) * 1.4);
    if (grove < random() * 0.9 - 0.45 || !isInside(land, x, z)) continue;

    const clearance = landmarkClearance(x, z);
    // Saplings around the landmarks: a full-size tree would tower over a miniature castle.
    const size = scale * (0.75 + random() * 0.5) * THREE.MathUtils.lerp(0.3, 1, THREE.MathUtils.smoothstep(clearance, 0.1, 1.2));
    if (
      clearance > 0.04 + size * 0.2 &&
      groundHeight(x, z) < LAND_BASE_Y + TREE_LINE &&
      coastDistance(land, x, z) > 0.03 + size * 0.2 &&
      !occupiedRoads.hasWithin(x, z, size * 0.2 + 0.02) &&
      !occupied.hasWithin(x, z, size * 0.42)
    ) {
      occupied.add(x, z);
      trees.push({ x, z, scale: size, turn: random() * Math.PI * 2 });
    }
  }
  return trees;
}

const TREES = FORESTS.flatMap(plantForest);

type TreeKind = 'pine' | 'round' | 'sakura' | 'snowy' | 'palm';

/** Cherry blossoms gather around the landmarks; elsewhere they are a rare accent. */
function treeKind({ x, z }: Placement, index: number): TreeKind {
  if (z > SUBTROPICS_MIN_Z) return index % 4 === 0 ? 'round' : 'palm';
  if (z < HOKKAIDO_MAX_Z) return index % 4 === 0 ? 'pine' : 'snowy';
  const accent = landmarkClearance(x, z) < 0.9 ? 3 : 17;
  if (index % accent === 0) return 'sakura';
  return index % 5 < 3 ? 'pine' : 'round';
}

/** Each part of the country is drawn on its own, so that close-ups skip all the others. */
function chunkOf({ x, z }: Placement): number {
  if (z > SUBTROPICS_MIN_Z) return 0;
  if (z < HOKKAIDO_MAX_Z) return 1;
  if (z < -20 && x > 40) return 2;
  return x < 0 ? 3 : x < 15 ? 4 : x < 42 ? 5 : 6;
}

function intoChunks(items: Placement[]): Placement[][] {
  const chunks = new Map<number, Placement[]>();
  for (const item of items) {
    const chunk = chunks.get(chunkOf(item));
    if (chunk) chunk.push(item);
    else chunks.set(chunkOf(item), [item]);
  }
  return [...chunks.values()];
}

const TREE_MODELS: Record<TreeKind, THREE.BufferGeometry> = {
  pine: buildModel(pineTree()),
  round: buildModel(roundTree()),
  sakura: buildModel(sakuraTree()),
  snowy: buildModel(snowyPine()),
  palm: buildModel(palmTree()),
};

const TREE_KINDS = TREES.map(treeKind);
const TREE_GROUPS = (Object.keys(TREE_MODELS) as TreeKind[]).flatMap((kind) =>
  intoChunks(TREES.filter((_, index) => TREE_KINDS[index] === kind)).map((items) => ({ geometry: TREE_MODELS[kind], items })),
);

const HOUSE_GROUPS = HOUSE_VARIANTS.flatMap(({ geometry, windows, items }) =>
  intoChunks(items).map((chunk) => ({ geometry, windows, items: chunk })),
);

function Scatter({
  geometry,
  items,
  material = SOLID_MATERIAL,
  shadows = true,
}: {
  geometry: THREE.BufferGeometry;
  items: Placement[];
  material?: THREE.Material;
  shadows?: boolean;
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

const OCEAN_LOOK: Record<TimeOfDay, { deep: string; shallow: string; foam: number; glow: number; sparkle: string }> = {
  day: { deep: '#35b9d6', shallow: '#74e5dc', foam: 0.5, glow: 0.36, sparkle: '#ffffff' },
  sunset: { deep: '#4a9fb5', shallow: '#9ad6c8', foam: 0.4, glow: 0.28, sparkle: '#ffe2b0' },
  night: { deep: '#33607a', shallow: '#5b9fae', foam: 0.16, glow: 0.12, sparkle: '#bcd4ff' },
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

const oceanUniforms = {
  uTime: { value: 0 },
  uShore: { value: createShoreMap() },
  uShallow: { value: new THREE.Color() },
  uFoam: { value: 0 },
};

const OCEAN_MATERIAL = new THREE.MeshStandardMaterial({ roughness: 0.42 });
OCEAN_MATERIAL.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, oceanUniforms);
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
      uniform float uFoam;`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float swell = sin(vSea.x * 0.55 + uTime * 0.35 + sin(vSea.y * 0.45 + uTime * 0.2) * 1.4);
      float chop = sin(vSea.x * 1.5 - uTime * 0.4 + sin(vSea.y * 0.7 + vSea.x * 0.23) * 2.1)
        * sin(vSea.y * 4.6 + uTime * 0.7 + sin(vSea.x * 0.8 + vSea.y * 0.31) * 1.7);
      float seaFade = 1.0 - smoothstep(45.0, 140.0, distance(vSea, cameraPosition.xz));
      diffuseColor.rgb *= 1.0 + swell * 0.04 * seaFade;
      diffuseColor.rgb += diffuseColor.rgb * smoothstep(0.8, 1.0, chop) * 0.12 * seaFade;

      vec2 shoreUv = (vSea - vec2(${SHORE_MAP.x.toFixed(1)}, ${SHORE_MAP.z.toFixed(1)})) / ${SHORE_MAP.size.toFixed(1)};
      float shore = texture2D(uShore, shoreUv).r;
      diffuseColor.rgb = mix(diffuseColor.rgb, uShallow, smoothstep(0.0, 0.95, shore) * 0.85);
      // Two thin lines of foam travel outwards from every beach and dissolve.
      float wave = fract((1.0 - shore) * 2.2 - uTime * 0.1);
      float foam = smoothstep(0.0, 0.06, wave) * (1.0 - smoothstep(0.06, 0.2, wave));
      diffuseColor.rgb += foam * smoothstep(0.25, 0.95, shore) * uFoam;`,
    )
    .replace(
      '#include <fog_fragment>',
      `#include <fog_fragment>
      // Melts into the horizon just before the edge of the plane, whatever the zoom.
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(${(OCEAN_SIZE * 0.36).toFixed(1)}, ${(OCEAN_SIZE * 0.49).toFixed(1)}, distance(vSea, cameraPosition.xz)));`,
    );
};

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

function Ocean({ timeOfDay }: { timeOfDay: TimeOfDay }) {
  const look = OCEAN_LOOK[timeOfDay];
  const surface = useRef<THREE.Mesh>(null);
  const sparkles = useRef<THREE.InstancedMesh>(null);
  const matrix = useRef(new THREE.Matrix4());

  useLayoutEffect(() => {
    OCEAN_MATERIAL.color.set(look.deep).multiplyScalar(0.72);
    // A little self-illumination keeps the clouds' shadows on the water soft.
    OCEAN_MATERIAL.emissive.set(look.deep).multiplyScalar(look.glow);
    oceanUniforms.uShallow.value.set(look.shallow).multiplyScalar(0.85);
    oceanUniforms.uFoam.value = look.foam;
  }, [look]);

  useFrame(({ clock, camera }) => {
    const time = clock.elapsedTime;
    oceanUniforms.uTime.value = time;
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
 * Korea Strait ferry
 * ---------------------------------------------------------------------------------------------- */

/** Bow points along +x. */
const FERRY = (() => {
  const hull = (color: string, inset: number, bottom: number, top: number): Part => {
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
  };
  return buildModel([
    hull('#d93a34', 0.02, -0.06, 0.07),
    hull('#ffffff', 0, 0.07, 0.19),
    hull('#e4483f', -0.004, 0.115, 0.135),
    hull('#e9c79a', 0.02, 0.19, 0.196),
    clay('#ffffff', [0.58, 0.12, 0.23], -0.1, 0.19, 0),
    box('#5c9ed0', [0.5, 0.04, 0.236], -0.1, 0.235, 0),
    clay('#ffffff', [0.42, 0.09, 0.19], -0.12, 0.305, 0),
    box('#5c9ed0', [0.36, 0.032, 0.196], -0.12, 0.335, 0),
    clay('#ffffff', [0.12, 0.075, 0.2], 0.1, 0.305, 0),
    box('#35506b', [0.012, 0.035, 0.16], 0.162, 0.33, 0),
    cylinder('#e4483f', [0.045, 0.055, 0.13], -0.22, 0.39, 0),
    cylinder('#ffffff', [0.047, 0.05, 0.03], -0.22, 0.44, 0),
    cylinder('#3a4354', [0.046, 0.046, 0.018], -0.22, 0.515, 0),
    cylinder('#ffffff', [0.006, 0.008, 0.16], 0.03, 0.39, 0, 6),
    ...[-0.3, -0.14, 0.02].flatMap((x) => [
      ball('#ff8a3c', 0.022, x, 0.225, 0.13, 0.8),
      ball('#ff8a3c', 0.022, x, 0.225, -0.13, 0.8),
    ]),
    curvedRoof('#ffffff', { base: [0.14, 0.22], top: [0.1, 0.16], height: 0.02, lift: 0 }, 0.1, 0.38, 0),
  ]);
})();

const FERRY_WINDOWS = buildModel([
  ...[-0.29, -0.19, -0.09, 0.01, 0.11].flatMap((x) => [
    box('#fff0bd', [0.045, 0.028, 0.004], x, 0.241, 0.119),
    box('#fff0bd', [0.045, 0.028, 0.004], x, 0.241, -0.119),
  ]),
  ball('#ff6b57', 0.014, 0.03, 0.56, 0),
]);

/** Open chevron trailing behind the stern. */
const WAKE_GEOMETRY = buildModel(
  [1, -1].map((side) => {
    const arm = new THREE.PlaneGeometry(0.34, 0.035).rotateX(-Math.PI / 2);
    arm.translate(-0.17, 0, 0);
    arm.rotateY(side * 0.5);
    return tint(arm, '#ffffff');
  }),
);

const WAKES = [0, 1, 2, 3, 4];

/** Sea part of the real Busan ↔ Hakata crossing, from harbour mouth to harbour mouth. */
const FERRY_LANE = new THREE.CatmullRomCurve3(
  buildRealRouteWaypoints(latLonToScene(35.1155, 129.0495), latLonToScene(33.6063, 130.3986), 'ferry')
    .filter(([x, y, z]) => y < LAND_BASE_Y / 2 && LANDMASSES.every((land) => !isInside(land, x, z) && coastDistance(land, x, z) > 0.22))
    .map(([x, , z]) => new THREE.Vector3(x, 0, z)),
  false,
  'centripetal',
);
const FERRY_SCALE = 0.4;
/** Seconds for a round trip. */
const FERRY_PERIOD = 150;

function Ferry({ lit }: { lit: boolean }) {
  const ship = useRef<THREE.Group>(null);
  const hull = useRef<THREE.Group>(null);
  const wakes = useRef<THREE.Group>(null);
  const tangent = useRef(new THREE.Vector3());

  useFrame(({ clock }, delta) => {
    const time = clock.elapsedTime;
    const phase = (time / FERRY_PERIOD + 0.2) * Math.PI * 2;
    // Eases out of one harbour and into the other, turning around while it is nearly still.
    const progress = 0.5 - 0.5 * Math.cos(phase);
    const heading = Math.sin(phase) >= 0 ? 1 : -1;
    if (ship.current && hull.current) {
      FERRY_LANE.getPointAt(progress, ship.current.position);
      FERRY_LANE.getTangentAt(progress, tangent.current).multiplyScalar(heading);
      const course = Math.atan2(-tangent.current.z, tangent.current.x);
      const turn = THREE.MathUtils.euclideanModulo(course - ship.current.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
      ship.current.rotation.y += turn * (1 - Math.exp(-Math.min(delta, 0.1) * 0.8));
      hull.current.position.y = Math.sin(time * 1.3) * 0.012;
      hull.current.rotation.x = Math.sin(time * 1.1) * 0.03;
      hull.current.rotation.z = Math.sin(time * 0.9 + 1) * 0.018;
    }
    const speed = Math.abs(Math.sin(phase));
    wakes.current?.children.forEach((child, index) => {
      const life = (time * 0.32 + index / WAKES.length) % 1;
      child.position.x = -0.42 - life * 1.0;
      child.scale.set(0.6 + life * 0.8, 1, 0.6 + life * 1.2);
      const material = (child as THREE.Mesh).material as THREE.MeshBasicMaterial;
      material.opacity = (1 - life) * 0.7 * speed;
    });
  });

  return (
    <group ref={ship} scale={FERRY_SCALE}>
      <group ref={hull}>
        <mesh geometry={FERRY} material={SOLID_MATERIAL} castShadow receiveShadow />
        <mesh geometry={FERRY_WINDOWS} material={lampMaterial(lit)} />
      </group>
      <group ref={wakes} position={[0, 0.05, 0]}>
        {WAKES.map((index) => (
          <mesh key={index} geometry={WAKE_GEOMETRY} renderOrder={1}>
            <meshBasicMaterial color="#ffffff" transparent opacity={0} depthWrite={false} />
          </mesh>
        ))}
      </group>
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
  mapLabel('korea', { ko: '대한민국', ja: '大韓民国' }, 'country', 1, [36.62, 128.2]),
  mapLabel('japan', 'map.japan', 'country', 1, [37.25, 139.87]),

  mapLabel('dokdo', 'map.dokdo', 'territory', 1, [37.2422, 131.8644]),
  mapLabel('ulleungdo', 'map.ulleungdo', 'territory', 1, [37.506, 130.857], 'top'),
  mapLabel('baengnyeongdo', 'map.baengnyeongdo', 'territory', 1, [37.968, 124.663], 'left'),
  mapLabel('jeju', { ko: '제주도', ja: '済州島' }, 'territory', 1, [33.38, 126.55], 'top'),
  mapLabel('marado', 'map.marado', 'territory', 1, [33.116, 126.268], 'bottom'),
  mapLabel('tsushima', 'map.tsushima', 'territory', 1, [34.42, 129.33], 'left'),
  mapLabel('okinawa', 'map.okinawa', 'territory', 1, [26.45, 127.95]),
  mapLabel('miyako-ishigaki', 'map.miyakoIshigaki', 'territory', 1, [24.55, 124.75], 'top'),
  mapLabel('sado', 'map.sado', 'territory', 1, [38.04, 138.37], 'left'),

  mapLabel('seoul', { ko: '서울', ja: 'ソウル' }, 'city', 1, [37.5665, 126.978]),
  mapLabel('busan', 'map.busan', 'city', 1, [35.18, 129.07]),
  mapLabel('fukuoka', 'map.fukuoka', 'city', 1, [33.5897, 130.4207], 'left'),
  mapLabel('osaka', { ko: '오사카', ja: '大阪' }, 'city', 1, [34.7335, 135.5002]),
  mapLabel('awaji', 'map.awaji', 'territory', 1, [34.42, 134.86], 'bottom'),
  mapLabel('tokyo', { ko: '도쿄', ja: '東京' }, 'city', 1, [35.6812, 139.7671]),
  mapLabel('sapporo', { ko: '삿포로', ja: '札幌' }, 'city', 1, [43.0687, 141.3508]),
  mapLabel('naha', { ko: '나하', ja: '那覇' }, 'city', 1, [26.215, 127.6862], 'left'),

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
  mapLabel('beppu', { ko: '벳푸', ja: '別府' }, 'city', 2, [33.2794, 131.5002]),
  mapLabel('kagoshima', 'map.kagoshima', 'city', 2, [31.6, 130.55]),
  mapLabel('hiroshima', 'map.hiroshima', 'city', 2, [34.3978, 132.4752], 'top'),
  mapLabel('shikoku', 'map.shikoku', 'territory', 2, [33.72, 133.5], 'bottom'),
  mapLabel('kyoto', { ko: '교토', ja: '京都' }, 'city', 2, [34.9858, 135.7588], 'top'),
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

/** Names of both countries, their islands and main cities, arranged so that they never overlap. */
function MapLabels({ timeOfDay, locale }: { timeOfDay: TimeOfDay; locale: Locale }) {
  const states = useRef<LabelState[]>(
    MAP_LABELS.map(() => ({ anchor: null, name: null, measured: null, width: 0, height: 0, spot: 0 })),
  );
  const look = LABEL_LOOK[timeOfDay];

  useFrame(({ camera, size }) => {
    camera.getWorldDirection(labelView);
    const zoom = camera.position.y / Math.max(0.1, -labelView.y);
    const tier2 = 1 - THREE.MathUtils.smoothstep(zoom, ...TIER_2_FADE);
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
    </>
  );
}

/** Pointer travel (px) above which a click is really the end of a camera drag. */
const DRAG_TOLERANCE = 6;

const roundCoord = (value: number) => Number(value.toFixed(3));

export function DioramaWorld({ timeOfDay, locale, showLabels = true, pickMode, onPickLocation }: DioramaWorldProps) {
  const lit = timeOfDay !== 'day';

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
      <Ocean timeOfDay={timeOfDay} />
      <Ferry lit={lit} />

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

      <Network timeOfDay={timeOfDay} />

      {TREE_GROUPS.map(({ geometry, items }, index) => (
        <Scatter key={index} geometry={geometry} items={items} />
      ))}
      {HOUSE_GROUPS.map(({ geometry, windows, items }, index) => (
        <group key={index}>
          <Scatter geometry={geometry} items={items} />
          <Scatter geometry={windows} items={items} material={lampMaterial(lit)} shadows={false} />
        </group>
      ))}

      {showLabels && <MapLabels timeOfDay={timeOfDay} locale={locale} />}
    </group>
  );
}
