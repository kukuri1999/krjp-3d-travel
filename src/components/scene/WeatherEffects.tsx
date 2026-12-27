import { memo, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { translate } from '../../i18n/translations';
import type { Locale, TimeOfDay } from '../../types/trip';
import { getTerrainElevationAt } from '../../utils/geo';
import {
  WEATHER_META,
  WEATHER_ZONES,
  getZoneWeatherAtHour,
  localizedZoneName,
} from '../../utils/weather';
import type {
  RegionalWeatherSnapshot,
  WeatherCondition,
  WeatherMode,
  WeatherZone,
  WeatherZoneId,
} from '../../utils/weather';
import { getViewTarget } from './Atmosphere';
import { seededRandom } from './Landmarks';

export interface WeatherEffectsProps {
  weatherMode: WeatherMode;
  manualWeather: WeatherCondition;
  weatherSnapshot: RegionalWeatherSnapshot | null;
  weatherHourIndex: number;
  showWeatherBadges: boolean;
  timeOfDay: TimeOfDay;
  locale: Locale;
}

const { clamp, lerp, smoothstep } = THREE.MathUtils;

/* -------------------------------------------------------------------------- */
/* Cells                                                                       */
/* -------------------------------------------------------------------------- */

/** How much of each effect falls in one place, 0..1. */
interface Amounts {
  rain: number;
  snow: number;
  mist: number;
  storm: number;
}

const DRY: Amounts = { rain: 0, snow: 0, mist: 0, storm: 0 };

const AMOUNTS: Record<WeatherCondition, Amounts> = {
  clear: DRY,
  partly_cloudy: DRY,
  cloudy: DRY,
  fog: { ...DRY, mist: 1 },
  rain: { ...DRY, rain: 0.68 },
  heavy_rain: { ...DRY, rain: 1, mist: 0.4 },
  thunder: { ...DRY, rain: 0.92, mist: 0.25, storm: 1 },
  snow: { ...DRY, snow: 1, mist: 0.35 },
  sleet: { ...DRY, rain: 0.42, snow: 0.55 },
};

/** The camera's surroundings for the manual mode, then every zone of the forecast. */
const SOURCES: (WeatherZone | null)[] = [null, ...WEATHER_ZONES];

/** Speed at which effects build up and die down, per second. */
const AMOUNT_EASING = 2.6;

/** Radius of the weather around the camera's target, as a share of the viewing distance. */
const REACH = 0.78;
/** Height of the falling weather as a share of the viewing distance, up to a limit in scene units. */
const HEIGHT_PER_DISTANCE = 0.75;
const MAX_HEIGHT = { camera: 20, zone: 7 };

/** Share of the particles that a zone may use when it is a mere spot on the overview. */
const MIN_SHARE = 0.11;
/** Mist consists of few, large puffs, so a spot needs more of them. */
const MIN_MIST_SHARE = 0.75;

/** An upright cylinder of weather. It shrinks with the view, so a close-up is as dense as the overview. */
interface Cell extends Amounts {
  zone: WeatherZone | null;
  x: number;
  z: number;
  baseY: number;
  groundY: number;
  radius: number;
  height: number;
  /** Radius compared with that of the view: 1 when the weather fills the screen. */
  coverage: number;
  /** 0 when far off screen. */
  visibility: number;
  /** Distance the cell has moved, in radii. Particles move back by it, which pins them to the map. */
  shiftX: number;
  shiftZ: number;
  /** Particles of the effect that is being updated. */
  count: number;
}

function createCell(zone: WeatherZone | null): Cell {
  return {
    ...DRY,
    zone,
    x: zone?.coords[0] ?? 0,
    z: zone?.coords[2] ?? 0,
    baseY: 0,
    groundY: 0,
    radius: 1,
    height: 1,
    coverage: 1,
    visibility: 1,
    shiftX: 0,
    shiftZ: 0,
    count: 0,
  };
}

interface View {
  camera: THREE.Camera;
  target: THREE.Vector3;
  direction: THREE.Vector3;
  distance: number;
  time: number;
  delta: number;
}

function updateCell(cell: Cell, amounts: Amounts, { target, distance, delta }: View) {
  const ease = 1 - Math.exp(-AMOUNT_EASING * delta);
  for (const key of ['rain', 'snow', 'mist', 'storm'] as const) {
    const next = lerp(cell[key], amounts[key], ease);
    cell[key] = next < 0.004 ? 0 : next;
  }

  const { zone } = cell;
  const reach = distance * REACH;
  let { x, z } = target;
  if (zone) {
    // Follows the camera within the zone.
    const [zoneX, , zoneZ] = zone.coords;
    cell.radius = Math.min(zone.radius, reach);
    const away = Math.hypot(x - zoneX, z - zoneZ);
    const kept = Math.min(1, (zone.radius - cell.radius) / Math.max(away, 1e-6));
    x = zoneX + (x - zoneX) * kept;
    z = zoneZ + (z - zoneZ) * kept;
    const gap = Math.hypot(target.x - x, target.z - z) - cell.radius;
    cell.visibility = 1 - smoothstep(gap, distance * 2.5, distance * 4);
  } else {
    cell.radius = reach;
  }
  cell.shiftX += (x - cell.x) / cell.radius;
  cell.shiftZ += (z - cell.z) / cell.radius;
  cell.x = x;
  cell.z = z;
  cell.coverage = cell.radius / reach;
  cell.height = Math.min(distance * HEIGHT_PER_DISTANCE, zone ? MAX_HEIGHT.zone : MAX_HEIGHT.camera);
  cell.baseY = clamp(target.y - distance * 0.1, 0, 3);
  cell.groundY = getTerrainElevationAt(x, z);
}

/** Splits the particles of an effect over the cells. Returns how many are in use. */
function allocate(
  cells: Cell[],
  capacity: number,
  amountOf: (cell: Cell) => number,
  minShare = MIN_SHARE,
): number {
  let wanted = 0;
  for (const cell of cells) {
    const share = Math.min(1, minShare + 2.5 * cell.coverage ** 2);
    cell.count = capacity * share * cell.visibility * amountOf(cell);
    wanted += cell.count;
  }
  const scale = Math.min(1, capacity / Math.max(wanted, 1));
  let used = 0;
  for (const cell of cells) {
    cell.count = Math.floor(cell.count * scale + 1e-6);
    used += cell.count;
  }
  return used;
}

/* -------------------------------------------------------------------------- */
/* Particles                                                                   */
/* -------------------------------------------------------------------------- */

const random = seededRandom(23);

/** Four random numbers per particle. */
function createSeeds(count: number): Float32Array {
  return Float32Array.from({ length: count * 4 }, random);
}

/** Wraps to -1..1. */
const wrap = (value: number) => value - 2 * Math.floor((value + 1) / 2);

const particle = {
  position: new THREE.Vector3(),
  /** Progress of the fall: 0 at the top, 1 at the bottom. */
  fallen: 0,
  /** Fades at the rim of the cell and right in front of the lens. */
  opacity: 0,
  /** Distance from the camera compared with that of its target. */
  depth: 1,
};

/** Puts a falling particle in its place. `falls` counts how often an average one has come down. */
function placeFalling(cell: Cell, seeds: Float32Array, index: number, falls: number, view: View) {
  const progress = seeds[index * 4 + 1] + falls * (0.8 + 0.4 * seeds[index * 4 + 3]);
  const round = Math.floor(progress);
  // Each round comes down in another place.
  const x = wrap(seeds[index * 4] * 2 + round * 1.236 - cell.shiftX);
  const z = wrap(seeds[index * 4 + 2] * 2 + round * 1.51 - cell.shiftZ);
  particle.fallen = progress - round;
  particle.position.set(
    cell.x + x * cell.radius,
    cell.baseY + (1 - particle.fallen) * cell.height,
    cell.z + z * cell.radius,
  );
  particle.depth = particle.position.distanceTo(view.camera.position) / view.distance;
  particle.opacity =
    (1 - smoothstep(Math.hypot(x, z), 0.85, 1)) *
    Math.min(1, particle.fallen * 8) *
    smoothstep(particle.depth, 0.08, 0.3);
}

/** A flat material whose instances fade one by one, through the attribute `aOpacity`. */
function createFadingMaterial(parameters: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    ...parameters,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aOpacity;\nvarying float vOpacity;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOpacity = aOpacity;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vOpacity;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vOpacity;');
  };
  return material;
}

function addOpacity(geometry: THREE.BufferGeometry, count: number): THREE.InstancedBufferAttribute {
  const opacity = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  opacity.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aOpacity', opacity);
  return opacity;
}

/** White, fading out from the middle. `falloff` lists the opacity at even steps towards the rim. */
function createGlowTexture(size: number, falloff: number[]): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) {
    const middle = size / 2;
    const gradient = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
    falloff.forEach((opacity, step) => {
      gradient.addColorStop(step / (falloff.length - 1), `rgba(255, 255, 255, ${opacity})`);
    });
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const matrix = new THREE.Matrix4();
const rotation = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const scale = new THREE.Vector3();
const position = new THREE.Vector3();

/* -------------------------------------------------------------------------- */
/* Rain                                                                        */
/* -------------------------------------------------------------------------- */

const RAIN_COUNT = 650;
const RAIN_SEEDS = createSeeds(RAIN_COUNT);
const RAIN_COLOR: Record<TimeOfDay, string> = { day: '#eef6ff', sunset: '#ffeee4', night: '#a9c4f2' };
const RAIN_OPACITY: Record<TimeOfDay, number> = { day: 0.85, sunset: 0.75, night: 0.6 };
/** Sideways movement per unit of fall. */
const RAIN_WIND = { x: 0.24, z: 0.07 };
const RAIN_TILT = new THREE.Quaternion().setFromUnitVectors(
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(RAIN_WIND.x, -1, RAIN_WIND.z).normalize(),
);
/** Falls per second. */
const RAIN_SPEED = 1.15;

/** One unit long and wide, with a tail that thins out towards the top. */
const RAIN_GEOMETRY = (() => {
  const geometry = new THREE.CylinderGeometry(0.16, 0.5, 1, 4, 1, true);
  const points = geometry.getAttribute('position');
  const colors = new Float32Array(points.count * 4).fill(1);
  for (let i = 0; i < points.count; i++) if (points.getY(i) > 0) colors[i * 4 + 3] = 0.08;
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  return geometry;
})();
const rainOpacity = addOpacity(RAIN_GEOMETRY, RAIN_COUNT);
const RAIN_MATERIAL = createFadingMaterial({ vertexColors: true });

function updateRain(mesh: THREE.InstancedMesh, cells: Cell[], view: View) {
  mesh.count = allocate(cells, RAIN_COUNT, (cell) => cell.rain);
  mesh.visible = mesh.count > 0;
  let index = 0;
  for (const cell of cells) {
    const strength = Math.min(1, cell.rain * 3);
    const length = Math.min(0.05 * view.distance, 0.45 * cell.height) * lerp(0.75, 1.3, cell.rain);
    const width = 0.0016 * view.distance * lerp(0.9, 1.3, cell.rain);
    for (let i = 0; i < cell.count; i++, index++) {
      placeFalling(cell, RAIN_SEEDS, index, view.time * RAIN_SPEED, view);
      const drift = (particle.fallen - 0.5) * cell.height;
      particle.position.x += RAIN_WIND.x * drift;
      particle.position.z += RAIN_WIND.z * drift;
      // Perspective would blow up the drops close to the lens.
      const size = lerp(0.35, 1, Math.min(1, particle.depth));
      scale.set(width * size, length * size, width * size);
      mesh.setMatrixAt(index, matrix.compose(particle.position, RAIN_TILT, scale));
      rainOpacity.setX(index, particle.opacity * strength);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  rainOpacity.needsUpdate = true;
}

/* -------------------------------------------------------------------------- */
/* Ripples                                                                     */
/* -------------------------------------------------------------------------- */

const RIPPLE_COUNT = 40;
const RIPPLE_GEOMETRY = new THREE.RingGeometry(0.84, 1, 28).rotateX(-Math.PI / 2);
const rippleOpacity = addOpacity(RIPPLE_GEOMETRY, RIPPLE_COUNT);
const RIPPLE_MATERIAL = createFadingMaterial({});

interface Ripple {
  x: number;
  y: number;
  z: number;
  /** 0 to 1 while it spreads. Negative while waiting for its turn. */
  age: number;
  duration: number;
}

const createRipples = (): Ripple[] =>
  Array.from({ length: RIPPLE_COUNT }, () => ({ x: 0, y: 0, z: 0, age: 1, duration: 1 }));

function updateRipples(mesh: THREE.InstancedMesh, ripples: Ripple[], cells: Cell[], view: View) {
  mesh.visible = allocate(cells, RIPPLE_COUNT, (cell) => Math.min(1, cell.rain * 1.5)) > 0;
  rippleOpacity.array.fill(0);
  let index = 0;
  for (const cell of cells) {
    const size = Math.min(0.017 * view.distance, 0.25 * cell.radius);
    for (let i = 0; i < cell.count; i++, index++) {
      const ripple = ripples[index];
      ripple.age += view.delta / ripple.duration;
      if (ripple.age >= 1) {
        const angle = random() * Math.PI * 2;
        const away = Math.sqrt(random()) * 0.8 * cell.radius;
        ripple.x = cell.x + Math.cos(angle) * away;
        ripple.z = cell.z + Math.sin(angle) * away;
        ripple.y = getTerrainElevationAt(ripple.x, ripple.z) + 0.04;
        ripple.age = -random() * 0.8;
        ripple.duration = 0.7 + random() * 0.5;
      }
      const age = Math.max(0, ripple.age);
      const radius = size * Math.max(0.001, age ** 0.6);
      matrix.makeScale(radius, 1, radius).setPosition(ripple.x, ripple.y, ripple.z);
      mesh.setMatrixAt(index, matrix);
      rippleOpacity.setX(index, 0.75 * (1 - age) * Math.min(1, age * 10) * Math.min(1, cell.rain * 2));
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  rippleOpacity.needsUpdate = true;
}

/* -------------------------------------------------------------------------- */
/* Snow                                                                        */
/* -------------------------------------------------------------------------- */

const SNOW_COUNT = 600;
const SNOW_SEEDS = createSeeds(SNOW_COUNT);
const SNOW_COLOR: Record<TimeOfDay, string> = { day: '#ffffff', sunset: '#fff4ee', night: '#dbe6ff' };
/** Falls per second. */
const SNOW_SPEED = 0.15;
/** Size of a flake as a share of the viewing distance. */
const SNOW_SIZE = 0.03;

const snowPositions = new THREE.BufferAttribute(new Float32Array(SNOW_COUNT * 3), 3);
const snowSizes = new THREE.BufferAttribute(new Float32Array(SNOW_COUNT), 1);
const SNOW_GEOMETRY = new THREE.BufferGeometry();
SNOW_GEOMETRY.setAttribute('position', snowPositions.setUsage(THREE.DynamicDrawUsage));
SNOW_GEOMETRY.setAttribute('aSize', snowSizes.setUsage(THREE.DynamicDrawUsage));

const SNOW_MATERIAL = new THREE.PointsMaterial({
  map: createGlowTexture(64, [1, 1, 0.92, 0.55, 0.24, 0.08, 0]),
  transparent: true,
  depthWrite: false,
  toneMapped: false,
});
SNOW_MATERIAL.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aSize;')
    .replace('gl_PointSize = size;', 'gl_PointSize = size * aSize;');
};

function updateSnow(points: THREE.Points, cells: Cell[], view: View) {
  const used = allocate(cells, SNOW_COUNT, (cell) => cell.snow);
  points.visible = used > 0;
  SNOW_GEOMETRY.setDrawRange(0, used);
  SNOW_MATERIAL.size = SNOW_SIZE * view.distance;
  let index = 0;
  for (const cell of cells) {
    for (let i = 0; i < cell.count; i++, index++) {
      placeFalling(cell, SNOW_SEEDS, index, view.time * SNOW_SPEED, view);
      const [phase, tempo] = [SNOW_SEEDS[index * 4] * 40, SNOW_SEEDS[index * 4 + 3]];
      const { x, y, z } = particle.position;
      const sway = 0.035 * cell.radius;
      snowPositions.setXYZ(
        index,
        x + Math.sin(view.time * (0.6 + tempo * 0.7) + phase) * sway + (particle.fallen - 0.5) * cell.height * 0.3,
        y,
        z + Math.cos(view.time * (0.4 + tempo * 0.6) + phase * 1.7) * sway * 0.7,
      );
      // Shrinks instead of fading, which looks the same for soft dots.
      const landing = Math.min(1, (1 - particle.fallen) * 12);
      snowSizes.setX(index, particle.opacity * landing * lerp(0.55, 1.25, phase % 1));
    }
  }
  snowPositions.needsUpdate = true;
  snowSizes.needsUpdate = true;
}

/* -------------------------------------------------------------------------- */
/* Mist                                                                        */
/* -------------------------------------------------------------------------- */

const MIST_COUNT = 48;
const MIST_SEEDS = createSeeds(MIST_COUNT);
const MIST_COLOR: Record<TimeOfDay, string> = { day: '#f3f8fb', sunset: '#f4ded6', night: '#7f93b8' };
const MIST_OPACITY: Record<TimeOfDay, number> = { day: 0.8, sunset: 0.7, night: 0.45 };
const MIST_TEXTURE = createGlowTexture(128, [0.8, 0.74, 0.6, 0.42, 0.25, 0.12, 0.04, 0]);
/** Height of the lowest puffs above the ground, and how much higher the others float. */
const MIST_CLEARANCE = 0.28;
const MIST_DEPTH = 1.9;

const MIST_GEOMETRY = new THREE.PlaneGeometry(1, 0.5);
const mistOpacity = addOpacity(MIST_GEOMETRY, MIST_COUNT);
const MIST_MATERIAL = createFadingMaterial({ map: MIST_TEXTURE, fog: false, side: THREE.DoubleSide });

function updateMist(mesh: THREE.InstancedMesh, cells: Cell[], view: View) {
  // Where zones compete, real fog goes before the light haze of rain and snow.
  const amountOf = ({ zone, mist }: Cell) => (zone ? mist ** 2 : Math.min(1, mist * 4));
  mesh.count = allocate(cells, MIST_COUNT, amountOf, MIN_MIST_SHARE);
  mesh.visible = mesh.count > 0;
  const yaw = Math.atan2(-view.direction.x, -view.direction.z);
  /** Slope at which a puff faces the camera, as the sine of its angle to the ground. */
  const facing = Math.hypot(view.direction.x, view.direction.z);
  let index = 0;
  for (const cell of cells) {
    for (let i = 0; i < cell.count; i++, index++) {
      const [seedX, seedY, seedZ, seedW] = MIST_SEEDS.subarray(index * 4, index * 4 + 4);
      const x = wrap(seedX * 2 - cell.shiftX + view.time * (0.018 + 0.03 * seedY));
      const z = wrap(seedZ * 2 - cell.shiftZ + Math.sin(view.time * 0.12 + seedW * 9) * 0.05);
      const height = MIST_CLEARANCE + seedY * Math.min(MIST_DEPTH, view.distance * 0.4);
      position.set(cell.x + x * cell.radius, cell.groundY + height, cell.z + z * cell.radius);
      // The few puffs of a distant zone have to cover it.
      const width = cell.radius * lerp(1.25, 0.6, Math.min(1, cell.coverage)) * (0.7 + 0.6 * seedW);

      // Wide puffs lie flatter, or the ground would cut them off in a straight line.
      const slope = Math.asin(Math.min(facing, height / (width * 0.25), 1));
      rotation.setFromEuler(euler.set(slope - Math.PI / 2, yaw, 0));
      mesh.setMatrixAt(index, matrix.compose(position, rotation, scale.setScalar(width)));

      const depth = position.distanceTo(view.camera.position) / view.distance;
      const breath = 0.82 + 0.18 * Math.sin(view.time * 0.4 + seedW * 20);
      mistOpacity.setX(
        index,
        cell.mist * breath * (1 - smoothstep(Math.hypot(x, z), 0.6, 1)) * smoothstep(depth, 0.25, 0.7),
      );
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  mistOpacity.needsUpdate = true;
}

/* -------------------------------------------------------------------------- */
/* Lightning                                                                   */
/* -------------------------------------------------------------------------- */

type Point = [x: number, y: number];

/** Upright ribbon along a path, `opacity` in the middle and `edgeOpacity` at both edges. */
function createRibbon(path: Point[], width: number, opacity: number, edgeOpacity: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const add = ([x, y]: Point, side: number) => {
    positions.push(x + side * width * lerp(0.45, 1, clamp(y, 0, 1)), y, 0);
    colors.push(1, 1, 1, side === 0 ? opacity : edgeOpacity);
  };
  path.slice(1).forEach((to, index) => {
    const from = path[index];
    for (const side of [-1, 1]) {
      add(from, 0);
      add(from, side);
      add(to, side);
      add(from, 0);
      add(to, side);
      add(to, 0);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  return geometry;
}

/** One unit tall and standing on the ground, with a few side branches. */
function createBolt(seed: number): THREE.BufferGeometry {
  const next = seededRandom(seed);
  const STEPS = 11;
  const trunk: Point[] = [[0, 0]];
  for (let step = 1; step <= STEPS; step++) {
    trunk.push([trunk[step - 1][0] + (next() - 0.5) * 0.16, step / STEPS]);
  }
  const branches = [3, 5, 7, 9].map((start, index) => {
    const side = index % 2 === 0 ? 1 : -1;
    const branch: Point[] = [trunk[start]];
    for (let step = 0; step < 4; step++) {
      const [x, y] = branch[step];
      branch.push([x + side * (0.02 + next() * 0.07), y - 0.03 - next() * 0.045]);
    }
    return branch;
  });
  return mergeGeometries([
    createRibbon(trunk, 0.05, 0.45, 0),
    createRibbon(trunk, 0.0085, 1, 0.9),
    ...branches.map((branch) => createRibbon(branch, 0.0045, 0.85, 0.7)),
  ]);
}

const BOLTS = [createBolt(3), createBolt(11), createBolt(29)];
const BOLT_MATERIAL = new THREE.MeshBasicMaterial({
  color: '#f1f5ff',
  vertexColors: true,
  transparent: true,
  depthWrite: false,
  toneMapped: false,
  fog: false,
  side: THREE.DoubleSide,
});
const FLASH_GEOMETRY = new THREE.PlaneGeometry(1, 1);
const FLASH_MATERIAL = new THREE.MeshBasicMaterial({
  map: MIST_TEXTURE,
  color: '#a9c0ff',
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
  toneMapped: false,
  fog: false,
});

/** Brightness of the ambient light at the height of a flash. */
const FLASH_LIGHT: Record<TimeOfDay, number> = { day: 1.9, sunset: 1.7, night: 1.5 };
const FLASH_DURATION = 0.75;
/** Height of a bolt as a share of its cell, low enough to stay in the picture. */
const BOLT_HEIGHT = 0.62;

/** Two flickers: a short one, then a longer afterglow. */
function getFlash(age: number): number {
  if (age >= FLASH_DURATION) return 0;
  return age < 0.13 ? Math.exp(-age / 0.05) : 0.85 * Math.exp(-(age - 0.13) / 0.14);
}

interface Lightning {
  /** Seconds until the next strike. */
  wait: number;
  age: number;
  /** Share of the view that the flash lights up. */
  power: number;
}

interface LightningParts {
  bolt: THREE.Mesh;
  flash: THREE.Mesh;
  light: THREE.AmbientLight;
}

function updateLightning(
  lightning: Lightning,
  { bolt, flash, light }: LightningParts,
  cells: Cell[],
  view: View,
  brightness: number,
) {
  const storms = cells.filter(({ storm, visibility }) => storm > 0.5 && visibility > 0.05);
  lightning.age += view.delta;
  if (storms.length > 0) lightning.wait -= view.delta;
  if (lightning.wait <= 0 && storms.length > 0) {
    const cell = storms[Math.floor(random() * storms.length)];
    lightning.wait = 3.5 + random() * 4.5;
    lightning.age = 0;
    lightning.power = clamp(cell.coverage * 1.5, 0.15, 1);

    const angle = random() * Math.PI * 2;
    const away = Math.sqrt(random()) * 0.4 * cell.radius;
    // Strikes behind the target when the storm fills the view, so that the bolt stays in the picture.
    const back = 0.12 * cell.radius * cell.coverage;
    const x = cell.x + Math.cos(angle) * away + view.direction.x * back;
    const z = cell.z + Math.sin(angle) * away + view.direction.z * back;
    bolt.geometry = BOLTS[Math.floor(random() * BOLTS.length)];
    bolt.position.set(x, getTerrainElevationAt(x, z), z);
    const height = cell.height * BOLT_HEIGHT;
    bolt.scale.setScalar(height);
    bolt.rotation.y = Math.atan2(view.camera.position.x - x, view.camera.position.z - z);
    flash.position.set(x, bolt.position.y + height * 0.85, z);
    flash.scale.setScalar(height * 3);
  }

  const glow = getFlash(lightning.age);
  bolt.visible = flash.visible = glow > 0.01;
  BOLT_MATERIAL.opacity = Math.min(1, glow * 1.6);
  FLASH_MATERIAL.opacity = glow * 0.4 * Math.min(1, brightness);
  flash.quaternion.copy(view.camera.quaternion);
  light.intensity = glow * lightning.power * brightness;
}

/* -------------------------------------------------------------------------- */
/* Badges                                                                      */
/* -------------------------------------------------------------------------- */

const BADGE_LOOK: Record<TimeOfDay, string> = {
  day: 'bg-white/75 text-slate-800 ring-white/90',
  sunset: 'bg-orange-50/75 text-stone-800 ring-white/80',
  night: 'bg-slate-900/65 text-slate-50 ring-white/20',
};
const BADGE_PRECIP: Record<TimeOfDay, string> = {
  day: 'text-sky-700',
  sunset: 'text-sky-800',
  night: 'text-sky-300',
};

/** Pixels up to the badge where the usual 32 would cover the name of the place. */
const BADGE_LIFT: Partial<Record<WeatherZoneId, number>> = { jeju: -54, kansai: -48 };

interface WeatherBadgesProps {
  snapshot: RegionalWeatherSnapshot;
  hourIndex: number;
  timeOfDay: TimeOfDay;
  locale: Locale;
}

function WeatherBadges({ snapshot, hourIndex, timeOfDay, locale }: WeatherBadgesProps) {
  return (
    <>
      {WEATHER_ZONES.map((zone) => {
        const { id, coords: [x, y, z] } = zone;
        // Zones that could not be loaded have no weather.
        const point = getZoneWeatherAtHour(snapshot, id, hourIndex);
        if (!point) return null;
        const { condition, tempC, precipMm } = point;
        return (
          <Html
            key={id}
            position={[x, y + 0.1, z]}
            center
            wrapperClass="pointer-events-none"
            pointerEvents="none"
            zIndexRange={[9, 5]}
          >
            {/* Raised by pixels rather than scene units, to clear the city's name at any zoom. */}
            <div
              style={{ transform: `translateY(${BADGE_LIFT[id] ?? -32}px)` }}
              className={`pointer-events-none flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-bold whitespace-nowrap tabular-nums shadow-md ring-1 backdrop-blur-sm select-none ${BADGE_LOOK[timeOfDay]}`}
            >
              <span className="sr-only">
                {localizedZoneName(zone, locale)} {translate(locale, `weather.${condition}`)}
              </span>
              <span aria-hidden="true">{WEATHER_META[condition].emoji}</span>
              <span>{Math.round(tempC)}°C</span>
              {precipMm >= 0.2 && (
                <span className={`text-[9px] font-semibold ${BADGE_PRECIP[timeOfDay]}`}>{precipMm.toFixed(1)}mm</span>
              )}
            </div>
          </Html>
        );
      })}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Scene                                                                       */
/* -------------------------------------------------------------------------- */

/** Keeps the weather from leaping after a dropped frame or a backgrounded tab. */
const MAX_FRAME_DELTA = 0.1;

const view: View = {
  camera: new THREE.PerspectiveCamera(),
  target: new THREE.Vector3(),
  direction: new THREE.Vector3(),
  distance: 1,
  time: 0,
  delta: 0,
};

function ActiveWeather({
  weatherMode,
  manualWeather,
  weatherSnapshot,
  weatherHourIndex,
  showWeatherBadges,
  timeOfDay,
  locale,
}: WeatherEffectsProps) {
  const [cells] = useState(() => SOURCES.map(createCell));
  const [ripples] = useState(createRipples);
  const lightning = useRef<Lightning>({ wait: 1.2, age: FLASH_DURATION, power: 1 });
  const [isCalm] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const rain = useRef<THREE.InstancedMesh>(null);
  const rippleRings = useRef<THREE.InstancedMesh>(null);
  const snow = useRef<THREE.Points>(null);
  const mist = useRef<THREE.InstancedMesh>(null);
  const bolt = useRef<THREE.Mesh>(null);
  const flash = useRef<THREE.Mesh>(null);
  const flashLight = useRef<THREE.AmbientLight>(null);

  const amounts = useMemo(
    () =>
      SOURCES.map((zone) => {
        if (!zone) return weatherMode === 'manual' ? AMOUNTS[manualWeather] : DRY;
        if (weatherMode !== 'live') return DRY;
        const point = getZoneWeatherAtHour(weatherSnapshot, zone.id, weatherHourIndex);
        return point ? AMOUNTS[point.condition] : DRY;
      }),
    [weatherMode, manualWeather, weatherSnapshot, weatherHourIndex],
  );

  useFrame((state, rawDelta) => {
    view.camera = state.camera;
    getViewTarget(state, view.target);
    state.camera.getWorldDirection(view.direction);
    view.distance = Math.max(0.1, state.camera.position.distanceTo(view.target));
    view.time = state.clock.elapsedTime;
    view.delta = Math.min(rawDelta, MAX_FRAME_DELTA);
    cells.forEach((cell, index) => updateCell(cell, amounts[index], view));

    if (rain.current) {
      RAIN_MATERIAL.color.set(RAIN_COLOR[timeOfDay]);
      RAIN_MATERIAL.opacity = RAIN_OPACITY[timeOfDay];
      updateRain(rain.current, cells, view);
    }
    if (rippleRings.current) {
      RIPPLE_MATERIAL.color.set(RAIN_COLOR[timeOfDay]);
      RIPPLE_MATERIAL.opacity = RAIN_OPACITY[timeOfDay];
      updateRipples(rippleRings.current, ripples, cells, view);
    }
    if (snow.current) {
      SNOW_MATERIAL.color.set(SNOW_COLOR[timeOfDay]);
      updateSnow(snow.current, cells, view);
    }
    if (mist.current) {
      MIST_MATERIAL.color.set(MIST_COLOR[timeOfDay]);
      MIST_MATERIAL.opacity = MIST_OPACITY[timeOfDay];
      updateMist(mist.current, cells, view);
    }
    if (bolt.current && flash.current && flashLight.current) {
      const parts = { bolt: bolt.current, flash: flash.current, light: flashLight.current };
      updateLightning(lightning.current, parts, cells, view, isCalm ? 0.2 : FLASH_LIGHT[timeOfDay]);
    }
  });

  return (
    <>
      <instancedMesh
        ref={mist}
        args={[MIST_GEOMETRY, MIST_MATERIAL, MIST_COUNT]}
        renderOrder={4}
        frustumCulled={false}
      />
      <instancedMesh
        ref={rippleRings}
        args={[RIPPLE_GEOMETRY, RIPPLE_MATERIAL, RIPPLE_COUNT]}
        renderOrder={5}
        frustumCulled={false}
      />
      <mesh ref={flash} geometry={FLASH_GEOMETRY} material={FLASH_MATERIAL} renderOrder={6} visible={false} />
      <mesh ref={bolt} geometry={BOLTS[0]} material={BOLT_MATERIAL} renderOrder={7} visible={false} />
      <instancedMesh
        ref={rain}
        args={[RAIN_GEOMETRY, RAIN_MATERIAL, RAIN_COUNT]}
        renderOrder={8}
        frustumCulled={false}
      />
      <points ref={snow} geometry={SNOW_GEOMETRY} material={SNOW_MATERIAL} renderOrder={8} frustumCulled={false} />
      {/* Ambient, because one more directional light would make three.js recompile every material. */}
      <ambientLight ref={flashLight} color="#cddcff" intensity={0} />

      {showWeatherBadges && weatherMode === 'live' && weatherSnapshot && (
        <WeatherBadges
          snapshot={weatherSnapshot}
          hourIndex={weatherHourIndex}
          timeOfDay={timeOfDay}
          locale={locale}
        />
      )}
    </>
  );
}

/** Rain, snow, mist, lightning and temperatures. Memoized because the tour re-renders the scene every frame. */
export const WeatherEffects = memo(function WeatherEffects(props: WeatherEffectsProps) {
  return props.weatherMode === 'off' ? null : <ActiveWeather {...props} />;
});
