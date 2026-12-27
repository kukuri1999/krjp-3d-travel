import type { CSSProperties } from 'react';
import { Compass, MapPin, Pause, Play, RotateCcw, SkipBack, SkipForward, Video } from 'lucide-react';
import { getDayColor, TRANSPORT_META } from '../../data/presets';
import { localizedLabel, useLocale } from '../../i18n/LocaleContext';
import type { DayNumber, ItineraryItem, TripData } from '../../types/trip';
import { getTourStopState } from '../../utils/tourState';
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
import { formatFlight, formatHotel } from './ItineraryPanel';

export interface TourControlsProps {
  items: ItineraryItem[];
  dayThemes: TripData['dayThemes'];
  tripStartDate?: string;
  weatherMode?: WeatherMode;
  manualWeather?: WeatherCondition;
  weatherSnapshot?: RegionalWeatherSnapshot | null;
  weatherHourIndex?: number;
  isPlaying: boolean;
  /** Fractional index into `items`: 2.5 is halfway between the third and fourth stops. */
  tourProgress: number;
  speed: number;
  followCamera: boolean;
  onTogglePlay: () => void;
  onStepPrev: () => void;
  onStepNext: () => void;
  onScrub: (progress: number) => void;
  onChangeSpeed: (speed: number) => void;
  onToggleFollowCamera: () => void;
  onStopTour: () => void;
}

const SPEEDS = [0.5, 1, 2];

/** Day labels closer together than this share of the track would overlap. */
const MIN_LABEL_GAP_PERCENT = 7;

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
const ROUND_BUTTON = `grid size-10 shrink-0 @lg:size-11 place-items-center rounded-full text-slate-700 transition-colors hover:bg-slate-200/70 hover:text-slate-950 disabled:pointer-events-none disabled:opacity-35 ${FOCUS_RING}`;

interface DaySegment {
  day: DayNumber;
  startIndex: number;
  /** Position on the track, 0 to 100. */
  start: number;
  end: number;
  showLabel: boolean;
}

function getDaySegments(items: ItineraryItem[]): DaySegment[] {
  const lastIndex = Math.max(1, items.length - 1);
  const starts = items.flatMap((item, index) =>
    index === 0 || items[index - 1].day !== item.day ? [index] : [],
  );

  let lastLabel = -Infinity;
  return starts.map((startIndex, i) => {
    const start = (startIndex / lastIndex) * 100;
    const end = i + 1 < starts.length ? (starts[i + 1] / lastIndex) * 100 : 100;
    const showLabel = start - lastLabel >= MIN_LABEL_GAP_PERCENT;
    if (showLabel) lastLabel = start;
    return { day: items[startIndex].day, startIndex, start, end, showLabel };
  });
}

/** Sizes itself to the nearest `@container`, which has to be the visible part of the map. */
export function TourControls({
  items,
  dayThemes,
  tripStartDate = '',
  weatherMode = 'off',
  manualWeather = 'clear',
  weatherSnapshot = null,
  weatherHourIndex = 0,
  isPlaying,
  tourProgress,
  speed,
  followCamera,
  onTogglePlay,
  onStepPrev,
  onStepNext,
  onScrub,
  onChangeSpeed,
  onToggleFollowCamera,
  onStopTour,
}: TourControlsProps) {
  const { locale, t } = useLocale();
  const lastIndex = Math.max(0, items.length - 1);
  // On the way from B to C, `current` is already C and `origin` is B.
  const { progress, activeIndex, fromIndex } = getTourStopState(tourProgress, items.length);
  const current = items.at(activeIndex);
  const origin = fromIndex === null ? undefined : items.at(fromIndex);

  const segments = getDaySegments(items);
  const percent = lastIndex > 0 ? (progress / lastIndex) * 100 : 0;

  const cycleSpeed = () => onChangeSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]);

  if (!current) {
    return (
      <section
        aria-label={t('tour.label')}
        className="pointer-events-auto absolute bottom-4 left-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-2xl border border-white/70 bg-white/88 px-5 py-3 shadow-2xl backdrop-blur-xl"
      >
        <p className="text-center text-sm font-medium break-keep text-slate-700">
          <span aria-hidden>🎬</span> {t('tour.empty')}
        </p>
      </section>
    );
  }

  const dayColor = getDayColor(current.day);
  const transport = TRANSPORT_META[current.transport];
  const flight = current.flightMeta && formatFlight(current.flightMeta);
  const details = flight || (current.hotelMeta && formatHotel(current.hotelMeta, t));
  const stopWeather =
    weatherMode === 'manual'
      ? buildManualWeatherPoint(manualWeather)
      : weatherMode === 'live'
        ? getWeatherForStop(weatherSnapshot, current, tripStartDate, weatherHourIndex)
        : null;
  const transitStatus = t(`tour.status.${current.transport}`, { place: current.locationName });
  const transitRoute =
    origin &&
    [
      t('tour.fromOrigin', { place: origin.locationName }),
      flight || current.routeSummary || localizedLabel(transport, locale),
    ].join(' · ');

  return (
    <section
      aria-label={t('tour.label')}
      className="pointer-events-auto absolute bottom-4 left-1/2 z-30 w-[min(42rem,calc(100%-1.5rem))] -translate-x-1/2 rounded-3xl border border-white/70 bg-white/88 px-3.5 pt-3 pb-2.5 text-slate-700 shadow-2xl backdrop-blur-xl @lg:px-5"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex shrink-0 flex-col items-center gap-0.5">
          <span
            className="rounded-lg px-2 py-0.5 text-xs font-extrabold whitespace-nowrap text-slate-950"
            style={{ backgroundColor: dayColor }}
          >
            {t('day.short', { day: current.day })}
          </span>
          <span className="text-xs font-semibold text-slate-600 tabular-nums">
            {activeIndex + 1} / {items.length}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base leading-snug font-bold text-slate-900">
            {current.time && (
              <span className="mr-1.5 font-semibold text-slate-600 tabular-nums">
                {current.time}
              </span>
            )}
            {current.title}
          </p>
          <p className="flex items-center gap-1 text-sm text-slate-600">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{current.locationName}</span>
            {stopWeather && (
              <span
                title={t(`weather.${stopWeather.condition}`)}
                className="ml-1 shrink-0 rounded-full bg-sky-50 px-1.5 py-0.5 text-[11px] font-bold text-sky-900 tabular-nums ring-1 ring-sky-200/80"
              >
                <span aria-hidden>{WEATHER_META[stopWeather.condition].emoji}</span>{' '}
                {Math.round(stopWeather.tempC)}°C
              </span>
            )}
          </p>
          {details && (
            <p
              title={details}
              className={`truncate text-xs font-semibold tabular-nums ${
                flight ? 'text-sky-800' : 'text-indigo-800'
              }`}
            >
              <span aria-hidden>{flight ? '✈️' : '🏨'}</span> {details}
            </p>
          )}
        </div>
        {transitRoute && (
          <p
            title={`${transitStatus}\n${transitRoute}`}
            className="max-w-[45%] shrink-0 rounded-2xl bg-slate-200/70 px-3 py-1.5 text-xs font-semibold text-slate-700"
          >
            <span className="line-clamp-1 break-keep">
              <span aria-hidden>{transport.emoji}</span> {transitStatus}
            </span>
            <span className="line-clamp-2 font-medium break-keep text-slate-600">
              {transitRoute}
            </span>
          </p>
        )}
      </div>

      {/* The layers are inset by half the thumb width so marks line up with the thumb's centre. */}
      <div className="relative mt-1.5 h-8">
        <div className="absolute inset-x-2.5 top-1/2 h-2 -translate-y-1/2 rounded-full bg-slate-200">
          <TrackLayer segments={segments} className="opacity-35" />
          <TrackLayer segments={segments} style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }} />
          {segments.map(({ day, startIndex, start }) => (
            <span
              key={startIndex}
              className="absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white"
              style={{ left: `${start}%`, backgroundColor: getDayColor(day) }}
            />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={lastIndex}
          step={0.01}
          value={progress}
          disabled={lastIndex === 0}
          onChange={(event) => onScrub(Number(event.target.value))}
          aria-label={t('tour.position')}
          aria-valuetext={t('tour.positionValue', {
            day: current.day,
            index: activeIndex + 1,
            title: current.title,
          })}
          style={{ '--day-color': dayColor } as CSSProperties}
          className={`absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none rounded-full bg-transparent disabled:cursor-default ${FOCUS_RING} [&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:size-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-4 [&::-moz-range-thumb]:border-(color:--day-color) [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:shadow-md [&::-webkit-slider-thumb]:box-border [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-4 [&::-webkit-slider-thumb]:border-(color:--day-color) [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-md`}
        />
      </div>
      <div className="relative mx-2.5 h-6">
        {segments
          .filter((segment) => segment.showLabel)
          .map(({ day, startIndex, start }) => (
            <button
              key={startIndex}
              type="button"
              onClick={() => onScrub(startIndex)}
              aria-label={t('tour.jumpToDay', { day })}
              title={[t('day.short', { day }), dayThemes?.[day]].filter(Boolean).join(' · ')}
              className={`absolute top-0 h-6 -translate-x-1/2 rounded-md px-1 text-xs font-bold transition-colors hover:bg-slate-200/70 hover:text-slate-950 ${FOCUS_RING} ${
                current.day === day ? 'text-slate-950' : 'text-slate-500'
              }`}
              style={{ left: `${start}%` }}
            >
              {t('day.tiny', { day })}
            </button>
          ))}
      </div>

      <div className="mt-1 flex items-center justify-between gap-2">
        <div className="flex items-center @lg:gap-1">
          <button
            type="button"
            disabled={progress <= 0}
            onClick={onStepPrev}
            aria-label={t('tour.prev')}
            title={t('tour.prev')}
            className={ROUND_BUTTON}
          >
            <SkipBack className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={t(isPlaying ? 'tour.pauseLabel' : 'tour.playLabel')}
            title={t(isPlaying ? 'tour.pause' : 'tour.play')}
            className={`grid size-13 shrink-0 place-items-center rounded-full bg-rose-600 text-white shadow-lg transition-colors hover:bg-rose-700 disabled:pointer-events-none disabled:bg-slate-300 ${FOCUS_RING}`}
          >
            {isPlaying ? (
              <Pause className="size-6 fill-current" aria-hidden />
            ) : (
              <Play className="size-6 translate-x-0.5 fill-current" aria-hidden />
            )}
          </button>
          <button
            type="button"
            disabled={progress >= lastIndex}
            onClick={onStepNext}
            aria-label={t('tour.next')}
            title={t('tour.next')}
            className={ROUND_BUTTON}
          >
            <SkipForward className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={onStopTour}
            aria-label={t('tour.stopLabel')}
            title={t('tour.stop')}
            className={ROUND_BUTTON}
          >
            <RotateCcw className="size-5" aria-hidden />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={t('tour.speedLabel', { speed })}
            title={t('tour.speed')}
            className={`h-10 w-11 rounded-full border @lg:w-14 border-slate-200 bg-white/80 text-sm font-bold text-slate-800 tabular-nums transition-colors hover:border-slate-300 hover:bg-white ${FOCUS_RING}`}
          >
            {speed}x
          </button>
          <button
            type="button"
            aria-pressed={followCamera}
            aria-label={t('tour.follow')}
            onClick={onToggleFollowCamera}
            title={t(followCamera ? 'tour.followOnHint' : 'tour.followOffHint')}
            className={`flex h-10 items-center gap-1.5 rounded-full border px-2.5 text-sm @lg:px-3 font-semibold whitespace-nowrap transition-colors ${FOCUS_RING} ${
              followCamera
                ? 'border-sky-300 bg-sky-100 text-sky-900 hover:bg-sky-200'
                : 'border-slate-200 bg-white/80 text-slate-600 hover:border-slate-300 hover:bg-white'
            }`}
          >
            {followCamera ? (
              <Video className="size-4" aria-hidden />
            ) : (
              <Compass className="size-4" aria-hidden />
            )}
            <span className="hidden @lg:inline">{t('tour.follow')}</span> {followCamera ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>
    </section>
  );
}

function TrackLayer({
  segments,
  className = '',
  style,
}: {
  segments: DaySegment[];
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={`absolute inset-0 overflow-hidden rounded-full ${className}`} style={style}>
      {segments.map(({ day, startIndex, start, end }) => (
        <span
          key={startIndex}
          className="absolute inset-y-0"
          style={{ left: `${start}%`, width: `${end - start}%`, backgroundColor: getDayColor(day) }}
        />
      ))}
    </div>
  );
}
