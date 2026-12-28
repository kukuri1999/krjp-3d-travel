import { useCallback, useEffect, useMemo, useRef, useState, Component, lazy, memo, Suspense } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { _roots, addAfterEffect } from '@react-three/fiber';
import { KyushuScene } from './components/scene/KyushuScene';
import { DEFAULT_ROAD_LAYERS } from './components/scene/DioramaWorld';
import type { RoadLayerVisibility } from './components/scene/DioramaWorld';
import { TemplateDialog } from './components/ui/BudgetPanel';
import { departureTitle, ItemModal } from './components/ui/ItemModal';
import type { ItemDraft, ItemKind, NewItem } from './components/ui/ItemModal';
import { ItineraryPanel } from './components/ui/ItineraryPanel';
import type { ItineraryPanelProps } from './components/ui/ItineraryPanel';
import { MapLegend } from './components/ui/MapLegend';
import { PassGuidePanel } from './components/ui/PassGuidePanel';
import { SceneToolbar } from './components/ui/SceneToolbar';
import { StepNavigator } from './components/ui/StepNavigator';
import { ToastStack } from './components/ui/ToastStack';
import { TourControls } from './components/ui/TourControls';
import { TaxiCardDialog, TripHubModal } from './components/ui/TripHubModal';
import { WeatherBar } from './components/ui/WeatherBar';
import {
  createDefaultTrip,
  createTripFromTemplate,
  TEMPLATE_PLACES,
  TRIP_TEMPLATES,
} from './data/defaultTrip';
import { AIRPORT_PRESETS, PRESET_LOCATIONS } from './data/presets';
import type { CorridorKind } from './data/realRoutes';
import { getTransitPassById } from './data/transitPasses';
import { useLatestCallback } from './hooks/useLatestCallback';
import { useMediaQuery } from './hooks/useMediaQuery';
import { useToasts } from './hooks/useToasts';
import type { ToastTone } from './hooks/useToasts';
import { localizedName, readSavedLocale, useLocale } from './i18n/LocaleContext';
import { translate } from './i18n/translations';
import type {
  CameraFocusPreset,
  ChecklistCategory,
  ChecklistItem,
  DayNumber,
  ItineraryItem,
  Locale,
  RegionId,
  TimeOfDay,
  TripData,
  TripLibrary,
  TripTemplateId,
} from './types/trip';
import {
  clearShareLocation,
  decodeTripFromHash,
  fetchTripFromShortId,
  getShortShareIdFromLocation,
  hasShareHash,
  ShareLinkError,
} from './utils/shareUrl';
import {
  addTripToLibrary,
  deleteTripFromLibrary,
  duplicateTripInLibrary,
  exportTripToJson,
  generateId,
  getActiveTripEntry,
  LIBRARY_STORAGE_KEY,
  loadTripLibrary,
  MAX_TRIP_DAYS,
  parseImportedTrip,
  saveTripLibrary,
  sortItemsByDayAndOrder,
  updateActiveTripInLibrary,
} from './utils/storage';
import { getItemLatLng } from './utils/streetRouting';
import { getNextStepProgress, getPrevStepProgress, getTourStopState } from './utils/tourState';
import { analyzeTripHealth } from './utils/tripHealth';
import {
  fetchRegionalWeather,
  getNearestWeatherZone,
  getZoneWeatherAtHour,
  WEATHER_META,
  WEATHER_ZONES,
} from './utils/weather';
import type {
  RegionalWeatherSnapshot,
  WeatherCondition,
  WeatherMode,
  WeatherZoneId,
} from './utils/weather';

// Only downloaded once they are opened.
const DetailedStreetMap = lazy(() =>
  import('./components/map/DetailedStreetMap').then((module) => ({
    default: module.DetailedStreetMap,
  })),
);
const PrintSummaryModal = lazy(() =>
  import('./components/ui/PrintSummaryModal').then((module) => ({
    default: module.PrintSummaryModal,
  })),
);
const ShareModal = lazy(() =>
  import('./components/ui/ShareModal').then((module) => ({ default: module.ShareModal })),
);
const IncomingShareModal = lazy(() =>
  import('./components/ui/ShareModal').then((module) => ({ default: module.IncomingShareModal })),
);
const TripLibraryModal = lazy(() =>
  import('./components/ui/TripLibraryModal').then((module) => ({
    default: module.TripLibraryModal,
  })),
);

type Vec3 = [number, number, number];
type MapMode = '3d' | 'detail';

interface CameraFocus {
  preset: CameraFocusPreset | null;
  coords: Vec3 | null;
  nonce: number;
}

/** Stops the 3D camera should fit into view together. */
interface FocusBounds {
  coords: Vec3[];
  nonce: number;
}

/** The add/edit form. It stays set, but hidden, while a spot is being picked on the map. */
interface Editor {
  mode: 'add' | 'edit';
  kind: ItemKind;
  draft: ItemDraft;
  picking: boolean;
  picked: { coords: Vec3; region: RegionId } | null;
}

/** Tour stops per second at 1x, so each leg takes about 3.5 seconds. */
const TOUR_RATE = 0.28;
/** Keeps the tour from leaping ahead after a stall. */
const MAX_FRAME_SECONDS = 0.25;

/** Space the docked panel takes from the map: its width plus margins. */
const PANEL_INSET = 416;
/** Matches the `duration-300` of the panel. */
const PANEL_TRANSITION_MS = 300;

const SKIP_LINK =
  'sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-xl focus:bg-slate-900 focus:px-4 focus:py-2.5 focus:text-sm focus:font-bold focus:text-white focus:shadow-2xl';

/** Where the camera goes after a template is applied. */
const TEMPLATE_VIEWS: Record<TripTemplateId, CameraFocusPreset> = {
  kyushu_7d: 'kyushu',
  tokyo_5d: 'kanto',
  osaka_4d: 'kansai',
  hokkaido_5d: 'hokkaido',
  okinawa_4d: 'okinawa',
  chubu_4d: 'all',
  seoul_4d: 'seoul',
  busan_gyeongju_4d: 'busan_jeju',
  jeju_4d: 'busan_jeju',
  blank: 'all',
};

/** Closest camera preset for each region. Chubu has none of its own. */
const REGION_VIEWS: Record<RegionId, CameraFocusPreset> = {
  korea_capital: 'seoul',
  korea_busan: 'busan_jeju',
  korea_jeju: 'busan_jeju',
  korea_etc: 'korea',
  japan_kyushu: 'kyushu',
  japan_kansai: 'kansai',
  japan_kanto: 'kanto',
  japan_chubu: 'all',
  japan_hokkaido: 'hokkaido',
  japan_okinawa: 'okinawa',
};

/** The weather zone at the centre of each view. The overview keeps the current one. */
const VIEW_ZONES: Partial<Record<CameraFocusPreset, WeatherZoneId>> = {
  korea: 'seoul',
  seoul: 'seoul',
  busan_jeju: 'busan',
  kyushu: 'kyushu',
  kansai: 'kansai',
  kanto: 'kanto',
  hokkaido: 'hokkaido',
  okinawa: 'okinawa',
};

const ZONE_VIEWS: Record<WeatherZoneId, CameraFocusPreset> = {
  seoul: 'seoul',
  busan: 'busan_jeju',
  jeju: 'busan_jeju',
  kyushu: 'kyushu',
  kansai: 'kansai',
  kanto: 'kanto',
  hokkaido: 'hokkaido',
  okinawa: 'okinawa',
};

/** Time that each forecast hour stays on display during playback. */
const WEATHER_HOUR_MS = 1100;
/** How often the forecast is checked. It is only downloaded again once the cached one is too old. */
const WEATHER_CHECK_MS = 10 * 60_000;

const WEATHER_MODE_KEY = 'krjp-3d-weather-mode';
const SHOW_LABELS_KEY = 'krjp-3d-show-labels';

const LOAD_FAILED: Record<Locale, string> = {
  ko: '화면을 불러오지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.',
  en: 'Could not load this view. Check your internet connection and reload the page.',
  ja: '画面を読み込めませんでした。通信環境を確認して、ページを再読み込みしてください。',
};

/** Memoized because the tour re-renders the app on every frame. */
const MemoItineraryPanel = memo(ItineraryPanel);

function readShowLabels(): boolean {
  try {
    return localStorage.getItem(SHOW_LABELS_KEY) !== 'false';
  } catch {
    return true;
  }
}

/** Made-up weather was only a try-out, so just the forecast comes back on the next visit. */
function readWeatherMode(): WeatherMode {
  try {
    return localStorage.getItem(WEATHER_MODE_KEY) === 'live' ? 'live' : 'off';
  } catch {
    return 'off';
  }
}

/** Index of the current hour. A cached forecast may start in the past. */
function getCurrentHourIndex({ slots }: RegionalWeatherSnapshot): number {
  return Math.max(0, slots.filter((slot) => Date.parse(slot) <= Date.now()).length - 1);
}

/** The view that shows most of a trip's stops. Travel days only count if there is nothing else. */
function getTripView(items: ItineraryItem[]): CameraFocusPreset {
  const visits = items.filter(({ category }) => category !== 'move' && category !== 'flight');
  const counts = new Map<CameraFocusPreset, number>();
  for (const { region } of visits.length > 0 ? visits : items) {
    const view = REGION_VIEWS[region];
    counts.set(view, (counts.get(view) ?? 0) + 1);
  }
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? 'all';
}

/** An empty trip that still is as the app made it, so nothing is lost when another takes its place. */
function isUntouched(trip: TripData, locale: Locale): boolean {
  const fresh = createDefaultTrip(locale);
  return (
    trip.items.length === 0 &&
    trip.title === fresh.title &&
    trip.subtitle === fresh.subtitle &&
    trip.dayCount === fresh.dayCount &&
    trip.checklist.length === fresh.checklist.length &&
    trip.checklist.every(({ text, checked }, i) => !checked && text === fresh.checklist[i].text)
  );
}

/**
 * Removes the routes of stops that are now reached from somewhere else than before. A route that was
 * just typed in stays, as do those of new stops.
 */
function clearStaleRoutes(previous: ItineraryItem[], next: ItineraryItem[]): ItineraryItem[] {
  const before = new Map(
    previous.map(({ id, routeSummary }, i) => [id, { routeSummary, from: previous[i - 1]?.id }]),
  );
  return next.map((item, i) => {
    const old = before.get(item.id);
    const isStale =
      item.routeSummary !== undefined &&
      item.routeSummary === old?.routeSummary &&
      old.from !== next[i - 1]?.id;
    return isStale ? { ...item, routeSummary: undefined } : item;
  });
}

/** Adds an item to its day in time order, leaving manually arranged neighbours alone. */
function insertByTime(items: ItineraryItem[], item: ItineraryItem): ItineraryItem[] {
  const next = [...items];
  const laterIndex = item.time
    ? next.findIndex((other) => other.day === item.day && other.time > item.time)
    : -1;
  if (laterIndex === -1) next.push(item);
  else next.splice(laterIndex, 0, item);
  return sortItemsByDayAndOrder(next);
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Changes the length of the trip, with the end date following along. */
function withDayCount(trip: TripData, dayCount: number): TripData {
  if (dayCount === trip.dayCount) return trip;
  const endDate = addDays(trip.startDate, dayCount - 1) || trip.endDate;
  return { ...trip, dayCount, endDate };
}

/** Length of the trip for new dates. Days that have items are never dropped. */
function dayCountForDates({ startDate, endDate, dayCount, items }: TripData): number {
  const span = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;
  if (!(span >= 1)) return dayCount;
  return Math.min(MAX_TRIP_DAYS, Math.max(span, ...items.map(({ day }) => day)));
}

// ---------------------------------------------------------------------------
// Switching the language of a trip
// ---------------------------------------------------------------------------

/**
 * Every text the app itself writes into trips, except place names. Both languages list them in the
 * same order.
 */
function getBuiltInTexts(locale: Locale): string[] {
  return [
    ...TRIP_TEMPLATES.flatMap(({ id }) => {
      const { title, subtitle, dayThemes, items, checklist } = createTripFromTemplate(id, locale);
      return [
        title,
        subtitle,
        ...Object.values(dayThemes ?? {}),
        ...items.flatMap((item) => [
          item.title,
          item.memo,
          item.routeSummary ?? '',
          item.flightMeta?.airline ?? '',
        ]),
        ...checklist.map(({ text }) => text),
      ];
    }),
    ...AIRPORT_PRESETS.flatMap((airport) => [
      translate(locale, 'flight.arrivalItemTitle', { airport: localizedName(airport, locale) }),
      departureTitle(airport, true, locale),
      departureTitle(airport, false, locale),
    ]),
  ];
}

const ALL_LOCALES: Locale[] = ['ko', 'en', 'ja'];
const builtInTranslations = new Map<Locale, Map<string, string>>();

/** Translations into `locale` from every other supported language, worked out on first use. */
function getBuiltInTranslations(locale: Locale): Map<string, string> {
  let translations = builtInTranslations.get(locale);
  if (!translations) {
    const target = getBuiltInTexts(locale);
    translations = new Map();
    for (const other of ALL_LOCALES) {
      if (other === locale) continue;
      const source = getBuiltInTexts(other);
      source.forEach((text, index) => {
        if (text && !translations!.has(text)) translations!.set(text, target[index]);
      });
    }
    builtInTranslations.set(locale, translations);
  }
  return translations;
}

/** Kept apart from the other texts, because a stop's title may match the name of its place. */
function localizePlaceName(name: string, locale: Locale): string {
  const place = [...PRESET_LOCATIONS, ...TEMPLATE_PLACES].find(
    (candidate) => candidate.name === name || candidate.nameEn === name || candidate.nameJa === name,
  );
  return place ? localizedName(place, locale) : name;
}

/** Generated hotel titles contain the name of the hotel, so they are recognised by their pattern. */
function localizeHotelTitle({ title, locationName }: ItineraryItem, locale: Locale): string | null {
  const matched = ALL_LOCALES.some(
    (other) =>
      other !== locale && title === translate(other, 'hotel.itemTitle', { hotel: locationName }),
  );
  if (!matched) return null;
  return translate(locale, 'hotel.itemTitle', { hotel: localizePlaceName(locationName, locale) });
}

/** Translates texts that still read as the app wrote them. Whatever the user typed is kept. */
function localizeTrip(trip: TripData, locale: Locale): TripData {
  const translations = getBuiltInTranslations(locale);
  const localize = (text: string) => translations.get(text) ?? text;
  return {
    ...trip,
    title: localize(trip.title),
    subtitle: localize(trip.subtitle),
    dayThemes:
      trip.dayThemes &&
      Object.fromEntries(
        Object.entries(trip.dayThemes).map(([day, theme]) => [day, localize(theme)]),
      ),
    items: trip.items.map((item) => ({
      ...item,
      title: localizeHotelTitle(item, locale) ?? localize(item.title),
      locationName: localizePlaceName(item.locationName, locale),
      memo: localize(item.memo),
      routeSummary: item.routeSummary && localize(item.routeSummary),
      flightMeta: item.flightMeta && {
        ...item.flightMeta,
        airline: item.flightMeta.airline && localize(item.flightMeta.airline),
      },
    })),
    checklist: trip.checklist.map((entry) => ({ ...entry, text: localize(entry.text) })),
  };
}

/** Changing the language is no edit, so the entries keep their dates. */
function localizeLibrary(library: TripLibrary, locale: Locale): TripLibrary {
  return {
    ...library,
    entries: library.entries.map((entry) => ({ ...entry, trip: localizeTrip(entry.trip, locale) })),
  };
}

export default function App() {
  const { locale, t } = useLocale();
  const [library, setLibrary] = useState<TripLibrary>(() => loadTripLibrary(readSavedLocale()));
  /** A shared trip on display. It never touches the library unless the user saves it. */
  const [previewTrip, setPreviewTrip] = useState<TripData | null>(null);
  const isPreviewingShared = previewTrip !== null;
  const activeEntry = getActiveTripEntry(library);
  const trip = previewTrip ?? activeEntry.trip;
  const [selectedDay, setSelectedDay] = useState<DayNumber | 'all'>('all');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ItineraryPanelProps['activeTab']>('timeline');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('day');
  const [panelOpen, setPanelOpen] = useState(true);
  const [focus, setFocus] = useState<CameraFocus>({ preset: 'all', coords: null, nonce: 0 });
  const [focusBounds, setFocusBounds] = useState<FocusBounds | null>(null);
  const boundsNonceRef = useRef(0);
  const [mapMode, setMapMode] = useState<MapMode>('3d');
  /** Bumped to send the detailed map to the selected stop, or to all stops of the selected day. */
  const [focusItemNonce, setFocusItemNonce] = useState(0);
  const [fitDayNonce, setFitDayNonce] = useState(0);
  const [dismissPopupNonce, setDismissPopupNonce] = useState(0);
  const sceneRef = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [showLabels, setShowLabels] = useState(readShowLabels);
  const [roadLayers, setRoadLayers] = useState<RoadLayerVisibility>(DEFAULT_ROAD_LAYERS);
  const handleToggleRoadLayer = useCallback((kind: CorridorKind) => {
    setRoadLayers((prev) => ({ ...prev, [kind]: !prev[kind] }));
  }, []);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [taxiCardItem, setTaxiCardItem] = useState<ItineraryItem | null>(null);
  const undoStackRef = useRef<TripData[]>([]);
  const redoStackRef = useRef<TripData[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);
  /** A trip from a share link that is waiting for the user to decide what to do with it. */
  const [incomingTrip, setIncomingTrip] = useState<TripData | null>(null);

  const [isTourActive, setIsTourActive] = useState(false);
  const [isTourPlaying, setIsTourPlaying] = useState(false);
  const [tourProgress, setTourProgress] = useState(0);
  const [tourSpeed, setTourSpeed] = useState(1);
  const [followCamera, setFollowCamera] = useState(true);
  /** Mirrors `tourProgress`, so frames that land before a re-render still add up. */
  const progressRef = useRef(0);

  const [weatherPanelOpen, setWeatherPanelOpen] = useState(false);
  const [passPanelOpen, setPassPanelOpen] = useState(false);
  const [activePassId, setActivePassId] = useState<string | null>(null);
  const activePass = getTransitPassById(activePassId);
  const [weatherMode, setWeatherMode] = useState<WeatherMode>(readWeatherMode);
  const [manualWeather, setManualWeather] = useState<WeatherCondition>('rain');
  const [weatherSnapshot, setWeatherSnapshot] = useState<RegionalWeatherSnapshot | null>(null);
  const [weatherHourIndex, setWeatherHourIndex] = useState(0);
  const [isWeatherLoading, setIsWeatherLoading] = useState(false);
  const [hasWeatherFailed, setHasWeatherFailed] = useState(false);
  const [isPlayingWeatherHours, setIsPlayingWeatherHours] = useState(false);
  const [showWeatherBadges, setShowWeatherBadges] = useState(true);
  const [focusedWeatherZone, setFocusedWeatherZone] = useState<WeatherZoneId>(
    () => VIEW_ZONES[getTripView(trip.items)] ?? 'seoul',
  );
  const weatherRequestRef = useRef<AbortController | null>(null);

  const { toasts, showToast, dismissToast } = useToasts();

  const { items } = trip;
  const getStopsOf = (day: DayNumber | 'all') =>
    day === 'all' ? items : items.filter((item) => item.day === day);
  const visibleItems = getStopsOf(selectedDay);
  const lastStop = Math.max(0, items.length - 1);
  /** The stop the tour shows: the destination while under way, just as on the map and tour bar. */
  const getActiveStop = (progress: number) => getTourStopState(progress, items.length).activeIndex;
  const pickMode = editor?.picking ?? false;
  const panelVisible = panelOpen && !pickMode;
  /** Below this width the panel covers the map instead of sitting beside it. */
  const canDockPanel = useMediaQuery('(min-width: 48rem)');

  const reportSaveFailure = useLatestCallback(() => showToast(t('toast.saveFailed'), 'error'));

  /** Edits the trip on display: the shared one during a preview, otherwise the open one. */
  const setTrip = (update: (current: TripData) => TripData, recordUndo = true) => {
    if (recordUndo) {
      undoStackRef.current = [...undoStackRef.current.slice(-29), trip];
      redoStackRef.current = [];
      setHistoryVersion((v) => v + 1);
    }
    if (isPreviewingShared) {
      setPreviewTrip((current) => current && update(current));
    } else {
      setLibrary((current) =>
        updateActiveTripInLibrary(current, update(getActiveTripEntry(current).trip)),
      );
    }
  };

  const canUndo = historyVersion >= 0 && undoStackRef.current.length > 0;
  const canRedo = historyVersion >= 0 && redoStackRef.current.length > 0;

  const handleUndo = useLatestCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current = [...redoStackRef.current.slice(-29), trip];
    setHistoryVersion((v) => v + 1);
    setTrip(() => prev, false);
    showToast(t('timeline.undoneToast'));
  });

  const handleRedo = useLatestCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current = [...undoStackRef.current.slice(-29), trip];
    setHistoryVersion((v) => v + 1);
    setTrip(() => next, false);
    showToast(t('timeline.redoneToast'));
  });

  // Reset undo history when switching to a completely different trip entry.
  const activeTripKey = isPreviewingShared ? 'preview' : activeEntry.id;
  const prevTripKeyRef = useRef(activeTripKey);
  if (prevTripKeyRef.current !== activeTripKey) {
    prevTripKeyRef.current = activeTripKey;
    undoStackRef.current = [];
    redoStackRef.current = [];
  }

  // Global Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo/redo shortcuts when not editing text fields.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        if (undoStackRef.current.length === 0) return;
        event.preventDefault();
        handleUndo();
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        if (redoStackRef.current.length === 0) return;
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const healthReport = useMemo(() => analyzeTripHealth(trip, locale), [trip, locale]);
  const healthIssueCount = healthReport.errors + healthReport.warnings;

  /** The library as another tab saved it. Saving it again would make the tabs answer each other. */
  const syncedLibraryRef = useRef<TripLibrary | null>(null);

  useEffect(() => {
    if (library === syncedLibraryRef.current) return;
    if (!saveTripLibrary(library)) reportSaveFailure();
  }, [library, reportSaveFailure]);

  /** Without this, the next edit here would undo what another tab saved, such as a shared trip. */
  const syncWithOtherTab = useLatestCallback((event: StorageEvent) => {
    if (event.key !== LIBRARY_STORAGE_KEY || event.newValue === null) return;
    const saved = localizeLibrary(loadTripLibrary(locale), locale);
    const isStillThere = saved.entries.some(({ id }) => id === activeEntry.id);
    const synced = isStillThere ? { ...saved, activeId: activeEntry.id } : saved;
    syncedLibraryRef.current = synced;
    setLibrary(synced);
    if (isPreviewingShared) return;
    const { trip: nextTrip } = getActiveTripEntry(synced);
    if (!isStillThere) showFromStart(nextTrip);
    else if (selectedDay !== 'all' && selectedDay > nextTrip.dayCount) setSelectedDay('all');
  });

  useEffect(() => {
    window.addEventListener('storage', syncWithOtherTab);
    return () => window.removeEventListener('storage', syncWithOtherTab);
  }, [syncWithOtherTab]);

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_LABELS_KEY, String(showLabels));
    } catch (error) {
      console.warn('Could not save the map label setting.', error);
    }
  }, [showLabels]);

  const applyLocale = useLatestCallback((nextLocale: Locale) => {
    setPreviewTrip((current) => current && localizeTrip(current, nextLocale));
    setLibrary((current) => localizeLibrary(current, nextLocale));
    // Messages on screen are still in the previous language.
    toasts.forEach(({ id }) => dismissToast(id));
  });

  useEffect(() => applyLocale(locale), [locale, applyLocale]);

  const showAutoSaved = () => {
    if (!isPreviewingShared) showToast(t('app.autoSaved'));
  };

  // ---------------------------------------------------------------------------
  // Weather
  // ---------------------------------------------------------------------------

  const showForecast = useLatestCallback((snapshot: RegionalWeatherSnapshot) => {
    // An hour that was picked stays on display, even though a new forecast starts later.
    const slot = weatherSnapshot?.slots[weatherHourIndex];
    const isAhead = slot !== undefined && Date.parse(slot) > Date.now();
    const sameHour = isAhead ? snapshot.slots.indexOf(slot) : -1;
    setWeatherHourIndex(sameHour === -1 ? getCurrentHourIndex(snapshot) : sameHour);
    setWeatherSnapshot(snapshot);
  });

  const loadWeather = useCallback(
    (force = false) => {
      weatherRequestRef.current?.abort();
      const controller = new AbortController();
      const { signal } = controller;
      weatherRequestRef.current = controller;
      setIsWeatherLoading(true);
      setHasWeatherFailed(false);
      fetchRegionalWeather({ force, signal })
        .then(
          (snapshot) => {
            if (!signal.aborted) showForecast(snapshot);
          },
          (error: unknown) => {
            if (signal.aborted) return;
            console.warn('Could not load the weather forecast.', error);
            setHasWeatherFailed(true);
          },
        )
        .finally(() => {
          if (!signal.aborted) setIsWeatherLoading(false);
        });
    },
    [showForecast],
  );

  useEffect(() => {
    if (weatherMode !== 'live') return;
    loadWeather();
    const timer = setInterval(loadWeather, WEATHER_CHECK_MS);
    return () => {
      clearInterval(timer);
      weatherRequestRef.current?.abort();
      setIsWeatherLoading(false);
    };
  }, [weatherMode, loadWeather]);

  useEffect(() => {
    try {
      localStorage.setItem(WEATHER_MODE_KEY, weatherMode);
    } catch (error) {
      console.warn('Could not save the weather setting.', error);
    }
  }, [weatherMode]);

  const weatherSlotCount = weatherSnapshot?.slots.length ?? 0;

  useEffect(() => {
    if (!isPlayingWeatherHours || weatherSlotCount < 2) return;
    const timer = setInterval(
      () => setWeatherHourIndex((index) => (index + 1) % weatherSlotCount),
      WEATHER_HOUR_MS,
    );
    return () => clearInterval(timer);
  }, [isPlayingWeatherHours, weatherSlotCount]);

  const changeWeatherMode = (mode: WeatherMode) => {
    setWeatherMode(mode);
    if (mode !== 'live') setIsPlayingWeatherHours(false);
  };

  /** Opening the panel also turns the forecast on, so that a single click shows the weather. */
  const toggleWeatherPanel = () => {
    const nextOpen = !weatherPanelOpen;
    setWeatherPanelOpen(nextOpen);
    if (nextOpen) {
      setPassPanelOpen(false);
      setDismissPopupNonce((n) => n + 1);
    }
    if (nextOpen && weatherMode === 'off') changeWeatherMode('live');
  };

  const togglePassPanel = () => {
    const nextOpen = !passPanelOpen;
    setPassPanelOpen(nextOpen);
    if (nextOpen) {
      setWeatherPanelOpen(false);
      setDismissPopupNonce((n) => n + 1);
    }
  };

  const handleSelectPass = (passId: string | null) => {
    setActivePassId(passId);
    const chosen = getTransitPassById(passId);
    if (chosen) handleFocusPreset(chosen.focusPreset);
  };

  const focusWeatherOf = (item: ItineraryItem) =>
    setFocusedWeatherZone(getNearestWeatherZone(...getItemLatLng(item)));

  const zoneWeather = getZoneWeatherAtHour(weatherSnapshot, focusedWeatherZone, weatherHourIndex);
  const weatherOnDisplay =
    weatherMode === 'manual'
      ? manualWeather
      : weatherMode === 'live'
        ? zoneWeather?.condition
        : undefined;
  const weatherIcon = weatherOnDisplay ? WEATHER_META[weatherOnDisplay].emoji : '🌤️';

  // ---------------------------------------------------------------------------
  // Camera
  // ---------------------------------------------------------------------------

  /*
   * Both maps are always sent to the same place. The 3D scene stands still while it is hidden and
   * catches up with the last request once it is shown again.
   */

  const focusPreset = (preset: CameraFocusPreset) => {
    setFocusBounds(null);
    setFocus(({ nonce }) => ({ preset, coords: null, nonce: nonce + 1 }));
    const zoneId = VIEW_ZONES[preset];
    if (zoneId) setFocusedWeatherZone(zoneId);
  };

  const focusCoords = (coords: Vec3) => {
    setFocusBounds(null);
    setFocus(({ nonce }) => ({ preset: null, coords, nonce: nonce + 1 }));
  };

  const focusAll = (coords: Vec3[]) => {
    // Clears an earlier target, which would otherwise compete with the bounds.
    setFocus((current) => ({ ...current, preset: null, coords: null }));
    boundsNonceRef.current += 1;
    setFocusBounds({ coords, nonce: boundsNonceRef.current });
  };

  /** Expects the item to be selected, as the detailed map goes to the selected stop. */
  const focusItem = (item: ItineraryItem) => {
    focusCoords(item.coords);
    focusWeatherOf(item);
    setFocusItemNonce((nonce) => nonce + 1);
  };

  /** Fits all stops of a day, or of the whole trip, into view. */
  const fitDay = (day: DayNumber | 'all') => {
    setFitDayNonce((nonce) => nonce + 1);
    const stops = getStopsOf(day);
    if (day !== 'all' && stops.length > 0) focusWeatherOf(stops[0]);
    if (stops.length === 1) {
      focusCoords(stops[0].coords);
    } else if (stops.length > 1) {
      focusAll(stops.map(({ coords }) => coords));
    }
  };

  /**
   * The canvas sets itself up after the app, and its camera skips whatever was requested before
   * that, such as the region of a share link. So an early request is repeated on the first frame.
   */
  useEffect(() => {
    const unsubscribe = addAfterEffect(() => {
      unsubscribe();
      setFocus((current) =>
        current.nonce > 0 ? { ...current, nonce: current.nonce + 1 } : current,
      );
    });
    return unsubscribe;
  }, []);

  /**
   * Stops rendering the hidden 3D scene, so that it does not slow the detailed map down. The canvas
   * starts again by itself as soon as it has a size.
   */
  useEffect(() => {
    if (mapMode !== 'detail') return;
    const canvas = sceneRef.current?.querySelector('canvas');
    if (canvas) _roots.get(canvas)?.store.getState().setFrameloop('never');
  }, [mapMode]);

  /** The camera ignores focus requests while it is following the vehicle. */
  const releaseFollow = () => {
    if (isTourPlaying) setFollowCamera(false);
  };

  const handleFocusPreset = (preset: CameraFocusPreset) => {
    releaseFollow();
    // The detailed map only sees changes, so asking for the same region again needs one in between.
    if (mapMode === 'detail' && focus.preset === preset) {
      flushSync(() => setFocus((current) => ({ ...current, preset: null })));
    }
    focusPreset(preset);
  };

  const handleSelectWeatherZone = (zoneId: WeatherZoneId) => {
    const view = ZONE_VIEWS[zoneId];
    const zone = WEATHER_ZONES.find(({ id }) => id === zoneId);
    // Busan and Jeju share a preset, so the 3D camera frames the zone itself instead.
    if (view === 'busan_jeju' && zone && mapMode === '3d') {
      const { coords, radius } = zone;
      const [x, y, z] = coords;
      releaseFollow();
      focusAll([
        [x - radius, y, z - radius],
        [x + radius, y, z + radius],
      ]);
    } else {
      handleFocusPreset(view);
    }
    setFocusedWeatherZone(zoneId);
  };

  const togglePanel = (open: boolean) => {
    setPanelOpen(open);
    // Refit the overview to the space that is left, unless the camera has moved elsewhere.
    if (focus.preset === 'all') focusPreset('all');
  };

  /** Moves focus without touching the address bar, whose hash may hold a shared trip. */
  const skipToMap = (event: MouseEvent) => {
    event.preventDefault();
    document.getElementById('main-map')?.focus();
  };

  const skipToPanel = (event: MouseEvent) => {
    event.preventDefault();
    const focusPanel = () => document.getElementById('itinerary-panel')?.focus();
    if (panelOpen) {
      focusPanel();
      return;
    }
    togglePanel(true);
    // The panel cannot take focus until its transition has made it visible.
    setTimeout(focusPanel, PANEL_TRANSITION_MS);
  };

  const enableFollow = () => {
    setFollowCamera(true);
    const stop = items[getActiveStop(progressRef.current)];
    if (isTourActive && !isTourPlaying && stop) focusItem(stop);
  };

  const enableFollowLatest = useLatestCallback(enableFollow);

  const handleUserCameraInteract = () => {
    // The camera is no longer at a preset. Without a new nonce this does not move it.
    setFocus((current) => (current.preset === null ? current : { ...current, preset: null }));
    if (!isTourPlaying || !followCamera) return;
    setFollowCamera(false);
    showToast(t('toast.followOff'), 'info', {
      label: t('toast.followAgain'),
      onClick: enableFollowLatest,
    });
  };

  // ---------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------

  const selectItem = (item: ItineraryItem) => {
    setSelectedItemId(item.id);
    if (selectedDay !== 'all' && selectedDay !== item.day) setSelectedDay(item.day);
    releaseFollow();
    focusItem(item);
  };

  const selectItemById = (id: string) => {
    const item = items.find((candidate) => candidate.id === id);
    if (item) selectItem(item);
  };

  const handleSelectDay = (day: DayNumber | 'all') => {
    setSelectedDay(day);
    if (!getStopsOf(day).some(({ id }) => id === selectedItemId)) setSelectedItemId(null);
    releaseFollow();
    fitDay(day);
  };

  const handleFitCurrentView = () => {
    releaseFollow();
    fitDay(selectedDay);
  };

  /** Switches maps without losing the stop or day being looked at. */
  const changeMapMode = (mode: MapMode) => {
    if (mode === mapMode) return;
    setMapMode(mode);
    const selected = visibleItems.find(({ id }) => id === selectedItemId);
    if (selected) focusItem(selected);
    else if (selectedDay !== 'all' || mode === 'detail') fitDay(selectedDay);
  };

  const handleInspectInDetailMap = (day: DayNumber | 'all', item?: ItineraryItem) => {
    setMapMode('detail');
    setSelectedDay(day);
    setSelectedItemId(item?.id ?? null);
    releaseFollow();
    if (item) focusItem(item);
    else fitDay(day);
    // On narrow screens the panel would cover the map that was just asked for.
    if (!canDockPanel) setPanelOpen(false);
  };

  // ---------------------------------------------------------------------------
  // Tour
  // ---------------------------------------------------------------------------

  const setProgress = (progress: number) => {
    progressRef.current = progress;
    setTourProgress(progress);
  };

  const selectStop = (index: number) => {
    const stop = items[index];
    if (!stop) return;
    setSelectedItemId(stop.id);
    focusWeatherOf(stop);
  };

  const advanceTour = useLatestCallback((seconds: number) => {
    const previous = progressRef.current;
    const next = Math.min(lastStop, previous + seconds * tourSpeed * TOUR_RATE);
    setProgress(next);
    if (getActiveStop(next) !== getActiveStop(previous)) selectStop(getActiveStop(next));

    if (next >= lastStop) {
      setIsTourPlaying(false);
      const destination = items[lastStop];
      if (destination) {
        showToast(t('toast.tourFinished', { place: destination.locationName }));
        focusItem(destination);
      }
    }
  });

  useEffect(() => {
    if (!isTourPlaying) return;
    let frame = 0;
    let previousTime: number | null = null;
    const tick = (time: number) => {
      if (previousTime !== null) {
        advanceTour(Math.min((time - previousTime) / 1000, MAX_FRAME_SECONDS));
      }
      previousTime = time;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isTourPlaying, advanceTour]);

  const toggleTour = () => {
    if (isTourPlaying) {
      setIsTourPlaying(false);
      return;
    }
    if (items.length < 2) {
      showToast(t('toast.tourNeedsStops'), 'info');
      return;
    }
    const startOver = !isTourActive || progressRef.current >= lastStop;
    if (startOver) {
      setProgress(0);
      setFollowCamera(true);
    }
    // The tour covers the whole trip, so its stop numbers only match the full list.
    setSelectedDay('all');
    setActiveTab('timeline');
    selectStop(getActiveStop(progressRef.current));
    setFocus((current) => ({ ...current, preset: null }));
    setIsTourActive(true);
    setIsTourPlaying(true);
  };

  /** Moves the tour by hand to any point, whole stop or in between. */
  const seekTour = (progress: number) => {
    const target = Math.min(Math.max(progress, 0), lastStop);
    setProgress(target);
    setIsTourActive(true);
    setSelectedDay('all');
    selectStop(getActiveStop(target));
  };

  const stepTour = (index: number) => {
    seekTour(index);
    const stop = items[index];
    if (stop) focusItem(stop);
  };

  const stepPrev = () => stepTour(getPrevStepProgress(progressRef.current, items.length));

  const stepNext = () => stepTour(getNextStepProgress(progressRef.current, items.length));

  const scrubTour = (progress: number) => {
    const previousStop = getActiveStop(progressRef.current);
    seekTour(progress);
    const index = getActiveStop(progress);
    const stop = items[index];
    if (followCamera && stop && (index !== previousStop || progress === index)) focusItem(stop);
  };

  const resetTour = () => {
    setIsTourPlaying(false);
    setIsTourActive(false);
    setProgress(0);
  };

  const stopTour = () => {
    resetTour();
    setFollowCamera(true);
    setSelectedItemId(null);
    focusPreset('all');
  };

  // ---------------------------------------------------------------------------
  // Itinerary
  // ---------------------------------------------------------------------------

  /** Stores a changed list and keeps the tour at the stop it is showing. */
  const commitItems = (changedItems: ItineraryItem[], patch: Partial<TripData> = {}) => {
    const nextItems = clearStaleRoutes(items, changedItems);
    setTrip((current) => {
      // An overnight flight may land on the day after the last one.
      const dayCount = Math.max(current.dayCount, ...nextItems.map(({ day }) => day));
      return { ...withDayCount(current, dayCount), items: nextItems, ...patch };
    });

    const progress = progressRef.current;
    const stopIndex = getActiveStop(progress);
    const movedTo = nextItems.findIndex((item) => item.id === items[stopIndex]?.id);
    // On the way to a stop, the distance left to it stays the same.
    const nextProgress = movedTo === -1 ? progress : movedTo - (stopIndex - progress);
    setProgress(getTourStopState(nextProgress, nextItems.length).progress);
    if (nextItems.length < 2) resetTour();
  };

  const openEditor = (mode: Editor['mode'], draft: ItemDraft, kind: ItemKind = 'general') => {
    setIsTourPlaying(false);
    setEditor({ mode, kind, draft, picking: false, picked: null });
  };

  const handleAddItem = (defaultDay?: DayNumber, kind?: ItemKind) => {
    const selectedItem = items.find((item) => item.id === selectedItemId);
    const day = defaultDay ?? (selectedDay === 'all' ? (selectedItem?.day ?? 1) : selectedDay);
    // New stops are most likely near the last one so far.
    const region =
      items.filter((item) => item.day <= day).at(-1)?.region ??
      (locale === 'ja' ? 'korea_capital' : 'japan_kanto');
    openEditor('add', { day, region }, kind);
  };

  const finishSaving = (item: ItineraryItem, message: string) => {
    setEditor(null);
    selectItem(item);
    showToast(message);
  };

  const getAddedMessage = ({ flightMeta, hotelMeta }: NewItem) =>
    t(flightMeta ? 'toast.flightAdded' : hotelMeta ? 'toast.hotelAdded' : 'toast.itemAdded');

  const handleSaveItem = (values: NewItem, existingId?: string) => {
    const existing = items.find((item) => item.id === existingId);
    const item: ItineraryItem = { ...values, id: existing?.id ?? generateId() };

    if (existing && existing.day === item.day && existing.time === item.time) {
      commitItems(items.map((other) => (other.id === item.id ? item : other)));
    } else {
      commitItems(insertByTime(items.filter((other) => other.id !== item.id), item));
    }
    finishSaving(item, existing ? t('toast.itemUpdated') : getAddedMessage(item));
  };

  const handleSaveMultiple = (values: NewItem[]) => {
    const added = values.map((value): ItineraryItem => ({ ...value, id: generateId() }));
    let nextItems = items;
    added.forEach((item, index) => {
      const previous = added[index - 1];
      if (previous?.day === item.day) {
        // Directly behind the one before, so that no other stop splits the flight in two.
        nextItems = nextItems.flatMap((other) => (other === previous ? [other, item] : [other]));
      } else {
        nextItems = insertByTime(nextItems, item);
      }
    });
    commitItems(nextItems);
    const last = added.at(-1);
    if (last) finishSaving(last, getAddedMessage(last));
  };

  const handleDeleteItem = (id: string) => {
    const nextItems = items.filter((item) => item.id !== id);
    commitItems(nextItems);
    if (selectedItemId === id) {
      // A tour goes on with the stop that took its place.
      const { activeIndex } = getTourStopState(progressRef.current, nextItems.length);
      const isTourLeft = isTourActive && nextItems.length > 1;
      setSelectedItemId(isTourLeft ? nextItems[activeIndex].id : null);
    }
    showToast(t('toast.itemDeleted'));
  };

  const handleMoveItem = (id: string, direction: 'up' | 'down') => {
    const index = items.findIndex((item) => item.id === id);
    const neighbour = direction === 'up' ? index - 1 : index + 1;
    // `items` is grouped by day, so an adjacent item of another day marks the edge of this one.
    if (index === -1 || items[neighbour]?.day !== items[index].day) return;
    const next = [...items];
    [next[index], next[neighbour]] = [next[neighbour], next[index]];
    commitItems(next);
    showAutoSaved();
  };

  const handleMoveItemToDay = (id: string, day: DayNumber) => {
    const item = items.find((candidate) => candidate.id === id);
    if (!item || item.day === day) return;
    const moved = { ...item, day };
    commitItems(insertByTime(items.filter((other) => other.id !== id), moved));
    selectItem(moved);
    showToast(t('toast.itemUpdated'));
  };

  /** `targetIndex` is the position among the other stops of the target day. */
  const handleReorderItem = (id: string, targetDay: DayNumber, targetIndex: number) => {
    const item = items.find((candidate) => candidate.id === id);
    if (!item) return;
    const others = items.filter((other) => other.id !== id);
    const nextStop = others.filter(({ day }) => day === targetDay).at(targetIndex);
    const insertAt = nextStop
      ? others.indexOf(nextStop)
      : others.filter(({ day }) => day <= targetDay).length;
    const moved = { ...item, day: targetDay };
    const next = [...others.slice(0, insertAt), moved, ...others.slice(insertAt)];

    if (item.day !== targetDay) {
      commitItems(next);
      selectItem(moved);
      showToast(t('toast.itemUpdated'));
    } else if (next.some((other, index) => other.id !== items[index].id)) {
      commitItems(next);
      showAutoSaved();
    }
  };

  const handleAddDay = () => {
    const day = trip.dayCount + 1;
    if (day > MAX_TRIP_DAYS) {
      showToast(t('day.addLimit', { max: MAX_TRIP_DAYS }), 'info');
      return;
    }
    setTrip((current) => withDayCount(current, day));
    setSelectedDay(day);
    showToast(t('toast.dayAdded', { day }));
  };

  /** Removes a day with its items. Later days move up by one. */
  const handleDeleteDay = (deletedDay: DayNumber) => {
    if (trip.dayCount <= 1) {
      showToast(t('day.deleteLast'), 'info');
      return;
    }
    const { dayCount, endDate } = withDayCount(trip, trip.dayCount - 1);
    const shift = (day: DayNumber) => (day > deletedDay ? day - 1 : day);
    const dayThemes = Object.fromEntries(
      Object.entries(trip.dayThemes ?? {})
        .filter(([day]) => Number(day) !== deletedDay)
        .map(([day, theme]) => [shift(Number(day)), theme]),
    );
    commitItems(
      items
        .filter((item) => item.day !== deletedDay)
        .map((item) => ({ ...item, day: shift(item.day) })),
      { dayCount, endDate, dayThemes },
    );
    setSelectedDay(Math.min(deletedDay, dayCount));
    if (items.some((item) => item.id === selectedItemId && item.day === deletedDay)) {
      setSelectedItemId(null);
    }
    showToast(t('toast.dayDeleted', { day: deletedDay }));
  };

  const handleToggleComplete = (id: string) => {
    setTrip((current) => ({
      ...current,
      items: current.items.map((item) =>
        item.id === id ? { ...item, completed: !item.completed } : item,
      ),
    }));
    showAutoSaved();
  };

  const handleDuplicateItem = (source: ItineraryItem) => {
    const copy: ItineraryItem = {
      ...source,
      id: generateId(),
      completed: false,
      flightMeta: source.flightMeta ? { ...source.flightMeta } : undefined,
      hotelMeta: source.hotelMeta ? { ...source.hotelMeta } : undefined,
    };
    const index = items.findIndex((item) => item.id === source.id);
    const next = [...items];
    next.splice(index === -1 ? next.length : index + 1, 0, copy);
    commitItems(next);
    selectItem(copy);
    showToast(t('timeline.duplicatedToast'));
  };

  const handleSortDayByTime = (day: DayNumber) => {
    const dayStops = items.filter((item) => item.day === day);
    const sortedDay = [...dayStops].sort((a, b) => {
      if (!a.time && !b.time) return 0;
      if (!a.time) return 1;
      if (!b.time) return -1;
      return a.time.localeCompare(b.time);
    });
    const others = items.filter((item) => item.day !== day);
    const before = others.filter((item) => item.day < day);
    const after = others.filter((item) => item.day > day);
    commitItems([...before, ...sortedDay, ...after]);
    showToast(t('timeline.sortedToast', { day }));
  };

  const handleAddChecklistBatch = (entries: { text: string; category: ChecklistCategory }[]) => {
    const existing = new Set(trip.checklist.map((item) => item.text.trim().toLowerCase()));
    const fresh = entries.filter((entry) => !existing.has(entry.text.trim().toLowerCase()));
    if (fresh.length === 0) {
      showToast(t('checklist.presetAlreadyAllToast'), 'info');
      return;
    }
    updateChecklist((checklist) => [
      ...checklist,
      ...fresh.map((entry) => ({
        id: generateId('check'),
        text: entry.text,
        category: entry.category,
        checked: false,
      })),
    ]);
    showToast(t('checklist.presetAddedToast', { count: fresh.length }));
  };

  // ---------------------------------------------------------------------------
  // Picking a spot on the map
  // ---------------------------------------------------------------------------

  const startPicking = (draft: ItemDraft) =>
    setEditor((current) => current && { ...current, draft, picking: true, picked: null });

  const handlePickLocation = (coords: Vec3, region: RegionId) =>
    setEditor((current) => current && { ...current, picking: false, picked: { coords, region } });

  /** Back to the form with everything typed so far. */
  const cancelPicking = () => setEditor((current) => current && { ...current, picking: false });

  useEffect(() => {
    if (!pickMode) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Otherwise the same key press would also close the reopened form.
      event.preventDefault();
      setEditor((current) => current && { ...current, picking: false });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pickMode]);

  // ---------------------------------------------------------------------------
  // Trip details, checklist and backup
  // ---------------------------------------------------------------------------

  const handleUpdateTripMeta: ItineraryPanelProps['onUpdateTripMeta'] = (patch) => {
    const next = { ...trip, ...patch };
    if (next.startDate !== trip.startDate || next.endDate !== trip.endDate) {
      next.dayCount = dayCountForDates(next);
      if (selectedDay !== 'all' && selectedDay > next.dayCount) setSelectedDay('all');
    }
    setTrip(() => next);
    showAutoSaved();
  };

  const handleUpdateTravelers = (travelers: number) => {
    setTrip((current) => ({ ...current, travelers }));
    showAutoSaved();
  };

  const updateChecklist = (update: (checklist: ChecklistItem[]) => ChecklistItem[]) => {
    setTrip((current) => ({ ...current, checklist: update(current.checklist) }));
    showAutoSaved();
  };

  /** Resets the view for a trip that takes the place of the one on display. */
  const showFromStart = (nextTrip: TripData, view = getTripView(nextTrip.items)) => {
    setSelectedDay('all');
    stopTour();
    focusPreset(view);
    setEditor(null);
    // The detailed map fits the new stops themselves rather than the region they are in.
    setFitDayNonce((nonce) => nonce + 1);
  };

  /** Puts a trip in the place of the one on display. */
  const replaceTrip = (nextTrip: TripData, view: CameraFocusPreset) => {
    setTrip(() => nextTrip);
    showFromStart(nextTrip, view);
  };

  const applyImport = useLatestCallback((text: string) => {
    try {
      replaceTrip(parseImportedTrip(text, locale), 'all');
      showToast(t('toast.imported'));
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('toast.importFailed'), 'error');
    }
  });

  const handleImportJson = (file: File) => {
    file.text().then(applyImport, () => showToast(t('toast.fileUnreadable'), 'error'));
  };

  const handleApplyTemplate = (id: TripTemplateId) => {
    const nextTrip = createTripFromTemplate(id, locale);
    replaceTrip(nextTrip, TEMPLATE_VIEWS[id]);
    setActiveTab('timeline');
    setTemplatesOpen(false);
    showToast(t('toast.templateApplied', { name: nextTrip.title }));
  };

  const openPrint = () => {
    setIsTourPlaying(false);
    setPrintOpen(true);
  };

  // ---------------------------------------------------------------------------
  // Library
  // ---------------------------------------------------------------------------

  const openLibrary = () => {
    setIsTourPlaying(false);
    setLibraryOpen(true);
  };

  const leavePreview = () => {
    setPreviewTrip(null);
    setIncomingTrip(null);
    clearShareLocation();
  };

  const handleSelectTrip = (entryId: string) => {
    const entry = library.entries.find(({ id }) => id === entryId);
    if (!entry || (!isPreviewingShared && entry === activeEntry)) return;
    leavePreview();
    setLibrary((current) => ({ ...current, activeId: entryId }));
    showFromStart(entry.trip);
    showToast(t('library.switchedToast', { title: entry.trip.title }));
  };

  /** Adds a trip next to the saved ones and opens it. */
  const handleCreateTrip = (templateId: TripTemplateId) => {
    const nextTrip = createTripFromTemplate(templateId, locale);
    leavePreview();
    setLibrary((current) => addTripToLibrary(current, nextTrip));
    showFromStart(nextTrip, TEMPLATE_VIEWS[templateId]);
    setActiveTab('timeline');
    showToast(t('library.createdToast', { title: nextTrip.title }));
  };

  const handleDuplicateTrip = (entryId: string) => {
    setLibrary((current) => duplicateTripInLibrary(current, entryId, t('library.copySuffix')));
    showToast(t('library.duplicatedToast'));
  };

  const handleDeleteTrip = (entryId: string) => {
    const next = deleteTripFromLibrary(library, entryId, locale);
    setLibrary(next);
    if (!isPreviewingShared && next.activeId !== library.activeId) {
      showFromStart(getActiveTripEntry(next).trip);
    }
    showToast(t('library.deletedToast'));
  };

  // ---------------------------------------------------------------------------
  // Sharing by URL
  // ---------------------------------------------------------------------------

  const openShare = () => {
    setIsTourPlaying(false);
    setShareModalOpen(true);
  };

  const showSharedTrip = (sharedTrip: TripData) => {
    showFromStart(sharedTrip);
    setActiveTab('timeline');
    setTemplatesOpen(false);
    setShareModalOpen(false);
    setLibraryOpen(false);
    setPrintOpen(false);
    setIncomingTrip(null);
  };

  /** Adds the shared trip next to the saved ones and opens it. */
  const saveSharedTrip = (sharedTrip: TripData) => {
    leavePreview();
    setLibrary((current) =>
      // The empty trip of a first visit is not worth keeping.
      current.entries.length === 1 && isUntouched(current.entries[0].trip, locale)
        ? updateActiveTripInLibrary(current, sharedTrip)
        : addTripToLibrary(current, sharedTrip),
    );
    showToast(t('share.loadedToast', { title: sharedTrip.title }));
  };

  /** Opens a trip from a link. The link stays in the address bar until the user has decided. */
  const receiveSharedTrip = useLatestCallback((received: TripData) => {
    const sharedTrip = localizeTrip(received, locale);
    if (library.entries.some((entry) => entry.trip.items.length > 0)) {
      setIsTourPlaying(false);
      setIncomingTrip(sharedTrip);
    } else {
      showSharedTrip(sharedTrip);
      saveSharedTrip(sharedTrip);
    }
  });

  const reportShareFailure = useLatestCallback((error: unknown) => {
    console.warn('Could not open the share link.', error);
    if (error instanceof ShareLinkError) {
      clearShareLocation();
      showToast(error.message, 'error');
    } else {
      // The server was out of reach. The link stays, so reloading the page tries again.
      showToast(LOAD_FAILED[locale], 'error');
    }
  });

  const shareRequestRef = useRef<AbortController | null>(null);

  /** Reads the address bar. */
  const openShareLink = useLatestCallback(() => {
    shareRequestRef.current?.abort();
    const shortId = getShortShareIdFromLocation();
    if (shortId) {
      const controller = new AbortController();
      const { signal } = controller;
      shareRequestRef.current = controller;
      fetchTripFromShortId(shortId, locale, signal).then(
        (received) => {
          if (!signal.aborted) receiveSharedTrip(received);
        },
        (error: unknown) => {
          if (!signal.aborted) reportShareFailure(error);
        },
      );
      return;
    }

    if (!hasShareHash()) return;
    let decoded: TripData | null = null;
    try {
      decoded = decodeTripFromHash(window.location.hash, locale);
    } catch (error) {
      console.warn('Could not open the share link.', error);
    }
    if (!decoded) {
      clearShareLocation();
      showToast(t('share.invalidLink'), 'error');
      return;
    }
    receiveSharedTrip(decoded);
  });

  useEffect(() => {
    openShareLink();
    window.addEventListener('hashchange', openShareLink);
    window.addEventListener('popstate', openShareLink);
    return () => {
      window.removeEventListener('hashchange', openShareLink);
      window.removeEventListener('popstate', openShareLink);
      shareRequestRef.current?.abort();
    };
  }, [openShareLink]);

  const returnToOwnTrip = () => {
    leavePreview();
    if (isPreviewingShared) showFromStart(activeEntry.trip);
  };

  const panelHandlers = {
    onSelectDay: useLatestCallback(handleSelectDay),
    onSelectItem: useLatestCallback(selectItem),
    onInspectInDetailMap: useLatestCallback(handleInspectInDetailMap),
    onAddDay: useLatestCallback(handleAddDay),
    onDeleteDay: useLatestCallback(handleDeleteDay),
    onAddItem: useLatestCallback(handleAddItem),
    onEditItem: useLatestCallback((item: ItineraryItem) => openEditor('edit', item)),
    onDuplicateItem: useLatestCallback(handleDuplicateItem),
    onDeleteItem: useLatestCallback(handleDeleteItem),
    onMoveItem: useLatestCallback(handleMoveItem),
    onMoveItemToDay: useLatestCallback(handleMoveItemToDay),
    onReorderItem: useLatestCallback(handleReorderItem),
    onSortDayByTime: useLatestCallback(handleSortDayByTime),
    onToggleComplete: useLatestCallback(handleToggleComplete),
    onUpdateTripMeta: useLatestCallback(handleUpdateTripMeta),
    onUpdateTravelers: useLatestCallback(handleUpdateTravelers),
    onToggleChecklist: useLatestCallback((id: string) =>
      updateChecklist((checklist) =>
        checklist.map((entry) => (entry.id === id ? { ...entry, checked: !entry.checked } : entry)),
      ),
    ),
    onAddChecklist: useLatestCallback((text: string, category: ChecklistCategory) =>
      updateChecklist((checklist) => [
        ...checklist,
        { id: generateId('check'), text, category, checked: false },
      ]),
    ),
    onAddChecklistBatch: useLatestCallback(handleAddChecklistBatch),
    onDeleteChecklist: useLatestCallback((id: string) =>
      updateChecklist((checklist) => checklist.filter((entry) => entry.id !== id)),
    ),
    onExportJson: useLatestCallback(() => {
      exportTripToJson(trip);
      showToast(t('toast.exported'));
    }),
    onImportJson: useLatestCallback(handleImportJson),
    onSelectTemplate: useLatestCallback(handleApplyTemplate),
    onOpenShare: useLatestCallback(openShare),
    onOpenLibrary: useLatestCallback(openLibrary),
    onOpenPrint: useLatestCallback(openPrint),
    onOpenHub: useLatestCallback(() => {
      setIsTourPlaying(false);
      setHubOpen(true);
    }),
    onOpenTaxiCard: useLatestCallback((item: ItineraryItem) => setTaxiCardItem(item)),
    onUndo: handleUndo,
    onRedo: handleRedo,
    onNotify: useLatestCallback((message: string, tone?: ToastTone) => showToast(message, tone)),
    onClosePanel: useLatestCallback(() => togglePanel(false)),
  } satisfies Partial<ItineraryPanelProps>;

  // ---------------------------------------------------------------------------
  // Layout
  // ---------------------------------------------------------------------------

  /** The part of the map beside the panel. Overlays size themselves to it, not the window. */
  const mapArea = `pointer-events-none fixed right-0 @container transition-[left] duration-300 ease-out ${
    panelVisible ? 'left-0 md:left-[416px]' : 'left-0'
  }`;
  /** On narrow screens the panel covers the map, so the map's controls step aside. */
  const besidePanel = panelVisible ? 'max-md:hidden' : '';

  const previewBanner = isPreviewingShared && !pickMode && (
    <PreviewBanner
      title={trip.title}
      onSave={() => saveSharedTrip(trip)}
      onReturn={returnToOwnTrip}
    />
  );
  const reportLoadFailure = () => showToast(LOAD_FAILED[locale], 'error');

  /** On narrow screens the banner sits above the panel, as there is no map beside it. */
  const isBannerInPanel = panelVisible && !canDockPanel;

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* The panel is hidden while a spot is being picked. */}
      {!pickMode && (
        <a href="#itinerary-panel" onClick={skipToPanel} className={SKIP_LINK}>
          {t('a11y.skipToPlan')}
        </a>
      )}
      <a href="#main-map" onClick={skipToMap} className={SKIP_LINK}>
        {t('a11y.skipToMap')}
      </a>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {t(mapMode === '3d' ? 'view.mode3d' : 'view.modeDetail')}
        {activePass && ` · ${activePass.name[locale]}`}
      </div>

      <main
        id="main-map"
        tabIndex={-1}
        aria-label={t(mapMode === '3d' ? 'app.mapLabel' : 'view.modeDetail')}
        className="fixed inset-0 outline-none"
      >
        {/* Hidden rather than unmounted, so switching back is instant and keeps the camera. */}
        <div ref={sceneRef} className={mapMode === '3d' ? 'h-full w-full' : 'hidden'}>
          <KyushuScene
            locale={locale}
            items={items}
            selectedDay={selectedDay}
            selectedItemId={selectedItemId}
            timeOfDay={timeOfDay}
            showLabels={showLabels}
            roadLayers={roadLayers}
            activePass={activePass}
            weatherMode={weatherMode}
            manualWeather={manualWeather}
            weatherSnapshot={weatherSnapshot}
            weatherHourIndex={weatherHourIndex}
            showWeatherBadges={showWeatherBadges}
            pickMode={pickMode}
            focusPreset={focus.preset}
            focusCoords={focus.coords}
            focusNonce={focus.nonce}
            focusBounds={focusBounds}
            isTourActive={isTourActive}
            isTourPlaying={isTourPlaying}
            tourProgress={tourProgress}
            followCamera={followCamera}
            insetLeft={panelVisible && canDockPanel ? PANEL_INSET : 0}
            onSelectItem={selectItemById}
            onPickLocation={handlePickLocation}
            onUserCameraInteract={handleUserCameraInteract}
          />
        </div>
        {mapMode === 'detail' && (
          <LazyView
            onError={() => {
              setMapMode('3d');
              reportLoadFailure();
            }}
          >
            <DetailedStreetMap
              items={items}
              selectedDay={selectedDay}
              selectedItemId={selectedItemId}
              locale={locale}
              pickMode={pickMode}
              insetLeft={panelVisible && canDockPanel ? PANEL_INSET : 0}
              focusPreset={focus.preset}
              focusItemNonce={focusItemNonce}
              fitDayNonce={fitDayNonce}
              isTourActive={isTourActive}
              tourProgress={tourProgress}
              tripStartDate={trip.startDate}
              weatherMode={weatherMode}
              manualWeather={manualWeather}
              weatherSnapshot={weatherSnapshot}
              weatherHourIndex={weatherHourIndex}
              activePass={activePass}
              dismissPopupNonce={dismissPopupNonce}
              onSelectItem={selectItemById}
              onEditItem={panelHandlers.onEditItem}
              onPickLocation={handlePickLocation}
              onOpenStopPopup={() => {
                setWeatherPanelOpen(false);
                setPassPanelOpen(false);
              }}
            />
          </LazyView>
        )}
      </main>

      {/* Hidden rather than unmounted, so its scroll position and open forms survive. */}
      <div
        className={`fixed top-0 left-0 z-30 m-3 flex h-[calc(100dvh-24px)] w-[400px] max-w-[calc(100vw-24px)] flex-col gap-2 transition-[translate,visibility] duration-300 ease-out ${
          panelVisible ? '' : 'invisible -translate-x-[calc(100%+2rem)]'
        }`}
      >
        {isBannerInPanel && previewBanner}
        <div className="min-h-0 flex-1">
          <MemoItineraryPanel
            // Half-finished edits must not carry over into another trip.
            key={isPreviewingShared ? 'preview' : activeEntry.id}
            {...panelHandlers}
            trip={trip}
            tripCount={library.entries.length}
            selectedDay={selectedDay}
            selectedItemId={selectedItemId}
            mapMode={mapMode}
            weatherMode={weatherMode}
            manualWeather={manualWeather}
            weatherSnapshot={weatherSnapshot}
            weatherHourIndex={weatherHourIndex}
            activePass={activePass}
            healthIssueCount={healthIssueCount}
            canUndo={canUndo}
            canRedo={canRedo}
            activeTab={activeTab}
            onTabChange={setActiveTab}
          />
        </div>
      </div>

      {!pickMode && (
        <div className={`${mapArea} ${besidePanel} inset-y-0 z-20`}>
          {mapMode === '3d' && (
            <MapLegend
              roadLayers={roadLayers}
              onToggleLayer={handleToggleRoadLayer}
              isOverlayOpen={weatherPanelOpen || passPanelOpen}
            />
          )}
          {isTourActive ? (
            <TourControls
              items={items}
              dayThemes={trip.dayThemes}
              tripStartDate={trip.startDate}
              weatherMode={weatherMode}
              manualWeather={manualWeather}
              weatherSnapshot={weatherSnapshot}
              weatherHourIndex={weatherHourIndex}
              isPlaying={isTourPlaying}
              tourProgress={tourProgress}
              speed={tourSpeed}
              followCamera={followCamera}
              onTogglePlay={toggleTour}
              onStepPrev={stepPrev}
              onStepNext={stepNext}
              onScrub={scrubTour}
              onChangeSpeed={setTourSpeed}
              onToggleFollowCamera={() => (followCamera ? setFollowCamera(false) : enableFollow())}
              onStopTour={stopTour}
            />
          ) : (
            <StepNavigator
              visibleItems={visibleItems}
              allItems={items}
              selectedItemId={selectedItemId}
              mapMode={mapMode}
              selectedDay={selectedDay}
              tripStartDate={trip.startDate}
              weatherMode={weatherMode}
              manualWeather={manualWeather}
              weatherSnapshot={weatherSnapshot}
              weatherHourIndex={weatherHourIndex}
              onSelectItem={selectItem}
              onToggleMapMode={() => changeMapMode(mapMode === '3d' ? 'detail' : '3d')}
              onFitCurrentView={handleFitCurrentView}
            />
          )}
        </div>
      )}

      <div className={`${mapArea} inset-y-0 z-40`}>
        {/* The space at the bottom belongs to the tour or step controls, and on a narrow 3D map also
            to the collapsed legend above them. */}
        <div
          className={`flex h-full flex-col items-center gap-2 px-3 pt-3 ${
            isTourActive ? 'pb-64' : mapMode === '3d' ? 'pb-52 @min-[58rem]:pb-40' : 'pb-40'
          }`}
        >
          <div className={`w-full ${besidePanel}`}>
            <SceneToolbar
              mapMode={mapMode}
              activePreset={focus.preset}
              timeOfDay={timeOfDay}
              showLabels={showLabels}
              weatherMode={weatherMode}
              weatherPanelOpen={weatherPanelOpen}
              weatherIcon={weatherIcon}
              activePass={activePass}
              passPanelOpen={passPanelOpen}
              isTourActive={isTourActive}
              isTourPlaying={isTourPlaying}
              isPanelOpen={panelOpen}
              isPicking={pickMode}
              tripCount={library.entries.length}
              onChangeMapMode={changeMapMode}
              onFocusPreset={handleFocusPreset}
              onChangeTimeOfDay={setTimeOfDay}
              onToggleLabels={() => setShowLabels(!showLabels)}
              onToggleWeatherPanel={toggleWeatherPanel}
              onTogglePassPanel={togglePassPanel}
              onToggleTour={toggleTour}
              onOpenPanel={() => togglePanel(true)}
              onOpenTemplates={() => {
                setIsTourPlaying(false);
                setTemplatesOpen(true);
              }}
              onOpenLibrary={openLibrary}
              onOpenShare={openShare}
            />
          </div>

          {!isBannerInPanel && previewBanner}

          {pickMode && (
            <div
              role="status"
              className="animate-drop-in pointer-events-auto flex max-w-full items-center gap-3 rounded-2xl bg-rose-600 py-2 pr-2 pl-4 text-white shadow-2xl"
            >
              <p className="text-sm font-bold break-keep sm:text-base">
                {t(mapMode === 'detail' ? 'detailMap.pickBanner' : 'pick.banner')}
              </p>
              <button
                type="button"
                onClick={cancelPicking}
                className="min-h-10 shrink-0 rounded-xl bg-white px-4 text-sm font-bold text-rose-700 transition-colors hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {t('pick.cancel')}
              </button>
            </div>
          )}

          <div className="relative min-h-0 w-full flex-1">
            {/* Leaves the buttons on the right edge of the detailed map free. */}
            <div
              className={`absolute inset-y-0 left-0 ${besidePanel} ${
                mapMode === 'detail' ? 'right-19' : 'right-0'
              }`}
            >
              <WeatherBar
                isOpen={weatherPanelOpen && !pickMode}
                weatherMode={weatherMode}
                manualWeather={manualWeather}
                weatherSnapshot={weatherSnapshot}
                weatherHourIndex={weatherHourIndex}
                isLoading={isWeatherLoading}
                errorMessage={hasWeatherFailed ? t('weather.error') : null}
                isPlayingHours={isPlayingWeatherHours}
                showWeatherBadges={showWeatherBadges}
                focusedZoneId={focusedWeatherZone}
                onClose={() => setWeatherPanelOpen(false)}
                onChangeMode={changeWeatherMode}
                onChangeManualWeather={setManualWeather}
                onChangeHourIndex={(hourIndex) => {
                  setIsPlayingWeatherHours(false);
                  setWeatherHourIndex(hourIndex);
                }}
                onTogglePlayHours={() => setIsPlayingWeatherHours(!isPlayingWeatherHours)}
                onToggleShowBadges={() => setShowWeatherBadges(!showWeatherBadges)}
                onRefresh={() => loadWeather(true)}
                onSelectZone={handleSelectWeatherZone}
              />
              <PassGuidePanel
                isOpen={passPanelOpen && !pickMode}
                trip={trip}
                activePass={activePass}
                onSelectPass={handleSelectPass}
                onClose={() => setPassPanelOpen(false)}
              />
            </div>
            {/* Positioned, so that messages show above the weather where both do not fit. */}
            <div className="relative">
              <ToastStack toasts={toasts} onDismiss={dismissToast} />
            </div>
          </div>
        </div>
      </div>

      <ItemModal
        isOpen={editor !== null && !editor.picking}
        mode={editor?.mode ?? 'add'}
        initialMode={editor?.kind}
        initialItem={editor?.draft ?? null}
        pickedCoords={editor?.picked ?? null}
        dayCount={trip.dayCount}
        dayThemes={trip.dayThemes}
        onClose={() => setEditor(null)}
        onSave={handleSaveItem}
        onSaveMultiple={handleSaveMultiple}
        onRequestMapPick={startPicking}
      />

      {templatesOpen && (
        <TemplateDialog onApply={handleApplyTemplate} onClose={() => setTemplatesOpen(false)} />
      )}

      <TripHubModal
        isOpen={hubOpen}
        trip={trip}
        onClose={() => setHubOpen(false)}
        onSortDayByTime={handleSortDayByTime}
        onEditItem={(item) => openEditor('edit', item)}
        onSelectItem={selectItem}
        onAddHotel={() => handleAddItem(undefined, 'hotel')}
        onOpenTaxiCard={(item) => {
          setHubOpen(false);
          setTaxiCardItem(item);
        }}
        onCopied={() => showToast(t('hub.copied'))}
      />

      <TaxiCardDialog item={taxiCardItem} onClose={() => setTaxiCardItem(null)} />

      {shareModalOpen && (
        <LazyView
          onError={() => {
            setShareModalOpen(false);
            reportLoadFailure();
          }}
        >
          <ShareModal
            isOpen
            trip={trip}
            onClose={() => setShareModalOpen(false)}
            onCopied={() => showToast(t('share.copied'))}
            onImportJson={panelHandlers.onImportJson}
            onOpenPrint={openPrint}
          />
        </LazyView>
      )}

      {libraryOpen && (
        <LazyView
          onError={() => {
            setLibraryOpen(false);
            reportLoadFailure();
          }}
        >
          <TripLibraryModal
            isOpen
            // During a preview none of the saved trips is on display.
            library={isPreviewingShared ? { ...library, activeId: '' } : library}
            onClose={() => setLibraryOpen(false)}
            onSelectTrip={handleSelectTrip}
            onCreateBlankTrip={() => handleCreateTrip('blank')}
            onCreateFromTemplate={handleCreateTrip}
            onDuplicateTrip={handleDuplicateTrip}
            onDeleteTrip={handleDeleteTrip}
          />
        </LazyView>
      )}

      {printOpen && (
        <LazyView
          onError={() => {
            setPrintOpen(false);
            reportLoadFailure();
          }}
        >
          <PrintSummaryModal
            isOpen
            trip={trip}
            weatherSnapshot={weatherMode === 'live' ? weatherSnapshot : null}
            weatherHourIndex={weatherHourIndex}
            onClose={() => setPrintOpen(false)}
          />
        </LazyView>
      )}

      {incomingTrip && (
        <LazyView
          onError={() => {
            // The link stays in the address bar, so reloading the page tries again.
            setIncomingTrip(null);
            reportLoadFailure();
          }}
        >
          <IncomingShareModal
            sharedTrip={incomingTrip}
            existingCount={activeEntry.trip.items.length}
            onSaveToBrowser={() => {
              showSharedTrip(incomingTrip);
              saveSharedTrip(incomingTrip);
            }}
            onPreviewOnly={() => {
              setPreviewTrip(incomingTrip);
              showSharedTrip(incomingTrip);
            }}
            onKeepMine={returnToOwnTrip}
          />
        </LazyView>
      )}
    </div>
  );
}

/**
 * Holds a part of the app that is still being downloaded. When that fails, for example because a new
 * version was published in the meantime, only this part goes missing instead of the whole app.
 */
class LazyView extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : <Suspense fallback={null}>{this.props.children}</Suspense>;
  }
}

function PreviewBanner({
  title,
  onSave,
  onReturn,
}: {
  title: string;
  onSave: () => void;
  onReturn: () => void;
}) {
  const { t } = useLocale();
  const buttonClass =
    'min-h-10 rounded-xl px-3.5 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
  return (
    <div
      role="status"
      className="animate-drop-in pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-2xl bg-sky-800 px-3 py-2 text-white shadow-2xl"
    >
      <p className="min-w-0 text-sm font-bold break-keep">
        <span aria-hidden>🔗</span> {t('share.previewBanner', { title })}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={onSave}
          className={`${buttonClass} bg-white text-sky-900 hover:bg-sky-50`}
        >
          {t('share.saveToBrowser')}
        </button>
        <button
          type="button"
          onClick={onReturn}
          className={`${buttonClass} bg-white/15 text-white hover:bg-white/25`}
        >
          {t('share.returnToMine')}
        </button>
      </div>
    </div>
  );
}
