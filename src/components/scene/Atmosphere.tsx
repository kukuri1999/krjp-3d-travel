import { useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TimeOfDay } from '../../types/trip';
import { WEATHER_META } from '../../utils/weather';
import type { WeatherCondition } from '../../utils/weather';
import { seededRandom } from './Landmarks';

export interface AtmosphereProps {
  timeOfDay: TimeOfDay;
  /** Weather that tints the light, the sky, the fog and the clouds. Null is the plain, sunlit diorama. */
  activeWeather?: WeatherCondition | null;
}

type Direction = [x: number, y: number, z: number];

interface SkyPalette {
  /** Horizon color, shared by the background, the fog and the bottom of the sky dome. */
  horizon: string;
  zenith: string;
  /** Band of light just above the horizon. `towardsSun` gathers it around the sun: 0 all around, 1 on its side only. */
  glow: { color: string; strength: number; towardsSun: number };
  ambient: [color: string, intensity: number];
  hemisphere: [sky: string, ground: string, intensity: number];
  /** `direction` points from the ground towards the sun. */
  sun: { color: string; intensity: number; direction: Direction };
  /** Light from behind the scene, without shadows, that draws a bright edge along ridges and roofs. */
  rim: { color: string; intensity: number; direction: Direction };
  /** `belly` tints the underside, `glow` is light scattered inside of the cloud. */
  cloud: { crown: string; belly: string; glow: string };
}

const PALETTES: Record<TimeOfDay, SkyPalette> = {
  day: {
    horizon: '#ccecff',
    zenith: '#6fbff5',
    glow: { color: '#fff6e2', strength: 0.45, towardsSun: 0 },
    ambient: ['#ffffff', 0.42],
    hemisphere: ['#d2ecff', '#d6e2b2', 0.95],
    sun: { color: '#ffeecb', intensity: 2.85, direction: [13, 24, 13] },
    rim: { color: '#ffd9a0', intensity: 0.6, direction: [-10, 8, -20] },
    cloud: { crown: '#ffffff', belly: '#c3d8ea', glow: '#76858f' },
  },
  sunset: {
    horizon: '#ffbe98',
    zenith: '#b877b4',
    glow: { color: '#ffc983', strength: 0.7, towardsSun: 0.85 },
    ambient: ['#ffdccb', 0.42],
    hemisphere: ['#f8cbd3', '#93689c', 1.0],
    sun: { color: '#ffb277', intensity: 3.1, direction: [-22, 11, 7] },
    rim: { color: '#cf98f2', intensity: 0.55, direction: [18, 8, -14] },
    cloud: { crown: '#ffe3cf', belly: '#cf86a4', glow: '#5e2b38' },
  },
  night: {
    horizon: '#2a4478',
    zenith: '#050a1c',
    glow: { color: '#4a6bab', strength: 0.4, towardsSun: 0 },
    ambient: ['#9db0ea', 0.36],
    hemisphere: ['#93a9e8', '#2b3560', 0.88],
    sun: { color: '#dbe6ff', intensity: 1.45, direction: [-11, 23, 9] },
    rim: { color: '#86a4ff', intensity: 0.5, direction: [14, 8, -18] },
    cloud: { crown: '#aab6d4', belly: '#4a5684', glow: '#181f34' },
  },
};

/** Stays inside the far plane (450) because the dome travels with the camera. */
const SKY_RADIUS = 400;

/** Clear up to the farthest zoom, then hazy enough to hide the end of the ocean. */
const FOG_NEAR = 95;
const FOG_FAR = 360;

/* -------------------------------------------------------------------------- */
/* Weather                                                                     */
/* -------------------------------------------------------------------------- */

type ByTime<T> = Record<TimeOfDay, T>;

/** How a kind of weather changes a palette. */
interface WeatherMood {
  /** Color of the horizon and the fog. */
  haze: ByTime<string>;
  /** Share of the sky that is overcast, 0..1. Also hides the setting sun and the stars. */
  overcast: number;
  /** Factors on the light of the palette. */
  sun: number;
  ambient: number;
  hemisphere: number;
  /** Where the fog starts and ends, in multiples of the viewing distance, so that it shows at any zoom. */
  fog: [near: number, far: number];
  /** Factor on the size of the clouds. */
  cover: number;
}

const GREY_HAZE: ByTime<string> = { day: '#c3d3df', sunset: '#d8b2a3', night: '#26385c' };

const WEATHER_MOODS: Record<Exclude<WeatherCondition, 'clear'>, WeatherMood> = {
  partly_cloudy: { haze: GREY_HAZE, overcast: 0.25, sun: 0.9, ambient: 1.04, hemisphere: 1.02, fog: [0.95, 6], cover: 1.1 },
  cloudy: { haze: GREY_HAZE, overcast: 0.8, sun: 0.66, ambient: 1.1, hemisphere: 1.04, fog: [0.9, 4.2], cover: 1.28 },
  fog: {
    haze: { day: '#d8e4ec', sunset: '#d4b8b0', night: '#1b2738' },
    overcast: 1,
    sun: 0.5,
    ambient: 1.2,
    hemisphere: 1.1,
    fog: [0.36, 1.65],
    cover: 1.1,
  },
  rain: {
    haze: { day: '#a3b5c4', sunset: '#b39a9c', night: '#1a2438' },
    overcast: 1,
    sun: 0.44,
    ambient: 1,
    hemisphere: 0.84,
    fog: [0.45, 2.6],
    cover: 1.3,
  },
  heavy_rain: {
    haze: { day: '#8b9dad', sunset: '#9a838a', night: '#151e30' },
    overcast: 1,
    sun: 0.3,
    ambient: 0.92,
    hemisphere: 0.7,
    fog: [0.35, 2.15],
    cover: 1.42,
  },
  thunder: {
    haze: { day: '#74859a', sunset: '#806c7c', night: '#10182a' },
    overcast: 1,
    sun: 0.22,
    ambient: 0.85,
    hemisphere: 0.6,
    fog: [0.35, 2.3],
    cover: 1.45,
  },
  snow: {
    haze: { day: '#dce8f5', sunset: '#dcc6cf', night: '#273754' },
    overcast: 1,
    sun: 0.66,
    ambient: 1.12,
    hemisphere: 1.2,
    fog: [0.42, 2.4],
    cover: 1.2,
  },
  sleet: {
    haze: { day: '#c6d5e3', sunset: '#c7b0b8', night: '#202e49' },
    overcast: 1,
    sun: 0.52,
    ambient: 1.08,
    hemisphere: 1,
    fog: [0.45, 2.5],
    cover: 1.28,
  },
};

const STORM_CLOUDS: ByTime<SkyPalette['cloud']> = {
  day: { crown: '#8a97a6', belly: '#4f5b6b', glow: '#262d36' },
  sunset: { crown: '#8c8792', belly: '#4b4858', glow: '#221e28' },
  night: { crown: '#4b566c', belly: '#20283a', glow: '#0a0e17' },
};
const SNOW_CLOUDS: ByTime<SkyPalette['cloud']> = {
  day: { crown: '#e3edf8', belly: '#a3b8ce', glow: '#5d6e80' },
  sunset: { crown: '#ecd9e0', belly: '#a98fae', glow: '#4d3645' },
  night: { crown: '#8d9dc0', belly: '#3c4a70', glow: '#141c30' },
};

/** Sunlight that made it through a layer of cloud. */
const OVERCAST_SUN = '#dfe8f2';
/** The moon is dim already, so overcast nights keep this share of the light they would lose. */
const NIGHT_SUN_KEPT = 0.4;

const LOOK_COLORS = [
  'horizon',
  'zenith',
  'glow',
  'ambient',
  'hemisphereSky',
  'hemisphereGround',
  'sun',
  'rim',
  'cloudCrown',
  'cloudBelly',
  'cloudGlow',
] as const;
const LOOK_LEVELS = [
  'glowStrength',
  'glowTowardsSun',
  'ambientIntensity',
  'hemisphereIntensity',
  'sunIntensity',
  'rimIntensity',
  /** 0 for the distant fog of clear weather, 1 for the fog that follows the viewing distance. */
  'haze',
  'fogNear',
  'fogFar',
  /** Visibility of the setting sun and the stars. */
  'skyLights',
  'cloudCover',
] as const;

/** Everything that eases from one kind of weather to the next. */
type Look = Record<(typeof LOOK_COLORS)[number], THREE.Color> & Record<(typeof LOOK_LEVELS)[number], number>;

function createLook(timeOfDay: TimeOfDay, weather: WeatherCondition | null): Look {
  const { horizon, zenith, glow, ambient, hemisphere, sun, rim, cloud } = PALETTES[timeOfDay];
  const look: Look = {
    horizon: new THREE.Color(horizon),
    zenith: new THREE.Color(zenith),
    glow: new THREE.Color(glow.color),
    ambient: new THREE.Color(ambient[0]),
    hemisphereSky: new THREE.Color(hemisphere[0]),
    hemisphereGround: new THREE.Color(hemisphere[1]),
    sun: new THREE.Color(sun.color),
    rim: new THREE.Color(rim.color),
    cloudCrown: new THREE.Color(cloud.crown),
    cloudBelly: new THREE.Color(cloud.belly),
    cloudGlow: new THREE.Color(cloud.glow),
    glowStrength: glow.strength,
    glowTowardsSun: glow.towardsSun,
    ambientIntensity: ambient[1],
    hemisphereIntensity: hemisphere[2],
    sunIntensity: sun.intensity,
    rimIntensity: rim.intensity,
    haze: 0,
    fogNear: 1,
    fogFar: 4,
    skyLights: 1,
    cloudCover: 1,
  };
  if (!weather || weather === 'clear') return look;

  const mood = WEATHER_MOODS[weather];
  const { overcast } = mood;
  const haze = new THREE.Color(mood.haze[timeOfDay]);
  look.horizon.lerp(haze, overcast);
  look.zenith.lerp(haze.clone().multiplyScalar(0.7), overcast);
  look.sun.lerp(new THREE.Color(OVERCAST_SUN), overcast * 0.6);

  const isWintry = weather === 'snow' || weather === 'sleet';
  if (isWintry) look.hemisphereSky.lerp(new THREE.Color('#eaf3ff'), 0.4);
  const clouds = (isWintry ? SNOW_CLOUDS : STORM_CLOUDS)[timeOfDay];
  const cloudTint = isWintry ? 0.85 : WEATHER_META[weather].cloudDarkness;
  look.cloudCrown.lerp(new THREE.Color(clouds.crown), cloudTint);
  look.cloudBelly.lerp(new THREE.Color(clouds.belly), cloudTint);
  look.cloudGlow.lerp(new THREE.Color(clouds.glow), cloudTint);

  look.glowStrength *= 1 - overcast;
  look.ambientIntensity *= mood.ambient;
  look.hemisphereIntensity *= mood.hemisphere;
  look.sunIntensity *= timeOfDay === 'night' ? THREE.MathUtils.lerp(mood.sun, 1, NIGHT_SUN_KEPT) : mood.sun;
  look.rimIntensity *= 1 - overcast * 0.6;
  look.haze = 1;
  [look.fogNear, look.fogFar] = mood.fog;
  look.skyLights = 1 - overcast;
  look.cloudCover = mood.cover;
  return look;
}

/** Moves a look towards another one: `share` 1 gets there at once. */
function easeLook(look: Look, target: Look, share: number) {
  for (const key of LOOK_COLORS) look[key].lerp(target[key], share);
  for (const key of LOOK_LEVELS) look[key] = THREE.MathUtils.lerp(look[key], target[key], share);
}

/** Speed at which the weather changes, per second. */
const WEATHER_EASING = 2.2;

const groundDirection = new THREE.Vector3();

/** Point that the camera looks at: the target of the controls, or else the ground ahead. */
export function getViewTarget({ camera, controls }: RootState, result: THREE.Vector3): THREE.Vector3 {
  const target = (controls as { target?: THREE.Vector3 } | null)?.target;
  if (target) return result.copy(target);
  camera.getWorldDirection(groundDirection);
  const distance = camera.position.y / Math.max(0.15, -groundDirection.y);
  return result.copy(camera.position).addScaledVector(groundDirection, distance);
}

/* -------------------------------------------------------------------------- */
/* Sky dome                                                                    */
/* -------------------------------------------------------------------------- */

const SKY_GEOMETRY = new THREE.SphereGeometry(SKY_RADIUS, 48, 32);

/**
 * Gradient dome behind everything. Fog and background colors bypass tone mapping, so the dome must too,
 * otherwise it would meet the foggy ocean in a visible seam.
 */
const SKY_MATERIAL = new THREE.ShaderMaterial({
  uniforms: {
    uHorizon: { value: new THREE.Color() },
    uZenith: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
    uGlowStrength: { value: 0 },
    uGlowTowardsSun: { value: 0 },
    uAzimuth: { value: new THREE.Vector2() },
  },
  vertexShader: `
    varying vec3 vDirection;
    void main() {
      vDirection = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform vec3 uHorizon;
    uniform vec3 uZenith;
    uniform vec3 uGlow;
    uniform float uGlowStrength;
    uniform float uGlowTowardsSun;
    uniform vec2 uAzimuth;
    varying vec3 vDirection;
    void main() {
      vec3 direction = normalize(vDirection);
      vec3 color = mix(uHorizon, uZenith, smoothstep(0.04, 0.75, direction.y));
      // Starts from nothing at the horizon itself, which has to match the fog.
      float height = smoothstep(0.0, 0.07, direction.y) * (1.0 - smoothstep(0.07, 0.42, direction.y));
      float facing = max(0.0, dot(direction.xz, uAzimuth));
      color = mix(color, uGlow, height * uGlowStrength * mix(1.0, facing * facing, uGlowTowardsSun));
      gl_FragColor = vec4(color, 1.0);
      #include <colorspace_fragment>
    }`,
  side: THREE.BackSide,
  depthWrite: false,
});

/* -------------------------------------------------------------------------- */
/* Setting sun and stars                                                       */
/* -------------------------------------------------------------------------- */

/** Both hang just inside the sky dome. */
const SKY_OBJECT_DISTANCE = SKY_RADIUS * 0.94;
/** The camera never looks up by more than about 13 degrees, so everything stays low. */
const SUN_ELEVATION = THREE.MathUtils.degToRad(5);
const HALO_RADIUS = SKY_OBJECT_DISTANCE * Math.tan(THREE.MathUtils.degToRad(15));

/** Drawn on black, for additive blending: a bright disc inside of a wide, soft halo. */
function createSunTexture(): THREE.CanvasTexture {
  const SIZE = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (context) {
    const middle = SIZE / 2;
    const halo = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
    halo.addColorStop(0, '#ffe9b8');
    halo.addColorStop(0.115, '#ffdf9e');
    halo.addColorStop(0.135, '#8f3a35');
    halo.addColorStop(0.3, '#4c1c20');
    halo.addColorStop(0.6, '#1a090d');
    halo.addColorStop(1, '#000000');
    context.fillStyle = halo;
    context.fillRect(0, 0, SIZE, SIZE);
    // Gone below the horizon, where the edge of the ocean would cut through it.
    const haze = context.createLinearGradient(0, middle * 1.12, 0, middle * 1.42);
    haze.addColorStop(0, 'rgba(0, 0, 0, 0)');
    haze.addColorStop(1, 'rgba(0, 0, 0, 1)');
    context.fillStyle = haze;
    context.fillRect(0, middle, SIZE, middle);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const SETTING_SUN_GEOMETRY = (() => {
  const [x, , z] = PALETTES.sunset.sun.direction;
  const geometry = new THREE.PlaneGeometry(HALO_RADIUS * 2, HALO_RADIUS * 2);
  geometry.translate(0, 0, -SKY_OBJECT_DISTANCE);
  geometry.rotateX(SUN_ELEVATION);
  geometry.rotateY(Math.atan2(-x, -z));
  return geometry;
})();

const SETTING_SUN_MATERIAL = new THREE.MeshBasicMaterial({
  map: createSunTexture(),
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
  fog: false,
  toneMapped: false,
});

const STAR_COUNT = 2600;

const STAR_GEOMETRY = (() => {
  const random = seededRandom(7);
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  /** x: size in pixels, y: phase, z: speed of the twinkling. */
  const stars = new Float32Array(STAR_COUNT * 3);
  const tones = ['#ffffff', '#cfdcff', '#aebfff', '#ffe9c9'].map((tone) => new THREE.Color(tone));
  for (let i = 0; i < STAR_COUNT; i++) {
    // Denser towards the horizon, the only part of the sky that comes into view.
    const y = 0.015 + 0.98 * random() ** 2.2;
    const angle = random() * Math.PI * 2;
    const ring = Math.sqrt(1 - Math.min(1, y * y));
    positions.set([Math.cos(angle) * ring, y, Math.sin(angle) * ring].map((value) => value * SKY_OBJECT_DISTANCE), i * 3);
    tones[Math.floor(random() * tones.length)].toArray(colors, i * 3);
    stars.set([1.3 + 2.7 * random() ** 5, random() * Math.PI * 2, 0.5 + random() * 1.4], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aStar', new THREE.BufferAttribute(stars, 3));
  return geometry;
})();

const STAR_MATERIAL = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 }, uVisibility: { value: 1 } },
  vertexShader: `
    attribute vec3 color;
    attribute vec3 aStar;
    uniform float uTime;
    uniform float uPixelRatio;
    varying vec3 vColor;
    void main() {
      float twinkle = 0.72 + 0.28 * sin(uTime * aStar.z + aStar.y);
      // Dimmed by the haze close to the horizon.
      float height = smoothstep(0.01, 0.12, normalize(position).y);
      vColor = color * twinkle * mix(0.3, 1.0, height);
      gl_PointSize = aStar.x * uPixelRatio * (0.85 + 0.15 * twinkle);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform float uVisibility;
    varying vec3 vColor;
    void main() {
      float glow = 1.0 - smoothstep(0.1, 0.5, distance(gl_PointCoord, vec2(0.5)));
      gl_FragColor = vec4(vColor * glow * uVisibility, 1.0);
      #include <colorspace_fragment>
    }`,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
});

function Stars() {
  const pixelRatio = useThree(({ viewport }) => viewport.dpr);

  useFrame(({ clock }) => {
    STAR_MATERIAL.uniforms.uTime.value = clock.elapsedTime;
    STAR_MATERIAL.uniforms.uPixelRatio.value = pixelRatio;
  });

  return <points geometry={STAR_GEOMETRY} material={STAR_MATERIAL} renderOrder={-9} frustumCulled={false} />;
}

/* -------------------------------------------------------------------------- */
/* Clouds                                                                      */
/* -------------------------------------------------------------------------- */

type Puff = [x: number, y: number, z: number, radius: number];

/** Clouds sit on a level base: anything that hangs below this height is pressed flat. */
const CLOUD_BASE_Y = -0.22;

function createCloud(puffs: Puff[]): THREE.BufferGeometry {
  const cloud = mergeGeometries(
    puffs.map(([x, y, z, radius]) => {
      const puff = new THREE.IcosahedronGeometry(radius, radius > 0.4 ? 3 : 2);
      puff.scale(1, 0.84, 1);
      puff.translate(x, y, z);
      return puff;
    }),
  );
  const position = cloud.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const below = CLOUD_BASE_Y - position.getY(i);
    if (below > 0) position.setY(i, CLOUD_BASE_Y - below * 0.3);
  }
  return cloud;
}

/** Each one is a broad, low bank, a row of billows on top of it, and a few small wisps at its edges. */
const CLOUD_SHAPES = [
  createCloud([
    [0, 0, 0, 0.8],
    [0.95, -0.06, 0.12, 0.62],
    [-0.95, -0.04, -0.05, 0.66],
    [0.4, -0.05, 0.55, 0.52],
    [-0.45, -0.08, 0.5, 0.48],
    [0.12, 0.42, -0.06, 0.62],
    [-0.52, 0.34, -0.1, 0.46],
    [0.66, 0.3, 0, 0.42],
    [0.2, 0.78, -0.1, 0.36],
    [1.58, -0.16, 0.02, 0.36],
    [-1.6, -0.14, 0.1, 0.4],
    [1.98, -0.2, 0.08, 0.19],
    [-2.02, -0.2, 0.02, 0.2],
  ]),
  createCloud([
    [-0.42, 0, 0, 0.68],
    [0.5, 0.04, 0, 0.74],
    [1.22, -0.08, 0.05, 0.48],
    [-1.14, -0.1, 0, 0.44],
    [0.05, -0.08, 0.5, 0.5],
    [0.62, 0.46, -0.05, 0.5],
    [0.05, 0.36, -0.1, 0.44],
    [-0.5, 0.38, 0, 0.36],
    [0.88, -0.14, 0.42, 0.32],
    [1.68, -0.18, 0.1, 0.24],
    [-1.55, -0.18, 0.05, 0.22],
  ]),
  createCloud([
    [0, 0, 0, 0.6],
    [0.7, -0.06, 0.05, 0.46],
    [-0.68, -0.06, 0, 0.44],
    [0.1, -0.08, 0.38, 0.42],
    [0.16, 0.34, -0.04, 0.4],
    [-0.3, 0.26, 0, 0.32],
    [1.12, -0.16, 0.08, 0.24],
    [-1.08, -0.16, 0.06, 0.22],
  ]),
];

interface CloudLane {
  shape: number;
  /** The cloud drifts from the first x to the second one, then starts over. */
  range: [west: number, east: number];
  y: number;
  z: number;
  scale: number;
  speed: number;
  /** Progress along the range at the start, 0..1. */
  start: number;
}

/** Lanes stay over open sea, so clouds frame the map without hiding any pin. */
const CLOUD_LANES: CloudLane[] = [
  // East Sea
  { shape: 0, range: [3, 40], y: 5.4, z: -13, scale: 1.7, speed: 0.34, start: 0.15 },
  { shape: 1, range: [2, 44], y: 6.6, z: -19, scale: 2.1, speed: 0.26, start: 0.55 },
  { shape: 2, range: [4, 32], y: 4.6, z: -8, scale: 1.3, speed: 0.4, start: 0.7 },
  { shape: 1, range: [-2, 46], y: 7.6, z: -27, scale: 2.5, speed: 0.22, start: 0.3 },
  // Yellow Sea
  { shape: 2, range: [-48, -22], y: 5, z: -9, scale: 1.7, speed: 0.3, start: 0.6 },
  { shape: 0, range: [-54, -22], y: 6, z: 3, scale: 2, speed: 0.24, start: 0.35 },
  // East China Sea and the Pacific south of Honshu
  { shape: 1, range: [-46, -9], y: 4.6, z: 21, scale: 1.8, speed: 0.32, start: 0.7 },
  { shape: 0, range: [-30, 34], y: 4.2, z: 33, scale: 1.7, speed: 0.28, start: 0.4 },
  { shape: 2, range: [18, 60], y: 5.2, z: 25, scale: 2, speed: 0.3, start: 0.25 },
  { shape: 1, range: [32, 78], y: 6, z: 16, scale: 2.2, speed: 0.24, start: 0.5 },
  { shape: 0, range: [10, 64], y: 6.4, z: 42, scale: 2.4, speed: 0.26, start: 0.65 },
  // Around Okinawa
  { shape: 2, range: [-52, -15], y: 5, z: 51, scale: 1.9, speed: 0.28, start: 0.45 },
  { shape: 1, range: [-40, 10], y: 5.6, z: 65, scale: 2.2, speed: 0.24, start: 0.2 },
  { shape: 0, range: [0, 46], y: 5.2, z: 55, scale: 2, speed: 0.3, start: 0.75 },
  // Northern East Sea, west of Hokkaido
  { shape: 0, range: [2, 50], y: 8, z: -39, scale: 2.7, speed: 0.24, start: 0.5 },
  { shape: 1, range: [6, 50], y: 7.4, z: -53, scale: 2.5, speed: 0.28, start: 0.2 },
  { shape: 2, range: [16, 58], y: 6.8, z: -68, scale: 2.4, speed: 0.26, start: 0.75 },
  // Sea of Okhotsk
  { shape: 1, range: [68, 118], y: 7, z: -84, scale: 2.6, speed: 0.24, start: 0.35 },
  // Pacific off Hokkaido, Tohoku and Kanto
  { shape: 0, range: [84, 128], y: 6.6, z: -44, scale: 2.4, speed: 0.28, start: 0.3 },
  { shape: 2, range: [74, 122], y: 6.2, z: -31, scale: 2.3, speed: 0.26, start: 0.6 },
  { shape: 1, range: [70, 118], y: 6.8, z: -16, scale: 2.5, speed: 0.22, start: 0.15 },
  { shape: 0, range: [66, 112], y: 5.8, z: 2, scale: 2.2, speed: 0.3, start: 0.45 },
];

/** Distance from either end of its lane within which a cloud grows or shrinks. */
const CLOUD_FADE = 6;

const CLOUD_BANKS = CLOUD_SHAPES.map((geometry, shape) => ({
  geometry,
  lanes: CLOUD_LANES.flatMap((lane, index) => (lane.shape === shape ? [{ ...lane, phase: index * 1.7 }] : [])),
}));

const cloudUniforms = { uBelly: { value: new THREE.Color() } };

/** The material color is that of the sunlit crown; the underside fades into `uBelly`. */
const CLOUD_MATERIAL = new THREE.MeshStandardMaterial({ roughness: 1 });
CLOUD_MATERIAL.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, cloudUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying float vCrown;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrown = position.y + normal.y * 0.3;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vCrown;\nuniform vec3 uBelly;')
    .replace(
      '#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.rgb = mix(uBelly, diffuseColor.rgb, smoothstep(-0.4, 0.5, vCrown));',
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      // Light seeps through the thin edges, which softens every outline.
      totalEmissiveRadiance += diffuseColor.rgb * 0.3 * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);`,
    );
};

const cloudMatrix = new THREE.Matrix4();

function Clouds({ look }: { look: RefObject<Look> }) {
  const banks = useRef<(THREE.InstancedMesh | null)[]>([]);

  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    const cover = look.current?.cloudCover ?? 1;
    CLOUD_BANKS.forEach(({ lanes }, bank) => {
      const mesh = banks.current[bank];
      if (!mesh) return;
      lanes.forEach(({ range, y, z, scale, speed, start, phase }, index) => {
        const length = range[1] - range[0];
        const travelled = (start * length + time * speed) % length;
        // Shrink to nothing near the ends so the wrap-around is never seen.
        const edge = Math.min(travelled, length - travelled);
        const size = scale * cover * Math.max(0.001, THREE.MathUtils.smoothstep(edge, 0, CLOUD_FADE));
        cloudMatrix
          .makeScale(size, size, size)
          .setPosition(range[0] + travelled, y + Math.sin(time * 0.4 + phase) * 0.14, z);
        mesh.setMatrixAt(index, cloudMatrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    });
  });

  return (
    <>
      {CLOUD_BANKS.map(({ geometry, lanes }, bank) => (
        <instancedMesh
          key={bank}
          ref={(mesh) => {
            banks.current[bank] = mesh;
          }}
          args={[geometry, CLOUD_MATERIAL, lanes.length]}
          castShadow
          frustumCulled={false}
        />
      ))}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Sun                                                                         */
/* -------------------------------------------------------------------------- */

/** Half size of the shadow frustum that covers everything from Okinawa to Hokkaido in the overview. */
const OVERVIEW_SHADOW_EXTENT = 90;
/** Tighter frustums for close-ups, where a landmark is only 0.1 to 0.3 units wide. */
const SHADOW_EXTENTS = [4, 8, 16, 32, 58, OVERVIEW_SHADOW_EXTENT];
const SHADOW_EXTENT_PER_DISTANCE = 1.5;
/** Middle of the map: South Korea lies to the west, Hokkaido to the northeast, Okinawa to the south. */
const OVERVIEW_SHADOW_CENTER: [x: number, z: number] = [34, -8];
const SUN_DISTANCE = 170;
const SHADOW_FAR = 340;

const viewDirection = new THREE.Vector3();

/** Sunlight whose shadow map covers the whole map from afar and sharpens around what is looked at. */
function Sun({ light, direction }: { light: RefObject<THREE.DirectionalLight>; direction: Direction }) {
  const target = useMemo(() => new THREE.Object3D(), []);
  const toSun = useMemo(() => new THREE.Vector3(...direction).setLength(SUN_DISTANCE), [direction]);

  useFrame(({ camera }) => {
    if (!light.current) return;
    camera.getWorldDirection(viewDirection);
    const distance = camera.position.y / Math.max(0.15, -viewDirection.y);
    const extent =
      SHADOW_EXTENTS.find((size) => size >= distance * SHADOW_EXTENT_PER_DISTANCE) ?? OVERVIEW_SHADOW_EXTENT;

    let [x, z] = OVERVIEW_SHADOW_CENTER;
    if (extent < OVERVIEW_SHADOW_EXTENT) {
      // Moves in coarse steps: following the camera continuously would make shadow edges crawl.
      const step = extent / 8;
      x = Math.round((camera.position.x + viewDirection.x * distance) / step) * step;
      z = Math.round((camera.position.z + viewDirection.z * distance) / step) * step;
    }
    target.position.set(x, 0, z);
    light.current.position.copy(target.position).add(toSun);

    const { shadow } = light.current;
    if (shadow.camera.right !== extent || shadow.bias === 0) {
      shadow.camera.left = shadow.camera.bottom = -extent;
      shadow.camera.right = shadow.camera.top = extent;
      shadow.camera.updateProjectionMatrix();
      // Biases follow the size of a shadow texel, or miniatures would lose their contact shadows.
      shadow.bias = extent * -3e-6;
      shadow.normalBias = extent * 0.0009;
    }
  });

  return (
    <>
      <primitive object={target} />
      <directionalLight
        ref={light}
        castShadow
        target={target}
        shadow-mapSize={[2048, 2048]}
      >
        <orthographicCamera
          attach="shadow-camera"
          args={[
            -OVERVIEW_SHADOW_EXTENT,
            OVERVIEW_SHADOW_EXTENT,
            OVERVIEW_SHADOW_EXTENT,
            -OVERVIEW_SHADOW_EXTENT,
            1,
            SHADOW_FAR,
          ]}
        />
      </directionalLight>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Scene                                                                       */
/* -------------------------------------------------------------------------- */

const viewTarget = new THREE.Vector3();

export function Atmosphere({ timeOfDay, activeWeather = null }: AtmosphereProps) {
  const palette = PALETTES[timeOfDay];
  const targetLook = useMemo(() => createLook(timeOfDay, activeWeather), [timeOfDay, activeWeather]);
  const look = useRef<Look>(null!);
  look.current ??= createLook(timeOfDay, activeWeather);
  const shownTimeOfDay = useRef(timeOfDay);

  const background = useRef<THREE.Color>(null);
  const fog = useRef<THREE.Fog>(null);
  const sky = useRef<THREE.Group>(null);
  const ambient = useRef<THREE.AmbientLight>(null);
  const hemisphere = useRef<THREE.HemisphereLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const rim = useRef<THREE.DirectionalLight>(null);

  useFrame((state, delta) => {
    const { camera } = state;
    const current = look.current;
    // The time of day switches at once, together with the lamps and windows of the map.
    const isNewTime = shownTimeOfDay.current !== timeOfDay;
    shownTimeOfDay.current = timeOfDay;
    easeLook(current, targetLook, isNewTime ? 1 : 1 - Math.exp(-WEATHER_EASING * delta));

    // Centred on the camera, the sky never clips and never ends up in front of a distant island.
    sky.current?.position.copy(camera.position);
    const { uniforms } = SKY_MATERIAL;
    uniforms.uHorizon.value.copy(current.horizon);
    uniforms.uZenith.value.copy(current.zenith);
    uniforms.uGlow.value.copy(current.glow);
    uniforms.uGlowStrength.value = current.glowStrength;
    uniforms.uGlowTowardsSun.value = current.glowTowardsSun;
    uniforms.uAzimuth.value.set(palette.sun.direction[0], palette.sun.direction[2]).normalize();
    SETTING_SUN_MATERIAL.color.setScalar(current.skyLights);
    STAR_MATERIAL.uniforms.uVisibility.value = current.skyLights;

    background.current?.copy(current.horizon);
    if (fog.current) {
      const distance = camera.position.distanceTo(getViewTarget(state, viewTarget));
      fog.current.color.copy(current.horizon);
      fog.current.near = THREE.MathUtils.lerp(FOG_NEAR, Math.min(FOG_NEAR, distance * current.fogNear), current.haze);
      fog.current.far = THREE.MathUtils.lerp(FOG_FAR, Math.min(FOG_FAR, distance * current.fogFar + 4), current.haze);
    }

    if (ambient.current) {
      ambient.current.color.copy(current.ambient);
      ambient.current.intensity = current.ambientIntensity;
    }
    if (hemisphere.current) {
      hemisphere.current.color.copy(current.hemisphereSky);
      hemisphere.current.groundColor.copy(current.hemisphereGround);
      hemisphere.current.intensity = current.hemisphereIntensity;
    }
    if (sun.current) {
      sun.current.color.copy(current.sun);
      sun.current.intensity = current.sunIntensity;
    }
    if (rim.current) {
      rim.current.color.copy(current.rim);
      rim.current.intensity = current.rimIntensity;
    }

    CLOUD_MATERIAL.color.copy(current.cloudCrown);
    CLOUD_MATERIAL.emissive.copy(current.cloudGlow);
    cloudUniforms.uBelly.value.copy(current.cloudBelly);
  });

  return (
    <>
      {/* The frame loop above colors all of these, so that changes of weather can ease in. */}
      <color ref={background} attach="background" />
      <fog ref={fog} attach="fog" args={['#ffffff', FOG_NEAR, FOG_FAR]} />

      <group ref={sky}>
        <mesh geometry={SKY_GEOMETRY} material={SKY_MATERIAL} renderOrder={-10} frustumCulled={false} />
        {timeOfDay === 'sunset' && (
          <mesh
            geometry={SETTING_SUN_GEOMETRY}
            material={SETTING_SUN_MATERIAL}
            renderOrder={-9}
            frustumCulled={false}
          />
        )}
        {timeOfDay === 'night' && <Stars />}
      </group>

      <ambientLight ref={ambient} />
      <hemisphereLight ref={hemisphere} />
      <Sun light={sun} direction={palette.sun.direction} />
      <directionalLight ref={rim} position={palette.rim.direction} />

      <Clouds look={look} />
    </>
  );
}
