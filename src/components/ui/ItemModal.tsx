import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeftRight, LoaderCircle, MapPin, Search, X } from 'lucide-react';
import {
  AIRPORT_PRESETS,
  CATEGORY_META,
  getDayColor,
  PRESET_LOCATIONS,
  REGION_META,
  TRANSPORT_META,
} from '../../data/presets';
import {
  localizedDescription,
  localizedLabel,
  localizedName,
  useLocale,
} from '../../i18n/LocaleContext';
import type { TranslateFn } from '../../i18n/LocaleContext';
import type { TranslationKey } from '../../i18n/translations';
import type {
  CategoryType,
  CurrencyCode,
  DayNumber,
  FlightMeta,
  HotelMeta,
  ItineraryItem,
  Locale,
  PresetLocation,
  RegionId,
  TransportType,
  TripData,
} from '../../types/trip';
import { searchKoreaJapanPlaces, sceneToLatLon } from '../../utils/geo';
import type { GeocodedPlace } from '../../utils/geo';
import { MAX_TRIP_DAYS } from '../../utils/storage';

export type ItemKind = 'general' | 'flight' | 'hotel';

export type NewItem = Omit<ItineraryItem, 'id'>;

/** What the form starts from: the item being edited, or a few defaults for a new one. */
export interface ItemDraft extends Partial<ItineraryItem> {
  /** Everything typed so far, while a spot is being picked on the map. */
  form?: FormState;
}

/** A chosen spot, with the Google Maps details that belong to it. */
interface ChosenPlace extends Pick<ItineraryItem, 'coords' | 'lat' | 'lng' | 'googleQuery'> {
  /** Name the Google query was made for. */
  name: string;
  /** Full address, known for search results only. */
  address?: string;
}

/** Null marks a value the form works out itself until the user types one. */
interface FormState {
  kind: ItemKind;
  day: DayNumber;
  time: string | null;
  title: string | null;
  /** Doubles as the hotel name. */
  locationName: string;
  region: RegionId;
  /** Null until a spot is chosen. Until then the stop sits at the region's default location. */
  place: ChosenPlace | null;
  transport: TransportType;
  routeSummary: string | null;
  category: CategoryType;
  categoryTouched: boolean;
  cost: string;
  currency: CurrencyCode | null;
  memo: string;

  departureCode: string;
  arrivalCode: string;
  airline: string;
  flightNumber: string;
  terminal: string;
  departureTime: string;
  arrivalTime: string;
  addDeparture: boolean;

  nights: string;
  checkIn: string;
  checkOut: string;
  confirmationCode: string;
  address: string;
}

type PatchForm = (patch: Partial<FormState>) => void;

export interface ItemModalProps {
  isOpen: boolean;
  mode: 'add' | 'edit';
  /** Form shown first when adding. When editing, the item decides. */
  initialMode?: ItemKind;
  initialItem: ItemDraft | null;
  pickedCoords?: { coords: [number, number, number]; region: RegionId } | null;
  dayCount: number;
  dayThemes?: TripData['dayThemes'];
  onClose: () => void;
  onSave: (item: NewItem, existingId?: string) => void;
  /** Saves items that belong together, in travel order. */
  onSaveMultiple: (items: NewItem[]) => void;
  onRequestMapPick: (currentDraft: ItemDraft) => void;
}

const KINDS = [
  { key: 'general', emoji: '📍', label: 'modal.kindGeneral' },
  { key: 'flight', emoji: '✈️', label: 'modal.kindFlight' },
  { key: 'hotel', emoji: '🏨', label: 'modal.kindHotel' },
] as const;

const HEADINGS = {
  add: { general: 'modal.addTitle', flight: 'flight.addTitle', hotel: 'hotel.addTitle' },
  edit: { general: 'modal.editTitle', flight: 'flight.editTitle', hotel: 'hotel.editTitle' },
} as const;

const SUBMIT_LABELS = {
  general: 'modal.addSubmit',
  flight: 'flight.submit',
  hotel: 'hotel.submit',
} as const;

const TRANSPORTS = Object.keys(TRANSPORT_META) as TransportType[];
const CATEGORIES = Object.keys(CATEGORY_META) as CategoryType[];
const REGIONS = Object.keys(REGION_META) as RegionId[];
const COUNTRIES = ['korea', 'japan'] as const;
const COUNTRY_FLAGS = { korea: '🇰🇷', japan: '🇯🇵' };

const CURRENCIES = [
  { key: 'JPY', label: 'modal.currencyJPY' },
  { key: 'KRW', label: 'modal.currencyKRW' },
] as const;

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
const INPUT = `h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-500 aria-invalid:border-rose-500 ${FOCUS_RING}`;
const PILL = `flex min-h-10 items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold whitespace-nowrap transition-colors ${FOCUS_RING}`;
const PILL_IDLE =
  'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900';
const SEGMENT = `rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition-colors ${FOCUS_RING}`;
const SEGMENT_ACTIVE = 'bg-white text-slate-900 shadow-sm';
const SEGMENT_IDLE = 'text-slate-600 hover:text-slate-900';
const SECTION = 'space-y-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-3';
const SCROLLBAR = '[scrollbar-color:#cbd5e1_transparent] [scrollbar-width:thin]';

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

function defaultCoords(region: RegionId): [number, number, number] {
  return (PRESET_LOCATIONS.find((preset) => preset.region === region) ?? PRESET_LOCATIONS[0])
    .coords;
}

function toGps([x, , z]: [number, number, number]): { lat: number; lng: number } {
  const { lat, lng } = sceneToLatLon(x, z);
  // Six decimals are about 10 cm.
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

function isSameSpot(a: [number, number, number], b: [number, number, number]): boolean {
  return a.every((value, axis) => value === b[axis]);
}

function placeFromPreset(preset: PresetLocation, locale: Locale): ChosenPlace {
  const { coords, lat, lng, googleQuery } = preset;
  return { name: localizedName(preset, locale), coords, lat, lng, googleQuery };
}

function placeFromSearch(result: GeocodedPlace): ChosenPlace {
  const { shortName, displayName, coords, lat, lng } = result;
  // The prefecture or city tells branches of a chain apart, e.g. "토요코인 오사카부". It comes
  // right before the country once postal codes are left out.
  const area = displayName
    .split(',')
    .map((part) => part.trim())
    .filter((part) => !/^[\d-]+$/.test(part))
    .at(-2);
  const googleQuery = area && area !== shortName ? `${shortName} ${area}` : shortName;
  return { name: shortName, address: displayName, coords, lat, lng, googleQuery };
}

function findAirport(code: string | undefined): PresetLocation | undefined {
  return AIRPORT_PRESETS.find((airport) => airport.airportCode === code);
}

function airportLabel(airport: PresetLocation, locale: Locale): string {
  return `${localizedName(airport, locale)} (${airport.airportCode})`;
}

// ---------------------------------------------------------------------------
// Form values
// ---------------------------------------------------------------------------

const DEPARTURE_TITLES: Record<Locale, { domestic: string; international: string }> = {
  ko: { domestic: '탑승 수속 · 출발', international: '출국 수속 · 출발' },
  en: { domestic: 'Boarding & Departure', international: 'Check-in & Departure' },
  ja: { domestic: '搭乗手続き・出発', international: '出国手続き・出発' },
};

/** Title of the stop at the departure airport, whose time is the departure itself. */
export function departureTitle(from: PresetLocation, domestic: boolean, locale: Locale): string {
  const { domestic: boarding, international } = DEPARTURE_TITLES[locale];
  return `${localizedName(from, locale)} ${domestic ? boarding : international}`;
}

/** Title used until the user types one. General items have none. */
function getAutoTitle(form: FormState, locale: Locale, t: TranslateFn): string {
  if (form.kind === 'flight') {
    const arrival = findAirport(form.arrivalCode);
    return arrival ? t('flight.arrivalItemTitle', { airport: localizedName(arrival, locale) }) : '';
  }
  const hotel = form.locationName.trim();
  return form.kind === 'hotel' && hotel ? t('hotel.itemTitle', { hotel }) : '';
}

function getTime({ kind, time, checkIn, arrivalTime }: FormState): string {
  if (kind === 'flight') return arrivalTime;
  return time ?? (kind === 'hotel' ? checkIn : '09:00');
}

/** The address, unless it was filled in from a search result and so belongs to that place. */
function getTypedAddress({ address, place }: FormState): string {
  return address === place?.address ? '' : address;
}

function getCurrency({ kind, currency, region }: FormState, locale: Locale): CurrencyCode {
  if (currency) return currency;
  if (kind === 'flight') return locale === 'ja' ? 'JPY' : 'KRW';
  return REGION_META[region].country === 'korea' ? 'KRW' : 'JPY';
}

function getItemKind(item: ItemDraft | null): ItemKind {
  if (item?.flightMeta) return 'flight';
  return item?.hotelMeta || item?.category === 'hotel' ? 'hotel' : 'general';
}

function createForm(
  { mode, initialMode = 'general', initialItem: item, pickedCoords }: ItemModalProps,
  locale: Locale,
  t: TranslateFn,
): FormState {
  if (item?.form) {
    if (!pickedCoords) return item.form;
    const { coords, region } = pickedCoords;
    const place = { name: item.form.locationName, coords, ...toGps(coords) };
    return { ...item.form, region, place, address: getTypedAddress(item.form) };
  }

  const adding = mode === 'add';
  const kind = adding ? initialMode : getItemKind(item);
  const { flightMeta: flight, hotelMeta: hotel } = item ?? {};
  const locationName = item?.locationName ?? '';
  const homeAirport = locale === 'ja' ? 'NRT' : 'ICN';
  const { coords: itemCoords } = item ?? {};
  const arrivalAirport =
    findAirport(flight?.arrivalCode) ??
    AIRPORT_PRESETS.find(({ coords }) => itemCoords && isSameSpot(coords, itemCoords));

  const form: FormState = {
    kind,
    day: item?.day ?? 1,
    time: item?.time ?? null,
    title: item?.title ?? null,
    locationName,
    region: item?.region ?? 'japan_kanto',
    place: item?.coords
      ? {
          name: locationName,
          coords: item.coords,
          lat: item.lat,
          lng: item.lng,
          googleQuery: item.googleQuery,
        }
      : null,
    transport: item?.transport ?? (kind === 'hotel' ? 'train' : 'walk'),
    routeSummary: null,
    category: item?.category ?? 'sightseeing',
    categoryTouched: item?.category !== undefined,
    cost: item?.cost ? String(item.cost) : '',
    currency: item?.currency ?? null,
    memo: item?.memo ?? '',

    departureCode: adding ? homeAirport : (findAirport(flight?.departureCode)?.airportCode ?? ''),
    arrivalCode: adding
      ? homeAirport === 'ICN'
        ? 'NRT'
        : 'ICN'
      : (arrivalAirport?.airportCode ?? ''),
    airline: flight?.airline ?? '',
    flightNumber: flight?.flightNumber ?? '',
    terminal: flight?.terminal ?? '',
    departureTime: flight?.departureTime ?? (adding ? '10:00' : ''),
    arrivalTime: item?.time ?? '12:30',
    addDeparture: true,

    nights: hotel?.nights ? String(hotel.nights) : adding ? '1' : '',
    checkIn: hotel?.checkIn ?? (adding ? '15:00' : ''),
    checkOut: hotel?.checkOut ?? (adding ? '11:00' : ''),
    confirmationCode: hotel?.confirmationCode ?? '',
    address: hotel?.address ?? '',
  };

  // Generated values stay generated, so they follow later changes to what they are made from.
  if (form.title === getAutoTitle(form, locale, t)) form.title = null;
  if (kind === 'hotel' && form.time === form.checkIn) form.time = null;
  return form;
}

type FieldName =
  | 'title'
  | 'place'
  | 'hotelPlace'
  | 'departureAirport'
  | 'arrivalAirport'
  | 'departureTime'
  | 'arrivalTime'
  | 'nights';

type FormErrors = Partial<Record<FieldName, TranslationKey>>;

function validate(form: FormState, adding: boolean): FormErrors {
  const errors: FormErrors = {};
  switch (form.kind) {
    case 'general':
      if (!form.title?.trim()) errors.title = 'validation.title';
      if (!form.locationName.trim()) errors.place = 'validation.place';
      break;
    case 'flight':
      if (!form.departureCode) errors.departureAirport = 'validation.departureAirport';
      if (!form.arrivalCode) errors.arrivalAirport = 'validation.arrivalAirport';
      else if (form.arrivalCode === form.departureCode) {
        errors.arrivalAirport = 'validation.sameAirport';
      }
      // Imported flights may lack times, and that should not get in the way of editing them.
      if (adding && !form.departureTime) errors.departureTime = 'validation.departureTime';
      if (adding && !form.arrivalTime) errors.arrivalTime = 'validation.arrivalTime';
      break;
    case 'hotel':
      if (!form.locationName.trim()) errors.place = 'validation.hotelName';
      if (!form.place) errors.hotelPlace = 'validation.hotelPlace';
      if (form.nights !== '' && !(Number(form.nights) >= 1)) errors.nights = 'validation.nights';
      break;
  }
  return errors;
}

/** The entries that hold something, or undefined when none do. */
function compact<T extends object>(meta: T): T | undefined {
  const entries = Object.entries(meta).filter(([, value]) => Boolean(value));
  return entries.length > 0 ? (Object.fromEntries(entries) as T) : undefined;
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

/**
 * The form mounts on every open and reads its starting values from `initialItem`, so the draft
 * handed to `onRequestMapPick` has to come back as `initialItem` when the modal reopens.
 */
export function ItemModal(props: ItemModalProps) {
  return props.isOpen ? <ItemDialog {...props} /> : null;
}

function ItemDialog(props: ItemModalProps) {
  const {
    mode,
    initialItem,
    pickedCoords,
    dayCount,
    dayThemes,
    onClose,
    onSave,
    onSaveMultiple,
    onRequestMapPick,
  } = props;
  const { locale, t } = useLocale();
  const [form, setForm] = useState(() => createForm(props, locale, t));
  const [submitAttempts, setSubmitAttempts] = useState(0);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  const patch: PatchForm = (changes) => setForm((current) => ({ ...current, ...changes }));

  const adding = mode === 'add';
  const { kind, place, region, locationName } = form;
  const autoTitle = getAutoTitle(form, locale, t);
  const errors = submitAttempts > 0 ? validate(form, adding) : {};
  const errorText = (field: FieldName) => {
    const key = errors[field];
    return key && t(key);
  };

  const coords = place?.coords ?? defaultCoords(region);
  // A Google query describes the place it came with. Under another name it would link to the old
  // place, so the links search for the new name instead. A spot picked by hand has no query and
  // is always linked by its GPS position.
  const renamed = place?.googleQuery !== undefined && locationName.trim() !== place.name.trim();
  const fromMap = pickedCoords != null && place?.coords === pickedCoords.coords;

  // The saved route note only holds while the stop is still reached the same way.
  const arrivalChanged =
    locationName.trim() !== (initialItem?.locationName ?? '').trim() ||
    form.transport !== (initialItem?.transport ?? form.transport) ||
    (initialItem?.coords !== undefined && !isSameSpot(coords, initialItem.coords));
  const routeSummary =
    form.routeSummary ?? (arrivalChanged ? '' : (initialItem?.routeSummary ?? ''));

  const departure = findAirport(form.departureCode);
  const arrival = findAirport(form.arrivalCode);
  const landsNextDay =
    adding &&
    form.departureTime !== '' &&
    form.arrivalTime !== '' &&
    form.arrivalTime < form.departureTime;
  const arrivalDay = landsNextDay ? Math.min(form.day + 1, MAX_TRIP_DAYS) : form.day;

  // showModal() provides the focus trap, and hands focus back to the opener on close.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    if (submitAttempts === 0) return;
    dialogRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [submitAttempts]);

  // -------------------------------------------------------------------------
  // Saving
  // -------------------------------------------------------------------------

  const shared = {
    title: form.title?.trim() || autoTitle,
    cost: Number(form.cost) || 0,
    currency: getCurrency(form, locale),
    memo: form.memo.trim(),
    completed: initialItem?.completed ?? false,
  };

  const buildStop = (): NewItem => {
    const isHotel = kind === 'hotel';
    const hotelMeta: HotelMeta = {
      checkIn: form.checkIn,
      checkOut: form.checkOut,
      nights: Number(form.nights),
      confirmationCode: form.confirmationCode.trim(),
      address: form.address.trim(),
    };
    return {
      ...shared,
      day: form.day,
      time: getTime(form),
      locationName: locationName.trim(),
      region,
      coords,
      lat: place?.lat,
      lng: place?.lng,
      googleQuery: renamed ? locationName.trim() : place?.googleQuery,
      routeSummary: routeSummary.trim() || undefined,
      transport: form.transport,
      category: isHotel ? 'hotel' : form.category,
      hotelMeta: isHotel ? compact(hotelMeta) : undefined,
    };
  };

  const buildFlight = (from: PresetLocation, to: PresetLocation): NewItem[] => {
    const airline = form.airline.trim();
    const flightNumber = form.flightNumber.trim().toUpperCase();
    const flightName = [airline, flightNumber].filter(Boolean).join(' ');
    const route = `(${from.airportCode}→${to.airportCode})`;
    const flightMeta: FlightMeta = {
      airline,
      flightNumber,
      departureCode: from.airportCode,
      arrivalCode: to.airportCode,
      departureTime: form.departureTime,
      terminal: form.terminal.trim(),
    };

    const before = initialItem?.flightMeta;
    const sameArrival = before !== undefined && to.airportCode === before.arrivalCode;
    const sameFlight =
      sameArrival &&
      airline === (before.airline ?? '') &&
      flightNumber === (before.flightNumber ?? '').toUpperCase() &&
      from.airportCode === before.departureCode;

    const landing: NewItem = {
      ...shared,
      day: arrivalDay,
      time: form.arrivalTime,
      ...airportFields(to, locale),
      ...(sameArrival && locationName.trim() && { locationName: locationName.trim() }),
      routeSummary: (sameFlight && initialItem?.routeSummary) || `${flightName} ${route}`.trim(),
      transport: 'flight',
      category: 'flight',
      flightMeta: compact(flightMeta),
    };
    if (!adding || !form.addDeparture) return [landing];

    const checkIn: NewItem = {
      day: form.day,
      time: form.departureTime,
      title: departureTitle(from, from.country === to.country, locale),
      ...airportFields(from, locale),
      transport: 'train',
      category: 'flight',
      cost: 0,
      currency: shared.currency,
      memo: [`✈️ ${flightName} ${route}`.replace(/\s+/g, ' '), flightMeta.terminal]
        .filter(Boolean)
        .join(' · '),
      completed: false,
    };
    return [checkIn, landing];
  };

  const submit = () => {
    setSubmitAttempts((attempts) => attempts + 1);
    if (Object.keys(validate(form, adding)).length > 0) return;

    const existingId = adding ? undefined : initialItem?.id;
    if (kind !== 'flight') {
      onSave(buildStop(), existingId);
    } else if (departure && arrival) {
      const items = buildFlight(departure, arrival);
      if (items.length > 1) onSaveMultiple(items);
      else onSave(items[0], existingId);
    }
  };

  // -------------------------------------------------------------------------
  // Choosing a place
  // -------------------------------------------------------------------------

  /** A hotel keeps the name the user typed: the chosen spot may just be a station nearby. */
  const keepsName =
    kind === 'hotel' && locationName.trim() !== '' && locationName !== place?.name;

  const applyPreset = (preset: PresetLocation) => {
    const chosen = placeFromPreset(preset, locale);
    patch({
      place: chosen,
      region: preset.region,
      address: getTypedAddress(form),
      // A preset is an area or a sight, so it never names the hotel itself.
      ...(kind === 'general' && { locationName: chosen.name }),
      ...(!form.categoryTouched && { category: preset.defaultCategory }),
    });
  };

  const applySearchResult = (result: GeocodedPlace) => {
    const chosen = placeFromSearch(result);
    patch({
      place: chosen,
      region: result.region,
      ...(!keepsName && { locationName: chosen.name }),
      ...(kind === 'hotel' && { address: getTypedAddress(form) || result.displayName }),
    });
  };

  const placePicker = (
    <PlacePicker
      kind={kind}
      selected={place?.coords ?? null}
      error={errorText('hotelPlace')}
      onPickMap={() => onRequestMapPick({ ...initialItem, form })}
      onPickPreset={applyPreset}
      onPickResult={applySearchResult}
    />
  );

  const gps =
    place?.lat !== undefined && place.lng !== undefined
      ? { lat: place.lat, lng: place.lng }
      : toGps(coords);
  const placeHint = fromMap
    ? t('modal.placePicked')
    : place === null
      ? kind === 'general' && t('modal.placeDefault')
      : kind === 'general' && renamed && t('modal.placeRenamed');
  const placeStatus = (place !== null || placeHint) && (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 px-2 py-1 font-mono text-slate-700">
        <MapPin className="size-3.5" aria-hidden />
        {gps.lat.toFixed(4)}°N, {gps.lng.toFixed(4)}°E
      </span>
      {kind === 'hotel' && place && (
        <span className="font-semibold text-slate-800">
          {REGION_META[region].badge} {localizedLabel(REGION_META[region], locale)}
          {place.name && place.name !== locationName && ` · ${place.name}`}
        </span>
      )}
      {placeHint}
    </p>
  );

  const titleAndTime = (
    <div className={`grid gap-x-3 gap-y-5 ${kind === 'flight' ? '' : 'sm:grid-cols-[1fr_9rem]'}`}>
      <Field
        label={t('modal.title')}
        required={kind === 'general'}
        optional={kind !== 'general'}
        error={errorText('title')}
      >
        {(field) => (
          <input
            {...field}
            value={form.title ?? autoTitle}
            onChange={(event) => patch({ title: event.target.value })}
            placeholder={autoTitle || (kind === 'general' ? t('modal.titlePlaceholder') : '')}
            data-initial-focus={(kind === 'general' && !fromMap) || undefined}
            className={INPUT}
          />
        )}
      </Field>
      {kind !== 'flight' && (
        <Field label={t('modal.time')}>
          {(field) => (
            <input
              {...field}
              type="time"
              value={getTime(form)}
              onChange={(event) => patch({ time: event.target.value })}
              className={`${INPUT} tabular-nums`}
            />
          )}
        </Field>
      )}
    </div>
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={(event) => {
        // Escape closes the dialog natively. StrictMode's effect replay also fires this event,
        // but by then the dialog is open again.
        if (!event.currentTarget.open) onClose();
      }}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-slate-900/35 p-3 backdrop-blur-sm backdrop:bg-transparent open:grid sm:p-6"
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/95 text-slate-700 shadow-2xl"
      >
        <header className="border-b border-slate-200/80 px-5 pt-3 pb-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id={headingId} className="text-lg font-extrabold tracking-tight text-slate-900">
              {t(HEADINGS[mode][kind])}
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
            aria-label={t('modal.kind')}
            className="mt-1 grid grid-cols-3 gap-1 rounded-xl bg-slate-200/60 p-1"
          >
            {KINDS.map(({ key, emoji, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={kind === key}
                onClick={() => {
                  patch({ kind: key });
                  setSubmitAttempts(0);
                }}
                className={`min-h-10 ${SEGMENT} ${kind === key ? SEGMENT_ACTIVE : SEGMENT_IDLE}`}
              >
                <span aria-hidden>{emoji}</span> {t(label)}
              </button>
            ))}
          </div>
        </header>

        <div
          className={`min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4 ${SCROLLBAR}`}
        >
          <DayPicker
            day={form.day}
            dayCount={dayCount}
            dayThemes={dayThemes}
            onChange={(day) => patch({ day })}
          />

          {kind === 'general' && (
            <>
              {titleAndTime}
              <Group label={t('modal.place')}>
                <div className={SECTION}>
                  {placePicker}
                  <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
                    <Field label={t('modal.placeName')} required error={errorText('place')}>
                      {(field) => (
                        <input
                          {...field}
                          value={locationName}
                          onChange={(event) => patch({ locationName: event.target.value })}
                          placeholder={t('modal.placeNamePlaceholder')}
                          data-initial-focus={fromMap || undefined}
                          className={INPUT}
                        />
                      )}
                    </Field>
                    <Field label={t('modal.region')}>
                      {(field) => (
                        <select
                          {...field}
                          value={region}
                          onChange={(event) => patch({ region: event.target.value as RegionId })}
                          className={INPUT}
                        >
                          {REGIONS.map((option) => (
                            <option key={option} value={option}>
                              {REGION_META[option].badge}{' '}
                              {localizedLabel(REGION_META[option], locale)}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  </div>
                  {placeStatus}
                </div>
              </Group>
            </>
          )}

          {kind === 'flight' && (
            <>
              <FlightFields
                form={form}
                patch={patch}
                errorText={errorText}
                arrivalNote={landsNextDay ? t('day.short', { day: arrivalDay }) : undefined}
              />
              {titleAndTime}
            </>
          )}

          {kind === 'hotel' && (
            <>
              <Group label={t('hotel.section')}>
                <div className={SECTION}>
                  <Field label={t('hotel.name')} required error={errorText('place')}>
                    {(field) => (
                      <input
                        {...field}
                        value={locationName}
                        onChange={(event) => patch({ locationName: event.target.value })}
                        placeholder={t('hotel.namePlaceholder')}
                        data-initial-focus
                        className={INPUT}
                      />
                    )}
                  </Field>
                  {placePicker}
                  {placeStatus}
                </div>
              </Group>
              <HotelFields form={form} patch={patch} errorText={errorText} />
              {titleAndTime}
            </>
          )}

          {kind !== 'flight' && (
            <TransportPicker
              transport={form.transport}
              onChange={(transport) => patch({ transport })}
            />
          )}

          {kind === 'general' && (
            <>
              <Field label={t('modal.route')}>
                {(field) => (
                  <input
                    {...field}
                    value={routeSummary}
                    onChange={(event) => patch({ routeSummary: event.target.value })}
                    placeholder={t('modal.routePlaceholder')}
                    className={INPUT}
                  />
                )}
              </Field>
              <CategoryPicker
                category={form.category}
                onChange={(category) => patch({ category, categoryTouched: true })}
              />
            </>
          )}

          <CostFields
            label={t(
              kind === 'flight'
                ? 'flight.fare'
                : kind === 'hotel'
                  ? 'hotel.price'
                  : 'modal.budget',
            )}
            cost={form.cost}
            currency={shared.currency}
            patch={patch}
          />

          <Field label={t('modal.memo')}>
            {(field) => (
              <textarea
                {...field}
                value={form.memo}
                onChange={(event) => patch({ memo: event.target.value })}
                rows={3}
                placeholder={t('modal.memoPlaceholder')}
                className={`${INPUT} h-auto min-h-24 resize-y py-2.5 leading-relaxed`}
              />
            )}
          </Field>

          {kind === 'flight' && adding && (
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-3">
              <input
                type="checkbox"
                checked={form.addDeparture}
                onChange={(event) => patch({ addDeparture: event.target.checked })}
                className={`mt-0.5 size-5 shrink-0 accent-sky-700 ${FOCUS_RING}`}
              />
              <span>
                <span className="block text-sm font-bold break-keep text-slate-900">
                  {t('flight.autoAdd')}
                </span>
                <span className="block text-xs break-keep text-slate-600">
                  {t('flight.autoAddHint')}
                </span>
              </span>
            </label>
          )}
        </div>

        <footer className="flex justify-end gap-2 border-t border-slate-200/80 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className={`min-h-11 rounded-xl px-5 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-200/70 ${FOCUS_RING}`}
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className={`min-h-11 rounded-xl bg-rose-600 px-6 text-sm font-bold text-white shadow-sm transition-colors hover:bg-rose-700 ${FOCUS_RING}`}
          >
            {t(adding ? SUBMIT_LABELS[kind] : 'modal.editSubmit')}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function airportFields(
  airport: PresetLocation,
  locale: Locale,
): Pick<ItineraryItem, 'locationName' | 'region' | 'coords' | 'lat' | 'lng' | 'googleQuery'> {
  const { name, ...place } = placeFromPreset(airport, locale);
  return { locationName: name, region: airport.region, ...place };
}

// ---------------------------------------------------------------------------
// Flight and hotel
// ---------------------------------------------------------------------------

interface DetailFieldsProps {
  form: FormState;
  patch: PatchForm;
  errorText: (field: FieldName) => string | undefined;
}

function FlightFields({
  form,
  patch,
  errorText,
  arrivalNote,
}: DetailFieldsProps & { arrivalNote?: string }) {
  const { t } = useLocale();
  const { departureCode, arrivalCode } = form;

  return (
    <Group label={t('flight.section')}>
      <div className={SECTION}>
        <div className="grid items-start gap-2 sm:grid-cols-[1fr_auto_1fr]">
          <Field
            label={t('flight.departureAirport')}
            required
            error={errorText('departureAirport')}
          >
            {(field) => (
              <AirportSelect
                {...field}
                data-initial-focus
                value={departureCode}
                onChange={(code) => patch({ departureCode: code })}
              />
            )}
          </Field>
          <button
            type="button"
            onClick={() => patch({ departureCode: arrivalCode, arrivalCode: departureCode })}
            aria-label={t('flight.swap')}
            title={t('flight.swap')}
            className={`mx-auto grid size-11 place-items-center rounded-full border border-slate-300 bg-white text-sky-700 transition-colors hover:bg-sky-50 sm:mt-6 ${FOCUS_RING}`}
          >
            <ArrowLeftRight className="size-4 max-sm:rotate-90" aria-hidden />
          </button>
          <Field label={t('flight.arrivalAirport')} required error={errorText('arrivalAirport')}>
            {(field) => (
              <AirportSelect
                {...field}
                value={arrivalCode}
                onChange={(code) => patch({ arrivalCode: code })}
              />
            )}
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.4fr_1fr_0.8fr]">
          <Field label={t('flight.airline')} className="max-sm:col-span-2">
            {(field) => (
              <input
                {...field}
                value={form.airline}
                onChange={(event) => patch({ airline: event.target.value })}
                placeholder={t('flight.airlinePlaceholder')}
                className={INPUT}
              />
            )}
          </Field>
          <Field label={t('flight.number')}>
            {(field) => (
              <input
                {...field}
                value={form.flightNumber}
                onChange={(event) => patch({ flightNumber: event.target.value })}
                placeholder={t('flight.numberPlaceholder')}
                autoCapitalize="characters"
                className={`${INPUT} uppercase placeholder:normal-case`}
              />
            )}
          </Field>
          <Field label={t('flight.terminal')}>
            {(field) => (
              <input
                {...field}
                value={form.terminal}
                onChange={(event) => patch({ terminal: event.target.value })}
                placeholder={t('flight.terminalPlaceholder')}
                className={INPUT}
              />
            )}
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t('flight.departureTime')} error={errorText('departureTime')}>
            {(field) => (
              <input
                {...field}
                type="time"
                value={form.departureTime}
                onChange={(event) => patch({ departureTime: event.target.value })}
                className={`${INPUT} tabular-nums`}
              />
            )}
          </Field>
          <Field
            label={t('flight.arrivalTime')}
            note={arrivalNote}
            error={errorText('arrivalTime')}
          >
            {(field) => (
              <input
                {...field}
                type="time"
                value={form.arrivalTime}
                onChange={(event) => patch({ arrivalTime: event.target.value })}
                className={`${INPUT} tabular-nums`}
              />
            )}
          </Field>
        </div>
      </div>
    </Group>
  );
}

function AirportSelect({
  value,
  onChange,
  ...field
}: FieldAria & { value: string; onChange: (code: string) => void; 'data-initial-focus'?: boolean }) {
  const { locale, t } = useLocale();
  return (
    <select
      {...field}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={INPUT}
    >
      <option value="">{t('flight.selectAirport')}</option>
      {COUNTRIES.map((country) => (
        <optgroup key={country} label={t(`country.${country}`)}>
          {AIRPORT_PRESETS.filter((airport) => airport.country === country).map((airport) => (
            <option key={airport.id} value={airport.airportCode}>
              {airportLabel(airport, locale)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function HotelFields({ form, patch, errorText }: DetailFieldsProps) {
  const { t } = useLocale();
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Field label={t('hotel.nights')} className="max-sm:col-span-2" error={errorText('nights')}>
        {(field) => (
          <input
            {...field}
            type="text"
            inputMode="numeric"
            value={form.nights}
            onChange={(event) =>
              patch({ nights: event.target.value.replace(/\D/g, '').slice(0, 2) })
            }
            className={`${INPUT} tabular-nums`}
          />
        )}
      </Field>
      <Field label={t('hotel.checkIn')}>
        {(field) => (
          <input
            {...field}
            type="time"
            value={form.checkIn}
            onChange={(event) => patch({ checkIn: event.target.value })}
            className={`${INPUT} tabular-nums`}
          />
        )}
      </Field>
      <Field label={t('hotel.checkOut')}>
        {(field) => (
          <input
            {...field}
            type="time"
            value={form.checkOut}
            onChange={(event) => patch({ checkOut: event.target.value })}
            className={`${INPUT} tabular-nums`}
          />
        )}
      </Field>
      <Field label={t('hotel.confirmationCode')} className="max-sm:col-span-2">
        {(field) => (
          <input
            {...field}
            value={form.confirmationCode}
            onChange={(event) => patch({ confirmationCode: event.target.value })}
            placeholder={t('hotel.confirmationCodePlaceholder')}
            className={INPUT}
          />
        )}
      </Field>
      <Field label={t('hotel.address')} className="col-span-2">
        {(field) => (
          <input
            {...field}
            value={form.address}
            onChange={(event) => patch({ address: event.target.value })}
            placeholder={t('hotel.addressPlaceholder')}
            className={INPUT}
          />
        )}
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Place picker
// ---------------------------------------------------------------------------

type SearchState =
  | { status: 'idle' | 'searching' }
  | { status: 'done'; query: string; results: GeocodedPlace[] }
  | { status: 'failed'; message: string };

/** Nominatim allows one request per second. */
const SEARCH_INTERVAL_MS = 1100;
let nextSearchAt = 0;

async function searchPlaces(query: string, locale: Locale): Promise<GeocodedPlace[]> {
  const wait = nextSearchAt - Date.now();
  nextSearchAt = Math.max(Date.now(), nextSearchAt) + SEARCH_INTERVAL_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return searchKoreaJapanPlaces(query, locale);
}

interface PlacePickerProps {
  kind: ItemKind;
  /** Position of the chosen place, to highlight it in the lists. */
  selected: [number, number, number] | null;
  error?: string;
  onPickMap: () => void;
  onPickPreset: (preset: PresetLocation) => void;
  onPickResult: (result: GeocodedPlace) => void;
}

/** Three ways to choose a spot: live search, the built-in places, or a click on the 3D map. */
function PlacePicker({
  kind,
  selected,
  error,
  onPickMap,
  onPickPreset,
  onPickResult,
}: PlacePickerProps) {
  const { locale, t } = useLocale();
  const [source, setSource] = useState<'live' | 'presets'>('live');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<SearchState>({ status: 'idle' });
  const errorId = useId();

  const live = source === 'live';
  const searching = search.status === 'searching';
  const isSelected = (coords: [number, number, number]) =>
    selected !== null && isSameSpot(coords, selected);

  const runSearch = async () => {
    const trimmed = query.trim();
    if (trimmed === '' || searching) return;
    setSearch({ status: 'searching' });
    try {
      const results = await searchPlaces(trimmed, locale);
      setSearch({ status: 'done', query: trimmed, results });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : t('error.search.network');
      setSearch({ status: 'failed', message });
    }
  };

  const filter = query.trim().toLowerCase();
  const presetGroups = REGIONS.map((region) => {
    const meta = REGION_META[region];
    const heading = `${COUNTRY_FLAGS[meta.country]} ${t(`country.${meta.country}`)} · ${localizedLabel(meta, locale)}`;
    const presets = PRESET_LOCATIONS.filter(
      (preset) =>
        preset.region === region &&
        [
          meta.label,
          meta.labelEn,
          meta.labelJa,
          preset.name,
          preset.nameEn,
          preset.nameJa,
          preset.description,
          preset.descriptionEn,
          preset.descriptionJa,
          preset.googleQuery,
          preset.airportCode,
        ]
          .join(' ')
          .toLowerCase()
          .includes(filter),
    );
    return { region, heading, presets };
  }).filter(({ presets }) => presets.length > 0);

  const inputLabel = !live
    ? t('modal.presetSearch')
    : t(kind === 'hotel' ? 'hotel.search' : 'search.label');
  const placeholder = !live
    ? t('modal.presetSearchPlaceholder')
    : t(kind === 'hotel' ? 'hotel.searchPlaceholder' : 'search.placeholder');

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={t('modal.place')}
        className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/60 p-1"
      >
        <button
          type="button"
          aria-pressed={live}
          onClick={() => setSource('live')}
          className={`min-h-9 ${SEGMENT} ${live ? SEGMENT_ACTIVE : SEGMENT_IDLE}`}
        >
          <span aria-hidden>🔍</span> {t('search.live')}
        </button>
        <button
          type="button"
          aria-pressed={!live}
          onClick={() => setSource('presets')}
          className={`min-h-9 ${SEGMENT} ${live ? SEGMENT_IDLE : SEGMENT_ACTIVE}`}
        >
          <span aria-hidden>⭐</span> {t('search.presets')} ({PRESET_LOCATIONS.length})
        </button>
      </div>

      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Enter here means "search", not "save the item".
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (live) void runSearch();
            }}
            aria-label={inputLabel}
            aria-invalid={error !== undefined}
            aria-describedby={error ? errorId : undefined}
            placeholder={placeholder}
            className={`${INPUT} pl-9`}
          />
        </div>
        {live && (
          <button
            type="button"
            disabled={searching || filter === ''}
            onClick={() => void runSearch()}
            className={`flex min-w-18 shrink-0 items-center justify-center rounded-xl bg-slate-800 px-4 text-sm font-bold text-white transition-colors hover:bg-slate-900 disabled:bg-slate-200 disabled:text-slate-500 ${FOCUS_RING}`}
          >
            {searching ? (
              <LoaderCircle className="size-4 animate-spin" aria-label={t('search.searching')} />
            ) : (
              t('search.button')
            )}
          </button>
        )}
      </div>
      {error && <FieldError id={errorId}>{error}</FieldError>}

      {live ? (
        <div aria-live="polite">
          {searching && <p className="py-2 text-sm text-slate-600">{t('search.searching')}</p>}
          {search.status === 'failed' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm break-keep text-amber-950">
              <p className="font-semibold">{search.message}</p>
              <p className="mt-0.5 text-xs">{t('search.offline')}</p>
            </div>
          )}
          {search.status === 'done' && search.results.length === 0 && (
            <p className="py-2 text-sm break-keep text-slate-600">
              {t('search.noResults', { query: search.query })}
            </p>
          )}
          {search.status === 'done' && search.results.length > 0 && (
            <>
              <p className="mb-1 text-xs font-bold text-slate-600">
                {t('search.results', { count: search.results.length })}
              </p>
              <ul className={`max-h-56 space-y-1 overflow-y-auto p-0.5 ${SCROLLBAR}`}>
                {search.results.map((result) => {
                  const region = REGION_META[result.region];
                  const active = isSelected(result.coords);
                  return (
                    <li key={result.displayName}>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => onPickResult(result)}
                        className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${FOCUS_RING} ${
                          active
                            ? 'border-rose-600 bg-rose-50'
                            : 'border-slate-200 bg-white hover:border-slate-400'
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold text-slate-900">
                            {result.shortName}
                          </span>
                          <span className="block truncate text-xs text-slate-600">
                            {result.displayName}
                          </span>
                        </span>
                        <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                          {COUNTRY_FLAGS[result.country]} {localizedLabel(region, locale)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <p className="mt-1 text-[11px] text-slate-500">{t('search.attribution')}</p>
        </div>
      ) : (
        <div className={`max-h-52 space-y-2.5 overflow-y-auto rounded-xl p-1 ${SCROLLBAR}`}>
          {presetGroups.map(({ region, heading, presets }) => (
            <div key={region}>
              <h3 className="mb-1 text-xs font-bold text-slate-600">{heading}</h3>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isSelected(preset.coords)}
                    title={localizedDescription(preset, locale)}
                    onClick={() => onPickPreset(preset)}
                    className={`min-h-9 rounded-full border px-3 text-left text-sm font-medium transition-colors ${FOCUS_RING} ${
                      isSelected(preset.coords)
                        ? 'border-rose-600 bg-rose-50 text-rose-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    {localizedName(preset, locale)}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {presetGroups.length === 0 && (
            <p className="py-4 text-center text-sm break-keep text-slate-600">
              {t('modal.presetEmpty')}
            </p>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={onPickMap}
        className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-sky-800 ${FOCUS_RING}`}
      >
        <span aria-hidden>📍</span> {t('pick.button')}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Other fields
// ---------------------------------------------------------------------------

function DayPicker({
  day,
  dayCount,
  dayThemes,
  onChange,
}: Pick<ItemModalProps, 'dayCount' | 'dayThemes'> & {
  day: DayNumber;
  onChange: (day: DayNumber) => void;
}) {
  const { t } = useLocale();
  const short = dayCount > 7;
  return (
    <Group label={t('day.label')}>
      <div
        className={`grid gap-1.5 ${short ? 'grid-cols-6 sm:grid-cols-10' : 'grid-cols-4 sm:grid-cols-7'}`}
      >
        {Array.from({ length: dayCount }, (_, index) => index + 1).map((option) => {
          const active = day === option;
          const color = getDayColor(option);
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              title={dayThemes?.[option]}
              onClick={() => onChange(option)}
              className={`${PILL} px-1 ${active ? 'text-slate-950 shadow-sm' : PILL_IDLE}`}
              style={active ? { backgroundColor: color, borderColor: color } : undefined}
            >
              {!active && (
                <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
              )}
              {t(short ? 'day.tiny' : 'day.short', { day: option })}
            </button>
          );
        })}
      </div>
      {dayThemes?.[day] && <p className="mt-1.5 text-xs text-slate-600">{dayThemes[day]}</p>}
    </Group>
  );
}

function TransportPicker({
  transport,
  onChange,
}: {
  transport: TransportType;
  onChange: (transport: TransportType) => void;
}) {
  const { locale, t } = useLocale();
  return (
    <Group label={t('modal.transport')}>
      <div className="flex flex-wrap gap-1.5">
        {TRANSPORTS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={transport === option}
            onClick={() => onChange(option)}
            className={`${PILL} px-3 ${
              transport === option ? 'border-slate-800 bg-slate-800 text-white' : PILL_IDLE
            }`}
          >
            <span aria-hidden>{TRANSPORT_META[option].emoji}</span>
            {localizedLabel(TRANSPORT_META[option], locale)}
          </button>
        ))}
      </div>
    </Group>
  );
}

function CategoryPicker({
  category,
  onChange,
}: {
  category: CategoryType;
  onChange: (category: CategoryType) => void;
}) {
  const { locale, t } = useLocale();
  return (
    <Group label={t('modal.category')}>
      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((option) => {
          const { color } = CATEGORY_META[option];
          const active = category === option;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option)}
              className={`${PILL} px-3 ${active ? 'text-slate-900' : PILL_IDLE}`}
              style={active ? { borderColor: color, backgroundColor: `${color}2e` } : undefined}
            >
              <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
              {localizedLabel(CATEGORY_META[option], locale)}
            </button>
          );
        })}
      </div>
    </Group>
  );
}

function CostFields({
  label,
  cost,
  currency,
  patch,
}: {
  label: string;
  cost: string;
  currency: CurrencyCode;
  patch: PatchForm;
}) {
  const { t } = useLocale();
  return (
    <Group label={label}>
      <div className="flex gap-2">
        <input
          type="text"
          inputMode="decimal"
          value={cost}
          onChange={(event) => {
            const text = event.target.value.replace(/[^\d.]/g, '');
            patch({ cost: text.match(/^\d*\.?\d*/)?.[0] ?? '' });
          }}
          aria-label={label}
          placeholder="0"
          className={`${INPUT} flex-1 text-right font-bold tabular-nums`}
        />
        <div
          role="group"
          aria-label={t('modal.currency')}
          className="grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-slate-200/60 p-1"
        >
          {CURRENCIES.map(({ key, label: currencyLabel }) => (
            <button
              key={key}
              type="button"
              aria-pressed={currency === key}
              onClick={() => patch({ currency: key })}
              className={`${SEGMENT} ${currency === key ? SEGMENT_ACTIVE : SEGMENT_IDLE}`}
            >
              {t(currencyLabel)}
            </button>
          ))}
        </div>
      </div>
    </Group>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-bold text-slate-800">{label}</legend>
      {children}
    </fieldset>
  );
}

interface FieldAria {
  id: string;
  'aria-required'?: boolean;
  'aria-invalid': boolean;
  'aria-describedby'?: string;
}

/** Label, control and error message. The control has to spread the props it is given. */
function Field({
  label,
  note,
  required = false,
  optional = false,
  error,
  className = '',
  children,
}: {
  label: string;
  note?: string;
  required?: boolean;
  optional?: boolean;
  error?: string;
  className?: string;
  children: (field: FieldAria) => ReactNode;
}) {
  const { t } = useLocale();
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className={`min-w-0 ${className}`}>
      <label
        htmlFor={id}
        className="mb-1 flex items-baseline gap-1 text-sm font-bold text-slate-800"
      >
        {label}
        {required && (
          <span aria-hidden className="text-rose-600">
            *
          </span>
        )}
        {optional && (
          <span className="text-xs font-medium text-slate-500">({t('common.optional')})</span>
        )}
        {note && (
          <span className="ml-auto rounded-md bg-amber-100 px-1.5 text-xs font-bold text-amber-900">
            {note}
          </span>
        )}
      </label>
      {children({
        id,
        'aria-required': required || undefined,
        'aria-invalid': error !== undefined,
        'aria-describedby': error ? errorId : undefined,
      })}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} role="alert" className="mt-1 block text-xs font-medium text-rose-700">
      {children}
    </span>
  );
}
