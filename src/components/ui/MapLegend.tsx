import { useState } from 'react';
import { Layers, ChevronDown, ChevronUp } from 'lucide-react';
import type { CorridorKind } from '../../data/realRoutes';
import { useLocale } from '../../i18n/LocaleContext';
import type { TranslationKey } from '../../i18n/translations';
import type { RoadLayerVisibility } from '../scene/DioramaWorld';

export interface MapLegendProps {
  roadLayers: RoadLayerVisibility;
  onToggleLayer: (kind: CorridorKind) => void;
  /** Collapses the legend while a floating panel needs the space above it. */
  isOverlayOpen?: boolean;
}

const LAYERS: {
  kind: CorridorKind;
  label: TranslationKey;
  swatchClass: string;
  innerStyle: 'dashed' | 'national' | 'rail' | 'metro';
}[] = [
  {
    kind: 'highway',
    label: 'legend.highway',
    swatchClass: 'bg-amber-500 border-amber-700',
    innerStyle: 'dashed',
  },
  {
    kind: 'national',
    label: 'legend.national',
    swatchClass: 'bg-amber-50 border-amber-700/80',
    innerStyle: 'national',
  },
  {
    kind: 'rail',
    label: 'legend.rail',
    swatchClass: 'bg-sky-500 border-blue-800',
    innerStyle: 'rail',
  },
  {
    kind: 'local_rail',
    label: 'legend.localRail',
    swatchClass: 'bg-emerald-500 border-emerald-800',
    innerStyle: 'metro',
  },
];

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-600';

/** Floating 3D cartographic legend & layer toggle for expressways, national highways, KTX/Shinkansen & local rail. */
export function MapLegend({ roadLayers, onToggleLayer, isOverlayOpen = false }: MapLegendProps) {
  const { t } = useLocale();
  // Smaller laptops start with as much of the map in view as possible.
  const [expanded, setExpanded] = useState(() => window.innerWidth >= 1280);
  const showBody = expanded && !isOverlayOpen;

  return (
    <aside
      aria-label={t('legend.title')}
      className="pointer-events-auto absolute right-3 bottom-42 z-20 flex flex-col overflow-hidden rounded-2xl border border-white/75 bg-white/88 text-slate-700 shadow-xl backdrop-blur-xl @min-[58rem]:bottom-5"
    >
      <button
        type="button"
        disabled={isOverlayOpen}
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={showBody}
        className={`flex items-center justify-between gap-2 px-3 py-2 text-xs font-extrabold whitespace-nowrap text-slate-800 transition-colors enabled:hover:bg-white ${FOCUS_RING}`}
      >
        <span className="flex items-center gap-1.5">
          <Layers className="size-3.5 text-sky-700" aria-hidden />
          {t('legend.title')}
        </span>
        {isOverlayOpen ? null : expanded ? (
          <ChevronDown className="size-3.5 text-slate-500" aria-hidden />
        ) : (
          <ChevronUp className="size-3.5 text-slate-500" aria-hidden />
        )}
      </button>

      {showBody && (
        <div
          role="group"
          aria-label={t('legend.title')}
          className="space-y-1 border-t border-slate-200/80 px-2 py-2"
        >
          {LAYERS.map(({ kind, label, swatchClass, innerStyle }) => {
            const active = roadLayers[kind];
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleLayer(kind)}
                className={`flex w-full items-center gap-2 rounded-xl px-2 py-1 text-left text-[11px] font-bold whitespace-nowrap transition-all ${FOCUS_RING} ${
                  active
                    ? 'bg-slate-100/80 text-slate-800 hover:bg-slate-200/70'
                    : 'text-slate-400 opacity-55 hover:opacity-85'
                }`}
              >
                <span
                  aria-hidden
                  className={`relative flex h-2.5 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border ${swatchClass}`}
                >
                  {innerStyle === 'dashed' && (
                    <span className="h-px w-full border-t border-dashed border-amber-50" />
                  )}
                  {innerStyle === 'national' && (
                    <span className="h-px w-full border-t border-dashed border-amber-700/60" />
                  )}
                  {innerStyle === 'rail' && (
                    <span className="h-1 w-full border-y border-white/85" />
                  )}
                  {innerStyle === 'metro' && (
                    <span className="h-1 w-full border-y border-emerald-100/90" />
                  )}
                </span>
                <span>{t(label)}</span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
