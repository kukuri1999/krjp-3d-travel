import { useEffect, useRef, useState } from 'react';
import type { DragEvent, FormEvent, ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  CarTaxiFront,
  Check,
  CopyPlus,
  GripVertical,
  MapPin,
  PanelLeftClose,
  Pencil,
  Plus,
  Printer,
  Redo2,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  CATEGORY_META,
  getDayColor,
  REGION_META,
  TRANSPORT_META,
} from '../../data/presets';
import { getStopPassCoverage } from '../../data/transitPasses';
import type { TransitPass } from '../../data/transitPasses';
import { localizedLabel, useLocale } from '../../i18n/LocaleContext';
import type { TranslateFn } from '../../i18n/LocaleContext';
import type {
  CategoryType,
  DayNumber,
  FlightMeta,
  HotelMeta,
  ItineraryItem,
  Locale,
  TripData,
  TripTemplateId,
} from '../../types/trip';
import {
  buildGoogleMapsDayUrl,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsPlaceUrl,
} from '../../utils/geo';
import {
  formatJPY,
  formatKRW,
  MAX_TRIP_DAYS,
  sortItemsByDayAndOrder,
  toJPY,
  toKRW,
} from '../../utils/storage';
import { computeHaversineKm, formatDistance, getItemLatLng } from '../../utils/streetRouting';
import {
  buildManualWeatherPoint,
  getWeatherForStop,
  WEATHER_META,
} from '../../utils/weather';
import type {
  RegionalWeatherSnapshot,
  WeatherCondition,
  WeatherMode,
} from '../../utils/weather';
import { ContextualBookingBar } from './AffiliateLinks';
import { BudgetPanel, TemplateList } from './BudgetPanel';
import type { BudgetPanelProps } from './BudgetPanel';
import type { ItemKind } from './ItemModal';
import { WeatherAttribution } from './WeatherBar';

type PanelTab = 'timeline' | 'budget' | 'checklist';
type TripMeta = Pick<
  TripData,
  'title' | 'subtitle' | 'startDate' | 'endDate' | 'exchangeRate' | 'dayThemes'
>;

export interface ItineraryPanelProps
  extends Pick<
    BudgetPanelProps,
    | 'onToggleChecklist'
    | 'onAddChecklist'
    | 'onAddChecklistBatch'
    | 'onDeleteChecklist'
    | 'onExportJson'
    | 'onImportJson'
    | 'onOpenShare'
  > {
  trip: TripData;
  /** Number of trips in the library. */
  tripCount: number;
  selectedDay: DayNumber | 'all';
  selectedItemId: string | null;
  mapMode: '3d' | 'detail';
  /** Adds the weather to every stop unless it is off. */
  weatherMode?: WeatherMode;
  manualWeather?: WeatherCondition;
  weatherSnapshot?: RegionalWeatherSnapshot | null;
  /** The hour shown for stops that the forecast does not reach. */
  weatherHourIndex?: number;
  /** Active IC card or rail pass to show per-stop coverage chips. */
  activePass?: TransitPass | null;
  /** Number of errors/warnings detected by the trip health inspector. */
  healthIssueCount?: number;
  canUndo?: boolean;
  canRedo?: boolean;
  activeTab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  onSelectDay: (day: DayNumber | 'all') => void;
  onAddDay: () => void;
  onDeleteDay: (day: DayNumber) => void;
  onSelectItem: (item: ItineraryItem) => void;
  /** Opens the detailed street map on a day, or on one stop of it. */
  onInspectInDetailMap: (day: DayNumber | 'all', item?: ItineraryItem) => void;
  onAddItem: (defaultDay?: DayNumber, kind?: ItemKind) => void;
  onEditItem: (item: ItineraryItem) => void;
  onDuplicateItem?: (item: ItineraryItem) => void;
  onDeleteItem: (id: string) => void;
  onMoveItem: (id: string, direction: 'up' | 'down') => void;
  onMoveItemToDay: (id: string, day: DayNumber) => void;
  /** `targetIndexInDay` is the position among the other stops of the target day. */
  onReorderItem: (draggedId: string, targetDay: DayNumber, targetIndexInDay: number) => void;
  onSortDayByTime?: (day: DayNumber) => void;
  onToggleComplete: (id: string) => void;
  onUpdateTripMeta: (patch: Partial<TripMeta>) => void;
  onUpdateTravelers: (travelers: number) => void;
  onOpenLibrary: () => void;
  onOpenPrint: () => void;
  onOpenHub?: () => void;
  onOpenTaxiCard?: (item: ItineraryItem) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'error') => void;
  /** Replaces the trip with a template. */
  onSelectTemplate: (templateId: TripTemplateId) => void;
  onClosePanel?: () => void;
}

const TABS = [
  { key: 'timeline', label: 'tab.timeline' },
  { key: 'budget', label: 'tab.budget' },
  { key: 'checklist', label: 'tab.checklist' },
] as const satisfies { key: PanelTab; label: string }[];

const ADD_DAY: Record<Locale, string> = { ko: '+ 일차', en: '+ Day', ja: '+ 日' };
const EMPTY_TITLE: Record<Locale, string> = {
  ko: '아직 등록된 일정이 없습니다',
  en: 'No stops planned yet',
  ja: 'まだ予定がありません',
};
const MOVE_TO_DAY: Record<Locale, string> = {
  ko: '다른 일차로 이동',
  en: 'Move to another day',
  ja: '別の日へ移動',
};

const NOT_AT_STOP_TIME: Record<Locale, string> = {
  ko: '일정 시각의 예보가 아직 없어 선택한 시각의 날씨를 표시',
  en: 'Stop time is outside the 48h window—showing the selected forecast hour',
  ja: '予定時刻の予報がまだないため、選択中の時刻の天気を表示',
};

const NEARBY_DETAIL: Record<Locale, string> = {
  ko: '주변 상세 지도',
  en: 'Nearby street map',
  ja: '周辺の詳細地図',
};

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
const ICON_BUTTON_BASE = `grid size-9 shrink-0 place-items-center rounded-xl text-slate-500 transition-colors disabled:pointer-events-none disabled:opacity-30 ${FOCUS_RING}`;
const ICON_BUTTON = `${ICON_BUTTON_BASE} hover:bg-slate-200/70 hover:text-slate-900`;

const MAP_LINK = `shrink-0 rounded-md px-1.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors hover:bg-sky-50 hover:text-sky-700 ${FOCUS_RING}`;

const DETAIL_BUTTON = `flex h-8 shrink-0 items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 text-xs font-bold whitespace-nowrap text-sky-800 transition-colors hover:border-sky-400 hover:bg-sky-100 ${FOCUS_RING}`;

const DROP_ZONE = 'bg-sky-100 ring-2 ring-sky-500';

/** Where a dragged card would land. */
interface DropTarget {
  day: DayNumber;
  /** Position among the other stops of that day. */
  index: number;
  /** The element that shows the target. */
  marker: string;
}

const ROUTE_LINK = `flex h-8 shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-bold whitespace-nowrap text-emerald-900 transition-colors hover:border-emerald-400 hover:bg-emerald-100 ${FOCUS_RING}`;

/** e.g. "KE787 · ICN → NRT · T2", or an empty string without any details. */
export function formatFlight(meta: FlightMeta): string {
  const { airline, flightNumber, departureCode, arrivalCode, terminal } = meta;
  const route = [departureCode, arrivalCode].filter(Boolean).join(' → ');
  return [flightNumber || airline, route, terminal].filter(Boolean).join(' · ');
}

/** e.g. "2박 · 체크인 15:00", or an empty string without any details. */
export function formatHotel(meta: HotelMeta, t: TranslateFn): string {
  const { nights, checkIn, checkOut, confirmationCode } = meta;
  return [
    nights && t('item.nights', { nights }),
    checkIn && t('item.checkIn', { time: checkIn }),
    checkOut && t('item.checkOut', { time: checkOut }),
    confirmationCode && t('item.confirmationCode', { code: confirmationCode }),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ItineraryPanel(props: ItineraryPanelProps) {
  const { t } = useLocale();
  const { trip, activeTab, onTabChange, onUpdateTripMeta, onOpenShare } = props;

  return (
    <aside
      id="itinerary-panel"
      tabIndex={-1}
      aria-label={t('panel.label')}
      className="flex h-full w-full flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/88 text-slate-700 shadow-2xl outline-none backdrop-blur-xl"
    >
      <PanelHeader {...props} />

      <div
        role="group"
        aria-label={t('panel.tabs')}
        className="mx-4 mb-3 grid grid-cols-[1.1fr_1.3fr_0.8fr] gap-1 rounded-2xl bg-slate-200/60 p-1"
      >
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={activeTab === key}
            onClick={() => onTabChange(key)}
            className={`min-h-10 rounded-xl px-1 text-[13px] font-semibold whitespace-nowrap transition-colors ${FOCUS_RING} ${
              activeTab === key
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
            }`}
          >
            {t(label)}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1">
        {activeTab === 'timeline' ? (
          <Timeline {...props} />
        ) : (
          <BudgetPanel
            key={activeTab}
            mode={activeTab}
            trip={trip}
            onUpdateExchangeRate={(exchangeRate) => onUpdateTripMeta({ exchangeRate })}
            onUpdateTravelers={props.onUpdateTravelers}
            onNotify={props.onNotify}
            onOpenPrint={props.onOpenPrint}
            onToggleChecklist={props.onToggleChecklist}
            onAddChecklist={props.onAddChecklist}
            onAddChecklistBatch={props.onAddChecklistBatch}
            onDeleteChecklist={props.onDeleteChecklist}
            onExportJson={props.onExportJson}
            onImportJson={props.onImportJson}
            onApplyTemplate={props.onSelectTemplate}
            onOpenShare={onOpenShare}
          />
        )}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function PanelHeader({
  trip,
  tripCount,
  healthIssueCount = 0,
  canUndo = false,
  canRedo = false,
  onUpdateTripMeta,
  onOpenLibrary,
  onOpenPrint,
  onOpenShare,
  onOpenHub,
  onUndo,
  onRedo,
  onClosePanel,
}: Pick<
  ItineraryPanelProps,
  | 'trip'
  | 'tripCount'
  | 'healthIssueCount'
  | 'canUndo'
  | 'canRedo'
  | 'onUpdateTripMeta'
  | 'onOpenLibrary'
  | 'onOpenPrint'
  | 'onOpenShare'
  | 'onOpenHub'
  | 'onUndo'
  | 'onRedo'
  | 'onClosePanel'
>) {
  const { t } = useLocale();
  const [editing, setEditing] = useState(false);
  const { dayCount } = trip;

  const formatDate = (date: string) => date.replaceAll('-', '.') || t('trip.dateUndecided');

  if (editing) {
    return (
      <TripMetaForm
        trip={trip}
        onCancel={() => setEditing(false)}
        onSave={(patch) => {
          onUpdateTripMeta(patch);
          setEditing(false);
        }}
      />
    );
  }

  return (
    <header className="px-4 pt-3 pb-3">
      <div className="-mr-1.5 mb-1.5 flex items-center gap-0.5">
        <button
          type="button"
          onClick={onOpenLibrary}
          title={t('library.title')}
          aria-haspopup="dialog"
          className={`mr-auto flex h-9 min-w-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-sm font-bold whitespace-nowrap text-emerald-900 tabular-nums transition-colors hover:border-emerald-400 hover:bg-emerald-100 ${FOCUS_RING}`}
        >
          <span aria-hidden>📚</span> {t('library.button')} ({tripCount})
        </button>
        {onUndo && (
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label={t('timeline.undo')}
            title={t('timeline.undo')}
            className={ICON_BUTTON}
          >
            <Undo2 className="size-4" aria-hidden />
          </button>
        )}
        {onRedo && (
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label={t('timeline.redo')}
            title={t('timeline.redo')}
            className={ICON_BUTTON}
          >
            <Redo2 className="size-4" aria-hidden />
          </button>
        )}
        {onOpenHub && (
          <button
            type="button"
            onClick={onOpenHub}
            aria-label={t('hub.button')}
            title={t('hub.title')}
            aria-haspopup="dialog"
            className={`relative ${ICON_BUTTON}`}
          >
            <ShieldCheck
              className={`size-4 ${healthIssueCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`}
              aria-hidden
            />
            {healthIssueCount > 0 && (
              <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-amber-500 px-1 text-[10px] leading-4 font-extrabold text-white tabular-nums">
                {healthIssueCount}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenPrint}
          aria-label={t('print.button')}
          title={t('print.button')}
          aria-haspopup="dialog"
          className={ICON_BUTTON}
        >
          <Printer className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={onOpenShare}
          aria-label={t('share.title')}
          title={t('toolbar.share')}
          aria-haspopup="dialog"
          className={ICON_BUTTON}
        >
          <Share2 className="size-4" aria-hidden />
        </button>
        {onClosePanel && (
          <button
            type="button"
            onClick={onClosePanel}
            aria-label={t('toolbar.closePanel')}
            title={t('panel.collapse')}
            className={ICON_BUTTON}
          >
            <PanelLeftClose className="size-5" aria-hidden />
          </button>
        )}
      </div>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg leading-snug font-extrabold tracking-tight break-keep text-slate-900">
            {trip.title}
          </h1>
          {trip.subtitle && (
            <p className="mt-0.5 text-sm break-keep text-slate-600">{trip.subtitle}</p>
          )}
          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-700 tabular-nums">
            <CalendarDays className="size-4 shrink-0 text-rose-600" aria-hidden />
            {formatDate(trip.startDate)} ~ {formatDate(trip.endDate)}
            <span className="rounded-md bg-rose-50 px-1.5 py-0.5 text-xs font-bold text-rose-700">
              {dayCount === 1
                ? t('trip.dayTrip')
                : t('trip.duration', { nights: dayCount - 1, days: dayCount })}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={t('trip.edit')}
          title={t('trip.edit')}
          className={`-mr-1.5 ${ICON_BUTTON}`}
        >
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>
    </header>
  );
}

function TripMetaForm({
  trip,
  onSave,
  onCancel,
}: {
  trip: TripData;
  onSave: (patch: Partial<TripMeta>) => void;
  onCancel: () => void;
}) {
  const { t } = useLocale();
  const [title, setTitle] = useState(trip.title);
  const [subtitle, setSubtitle] = useState(trip.subtitle);
  const [startDate, setStartDate] = useState(trip.startDate);
  const [endDate, setEndDate] = useState(trip.endDate);

  const datesReversed = startDate !== '' && endDate !== '' && endDate < startDate;
  const canSave = title.trim() !== '' && !datesReversed;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    onSave({ title: title.trim(), subtitle: subtitle.trim(), startDate, endDate });
  };

  const inputClass = `h-10 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 ${FOCUS_RING}`;

  return (
    <form
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) onCancel();
      }}
      className="space-y-2 px-4 pt-4 pb-3"
    >
      <input
        autoFocus
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        aria-label={t('trip.title')}
        placeholder={t('trip.title')}
        className={`${inputClass} font-bold`}
      />
      <input
        value={subtitle}
        onChange={(event) => setSubtitle(event.target.value)}
        aria-label={t('trip.subtitle')}
        placeholder={t('trip.subtitlePlaceholder')}
        className={inputClass}
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 text-xs font-semibold text-slate-600">
          {t('trip.startDate')}
          <input
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            className={`${inputClass} mt-1`}
          />
        </label>
        <label className="min-w-0 text-xs font-semibold text-slate-600">
          {t('trip.endDate')}
          <input
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            className={`${inputClass} mt-1`}
          />
        </label>
      </div>
      {!canSave && (
        <p role="alert" className="text-xs font-medium text-rose-700">
          {t(datesReversed ? 'trip.datesReversed' : 'trip.titleRequired')}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className={`min-h-10 rounded-xl px-4 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-200/70 ${FOCUS_RING}`}
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={!canSave}
          className={`min-h-10 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-500 ${FOCUS_RING}`}
        >
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

function Timeline(props: ItineraryPanelProps) {
  const {
    trip,
    selectedDay,
    selectedItemId,
    onSelectDay,
    onInspectInDetailMap,
    onAddDay,
    onAddItem,
    onReorderItem,
    onSelectTemplate,
  } = props;
  const { locale, t } = useLocale();
  const tabsRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryType | 'all'>('all');

  const days = Array.from({ length: trip.dayCount }, (_, index) => index + 1);
  const showAll = selectedDay === 'all';
  const isTripEmpty = trip.items.length === 0;
  const allItems = sortItemsByDayAndOrder(trip.items);
  const dayScopedItems = allItems.filter((item) => showAll || item.day === selectedDay);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isFiltered = normalizedQuery !== '' || categoryFilter !== 'all';
  const visibleItems = dayScopedItems.filter((item) => {
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
    if (!normalizedQuery) return true;
    const hay = `${item.title} ${item.locationName} ${item.memo} ${item.routeSummary ?? ''}`.toLowerCase();
    return hay.includes(normalizedQuery);
  });
  const subtotal = visibleItems.reduce(
    (sum, item) => sum + toKRW(item.cost, item.currency, trip.exchangeRate),
    0,
  );
  const atDayLimit = trip.dayCount >= MAX_TRIP_DAYS;

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const dragged = allItems.find(({ id }) => id === draggedId);

  /** The stops a dragged card can be placed between. */
  const getOtherStops = (day: DayNumber) =>
    allItems.filter((item) => item.day === day && item.id !== draggedId);

  const endDrag = () => {
    setDraggedId(null);
    setDropTarget(null);
  };

  /** Lets an element take cards. Files, links and spots where nothing would change are ignored. */
  const getDropProps = (getTarget: (event: DragEvent) => DropTarget) => {
    const readTarget = (event: DragEvent): DropTarget | null => {
      if (!dragged) return null;
      const target = getTarget(event);
      const isSameSpot =
        target.day === dragged.day &&
        target.index === allItems.filter(({ day }) => day === dragged.day).indexOf(dragged);
      return isSameSpot ? null : target;
    };
    return {
      onDragOver: (event: DragEvent) => {
        const target = readTarget(event);
        // Fires all the time, so the list only renders again when the target changes.
        if (target?.marker !== dropTarget?.marker) setDropTarget(target);
        if (!target) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
      },
      onDrop: (event: DragEvent) => {
        const target = readTarget(event);
        // The moved card may be mounted anew, and then its own end event never arrives.
        endDrag();
        if (!target || !dragged) return;
        event.preventDefault();
        onReorderItem(dragged.id, target.day, target.index);
      },
    };
  };

  /** Drops onto a card land before or after it, depending on the half that is pointed at. */
  const getCardTarget = (event: DragEvent, item: ItineraryItem): DropTarget => {
    const card = event.currentTarget.querySelector('[data-item-id]') ?? event.currentTarget;
    const { top, height } = card.getBoundingClientRect();
    const isAfter = event.clientY > top + height / 2;
    const others = getOtherStops(item.day);
    // Over its own card, the dragged stop stays where it is.
    const ownIndex = allItems.filter(({ day }) => day === item.day).indexOf(item);
    const index = item.id === draggedId ? ownIndex : others.indexOf(item) + (isAfter ? 1 : 0);
    return { day: item.day, index, marker: `${isAfter ? 'after' : 'before'}-${item.id}` };
  };

  // Keeps the selected tab in view on long trips.
  useEffect(() => {
    const tabs = tabsRef.current;
    const tab = tabs?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!tabs || !tab) return;
    const offset = tab.getBoundingClientRect().left - tabs.getBoundingClientRect().left;
    tabs.scrollLeft += offset - (tabs.clientWidth - tab.offsetWidth) / 2;
  }, [selectedDay, trip.dayCount]);

  // Scrolls only the list. scrollIntoView could also shift the page behind a collapsed panel.
  useEffect(() => {
    const list = listRef.current;
    if (!list || selectedItemId === null) return;
    const card = list.querySelector(`[data-item-id="${CSS.escape(selectedItemId)}"]`);
    if (!card) return;

    const listRect = list.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.scrollTo({
      top:
        list.scrollTop + cardRect.top - listRect.top - (listRect.height - cardRect.height) / 2,
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [selectedItemId, selectedDay]);

  return (
    <div className="flex h-full flex-col">
      <div className="px-4">
        <div className="-mx-1 flex items-center gap-1">
          <div
            ref={tabsRef}
            role="group"
            aria-label={t('day.select')}
            className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto px-1 py-1 [scrollbar-width:none]"
          >
            {(['all', ...days] as const).map((day) => {
              const active = selectedDay === day;
              const color = day === 'all' ? '#475569' : getDayColor(day);
              const marker = `tab-${day}`;
              return (
                <button
                  key={day}
                  type="button"
                  {...(day !== 'all' &&
                    // Its own day is no target. Other days take the stop at the end.
                    day !== dragged?.day &&
                    getDropProps(() => ({ day, index: getOtherStops(day).length, marker })))}
                  aria-pressed={active}
                  aria-label={day === 'all' ? t('day.allLabel') : getDayName(day, trip, t)}
                  title={day === 'all' ? t('day.allLabel') : getDayName(day, trip, t)}
                  onClick={() => onSelectDay(day)}
                  className={`flex h-12 min-w-fit flex-1 shrink-0 basis-9 flex-col items-center justify-center gap-1 rounded-2xl border px-1 text-xs font-bold whitespace-nowrap transition-colors ${FOCUS_RING} ${
                    active
                      ? 'text-slate-900 shadow-sm'
                      : 'border-transparent text-slate-600 hover:bg-white hover:text-slate-900'
                  } ${dropTarget?.marker === marker ? DROP_ZONE : ''}`}
                  style={active ? { borderColor: color, backgroundColor: `${color}26` } : undefined}
                >
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
                  {day === 'all' ? t('day.all') : t('day.tiny', { day })}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={atDayLimit}
            onClick={onAddDay}
            aria-label={t('day.add')}
            title={atDayLimit ? t('day.addLimit', { max: MAX_TRIP_DAYS }) : t('day.addHint')}
            className={`mr-1 min-h-9 shrink-0 rounded-full border border-dashed border-rose-300 bg-rose-50 px-2.5 text-xs font-bold whitespace-nowrap text-rose-700 transition-colors hover:border-rose-500 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`}
          >
            {ADD_DAY[locale]}
          </button>
        </div>

        {selectedDay !== 'all' ? (
          <DayCaption
            key={selectedDay}
            day={selectedDay}
            trip={trip}
            onUpdateTripMeta={props.onUpdateTripMeta}
            onDeleteDay={props.onDeleteDay}
            onSortDayByTime={props.onSortDayByTime}
            onInspectInDetailMap={onInspectInDetailMap}
          />
        ) : (
          <div className="mt-1 flex h-9 items-center justify-between gap-2">
            <p className="truncate text-sm font-semibold text-slate-800">
              {t('day.allSummary', { days: trip.dayCount })}
            </p>
            {!isTripEmpty && (
              <DetailMapButton
                name={t('day.allLabel')}
                onClick={() => onInspectInDetailMap('all')}
              />
            )}
          </div>
        )}
      </div>

      {/* An empty trip has nothing to sum up, and its card below holds the same buttons. */}
      {!isTripEmpty && (
        <div className="mx-4 mt-1 mb-2 space-y-2 border-t border-slate-200/80 pt-2">
          <p className="flex justify-between gap-2 text-sm text-slate-600 tabular-nums">
            {t('day.itemCount', { count: visibleItems.length })}
            <strong className="text-slate-900">{formatKRW(subtotal)}</strong>
          </p>
          <QuickAddButtons onAdd={(kind) => onAddItem(showAll ? undefined : selectedDay, kind)} />
          {trip.items.length >= 4 && (
            <div className="space-y-1.5 pt-0.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  aria-label={t('timeline.searchPlaceholder')}
                  placeholder={t('timeline.searchPlaceholder')}
                  className={`h-8 w-full rounded-xl border border-slate-200/90 bg-white/90 pr-7 pl-8 text-xs font-medium text-slate-800 placeholder:text-slate-400 ${FOCUS_RING}`}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label={t('timeline.clearFilter')}
                    className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-full text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                )}
              </div>
              <div className="flex gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                {(
                  [
                    { key: 'all', label: t('timeline.filterAll') },
                    { key: 'flight', label: '✈️' },
                    { key: 'hotel', label: '🏨' },
                    { key: 'food', label: '🍜' },
                    { key: 'sightseeing', label: '🏯' },
                    { key: 'onsen', label: '♨️' },
                    { key: 'shopping', label: '🛍️' },
                    { key: 'move', label: '🚆' },
                  ] as const
                ).map(({ key, label }) => {
                  const active = categoryFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      title={key === 'all' ? label : localizedLabel(CATEGORY_META[key], locale)}
                      onClick={() => setCategoryFilter(key)}
                      className={`h-6 shrink-0 rounded-full border px-2 text-[11px] font-bold transition-colors ${FOCUS_RING} ${
                        active
                          ? 'border-slate-800 bg-slate-800 text-white'
                          : 'border-slate-200 bg-white/80 text-slate-600 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <div
        key={selectedDay}
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-5 [scrollbar-color:#cbd5e1_transparent] [scrollbar-width:thin]"
      >
        {isTripEmpty && (
          <EmptyTrip
            onAdd={(kind) => onAddItem(showAll ? 1 : selectedDay, kind)}
            onSelectTemplate={onSelectTemplate}
          />
        )}
        {!isTripEmpty && visibleItems.length === 0 && (
          <EmptyCard
            actions={
              isFiltered ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('all');
                  }}
                  className={`min-h-9 rounded-xl bg-slate-800 px-3.5 text-xs font-bold text-white hover:bg-slate-900 ${FOCUS_RING}`}
                >
                  {t('timeline.clearFilter')}
                </button>
              ) : undefined
            }
          >
            {isFiltered ? t('timeline.noMatches') : t('day.emptyHint')}
          </EmptyCard>
        )}

        {(isTripEmpty ? [] : showAll ? days : [selectedDay]).map((day) => {
          const dayItems = visibleItems.filter((item) => item.day === day);
          const theme = trip.dayThemes?.[day];
          const marker = `day-${day}`;
          const startOfDay = getDropProps(() => ({ day, index: 0, marker }));
          return (
            <section key={day} aria-label={t('day.section', { day })}>
              {showAll && (
                <div
                  {...startOfDay}
                  className={`sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-x-2 rounded-xl px-1 py-1 ${
                    dropTarget?.marker === marker ? DROP_ZONE : 'bg-white'
                  }`}
                >
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: getDayColor(day) }}
                  />
                  <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-slate-800">
                    {t('day.short', { day })}
                    {theme && <span className="font-medium text-slate-600"> · {theme}</span>}
                  </h2>
                  <button
                    type="button"
                    onClick={() => onAddItem(day)}
                    aria-label={t('quickAdd.toDay', { day })}
                    title={t('quickAdd.toDay', { day })}
                    className={ICON_BUTTON}
                  >
                    <Plus className="size-4" aria-hidden />
                  </button>
                  <DayMapLinks
                    day={day}
                    dayItems={dayItems}
                    onInspect={() => onInspectInDetailMap(day)}
                  />
                </div>
              )}

              {showAll && dayItems.length === 0 && (
                <p
                  {...startOfDay}
                  className={`mt-1 mb-3 rounded-2xl border border-dashed border-slate-300 px-4 py-3 text-center text-sm text-slate-500 ${
                    dropTarget?.marker === marker ? DROP_ZONE : ''
                  }`}
                >
                  {t('day.empty')}
                </p>
              )}

              <ol className="pb-2">
                {dayItems.map((item, dayIndex) => {
                  const index = visibleItems.indexOf(item);
                  return (
                    <li key={item.id} {...getDropProps((event) => getCardTarget(event, item))}>
                      {index > 0 && <RouteConnector from={visibleItems[index - 1]} to={item} />}
                      <StopCard
                        {...props}
                        item={item}
                        isDragged={item.id === draggedId}
                        dropEdge={
                          dropTarget?.marker === `before-${item.id}`
                            ? 'before'
                            : dropTarget?.marker === `after-${item.id}`
                              ? 'after'
                              : null
                        }
                        onDragStart={() => setDraggedId(item.id)}
                        onDragEnd={endDrag}
                        // Counts through the whole trip, like the pins on both maps.
                        sequence={allItems.indexOf(item) + 1}
                        isSelected={item.id === selectedItemId}
                        isFirst={dayIndex === 0}
                        isLast={dayIndex === dayItems.length - 1}
                      />
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}

        {props.weatherMode === 'live' && props.weatherSnapshot && visibleItems.length > 0 && (
          <WeatherAttribution className="text-center" />
        )}
      </div>
    </div>
  );
}

function getDayName(day: DayNumber, { dayThemes }: TripData, t: TranslateFn): string {
  return [t('day.short', { day }), dayThemes?.[day]].filter(Boolean).join(' · ');
}

function DetailMapButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useLocale();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${name} · ${t('view.switchToDetail')}`}
      title={t('view.switchToDetail')}
      className={DETAIL_BUTTON}
    >
      <span aria-hidden>🗺️</span> {t('panel.inspectDayDetail')}
    </button>
  );
}

/** Both maps of a day, on a row of their own so that they leave the day's theme readable. */
function DayMapLinks({
  day,
  dayItems,
  onInspect,
}: {
  day: DayNumber;
  dayItems: ItineraryItem[];
  onInspect: () => void;
}) {
  const { locale, t } = useLocale();
  if (dayItems.length === 0) return null;
  const name = t('day.short', { day });
  const routeUrl = dayItems.length >= 2 ? buildGoogleMapsDayUrl(dayItems, locale) : null;
  return (
    <div className="flex w-full gap-1.5 pb-1">
      <DetailMapButton name={name} onClick={onInspect} />
      {routeUrl && (
        <a
          href={routeUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${name} · ${t('panel.dayGoogleMaps')} (Google Maps)`}
          title="Google Maps"
          className={ROUTE_LINK}
        >
          <span aria-hidden>🗺️</span> {t('panel.dayGoogleMaps')} <span aria-hidden>↗</span>
        </a>
      )}
    </div>
  );
}

/** Name of the selected day, with its theme editor and the two-press delete button. */
function DayCaption({
  day,
  trip,
  onUpdateTripMeta,
  onDeleteDay,
  onSortDayByTime,
  onInspectInDetailMap,
}: { day: DayNumber } & Pick<
  ItineraryPanelProps,
  'trip' | 'onUpdateTripMeta' | 'onDeleteDay' | 'onSortDayByTime' | 'onInspectInDetailMap'
>) {
  const { t } = useLocale();
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const dayItems = sortItemsByDayAndOrder(trip.items).filter((item) => item.day === day);
  const dayItemCount = dayItems.length;

  if (draft !== null) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onUpdateTripMeta({ dayThemes: { ...trip.dayThemes, [day]: draft.trim() } });
          setDraft(null);
        }}
        className="mt-1 flex h-9 items-center gap-1"
      >
        <input
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) setDraft(null);
          }}
          aria-label={t('day.theme')}
          placeholder={t('day.themePlaceholder')}
          className={`h-9 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 ${FOCUS_RING}`}
        />
        <button
          type="submit"
          aria-label={t('common.save')}
          title={t('common.save')}
          className={ICON_BUTTON}
        >
          <Check className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => setDraft(null)}
          aria-label={t('common.cancel')}
          title={t('common.cancel')}
          className={ICON_BUTTON}
        >
          <X className="size-4" aria-hidden />
        </button>
      </form>
    );
  }

  return (
    <div className="relative mt-1">
      <div className="flex h-9 items-center gap-0.5">
        <p className="truncate text-sm font-semibold text-slate-800">{getDayName(day, trip, t)}</p>
        <button
          type="button"
          onClick={() => setDraft(trip.dayThemes?.[day] ?? '')}
          aria-label={t('day.editTheme')}
          title={t('day.editTheme')}
          className={ICON_BUTTON}
        >
          <Pencil className="size-3.5" aria-hidden />
        </button>
        <span className="flex-1" />
        {onSortDayByTime && dayItemCount >= 2 && (
          <button
            type="button"
            onClick={() => onSortDayByTime(day)}
            aria-label={t('timeline.sortByTime')}
            title={t('timeline.sortByTime')}
            className={ICON_BUTTON}
          >
            <ArrowUpDown className="size-3.5" aria-hidden />
          </button>
        )}
        {trip.dayCount > 1 && (
          // One element for both states, so focus survives the first press and blur cancels.
          <button
            type="button"
            onClick={() => {
              // Disarmed right away: the next day takes over this number, and with it this button.
              setConfirming(!confirming);
              if (confirming) onDeleteDay(day);
            }}
            onBlur={() => setConfirming(false)}
            onMouseLeave={() => setConfirming(false)}
            aria-label={confirming ? undefined : t('day.deleteLabel', { day })}
            title={confirming ? t('item.deleteConfirmHint') : t('day.deleteLabel', { day })}
            className={`flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold whitespace-nowrap transition-colors ${FOCUS_RING} ${
              confirming
                ? 'bg-rose-600 text-white'
                : 'text-slate-500 hover:bg-rose-50 hover:text-rose-700'
            }`}
          >
            <Trash2 className="size-3.5" aria-hidden />
            {confirming && t('item.deleteConfirm')}
          </button>
        )}
      </div>
      <DayMapLinks day={day} dayItems={dayItems} onInspect={() => onInspectInDetailMap(day)} />
      {confirming && (
        // Floats, so that the buttons below do not jump when it comes and goes.
        <p
          role="alert"
          className="pointer-events-none absolute inset-x-0 top-full z-20 mt-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold break-keep text-rose-900 shadow-lg"
        >
          {t('day.deleteConfirm', { day, count: dayItemCount })}
        </p>
      )}
    </div>
  );
}

const QUICK_ADD = [
  { kind: 'general', label: 'quickAdd.item', style: 'bg-rose-600 text-white hover:bg-rose-700' },
  { kind: 'flight', label: 'quickAdd.flight', style: 'bg-sky-100 text-sky-900 hover:bg-sky-200' },
  {
    kind: 'hotel',
    label: 'quickAdd.hotel',
    style: 'bg-indigo-100 text-indigo-900 hover:bg-indigo-200',
  },
] as const;

function QuickAddButtons({ onAdd }: { onAdd: (kind: ItemKind) => void }) {
  const { t } = useLocale();
  return (
    <div role="group" aria-label={t('quickAdd.label')} className="grid w-full grid-cols-3 gap-1.5">
      {QUICK_ADD.map(({ kind, label, style }) => (
        <button
          key={kind}
          type="button"
          onClick={() => onAdd(kind)}
          className={`min-h-10 rounded-xl px-1 text-sm font-bold whitespace-nowrap shadow-sm transition-colors ${style} ${FOCUS_RING}`}
        >
          {t(label)}
        </button>
      ))}
    </div>
  );
}

function EmptyCard({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mt-1 mb-4 flex flex-col items-center gap-3 rounded-3xl border border-dashed border-slate-300 bg-linear-to-br from-sky-50 to-rose-50 px-4 py-6 text-center">
      <span aria-hidden className="text-4xl">
        🧭
      </span>
      <p className="text-sm font-semibold break-keep text-slate-700">{children}</p>
      {actions}
    </div>
  );
}

/** What a new trip starts from: a first stop, or the template of a region. */
function EmptyTrip({
  onAdd,
  onSelectTemplate,
}: { onAdd: (kind: ItemKind) => void } & Pick<ItineraryPanelProps, 'onSelectTemplate'>) {
  const { locale, t } = useLocale();
  return (
    <>
      <EmptyCard actions={<QuickAddButtons onAdd={onAdd} />}>{EMPTY_TITLE[locale]}</EmptyCard>
      <h2 className="mb-3 text-sm font-bold break-keep text-slate-900">
        {t('empty.templatesTitle')}
      </h2>
      <TemplateList startFresh onApply={onSelectTemplate} />
    </>
  );
}

function RouteConnector({ from, to }: { from: ItineraryItem; to: ItineraryItem }) {
  const { locale, t } = useLocale();
  const { emoji } = TRANSPORT_META[to.transport];
  const label = localizedLabel(TRANSPORT_META[to.transport], locale);
  const distance = formatDistance(
    computeHaversineKm(getItemLatLng(from), getItemLatLng(to)),
    locale,
  );
  return (
    <div className="ml-6 flex min-h-10 items-center gap-2">
      <span className="self-stretch border-l-2 border-dotted border-slate-300" />
      <span
        title={label}
        className="my-1.5 min-w-0 rounded-xl bg-slate-200/60 px-2.5 py-1 text-xs leading-snug font-medium break-keep text-slate-700"
      >
        <span aria-hidden>{emoji}</span> {to.routeSummary || label}
        <span className="font-bold whitespace-nowrap text-slate-900 tabular-nums"> · {distance}</span>
      </span>
      <a
        href={buildGoogleMapsDirectionsUrl(from, to, to.transport, locale)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => event.stopPropagation()}
        aria-label={t('item.directionsLabel', { from: from.locationName, to: to.locationName })}
        title={t('item.directionsHint')}
        className={`ml-auto text-slate-500 ${MAP_LINK}`}
      >
        {t('item.directions')} <span aria-hidden>↗</span>
      </a>
    </div>
  );
}

type StopWeatherProps = Pick<
  ItineraryPanelProps,
  'trip' | 'weatherMode' | 'manualWeather' | 'weatherSnapshot' | 'weatherHourIndex'
> & { item: ItineraryItem };

/** Weather at a stop. Dashed when it is not for the hour in which the trip gets there. */
function StopWeather({
  trip,
  item,
  weatherMode = 'off',
  manualWeather = 'clear',
  weatherSnapshot = null,
  weatherHourIndex = 0,
}: StopWeatherProps) {
  const { locale, t } = useLocale();
  if (weatherMode === 'off') return null;
  const isManual = weatherMode === 'manual';
  const point = isManual
    ? buildManualWeatherPoint(manualWeather)
    : getWeatherForStop(weatherSnapshot, item, trip.startDate, weatherHourIndex);
  if (!point) return null;

  const hour = item.time.split(':')[0].padStart(2, '0');
  // NaN without a date or time, which equals nothing.
  const plannedMs =
    Date.parse(`${trip.startDate}T${hour}:00:00+09:00`) + (item.day - 1) * 86_400_000;
  const isPlannedHour = !isManual && Date.parse(point.timeIso) === plannedMs;
  const description = [
    isManual && t('weather.modeManual'),
    t(`weather.${point.condition}`),
    `${Math.round(point.tempC)}°C`,
    t('weather.precip', { mm: point.precipMm.toFixed(1) }),
    `${point.localLabel} KST/JST`,
    !isManual && !isPlannedHour && NOT_AT_STOP_TIME[locale],
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <span
      role="img"
      aria-label={description}
      title={description}
      className={`shrink-0 rounded-full border px-1.5 py-0.5 text-xs font-bold whitespace-nowrap tabular-nums ${
        isPlannedHour
          ? 'border-sky-200 bg-sky-50 text-sky-900'
          : 'border-dashed border-slate-300 bg-white text-slate-600'
      }`}
    >
      {WEATHER_META[point.condition].emoji} {Math.round(point.tempC)}°C
    </span>
  );
}

/** Without a Google query the exact GPS spot beats the name, which may be private wording. */
function getPlaceUrl(item: ItineraryItem, locale: Locale): string {
  const { googleQuery, locationName, lat, lng } = item;
  const hasGps = lat !== undefined && lng !== undefined;
  return buildGoogleMapsPlaceUrl(googleQuery || (hasGps ? '' : locationName), lat, lng, locale);
}

interface StopCardProps
  extends Pick<
    ItineraryPanelProps,
    | 'trip'
    | 'mapMode'
    | 'onSelectItem'
    | 'onInspectInDetailMap'
    | 'onEditItem'
    | 'onDuplicateItem'
    | 'onDeleteItem'
    | 'onMoveItem'
    | 'onMoveItemToDay'
    | 'onToggleComplete'
    | 'onOpenTaxiCard'
    | 'weatherMode'
    | 'manualWeather'
    | 'weatherSnapshot'
    | 'weatherHourIndex'
    | 'activePass'
  > {
  item: ItineraryItem;
  sequence: number;
  isSelected: boolean;
  isFirst: boolean;
  isLast: boolean;
  isDragged: boolean;
  /** The side on which a dragged card would be placed. */
  dropEdge: 'before' | 'after' | null;
  onDragStart: () => void;
  onDragEnd: () => void;
}

function StopCard({
  trip,
  mapMode,
  item,
  sequence,
  isSelected,
  isFirst,
  isLast,
  isDragged,
  dropEdge,
  onDragStart,
  onDragEnd,
  onSelectItem,
  onInspectInDetailMap,
  onEditItem,
  onDuplicateItem,
  onDeleteItem,
  onMoveItem,
  onMoveItemToDay,
  onToggleComplete,
  onOpenTaxiCard,
  weatherMode,
  manualWeather,
  weatherSnapshot,
  weatherHourIndex,
  activePass,
}: StopCardProps) {
  const { locale, t } = useLocale();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const color = getDayColor(item.day);
  const category = CATEGORY_META[item.category];
  const region = REGION_META[item.region];
  const flight = item.flightMeta && formatFlight(item.flightMeta);
  const hotel = item.hotelMeta && formatHotel(item.hotelMeta, t);
  const passCoverage = activePass ? getStopPassCoverage(item, activePass) : null;

  // Keyboard users select through the title button, whose click bubbles up to the card.
  return (
    <article
      data-item-id={item.id}
      draggable
      onMouseDown={(event) => {
        // Text inside a draggable element cannot be selected, but addresses are meant to be copied.
        event.currentTarget.draggable = !(event.target as Element).closest('.select-text');
      }}
      onDragStart={(event) => {
        // Links can be dragged as well, for example to the tab bar.
        if (event.target !== event.currentTarget) return;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', item.title);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={() => onSelectItem(item)}
      className={`group relative cursor-pointer rounded-2xl border p-3 transition-[background-color,border-color,box-shadow,opacity] ${
        isDragged ? 'opacity-50' : ''
      } ${
        isSelected
          ? 'bg-white shadow-lg'
          : 'border-slate-200/80 bg-white/70 hover:border-slate-300 hover:bg-white hover:shadow-md'
      }`}
      style={isSelected ? { borderColor: color, boxShadow: `0 0 0 2px ${color}55` } : undefined}
    >
      {dropEdge && (
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-x-0 z-10 h-1 rounded-full bg-sky-500 ring-2 ring-sky-200 ${
            dropEdge === 'before' ? '-top-1' : '-bottom-1'
          }`}
        />
      )}
      <div className="flex items-center gap-2">
        <span
          title={t('panel.dragHint')}
          className="-my-1 -mr-1.5 -ml-2 shrink-0 cursor-grab py-1 text-slate-400 transition-colors group-hover:text-slate-600 active:cursor-grabbing [@media(hover:none)]:hidden"
        >
          <GripVertical className="size-4" aria-hidden />
        </span>
        <span
          className="rounded-lg px-1.5 py-0.5 text-xs font-extrabold text-slate-950 tabular-nums"
          style={{ backgroundColor: color }}
        >
          #{sequence}
        </span>
        <span className="text-sm font-bold text-slate-800 tabular-nums">
          {item.time || t('item.timeUndecided')}
        </span>
        <span
          className="rounded-full px-2 py-0.5 text-xs font-semibold"
          style={{
            backgroundColor: `${category.color}1f`,
            color: `color-mix(in srgb, ${category.color} 50%, #0f172a)`,
          }}
        >
          {localizedLabel(category, locale)}
        </span>
        <StopWeather
          trip={trip}
          item={item}
          weatherMode={weatherMode}
          manualWeather={manualWeather}
          weatherSnapshot={weatherSnapshot}
          weatherHourIndex={weatherHourIndex}
        />
        <button
          type="button"
          aria-pressed={item.completed === true}
          aria-label={t('item.doneLabel', { title: item.title })}
          title={t(item.completed ? 'item.markUndone' : 'item.markDone')}
          onClick={(event) => {
            event.stopPropagation();
            onToggleComplete(item.id);
          }}
          className={`-my-1 -mr-1 ml-auto grid size-9 shrink-0 place-items-center rounded-full ${FOCUS_RING}`}
        >
          <span
            className={`grid size-6 place-items-center rounded-full border-2 transition-colors ${
              item.completed
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-slate-300 bg-white text-transparent hover:border-emerald-500 hover:text-emerald-500'
            }`}
          >
            <Check className="size-3.5" strokeWidth={3} aria-hidden />
          </span>
        </button>
      </div>

      <button
        type="button"
        aria-pressed={isSelected}
        className={`mt-1.5 block w-full cursor-pointer rounded text-left text-base leading-snug font-bold break-keep ${FOCUS_RING} ${
          item.completed ? 'text-slate-500 line-through' : 'text-slate-900'
        }`}
      >
        {item.title}
      </button>

      <div className="mt-1 flex items-center gap-1 text-sm text-slate-600">
        <MapPin className="size-3.5 shrink-0" style={{ color: region.color }} aria-hidden />
        <span className="min-w-0 truncate">{item.locationName}</span>
        <span className="ml-1 shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
          <span aria-hidden>{region.badge}</span> {localizedLabel(region, locale)}
        </span>
        <a
          href={getPlaceUrl(item, locale)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => event.stopPropagation()}
          aria-label={t('item.mapLabel', { place: item.locationName })}
          title={t('item.mapHint')}
          className={`-mr-1 ml-auto ${MAP_LINK} ${isSelected ? 'text-sky-700' : 'text-slate-500'}`}
        >
          {t('item.map')} <span aria-hidden>↗</span>
        </a>
      </div>

      {flight && (
        <p className="mt-2 w-fit max-w-full rounded-xl border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold break-words text-sky-900 tabular-nums">
          <span aria-hidden>✈️</span> {flight}
          {(item.flightMeta?.airline || item.flightMeta?.departureTime) && (
            <span className="block font-medium text-sky-800">
              {[
                item.flightMeta.flightNumber && item.flightMeta.airline,
                item.flightMeta.departureTime &&
                  t('item.departs', { time: item.flightMeta.departureTime }),
                item.time && t('item.arrives', { time: item.time }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </p>
      )}
      {hotel && (
        <p className="mt-2 w-fit max-w-full rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold break-words text-indigo-900 tabular-nums">
          <span aria-hidden>🏨</span> {hotel}
        </p>
      )}
      {activePass && passCoverage && (
        <p
          className={`mt-1.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
            passCoverage.status === 'home'
              ? 'text-white'
              : passCoverage.status === 'interoperable'
                ? 'border-sky-300 bg-sky-50 text-sky-900'
                : 'border-slate-200 bg-slate-100 text-slate-500'
          }`}
          style={
            passCoverage.status === 'home'
              ? { backgroundColor: activePass.color, borderColor: activePass.color }
              : undefined
          }
        >
          <span aria-hidden>{activePass.emoji}</span>
          <span>
            {t(
              passCoverage.status === 'home'
                ? 'pass.stopBadgeHome'
                : passCoverage.status === 'interoperable'
                  ? 'pass.stopBadgeInterop'
                  : 'pass.stopBadgeOutside',
              { name: activePass.shortName[locale] },
            )}
          </span>
        </p>
      )}
      {isSelected && item.hotelMeta?.address && (
        <p className="mt-1.5 px-0.5 text-xs leading-relaxed break-words text-slate-600 select-text">
          {item.hotelMeta.address}
        </p>
      )}

      {item.memo && (
        <div className="mt-2 rounded-xl bg-amber-50/80 px-2.5 py-1.5">
          <p
            className={`text-sm leading-relaxed break-words text-slate-700 ${
              isSelected ? 'whitespace-pre-line' : 'line-clamp-2'
            }`}
          >
            {item.memo}
          </p>
        </div>
      )}

      {isSelected && (mapMode === '3d' || onOpenTaxiCard) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {mapMode === '3d' && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onInspectInDetailMap(item.day, item);
              }}
              className={DETAIL_BUTTON}
            >
              <span aria-hidden>🗺️</span> {NEARBY_DETAIL[locale]}
            </button>
          )}
          {onOpenTaxiCard && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onOpenTaxiCard(item);
              }}
              className={`flex h-8 shrink-0 items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 text-xs font-extrabold whitespace-nowrap text-slate-900 transition-colors hover:bg-amber-200 ${FOCUS_RING}`}
            >
              <CarTaxiFront className="size-3.5" aria-hidden />
              {t('taxi.button')}
            </button>
          )}
        </div>
      )}
      {isSelected && (
        <ContextualBookingBar
          item={item}
          tripStartDate={trip.startDate}
          travelers={trip.travelers}
          className="mt-2"
        />
      )}

      <div className="mt-1.5 -mb-1 flex min-h-9 items-center justify-between gap-2">
        <div className="min-w-0 leading-tight tabular-nums">
          {item.cost > 0 ? (
            <>
              <p className="text-sm font-bold text-slate-900">
                {item.currency === 'JPY' ? formatJPY(item.cost) : formatKRW(item.cost)}
              </p>
              <p className="text-xs text-slate-500">
                {t('item.approx', {
                  amount:
                    item.currency === 'JPY'
                      ? formatKRW(toKRW(item.cost, 'JPY', trip.exchangeRate))
                      : formatJPY(toJPY(item.cost, 'KRW', trip.exchangeRate)),
                })}
              </p>
            </>
          ) : (
            <p className="text-xs text-slate-500">{t('item.free')}</p>
          )}
        </div>

        <div
          onClick={(event) => event.stopPropagation()}
          className={`-mr-1.5 flex shrink-0 transition-opacity ${
            isSelected
              ? ''
              : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
          }`}
        >
          {trip.dayCount > 1 && (
            <select
              value={item.day}
              onChange={(event) => onMoveItemToDay(item.id, Number(event.target.value))}
              aria-label={`${item.title} · ${MOVE_TO_DAY[locale]}`}
              title={MOVE_TO_DAY[locale]}
              className={`my-1 mr-0.5 h-7 cursor-pointer rounded-lg border border-slate-200 bg-white px-1 text-xs font-bold text-slate-700 hover:border-slate-400 ${FOCUS_RING}`}
            >
              {Array.from({ length: trip.dayCount }, (_, index) => (
                <option key={index} value={index + 1}>
                  {t('day.tiny', { day: index + 1 })}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={isFirst}
            onClick={() => onMoveItem(item.id, 'up')}
            aria-label={t('item.moveUpLabel', { title: item.title })}
            title={t('item.moveUp')}
            className={ICON_BUTTON}
          >
            <ArrowUp className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            disabled={isLast}
            onClick={() => onMoveItem(item.id, 'down')}
            aria-label={t('item.moveDownLabel', { title: item.title })}
            title={t('item.moveDown')}
            className={ICON_BUTTON}
          >
            <ArrowDown className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => onEditItem(item)}
            aria-label={t('item.editLabel', { title: item.title })}
            title={t('common.edit')}
            className={ICON_BUTTON}
          >
            <Pencil className="size-4" aria-hidden />
          </button>
          {onDuplicateItem && (
            <button
              type="button"
              onClick={() => onDuplicateItem(item)}
              aria-label={`${item.title} · ${t('timeline.duplicateItem')}`}
              title={t('timeline.duplicateItem')}
              className={ICON_BUTTON}
            >
              <CopyPlus className="size-4" aria-hidden />
            </button>
          )}
          {/* One element for both states, so focus survives the first press and blur cancels. */}
          <button
            type="button"
            onClick={() => (confirmingDelete ? onDeleteItem(item.id) : setConfirmingDelete(true))}
            onBlur={() => setConfirmingDelete(false)}
            onMouseLeave={() => setConfirmingDelete(false)}
            aria-label={t(confirmingDelete ? 'item.deleteConfirmLabel' : 'item.deleteLabel', {
              title: item.title,
            })}
            title={t(confirmingDelete ? 'item.deleteConfirmHint' : 'common.delete')}
            className={
              confirmingDelete
                ? `h-9 shrink-0 rounded-xl bg-rose-600 px-2.5 text-xs font-bold text-white ${FOCUS_RING}`
                : `${ICON_BUTTON_BASE} hover:bg-rose-50 hover:text-rose-600`
            }
          >
            {confirmingDelete ? t('item.deleteConfirm') : <Trash2 className="size-4" aria-hidden />}
          </button>
        </div>
      </div>
    </article>
  );
}
