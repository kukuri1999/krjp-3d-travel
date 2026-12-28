import { useEffect, useRef, useState } from 'react';
import { ChevronDown, LayoutTemplate, PanelLeftOpen, Share2 } from 'lucide-react';
import { CAMERA_PRESETS } from '../../data/presets';
import type { TransitPass } from '../../data/transitPasses';
import { localizedLabel, useLocale } from '../../i18n/LocaleContext';
import type { CameraFocusPreset, Locale, TimeOfDay } from '../../types/trip';
import type { WeatherMode } from '../../utils/weather';

export interface SceneToolbarProps {
  mapMode: '3d' | 'detail';
  /** The region the camera was last sent to, or null once it has moved elsewhere. */
  activePreset: CameraFocusPreset | null;
  timeOfDay: TimeOfDay;
  /** Whether place names float over the 3D map. */
  showLabels: boolean;
  weatherMode: WeatherMode;
  weatherPanelOpen: boolean;
  /** Emoji of the weather on display. */
  weatherIcon: string;
  activePass: TransitPass | null;
  passPanelOpen: boolean;
  isTourActive: boolean;
  isTourPlaying: boolean;
  isPanelOpen: boolean;
  /** Leaves only the controls that change the view while a spot is being picked. */
  isPicking: boolean;
  /** Number of trips in the library. */
  tripCount: number;
  onChangeMapMode: (mode: '3d' | 'detail') => void;
  onFocusPreset: (preset: CameraFocusPreset) => void;
  onChangeTimeOfDay: (timeOfDay: TimeOfDay) => void;
  onToggleLabels: () => void;
  onToggleWeatherPanel: () => void;
  onTogglePassPanel: () => void;
  onToggleTour: () => void;
  onOpenPanel: () => void;
  onOpenTemplates: () => void;
  onOpenLibrary: () => void;
  onOpenShare: () => void;
}

const LOCALES: Locale[] = ['ko', 'en', 'ja'];
const LOCALE_SHORT: Record<Locale, string> = { ko: '한', en: 'EN', ja: '日' };

const MAP_MODES = [
  { key: '3d', emoji: '🌏', label: 'view.mode3d', short: { ko: '3D', en: '3D', ja: '3D' } },
  { key: 'detail', emoji: '🗺️', label: 'view.modeDetail', short: { ko: '상세', en: 'Map', ja: '詳細' } },
] as const;

/** Short names for the pills. The menu next to them has the full names of all presets. */
const QUICK_REGIONS: { preset: CameraFocusPreset; label: Record<Locale, string> }[] = [
  { preset: 'all', label: { ko: '한·일 전체', en: 'All', ja: '日韓全体' } },
  { preset: 'korea', label: { ko: '한국', en: 'Korea', ja: '韓国' } },
  { preset: 'kyushu', label: { ko: '규슈', en: 'Kyushu', ja: '九州' } },
  { preset: 'kansai', label: { ko: '간사이', en: 'Kansai', ja: '関西' } },
  { preset: 'kanto', label: { ko: '도쿄', en: 'Tokyo', ja: '東京' } },
];

const ALL_REGIONS: { preset: CameraFocusPreset; emoji: string }[] = [
  { preset: 'all', emoji: '🗺️' },
  { preset: 'korea', emoji: '🇰🇷' },
  { preset: 'seoul', emoji: '🏙️' },
  { preset: 'busan_jeju', emoji: '🌊' },
  { preset: 'kyushu', emoji: '♨️' },
  { preset: 'kansai', emoji: '🏯' },
  { preset: 'kanto', emoji: '🗼' },
  { preset: 'hokkaido', emoji: '❄️' },
  { preset: 'okinawa', emoji: '🐠' },
];

const MORE_REGIONS: Record<Locale, string> = { ko: '더보기', en: 'More', ja: '他エリア' };

const MOODS = [
  { key: 'day', emoji: '☀️', label: 'toolbar.day' },
  { key: 'sunset', emoji: '🌅', label: 'toolbar.sunset' },
  { key: 'night', emoji: '🌙', label: 'toolbar.night' },
] as const;

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-rose-500';
const GLASS = 'border border-white/70 bg-white/88 shadow-lg backdrop-blur-xl';
const PILL = `flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-semibold whitespace-nowrap transition-colors @lg:px-3 ${FOCUS_RING}`;
const PILL_ACTIVE = 'bg-slate-800 text-white';
const PILL_IDLE = 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-950';
const ROUND_BUTTON = `flex h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold whitespace-nowrap transition-colors ${FOCUS_RING}`;
const GLASS_BUTTON = `${ROUND_BUTTON} text-slate-800 hover:bg-white ${GLASS}`;
const LABELS_ON = `${ROUND_BUTTON} border border-emerald-300 bg-emerald-100/90 text-emerald-900 shadow-lg backdrop-blur-xl hover:bg-emerald-100`;
const WEATHER_ON = `${ROUND_BUTTON} border border-sky-300 bg-sky-100/90 text-sky-900 shadow-lg backdrop-blur-xl hover:bg-sky-100`;
const PASS_ON = `${ROUND_BUTTON} border border-violet-300 bg-violet-100/95 text-violet-950 shadow-lg backdrop-blur-xl hover:bg-violet-100`;

export function SceneToolbar({
  mapMode,
  activePreset,
  timeOfDay,
  showLabels,
  weatherMode,
  weatherPanelOpen,
  weatherIcon,
  activePass,
  passPanelOpen,
  isTourActive,
  isTourPlaying,
  isPanelOpen,
  isPicking,
  tripCount,
  onChangeMapMode,
  onFocusPreset,
  onChangeTimeOfDay,
  onToggleLabels,
  onToggleWeatherPanel,
  onTogglePassPanel,
  onToggleTour,
  onOpenPanel,
  onOpenTemplates,
  onOpenLibrary,
  onOpenShare,
}: SceneToolbarProps) {
  const { locale, setLocale, t } = useLocale();
  const [tourLabel, shortTourLabel] = isTourPlaying
    ? [t('toolbar.tourPause'), t('toolbar.tourPauseShort')]
    : isTourActive
      ? [t('toolbar.tourResume'), t('toolbar.tourResumeShort')]
      : [t('toolbar.tourStart'), t('toolbar.tourStartShort')];
  /** The 3D controls leave less room for the names of the buttons after them. */
  const actionLabel = mapMode === '3d' ? 'hidden @min-[74rem]:inline' : 'hidden @4xl:inline';

  return (
    // Above the toasts that follow it, so that they never cover the open region menu.
    <div className="relative z-10 flex w-full flex-wrap items-center justify-center gap-2 *:pointer-events-auto">
      {!isPanelOpen && !isPicking && (
        <button
          type="button"
          onClick={onOpenPanel}
          aria-label={t('toolbar.openPanel')}
          title={t('toolbar.openPanel')}
          className={GLASS_BUTTON}
        >
          <PanelLeftOpen className="size-5" aria-hidden />
          <span className="hidden @md:inline">{t('toolbar.openPanelShort')}</span>
        </button>
      )}

      <div
        role="group"
        aria-label={`${t('view.mode3d')} / ${t('view.modeDetail')}`}
        className={`flex gap-0.5 rounded-full p-1 ${GLASS}`}
      >
        {MAP_MODES.map(({ key, emoji, label, short }) => (
          <button
            key={key}
            type="button"
            aria-pressed={mapMode === key}
            aria-label={t(label)}
            onClick={() => onChangeMapMode(key)}
            className={`${PILL} font-bold ${
              mapMode === key ? 'bg-sky-700 text-white shadow-md' : PILL_IDLE
            }`}
          >
            <span aria-hidden>{emoji}</span>
            <span className="hidden @lg:inline">{t(label)}</span>
            <span className="@lg:hidden">{short[locale]}</span>
          </button>
        ))}
      </div>

      <div
        role="group"
        aria-label={t('lang.label')}
        className={`flex gap-0.5 rounded-full p-1 ${GLASS}`}
      >
        {LOCALES.map((option) => (
          <button
            key={option}
            type="button"
            lang={option}
            aria-pressed={locale === option}
            aria-label={t(`lang.${option}`)}
            title={t(`lang.${option}`)}
            onClick={() => setLocale(option)}
            className={`${PILL} ${locale === option ? 'bg-rose-600 text-white' : PILL_IDLE}`}
          >
            <span className="hidden @min-[76rem]:inline">{t(`lang.${option}`)}</span>
            <span className="@min-[76rem]:hidden">{LOCALE_SHORT[option]}</span>
          </button>
        ))}
      </div>

      <RegionJump mapMode={mapMode} activePreset={activePreset} onFocusPreset={onFocusPreset} />

      {mapMode === '3d' && (
        <>
          <div
            role="group"
            aria-label={t('toolbar.timeOfDay')}
            className={`flex gap-0.5 rounded-full p-1 ${GLASS}`}
          >
            {MOODS.map(({ key, emoji, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={timeOfDay === key}
                aria-label={t(label)}
                title={t(label)}
                onClick={() => onChangeTimeOfDay(key)}
                className={`${PILL} ${timeOfDay === key ? PILL_ACTIVE : PILL_IDLE}`}
              >
                <span aria-hidden>{emoji}</span>
                <span className="hidden @min-[84rem]:inline">{t(label)}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={showLabels}
            aria-label={t('toolbar.labels')}
            title={t('toolbar.labels')}
            onClick={onToggleLabels}
            className={showLabels ? LABELS_ON : GLASS_BUTTON}
          >
            <span aria-hidden>🏷️</span>
            <span className="hidden @min-[84rem]:inline">{t('toolbar.labels')}</span>
          </button>
        </>
      )}

      {!isPicking && (
        <>
          <button
            type="button"
            aria-expanded={weatherPanelOpen}
            aria-label={t('toolbar.weather')}
            title={t('weather.title')}
            onClick={onToggleWeatherPanel}
            className={weatherMode !== 'off' || weatherPanelOpen ? WEATHER_ON : GLASS_BUTTON}
          >
            {/* Drawn in a little, so that the toolbar still fits beside the panel on laptops. */}
            <span aria-hidden className="@md:-ml-1">
              {weatherIcon}
            </span>
            <span className="-mr-1 -ml-0.5 hidden @md:inline">{t('toolbar.weather')}</span>
          </button>
          <button
            type="button"
            aria-expanded={passPanelOpen}
            aria-label={t('pass.title')}
            title={t('pass.title')}
            onClick={onTogglePassPanel}
            className={activePass || passPanelOpen ? PASS_ON : GLASS_BUTTON}
          >
            <span aria-hidden className="@md:-ml-1">
              {activePass ? activePass.emoji : '🎫'}
            </span>
            <span className="-mr-1 -ml-0.5 hidden @md:inline">
              {activePass ? activePass.shortName[locale] : t('toolbar.passes')}
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenLibrary}
            aria-label={`${t('library.button')} (${tripCount})`}
            title={t('library.title')}
            aria-haspopup="dialog"
            className={GLASS_BUTTON}
          >
            <span aria-hidden>📚</span>
            <span className="tabular-nums">
              <span className={actionLabel}>{t('library.button')} </span>({tripCount})
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenTemplates}
            aria-label={t('toolbar.templates')}
            title={t('toolbar.templates')}
            aria-haspopup="dialog"
            className={GLASS_BUTTON}
          >
            <LayoutTemplate className="size-4 text-rose-600" aria-hidden />
            <span className={actionLabel}>{t('toolbar.templates')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenShare}
            aria-label={t('toolbar.share')}
            title={t('share.title')}
            aria-haspopup="dialog"
            className={GLASS_BUTTON}
          >
            <Share2 className="size-4 text-sky-700" aria-hidden />
            <span className={actionLabel}>{t('toolbar.share')}</span>
          </button>
          <button
            type="button"
            onClick={onToggleTour}
            aria-label={tourLabel}
            className="flex h-11 items-center gap-1.5 rounded-full bg-rose-600 px-4 text-sm font-bold whitespace-nowrap text-white shadow-lg transition-colors hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500"
          >
            <span aria-hidden>{isTourPlaying ? '⏸️' : '🎬'}</span>
            <span className="hidden @lg:inline">{tourLabel}</span>
            <span className="@lg:hidden">{shortTourLabel}</span>
          </button>
        </>
      )}
    </div>
  );
}

/** Pills for the usual regions, plus a menu with every camera preset. */
function RegionJump({
  mapMode,
  activePreset,
  onFocusPreset,
}: Pick<SceneToolbarProps, 'mapMode' | 'activePreset' | 'onFocusPreset'>) {
  const { locale, t } = useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);

  // Only the menu shows these, so its button stands in as the active pill.
  const activeInMenu =
    activePreset !== null && !QUICK_REGIONS.some(({ preset }) => preset === activePreset);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      moreRef.current?.focus();
    };
    // Capturing, because the map may stop the event on its way up.
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    // Takes its own row until everything fits on one line.
    <div
      ref={rootRef}
      className={`relative z-10 order-last max-w-full ${
        mapMode === '3d' ? '@min-[122rem]:order-none' : '@min-[99rem]:order-none'
      }`}
    >
      <div
        role="group"
        aria-label={t('toolbar.regions')}
        className={`flex max-w-full gap-0.5 rounded-full p-1 ${GLASS}`}
      >
        <div className="flex min-w-0 gap-0.5 overflow-x-auto rounded-full [scrollbar-width:none]">
          {QUICK_REGIONS.map(({ preset, label }) => (
            <button
              key={preset}
              type="button"
              aria-pressed={activePreset === preset}
              onClick={() => onFocusPreset(preset)}
              className={`${PILL} ${activePreset === preset ? PILL_ACTIVE : PILL_IDLE}`}
            >
              {label[locale]}
            </button>
          ))}
        </div>
        <button
          ref={moreRef}
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`${PILL} ${activeInMenu ? PILL_ACTIVE : PILL_IDLE}`}
        >
          {activeInMenu
            ? localizedLabel(CAMERA_PRESETS[activePreset], locale)
            : MORE_REGIONS[locale]}
          <ChevronDown
            className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden
          />
        </button>
      </div>

      {open && (
        <div
          role="group"
          aria-label={t('toolbar.regions')}
          className="animate-drop-in absolute top-full right-0 mt-2 grid w-72 max-w-[calc(100cqw-1.5rem)] grid-cols-2 gap-1 rounded-2xl border border-slate-200 bg-white p-2 shadow-2xl"
        >
          {ALL_REGIONS.map(({ preset, emoji }) => (
            <button
              key={preset}
              type="button"
              aria-pressed={activePreset === preset}
              onClick={() => {
                onFocusPreset(preset);
                setOpen(false);
              }}
              className={`flex min-h-10 items-center gap-2 rounded-xl px-2.5 text-left text-sm font-semibold transition-colors first:col-span-2 ${FOCUS_RING} ${
                activePreset === preset ? PILL_ACTIVE : PILL_IDLE
              }`}
            >
              <span aria-hidden>{emoji}</span>
              {localizedLabel(CAMERA_PRESETS[preset], locale)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
