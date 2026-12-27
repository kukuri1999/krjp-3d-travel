import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { getDayColor, TRANSPORT_META } from '../../data/presets';
import { localizedLabel, useLocale } from '../../i18n/LocaleContext';
import type { ItineraryItem, Locale, TripData } from '../../types/trip';
import { formatJPY, formatKRW, toJPY, toKRW } from '../../utils/storage';
import { computeHaversineKm, formatDistance, getItemLatLng } from '../../utils/streetRouting';
import { getWeatherForStop, WEATHER_META } from '../../utils/weather';
import type { RegionalWeatherSnapshot } from '../../utils/weather';
import { CHECKLIST_GROUPS } from './BudgetPanel';

export interface PrintSummaryModalProps {
  isOpen: boolean;
  trip: TripData;
  weatherSnapshot?: RegionalWeatherSnapshot | null;
  weatherHourIndex?: number;
  onClose: () => void;
}

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
/** Browsers leave out background colours in print unless told otherwise. */
const KEEP_COLORS = '[print-color-adjust:exact]';
const TWO_COLUMNS = 'grid grid-cols-1 gap-3 sm:grid-cols-2 print:grid-cols-2';

/** e.g. "4. 8. (수)" for a day of the trip, or an empty string while the dates are open. */
function formatTripDay(startDate: string, day: number, locale: Locale): string {
  const date = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + day - 1);
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  }).format(date);
}

function formatCost({ cost, currency }: ItineraryItem): string {
  return currency === 'KRW' ? formatKRW(cost) : formatJPY(cost);
}

/** The whole trip as a booklet to print or save as a PDF. */
export function PrintSummaryModal({ isOpen, ...props }: PrintSummaryModalProps) {
  // Outside the app's root, whose fixed height would cut the booklet off after one page.
  return isOpen ? createPortal(<PrintDialog {...props} />, document.body) : null;
}

function PrintDialog({
  trip,
  weatherSnapshot = null,
  weatherHourIndex = 0,
  onClose,
}: Omit<PrintSummaryModalProps, 'isOpen'>) {
  const { t } = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={(event) => {
        // StrictMode's effect replay also fires this event, but then the dialog is open again.
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="print-sheet-root fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-slate-900/35 p-3 backdrop-blur-sm backdrop:bg-transparent open:grid sm:p-6 print:absolute print:h-auto print:overflow-visible print:bg-white print:p-0 print:backdrop-blur-none print:open:block"
    >
      <div className="flex max-h-full min-h-0 w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/70 bg-slate-100 text-slate-700 shadow-2xl print:block print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:bg-white print:shadow-none">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-200/80 bg-white/95 py-3 pr-3 pl-5 print:hidden">
          <h2
            id={headingId}
            className="min-w-0 flex-1 text-lg font-extrabold tracking-tight break-keep text-slate-900"
          >
            {t('print.title')}
          </h2>
          <button
            type="button"
            onClick={() => window.print()}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-rose-700 max-sm:order-last max-sm:mr-2 max-sm:w-full ${FOCUS_RING}`}
          >
            <Printer className="size-4 shrink-0" aria-hidden />
            {t('print.action')}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            title={t('common.close')}
            className={`grid size-10 shrink-0 place-items-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 ${FOCUS_RING}`}
          >
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain sm:p-6 print:overflow-visible print:p-0">
          <Booklet
            trip={trip}
            weatherSnapshot={weatherSnapshot}
            weatherHourIndex={weatherHourIndex}
          />
        </div>
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------------
// Booklet
// ---------------------------------------------------------------------------

function Booklet({
  trip,
  weatherSnapshot,
  weatherHourIndex,
}: {
  trip: TripData;
  weatherSnapshot: RegionalWeatherSnapshot | null;
  weatherHourIndex: number;
}) {
  const { t } = useLocale();
  const { items, startDate, dayCount, dayThemes, checklist } = trip;
  const flights = items.filter(({ category, flightMeta }) => category === 'flight' || flightMeta);
  const hotels = items.filter(({ category, hotelMeta }) => category === 'hotel' || hotelMeta);

  return (
    <article
      id="trip-print-sheet"
      className="space-y-7 bg-white px-5 py-6 text-sm leading-relaxed text-slate-800 sm:rounded-xl sm:px-8 sm:shadow-sm print:rounded-none print:p-0 print:shadow-none"
    >
      <TripHeader trip={trip} />

      <Section title={t('print.reservations')} emoji="🎫">
        {flights.length + hotels.length === 0 ? (
          <p className="text-slate-600">{t('print.noReservations')}</p>
        ) : (
          <div className={TWO_COLUMNS}>
            {flights.map((item) => (
              <FlightCard key={item.id} item={item} startDate={startDate} />
            ))}
            {hotels.map((item) => (
              <HotelCard key={item.id} item={item} startDate={startDate} />
            ))}
          </div>
        )}
      </Section>

      <Section title={t('print.timetable')} emoji="🗓️">
        <div className="space-y-5">
          {Array.from({ length: dayCount }, (_, index) => (
            <DayTimetable
              key={index}
              day={index + 1}
              startDate={startDate}
              theme={dayThemes?.[index + 1]}
              items={items}
              weatherSnapshot={weatherSnapshot}
              weatherHourIndex={weatherHourIndex}
            />
          ))}
        </div>
        {weatherSnapshot && (
          <p className="mt-3 text-xs text-slate-500">{t('weather.attribution')}</p>
        )}
      </Section>

      {checklist.length > 0 && (
        <Section title={t('print.checklist')} emoji="✅">
          <div className={TWO_COLUMNS}>
            {CHECKLIST_GROUPS.map(({ key, emoji }) => {
              const group = checklist.filter(({ category }) => category === key);
              if (group.length === 0) return null;
              return (
                <section key={key} className="break-inside-avoid">
                  <h4 className="mb-1 font-bold text-slate-900">
                    <span aria-hidden>{emoji}</span> {t(`checklist.${key}`)}
                  </h4>
                  <ul className="space-y-1">
                    {group.map(({ id, text, checked }) => (
                      <li key={id} className="flex gap-2">
                        <span className="shrink-0 font-mono font-bold whitespace-pre text-slate-900">
                          {checked ? '[✓]' : '[ ]'}
                        </span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </Section>
      )}
    </article>
  );
}

function Section({
  title,
  emoji,
  children,
}: {
  title: string;
  emoji: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-3 break-after-avoid border-b-2 border-slate-800 pb-1 text-base font-extrabold text-slate-900">
        <span aria-hidden>{emoji}</span> {title}
      </h3>
      {children}
    </section>
  );
}

function TripHeader({ trip }: { trip: TripData }) {
  const { t } = useLocale();
  const { title, subtitle, startDate, endDate, dayCount, items, exchangeRate, travelers = 1 } = trip;
  const formatDate = (date: string) => date.replaceAll('-', '.') || t('trip.dateUndecided');

  const totalKRW = items.reduce(
    (sum, { cost, currency }) => sum + toKRW(cost, currency, exchangeRate),
    0,
  );
  const totalJPY = toJPY(totalKRW, 'KRW', exchangeRate);

  return (
    <header
      className={`break-inside-avoid rounded-2xl border border-rose-200 bg-rose-50 p-5 ${KEEP_COLORS}`}
    >
      <h1 className="text-2xl font-extrabold tracking-tight break-keep [overflow-wrap:anywhere] text-slate-900">
        {title}
      </h1>
      {subtitle && (
        <p className="mt-0.5 break-keep [overflow-wrap:anywhere] text-slate-600">{subtitle}</p>
      )}
      <p className="mt-2 font-semibold break-keep text-slate-800 tabular-nums">
        {[
          startDate || endDate
            ? `${formatDate(startDate)} ~ ${formatDate(endDate)}`
            : t('trip.dateUndecided'),
          dayCount === 1
            ? t('trip.dayTrip')
            : t('trip.duration', { nights: dayCount - 1, days: dayCount }),
          t('budget.travelerUnit', { count: travelers }),
        ].join(' · ')}
      </p>

      <h2 className="mt-4 border-t border-rose-200 pt-3 text-xs font-bold text-slate-600">
        {t('print.budgetSummary')}
      </h2>
      <dl className="mt-1 flex flex-wrap gap-x-10 gap-y-2 tabular-nums">
        <BudgetFigure label={t('budget.total')} krw={totalKRW} jpy={totalJPY} />
        {travelers > 1 && (
          <BudgetFigure
            label={t('budget.perPerson')}
            krw={totalKRW / travelers}
            jpy={totalJPY / travelers}
          />
        )}
      </dl>
      <p className="mt-2 text-xs text-slate-600 tabular-nums">
        {t('budget.rate')}: {t('budget.ratePrefix')} {exchangeRate}
        {t('budget.rateSuffix')}
      </p>
    </header>
  );
}

function BudgetFigure({ label, krw, jpy }: { label: string; krw: number; jpy: number }) {
  const { t } = useLocale();
  return (
    <div>
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd className="text-lg font-extrabold text-slate-900">
        {formatKRW(krw)}{' '}
        <span className="text-sm font-semibold text-slate-600">
          {t('budget.approx', { amount: formatJPY(jpy) })}
        </span>
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reservations
// ---------------------------------------------------------------------------

interface ReservationProps {
  item: ItineraryItem;
  startDate: string;
}

function ReservationCard({
  item,
  startDate,
  emoji,
  title,
  rows,
  children,
}: ReservationProps & {
  emoji: string;
  title: string;
  /** Rows without a value are left out. */
  rows: [label: string, value: string | undefined][];
  children?: ReactNode;
}) {
  const { locale, t } = useLocale();
  return (
    <section className="break-inside-avoid rounded-xl border border-slate-300 p-3">
      <p className="text-xs font-semibold text-slate-600 tabular-nums">
        {[
          t('day.short', { day: item.day }),
          formatTripDay(startDate, item.day, locale),
          item.time,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <h4 className="font-bold break-keep [overflow-wrap:anywhere] text-slate-900">
        <span aria-hidden>{emoji}</span> {title}
      </h4>
      {children}
      <dl className="mt-1.5 space-y-0.5 text-xs">
        {rows.map(
          ([label, value]) =>
            value && (
              <div key={label} className="flex gap-2">
                <dt className="w-20 shrink-0 text-slate-600">{label}</dt>
                <dd className="min-w-0 font-semibold [overflow-wrap:anywhere] text-slate-900 tabular-nums">
                  {value}
                </dd>
              </div>
            ),
        )}
      </dl>
    </section>
  );
}

function FlightCard({ item, startDate }: ReservationProps) {
  const { t } = useLocale();
  const { flightMeta } = item;
  const { airline, flightNumber, departureCode, arrivalCode, departureTime, terminal } =
    flightMeta ?? {};
  const name = [airline, flightNumber].filter(Boolean).join(' ');

  return (
    <ReservationCard
      item={item}
      startDate={startDate}
      emoji="✈️"
      title={name || item.title}
      rows={[
        // The time of an item with flight details is the arrival, otherwise it can be anything.
        [t('flight.departureTime'), departureTime],
        [t('flight.arrivalTime'), flightMeta && item.time],
        [t('flight.terminal'), terminal],
        [t('modal.place'), item.locationName],
        [t('flight.fare'), item.cost > 0 ? formatCost(item) : undefined],
      ]}
    >
      {(departureCode || arrivalCode) && (
        <p className="text-xl font-extrabold tracking-wide text-sky-800">
          {[departureCode, arrivalCode].filter(Boolean).join(' → ')}
        </p>
      )}
    </ReservationCard>
  );
}

function HotelCard({ item, startDate }: ReservationProps) {
  const { locale, t } = useLocale();
  const { checkIn, checkOut, nights, confirmationCode, address } = item.hotelMeta ?? {};
  /** The date is only known on the day of arrival, or if the number of nights is. */
  const withDate = (day: number | undefined, time: string | undefined) =>
    [day && formatTripDay(startDate, day, locale), time].filter(Boolean).join(' ');

  return (
    <ReservationCard
      item={item}
      startDate={startDate}
      emoji="🏨"
      title={item.locationName || item.title}
      rows={[
        [t('hotel.checkIn'), checkIn && withDate(item.day, checkIn)],
        [t('hotel.checkOut'), withDate(nights && item.day + nights, checkOut)],
        [
          t('hotel.nights'),
          nights
            ? locale === 'en' && nights === 1
              ? '1 night'
              : t('hotel.nightsValue', { nights })
            : undefined,
        ],
        [t('hotel.confirmationCode'), confirmationCode],
        [t('hotel.address'), address],
        [t('modal.budget'), item.cost > 0 ? formatCost(item) : undefined],
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
// Timetable
// ---------------------------------------------------------------------------

function DayTimetable({
  day,
  startDate,
  theme,
  items,
  weatherSnapshot,
  weatherHourIndex,
}: {
  day: number;
  startDate: string;
  theme: string | undefined;
  /** The whole trip, as the first leg of a day starts at the last stop of an earlier one. */
  items: ItineraryItem[];
  weatherSnapshot: RegionalWeatherSnapshot | null;
  weatherHourIndex: number;
}) {
  const { locale, t } = useLocale();
  const stops = items.flatMap((item, index) =>
    item.day === day ? [{ item, previous: items[index - 1] as ItineraryItem | undefined }] : [],
  );

  return (
    <section>
      <h4 className="flex break-after-avoid flex-wrap items-center gap-x-2 gap-y-1 font-bold text-slate-900">
        <span
          className={`rounded-lg px-2 py-0.5 text-xs font-extrabold text-slate-950 ${KEEP_COLORS}`}
          style={{ backgroundColor: getDayColor(day) }}
        >
          {t('day.short', { day })}
        </span>
        <span className="tabular-nums">{formatTripDay(startDate, day, locale)}</span>
        {theme && <span className="break-keep">{theme}</span>}
      </h4>
      {stops.length === 0 ? (
        <p className="mt-1.5 text-slate-600">{t('day.empty')}</p>
      ) : (
        <ol className="mt-1.5 divide-y divide-slate-200 border-y border-slate-300">
          {stops.map(({ item, previous }) => (
            <TimetableRow
              key={item.id}
              item={item}
              previous={previous}
              startDate={startDate}
              weatherSnapshot={weatherSnapshot}
              weatherHourIndex={weatherHourIndex}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function TimetableRow({
  item,
  previous,
  startDate,
  weatherSnapshot,
  weatherHourIndex,
}: {
  item: ItineraryItem;
  previous: ItineraryItem | undefined;
  startDate: string;
  weatherSnapshot: RegionalWeatherSnapshot | null;
  weatherHourIndex: number;
}) {
  const { locale, t } = useLocale();
  const transport = TRANSPORT_META[item.transport];
  const distance =
    previous &&
    formatDistance(computeHaversineKm(getItemLatLng(previous), getItemLatLng(item)), locale);
  const weather = getWeatherForStop(weatherSnapshot, item, startDate, weatherHourIndex);

  return (
    <li className="grid break-inside-avoid grid-cols-[3.75rem_minmax(0,1fr)_auto] gap-x-3 py-2">
      <span className="font-bold break-keep text-slate-900 tabular-nums">
        {item.time || t('item.timeUndecided')}
      </span>
      <div className="[overflow-wrap:anywhere]">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-bold break-keep text-slate-900">
          <span>{item.title}</span>
          {weather && (
            <span
              className={`rounded-full bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-900 tabular-nums ${KEEP_COLORS}`}
            >
              {WEATHER_META[weather.condition].emoji} {Math.round(weather.tempC)}°C ·{' '}
              {t(`weather.${weather.condition}`)}
            </span>
          )}
        </p>
        <p className="text-xs break-keep text-slate-700">
          <span aria-hidden>📍</span> {item.locationName}
        </p>
        <p className="text-xs break-keep text-slate-600">
          <span aria-hidden>{transport.emoji}</span>{' '}
          {[item.routeSummary || localizedLabel(transport, locale), distance]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {item.memo && (
          <p className="mt-1 text-xs break-keep whitespace-pre-line text-slate-700">{item.memo}</p>
        )}
      </div>
      <span className="text-right font-semibold whitespace-nowrap text-slate-900 tabular-nums">
        {item.cost > 0 ? formatCost(item) : t('item.free')}
      </span>
    </li>
  );
}
