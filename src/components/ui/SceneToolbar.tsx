import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, Ellipsis, LayoutTemplate, PanelLeftOpen, Share2 } from 'lucide-react';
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

const REGIONS: { preset: CameraFocusPreset; emoji: string }[] = [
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

/** Stands in for the region's name once the camera has moved elsewhere. */
const REGION_SHORT: Record<Locale, string> = { ko: '지역', en: 'Region', ja: '地域' };

const MOODS = [
  { key: 'day', emoji: '☀️', label: 'toolbar.day' },
  { key: 'sunset', emoji: '🌅', label: 'toolbar.sunset' },
  { key: 'night', emoji: '🌙', label: 'toolbar.night' },
] as const;

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-rose-500';
const BUTTON = `flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-bold whitespace-nowrap transition-colors ${FOCUS_RING}`;
const IDLE = 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-950';
const ACTIVE = 'bg-slate-800 text-white';
const SEGMENTS = 'flex shrink-0 rounded-full bg-slate-200/60';
const MENU_ITEM = `flex min-h-10 items-center gap-2 rounded-xl px-2.5 text-left text-sm font-semibold transition-colors ${FOCUS_RING}`;

/**
 * One row from 52rem of map width on, which a 1280px window has even with the panel open. There the
 * region's name gives way if space is short, and the other names appear as the map gets wider.
 */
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
  const passLabel = activePass ? activePass.shortName[locale] : t('toolbar.passes');

  return (
    // Above the messages and panels that follow it, so that they never cover an open menu.
    <nav
      aria-label={t('toolbar.navLabel')}
      className="pointer-events-auto relative z-20 mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-[1.6rem] border border-white/70 bg-white/88 p-1 shadow-lg backdrop-blur-xl @min-[52rem]:flex-nowrap"
    >
      {!isPanelOpen && !isPicking && (
        <button
          type="button"
          onClick={onOpenPanel}
          aria-label={t('toolbar.openPanel')}
          title={t('toolbar.openPanel')}
          className={`${BUTTON} ${IDLE}`}
        >
          <PanelLeftOpen className="size-5" aria-hidden />
          <span className="hidden @min-[74rem]:inline">{t('toolbar.openPanelShort')}</span>
        </button>
      )}

      <div
        role="group"
        aria-label={`${t('view.mode3d')} / ${t('view.modeDetail')}`}
        className={SEGMENTS}
      >
        {MAP_MODES.map(({ key, emoji, label, short }) => (
          <button
            key={key}
            type="button"
            aria-pressed={mapMode === key}
            aria-label={t(label)}
            title={t(label)}
            onClick={() => onChangeMapMode(key)}
            className={`${BUTTON} ${mapMode === key ? 'bg-sky-700 text-white shadow-md' : IDLE}`}
          >
            <span aria-hidden className="hidden @min-[86rem]:inline">
              {emoji}
            </span>
            <span className="hidden @min-[86rem]:inline">{t(label)}</span>
            <span className="@min-[86rem]:hidden">{short[locale]}</span>
          </button>
        ))}
      </div>

      <RegionJump activePreset={activePreset} onFocusPreset={onFocusPreset} />

      {!isPicking && (
        <>
          <button
            type="button"
            aria-expanded={passPanelOpen}
            aria-label={activePass ? `${t('pass.title')}: ${passLabel}` : t('pass.title')}
            title={t('pass.title')}
            onClick={onTogglePassPanel}
            className={`${BUTTON} ${
              activePass || passPanelOpen
                ? 'bg-violet-100 text-violet-950 hover:bg-violet-200/80'
                : IDLE
            }`}
          >
            <span aria-hidden>{activePass ? activePass.emoji : '🎫'}</span>
            <span className="hidden max-w-32 truncate @min-[74rem]:inline-block">{passLabel}</span>
          </button>
          <button
            type="button"
            aria-expanded={weatherPanelOpen}
            aria-label={t('toolbar.weather')}
            title={t('weather.title')}
            onClick={onToggleWeatherPanel}
            className={`${BUTTON} ${
              weatherMode !== 'off' || weatherPanelOpen
                ? 'bg-sky-100 text-sky-900 hover:bg-sky-200/80'
                : IDLE
            }`}
          >
            <span aria-hidden>{weatherIcon}</span>
            <span className="hidden @min-[66rem]:inline">{t('toolbar.weather')}</span>
          </button>
        </>
      )}

      {mapMode === '3d' && (
        <DisplayMenu
          timeOfDay={timeOfDay}
          showLabels={showLabels}
          onChangeTimeOfDay={onChangeTimeOfDay}
          onToggleLabels={onToggleLabels}
        />
      )}

      <div role="group" aria-label={t('lang.label')} className={SEGMENTS}>
        {LOCALES.map((option) => (
          <button
            key={option}
            type="button"
            lang={option}
            aria-pressed={locale === option}
            aria-label={t(`lang.${option}`)}
            title={t(`lang.${option}`)}
            onClick={() => setLocale(option)}
            className={`grid h-10 min-w-8 shrink-0 place-items-center rounded-full px-2 text-sm font-bold transition-colors ${FOCUS_RING} ${
              locale === option ? 'bg-rose-600 text-white' : IDLE
            }`}
          >
            {LOCALE_SHORT[option]}
          </button>
        ))}
      </div>

      {!isPicking && (
        <>
          <MoreMenu
            tripCount={tripCount}
            onOpenLibrary={onOpenLibrary}
            onOpenTemplates={onOpenTemplates}
          />
          <button
            type="button"
            onClick={onOpenShare}
            title={t('share.title')}
            aria-haspopup="dialog"
            className={`${BUTTON} bg-sky-100 text-sky-950 hover:bg-sky-200/80`}
          >
            <Share2 className="size-4 text-sky-700" aria-hidden />
            {t('toolbar.share')}
          </button>
          <button
            type="button"
            onClick={onToggleTour}
            aria-label={tourLabel}
            title={tourLabel}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-rose-600 px-3.5 text-sm font-bold whitespace-nowrap text-white shadow-md transition-colors hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500"
          >
            <span aria-hidden>{isTourPlaying ? '⏸️' : '🎬'}</span>
            <span className="hidden @min-[60rem]:inline">{tourLabel}</span>
            <span className="@min-[60rem]:hidden">{shortTourLabel}</span>
          </button>
        </>
      )}
    </nav>
  );
}

interface ToolbarPopoverProps {
  /** Names the button. Has to contain whatever text the button shows. */
  label: string;
  /** Names the popover. */
  title: string;
  trigger: ReactNode;
  className?: string;
  popoverClassName: string;
  /** `close` hands focus back to the button. */
  children: (close: () => void) => ReactNode;
}

/** A toolbar button with a popover below it. Escape, or a click or focus elsewhere, closes it. */
function ToolbarPopover({
  label,
  title,
  trigger,
  className = 'shrink-0',
  popoverClassName,
  children,
}: ToolbarPopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Only the popover closes, not also a panel that is open below it.
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    // Capturing, because the map may stop the events on their way up.
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  return (
    // While the toolbar wraps, popovers are centred below all of it, so that none is cut off.
    <div
      ref={rootRef}
      onBlur={({ relatedTarget }) => {
        if (relatedTarget && !rootRef.current?.contains(relatedTarget)) setOpen(false);
      }}
      className={`@min-[52rem]:relative ${className}`}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen(!open)}
        className={`${BUTTON} max-w-full ${open ? 'bg-slate-200/80 text-slate-950' : IDLE}`}
      >
        {trigger}
      </button>
      {open && (
        <div
          role="group"
          aria-label={title}
          className={`animate-drop-in absolute top-full left-1/2 z-20 mt-2 max-w-[calc(100cqw-1.5rem)] -translate-x-1/2 rounded-2xl border border-white/70 bg-white/96 p-2 text-slate-700 shadow-2xl backdrop-blur-xl ${popoverClassName}`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

function Chevron() {
  return <ChevronDown className="size-4 shrink-0 text-slate-500" aria-hidden />;
}

/** Shows the region on display, and opens a menu with every camera preset. */
function RegionJump({
  activePreset,
  onFocusPreset,
}: Pick<SceneToolbarProps, 'activePreset' | 'onFocusPreset'>) {
  const { locale, t } = useLocale();
  const active = REGIONS.find(({ preset }) => preset === activePreset);
  const activeName = active && localizedLabel(CAMERA_PRESETS[active.preset], locale);

  return (
    <ToolbarPopover
      label={activeName ? `${t('toolbar.regions')}: ${activeName}` : t('toolbar.regions')}
      title={t('toolbar.regions')}
      className="min-w-0"
      popoverClassName="grid w-72 grid-cols-2 gap-1"
      trigger={
        <>
          <span aria-hidden>{active?.emoji ?? '📍'}</span>
          <span className="max-w-28 min-w-0 truncate">{activeName ?? REGION_SHORT[locale]}</span>
          <Chevron />
        </>
      }
    >
      {(close) =>
        REGIONS.map(({ preset, emoji }) => (
          <button
            key={preset}
            type="button"
            aria-pressed={activePreset === preset}
            onClick={() => {
              close();
              onFocusPreset(preset);
            }}
            className={`${MENU_ITEM} first:col-span-2 ${activePreset === preset ? ACTIVE : IDLE}`}
          >
            <span aria-hidden>{emoji}</span>
            {localizedLabel(CAMERA_PRESETS[preset], locale)}
          </button>
        ))
      }
    </ToolbarPopover>
  );
}

/** Time of day and place names of the 3D map. Stays open, so that both can be tried out. */
function DisplayMenu({
  timeOfDay,
  showLabels,
  onChangeTimeOfDay,
  onToggleLabels,
}: Pick<
  SceneToolbarProps,
  'timeOfDay' | 'showLabels' | 'onChangeTimeOfDay' | 'onToggleLabels'
>) {
  const { t } = useLocale();
  const mood = MOODS.find(({ key }) => key === timeOfDay) ?? MOODS[0];

  return (
    <ToolbarPopover
      label={`${t('toolbar.display')} (${t(mood.label)})`}
      title={t('toolbar.display')}
      popoverClassName="w-64 space-y-2"
      trigger={
        <>
          <span aria-hidden>{mood.emoji}</span>
          <span className="hidden @min-[66rem]:inline">{t('toolbar.display')}</span>
          <Chevron />
        </>
      }
    >
      {() => (
        <>
          <div
            role="group"
            aria-label={t('toolbar.timeOfDay')}
            className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200/60 p-1"
          >
            {MOODS.map(({ key, emoji, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={timeOfDay === key}
                onClick={() => onChangeTimeOfDay(key)}
                className={`flex min-h-10 items-center justify-center gap-1 rounded-lg px-1 text-[13px] font-bold whitespace-nowrap transition-colors ${FOCUS_RING} ${
                  timeOfDay === key ? ACTIVE : IDLE
                }`}
              >
                <span aria-hidden>{emoji}</span>
                {t(label)}
              </button>
            ))}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showLabels}
            onClick={onToggleLabels}
            className={`${MENU_ITEM} ${IDLE} w-full`}
          >
            <span aria-hidden>🏷️</span>
            <span className="mr-auto">{t('toolbar.labels')}</span>
            <span
              aria-hidden
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                showLabels ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-600'
              }`}
            >
              {showLabels ? 'ON' : 'OFF'}
            </span>
          </button>
        </>
      )}
    </ToolbarPopover>
  );
}

/** The trip library and the templates, which open dialogs of their own. */
function MoreMenu({
  tripCount,
  onOpenLibrary,
  onOpenTemplates,
}: Pick<SceneToolbarProps, 'tripCount' | 'onOpenLibrary' | 'onOpenTemplates'>) {
  const { t } = useLocale();

  return (
    <ToolbarPopover
      label={t('toolbar.more')}
      title={t('toolbar.more')}
      popoverClassName="grid w-56 gap-1"
      trigger={<Ellipsis className="size-5" aria-hidden />}
    >
      {(close) => (
        <>
          {/* Closed first, so that the dialogs hand focus back to the toolbar button. */}
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              close();
              onOpenLibrary();
            }}
            className={`${MENU_ITEM} ${IDLE}`}
          >
            <span aria-hidden>📚</span>
            <span className="tabular-nums">
              {t('library.button')} ({tripCount})
            </span>
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => {
              close();
              onOpenTemplates();
            }}
            className={`${MENU_ITEM} ${IDLE}`}
          >
            <LayoutTemplate className="mx-0.5 size-4 text-rose-600" aria-hidden />
            {t('toolbar.templates')}
          </button>
        </>
      )}
    </ToolbarPopover>
  );
}
