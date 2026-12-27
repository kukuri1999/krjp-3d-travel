import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PRESET_LOCATIONS } from '../../data/presets';
import type { ItineraryItem, TimeOfDay } from '../../types/trip';
import { LAND_BASE_Y, getTerrainElevationAt, latLonToScene } from '../../utils/geo';

export interface LandmarksProps {
  timeOfDay: TimeOfDay;
  /** Every stay of the trip: each one gets a hotel of its own on the map. */
  hotelItems?: ItineraryItem[];
}

type Vec3 = [number, number, number];

/* -------------------------------------------------------------------------------------------------
 * Modelling kit
 *
 * Every model is a list of vertex-colored primitives merged into a single geometry, so a whole castle
 * costs one draw call. Unless noted otherwise, (x, y, z) is the centre of a part's *base*.
 * ---------------------------------------------------------------------------------------------- */

export type Part = THREE.BufferGeometry;

export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bakes a color into the geometry; `jitter` varies the lightness per triangle (stone, rock). */
export function tint(source: THREE.BufferGeometry, color: string, jitter = 0): Part {
  const geometry = source.index ? source.toNonIndexed() : source;
  geometry.deleteAttribute('uv');
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const base = new THREE.Color(color);
  const shade = new THREE.Color();
  const random = seededRandom(count);
  for (let i = 0; i < count; i++) {
    if (i % 3 === 0) shade.copy(base).multiplyScalar(1 + (random() - 0.5) * 2 * jitter);
    shade.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export function buildModel(parts: Part[]): THREE.BufferGeometry {
  return mergeGeometries(parts);
}

/** Moves a finished set of parts, e.g. to reuse a sub-model inside a larger one. */
export function place(parts: Part[], x: number, y: number, z: number, ry = 0, scale = 1): Part[] {
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
    new THREE.Vector3(scale, scale, scale),
  );
  parts.forEach((part) => part.applyMatrix4(matrix));
  return parts;
}

export function box(color: string, size: Vec3, x: number, y: number, z: number, ry = 0): Part {
  const geometry = new THREE.BoxGeometry(...size);
  geometry.translate(0, size[1] / 2, 0);
  geometry.rotateY(ry);
  geometry.translate(x, y, z);
  return tint(geometry, color);
}

/** Softly rounded box for the main building volumes. */
export function clay(color: string, size: Vec3, x: number, y: number, z: number, ry = 0): Part {
  const geometry = new RoundedBoxGeometry(...size, 2, Math.min(...size) * 0.14);
  geometry.translate(0, size[1] / 2, 0);
  geometry.rotateY(ry);
  geometry.translate(x, y, z);
  return tint(geometry, color);
}

export function cylinder(
  color: string,
  [top, bottom, height]: [top: number, bottom: number, height: number],
  x: number,
  y: number,
  z: number,
  segments = 14,
  ry = 0,
): Part {
  let geometry: THREE.BufferGeometry = new THREE.CylinderGeometry(top, bottom, height, segments);
  geometry.translate(0, height / 2, 0);
  geometry.rotateY(ry);
  geometry.translate(x, y, z);
  if (segments <= 8) {
    geometry = geometry.toNonIndexed();
    geometry.computeVertexNormals();
  }
  return tint(geometry, color);
}

/** (x, y, z) is the centre of the ball. */
export function ball(color: string, radius: number, x: number, y: number, z: number, squash = 1): Part {
  const geometry = new THREE.IcosahedronGeometry(radius, 1);
  geometry.scale(1, squash, 1);
  geometry.translate(x, y, z);
  return tint(geometry, color);
}

function rock(color: string, radius: number, x: number, y: number, z: number, ry: number): Part {
  const geometry = new THREE.IcosahedronGeometry(radius, 0);
  geometry.scale(1, 0.75, 0.85);
  geometry.rotateY(ry);
  geometry.translate(x, y, z);
  return tint(geometry, color, 0.12);
}

/** Thin rod between two points. */
export function rod(color: string, from: Vec3, to: Vec3, radius: number): Part {
  const start = new THREE.Vector3(...from);
  const direction = new THREE.Vector3(...to).sub(start);
  const length = direction.length();
  const geometry = new THREE.CylinderGeometry(radius, radius, length, 6);
  geometry.translate(0, length / 2, 0);
  geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()),
  );
  geometry.translate(...from);
  return tint(geometry, color);
}

/** Flat ellipse facing up. */
export function disc(color: string, rx: number, rz: number, x: number, y: number, z: number): Part {
  const geometry = new THREE.CircleGeometry(1, 28);
  geometry.rotateX(-Math.PI / 2);
  geometry.scale(rx, 1, rz);
  geometry.translate(x, y, z);
  return tint(geometry, color);
}

/** Pitched roof (ridge along local z): gable infill plus two overhanging slabs. */
export function pitchedRoof(
  colors: { slab: string; gable: string },
  [width, height, depth]: Vec3,
  overhang: number,
  x: number,
  y: number,
  z: number,
  ry = 0,
): Part[] {
  const gable = new THREE.Shape([
    new THREE.Vector2(-width / 2, 0),
    new THREE.Vector2(width / 2, 0),
    new THREE.Vector2(0, height),
  ]);
  const infill = new THREE.ExtrudeGeometry(gable, { depth, bevelEnabled: false });
  infill.translate(0, 0, -depth / 2);

  const thickness = Math.max(0.018, height * 0.14);
  const slope = Math.hypot(width / 2, height);
  const angle = Math.atan2(height, width / 2);
  const length = slope + overhang;
  const slabs = [1, -1].map((side) => {
    const slab = new THREE.BoxGeometry(length, thickness, depth + overhang * 2);
    slab.translate((side * length) / 2, thickness / 2, 0);
    slab.rotateZ(-side * angle);
    slab.translate(0, height, 0);
    return tint(slab, colors.slab);
  });
  return place([tint(infill, colors.gable), ...slabs], x, y, z, ry);
}

/**
 * Hipped Japanese roof with a concave slope and upturned corners. With `lift: 0` the same profile is
 * the "musha-gaeshi" curve of a castle's stone foundation.
 */
export function curvedRoof(
  color: string,
  shape: { base: [number, number]; top: [number, number]; height: number; lift: number; jitter?: number },
  x: number,
  y: number,
  z: number,
  ry = 0,
): Part {
  const RINGS = 5;
  const SIDE = 8;
  const corners: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const perimeter: [number, number][] = [];
  corners.forEach(([cx, cz], index) => {
    const [nx, nz] = corners[(index + 1) % 4];
    for (let i = 0; i < SIDE; i++) {
      const t = i / SIDE;
      perimeter.push([cx + (nx - cx) * t, cz + (nz - cz) * t]);
    }
  });

  const point = (index: number, ring: number): Vec3 => {
    const [ux, uz] = perimeter[index % perimeter.length];
    const t = ring / RINGS;
    const corner = Math.abs(ux * uz) ** 3;
    return [
      (ux * THREE.MathUtils.lerp(shape.base[0], shape.top[0], t)) / 2,
      shape.height * t ** 1.5 + shape.lift * corner * (1 - t) ** 2,
      (uz * THREE.MathUtils.lerp(shape.base[1], shape.top[1], t)) / 2,
    ];
  };

  const positions: number[] = [];
  const triangle = (a: Vec3, b: Vec3, c: Vec3) => positions.push(...a, ...b, ...c);
  for (let i = 0; i < perimeter.length; i++) {
    for (let ring = 0; ring < RINGS; ring++) {
      const a = point(i, ring);
      const b = point(i + 1, ring);
      const c = point(i, ring + 1);
      const d = point(i + 1, ring + 1);
      triangle(a, c, b);
      triangle(b, c, d);
    }
    triangle(point(i, 0), point(i + 1, 0), [0, 0, 0]);
    triangle(point(i, RINGS), [0, shape.height, 0], point(i + 1, RINGS));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.rotateY(ry);
  geometry.translate(x, y, z);
  return tint(geometry, color, shape.jitter);
}

/** Curved wall following an arc whose centre is at (x, y, z); the arc bulges towards -z. */
function arcWall(
  color: string,
  [inner, outer]: [number, number],
  halfAngle: number,
  height: number,
  x: number,
  y: number,
  z: number,
): Part {
  const shape = new THREE.Shape();
  const middle = Math.PI / 2;
  shape.absarc(0, 0, outer, middle - halfAngle, middle + halfAngle, false);
  shape.absarc(0, 0, inner, middle + halfAngle, middle - halfAngle, true);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 18,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(x, y, z);
  return tint(geometry, color);
}

export function pineTree(x = 0, z = 0, scale = 1): Part[] {
  return place(
    [
      cylinder('#8a5a3b', [0.03, 0.04, 0.12], 0, 0, 0, 6),
      cylinder('#3f9a5f', [0.05, 0.19, 0.2], 0, 0.09, 0, 8),
      cylinder('#4bab69', [0.03, 0.15, 0.19], 0, 0.21, 0, 8, 0.4),
      cylinder('#5bbd76', [0, 0.11, 0.19], 0, 0.33, 0, 8, 0.8),
    ],
    x,
    0,
    z,
    0,
    scale,
  );
}

function leafyTree(trunk: string, leaves: [string, string, string]) {
  return (x = 0, z = 0, scale = 1): Part[] =>
    place(
      [
        cylinder(trunk, [0.022, 0.038, 0.2], 0, 0, 0, 6),
        ball(leaves[0], 0.15, 0, 0.29, 0, 0.9),
        ball(leaves[1], 0.11, 0.1, 0.24, 0.05, 0.9),
        ball(leaves[1], 0.105, -0.1, 0.25, 0.03, 0.9),
        ball(leaves[2], 0.095, 0.02, 0.39, -0.02, 0.9),
        ball(leaves[2], 0.085, -0.02, 0.25, 0.11, 0.9),
      ],
      x,
      0,
      z,
      0,
      scale,
    );
}

export const roundTree = leafyTree('#8f6244', ['#6cc062', '#5db258', '#86d073']);
export const sakuraTree = leafyTree('#7a4e40', ['#ffb7cf', '#ff9fc0', '#ffd3e1']);
const plumTree = leafyTree('#6b4438', ['#ff8fb8', '#f76f9f', '#ffb3cd']);

/* -------------------------------------------------------------------------------------------------
 * Shared materials
 * ---------------------------------------------------------------------------------------------- */

export const SOLID_MATERIAL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });

const LAMP_OFF = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
const LAMP_ON = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
/** Windows and lanterns: ordinary paint by day, self-lit in the evening. */
export const lampMaterial = (lit: boolean): THREE.Material => (lit ? LAMP_ON : LAMP_OFF);

const GLASS_DAY = new THREE.MeshStandardMaterial({ color: '#8ed3f2', roughness: 0.18, metalness: 0.15 });
const GLASS_LIT = new THREE.MeshStandardMaterial({
  color: '#6f8fa3',
  roughness: 0.18,
  emissive: '#ffc873',
  emissiveIntensity: 0.75,
});
const TOWER_LIT = new THREE.MeshStandardMaterial({
  color: '#7cc9f5',
  roughness: 0.15,
  emissive: '#2f9dff',
  emissiveIntensity: 0.5,
});

/** Floodlit steelwork: keeps its paint but shines in one color. */
const floodlit = (color: string, intensity: number) =>
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, emissive: color, emissiveIntensity: intensity });
const FLOODLIT_ORANGE = floodlit('#ff6a14', 1.15);
const FLOODLIT_BLUE = floodlit('#3f9dff', 0.6);
const FLOODLIT_RED = floodlit('#ff4326', 0.55);
const FLOODLIT_ROSE = floodlit('#a878ff', 0.24);
const FLOODLIT_OCEAN = floodlit('#2f7dff', 0.55);

/** Day and evening material of a facade. */
interface Glazing {
  day: THREE.Material;
  lit: THREE.Material;
}

const SILVER_GLASS: Glazing = {
  day: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.18 }),
  lit: new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.2,
    metalness: 0.18,
    emissive: '#7fb8ff',
    emissiveIntensity: 0.42,
  }),
};

/** Canals, rivers and moats. `WaterShimmer` lets them glitter. */
const WATER_DAY = new THREE.MeshStandardMaterial({ color: '#56bfdc', roughness: 0.1, emissive: '#3fa9d0', emissiveIntensity: 0.12 });
const WATER_LIT = new THREE.MeshStandardMaterial({ color: '#3f7fa8', roughness: 0.1, emissive: '#2568a0', emissiveIntensity: 0.4 });
/** Streaks of lamplight on the water. */
const REFLECTION_MATERIAL = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.5,
  depthWrite: false,
  toneMapped: false,
});
const MIST_MATERIAL = new THREE.MeshStandardMaterial({
  color: '#ffffff',
  emissive: '#ffffff',
  emissiveIntensity: 0.12,
  roughness: 1,
  transparent: true,
  opacity: 0.6,
  depthWrite: false,
});
// Puffs dissolve towards their outline, so that no silhouette is left of the balls they are made of.
MIST_MATERIAL.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    `diffuseColor.a *= pow(abs(dot(normalize(vNormal), normalize(vViewPosition))), 1.8);
    #include <opaque_fragment>`,
  );
};

/* -------------------------------------------------------------------------------------------------
 * Models (origin on the ground, front facing +z)
 * ---------------------------------------------------------------------------------------------- */

const WINDOW = '#ffe7a3';
const LANTERN = '#ff5436';

interface ModelGeometry {
  solid: THREE.BufferGeometry;
  /** Windows, lanterns and other parts that light up in the evening. */
  lamps?: THREE.BufferGeometry;
  glass?: THREE.BufferGeometry;
  /** Painted by day, floodlit in the evening. */
  glow?: THREE.BufferGeometry;
  water?: THREE.BufferGeometry;
  /** Light on the water, only there in the evening. */
  reflections?: THREE.BufferGeometry;
}

function createHome(): ModelGeometry {
  const fence: Part[] = [];
  const picket = (x: number, z: number) => fence.push(box('#ffffff', [0.035, 0.17, 0.035], x, 0, z));
  for (let i = 0; i <= 12; i++) {
    const x = -0.9 + i * 0.15;
    picket(x, -0.62);
    if (Math.abs(x) > 0.2) picket(x, 0.74);
  }
  for (let i = 1; i < 9; i++) {
    picket(-0.9, -0.62 + i * 0.151);
    picket(0.9, -0.62 + i * 0.151);
  }
  fence.push(
    box('#ffffff', [1.8, 0.025, 0.018], 0, 0.09, -0.62),
    box('#ffffff', [0.6, 0.025, 0.018], -0.6, 0.09, 0.74),
    box('#ffffff', [0.6, 0.025, 0.018], 0.6, 0.09, 0.74),
    box('#ffffff', [0.018, 0.025, 1.36], -0.9, 0.09, 0.06),
    box('#ffffff', [0.018, 0.025, 1.36], 0.9, 0.09, 0.06),
  );

  return {
    solid: buildModel([
      ...fence,
      box('#a9da85', [1.86, 0.02, 1.42], 0, 0, 0.06),
      clay('#d8cbb8', [1.0, 0.07, 0.76], 0, 0, -0.1),
      clay('#fff2da', [0.92, 0.48, 0.68], 0, 0.05, -0.1),
      ...pitchedRoof({ slab: '#dc6b4b', gable: '#fff2da' }, [0.68, 0.36, 0.88], 0.08, 0, 0.51, -0.1, Math.PI / 2),
      box('#c85a3d', [1.06, 0.04, 0.07], 0, 0.88, -0.1),
      box('#b9583f', [0.13, 0.36, 0.13], 0.27, 0.7, -0.24),
      box('#f6e6cf', [0.17, 0.04, 0.17], 0.27, 1.05, -0.24),
      box('#a4633c', [0.18, 0.3, 0.03], 0, 0.06, 0.245),
      ball('#ffd35c', 0.014, 0.055, 0.2, 0.27),
      box('#dc6b4b', [0.28, 0.03, 0.14], 0, 0.39, 0.29),
      box('#ffffff', [0.22, 0.22, 0.02], -0.29, 0.2, 0.24),
      box('#ffffff', [0.22, 0.22, 0.02], 0.29, 0.2, 0.24),
      box('#c9774f', [0.24, 0.05, 0.06], -0.29, 0.15, 0.27),
      box('#c9774f', [0.24, 0.05, 0.06], 0.29, 0.15, 0.27),
      ...[-0.36, -0.29, -0.22, 0.22, 0.29, 0.36].map((x, i) =>
        ball(i % 2 ? '#ffd04f' : '#ff7f9c', 0.03, x, 0.215, 0.28),
      ),
      ...[0.36, 0.5, 0.64, 0.78].map((z, i) => disc('#efe3cd', 0.09, 0.055, i % 2 ? 0.025 : -0.025, 0.024, z)),
      cylinder('#ffffff', [0.014, 0.014, 0.14], 0.27, 0, 0.84, 6),
      clay('#e8483b', [0.08, 0.07, 0.11], 0.27, 0.14, 0.84),
      ...roundTree(-0.66, 0.42, 1.15),
      ball('#69b85e', 0.09, 0.66, 0.06, 0.36, 0.85),
      ball('#7cc96b', 0.07, 0.77, 0.05, 0.44, 0.85),
    ]),
    lamps: buildModel([
      box(WINDOW, [0.17, 0.17, 0.02], -0.29, 0.225, 0.25),
      box(WINDOW, [0.17, 0.17, 0.02], 0.29, 0.225, 0.25),
      box(WINDOW, [0.02, 0.17, 0.2], 0.46, 0.225, -0.1),
      box(WINDOW, [0.02, 0.17, 0.2], -0.46, 0.225, -0.1),
      cylinder(WINDOW, [0.055, 0.055, 0.02], 0, 0, 0, 14).rotateZ(Math.PI / 2).translate(0.45, 0.62, -0.1),
      ball('#ffd98a', 0.026, 0.13, 0.33, 0.27),
    ]),
  };
}

function airplane(accent: string): Part[] {
  const fuselage = new THREE.CapsuleGeometry(0.042, 0.3, 4, 10);
  fuselage.rotateX(Math.PI / 2);
  fuselage.translate(0, 0.085, 0);
  const wing = (side: number) => {
    const geometry = new THREE.BoxGeometry(0.22, 0.012, 0.075);
    geometry.translate(side * 0.11, 0, 0);
    geometry.rotateY(side * 0.35);
    geometry.translate(0, 0.075, 0.02);
    return tint(geometry, '#eef4f9');
  };
  return [
    tint(fuselage, '#ffffff'),
    wing(1),
    wing(-1),
    box(accent, [0.012, 0.1, 0.07], 0, 0.11, -0.165),
    box('#eef4f9', [0.16, 0.01, 0.045], 0, 0.1, -0.17),
    cylinder(accent, [0.02, 0.02, 0.06], 0, 0, 0, 8).rotateX(Math.PI / 2).translate(0.1, 0.05, 0.02),
    cylinder(accent, [0.02, 0.02, 0.06], 0, 0, 0, 8).rotateX(Math.PI / 2).translate(-0.1, 0.05, 0.02),
    box('#54708a', [0.05, 0.018, 0.02], 0, 0.1, 0.17),
    cylinder('#4b5563', [0.012, 0.012, 0.045], 0, 0, 0.12, 6),
    cylinder('#4b5563', [0.012, 0.012, 0.045], 0.04, 0, -0.03, 6),
    cylinder('#4b5563', [0.012, 0.012, 0.045], -0.04, 0, -0.03, 6),
  ];
}

function runway(length: number, width: number, x: number, z: number): Part[] {
  const dashes = Math.floor(length / 0.2);
  return [
    box('#cfd6d3', [length + 0.1, 0.012, width + 0.1], x, 0, z),
    box('#59626f', [length, 0.02, width], x, 0, z),
    ...Array.from({ length: dashes - 1 }, (_, i) =>
      box('#ffffff', [0.1, 0.004, 0.018], x + (i - (dashes - 2) / 2) * 0.2, 0.02, z),
    ),
    ...[-1, 1].flatMap((end) =>
      [-0.3, -0.1, 0.1, 0.3].map((lane) =>
        box('#ffffff', [0.07, 0.004, width * 0.1], x + end * (length / 2 - 0.06), 0.02, z + lane * width),
      ),
    ),
  ];
}

const ICN_ARC_Z = 1.05;

function createIncheonAirport(): ModelGeometry {
  return {
    solid: buildModel([
      box('#d9dfdc', [2.0, 0.01, 0.72], 0, 0, 0.02),
      ...runway(2.05, 0.28, 0, 0.62),
      arcWall('#e9eef2', [1.34, 1.68], 0.58, 0.06, 0, 0, ICN_ARC_Z),
      arcWall('#ffffff', [1.29, 1.73], 0.61, 0.045, 0, 0.31, ICN_ARC_Z),
      arcWall('#dfe9f1', [1.42, 1.6], 0.5, 0.05, 0, 0.35, ICN_ARC_Z),
      ...[-0.5, -0.25, 0, 0.25, 0.5].map((angle) =>
        rod(
          '#ffffff',
          [Math.sin(angle) * 1.32, 0.02, ICN_ARC_Z - Math.cos(angle) * 1.32],
          [Math.sin(angle) * 1.36, 0.33, ICN_ARC_Z - Math.cos(angle) * 1.36],
          0.014,
        ),
      ),
      // Boarding bridge
      box('#c7d2da', [0.05, 0.05, 0.2], 0.16, 0.1, -0.16),
      // Control tower
      cylinder('#cfd8de', [0.13, 0.15, 0.08], 1.04, 0, -0.32),
      cylinder('#ffffff', [0.05, 0.075, 0.74], 1.04, 0.05, -0.32),
      cylinder('#ff8a4c', [0.058, 0.061, 0.05], 1.04, 0.5, -0.32),
      cylinder('#eef3f6', [0.14, 0.07, 0.07], 1.04, 0.74, -0.32),
      cylinder('#ffffff', [0.12, 0.15, 0.04], 1.04, 0.93, -0.32),
      ...place(airplane('#2f7fd6'), 0.16, 0.01, 0.12, 0.35, 1.05),
    ]),
    glass: buildModel([
      arcWall('#ffffff', [1.36, 1.66], 0.57, 0.26, 0, 0.055, ICN_ARC_Z),
      cylinder('#ffffff', [0.145, 0.125, 0.12], 1.04, 0.81, -0.32),
    ]),
  };
}

/** Runway edge lights in two alternating groups, so blinking is a visibility toggle. */
function createEdgeLights(phase: number): THREE.BufferGeometry {
  const lights: Part[] = [];
  for (let i = 0; i < 9; i++) {
    [-1, 1].forEach((side, row) => {
      if ((i + row) % 2 === phase) {
        lights.push(ball(i % 4 === 0 ? '#ff6b57' : '#ffe08a', 0.022, -1 + i * 0.25, 0.03, 0.62 + side * 0.17));
      }
    });
  }
  return buildModel(lights);
}

const RADAR_DISH = buildModel([
  cylinder('#94a3b8', [0.012, 0.016, 0.07], 0, 0, 0, 8),
  cylinder('#ffffff', [0.1, 0.05, 0.03], 0, 0, 0).rotateX(1.15).translate(0, 0.1, 0.015),
  rod('#ef4444', [0, 0.1, 0.03], [0, 0.13, 0.1], 0.006),
]);

function createFukuokaAirport(): ModelGeometry {
  return {
    solid: buildModel([
      box('#d9dfdc', [1.25, 0.01, 0.34], 0, 0, 0.04),
      ...runway(1.35, 0.2, 0.1, -0.33),
      clay('#f4f7f9', [0.78, 0.06, 0.26], 0, 0, 0.08),
      clay('#ffffff', [0.84, 0.045, 0.32], 0, 0.21, 0.08),
      clay('#5aa9e6', [0.3, 0.05, 0.2], 0, 0.245, 0.08),
      cylinder('#ffffff', [0.032, 0.048, 0.42], 0.55, 0, 0.1, 12),
      cylinder('#eef3f6', [0.085, 0.045, 0.045], 0.55, 0.41, 0.1),
      cylinder('#5aa9e6', [0.05, 0.09, 0.035], 0.55, 0.53, 0.1),
      rod('#ef4444', [0.55, 0.56, 0.1], [0.55, 0.65, 0.1], 0.006),
      ...place(airplane('#e8553d'), -0.2, 0.012, -0.33, Math.PI / 2, 0.68),
    ]),
    glass: buildModel([
      box('#ffffff', [0.74, 0.17, 0.23], 0, 0.05, 0.08),
      cylinder('#ffffff', [0.088, 0.078, 0.08], 0.55, 0.45, 0.1),
    ]),
  };
}

const TOWER_HEIGHT = 1.62;

function beachUmbrella(color: string, x: number, z: number): Part[] {
  return [
    rod('#ffffff', [x, 0, z], [x + 0.03, 0.2, z], 0.007),
    cylinder(color, [0.005, 0.12, 0.065], x + 0.03, 0.17, z, 8),
    ball('#ffffff', 0.012, x + 0.03, 0.24, z),
    box(color, [0.07, 0.008, 0.15], x + 0.13, 0.012, z + 0.03, 0.2),
  ];
}

function createFukuokaTower(): ModelGeometry {
  const corner = (index: number, radius: number, y: number): Vec3 => {
    const angle = (index * Math.PI * 2) / 3;
    return [Math.sin(angle) * radius, y, Math.cos(angle) * radius];
  };
  const radiusAt = (y: number) => THREE.MathUtils.lerp(0.21, 0.1, y / TOWER_HEIGHT);

  return {
    solid: buildModel([
      disc('#f7e2b2', 0.46, 0.3, 0, 0.008, -0.12),
      cylinder('#e6ebee', [0.33, 0.36, 0.05], 0, 0, 0, 20),
      cylinder('#cfe0ea', [0.24, 0.27, 0.09], 0, 0.04, 0, 3),
      ...[0, 1, 2].map((i) => rod('#ffffff', corner(i, 0.215, 0.05), corner(i, 0.105, TOWER_HEIGHT + 0.05), 0.012)),
      ...[0.3, 0.55, 0.8, 1.3, 1.5].map((y) =>
        cylinder('#f2fbff', [radiusAt(y) + 0.006, radiusAt(y) + 0.008, 0.014], 0, y + 0.05, 0, 3),
      ),
      // Observation deck
      cylinder('#ffffff', [0.2, 0.16, 0.05], 0, 1.03, 0, 20),
      cylinder('#ffffff', [0.17, 0.2, 0.035], 0, 1.13, 0, 20),
      cylinder('#ffffff', [0.05, 0.12, 0.06], 0, TOWER_HEIGHT + 0.05, 0, 3),
      cylinder('#e8eef2', [0.008, 0.02, 0.42], 0, TOWER_HEIGHT + 0.1, 0, 8),
      cylinder('#ef6a5a', [0.013, 0.015, 0.06], 0, TOWER_HEIGHT + 0.26, 0, 8),
      ...beachUmbrella('#ff9fb8', -0.36, -0.18),
      ...beachUmbrella('#8fd9c8', 0.24, -0.26),
    ]),
    glass: cylinder('#ffffff', [0.1, 0.21, TOWER_HEIGHT], 0, 0.05, 0, 3),
    lamps: buildModel([
      cylinder('#fff0b8', [0.193, 0.193, 0.05], 0, 1.08, 0, 20),
      ball('#ff7a6b', 0.022, 0, TOWER_HEIGHT + 0.53, 0),
      box(WINDOW, [0.13, 0.06, 0.02], 0, 0.05, 0.27),
    ]),
  };
}

function createHakataStation(): ModelGeometry {
  return {
    solid: buildModel([
      box('#e4ddd0', [0.76, 0.015, 0.5], 0, 0, 0.05),
      clay('#f3e6d0', [0.66, 0.34, 0.28], 0, 0, 0),
      clay('#e7d3b4', [0.2, 0.42, 0.3], -0.23, 0, 0),
      clay('#8d99a6', [0.68, 0.03, 0.3], 0, 0.335, 0),
      box('#8ecf78', [0.34, 0.03, 0.2], 0.12, 0.36, 0),
      ball('#5fb35b', 0.045, 0.05, 0.41, 0),
      ball('#6cc062', 0.038, 0.2, 0.405, 0.03),
      box('#d9382f', [0.44, 0.045, 0.02], 0.1, 0.27, 0.145),
      cylinder('#ffffff', [0.045, 0.045, 0.02], 0, 0, 0, 16).rotateX(Math.PI / 2).translate(-0.23, 0.33, 0.145),
      box('#374151', [0.006, 0.03, 0.006], -0.23, 0.33, 0.168),
      box('#374151', [0.022, 0.006, 0.006], -0.22, 0.33, 0.168),
      box('#ffffff', [0.5, 0.018, 0.1], 0.08, 0.12, 0.19),
      ...[-0.13, 0.08, 0.29].map((x) => cylinder('#9aa7b3', [0.009, 0.009, 0.12], x, 0, 0.225, 6)),
    ]),
    glass: buildModel([box('#ffffff', [0.42, 0.11, 0.02], 0.1, 0.15, 0.138)]),
    lamps: buildModel([
      box(WINDOW, [0.4, 0.09, 0.02], 0.1, 0.015, 0.138),
      box(WINDOW, [0.1, 0.05, 0.02], -0.23, 0.2, 0.146),
      box(WINDOW, [0.1, 0.08, 0.02], -0.23, 0.04, 0.146),
    ]),
  };
}

const YATAI_STALLS: { x: number; z: number; ry: number; cloth: string; noren: string }[] = [
  { x: -0.02, z: -0.34, ry: 0.25, cloth: '#3f7fc4', noren: '#e6f0fb' },
  { x: -0.06, z: 0, ry: 0.15, cloth: '#e2513f', noren: '#fff3df' },
  { x: 0, z: 0.36, ry: 0.05, cloth: '#f0a13a', noren: '#fff3df' },
];

function createYatai(): ModelGeometry {
  const solid: Part[] = [];
  const lamps: Part[] = [];
  YATAI_STALLS.forEach(({ x, z, ry, cloth, noren }) => {
    solid.push(
      ...place(
        [
          clay('#a86a3d', [0.25, 0.09, 0.13], 0, 0.01, 0),
          box('#d79a5e', [0.28, 0.015, 0.17], 0, 0.095, 0.015),
          ...[-0.12, 0.12].flatMap((px) =>
            [-0.07, 0.08].map((pz) => cylinder('#7b4a2c', [0.008, 0.008, 0.23], px, 0, pz, 6)),
          ),
          ...pitchedRoof({ slab: cloth, gable: noren }, [0.2, 0.055, 0.25], 0.03, 0, 0.22, 0, Math.PI / 2),
          ...[-0.09, -0.03, 0.03, 0.09].map((nx) => box(cloth, [0.05, 0.05, 0.006], nx, 0.175, 0.085)),
          ...[-0.08, 0, 0.08].map((sx) => cylinder('#c98a52', [0.02, 0.016, 0.05], sx, 0, 0.13, 8)),
        ],
        x,
        0,
        z,
        ry,
      ),
    );
    lamps.push(
      ...place(
        [
          ball(LANTERN, 0.026, -0.145, 0.17, 0.09, 1.25),
          ball(LANTERN, 0.026, 0.145, 0.17, 0.09, 1.25),
          ball(LANTERN, 0.026, 0.145, 0.17, -0.07, 1.25),
          box('#ffd27a', [0.2, 0.05, 0.01], 0, 0.115, -0.04),
        ],
        x,
        0,
        z,
        ry,
      ),
    );
  });
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

function torii(color: string): Part[] {
  const lintel = (y: number, width: number, height: number, lift: number, shade: string) => {
    const geometry = new THREE.BoxGeometry(width, height, 0.055, 10, 1, 1);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const bend = Math.abs(position.getX(i) / (width / 2)) ** 2.4 * lift;
      position.setY(i, position.getY(i) + bend);
    }
    geometry.translate(0, y, 0);
    geometry.computeVertexNormals();
    return tint(geometry, shade);
  };
  return [
    rod(color, [-0.15, 0, 0], [-0.13, 0.38, 0], 0.02),
    rod(color, [0.15, 0, 0], [0.13, 0.38, 0], 0.02),
    cylinder('#3a3f4a', [0.028, 0.03, 0.03], -0.15, 0, 0, 10),
    cylinder('#3a3f4a', [0.028, 0.03, 0.03], 0.15, 0, 0, 10),
    box(color, [0.36, 0.026, 0.026], 0, 0.28, 0),
    box('#f7c948', [0.035, 0.06, 0.03], 0, 0.3, 0),
    lintel(0.385, 0.42, 0.03, 0.03, color),
    lintel(0.413, 0.47, 0.022, 0.035, '#3a3f4a'),
  ];
}

function stoneLantern(x: number, z: number): { solid: Part[]; lamp: Part } {
  return {
    solid: [
      cylinder('#a9b0b5', [0.014, 0.024, 0.07], x, 0, z, 8),
      box('#b9c0c4', [0.045, 0.012, 0.045], x, 0.07, z),
      cylinder('#a9b0b5', [0.004, 0.04, 0.026], x, 0.115, z, 4, Math.PI / 4),
    ],
    lamp: box('#ffcf70', [0.03, 0.034, 0.03], x, 0.082, z),
  };
}

function createDazaifu(): ModelGeometry {
  const lanterns = [stoneLantern(-0.2, 0.2), stoneLantern(0.2, 0.2)];
  return {
    solid: buildModel([
      box('#e9dfca', [0.17, 0.012, 0.75], 0, 0, 0.27),
      ...place(torii('#ef4b2f'), 0, 0, 0.46, 0, 1.1),
      clay('#c4c9cb', [0.68, 0.06, 0.42], 0, 0, -0.14),
      box('#d3d7d8', [0.2, 0.03, 0.08], 0, 0, 0.1),
      box('#fbf3e6', [0.5, 0.2, 0.26], 0, 0.06, -0.15),
      ...[-0.26, -0.1, 0.1, 0.26].map((x) => cylinder('#e8492f', [0.016, 0.016, 0.21], x, 0.06, 0.02, 8)),
      box('#e8492f', [0.56, 0.024, 0.024], 0, 0.245, 0.02),
      box('#e8492f', [0.54, 0.02, 0.28], 0, 0.06, -0.14),
      curvedRoof('#8a5a43', { base: [0.8, 0.58], top: [0.42, 0.06], height: 0.23, lift: 0.055 }, 0, 0.265, -0.14),
      box('#5b3a2e', [0.46, 0.035, 0.05], 0, 0.485, -0.14),
      ball('#f7c948', 0.022, -0.23, 0.52, -0.14),
      ball('#f7c948', 0.022, 0.23, 0.52, -0.14),
      ...pitchedRoof({ slab: '#8a5a43', gable: '#f7c948' }, [0.24, 0.08, 0.12], 0.025, 0, 0.27, 0.1),
      ...lanterns.flatMap((lantern) => lantern.solid),
      ...plumTree(0.46, 0.16, 1.05),
      ...plumTree(-0.44, 0.1, 0.8),
    ]),
    lamps: buildModel([
      ...lanterns.map((lantern) => lantern.lamp),
      box(WINDOW, [0.12, 0.13, 0.012], 0, 0.08, -0.015),
      ball(LANTERN, 0.024, -0.18, 0.2, 0.03, 1.25),
      ball(LANTERN, 0.024, 0.18, 0.2, 0.03, 1.25),
    ]),
  };
}

function createKumamotoCastle(): ModelGeometry {
  const BLACK = '#2c303b';
  const TILE = '#434b5c';
  const PLASTER = '#fffdf6';

  const storey = (width: number, depth: number, y: number, height: number): Part[] => [
    box(BLACK, [width, height * 0.62, depth], 0, y, 0),
    box(PLASTER, [width - 0.012, height * 0.4, depth - 0.012], 0, y + height * 0.6, 0),
  ];
  const eave = (width: number, depth: number, top: [number, number], y: number, height: number): Part[] => [
    curvedRoof(PLASTER, { base: [width, depth], top, height: height * 0.8, lift: 0.05 }, 0, y - 0.012, 0),
    curvedRoof(TILE, { base: [width + 0.012, depth + 0.012], top, height, lift: 0.055 }, 0, y, 0),
  ];
  const shachihoko = (side: number): Part[] => [
    ball('#ffc933', 0.022, side * 0.105, 1.155, 0),
    rod('#ffc933', [side * 0.105, 1.155, 0], [side * 0.135, 1.215, 0], 0.01),
    rod('#ffd95e', [side * 0.135, 1.215, 0], [side * 0.115, 1.25, 0], 0.007),
  ];

  const windows: Part[] = [];
  const addWindows = (xs: number[], y: number, depth: number, width: number) => {
    xs.forEach((x) => {
      windows.push(
        box(WINDOW, [0.035, 0.045, 0.01], x, y, depth / 2 + 0.002),
        box(WINDOW, [0.035, 0.045, 0.01], x, y, -depth / 2 - 0.002),
      );
    });
    [-0.07, 0.07].forEach((z) => {
      windows.push(
        box(WINDOW, [0.01, 0.045, 0.035], width / 2 + 0.002, y, z),
        box(WINDOW, [0.01, 0.045, 0.035], -width / 2 - 0.002, y, z),
      );
    });
  };
  addWindows([-0.18, -0.09, 0, 0.09, 0.18], 0.35, 0.44, 0.54);
  addWindows([-0.11, 0, 0.11], 0.615, 0.32, 0.4);
  addWindows([-0.05, 0.05], 0.875, 0.2, 0.26);

  return {
    solid: buildModel([
      curvedRoof(
        '#565c68',
        { base: [1.0, 0.9], top: [0.7, 0.6], height: 0.28, lift: 0, jitter: 0.22 },
        0,
        0,
        0,
      ),
      box('#d8cfbd', [0.68, 0.012, 0.58], 0, 0.275, 0),
      // Stone steps up to the gate
      ...[0, 1, 2, 3].map((i) => box('#a3a9b1', [0.15, 0.07 * (i + 1), 0.05], 0.2, 0, 0.5 - i * 0.045)),
      ...storey(0.54, 0.44, 0.285, 0.2),
      ...eave(0.72, 0.62, [0.4, 0.32], 0.475, 0.1),
      ...pitchedRoof({ slab: TILE, gable: PLASTER }, [0.2, 0.085, 0.14], 0.022, 0, 0.49, 0.22),
      ...pitchedRoof({ slab: TILE, gable: PLASTER }, [0.2, 0.085, 0.14], 0.022, 0, 0.49, -0.22),
      ...storey(0.4, 0.32, 0.56, 0.17),
      ...eave(0.57, 0.48, [0.27, 0.2], 0.725, 0.1),
      ...pitchedRoof({ slab: TILE, gable: PLASTER }, [0.16, 0.07, 0.1], 0.018, 0.19, 0.74, 0, Math.PI / 2),
      ...pitchedRoof({ slab: TILE, gable: PLASTER }, [0.16, 0.07, 0.1], 0.018, -0.19, 0.74, 0, Math.PI / 2),
      ...storey(0.26, 0.2, 0.82, 0.15),
      ...eave(0.42, 0.36, [0.24, 0.02], 0.965, 0.16),
      box('#363c4a', [0.26, 0.03, 0.035], 0, 1.115, 0),
      ...shachihoko(1),
      ...shachihoko(-1),
      // Corner turret
      box(BLACK, [0.12, 0.09, 0.12], -0.27, 0.285, 0.21),
      box(PLASTER, [0.11, 0.05, 0.11], -0.27, 0.37, 0.21),
      curvedRoof(TILE, { base: [0.2, 0.2], top: [0.08, 0.02], height: 0.08, lift: 0.02 }, -0.27, 0.415, 0.21),
      ...sakuraTree(-0.6, 0.48, 1.25),
      ...sakuraTree(0.66, 0.28, 1.2),
      ...sakuraTree(0.6, -0.36, 1.05),
      ...sakuraTree(-0.3, 0.68, 0.9),
    ]),
    lamps: buildModel(windows),
  };
}

function rockRim(rx: number, rz: number, seed: number, colors: string[]): Part[] {
  const random = seededRandom(seed);
  const count = Math.round((rx + rz) * 32);
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2;
    const spread = 1.03 + random() * 0.06;
    return rock(
      colors[i % colors.length],
      0.042 + random() * 0.026,
      Math.cos(angle) * rx * spread,
      0.018,
      Math.sin(angle) * rz * spread,
      random() * Math.PI,
    );
  });
}

function archedBridge(): Part[] {
  const SEGMENTS = 9;
  const parts: Part[] = [];
  const at = (t: number): [number, number] => [(t - 0.5) * 0.52, Math.sin(t * Math.PI) * 0.12 + 0.025];
  for (let i = 0; i < SEGMENTS; i++) {
    const [x0, y0] = at(i / SEGMENTS);
    const [x1, y1] = at((i + 1) / SEGMENTS);
    const plank = new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0) + 0.006, 0.018, 0.13);
    plank.rotateZ(Math.atan2(y1 - y0, x1 - x0));
    plank.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
    parts.push(tint(plank, i % 2 ? '#d8492f' : '#e5573a'));
    [-0.062, 0.062].forEach((z) => {
      parts.push(rod('#ef4b2f', [x0, y0 + 0.065, z], [x1, y1 + 0.065, z], 0.008));
      if (i % 2 === 0) parts.push(rod('#ef4b2f', [x0, y0, z], [x0, y0 + 0.075, z], 0.008));
    });
  }
  return parts;
}

function createSuizenji(): ModelGeometry {
  const fuji = new THREE.LatheGeometry(
    [
      [0.3, 0],
      [0.21, 0.06],
      [0.13, 0.16],
      [0.075, 0.27],
      [0.045, 0.34],
      [0, 0.345],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    18,
  );
  const lantern = stoneLantern(-0.42, 0.26);
  fuji.translate(0.3, 0, -0.38);
  return {
    solid: buildModel([
      disc('#a5dc82', 0.62, 0.52, 0.02, 0.004, -0.04),
      ...rockRim(0.4, 0.27, 11, ['#a8b0b3', '#c3c9c8', '#8f989d']),
      tint(fuji, '#58b04f'),
      cylinder('#8fd873', [0.044, 0.078, 0.075], 0.3, 0.27, -0.38, 18),
      ...place(archedBridge(), -0.05, 0, 0.02, 0.5),
      ...pineTree(-0.4, -0.26, 0.7),
      ...pineTree(0.52, 0.04, 0.55),
      ...lantern.solid,
      ball('#5fae57', 0.05, 0.02, 0.03, -0.34, 0.8),
      ball('#74c266', 0.06, 0.42, 0.03, 0.2, 0.8),
    ]),
    lamps: lantern.lamp,
  };
}

function createHell(variant: 'umi' | 'chinoike'): ModelGeometry {
  const isUmi = variant === 'umi';
  const lantern = stoneLantern(isUmi ? -0.36 : 0.36, 0.24);
  return {
    solid: buildModel([
      disc(isUmi ? '#d9d2c1' : '#d2a58d', 0.42, 0.36, 0, 0.004, 0),
      ...rockRim(0.31, 0.25, isUmi ? 21 : 34, isUmi ? ['#9aa3a8', '#c6cbca', '#7f898f'] : ['#8d5a4d', '#b07a66', '#6f463d']),
      rock(isUmi ? '#8b959b' : '#7d4c41', 0.1, isUmi ? -0.24 : 0.24, 0.04, -0.25, 0.4),
      rock(isUmi ? '#aab2b5' : '#9b6655', 0.075, isUmi ? -0.12 : 0.12, 0.04, -0.3, 1.2),
      // Wooden name board
      rod('#7b4a2c', [0.12, 0, 0.32], [0.12, 0.13, 0.32], 0.008),
      rod('#7b4a2c', [0.24, 0, 0.32], [0.24, 0.13, 0.32], 0.008),
      box(isUmi ? '#3d7de0' : '#d23b35', [0.17, 0.065, 0.014], 0.18, 0.075, 0.325),
      ...lantern.solid,
      ...(isUmi ? torii('#ef4b2f') : []).map((part) => part.scale(0.55, 0.55, 0.55).translate(0.22, 0, -0.27)),
      ...pineTree(isUmi ? -0.38 : -0.3, isUmi ? -0.12 : -0.27, 0.6),
    ]),
    lamps: lantern.lamp,
  };
}

function createRyokan(): ModelGeometry {
  return {
    solid: buildModel([
      clay('#c9c3b4', [0.66, 0.04, 0.42], 0, 0, -0.04),
      box('#8f5b38', [0.56, 0.2, 0.3], 0, 0.035, -0.06),
      box('#fbf0da', [0.565, 0.07, 0.29], 0, 0.15, -0.06),
      curvedRoof('#3f6673', { base: [0.74, 0.48], top: [0.46, 0.26], height: 0.08, lift: 0.03 }, 0, 0.23, -0.06),
      box('#9c6640', [0.42, 0.17, 0.23], 0, 0.28, -0.06),
      box('#c9905c', [0.48, 0.014, 0.28], 0, 0.295, -0.06),
      curvedRoof('#3f6673', { base: [0.62, 0.42], top: [0.34, 0.04], height: 0.16, lift: 0.045 }, 0, 0.44, -0.06),
      box('#2f4e59', [0.37, 0.028, 0.045], 0, 0.59, -0.06),
      ...[-0.27, -0.09, 0.09, 0.27].map((x) => cylinder('#6f4327', [0.01, 0.01, 0.2], x, 0.035, 0.13, 6)),
      // Entrance porch
      ...pitchedRoof({ slab: '#3f6673', gable: '#fbf0da' }, [0.2, 0.06, 0.14], 0.02, 0, 0.19, 0.15),
      box('#2f5fa8', [0.13, 0.05, 0.008], 0, 0.14, 0.2),
      box('#ddd2bb', [0.12, 0.012, 0.16], 0, 0, 0.24),
      // Open-air bath
      ...rockRim(0.13, 0.1, 5, ['#9aa3a8', '#bcc3c3']).map((part) => part.translate(0.4, 0, 0.17)),
      disc('#7fd6e6', 0.135, 0.105, 0.4, 0.022, 0.17),
      ...pineTree(-0.4, 0.14, 0.65),
    ]),
    lamps: buildModel([
      box(WINDOW, [0.1, 0.12, 0.012], 0, 0.04, 0.09),
      ...[-0.19, 0.19].map((x) => box(WINDOW, [0.13, 0.09, 0.012], x, 0.07, 0.092)),
      ...[-0.13, 0, 0.13].map((x) => box(WINDOW, [0.08, 0.075, 0.012], x, 0.33, 0.056)),
      ball(LANTERN, 0.026, -0.1, 0.16, 0.22, 1.3),
      ball(LANTERN, 0.026, 0.1, 0.16, 0.22, 1.3),
    ]),
  };
}

function createYufuin(): ModelGeometry {
  return {
    solid: buildModel([
      disc('#b4e08d', 0.56, 0.44, 0, 0.004, 0.02),
      ...rockRim(0.42, 0.28, 8, ['#a8b0b3', '#8fa08d', '#c3c9c8']),
      ...place(torii('#ef4b2f'), 0.24, -0.01, -0.1, -0.25, 0.72),
      ...place(
        [
          clay('#a86f45', [0.34, 0.16, 0.22], 0, 0, 0),
          box('#fbf0da', [0.345, 0.05, 0.21], 0, 0.1, 0),
          ...pitchedRoof({ slab: '#5b4a42', gable: '#fbf0da' }, [0.22, 0.12, 0.33], 0.045, 0, 0.155, 0, Math.PI / 2),
          box('#c9905c', [0.4, 0.018, 0.1], 0, 0.01, 0.14),
        ],
        -0.26,
        0,
        -0.42,
        0.2,
      ),
      ...roundTree(0.1, -0.44, 0.75),
      ...sakuraTree(0.5, 0.2, 0.75),
      ball('#74c266', 0.05, -0.5, 0.03, 0.1, 0.8),
    ]),
    lamps: buildModel(
      place(
        [
          box(WINDOW, [0.07, 0.08, 0.012], -0.1, 0.04, 0.108),
          box(WINDOW, [0.07, 0.08, 0.012], 0.1, 0.04, 0.108),
          ball(LANTERN, 0.02, 0, 0.11, 0.13, 1.25),
        ],
        -0.26,
        0,
        -0.42,
        0.2,
      ),
    ),
  };
}

function horse(coat: string, x: number, z: number, ry: number): Part[] {
  return place(
    [
      box(coat, [0.14, 0.06, 0.05], 0, 0.07, 0),
      ...[-0.05, 0.05].flatMap((lx) => [-0.015, 0.015].map((lz) => box(coat, [0.016, 0.075, 0.016], lx, 0, lz))),
      rod(coat, [0.06, 0.11, 0], [0.1, 0.17, 0], 0.017),
      box(coat, [0.06, 0.028, 0.028], 0.12, 0.155, 0),
      rod('#4a342a', [-0.07, 0.12, 0], [-0.095, 0.06, 0], 0.009),
    ],
    x,
    0,
    z,
    ry,
  );
}

/** Kusasenri: the grassland with its pond and grazing horses just below the crater. */
function createKusasenri(): ModelGeometry {
  return {
    solid: buildModel([
      disc('#b7dd85', 0.44, 0.36, 0, 0.006, 0),
      disc('#e3dcb8', 0.2, 0.13, -0.08, 0.014, 0.05),
      disc('#6cc3e0', 0.17, 0.105, -0.08, 0.022, 0.05),
      ...horse('#a8673f', -0.3, 0.14, 0.5),
      ...horse('#e8d3b0', -0.28, -0.14, 2.6),
      ...horse('#6e4a38', -0.02, -0.23, -0.3),
    ]),
  };
}

/* -------------------------------------------------------------------------------------------------
 * Models across the rest of Korea and Japan
 * ---------------------------------------------------------------------------------------------- */

/** Four-legged steel tower. `halfWidth` gives half the distance between the legs at 0..1 of the height. */
function latticeTower(
  colors: string[],
  { base, height, levels, bar }: { base: number; height: number; levels: number; bar: number },
  halfWidth: (t: number) => number,
): Part[] {
  const corner = (index: number, level: number): Vec3 => {
    const t = level / levels;
    const reach = halfWidth(t);
    const [sx, sz] = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ][index % 4];
    return [sx * reach, base + t * height, sz * reach];
  };
  const parts: Part[] = [];
  for (let level = 0; level < levels; level++) {
    const color = colors[level % colors.length];
    for (let side = 0; side < 4; side++) {
      parts.push(
        rod(color, corner(side, level), corner(side, level + 1), bar * 1.5),
        rod(color, corner(side, level), corner(side + 1, level + 1), bar * 0.7),
        rod(color, corner(side + 1, level), corner(side, level + 1), bar * 0.7),
        rod(color, corner(side, level + 1), corner(side + 1, level + 1), bar),
      );
    }
  }
  return parts;
}

/** Red and white aviation bands from `bottom` upwards. */
function bandedMast(bottom: number, height: number, bands: number, radius: number): Part[] {
  const step = height / bands;
  return Array.from({ length: bands }, (_, i) =>
    cylinder(
      i % 2 ? '#ffffff' : '#ef5a3c',
      [radius * (1 - (i + 1) / (bands + 2)), radius * (1 - i / (bands + 2)), step],
      0,
      bottom + i * step,
      0,
      8,
    ),
  );
}

/** Beacon on the tip of the N Seoul Tower, whose mast ends here. */
const N_SEOUL_TOP = 1.86;

function createNSeoulTower(): ModelGeometry {
  const hill = new THREE.LatheGeometry(
    [
      [0.52, -0.06],
      [0.44, 0.07],
      [0.32, 0.2],
      [0.19, 0.29],
      [0.12, 0.32],
      [0, 0.325],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    20,
  );
  const grove: [x: number, y: number, z: number, scale: number][] = [
    [0.34, 0.12, 0.12, 0.42],
    [-0.31, 0.15, 0.17, 0.46],
    [-0.22, 0.2, -0.24, 0.44],
    [0.2, 0.22, -0.2, 0.4],
    [0.06, 0.13, 0.36, 0.42],
    [-0.4, 0.06, -0.08, 0.4],
  ];
  return {
    solid: buildModel([
      tint(hill, '#62b25c', 0.05),
      ...grove.flatMap(([x, y, z, scale], i) => place(i % 3 ? roundTree() : sakuraTree(), x, y, z, i, scale)),
      cylinder('#dfe4e6', [0.12, 0.14, 0.04], 0, 0.315, 0, 20),
      clay('#f3ede2', [0.17, 0.05, 0.1], 0, 0.35, 0.05),
      cylinder('#f6f7f8', [0.034, 0.05, 0.6], 0, 0.35, 0, 16),
      // Observation pod
      cylinder('#e4eaee', [0.125, 0.04, 0.07], 0, 0.93, 0, 20),
      cylinder('#ffffff', [0.128, 0.128, 0.02], 0, 1.0, 0, 20),
      cylinder('#ffffff', [0.105, 0.128, 0.03], 0, 1.07, 0, 20),
      cylinder('#e4eaee', [0.08, 0.085, 0.045], 0, 1.1, 0, 20),
      cylinder('#ffffff', [0.045, 0.082, 0.03], 0, 1.145, 0, 20),
      cylinder('#dfe5e9', [0.022, 0.034, 0.2], 0, 1.17, 0, 10),
      ...bandedMast(1.37, N_SEOUL_TOP - 1.37, 6, 0.019),
    ]),
    lamps: buildModel([
      cylinder('#ffe9a8', [0.122, 0.122, 0.05], 0, 1.02, 0, 20),
      cylinder('#7fd6ff', [0.041, 0.043, 0.02], 0, 0.84, 0, 16),
      cylinder('#7fd6ff', [0.045, 0.046, 0.02], 0, 0.62, 0, 16),
      box(WINDOW, [0.12, 0.022, 0.006], 0, 0.363, 0.1),
    ]),
  };
}

function createPalace(): ModelGeometry {
  const GIWA = '#4b525c';
  const PLASTER = '#ece7da';
  const RED = '#b8432f';
  const JADE = '#3f9a83';

  /** Giwa roof with its bright plastered ridge, on a band of jade dancheong brackets. */
  const giwaRoof = (width: number, depth: number, top: [number, number], height: number, y: number, z: number): Part[] => [
    box(JADE, [width * 0.84, 0.03, depth * 0.8], 0, y - 0.024, z),
    curvedRoof(GIWA, { base: [width, depth], top, height, lift: 0.04 }, 0, y, z),
  ];
  const columns = (xs: number[], y: number, height: number, z: number) =>
    xs.map((x) => cylinder(RED, [0.013, 0.013, height], x, y, z, 8));
  /** Covered corridor enclosing the courtyard. */
  const corridor = (length: number, x: number, z: number, ry: number): Part[] => [
    box('#d8785c', [length, 0.075, 0.05], x, 0, z, ry),
    ...pitchedRoof({ slab: GIWA, gable: PLASTER }, [0.07, 0.03, length], 0.012, x, 0.075, z, ry + Math.PI / 2),
  ];

  return {
    solid: buildModel([
      box('#e6d8b8', [1.0, 0.014, 0.92], 0, 0, 0),
      box('#d5d0c4', [0.12, 0.018, 0.5], 0, 0, 0.18),
      ...corridor(1.0, 0, -0.46, 0),
      ...corridor(0.92, -0.5, 0, Math.PI / 2),
      ...corridor(0.92, 0.5, 0, Math.PI / 2),
      ...corridor(0.36, -0.32, 0.46, 0),
      ...corridor(0.36, 0.32, 0.46, 0),
      // Two-tier stone terrace of Geunjeongjeon
      box('#cfcfc6', [0.66, 0.035, 0.46], 0, 0, -0.14),
      box('#dbdad1', [0.56, 0.035, 0.38], 0, 0.035, -0.14),
      box('#c3c2b8', [0.12, 0.035, 0.1], 0, 0, 0.12),
      // Throne hall
      box('#f0dfb8', [0.42, 0.14, 0.24], 0, 0.07, -0.14),
      ...columns([-0.21, -0.13, -0.05, 0.05, 0.13, 0.21], 0.07, 0.15, -0.01),
      ...columns([-0.21, 0.21], 0.07, 0.15, -0.27),
      ...giwaRoof(0.64, 0.46, [0.38, 0.22], 0.08, 0.235, -0.14),
      box(JADE, [0.34, 0.075, 0.18], 0, 0.3, -0.14),
      ...columns([-0.17, -0.06, 0.06, 0.17], 0.3, 0.085, -0.045),
      ...giwaRoof(0.54, 0.38, [0.3, 0.03], 0.14, 0.395, -0.14),
      box(PLASTER, [0.31, 0.02, 0.022], 0, 0.53, -0.14),
      ball(PLASTER, 0.018, -0.155, 0.55, -0.14),
      ball(PLASTER, 0.018, 0.155, 0.55, -0.14),
      // South gate
      box('#cbc5b6', [0.26, 0.06, 0.1], 0, 0, 0.46),
      box('#5a4334', [0.07, 0.05, 0.104], 0, 0.004, 0.46),
      ...columns([-0.1, 0, 0.1], 0.06, 0.07, 0.5),
      box('#f0dfb8', [0.22, 0.06, 0.06], 0, 0.06, 0.46),
      ...giwaRoof(0.36, 0.2, [0.2, 0.02], 0.09, 0.14, 0.46),
      box(PLASTER, [0.2, 0.014, 0.016], 0, 0.228, 0.46),
      ...pineTree(-0.38, -0.34, 0.45),
      ...pineTree(0.39, -0.32, 0.5),
      ...sakuraTree(0.37, 0.28, 0.5),
      ...sakuraTree(-0.38, 0.24, 0.45),
    ]),
    lamps: buildModel([
      ...[-0.17, -0.09, 0, 0.09, 0.17].map((x) => box(WINDOW, [0.055, 0.085, 0.006], x, 0.085, -0.019)),
      ...[-0.115, 0, 0.115].map((x) => box(WINDOW, [0.07, 0.045, 0.006], x, 0.315, -0.049)),
      ...[-0.06, 0.06].map((x) => box(WINDOW, [0.07, 0.035, 0.006], x, 0.07, 0.491)),
    ]),
  };
}

/** Runs along local x with its deck well above the land level; the piers reach down to the seabed. */
function createGwanganBridge(): ModelGeometry {
  const WHITE = '#fbfdff';
  const DECK = 0.11;
  const TOP = 0.5;
  const TOWER_X = 0.2;
  /** The sea surface lies almost one unit below the land at the scale of this model. */
  const SEABED = -1.4;
  const cable = (x: number) => {
    const distance = Math.abs(x);
    if (distance > TOWER_X) return DECK + 0.02 + (TOP - DECK - 0.04) * ((0.5 - distance) / (0.5 - TOWER_X)) ** 1.6;
    return DECK + 0.04 + (TOP - DECK - 0.06) * (distance / TOWER_X) ** 2;
  };
  const solid: Part[] = [
    box('#eef3f7', [1.04, 0.018, 0.1], 0, DECK, 0),
    box('#c9d4de', [1.04, 0.022, 0.07], 0, DECK - 0.022, 0),
    box('#8f9aa8', [1.03, 0.003, 0.08], 0, DECK + 0.018, 0),
  ];
  const lamps: Part[] = [];
  for (const x of [-TOWER_X, TOWER_X]) {
    solid.push(clay('#dfe5ea', [0.1, 0.14, 0.17], x, SEABED + 0.4, 0));
    for (const side of [1, -1]) {
      // Diamond pylon: narrow foot, widest at the deck, legs meeting at the tip
      solid.push(
        rod(WHITE, [x, SEABED, side * 0.03], [x, DECK - 0.01, side * 0.075], 0.014),
        rod(WHITE, [x, DECK - 0.01, side * 0.075], [x, TOP, side * 0.008], 0.013),
      );
    }
    solid.push(rod(WHITE, [x, TOP - 0.03, 0], [x, TOP + 0.05, 0], 0.011));
    lamps.push(ball('#ff8a70', 0.014, x, TOP + 0.06, 0));
  }
  for (const x of [-0.46, -0.36, 0.36, 0.46]) solid.push(cylinder('#dfe5ea', [0.018, 0.022, DECK - SEABED], x, SEABED, 0, 8));

  const SEGMENTS = 30;
  const NIGHT_COLORS = ['#ff9ecb', '#8fd4ff', '#ffe38f', '#b9a4ff'];
  for (const side of [1, -1]) {
    for (let i = 0; i < SEGMENTS; i++) {
      const [x0, x1] = [i / SEGMENTS - 0.5, (i + 1) / SEGMENTS - 0.5];
      const z = side * 0.045;
      solid.push(rod(WHITE, [x0, cable(x0), z], [x1, cable(x1), z], 0.004));
      if (i === 0) continue;
      solid.push(rod('#d5e2ec', [x0, DECK + 0.018, z], [x0, cable(x0), z], 0.0018));
      lamps.push(ball(NIGHT_COLORS[i % NIGHT_COLORS.length], 0.0075, x0, cable(x0) + 0.008, z));
    }
  }
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

/** Pastel seaside skyscrapers behind the sand of Haeundae. */
function createSkyline(): ModelGeometry {
  const towers: { x: number; z: number; width: number; height: number; color: string }[] = [
    { x: -0.02, z: -0.16, width: 0.17, height: 1.35, color: '#bfe2f2' },
    { x: 0.2, z: -0.14, width: 0.15, height: 1.12, color: '#d8d0f3' },
    { x: 0.4, z: -0.06, width: 0.15, height: 1.0, color: '#ffd6c9' },
    { x: -0.24, z: -0.1, width: 0.14, height: 0.82, color: '#fff0cf' },
    { x: -0.43, z: -0.04, width: 0.15, height: 0.62, color: '#c9ecdc' },
    { x: 0.1, z: 0.06, width: 0.13, height: 0.42, color: '#ffe0ea' },
  ];
  const solid: Part[] = [disc('#f7e2b2', 0.52, 0.2, 0, 0.008, 0.24), clay('#dfe4e2', [1.04, 0.03, 0.42], 0, 0, -0.06)];
  const lamps: Part[] = [];
  towers.forEach(({ x, z, width, height, color }, index) => {
    solid.push(
      clay(color, [width, height, width], x, 0.02, z),
      box('#ffffff', [width * 0.72, 0.05, width * 0.72], x, height + 0.015, z),
      rod('#ffffff', [x, height + 0.05, z], [x, height + 0.16, z], 0.007),
    );
    const floors = Math.floor(height / 0.1);
    for (let floor = 1; floor < floors; floor++) {
      // Every few floors stay dark, or the towers would look like light boxes.
      if ((floor * 3 + index) % 4 === 0) continue;
      lamps.push(
        box(WINDOW, [width * 0.7, 0.032, 0.006], x, 0.02 + floor * 0.1, z + width / 2),
        box(WINDOW, [0.006, 0.032, width * 0.7], x + width / 2, 0.02 + floor * 0.1, z),
        box(WINDOW, [0.006, 0.032, width * 0.7], x - width / 2, 0.02 + floor * 0.1, z),
      );
    }
  });
  solid.push(...beachUmbrella('#ff9fb8', -0.3, 0.22), ...beachUmbrella('#8fd9c8', -0.02, 0.27), ...beachUmbrella('#ffd15c', 0.24, 0.22));
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

/** Compact regional airport. `reclaimed` puts it on a man-made island whose walls reach the seabed. */
function createRegionalAirport(accent: string, reclaimed = false): ModelGeometry {
  return {
    solid: buildModel([
      ...(reclaimed
        ? [
            clay('#d3c8ac', [1.6, 6, 0.86], 0.06, -5.99, -0.1),
            box('#b9d99a', [1.5, 0.006, 0.76], 0.06, 0.008, -0.1),
          ]
        : []),
      box('#d9dfdc', [1.2, 0.016, 0.34], 0, 0, 0.08),
      ...runway(1.35, 0.18, 0.06, -0.33),
      clay('#f4f7f9', [0.72, 0.05, 0.22], 0, 0.01, 0.12),
      // Wave-shaped roof in three bays
      ...[-0.25, 0, 0.25].map((x) => {
        const bay = new THREE.CylinderGeometry(0.15, 0.15, 0.32, 14, 1, false, -0.95, 1.9);
        bay.rotateX(-Math.PI / 2);
        bay.scale(1, 0.62, 1);
        return tint(bay.translate(x, 0.145, 0.12), '#ffffff');
      }),
      box(accent, [0.76, 0.02, 0.26], 0, 0.185, 0.12),
      cylinder('#ffffff', [0.03, 0.045, 0.4], 0.52, 0, 0.14, 12),
      cylinder('#eef3f6', [0.08, 0.042, 0.045], 0.52, 0.39, 0.14),
      cylinder(accent, [0.045, 0.085, 0.035], 0.52, 0.505, 0.14),
      rod('#ef4444', [0.52, 0.53, 0.14], [0.52, 0.62, 0.14], 0.006),
      ...place(airplane(accent), -0.24, 0.012, -0.33, Math.PI / 2, 0.66),
      ...place(airplane(accent), 0.12, 0.014, -0.12, 0.2, 0.5),
    ]),
    glass: buildModel([
      box('#ffffff', [0.7, 0.135, 0.21], 0, 0.055, 0.12),
      cylinder('#ffffff', [0.082, 0.074, 0.075], 0.52, 0.432, 0.14),
    ]),
  };
}

function createKansaiAirport(): ModelGeometry {
  // Cross-section of Renzo Piano's wing: one long, low wave from the land side to the sea side.
  const wing = (x: number, length: number, scale: number): Part => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.17, 0.1);
    shape.quadraticCurveTo(-0.08, 0.25, 0.04, 0.2);
    shape.quadraticCurveTo(0.13, 0.16, 0.2, 0.07);
    shape.lineTo(0.19, 0.055);
    shape.quadraticCurveTo(0.12, 0.14, 0.04, 0.175);
    shape.quadraticCurveTo(-0.07, 0.22, -0.155, 0.09);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, curveSegments: 10 });
    geometry.translate(0, 0, -length / 2);
    geometry.rotateY(Math.PI / 2);
    geometry.scale(1, scale, scale);
    return tint(geometry.translate(x, 0.015, 0.18), '#f7fafc');
  };
  return {
    solid: buildModel([
      clay('#cfc5aa', [1.86, 6, 1.06], 0, -5.99, 0),
      box('#bcdca0', [1.76, 0.006, 0.96], 0, 0.008, 0),
      box('#d9dfdc', [1.6, 0.016, 0.44], 0, 0, 0.12),
      ...runway(1.66, 0.17, 0, -0.34),
      wing(0, 0.62, 1.15),
      wing(-0.5, 0.36, 0.72),
      wing(0.5, 0.36, 0.72),
      ...[-0.24, 0, 0.24].map((x) => box('#ffffff', [0.014, 0.17, 0.3], x, 0.015, 0.19)),
      ...[-0.56, -0.38, 0.38, 0.56].map((x) => box('#c7d2da', [0.028, 0.035, 0.1], x, 0.05, 0.02)),
      cylinder('#ffffff', [0.032, 0.05, 0.46], 0.78, 0, 0.32, 12),
      cylinder('#eef3f6', [0.09, 0.045, 0.045], 0.78, 0.45, 0.32),
      cylinder('#3b82c4', [0.05, 0.095, 0.035], 0.78, 0.575, 0.32),
      ...place(airplane('#2f7fd6'), -0.38, 0.012, -0.34, Math.PI / 2, 0.72),
      ...place(airplane('#e8553d'), -0.46, 0.016, -0.06, 0.1, 0.56),
      ...place(airplane('#1f9d8b'), 0.46, 0.016, -0.06, -0.1, 0.56),
    ]),
    glass: buildModel([
      box('#ffffff', [0.6, 0.12, 0.3], 0, 0.015, 0.19),
      box('#ffffff', [0.34, 0.08, 0.2], -0.5, 0.015, 0.18),
      box('#ffffff', [0.34, 0.08, 0.2], 0.5, 0.015, 0.18),
      cylinder('#ffffff', [0.092, 0.084, 0.08], 0.78, 0.495, 0.32),
    ]),
  };
}

function createOsakaCastle(): ModelGeometry {
  const JADE = '#4fa38a';
  const GOLD = '#f5c542';
  const PLASTER = '#fffdf4';
  const solid: Part[] = [
    curvedRoof('#8f959c', { base: [0.98, 0.9], top: [0.7, 0.62], height: 0.26, lift: 0, jitter: 0.18 }, 0, 0, 0),
    box('#ddd5c3', [0.68, 0.012, 0.6], 0, 0.255, 0),
    ...[0, 1, 2, 3].map((i) => box('#b3b8bd', [0.16, 0.065 * (i + 1), 0.05], 0, 0, 0.5 - i * 0.045)),
  ];
  const lamps: Part[] = [];
  const tiers: [width: number, depth: number][] = [
    [0.56, 0.48],
    [0.46, 0.39],
    [0.36, 0.3],
    [0.27, 0.22],
  ];
  let y = 0.265;
  tiers.forEach(([width, depth], index) => {
    const isTop = index === tiers.length - 1;
    const height = 0.14 - index * 0.008;
    const next = tiers[index + 1] ?? [0.24, 0.025];
    // The black top storey carries the golden tigers and cranes.
    solid.push(box(isTop ? '#2f3b3a' : PLASTER, [width, height, depth], 0, y, 0));
    if (isTop) {
      [-0.075, 0.075].forEach((x) => solid.push(box(GOLD, [0.07, 0.035, 0.006], x, y + 0.02, depth / 2 + 0.001)));
      solid.push(box(GOLD, [width + 0.03, 0.01, depth + 0.03], 0, y + 0.065, 0));
    }
    const windows = 5 - index;
    for (let i = 0; i < windows; i++) {
      const x = (i - (windows - 1) / 2) * 0.09;
      const windowY = y + (isTop ? 0.075 : 0.045);
      lamps.push(
        box(WINDOW, [0.036, 0.04, 0.008], x, windowY, depth / 2 + 0.002),
        box(WINDOW, [0.036, 0.04, 0.008], x, windowY, -depth / 2 - 0.002),
      );
      if (i < windows - 1) {
        lamps.push(
          box(WINDOW, [0.008, 0.04, 0.036], width / 2 + 0.002, windowY, x + 0.045),
          box(WINDOW, [0.008, 0.04, 0.036], -width / 2 - 0.002, windowY, x + 0.045),
        );
      }
    }
    y += height;
    const eave: [number, number] = [width + 0.17, depth + 0.17];
    const roofHeight = isTop ? 0.15 : 0.085;
    solid.push(
      curvedRoof(GOLD, { base: eave, top: [next[0], next[1]], height: roofHeight * 0.7, lift: 0.04 }, 0, y - 0.01, 0),
      curvedRoof(JADE, { base: [eave[0] + 0.012, eave[1] + 0.012], top: [next[0], next[1]], height: roofHeight, lift: 0.045 }, 0, y, 0),
    );
    if (index < 2) {
      const gable: Vec3 = [0.2 - index * 0.04, 0.09 - index * 0.012, 0.12];
      const colors = { slab: JADE, gable: index === 0 ? PLASTER : GOLD };
      solid.push(
        ...pitchedRoof(colors, gable, 0.02, 0, y + 0.012, depth / 2 + 0.005),
        ...pitchedRoof(colors, gable, 0.02, 0, y + 0.012, -depth / 2 - 0.005),
      );
    }
    y += isTop ? roofHeight : roofHeight * 0.75;
  });
  solid.push(
    box('#3c8570', [0.27, 0.026, 0.035], 0, y - 0.01, 0),
    ...[1, -1].flatMap((side) => [
      ball(GOLD, 0.023, side * 0.12, y + 0.025, 0),
      rod(GOLD, [side * 0.12, y + 0.025, 0], [side * 0.15, y + 0.09, 0], 0.011),
      rod('#ffe08a', [side * 0.15, y + 0.09, 0], [side * 0.128, y + 0.125, 0], 0.008),
    ]),
    ...sakuraTree(-0.6, 0.42, 1.15),
    ...sakuraTree(0.62, 0.36, 1.1),
    ...sakuraTree(0.6, -0.34, 1),
    ...pineTree(-0.6, -0.36, 0.9),
  );
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

const mapleTree = leafyTree('#6b4438', ['#f0733f', '#dc4f36', '#f9a24a']);

/** Five-storied pagoda beside the wooden stage of Kiyomizu-dera. */
function createPagoda(): ModelGeometry {
  const VERMILION = '#d94f33';
  const TILE = '#5a5560';
  const solid: Part[] = [
    disc('#b9d98f', 0.52, 0.44, 0, 0.004, 0),
    clay('#c9cbc6', [0.42, 0.05, 0.42], -0.14, 0, -0.1),
  ];
  const lamps: Part[] = [];
  for (let level = 0; level < 5; level++) {
    const width = 0.25 - level * 0.026;
    const y = 0.05 + level * 0.165;
    solid.push(
      box('#fbf0dc', [width, 0.1, width], -0.14, y, -0.1),
      ...[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => box(VERMILION, [0.022, 0.1, 0.022], -0.14 + (sx * width) / 2, y, -0.1 + (sz * width) / 2)),
      ),
      box(VERMILION, [width + 0.05, 0.014, width + 0.05], -0.14, y, -0.1),
      box(VERMILION, [width + 0.03, 0.02, width + 0.03], -0.14, y + 0.09, -0.1),
      curvedRoof(
        TILE,
        { base: [width + 0.2, width + 0.2], top: [width - 0.04, width - 0.04], height: level === 4 ? 0.1 : 0.07, lift: 0.032 },
        -0.14,
        y + 0.108,
        -0.1,
      ),
    );
    lamps.push(
      box(WINDOW, [width * 0.42, 0.055, 0.008], -0.14, y + 0.025, -0.1 + width / 2),
      box(WINDOW, [0.008, 0.055, width * 0.42], -0.14 + width / 2, y + 0.025, -0.1),
    );
  }
  solid.push(
    rod('#d9a93f', [-0.14, 0.9, -0.1], [-0.14, 1.22, -0.1], 0.008),
    ...[0, 1, 2, 3, 4].map((i) => cylinder('#e8bd55', [0.022 - i * 0.003, 0.026 - i * 0.003, 0.01], -0.14, 0.97 + i * 0.038, -0.1, 10)),
    ball('#ffd95e', 0.014, -0.14, 1.23, -0.1),
    // Stage on its lattice of tall pillars
    ...[0.14, 0.24, 0.34, 0.44].flatMap((x) => [0.08, 0.17, 0.26].map((z) => cylinder('#8a5a38', [0.009, 0.011, 0.17], x, 0, z, 6))),
    ...[0.06, 0.12].map((y) => box('#7a4d30', [0.33, 0.01, 0.2], 0.29, y, 0.17)),
    box('#b98252', [0.4, 0.018, 0.26], 0.29, 0.17, 0.17),
    box('#e9c79a', [0.3, 0.09, 0.12], 0.29, 0.188, 0.1),
    curvedRoof('#7b6250', { base: [0.42, 0.26], top: [0.24, 0.03], height: 0.13, lift: 0.03 }, 0.29, 0.275, 0.1),
    ...mapleTree(0.42, -0.2, 0.85),
    ...mapleTree(0.16, -0.32, 0.7),
    ...mapleTree(-0.42, 0.2, 0.8),
    ...sakuraTree(0, 0.34, 0.6),
  );
  lamps.push(...[0.2, 0.29, 0.38].map((x) => box(WINDOW, [0.05, 0.05, 0.008], x, 0.2, 0.162)));
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

/** Senbon torii winding up to a small shrine, guarded by two white foxes. */
function createFushimiInari(): ModelGeometry {
  const fox = (x: number, z: number): Part[] => [
    box('#b9c0c4', [0.06, 0.06, 0.06], x, 0, z),
    ball('#ffffff', 0.026, x, 0.085, z, 1.25),
    ball('#ffffff', 0.017, x, 0.125, z + 0.014),
    rod('#ffffff', [x, 0.07, z - 0.02], [x, 0.13, z - 0.045], 0.009),
    box('#e8412f', [0.036, 0.01, 0.036], x, 0.1, z + 0.002),
  ];
  const lanterns = [stoneLantern(-0.24, 0.3), stoneLantern(0.24, 0.3)];
  const GATES = 9;
  return {
    solid: buildModel([
      disc('#a9d884', 0.42, 0.56, 0, 0.004, 0),
      ...Array.from({ length: GATES }, (_, i) => {
        const t = i / (GATES - 1);
        const x = Math.sin(t * Math.PI * 1.1) * 0.13;
        const z = 0.28 - t * 0.52;
        return [
          box('#e6dcc6', [0.16, 0.01, 0.08], x, 0, z),
          ...place(torii(i % 2 ? '#ff6338' : '#f4502c'), x, 0, z, Math.cos(t * Math.PI * 1.1) * -0.3, 0.62),
        ];
      }).flat(),
      box('#e6dcc6', [0.18, 0.01, 0.24], 0, 0, 0.44),
      ...place(torii('#f4502c'), 0, 0, 0.42, 0, 1.12),
      ...fox(-0.14, 0.34),
      ...fox(0.14, 0.34),
      ...lanterns.flatMap((lantern) => lantern.solid),
      clay('#c4c9cb', [0.3, 0.04, 0.2], -0.03, 0, -0.42),
      box('#fbf3e6', [0.2, 0.11, 0.12], -0.03, 0.04, -0.43),
      ...[-0.12, 0.06].map((x) => box('#f4502c', [0.016, 0.12, 0.016], x, 0.04, -0.36)),
      curvedRoof('#8a5a43', { base: [0.34, 0.26], top: [0.2, 0.03], height: 0.12, lift: 0.03 }, -0.03, 0.15, -0.42),
      ...pineTree(-0.27, -0.2, 0.75),
      ...pineTree(0.32, -0.34, 0.8),
      ...pineTree(-0.3, 0.08, 0.55),
      ...mapleTree(0.32, 0.06, 0.6),
    ]),
    lamps: buildModel([
      ...lanterns.map((lantern) => lantern.lamp),
      box(WINDOW, [0.09, 0.06, 0.008], -0.03, 0.055, -0.368),
      ball(LANTERN, 0.018, -0.1, 0.13, -0.35, 1.25),
      ball(LANTERN, 0.018, 0.04, 0.13, -0.35, 1.25),
    ]),
  };
}

const TOKYO_TOWER_TOP = 1.98;

function createTokyoTower(): ModelGeometry {
  const halfWidth = (t: number) => 0.022 + 0.28 * (1 - t) ** 2.1;
  return {
    solid: buildModel([
      disc('#b5dc92', 0.44, 0.44, 0, 0.004, 0),
      clay('#e9e2d6', [0.36, 0.1, 0.3], 0, 0, 0),
      box('#ffffff', [0.38, 0.014, 0.32], 0, 0.1, 0),
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => clay('#c9ccce', [0.08, 0.03, 0.08], sx * 0.302, 0, sz * 0.302))),
      ...roundTree(-0.36, 0.12, 0.55),
      ...roundTree(0.38, -0.08, 0.5),
      ...sakuraTree(0.1, 0.38, 0.55),
      ...sakuraTree(-0.14, 0.36, 0.5),
    ]),
    glow: buildModel([
      ...latticeTower(
        ['#f4502c', '#f4502c', '#ffffff', '#f4502c', '#f4502c', '#ffffff', '#f4502c', '#ffffff', '#f4502c', '#ffffff'],
        { base: 0.02, height: 1.52, levels: 10, bar: 0.0085 },
        halfWidth,
      ),
      // Main and top decks
      clay('#ffffff', [0.23, 0.035, 0.23], 0, 0.64, 0),
      clay('#ffffff', [0.21, 0.03, 0.21], 0, 0.715, 0),
      cylinder('#ffffff', [0.055, 0.045, 0.02], 0, 1.18, 0, 12),
      cylinder('#ffffff', [0.045, 0.055, 0.02], 0, 1.23, 0, 12),
      ...bandedMast(1.53, TOKYO_TOWER_TOP - 1.53, 5, 0.017),
    ]),
    lamps: buildModel([
      box('#fff0b8', [0.216, 0.042, 0.216], 0, 0.674, 0),
      cylinder('#fff0b8', [0.052, 0.052, 0.032], 0, 1.199, 0, 12),
      ...[-0.11, 0, 0.11].map((x) => box(WINDOW, [0.07, 0.045, 0.008], x, 0.03, 0.15)),
    ]),
  };
}

const SKYTREE_TOP = 2.42;

function createSkytree(): ModelGeometry {
  const SILVER = '#dbe7f1';
  const BLUE = '#a9c9e4';
  const radiusAt = (y: number) => THREE.MathUtils.lerp(0.17, 0.062, (y / 1.42) ** 0.7);
  const steel: Part[] = [];
  const LEVELS = 11;
  const SIDES = 9;
  const node = (index: number, level: number): Vec3 => {
    const y = 0.06 + (level / LEVELS) * 1.36;
    const angle = ((index + (level % 2) / 2) / SIDES) * Math.PI * 2;
    return [Math.sin(angle) * radiusAt(y), y, Math.cos(angle) * radiusAt(y)];
  };
  for (let level = 0; level < LEVELS; level++) {
    const lean = level % 2 ? 1 : -1;
    for (let i = 0; i < SIDES; i++) {
      steel.push(
        rod(SILVER, node(i, level), node(i, level + 1), 0.0058),
        rod(BLUE, node(i, level), node(i + lean, level + 1), 0.0058),
      );
    }
  }
  return {
    solid: buildModel([
      clay('#eef2f5', [0.62, 0.07, 0.3], 0.06, 0, 0),
      box('#a8d48d', [0.5, 0.012, 0.2], 0.08, 0.07, 0),
      ball('#69b85e', 0.034, 0.28, 0.1, 0.05),
      ball('#7cc96b', 0.03, 0.22, 0.1, -0.05),
      clay('#c9d8e4', [0.12, 0.2, 0.14], 0.36, 0, -0.02),
      ...sakuraTree(-0.32, 0.12, 0.6),
      ...sakuraTree(-0.3, -0.14, 0.55),
    ]),
    glow: buildModel([
      ...steel,
      cylinder('#c4d9ea', [0.046, 0.12, 1.4], 0, 0.04, 0, 16),
      // Tembo Deck and Tembo Galleria
      cylinder(SILVER, [0.142, 0.066, 0.06], 0, 1.4, 0, 22),
      cylinder('#ffffff', [0.125, 0.145, 0.024], 0, 1.51, 0, 22),
      cylinder(SILVER, [0.042, 0.052, 0.24], 0, 1.52, 0, 14),
      cylinder(SILVER, [0.092, 0.05, 0.035], 0, 1.75, 0, 20),
      cylinder('#ffffff', [0.06, 0.092, 0.025], 0, 1.81, 0, 20),
      cylinder(SILVER, [0.022, 0.034, 0.22], 0, 1.83, 0, 12),
      cylinder('#eef5fa', [0.008, 0.018, SKYTREE_TOP - 2.04], 0, 2.04, 0, 8),
    ]),
    lamps: buildModel([
      cylinder('#fff3c9', [0.14, 0.14, 0.05], 0, 1.46, 0, 22),
      cylinder('#fff3c9', [0.09, 0.09, 0.026], 0, 1.784, 0, 20),
      ...[-0.14, -0.04, 0.16, 0.26].map((x) => box(WINDOW, [0.07, 0.03, 0.008], x, 0.018, 0.15)),
    ]),
  };
}

/** Lakeside of Kawaguchiko. Mt. Fuji itself is part of the terrain, right behind it. */
function createFujiLake(): ModelGeometry {
  const lantern = stoneLantern(0.34, 0.36);
  const random = seededRandom(77);
  /** Shibazakura: carpets of moss phlox along the shore. */
  const phlox = Array.from({ length: 26 }, (_, i) =>
    ball(
      ['#ff8fbf', '#ffb3d3', '#f06fa8', '#ffd9e8'][i % 4],
      0.024 + random() * 0.016,
      -0.42 + random() * 0.36,
      0.012,
      0.3 + random() * 0.14,
      0.6,
    ),
  );
  return {
    solid: buildModel([
      disc('#aeda8a', 0.6, 0.54, 0, 0.004, 0),
      ...rockRim(0.44, 0.25, 17, ['#a8b0b3', '#8fa08d', '#c3c9c8']),
      ...phlox,
      ...place(torii('#f4502c'), 0.2, 0, 0.16, 0.15, 0.62),
      ...place(
        [
          clay('#b27a4c', [0.3, 0.12, 0.18], 0, 0, 0),
          box('#fbf0da', [0.305, 0.045, 0.17], 0, 0.07, 0),
          ...pitchedRoof({ slab: '#4b6b8a', gable: '#fbf0da' }, [0.2, 0.11, 0.28], 0.035, 0, 0.115, 0, Math.PI / 2),
        ],
        0.38,
        0,
        -0.36,
        -0.4,
      ),
      // Swan boat
      ball('#ffffff', 0.034, -0.12, 0.04, 0.04, 0.6),
      rod('#ffffff', [-0.09, 0.045, 0.04], [-0.076, 0.1, 0.04], 0.008),
      ball('#ffffff', 0.013, -0.07, 0.103, 0.04),
      rod('#ff9a3d', [-0.07, 0.102, 0.04], [-0.05, 0.098, 0.04], 0.005),
      ...pineTree(-0.5, -0.16, 0.7),
      ...pineTree(-0.4, -0.32, 0.8),
      ...pineTree(0.12, -0.42, 0.65),
      ...sakuraTree(0.52, 0.12, 0.75),
      ...sakuraTree(0.1, 0.42, 0.7),
      ...lantern.solid,
    ]),
    lamps: buildModel([
      lantern.lamp,
      ...place([-0.08, 0.02, 0.1].map((x) => box(WINDOW, [0.05, 0.05, 0.008], x, 0.03, 0.092)), 0.38, 0, -0.36, -0.4),
    ]),
  };
}

export function snowyPine(x = 0, z = 0, scale = 1): Part[] {
  return place(
    [
      cylinder('#8a6a58', [0.03, 0.04, 0.12], 0, 0, 0, 6),
      cylinder('#5f9f93', [0.05, 0.19, 0.2], 0, 0.09, 0, 8),
      cylinder('#f7fbff', [0.045, 0.125, 0.09], 0, 0.205, 0, 8),
      cylinder('#6fae9f', [0.03, 0.15, 0.17], 0, 0.23, 0, 8, 0.4),
      cylinder('#ffffff', [0.025, 0.095, 0.085], 0, 0.325, 0, 8, 0.4),
      cylinder('#84bfae', [0.02, 0.1, 0.12], 0, 0.36, 0, 8, 0.8),
      cylinder('#ffffff', [0, 0.066, 0.1], 0, 0.44, 0, 8, 0.8),
    ],
    x,
    0,
    z,
    0,
    scale,
  );
}

const SAPPORO_TOWER_TOP = 1.5;

/** Sapporo TV Tower over the snowy lawns of Odori Park. */
function createSapporo(): ModelGeometry {
  const halfWidth = (t: number) => 0.024 + 0.17 * (1 - t) ** 1.7;
  const snowdrift = (x: number, z: number, radius: number) => ball('#ffffff', radius, x, 0.006, z, 0.35);
  return {
    solid: buildModel([
      disc('#eef6fb', 0.74, 0.5, 0, 0.005, 0),
      box('#d6e4ec', [1.1, 0.01, 0.07], 0, 0, 0.16),
      clay('#f3e7d8', [0.26, 0.1, 0.22], 0, 0, 0),
      box('#ffffff', [0.28, 0.018, 0.24], 0, 0.1, 0),
      ...[snowdrift(-0.34, 0.3, 0.09), snowdrift(0.42, 0.28, 0.1), snowdrift(0.36, -0.2, 0.08), snowdrift(-0.5, -0.04, 0.07)],
      // Snowman
      ball('#ffffff', 0.045, 0.26, 0.04, 0.3),
      ball('#ffffff', 0.031, 0.26, 0.103, 0.3),
      cylinder('#e2513f', [0.018, 0.022, 0.026], 0.26, 0.128, 0.3, 8),
      rod('#ff9a3d', [0.26, 0.104, 0.328], [0.26, 0.1, 0.352], 0.005),
      ...snowyPine(-0.5, 0.2, 0.75),
      ...snowyPine(-0.4, -0.24, 0.9),
      ...snowyPine(-0.2, -0.34, 0.65),
      ...snowyPine(0.52, 0.06, 0.8),
      ...snowyPine(0.26, -0.33, 0.85),
      ...snowyPine(-0.14, 0.36, 0.5),
    ]),
    glow: buildModel([
      ...latticeTower(['#e2412f', '#e2412f', '#f05c42'], { base: 0.02, height: 1.2, levels: 9, bar: 0.0085 }, halfWidth),
      clay('#ffffff', [0.17, 0.09, 0.17], 0, 0.62, 0),
      box('#e2412f', [0.18, 0.012, 0.18], 0, 0.708, 0),
      ...bandedMast(1.22, SAPPORO_TOWER_TOP - 1.22, 4, 0.016),
    ]),
    lamps: buildModel([
      box('#ffe9a8', [0.174, 0.026, 0.174], 0, 0.672, 0),
      // The digital clock below the deck
      box('#2b3340', [0.13, 0.06, 0.01], 0, 0.53, 0.076),
      ...[-0.042, -0.018, 0.018, 0.042].map((x) => box('#ffb347', [0.014, 0.036, 0.004], x, 0.542, 0.082)),
      ...[-0.07, 0.07].map((x) => box(WINDOW, [0.07, 0.045, 0.008], x, 0.028, 0.11)),
    ]),
  };
}

export function palmTree(x = 0, z = 0, scale = 1): Part[] {
  const trunk: Vec3[] = [
    [0, 0, 0],
    [0.02, 0.13, 0],
    [0.055, 0.26, 0],
    [0.105, 0.38, 0],
  ];
  const [topX, topY] = trunk[3];
  const fronds = Array.from({ length: 8 }, (_, i) => {
    const frond = new THREE.ConeGeometry(0.036, 0.22, 4);
    frond.scale(1, 1, 0.24);
    frond.rotateX(Math.PI / 2 + 0.42);
    frond.translate(0, -0.028, 0.1);
    frond.rotateY((i / 8) * Math.PI * 2);
    return tint(frond.translate(topX, topY + 0.02, 0), i % 2 ? '#4fb56a' : '#6fcb7c');
  });
  return place(
    [
      ...trunk.slice(1).map((point, i) => rod('#b58a5f', trunk[i], point, 0.017 - i * 0.002)),
      ...fronds,
      ball('#8a5a3b', 0.018, topX + 0.018, topY - 0.012, 0.012),
      ball('#8a5a3b', 0.018, topX - 0.016, topY - 0.012, -0.01),
    ],
    x,
    0,
    z,
    x * 5 + z * 7,
    scale,
  );
}

/** Seiden of Shuri Castle on its winding limestone wall. */
function createShuriCastle(): ModelGeometry {
  const VERMILION = '#d8432e';
  const TILE = '#c2523a';
  const GOLD = '#f3c04a';
  return {
    solid: buildModel([
      disc('#a9dd85', 0.62, 0.5, 0, 0.004, 0),
      curvedRoof('#e2d6ba', { base: [0.84, 0.62], top: [0.74, 0.52], height: 0.1, lift: 0, jitter: 0.06 }, 0, 0, -0.06),
      box('#cf7b60', [0.6, 0.008, 0.18], 0, 0.1, 0.1),
      box('#ece2ca', [0.12, 0.05, 0.1], 0, 0, 0.27),
      box('#ece2ca', [0.12, 0.1, 0.05], 0, 0, 0.21),
      box('#efe6d2', [0.52, 0.025, 0.28], 0, 0.1, -0.12),
      box(VERMILION, [0.44, 0.11, 0.2], 0, 0.125, -0.12),
      ...[-0.2, -0.12, -0.05, 0.05, 0.12, 0.2].map((x) => cylinder('#b83423', [0.01, 0.01, 0.12], x, 0.125, 0, 8)),
      curvedRoof(TILE, { base: [0.6, 0.38], top: [0.4, 0.2], height: 0.06, lift: 0.028 }, 0, 0.24, -0.12),
      box(VERMILION, [0.38, 0.07, 0.17], 0, 0.285, -0.12),
      curvedRoof(TILE, { base: [0.54, 0.34], top: [0.34, 0.03], height: 0.12, lift: 0.036 }, 0, 0.36, -0.12),
      // Karahafu gable with its golden crest
      ...pitchedRoof({ slab: TILE, gable: GOLD }, [0.2, 0.06, 0.12], 0.02, 0, 0.255, 0.04),
      box(GOLD, [0.36, 0.014, 0.022], 0, 0.47, -0.12),
      ...[1, -1].flatMap((side) => [
        ball('#5fb7a2', 0.02, side * 0.175, 0.492, -0.12),
        rod('#5fb7a2', [side * 0.175, 0.49, -0.12], [side * 0.2, 0.535, -0.12], 0.009),
      ]),
      ...palmTree(-0.5, 0.2, 1.05),
      ...palmTree(0.48, 0.24, 1.15),
      ...palmTree(0.52, -0.2, 0.95),
      ...palmTree(-0.52, -0.16, 0.9),
      ...[-0.3, -0.24, 0.24, 0.31].map((x, i) => ball(i % 2 ? '#ff5f7e' : '#ff9fb2', 0.026, x, 0.02, 0.33, 0.8)),
    ]),
    lamps: buildModel([
      ...[-0.16, -0.085, 0.085, 0.16].map((x) => box(WINDOW, [0.045, 0.06, 0.008], x, 0.145, -0.018)),
      box('#ffd27a', [0.07, 0.085, 0.008], 0, 0.126, -0.018),
      ...[-0.1, 0, 0.1].map((x) => box(WINDOW, [0.06, 0.035, 0.008], x, 0.3, -0.034)),
      ball(LANTERN, 0.018, -0.23, 0.215, 0.02, 1.25),
      ball(LANTERN, 0.018, 0.23, 0.215, 0.02, 1.25),
    ]),
  };
}

/** The sea lies this far below the land, in scene units; reefs are modelled down there. */
const SEA_LEVEL = -LAND_BASE_Y + 0.03;
const CHURAUMI_SCALE = 0.28;
const LAGOON: { center: Vec3; size: [number, number] } = {
  center: [-0.84, SEA_LEVEL / CHURAUMI_SCALE, 0.02],
  size: [0.42, 0.56],
};

/** Aquarium and palms on the shore, coral lagoon out on the water to the west. */
function createChuraumi(): ModelGeometry {
  const [seaX, seaY, seaZ] = LAGOON.center;
  const random = seededRandom(9);
  const coral = Array.from({ length: 30 }, (_, i) => {
    const angle = (i / 30) * Math.PI * 2;
    const reach = i % 3 === 0 ? 0.35 + random() * 0.4 : 0.98 + random() * 0.12;
    return ball(
      ['#ff9d8a', '#ffd27a', '#f7a8d0', '#e9dcc0', '#b9a4ff'][i % 5],
      0.022 + random() * 0.024,
      seaX + Math.cos(angle) * LAGOON.size[0] * reach,
      seaY + 0.012,
      seaZ + Math.sin(angle) * LAGOON.size[1] * reach,
      0.7,
    );
  });
  return {
    solid: buildModel([
      disc('#f3e6c4', LAGOON.size[0] * 1.14, LAGOON.size[1] * 1.12, seaX, seaY, seaZ),
      ...coral,
      disc('#f7e6bb', 0.2, 0.44, 0.02, 0.008, 0.02),
      disc('#a9dd85', 0.24, 0.42, 0.3, 0.006, 0),
      clay('#f2efe6', [0.26, 0.1, 0.36], 0.3, 0, -0.04),
      clay('#ffffff', [0.3, 0.025, 0.4], 0.3, 0.155, -0.04),
      ...[-0.18, -0.06, 0.06].map((z) => box('#e9e2d0', [0.02, 0.16, 0.02], 0.155, 0, z)),
      // Whale shark
      ball('#5b8fb8', 0.05, 0.08, 0.06, 0.3, 0.62),
      ball('#5b8fb8', 0.034, 0.135, 0.062, 0.3, 0.6),
      rod('#5b8fb8', [0.15, 0.062, 0.3], [0.2, 0.105, 0.3], 0.01),
      rod('#5b8fb8', [0.15, 0.062, 0.3], [0.19, 0.035, 0.3], 0.008),
      ...[-0.02, 0.01, 0.03].map((dx) => ball('#ffffff', 0.007, 0.08 + dx, 0.09, 0.3 + dx * 0.4)),
      ...palmTree(0.04, -0.3, 1.0),
      ...palmTree(0.08, 0.17, 0.85),
      ...palmTree(0.46, 0.26, 1.05),
      ...palmTree(0.36, -0.36, 0.9),
    ]),
    glass: box('#ffffff', [0.24, 0.07, 0.34], 0.3, 0.09, -0.04),
  };
}

function tangerineTree(x: number, z: number, scale: number): Part[] {
  const random = seededRandom(Math.round(x * 900 + z * 700));
  const fruit = Array.from({ length: 11 }, (_, i) => {
    const angle = i * 2.4;
    const lift = -0.35 + (i / 10) * 1.1;
    const reach = 0.135 * Math.sqrt(Math.max(0, 1 - lift ** 2)) + random() * 0.006;
    return ball('#ff9526', 0.026, Math.cos(angle) * reach, 0.2 + lift * 0.115, Math.sin(angle) * reach);
  });
  return place(
    [cylinder('#7a5236', [0.02, 0.028, 0.12], 0, 0, 0, 6), ball('#4c9f4c', 0.135, 0, 0.2, 0, 0.88), ...fruit],
    x,
    0,
    z,
    0,
    scale,
  );
}

/** Crater of Seongsan Ilchulbong. It juts out into the sea, with a tangerine orchard on the land side. */
function createSeongsan(): ModelGeometry {
  const jagged = (geometry: THREE.BufferGeometry, from: number): THREE.BufferGeometry => {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (y < from) continue;
      const angle = Math.atan2(position.getZ(i), position.getX(i));
      // The famous ring of rocky peaks along the rim
      position.setY(i, y + (Math.sin(angle * 9) * 0.5 + Math.sin(angle * 5 + 1) * 0.5) * 0.045);
    }
    geometry.computeVertexNormals();
    return geometry;
  };
  const lathe = (profile: [number, number][]) =>
    new THREE.LatheGeometry(
      profile.map(([x, y]) => new THREE.Vector2(x, y)),
      36,
    );
  const orchard: [x: number, z: number, scale: number][] = [
    [-0.62, 0.12, 0.62],
    [-0.76, 0.02, 0.58],
    [-0.64, -0.14, 0.6],
    [-0.8, -0.2, 0.55],
    [-0.78, 0.24, 0.6],
    [-0.94, 0.08, 0.55],
    [-0.94, -0.1, 0.6],
  ];
  return {
    solid: buildModel([
      // Wave-cut foot in the sea, then grass all the way up
      tint(lathe([[1.0, -1.7], [0.86, -1.32], [0.76, -1.05], [0.68, -0.72]]), '#8f8b78', 0.1),
      tint(lathe([[0.69, -0.75], [0.6, -0.4], [0.52, -0.1], [0.45, 0.1]]), '#7aa65f', 0.1),
      tint(jagged(lathe([[0.46, 0.07], [0.42, 0.19], [0.38, 0.28], [0.35, 0.33]]), 0.32), '#7fae62', 0.07),
      tint(jagged(lathe([[0.35, 0.33], [0.3, 0.26], [0.19, 0.19], [0, 0.17]]), 0.32), '#8fd066', 0.04),
      // Volcanic stone walls around the orchard
      ...Array.from({ length: 9 }, (_, i) => rock('#5f6266', 0.026, -1.04, 0.012, -0.26 + i * 0.066, i)),
      ...Array.from({ length: 8 }, (_, i) => rock('#6c7074', 0.026, -0.98 + i * 0.066, 0.012, 0.36, i * 2)),
      disc('#ffdf4f', 0.17, 0.055, -0.78, 0.008, -0.33),
      ...orchard.flatMap(([x, z, scale]) => tangerineTree(x, z, scale)),
    ]),
  };
}

type CragRing = [radius: number, y: number, color: string];

/** Faceted volcanic rock from its foot in the sea to the summit. Each ring colors the band below it. */
function crag(rings: CragRing[], x: number, z: number, seed: number, roughness = 0.16): Part[] {
  const SIDES = 11;
  const random = seededRandom(seed);
  const points = rings.map(([radius, y]) =>
    Array.from({ length: SIDES }, (_, i): Vec3 => {
      const angle = ((i + random() * 0.5) / SIDES) * Math.PI * 2;
      const reach = radius * (1 + (random() - 0.5) * 2 * roughness);
      return [x + Math.cos(angle) * reach, y + (random() - 0.5) * radius * roughness, z + Math.sin(angle) * reach];
    }),
  );
  return rings.slice(1).map(([, , color], band) => {
    const positions: number[] = [];
    for (let i = 0; i < SIDES; i++) {
      const next = (i + 1) % SIDES;
      const [a, b, c, d] = [points[band][i], points[band][next], points[band + 1][i], points[band + 1][next]];
      positions.push(...a, ...c, ...b, ...b, ...c, ...d);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    return tint(geometry, color, 0.1);
  });
}

/**
 * Dokdo in scene units: Seodo, the steep cone in the west, and Dongdo with its lighthouse and flag in
 * the east. The origin lies in the strait between them, level with the plateau.
 */
function createDokdo(): ModelGeometry {
  const dongdo: Vec3 = [0.135, 0.155, 0.02];
  return {
    solid: buildModel([
      ...crag(
        [
          [0.15, -0.5, '#6d6459'],
          [0.115, -0.2, '#6d6459'],
          [0.098, 0.02, '#7d7264'],
          [0.07, 0.12, '#8d8170'],
          [0.036, 0.23, '#7f9a62'],
          [0.001, 0.31, '#8fae6c'],
        ],
        -0.055,
        -0.015,
        61,
      ),
      ...crag(
        [
          [0.15, -0.5, '#6d6459'],
          [0.115, -0.2, '#6d6459'],
          [0.095, 0.02, '#7d7264'],
          [0.075, 0.1, '#8d8170'],
          [0.045, 0.16, '#7f9a62'],
          [0.001, 0.175, '#8fae6c'],
        ],
        dongdo[0],
        dongdo[2],
        67,
      ),
      // Sea stacks in the strait
      ...crag([[0.03, -0.5, '#6d6459'], [0.022, -0.1, '#6d6459'], [0.016, 0.04, '#7d7264'], [0.001, 0.075, '#8d8170']], 0.04, 0.085, 71),
      ...crag([[0.026, -0.5, '#6d6459'], [0.018, -0.1, '#6d6459'], [0.012, 0.02, '#7d7264'], [0.001, 0.05, '#8d8170']], 0.035, -0.09, 73),
      // Lighthouse
      cylinder('#ffffff', [0.0075, 0.01, 0.055], dongdo[0] + 0.026, dongdo[1], dongdo[2], 10),
      cylinder('#e2413a', [0.002, 0.011, 0.012], dongdo[0] + 0.026, dongdo[1] + 0.067, dongdo[2], 10),
      // Taegukgi
      rod('#f4f7fa', [dongdo[0] - 0.02, dongdo[1], dongdo[2]], [dongdo[0] - 0.02, dongdo[1] + 0.13, dongdo[2]], 0.0022),
      box('#ffffff', [0.069, 0.046, 0.003], dongdo[0] + 0.0155, dongdo[1] + 0.084, dongdo[2]),
      ...[1, -1].flatMap((half) => {
        const color = half > 0 ? '#d2283c' : '#1f4fa3';
        const semicircle = new THREE.CircleGeometry(0.0135, 14, half > 0 ? 0 : Math.PI, Math.PI);
        return [0.0019, -0.0019].map((depth) => {
          const side = semicircle.clone();
          if (depth < 0) side.rotateY(Math.PI);
          return tint(side.translate(dongdo[0] + 0.0155, dongdo[1] + 0.107, dongdo[2] + depth), color);
        });
      }),
    ]),
    lamps: cylinder('#fff0b8', [0.0065, 0.0065, 0.012], dongdo[0] + 0.026, dongdo[1] + 0.055, dongdo[2], 10),
  };
}

/** Ulleungdo's Seonginbong in scene units: a wooded volcano with a bare summit. */
function createUlleungdo(): ModelGeometry {
  return {
    solid: buildModel([
      ...crag(
        [
          [0.215, -0.04, '#6fb566'],
          [0.17, 0.07, '#6fb566'],
          [0.115, 0.17, '#5a9f5c'],
          [0.06, 0.27, '#6b8f60'],
          [0.026, 0.33, '#8d8576'],
          [0.001, 0.36, '#a39a8a'],
        ],
        0,
        0,
        83,
        0.12,
      ),
      ...crag([[0.07, -0.04, '#6fb566'], [0.045, 0.08, '#5a9f5c'], [0.001, 0.17, '#8d8576']], -0.13, 0.05, 89),
      ...crag([[0.06, -0.04, '#6fb566'], [0.04, 0.06, '#5a9f5c'], [0.001, 0.14, '#8d8576']], 0.12, -0.05, 97),
    ]),
  };
}

/* -------------------------------------------------------------------------------------------------
 * Handcrafted city and nature landmarks
 * ---------------------------------------------------------------------------------------------- */

/** Solid and glowing parts of a sub-model that is placed inside a larger one. */
interface Assembly {
  solid: Part[];
  lamps: Part[];
}

function put(target: Assembly, source: Assembly, x: number, y: number, z: number, ry = 0, scale = 1): void {
  target.solid.push(...place(source.solid, x, y, z, ry, scale));
  target.lamps.push(...place(source.lamps, x, y, z, ry, scale));
}

/** Height, half widths along x and z, and an optional shift along x. */
type LoftSection = [y: number, halfX: number, halfZ: number, shiftX?: number];

const LOFT_SIDES = 32;

/** Unit outline of a square with generously rounded corners. */
function roundedSquare(angle: number): [x: number, z: number] {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const reach = (cos ** 4 + sin ** 4) ** -0.25;
  return [cos * reach, sin * reach];
}

/** Smooth tapering tower through a stack of rounded squares, closed at the top. */
function loft(color: string, sections: LoftSection[]): Part {
  const positions: number[] = [];
  const indices: number[] = [];
  const pushRing = ([y, halfX, halfZ, shiftX = 0]: LoftSection) => {
    for (let i = 0; i < LOFT_SIDES; i++) {
      const [x, z] = roundedSquare((i / LOFT_SIDES) * Math.PI * 2);
      positions.push(shiftX + x * halfX, y, z * halfZ);
    }
  };
  sections.forEach(pushRing);
  for (let ring = 0; ring < sections.length - 1; ring++) {
    for (let i = 0; i < LOFT_SIDES; i++) {
      const a = ring * LOFT_SIDES + i;
      const b = ring * LOFT_SIDES + ((i + 1) % LOFT_SIDES);
      indices.push(a, a + LOFT_SIDES, b, b, a + LOFT_SIDES, b + LOFT_SIDES);
    }
  }
  // The lid has vertices of its own, which keeps its edge crisp.
  const lid = sections[sections.length - 1];
  const start = sections.length * LOFT_SIDES;
  pushRing(lid);
  positions.push(lid[3] ?? 0, lid[0], 0);
  for (let i = 0; i < LOFT_SIDES; i++) indices.push(start + i, start + LOFT_SIDES, start + ((i + 1) % LOFT_SIDES));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return tint(geometry, color);
}

/** Upright prism over a polygon on the ground. */
function prism(color: string, outline: [x: number, z: number][], height: number, y = 0): Part {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, y, 0);
  return tint(geometry, color);
}

/** Outline of a winding strip, such as a river or a path. */
function ribbon(center: (t: number) => [x: number, z: number], halfWidth: number): [x: number, z: number][] {
  const STEPS = 16;
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const [x, z] = center(t);
    const [x0, z0] = center(t - 0.01);
    const [x1, z1] = center(t + 0.01);
    const length = Math.hypot(x1 - x0, z1 - z0);
    const [nx, nz] = [(-(z1 - z0) / length) * halfWidth, ((x1 - x0) / length) * halfWidth];
    left.push([x + nx, z + nz]);
    right.unshift([x - nx, z - nz]);
  }
  return [...left, ...right];
}

/** Band between two arcs of radius `inner` and `outer`; angles run counterclockwise from the east. */
function arcBand([inner, outer]: [number, number], [from, to]: [number, number], innerShift = 0): [x: number, z: number][] {
  const STEPS = 18;
  const angles = Array.from({ length: STEPS + 1 }, (_, i) => from + ((to - from) * i) / STEPS);
  return [
    ...angles.map((angle): [number, number] => [Math.cos(angle) * outer, -Math.sin(angle) * outer]),
    ...angles
      .reverse()
      .map((angle): [number, number] => [Math.cos(angle) * inner - innerShift, -Math.sin(angle) * inner + innerShift]),
  ];
}

/** Small pixel lettering for signs: '#' is set. */
const GLYPHS: Record<string, string[]> = {
  ' ': ['   ', '   ', '   ', '   ', '   '],
  '0': ['###', '# #', '# #', '# #', '###'],
  '1': [' # ', '## ', ' # ', ' # ', '###'],
  '9': ['###', '# #', '###', '  #', '###'],
  A: [' # ', '# #', '###', '# #', '# #'],
  E: ['###', '#  ', '## ', '#  ', '###'],
  I: ['###', ' # ', ' # ', ' # ', '###'],
  L: ['#  ', '#  ', '#  ', '#  ', '###'],
  N: ['## ', '# #', '# #', '# #', '# #'],
  R: ['## ', '# #', '## ', '# #', '# #'],
  S: ['###', '#  ', '###', '  #', '###'],
  U: ['# #', '# #', '# #', '# #', '###'],
  V: ['# #', '# #', '# #', '# #', ' # '],
};

const lettering = (text: string): string[] =>
  [0, 1, 2, 3, 4].map((row) => [...text].map((letter) => GLYPHS[letter][row]).join(' '));

/** The two characters of Kaminarimon, the "Thunder Gate". */
const KANJI_THUNDER = [
  ' ####### ',
  '    #    ',
  '#########',
  '# # # # #',
  '    #    ',
  ' ####### ',
  ' #  #  # ',
  ' ####### ',
  ' #  #  # ',
  ' ####### ',
];
const KANJI_GATE = [
  '#### ####',
  '#  # #  #',
  '#### ####',
  '#  # #  #',
  '#### ####',
  '#       #',
  '#       #',
  '#       #',
  '#       #',
];

/** Raised pixels, centred on x = 0 and standing on y = 0. With a `bend` they wrap around a cylinder of that radius. */
function pixelArt(color: string, rows: string[], pixel: number, depth: number, bend = 0): Part[] {
  return rows.flatMap((row, index) => {
    const y = (rows.length - 1 - index) * pixel;
    return [...row].flatMap((cell, column) => {
      if (cell !== '#') return [];
      const across = (column - (row.length - 1) / 2) * pixel;
      const size: Vec3 = [pixel * 1.02, pixel * 1.02, depth];
      if (bend === 0) return [box(color, size, across, y, 0)];
      const angle = across / bend;
      return [box(color, size, Math.sin(angle) * bend, y, Math.cos(angle) * bend, angle)];
    });
  });
}

const LOTTE_HEIGHT = 2.1;
const LOTTE_TOP = LOTTE_HEIGHT + 0.27;

/** Lotte World Tower beside its mall and Seokchon Lake. */
function createLotteTower(): ModelGeometry {
  const halfWidth = (y: number) => 0.135 - 0.084 * (y / LOTTE_HEIGHT) ** 1.7;
  const surface = (angle: number, y: number): Vec3 => {
    const [x, z] = roundedSquare(angle);
    const reach = halfWidth(y) + 0.001;
    return [x * reach, y, z * reach];
  };
  const LEVELS = 14;
  const levelY = (level: number) => 0.06 + (level / LEVELS) * (LOTTE_HEIGHT - 0.06);
  const sections = Array.from({ length: LEVELS + 1 }, (_, i): LoftSection => {
    const y = levelY(i);
    return [y, halfWidth(y), halfWidth(y)];
  });

  // Diagrid: eight ribs winding up each way
  const ribs: Part[] = [];
  for (let rib = 0; rib < 8; rib++) {
    for (let level = 0; level < LEVELS; level++) {
      for (const lean of [1, -1]) {
        const at = (step: number) => surface((rib / 8 + (lean * step) / (LEVELS * 2)) * Math.PI * 2, levelY(step));
        ribs.push(rod('#f7fbfd', at(level), at(level + 1), 0.0032));
      }
    }
  }
  const prong = (side: number, tip: number): Part =>
    loft('#eef4f8', [
      [LOTTE_HEIGHT - 0.04, 0.021, 0.05, side * 0.031],
      [LOTTE_HEIGHT + 0.08, 0.017, 0.043, side * 0.029],
      [LOTTE_HEIGHT + tip, 0.01, 0.03, side * 0.026],
    ]);

  return {
    solid: buildModel([
      disc('#b5dc92', 0.55, 0.46, 0, 0.004, 0),
      clay('#dfe3e4', [0.86, 0.022, 0.52], 0.06, 0, -0.06),
      clay('#f3efe8', [0.32, 0.05, 0.32], 0, 0.015, 0),
      // Mall with its curved roof garden
      clay('#f1ece3', [0.3, 0.15, 0.4], 0.32, 0.01, -0.08),
      clay('#c9d6de', [0.26, 0.03, 0.36], 0.32, 0.155, -0.08),
      box('#9fd184', [0.2, 0.012, 0.28], 0.32, 0.182, -0.08),
      ball('#5fb35b', 0.03, 0.27, 0.205, -0.15),
      ball('#74c266', 0.026, 0.37, 0.2, 0),
      ...ribs,
      prong(1, 0.21),
      prong(-1, 0.18),
      ...sakuraTree(-0.42, 0.02, 0.5),
      ...sakuraTree(-0.2, 0.36, 0.55),
      ...sakuraTree(-0.38, 0.3, 0.42),
      ...roundTree(0.16, 0.32, 0.45),
      ...roundTree(-0.36, -0.24, 0.5),
    ]),
    glass: loft('#b4d6ee', sections),
    water: disc('#ffffff', 0.13, 0.08, -0.26, 0.026, 0.16),
    lamps: buildModel([
      ...[0.2, 0.42, 0.64, 0.86, 1.08, 1.3, 1.52, 1.74, 1.94].map((y) =>
        loft('#fff3cf', [
          [y, halfWidth(y) + 0.002, halfWidth(y) + 0.002],
          [y + 0.016, halfWidth(y + 0.016) + 0.002, halfWidth(y + 0.016) + 0.002],
        ]),
      ),
      box('#e9f8ff', [0.03, 0.15, 0.052], 0, LOTTE_HEIGHT - 0.01, 0),
      box(WINDOW, [0.2, 0.05, 0.008], 0.32, 0.05, 0.122),
      box(WINDOW, [0.14, 0.03, 0.008], 0, 0.028, 0.162),
    ]),
  };
}

interface HanokOptions {
  timber?: string;
  wall?: string;
  /** Color of the painted bracket band below the eaves. */
  band?: string;
  /** A pavilion without walls. */
  open?: boolean;
}

/** Korean house with a giwa roof, facing +z. The roof overhangs the given floor plan by 0.055. */
function hanok(
  width: number,
  depth: number,
  { timber = '#8f5a39', wall = '#f6e8cd', band = '#a87148', open = false }: HanokOptions = {},
): Assembly {
  const GIWA = '#454c58';
  const PLASTER = '#ece7da';
  const bays = Math.max(2, Math.round(width / 0.1));
  const bay = width / bays;
  const roofHeight = 0.055 + depth * 0.36;
  const eaves = 0.165;
  const posts = Array.from({ length: bays + 1 }, (_, i) => (i - bays / 2) * bay);

  const solid: Part[] = [
    clay('#c2beb2', [width + 0.05, 0.034, depth + 0.05], 0, 0, 0),
    ...posts.flatMap((x) => [1, -1].map((side) => cylinder(timber, [0.008, 0.008, 0.13], x, 0.034, (side * depth) / 2, 8))),
    box(band, [width + 0.022, 0.018, depth + 0.022], 0, eaves - 0.02, 0),
    curvedRoof(GIWA, { base: [width + 0.11, depth + 0.11], top: [width * 0.74, 0.024], height: roofHeight, lift: 0.034 }, 0, eaves, 0),
    box(PLASTER, [width * 0.76, 0.015, 0.018], 0, eaves + roofHeight - 0.006, 0),
    ...[1, -1].map((side) => ball(PLASTER, 0.012, side * width * 0.38, eaves + roofHeight + 0.008, 0)),
  ];
  const lamps: Part[] = [];
  if (open) {
    solid.push(box('#b98252', [width + 0.02, 0.014, depth + 0.02], 0, 0.044, 0));
    for (const side of [1, -1]) solid.push(box(timber, [width, 0.008, 0.006], 0, 0.082, (side * depth) / 2));
    lamps.push(ball('#ffd98a', 0.018, 0, 0.125, 0, 1.2));
    return { solid, lamps };
  }
  solid.push(box(wall, [width - 0.006, 0.115, depth - 0.006], 0, 0.034, 0));
  for (let i = 0; i < bays; i++) {
    const x = (i - (bays - 1) / 2) * bay;
    for (const side of [1, -1]) {
      const z = side * (depth / 2 + 0.002);
      // Paper doors with their lattice
      lamps.push(box('#ffe9b8', [bay * 0.7, 0.082, 0.008], x, 0.046, z));
      solid.push(
        box(timber, [0.004, 0.082, 0.012], x, 0.046, z),
        box(timber, [bay * 0.7, 0.004, 0.012], x, 0.074, z),
        box(timber, [bay * 0.7, 0.004, 0.012], x, 0.101, z),
      );
    }
  }
  for (const side of [1, -1]) lamps.push(box('#ffe9b8', [0.008, 0.045, depth * 0.36], side * (width / 2 + 0.001), 0.074, 0));
  return { solid, lamps };
}

/** Low field-stone wall topped with roof tiles. */
function tiledWall(length: number, x: number, z: number, ry = 0): Part[] {
  return [
    box('#cbb698', [length, 0.055, 0.028], x, 0, z, ry),
    ...pitchedRoof({ slab: '#4b525c', gable: '#ece7da' }, [0.04, 0.018, length], 0.008, x, 0.055, z, ry + Math.PI / 2),
  ];
}

/** Cheomseongdae in front of the stone stairs of Bulguksa. */
function createGyeongju(): ModelGeometry {
  const model: Assembly = { solid: [], lamps: [] };
  const { solid } = model;

  const COURSES = 15;
  const bottle = (t: number) => (t < 0.62 ? THREE.MathUtils.lerp(0.12, 0.074, Math.sin((t / 0.62) * (Math.PI / 2))) : 0.074);
  const observatory: Part[] = [
    box('#c3bbaa', [0.29, 0.022, 0.29], 0, 0, 0),
    box('#d2cab9', [0.26, 0.02, 0.26], 0, 0.022, 0),
    ...Array.from({ length: COURSES }, (_, i) =>
      tint(
        new THREE.CylinderGeometry(bottle((i + 1) / COURSES) - 0.001, bottle(i / COURSES) + 0.001, 0.0275, 20).translate(0, 0.057 + i * 0.029, 0),
        i % 2 ? '#d9d0bd' : '#cbc1ad',
        0.07,
      ),
    ),
    box('#5d564c', [0.05, 0.05, 0.02], 0, 0.245, 0.077),
    // Crown of crossed stone beams
    ...[0, 1].flatMap((layer) =>
      [-0.062, 0.062].map((offset) =>
        box(layer ? '#ddd5c4' : '#c9bfac', [0.19, 0.024, 0.03], layer ? 0 : offset, 0.476 + layer * 0.024, layer ? offset : 0, layer ? 0 : Math.PI / 2),
      ),
    ),
  ];

  solid.push(
    disc('#b3dc8d', 0.58, 0.5, 0, 0.004, 0),
    ...place(observatory, -0.33, 0.004, 0.17),
    disc('#e6dabd', 0.16, 0.13, 0.1, 0.01, 0.14),
    // Terrace on arches, with the double staircase in the middle
    clay('#cfc8b8', [0.74, 0.12, 0.34], 0.12, 0, -0.24),
    box('#ded8ca', [0.76, 0.014, 0.36], 0.12, 0.114, -0.24),
    ...[-0.18, -0.06, 0.3, 0.42].map((x) => box('#9d9587', [0.05, 0.065, 0.006], x, 0.012, -0.071)),
    ...Array.from({ length: 6 }, (_, i) => box(i % 2 ? '#d8d1c1' : '#c9c1b0', [0.16, 0.021 * (i + 1), 0.03], 0.12, 0, 0.075 - i * 0.027)),
    ...[-0.088, 0.088].map((x) => rod('#e7e1d4', [0.12 + x, 0.045, 0.09], [0.12 + x, 0.165, -0.07], 0.009)),
    ...[-0.24, -0.16, -0.08, 0, 0.24, 0.32, 0.4, 0.48].map((x) => box('#e7e1d4', [0.012, 0.035, 0.012], x, 0.128, -0.07)),
    ...[-0.12, 0.36].map((x) => box('#e7e1d4', [0.25, 0.008, 0.01], x, 0.155, -0.07)),
    // Three-storied Seokgatap
    ...[0, 1, 2].flatMap((tier) => {
      const width = 0.075 - tier * 0.014;
      return [
        box('#d9d3c6', [width, 0.045, width], 0.42, 0.03 + tier * 0.062, 0.12),
        box('#bfb8a9', [width + 0.04, 0.014, width + 0.04], 0.42, 0.075 + tier * 0.062, 0.12),
      ];
    }),
    box('#c9c1b0', [0.13, 0.03, 0.13], 0.42, 0, 0.12),
    rod('#bfb8a9', [0.42, 0.21, 0.12], [0.42, 0.26, 0.12], 0.006),
    ...sakuraTree(-0.48, -0.1, 0.72),
    ...sakuraTree(-0.1, 0.38, 0.6),
    ...sakuraTree(-0.36, -0.32, 0.8),
    ...mapleTree(0.3, 0.32, 0.62),
    ...mapleTree(0.54, -0.02, 0.6),
    ...mapleTree(-0.2, -0.42, 0.7),
    ...pineTree(0.42, -0.46, 0.55),
  );
  const PAINT: HanokOptions = { timber: '#b8432f', wall: '#f0dfb8', band: '#3f9a83' };
  put(model, hanok(0.4, 0.17, PAINT), 0.12, 0.128, -0.25, 0, 1.05);
  put(model, hanok(0.13, 0.13, { ...PAINT, open: true }), -0.17, 0.128, -0.2, 0, 0.8);
  put(model, hanok(0.13, 0.13, { ...PAINT, open: true }), 0.41, 0.128, -0.2, 0, 0.8);
  return { solid: buildModel(solid), lamps: buildModel(model.lamps) };
}

/** Courtyard houses of Jeonju Hanok Village. */
function createHanokVillage(): ModelGeometry {
  const model: Assembly = { solid: [], lamps: [] };
  put(model, hanok(0.4, 0.17), 0, 0, -0.34);
  put(model, hanok(0.3, 0.15, { timber: '#7d4b2f' }), -0.4, 0, -0.03, Math.PI / 2);
  put(model, hanok(0.3, 0.15, { timber: '#7d4b2f' }), 0.4, 0, -0.03, -Math.PI / 2);
  put(model, hanok(0.26, 0.14, { timber: '#9c6640' }), -0.27, 0, 0.35, 0.08);
  put(model, hanok(0.22, 0.14, { timber: '#9c6640' }), 0.29, 0, 0.36, -0.12);
  model.solid.push(
    disc('#b5d892', 0.6, 0.54, 0, 0.004, 0),
    disc('#ecdcba', 0.26, 0.3, 0, 0.01, 0.0),
    prism('#e3d2ad', ribbon((t) => [Math.sin(t * 3) * 0.03, 0.16 + t * 0.36], 0.05), 0.012),
    ...tiledWall(0.16, -0.31, -0.46),
    ...tiledWall(0.16, 0.31, -0.46),
    ...tiledWall(0.12, -0.09, 0.3, 0.05),
    ...tiledWall(0.1, 0.11, 0.3, -0.05),
    // Soy sauce jars on their stone platform
    box('#b9b5aa', [0.13, 0.016, 0.08], 0.17, 0.006, -0.16),
    ...[
      [0.13, -0.17, 0.024],
      [0.175, -0.175, 0.028],
      [0.215, -0.165, 0.02],
      [0.15, -0.14, 0.018],
      [0.19, -0.138, 0.02],
    ].flatMap(([x, z, radius]) => [
      ball('#6f4430', radius, x, 0.02 + radius * 0.85, z, 1.05),
      cylinder('#543222', [radius * 0.55, radius * 0.75, 0.008], x, 0.018 + radius * 1.75, z, 10),
    ]),
    // Persimmon tree heavy with fruit, and an old pine
    ...place(mapleTree(), -0.14, 0, 0, 0, 0.75),
    ...pineTree(0.52, 0.24, 0.6),
    ...pineTree(-0.52, -0.3, 0.65),
    ...sakuraTree(0.5, -0.3, 0.55),
    ...[-0.045, 0.045].map((x) => cylinder('#7d4b2f', [0.006, 0.007, 0.13], x, 0, 0.31, 6)),
    ...pitchedRoof({ slab: '#454c58', gable: '#ece7da' }, [0.06, 0.03, 0.12], 0.012, 0, 0.125, 0.31, Math.PI / 2),
  );
  model.lamps.push(
    ...[-0.03, 0.03].flatMap((x) => [ball('#ff6a52', 0.012, x, 0.112, 0.332), ball('#5c8df0', 0.012, x, 0.096, 0.332)]),
    ball('#ffd98a', 0.014, 0.05, 0.03, 0.06),
    ball('#ffd98a', 0.014, -0.05, 0.03, -0.12),
  );
  return { solid: buildModel(model.solid), lamps: buildModel(model.lamps) };
}

/** Terraced hillside of Gamcheon with its painted houses and a stairway in the middle. */
function createGamcheon(): ModelGeometry {
  const PAINT = ['#8fcdf0', '#ffe08a', '#a5e3c6', '#ff9f92', '#fff1d6', '#c9b8f0', '#ffc2d4', '#7fb8e6'];
  const ROOFS = ['#e9765b', '#4f8fc4', '#59b3a0', '#f2b04c'];
  const TIERS = 5;
  const RISE = 0.105;
  const random = seededRandom(42);
  const solid: Part[] = [disc('#a9d884', 0.6, 0.52, 0, 0.004, 0)];
  const lamps: Part[] = [];
  let index = 0;
  for (let tier = 0; tier < TIERS; tier++) {
    const y = 0.016 + tier * RISE;
    const z = 0.34 - tier * 0.165;
    const width = 1.04 - Math.abs(tier - 1.4) * 0.09;
    solid.push(clay(tier % 2 ? '#cdb893' : '#dac8a4', [width, y, 0.2], 0, 0, z));
    for (const side of [-1, 1]) {
      const plot = (width / 2 - 0.045) / 3;
      for (let i = 0; i < 3; i++, index++) {
        const x = side * (0.045 + plot * (i + 0.5));
        const size: Vec3 = [plot * (0.82 + random() * 0.12), 0.09 + random() * 0.055, 0.105 + random() * 0.02];
        const front = z + 0.012 + size[2] / 2;
        const color = PAINT[(index * 3 + tier) % PAINT.length];
        solid.push(clay(color, size, x, y, z + 0.012));
        const top = y + size[1];
        if (index % 3 === 0) {
          solid.push(
            ...pitchedRoof({ slab: ROOFS[index % ROOFS.length], gable: color }, [size[2], 0.045, size[0] * 0.94], 0.014, x, top - 0.004, z + 0.012, Math.PI / 2),
          );
        } else {
          solid.push(box('#fffaf0', [size[0] * 0.98, 0.012, size[2] * 0.98], x, top - 0.004, z + 0.012));
          // Blue water tanks, as on the real rooftops
          if (index % 3 === 1) solid.push(cylinder('#3f8fdc', [0.016, 0.018, 0.026], x + size[0] * 0.24, top + 0.006, z, 10));
          else solid.push(ball('#5fb35b', 0.016, x - size[0] * 0.26, top + 0.014, z + 0.03), ball('#ff8fa8', 0.01, x - size[0] * 0.12, top + 0.012, z + 0.035));
        }
        solid.push(box('#8a5a3b', [0.026, 0.05, 0.008], x - size[0] * 0.24, y, front));
        lamps.push(box(WINDOW, [0.034, 0.03, 0.008], x + size[0] * 0.18, y + 0.042, front));
        if (i % 2 === 0) lamps.push(box(WINDOW, [0.008, 0.03, 0.03], x + (side * size[0]) / 2, y + 0.042, z + 0.012));
      }
    }
    for (let step = 0; step < 4 && tier > 0; step++) {
      solid.push(box(step % 2 ? '#fff4dc' : '#f3c9b8', [0.066, y - (RISE * step) / 4, 0.022], 0, 0, z + 0.1 + step * 0.02));
    }
  }
  solid.push(
    ...place(roundTree(), 0.5, 0, 0.08, 0, 0.5),
    ...place(roundTree(), -0.52, 0, 0.02, 0, 0.55),
    ...place(sakuraTree(), 0.44, 0, -0.32, 0, 0.75),
    ...place(sakuraTree(), -0.44, 0, -0.34, 0, 0.8),
    ...place(roundTree(), 0, 0.42, -0.4, 0, 0.6),
  );
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

/** Gyeongpodae pavilion on its knoll, with the coffee street along the beach to the north-east. */
function createGangneung(): ModelGeometry {
  const model: Assembly = { solid: [], lamps: [] };
  const COAST: [number, number] = [-0.5, 2.1];
  const shops: { x: number; z: number; ry: number; color: string; awning: string; height: number }[] = [
    { x: -0.24, z: -0.27, ry: -0.12, color: '#fff1d6', awning: '#e2735a', height: 0.2 },
    { x: -0.06, z: -0.21, ry: -0.3, color: '#a9d8e6', awning: '#ffffff', height: 0.15 },
    { x: 0.1, z: -0.1, ry: -0.5, color: '#ffd1c2', awning: '#4f8f86', height: 0.24 },
    { x: 0.21, z: 0.06, ry: -0.7, color: '#f7f3ec', awning: '#6f4a35', height: 0.16 },
  ];
  shops.forEach(({ x, z, ry, color, awning, height }, i) => {
    const shop: Assembly = {
      solid: [
        clay(color, [0.14, height, 0.12], 0, 0, 0),
        box('#ffffff', [0.15, 0.012, 0.13], 0, height - 0.004, 0),
        ...[-0.045, -0.015, 0.015, 0.045].map((dx, strip) => {
          const slat = new THREE.BoxGeometry(0.03, 0.006, 0.05);
          slat.rotateX(0.45);
          return tint(slat.translate(dx, 0.085, 0.08), strip % 2 ? '#fffaf0' : awning);
        }),
        cylinder('#c98a52', [0.016, 0.004, 0.028], 0.055, 0, 0.11, 8),
      ],
      lamps: [
        box(WINDOW, [0.1, 0.055, 0.008], 0, 0.014, 0.06),
        box(WINDOW, [0.1, 0.05, 0.008], 0, 0.02, -0.06),
        ...(height > 0.18 ? [box(WINDOW, [0.08, 0.04, 0.008], 0, 0.125, 0.06), box(WINDOW, [0.08, 0.04, 0.008], 0, 0.125, -0.06)] : []),
      ],
    };
    if (i === 2) {
      // Giant coffee cup on the roof
      shop.solid.push(
        cylinder('#ffffff', [0.05, 0.034, 0.066], 0, height + 0.008, 0, 18),
        disc('#7a4a2c', 0.043, 0.043, 0, height + 0.076, 0),
        tint(new THREE.TorusGeometry(0.02, 0.006, 6, 14).translate(0.056, height + 0.042, 0), '#ffffff'),
      );
    }
    put(model, shop, x, 0.004, z, ry);
  });
  put(model, hanok(0.3, 0.17, { timber: '#a8523c', band: '#3f9a83', open: true }), -0.24, 0.062, 0.17, 0.1, 1.1);
  model.solid.push(
    disc('#aeda8a', 0.56, 0.54, 0, 0.004, 0),
    ball('#8fcb74', 0.27, -0.24, 0, 0.17, 0.25),
    prism('#f8e6bb', arcBand([0.44, 0.5], COAST, 0.09), 0.014),
    prism('#ffffff', arcBand([0.495, 0.515], COAST), 0.018),
    ...beachUmbrella('#ff8f7a', 0.3, -0.24),
    ...beachUmbrella('#6fc4d8', 0.08, -0.36),
    ...beachUmbrella('#ffd15c', 0.37, -0.04),
    // Pine grove behind the dunes
    ...pineTree(-0.48, 0.02, 0.62),
    ...pineTree(-0.42, -0.16, 0.7),
    ...pineTree(-0.36, -0.33, 0.62),
    ...pineTree(0.1, 0.44, 0.42),
    ...pineTree(0.26, 0.38, 0.46),
    ...pineTree(-0.46, 0.32, 0.5),
    ...sakuraTree(0.0, 0.32, 0.45),
  );
  return {
    solid: buildModel(model.solid),
    lamps: buildModel(model.lamps),
    water: prism('#ffffff', arcBand([0.5, 0.56], COAST), 0.012),
  };
}

const HALLASAN_LAKE: { center: Vec3; size: [number, number] } = { center: [0, 0.055, 0], size: [0.215, 0.18] };

/** Rim of Baengnokdam. It sits on the summit, so the skirt reaches below the levelled ground. */
function createHallasan(): ModelGeometry {
  const profile = (points: [number, number][]) => {
    const geometry = new THREE.LatheGeometry(
      points.map(([x, y]) => new THREE.Vector2(x, y)),
      40,
    );
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      const angle = Math.atan2(z, x);
      // Craggy wall in the west, a low saddle in the east
      const crest = THREE.MathUtils.smoothstep(y, 0.1, 0.21);
      const lift = Math.sin(angle * 11) * 0.012 + Math.sin(angle * 5 + 1) * 0.018 - Math.cos(angle) * 0.045;
      position.setY(i, y + crest * lift);
    }
    geometry.computeVertexNormals();
    return geometry;
  };
  const random = seededRandom(19);
  const azaleas = Array.from({ length: 34 }, (_, i) => {
    const angle = random() * Math.PI * 2;
    const reach = 0.43 + random() * 0.14;
    const y = THREE.MathUtils.mapLinear(reach, 0.4, 0.62, 0.115, -0.045);
    return ball(['#f07fae', '#5a9f5c', '#ff9fc4', '#6fb566'][i % 4], 0.018 + random() * 0.014, Math.cos(angle) * reach, y, Math.sin(angle) * reach, 0.75);
  });
  return {
    solid: buildModel([
      tint(profile([[0.76, -0.24], [0.64, -0.07], [0.52, 0.035], [0.43, 0.095]]), '#86a06f', 0.08),
      tint(profile([[0.43, 0.095], [0.375, 0.155], [0.33, 0.215]]), '#8d8a7c', 0.13),
      tint(profile([[0.33, 0.215], [0.305, 0.2], [0.27, 0.115]]), '#a39c8b', 0.12),
      tint(profile([[0.27, 0.115], [0.225, 0.06], [0, 0.05]]), '#93c274', 0.06),
      ...azaleas,
      ...[2.5, 2.8, 3.1, 3.4, 3.75].map((angle, i) => rock(i % 2 ? '#7a776c' : '#918c7e', 0.045, Math.cos(angle) * 0.335, 0.25, Math.sin(angle) * 0.335, i)),
      // Summit stone and the boardwalk leading up to it
      box('#6f7277', [0.045, 0.075, 0.018], 0.31, 0.155, 0.16, -0.5),
      ...Array.from({ length: 7 }, (_, i) =>
        box('#c99a68', [0.05, 0.01, 0.028], 0.33 + i * 0.035, 0.15 - i * 0.024, 0.19 + i * 0.028, -0.9),
      ),
      ...place(deer(), 0.17, 0.066, 0.17, 0.6, 0.55),
    ]),
  };
}

/** Wreath of thin cloud around a summit, merged so that turning it costs nothing. */
const MIST_RING = buildModel(
  Array.from({ length: 16 }, (_, i) => {
    const random = seededRandom(i + 300);
    const angle = (i / 16) * Math.PI * 2 + random() * 0.3;
    const reach = 0.44 + random() * 0.14;
    const puff = new THREE.IcosahedronGeometry(0.1 + random() * 0.08, 3);
    puff.scale(1.35, 0.42, 1).rotateY(-angle + Math.PI / 2);
    return tint(puff.translate(Math.cos(angle) * reach, 0.12 + random() * 0.11, Math.sin(angle) * reach), '#ffffff');
  }),
);

function deer(): Part[] {
  const TAN = '#c98f58';
  return [
    ball(TAN, 0.052, 0, 0.115, -0.028, 0.86),
    ball(TAN, 0.05, 0, 0.118, 0.026, 0.86),
    ball('#fff6e6', 0.02, 0, 0.128, -0.078),
    ...[-0.022, 0.022].flatMap((x) => [-0.045, 0.045].map((z) => cylinder('#b57b47', [0.009, 0.007, 0.09], x, 0, z, 6))),
    rod(TAN, [0, 0.13, 0.055], [0, 0.2, 0.085], 0.02),
    ball(TAN, 0.03, 0, 0.215, 0.095, 0.95),
    ball('#f0d3a8', 0.017, 0, 0.206, 0.122, 0.85),
    ball('#3a2a22', 0.006, 0, 0.21, 0.138),
    ...[-1, 1].flatMap((side) => [
      ball('#3a2a22', 0.0055, side * 0.02, 0.224, 0.114),
      rod(TAN, [side * 0.018, 0.23, 0.085], [side * 0.05, 0.245, 0.075], 0.008),
      rod('#8a6240', [side * 0.012, 0.236, 0.088], [side * 0.034, 0.3, 0.072], 0.0045),
      rod('#8a6240', [side * 0.024, 0.27, 0.08], [side * 0.05, 0.288, 0.092], 0.0038),
      ...[-0.05, -0.02, 0.015].map((z, i) => ball('#fff3dc', 0.0075, side * (0.04 - i * 0.002), 0.14 + (i % 2) * 0.008, z)),
    ]),
  ];
}

/** Dol hareubang: the stone grandfather of Jeju. */
function dolHareubang(): Part[] {
  const STONE = '#73777d';
  const DARK = '#565a60';
  const stone = (geometry: THREE.BufferGeometry, color = STONE) => tint(geometry, color, 0.07);
  const lathe = (points: [number, number][]) =>
    new THREE.LatheGeometry(
      points.map(([x, y]) => new THREE.Vector2(x, y)),
      20,
    );
  return [
    box('#8b8f94', [0.24, 0.03, 0.2], 0, 0, 0),
    stone(lathe([[0.085, 0.03], [0.1, 0.07], [0.102, 0.14], [0.088, 0.21], [0.07, 0.235], [0, 0.24]])),
    // Head under the brimmed hat
    stone(lathe([[0.05, 0.215], [0.078, 0.25], [0.082, 0.31], [0.074, 0.36], [0, 0.365]])),
    stone(lathe([[0, 0.35], [0.1, 0.352], [0.104, 0.366], [0.078, 0.38], [0.07, 0.42], [0.045, 0.45], [0, 0.458]]), DARK),
    ...[-1, 1].flatMap((side) => [
      ball(DARK, 0.022, side * 0.031, 0.318, 0.071),
      ball('#8f949a', 0.015, side * 0.031, 0.319, 0.083),
      ball(STONE, 0.02, side * 0.083, 0.3, 0, 1.6),
      rod(STONE, [side * 0.098, 0.19, 0.01], [side * 0.1, 0.12 + side * 0.02, 0.055], 0.02),
      rod('#8f949a', [side * 0.1, 0.12 + side * 0.02, 0.055], [side * 0.022, 0.13 + side * 0.03, 0.098], 0.018),
    ]),
    rod('#8f949a', [0, 0.322, 0.078], [0, 0.284, 0.09], 0.014),
    ball('#8f949a', 0.019, 0, 0.283, 0.087, 0.8),
    box(DARK, [0.046, 0.008, 0.012], 0, 0.25, 0.073),
  ];
}

/** Black basalt shore of Aewol with a cafe, tangerines and a dol hareubang. */
function createAewol(): ModelGeometry {
  const BASALT = ['#3c4046', '#4b5057', '#32353b'];
  /** The sea lies about 2.4 units below the land at the scale of this model. */
  const HEADLAND_FOOT = -3.2;
  const random = seededRandom(27);
  const shore = Array.from({ length: 24 }, (_, i) => {
    const angle = 1.5 + (i / 23) * 2.1;
    const reach = 0.47 + random() * 0.06;
    return rock(BASALT[i % 3], 0.045 + random() * 0.035, Math.cos(angle) * reach, 0.02, -Math.sin(angle) * reach, random() * 3);
  });
  const fieldWall = Array.from({ length: 17 }, (_, i) => rock(BASALT[i % 3], 0.024, 0.04 + i * 0.028, 0.014, 0.44 - (i / 16) ** 2 * 0.2, i));
  return {
    solid: buildModel([
      ...crag([[0.78, HEADLAND_FOOT, BASALT[0]], [0.7, HEADLAND_FOOT * 0.8, BASALT[0]], [0.62, -0.7, BASALT[1]], [0.525, -0.045, BASALT[1]], [0.001, -0.02, BASALT[1]]], 0, 0, 23, 0.05),
      disc('#aedb86', 0.55, 0.52, 0, 0.018, 0),
      disc('#5a5e64', 0.2, 0.13, -0.26, 0.023, -0.24),
      ...shore,
      ...crag([[0.075, -0.02, BASALT[0]], [0.055, 0.09, BASALT[1]], [0.03, 0.15, BASALT[0]], [0.001, 0.17, BASALT[1]]], -0.42, -0.24, 31),
      ...crag([[0.055, -0.02, BASALT[0]], [0.036, 0.07, BASALT[2]], [0.001, 0.11, BASALT[1]]], -0.3, -0.36, 37),
      ...fieldWall,
      ...place(dolHareubang(), -0.24, 0.004, 0.17, 0.12, 1.1),
      // Seaside cafe with a roof terrace
      clay('#f8f4ec', [0.38, 0.13, 0.22], 0.17, 0.004, -0.2),
      clay('#ffffff', [0.42, 0.02, 0.26], 0.17, 0.13, -0.2),
      clay('#f8f4ec', [0.18, 0.1, 0.16], 0.26, 0.145, -0.22),
      box('#ff9a4a', [0.21, 0.014, 0.19], 0.26, 0.243, -0.22),
      box('#d2a673', [0.34, 0.014, 0.12], 0.17, 0.004, -0.03),
      ...[0.02, 0.33].map((x) => rod('#ffffff', [x, 0.15, -0.08], [x, 0.185, -0.08], 0.004)),
      box('#ffffff', [0.16, 0.006, 0.006], 0.08, 0.18, -0.08),
      ...beachUmbrella('#ff9a4a', 0.06, -0.02),
      ...beachUmbrella('#7fd0d8', 0.26, -0.01),
      ...tangerineTree(0.16, 0.3, 0.7),
      ...tangerineTree(0.42, 0.1, 0.66),
      ...tangerineTree(0.02, 0.36, 0.55),
      ...tangerineTree(0.32, 0.24, 0.6),
      ...palmTree(-0.06, -0.38, 0.75),
      ...palmTree(0.44, -0.12, 0.7),
      // Canola flowers around the statue
      ...Array.from({ length: 14 }, (_, i) =>
        ball(i % 3 ? '#ffd93b' : '#ffe97a', 0.016, -0.24 + Math.cos(i * 0.45) * 0.19, 0.012, 0.17 + Math.sin(i * 0.45) * 0.17),
      ),
    ]),
    glass: box('#ffffff', [0.33, 0.075, 0.012], 0.17, 0.03, -0.088),
    lamps: buildModel([
      box(WINDOW, [0.12, 0.05, 0.008], 0.26, 0.165, -0.138),
      box(WINDOW, [0.008, 0.06, 0.12], -0.022, 0.04, -0.2),
      ...[-0.02, 0.08, 0.18, 0.28].map((x) => ball('#ffd98a', 0.011, x + 0.03, 0.118, -0.06)),
    ]),
    water: disc('#ffffff', 0.12, 0.07, -0.25, 0.029, -0.23),
  };
}

const CRUISE_BOAT: ModelGeometry = {
  solid: buildModel([
    clay('#ffcf3f', [0.17, 0.03, 0.06], 0, 0, 0),
    box('#ffffff', [0.15, 0.008, 0.05], 0, 0.028, 0),
    ...[-0.05, 0.05].flatMap((x) => [-0.02, 0.02].map((z) => box('#ffffff', [0.005, 0.03, 0.005], x, 0.03, z))),
    box('#e23d34', [0.13, 0.008, 0.055], 0, 0.058, 0),
    ...[-0.05, -0.025, 0, 0.025, 0.05].map((x, i) => ball(['#4f8fe0', '#ff8fa8', '#59b37a', '#f2a03d', '#7a6fd0'][i], 0.009, x, 0.043, 0.004)),
  ]),
  lamps: buildModel([-0.055, -0.02, 0.02, 0.055].map((x) => ball('#fff0b0', 0.0065, x, 0.056, 0.03))),
};

/** Dotonbori: neon facades above the canal, with Ebisu Bridge in red. */
function createDotonbori(): ModelGeometry {
  const FRONT = -0.13;
  const CANAL = 0.08;
  const solid: Part[] = [
    clay('#c9c4ba', [1.06, 0.02, 0.92], 0, 0, 0),
    box('#e2d9c8', [1.04, 0.05, 0.1], 0, 0.004, CANAL - 0.17),
    box('#e2d9c8', [1.04, 0.05, 0.1], 0, 0.004, CANAL + 0.17),
    ...place(archedBridge(), 0.22, 0.034, CANAL, Math.PI / 2, 0.74),
    // South bank: low stalls that leave the view open
    ...[-0.38, -0.2, 0.02, 0.4].flatMap((x, i) => [
      clay(['#fff1d6', '#a86a3d', '#f7f3ec', '#ffd9a0'][i], [0.14, 0.075, 0.1], x, 0.02, 0.37),
      ...pitchedRoof({ slab: ['#e23d34', '#3f7fc4', '#e2513f', '#59b37a'][i], gable: '#fff3df' }, [0.12, 0.035, 0.15], 0.014, x, 0.093, 0.37, Math.PI / 2),
    ]),
    ball('#e8553d', 0.036, -0.2, 0.165, 0.37, 0.9),
    ...[-0.03, 0, 0.03].map((dx) => ball('#e8553d', 0.012, -0.2 + dx, 0.138, 0.39)),
  ];
  const lamps: Part[] = [];
  const reflections: Part[] = [];

  const towers: { x: number; width: number; height: number; color: string; neon: string }[] = [
    { x: -0.42, width: 0.18, height: 0.42, color: '#5b6680', neon: '#ffb52e' },
    { x: -0.2, width: 0.24, height: 0.62, color: '#e7ebf0', neon: '#2f8bff' },
    { x: 0.02, width: 0.18, height: 0.46, color: '#7d5a78', neon: '#ff3d5a' },
    { x: 0.23, width: 0.22, height: 0.54, color: '#f2e2c4', neon: '#ff5a2e' },
    { x: 0.43, width: 0.16, height: 0.4, color: '#4f7d8f', neon: '#ffd23f' },
  ];
  towers.forEach(({ x, width, height, color, neon }, i) => {
    const z = FRONT - 0.11 - (i % 2) * 0.015;
    solid.push(clay(color, [width, height, 0.22], x, 0.02, z), box('#d9dde2', [width * 0.7, 0.03, 0.12], x, height + 0.015, z));
    lamps.push(
      box(WINDOW, [width * 0.8, 0.045, 0.008], x, 0.065, z + 0.112),
      box(neon, [width * 0.84, 0.012, 0.012], x, 0.122, z + 0.112),
      box(neon, [width * 0.94, 0.012, 0.012], x, height, z + 0.112),
    );
    for (const side of [-1, 1]) {
      for (let y = 0.18; y < height - 0.06; y += 0.09) lamps.push(box(WINDOW, [0.008, 0.035, 0.12], x + (side * width) / 2, y, z));
    }
    reflections.push(...[-0.05, 0.02, 0.06].map((dx, j) => box(neon, [0.018, 0.002, 0.09 + j * 0.03], x + dx, 0.0365, CANAL - 0.045)));
  });

  // The runner crossing the finish line
  const [runnerX, runnerZ] = [-0.2, FRONT + 0.004];
  lamps.push(
    box('#2f8bff', [0.21, 0.4, 0.01], runnerX, 0.16, runnerZ),
    box('#7fd0ff', [0.21, 0.09, 0.012], runnerX, 0.42, runnerZ),
    box('#ff5a3c', [0.21, 0.07, 0.012], runnerX, 0.16, runnerZ),
    ...[-0.075, -0.045, -0.015, 0.015, 0.045, 0.075].map((dx) => box('#ffffff', [0.006, 0.07, 0.014], runnerX + dx * 1.2, 0.16, runnerZ)),
    ball('#ffd9b0', 0.024, runnerX, 0.43, runnerZ + 0.012),
    box('#ffffff', [0.058, 0.085, 0.014], runnerX, 0.325, runnerZ + 0.006),
    box('#ff4a3a', [0.058, 0.014, 0.016], runnerX, 0.36, runnerZ + 0.007),
    ...[-1, 1].map((side) => rod('#ffd9b0', [runnerX + side * 0.028, 0.4, runnerZ + 0.012], [runnerX + side * 0.078, 0.49, runnerZ + 0.012], 0.0095)),
    rod('#ffd9b0', [runnerX - 0.014, 0.33, runnerZ + 0.012], [runnerX - 0.024, 0.235, runnerZ + 0.012], 0.012),
    rod('#ffd9b0', [runnerX + 0.016, 0.33, runnerZ + 0.012], [runnerX + 0.05, 0.285, runnerZ + 0.012], 0.012),
    rod('#ffd9b0', [runnerX + 0.05, 0.285, runnerZ + 0.012], [runnerX + 0.02, 0.255, runnerZ + 0.012], 0.01),
  );
  // Billboards of the neighbours: a crab, a bowl of ramen and color bars
  const crabZ = FRONT - 0.002;
  lamps.push(
    box('#fff0c9', [0.18, 0.17, 0.008], 0.23, 0.3, crabZ),
    ...[-1, 1].flatMap((side) => [
      ...[0, 1, 2].map((leg) => rod('#ff4a2e', [0.23 + side * 0.03, 0.375 - leg * 0.012, crabZ + 0.014], [0.23 + side * 0.082, 0.392 - leg * 0.034, crabZ + 0.014], 0.006)),
      rod('#ff4a2e', [0.23 + side * 0.026, 0.4, crabZ + 0.014], [0.23 + side * 0.06, 0.442, crabZ + 0.014], 0.008),
      ball('#ff4a2e', 0.015, 0.23 + side * 0.062, 0.45, crabZ + 0.014),
      ball('#ffffff', 0.0065, 0.23 + side * 0.012, 0.402, crabZ + 0.034),
    ]),
    ball('#ff4a2e', 0.04, 0.23, 0.375, crabZ + 0.008, 0.72),
    box('#ff3d5a', [0.14, 0.2, 0.01], 0.02, 0.2, FRONT + 0.004),
    ...[0, 1, 2, 3].map((i) => box(['#ffe14a', '#ffffff', '#5fe0d0', '#ffe14a'][i], [0.1, 0.026, 0.014], 0.02, 0.222 + i * 0.042, FRONT + 0.004)),
    ...[0, 1, 2].map((i) => box(['#ffb52e', '#ff5a8a', '#58c8ff'][i], [0.13, 0.055, 0.01], -0.42, 0.18 + i * 0.065, FRONT + 0.004)),
    box('#ffd23f', [0.11, 0.17, 0.01], 0.43, 0.18, FRONT + 0.004),
    box('#ff3d5a', [0.06, 0.06, 0.014], 0.43, 0.235, FRONT + 0.004),
    // Lanterns along both quays
    ...Array.from({ length: 11 }, (_, i) => ball(LANTERN, 0.011, -0.48 + i * 0.096, 0.082, CANAL - 0.126, 1.25)),
    ...[-0.38, -0.2, 0.02, 0.4].flatMap((x) => [ball(LANTERN, 0.013, x - 0.06, 0.078, 0.43, 1.25), ball(LANTERN, 0.013, x + 0.06, 0.078, 0.43, 1.25), box('#ffd27a', [0.08, 0.036, 0.008], x, 0.035, 0.42)]),
  );
  return {
    solid: buildModel(solid),
    lamps: buildModel(lamps),
    water: box('#ffffff', [1.04, 0.015, 0.25], 0, 0.02, CANAL),
    reflections: buildModel(reflections),
  };
}

const USJ_GLOBE: { center: Vec3; radius: number } = { center: [0, 0.35, 0.12], radius: 0.19 };

/** Blue globe with golden continents and the ring of letters around its equator. */
function createUniversalGlobe(): ModelGeometry {
  const { radius } = USJ_GLOBE;
  /** Rough continents as ellipses, in degrees. */
  const CONTINENTS: [lng: number, lat: number, halfLng: number, halfLat: number][] = [
    [-102, 50, 34, 20],
    [-92, 24, 14, 12],
    [-60, -12, 18, 22],
    [-67, -38, 9, 16],
    [-42, 72, 16, 9],
    [8, 16, 23, 17],
    [24, -14, 15, 21],
    [16, 50, 22, 12],
    [88, 52, 54, 20],
    [80, 22, 11, 13],
    [108, 22, 16, 16],
    [138, 37, 5, 7],
    [134, -25, 20, 12],
  ];
  const sphere = new THREE.IcosahedronGeometry(radius, 11);
  const position = sphere.getAttribute('position');
  const land: number[] = [];
  for (let i = 0; i < position.count; i += 3) {
    const [x, y, z] = [0, 1, 2].map((axis) => {
      const component = (vertex: number) => position.array[(i + vertex) * 3 + axis];
      return component(0) + component(1) + component(2);
    });
    const lng = THREE.MathUtils.radToDeg(Math.atan2(x, z));
    const lat = THREE.MathUtils.radToDeg(Math.asin(y / Math.hypot(x, y, z)));
    const isLand = CONTINENTS.some(([cLng, cLat, halfLng, halfLat]) => ((lng - cLng) / halfLng) ** 2 + ((lat - cLat) / halfLat) ** 2 < 1);
    if (!isLand) continue;
    for (let j = i * 3; j < (i + 3) * 3; j++) land.push(position.array[j] * 1.03);
  }
  const continents = new THREE.BufferGeometry();
  continents.setAttribute('position', new THREE.Float32BufferAttribute(land, 3));
  // On a sphere the normal points along the position.
  continents.setAttribute('normal', new THREE.Float32BufferAttribute(land.map((value) => value / (radius * 1.03)), 3));

  const ringRadius = radius * 1.3;
  const letters = lettering('UNIVERSAL UNIVERSAL ').map((row) => `${row} `);
  const pixel = (ringRadius * Math.PI * 2) / letters[0].length;
  return {
    solid: buildModel([
      tint(continents, '#f7c545'),
      ...[-0.066, 0.056].map((y) =>
        tint(new THREE.TorusGeometry(ringRadius, 0.005, 6, 48).rotateX(Math.PI / 2).translate(0, y, 0), '#e8b23a'),
      ),
    ]),
    glow: tint(sphere, '#1f5fd0'),
    lamps: buildModel(pixelArt('#ffd75e', letters, pixel, 0.012, ringRadius).map((part) => part.translate(0, pixel * -2.5, 0))),
  };
}

const UNIVERSAL_GLOBE = createUniversalGlobe();

/** Entrance arch of Universal Studios Japan behind the fountain of the globe. */
function createStudios(): ModelGeometry {
  const arch = new THREE.Shape();
  arch.moveTo(-0.44, 0);
  arch.lineTo(-0.44, 0.4);
  arch.lineTo(-0.27, 0.4);
  arch.lineTo(-0.27, 0.48);
  arch.quadraticCurveTo(0, 0.62, 0.27, 0.48);
  arch.lineTo(0.27, 0.4);
  arch.lineTo(0.44, 0.4);
  arch.lineTo(0.44, 0);
  arch.lineTo(0.2, 0);
  arch.lineTo(0.2, 0.17);
  arch.absarc(0, 0.17, 0.2, 0, Math.PI, false);
  arch.lineTo(-0.2, 0);
  const gate = new THREE.ExtrudeGeometry(arch, { depth: 0.12, bevelEnabled: false, curveSegments: 18 });
  gate.translate(0, 0, -0.42);
  const [x, , z] = USJ_GLOBE.center;
  return {
    solid: buildModel([
      disc('#ead9c0', 0.58, 0.54, 0, 0.004, 0),
      disc('#f6eada', 0.4, 0.36, x, 0.01, z),
      tint(gate, '#f9e3c0'),
      box('#e98a62', [0.92, 0.026, 0.15], 0, 0.385, -0.36),
      box('#c8694a', [0.15, 0.05, 0.15], -0.365, 0, -0.36),
      box('#c8694a', [0.15, 0.05, 0.15], 0.365, 0, -0.36),
      ...[-0.365, 0.365].flatMap((side) => [
        curvedRoof('#d9714e', { base: [0.23, 0.2], top: [0.03, 0.03], height: 0.12, lift: 0 }, side, 0.41, -0.36),
        rod('#f7c545', [side, 0.52, -0.36], [side, 0.6, -0.36], 0.005),
        box(side < 0 ? '#2f7fe0' : '#e2513f', [0.06, 0.035, 0.004], side + 0.032, 0.562, -0.36),
      ]),
      // Fountain basin and pedestal
      cylinder('#d9c9b3', [0.27, 0.285, 0.045], x, 0, z, 32),
      cylinder('#c4b39b', [0.05, 0.1, 0.12], x, 0.03, z, 18),
      cylinder('#e8b23a', [0.075, 0.045, 0.03], x, 0.13, z, 18),
      ...palmTree(-0.48, 0.0, 1.05),
      ...palmTree(0.45, 0.02, 1.1),
      ...palmTree(-0.42, 0.28, 0.8),
      ...palmTree(0.4, 0.32, 0.85),
      ...Array.from({ length: 10 }, (_, i) => ball(['#ff7f9c', '#ffd04f', '#7cc96b'][i % 3], 0.022, Math.sin(i - 4.5) * 0.02 - 0.4 + i * 0.09, 0.014, 0.44 - Math.abs(i - 4.5) * 0.03, 0.8)),
    ]),
    water: cylinder('#ffffff', [0.25, 0.25, 0.006], x, 0.043, z, 32),
    lamps: buildModel([
      ...place(pixelArt('#ffca45', lettering('UNIVERSAL'), 0.0138, 0.014), 0, 0.43, -0.296),
      ...[-0.365, 0.365].map((side) => box(WINDOW, [0.06, 0.11, 0.008], side, 0.16, -0.298)),
      ...Array.from({ length: 11 }, (_, i) => {
        const angle = (i / 10) * Math.PI;
        return ball('#fff0b8', 0.011, Math.cos(angle) * 0.218, 0.17 + Math.sin(angle) * 0.218, -0.298);
      }),
      ...Array.from({ length: 12 }, (_, i) => ball('#9fe6ff', 0.009, x + Math.cos(i * 0.5236) * 0.235, 0.052, z + Math.sin(i * 0.5236) * 0.235)),
    ]),
  };
}

/** Bamboo grove of Arashiyama beside the Katsura River and Togetsukyo Bridge. */
function createArashiyama(): ModelGeometry {
  const random = seededRandom(58);
  const GREENS = ['#4fae5c', '#62bd62', '#3f9a58', '#7ccb6b'];
  const river = (t: number): [number, number] => [0.24 + Math.sin(t * 3.4 + 0.4) * 0.07, -0.5 + t * 1.0];
  const solid: Part[] = [
    disc('#a6d886', 0.6, 0.55, 0, 0.004, 0),
    prism('#d9cda9', ribbon(river, 0.185), 0.008),
    prism('#e9dcba', ribbon((t) => [-0.26 + Math.sin(t * 4) * 0.045, -0.44 + t * 0.92], 0.035), 0.012),
  ];
  const lamps: Part[] = [];

  let planted = 0;
  while (planted < 62) {
    const x = -0.54 + random() * 0.54;
    const z = -0.46 + random() * 0.72;
    const path = -0.26 + Math.sin(((z + 0.44) / 0.92) * 4) * 0.045;
    const inside = (x / 0.57) ** 2 + (z / 0.5) ** 2 < 1;
    if (!inside || Math.abs(x - path) < 0.052) continue;
    const height = 0.46 + random() * 0.24 - Math.max(0, z) * 0.35;
    const lean: Vec3 = [x + (path - x) * 0.14, height, z + (random() - 0.5) * 0.05];
    const color = GREENS[planted % GREENS.length];
    solid.push(rod(color, [x, 0, z], lean, 0.0075));
    for (const joint of [0.3, 0.55]) {
      solid.push(cylinder('#b5e08c', [0.0092, 0.0092, 0.007], x + (lean[0] - x) * joint, height * joint, z + (lean[2] - z) * joint, 6));
    }
    // Feathery crown
    const crown = GREENS[(planted + 1) % 4];
    const spread = 0.034 + random() * 0.01;
    solid.push(
      cylinder(crown, [0.012, spread, 0.1], lean[0], height - 0.12, lean[2], 5, planted),
      cylinder(GREENS[(planted + 2) % 4], [0.006, spread * 0.82, 0.1], lean[0], height - 0.055, lean[2], 5, planted + 0.7),
      cylinder(crown, [0, spread * 0.55, 0.1], lean[0], height + 0.015, lean[2], 5, planted + 1.4),
    );
    planted++;
  }
  for (let i = 0; i < 9; i++) {
    const t = 0.3 + i * 0.075;
    const [x, z] = [-0.26 + Math.sin(t * 4) * 0.045, -0.44 + t * 0.92];
    if (i % 3 === 0) lamps.push(box('#ffd98a', [0.022, 0.034, 0.022], x + 0.05, 0.004, z));
    else solid.push(rod('#c4a46a', [x + 0.048, 0, z], [x + 0.048, 0.045, z], 0.005));
  }

  // Togetsukyo: a long, low bow on many timber piers
  const SPANS = 14;
  const at = (i: number): [number, number] => {
    const t = i / SPANS;
    return [-0.06 + t * 0.62, 0.07 + Math.sin(t * Math.PI) * 0.035];
  };
  const BRIDGE_Z = 0.22;
  for (let i = 0; i < SPANS; i++) {
    const [x0, y0] = at(i);
    const [x1, y1] = at(i + 1);
    const deck = new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0) + 0.004, 0.016, 0.12);
    deck.rotateZ(Math.atan2(y1 - y0, x1 - x0));
    solid.push(tint(deck.translate((x0 + x1) / 2, (y0 + y1) / 2, BRIDGE_Z), i % 2 ? '#c08a58' : '#cf9a66'));
    for (const side of [-0.056, 0.056]) {
      solid.push(
        rod('#8a5a38', [x0, y0 + 0.042, BRIDGE_Z + side], [x1, y1 + 0.042, BRIDGE_Z + side], 0.005),
        rod('#8a5a38', [x0, y0, BRIDGE_Z + side], [x0, y0 + 0.05, BRIDGE_Z + side], 0.005),
      );
      if (i % 2 === 1) solid.push(cylinder('#75492e', [0.008, 0.01, y0], x0, 0, BRIDGE_Z + side * 0.8, 6));
    }
    if (i % 2 === 1) solid.push(box('#75492e', [0.014, 0.012, 0.13], x0, y0 - 0.02, BRIDGE_Z));
  }
  solid.push(
    box('#cbbd9b', [0.08, 0.066, 0.13], -0.08, 0, BRIDGE_Z),
    box('#cbbd9b', [0.07, 0.066, 0.13], 0.55, 0, BRIDGE_Z),
    ...mapleTree(0.5, -0.16, 0.75),
    ...mapleTree(0.48, 0.02, 0.6),
    ...sakuraTree(0.03, 0.42, 0.6),
    ...sakuraTree(0.44, 0.38, 0.55),
    ...mapleTree(0.4, -0.36, 0.7),
    // Riverboat
    clay('#9c6640', [0.05, 0.018, 0.15], 0.25, 0.012, -0.08, 0.25),
    box('#e9c79a', [0.045, 0.01, 0.07], 0.25, 0.05, -0.08, 0.25),
  );
  lamps.push(...[1, 5, 9, 13].map((i) => ball('#ffd98a', 0.011, at(i)[0], at(i)[1] + 0.06, BRIDGE_Z + 0.056)));
  return {
    solid: buildModel(solid),
    lamps: buildModel(lamps),
    water: prism('#ffffff', ribbon(river, 0.16), 0.014),
  };
}

/** Great Buddha Hall of Todai-ji with the deer of Nara Park. */
function createTodaiji(): ModelGeometry {
  const WOOD = '#5f4030';
  const PLASTER = '#fdf8ec';
  const TILE = '#5d636e';
  const GOLD = '#ffcb3d';
  const Z = -0.16;
  const lanterns = [stoneLantern(-0.13, 0.22), stoneLantern(0.13, 0.22)];

  /** Plaster wall in a grid of dark posts. */
  const storey = (width: number, depth: number, y: number, height: number, bays: number): Part[] => [
    box(PLASTER, [width, height, depth], 0, y, Z),
    ...Array.from({ length: bays + 1 }, (_, i) => (i / bays - 0.5) * width).flatMap((x) =>
      [1, -1].map((side) => box(WOOD, [0.018, height, 0.014], x, y, Z + (side * depth) / 2)),
    ),
    ...[-0.5, -0.17, 0.17, 0.5].flatMap((t) => [1, -1].map((side) => box(WOOD, [0.014, height, 0.018], (side * width) / 2, y, Z + t * depth))),
    ...[0, 0.55, 0.92].map((t) => box(WOOD, [width + 0.012, 0.013, depth + 0.012], 0, y + t * height, Z)),
  ];

  return {
    solid: buildModel([
      disc('#9fd67c', 0.62, 0.56, 0, 0.004, 0),
      box('#eadfc6', [0.15, 0.012, 0.6], 0, 0, 0.24),
      clay('#d3cfc3', [0.84, 0.045, 0.46], 0, 0, Z),
      box('#c1bcae', [0.2, 0.03, 0.07], 0, 0, Z + 0.25),
      ...storey(0.68, 0.32, 0.045, 0.16, 7),
      curvedRoof(TILE, { base: [0.92, 0.56], top: [0.54, 0.24], height: 0.11, lift: 0.045 }, 0, 0.2, Z),
      ...storey(0.5, 0.22, 0.285, 0.1, 5),
      curvedRoof(TILE, { base: [0.76, 0.46], top: [0.46, 0.034], height: 0.2, lift: 0.055 }, 0, 0.38, Z),
      box('#454b56', [0.48, 0.028, 0.036], 0, 0.572, Z),
      // Golden shibi at both ends of the ridge
      ...[1, -1].flatMap((side) => [
        box(GOLD, [0.034, 0.05, 0.034], side * 0.235, 0.585, Z),
        rod(GOLD, [side * 0.24, 0.625, Z], [side * 0.218, 0.675, Z], 0.013),
        rod('#ffe08a', [side * 0.218, 0.675, Z], [side * 0.196, 0.69, Z], 0.009),
      ]),
      // Curved gable above the entrance
      ...pitchedRoof({ slab: TILE, gable: PLASTER }, [0.24, 0.055, 0.1], 0.02, 0, 0.235, Z + 0.24),
      box(WOOD, [0.12, 0.11, 0.012], 0, 0.045, Z + 0.162),
      ...lanterns.flatMap(({ solid }) => solid),
      // Octagonal bronze lantern
      cylinder('#6f8f7f', [0.02, 0.026, 0.07], 0, 0, 0.16, 8),
      cylinder('#7fa08f', [0.004, 0.044, 0.03], 0, 0.115, 0.16, 8),
      ...place(deer(), -0.32, 0.004, 0.3, 0.5, 0.95),
      ...place(deer(), 0.3, 0.004, 0.33, -0.7, 0.88),
      ...place(deer(), 0.44, 0.004, 0.18, 2.4, 0.72),
      ...sakuraTree(-0.5, 0.12, 0.75),
      ...sakuraTree(0.55, 0, 0.7),
      ...pineTree(-0.52, -0.14, 0.75),
      ...pineTree(0.5, -0.3, 0.8),
      ...mapleTree(-0.46, -0.36, 0.7),
      ball('#74c266', 0.035, -0.18, 0.018, 0.42, 0.7),
      ball('#5fae57', 0.03, 0.16, 0.016, 0.46, 0.7),
    ]),
    lamps: buildModel([
      ...lanterns.map(({ lamp }) => lamp),
      cylinder('#ffcf70', [0.03, 0.03, 0.045], 0, 0.07, 0.16, 8),
      ...[-0.29, -0.194, 0.194, 0.29].map((x) => box(WINDOW, [0.062, 0.06, 0.008], x, 0.062, Z + 0.162)),
      box('#ffd27a', [0.05, 0.085, 0.008], 0, 0.045, Z + 0.17),
      ...[-0.2, -0.1, 0, 0.1, 0.2].map((x) => box(WINDOW, [0.062, 0.032, 0.008], x, 0.3, Z + 0.112)),
    ]),
  };
}

/** Kaminarimon with its giant lantern, and the first stalls of Nakamise behind it. */
function createKaminarimon(): ModelGeometry {
  const RED = '#d8392b';
  const TILE = '#56606b';
  const GOLD = '#f5c542';
  const LANTERN_Y = 0.13;
  const LANTERN_RADIUS = 0.108;
  const barrel = new THREE.LatheGeometry(
    [
      [0.07, 0],
      [0.095, 0.02],
      [LANTERN_RADIUS, 0.07],
      [LANTERN_RADIUS, 0.17],
      [0.095, 0.22],
      [0.07, 0.24],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    24,
  );
  const stalls = [-1, 1].flatMap((side) =>
    [-0.24, -0.4].flatMap((z, i) => [
      clay(i ? '#fff1d6' : '#f7e0c2', [0.18, 0.1, 0.14], side * 0.23, 0, z),
      ...pitchedRoof({ slab: i ? '#3f8f7a' : '#4a6f9a', gable: '#fff3df' }, [0.18, 0.05, 0.14], 0.018, side * 0.23, 0.1, z),
    ]),
  );
  return {
    solid: buildModel([
      disc('#d9d2c4', 0.5, 0.5, 0, 0.004, 0),
      box('#efe6d3', [0.2, 0.012, 0.98], 0, 0, 0),
      clay('#bfc1bf', [0.88, 0.03, 0.3], 0, 0, 0),
      // Side bays with the gods of wind and thunder
      ...[-1, 1].flatMap((side) => [
        box('#a72a22', [0.18, 0.26, 0.2], side * 0.29, 0.03, 0),
        box('#3a2a26', [0.13, 0.17, 0.012], side * 0.29, 0.06, 0.1),
        ball(side < 0 ? '#58b08c' : '#f0f0ea', 0.036, side * 0.29, 0.12, 0.102, 1.3),
        ball(side < 0 ? '#58b08c' : '#f0f0ea', 0.024, side * 0.29, 0.182, 0.106),
        box(GOLD, [0.15, 0.01, 0.014], side * 0.29, 0.235, 0.103),
        ...[0.19, 0.39].flatMap((x) => [0.115, -0.115].map((z) => cylinder(RED, [0.022, 0.024, 0.29], side * x, 0.03, z, 14))),
        ...[0.19, 0.39].map((x) => cylinder('#2f3036', [0.027, 0.028, 0.026], side * x, 0.03, 0.115, 14)),
      ]),
      // Beams, brackets and the gold name plate
      box(RED, [0.86, 0.036, 0.27], 0, 0.32, 0),
      box('#fdf3df', [0.8, 0.045, 0.23], 0, 0.356, 0),
      ...[-0.36, -0.24, -0.12, 0, 0.12, 0.24, 0.36].map((x) => box('#3f9a83', [0.05, 0.03, 0.03], x, 0.362, 0.122)),
      box(RED, [0.9, 0.016, 0.31], 0, 0.398, 0),
      box(GOLD, [0.13, 0.07, 0.012], 0, 0.355, 0.142),
      box('#2c4a3c', [0.108, 0.05, 0.014], 0, 0.365, 0.144),
      curvedRoof(TILE, { base: [1.04, 0.5], top: [0.66, 0.036], height: 0.2, lift: 0.06 }, 0, 0.414, 0),
      box('#434b55', [0.7, 0.032, 0.042], 0, 0.605, 0),
      ...[1, -1].flatMap((side) => [
        box('#434b55', [0.04, 0.06, 0.05], side * 0.35, 0.605, 0),
        ball(GOLD, 0.014, side * 0.35, 0.64, 0.024),
      ]),
      // Black and gold caps of the lantern with its lettering
      cylinder('#26262b', [0.074, 0.074, 0.024], 0, LANTERN_Y - 0.02, 0.03, 24),
      cylinder(GOLD, [0.077, 0.077, 0.008], 0, LANTERN_Y - 0.004, 0.03, 24),
      cylinder('#26262b', [0.074, 0.074, 0.022], 0, LANTERN_Y + 0.236, 0.03, 24),
      cylinder(GOLD, [0.077, 0.077, 0.008], 0, LANTERN_Y + 0.232, 0.03, 24),
      // Bamboo hoops, which keep the shape readable once the lantern glows
      ...[[0.02, 0.096], [0.052, 0.105], [0.086, 0.1085], [0.12, 0.1085], [0.154, 0.1085], [0.188, 0.105], [0.22, 0.096]].map(([y, radius]) =>
        tint(new THREE.TorusGeometry(radius, 0.0018, 5, 28).rotateX(Math.PI / 2).translate(0, LANTERN_Y + y, 0.03), '#a81f17'),
      ),
      ...place(pixelArt('#1f1c1f', KANJI_THUNDER, 0.0092, 0.006, LANTERN_RADIUS), 0, LANTERN_Y + 0.122, 0.03),
      ...place(pixelArt('#1f1c1f', KANJI_GATE, 0.0092, 0.006, LANTERN_RADIUS), 0, LANTERN_Y + 0.028, 0.03),
      ...stalls,
      ...sakuraTree(-0.42, 0.24, 0.55),
      ...sakuraTree(0.42, 0.26, 0.5),
      ...roundTree(-0.43, -0.2, 0.5),
      ...roundTree(0.43, -0.2, 0.5),
    ]),
    lamps: buildModel([
      tint(barrel.translate(0, LANTERN_Y, 0.03), '#ff3b26'),
      ...[-0.24, 0.24].flatMap((x) => [ball('#ff5436', 0.026, x, 0.275, 0.16, 1.3), ball('#ffe3a0', 0.016, x * 1.45, 0.285, 0.15, 1.3)]),
      ...[-1, 1].flatMap((side) => [-0.24, -0.4].map((z) => box(WINDOW, [0.008, 0.055, 0.1], side * 0.139, 0.02, z))),
      ...[-1, 1].flatMap((side) => [-0.17, -0.32, -0.47].map((z) => ball(LANTERN, 0.013, side * 0.128, 0.105, z, 1.25))),
    ]),
  };
}

/** Scramble crossing between Shibuya 109, the big screens and Hachiko's square. */
function createShibuya(): ModelGeometry {
  const LED = ['#ff3d7f', '#32c8ff', '#ffd23f', '#7a5cff', '#3fe08a', '#ff7a2e'];
  const solid: Part[] = [
    clay('#474d58', [1.0, 0.018, 1.0], 0, 0, 0),
    ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => clay('#cfd1cf', [0.26, 0.03, 0.26], sx * 0.37, 0, sz * 0.37))),
  ];
  const lamps: Part[] = [];

  const stripe = (x: number, z: number, ry: number, length = 0.085) => box('#ffffff', [0.024, 0.004, length], x, 0.0175, z, ry);
  for (let i = -4; i <= 4; i++) {
    const offset = i * 0.046;
    solid.push(stripe(offset, 0.285, 0), stripe(offset, -0.285, 0), stripe(0.285, offset, Math.PI / 2), stripe(-0.285, offset, Math.PI / 2));
  }
  for (let i = -5; i <= 5; i++) {
    const offset = i * 0.034;
    solid.push(stripe(offset, offset, -Math.PI / 4, 0.1));
    if (Math.abs(i) > 1) solid.push(stripe(offset, -offset, Math.PI / 4, 0.1));
  }
  for (const side of [-1, 1]) {
    for (const lane of [0.37, 0.45]) {
      solid.push(box('#ffd76a', [0.008, 0.003, 0.05], 0, 0.0175, side * lane), box('#ffd76a', [0.05, 0.003, 0.008], side * lane, 0.0175, 0));
    }
  }

  // Shibuya 109: a silver cylinder rising out of its wedge-shaped store
  const [mx, mz] = [-0.37, -0.37];
  solid.push(
    clay('#dfe3e8', [0.25, 0.28, 0.22], mx, 0.02, mz - 0.02),
    cylinder('#eef1f4', [0.092, 0.092, 0.66], mx + 0.03, 0.02, mz + 0.03, 28),
    ...[0.16, 0.26, 0.36, 0.46].map((y) => cylinder('#b9c2cc', [0.0945, 0.0945, 0.008], mx + 0.03, y, mz + 0.03, 28)),
    cylinder('#c4ccd4', [0.098, 0.098, 0.022], mx + 0.03, 0.67, mz + 0.03, 28),
    cylinder('#9aa5b1', [0.03, 0.03, 0.03], mx + 0.03, 0.69, mz + 0.03, 12),
  );
  lamps.push(
    ...place(pixelArt('#ff2f4f', lettering('109'), 0.0145, 0.01, 0.094), mx + 0.03, 0.565, mz + 0.03, 0.32),
    ...place(pixelArt('#ff8fc0', ['##################'], 0.0145, 0.008, 0.094), mx + 0.03, 0.535, mz + 0.03, 0.32),
    box('#ff5a9a', [0.15, 0.1, 0.008], mx - 0.02, 0.15, mz + 0.092),
    box('#ffd23f', [0.05, 0.06, 0.01], mx - 0.06, 0.17, mz + 0.092),
    ...place(pixelArt(WINDOW, ['################', '################', '################'], 0.0145, 0.006, 0.094), mx + 0.03, 0.04, mz + 0.03, 0.32),
  );

  // Glass towers behind walls of screens
  const screen = (x: number, y: number, z: number, columns: number, rows: number, cell: number, seed: number) => {
    const random = seededRandom(seed);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const color = LED[Math.floor(random() * LED.length)];
        lamps.push(box(color, [cell * 0.96, cell * 0.96, 0.008], x + (column - (columns - 1) / 2) * cell, y + row * cell, z));
      }
    }
  };
  solid.push(
    clay('#8fb6cc', [0.23, 0.52, 0.22], 0.375, 0.02, -0.375),
    box('#eef3f6', [0.24, 0.02, 0.23], 0.375, 0.535, -0.375),
    clay('#59657a', [0.13, 0.13, 0.13], 0.4, 0.55, -0.39),
    box('#27303f', [0.2, 0.27, 0.01], 0.375, 0.2, -0.264),
    box('#27303f', [0.01, 0.2, 0.17], 0.259, 0.26, -0.375),
  );
  screen(0.375, 0.21, -0.258, 5, 7, 0.036, 5);
  lamps.push(
    box('#32c8ff', [0.008, 0.08, 0.15], 0.253, 0.27, -0.375),
    box('#ff3d7f', [0.008, 0.08, 0.15], 0.253, 0.36, -0.375),
    box(WINDOW, [0.19, 0.08, 0.008], 0.375, 0.05, -0.263),
    box(WINDOW, [0.19, 0.03, 0.008], 0.375, 0.485, -0.263),
    ...[0.12, 0.2, 0.28, 0.36, 0.44].map((y) => box(WINDOW, [0.008, 0.035, 0.17], 0.491, y, -0.375)),
    box('#7a5cff', [0.1, 0.07, 0.008], 0.4, 0.58, -0.322),
  );
  // Corner cafe, low enough to keep the crossing in view
  solid.push(clay('#f3ede2', [0.2, 0.12, 0.18], 0.385, 0.02, 0.385), box('#3f8f6a', [0.21, 0.016, 0.19], 0.385, 0.137, 0.385));
  lamps.push(box(WINDOW, [0.15, 0.06, 0.008], 0.385, 0.04, 0.476), box(WINDOW, [0.008, 0.06, 0.13], 0.284, 0.04, 0.385), box('#3fe08a', [0.1, 0.02, 0.012], 0.385, 0.108, 0.476));
  // Hachiko on his plinth
  solid.push(
    ...place(roundTree(), -0.44, 0.028, 0.44, 0, 0.55),
    ...place(sakuraTree(), -0.3, 0.028, 0.46, 0, 0.45),
    box('#a9adb2', [0.06, 0.04, 0.05], -0.33, 0.028, 0.34),
    ball('#8a6a48', 0.022, -0.33, 0.092, 0.336, 1.25),
    ball('#8a6a48', 0.015, -0.33, 0.128, 0.346),
    ...[-0.01, 0.01].map((dx) => cylinder('#8a6a48', [0.001, 0.006, 0.014], -0.33 + dx, 0.137, 0.342, 4)),
  );

  const random = seededRandom(109);
  for (let i = 0; i < 26; i++) {
    const [x, z] = [(random() - 0.5) * 0.5, (random() - 0.5) * 0.5];
    const shirt = ['#ff7f9c', '#4f8fe0', '#ffd04f', '#59b37a', '#f7f3ec', '#8a6fd0'][i % 6];
    solid.push(cylinder(shirt, [0.006, 0.009, 0.03], x, 0.018, z, 6), ball(i % 2 ? '#3a2a22' : '#f3c9a0', 0.0085, x, 0.055, z));
  }
  const car = (color: string, x: number, z: number, ry: number): Part[] =>
    place([clay(color, [0.1, 0.026, 0.05], 0, 0.008, 0), clay('#dfeaf2', [0.055, 0.02, 0.042], -0.005, 0.032, 0), box('#26262b', [0.075, 0.012, 0.054], 0, 0.002, 0)], x, 0.018, z, ry);
  solid.push(...car('#ffc83d', 0.06, 0.41, Math.PI / 2), ...car('#ffffff', -0.41, 0.06, 0), ...car('#4f8fe0', 0.42, -0.06, 0), ...car('#e2513f', -0.06, -0.42, Math.PI / 2));
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

/** Fairy-tale castle of Tokyo Disneyland. */
function createFairyCastle(): ModelGeometry {
  const STONE = '#f7f3f2';
  const SHADE = '#e4dfe8';
  const GOLD = '#f7c545';
  const glow: Part[] = [];
  const lamps: Part[] = [];
  const turret = (x: number, z: number, base: number, height: number, radius: number, spire: number, roof = '#7fb4ea') => {
    const top = base + height;
    glow.push(
      cylinder(STONE, [radius, radius, height], x, base, z, 16),
      cylinder(SHADE, [radius * 1.22, radius, radius * 0.5], x, top - radius * 0.5, z, 16),
      cylinder(STONE, [radius * 1.22, radius * 1.22, 0.012], x, top, z, 16),
      cylinder(roof, [0.002, radius * 1.32, spire], x, top + 0.012, z, 16),
      rod(GOLD, [x, top + spire, z], [x, top + spire + 0.045, z], 0.0035),
      ball(GOLD, 0.0085, x, top + spire + 0.015, z),
    );
    lamps.push(box(WINDOW, [radius * 0.5, radius * 0.95, 0.008], x, top - radius * 2, z + radius));
  };
  glow.push(
    clay(SHADE, [0.72, 0.13, 0.4], 0, 0.01, -0.06),
    ...Array.from({ length: 15 }, (_, i) => box(STONE, [0.024, 0.022, 0.024], -0.336 + i * 0.048, 0.138, 0.128)),
    clay(STONE, [0.36, 0.27, 0.28], 0, 0.1, -0.08),
    clay(STONE, [0.26, 0.2, 0.2], 0, 0.36, -0.1),
    clay(SHADE, [0.17, 0.15, 0.15], 0, 0.54, -0.1),
    // Gatehouse
    clay(STONE, [0.2, 0.21, 0.12], 0, 0.01, 0.13),
    ...pitchedRoof({ slab: '#6fa4de', gable: STONE }, [0.17, 0.12, 0.08], 0.014, 0, 0.215, 0.135),
    ...pitchedRoof({ slab: '#6fa4de', gable: STONE }, [0.14, 0.1, 0.16], 0.014, 0, 0.55, -0.06),
    ...pitchedRoof({ slab: '#7fb4ea', gable: STONE }, [0.12, 0.09, 0.3], 0.014, 0, 0.36, -0.06, Math.PI / 2),
    ...[-0.6, -0.3, 0, 0.3, 0.6].map((angle) => box('#d9b14a', [0.008, 0.03, 0.006], Math.sin(angle) * 0.052, 0.09 + Math.cos(angle) * 0.052, 0.192)),
  );
  turret(0, -0.12, 0.62, 0.24, 0.062, 0.34, '#6fa4de');
  for (const side of [-1, 1]) {
    turret(side * 0.075, -0.03, 0.5, 0.18, 0.026, 0.15);
    turret(side * 0.13, -0.14, 0.4, 0.27, 0.036, 0.2);
    turret(side * 0.185, 0.04, 0.05, 0.39, 0.042, 0.19, '#6fa4de');
    turret(side * 0.18, -0.2, 0.05, 0.5, 0.038, 0.2);
    turret(side * 0.105, 0.17, 0.02, 0.23, 0.027, 0.13);
    turret(side * 0.345, 0.12, 0.01, 0.2, 0.044, 0.16, '#6fa4de');
    turret(side * 0.34, -0.22, 0.01, 0.23, 0.044, 0.17);
    turret(side * 0.27, -0.08, 0.05, 0.27, 0.03, 0.15);
  }
  const garden: Part[] = [
    disc('#a5dc88', 0.58, 0.54, 0, 0.004, 0),
    disc('#efe2d0', 0.47, 0.41, 0, 0.01, -0.02),
    box('#f3e6d6', [0.13, 0.026, 0.38], 0, 0, 0.35),
    ...[-0.068, 0.068].map((x) => box('#d9cbd6', [0.012, 0.045, 0.2], x, 0, 0.31)),
    ...[-1, 1].flatMap((side) => [
      ...sakuraTree(side * 0.26, 0.38, 0.55),
      ...roundTree(side * 0.47, 0.2, 0.55),
      ...roundTree(side * 0.5, -0.08, 0.6),
      ...sakuraTree(side * 0.42, -0.34, 0.7),
      ...Array.from({ length: 5 }, (_, i) => ball(['#ff7f9c', '#ffd04f', '#ffffff'][i % 3], 0.014, side * (0.1 + i * 0.012), 0.014, 0.5 - i * 0.032)),
    ]),
  ];
  lamps.push(
    box('#ffcf70', [0.078, 0.07, 0.008], 0, 0.02, 0.19),
    cylinder('#ffcf70', [0.039, 0.039, 0.008], 0, 0, 0, 18).rotateX(Math.PI / 2).translate(0, 0.09, 0.186),
    ...[-0.1, 0, 0.1].map((x) => box(WINDOW, [0.03, 0.06, 0.008], x, 0.275, 0.06)),
    ...[-0.05, 0.05].map((x) => box(WINDOW, [0.026, 0.05, 0.008], x, 0.47, 0.001)),
    cylinder('#9fd0ff', [0.022, 0.022, 0.008], 0, 0, 0, 18).rotateX(Math.PI / 2).translate(0, 0.265, 0.176),
  );
  return {
    solid: buildModel(garden),
    glow: buildModel(glow),
    lamps: buildModel(lamps),
    water: prism('#ffffff', arcBand([0.41, 0.48], [Math.PI * 1.08, Math.PI * 1.92]), 0.018),
  };
}

/** Gassho-zukuri farmhouse; the gable with its attic windows faces +z. */
function gasshoHouse(width: number, depth: number): Assembly {
  const wall = 0.1;
  const height = width * 1.12;
  const [eave, slope] = [width / 2 + 0.03, Math.hypot(width / 2, height)];
  const angle = Math.atan2(height, width / 2);
  const solid: Part[] = [
    box('#b9b5a8', [width + 0.03, 0.016, depth + 0.03], 0, 0, 0),
    box('#7d5538', [width * 0.92, wall, depth * 0.94], 0, 0.014, 0),
    box('#f4e6cb', [width * 0.93, 0.03, depth * 0.95], 0, 0.074, 0),
    ...[-0.46, -0.23, 0.23, 0.46].map((t) => box('#5f3f2a', [0.014, wall, 0.012], t * width, 0.014, depth * 0.47)),
    ...pitchedRoof({ slab: '#b89b6a', gable: '#8a6242' }, [width + 0.02, height, depth * 0.9], 0.045, 0, wall + 0.006, 0),
    // Thick thatch edges and a snow-dusted ridge
    box('#a58957', [0.05, 0.03, depth + 0.02], 0, wall + height + 0.018, 0),
    box('#fbfdff', [0.064, 0.018, depth + 0.03], 0, wall + height + 0.044, 0),
    ...[-0.32, 0, 0.32].map((t) => box('#8a6f45', [0.09, 0.012, 0.014], 0, wall + height + 0.036, t * depth)),
    ...[0.36, 0.66].map((t) => box('#5f3f2a', [width * (1 - t) * 0.94, 0.01, 0.02], 0, wall + height * t, depth * 0.455)),
  ];
  // Snow lying on the thatch
  for (const side of [1, -1]) {
    [
      [0.3, -0.24, 0.34],
      [0.52, 0.2, 0.42],
      [0.16, 0.16, 0.24],
    ].forEach(([along, z, length]) => {
      const snow = new RoundedBoxGeometry(slope * 0.24, 0.012, depth * length, 1, 0.005);
      snow.rotateZ(-side * angle);
      const reach = eave * along;
      solid.push(tint(snow.translate(side * (reach + 0.03), wall + height * (1 - along) + 0.036, z * depth), '#f6fbff'));
    });
  }
  const front = depth * 0.45 + 0.004;
  return {
    solid,
    lamps: [
      ...[-0.13, 0.13].map((t) => box(WINDOW, [width * 0.17, 0.042, 0.01], t * width, wall + height * 0.14, front)),
      box(WINDOW, [width * 0.2, 0.04, 0.01], 0, wall + height * 0.44, front),
      box(WINDOW, [width * 0.1, 0.032, 0.01], 0, wall + height * 0.72, front),
      ...[-0.33, 0.33].map((t) => box('#ffe9b8', [width * 0.16, 0.05, 0.01], t * width, 0.032, depth * 0.47 + 0.002)),
      box('#ffd27a', [width * 0.26, 0.068, 0.01], 0, 0.016, depth * 0.47 + 0.002),
    ],
  };
}

function createShirakawago(): ModelGeometry {
  const model: Assembly = { solid: [], lamps: [] };
  put(model, gasshoHouse(0.3, 0.34), -0.2, 0.004, -0.02, 0.28);
  put(model, gasshoHouse(0.26, 0.3), 0.22, 0.004, -0.2, -0.2);
  put(model, gasshoHouse(0.22, 0.25), 0.28, 0.004, 0.22, 0.12);
  const stream = (t: number): [number, number] => [-0.5 + t * 0.96, 0.36 + Math.sin(t * 4.2) * 0.075];
  model.solid.push(
    disc('#b7dc97', 0.6, 0.55, 0, 0.004, 0),
    // Rice terraces in the last snow
    clay('#d9e7a6', [0.2, 0.014, 0.13], -0.06, 0, -0.38, 0.1),
    clay('#cde29a', [0.17, 0.014, 0.12], 0.04, 0, 0.13, 0.15),
    ...[0, 1, 2, 3, 4].map((i) => box('#8cc063', [0.012, 0.014, 0.09], -0.025 + i * 0.032, 0.01, 0.13 - i * 0.004, 0.15)),
    prism('#cdbf9c', ribbon(stream, 0.048), 0.008),
    ...[
      [-0.42, 0.18, 0.08],
      [-0.02, -0.18, 0.06],
      [0.46, 0.04, 0.07],
      [-0.34, -0.34, 0.09],
      [0.1, -0.44, 0.06],
    ].map(([x, z, radius]) => ball('#ffffff', radius, x, 0.004, z, 0.26)),
    ...snowyPine(-0.46, -0.14, 0.85),
    ...snowyPine(-0.22, -0.42, 0.95),
    ...snowyPine(0.5, -0.1, 0.8),
    ...snowyPine(0.4, -0.4, 0.95),
    ...snowyPine(0.03, -0.46, 0.75),
    ...snowyPine(0.52, 0.18, 0.6),
    ...mapleTree(-0.5, 0.08, 0.5),
    // Footbridge
    box('#a8744a', [0.05, 0.014, 0.14], 0.02, 0.022, 0.355),
    ...[-0.022, 0.022].map((dx) => box('#7d5538', [0.006, 0.02, 0.14], 0.02 + dx, 0.034, 0.355)),
  );
  return {
    solid: buildModel(model.solid),
    lamps: buildModel(model.lamps),
    water: prism('#ffffff', ribbon(stream, 0.034), 0.014),
  };
}

/** Brick and stone warehouses along Otaru Canal, lit by gas lamps. */
function createOtaru(): ModelGeometry {
  const CANAL = 0.14;
  const solid: Part[] = [
    clay('#d5dcde', [1.1, 0.02, 0.88], 0, 0, 0),
    box('#a9a59b', [1.08, 0.036, 0.03], 0, 0.004, CANAL - 0.125),
    box('#a9a59b', [1.08, 0.036, 0.03], 0, 0.004, CANAL + 0.125),
    box('#cbbfae', [1.08, 0.032, 0.15], 0, 0.004, CANAL + 0.215),
  ];
  const lamps: Part[] = [];
  const reflections: Part[] = [];
  const houses: { x: number; width: number; wall: number; color: string; trim: string }[] = [
    { x: -0.41, width: 0.24, wall: 0.17, color: '#a9aba6', trim: '#8a8d8a' },
    { x: -0.14, width: 0.26, wall: 0.21, color: '#b9523f', trim: '#8f3c2e' },
    { x: 0.13, width: 0.24, wall: 0.16, color: '#bdb6a8', trim: '#968f82' },
    { x: 0.4, width: 0.26, wall: 0.2, color: '#c2604a', trim: '#96412f' },
  ];
  houses.forEach(({ x, width, wall, color, trim }, i) => {
    const front = -0.03;
    const roof = 0.095;
    solid.push(
      tint(new THREE.BoxGeometry(width, wall, 0.34, 4, 5, 5).translate(x, 0.02 + wall / 2, front - 0.17), color, 0.09),
      ...pitchedRoof({ slab: i % 2 ? '#4f5866' : '#6a5148', gable: color }, [width, roof, 0.34], 0.02, x, 0.02 + wall, front - 0.17),
      box('#ffffff', [0.05, 0.016, 0.39], x, 0.02 + wall + roof + 0.004, front - 0.17),
      ...[-0.5, 0.5].map((t) => box(trim, [0.018, wall, 0.012], x + t * (width - 0.018), 0.02, front)),
      box(trim, [width, 0.012, 0.012], x, 0.016 + wall, front),
      box('#4a3a32', [0.06, 0.085, 0.01], x, 0.02, front),
      box(trim, [0.074, 0.01, 0.014], x, 0.105, front),
    );
    lamps.push(
      ...[-0.31, 0.31].flatMap((t) => [
        box(WINDOW, [0.036, 0.05, 0.01], x + t * width, 0.055, front),
        box(WINDOW, [0.036, 0.032, 0.01], x + t * width, 0.13, front),
      ]),
      box(WINDOW, [0.04, 0.036, 0.01], x, 0.02 + wall + 0.012, front + 0.002),
      box('#ffcf70', [0.036, 0.055, 0.012], x, 0.022, front),
    );
    reflections.push(...[-0.31, 0, 0.31].map((t) => box('#ffb347', [0.028, 0.002, 0.075], x + t * width, 0.0335, CANAL - 0.07)));
    // Ivy
    if (i === 1) solid.push(...[0, 1, 2, 3, 4].map((leaf) => ball(leaf % 2 ? '#5fa35a' : '#79b866', 0.02, x + 0.1 - leaf * 0.006, 0.05 + leaf * 0.034, front + 0.002)));
  });
  for (let i = 0; i < 5; i++) {
    const [x, z] = [-0.46 + i * 0.23, CANAL + 0.165];
    solid.push(
      cylinder('#2f3a40', [0.012, 0.016, 0.02], x, 0.034, z, 8),
      cylinder('#2f3a40', [0.005, 0.007, 0.13], x, 0.04, z, 8),
      cylinder('#2f3a40', [0.012, 0.017, 0.006], x, 0.168, z, 8),
      cylinder('#2f3a40', [0.003, 0.021, 0.016], x, 0.206, z, 8),
    );
    lamps.push(cylinder('#ffc45e', [0.018, 0.012, 0.034], x, 0.172, z, 8));
    reflections.push(box('#ffb347', [0.022, 0.002, 0.09], x, 0.0335, CANAL + 0.06));
  }
  solid.push(
    // Canal barge
    clay('#5a463a', [0.2, 0.026, 0.06], -0.08, 0.024, CANAL),
    clay('#e8e2d4', [0.07, 0.03, 0.044], -0.04, 0.046, CANAL),
    box('#c2452f', [0.08, 0.008, 0.052], -0.04, 0.075, CANAL),
    ...[
      [-0.35, 0.05],
      [-0.12, 0.04],
      [0.12, 0.05],
      [0.34, 0.045],
    ].map(([x, radius]) => ball('#ffffff', radius, x, 0.03, 0.41, 0.36)),
    ...place(snowyPine(), 0.48, 0.02, 0.4, 0, 0.5),
    ...place(snowyPine(), -0.5, 0.02, -0.4, 0, 0.55),
  );
  lamps.push(ball('#ffc45e', 0.01, -0.165, 0.062, CANAL));
  return {
    solid: buildModel(solid),
    lamps: buildModel(lamps),
    water: box('#ffffff', [1.08, 0.013, 0.22], 0, 0.02, CANAL),
    reflections: buildModel(reflections),
  };
}

/** Star fort of Goryokaku with its moat, cherry trees and observation tower. */
function createGoryokaku(): ModelGeometry {
  const star = (outer: number, inner: number): [x: number, z: number][] =>
    Array.from({ length: 10 }, (_, i) => {
      const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const reach = i % 2 ? inner : outer;
      return [Math.cos(angle) * reach, Math.sin(angle) * reach];
    });
  const rampart = star(0.42, 0.24);
  const blossoms = rampart.flatMap(([x, z], i) => {
    const [nextX, nextZ] = rampart[(i + 1) % rampart.length];
    return [0.18, 0.5, 0.82].flatMap((t) => {
      const [px, pz] = [THREE.MathUtils.lerp(x, nextX, t) * 0.86, THREE.MathUtils.lerp(z, nextZ, t) * 0.86];
      return place(sakuraTree(), px, 0.05, pz, i + t, 0.27);
    });
  });
  const office = hanok(0.2, 0.1, { timber: '#6f4a35', wall: '#fbf3e6' });
  const OFFICE_SCALE = 0.72;
  const [towerX, towerZ] = [0.5, 0.2];
  return {
    solid: buildModel([
      disc('#a9d6a6', 0.64, 0.6, 0, 0.004, 0),
      prism('#d9d0b8', star(0.6, 0.38), 0.014),
      prism('#c3bba8', star(0.435, 0.25), 0.042),
      prism('#8fce7e', rampart, 0.054),
      prism('#e6dcc0', star(0.2, 0.13), 0.058),
      ...blossoms,
      ...place(office.solid, 0, 0.056, 0, 0, OFFICE_SCALE),
      // Bridge over the moat
      box('#b98252', [0.05, 0.012, 0.2], 0, 0.044, 0.33),
      ...[-0.024, 0.024].map((x) => box('#8a5a38', [0.005, 0.02, 0.2], x, 0.054, 0.33)),
      // Observation tower
      cylinder('#dfe5e9', [0.1, 0.11, 0.05], towerX, 0, towerZ, 5),
      cylinder('#ffffff', [0.034, 0.046, 0.62], towerX, 0.04, towerZ, 5),
      cylinder('#eef2f5', [0.088, 0.046, 0.05], towerX, 0.64, towerZ, 5),
      cylinder('#ffffff', [0.094, 0.094, 0.014], towerX, 0.69, towerZ, 5),
      cylinder('#ffffff', [0.08, 0.094, 0.022], towerX, 0.752, towerZ, 5),
      cylinder('#c9d3da', [0.03, 0.05, 0.03], towerX, 0.774, towerZ, 5),
      rod('#e8553d', [towerX, 0.8, towerZ], [towerX, 0.93, towerZ], 0.0055),
      ...sakuraTree(-0.42, 0.32, 0.55),
      ...sakuraTree(0.3, 0.46, 0.5),
      ...sakuraTree(-0.34, -0.42, 0.55),
      ...pineTree(0.4, -0.4, 0.5),
      ...pineTree(-0.56, 0.12, 0.45),
    ]),
    lamps: buildModel([
      ...place(office.lamps, 0, 0.056, 0, 0, OFFICE_SCALE),
      cylinder('#ffeeb8', [0.089, 0.089, 0.048], towerX, 0.704, towerZ, 5),
      box(WINDOW, [0.05, 0.026, 0.008], towerX, 0.012, towerZ + 0.092),
      ...star(0.6, 0.38).map(([x, z]) => ball('#ffd98a', 0.012, x * 0.98, 0.026, z * 0.98)),
    ]),
    water: prism('#ffffff', star(0.565, 0.35), 0.022),
  };
}

/** Sakurajima on its island: ravines of dark ash above green foothills. */
function createSakurajima(): ModelGeometry {
  const slope = crag(
    [
      [0.78, -0.3, '#6fa862'],
      [0.6, -0.05, '#6fa862'],
      [0.46, 0.1, '#7a8f5e'],
      [0.34, 0.25, '#6d6259'],
      [0.23, 0.41, '#574d4a'],
      [0.15, 0.54, '#463e3e'],
      [0.1, 0.5, '#8a3f2c'],
      [0.001, 0.47, '#5a2a22'],
    ],
    0,
    0,
    131,
    0.1,
  );
  const random = seededRandom(83);
  return {
    solid: buildModel([
      ...slope,
      // Minamidake and Kitadake: the lower summits beside the crater
      ...crag([[0.3, 0, '#7a8f5e'], [0.2, 0.2, '#6d6259'], [0.1, 0.38, '#574d4a'], [0.001, 0.44, '#4d4444']], -0.2, -0.1, 137, 0.12),
      ...crag([[0.26, 0, '#7a8f5e'], [0.17, 0.16, '#6d6259'], [0.08, 0.3, '#574d4a'], [0.001, 0.35, '#4d4444']], 0.22, 0.12, 139, 0.12),
      ...Array.from({ length: 12 }, (_, i) => {
        const angle = random() * Math.PI * 2;
        const reach = 0.4 + random() * 0.14;
        return rock(i % 2 ? '#3f3a3a' : '#5a5250', 0.03 + random() * 0.025, Math.cos(angle) * reach, 0.1 - (reach - 0.4) * 0.6, Math.sin(angle) * reach, i);
      }),
      ...[0.4, 1.2, 1.7, 2.3, 3.6, 4.6, 5.6].flatMap((angle, i) =>
        place(pineTree(), Math.cos(angle) * 0.58, -0.05, Math.sin(angle) * 0.58, i, 0.42),
      ),
    ]),
    lamps: buildModel([
      disc('#ff6a2a', 0.075, 0.07, 0, 0.512, 0),
      ...[0.5, 1.9, 2.6].map((angle) =>
        rod('#ff7a35', [Math.cos(angle) * 0.13, 0.53, Math.sin(angle) * 0.13], [Math.cos(angle) * 0.2, 0.46, Math.sin(angle) * 0.2], 0.01),
      ),
    ]),
  };
}

const FERRIS_WHEEL: { center: Vec3; radius: number; gondolas: number } = { center: [-0.12, 0.5, -0.06], radius: 0.37, gondolas: 12 };

/** Two rims with their spokes. The gondolas hang from it separately, so that they stay upright. */
function createFerrisWheel(): ModelGeometry {
  const { radius, gondolas } = FERRIS_WHEEL;
  const solid: Part[] = [cylinder('#ff8fa8', [0.04, 0.04, 0.1], 0, -0.05, 0, 16).rotateX(Math.PI / 2)];
  const lamps: Part[] = [];
  const at = (angle: number, reach: number, z: number): Vec3 => [Math.cos(angle) * reach, Math.sin(angle) * reach, z];
  for (const z of [-0.034, 0.034]) {
    solid.push(
      tint(new THREE.TorusGeometry(radius, 0.0075, 6, 48).translate(0, 0, z), '#ffffff'),
      tint(new THREE.TorusGeometry(radius * 0.62, 0.0045, 6, 36).translate(0, 0, z), '#ffd3dd'),
    );
    for (let i = 0; i < gondolas; i++) {
      const angle = (i / gondolas) * Math.PI * 2;
      solid.push(rod(i % 2 ? '#ff9fb2' : '#8fd4f0', [0, 0, z], at(angle, radius, z), 0.0042));
    }
  }
  for (let i = 0; i < gondolas; i++) solid.push(rod('#ffffff', at((i / gondolas) * Math.PI * 2, radius, -0.034), at((i / gondolas) * Math.PI * 2, radius, 0.034), 0.005));
  const RIM_LIGHTS = 36;
  for (let i = 0; i < RIM_LIGHTS; i++) {
    const color = ['#ff6fa8', '#ffd84a', '#5fe0d0', '#8f9bff'][i % 4];
    lamps.push(ball(color, 0.0095, ...at((i / RIM_LIGHTS) * Math.PI * 2, radius + 0.004, 0.044)));
    if (i % 3 === 0) lamps.push(ball('#fff3c4', 0.0075, ...at((i / RIM_LIGHTS) * Math.PI * 2, radius * 0.62, 0.042)));
  }
  lamps.push(ball('#ffe27a', 0.028, 0, 0, 0.05, 1));
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

const FERRIS_WHEEL_MODEL = createFerrisWheel();

/** White details, so that the color of the instance tints the cabin only slightly less than its roof. */
const GONDOLA_GEOMETRY = buildModel([
  clay('#ffffff', [0.066, 0.05, 0.05], 0, -0.074, 0),
  box('#e8eef2', [0.068, 0.02, 0.052], 0, -0.052, 0),
  cylinder('#ffffff', [0.012, 0.044, 0.02], 0, -0.026, 0, 10),
  rod('#ffffff', [0, -0.02, 0], [0, 0.002, 0], 0.005),
]);
const GONDOLA_COLORS = ['#ff8fa8', '#ffd15c', '#7fd8c4', '#8fbcf5', '#c9a8f0', '#ffab7a'].map((color) => new THREE.Color(color));

/** Sunset-side shopping village of Mihama with its Ferris wheel. */
function createAmericanVillage(): ModelGeometry {
  const [hubX, hubY, hubZ] = FERRIS_WHEEL.center;
  const solid: Part[] = [
    disc('#f5e2b4', 0.58, 0.54, 0, 0.004, 0),
    clay('#e8c9a0', [1.0, 0.016, 0.62], 0, 0, -0.06),
    ...Array.from({ length: 12 }, (_, i) => box('#d7b184', [0.008, 0.004, 0.62], -0.44 + i * 0.08, 0.015, -0.06)),
    // Legs of the wheel
    clay('#f2f5f7', [0.42, 0.04, 0.22], hubX, 0.012, hubZ),
    ...[-0.075, 0.075].flatMap((dz) => [-0.17, 0.17].map((dx) => rod('#ffffff', [hubX + dx, 0.03, hubZ + dz * 1.25], [hubX, hubY, hubZ + dz * 0.85], 0.0125))),
    rod('#d5dde3', [hubX, hubY, hubZ - 0.075], [hubX, hubY, hubZ + 0.075], 0.014),
    ...[-0.094, 0.094].map((dz) => rod('#ffd3dd', [hubX - 0.1, 0.225, hubZ + dz * 0.95], [hubX + 0.1, 0.225, hubZ + dz * 0.95], 0.007)),
  ];
  const lamps: Part[] = [];
  const shops: { x: number; z: number; size: Vec3; color: string; accent: string }[] = [
    { x: 0.34, z: -0.2, size: [0.2, 0.26, 0.18], color: '#ff9f8a', accent: '#ffffff' },
    { x: 0.44, z: 0.0, size: [0.15, 0.18, 0.16], color: '#7fd0d8', accent: '#ff7f9c' },
    { x: 0.29, z: 0.08, size: [0.14, 0.13, 0.13], color: '#ffd97a', accent: '#4f8fc4' },
    { x: -0.42, z: 0.13, size: [0.16, 0.13, 0.14], color: '#c9b8f0', accent: '#ffd15c' },
  ];
  shops.forEach(({ x, z, size, color, accent }) => {
    const [width, height, depth] = size;
    const front = z + depth / 2;
    solid.push(
      clay(color, size, x, 0.014, z),
      box('#fffaf0', [width + 0.014, 0.018, depth + 0.014], x, height + 0.006, z),
      ...[-0.36, -0.12, 0.12, 0.36].map((t, i) => {
        const slat = new THREE.BoxGeometry(width * 0.24, 0.006, 0.05);
        slat.rotateX(0.45);
        return tint(slat.translate(x + t * width, 0.092, front + 0.02), i % 2 ? '#ffffff' : accent);
      }),
    );
    lamps.push(box(WINDOW, [width * 0.76, 0.05, 0.008], x, 0.026, front));
    if (height > 0.15) lamps.push(...[-0.24, 0.24].map((t) => box(WINDOW, [width * 0.28, 0.04, 0.008], x + t * width, height - 0.055, front)));
  });
  solid.push(
    clay('#4f6fb5', [0.1, 0.07, 0.03], 0.34, 0.278, -0.18),
    rod('#ffffff', [0.34, 0.26, -0.18], [0.34, 0.29, -0.18], 0.006),
    ...palmTree(-0.44, -0.24, 0.95),
    ...palmTree(-0.5, 0.28, 0.65),
    ...palmTree(0.5, 0.18, 0.7),
    ...palmTree(0.16, -0.38, 0.95),
    ...place([...beachUmbrella('#ff8f7a', 0, 0), ...beachUmbrella('#6fc4d8', 0.32, -0.04), ...beachUmbrella('#ffd15c', -0.3, -0.03)], -0.02, 0.004, 0.38, 0, 0.7),
  );
  lamps.push(
    ...[0, 1, 2].map((i) => box(['#ff6fa8', '#ffd84a', '#5fe0d0'][i], [0.078, 0.013, 0.036], 0.34, 0.288 + i * 0.017, -0.18)),
    // String lights over the boardwalk
    ...Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      return ball(i % 2 ? '#ffe08a' : '#ff9fb2', 0.0095, -0.34 + t * 0.56, 0.17 - Math.sin(((t * 3) % 1) * Math.PI) * 0.03, 0.19);
    }),
  );
  solid.push(...[0, 1, 2, 3].map((i) => rod('#ffffff', [-0.34 + (i * 0.56) / 3, 0.012, 0.19], [-0.34 + (i * 0.56) / 3, 0.175, 0.19], 0.004)));
  return { solid: buildModel(solid), lamps: buildModel(lamps) };
}

/** Boutique hotel around one unit wide. Its foundation is deep enough for a hillside. */
function createHotel(): ModelGeometry {
  const CREAM = '#fff0da';
  const CORAL = '#ff8a73';
  const INDIGO = '#2b3a80';
  const GOLD = '#f3bd45';
  const FLOORS = [0.3, 0.5, 0.7];
  const SIGN_Z = -0.1;
  const lamps: Part[] = [];
  for (const y of FLOORS) {
    for (const x of [-0.24, 0, 0.24]) {
      lamps.push(box('#ffd98a', [0.13, 0.115, 0.012], x, y, 0.226), box('#ffd98a', [0.13, 0.115, 0.012], x, y, -0.226));
    }
    for (const z of [-0.1, 0.1]) {
      lamps.push(box('#ffd98a', [0.012, 0.115, 0.11], 0.366, y, z), box('#ffd98a', [0.012, 0.115, 0.11], -0.366, y, z));
    }
  }
  lamps.push(
    box('#ffe9b5', [0.15, 0.16, 0.012], 0, 0.05, 0.226),
    ...[-0.25, 0.25].map((x) => box('#ffe9b5', [0.16, 0.12, 0.012], x, 0.07, 0.226)),
    // Golden "H" of the roof emblem, readable from both sides
    ...[1, -1].flatMap((side) => [
      box('#ffd767', [0.042, 0.19, 0.012], -0.062, 1.03, SIGN_Z + side * 0.034),
      box('#ffd767', [0.042, 0.19, 0.012], 0.062, 1.03, SIGN_Z + side * 0.034),
      box('#ffd767', [0.09, 0.042, 0.012], 0, 1.104, SIGN_Z + side * 0.034),
    ]),
    ...[-0.17, 0.17].map((x) => ball('#ffcf70', 0.024, x, 0.19, 0.28)),
    // Underwater lights of the rooftop pool, and lanterns around the terrace
    box('#58dcec', [0.3, 0.012, 0.13], 0.12, 0.912, 0.105),
    ...[-0.06, 0.02, 0.1, 0.18, 0.26].map((x) => box('#d3fbff', [0.036, 0.003, 0.008], x + 0.02, 0.923, 0.08 + ((x * 50) % 3) * 0.018)),
    ...[-0.34, 0.34].flatMap((x) => [0.21, -0.21].map((z) => ball('#ffe3a0', 0.016, x, 0.985, z))),
  );
  /** Balcony with a glass-like white railing in front of a lit window. */
  const balcony = (x: number, y: number): Part[] => [
    box('#ffffff', [0.18, 0.016, 0.075], x, y - 0.02, 0.255),
    box(CORAL, [0.184, 0.01, 0.01], x, y + 0.042, 0.29),
    ...[-0.086, 0.086].map((dx) => box(CORAL, [0.01, 0.01, 0.07], x + dx, y + 0.042, 0.257)),
    ...[-0.08, -0.048, -0.016, 0.016, 0.048, 0.08].map((dx) => box('#ffffff', [0.008, 0.052, 0.008], x + dx, y - 0.006, 0.289)),
  ];
  return {
    solid: buildModel([
      box('#cdbfa8', [0.84, 0.9, 0.62], 0, -0.88, 0.04),
      clay(CREAM, [0.72, 0.84, 0.44], 0, 0.02, 0),
      box(CORAL, [0.735, 0.035, 0.455], 0, 0.235, 0),
      ...FLOORS.slice(1).map((y) => box(CORAL, [0.73, 0.018, 0.45], 0, y - 0.045, 0)),
      box(CORAL, [0.78, 0.045, 0.5], 0, 0.85, 0),
      box('#ffffff', [0.7, 0.012, 0.42], 0, 0.892, 0),
      ...FLOORS.slice(1).flatMap((y) => [-0.24, 0.24].flatMap((x) => balcony(x, y))),
      ...[-0.27, -0.21, 0.21, 0.27].map((x, i) => ball(i % 2 ? '#ff7f9c' : '#6cc062', 0.018, x, 0.705, 0.275)),
      // Indigo emblem in a golden frame, on two posts
      ...[-0.12, 0.12].map((x) => rod(GOLD, [x, 0.89, SIGN_Z], [x, 1.02, SIGN_Z], 0.013)),
      clay(GOLD, [0.35, 0.29, 0.04], 0, 0.98, SIGN_Z),
      clay(INDIGO, [0.31, 0.25, 0.06], 0, 1.0, SIGN_Z),
      // Rooftop pool with its deck, parasol and loungers
      box('#d2a673', [0.68, 0.008, 0.24], 0, 0.9, 0.095),
      ...[-0.007, 0.217].map((z) => box('#ffffff', [0.34, 0.022, 0.016], 0.12, 0.9, z)),
      ...[-0.042, 0.282].map((x) => box('#ffffff', [0.016, 0.022, 0.24], x, 0.9, 0.105)),
      ...[0.055, 0.155].flatMap((z) => [
        box('#ffffff', [0.1, 0.014, 0.045], -0.15, 0.915, z),
        tint(new THREE.BoxGeometry(0.05, 0.01, 0.045).rotateZ(-0.7).translate(-0.215, 0.94, z), CORAL),
      ]),
      rod('#ffffff', [-0.17, 0.905, 0.105], [-0.17, 1.06, 0.105], 0.006),
      cylinder(CORAL, [0.006, 0.105, 0.05], -0.17, 1.04, 0.105, 8),
      ball('#ffffff', 0.011, -0.17, 1.093, 0.105),
      ...[-0.34, 0.34].flatMap((x) => [0.21, -0.21].map((z) => rod('#ffffff', [x, 0.89, z], [x, 0.985, z], 0.005))),
      ...[-1, 1].map((side) => box('#ffffff', [0.008, 0.008, 0.42], side * 0.34, 0.95, 0)),
      box('#ffffff', [0.68, 0.008, 0.008], 0, 0.95, 0.21),
      // Striped awning over the entrance
      ...Array.from({ length: 5 }, (_, i) => {
        const strip = new THREE.BoxGeometry(0.066, 0.014, 0.14);
        strip.rotateX(0.42);
        return tint(strip.translate((i - 2) * 0.066, 0.24, 0.285), i % 2 ? '#ffffff' : INDIGO);
      }),
      box('#d9473a', [0.13, 0.006, 0.14], 0, 0.02, 0.29),
      ...[-0.29, 0.29].flatMap((x) => [cylinder('#c9774f', [0.032, 0.024, 0.05], x, 0.02, 0.29, 8), ball('#5fb35b', 0.045, x, 0.1, 0.29)]),
      ball('#6cc062', 0.045, -0.29, 0.925, -0.11),
      ball('#5db258', 0.038, 0.28, 0.92, -0.12),
      ball('#7ccb6b', 0.03, 0.22, 0.915, -0.15),
    ]),
    lamps: buildModel(lamps),
  };
}

const MODELS = {
  kusasenri: createKusasenri(),
  home: createHome(),
  icn: createIncheonAirport(),
  fukuokaAirport: createFukuokaAirport(),
  fukuokaTower: createFukuokaTower(),
  hakata: createHakataStation(),
  yatai: createYatai(),
  dazaifu: createDazaifu(),
  castle: createKumamotoCastle(),
  suizenji: createSuizenji(),
  umi: createHell('umi'),
  chinoike: createHell('chinoike'),
  ryokan: createRyokan(),
  yufuin: createYufuin(),
  hotel: createHotel(),
};

const EDGE_LIGHTS = [createEdgeLights(0), createEdgeLights(1)];

/* -------------------------------------------------------------------------------------------------
 * Animated pieces
 * ---------------------------------------------------------------------------------------------- */

const PUFF_GEOMETRY = new THREE.IcosahedronGeometry(1, 2);

interface SteamProps {
  position: Vec3;
  count: number;
  /** Radius of a fully grown puff. */
  size: number;
  height: number;
  /** Radius of the area the puffs start from. */
  spread: number;
  speed: number;
  color?: string;
  opacity?: number;
}

/** Lets animations of landmarks that are hidden in the distance rest. */
function isShown(object: THREE.Object3D): boolean {
  for (let current: THREE.Object3D | null = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

/** Endless column of puffs that swell while rising, then shrink away. */
function Steam({ position, count, size, height, spread, speed, color = '#ffffff', opacity = 0.72 }: SteamProps) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const matrix = useRef(new THREE.Matrix4());

  useFrame(({ clock }) => {
    if (!mesh.current || !isShown(mesh.current)) return;
    const time = clock.elapsedTime * speed;
    for (let i = 0; i < count; i++) {
      const life = (time + i / count) % 1;
      const angle = i * 2.4;
      const reach = spread * (0.35 + (0.65 * ((i * 7) % count)) / count);
      const sway = Math.sin(life * 5 + i * 1.9) * size * 0.6 * life;
      const scale = size * Math.sin(Math.PI * life ** 0.6) * (0.75 + ((i * 5) % 4) * 0.12);
      matrix.current
        .makeScale(scale, scale * 0.9, scale)
        .setPosition(
          Math.cos(angle) * reach + sway + life * height * 0.14,
          life * height,
          Math.sin(angle) * reach + sway * 0.4,
        );
      mesh.current.setMatrixAt(i, matrix.current);
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, count]}
      geometry={PUFF_GEOMETRY}
      position={position}
      frustumCulled={false}
    >
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={0.18}
        roughness={1}
        transparent
        opacity={opacity}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

const POOL_GEOMETRY = new THREE.CircleGeometry(1, 36).rotateX(-Math.PI / 2);
const RIPPLE_GEOMETRY = new THREE.RingGeometry(0.9, 1, 36).rotateX(-Math.PI / 2);

interface PoolProps {
  size: [rx: number, rz: number];
  color: string;
  ripple: string;
  lit: boolean;
}

/** Glossy pond with two ripples spreading out from the middle. */
function Pool({ size, color, ripple, lit }: PoolProps) {
  const ripples = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    ripples.current?.children.forEach((child, index) => {
      const life = (clock.elapsedTime * 0.28 + index * 0.5) % 1;
      child.scale.setScalar(0.12 + life * 0.8);
      const material = (child as THREE.Mesh).material as THREE.MeshBasicMaterial;
      material.opacity = Math.sin(life * Math.PI) * 0.55;
    });
  });

  return (
    <group position={[0, 0.02, 0]} scale={[size[0], 1, size[1]]}>
      <mesh geometry={POOL_GEOMETRY} receiveShadow>
        <meshStandardMaterial
          color={color}
          roughness={0.12}
          metalness={0.05}
          emissive={color}
          emissiveIntensity={lit ? 0.55 : 0.12}
        />
      </mesh>
      <group ref={ripples} position={[0, 0.006, 0]}>
        {[0, 1].map((index) => (
          <mesh key={index} geometry={RIPPLE_GEOMETRY}>
            <meshBasicMaterial color={ripple} transparent opacity={0} depthWrite={false} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function RadarDish({ position }: { position: Vec3 }) {
  const mesh = useRef<THREE.Mesh>(null);
  useFrame((_, delta) => {
    if (mesh.current) mesh.current.rotation.y += delta * 1.6;
  });
  return <mesh ref={mesh} geometry={RADAR_DISH} material={SOLID_MATERIAL} position={position} castShadow />;
}

function RunwayLights() {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const phase = Math.floor(clock.elapsedTime * 1.6) % 2;
    group.current?.children.forEach((child, index) => {
      child.visible = index === phase;
    });
  });
  return (
    <group ref={group}>
      {EDGE_LIGHTS.map((geometry, index) => (
        <mesh key={index} geometry={geometry} material={LAMP_ON} />
      ))}
    </group>
  );
}

/** Turns its children around the vertical axis. */
function Turntable({ position, speed, children }: { position: Vec3; speed: number; children: ReactNode }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (group.current) group.current.rotation.y = clock.elapsedTime * speed;
  });
  return (
    <group ref={group} position={position}>
      {children}
    </group>
  );
}

/** Sightseeing boat going back and forth on a canal along x, bobbing a little. */
function CruiseBoat({ from, to, y, z, lit }: { from: number; to: number; y: number; z: number; lit: boolean }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    group.current?.position.set(
      THREE.MathUtils.lerp(from, to, 0.5 + 0.5 * Math.sin(time * 0.22)),
      y + Math.sin(time * 1.7) * 0.002,
      z,
    );
  });
  return (
    <group ref={group} position={[from, y, z]}>
      <Model model={CRUISE_BOAT} lit={lit} />
    </group>
  );
}

const GONDOLA_DAY = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
const GONDOLA_LIT = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

function FerrisWheel({ lit }: { lit: boolean }) {
  const { center, radius, gondolas } = FERRIS_WHEEL;
  const wheel = useRef<THREE.Group>(null);
  const cabins = useRef<THREE.InstancedMesh>(null);
  const matrix = useRef(new THREE.Matrix4());

  useLayoutEffect(() => {
    for (let i = 0; i < gondolas; i++) cabins.current?.setColorAt(i, GONDOLA_COLORS[i % GONDOLA_COLORS.length]);
  }, [gondolas]);

  useFrame(({ clock }) => {
    if (!wheel.current || !cabins.current || !isShown(wheel.current)) return;
    const turn = clock.elapsedTime * 0.16;
    wheel.current.rotation.z = turn;
    for (let i = 0; i < gondolas; i++) {
      const angle = turn + (i / gondolas) * Math.PI * 2;
      const swing = Math.sin(clock.elapsedTime * 1.3 + i) * 0.05;
      matrix.current.makeRotationZ(swing).setPosition(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
      cabins.current.setMatrixAt(i, matrix.current);
    }
    cabins.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group position={center}>
      <group ref={wheel}>
        <Model model={FERRIS_WHEEL_MODEL} lit={lit} />
      </group>
      <instancedMesh
        ref={cabins}
        args={[undefined, undefined, gondolas]}
        geometry={GONDOLA_GEOMETRY}
        material={lit ? GONDOLA_LIT : GONDOLA_DAY}
        frustumCulled={false}
        castShadow
      />
    </group>
  );
}

/** One loop for the glitter of all canals and rivers: they share their materials. */
function WaterShimmer() {
  useFrame(({ clock }) => {
    const wave = Math.sin(clock.elapsedTime * 1.4) + Math.sin(clock.elapsedTime * 2.3 + 1) * 0.6;
    WATER_DAY.emissiveIntensity = 0.12 + wave * 0.035;
    WATER_LIT.emissiveIntensity = 0.4 + wave * 0.06;
    REFLECTION_MATERIAL.opacity = 0.5 + wave * 0.12;
  });
  return null;
}

/* -------------------------------------------------------------------------------------------------
 * Sites
 *
 * Models are built around one unit wide and shrunk to fit the true map scale, where downtown stops
 * are only 0.02..0.1 units apart. Positions always come from the presets' GPS coordinates.
 * ---------------------------------------------------------------------------------------------- */

export interface LandmarkSite {
  coords: Vec3;
  scale: number;
  /** Extra vertical stretch for spires that have to read from far away. */
  stretch: number;
  /** Radius in scene units that the terrain levels for the model. */
  footprint: number;
}

/**
 * `radius` is in model units. `offset` moves the model off its pin in scene units: to a real spot
 * nearby, or out of the way of a landmark next door.
 */
function site(id: string, scale: number, radius: number, stretch = 1, offset: [dx: number, dz: number] = [0, 0]): LandmarkSite {
  const preset = PRESET_LOCATIONS.find((location) => location.id === id);
  if (!preset) throw new Error(`Unknown preset location: ${id}`);
  const x = preset.coords[0] + offset[0];
  const z = preset.coords[2] + offset[1];
  return { coords: [x, getTerrainElevationAt(x, z), z], scale, stretch, footprint: radius * scale };
}

const SITES = {
  // Small enough to leave room for the palace and Namsan, which are only 1.5 km away
  home: site('home', 0.085, 1.05),
  icn: site('icn', 0.18, 1.2),
  fukuokaAirport: site('fuk_airport', 0.105, 0.8),
  fukuokaTower: site('fukuoka_tower', 0.16, 0.48, 1.2),
  hakata: site('hakata', 0.13, 0.45),
  nakasu: site('nakasu', 0.12, 0.5),
  dazaifu: site('dazaifu', 0.26, 0.65),
  castle: site('kumamoto_castle', 0.15, 0.75, 1.2),
  suizenji: site('suizenji', 0.13, 0.65),
  aso: site('mt_aso', 0.17, 0.46),
  umi: site('umi_jigoku', 0.095, 0.46),
  chinoike: site('chinoike', 0.095, 0.46),
  ryokan: site('beppu_ryokan', 0.17, 0.5),
  yufuin: site('yufuin', 0.21, 0.6),
} satisfies Record<string, LandmarkSite>;

interface NationalLandmark {
  id: string;
  at: LandmarkSite;
  /** Rotation around the vertical axis. */
  turn?: number;
  model: ModelGeometry;
  /** Evening material of `model.glow`. */
  floodlight?: THREE.Material;
  /** Height of a blinking aviation beacon, in model units. */
  beacon?: number;
  pool?: { center: Vec3; size: [number, number]; color: string };
  /** Replaces the usual glass of the model. */
  glazing?: Glazing;
  /** Moving pieces, in model space. */
  moving?: (lit: boolean) => ReactNode;
}

const airport = (id: string, accent: string, turn: number, reclaimed = false): NationalLandmark => ({
  id,
  at: site(id, 0.11, 0.8),
  turn,
  model: createRegionalAirport(accent, reclaimed),
});

/** Everything outside the original Seoul and Kyushu itinerary. Drawn without point lights of their own. */
const NATIONAL_LANDMARKS: NationalLandmark[] = [
  // Korea
  {
    id: 'n_seoul_tower',
    at: site('n_seoul_tower', 0.1, 0.55, 1.15, [0.03, 0.025]),
    model: createNSeoulTower(),
    beacon: N_SEOUL_TOP,
  },
  { id: 'gyeongbokgung', at: site('gyeongbokgung', 0.125, 0.7, 1, [-0.01, -0.07]), model: createPalace() },
  // Spans the bay off Gwangalli, from Namcheon-dong to Haeundae
  { id: 'gwangalli', at: site('gwangalli', 0.44, 0.24, 1, [0.13, 0.145]), turn: 0.66, model: createGwanganBridge() },
  { id: 'haeundae', at: site('haeundae', 0.13, 0.55, 1, [0.01, -0.035]), model: createSkyline() },
  airport('gmp', '#4f8fe0', 0.5),
  airport('pus', '#2f7fd6', 1.35),
  airport('cju', '#ff9a3d', 0.1),
  { id: 'seongsan', at: site('seongsan', 0.3, 0.5, 1, [0.13, 0]), model: createSeongsan() },
  // Many pins lie right on a highway or railway, so these models stand a step beside them
  {
    id: 'gangnam',
    at: site('gangnam', 0.125, 0.56, 1.1, [0.1, -0.02]),
    model: createLotteTower(),
    glazing: SILVER_GLASS,
    beacon: LOTTE_TOP,
  },
  { id: 'gyeongju', at: site('gyeongju', 0.24, 0.6), model: createGyeongju() },
  { id: 'jeonju', at: site('jeonju', 0.21, 0.6, 1, [0.15, -0.03]), model: createHanokVillage() },
  // Moved inland, off the harbour
  { id: 'gamcheon', at: site('gamcheon', 0.18, 0.58, 1, [-0.04, -0.03]), model: createGamcheon() },
  { id: 'gangneung', at: site('gangneung', 0.19, 0.56, 1, [0.08, 0.12]), model: createGangneung() },
  {
    id: 'hallasan',
    at: site('hallasan', 0.32, 0.5),
    model: createHallasan(),
    pool: { ...HALLASAN_LAKE, color: '#1fb58f' },
    moving: () => (
      <Turntable position={[0, 0, 0]} speed={0.06}>
        <mesh geometry={MIST_RING} material={MIST_MATERIAL} />
      </Turntable>
    ),
  },
  // The pin lies on the waterline: a basalt headland between the coastal road and the sea
  { id: 'aewol', at: site('aewol', 0.165, 0.57), model: createAewol() },
  // Kyushu
  {
    // Its real spot: across the bay from the pin at Shiroyama
    id: 'kagoshima',
    at: site('kagoshima', 0.34, 0.5, 1, [0.594, 0.043]),
    model: createSakurajima(),
    moving: () => (
      <Steam position={[0, 0.5, 0]} count={11} size={0.15} height={0.95} spread={0.04} speed={0.075} color="#cfc7c3" opacity={0.62} />
    ),
  },
  airport('kmj_airport', '#e2513f', 0.45),
  airport('oit_airport', '#4fb0a5', 1.5, true),
  airport('koj_airport', '#f0a13a', 1.2),
  // Kansai
  { id: 'kix', at: site('kix', 0.135, 0.85), turn: 0.75, model: createKansaiAirport() },
  { id: 'osaka_castle', at: site('osaka_castle', 0.16, 0.7, 1.15), model: createOsakaCastle() },
  { id: 'kiyomizudera', at: site('kiyomizudera', 0.13, 0.52), model: createPagoda() },
  { id: 'fushimi_inari', at: site('fushimi_inari', 0.13, 0.55), model: createFushimiInari() },
  {
    id: 'osaka_namba',
    at: site('osaka_namba', 0.16, 0.6, 1.1, [-0.115, 0]),
    model: createDotonbori(),
    moving: (lit) => <CruiseBoat from={-0.4} to={0.06} y={0.032} z={0.08} lit={lit} />,
  },
  {
    id: 'usj',
    at: site('usj', 0.17, 0.58, 1, [0.02, 0]),
    model: createStudios(),
    moving: (lit) => (
      <Turntable position={USJ_GLOBE.center} speed={0.35}>
        <Model model={UNIVERSAL_GLOBE} lit={lit} glowLit={FLOODLIT_OCEAN} />
      </Turntable>
    ),
  },
  { id: 'arashiyama', at: site('arashiyama', 0.2, 0.62), model: createArashiyama() },
  { id: 'nara_park', at: site('nara_park', 0.22, 0.62), model: createTodaiji() },
  // Chubu
  airport('ngo', '#3b82c4', 1.4, true),
  { id: 'shirakawago', at: site('shirakawago', 0.23, 0.6, 1, [-0.15, 0]), model: createShirakawago() },
  // Kanto
  {
    id: 'hakone_fuji',
    at: site('hakone_fuji', 0.3, 0.6),
    model: createFujiLake(),
    pool: { center: [0, 0, 0], size: [0.44, 0.25], color: '#4aa8dd' },
  },
  {
    id: 'tokyo_tower',
    at: site('tokyo_tower', 0.15, 0.45, 1.1),
    model: createTokyoTower(),
    floodlight: FLOODLIT_ORANGE,
    beacon: TOKYO_TOWER_TOP,
  },
  {
    id: 'skytree',
    at: site('skytree', 0.14, 0.4, 1.1, [0.02, 0]),
    model: createSkytree(),
    floodlight: FLOODLIT_BLUE,
    beacon: SKYTREE_TOP,
  },
  // A step to the west, clear of the Skytree across the Sumida River
  { id: 'asakusa', at: site('asakusa', 0.12, 0.6, 1.05, [-0.03, -0.01]), model: createKaminarimon() },
  { id: 'shibuya', at: site('shibuya', 0.16, 0.6, 1.1, [0.03, 0.1]), model: createShibuya() },
  {
    id: 'tokyo_disney',
    at: site('tokyo_disney', 0.18, 0.6, 1.1, [0, -0.18]),
    model: createFairyCastle(),
    floodlight: FLOODLIT_ROSE,
  },
  airport('hnd', '#2f7fd6', 1.1, true),
  airport('nrt', '#d9473a', 0.7),
  // Hokkaido
  {
    id: 'sapporo_station',
    at: site('sapporo_station', 0.27, 0.72, 1.1),
    model: createSapporo(),
    floodlight: FLOODLIT_RED,
    beacon: SAPPORO_TOWER_TOP,
  },
  airport('cts', '#6aa7e0', 1.25),
  // Both pins lie on the waterline, the models inland
  { id: 'otaru', at: site('otaru', 0.21, 0.6, 1, [-0.15, -0.05]), model: createOtaru() },
  { id: 'hakodate', at: site('hakodate', 0.165, 0.64, 1, [0.085, -0.06]), model: createGoryokaku() },
  // Okinawa
  { id: 'kokusai_dori', at: site('kokusai_dori', 0.17, 0.62), model: createShuriCastle() },
  airport('oka', '#ef6a8a', 1.4, true),
  {
    id: 'american_village',
    at: site('american_village', 0.2, 0.6, 1, [0.135, 0]),
    model: createAmericanVillage(),
    moving: (lit) => <FerrisWheel lit={lit} />,
  },
  {
    id: 'churaumi',
    at: site('churaumi', CHURAUMI_SCALE, 0.5, 1, [0.075, 0]),
    model: createChuraumi(),
    pool: { ...LAGOON, color: '#35d6cf' },
  },
];

interface IslandPeak {
  id: string;
  at: LandmarkSite;
  model: ModelGeometry;
  /** Size on the national overview, relative to the true one. */
  overviewScale: number;
}

const islandPeak = (id: string, lat: number, lng: number, footprint: number, model: ModelGeometry, overviewScale: number): IslandPeak => ({
  id,
  at: { coords: latLonToScene(lat, lng), scale: 1, stretch: 1, footprint },
  model,
  overviewScale,
});

/** Korea's volcanic islands in the East Sea. */
const ISLAND_PEAKS: IslandPeak[] = [
  islandPeak('dokdo', 37.2422, 131.8644, 0.25, createDokdo(), 3.2),
  islandPeak('ulleungdo', 37.506, 130.857, 0.2, createUlleungdo(), 1.7),
];

/** For the terrain, which levels the ground below every model. */
export const LANDMARK_SITES: LandmarkSite[] = [
  ...Object.values(SITES),
  ...NATIONAL_LANDMARKS.map(({ at }) => at),
  ...ISLAND_PEAKS.map(({ at }) => at),
];

/** Only sites on a slope need levelling; the plains are flat already. */
const TERRACES = LANDMARK_SITES.filter(({ coords }) => coords[1] > LAND_BASE_Y + 0.02);

/** Height of the visible ground: the shared terrain, levelled below each landmark. */
export function groundHeight(x: number, z: number): number {
  const natural = getTerrainElevationAt(x, z);
  let shift = 0;
  let total = 0;
  for (const { coords, footprint } of TERRACES) {
    const distance = Math.hypot(coords[0] - x, coords[2] - z);
    if (distance > footprint * 1.8) continue;
    const weight = 1 - THREE.MathUtils.smoothstep(distance, footprint, footprint * 1.8);
    shift += weight * (coords[1] - natural);
    total += weight;
  }
  return natural + shift / Math.max(1, total);
}

/** Summit of Mt. Aso, a little east of the Kusasenri viewpoint. */
export const ASO_CRATER: Vec3 = latLonToScene(32.8842, 131.084);

/** Keeps the lowest discs of a model clear of the grass. */
const GROUND_GAP = 0.002;

function Site({ at, children }: { at: LandmarkSite; children: ReactNode }) {
  const [x, y, z] = at.coords;
  return (
    <group position={[x, y + GROUND_GAP, z]} scale={[at.scale, at.scale * at.stretch, at.scale]}>
      {children}
    </group>
  );
}

interface ModelProps {
  model: ModelGeometry;
  lit: boolean;
  glassLit?: THREE.Material;
  glassDay?: THREE.Material;
  glowLit?: THREE.Material;
}

function Model({ model, lit, glassLit = GLASS_LIT, glassDay = GLASS_DAY, glowLit = SOLID_MATERIAL }: ModelProps) {
  return (
    <>
      <mesh geometry={model.solid} material={SOLID_MATERIAL} castShadow receiveShadow />
      {model.glass && (
        <mesh geometry={model.glass} material={lit ? glassLit : glassDay} castShadow receiveShadow />
      )}
      {model.glow && (
        <mesh geometry={model.glow} material={lit ? glowLit : SOLID_MATERIAL} castShadow receiveShadow />
      )}
      {model.lamps && <mesh geometry={model.lamps} material={lampMaterial(lit)} />}
      {model.water && <mesh geometry={model.water} material={lit ? WATER_LIT : WATER_DAY} receiveShadow />}
      {model.reflections && <mesh geometry={model.reflections} material={REFLECTION_MATERIAL} visible={lit} />}
    </>
  );
}

const LIGHT_DECAY = 1.6;

interface WarmLightProps {
  at: LandmarkSite;
  lit: boolean;
  /** In model space, like everything else inside a `Site`. */
  position: Vec3;
  power: number;
}

/**
 * Lights ignore the scale of their parent, so range and power are converted to the size of the site.
 * Always mounted: toggling the number of lights would recompile every shader in the scene.
 */
function WarmLight({ at, lit, position, power }: WarmLightProps) {
  return (
    <pointLight
      color="#ffab5e"
      position={position}
      intensity={lit ? power * at.scale ** LIGHT_DECAY : 0}
      distance={4 * at.scale}
      decay={LIGHT_DECAY}
    />
  );
}

const BEACON_GEOMETRY = new THREE.IcosahedronGeometry(0.026, 1);
const BEACON_MATERIAL = new THREE.MeshBasicMaterial({ color: '#ff5b45', toneMapped: false });

/** Red light on a spire that slowly swells and dims. */
function Beacon({ height, lit }: { height: number; lit: boolean }) {
  const mesh = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const pulse = 0.5 + 0.5 * Math.sin(clock.elapsedTime * 2.6);
    mesh.current?.scale.setScalar(lit ? 0.8 + pulse * 1.1 : 0.7 + pulse * 0.2);
  });
  return <mesh ref={mesh} geometry={BEACON_GEOMETRY} material={BEACON_MATERIAL} position={[0, height, 0]} />;
}

/** Camera distance per unit of model scale beyond which a landmark covers barely two pixels. */
const VISIBLE_DISTANCE = 600;

const sitePoint = new THREE.Vector3();

function NationalLandmarkSite({ at, turn = 0, model, floodlight, beacon, pool, glazing, moving, lit }: NationalLandmark & { lit: boolean }) {
  const group = useRef<THREE.Group>(null);

  // These models hold no lights, so hiding them never changes the shaders of the scene.
  useFrame(({ camera }) => {
    if (!group.current) return;
    group.current.visible = camera.position.distanceTo(sitePoint.set(...at.coords)) < at.scale * VISIBLE_DISTANCE;
  });

  return (
    <Site at={at}>
      <group ref={group} rotation-y={turn}>
        <Model model={model} lit={lit} glassDay={glazing?.day} glassLit={glazing?.lit} glowLit={floodlight} />
        {moving?.(lit)}
        {beacon !== undefined && <Beacon height={beacon} lit={lit} />}
        {pool && (
          <group position={pool.center}>
            <Pool size={pool.size} color={pool.color} ripple="#ffffff" lit={lit} />
          </group>
        )}
      </group>
    </Site>
  );
}

/** Camera distances between which an island peak grows from its true size to its overview size. */
const PEAK_GROWTH: [from: number, to: number] = [6, 100];

/** True to scale up close, enlarged from afar: Dokdo would shrink to three pixels otherwise. */
function IslandPeakSite({ at, model, overviewScale, lit }: IslandPeak & { lit: boolean }) {
  const group = useRef<THREE.Group>(null);

  useFrame(({ camera }) => {
    const distance = camera.position.distanceTo(sitePoint.set(...at.coords));
    const growth = THREE.MathUtils.clamp(THREE.MathUtils.inverseLerp(...PEAK_GROWTH, distance), 0, 1);
    group.current?.scale.setScalar(THREE.MathUtils.lerp(1, overviewScale, growth));
  });

  return (
    <group ref={group} position={at.coords}>
      <Model model={model} lit={lit} />
    </group>
  );
}

/* -------------------------------------------------------------------------------------------------
 * Hotels of the trip
 * ---------------------------------------------------------------------------------------------- */

const HOTEL_RADIUS = 0.04;
/** First step beside an occupied spot, along both x and z. */
const HOTEL_SIDESTEP = 0.06;
const MAX_HOTEL_SIDESTEP = 0.32;

/** Airports and stations, where a pin sits right on top of the terminal. */
const TRANSIT_HUBS = PRESET_LOCATIONS.filter(({ id, isAirport }) => isAirport || id.endsWith('station'));

interface HotelSpot {
  key: string;
  position: Vec3;
}

function isWithin(x: number, z: number, [otherX, , otherZ]: Vec3, radius: number): boolean {
  return Math.hypot(otherX - x, otherZ - z) < radius;
}

/** One building per hotel, stepping aside from landmarks, terminals and other hotels. */
function placeHotels(items: ItineraryItem[]): HotelSpot[] {
  const spots: HotelSpot[] = [];
  for (const { locationName, coords } of items) {
    const [x, , z] = coords;
    // Several nights at the same hotel share its building.
    const key = `${locationName}@${x.toFixed(3)},${z.toFixed(3)}`;
    if (!Number.isFinite(x + z) || spots.some((spot) => spot.key === key)) continue;

    const isTaken = (step: number) =>
      TRANSIT_HUBS.some((hub) => isWithin(x + step, z + step, hub.coords, HOTEL_RADIUS)) ||
      LANDMARK_SITES.some((site) => isWithin(x + step, z + step, site.coords, site.footprint + HOTEL_RADIUS / 2)) ||
      spots.some((spot) => isWithin(x + step, z + step, spot.position, HOTEL_RADIUS * 2));
    let step = 0;
    while (step < MAX_HOTEL_SIDESTEP && isTaken(step)) step = step === 0 ? HOTEL_SIDESTEP : step + 0.02;

    spots.push({ key, position: [x + step, groundHeight(x + step, z + step), z + step] });
  }
  return spots;
}

/** Miniature size up close, growing gently with the distance so that a stay is easy to spot from afar. */
const hotelScale = (distance: number) => THREE.MathUtils.clamp(0.052 + distance * 0.0042, 0.06, 0.42);

const hotelPoint = new THREE.Vector3();

function Hotel({ position }: { position: Vec3 }) {
  const group = useRef<THREE.Group>(null);

  useFrame(({ camera }) => {
    group.current?.scale.setScalar(hotelScale(camera.position.distanceTo(hotelPoint.set(...position))));
  });

  return (
    <group ref={group} position={position} rotation-y={0.35} scale={0.07}>
      {/* The guest's own hotel keeps its lights on around the clock. */}
      <Model model={MODELS.hotel} lit />
    </group>
  );
}

const NO_HOTELS: ItineraryItem[] = [];

export function Landmarks({ timeOfDay, hotelItems = NO_HOTELS }: LandmarksProps) {
  const hotels = useMemo(() => placeHotels(hotelItems), [hotelItems]);
  const lit = timeOfDay === 'sunset' || timeOfDay === 'night';
  const lightPower = timeOfDay === 'night' ? 1 : 0.5;

  return (
    <group>
      <WaterShimmer />
      <Site at={SITES.home}>
        <Model model={MODELS.home} lit={lit} />
        <Steam position={[0.27, 1.08, -0.24]} count={5} size={0.09} height={0.75} spread={0.01} speed={0.16} opacity={0.85} />
        <WarmLight at={SITES.home} lit={lit} position={[0, 0.45, 0.85]} power={lightPower * 1.1} />
      </Site>

      <Site at={SITES.icn}>
        <Model model={MODELS.icn} lit={lit} />
        <RadarDish position={[1.04, 0.96, -0.32]} />
        <RunwayLights />
      </Site>

      <Site at={SITES.fukuokaAirport}>
        <Model model={MODELS.fukuokaAirport} lit={lit} />
      </Site>

      <Site at={SITES.fukuokaTower}>
        <Model model={MODELS.fukuokaTower} lit={lit} glassLit={TOWER_LIT} />
      </Site>

      <Site at={SITES.hakata}>
        <Model model={MODELS.hakata} lit={lit} />
      </Site>

      <Site at={SITES.nakasu}>
        <Model model={MODELS.yatai} lit={lit} />
        <WarmLight at={SITES.nakasu} lit={lit} position={[0.12, 0.4, 0.2]} power={lightPower * 0.9} />
      </Site>

      <Site at={SITES.dazaifu}>
        <Model model={MODELS.dazaifu} lit={lit} />
      </Site>

      <Site at={SITES.castle}>
        <Model model={MODELS.castle} lit={lit} />
        <WarmLight at={SITES.castle} lit={lit} position={[0.1, 0.45, 0.95]} power={lightPower * 1.4} />
      </Site>

      <Site at={SITES.suizenji}>
        <Model model={MODELS.suizenji} lit={lit} />
        <Pool size={[0.4, 0.27]} color="#1fae8c" ripple="#c9fff0" lit={lit} />
      </Site>

      <Site at={SITES.aso}>
        <Model model={MODELS.kusasenri} lit={lit} />
      </Site>
      <Steam position={ASO_CRATER} count={9} size={0.095} height={0.62} spread={0.025} speed={0.085} color="#f3f1f0" opacity={0.6} />

      <Site at={SITES.umi}>
        <Model model={MODELS.umi} lit={lit} />
        <Pool size={[0.31, 0.25]} color="#1668e3" ripple="#bfe4ff" lit={lit} />
        <Steam position={[0, 0.04, 0]} count={9} size={0.11} height={0.85} spread={0.2} speed={0.15} />
      </Site>

      <Site at={SITES.chinoike}>
        <Model model={MODELS.chinoike} lit={lit} />
        <Pool size={[0.31, 0.25]} color="#c8201f" ripple="#ffc2a8" lit={lit} />
        <Steam position={[0, 0.04, 0]} count={8} size={0.1} height={0.8} spread={0.2} speed={0.14} color="#fff1ec" />
      </Site>

      <Site at={SITES.ryokan}>
        <Model model={MODELS.ryokan} lit={lit} />
        <Steam position={[0.4, 0.04, 0.17]} count={5} size={0.055} height={0.45} spread={0.06} speed={0.2} />
        <WarmLight at={SITES.ryokan} lit={lit} position={[0, 0.35, 0.55]} power={lightPower} />
      </Site>

      <Site at={SITES.yufuin}>
        <Model model={MODELS.yufuin} lit={lit} />
        <Pool size={[0.42, 0.28]} color="#3fb3c9" ripple="#ffffff" lit={lit} />
        <Steam position={[-0.05, 0.03, 0.02]} count={5} size={0.09} height={0.28} spread={0.28} speed={0.08} opacity={0.35} />
      </Site>

      {NATIONAL_LANDMARKS.map((landmark) => (
        <NationalLandmarkSite key={landmark.id} {...landmark} lit={lit} />
      ))}

      {ISLAND_PEAKS.map((peak) => (
        <IslandPeakSite key={peak.id} {...peak} lit={lit} />
      ))}

      {hotels.map(({ key, position }) => (
        <Hotel key={key} position={position} />
      ))}
    </group>
  );
}
