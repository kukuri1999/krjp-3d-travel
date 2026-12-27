import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TimeOfDay } from '../../types/trip';
import { seededRandom } from './Landmarks';

export interface AtmosphereProps {
  timeOfDay: TimeOfDay;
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

/**
 * Gradient dome behind everything. Fog and background colors bypass tone mapping, so the dome must too
 * (`toneMapped={false}`), otherwise it would meet the foggy ocean in a visible seam.
 */
function createSkyDome({ horizon, zenith, glow, sun }: SkyPalette): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(SKY_RADIUS, 64, 72);
  const position = geometry.getAttribute('position');
  const low = new THREE.Color(horizon);
  const high = new THREE.Color(zenith);
  const band = new THREE.Color(glow.color);
  const azimuth = new THREE.Vector2(sun.direction[0], sun.direction[2]).normalize();
  const color = new THREE.Color();
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i) / SKY_RADIUS, position.getY(i) / SKY_RADIUS, position.getZ(i) / SKY_RADIUS];
    color.lerpColors(low, high, THREE.MathUtils.smoothstep(y, 0.04, 0.75));
    // Starts from nothing at the horizon itself, which has to match the fog.
    const height = THREE.MathUtils.smoothstep(y, 0, 0.07) * (1 - THREE.MathUtils.smoothstep(y, 0.07, 0.42));
    const facing = Math.max(0, x * azimuth.x + z * azimuth.y) ** 2;
    color.lerp(band, height * glow.strength * THREE.MathUtils.lerp(1, facing, glow.towardsSun)).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const SKY_DOMES: Record<TimeOfDay, THREE.BufferGeometry> = {
  day: createSkyDome(PALETTES.day),
  sunset: createSkyDome(PALETTES.sunset),
  night: createSkyDome(PALETTES.night),
};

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
  uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 } },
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
    varying vec3 vColor;
    void main() {
      float glow = 1.0 - smoothstep(0.1, 0.5, distance(gl_PointCoord, vec2(0.5)));
      gl_FragColor = vec4(vColor * glow, 1.0);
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

function Clouds({ crown, belly, glow }: SkyPalette['cloud']) {
  const banks = useRef<(THREE.InstancedMesh | null)[]>([]);

  useLayoutEffect(() => {
    CLOUD_MATERIAL.color.set(crown);
    CLOUD_MATERIAL.emissive.set(glow);
    cloudUniforms.uBelly.value.set(belly);
  }, [crown, belly, glow]);

  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    CLOUD_BANKS.forEach(({ lanes }, bank) => {
      const mesh = banks.current[bank];
      if (!mesh) return;
      lanes.forEach(({ range, y, z, scale, speed, start, phase }, index) => {
        const length = range[1] - range[0];
        const travelled = (start * length + time * speed) % length;
        // Shrink to nothing near the ends so the wrap-around is never seen.
        const edge = Math.min(travelled, length - travelled);
        const size = scale * Math.max(0.001, THREE.MathUtils.smoothstep(edge, 0, CLOUD_FADE));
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

      <ambientLight color={palette.ambient[0]} intensity={palette.ambient[1]} />
      <hemisphereLight
        color={palette.hemisphere[0]}
        groundColor={palette.hemisphere[1]}
        intensity={palette.hemisphere[2]}
      />
      <Sun {...palette.sun} />
      <directionalLight color={palette.rim.color} intensity={palette.rim.intensity} position={palette.rim.direction} />

      <Clouds {...palette.cloud} />
    </>
  );
}
