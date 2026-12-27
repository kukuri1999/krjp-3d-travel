import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Html, useCursor } from '@react-three/drei';
import * as THREE from 'three';
import {
  CATEGORY_META,
  DAY_COLOR_PALETTE,
  TRANSPORT_META,
  getDayColor,
} from '../../data/presets';
import { buildRealRouteWaypoints, isAirborneLeg } from '../../data/realRoutes';
import { localizedLabel, translate } from '../../i18n/translations';
import type {
  DayNumber,
  FlightMeta,
  ItineraryItem,
  Locale,
  TransportType,
} from '../../types/trip';
import { getTerrainElevationAt } from '../../utils/geo';

type Vec3 = [number, number, number];

/* -------------------------------------------------------------------------- */
/* Shared route helpers                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Stops closer than this on the ground plane are fanned out around their shared landmark. About
 * 250 m: neighbouring places downtown are only 0.02 to 0.1 apart and must keep their real position.
 */
const CLUSTER_DISTANCE = 0.015;
const SPIRAL_INNER_RADIUS = 0.045;
const SPIRAL_OUTER_RADIUS = 0.065;
const SPIRAL_TURN_GAP = 0.045;
const SPIRAL_CAPACITY = 8;
const SPIRAL_PHASE_STEPS = 16;

interface StopCluster {
  x: number;
  z: number;
  members: ItineraryItem[];
}

function getSpiralOffset(index: number, count: number, phase: number): [number, number] {
  // Beyond one full turn the pins would touch, so extra stops continue on a wider turn.
  const turn = Math.floor(index / SPIRAL_CAPACITY);
  const slot = index % SPIRAL_CAPACITY;
  const slots = Math.min(SPIRAL_CAPACITY, count - turn * SPIRAL_CAPACITY);
  const spread = slots > 1 ? slot / (slots - 1) : 0;
  const radius =
    SPIRAL_INNER_RADIUS + (SPIRAL_OUTER_RADIUS - SPIRAL_INNER_RADIUS) * spread + turn * SPIRAL_TURN_GAP;
  const angle = phase + (slot / slots) * Math.PI * 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

/** Rotates the spiral so its pins stay as far as possible from neighbouring landmarks. */
function pickSpiralPhase(cluster: StopCluster, clusters: StopCluster[]): number {
  let bestPhase = 0;
  let bestClearance = -Infinity;

  for (let step = 0; step < SPIRAL_PHASE_STEPS; step += 1) {
    const phase = (step / SPIRAL_PHASE_STEPS) * Math.PI * 2;
    let clearance = Infinity;
    for (let i = 0; i < cluster.members.length; i += 1) {
      const [dx, dz] = getSpiralOffset(i, cluster.members.length, phase);
      for (const other of clusters) {
        if (other === cluster) continue;
        clearance = Math.min(
          clearance,
          Math.hypot(cluster.x + dx - other.x, cluster.z + dz - other.z),
        );
      }
    }
    if (clearance > bestClearance) {
      bestClearance = clearance;
      bestPhase = phase;
    }
  }

  return bestPhase;
}

/** Lifts stops to the height routes run at, so lines meet the pins without a kink at each end. */
const STOP_CLEARANCE = 0.08;

/** World position used to draw each stop, keyed by item id. Stops never share a position. */
export function getDisplayCoords(items: ItineraryItem[]): Map<string, [number, number, number]> {
  const clusters: StopCluster[] = [];
  for (const item of items) {
    const [x, , z] = item.coords;
    const cluster = clusters.find((c) => Math.hypot(c.x - x, c.z - z) < CLUSTER_DISTANCE);
    if (cluster) cluster.members.push(item);
    else clusters.push({ x, z, members: [item] });
  }

  const result = new Map<string, Vec3>();
  for (const cluster of clusters) {
    const { members } = cluster;
    if (members.length === 1) {
      const [x, y, z] = members[0].coords;
      result.set(members[0].id, [x, y + STOP_CLEARANCE, z]);
      continue;
    }
    const phase = pickSpiralPhase(cluster, clusters);
    members.forEach((item, index) => {
      const [dx, dz] = getSpiralOffset(index, members.length, phase);
      const x = cluster.x + dx;
      const z = cluster.z + dz;
      result.set(item.id, [x, getTerrainElevationAt(x, z) + STOP_CLEARANCE, z]);
    });
  }
  return result;
}

const MIN_CURVE_LENGTH = 0.001;

/** Smooth curve along the real road, railway, sea lane or airway between two stops. */
export function buildSegmentCurve(
  fromCoords: [number, number, number],
  toCoords: [number, number, number],
  transport: TransportType,
): THREE.CatmullRomCurve3 {
  let points = buildRealRouteWaypoints(fromCoords, toCoords, transport).map(
    (point) => new THREE.Vector3(...point),
  );
  const length = points
    .slice(1)
    .reduce((sum, point, index) => sum + point.distanceTo(points[index]), 0);
  if (points.length < 2 || length < MIN_CURVE_LENGTH) {
    // Tubes and tangents need some length to work with.
    const start = new THREE.Vector3(...fromCoords);
    points = [start, start.clone().add(new THREE.Vector3(0, 0.02, 0))];
  }

  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.35);
  // Keeps speed even along routes with many bends.
  curve.arcLengthDivisions = Math.max(200, points.length * 8);
  return curve;
}

const GROUND_ROUTE_RADIUS = { active: 0.032, dimmed: 0.016 };
const FLIGHT_ROUTE_RADIUS = { active: 0.07, dimmed: 0.03 };

export function getRouteRadius(airborne: boolean, dimmed = false): number {
  const radius = airborne ? FLIGHT_ROUTE_RADIUS : GROUND_ROUTE_RADIUS;
  return dimmed ? radius.dimmed : radius.active;
}

/** Position of a day in the stack, from 1. Starts over with the colours, so long trips stay low. */
function getDayLayer(day: DayNumber): number {
  return ((day - 1) % DAY_COLOR_PALETTE.length) + 1;
}

/** Days that share a road or railway are stacked, so their colours do not flicker through. */
export function getDayLayerHeight(day: DayNumber): number {
  return getDayLayer(day) * 0.0025;
}

/** From the overview the stack is thinner than the depth buffer can tell, so bias it as well. */
const DEPTH_UNITS_PER_LAYER = 4;

/** Close up, routes stop at this radius per unit of distance instead of burying the streets. */
const MAX_RADIUS_PER_DISTANCE = 0.0029;
/** Beyond this distance routes widen again, so they stay visible from the overview. */
const WIDEN_DISTANCE = 36;

/** How much a route of the given radius is widened or slimmed at a distance from the camera. */
export function getRouteWidthFactor(radius: number, cameraDistance: number): number {
  const slimmed = Math.min(1, (cameraDistance * MAX_RADIUS_PER_DISTANCE) / radius);
  return slimmed * Math.max(1, cameraDistance / WIDEN_DISTANCE);
}

/* -------------------------------------------------------------------------- */
/* Shared geometry                                                             */
/* -------------------------------------------------------------------------- */

const PIN_FLOAT_HEIGHT = 0.45;
const PIN_HEAD_RADIUS = 0.125;
const PIN_HEAD_HEIGHT = 0.3;

function createPinGeometry(): THREE.LatheGeometry {
  // Straight cone from the tip, tangent to a round head.
  const tangentAngle = Math.asin(PIN_HEAD_RADIUS / PIN_HEAD_HEIGHT);
  const points = [new THREE.Vector2(0, 0)];
  const steps = 14;
  for (let i = 0; i <= steps; i += 1) {
    const angle = -tangentAngle + (i / steps) * (Math.PI / 2 + tangentAngle);
    points.push(
      new THREE.Vector2(
        Math.max(0, Math.cos(angle) * PIN_HEAD_RADIUS),
        PIN_HEAD_HEIGHT + Math.sin(angle) * PIN_HEAD_RADIUS,
      ),
    );
  }
  return new THREE.LatheGeometry(points, 24);
}

const PIN_GEOMETRY = createPinGeometry();
const PIN_CAP_GEOMETRY = new THREE.SphereGeometry(0.058, 16, 12);
const PIN_HIT_GEOMETRY = new THREE.SphereGeometry(0.17, 10, 8);
const GROUND_DOT_GEOMETRY = new THREE.CircleGeometry(0.075, 20).rotateX(-Math.PI / 2);
const PULSE_RING_GEOMETRY = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
const BEAD_GEOMETRY = new THREE.SphereGeometry(0.115, 16, 12);
/** Circles the pin head with a gap, so it stands out even on a day of the same colour. */
const ACCENT_RING_GEOMETRY = new THREE.TorusGeometry(0.162, 0.013, 8, 36).rotateX(-Math.PI / 2);
/** Four-sided hotel roof with its eaves parallel to the axes. */
const HOTEL_ROOF_GEOMETRY = new THREE.ConeGeometry(0.105, 0.085, 4).rotateY(Math.PI / 4);

/** Decorative meshes must never swallow clicks meant for pins or the terrain. */
const ignoreRaycast = () => undefined;

/* -------------------------------------------------------------------------- */
/* Route segments                                                              */
/* -------------------------------------------------------------------------- */

const DIMMED_OPACITY = 0.18;
const BEAD_OFFSETS = [0, 1, 2, 3, 4, 5].map((i) => i / 6);

type Emphasis = 'normal' | 'highlighted' | 'dimmed';

function getEmphasis(day: DayNumber, selectedDay: DayNumber | 'all'): Emphasis {
  if (selectedDay === 'all') return 'normal';
  return day === selectedDay ? 'highlighted' : 'dimmed';
}

function fadeMaterial(material: THREE.Material | null, target: number, delta: number) {
  if (!material || material.opacity === target) return;
  const next = THREE.MathUtils.damp(material.opacity, target, 7, delta);
  material.opacity = Math.abs(next - target) < 0.004 ? target : next;
  material.depthWrite = material.opacity > 0.6;
}

/** `getRouteWidthFactor` per vertex, so a route tapers naturally towards the horizon. */
const ADAPTIVE_WIDTH_CHUNK = /* glsl */ `
  #include <begin_vertex>
  float routeDistance = distance(cameraPosition, (modelMatrix * vec4(position, 1.0)).xyz);
  float routeWidth = min(1.0, routeDistance * ${MAX_RADIUS_PER_DISTANCE} / routeRadius)
    * max(1.0, routeDistance / ${WIDEN_DISTANCE.toFixed(1)});
  transformed += normal * tubeRadius * (routeWidth - 1.0);
`;

/**
 * Material hook that adapts a tube's width to the camera distance and adds a smooth directional
 * pulse traveling from start to end along active ground/rail/ferry routes (0 extra draw calls).
 */
function useAdaptiveWidth(
  routeRadius: number,
  tubeRadius = routeRadius,
  flowSpeed = 0,
): { onBeforeCompile: THREE.Material['onBeforeCompile']; timeUniform: { value: number } } {
  const [uniforms] = useState(() => ({
    routeRadius: { value: routeRadius },
    tubeRadius: { value: tubeRadius },
    uFlowTime: { value: 0 },
    uFlowSpeed: { value: flowSpeed },
  }));
  useLayoutEffect(() => {
    uniforms.routeRadius.value = routeRadius;
    uniforms.tubeRadius.value = tubeRadius;
    uniforms.uFlowSpeed.value = flowSpeed;
  }, [uniforms, routeRadius, tubeRadius, flowSpeed]);

  const onBeforeCompile = useCallback<THREE.Material['onBeforeCompile']>(
    (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = `uniform float routeRadius;
uniform float tubeRadius;
varying float vRouteAlong;
${shader.vertexShader
  .replace('#include <begin_vertex>', ADAPTIVE_WIDTH_CHUNK)
  .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRouteAlong = uv.x;')}`;
      if (flowSpeed > 0) {
        shader.fragmentShader = `uniform float uFlowTime;
uniform float uFlowSpeed;
varying float vRouteAlong;
${shader.fragmentShader.replace(
  '#include <emissivemap_fragment>',
  `#include <emissivemap_fragment>
  float flowPhase = fract(vRouteAlong * 7.0 - uFlowTime * uFlowSpeed);
  float pulse = smoothstep(0.0, 0.25, flowPhase) * (1.0 - smoothstep(0.25, 0.55, flowPhase));
  totalEmissiveRadiance += vec3(0.45, 0.52, 0.62) * pulse * 0.55;`,
)}`;
      }
    },
    [uniforms, flowSpeed],
  );
  return { onBeforeCompile, timeUniform: uniforms.uFlowTime };
}

function useTubeGeometry(curve: THREE.CatmullRomCurve3, radius: number): THREE.TubeGeometry {
  const tubularSegments = Math.max(24, curve.points.length * 8);
  const geometry = useMemo(
    () => new THREE.TubeGeometry(curve, tubularSegments, radius, 10, false),
    [curve, tubularSegments, radius],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return geometry;
}

interface FlightEffectsProps {
  curve: THREE.CatmullRomCurve3;
  color: string;
  radius: number;
  dimmed: boolean;
}

/** Soft halo plus beads travelling from departure to arrival. */
function FlightEffects({ curve, color, radius, dimmed }: FlightEffectsProps) {
  const haloRadius = radius * 2.4;
  const halo = useTubeGeometry(curve, haloRadius);
  const { onBeforeCompile: adaptHaloWidth } = useAdaptiveWidth(radius, haloRadius);
  const haloMaterial = useRef<THREE.MeshBasicMaterial>(null);
  const beads = useRef<THREE.Group>(null);
  // One material for all beads so they fade together.
  const beadMaterial = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, toneMapped: false }),
    [],
  );
  useEffect(() => () => beadMaterial.dispose(), [beadMaterial]);

  useFrame(({ camera, clock }, delta) => {
    if (haloMaterial.current) {
      const breathing = 0.2 + Math.sin(clock.elapsedTime * 1.8) * 0.05;
      haloMaterial.current.opacity = THREE.MathUtils.damp(
        haloMaterial.current.opacity,
        dimmed ? 0.04 : breathing,
        7,
        delta,
      );
    }
    beadMaterial.opacity = THREE.MathUtils.damp(
      beadMaterial.opacity,
      dimmed ? 0.22 : 0.95,
      7,
      delta,
    );
    beads.current?.children.forEach((bead, index) => {
      const progress = (clock.elapsedTime * 0.09 + BEAD_OFFSETS[index]) % 1;
      curve.getPointAt(progress, bead.position);
      // Beads grow out of the departure stop and shrink into the arrival stop.
      const growth = Math.min(1, Math.sin(progress * Math.PI) * 3);
      const width = getRouteWidthFactor(radius, camera.position.distanceTo(bead.position));
      bead.scale.setScalar(Math.max(0.001, growth * width));
    });
  });

  return (
    <>
      <mesh geometry={halo} raycast={ignoreRaycast} renderOrder={1}>
        <meshBasicMaterial
          ref={haloMaterial}
          onBeforeCompile={adaptHaloWidth}
          color={color}
          transparent
          opacity={0}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <group ref={beads}>
        {BEAD_OFFSETS.map((offset) => (
          <mesh
            key={offset}
            geometry={BEAD_GEOMETRY}
            material={beadMaterial}
            raycast={ignoreRaycast}
            renderOrder={2}
          />
        ))}
      </group>
    </>
  );
}

interface RouteSegmentProps {
  from: Vec3;
  to: Vec3;
  transport: TransportType;
  day: DayNumber;
  emphasis: Emphasis;
}

const RouteSegment = memo(function RouteSegment({
  from,
  to,
  transport,
  day,
  emphasis,
}: RouteSegmentProps) {
  const [fromX, fromY, fromZ] = from;
  const [toX, toY, toZ] = to;
  // Keyed on numbers so editing an item's text never rebuilds geometry.
  const curve = useMemo(
    () => buildSegmentCurve([fromX, fromY, fromZ], [toX, toY, toZ], transport),
    [fromX, fromY, fromZ, toX, toY, toZ, transport],
  );

  const airborne = isAirborneLeg(from, to, transport);
  const radius = getRouteRadius(airborne, emphasis === 'dimmed');
  const geometry = useTubeGeometry(curve, radius);
  const flowSpeed = airborne
    ? 0
    : transport === 'shinkansen'
      ? 0.95
      : transport === 'ferry'
        ? 0.45
        : 0.65;
  const { onBeforeCompile: adaptWidth, timeUniform } = useAdaptiveWidth(radius, radius, flowSpeed);

  const color = getDayColor(day);
  const glowColor = useMemo(
    () => `#${new THREE.Color(color).lerp(new THREE.Color('#7dd3fc'), 0.45).getHexString()}`,
    [color],
  );

  const targetOpacity = emphasis === 'dimmed' ? DIMMED_OPACITY : emphasis === 'normal' ? 0.92 : 1;
  const [initialOpacity] = useState(targetOpacity);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }, delta) => {
    fadeMaterial(material.current, targetOpacity, delta);
    if (flowSpeed > 0) {
      timeUniform.value = emphasis === 'dimmed' ? 0 : clock.elapsedTime;
    }
  });

  return (
    <group position={[0, getDayLayerHeight(day), 0]}>
      <mesh geometry={geometry} raycast={ignoreRaycast}>
        <meshStandardMaterial
          ref={material}
          onBeforeCompile={adaptWidth}
          color={color}
          emissive={color}
          emissiveIntensity={airborne ? 0.6 : 0.35}
          roughness={0.35}
          transparent
          opacity={initialOpacity}
          polygonOffset
          polygonOffsetUnits={-DEPTH_UNITS_PER_LAYER * getDayLayer(day)}
        />
      </mesh>
      {airborne && (
        <FlightEffects
          curve={curve}
          color={glowColor}
          radius={radius}
          dimmed={emphasis === 'dimmed'}
        />
      )}
    </group>
  );
});

/* -------------------------------------------------------------------------- */
/* Pins                                                                        */
/* -------------------------------------------------------------------------- */

/** Pins keep a similar size on screen from street level up to the Korea + Japan overview. */
function getPinScale(cameraDistance: number): number {
  return THREE.MathUtils.clamp(cameraDistance * 0.022, 0.1, 2.4);
}

/** Pins look small from far away, so their click target grows beyond the visible pin. */
function getHitScale(cameraDistance: number): number {
  return THREE.MathUtils.clamp(cameraDistance / 30, 1, 2);
}

const PULSE_PHASES = [0, 0.5];

function PulseRings({ color }: { color: string }) {
  const group = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    group.current?.children.forEach((child, index) => {
      const phase = (clock.elapsedTime * 0.55 + PULSE_PHASES[index]) % 1;
      const scale = 0.12 + phase * 0.62;
      child.scale.set(scale, 1, scale);
      const { material } = child as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      material.opacity = (1 - phase) * 0.85;
    });
  });

  return (
    <group ref={group} position={[0, 0.05, 0]}>
      {PULSE_PHASES.map((phase) => (
        <mesh key={phase} geometry={PULSE_RING_GEOMETRY} raycast={ignoreRaycast} renderOrder={3}>
          <meshBasicMaterial
            color={color}
            transparent
            opacity={0}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ))}
    </group>
  );
}

type AccentedCategory = 'hotel' | 'flight';

interface PinAccentProps {
  category: AccentedCategory;
  dimmed: boolean;
}

/** Tells hotels (level ring and a rooftop) and flights (tilted orbit) apart from other stops. */
function PinAccent({ category, dimmed }: PinAccentProps) {
  const { color } = CATEGORY_META[category];
  const targetOpacity = dimmed ? 0.35 : 1;
  const [initialOpacity] = useState(targetOpacity);
  // One material for all parts so they fade together.
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.45,
        roughness: 0.3,
        transparent: true,
        opacity: initialOpacity,
      }),
    [color, initialOpacity],
  );
  useEffect(() => () => material.dispose(), [material]);
  useFrame((_, delta) => fadeMaterial(material, targetOpacity, delta));

  return (
    <>
      <mesh
        geometry={ACCENT_RING_GEOMETRY}
        material={material}
        position={[0, PIN_HEAD_HEIGHT, 0]}
        rotation={category === 'flight' ? [0.3, 0, 0.42] : [0, 0, 0]}
        raycast={ignoreRaycast}
      />
      {category === 'hotel' && (
        <mesh
          geometry={HOTEL_ROOF_GEOMETRY}
          material={material}
          position={[0, PIN_HEAD_HEIGHT + PIN_HEAD_RADIUS + 0.065, 0]}
          raycast={ignoreRaycast}
        />
      )}
    </>
  );
}

/** For example "KE787 ICN→NRT", or null while the flight number is unknown. */
export function formatFlight(flight: FlightMeta | undefined): string | null {
  if (!flight?.flightNumber) return null;
  const { flightNumber, departureCode, arrivalCode } = flight;
  return departureCode && arrivalCode
    ? `${flightNumber} ${departureCode}→${arrivalCode}`
    : flightNumber;
}

interface StopLabelProps {
  item: ItineraryItem;
  sequence: number;
  locale: Locale;
  /** Full card instead of a one-line pill. */
  detailed: boolean;
  /** Drawn above the labels of other stops. */
  raised: boolean;
}

function StopLabel({ item, sequence, locale, detailed, raised }: StopLabelProps) {
  const color = getDayColor(item.day);
  const transport = TRANSPORT_META[item.transport];
  const category = CATEGORY_META[item.category];
  const flight = formatFlight(item.flightMeta);
  const nights = item.hotelMeta?.nights;

  return (
    <Html
      position={[0, PIN_FLOAT_HEIGHT + 0.68, 0]}
      center
      pointerEvents="none"
      zIndexRange={raised ? [40, 31] : [30, 0]}
      style={{ pointerEvents: 'none', userSelect: 'none' }}
    >
      {detailed ? (
        <div className="w-max max-w-64 -translate-y-1/2 rounded-2xl border border-white/80 bg-white/95 px-3.5 py-2.5 text-slate-800 shadow-xl">
          <div className="flex items-center gap-1.5 text-[11px] font-bold">
            <span className="rounded-full px-2 py-0.5 text-white" style={{ backgroundColor: color }}>
              {translate(locale, 'day.short', { day: item.day })}
            </span>
            <span className="text-slate-400">#{sequence}</span>
            <span className="ml-auto pl-3 text-slate-600 tabular-nums">
              {item.time || translate(locale, 'item.timeUndecided')}
            </span>
          </div>
          {/* Korean wraps between words. Japanese has no spaces, so it may break anywhere. */}
          <p className="mt-1.5 text-sm leading-snug font-bold break-keep [overflow-wrap:anywhere]">
            {item.title}
          </p>
          <p className="mt-0.5 text-xs break-keep [overflow-wrap:anywhere] text-slate-500">
            {item.locationName}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] font-semibold whitespace-nowrap">
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
              {transport.emoji} {localizedLabel(transport, locale)}
            </span>
            <span className="flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
              <span className="size-1.5 rounded-full" style={{ backgroundColor: category.color }} />
              {localizedLabel(category, locale)}
            </span>
            {flight && (
              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-800">✈️ {flight}</span>
            )}
            {nights !== undefined && nights > 0 && (
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-indigo-800">
                🏨 {translate(locale, 'item.nights', { nights })}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="flex w-max max-w-56 -translate-y-1/2 items-center gap-1.5 rounded-full border border-white/80 bg-white/95 py-1 pr-3 pl-1 text-xs font-bold text-slate-800 shadow-lg">
          <span
            className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-[10px] text-white"
            style={{ backgroundColor: color }}
          >
            {sequence}
          </span>
          <span className="truncate">{item.title}</span>
        </div>
      )}
    </Html>
  );
}

/** Just above the head of the pin. */
const CHIP_HEIGHT = PIN_FLOAT_HEIGHT + PIN_HEAD_HEIGHT + PIN_HEAD_RADIUS + 0.16;

/** The number of a stop on its own, so the order of a day is clear without hovering. */
function SequenceChip({ sequence, color }: { sequence: number; color: string }) {
  return (
    <Html
      position={[0, CHIP_HEIGHT, 0]}
      center
      pointerEvents="none"
      zIndexRange={[20, 0]}
      style={{ pointerEvents: 'none', userSelect: 'none' }}
    >
      <span
        className="pointer-events-none flex h-6 min-w-6 items-center justify-center rounded-full border-[2.5px] bg-white px-1 text-xs leading-none font-extrabold text-slate-950 tabular-nums shadow-md"
        style={{ borderColor: color }}
      >
        {sequence}
      </span>
    </Html>
  );
}

const SILHOUETTE_OPACITY = 0.55;

interface StopPinProps {
  item: ItineraryItem;
  sequence: number;
  position: Vec3;
  locale: Locale;
  emphasis: Emphasis;
  selected: boolean;
  /** The tour is at this stop. */
  active: boolean;
  isTourActive: boolean;
  /** Shows the number of the stop all the time. */
  numbered: boolean;
  pickMode: boolean;
  onSelectItem: (id: string) => void;
}

const StopPin = memo(function StopPin({
  item,
  sequence,
  position,
  locale,
  emphasis,
  selected,
  active,
  isTourActive,
  numbered,
  pickMode,
  onSelectItem,
}: StopPinProps) {
  const [pointerOver, setPointerOver] = useState(false);
  const hovered = pointerOver && !pickMode;
  const focused = selected || active;
  const dimmed = emphasis === 'dimmed' && !focused && !hovered;
  const color = getDayColor(item.day);

  const marker = useRef<THREE.Group>(null);
  const pin = useRef<THREE.Group>(null);
  const hitTarget = useRef<THREE.Mesh>(null);
  const pinMaterial = useRef<THREE.MeshStandardMaterial>(null);
  const silhouetteMaterial = useRef<THREE.MeshBasicMaterial>(null);
  const targetOpacity = dimmed ? 0.35 : 1;
  const [initialOpacity] = useState(targetOpacity);

  useCursor(hovered);

  // Handlers are detached in pick mode, so no pointer-out would ever clear the hover state.
  useEffect(() => {
    if (pickMode) setPointerOver(false);
  }, [pickMode]);

  useFrame(({ camera, clock }, delta) => {
    if (marker.current) {
      const distance = camera.position.distanceTo(marker.current.position);
      marker.current.scale.setScalar(getPinScale(distance));
      hitTarget.current?.scale.setScalar(getHitScale(distance));
    }
    fadeMaterial(pinMaterial.current, targetOpacity, delta);
    fadeMaterial(silhouetteMaterial.current, targetOpacity * SILHOUETTE_OPACITY, delta);
    if (!pin.current) return;
    const targetScale = hovered ? 1.45 : focused ? 1.25 : dimmed ? 0.75 : 1;
    pin.current.scale.setScalar(
      THREE.MathUtils.damp(pin.current.scale.x, targetScale, 12, delta),
    );
    const bob = focused ? 0.07 + Math.sin(clock.elapsedTime * 3.2) * 0.07 : 0;
    pin.current.position.y = THREE.MathUtils.damp(
      pin.current.position.y,
      PIN_FLOAT_HEIGHT + bob,
      10,
      delta,
    );
  });

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    // `delta` is the pointer travel in px: ignore clicks that end an orbit drag.
    if (event.delta > 6) return;
    event.stopPropagation();
    onSelectItem(item.id);
  };
  const handlePointerOver = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    setPointerOver(true);
  };

  return (
    <group ref={marker} position={position}>
      <mesh geometry={GROUND_DOT_GEOMETRY} position={[0, 0.04, 0]} raycast={ignoreRaycast}>
        <meshBasicMaterial color={color} transparent opacity={0.55} depthWrite={false} />
      </mesh>
      {focused && <PulseRings color={color} />}

      <group ref={pin} position={[0, PIN_FLOAT_HEIGHT, 0]}>
        <mesh geometry={PIN_GEOMETRY} castShadow raycast={ignoreRaycast}>
          <meshStandardMaterial
            ref={pinMaterial}
            color={color}
            emissive={color}
            emissiveIntensity={0.25}
            roughness={0.18}
            transparent
            opacity={initialOpacity}
          />
        </mesh>
        {/* Shows through landmarks that enclose the stop. Drawn before the other transparent
            meshes, so it only reacts to solid scenery and never tints neighbouring pins. */}
        <mesh geometry={PIN_GEOMETRY} raycast={ignoreRaycast} renderOrder={-1}>
          <meshBasicMaterial
            ref={silhouetteMaterial}
            color={color}
            transparent
            opacity={initialOpacity * SILHOUETTE_OPACITY}
            depthFunc={THREE.GreaterDepth}
            depthWrite={false}
          />
        </mesh>
        <mesh
          geometry={PIN_CAP_GEOMETRY}
          position={[0, PIN_HEAD_HEIGHT + PIN_HEAD_RADIUS - 0.025, 0]}
          raycast={ignoreRaycast}
        >
          <meshStandardMaterial
            color="#ffffff"
            emissive="#ffffff"
            emissiveIntensity={0.3}
            roughness={0.3}
            transparent
          />
        </mesh>
        {(item.category === 'hotel' || item.category === 'flight') && (
          <PinAccent category={item.category} dimmed={dimmed} />
        )}
        {/* Invisible, slightly oversized target: easier to hit than the visible pin. */}
        <mesh
          ref={hitTarget}
          geometry={PIN_HIT_GEOMETRY}
          position={[0, PIN_HEAD_HEIGHT - 0.03, 0]}
          visible={false}
          onClick={pickMode ? undefined : handleClick}
          onPointerOver={pickMode ? undefined : handlePointerOver}
          onPointerOut={pickMode ? undefined : () => setPointerOver(false)}
        />
      </group>

      {/* Labels contain the number as well. */}
      {numbered && !hovered && !focused && <SequenceChip sequence={sequence} color={color} />}
      {(hovered || focused) && (
        <StopLabel
          item={item}
          sequence={sequence}
          locale={locale}
          // Touring selects every stop it passes, where full cards would hide the view.
          detailed={hovered || (selected && !isTourActive)}
          raised={hovered}
        />
      )}
    </group>
  );
});

/* -------------------------------------------------------------------------- */
/* Network                                                                     */
/* -------------------------------------------------------------------------- */

/** With more stops than this, numbers would clutter the view of the whole trip. */
const MAX_NUMBERED_OVERVIEW_STOPS = 10;

export interface RouteNetworkProps {
  items: ItineraryItem[];
  locale: Locale;
  selectedDay: DayNumber | 'all';
  selectedItemId: string | null;
  activeTourIndex: number | null;
  pickMode: boolean;
  onSelectItem: (id: string) => void;
}

export const RouteNetwork = memo(function RouteNetwork({
  items,
  locale,
  selectedDay,
  selectedItemId,
  activeTourIndex,
  pickMode,
  onSelectItem,
}: RouteNetworkProps) {
  const displayCoords = useMemo(() => getDisplayCoords(items), [items]);

  return (
    <group>
      {items.slice(1).map((item, index) => {
        const previous = items[index];
        return (
          <RouteSegment
            key={`${previous.id}->${item.id}`}
            from={displayCoords.get(previous.id) ?? previous.coords}
            to={displayCoords.get(item.id) ?? item.coords}
            transport={item.transport}
            day={item.day}
            emphasis={getEmphasis(item.day, selectedDay)}
          />
        );
      })}
      {items.map((item, index) => (
        <StopPin
          key={item.id}
          item={item}
          sequence={index + 1}
          position={displayCoords.get(item.id) ?? item.coords}
          locale={locale}
          emphasis={getEmphasis(item.day, selectedDay)}
          selected={item.id === selectedItemId}
          active={index === activeTourIndex}
          isTourActive={activeTourIndex !== null}
          numbered={
            selectedDay === 'all'
              ? items.length <= MAX_NUMBERED_OVERVIEW_STOPS
              : item.day === selectedDay
          }
          pickMode={pickMode}
          onSelectItem={onSelectItem}
        />
      ))}
    </group>
  );
});
