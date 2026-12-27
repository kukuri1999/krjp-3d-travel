import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { ElementRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { CAMERA_PRESETS } from '../../data/presets';
import type { CameraFocusPreset } from '../../types/trip';

export interface CameraRigProps {
  focusPreset: CameraFocusPreset | null;
  /** Takes precedence over `focusPreset`. */
  focusCoords: [number, number, number] | null;
  /** Bump to start a glide to the current focus. */
  focusNonce: number;
  /** Stops to fit into view together. Bump the nonce to start a glide. */
  focusBounds?: { coords: [number, number, number][]; nonce: number } | null;
  followVehicle: boolean;
  /** Pixels covered by UI on the left; the view is centred on the rest. */
  insetLeft: number;
  isTourPlaying: boolean;
  vehiclePosRef: React.MutableRefObject<[number, number, number] | null>;
  onUserInteract?: () => void;
}

interface Glide {
  fromPosition: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPosition: THREE.Vector3;
  toTarget: THREE.Vector3;
  /** Extra height halfway. */
  lift: number;
  elapsed: number;
  duration: number;
}

const FOLLOW_POSITION_DAMPING = 2.2;
const FOLLOW_TARGET_DAMPING = 3.2;
/** Keeps the camera from leaping after a dropped frame or a backgrounded tab. */
const MAX_FRAME_DELTA = 0.1;

const MIN_DISTANCE = 0.85;
/** Far enough to see Korea and Japan from Hokkaido to Okinawa in one view. */
const MAX_DISTANCE = 175;
/** Width / height from which the overview fits both countries from Seoul to Tokyo with a margin. */
const OVERVIEW_ASPECT = 1.4;
/** The same for the regional presets. */
const REGION_ASPECT = 1;

/** City-level view of a single stop. */
const STOP_OFFSET = new THREE.Vector3(0.2, 2.2, 2.9);
/** Following a vehicle: close to city streets, far back for flights between the countries. */
const GROUND_FOLLOW_OFFSET = new THREE.Vector3(0.3, 2.6, 3.6);
const FLIGHT_FOLLOW_OFFSET = new THREE.Vector3(1.2, 19, 25);
/**
 * Altitudes between which following blends from the ground view to the flight view. Routes over Mt.
 * Fuji stay just below the first, and the longest flights cruise at the second.
 */
const FLIGHT_VIEW_START_Y = 1.9;
const FLIGHT_VIEW_FULL_Y = 12.5;
/**
 * Every leg of the tour takes equally long, so a bullet train across Honshu moves far faster than a
 * city bus and would outrun a close camera. Speeds are in scene units per second.
 */
const FAST_VIEW_START_SPEED = 1.5;
const FAST_VIEW_FULL_SPEED = 16;
/** Share of the flight view that speed alone can reach. */
const FAST_VIEW_SHARE = 0.6;
const SPEED_DAMPING = 2.5;
/** The camera catches up twice as eagerly at this speed, so the vehicle stays in the picture. */
const CATCH_UP_SPEED = 16;
/** Anything faster is a leap to another stop. The longest flights reach 50 at double speed. */
const MAX_VEHICLE_SPEED = 110;
/** How far from the middle of the view a vehicle may run ahead, as a share of the way to its edge. */
const MAX_LEAD = 0.55;

/** Long glides between close views rise this share of the way, instead of skimming the ground. */
const GLIDE_LIFT = 0.35;

/** Backs a preset's camera away from its target until it fits a view of this shape. */
function getPresetPosition(preset: CameraFocusPreset, aspect: number): THREE.Vector3 {
  const target = new THREE.Vector3(...CAMERA_PRESETS[preset].target);
  const offset = new THREE.Vector3(...CAMERA_PRESETS[preset].position).sub(target);
  const framedAspect = preset === 'all' ? OVERVIEW_ASPECT : REGION_ASPECT;
  const distance = offset.length() * Math.max(1, framedAspect / aspect);
  return offset.setLength(Math.min(distance, MAX_DISTANCE)).add(target);
}

/** Closest view of a group of stops, so that neighbouring places keep some streets around them. */
const MIN_BOUNDS_DISTANCE = 1.5;
/** Shares of the uncovered view that a group of stops may fill, clear of the toolbars and labels. */
const BOUNDS_FILL_X = 0.78;
const BOUNDS_FILL_Y = 0.52;
/** Views tilt like those of single stops within a city, and look down steeply on whole countries. */
const CITY_VIEW_DIRECTION = new THREE.Vector3(0.05, 1, 1.05).normalize();
const COUNTRY_VIEW_DIRECTION = new THREE.Vector3(0, 2.1, 1).normalize();
/** Distances between the outermost stops, in scene units, over which one blends into the other. */
const CITY_SPAN = 1.5;
const COUNTRY_SPAN = 30;

/** The closest view from the south that shows all stops. `aspect` is that of the uncovered area. */
function getBoundsView(
  coords: [number, number, number][],
  fov: number,
  aspect: number,
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const stops = coords.map((point) => new THREE.Vector3(...point));
  const box = new THREE.Box3().setFromPoints(stops);
  const target = box.getCenter(new THREE.Vector3());
  const span = box.min.distanceTo(box.max);

  const direction = CITY_VIEW_DIRECTION.clone()
    .lerp(COUNTRY_VIEW_DIRECTION, THREE.MathUtils.smoothstep(span, CITY_SPAN, COUNTRY_SPAN))
    .normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
  const up = direction.clone().cross(right);

  const slopeY = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const slopeX = slopeY * aspect;
  const distance = stops.reduce((farthest, stop) => {
    const offset = stop.clone().sub(target);
    const spread = Math.max(
      Math.abs(offset.dot(right)) / (slopeX * BOUNDS_FILL_X),
      Math.abs(offset.dot(up)) / (slopeY * BOUNDS_FILL_Y),
    );
    // Stops on the near side need the camera to stand back further.
    return Math.max(farthest, spread + offset.dot(direction));
  }, MIN_BOUNDS_DISTANCE);

  const position = direction.multiplyScalar(Math.min(distance, MAX_DISTANCE)).add(target);
  return { position, target };
}

/** Shifts the picture so the camera's target sits in the middle of the uncovered area. */
function applyInset(
  camera: THREE.PerspectiveCamera,
  { width, height }: { width: number; height: number },
  insetLeft: number,
) {
  if (insetLeft > 0) camera.setViewOffset(width, height, -insetLeft / 2, 0, width, height);
  else camera.clearViewOffset();
}

const followPosition = new THREE.Vector3();
const followTarget = new THREE.Vector3();
const catchUpShift = new THREE.Vector3();

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}

export function CameraRig({
  focusPreset,
  focusCoords,
  focusNonce,
  focusBounds = null,
  followVehicle,
  insetLeft,
  isTourPlaying,
  vehiclePosRef,
  onUserInteract,
}: CameraRigProps) {
  const camera = useThree((state) => state.camera as THREE.PerspectiveCamera);
  const size = useThree((state) => state.size);
  const inset = useRef(insetLeft);
  const controlsRef = useRef<ElementRef<typeof OrbitControls>>(null);
  const glide = useRef<Glide | null>(null);
  const handledNonce = useRef(focusNonce);
  const handledBoundsNonce = useRef(focusBounds?.nonce ?? null);
  /** The user took over during the tour; stay hands-off until following is requested again. */
  const followSuspended = useRef(false);
  /** Where the followed vehicle was in the last frame, or null when not following. */
  const lastVehiclePosition = useRef<THREE.Vector3 | null>(null);
  const vehicleSpeed = useRef(0);
  const lastFrameDelta = useRef(0);
  /** The view has caught up with the vehicle and from now on keeps it in the picture. */
  const isVehicleFramed = useRef(false);

  const visibleAspect = Math.max(1, size.width - insetLeft) / Math.max(1, size.height);

  // Opens on the overview. Only on mount: afterwards the camera belongs to the user.
  useLayoutEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    camera.position.copy(getPresetPosition('all', visibleAspect));
    controls.target.set(...CAMERA_PRESETS.all.target);
    controls.update();
  }, []);

  useLayoutEffect(() => applyInset(camera, size, inset.current), [camera, size]);

  useEffect(() => {
    followSuspended.current = false;
  }, [followVehicle, isTourPlaying]);

  const glideTo = useCallback(
    (toPosition: THREE.Vector3, toTarget: THREE.Vector3) => {
      const controls = controlsRef.current;
      if (!controls) return;
      const distance = Math.max(
        camera.position.distanceTo(toPosition),
        controls.target.distanceTo(toTarget),
      );
      const cruiseHeight = controls.target.distanceTo(toTarget) * GLIDE_LIFT;
      glide.current = {
        fromPosition: camera.position.clone(),
        fromTarget: controls.target.clone(),
        toPosition,
        toTarget,
        lift: Math.max(0, cruiseHeight - Math.max(camera.position.y, toPosition.y)),
        elapsed: 0,
        duration: THREE.MathUtils.clamp(0.9 + distance * 0.03, 0.9, 2.6),
      };
    },
    [camera],
  );

  // Only the nonce triggers a glide, so the same focus can be requested repeatedly.
  useEffect(() => {
    if (handledNonce.current === focusNonce) return;
    handledNonce.current = focusNonce;

    const toPosition = new THREE.Vector3();
    const toTarget = new THREE.Vector3();
    if (focusCoords) {
      const [x, y, z] = focusCoords;
      toTarget.set(x, y, z);
      toPosition.copy(toTarget).add(STOP_OFFSET);
    } else if (focusPreset) {
      toPosition.copy(getPresetPosition(focusPreset, visibleAspect));
      toTarget.set(...CAMERA_PRESETS[focusPreset].target);
    } else {
      return;
    }

    glideTo(toPosition, toTarget);
  }, [focusNonce, focusCoords, focusPreset, glideTo, visibleAspect]);

  useEffect(() => {
    if (!focusBounds || handledBoundsNonce.current === focusBounds.nonce) return;
    handledBoundsNonce.current = focusBounds.nonce;
    if (focusBounds.coords.length === 0) return;
    const { position, target } = getBoundsView(focusBounds.coords, camera.fov, visibleAspect);
    glideTo(position, target);
  }, [focusBounds, camera, glideTo, visibleAspect]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const delta = Math.min(rawDelta, MAX_FRAME_DELTA);
    const vehicle = vehiclePosRef.current;

    if (inset.current !== insetLeft) {
      const next = THREE.MathUtils.damp(inset.current, insetLeft, 9, delta);
      inset.current = Math.abs(next - insetLeft) < 0.5 ? insetLeft : next;
      applyInset(camera, size, inset.current);
    }

    if (isTourPlaying && followVehicle && vehicle && !followSuspended.current) {
      // Following owns the camera; a leftover glide would yank it away once the tour pauses.
      glide.current = null;
      followTarget.set(...vehicle);

      if (lastVehiclePosition.current) {
        const travelled = lastVehiclePosition.current.distanceTo(followTarget);
        // The vehicle moves with React renders, so its step may stem from the frame before.
        const speed = travelled / Math.max(rawDelta, lastFrameDelta.current, 1e-3);
        if (speed > MAX_VEHICLE_SPEED) {
          // Glides over after a leap instead of snapping there.
          isVehicleFramed.current = false;
        } else {
          vehicleSpeed.current = THREE.MathUtils.damp(
            vehicleSpeed.current,
            speed,
            SPEED_DAMPING,
            delta,
          );
        }
        lastVehiclePosition.current.copy(followTarget);
      } else {
        vehicleSpeed.current = 0;
        isVehicleFramed.current = false;
        lastVehiclePosition.current = followTarget.clone();
      }
      lastFrameDelta.current = rawDelta;

      const flying = THREE.MathUtils.smoothstep(
        followTarget.y,
        FLIGHT_VIEW_START_Y,
        FLIGHT_VIEW_FULL_Y,
      );
      const speeding = THREE.MathUtils.smoothstep(
        vehicleSpeed.current,
        FAST_VIEW_START_SPEED,
        FAST_VIEW_FULL_SPEED,
      );
      followPosition
        .lerpVectors(
          GROUND_FOLLOW_OFFSET,
          FLIGHT_FOLLOW_OFFSET,
          Math.max(flying, speeding * FAST_VIEW_SHARE),
        )
        .add(followTarget);
      const catchUp = (1 + vehicleSpeed.current / CATCH_UP_SPEED) * delta;
      camera.position.lerp(followPosition, 1 - Math.exp(-FOLLOW_POSITION_DAMPING * catchUp));
      controls.target.lerp(followTarget, 1 - Math.exp(-FOLLOW_TARGET_DAMPING * catchUp));

      const halfHeight =
        camera.position.distanceTo(followTarget) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const maxLead = halfHeight * Math.min(1, visibleAspect) * MAX_LEAD;
      const lead = controls.target.distanceTo(followTarget);
      if (lead <= maxLead) {
        isVehicleFramed.current = true;
      } else if (isVehicleFramed.current) {
        // Moves the camera and its target alike. Moving the target alone would whip the view round.
        catchUpShift.subVectors(followTarget, controls.target).multiplyScalar(1 - maxLead / lead);
        controls.target.add(catchUpShift);
        camera.position.add(catchUpShift);
      }
      controls.update();
      return;
    }
    lastVehiclePosition.current = null;

    const active = glide.current;
    if (!active) return;
    active.elapsed += delta;
    const progress = Math.min(1, active.elapsed / active.duration);
    const eased = easeInOutCubic(progress);
    camera.position.lerpVectors(active.fromPosition, active.toPosition, eased);
    camera.position.y += Math.sin(eased * Math.PI) * active.lift;
    controls.target.lerpVectors(active.fromTarget, active.toTarget, eased);
    controls.update();
    if (progress >= 1) glide.current = null;
  });

  const handleStart = useCallback(() => {
    glide.current = null;
    followSuspended.current = true;
    onUserInteract?.();
  }, [onUserInteract]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      minDistance={MIN_DISTANCE}
      maxDistance={MAX_DISTANCE}
      maxPolarAngle={Math.PI / 2.15}
      onStart={handleStart}
    />
  );
}
