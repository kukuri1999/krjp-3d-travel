import { memo, useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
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

/* All vehicle models face +Z, stand on y = 0 and are roughly 0.6 units long. */

/* -------------------------------------------------------------------------- */
/* Shared geometry                                                             */
/* -------------------------------------------------------------------------- */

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

/** Swept planform drawn as [x, z], laid flat on the ground plane. */
function createWingGeometry(span: number, chord: number, sweep: number): THREE.BufferGeometry {
  return extrudeOutline(
    [
      [0, chord / 2],
      [span / 2, chord / 2 - sweep],
      [span / 2, chord / 2 - sweep - chord * 0.42],
      [0, -chord / 2],
      [-span / 2, chord / 2 - sweep - chord * 0.42],
      [-span / 2, chord / 2 - sweep],
    ],
    0.014,
  ).rotateX(Math.PI / 2);
}

const MAIN_WING = createWingGeometry(0.78, 0.22, 0.17);
const TAIL_WING = createWingGeometry(0.32, 0.11, 0.08);
/** Fin outline drawn as [z, y]. */
const TAIL_FIN = extrudeOutline(
  [
    [0.09, 0],
    [-0.04, 0.2],
    [-0.11, 0.2],
    [-0.09, 0],
  ],
  0.016,
).rotateY(-Math.PI / 2);
/** Boat deck outline drawn as [x, z]. */
const FERRY_HULL = extrudeOutline(
  [
    [0, 0.36],
    [0.1, 0.22],
    [0.13, 0.05],
    [0.12, -0.28],
    [-0.12, -0.28],
    [-0.13, 0.05],
    [-0.1, 0.22],
  ],
  0.1,
).rotateX(Math.PI / 2);

/* -------------------------------------------------------------------------- */
/* Models                                                                      */
/* -------------------------------------------------------------------------- */

const ignoreRaycast = () => undefined;

const ENGINE_SIDES = [-0.19, 0.19];
const SIDES = [-1, 1];

function Airplane() {
  const beacon = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    if (beacon.current) {
      beacon.current.emissiveIntensity = 0.4 + Math.max(0, Math.sin(clock.elapsedTime * 5)) ** 4 * 4;
    }
  });

  return (
    <group position={[0, 0.12, 0]}>
      <mesh rotation={[Math.PI / 2, 0, 0]} castShadow raycast={ignoreRaycast}>
        <capsuleGeometry args={[0.085, 0.5, 8, 20]} />
        <meshStandardMaterial color="#ffffff" roughness={0.3} />
      </mesh>
      {/* Cockpit window */}
      <mesh position={[0, 0.042, 0.268]} scale={[1, 0.6, 0.9]} raycast={ignoreRaycast}>
        <sphereGeometry args={[0.066, 16, 12]} />
        <meshStandardMaterial color="#0f3b5f" roughness={0.12} />
      </mesh>
      {/* Livery band around the rear fuselage */}
      <mesh position={[0, 0, -0.17]} rotation={[Math.PI / 2, 0, 0]} raycast={ignoreRaycast}>
        <cylinderGeometry args={[0.087, 0.087, 0.09, 20]} />
        <meshStandardMaterial color="#38bdf8" roughness={0.35} />
      </mesh>
      <mesh geometry={MAIN_WING} position={[0, -0.025, 0.04]} castShadow raycast={ignoreRaycast}>
        <meshStandardMaterial color="#e2e8f0" roughness={0.4} />
      </mesh>
      <mesh geometry={TAIL_WING} position={[0, 0.03, -0.28]} castShadow raycast={ignoreRaycast}>
        <meshStandardMaterial color="#e2e8f0" roughness={0.4} />
      </mesh>
      <mesh geometry={TAIL_FIN} position={[0, 0.055, -0.24]} castShadow raycast={ignoreRaycast}>
        <meshStandardMaterial color="#0ea5e9" roughness={0.35} />
      </mesh>
      {ENGINE_SIDES.map((x) => (
        <mesh
          key={x}
          position={[x, -0.07, 0.06]}
          rotation={[Math.PI / 2, 0, 0]}
          castShadow
          raycast={ignoreRaycast}
        >
          <cylinderGeometry args={[0.04, 0.032, 0.13, 16]} />
          <meshStandardMaterial color="#64748b" roughness={0.35} metalness={0.3} />
        </mesh>
      ))}
      <mesh position={[0, 0.092, 0.02]} raycast={ignoreRaycast}>
        <sphereGeometry args={[0.017, 10, 8]} />
        <meshStandardMaterial
          ref={beacon}
          color="#ef4444"
          emissive="#ef4444"
          emissiveIntensity={1}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}

function BulletTrain({ accent }: { accent: string }) {
  return (
    <group position={[0, 0.115, 0]}>
      {/* Lead car: rounded body flowing into a long nose */}
      <mesh position={[0, 0, 0.06]} rotation={[Math.PI / 2, 0, 0]} castShadow raycast={ignoreRaycast}>
        <cylinderGeometry args={[0.1, 0.1, 0.3, 24]} />
        <meshStandardMaterial color="#ffffff" roughness={0.25} />
      </mesh>
      <mesh position={[0, 0, 0.21]} scale={[1, 1, 2.3]} castShadow raycast={ignoreRaycast}>
        <sphereGeometry args={[0.1, 24, 16]} />
        <meshStandardMaterial color="#ffffff" roughness={0.25} />
      </mesh>
      <mesh position={[0, 0.058, 0.275]} scale={[0.95, 0.72, 1.5]} raycast={ignoreRaycast}>
        <sphereGeometry args={[0.066, 16, 12]} />
        <meshStandardMaterial color="#0f3b5f" roughness={0.12} />
      </mesh>
      {/* Rear car */}
      <mesh position={[0, 0, -0.26]} rotation={[Math.PI / 2, 0, 0]} castShadow raycast={ignoreRaycast}>
        <capsuleGeometry args={[0.1, 0.18, 8, 24]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.25} />
      </mesh>
      {SIDES.map((side) => (
        <group key={side}>
          <mesh position={[side * 0.094, -0.012, -0.08]} raycast={ignoreRaycast}>
            <boxGeometry args={[0.018, 0.028, 0.56]} />
            <meshStandardMaterial
              color={accent}
              emissive={accent}
              emissiveIntensity={0.35}
              roughness={0.3}
            />
          </mesh>
          <mesh position={[side * 0.088, 0.036, -0.08]} raycast={ignoreRaycast}>
            <boxGeometry args={[0.014, 0.026, 0.5]} />
            <meshStandardMaterial color="#1e293b" roughness={0.15} />
          </mesh>
        </group>
      ))}
      {/* Undercarriage */}
      <mesh position={[0, -0.09, -0.08]} raycast={ignoreRaycast}>
        <boxGeometry args={[0.13, 0.04, 0.6]} />
        <meshStandardMaterial color="#475569" roughness={0.6} />
      </mesh>
      <mesh position={[0, -0.02, 0.43]} raycast={ignoreRaycast}>
        <sphereGeometry args={[0.026, 12, 10]} />
        <meshStandardMaterial
          color="#fff7d6"
          emissive="#ffe9a3"
          emissiveIntensity={2.5}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}

function RoadVehicle({ variant }: { variant: 'bus' | 'car' }) {
  const isBus = variant === 'bus';
  const bodyColor = isBus ? '#fde68a' : '#fda4af';
  const length = isBus ? 0.5 : 0.4;
  const wheelZ = length * 0.29;

  return (
    <group>
      {/* A capsule squashed sideways reads as a soft, toy-like box */}
      <mesh
        position={[0, 0.11, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[1, 1, 0.68]}
        castShadow
        raycast={ignoreRaycast}
      >
        <capsuleGeometry args={[0.11, length - 0.2, 10, 24]} />
        <meshStandardMaterial color={bodyColor} roughness={0.35} />
      </mesh>
      {/* Glazed cabin */}
      <mesh
        position={[0, isBus ? 0.18 : 0.17, isBus ? 0.01 : -0.02]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[0.94, 1, 0.8]}
        raycast={ignoreRaycast}
      >
        <capsuleGeometry args={[0.1, isBus ? 0.24 : 0.07, 10, 24]} />
        <meshStandardMaterial color="#7dd3fc" roughness={0.12} metalness={0.1} />
      </mesh>
      {/* Roof */}
      <mesh
        position={[0, isBus ? 0.238 : 0.228, isBus ? -0.005 : -0.03]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[0.86, 1, 0.42]}
        castShadow
        raycast={ignoreRaycast}
      >
        <capsuleGeometry args={[0.092, isBus ? 0.22 : 0.05, 10, 24]} />
        <meshStandardMaterial color={isBus ? '#fffbeb' : bodyColor} roughness={0.35} />
      </mesh>
      {SIDES.map((side) => (
        <group key={side}>
          {SIDES.map((end) => (
            <mesh
              key={end}
              position={[side * 0.1, 0.045, end * wheelZ]}
              rotation={[0, 0, Math.PI / 2]}
              castShadow
              raycast={ignoreRaycast}
            >
              <cylinderGeometry args={[0.046, 0.046, 0.04, 18]} />
              <meshStandardMaterial color="#334155" roughness={0.7} />
            </mesh>
          ))}
          <mesh position={[side * 0.055, 0.1, length / 2 - 0.008]} raycast={ignoreRaycast}>
            <sphereGeometry args={[0.019, 10, 8]} />
            <meshStandardMaterial
              color="#fff7d6"
              emissive="#ffe9a3"
              emissiveIntensity={1.8}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Ferry() {
  const boat = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    if (!boat.current) return;
    boat.current.rotation.z = Math.sin(clock.elapsedTime * 1.7) * 0.05;
    boat.current.rotation.x = Math.sin(clock.elapsedTime * 1.3) * 0.03;
  });

  return (
    <group ref={boat}>
      <mesh geometry={FERRY_HULL} position={[0, 0.06, 0]} castShadow raycast={ignoreRaycast}>
        <meshStandardMaterial color="#2563eb" roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.17, -0.06]} castShadow raycast={ignoreRaycast}>
        <boxGeometry args={[0.18, 0.1, 0.34]} />
        <meshStandardMaterial color="#ffffff" roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.18, -0.06]} raycast={ignoreRaycast}>
        <boxGeometry args={[0.186, 0.032, 0.3]} />
        <meshStandardMaterial color="#38bdf8" roughness={0.15} />
      </mesh>
      <mesh position={[0, 0.25, 0.02]} castShadow raycast={ignoreRaycast}>
        <boxGeometry args={[0.13, 0.07, 0.12]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.28, -0.13]} castShadow raycast={ignoreRaycast}>
        <cylinderGeometry args={[0.032, 0.038, 0.13, 16]} />
        <meshStandardMaterial color="#f97316" roughness={0.4} />
      </mesh>
    </group>
  );
}

function Traveler() {
  const body = useRef<THREE.Group>(null);
  const leftLeg = useRef<THREE.Group>(null);
  const rightLeg = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    const stride = Math.sin(clock.elapsedTime * 8);
    if (body.current) {
      body.current.position.y = Math.abs(stride) * 0.05;
      body.current.rotation.z = stride * 0.07;
    }
    if (leftLeg.current) leftLeg.current.rotation.x = stride * 0.6;
    if (rightLeg.current) rightLeg.current.rotation.x = -stride * 0.6;
  });

  return (
    <group ref={body}>
      {[leftLeg, rightLeg].map((leg, index) => (
        <group key={index} ref={leg} position={[index === 0 ? 0.034 : -0.034, 0.11, 0]}>
          <mesh position={[0, -0.05, 0]} castShadow raycast={ignoreRaycast}>
            <capsuleGeometry args={[0.024, 0.06, 6, 12]} />
            <meshStandardMaterial color="#1e3a8a" roughness={0.6} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 0.18, 0]} castShadow raycast={ignoreRaycast}>
        <capsuleGeometry args={[0.062, 0.07, 8, 18]} />
        <meshStandardMaterial color="#fb7185" roughness={0.5} />
      </mesh>
      {/* Backpack */}
      <mesh position={[0, 0.195, -0.075]} castShadow raycast={ignoreRaycast}>
        <capsuleGeometry args={[0.046, 0.05, 8, 16]} />
        <meshStandardMaterial color="#10b981" roughness={0.55} />
      </mesh>
      <mesh position={[0, 0.33, 0]} castShadow raycast={ignoreRaycast}>
        <sphereGeometry args={[0.075, 20, 16]} />
        <meshStandardMaterial color="#ffe0c7" roughness={0.6} />
      </mesh>
      {/* Sun hat */}
      <mesh position={[0, 0.37, 0]} castShadow raycast={ignoreRaycast}>
        <cylinderGeometry args={[0.115, 0.12, 0.014, 24]} />
        <meshStandardMaterial color="#fcd34d" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.4, 0]} castShadow raycast={ignoreRaycast}>
        <cylinderGeometry args={[0.052, 0.07, 0.06, 20]} />
        <meshStandardMaterial color="#fcd34d" roughness={0.6} />
      </mesh>
    </group>
  );
}

function renderVehicle(transport: TransportType): ReactNode {
  switch (transport) {
    case 'flight':
      return <Airplane />;
    case 'shinkansen':
      return <BulletTrain accent="#2563eb" />;
    case 'train':
      return <BulletTrain accent="#10b981" />;
    case 'bus':
    case 'car':
      return <RoadVehicle variant={transport} />;
    case 'ferry':
      return <Ferry />;
    case 'walk':
      return <Traveler />;
  }
}

const VEHICLE_SCALE: Record<TransportType, number> = {
  flight: 1.45,
  shinkansen: 1.1,
  train: 1.1,
  bus: 1.15,
  car: 1.15,
  ferry: 1.2,
  walk: 1.15,
};

const VehicleModel = memo(function VehicleModel({ transport }: { transport: TransportType }) {
  return <group scale={VEHICLE_SCALE[transport]}>{renderVehicle(transport)}</group>;
});

/* -------------------------------------------------------------------------- */
/* Motion                                                                      */
/* -------------------------------------------------------------------------- */

const scratchTangent = new THREE.Vector3();
const scratchAhead = new THREE.Vector3();
const scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const scratchQuaternion = new THREE.Quaternion();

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
  const hasHeading = useRef(false);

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

    // A trip with a single stop has no legs: the vehicle waits there.
    const leg = legs.at(segmentIndex);
    if (!leg) {
      group.position.set(...firstStop);
    } else {
      const { curve, airborne } = leg;
      curve.getPointAt(t, group.position);

      const bank = airborne ? getBank(curve, t, 1) : 0;
      const heading = getHeading(
        curve.getTangentAt(t, scratchTangent),
        getPitchFactor(transport),
        bank,
      );
      if (heading) {
        // Snap on the first frame, then turn smoothly between segments.
        if (hasHeading.current) group.quaternion.slerp(heading, 1 - Math.exp(-9 * delta));
        else group.quaternion.copy(heading);
        hasHeading.current = true;
      }
    }

    if (model.current) {
      const distance = camera.position.distanceTo(group.position);
      model.current.scale.setScalar(getVehicleScale(distance));
      // Wheels rest on top of the route instead of inside it.
      const radius = getRouteRadius(leg?.airborne ?? false);
      model.current.position.y =
        (leg?.layerHeight ?? 0) + radius * getRouteWidthFactor(radius, distance);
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
    <group ref={vehicle}>
      <group ref={model}>
        <VehicleModel transport={transport} />
      </group>
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/* Ambient airplane                                                            */
/* -------------------------------------------------------------------------- */

const AMBIENT_FLIGHT_SECONDS = 32;
/** Share of the flight over which the plane appears after take-off and vanishes on landing. */
const AMBIENT_FADE = 0.05;

function getPresetCoords(id: string): [number, number, number] {
  const preset = PRESET_LOCATIONS.find((location) => location.id === id);
  if (!preset) throw new Error(`Unknown preset location: ${id}`);
  return preset.coords;
}

/** Shuttles between Incheon and Fukuoka along the same airway the itinerary uses. */
function AmbientAirplane() {
  const plane = useRef<THREE.Group>(null);
  const airway = useMemo(
    () => buildSegmentCurve(getPresetCoords('icn'), getPresetCoords('fuk_airport'), 'flight'),
    [],
  );

  useFrame(({ camera, clock }) => {
    if (!plane.current) return;
    const flights = clock.elapsedTime / AMBIENT_FLIGHT_SECONDS;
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
    const distance = camera.position.distanceTo(plane.current.position);
    plane.current.scale.setScalar(getVehicleScale(distance) * visibility);
  });

  return (
    <group ref={plane}>
      <VehicleModel transport="flight" />
    </group>
  );
}

export function TourVehicle({ isTourActive, ...tour }: TourVehicleProps) {
  return isTourActive ? <TouringVehicle {...tour} /> : <AmbientAirplane />;
}
