import { useEffect } from 'react';
import { Pause, Play, RefreshCw, X } from 'lucide-react';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { useLocale } from '../../i18n/LocaleContext';
import type { Locale } from '../../types/trip';
import {
  getZoneWeatherAtHour,
  localizedZoneName,
  WEATHER_META,
  WEATHER_ZONES,
} from '../../utils/weather';
import type {
  RegionalWeatherSnapshot,
  WeatherCondition,
  WeatherMode,
  WeatherZoneId,
} from '../../utils/weather';

export interface WeatherBarProps {
  isOpen: boolean;
  weatherMode: WeatherMode;
  manualWeather: WeatherCondition;
  weatherSnapshot: RegionalWeatherSnapshot | null;
  weatherHourIndex: number;
  isLoading: boolean;
  errorMessage: string | null;
  isPlayingHours: boolean;
  showWeatherBadges: boolean;
  focusedZoneId: WeatherZoneId;
  onClose: () => void;
  onChangeMode: (mode: WeatherMode) => void;
  onChangeManualWeather: (condition: WeatherCondition) => void;
  onChangeHourIndex: (hourIndex: number) => void;
  onTogglePlayHours: () => void;
  onToggleShowBadges: () => void;
  onRefresh: () => void;
  /** Focuses the zone and moves the map there. */
  onSelectZone: (zoneId: WeatherZoneId) => void;
}

const MODES = [
  { key: 'off', emoji: null, label: 'weather.modeOff' },
  { key: 'live', emoji: '📡', label: 'weather.modeLive' },
  { key: 'manual', emoji: '✨', label: 'weather.modeManual' },
] as const;

const MANUAL_CONDITIONS = ['clear', 'cloudy', 'fog', 'rain', 'thunder', 'snow'] as const;

/** The forecasts of these zones are for their main city, which is also the more familiar name. */
const CITY_NAMES: Partial<Record<WeatherZoneId, Record<Locale, string>>> = {
  kanto: { ko: '도쿄', en: 'Tokyo', ja: '東京' },
  hokkaido: { ko: '삿포로', en: 'Sapporo', ja: '札幌' },
};

const ZONES_LABEL: Record<Locale, string> = { ko: '날씨 지역', en: 'Weather zones', ja: '天気の地域' };
const HOUR_LABEL: Record<Locale, string> = { ko: '예보 시각', en: 'Forecast hour', ja: '予報時刻' };
const ZONE_UNAVAILABLE: Record<Locale, string> = {
  ko: '이 지역의 예보를 불러오지 못했어요.',
  en: 'Could not load forecast for this region.',
  ja: 'この地域の予報を取得できませんでした。',
};
const OFF_HINT: Record<Locale, string> = {
  ko: '실시간 예보나 날씨 체험을 켜면 3D 지도에 비·눈·안개가 나타나요.',
  en: 'Enable Live Hourly or Preview FX to see rain, snow, and fog on the 3D map.',
  ja: '1時間予報か天気テストをオンにすると、3D地図に雨・雪・霧が現れます。',
};
const MANUAL_HINT: Record<Locale, string> = {
  ko: '고른 날씨를 3D 지도에서 바로 미리 보여 드려요. 실제 예보가 아니에요.',
  en: 'Previews your chosen weather directly on the 3D diorama (not a live forecast).',
  ja: '選んだ天気を3D地図でプレビューします。実際の予報ではありません。',
};

const HOUR_MS = 3_600_000;

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-600';
const ACTION = `flex min-h-9 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-bold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;
const ACTION_IDLE = 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50';

/** Fills the top right of its positioned parent, and scrolls inside when that is too short. */
export function WeatherBar(props: WeatherBarProps) {
  const { isOpen, weatherMode, manualWeather, onClose, onChangeMode, onChangeManualWeather } = props;
  const { locale, t } = useLocale();
  const close = useLatestCallback(onClose);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      // In a dialog or an inline form, Escape only leaves that.
      if (document.querySelector('dialog[open]')) return;
      if (event.target instanceof Element && event.target.closest('form')) return;
      close();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, close]);

  if (!isOpen) return null;

  return (
    <section
      aria-label={t('weather.title')}
      className="animate-drop-in pointer-events-auto absolute top-0 right-0 flex max-h-full w-[min(21rem,100%)] flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/88 text-slate-700 shadow-2xl backdrop-blur-xl"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 pt-2 pr-2 pl-4">
        <h2 className="text-sm font-extrabold tracking-tight break-keep text-slate-900">
          <span aria-hidden>🌤️</span> {t('weather.title')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          title={t('common.close')}
          className={`grid size-9 shrink-0 place-items-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 ${FOCUS_RING}`}
        >
          <X className="size-4" aria-hidden />
        </button>
      </header>

      <div
        role="group"
        aria-label={t('toolbar.weather')}
        className="mx-3 mt-1.5 grid shrink-0 grid-cols-[0.7fr_1.2fr_1.1fr] gap-1 rounded-2xl bg-slate-200/60 p-1"
      >
        {MODES.map(({ key, emoji, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={weatherMode === key}
            onClick={() => onChangeMode(key)}
            className={`min-h-9 rounded-xl px-1 text-[13px] font-semibold whitespace-nowrap transition-colors ${FOCUS_RING} ${
              weatherMode === key
                ? 'bg-white text-sky-800 shadow-sm'
                : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
            }`}
          >
            {emoji && <span aria-hidden>{emoji} </span>}
            {t(label)}
          </button>
        ))}
      </div>

      <div className="min-h-0 overflow-y-auto overscroll-contain p-3 [scrollbar-width:thin]">
        {weatherMode === 'off' && (
          <p className="px-1 text-xs leading-relaxed break-keep text-slate-600">
            {OFF_HINT[locale]}
          </p>
        )}

        {weatherMode === 'live' && <LiveForecast {...props} />}

        {weatherMode === 'manual' && (
          <>
            <div
              role="group"
              aria-label={t('weather.modeManual')}
              className="grid grid-cols-3 gap-1.5"
            >
              {MANUAL_CONDITIONS.map((condition) => (
                <button
                  key={condition}
                  type="button"
                  aria-pressed={manualWeather === condition}
                  onClick={() => onChangeManualWeather(condition)}
                  className={`flex min-h-11 items-center justify-center gap-1 rounded-2xl border px-1.5 text-xs font-bold whitespace-nowrap transition-colors ${FOCUS_RING} ${
                    manualWeather === condition
                      ? 'border-sky-700 bg-sky-700 text-white shadow-md'
                      : ACTION_IDLE
                  }`}
                >
                  <span aria-hidden>{WEATHER_META[condition].emoji}</span>
                  {t(`weather.${condition}`)}
                </button>
              ))}
            </div>
            <p className="mt-2.5 px-1 text-xs leading-relaxed break-keep text-slate-600">
              <span aria-hidden>✨</span> {MANUAL_HINT[locale]}
            </p>
          </>
        )}
      </div>

      {/* Outside the scrolling part, because the credit has to stay visible. */}
      {weatherMode === 'live' && (
        <WeatherAttribution className="shrink-0 border-t border-slate-200/80 px-4 py-1.5" />
      )}
    </section>
  );
}

function LiveForecast({
  weatherSnapshot,
  weatherHourIndex,
  isLoading,
  errorMessage,
  isPlayingHours,
  showWeatherBadges,
  focusedZoneId,
  onChangeHourIndex,
  onTogglePlayHours,
  onToggleShowBadges,
  onRefresh,
  onSelectZone,
}: WeatherBarProps) {
  const { locale, t } = useLocale();
  const slots = weatherSnapshot?.slots ?? [];
  const lastIndex = Math.max(0, slots.length - 1);
  const hourIndex = Math.min(weatherHourIndex, lastIndex);

  return (
    <div className="space-y-2.5">
      {errorMessage && (
        <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-xs leading-relaxed font-semibold break-keep text-amber-950">
            {errorMessage}
          </p>
          {/* With a forecast on display, the buttons below already include this one. */}
          {!weatherSnapshot && (
            <RefreshButton isLoading={isLoading} onRefresh={onRefresh} className="mt-2" />
          )}
        </div>
      )}

      {!weatherSnapshot && isLoading && (
        <p
          role="status"
          className="flex items-center justify-center gap-2 py-6 text-sm font-semibold text-slate-600"
        >
          <RefreshCw className="size-4 animate-spin text-sky-700" aria-hidden />
          {t('weather.loading')}
        </p>
      )}

      {weatherSnapshot && (
        <>
          <div role="group" aria-label={ZONES_LABEL[locale]} className="grid grid-cols-4 gap-1">
            {WEATHER_ZONES.map((zone) => (
              <button
                key={zone.id}
                type="button"
                aria-pressed={focusedZoneId === zone.id}
                onClick={() => onSelectZone(zone.id)}
                className={`min-h-8 rounded-full px-1 text-xs font-bold whitespace-nowrap transition-colors ${FOCUS_RING} ${
                  focusedZoneId === zone.id
                    ? 'bg-sky-700 text-white'
                    : 'bg-slate-200/60 text-slate-700 hover:bg-slate-300/60 hover:text-slate-950'
                }`}
              >
                {CITY_NAMES[zone.id]?.[locale] ?? localizedZoneName(zone, locale)}
              </button>
            ))}
          </div>

          <ZoneReadout
            snapshot={weatherSnapshot}
            zoneId={focusedZoneId}
            hourIndex={hourIndex}
          />

          <HourScrubber
            snapshot={weatherSnapshot}
            hourIndex={hourIndex}
            lastIndex={lastIndex}
            onChange={onChangeHourIndex}
          />

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={lastIndex === 0}
              onClick={onTogglePlayHours}
              className={`${ACTION} flex-1 border-sky-700 bg-sky-700 text-white hover:bg-sky-800`}
            >
              {isPlayingHours ? (
                <Pause className="size-3.5 fill-current" aria-hidden />
              ) : (
                <Play className="size-3.5 fill-current" aria-hidden />
              )}
              {t(isPlayingHours ? 'weather.pauseHours' : 'weather.playHours')}
            </button>
            <RefreshButton isLoading={isLoading} onRefresh={onRefresh} className="flex-1" />
            <button
              type="button"
              role="switch"
              aria-checked={showWeatherBadges}
              onClick={onToggleShowBadges}
              className={`${ACTION} w-full ${ACTION_IDLE}`}
            >
              <span className="mr-auto">
                <span aria-hidden>🌡️</span> {t('weather.showBadges')}
              </span>
              <span
                aria-hidden
                className={`rounded-full px-2 py-0.5 ${
                  showWeatherBadges ? 'bg-sky-100 text-sky-800' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {showWeatherBadges ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function RefreshButton({
  isLoading,
  onRefresh,
  className,
}: Pick<WeatherBarProps, 'isLoading' | 'onRefresh'> & { className: string }) {
  const { t } = useLocale();
  return (
    <button
      type="button"
      disabled={isLoading}
      onClick={onRefresh}
      className={`${ACTION} ${ACTION_IDLE} ${className}`}
    >
      <RefreshCw className={`size-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden />
      {t('weather.refresh')}
    </button>
  );
}

function ZoneReadout({
  snapshot,
  zoneId,
  hourIndex,
}: {
  snapshot: RegionalWeatherSnapshot;
  zoneId: WeatherZoneId;
  hourIndex: number;
}) {
  const { locale, t } = useLocale();
  const point = getZoneWeatherAtHour(snapshot, zoneId, hourIndex);
  if (!point) {
    return (
      <p className="rounded-2xl border border-dashed border-slate-300 px-3 py-5 text-center text-xs font-semibold break-keep text-slate-600">
        {ZONE_UNAVAILABLE[locale]}
      </p>
    );
  }
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-sky-200/80 bg-linear-to-br from-sky-50 to-white px-3 py-2.5">
      <span aria-hidden className="text-4xl leading-none">
        {WEATHER_META[point.condition].emoji}
      </span>
      <p className="min-w-0 flex-1 text-sm font-bold break-keep text-slate-800">
        <span className="block text-2xl leading-tight font-extrabold text-slate-900 tabular-nums">
          {Math.round(point.tempC)}°C
        </span>
        {t(`weather.${point.condition}`)}
      </p>
      <p className="shrink-0 space-y-1 text-right text-xs font-semibold text-slate-600 tabular-nums">
        <span className="block">{t('weather.precip', { mm: point.precipMm.toFixed(1) })}</span>
        <span className="block">{t('weather.wind', { ms: point.windSpeedMs.toFixed(1) })}</span>
      </p>
    </div>
  );
}

function HourScrubber({
  snapshot: { slots, byZone },
  hourIndex,
  lastIndex,
  onChange,
}: {
  snapshot: RegionalWeatherSnapshot;
  hourIndex: number;
  lastIndex: number;
  onChange: (hourIndex: number) => void;
}) {
  const { locale, t } = useLocale();
  // Some zones may end early or be missing, but one always reaches the last slot.
  const label = Object.values(byZone).find((points) => points[hourIndex])?.[hourIndex].localLabel;
  // Counted from now rather than from the first slot, which a cached forecast may have in the past.
  const hoursAhead = Math.ceil((Date.parse(slots[hourIndex]) - Date.now()) / HOUR_MS);
  const offset =
    hoursAhead > 0
      ? t('weather.hourStep', { hours: hoursAhead })
      : hoursAhead === 0
        ? t('weather.now')
        : '';

  return (
    <div>
      <p className="flex items-center justify-between gap-2 px-1 text-sm font-extrabold text-slate-900 tabular-nums">
        <span>
          {label} <span className="text-xs font-semibold text-slate-500">KST/JST</span>
        </span>
        {offset && (
          <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800">
            {offset}
          </span>
        )}
      </p>
      <input
        type="range"
        min={0}
        max={lastIndex}
        step={1}
        value={hourIndex}
        disabled={lastIndex === 0}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-label={HOUR_LABEL[locale]}
        aria-valuetext={[label, offset].filter(Boolean).join(' · ')}
        className={`mt-1 block h-6 w-full cursor-pointer rounded-full accent-sky-700 ${FOCUS_RING}`}
      />
    </div>
  );
}

const ATTRIBUTION_LINKS: Record<string, string> = {
  'MET Norway': 'https://www.met.no/',
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
};

/** The credit that CC BY 4.0 asks for. Belongs wherever forecast data is on display. */
export function WeatherAttribution({ className = '' }: { className?: string }) {
  const { t } = useLocale();
  return (
    <p className={`text-[11px] leading-relaxed text-slate-600 ${className}`}>
      {t('weather.attribution')
        .split(/(MET Norway|CC BY 4\.0)/)
        .map((part) =>
          ATTRIBUTION_LINKS[part] ? (
            <span key={part}>
              {part === 'MET Norway' && '© '}
              <a
                href={ATTRIBUTION_LINKS[part]}
                target="_blank"
                rel="noopener noreferrer"
                className={`rounded font-semibold underline decoration-slate-300 underline-offset-2 hover:text-sky-800 ${FOCUS_RING}`}
              >
                {part}
              </a>
            </span>
          ) : (
            part
          ),
        )}
    </p>
  );
}
