import { Component, Suspense, memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { CAMERA_PRESETS } from '../../data/presets';
import type { TransitPass } from '../../data/transitPasses';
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
import { sceneToLatLon } from '../../utils/geo';
import { getTourStopState } from '../../utils/tourState';
import { WEATHER_ZONES, getNearestWeatherZone, getZoneWeatherAtHour } from '../../utils/weather';
import type {
  RegionalWeatherSnapshot,
  WeatherCondition,
  WeatherMode,
  WeatherZoneId,
} from '../../utils/weather';
import { Atmosphere } from './Atmosphere';
import { CameraRig } from './CameraRig';
import { DEFAULT_ROAD_LAYERS, DioramaWorld } from './DioramaWorld';
import type { RoadLayerVisibility } from './DioramaWorld';
import { Landmarks } from './Landmarks';
import { PassOverlay } from './PassOverlay';
import { RouteNetwork } from './RouteNetwork';
import { TourVehicle } from './TourVehicle';
import { WeatherEffects } from './WeatherEffects';

export interface KyushuSceneProps {
  items: ItineraryItem[];
  locale: Locale;
  /** Names of countries, islands and cities on the map. On by default. */
  showLabels?: boolean;
  /** Visibility of expressways, national highways, high-speed rail and local rail. */
  roadLayers?: RoadLayerVisibility;
  /** Optional active IC card or rail pass whose coverage zones & rail lines glow on the 3D map. */
  activePass?: TransitPass | null;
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
  /** Off by default: the plain, sunlit diorama. */
  weatherMode?: WeatherMode;
  /** Weather everywhere in the `manual` mode. */
  manualWeather?: WeatherCondition;
  /** Forecast for the `live` mode. */
  weatherSnapshot?: RegionalWeatherSnapshot | null;
  /** Index into the slots of the forecast. */
  weatherHourIndex?: number;
  /** Temperatures on the map in the `live` mode. On by default. */
  showWeatherBadges?: boolean;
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
/* Weather                                                                     */
/* -------------------------------------------------------------------------- */

const PRESET_ZONES: Record<Exclude<CameraFocusPreset, 'all'>, WeatherZoneId> = {
  korea: 'seoul',
  seoul: 'seoul',
  busan_jeju: 'busan',
  kyushu: 'kyushu',
  kansai: 'kansai',
  kanto: 'kanto',
  hokkaido: 'hokkaido',
  okinawa: 'okinawa',
};

/** From the least to the most dramatic. */
const DRAMA: WeatherCondition[] = [
  'clear',
  'partly_cloudy',
  'cloudy',
  'rain',
  'sleet',
  'fog',
  'snow',
  'heavy_rain',
  'thunder',
];

/** The weather that most zones have. The more dramatic one wins a tie. */
function getDominantCondition(snapshot: RegionalWeatherSnapshot | null, hourIndex: number): WeatherCondition | null {
  const conditions = WEATHER_ZONES.flatMap(({ id }) => getZoneWeatherAtHour(snapshot, id, hourIndex)?.condition ?? []);
  let dominant: WeatherCondition | null = null;
  let most = 1;
  for (const candidate of DRAMA) {
    const count = conditions.filter((condition) => condition === candidate).length;
    if (count >= most) [dominant, most] = [candidate, count];
  }
  return dominant;
}

/** Weather of the region in view. As for the camera, coordinates take precedence over a preset. */
function getLiveCondition(
  snapshot: RegionalWeatherSnapshot | null,
  hourIndex: number,
  focusPreset: CameraFocusPreset | null,
  focusCoords: [number, number, number] | null,
): WeatherCondition | null {
  let zoneId: WeatherZoneId | null = null;
  if (focusCoords) {
    const { lat, lng } = sceneToLatLon(focusCoords[0], focusCoords[2]);
    zoneId = getNearestWeatherZone(lat, lng);
  } else if (focusPreset && focusPreset !== 'all') {
    zoneId = PRESET_ZONES[focusPreset];
  }
  const local = zoneId && getZoneWeatherAtHour(snapshot, zoneId, hourIndex);
  // Falls back to the whole map when the zone could not be loaded.
  return local ? local.condition : getDominantCondition(snapshot, hourIndex);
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
  activeWeather: WeatherCondition | null;
  locale: Locale;
  showLabels: boolean;
  roadLayers: RoadLayerVisibility;
  activePass: TransitPass | null;
  hotelItems: ItineraryItem[];
  pickMode: boolean;
  onPickLocation: KyushuSceneProps['onPickLocation'];
}

/** Memoized because `tourProgress` re-renders the scene every frame while touring. */
const StaticWorld = memo(function StaticWorld({
  timeOfDay,
  activeWeather,
  locale,
  showLabels,
  roadLayers,
  activePass,
  hotelItems,
  pickMode,
  onPickLocation,
}: StaticWorldProps) {
  return (
    <Suspense fallback={null}>
      <Atmosphere timeOfDay={timeOfDay} activeWeather={activeWeather} />
      <DioramaWorld
        timeOfDay={timeOfDay}
        activeWeather={activeWeather}
        locale={locale}
        showLabels={showLabels}
        roadLayers={roadLayers}
        pickMode={pickMode}
        onPickLocation={onPickLocation}
      />
      <PassOverlay pass={activePass} locale={locale} showLabels={showLabels} />
      <Landmarks timeOfDay={timeOfDay} hotelItems={hotelItems} />
    </Suspense>
  );
});

export function KyushuScene({
  items,
  locale,
  showLabels = true,
  roadLayers = DEFAULT_ROAD_LAYERS,
  activePass = null,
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
  weatherMode = 'off',
  manualWeather = 'clear',
  weatherSnapshot = null,
  weatherHourIndex = 0,
  showWeatherBadges = true,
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

  // During tour playback, follow the active stop's region so sky/fog/water/roads stay in sync.
  const tourCoords =
    activeTourIndex !== null ? (items[activeTourIndex]?.coords ?? null) : null;

  const activeWeather = useMemo(() => {
    if (weatherMode === 'off') return null;
    if (weatherMode === 'manual') return manualWeather;
    return getLiveCondition(weatherSnapshot, weatherHourIndex, focusPreset, tourCoords ?? focusCoords);
  }, [weatherMode, manualWeather, weatherSnapshot, weatherHourIndex, focusPreset, tourCoords, focusCoords]);

  return (
    // `isolate` keeps the pin labels' z-index below the app's own overlays.
    <div className="relative isolate h-full w-full">
      <SceneErrorBoundary locale={locale}>
        <Canvas shadows="soft" dpr={CANVAS_DPR} camera={CANVAS_CAMERA} gl={CANVAS_GL}>
          <Exposure timeOfDay={timeOfDay} />
          <StaticWorld
            timeOfDay={timeOfDay}
            activeWeather={activeWeather}
            locale={locale}
            showLabels={showLabels}
            roadLayers={roadLayers}
            activePass={activePass}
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
          {/* After CameraRig, so that the weather moves with the view in the same frame. */}
          <WeatherEffects
            weatherMode={weatherMode}
            manualWeather={manualWeather}
            weatherSnapshot={weatherSnapshot}
            weatherHourIndex={weatherHourIndex}
            showWeatherBadges={showWeatherBadges}
            timeOfDay={timeOfDay}
            locale={locale}
          />
        </Canvas>
      </SceneErrorBoundary>
    </div>
  );
}
