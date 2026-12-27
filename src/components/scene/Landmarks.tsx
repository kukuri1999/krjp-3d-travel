import { useMemo, useRef, type ReactNode } from 'react';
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

/** Boutique hotel around one unit wide. Its foundation is deep enough for a hillside. */
function createHotel(): ModelGeometry {
  const CREAM = '#fff0da';
  const CORAL = '#ff8a73';
  const NAVY = '#27406f';
  const FLOORS = [0.3, 0.5, 0.7];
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
    // Glowing "H" on the rooftop sign
    ...[1, -1].flatMap((side) => [
      box('#fff3c4', [0.03, 0.15, 0.008], -0.05, 1.03, side * 0.032),
      box('#fff3c4', [0.03, 0.15, 0.008], 0.05, 1.03, side * 0.032),
      box('#fff3c4', [0.09, 0.03, 0.008], 0, 1.09, side * 0.032),
    ]),
    ...[-0.17, 0.17].map((x) => ball('#ffcf70', 0.024, x, 0.19, 0.28)),
  );
  return {
    solid: buildModel([
      box('#cdbfa8', [0.84, 0.9, 0.62], 0, -0.88, 0.04),
      clay(CREAM, [0.72, 0.84, 0.44], 0, 0.02, 0),
      box(CORAL, [0.735, 0.035, 0.455], 0, 0.235, 0),
      ...FLOORS.slice(1).map((y) => box(CORAL, [0.73, 0.018, 0.45], 0, y - 0.045, 0)),
      box(CORAL, [0.78, 0.045, 0.5], 0, 0.85, 0),
      box('#ffffff', [0.7, 0.012, 0.42], 0, 0.892, 0),
      // Navy sign on two posts
      ...[-0.1, 0.1].map((x) => rod(NAVY, [x, 0.89, 0], [x, 1.02, 0], 0.012)),
      clay(NAVY, [0.3, 0.21, 0.055], 0, 1.0, 0),
      // Striped awning over the entrance
      ...Array.from({ length: 5 }, (_, i) => {
        const strip = new THREE.BoxGeometry(0.066, 0.014, 0.14);
        strip.rotateX(0.42);
        return tint(strip.translate((i - 2) * 0.066, 0.24, 0.285), i % 2 ? '#ffffff' : NAVY);
      }),
      box('#d9473a', [0.13, 0.006, 0.14], 0, 0.02, 0.29),
      ...[-0.29, 0.29].flatMap((x) => [cylinder('#c9774f', [0.032, 0.024, 0.05], x, 0.02, 0.29, 8), ball('#5fb35b', 0.045, x, 0.1, 0.29)]),
      ball('#6cc062', 0.045, -0.28, 0.925, 0.1),
      ball('#5db258', 0.038, 0.28, 0.92, -0.08),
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

/** Endless column of puffs that swell while rising, then shrink away. */
function Steam({ position, count, size, height, spread, speed, color = '#ffffff', opacity = 0.72 }: SteamProps) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const matrix = useRef(new THREE.Matrix4());

  useFrame(({ clock }) => {
    if (!mesh.current) return;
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
  // Kyushu
  airport('kmj_airport', '#e2513f', 0.45),
  airport('oit_airport', '#4fb0a5', 1.5, true),
  airport('koj_airport', '#f0a13a', 1.2),
  // Kansai
  { id: 'kix', at: site('kix', 0.135, 0.85), turn: 0.75, model: createKansaiAirport() },
  { id: 'osaka_castle', at: site('osaka_castle', 0.16, 0.7, 1.15), model: createOsakaCastle() },
  { id: 'kiyomizudera', at: site('kiyomizudera', 0.13, 0.52), model: createPagoda() },
  { id: 'fushimi_inari', at: site('fushimi_inari', 0.13, 0.55), model: createFushimiInari() },
  // Chubu
  airport('ngo', '#3b82c4', 1.4, true),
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
  // Okinawa
  { id: 'kokusai_dori', at: site('kokusai_dori', 0.17, 0.62), model: createShuriCastle() },
  airport('oka', '#ef6a8a', 1.4, true),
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
  glowLit?: THREE.Material;
}

function Model({ model, lit, glassLit = GLASS_LIT, glowLit = SOLID_MATERIAL }: ModelProps) {
  return (
    <>
      <mesh geometry={model.solid} material={SOLID_MATERIAL} castShadow receiveShadow />
      {model.glass && (
        <mesh geometry={model.glass} material={lit ? glassLit : GLASS_DAY} castShadow receiveShadow />
      )}
      {model.glow && (
        <mesh geometry={model.glow} material={lit ? glowLit : SOLID_MATERIAL} castShadow receiveShadow />
      )}
      {model.lamps && <mesh geometry={model.lamps} material={lampMaterial(lit)} />}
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

function NationalLandmarkSite({ at, turn = 0, model, floodlight, beacon, pool, lit }: NationalLandmark & { lit: boolean }) {
  const group = useRef<THREE.Group>(null);

  // These models hold no lights, so hiding them never changes the shaders of the scene.
  useFrame(({ camera }) => {
    if (!group.current) return;
    group.current.visible = camera.position.distanceTo(sitePoint.set(...at.coords)) < at.scale * VISIBLE_DISTANCE;
  });

  return (
    <Site at={at}>
      <group ref={group} rotation-y={turn}>
        <Model model={model} lit={lit} glowLit={floodlight} />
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
