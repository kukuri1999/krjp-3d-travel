import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  CarTaxiFront,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Info,
  Pencil,
  Plus,
  ShieldCheck,
  Ticket,
  X,
} from 'lucide-react';
import { PRESET_LOCATIONS, REGION_META } from '../../data/presets';
import { useLocale } from '../../i18n/LocaleContext';
import type { DayNumber, ItineraryItem, TripData } from '../../types/trip';
import { buildGoogleMapsPlaceUrl } from '../../utils/geo';
import { copyToClipboard } from '../../utils/shareUrl';
import { sortItemsByDayAndOrder } from '../../utils/storage';
import { getItemLatLng } from '../../utils/streetRouting';
import { analyzeTripHealth } from '../../utils/tripHealth';
import type { HealthSeverity, TripHealthIssue } from '../../utils/tripHealth';
import { ContextualBookingBar, TravelEssentialsCard } from './AffiliateLinks';
import { formatFlight } from './ItineraryPanel';

export interface TripHubModalProps {
  isOpen: boolean;
  trip: TripData;
  initialTab?: 'health' | 'vault';
  onClose: () => void;
  onSortDayByTime: (day: DayNumber) => void;
  onEditItem: (item: ItineraryItem) => void;
  onSelectItem: (item: ItineraryItem) => void;
  onAddHotel: () => void;
  onOpenTaxiCard: (item: ItineraryItem) => void;
  onCopied?: (label: string) => void;
}

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';

const SEVERITY_STYLE: Record<HealthSeverity, string> = {
  error: 'border-rose-200 bg-rose-50/90 text-rose-950',
  warning: 'border-amber-200 bg-amber-50/90 text-amber-950',
  tip: 'border-sky-200 bg-sky-50/80 text-sky-950',
};

/** Looks up the local-language name (Japanese for Japan stops, Korean for Korea stops) for taxi drivers. */
function getLocalTaxiName(item: ItineraryItem): { primary: string; secondary?: string } {
  const isJapan = REGION_META[item.region].country === 'japan';
  const preset = PRESET_LOCATIONS.find(
    (p) =>
      p.name === item.locationName ||
      p.nameEn === item.locationName ||
      p.nameJa === item.locationName ||
      (item.lat !== undefined &&
        item.lng !== undefined &&
        Math.abs(p.lat - item.lat) < 0.001 &&
        Math.abs(p.lng - item.lng) < 0.001),
  );
  if (preset) {
    const local = isJapan ? preset.nameJa : preset.name;
    return {
      primary: local,
      secondary: local !== item.locationName ? item.locationName : preset.nameEn,
    };
  }
  return { primary: item.locationName };
}

export function TripHubModal({ isOpen, ...props }: TripHubModalProps) {
  return isOpen ? <TripHubDialog {...props} /> : null;
}

function TripHubDialog({
  trip,
  initialTab = 'health',
  onClose,
  onSortDayByTime,
  onEditItem,
  onSelectItem,
  onAddHotel,
  onOpenTaxiCard,
  onCopied,
}: Omit<TripHubModalProps, 'isOpen'>) {
  const { locale, t } = useLocale();
  const [tab, setTab] = useState<'health' | 'vault'>(initialTab);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const report = useMemo(() => analyzeTripHealth(trip, locale), [trip, locale]);
  const sorted = useMemo(() => sortItemsByDayAndOrder(trip.items), [trip.items]);
  const flights = useMemo(
    () => sorted.filter((i) => i.category === 'flight' || i.flightMeta),
    [sorted],
  );
  const hotels = useMemo(
    () => sorted.filter((i) => i.category === 'hotel' || i.hotelMeta),
    [sorted],
  );

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    onCopied?.(text);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
  };

  const handleFixIssue = (issue: TripHealthIssue) => {
    if (issue.fixAction === 'sort_day' && issue.day) {
      onSortDayByTime(issue.day);
      return;
    }
    if (issue.fixAction === 'add_hotel') {
      onClose();
      onAddHotel();
      return;
    }
    if (issue.itemId) {
      const target = trip.items.find((i) => i.id === issue.itemId);
      if (!target) return;
      onClose();
      if (issue.fixAction === 'edit_item') onEditItem(target);
      else onSelectItem(target);
    }
  };

  const scoreColor =
    report.score >= 90 ? 'text-emerald-700' : report.score >= 70 ? 'text-amber-700' : 'text-rose-700';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-slate-900/35 p-3 backdrop-blur-sm backdrop:bg-transparent open:grid sm:p-6"
    >
      <div className="flex max-h-full min-h-0 w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/96 text-slate-700 shadow-2xl">
        <header className="border-b border-slate-200/80 px-5 pt-3 pb-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id={headingId} className="text-lg font-extrabold tracking-tight text-slate-900">
              <span aria-hidden>🧭</span> {t('hub.title')}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className={`-mr-2 grid size-10 place-items-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 ${FOCUS_RING}`}
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div
            role="group"
            aria-label={t('hub.title')}
            className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-slate-200/60 p-1"
          >
            <button
              type="button"
              aria-pressed={tab === 'health'}
              onClick={() => setTab('health')}
              className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-bold transition-colors ${FOCUS_RING} ${
                tab === 'health'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="size-4 text-emerald-600" aria-hidden />
              {t('hub.tabHealth')}
              {report.errors + report.warnings > 0 && (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-extrabold text-amber-900 tabular-nums">
                  {report.errors + report.warnings}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={tab === 'vault'}
              onClick={() => setTab('vault')}
              className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-bold transition-colors ${FOCUS_RING} ${
                tab === 'vault'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Ticket className="size-4 text-sky-600" aria-hidden />
              {t('hub.tabVault')}
              <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-bold text-slate-700 tabular-nums">
                {flights.length + hotels.length}
              </span>
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-5">
          {tab === 'health' && (
            <>
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-xs font-bold text-slate-500">{t('hub.scoreLabel')}</p>
                  <p className={`text-3xl font-extrabold tabular-nums ${scoreColor}`}>
                    {report.score}
                    <span className="text-base font-bold text-slate-400"> / 100</span>
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5 text-xs font-bold tabular-nums">
                  <span className="rounded-full bg-rose-100 px-2.5 py-1 text-rose-800">
                    {t('hub.errors', { count: report.errors })}
                  </span>
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-900">
                    {t('hub.warnings', { count: report.warnings })}
                  </span>
                  <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sky-800">
                    {t('hub.tips', { count: report.tips })}
                  </span>
                </div>
              </div>

              {report.issues.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-8 text-center">
                  <CheckCircle2 className="size-10 text-emerald-600" aria-hidden />
                  <p className="text-base font-extrabold text-emerald-950">{t('hub.allClear')}</p>
                  <p className="text-xs break-keep text-emerald-800">{t('hub.allClearHint')}</p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {report.issues.map((issue) => (
                    <li
                      key={issue.id}
                      className={`rounded-2xl border p-3 ${SEVERITY_STYLE[issue.severity]}`}
                    >
                      <div className="flex items-start gap-2.5">
                        {issue.severity === 'error' ? (
                          <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden />
                        ) : issue.severity === 'warning' ? (
                          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
                        ) : (
                          <Info className="mt-0.5 size-4 shrink-0 text-sky-600" aria-hidden />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-extrabold break-keep">{issue.title}</p>
                          <p className="mt-0.5 text-xs leading-relaxed break-keep opacity-90">
                            {issue.detail}
                          </p>
                          {issue.fixAction && (
                            <button
                              type="button"
                              onClick={() => handleFixIssue(issue)}
                              className={`mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-bold text-slate-900 shadow-2xs transition-colors hover:bg-slate-100 ${FOCUS_RING}`}
                            >
                              {issue.fixAction === 'sort_day' && (
                                <>
                                  <ArrowUpDown className="size-3.5 text-rose-600" aria-hidden />
                                  {t('hub.fixSortDay')}
                                </>
                              )}
                              {issue.fixAction === 'edit_item' && (
                                <>
                                  <Pencil className="size-3.5 text-sky-600" aria-hidden />
                                  {t('hub.fixEdit')}
                                </>
                              )}
                              {issue.fixAction === 'add_hotel' && (
                                <>
                                  <Plus className="size-3.5 text-indigo-600" aria-hidden />
                                  {t('quickAdd.hotel')}
                                </>
                              )}
                              {issue.fixAction === 'jump_item' && (
                                <>
                                  <ExternalLink className="size-3.5 text-sky-600" aria-hidden />
                                  {t('hub.fixJump')}
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {tab === 'vault' && (
            <>
              {flights.length === 0 && hotels.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
                  <p className="text-sm font-bold text-slate-700">{t('print.noReservations')}</p>
                  <p className="mt-1 text-xs break-keep text-slate-500">{t('hub.vaultEmptyHint')}</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {flights.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">
                        ✈️ {t('modal.kindFlight')} ({flights.length})
                      </h3>
                      {flights.map((item) => {
                        const summary = item.flightMeta ? formatFlight(item.flightMeta) : item.title;
                        return (
                          <div
                            key={item.id}
                            className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-sky-800 tabular-nums">
                                  Day {item.day} ·{' '}
                                  {[
                                    item.flightMeta?.departureTime &&
                                      t('item.departs', { time: item.flightMeta.departureTime }),
                                    item.time && t('item.arrives', { time: item.time }),
                                  ]
                                    .filter(Boolean)
                                    .join(' → ')}
                                </p>
                                <p className="mt-0.5 text-sm font-extrabold break-keep text-slate-950">
                                  {summary || item.title}
                                </p>
                                <p className="mt-0.5 text-xs text-slate-600">
                                  📍 {item.locationName}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onEditItem(item);
                                }}
                                aria-label={t('common.edit')}
                                className={`grid size-8 shrink-0 place-items-center rounded-lg bg-white text-slate-600 shadow-2xs hover:text-slate-950 ${FOCUS_RING}`}
                              >
                                <Pencil className="size-3.5" aria-hidden />
                              </button>
                            </div>
                            <ContextualBookingBar
                              item={item}
                              tripStartDate={trip.startDate}
                              travelers={trip.travelers}
                              className="mt-2"
                            />
                          </div>
                        );
                      })}
                    </section>
                  )}

                  {hotels.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="text-xs font-extrabold tracking-wide text-slate-500 uppercase">
                        🏨 {t('modal.kindHotel')} ({hotels.length})
                      </h3>
                      {hotels.map((item) => {
                        const hm = item.hotelMeta;
                        return (
                          <div
                            key={item.id}
                            className="space-y-2 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-indigo-800 tabular-nums">
                                  Day {item.day}
                                  {hm?.nights ? ` · ${t('item.nights', { nights: hm.nights })}` : ''}
                                  {hm?.checkIn ? ` · ${t('item.checkIn', { time: hm.checkIn })}` : ''}
                                  {hm?.checkOut ? ` · ${t('item.checkOut', { time: hm.checkOut })}` : ''}
                                </p>
                                <p className="mt-0.5 text-sm font-extrabold break-keep text-slate-950">
                                  {item.locationName}
                                </p>
                                {hm?.address && (
                                  <p className="mt-0.5 text-xs break-words text-slate-700 select-text">
                                    {hm.address}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onEditItem(item);
                                }}
                                aria-label={t('common.edit')}
                                className={`grid size-8 shrink-0 place-items-center rounded-lg bg-white text-slate-600 shadow-2xs hover:text-slate-950 ${FOCUS_RING}`}
                              >
                                <Pencil className="size-3.5" aria-hidden />
                              </button>
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {hm?.confirmationCode && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(`ref-${item.id}`, hm.confirmationCode!)}
                                  className={`flex min-h-8 items-center gap-1 rounded-xl border border-indigo-200 bg-white px-2.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100/60 ${FOCUS_RING}`}
                                >
                                  {copiedKey === `ref-${item.id}` ? (
                                    <Check className="size-3.5 text-emerald-600" aria-hidden />
                                  ) : (
                                    <Copy className="size-3.5" aria-hidden />
                                  )}
                                  {t('item.confirmationCode', { code: hm.confirmationCode })}
                                </button>
                              )}
                              {hm?.address && (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(`addr-${item.id}`, hm.address!)}
                                  className={`flex min-h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 ${FOCUS_RING}`}
                                >
                                  {copiedKey === `addr-${item.id}` ? (
                                    <Check className="size-3.5 text-emerald-600" aria-hidden />
                                  ) : (
                                    <Copy className="size-3.5" aria-hidden />
                                  )}
                                  {t('hub.copyAddress')}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenTaxiCard(item)}
                                className={`flex min-h-8 items-center gap-1 rounded-xl bg-amber-400 px-2.5 text-xs font-extrabold text-slate-950 shadow-2xs hover:bg-amber-300 ${FOCUS_RING}`}
                              >
                                <CarTaxiFront className="size-3.5" aria-hidden />
                                {t('taxi.button')}
                              </button>
                            </div>
                            <ContextualBookingBar
                              item={item}
                              tripStartDate={trip.startDate}
                              travelers={trip.travelers}
                              className="mt-2"
                            />
                          </div>
                        );
                      })}
                    </section>
                  )}
                </div>
              )}
              <TravelEssentialsCard items={trip.items} placement="trip_hub_vault" />
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Fullscreen High-Contrast Taxi Driver Card                                   */
/* -------------------------------------------------------------------------- */

const TAXI_GREETING: Record<'korea' | 'japan', { local: string; phonetic: string }> = {
  japan: {
    local: '運転手さん、こちらまでお願いします',
    phonetic: '운텐슈상, 코치라마데 오네가이시마스 · Please take me here',
  },
  korea: {
    local: '기사님, 여기로 가주세요',
    phonetic: 'Gisanim, yeogiro gajuseyo · 運転手さん、ここまでお願いします',
  },
};

export function TaxiCardDialog({
  item,
  onClose,
}: {
  item: ItineraryItem | null;
  onClose: () => void;
}) {
  return item ? <TaxiCardInner item={item} onClose={onClose} /> : null;
}

function TaxiCardInner({ item, onClose }: { item: ItineraryItem; onClose: () => void }) {
  const { locale, t } = useLocale();
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const country = REGION_META[item.region].country;
  const greeting = TAXI_GREETING[country];
  const { primary, secondary } = getLocalTaxiName(item);
  const [lat, lng] = getItemLatLng(item);
  const address = item.hotelMeta?.address;
  const copyPayload = [primary, address].filter(Boolean).join('\n');
  const mapsUrl = buildGoogleMapsPlaceUrl(item.googleQuery || primary, lat, lng, locale);

  const handleCopy = async () => {
    const ok = await copyToClipboard(copyPayload);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-slate-950/75 p-4 backdrop-blur-md backdrop:bg-transparent open:grid"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-3xl border-4 border-amber-400 bg-white text-slate-950 shadow-2xl">
        <div className="flex items-center justify-between gap-2 bg-amber-400 px-5 py-3">
          <div className="flex items-center gap-2 text-sm font-black tracking-tight text-slate-950">
            <CarTaxiFront className="size-5" aria-hidden />
            <span id={headingId}>{t('taxi.title')}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="grid size-9 place-items-center rounded-xl bg-slate-950/10 text-slate-950 hover:bg-slate-950/20"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div className="space-y-4 p-6 text-center">
          <div className="rounded-2xl bg-slate-100 px-4 py-3">
            <p className="text-lg font-extrabold break-keep text-slate-900">{greeting.local}</p>
            <p className="mt-0.5 text-xs font-medium text-slate-500">{greeting.phonetic}</p>
          </div>

          <div className="py-2">
            <p className="text-3xl leading-tight font-black tracking-tight break-keep text-slate-950 sm:text-4xl">
              {primary}
            </p>
            {secondary && (
              <p className="mt-1.5 text-base font-bold text-slate-500">{secondary}</p>
            )}
          </div>

          {address && (
            <div className="rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 py-3 text-left">
              <p className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                {t('hotel.address')}
              </p>
              <p className="mt-1 text-base leading-snug font-bold break-words text-slate-900 select-text">
                {address}
              </p>
            </div>
          )}

          <p className="font-mono text-xs font-semibold text-slate-500">
            GPS {lat.toFixed(5)}°N, {lng.toFixed(5)}°E
          </p>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={handleCopy}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900 hover:bg-slate-100 ${FOCUS_RING}`}
            >
              {copied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              {copied ? t('hub.copied') : t('hub.copyAddress')}
            </button>
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-sky-700 px-3 text-sm font-bold text-white hover:bg-sky-800 ${FOCUS_RING}`}
            >
              Google Maps <ExternalLink className="size-4" aria-hidden />
            </a>
          </div>
        </div>
      </div>
    </dialog>
  );
}
