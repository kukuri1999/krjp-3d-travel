import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PRESET_LOCATIONS } from '../../data/presets';
import { isAirborneLeg } from '../../data/realRoutes';
import type { ItineraryItem, TransportType } from '../../types/trip';
import {
  buildSegmentCurve,
  getDayLayerHeight,
  getDisplayCoords,
  getRouteRadius,
  getRouteWidthFactor,
} from './RouteNetwork';

/*
 * All vehicle models face +Z, stand on y = 0 and are roughly 0.6 to 1 unit long. Everything that
 * does not move on its own is merged per material, so a detailed model still takes few draw calls.
 */

/* -------------------------------------------------------------------------- */
/* Geometry toolkit                                                            */
/* -------------------------------------------------------------------------- */

type Vec3 = [number, number, number];

function placed(geometry: THREE.BufferGeometry, position: Vec3, rotation: Vec3 = [0, 0, 0]) {
  return geometry
    .rotateX(rotation[0])
    .rotateY(rotation[1])
    .rotateZ(rotation[2])
    .translate(...position);
}

function box(size: Vec3, position: Vec3, rotation?: Vec3): THREE.BufferGeometry {
  return placed(new THREE.BoxGeometry(...size), position, rotation);
}

function ball(radius: number, position: Vec3, stretch: Vec3 = [1, 1, 1]): THREE.BufferGeometry {
  return placed(new THREE.SphereGeometry(radius, 16, 12).scale(...stretch), position);
}

/** Merges shapes of any kind. Models carry no textures, so texture coordinates are dropped. */
function merged(...shapes: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(
    shapes.map((shape) => {
      const plain = shape.index ? shape.toNonIndexed() : shape;
      return plain.deleteAttribute('uv');
    }),
  );
}

function extrudeOutline(outline: [number, number][], thickness: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSize: 0.008,
    bevelThickness: 0.006,
    bevelSegments: 2,
  }).translate(0, 0, -thickness / 2);
}

/** Round body turned around the Z axis. The profile is drawn as [z, radius], from tail to nose. */
function turned(profile: [number, number][], arc?: { from: number; length: number }) {
  return new THREE.LatheGeometry(
    profile.map(([z, radius]) => new THREE.Vector2(Math.max(0, radius), z)),
    28,
    arc?.from,
    arc?.length,
  ).rotateX(Math.PI / 2);
}

/** Cross-section of a hull: a superellipse of the given half width between two heights. */
interface Section {
  z: number;
  halfWidth: number;
  bottom: number;
  top: number;
}

interface LoftOptions {
  /** 2 is an ellipse, larger values approach a box. */
  exponent: number;
  /** Part of the outline to cover, counter-clockwise from the +X side. The full ring by default. */
  arc?: [from: number, to: number];
  /** Pushes the surface outwards, for panels lying on top of another loft. */
  inflate?: number;
}

/** Skin stretched over cross-sections that are listed from back to front. */
function loft(sections: Section[], { exponent, arc, inflate = 0 }: LoftOptions) {
  const steps = arc ? 8 : 40;
  const columns = arc ? steps + 1 : steps;
  const [from, to] = arc ?? [0, Math.PI * 2];
  const bulge = (value: number) => Math.sign(value) * Math.abs(value) ** (2 / exponent);

  const positions: number[] = [];
  const indices: number[] = [];
  sections.forEach(({ z, halfWidth, bottom, top }, row) => {
    const middle = (bottom + top) / 2;
    const halfHeight = (top - bottom) / 2;
    for (let column = 0; column < columns; column += 1) {
      const angle = from + ((to - from) * column) / steps;
      positions.push(
        bulge(Math.cos(angle)) * (halfWidth + inflate),
        middle + bulge(Math.sin(angle)) * (halfHeight + inflate),
        z,
      );
    }
    if (row === 0) return;
    for (let step = 0; step < steps; step += 1) {
      const next = (step + 1) % columns;
      const [a, b] = [(row - 1) * columns + step, (row - 1) * columns + next];
      const [c, d] = [row * columns + step, row * columns + next];
      indices.push(a, b, c, b, d, c);
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute((positions.length / 3) * 2, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Closes a flat end. Repeating the outline keeps its edge crisp. */
function capped(sections: Section[], ends: 'both' | 'back' = 'both'): Section[] {
  const closeOff = (section: Section): Section => {
    const middle = (section.bottom + section.top) / 2;
    return { z: section.z, halfWidth: 0, bottom: middle, top: middle };
  };
  const back = sections[0];
  const front = sections[sections.length - 1];
  return [
    closeOff(back),
    back,
    ...sections,
    ...(ends === 'both' ? [front, closeOff(front)] : []),
  ];
}

/** Samples a hull whose cross-section is a function of z. */
function sampleSections(shape: (z: number) => Section, from: number, to: number, steps: number) {
  return Array.from({ length: steps + 1 }, (_, step) => shape(from + ((to - from) * step) / steps));
}

/** Outline range covering one flank between two heights, each from -1 (bottom) to 1 (top). */
function flank(side: number, low: number, high: number, exponent: number): [number, number] {
  const angle = (height: number) =>
    Math.asin(Math.sign(height) * Math.abs(height) ** (exponent / 2));
  return side > 0 ? [angle(low), angle(high)] : [Math.PI - angle(high), Math.PI - angle(low)];
}

interface CabinOptions {
  length: number;
  halfWidth: number;
  bottom: number;
  top: number;
  /** Radius of the four upright corners. */
  corner: number;
  /** How much the front and back also round off vertically, from 0 to 1. */
  dome?: number;
  exponent?: number;
  z?: number;
}

/** Soft toy-like box. */
function cabin({
  length,
  halfWidth,
  bottom,
  top,
  corner,
  dome = 1,
  exponent = 5,
  z = 0,
}: CabinOptions): THREE.BufferGeometry {
  const steps = 6;
  // A slab thinner than its corners would otherwise turn inside out at both ends.
  const drop = Math.min(corner, (top - bottom) / 2) * dome;
  const end = Array.from({ length: steps + 1 }, (_, step): Section => {
    const angle = (step / steps) * (Math.PI / 2);
    const rounding = 1 - Math.cos(angle);
    return {
      z: length / 2 - corner + corner * Math.sin(angle),
      halfWidth: halfWidth - corner * rounding,
      bottom: bottom + drop * rounding,
      top: top - drop * rounding,
    };
  });
  const back = end.map((section) => ({ ...section, z: -section.z })).reverse();
  return loft(capped([...back, ...end]), { exponent }).translate(0, 0, z);
}

/* -------------------------------------------------------------------------- */
/* Materials                                                                   */
/* -------------------------------------------------------------------------- */

function paint(color: string, roughness = 0.4, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function lamp(color: string, emissive: string, intensity: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: intensity,
    toneMapped: false,
  });
}

const WHITE = paint('#ffffff', 0.28);
const IVORY = paint('#fffbeb', 0.35);
const SILVER = paint('#dbe4ee', 0.32, 0.15);
const STEEL = paint('#7c8aa0', 0.35, 0.35);
const CHARCOAL = paint('#334155', 0.7);
const GLASS = paint('#0f3b5f', 0.12, 0.1);
const SKY_GLASS = paint('#38a9e8', 0.12, 0.1);
const RED = paint('#ef4444', 0.4);
const NAVY = paint('#1d4ed8', 0.32);
const ORANGE = paint('#f97316', 0.45);

const HEADLIGHT = lamp('#fff7d6', '#ffe3a0', 2.2);
const TAIL_LIGHT = lamp('#ef2b2b', '#ff1f1f', 1.1);
/** Lit cabins stay tone mapped: warm by day, glowing at night. */
const WARM_WINDOW = new THREE.MeshStandardMaterial({
  color: '#ffdf9e',
  emissive: '#ffb347',
  emissiveIntensity: 0.6,
  roughness: 0.2,
});

const ignoreRaycast = () => undefined;

type Part = [geometry: THREE.BufferGeometry, material: THREE.Material];

function Parts({ parts }: { parts: Part[] }) {
  return parts.map(([geometry, material], index) => (
    <mesh key={index} geometry={geometry} material={material} castShadow raycast={ignoreRaycast} />
  ));
}

const SIDES = [-1, 1];

/** What a vehicle is doing right now. Written by its driver every frame, read by its model. */
interface VehicleMotion {
  /** 1 while travelling, easing to 0 when the tour is paused. */
  activity: number;
  /** 1 on open water, easing to 0 on the way to and from the port. */
  afloat: number;
  /** Angles by which the end cars of a train follow the bends of the track. */
  leadYaw: number;
  rearYaw: number;
}

function createMotion(): VehicleMotion {
  return { activity: 0, afloat: 0, leadYaw: 0, rearYaw: 0 };
}

interface ModelProps {
  motion: VehicleMotion;
}

/* -------------------------------------------------------------------------- */
/* Airplane                                                                    */
/* -------------------------------------------------------------------------- */

/** Height of the fuselage above the airway. */
const AIRPLANE_HEIGHT = 0.13;
const WING_SPAN = 0.84;
const WING_CHORD = 0.22;
const WING_SWEEP = 0.18;
/** Share of the root chord left at the wingtip. */
const WING_TAPER = 0.42;
const WING_POSITION: Vec3 = [0, -0.028, 0.045];

/** Swept planform drawn as [x, z], laid flat on the ground plane. */
function createWing(span: number, chord: number, sweep: number): THREE.BufferGeometry {
  return extrudeOutline(
    [
      [0, chord / 2],
      [span / 2, chord / 2 - sweep],
      [span / 2, chord / 2 - sweep - chord * WING_TAPER],
      [0, -chord / 2],
      [-span / 2, chord / 2 - sweep - chord * WING_TAPER],
      [-span / 2, chord / 2 - sweep],
    ],
    0.012,
  ).rotateX(Math.PI / 2);
}

/** Continues a wingtip into an upward curl that narrows and leans back. */
function createWinglet(side: number): THREE.BufferGeometry {
  const radius = 0.085;
  const thickness = 0.013;
  const arc = Array.from({ length: 11 }, (_, step) => (step / 10) * 1.3);
  const edge = (distance: number) =>
    arc.map(
      (angle) =>
        new THREE.Vector2(side * Math.sin(angle) * distance, radius - Math.cos(angle) * distance),
    );
  const outline = [
    ...edge(radius + thickness / 2),
    ...edge(radius - thickness / 2).reverse(),
  ];
  const tipChord = WING_CHORD * WING_TAPER;
  const geometry = new THREE.ExtrudeGeometry(new THREE.Shape(outline), {
    depth: tipChord,
    bevelEnabled: false,
  });

  const position = geometry.getAttribute('position');
  const height = radius * (1 - Math.cos(1.3));
  for (let i = 0; i < position.count; i += 1) {
    const rise = THREE.MathUtils.clamp(position.getY(i) / height, 0, 1);
    const trailingEdge = WING_CHORD / 2 - WING_SWEEP - tipChord;
    position.setZ(i, trailingEdge - rise * 0.045 + position.getZ(i) * (1 - rise * 0.5));
  }
  geometry.computeVertexNormals();
  return placed(geometry, [
    WING_POSITION[0] + (side * WING_SPAN) / 2,
    WING_POSITION[1],
    WING_POSITION[2],
  ]);
}

const FUSELAGE_PROFILE = new THREE.SplineCurve(
  (
    [
      [-0.38, 0.01], [-0.33, 0.03], [-0.25, 0.058], [-0.16, 0.078], [-0.07, 0.085], [0.05, 0.085],
      [0.16, 0.085], [0.24, 0.076], [0.3, 0.057], [0.34, 0.031], [0.355, 0],
    ] satisfies [number, number][]
  ).map(([z, radius]) => new THREE.Vector2(z, radius)),
)
  .getPoints(60)
  .map(({ x, y }): [number, number] => [x, y]);

/** Stretch of the fuselage skin, whose tail sweeps up like that of a real airliner. */
function fuselageSkin(from: number, to: number, inflate = 0, halfAngle = Math.PI) {
  const skin = turned(
    FUSELAGE_PROFILE.filter(([z]) => z >= from && z <= to).map(([z, radius]) => [
      z,
      radius + inflate,
    ]),
    { from: Math.PI - halfAngle, length: halfAngle * 2 },
  );
  const position = skin.getAttribute('position');
  for (let i = 0; i < position.count; i += 1) {
    const behind = Math.max(0, -0.07 - position.getZ(i)) / 0.31;
    position.setY(i, position.getY(i) + behind ** 2 * 0.045);
  }
  return skin;
}

const ENGINE_X = 0.19;
const ENGINE_Y = -0.082;
const ENGINE_Z = 0.09;

const AIRPLANE_PARTS: Part[] = [
  [fuselageSkin(-1, 1), WHITE],
  [
    merged(
      placed(createWing(WING_SPAN, WING_CHORD, WING_SWEEP), WING_POSITION),
      placed(createWing(0.34, 0.12, 0.085), [0, 0.045, -0.29]),
    ),
    SILVER,
  ],
  [
    merged(
      ...SIDES.map((side) =>
        placed(
          turned([
            [-0.085, 0.022], [-0.04, 0.036], [0.01, 0.043], [0.05, 0.043], [0.07, 0.038],
            [0.066, 0.033],
          ]),
          [side * ENGINE_X, ENGINE_Y, ENGINE_Z],
        ),
      ),
      ...SIDES.map((side) =>
        box([0.012, 0.045, 0.09], [side * ENGINE_X, ENGINE_Y + 0.045, ENGINE_Z - 0.03]),
      ),
      ...SIDES.map((side) => ball(0.011, [side * ENGINE_X, ENGINE_Y, ENGINE_Z + 0.062])),
    ),
    WHITE,
  ],
  [
    merged(
      ...SIDES.flatMap((side) => [
        // Fan behind the intake, exhaust cone at the back.
        placed(new THREE.CircleGeometry(0.036, 20), [
          side * ENGINE_X,
          ENGINE_Y,
          ENGINE_Z + 0.058,
        ]),
        placed(
          turned([[-0.115, 0], [-0.085, 0.017], [-0.07, 0.017]]),
          [side * ENGINE_X, ENGINE_Y, ENGINE_Z],
        ),
      ]),
    ),
    CHARCOAL,
  ],
  [
    merged(
      // Windshield wrapped around the nose, then the row of cabin windows.
      fuselageSkin(0.243, 0.305, 0.0025, 1.25),
      ...SIDES.flatMap((side) =>
        Array.from({ length: 9 }, (_, index) =>
          box([0.006, 0.019, 0.015], [side * 0.0825, 0.02, 0.17 - index * 0.036]),
        ),
      ),
    ),
    GLASS,
  ],
];

const AIRPLANE_LIVERY = merged(
  fuselageSkin(-0.27, -0.17, 0.0015),
  // Fin outline drawn as [z, y].
  placed(
    extrudeOutline([[0.1, 0], [-0.045, 0.21], [-0.115, 0.21], [-0.09, 0]], 0.014).rotateY(
      -Math.PI / 2,
    ),
    [0, 0.055, -0.25],
  ),
  ...SIDES.map(createWinglet),
);

const LIVERIES = { sky: paint('#0ea5e9', 0.35), coral: paint('#f43f5e', 0.35) };
type Livery = keyof typeof LIVERIES;

const LIGHT_GEOMETRY = new THREE.SphereGeometry(0.014, 10, 8);

interface BeaconProps {
  position: Vec3;
  color: string;
  /** Brightness from 0 to 1 at a time in seconds. */
  blink: (time: number) => number;
}

function Beacon({ position, color, blink }: BeaconProps) {
  const light = useRef<THREE.Mesh>(null);
  const material = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    const brightness = blink(clock.elapsedTime);
    light.current?.scale.setScalar(0.8 + brightness * 0.9);
    if (material.current) material.current.emissiveIntensity = 0.3 + brightness * 3;
  });

  return (
    <mesh ref={light} geometry={LIGHT_GEOMETRY} position={position} raycast={ignoreRaycast}>
      <meshStandardMaterial ref={material} color={color} emissive={color} toneMapped={false} />
    </mesh>
  );
}

const blinkNavigation = (time: number) => THREE.MathUtils.smoothstep(Math.sin(time * 4.5), -0.3, 0.4);

/** Two short flashes, then a pause. */
const blinkStrobe = (time: number) => {
  const beat = time % 1.5;
  return Math.max(0, 1 - Math.abs(beat - 0.1) / 0.09, 1 - Math.abs(beat - 0.34) / 0.09);
};

const WINGTIP: Vec3 = [WING_SPAN / 2 + 0.012, WING_POSITION[1] + 0.004, -0.018];

function Airplane({ livery }: { livery: Livery }) {
  return (
    <group position={[0, AIRPLANE_HEIGHT, 0]}>
      <Parts parts={AIRPLANE_PARTS} />
      <mesh
        geometry={AIRPLANE_LIVERY}
        material={LIVERIES[livery]}
        castShadow
        raycast={ignoreRaycast}
      />
      {/* Flying towards +Z with +Y up, port is on the +X side. */}
      <Beacon position={WINGTIP} color="#ff2d2d" blink={blinkNavigation} />
      <Beacon position={[-WINGTIP[0], WINGTIP[1], WINGTIP[2]]} color="#22e36b" blink={blinkNavigation} />
      <Beacon position={[0, 0.052, -0.385]} color="#ffffff" blink={blinkStrobe} />
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/* Contrail                                                                    */
/* -------------------------------------------------------------------------- */

const CONTRAIL_PUFFS = 14;
/** Both in model units behind the middle of the plane. */
const CONTRAIL_START = 0.42;
const CONTRAIL_SPACING = 0.115;
const PUFF_GEOMETRY = new THREE.SphereGeometry(1, 14, 10);

/** Fades spheres out towards their silhouette, so overlapping puffs blend into one soft ribbon. */
const softenEdges: THREE.Material['onBeforeCompile'] = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    /* glsl */ `
    diffuseColor.a *= pow(max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 1.2);
    #include <opaque_fragment>`,
  );
};

/** Puffs in world space. `updateContrail` lays them along the airway. */
const Contrail = memo(function Contrail() {
  return Array.from({ length: CONTRAIL_PUFFS }, (_, index) => (
    <mesh key={index} geometry={PUFF_GEOMETRY} visible={false} raycast={ignoreRaycast}>
      <meshLambertMaterial
        color="#ffffff"
        emissive="#dbe7f3"
        emissiveIntensity={0.6}
        transparent
        depthWrite={false}
        onBeforeCompile={softenEdges}
      />
    </mesh>
  ));
});

interface ContrailState {
  curve: THREE.Curve<THREE.Vector3>;
  /** Distance flown since take-off. */
  flown: number;
  direction: 1 | -1;
  /** World size of one model unit. */
  scale: number;
  /** Height of the puffs above the airway. */
  lift: number;
  opacity: number;
}

/** Where the puffs of one plane are. `flow` counts the puffs emitted so far. */
interface ContrailFlow {
  curve: THREE.Curve<THREE.Vector3> | null;
  flown: number;
  flow: number;
}

function createContrailFlow(): ContrailFlow {
  return { curve: null, flown: 0, flow: 0 };
}

/**
 * Hangs the puffs in the air behind the plane. They age with the distance flown instead of with
 * time, so they stay where they were emitted and rest while the tour is paused.
 */
function updateContrail(
  puffs: THREE.Object3D[],
  trail: ContrailFlow,
  { curve, flown, direction, scale, lift, opacity }: ContrailState,
) {
  if (trail.curve === curve) trail.flow += (flown - trail.flown) / (CONTRAIL_SPACING * scale);
  trail.curve = curve;
  trail.flown = flown;

  const emitted = Math.floor(trail.flow);
  const sinceLast = trail.flow - emitted;
  const length = curve.getLength();

  puffs.forEach((puff, index) => {
    const behind = (CONTRAIL_START + (index + sinceLast) * CONTRAIL_SPACING) * scale;
    // The trail begins at the airport, never before it.
    puff.visible = behind < flown && opacity > 0.01;
    if (!puff.visible) return;

    const age = (index + sinceLast) / CONTRAIL_PUFFS;
    const position = flown - behind;
    curve.getPointAt(
      THREE.MathUtils.clamp((direction === 1 ? position : length - position) / length, 0, 1),
      puff.position,
    );
    // A number that stays with the puff for its whole life.
    const wobble = Math.sin((emitted - index) * 12.9898);
    puff.position.y += lift + wobble * 0.012 * scale;
    puff.scale.setScalar(scale * (0.068 + age * 0.07 + wobble * 0.007));

    if (puff instanceof THREE.Mesh && puff.material instanceof THREE.Material) {
      puff.material.opacity = opacity * Math.min(1, age * 9) * (1 - age);
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Bullet train                                                                */
/* -------------------------------------------------------------------------- */

/** Distance between the middles of two cars, which is also the distance between two couplings. */
const CAR_PITCH = 0.37;
const CAR_HALF_LENGTH = 0.17;
const CAR_EXPONENT = 3.4;
const NOSE_START = 0.02;
const NOSE_TIP = 0.33;

const coachSection = (z: number): Section => ({ z, halfWidth: 0.083, bottom: 0.036, top: 0.2 });

/** Coach that flows into a long, low duckbill nose. */
function endCarSection(z: number): Section {
  const along = THREE.MathUtils.clamp((z - NOSE_START) / (NOSE_TIP - NOSE_START), 0, 1);
  const drop = (1 - Math.cos(Math.PI * along ** 0.95)) / 2;
  return {
    z,
    halfWidth: 0.083 * (1 - along ** 2.8) ** 0.6,
    bottom: 0.036 + 0.012 * along ** 2,
    top: 0.2 - 0.136 * drop,
  };
}

/** Livery stripe and lit windows on both flanks of a car. */
function carStrip(
  section: (z: number) => Section,
  [from, to]: [number, number],
  [low, high]: [number, number],
  inflate: number,
): THREE.BufferGeometry[] {
  return SIDES.map((side) =>
    loft(sampleSections(section, from, to, Math.max(1, Math.ceil((to - from) / 0.012))), {
      exponent: CAR_EXPONENT,
      arc: flank(side, low, high, CAR_EXPONENT),
      inflate,
    }),
  );
}

function carWindows(section: (z: number) => Section, front: number): THREE.BufferGeometry {
  const pitch = 0.042;
  const count = Math.floor((front + CAR_HALF_LENGTH - 0.02) / pitch);
  return merged(
    ...Array.from({ length: count }, (_, index) => {
      const z = -CAR_HALF_LENGTH + 0.02 + index * pitch;
      return carStrip(section, [z, z + 0.031], [0.2, 0.56], 0.003);
    }).flat(),
  );
}

function undercarriage(length: number, z: number): THREE.BufferGeometry[] {
  return [
    box([0.13, 0.03, length], [0, 0.032, z]),
    ...[-1, 1].map((end) => box([0.11, 0.03, 0.085], [0, 0.015, z + end * (length / 2 - 0.06)])),
  ];
}

/** Two folded arms holding a contact strip against the overhead wire. */
function pantograph(z: number, facing: number): THREE.BufferGeometry[] {
  return [
    box([0.05, 0.01, 0.05], [0, 0.203, z]),
    box([0.007, 0.007, 0.06], [0, 0.225, z - facing * 0.01], [facing * 0.75, 0, 0]),
    box([0.007, 0.007, 0.06], [0, 0.263, z - facing * 0.01], [-facing * 0.75, 0, 0]),
    box([0.085, 0.007, 0.012], [0, 0.285, z + facing * 0.012]),
  ];
}

const COACH_PARTS: Part[] = [
  [
    loft(capped(sampleSections(coachSection, -CAR_HALF_LENGTH, CAR_HALF_LENGTH, 1)), {
      exponent: CAR_EXPONENT,
    }),
    WHITE,
  ],
  [
    merged(...carStrip(coachSection, [-CAR_HALF_LENGTH, CAR_HALF_LENGTH], [0.12, 0.64], 0.0015)),
    GLASS,
  ],
  [carWindows(coachSection, CAR_HALF_LENGTH), WARM_WINDOW],
  [
    merged(
      ...undercarriage(CAR_HALF_LENGTH * 2 - 0.02, 0),
      // Ribbed gangway bellows, wide enough to hide the gap while the train bends.
      ...SIDES.map((end) =>
        loft(
          capped(
            Array.from({ length: 9 }, (_, rib): Section => {
              const inset = rib % 2 === 0 ? 0 : 0.008;
              return {
                z: (end * CAR_PITCH) / 2 + (rib / 8 - 0.5) * 0.065,
                halfWidth: 0.072 - inset,
                bottom: 0.048 + inset,
                top: 0.188 - inset,
              };
            }),
          ),
          { exponent: CAR_EXPONENT },
        ),
      ),
    ),
    CHARCOAL,
  ],
  [merged(...pantograph(0.1, 1), ...pantograph(-0.1, -1)), STEEL],
];

const END_CAR_PARTS: Part[] = [
  [
    loft(capped(sampleSections(endCarSection, -CAR_HALF_LENGTH, NOSE_TIP, 48), 'back'), {
      exponent: CAR_EXPONENT,
    }),
    WHITE,
  ],
  [
    merged(
      ...carStrip(endCarSection, [-CAR_HALF_LENGTH, 0.06], [0.12, 0.64], 0.0015),
      // Windshield draped over the top of the nose.
      loft(sampleSections(endCarSection, 0.115, 0.195, 10), {
        exponent: CAR_EXPONENT,
        arc: [0.45, Math.PI - 0.45],
        inflate: 0.003,
      }),
    ),
    GLASS,
  ],
  [carWindows(endCarSection, 0.055), WARM_WINDOW],
  [merged(...undercarriage(0.36, 0.01)), CHARCOAL],
];

const COACH_STRIPE = merged(
  ...carStrip(coachSection, [-CAR_HALF_LENGTH, CAR_HALF_LENGTH], [-0.3, -0.05], 0.002),
);
const END_CAR_STRIPE = merged(
  ...carStrip(endCarSection, [-CAR_HALF_LENGTH, 0.29], [-0.3, -0.05], 0.002),
);
const NOSE_LIGHTS = merged(
  ...SIDES.map((side) => ball(0.014, [side * 0.043, 0.08, 0.262], [1.1, 0.7, 1.5])),
);

const TRAIN_ACCENTS = {
  shinkansen: new THREE.MeshStandardMaterial({
    color: '#2563eb', emissive: '#2563eb', emissiveIntensity: 0.3, roughness: 0.3,
  }),
  train: new THREE.MeshStandardMaterial({
    color: '#10b981', emissive: '#10b981', emissiveIntensity: 0.3, roughness: 0.3,
  }),
};

function EndCar({ accent, lights }: { accent: THREE.Material; lights: THREE.Material }) {
  return (
    <>
      <Parts parts={END_CAR_PARTS} />
      <mesh geometry={END_CAR_STRIPE} material={accent} raycast={ignoreRaycast} />
      <mesh geometry={NOSE_LIGHTS} material={lights} raycast={ignoreRaycast} />
    </>
  );
}

/** Three cars. The end cars swing around their couplings with the bends of the track. */
function BulletTrain({ line, motion }: ModelProps & { line: keyof typeof TRAIN_ACCENTS }) {
  const lead = useRef<THREE.Group>(null);
  const rear = useRef<THREE.Group>(null);
  const accent = TRAIN_ACCENTS[line];

  useFrame(() => {
    if (lead.current) lead.current.rotation.y = motion.leadYaw;
    if (rear.current) rear.current.rotation.y = motion.rearYaw;
  });

  return (
    <>
      <Parts parts={COACH_PARTS} />
      <mesh geometry={COACH_STRIPE} material={accent} raycast={ignoreRaycast} />
      <group ref={lead} position={[0, 0, CAR_PITCH / 2]}>
        <group position={[0, 0, CAR_PITCH / 2]}>
          <EndCar accent={accent} lights={HEADLIGHT} />
        </group>
      </group>
      <group ref={rear} position={[0, 0, -CAR_PITCH / 2]}>
        <group position={[0, 0, -CAR_PITCH / 2]} rotation={[0, Math.PI, 0]}>
          <EndCar accent={accent} lights={TAIL_LIGHT} />
        </group>
      </group>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Tour coach and car                                                          */
/* -------------------------------------------------------------------------- */

function wheels(x: number, z: number, radius: number): { tyres: THREE.BufferGeometry[]; hubs: THREE.BufferGeometry[] } {
  const disc = (discRadius: number, width: number, side: number, end: number) =>
    placed(
      new THREE.CylinderGeometry(discRadius, discRadius, width, 20).rotateZ(Math.PI / 2),
      [side * x, radius, end * z],
    );
  const corners = SIDES.flatMap((side) => SIDES.map((end): [number, number] => [side, end]));
  return {
    tyres: corners.map(([side, end]) => disc(radius, 0.036, side, end)),
    hubs: corners.map(([side, end]) => disc(radius * 0.52, 0.042, side, end)),
  };
}

const BUS_LENGTH = 0.56;
const BUS_WHEELS = wheels(0.09, 0.165, 0.044);

const BUS_PARTS: Part[] = [
  [
    merged(
      cabin({ length: BUS_LENGTH, halfWidth: 0.104, bottom: 0.036, top: 0.272, corner: 0.04 }),
      // Pillars between the side windows.
      ...SIDES.flatMap((side) =>
        [-0.17, -0.085, 0, 0.085, 0.17].map((z) => box([0.006, 0.08, 0.012], [side * 0.105, 0.187, z])),
      ),
    ),
    paint('#fcd34d', 0.35),
  ],
  [
    merged(
      cabin({
        length: BUS_LENGTH - 0.02, halfWidth: 0.098, bottom: 0.235, top: 0.281, corner: 0.05,
        exponent: 3,
      }),
      // Air conditioning on the roof.
      cabin({
        length: 0.17, halfWidth: 0.06, bottom: 0.262, top: 0.308, corner: 0.025, z: -0.07,
      }),
      ...BUS_WHEELS.hubs,
    ),
    IVORY,
  ],
  [
    cabin({
      length: BUS_LENGTH - 0.03, halfWidth: 0.1055, bottom: 0.15, top: 0.224, corner: 0.04,
      dome: 0, exponent: 12,
    }),
    SKY_GLASS,
  ],
  [
    merged(
      // Panoramic windshield wrapped around the front corners.
      placed(
        cabin({
          length: 0.09, halfWidth: 0.1065, bottom: 0.122, top: 0.238, corner: 0.042, dome: 0,
          exponent: 12,
        }),
        [0, 0, BUS_LENGTH / 2 - 0.042],
      ),
      box([0.05, 0.012, 0.09], [0, 0.306, -0.07]),
    ),
    GLASS,
  ],
  [
    merged(
      ...SIDES.map((side) => box([0.006, 0.022, 0.4], [side * 0.1035, 0.112, -0.02])),
      box([0.12, 0.02, 0.006], [0, 0.112, -BUS_LENGTH / 2]),
    ),
    paint('#f0596b', 0.35),
  ],
  [
    merged(
      ...BUS_WHEELS.tyres,
      box([0.17, 0.02, 0.02], [0, 0.056, BUS_LENGTH / 2 - 0.004]),
      box([0.17, 0.02, 0.02], [0, 0.056, -BUS_LENGTH / 2 + 0.004]),
      // Mirrors reaching forward like antennae.
      ...SIDES.map((side) => box([0.016, 0.042, 0.012], [side * 0.122, 0.2, BUS_LENGTH / 2 - 0.004])),
      ...SIDES.map((side) => box([0.03, 0.007, 0.007], [side * 0.112, 0.222, BUS_LENGTH / 2 - 0.012])),
    ),
    CHARCOAL,
  ],
  [
    merged(
      ...SIDES.map((side) => ball(0.02, [side * 0.062, 0.09, BUS_LENGTH / 2 - 0.004], [1, 1, 0.6])),
    ),
    HEADLIGHT,
  ],
  [
    merged(
      ...SIDES.map((side) => ball(0.016, [side * 0.066, 0.092, -BUS_LENGTH / 2 + 0.002], [1, 1.3, 0.6])),
    ),
    TAIL_LIGHT,
  ],
];

const CAR_LENGTH = 0.42;
const CAR_WHEELS = wheels(0.084, 0.122, 0.042);

const CAR_PARTS: Part[] = [
  [
    merged(
      cabin({
        length: CAR_LENGTH, halfWidth: 0.1, bottom: 0.034, top: 0.142, corner: 0.05, exponent: 3.6,
      }),
      cabin({
        length: 0.19, halfWidth: 0.079, bottom: 0.19, top: 0.221, corner: 0.05, z: -0.03,
        exponent: 3,
      }),
      ...SIDES.map((side) => box([0.012, 0.07, 0.014], [side * 0.079, 0.17, -0.035])),
    ),
    paint('#fb8fa0', 0.35),
  ],
  [
    cabin({
      length: 0.25, halfWidth: 0.083, bottom: 0.1, top: 0.214, corner: 0.07, z: -0.025,
      exponent: 4,
    }),
    GLASS,
  ],
  [merged(...CAR_WHEELS.hubs, box([0.1, 0.014, 0.006], [0, 0.075, CAR_LENGTH / 2])), IVORY],
  [
    merged(
      ...CAR_WHEELS.tyres,
      box([0.13, 0.018, 0.016], [0, 0.05, CAR_LENGTH / 2 - 0.006]),
      box([0.13, 0.018, 0.016], [0, 0.05, -CAR_LENGTH / 2 + 0.006]),
    ),
    CHARCOAL,
  ],
  [
    merged(...SIDES.map((side) => ball(0.019, [side * 0.057, 0.094, CAR_LENGTH / 2 - 0.006], [1, 1, 0.6]))),
    HEADLIGHT,
  ],
  [
    merged(...SIDES.map((side) => ball(0.015, [side * 0.06, 0.098, -CAR_LENGTH / 2 + 0.005], [1.2, 0.9, 0.6]))),
    TAIL_LIGHT,
  ],
];

const ROAD_VEHICLES = {
  bus: { parts: BUS_PARTS, bounce: 0.006 },
  car: { parts: CAR_PARTS, bounce: 0.0045 },
};

function RoadVehicle({ variant, motion }: ModelProps & { variant: keyof typeof ROAD_VEHICLES }) {
  const chassis = useRef<THREE.Group>(null);
  const { parts, bounce } = ROAD_VEHICLES[variant];

  useFrame(({ clock }) => {
    if (!chassis.current) return;
    const time = clock.elapsedTime;
    // Two unrelated rhythms never look like a loop. Parked, only the engine hums.
    const strength = 0.15 + motion.activity * 0.85;
    chassis.current.position.y = (1 + Math.sin(time * 9) * 0.6 + Math.sin(time * 14.3) * 0.4) * bounce * strength;
    chassis.current.rotation.x = Math.sin(time * 6.1) * 0.012 * strength;
    chassis.current.rotation.z = Math.sin(time * 4.3) * 0.016 * strength;
  });

  return (
    <group ref={chassis}>
      <Parts parts={parts} />
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/* Ferry                                                                       */
/* -------------------------------------------------------------------------- */

const HULL_STERN = -0.36;
const HULL_BOW = 0.44;
const HULL_EXPONENT = 4;

function hullSection(z: number): Section {
  const bow = THREE.MathUtils.clamp(z / HULL_BOW, 0, 1);
  const stern = THREE.MathUtils.clamp((HULL_STERN + 0.1 - z) / 0.1, 0, 1);
  return {
    z,
    halfWidth: 0.135 * (1 - bow ** 2.4) ** 0.85 * (1 - stern ** 2 * 0.12),
    bottom: -0.02 + bow ** 3 * 0.035,
    top: 0.11 + bow ** 2 * 0.04,
  };
}

function hullStripe(low: number, high: number): THREE.BufferGeometry[] {
  return SIDES.map((side) =>
    loft(sampleSections(hullSection, HULL_STERN, HULL_BOW, 40), {
      exponent: HULL_EXPONENT,
      arc: flank(side, low, high, HULL_EXPONENT),
      inflate: 0.0018,
    }),
  );
}

const upright = (radiusTop: number, radiusBottom: number, height: number, position: Vec3, lean = 0) =>
  placed(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 20), position, [lean, 0, 0]);

const FERRY_PARTS: Part[] = [
  [
    loft(capped(sampleSections(hullSection, HULL_STERN, HULL_BOW, 40), 'back'), {
      exponent: HULL_EXPONENT,
    }),
    NAVY,
  ],
  [
    merged(
      ...hullStripe(0.3, 0.55),
      // Three stepped decks, each under a slightly wider ledge.
      cabin({ length: 0.56, halfWidth: 0.108, bottom: 0.09, top: 0.178, corner: 0.04, dome: 0.3, exponent: 8, z: -0.05 }),
      cabin({ length: 0.58, halfWidth: 0.114, bottom: 0.168, top: 0.179, corner: 0.045, dome: 0, exponent: 8, z: -0.05 }),
      cabin({ length: 0.43, halfWidth: 0.092, bottom: 0.17, top: 0.238, corner: 0.04, dome: 0.3, exponent: 8, z: -0.045 }),
      cabin({ length: 0.45, halfWidth: 0.098, bottom: 0.228, top: 0.238, corner: 0.045, dome: 0, exponent: 8, z: -0.045 }),
      cabin({ length: 0.14, halfWidth: 0.084, bottom: 0.23, top: 0.302, corner: 0.035, dome: 0.3, exponent: 8, z: 0.085 }),
      upright(0.0385, 0.0395, 0.034, [0, 0.312, -0.12], -0.12),
      upright(0.005, 0.007, 0.14, [0, 0.36, 0.06], -0.1),
      box([0.075, 0.006, 0.006], [0, 0.39, 0.057]),
    ),
    WHITE,
  ],
  [
    merged(
      cabin({ length: 0.146, halfWidth: 0.0875, bottom: 0.256, top: 0.286, corner: 0.038, dome: 0, exponent: 12, z: 0.086 }),
      ...SIDES.flatMap((side) => [
        ...Array.from({ length: 10 }, (_, index) =>
          box([0.006, 0.022, 0.028], [side * 0.107, 0.138, 0.13 - index * 0.042]),
        ),
        ...Array.from({ length: 7 }, (_, index) =>
          box([0.006, 0.022, 0.028], [side * 0.091, 0.204, 0.09 - index * 0.042]),
        ),
      ]),
    ),
    SKY_GLASS,
  ],
  [
    merged(
      ...hullStripe(-0.72, -0.45),
      // Funnel, broken up by the white band above.
      upright(0.036, 0.04, 0.13, [0, 0.297, -0.12], -0.12),
    ),
    RED,
  ],
  [merged(upright(0.031, 0.031, 0.02, [0, 0.366, -0.128], -0.12)), CHARCOAL],
  [
    // Lifeboats
    merged(
      ...SIDES.flatMap((side) =>
        [-0.19, -0.09].map((z) => ball(0.02, [side * 0.112, 0.196, z], [0.8, 0.8, 1.8])),
      ),
    ),
    ORANGE,
  ],
  [ball(0.009, [0, 0.434, 0.053]), HEADLIGHT],
];

const FOAM_PER_ARM = 7;
const FOAM_ARMS = [-1, 0, 1];
const WAKE_LENGTH = 1.05;
const WAKE_HEIGHT = 0.012;

/** Vertex colours with an alpha channel: white foam that thins out towards its edges. */
function setFoamAlpha(geometry: THREE.BufferGeometry, alphaAt: (index: number) => number) {
  const { count } = geometry.getAttribute('position');
  const colors = Array.from({ length: count }, (_, index) => [1, 1, 1, alphaAt(index)]).flat();
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  return geometry;
}

/** Distance of a wake arm from the middle of the ship, at a share of its length. */
const wakeSpread = (along: number) => 0.1 + along * 0.34;
const wakeZ = (along: number) => HULL_STERN + 0.14 - along * WAKE_LENGTH;

/** Both arms of the V, strongest along their middle and near the ship. */
function createWakeArms(): THREE.BufferGeometry {
  const rows = 16;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const alphas: number[] = [];
  for (const side of SIDES) {
    for (let row = 0; row <= rows; row += 1) {
      const along = row / rows;
      const width = 0.028 + along * 0.09;
      [-1, 0, 1].forEach((edge) => {
        positions.push(side * wakeSpread(along) + edge * width, 0, wakeZ(along));
        normals.push(0, 1, 0);
        alphas.push(edge === 0 ? Math.min(1, along * 8) * (1 - along) ** 1.2 : 0);
      });
      if (row === 0) continue;
      const base = alphas.length - 6;
      for (const column of [0, 1]) {
        const [a, b, c, d] = [base, base + 1, base + 3, base + 4].map((index) => index + column);
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return setFoamAlpha(geometry, (index) => alphas[index]);
}

const WAKE_ARMS_GEOMETRY = createWakeArms();
/** The first vertex of a circle is its middle. */
const FOAM_GEOMETRY = setFoamAlpha(
  new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
  (index) => (index === 0 ? 1 : 0),
);

function WaterWake({ motion }: ModelProps) {
  const wake = useRef<THREE.Group>(null);
  const arms = useRef<THREE.MeshLambertMaterial>(null);
  const foam = useRef<THREE.Group>(null);
  const drift = useRef(0);

  useFrame(({ clock }, delta) => {
    const strength = motion.activity * motion.afloat;
    if (wake.current) wake.current.visible = strength > 0.01;
    if (strength <= 0.01) return;

    drift.current += delta * 0.55 * motion.activity;
    if (arms.current) {
      arms.current.opacity = strength * (0.72 + Math.sin(clock.elapsedTime * 3.1) * 0.1);
    }
    foam.current?.children.forEach((patch, index) => {
      const arm = FOAM_ARMS[index % FOAM_ARMS.length];
      const age = (drift.current + index / (FOAM_PER_ARM * FOAM_ARMS.length)) % 1;
      const bob = Math.sin(index * 7.3) * 0.02;
      // The middle line is the churn of the propellers, which calms down sooner.
      const along = arm === 0 ? age * 0.6 : age;
      patch.position.set(arm * wakeSpread(along) + bob, WAKE_HEIGHT * 0.5, wakeZ(along) - 0.02);
      patch.scale.setScalar(0.035 + age * 0.085);
      if (patch instanceof THREE.Mesh && patch.material instanceof THREE.Material) {
        patch.material.opacity = strength * Math.min(1, age * 7) * (1 - age) ** 1.4;
      }
    });
  });

  return (
    <group ref={wake}>
      <mesh geometry={WAKE_ARMS_GEOMETRY} position={[0, WAKE_HEIGHT, 0]} raycast={ignoreRaycast}>
        <meshLambertMaterial
          ref={arms}
          vertexColors
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <group ref={foam}>
        {Array.from({ length: FOAM_PER_ARM * FOAM_ARMS.length }, (_, index) => (
          <mesh key={index} geometry={FOAM_GEOMETRY} raycast={ignoreRaycast}>
            <meshLambertMaterial vertexColors transparent depthWrite={false} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function Ferry({ motion }: ModelProps) {
  const boat = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    if (!boat.current) return;
    boat.current.position.y = Math.sin(clock.elapsedTime * 1.5) * 0.006;
    boat.current.rotation.z = Math.sin(clock.elapsedTime * 1.7) * 0.045;
    boat.current.rotation.x = Math.sin(clock.elapsedTime * 1.3) * 0.028;
  });

  return (
    <>
      <group ref={boat}>
        <Parts parts={FERRY_PARTS} />
      </group>
      {/* Stays flat on the water while the ship rolls. */}
      <WaterWake motion={motion} />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Traveler                                                                    */
/* -------------------------------------------------------------------------- */

const SKIN = paint('#ffd9bd', 0.6);
const STRAW = paint('#fcd34d', 0.6);
const JACKET = paint('#fb7185', 0.5);
const TROUSERS = paint('#1e3a8a', 0.6);
const BOOTS = paint('#92400e', 0.65);
const BACKPACK = paint('#10b981', 0.55);

const pill = (radius: number, length: number, position: Vec3, rotation?: Vec3) =>
  placed(new THREE.CapsuleGeometry(radius, length, 6, 16), position, rotation);

const TRAVELER_PARTS: Part[] = [
  [pill(0.062, 0.07, [0, 0.18, 0]), JACKET],
  [
    merged(
      pill(0.047, 0.05, [0, 0.2, -0.078]),
      pill(0.026, 0.03, [0, 0.172, -0.122]),
      // Shoulder straps
      ...SIDES.map((side) => box([0.014, 0.1, 0.008], [side * 0.032, 0.2, 0.051])),
    ),
    BACKPACK,
  ],
  [
    merged(
      ball(0.076, [0, 0.33, 0]),
      ball(0.012, [0, 0.322, 0.076]),
    ),
    SKIN,
  ],
  [
    merged(
      ...SIDES.map((side) => ball(0.0095, [side * 0.027, 0.337, 0.069], [1, 1.35, 0.7])),
    ),
    CHARCOAL,
  ],
  [
    merged(
      // Sun hat with a drooping brim, and the bedroll strapped on top of the backpack.
      placed(new THREE.CylinderGeometry(0.072, 0.128, 0.022, 28), [0, 0.381, 0]),
      placed(new THREE.SphereGeometry(0.068, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), [0, 0.38, 0]),
      pill(0.024, 0.075, [0, 0.268, -0.085], [0, 0, Math.PI / 2]),
    ),
    STRAW,
  ],
  [placed(new THREE.CylinderGeometry(0.068, 0.071, 0.018, 28), [0, 0.394, 0]), RED],
];

/** Drawn below their joint, so they swing around it. */
const LEG_PARTS: Part[] = [
  [pill(0.024, 0.045, [0, -0.04, 0]), TROUSERS],
  [ball(0.026, [0, -0.09, 0.01], [0.95, 0.75, 1.4]), BOOTS],
];
const ARM_PARTS: Part[] = [
  [pill(0.019, 0.05, [0, -0.04, 0]), JACKET],
  [ball(0.019, [0, -0.084, 0]), SKIN],
];

const LEG_SPACING = 0.034;
const LIMB_JOINTS: { position: Vec3; splay: number; parts: Part[] }[] = [
  { position: [LEG_SPACING, 0.11, 0], splay: 0, parts: LEG_PARTS },
  { position: [-LEG_SPACING, 0.11, 0], splay: 0, parts: LEG_PARTS },
  { position: [0.066, 0.225, 0], splay: 0.35, parts: ARM_PARTS },
  { position: [-0.066, 0.225, 0], splay: -0.35, parts: ARM_PARTS },
];
const STRIDE_SPEED = 8.5;
const FOOTSTEP_GEOMETRY = new THREE.RingGeometry(0.84, 1, 36).rotateX(-Math.PI / 2);

function Traveler({ motion }: ModelProps) {
  const body = useRef<THREE.Group>(null);
  const limbs = useRef<(THREE.Group | null)[]>([]);
  const footstep = useRef<THREE.Mesh>(null);
  const footstepMaterial = useRef<THREE.MeshBasicMaterial>(null);
  const phase = useRef(0);

  useFrame(({ clock }, delta) => {
    const { activity } = motion;
    phase.current += delta * STRIDE_SPEED * activity;
    const stride = Math.sin(phase.current) * activity;

    if (body.current) {
      // Highest while one leg passes the other. Waiting, the traveler only breathes.
      const hop = Math.abs(Math.cos(phase.current)) * 0.05 * activity;
      const breath = (1 + Math.sin(clock.elapsedTime * 2.2)) * 0.003;
      body.current.position.y = hop + breath;
      body.current.rotation.set(0.07 * activity, stride * 0.1, stride * 0.07);
    }
    // Left leg, right leg, left arm, right arm: each arm swings against the leg on its side.
    [0.7, -0.7, -0.75, 0.75].forEach((reach, index) => {
      const limb = limbs.current[index];
      if (limb) limb.rotation.x = stride * reach;
    });

    // Feet land at the widest point of every stride.
    const steps = phase.current / Math.PI - 0.5;
    const sinceStep = THREE.MathUtils.euclideanModulo(steps, 1);
    // Limbs with a negative angle reach forward: the right leg first, then the left.
    const landed = Math.floor(steps) % 2 === 0 ? -1 : 1;
    if (footstep.current) {
      footstep.current.position.x = landed * LEG_SPACING;
      footstep.current.scale.setScalar(0.035 + sinceStep * 0.12);
    }
    if (footstepMaterial.current) {
      footstepMaterial.current.opacity = (1 - sinceStep) ** 1.5 * 0.65 * activity;
    }
  });

  return (
    <>
      <group ref={body}>
        <Parts parts={TRAVELER_PARTS} />
        {LIMB_JOINTS.map(({ position, splay, parts }, index) => (
          <group
            key={index}
            ref={(limb) => {
              limbs.current[index] = limb;
            }}
            position={position}
            rotation={[0, 0, splay]}
          >
            <Parts parts={parts} />
          </group>
        ))}
      </group>
      <mesh
        ref={footstep}
        geometry={FOOTSTEP_GEOMETRY}
        position={[0, 0.01, 0.045]}
        raycast={ignoreRaycast}
      >
        <meshBasicMaterial
          ref={footstepMaterial}
          color="#ffffff"
          transparent
          opacity={0}
          depthWrite={false}
        />
      </mesh>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Vehicle selection                                                           */
/* -------------------------------------------------------------------------- */

interface VehicleModelProps extends ModelProps {
  transport: TransportType;
  livery?: Livery;
}

function renderVehicle({ transport, motion, livery = 'sky' }: VehicleModelProps): ReactNode {
  switch (transport) {
    case 'flight':
      return <Airplane livery={livery} />;
    case 'shinkansen':
    case 'train':
      return <BulletTrain line={transport} motion={motion} />;
    case 'bus':
    case 'car':
      return <RoadVehicle variant={transport} motion={motion} />;
    case 'ferry':
      return <Ferry motion={motion} />;
    case 'walk':
      return <Traveler motion={motion} />;
  }
}

const VEHICLE_SCALE: Record<TransportType, number> = {
  flight: 1.45,
  shinkansen: 1.05,
  train: 1.05,
  bus: 1.15,
  car: 1.15,
  ferry: 1.2,
  walk: 1.15,
};

const VehicleModel = memo(function VehicleModel(props: VehicleModelProps) {
  return <group scale={VEHICLE_SCALE[props.transport]}>{renderVehicle(props)}</group>;
});

/* -------------------------------------------------------------------------- */
/* Motion                                                                      */
/* -------------------------------------------------------------------------- */

const scratchTangent = new THREE.Vector3();
const scratchAhead = new THREE.Vector3();
const scratchBehind = new THREE.Vector3();
const scratchCoupling = new THREE.Vector3();
const scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const scratchQuaternion = new THREE.Quaternion();
const scratchInverse = new THREE.Quaternion();

/** How much of the route's slope each vehicle leans into; short hops are steep arcs. */
function getPitchFactor(transport: TransportType): number {
  if (transport === 'flight') return 0.85;
  return transport === 'walk' ? 0 : 0.45;
}

/** Points +Z along `tangent`. Returns null when the direction has no usable heading. */
function getHeading(
  tangent: THREE.Vector3,
  pitchFactor: number,
  bank: number,
): THREE.Quaternion | null {
  const horizontal = Math.hypot(tangent.x, tangent.z);
  if (horizontal < 1e-4) return null;
  scratchEuler.set(
    -Math.atan2(tangent.y, horizontal) * pitchFactor,
    Math.atan2(tangent.x, tangent.z),
    bank,
    'YXZ',
  );
  return scratchQuaternion.setFromEuler(scratchEuler);
}

/** Vehicles stay miniature on city streets and visible from Hokkaido-to-Okinawa distance. */
function getVehicleScale(cameraDistance: number): number {
  return THREE.MathUtils.clamp(cameraDistance * 0.028, 0.16, 2.2);
}

const BANK_LOOKAHEAD = 0.05;

/** Roll that leans an aircraft into the upcoming bend of its route. */
function getBank(curve: THREE.Curve<THREE.Vector3>, t: number, direction: 1 | -1): number {
  const ahead = THREE.MathUtils.clamp(t + BANK_LOOKAHEAD * direction, 0, 1);
  curve.getTangentAt(t, scratchTangent);
  curve.getTangentAt(ahead, scratchAhead);
  // Signed turn over the next stretch; positive is a left turn.
  const turn = scratchTangent.z * scratchAhead.x - scratchTangent.x * scratchAhead.z;
  return THREE.MathUtils.clamp(-turn * 2.5, -0.5, 0.5);
}

function isTrain(transport: TransportType): transport is 'shinkansen' | 'train' {
  return transport === 'shinkansen' || transport === 'train';
}

/** Point at a distance along a route. The route continues straight on beyond both of its ends. */
function getPointAlong(curve: THREE.Curve<THREE.Vector3>, distance: number, target: THREE.Vector3) {
  const length = curve.getLength();
  const inside = THREE.MathUtils.clamp(distance, 0, length);
  curve.getPointAt(inside / length, target);
  if (inside !== distance) {
    curve.getTangentAt(inside / length, scratchTangent);
    target.addScaledVector(scratchTangent, distance - inside);
  }
  return target;
}

/** Direction of a long vehicle that touches the track at both ends, `reach` apart from its middle. */
function getChord(curve: THREE.Curve<THREE.Vector3>, distance: number, reach: number) {
  getPointAlong(curve, distance - reach, scratchBehind);
  return getPointAlong(curve, distance + reach, scratchAhead).sub(scratchBehind);
}

/** The bellows cannot stretch around anything sharper. */
const MAX_COUPLING_ANGLE = 0.5;

/** Turns the end cars of a train so that each of them points along its own part of the track. */
function articulate(
  motion: VehicleMotion,
  train: THREE.Object3D,
  curve: THREE.Curve<THREE.Vector3>,
  distance: number,
  direction: 1 | -1,
  scale: number,
  delta: number,
) {
  const pitch = CAR_PITCH * scale;
  scratchInverse.copy(train.quaternion).invert();
  const getYaw = (end: 1 | -1): number => {
    getPointAlong(curve, distance + end * direction * pitch, scratchAhead);
    scratchAhead.sub(train.position).applyQuaternion(scratchInverse);
    scratchCoupling.set(0, 0, (end * pitch) / 2);
    const { x, z } = scratchAhead.sub(scratchCoupling);
    // On a hairpin or a hop on the spot the track gives no direction to follow.
    if (z * end <= 0) return 0;
    return THREE.MathUtils.clamp(
      Math.atan2(x * end, z * end),
      -MAX_COUPLING_ANGLE,
      MAX_COUPLING_ANGLE,
    );
  };
  motion.leadYaw = THREE.MathUtils.damp(motion.leadYaw, getYaw(1), 10, delta);
  motion.rearYaw = THREE.MathUtils.damp(motion.rearYaw, getYaw(-1), 10, delta);
}

/** Sea lanes run just above the ocean, everything on land far higher. */
const AFLOAT_BELOW = 0.3;
/** Frames may land between two tour updates, so movement only ends after a short silence. */
const MOVEMENT_TIMEOUT = 0.15;

export interface TourVehicleProps {
  items: ItineraryItem[];
  /** Continuous position along the itinerary, 0 to items.length - 1. */
  tourProgress: number;
  isTourActive: boolean;
  vehiclePosRef: React.MutableRefObject<[number, number, number] | null>;
}

type TouringVehicleProps = Omit<TourVehicleProps, 'isTourActive'>;

function TouringVehicle({ items, tourProgress, vehiclePosRef }: TouringVehicleProps) {
  const vehicle = useRef<THREE.Group>(null);
  const model = useRef<THREE.Group>(null);
  const contrail = useRef<THREE.Group>(null);
  const hasHeading = useRef(false);
  const lastMove = useRef({ progress: tourProgress, secondsAgo: Infinity });
  const [motion] = useState(createMotion);
  const [contrailFlow] = useState(createContrailFlow);

  const { legs, firstStop } = useMemo(() => {
    const coords = getDisplayCoords(items);
    const stops = items.map((item) => coords.get(item.id) ?? item.coords);
    const legs = items.slice(1).map((item, index) => {
      const from = stops[index];
      const to = stops[index + 1];
      const airborne = isAirborneLeg(from, to, item.transport);
      return {
        curve: buildSegmentCurve(from, to, item.transport),
        layerHeight: getDayLayerHeight(item.day),
        airborne,
        // Anything that crosses the sea through the air has to be a plane.
        transport: airborne ? 'flight' : item.transport,
      };
    });
    return { legs, firstStop: stops.at(0) };
  }, [items]);

  const progress = THREE.MathUtils.clamp(tourProgress, 0, legs.length);
  const segmentIndex = Math.max(0, Math.min(Math.floor(progress), legs.length - 1));
  const t = progress - segmentIndex;
  const transport = legs[segmentIndex]?.transport ?? items[0]?.transport ?? 'walk';

  useEffect(
    () => () => {
      vehiclePosRef.current = null;
    },
    [vehiclePosRef],
  );

  useFrame(({ camera }, delta) => {
    const group = vehicle.current;
    if (!group || !firstStop) {
      vehiclePosRef.current = null;
      return;
    }

    const move = lastMove.current;
    move.secondsAgo = move.progress === progress ? move.secondsAgo + delta : 0;
    move.progress = progress;
    const isMoving = move.secondsAgo < MOVEMENT_TIMEOUT;
    motion.activity = THREE.MathUtils.damp(motion.activity, isMoving ? 1 : 0, 6, delta);

    // A trip with a single stop has no legs: the vehicle waits there.
    const leg = legs.at(segmentIndex);
    if (leg) leg.curve.getPointAt(t, group.position);
    else group.position.set(...firstStop);

    const cameraDistance = camera.position.distanceTo(group.position);
    const viewScale = getVehicleScale(cameraDistance);
    const modelScale = viewScale * VEHICLE_SCALE[transport];
    // Wheels rest on top of the route instead of inside it.
    const radius = getRouteRadius(leg?.airborne ?? false);
    const lift = (leg?.layerHeight ?? 0) + radius * getRouteWidthFactor(radius, cameraDistance);
    if (model.current) {
      model.current.scale.setScalar(viewScale);
      model.current.position.y = lift;
    }

    if (leg) {
      const { curve, airborne } = leg;
      const travelled = t * curve.getLength();
      const bank = airborne ? getBank(curve, t, 1) : 0;
      const direction = isTrain(transport)
        ? getChord(curve, travelled, (CAR_PITCH / 2) * modelScale)
        : curve.getTangentAt(t, scratchTangent);
      const heading = getHeading(direction, getPitchFactor(transport), bank);
      if (heading) {
        // Snap on the first frame, then turn smoothly between segments.
        if (hasHeading.current) group.quaternion.slerp(heading, 1 - Math.exp(-9 * delta));
        else group.quaternion.copy(heading);
        hasHeading.current = true;
      }

      if (isTrain(transport)) {
        articulate(motion, group, curve, travelled, 1, modelScale, delta);
      }
      motion.afloat = THREE.MathUtils.damp(
        motion.afloat,
        group.position.y < AFLOAT_BELOW ? 1 : 0,
        5,
        delta,
      );
      if (contrail.current) {
        contrail.current.visible = airborne;
        if (airborne) {
          updateContrail(contrail.current.children, contrailFlow, {
            curve,
            flown: travelled,
            direction: 1,
            scale: modelScale,
            lift: lift + AIRPLANE_HEIGHT * modelScale,
            opacity: 0.9,
          });
        }
      }
    } else if (contrail.current) {
      contrail.current.visible = false;
    }

    const { x, y, z } = group.position;
    if (vehiclePosRef.current) {
      vehiclePosRef.current[0] = x;
      vehiclePosRef.current[1] = y;
      vehiclePosRef.current[2] = z;
    } else {
      vehiclePosRef.current = [x, y, z];
    }
  });

  if (!firstStop) return null;
  return (
    <>
      <group ref={vehicle}>
        <group ref={model}>
          <VehicleModel transport={transport} motion={motion} />
        </group>
      </group>
      <group ref={contrail}>
        <Contrail />
      </group>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Ambient traffic                                                             */
/* -------------------------------------------------------------------------- */

function getPresetCoords(id: string): [number, number, number] {
  const preset = PRESET_LOCATIONS.find((location) => location.id === id);
  if (!preset) throw new Error(`Unknown preset location: ${id}`);
  return preset.coords;
}

/** Share of the flight over which the plane appears after take-off and vanishes on landing. */
const AMBIENT_FADE = 0.05;

interface AmbientJetProps {
  from: string;
  to: string;
  /** Duration of a flight in one direction. */
  seconds: number;
  /** Flights already completed when the scene opens, so that several jets never move in step. */
  phase?: number;
  livery?: Livery;
}

/** Shuttles between two airports along the same airway the itinerary uses. */
function AmbientJet({ from, to, seconds, phase = 0, livery }: AmbientJetProps) {
  const plane = useRef<THREE.Group>(null);
  const contrail = useRef<THREE.Group>(null);
  const [motion] = useState(createMotion);
  const [contrailFlow] = useState(createContrailFlow);
  const airway = useMemo(
    () => buildSegmentCurve(getPresetCoords(from), getPresetCoords(to), 'flight'),
    [from, to],
  );

  useFrame(({ camera, clock }) => {
    if (!plane.current) return;
    const flights = clock.elapsedTime / seconds + phase;
    const flown = flights % 1;
    const direction = Math.floor(flights) % 2 === 0 ? 1 : -1;
    const t = direction === 1 ? flown : 1 - flown;

    airway.getPointAt(t, plane.current.position);
    const bank = getBank(airway, t, direction);
    airway.getTangentAt(t, scratchTangent).multiplyScalar(direction);
    const heading = getHeading(scratchTangent, getPitchFactor('flight'), bank);
    if (heading) plane.current.quaternion.copy(heading);

    // Hides the turnaround at each airport.
    const visibility = THREE.MathUtils.clamp(Math.min(flown, 1 - flown) / AMBIENT_FADE, 0.001, 1);
    const scale = getVehicleScale(camera.position.distanceTo(plane.current.position));
    plane.current.scale.setScalar(scale * visibility);

    if (contrail.current) {
      const modelScale = scale * VEHICLE_SCALE.flight;
      updateContrail(contrail.current.children, contrailFlow, {
        curve: airway,
        flown: flown * airway.getLength(),
        direction,
        scale: modelScale,
        lift: AIRPLANE_HEIGHT * modelScale,
        opacity: 0.8 * visibility,
      });
    }
  });

  return (
    <>
      <group ref={plane}>
        <VehicleModel transport="flight" motion={motion} livery={livery} />
      </group>
      <group ref={contrail}>
        <Contrail />
      </group>
    </>
  );
}

const TOKAIDO_SECONDS = 46;
const TOKAIDO_STOP_SECONDS = 4;
/** Decoration, so a little smaller than the trains of a tour. */
const AMBIENT_TRAIN_SIZE = 0.72;
/** Routes float this far above the rails drawn on the map. */
const RAIL_DROP = 0.055;
/** Share of the ride spent gaining speed, and again slowing down. */
const ACCELERATION_SHARE = 0.16;

/** Distance covered, 0 to 1, by a train that accelerates, cruises and brakes. */
function rideProgress(time: number): number {
  const ramp = (elapsed: number) => elapsed ** 2 / (2 * ACCELERATION_SHARE * (1 - ACCELERATION_SHARE));
  if (time < ACCELERATION_SHARE) return ramp(time);
  if (time > 1 - ACCELERATION_SHARE) return 1 - ramp(1 - time);
  return (time - ACCELERATION_SHARE / 2) / (1 - ACCELERATION_SHARE);
}

/** Shinkansen running back and forth on the real Tokaido line between Tokyo and Osaka. */
function AmbientShinkansen() {
  const train = useRef<THREE.Group>(null);
  const [motion] = useState(createMotion);
  const line = useMemo(
    // Follows `buildRealRouteWaypoints`, like every route on the map.
    () =>
      buildSegmentCurve(
        getPresetCoords('tokyo_station'),
        getPresetCoords('osaka_namba'),
        'shinkansen',
      ),
    [],
  );

  useFrame(({ camera, clock }, delta) => {
    if (!train.current) return;
    const rides = clock.elapsedTime / (TOKAIDO_SECONDS + TOKAIDO_STOP_SECONDS);
    // Both ends of the train are alike, so turning it around in the station only swaps its lights.
    const direction = Math.floor(rides) % 2 === 0 ? 1 : -1;
    const ridden = rideProgress(
      Math.min(1, ((rides % 1) * (TOKAIDO_SECONDS + TOKAIDO_STOP_SECONDS)) / TOKAIDO_SECONDS),
    );
    const t = direction === 1 ? ridden : 1 - ridden;

    line.getPointAt(t, train.current.position);
    const scale =
      getVehicleScale(camera.position.distanceTo(train.current.position)) * AMBIENT_TRAIN_SIZE;
    train.current.scale.setScalar(scale);

    const distance = t * line.getLength();
    const modelScale = scale * VEHICLE_SCALE.shinkansen;
    const chord = getChord(line, distance, (CAR_PITCH / 2) * modelScale).multiplyScalar(direction);
    const heading = getHeading(chord, getPitchFactor('shinkansen'), 0);
    if (heading) train.current.quaternion.copy(heading);
    articulate(motion, train.current, line, distance, direction, modelScale, delta);
    train.current.position.y -= RAIL_DROP;
  });

  return (
    <group ref={train}>
      <VehicleModel transport="shinkansen" motion={motion} />
    </group>
  );
}

/** Life on the map between tours. Gone during a tour, so nothing competes with its vehicle. */
function AmbientTraffic() {
  return (
    <>
      <AmbientJet from="icn" to="fuk_airport" seconds={32} />
      <AmbientJet from="icn" to="nrt" seconds={52} phase={0.4} livery="coral" />
      <AmbientShinkansen />
    </>
  );
}

export function TourVehicle({ isTourActive, ...tour }: TourVehicleProps) {
  return isTourActive ? <TouringVehicle {...tour} /> : <AmbientTraffic />;
}
