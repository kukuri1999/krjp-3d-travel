import { memo, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { _roots, addAfterEffect } from '@react-three/fiber';
import { DetailedStreetMap } from './components/map/DetailedStreetMap';
import { KyushuScene } from './components/scene/KyushuScene';
import { TemplateDialog } from './components/ui/BudgetPanel';
import { departureTitle, ItemModal } from './components/ui/ItemModal';
import type { ItemDraft, ItemKind, NewItem } from './components/ui/ItemModal';
import { ItineraryPanel } from './components/ui/ItineraryPanel';
import type { ItineraryPanelProps } from './components/ui/ItineraryPanel';
import { SceneToolbar } from './components/ui/SceneToolbar';
import { IncomingShareModal, ShareModal } from './components/ui/ShareModal';
import { StepNavigator } from './components/ui/StepNavigator';
import { ToastStack } from './components/ui/ToastStack';
import { TourControls } from './components/ui/TourControls';
import { createTripFromTemplate, TEMPLATE_PLACES, TRIP_TEMPLATES } from './data/defaultTrip';
import { AIRPORT_PRESETS, PRESET_LOCATIONS } from './data/presets';
import { useLatestCallback } from './hooks/useLatestCallback';
import { useMediaQuery } from './hooks/useMediaQuery';
import { useToasts } from './hooks/useToasts';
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
  TripTemplateId,
} from './types/trip';
import { clearShareHash, decodeTripFromHash, hasShareHash } from './utils/shareUrl';
import {
  exportTripToJson,
  generateId,
  loadTrip,
  MAX_TRIP_DAYS,
  parseImportedTrip,
  saveTrip,
  sortItemsByDayAndOrder,
} from './utils/storage';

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
/** Absorbs rounding error, so 2.9999 counts as stop 3. */
const STOP_EPSILON = 1e-3;
/** While playing, "previous" this soon after a stop skips to the one before it. */
const STEP_BACK_GRACE = 0.3;

/** Space the docked panel takes from the map: its width plus margins. */
const PANEL_INSET = 416;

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

const SHOW_LABELS_KEY = 'krjp-3d-show-labels';

/** Memoized because the tour re-renders the app on every frame. */
const MemoItineraryPanel = memo(ItineraryPanel);

function readShowLabels(): boolean {
  try {
    return localStorage.getItem(SHOW_LABELS_KEY) !== 'false';
  } catch {
    return true;
  }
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

function stopIndexAt(progress: number): number {
  return Math.floor(progress + STOP_EPSILON);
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

const builtInTranslations = new Map<Locale, Map<string, string>>();

/** Translations into `locale` from the other language, worked out on first use. */
function getBuiltInTranslations(locale: Locale): Map<string, string> {
  let translations = builtInTranslations.get(locale);
  if (!translations) {
    const target = getBuiltInTexts(locale);
    const source = getBuiltInTexts(locale === 'ko' ? 'ja' : 'ko');
    translations = new Map(source.map((text, index) => [text, target[index]]));
    builtInTranslations.set(locale, translations);
  }
  return translations;
}

/** Kept apart from the other texts, because a stop's title may match the name of its place. */
function localizePlaceName(name: string, locale: Locale): string {
  const place = [...PRESET_LOCATIONS, ...TEMPLATE_PLACES].find(
    (candidate) => candidate.name === name || candidate.nameJa === name,
  );
  return place ? localizedName(place, locale) : name;
}

/** Generated hotel titles contain the name of the hotel, so they are recognised by their pattern. */
function localizeHotelTitle({ title, locationName }: ItineraryItem, locale: Locale): string | null {
  const source = translate(locale === 'ko' ? 'ja' : 'ko', 'hotel.itemTitle', { hotel: locationName });
  if (title !== source) return null;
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

export default function App() {
  const { locale, t } = useLocale();
  const [trip, setTrip] = useState<TripData>(() => loadTrip(readSavedLocale()));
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
  const sceneRef = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [showLabels, setShowLabels] = useState(readShowLabels);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  /** A trip from a share link that is waiting for the user to decide what to do with it. */
  const [incomingTrip, setIncomingTrip] = useState<TripData | null>(null);
  /** The user's own trip, put aside while `trip` holds a shared one that is not saved. */
  const [ownTrip, setOwnTrip] = useState<TripData | null>(null);
  const isPreviewingShared = ownTrip !== null;

  const [isTourActive, setIsTourActive] = useState(false);
  const [isTourPlaying, setIsTourPlaying] = useState(false);
  const [tourProgress, setTourProgress] = useState(0);
  const [tourSpeed, setTourSpeed] = useState(1);
  const [followCamera, setFollowCamera] = useState(true);
  /** Mirrors `tourProgress`, so frames that land before a re-render still add up. */
  const progressRef = useRef(0);

  const { toasts, showToast, dismissToast } = useToasts();

  const { items } = trip;
  const getStopsOf = (day: DayNumber | 'all') =>
    day === 'all' ? items : items.filter((item) => item.day === day);
  const visibleItems = getStopsOf(selectedDay);
  const lastStop = Math.max(0, items.length - 1);
  const pickMode = editor?.picking ?? false;
  const panelVisible = panelOpen && !pickMode;
  /** Below this width the panel covers the map instead of sitting beside it. */
  const canDockPanel = useMediaQuery('(min-width: 48rem)');

  const reportSaveFailure = useLatestCallback(() => showToast(t('toast.saveFailed'), 'error'));

  useEffect(() => {
    if (isPreviewingShared) return;
    if (!saveTrip(trip)) reportSaveFailure();
  }, [trip, isPreviewingShared, reportSaveFailure]);

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_LABELS_KEY, String(showLabels));
    } catch (error) {
      console.warn('Could not save the map label setting.', error);
    }
  }, [showLabels]);

  const applyLocale = useLatestCallback((nextLocale: Locale) => {
    setTrip((current) => localizeTrip(current, nextLocale));
    // Messages on screen are still in the previous language.
    toasts.forEach(({ id }) => dismissToast(id));
  });

  useEffect(() => applyLocale(locale), [locale, applyLocale]);

  const showAutoSaved = () => {
    if (!isPreviewingShared) showToast(t('app.autoSaved'));
  };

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
  };

  const focusCoords = (coords: Vec3) => {
    setFocusBounds(null);
    setFocus(({ nonce }) => ({ preset: null, coords, nonce: nonce + 1 }));
  };

  /** Expects the item to be selected, as the detailed map goes to the selected stop. */
  const focusItem = (item: ItineraryItem) => {
    focusCoords(item.coords);
    setFocusItemNonce((nonce) => nonce + 1);
  };

  /** Fits all stops of a day, or of the whole trip, into view. */
  const fitDay = (day: DayNumber | 'all') => {
    setFitDayNonce((nonce) => nonce + 1);
    const stops = getStopsOf(day);
    if (stops.length === 1) {
      focusCoords(stops[0].coords);
    } else if (stops.length > 1) {
      // Clears an earlier target, which would otherwise compete with the bounds.
      setFocus((current) => ({ ...current, preset: null, coords: null }));
      boundsNonceRef.current += 1;
      setFocusBounds({ coords: stops.map(({ coords }) => coords), nonce: boundsNonceRef.current });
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

  const togglePanel = (open: boolean) => {
    setPanelOpen(open);
    // Refit the overview to the space that is left, unless the camera has moved elsewhere.
    if (focus.preset === 'all') focusPreset('all');
  };

  const enableFollow = () => {
    setFollowCamera(true);
    const stop = items[Math.round(progressRef.current)];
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
    if (stop) setSelectedItemId(stop.id);
  };

  const advanceTour = useLatestCallback((seconds: number) => {
    const previous = progressRef.current;
    const next = Math.min(lastStop, previous + seconds * tourSpeed * TOUR_RATE);
    setProgress(next);
    if (stopIndexAt(next) !== stopIndexAt(previous)) selectStop(stopIndexAt(next));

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
    selectStop(stopIndexAt(progressRef.current));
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
    selectStop(stopIndexAt(target));
  };

  const stepTour = (index: number) => {
    seekTour(index);
    const stop = items[index];
    if (stop) focusItem(stop);
  };

  const stepPrev = () => {
    const grace = isTourPlaying ? STEP_BACK_GRACE : STOP_EPSILON;
    stepTour(Math.max(0, Math.ceil(progressRef.current - grace) - 1));
  };

  const stepNext = () => stepTour(Math.min(lastStop, stopIndexAt(progressRef.current) + 1));

  const scrubTour = (progress: number) => {
    const previousStop = stopIndexAt(progressRef.current);
    seekTour(progress);
    const index = stopIndexAt(progress);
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

  /** Stores a changed list and keeps the tour at the stop it had reached. */
  const commitItems = (nextItems: ItineraryItem[], patch: Partial<TripData> = {}) => {
    setTrip((current) => {
      // An overnight flight may land on the day after the last one.
      const dayCount = Math.max(current.dayCount, ...nextItems.map(({ day }) => day));
      return { ...withDayCount(current, dayCount), items: nextItems, ...patch };
    });

    const progress = progressRef.current;
    const stopIndex = stopIndexAt(progress);
    const movedTo = nextItems.findIndex((item) => item.id === items[stopIndex]?.id);
    const nextProgress = movedTo === -1 ? stopIndex : movedTo + Math.max(0, progress - stopIndex);
    setProgress(Math.min(nextProgress, Math.max(0, nextItems.length - 1)));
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
    commitItems(items.filter((item) => item.id !== id));
    if (selectedItemId === id) setSelectedItemId(null);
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
    setTrip(next);
    showAutoSaved();
  };

  const updateChecklist = (update: (checklist: ChecklistItem[]) => ChecklistItem[]) => {
    setTrip((current) => ({ ...current, checklist: update(current.checklist) }));
    showAutoSaved();
  };

  const replaceTrip = (nextTrip: TripData) => {
    setTrip(nextTrip);
    setSelectedDay('all');
    stopTour();
    // The detailed map fits the new stops themselves rather than the region they are in.
    setFitDayNonce((nonce) => nonce + 1);
  };

  const applyImport = useLatestCallback((text: string) => {
    try {
      replaceTrip(parseImportedTrip(text, locale));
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
    replaceTrip(nextTrip);
    focusPreset(TEMPLATE_VIEWS[id]);
    setActiveTab('timeline');
    setTemplatesOpen(false);
    showToast(t('toast.templateApplied', { name: nextTrip.title }));
  };

  // ---------------------------------------------------------------------------
  // Sharing by URL
  // ---------------------------------------------------------------------------

  const openShare = () => {
    setIsTourPlaying(false);
    setShareModalOpen(true);
  };

  const showSharedTrip = (sharedTrip: TripData) => {
    replaceTrip(sharedTrip);
    focusPreset(getTripView(sharedTrip.items));
    setActiveTab('timeline');
    setEditor(null);
    setTemplatesOpen(false);
    setShareModalOpen(false);
    setIncomingTrip(null);
  };

  /** From here on the shared trip is the user's own, and gets saved like any other change. */
  const adoptSharedTrip = ({ title }: TripData) => {
    setOwnTrip(null);
    clearShareHash();
    showToast(t('share.loadedToast', { title }));
  };

  /** Reads the address bar. The link stays there until the user has decided. */
  const openShareLink = useLatestCallback(() => {
    if (!hasShareHash()) return;
    let decoded: TripData | null = null;
    try {
      decoded = decodeTripFromHash(window.location.hash, locale);
    } catch (error) {
      console.warn('Could not open the share link.', error);
    }
    if (!decoded) {
      clearShareHash();
      showToast(t('share.invalidLink'), 'error');
      return;
    }

    const sharedTrip = localizeTrip(decoded, locale);
    if ((ownTrip ?? trip).items.length > 0) {
      setIsTourPlaying(false);
      setIncomingTrip(sharedTrip);
    } else {
      showSharedTrip(sharedTrip);
      adoptSharedTrip(sharedTrip);
    }
  });

  useEffect(() => {
    openShareLink();
    window.addEventListener('hashchange', openShareLink);
    return () => window.removeEventListener('hashchange', openShareLink);
  }, [openShareLink]);

  const returnToOwnTrip = () => {
    setIncomingTrip(null);
    clearShareHash();
    if (!ownTrip) return;
    // The language may have changed during the preview.
    replaceTrip(localizeTrip(ownTrip, locale));
    setEditor(null);
    setOwnTrip(null);
  };

  const panelHandlers = {
    onSelectDay: useLatestCallback(handleSelectDay),
    onSelectItem: useLatestCallback(selectItem),
    onInspectInDetailMap: useLatestCallback(handleInspectInDetailMap),
    onAddDay: useLatestCallback(handleAddDay),
    onDeleteDay: useLatestCallback(handleDeleteDay),
    onAddItem: useLatestCallback(handleAddItem),
    onEditItem: useLatestCallback((item: ItineraryItem) => openEditor('edit', item)),
    onDeleteItem: useLatestCallback(handleDeleteItem),
    onMoveItem: useLatestCallback(handleMoveItem),
    onMoveItemToDay: useLatestCallback(handleMoveItemToDay),
    onToggleComplete: useLatestCallback(handleToggleComplete),
    onUpdateTripMeta: useLatestCallback(handleUpdateTripMeta),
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
      onSave={() => adoptSharedTrip(trip)}
      onReturn={returnToOwnTrip}
    />
  );
  /** On narrow screens the banner sits above the panel, as there is no map beside it. */
  const isBannerInPanel = panelVisible && !canDockPanel;

  return (
    <div className="relative h-full w-full overflow-hidden">
      <main
        aria-label={t(mapMode === '3d' ? 'app.mapLabel' : 'view.modeDetail')}
        className="fixed inset-0"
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
            onSelectItem={selectItemById}
            onEditItem={panelHandlers.onEditItem}
            onPickLocation={handlePickLocation}
          />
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
            {...panelHandlers}
            trip={trip}
            selectedDay={selectedDay}
            selectedItemId={selectedItemId}
            mapMode={mapMode}
            activeTab={activeTab}
            onTabChange={setActiveTab}
          />
        </div>
      </div>

      {!pickMode && (
        <div className={`${mapArea} ${besidePanel} inset-y-0 z-20`}>
          {isTourActive ? (
            <TourControls
              items={items}
              dayThemes={trip.dayThemes}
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
              onSelectItem={selectItem}
              onToggleMapMode={() => changeMapMode(mapMode === '3d' ? 'detail' : '3d')}
              onFitCurrentView={handleFitCurrentView}
            />
          )}
        </div>
      )}

      <div className={`${mapArea} top-0 z-40`}>
        <div className="flex flex-col items-center gap-2 p-3">
          <div className={`w-full ${besidePanel}`}>
            <SceneToolbar
              mapMode={mapMode}
              activePreset={focus.preset}
              timeOfDay={timeOfDay}
              showLabels={showLabels}
              isTourActive={isTourActive}
              isTourPlaying={isTourPlaying}
              isPanelOpen={panelOpen}
              isPicking={pickMode}
              onChangeMapMode={changeMapMode}
              onFocusPreset={handleFocusPreset}
              onChangeTimeOfDay={setTimeOfDay}
              onToggleLabels={() => setShowLabels(!showLabels)}
              onToggleTour={toggleTour}
              onOpenPanel={() => togglePanel(true)}
              onOpenTemplates={() => {
                setIsTourPlaying(false);
                setTemplatesOpen(true);
              }}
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

          <ToastStack toasts={toasts} onDismiss={dismissToast} />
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

      <ShareModal
        isOpen={shareModalOpen}
        trip={trip}
        onClose={() => setShareModalOpen(false)}
        onCopied={() => showToast(t('share.copied'))}
      />

      {incomingTrip && (
        <IncomingShareModal
          sharedTrip={incomingTrip}
          existingCount={(ownTrip ?? trip).items.length}
          onSaveToBrowser={() => {
            showSharedTrip(incomingTrip);
            adoptSharedTrip(incomingTrip);
          }}
          onPreviewOnly={() => {
            setOwnTrip(ownTrip ?? trip);
            showSharedTrip(incomingTrip);
          }}
          onKeepMine={returnToOwnTrip}
        />
      )}
    </div>
  );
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
