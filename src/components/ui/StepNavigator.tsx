import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react';
import { getDayColor, TRANSPORT_META } from '../../data/presets';
import { localizedLabel, useLocale } from '../../i18n/LocaleContext';
import type { DayNumber, ItineraryItem, Locale } from '../../types/trip';
import { buildGoogleMapsDirectionsUrl } from '../../utils/geo';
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

export interface StepNavigatorProps {
  /** Stops of the selected day, or of the whole trip. The buttons step through these. */
  visibleItems: ItineraryItem[];
  /** The whole trip. Gives a stop its number, and its neighbours on the days before and after. */
  allItems: ItineraryItem[];
  selectedItemId: string | null;
  mapMode: '3d' | 'detail';
  selectedDay: DayNumber | 'all';
  tripStartDate?: string;
  weatherMode?: WeatherMode;
  manualWeather?: WeatherCondition;
  weatherSnapshot?: RegionalWeatherSnapshot | null;
  weatherHourIndex?: number;
  onSelectItem: (item: ItineraryItem) => void;
  onToggleMapMode: () => void;
  onFitCurrentView: () => void;
}

const FROM: Record<Locale, string> = { ko: '이전', en: 'Prev', ja: '前' };
const TO: Record<Locale, string> = { ko: '다음', en: 'Next', ja: '次' };

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
const STEP_BUTTON = `flex h-11 shrink-0 items-center justify-center gap-1 rounded-2xl px-3 text-sm font-bold whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-35 ${FOCUS_RING}`;
const ACTION = `flex min-h-9 items-center gap-1 rounded-full border px-3 text-xs font-bold whitespace-nowrap transition-colors ${FOCUS_RING}`;
const ACTION_IDLE =
  'border-slate-200 bg-white/80 text-slate-700 hover:border-slate-300 hover:bg-white hover:text-slate-950';

/** Sizes itself to the nearest `@container`, which has to be the visible part of the map. */
export function StepNavigator({
  visibleItems,
  allItems,
  selectedItemId,
  mapMode,
  selectedDay,
  tripStartDate = '',
  weatherMode = 'off',
  manualWeather = 'clear',
  weatherSnapshot = null,
  weatherHourIndex = 0,
  onSelectItem,
  onToggleMapMode,
  onFitCurrentView,
}: StepNavigatorProps) {
  const { locale, t } = useLocale();

  // Without a selection the card introduces the first stop.
  const step = Math.max(
    0,
    visibleItems.findIndex((item) => item.id === selectedItemId),
  );
  const current = visibleItems.at(step);
  if (!current) return null;

  const stepBack = step > 0 ? visibleItems[step - 1] : undefined;
  const stepForward = visibleItems.at(step + 1);

  // The route goes on across days, even where the buttons stop.
  const index = allItems.findIndex((item) => item.id === current.id);
  const previous = index > 0 ? allItems[index - 1] : undefined;
  const next = index === -1 ? undefined : allItems.at(index + 1);

  const leg = next
    ? { from: current, to: next }
    : previous
      ? { from: previous, to: current }
      : undefined;

  const stopWeather =
    weatherMode === 'manual'
      ? buildManualWeatherPoint(manualWeather)
      : weatherMode === 'live'
        ? getWeatherForStop(weatherSnapshot, current, tripStartDate, weatherHourIndex)
        : null;

  return (
    <section
      aria-label={t('stepNav.viewDetail')}
      className="pointer-events-auto absolute bottom-4 left-1/2 w-[min(42rem,calc(100%-1.5rem))] -translate-x-1/2 rounded-3xl border border-white/70 bg-white/88 p-2.5 text-slate-700 shadow-2xl backdrop-blur-xl"
    >
      <div className="flex items-center gap-1.5 @lg:gap-2.5">
        <button
          type="button"
          disabled={!stepBack}
          onClick={() => stepBack && onSelectItem(stepBack)}
          aria-label={t('tour.prev')}
          title={stepBack?.title}
          className={`${STEP_BUTTON} bg-slate-200/70 text-slate-800 hover:bg-slate-300/70`}
        >
          <ArrowLeft className="size-4" aria-hidden />
          <span className="hidden @lg:inline">{t('stepNav.prev')}</span>
        </button>

        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onSelectItem(current)}
            className={`block w-full cursor-pointer rounded-xl px-1.5 py-0.5 text-left transition-colors hover:bg-white ${FOCUS_RING}`}
          >
            <span className="flex items-center gap-1.5">
              <span
                className="shrink-0 rounded-lg px-1.5 py-0.5 text-xs font-extrabold whitespace-nowrap text-slate-950"
                style={{ backgroundColor: getDayColor(current.day) }}
              >
                {t('day.short', { day: current.day })}
              </span>
              <span className="shrink-0 text-xs font-bold whitespace-nowrap text-slate-600 tabular-nums">
                #{index + 1} · {current.time || t('item.timeUndecided')}
              </span>
              <span className="flex min-w-0 items-center gap-0.5 text-xs text-slate-600">
                <MapPin className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{current.locationName}</span>
              </span>
              {stopWeather && (
                <span
                  title={t(`weather.${stopWeather.condition}`)}
                  className="ml-auto shrink-0 rounded-full bg-sky-50 px-1.5 py-0.5 text-[11px] font-bold text-sky-900 tabular-nums ring-1 ring-sky-200/80"
                >
                  <span aria-hidden>{WEATHER_META[stopWeather.condition].emoji}</span>{' '}
                  {Math.round(stopWeather.tempC)}°C
                </span>
              )}
            </span>
            <span className="mt-0.5 block truncate text-base leading-snug font-bold text-slate-900">
              {current.title}
            </span>
          </button>

          <p className="mt-0.5 flex items-center gap-1.5 px-1.5 text-xs text-slate-600">
            <span className="min-w-0 truncate" title={previous?.locationName}>
              {previous ? `${FROM[locale]}: ${previous.locationName}` : t('detailMap.firstStop')}
            </span>
            <span aria-hidden className="shrink-0 text-slate-400">
              →
            </span>
            {next ? (
              <NextLeg from={current} to={next} />
            ) : (
              <span className="shrink-0">{t('detailMap.finalStop')}</span>
            )}
          </p>
        </div>

        <button
          type="button"
          disabled={!stepForward}
          onClick={() => stepForward && onSelectItem(stepForward)}
          aria-label={t('tour.next')}
          title={stepForward?.title}
          className={`${STEP_BUTTON} bg-rose-600 text-white hover:bg-rose-700`}
        >
          <span className="hidden @lg:inline">{t('stepNav.next')}</span>
          <ArrowRight className="size-4" aria-hidden />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 border-t border-slate-200/80 pt-2">
        <button
          type="button"
          onClick={onToggleMapMode}
          className={`${ACTION} border-sky-300 bg-sky-100 text-sky-900 hover:bg-sky-200`}
        >
          <span aria-hidden>{mapMode === '3d' ? '🗺️' : '🌏'}</span>
          {t(mapMode === '3d' ? 'view.switchToDetail' : 'view.switchTo3d')}
        </button>
        <button type="button" onClick={onFitCurrentView} className={`${ACTION} ${ACTION_IDLE}`}>
          <span aria-hidden>🎯</span>
          {t(selectedDay === 'all' ? 'view.fitAll' : 'view.fitDay')}
        </button>
        {leg && (
          <a
            href={buildGoogleMapsDirectionsUrl(leg.from, leg.to, leg.to.transport, locale)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('item.directionsLabel', {
              from: leg.from.locationName,
              to: leg.to.locationName,
            })}
            title={`${leg.from.locationName} → ${leg.to.locationName}`}
            className={`${ACTION} ${ACTION_IDLE}`}
          >
            {t('detailMap.directions')} <span aria-hidden>↗</span>
          </a>
        )}
      </div>
    </section>
  );
}

/** e.g. "다음: 나카스 포장마차 · 🚶 1.2km". Only the name gives way when space runs out. */
function NextLeg({ from, to }: { from: ItineraryItem; to: ItineraryItem }) {
  const { locale } = useLocale();
  const distance = formatDistance(
    computeHaversineKm(getItemLatLng(from), getItemLatLng(to)),
    locale,
  );
  const transport = TRANSPORT_META[to.transport];
  return (
    <span className="flex min-w-0 items-center gap-1 font-semibold text-slate-800">
      <span className="truncate" title={to.locationName}>
        {TO[locale]}: {to.locationName}
      </span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">
        ·{' '}
        <span role="img" aria-label={localizedLabel(transport, locale)}>
          {transport.emoji}
        </span>{' '}
        {distance}
      </span>
    </span>
  );
}
