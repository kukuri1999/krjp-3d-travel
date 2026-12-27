import { useMemo, useRef } from 'react';
import { Stars } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TimeOfDay } from '../../types/trip';

export interface AtmosphereProps {
  timeOfDay: TimeOfDay;
}

interface SkyPalette {
  /** Horizon color, shared by the background, the fog and the bottom of the sky dome. */
  horizon: string;
  zenith: string;
  ambient: [color: string, intensity: number];
  hemisphere: [sky: string, ground: string, intensity: number];
  /** `direction` points from the ground towards the sun. */
  sun: { color: string; intensity: number; direction: [number, number, number] };
  cloud: string;
  cloudGlow: string;
}

const PALETTES: Record<TimeOfDay, SkyPalette> = {
  day: {
    horizon: '#ccecff',
    zenith: '#7cc8f7',
    ambient: ['#ffffff', 0.55],
    hemisphere: ['#dff4ff', '#cfe6b0', 1.0],
    sun: { color: '#fff1d2', intensity: 2.7, direction: [13, 24, 13] },
    cloud: '#ffffff',
    cloudGlow: '#7f8e99',
  },
  sunset: {
    horizon: '#ffbe98',
    zenith: '#d98bb0',
    ambient: ['#ffd9c2', 0.5],
    hemisphere: ['#ffc9b0', '#a3787f', 0.95],
    sun: { color: '#ffad6b', intensity: 2.7, direction: [-21, 11, 11] },
    cloud: '#ffe0d2',
    cloudGlow: '#6b3030',
  },
  night: {
    horizon: '#0f1d3a',
    zenith: '#060c1f',
    ambient: ['#a9b8e6', 0.42],
    hemisphere: ['#9fb2e2', '#333f63', 0.9],
    sun: { color: '#cddaff', intensity: 1.3, direction: [-11, 23, 9] },
    cloud: '#a3adc6',
    cloudGlow: '#1b2236',
  },
};

/** Stays inside the far plane (450) because the dome travels with the camera. */
const SKY_RADIUS = 400;

/** Clear up to the farthest zoom, then hazy enough to hide the end of the ocean. */
const FOG_NEAR = 95;
const FOG_FAR = 360;

/**
 * Gradient dome behind everything. Fog and background colors bypass tone mapping, so the dome must too
 * (`toneMapped={false}`), otherwise it would meet the foggy ocean in a visible seam.
 */
function createSkyDome({ horizon, zenith }: SkyPalette): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(SKY_RADIUS, 32, 24);
  const position = geometry.getAttribute('position');
  const low = new THREE.Color(horizon);
  const high = new THREE.Color(zenith);
  const color = new THREE.Color();
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const height = THREE.MathUtils.smoothstep(position.getY(i) / SKY_RADIUS, 0.04, 0.75);
    color.lerpColors(low, high, height).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const SKY_DOMES: Record<TimeOfDay, THREE.BufferGeometry> = {
  day: createSkyDome(PALETTES.day),
  sunset: createSkyDome(PALETTES.sunset),
  night: createSkyDome(PALETTES.night),
};

type Puff = [x: number, y: number, z: number, radius: number];

function createCloud(puffs: Puff[]): THREE.BufferGeometry {
  return mergeGeometries(
    puffs.map(([x, y, z, radius]) => {
      const puff = new THREE.IcosahedronGeometry(radius, 2);
      puff.scale(1, 0.82, 1);
      puff.translate(x, y, z);
      return puff;
    }),
  );
}

const CLOUD_SHAPES = [
  createCloud([
    [0, 0.2, 0, 0.85],
    [0.95, 0, 0.1, 0.62],
    [-0.95, 0.02, -0.05, 0.66],
    [1.6, -0.12, 0, 0.38],
    [-1.62, -0.1, 0.1, 0.42],
    [0.35, 0.05, 0.5, 0.55],
  ]),
  createCloud([
    [-0.4, 0.12, 0, 0.7],
    [0.5, 0.28, 0, 0.78],
    [1.25, -0.02, 0.05, 0.5],
    [-1.15, -0.05, 0, 0.45],
    [0.05, -0.02, 0.48, 0.5],
  ]),
  createCloud([
    [0, 0.12, 0, 0.62],
    [0.7, 0, 0.05, 0.46],
    [-0.68, 0, 0, 0.44],
    [0.1, -0.02, 0.36, 0.42],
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

function Clouds({ color, glow }: { color: string; glow: string }) {
  const group = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    group.current?.children.forEach((cloud, index) => {
      const { range, y, scale, speed, start } = CLOUD_LANES[index];
      const length = range[1] - range[0];
      const travelled = (start * length + clock.elapsedTime * speed) % length;
      cloud.position.x = range[0] + travelled;
      cloud.position.y = y + Math.sin(clock.elapsedTime * 0.4 + index * 1.7) * 0.14;
      // Shrink to nothing near the ends so the wrap-around is never seen.
      const edge = Math.min(travelled, length - travelled);
      cloud.scale.setScalar(scale * Math.max(0.001, THREE.MathUtils.smoothstep(edge, 0, CLOUD_FADE)));
    });
  });

  return (
    <group ref={group}>
      {CLOUD_LANES.map(({ shape, range, y, z, scale }, index) => (
        <mesh key={index} geometry={CLOUD_SHAPES[shape]} position={[range[0], y, z]} scale={scale} castShadow>
          <meshStandardMaterial color={color} emissive={glow} roughness={1} />
        </mesh>
      ))}
    </group>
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
function Sun({ color, intensity, direction }: SkyPalette['sun']) {
  const light = useRef<THREE.DirectionalLight>(null);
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
        color={color}
        intensity={intensity}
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

export function Atmosphere({ timeOfDay }: AtmosphereProps) {
  const palette = PALETTES[timeOfDay];
  const sky = useRef<THREE.Group>(null);

  // Centred on the camera, the sky never clips and never ends up in front of a distant island.
  useFrame(({ camera }) => {
    sky.current?.position.copy(camera.position);
  });

  return (
    <>
      <color attach="background" args={[palette.horizon]} />
      <fog attach="fog" args={[palette.horizon, FOG_NEAR, FOG_FAR]} />

      <group ref={sky}>
        <mesh geometry={SKY_DOMES[timeOfDay]} renderOrder={-10} frustumCulled={false}>
          <meshBasicMaterial vertexColors side={THREE.BackSide} toneMapped={false} fog={false} depthWrite={false} />
        </mesh>
        {timeOfDay === 'night' && (
          // Drei draws stars at twice this distance, so radius + depth must stay below half the far plane.
          <Stars radius={150} depth={60} count={3200} factor={12} saturation={0.35} fade speed={0.8} />
        )}
      </group>

      <ambientLight color={palette.ambient[0]} intensity={palette.ambient[1]} />
      <hemisphereLight
        color={palette.hemisphere[0]}
        groundColor={palette.hemisphere[1]}
        intensity={palette.hemisphere[2]}
      />
      <Sun {...palette.sun} />

      <Clouds color={palette.cloud} glow={palette.cloudGlow} />
    </>
  );
}
