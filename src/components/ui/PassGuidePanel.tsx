import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, EyeOff, Sparkles, X } from 'lucide-react';
import {
  analyzeTripForPass,
  recommendPassesForTrip,
  TRANSIT_PASSES,
} from '../../data/transitPasses';
import type {
  PassFitVerdict,
  TransitPass,
  TransitPassCategory,
  TripPassAnalysis,
} from '../../data/transitPasses';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { useLocale } from '../../i18n/LocaleContext';
import type { TripData } from '../../types/trip';
import { formatKRW } from '../../utils/storage';
import { PassBookingBar } from './AffiliateLinks';

export interface PassGuidePanelProps {
  isOpen: boolean;
  trip: TripData;
  activePass: TransitPass | null;
  onSelectPass: (passId: string | null) => void;
  onClose: () => void;
}

type CountryFilter = 'all' | 'japan' | 'korea';

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-violet-600';

const VERDICT_STYLE: Record<PassFitVerdict, string> = {
  recommended: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  good: 'border-sky-300 bg-sky-50 text-sky-900',
  partial: 'border-amber-300 bg-amber-50 text-amber-900',
  outside: 'border-slate-200 bg-slate-100 text-slate-600',
};

export function PassGuidePanel({
  isOpen,
  trip,
  activePass,
  onSelectPass,
  onClose,
}: PassGuidePanelProps) {
  const { locale, t } = useLocale();
  const [category, setCategory] = useState<TransitPassCategory>(
    () => activePass?.category ?? 'ic_card',
  );
  const [country, setCountry] = useState<CountryFilter>('all');

  const recommendations = useMemo(() => recommendPassesForTrip(trip), [trip]);

  const analysisById = useMemo(() => {
    const map = new Map<string, TripPassAnalysis>();
    for (const pass of TRANSIT_PASSES) {
      map.set(pass.id, analyzeTripForPass(trip, pass));
    }
    return map;
  }, [trip]);

  const filteredPasses = useMemo(
    () =>
      TRANSIT_PASSES.filter(
        (pass) =>
          pass.category === category && (country === 'all' || pass.country === country),
      ),
    [category, country],
  );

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

  const activeAnalysis = activePass ? (analysisById.get(activePass.id) ?? null) : null;
  const hasInteropZones = Boolean(activePass?.zones.some((z) => z.isInteroperable));

  const handleChoose = (pass: TransitPass) => {
    setCategory(pass.category);
    if (activePass?.id === pass.id) {
      onSelectPass(null);
    } else {
      onSelectPass(pass.id);
    }
  };

  return (
    <section
      aria-label={t('pass.title')}
      className="animate-drop-in pointer-events-auto absolute top-0 right-0 flex max-h-full w-[min(23rem,100%)] flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/92 text-slate-700 shadow-2xl backdrop-blur-xl"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 pt-2 pr-2 pl-4">
        <h2 className="text-sm font-extrabold tracking-tight break-keep text-slate-900">
          <span aria-hidden>🎫</span> {t('pass.title')}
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

      {/* Category tabs */}
      <div
        role="group"
        aria-label={t('pass.title')}
        className="mx-3 mt-1.5 grid shrink-0 grid-cols-2 gap-1 rounded-2xl bg-slate-200/60 p-1"
      >
        {(
          [
            { key: 'ic_card', emoji: '💳', label: 'pass.tabIc' },
            { key: 'rail_pass', emoji: '🚆', label: 'pass.tabRail' },
          ] as const
        ).map(({ key, emoji, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={category === key}
            onClick={() => setCategory(key)}
            className={`min-h-9 rounded-xl px-2 text-[13px] font-bold whitespace-nowrap transition-colors ${FOCUS_RING} ${
              category === key
                ? 'bg-white text-violet-900 shadow-sm'
                : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
            }`}
          >
            <span aria-hidden>{emoji} </span>
            {t(label)}
          </button>
        ))}
      </div>

      {/* Country filter */}
      <div className="mx-3 mt-1.5 flex shrink-0 items-center justify-between gap-1.5">
        <div role="group" aria-label={t('pass.filterAll')} className="flex gap-1">
          {(
            [
              { key: 'all', label: t('pass.filterAll') },
              { key: 'japan', label: `🇯🇵 ${t('country.japan')}` },
              { key: 'korea', label: `🇰🇷 ${t('country.korea')}` },
            ] as const
          ).map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={country === key}
              onClick={() => setCountry(key)}
              className={`min-h-7 rounded-full px-2.5 text-xs font-bold whitespace-nowrap transition-colors ${FOCUS_RING} ${
                country === key
                  ? 'bg-slate-800 text-white'
                  : 'bg-slate-200/60 text-slate-700 hover:bg-slate-300/60'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {activePass && (
          <button
            type="button"
            onClick={() => onSelectPass(null)}
            className={`flex min-h-7 items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 text-xs font-bold whitespace-nowrap text-slate-700 transition-colors hover:bg-slate-100 ${FOCUS_RING}`}
          >
            <EyeOff className="size-3.5" aria-hidden />
            {t('pass.clearOverlay')}
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3 [scrollbar-width:thin]">
        {/* Smart itinerary recommendations */}
        {recommendations.length > 0 ? (
          <div className="rounded-2xl border border-violet-200/80 bg-linear-to-br from-violet-50/90 to-sky-50/60 p-2.5">
            <p className="flex items-center gap-1 text-xs font-extrabold text-violet-950">
              <Sparkles className="size-3.5 text-violet-600" aria-hidden />
              {t('pass.recommendedTitle')}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {recommendations.map(({ pass, verdict }) => {
                const isSelected = activePass?.id === pass.id;
                return (
                  <button
                    key={pass.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleChoose(pass)}
                    className={`flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-bold whitespace-nowrap transition-all ${FOCUS_RING} ${
                      isSelected
                        ? 'text-white shadow-md'
                        : 'border-white/90 bg-white/90 text-slate-800 hover:bg-white'
                    }`}
                    style={
                      isSelected
                        ? { backgroundColor: pass.color, borderColor: pass.color }
                        : undefined
                    }
                  >
                    <span aria-hidden>{pass.emoji}</span>
                    <span>{pass.shortName[locale]}</span>
                    {!isSelected && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${VERDICT_STYLE[verdict]}`}
                      >
                        {t(`pass.verdict.${verdict}`)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          trip.items.length === 0 && (
            <p className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 px-3 py-2 text-xs leading-relaxed break-keep text-slate-600">
              <span aria-hidden>💡 </span>
              {t('pass.emptyTripHint')}
            </p>
          )
        )}

        {/* Active Pass Detail & Trip Fit Card */}
        {activePass && activeAnalysis && (
          <div
            className="space-y-2.5 rounded-2xl border-2 bg-white p-3 shadow-sm"
            style={{ borderColor: activePass.color }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-extrabold text-white"
                    style={{ backgroundColor: activePass.color }}
                  >
                    <span aria-hidden>{activePass.emoji}</span>
                    {t('pass.showingOnMap')}
                  </span>
                  {trip.items.length > 0 && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-extrabold ${VERDICT_STYLE[activeAnalysis.verdict]}`}
                    >
                      {t(`pass.verdict.${activeAnalysis.verdict}`)}
                    </span>
                  )}
                </div>
                <h3 className="mt-1.5 text-sm leading-snug font-extrabold break-keep text-slate-950">
                  {activePass.name[locale]}
                </h3>
                <p className="mt-0.5 text-xs font-bold text-slate-600">
                  {activePass.priceSummary[locale]}
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed break-keep text-slate-700">
              {activePass.summary[locale]}
            </p>

            {/* Zone color key */}
            {hasInteropZones && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700">
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block size-2.5 rounded-full"
                    style={{ backgroundColor: activePass.color }}
                  />
                  {t('pass.homeZone')}
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block size-2.5 rounded-full border border-dashed"
                    style={{
                      backgroundColor: `${activePass.interopColor ?? activePass.color}55`,
                      borderColor: activePass.interopColor ?? activePass.color,
                    }}
                  />
                  {t('pass.interopZone')}
                </span>
              </div>
            )}

            {/* Trip coverage metrics */}
            {trip.items.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-slate-200/80 bg-slate-50/90 p-2.5">
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-bold text-slate-800 tabular-nums">
                  <div className="truncate rounded-lg bg-white px-2 py-1.5 shadow-2xs">
                    📍{' '}
                    {t('pass.stopsCovered', {
                      covered: activeAnalysis.coveredStops,
                      total: activeAnalysis.totalStops,
                    })}
                  </div>
                  <div className="truncate rounded-lg bg-white px-2 py-1.5 shadow-2xs">
                    🚆{' '}
                    {t('pass.legsCovered', {
                      covered: activeAnalysis.coveredTransitLegs,
                      total: activeAnalysis.totalTransitLegs,
                    })}
                  </div>
                </div>

                {activeAnalysis.passPriceKRW > 0 && activeAnalysis.coveredCostKRW > 0 && (
                  <p className="text-[11px] font-bold text-violet-900 tabular-nums">
                    💴{' '}
                    {t('pass.valueCompare', {
                      spent: formatKRW(activeAnalysis.coveredCostKRW),
                      price: formatKRW(activeAnalysis.passPriceKRW),
                    })}
                  </p>
                )}

                {activeAnalysis.crossZoneWarnings > 0 && (
                  <p className="flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] leading-relaxed font-semibold break-keep text-amber-950">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600" aria-hidden />
                    <span>
                      {t('pass.crossZoneWarn', { count: activeAnalysis.crossZoneWarnings })}
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* Included rules */}
            <div>
              <p className="flex items-center gap-1 text-xs font-extrabold text-emerald-900">
                <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden />
                {t('pass.included')}
              </p>
              <ul className="mt-1 space-y-1 pl-1 text-xs leading-relaxed break-keep text-slate-700">
                {activePass.includedRules[locale].map((rule, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="mt-1 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <span>{rule}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Caveats */}
            <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-2.5">
              <p className="flex items-center gap-1 text-xs font-extrabold text-amber-950">
                <AlertTriangle className="size-3.5 text-amber-600" aria-hidden />
                {t('pass.caveats')}
              </p>
              <ul className="mt-1 space-y-1 pl-0.5 text-xs leading-relaxed break-keep text-amber-950/90">
                {activePass.caveats[locale].map((caveat, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="mt-1 size-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{caveat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <PassBookingBar pass={activePass} />

            <a
              href={activePass.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center gap-1 text-xs font-bold text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900 ${FOCUS_RING}`}
            >
              {t('pass.officialInfo')}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          </div>
        )}

        {/* Selectable cards/passes list */}
        <div className="space-y-1.5">
          {filteredPasses.map((pass) => {
            const isSelected = activePass?.id === pass.id;
            const analysis = analysisById.get(pass.id);
            return (
              <button
                key={pass.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleChoose(pass)}
                className={`flex w-full items-start gap-2.5 rounded-2xl border p-2.5 text-left transition-all ${FOCUS_RING} ${
                  isSelected
                    ? 'bg-white shadow-md'
                    : 'border-slate-200/80 bg-white/80 hover:border-slate-300 hover:bg-white'
                }`}
                style={
                  isSelected
                    ? { borderColor: pass.color, boxShadow: `0 0 0 1.5px ${pass.color}` }
                    : undefined
                }
              >
                <span
                  aria-hidden
                  className="grid size-9 shrink-0 place-items-center rounded-xl text-lg text-white shadow-xs"
                  style={{ backgroundColor: pass.color }}
                >
                  {pass.emoji}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[13px] font-extrabold text-slate-900">
                      {pass.shortName[locale]}
                    </span>
                    {trip.items.length > 0 && analysis && (
                      <span
                        className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-extrabold ${VERDICT_STYLE[analysis.verdict]}`}
                      >
                        {t(`pass.verdict.${analysis.verdict}`)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 line-clamp-1 text-[11px] font-semibold text-slate-600">
                    {pass.priceSummary[locale]}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                    {pass.summary[locale]}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
