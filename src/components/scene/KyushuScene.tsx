import { Component, Suspense, memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { CAMERA_PRESETS } from '../../data/presets';
import { translate } from '../../i18n/translations';
import type {
  CameraFocusPreset,
  DayNumber,
  ItineraryItem,
  Locale,
  RegionId,
  TimeOfDay,
} from '../../types/trip';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { getTourStopState } from '../../utils/tourState';
import { Atmosphere } from './Atmosphere';
import { CameraRig } from './CameraRig';
import { DioramaWorld } from './DioramaWorld';
import { Landmarks } from './Landmarks';
import { RouteNetwork } from './RouteNetwork';
import { TourVehicle } from './TourVehicle';

export interface KyushuSceneProps {
  items: ItineraryItem[];
  locale: Locale;
  /** Names of countries, islands and cities on the map. On by default. */
  showLabels?: boolean;
  selectedDay: DayNumber | 'all';
  selectedItemId: string | null;
  timeOfDay: TimeOfDay;
  pickMode: boolean;
  focusPreset: CameraFocusPreset | null;
  focusCoords: [number, number, number] | null;
  focusNonce: number;
  /** Stops to fit into view together. Bump the nonce to start. */
  focusBounds?: { coords: [number, number, number][]; nonce: number } | null;
  isTourActive: boolean;
  isTourPlaying: boolean;
  tourProgress: number;
  followCamera: boolean;
  /** Pixels covered by UI on the left. The camera centres on what is left of the canvas. */
  insetLeft?: number;
  onSelectItem: (id: string) => void;
  onPickLocation: (coords: [number, number, number], region: RegionId) => void;
  onUserCameraInteract?: () => void;
}

/* -------------------------------------------------------------------------- */
/* Error boundary                                                              */
/* -------------------------------------------------------------------------- */

interface SceneErrorBoundaryProps {
  locale: Locale;
  children: ReactNode;
}

interface SceneErrorBoundaryState {
  hasError: boolean;
}

class SceneErrorBoundary extends Component<SceneErrorBoundaryProps, SceneErrorBoundaryState> {
  state: SceneErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SceneErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('3D scene failed to render', error, info.componentStack);
  }

  render() {
    const { locale, children } = this.props;
    if (!this.state.hasError) return children;
    return (
      <div
        role="alert"
        className="flex h-full w-full items-center justify-center bg-sky-100 p-6 text-slate-800"
      >
        <div className="max-w-sm rounded-2xl bg-white px-6 py-5 text-center shadow-lg">
          <p className="text-base font-bold">{translate(locale, 'webgl.title')}</p>
          <p className="mt-1.5 text-sm break-keep [overflow-wrap:anywhere] text-slate-600">
            {translate(locale, 'webgl.body')}
          </p>
          <button
            type="button"
            className="mt-4 rounded-full bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
            onClick={() => this.setState({ hasError: false })}
          >
            {translate(locale, 'webgl.retry')}
          </button>
        </div>
      </div>
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Scene                                                                       */
/* -------------------------------------------------------------------------- */

const CANVAS_CAMERA = {
  position: CAMERA_PRESETS.all.position,
  fov: 38,
  near: 0.1,
  // The overview pulls back up to 175, and Hokkaido and Okinawa lie well beyond its centre.
  far: 650,
};
const CANVAS_DPR: [number, number] = [1, 2];
/** Exposure is left out: these are applied again on every render and would undo its transitions. */
const CANVAS_GL = {
  antialias: true,
  powerPreference: 'high-performance',
  toneMapping: THREE.ACESFilmicToneMapping,
} as const;

const EXPOSURE: Record<TimeOfDay, number> = { day: 1.04, sunset: 1.08, night: 1.15 };

/** Eases the exposure like eyes getting used to the light when the time of day changes. */
function Exposure({ timeOfDay }: { timeOfDay: TimeOfDay }) {
  const gl = useThree((state) => state.gl);
  const target = EXPOSURE[timeOfDay];
  const [initial] = useState(target);

  useLayoutEffect(() => {
    gl.toneMappingExposure = initial;
  }, [gl, initial]);

  useFrame((_, delta) => {
    gl.toneMappingExposure = THREE.MathUtils.damp(gl.toneMappingExposure, target, 4, delta);
  });

  return null;
}

interface StaticWorldProps {
  timeOfDay: TimeOfDay;
  locale: Locale;
  showLabels: boolean;
  hotelItems: ItineraryItem[];
  pickMode: boolean;
  onPickLocation: KyushuSceneProps['onPickLocation'];
}

/** Memoized because `tourProgress` re-renders the scene every frame while touring. */
const StaticWorld = memo(function StaticWorld({
  timeOfDay,
  locale,
  showLabels,
  hotelItems,
  pickMode,
  onPickLocation,
}: StaticWorldProps) {
  return (
    <Suspense fallback={null}>
      <Atmosphere timeOfDay={timeOfDay} />
      <DioramaWorld
        timeOfDay={timeOfDay}
        locale={locale}
        showLabels={showLabels}
        pickMode={pickMode}
        onPickLocation={onPickLocation}
      />
      <Landmarks timeOfDay={timeOfDay} hotelItems={hotelItems} />
    </Suspense>
  );
});

export function KyushuScene({
  items,
  locale,
  showLabels = true,
  selectedDay,
  selectedItemId,
  timeOfDay,
  pickMode,
  focusPreset,
  focusCoords,
  focusNonce,
  focusBounds = null,
  isTourActive,
  isTourPlaying,
  tourProgress,
  followCamera,
  insetLeft = 0,
  onSelectItem,
  onPickLocation,
  onUserCameraInteract,
}: KyushuSceneProps) {
  const vehiclePosRef = useRef<[number, number, number] | null>(null);
  const handleSelectItem = useLatestCallback(onSelectItem);
  const handlePickLocation = useLatestCallback(onPickLocation);
  const handleUserInteract = useLatestCallback(onUserCameraInteract);

  const hotelItems = useMemo(() => items.filter((item) => item.category === 'hotel'), [items]);

  // The destination as soon as the vehicle sets off, the same stop the tour bar shows.
  const activeTourIndex =
    isTourActive && items.length > 0
      ? getTourStopState(tourProgress, items.length).activeIndex
      : null;

  return (
    // `isolate` keeps the pin labels' z-index below the app's own overlays.
    <div className="relative isolate h-full w-full">
      <SceneErrorBoundary locale={locale}>
        <Canvas shadows="soft" dpr={CANVAS_DPR} camera={CANVAS_CAMERA} gl={CANVAS_GL}>
          <Exposure timeOfDay={timeOfDay} />
          <StaticWorld
            timeOfDay={timeOfDay}
            locale={locale}
            showLabels={showLabels}
            hotelItems={hotelItems}
            pickMode={pickMode}
            onPickLocation={handlePickLocation}
          />
          <RouteNetwork
            items={items}
            locale={locale}
            selectedDay={selectedDay}
            selectedItemId={selectedItemId}
            activeTourIndex={activeTourIndex}
            pickMode={pickMode}
            onSelectItem={handleSelectItem}
          />
          {/* Before CameraRig: it publishes the position the camera follows in the same frame. */}
          <TourVehicle
            items={items}
            tourProgress={tourProgress}
            isTourActive={isTourActive}
            vehiclePosRef={vehiclePosRef}
          />
          <CameraRig
            focusPreset={focusPreset}
            focusCoords={focusCoords}
            focusNonce={focusNonce}
            focusBounds={focusBounds}
            followVehicle={followCamera}
            insetLeft={insetLeft}
            isTourPlaying={isTourPlaying}
            vehiclePosRef={vehiclePosRef}
            onUserInteract={handleUserInteract}
          />
        </Canvas>
      </SceneErrorBoundary>
    </div>
  );
}
