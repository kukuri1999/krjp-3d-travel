import { createDefaultTrip, DEFAULT_EXCHANGE_RATE } from '../data/defaultTrip';
import { CATEGORY_META, inferRegionFromCoords, REGION_META, TRANSPORT_META } from '../data/presets';
import { translate } from '../i18n/translations';
import type { TranslationKey, TranslationParams } from '../i18n/translations';
import type {
  ChecklistCategory,
  ChecklistItem,
  CurrencyCode,
  FlightMeta,
  HotelMeta,
  ItineraryItem,
  Locale,
  RegionId,
  SavedTripEntry,
  TripData,
  TripLibrary,
} from '../types/trip';
import { inferRegionFromLatLng, latLonToScene } from './geo';

/**
 * Trips saved by v3 and v4 stay untouched under their own keys. They mostly hold the old sample
 * trip, so v5 starts empty instead of carrying them over.
 */
export const STORAGE_KEY = 'krjp-3d-trip-v5';

/** Holds every trip. The open one is also mirrored to `STORAGE_KEY`. */
export const LIBRARY_STORAGE_KEY = 'krjp-3d-library-v1';

export const MAX_TRIP_DAYS = 30;

const MAX_TRAVELERS = 20;

const CURRENCIES: Record<CurrencyCode, true> = { KRW: true, JPY: true };

const CHECKLIST_CATEGORIES: Record<ChecklistCategory, true> = {
  docs: true,
  transit: true,
  clothes: true,
  etc: true,
};

// ---------------------------------------------------------------------------
// Values from v1 to v3 files
// ---------------------------------------------------------------------------

const LEGACY_REGIONS = new Map<unknown, RegionId>([
  ['home', 'korea_capital'],
  ['icn', 'korea_capital'],
  ['fukuoka', 'japan_kyushu'],
  ['kumamoto', 'japan_kyushu'],
  ['beppu', 'japan_kyushu'],
]);

const LEGACY_CHECKLIST_CATEGORIES = new Map<unknown, ChecklistCategory>([
  ['서류·항공', 'docs'],
  ['교통·통신', 'transit'],
  ['의류·온천', 'clothes'],
  ['기타', 'etc'],
]);

/** Current region for a saved one. Unknown values are worked out from the position instead. */
export function normalizeRegionId(value: unknown, coords: [number, number, number]): RegionId {
  if (typeof value === 'string' && Object.hasOwn(REGION_META, value)) return value as RegionId;
  return LEGACY_REGIONS.get(value) ?? inferRegionFromCoords(coords[0], coords[2]);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

type JsonObject = Record<string, unknown>;

/** What a value is called in error messages, e.g. the time of the third item. */
interface Label {
  field: TranslationKey;
  entry?: { key: TranslationKey; index: number };
}

/** Carries its message untranslated, so that readers do not need to know the language. */
class TripFormatError extends Error {
  constructor(
    readonly key: TranslationKey,
    readonly label?: Label,
    readonly params: TranslationParams = {},
  ) {
    super(key);
  }

  localize(locale: Locale): string {
    const params = { ...this.params };
    if (this.label) {
      const { field, entry } = this.label;
      const names = entry ? [translate(locale, entry.key, { index: entry.index + 1 })] : [];
      if (field !== entry?.key) names.push(translate(locale, field));
      params.label = names.join(' · ');
    }
    return translate(locale, this.key, params);
  }
}

function readObject(value: unknown, label: Label): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TripFormatError('error.import.object', label);
  }
  return value as JsonObject;
}

function readArray(value: unknown, label: Label): unknown[] {
  if (!Array.isArray(value)) throw new TripFormatError('error.import.array', label);
  return value;
}

function readString(value: unknown, label: Label): string {
  if (typeof value !== 'string') throw new TripFormatError('error.import.string', label);
  return value;
}

/** Accepts an empty string too, since a cleared date/time input is saved as ''. */
function readFormatted(value: unknown, pattern: RegExp, label: Label, example: string): string {
  const text = readString(value, label);
  if (text !== '' && !pattern.test(text)) {
    throw new TripFormatError('error.import.pattern', label, { example });
  }
  return text;
}

function readKey<K extends string>(value: unknown, allowed: Record<K, unknown>, label: Label): K {
  if (typeof value !== 'string' || !Object.hasOwn(allowed, value)) {
    throw new TripFormatError('error.import.unknown', label, { value: String(value) });
  }
  return value as K;
}

function readCoords(value: unknown, label: Label): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => Number.isFinite(n))) {
    throw new TripFormatError('error.import.coords', label);
  }
  const [x, y, z] = value as [number, number, number];
  return [x, y, z];
}

/** Null counts as 0 because JSON turns NaN (an emptied number input) into null. */
function readCost(value: unknown, label: Label): number {
  if (value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TripFormatError('error.import.cost', label);
  }
  return value;
}

function isTripDay(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_TRIP_DAYS;
}

function readExchangeRate(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_EXCHANGE_RATE;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TripFormatError('error.import.number', { field: 'import.exchangeRate' });
  }
  return value > 0 ? value : DEFAULT_EXCHANGE_RATE;
}

function readTravelers(value: unknown): number {
  const valid = Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_TRAVELERS;
  return valid ? Number(value) : 1;
}

/*
 * The fields below are optional extras, so unusable values are left out instead of failing the
 * whole import.
 */

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The given keys of `source` that hold some text. */
function pickTexts<K extends string>(source: JsonObject, keys: readonly K[]): Partial<Record<K, string>> {
  const texts: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim() !== '') texts[key] = value;
  }
  return texts;
}

function readFlightMeta(value: unknown): FlightMeta | undefined {
  if (!isRecord(value)) return undefined;
  const meta: FlightMeta = pickTexts(value, [
    'airline',
    'flightNumber',
    'departureCode',
    'arrivalCode',
    'departureTime',
    'terminal',
  ] as const);
  return Object.keys(meta).length > 0 ? meta : undefined;
}

function readHotelMeta(value: unknown): HotelMeta | undefined {
  if (!isRecord(value)) return undefined;
  const meta: HotelMeta = pickTexts(value, [
    'checkIn',
    'checkOut',
    'confirmationCode',
    'address',
  ] as const);
  if (Number.isInteger(value.nights) && Number(value.nights) > 0) meta.nights = Number(value.nights);
  return Object.keys(meta).length > 0 ? meta : undefined;
}

type OptionalItemFields = Pick<
  ItineraryItem,
  'lat' | 'lng' | 'googleQuery' | 'routeSummary' | 'flightMeta' | 'hotelMeta'
>;

function readOptionalFields(raw: JsonObject): OptionalItemFields {
  const fields: OptionalItemFields = pickTexts(raw, ['googleQuery', 'routeSummary'] as const);
  const { lat, lng } = raw;
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  ) {
    fields.lat = lat;
    fields.lng = lng;
  }
  const flightMeta = readFlightMeta(raw.flightMeta);
  if (flightMeta) fields.flightMeta = flightMeta;
  const hotelMeta = readHotelMeta(raw.hotelMeta);
  if (hotelMeta) fields.hotelMeta = hotelMeta;
  return fields;
}

function readDayThemes(value: unknown): Record<number, string> | undefined {
  if (!isRecord(value)) return undefined;
  const themes: Record<number, string> = {};
  for (const [day, theme] of Object.entries(value)) {
    if (isTripDay(Number(day)) && typeof theme === 'string') themes[Number(day)] = theme;
  }
  return Object.keys(themes).length > 0 ? themes : undefined;
}

function readItem(value: unknown, index: number): ItineraryItem {
  const entry = { key: 'import.itemEntry', index } as const;
  const label = (field: TranslationKey): Label => ({ field, entry });
  const raw = readObject(value, label(entry.key));

  if (!isTripDay(raw.day)) {
    throw new TripFormatError('error.import.day', label('import.day'), { max: MAX_TRIP_DAYS });
  }

  const savedCoords = readCoords(raw.coords, label('import.coords'));
  const optional = readOptionalFields(raw);
  // GPS is the source of truth: the scene and its terrain have changed between versions.
  const { lat, lng } = optional;
  const onMap = lat !== undefined && lng !== undefined && inferRegionFromLatLng(lat, lng) !== null;
  const coords = onMap ? latLonToScene(lat, lng) : savedCoords;

  return {
    id: readString(raw.id, label('import.id')),
    day: raw.day,
    time: readFormatted(
      raw.time,
      /^([01]\d|2[0-3]):[0-5]\d$/,
      label('import.time'),
      '09:30',
    ),
    title: readString(raw.title, label('import.itemTitle')),
    locationName: readString(raw.locationName, label('import.locationName')),
    region: normalizeRegionId(raw.region, coords),
    coords,
    ...optional,
    transport: readKey(raw.transport, TRANSPORT_META, label('import.transport')),
    category: readKey(raw.category, CATEGORY_META, label('import.category')),
    cost: readCost(raw.cost, label('import.cost')),
    currency: readKey(raw.currency, CURRENCIES, label('import.currency')),
    memo: readString(raw.memo ?? '', label('import.memo')),
    completed: raw.completed === true,
  };
}

function readChecklistItem(value: unknown, index: number): ChecklistItem {
  const entry = { key: 'import.checklistEntry', index } as const;
  const label = (field: TranslationKey): Label => ({ field, entry });
  const raw = readObject(value, label(entry.key));

  return {
    id: readString(raw.id, label('import.id')),
    text: readString(raw.text, label('import.text')),
    category:
      LEGACY_CHECKLIST_CATEGORIES.get(raw.category) ??
      readKey(raw.category, CHECKLIST_CATEGORIES, label('import.category')),
    checked: raw.checked === true,
  };
}

/** Replaces empty or repeated ids, which would otherwise break lookups and React keys. */
function withUniqueIds<T extends { id: string }>(entries: T[], prefix: string): T[] {
  const seen = new Set<string>();
  return entries.map((entry) => {
    const id = entry.id === '' || seen.has(entry.id) ? generateId(prefix) : entry.id;
    seen.add(id);
    return { ...entry, id };
  });
}

function parseJson(rawJson: string): unknown {
  try {
    return JSON.parse(rawJson.replace(/^\uFEFF/, ''));
  } catch {
    throw new TripFormatError('error.import.json');
  }
}

function readTrip(value: unknown): TripData {
  const raw = readObject(value, { field: 'import.trip' });
  const datePattern = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  const items = sortItemsByDayAndOrder(
    withUniqueIds(readArray(raw.items, { field: 'import.items' }).map(readItem), 'item'),
  );
  const dayThemes = readDayThemes(raw.dayThemes);

  return {
    title: readString(raw.title, { field: 'import.tripTitle' }),
    subtitle: readString(raw.subtitle ?? '', { field: 'import.tripSubtitle' }),
    startDate: readFormatted(
      raw.startDate,
      datePattern,
      { field: 'import.startDate' },
      '2027-04-08',
    ),
    endDate: readFormatted(raw.endDate, datePattern, { field: 'import.endDate' }, '2027-04-14'),
    // Trailing days without items only exist in `dayCount`, which older files do not have.
    dayCount: Math.max(
      1,
      isTripDay(raw.dayCount) ? raw.dayCount : 1,
      ...items.map(({ day }) => day),
    ),
    ...(dayThemes && { dayThemes }),
    exchangeRate: readExchangeRate(raw.exchangeRate),
    travelers: readTravelers(raw.travelers),
    items,
    checklist: withUniqueIds(
      readArray(raw.checklist ?? [], { field: 'import.checklist' }).map(readChecklistItem),
      'check',
    ),
  };
}

/**
 * Parses exported trip JSON, upgrading files from older versions. Throws an Error with a message
 * for the user in the given language if the file is invalid.
 */
export function parseImportedTrip(rawJson: string, locale: Locale = 'ko'): TripData {
  try {
    return readTrip(parseJson(rawJson));
  } catch (error) {
    if (error instanceof TripFormatError) throw new Error(error.localize(locale));
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/** The saved trip, or an empty one in the given language. */
export function loadTrip(locale: Locale = 'ko'): TripData {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    return raw === null ? createDefaultTrip(locale) : parseImportedTrip(raw, locale);
  } catch (error) {
    console.warn('저장된 여행을 불러오지 못해 빈 일정으로 시작합니다.', error);
    if (raw !== null) backUp(STORAGE_KEY, raw);
    return createDefaultTrip(locale);
  }
}

/** Keeps unreadable data around, because the next save overwrites the main key. */
function backUp(key: string, raw: string): void {
  try {
    localStorage.setItem(`${key}-backup`, raw);
  } catch (error) {
    console.warn('손상된 여행 데이터를 백업하지 못했습니다.', error);
  }
}

/** Returns false when the browser refused to store the trip. */
export function saveTrip(trip: TripData): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trip));
    return true;
  } catch (error) {
    console.warn('여행을 저장하지 못했습니다.', error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Trip library
// ---------------------------------------------------------------------------

function createEntry(trip: TripData): SavedTripEntry {
  return { id: generateId('trip'), updatedAt: new Date().toISOString(), trip };
}

function createLibrary(trip: TripData): TripLibrary {
  const entry = createEntry(trip);
  return { activeId: entry.id, entries: [entry] };
}

/** The entry with its trip checked, or null when it cannot be used. */
function readLibraryEntry(value: unknown): SavedTripEntry | null {
  if (!isRecord(value)) return null;
  const { id, updatedAt } = value;
  try {
    return {
      id: typeof id === 'string' ? id : '',
      updatedAt:
        typeof updatedAt === 'string' && !Number.isNaN(Date.parse(updatedAt))
          ? updatedAt
          : new Date().toISOString(),
      trip: readTrip(value.trip),
    };
  } catch (error) {
    console.warn('보관함의 여행 하나를 불러오지 못했습니다.', error);
    return null;
  }
}

/** The saved library, or null when there is none with a usable trip in it. */
function readSavedLibrary(): TripLibrary | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (raw === null) return null;

    const saved = parseJson(raw);
    const savedEntries = isRecord(saved) && Array.isArray(saved.entries) ? saved.entries : [];
    const readable = savedEntries.map(readLibraryEntry).filter((entry) => entry !== null);
    // One damaged trip must not take the others down with it.
    if (readable.length === 0 || readable.length < savedEntries.length) {
      backUp(LIBRARY_STORAGE_KEY, raw);
    }
    if (readable.length === 0) return null;

    const entries = withUniqueIds(readable, 'trip');
    const active = entries.find(({ id }) => isRecord(saved) && id === saved.activeId) ?? entries[0];
    return { activeId: active.id, entries };
  } catch (error) {
    console.warn('여행 보관함을 불러오지 못했습니다.', error);
    if (raw !== null) backUp(LIBRARY_STORAGE_KEY, raw);
    return null;
  }
}

/**
 * Every saved trip. Without a library, it starts with the single trip that earlier versions saved,
 * or with an empty one in the given language.
 */
export function loadTripLibrary(locale: Locale = 'ko'): TripLibrary {
  return readSavedLibrary() ?? createLibrary(loadTrip(locale));
}

/** Returns false when the browser refused to store the library. */
export function saveTripLibrary(library: TripLibrary): boolean {
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(library));
  } catch (error) {
    console.warn('여행 보관함을 저장하지 못했습니다.', error);
    return false;
  }
  // Only a copy for older versions, so the library counts as saved even if this fails.
  saveTrip(getActiveTripEntry(library).trip);
  return true;
}

export function getActiveTripEntry(library: TripLibrary): SavedTripEntry {
  return library.entries.find(({ id }) => id === library.activeId) ?? library.entries[0];
}

/*
 * The helpers below return a new library and leave the given one untouched. When there is nothing
 * to change they return the given one, so React can skip the update.
 */

export function updateActiveTripInLibrary(library: TripLibrary, nextTrip: TripData): TripLibrary {
  const active = getActiveTripEntry(library);
  if (active.trip === nextTrip) return library;
  const updated = { ...active, updatedAt: new Date().toISOString(), trip: nextTrip };
  return {
    activeId: active.id,
    entries: library.entries.map((entry) => (entry === active ? updated : entry)),
  };
}

/** Adds the trip at the end and opens it. */
export function addTripToLibrary(library: TripLibrary, trip: TripData): TripLibrary {
  const entry = createEntry(trip);
  return { activeId: entry.id, entries: [...library.entries, entry] };
}

/** Puts a copy right behind the original. The open trip stays open. */
export function duplicateTripInLibrary(
  library: TripLibrary,
  entryId: string,
  copySuffix: string,
): TripLibrary {
  const index = library.entries.findIndex(({ id }) => id === entryId);
  if (index === -1) return library;
  const { trip } = library.entries[index];
  const copy = createEntry({ ...trip, title: `${trip.title} (${copySuffix})` });
  const entries = [...library.entries];
  entries.splice(index + 1, 0, copy);
  return { ...library, entries };
}

/** Deleting the open trip opens its neighbour. Deleting the last one leaves a fresh empty trip. */
export function deleteTripFromLibrary(
  library: TripLibrary,
  entryId: string,
  locale: Locale = 'ko',
): TripLibrary {
  const index = library.entries.findIndex(({ id }) => id === entryId);
  if (index === -1) return library;
  const entries = library.entries.filter(({ id }) => id !== entryId);
  if (entries.length === 0) return createLibrary(createDefaultTrip(locale));
  if (library.activeId !== entryId) return { ...library, entries };
  return { activeId: entries[Math.min(index, entries.length - 1)].id, entries };
}

// ---------------------------------------------------------------------------
// Backup file
// ---------------------------------------------------------------------------

export function exportTripToJson(trip: TripData): void {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');

  const blob = new Blob([JSON.stringify(trip, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `krjp-trip-${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking synchronously can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Currency
// ---------------------------------------------------------------------------

/** `exchangeRate` is KRW per 100 JPY. The result is not rounded. */
export function toKRW(cost: number, currency: CurrencyCode, exchangeRate: number): number {
  return currency === 'KRW' ? cost : (cost * exchangeRate) / 100;
}

/** `exchangeRate` is KRW per 100 JPY. The result is not rounded. */
export function toJPY(cost: number, currency: CurrencyCode, exchangeRate: number): number {
  if (currency === 'JPY') return cost;
  return exchangeRate > 0 ? (cost * 100) / exchangeRate : 0;
}

export function formatKRW(amount: number): string {
  return `₩${Math.round(amount).toLocaleString('ko-KR')}`;
}

export function formatJPY(amount: number): string {
  return `¥${Math.round(amount).toLocaleString('ko-KR')}`;
}

/*
 * Frankfurter publishes the daily reference rates of central banks. Its old address,
 * api.frankfurter.app, redirects here without CORS headers, which browsers refuse to follow.
 */
const LIVE_RATE_URL = 'https://api.frankfurter.dev/v1/latest?from=JPY&to=KRW';
const LIVE_RATE_TIMEOUT_MS = 5000;
const MIN_LIVE_RATE = 400;
const MAX_LIVE_RATE = 2000;
const LIVE_RATE_CACHE_KEY = 'tabiorama-fx-jpy-krw-v1';
const LIVE_RATE_TTL_MS = 6 * 60 * 60_000; // 6 hours (ECB publishes once per business day)

/**
 * Latest KRW per 100 JPY, rounded to a whole number, and the date it was published. Throws an Error
 * when the service cannot be reached or answers with something implausible.
 */
export async function fetchLiveJpyToKrwRate(
  signal?: AbortSignal,
): Promise<{ ratePer100Jpy: number; date: string }> {
  try {
    const cachedRaw = localStorage.getItem(LIVE_RATE_CACHE_KEY);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw) as {
        ratePer100Jpy?: number;
        date?: string;
        savedAt?: number;
      };
      if (
        typeof cached.ratePer100Jpy === 'number' &&
        typeof cached.date === 'string' &&
        typeof cached.savedAt === 'number' &&
        Date.now() - cached.savedAt < LIVE_RATE_TTL_MS
      ) {
        return { ratePer100Jpy: cached.ratePer100Jpy, date: cached.date };
      }
    }
  } catch {
    // Fall through to live fetch.
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  const timer = setTimeout(abort, LIVE_RATE_TIMEOUT_MS);

  let data: unknown;
  try {
    const response = await fetch(LIVE_RATE_URL, { signal: controller.signal });
    data = response.ok ? await response.json() : null;
  } catch {
    throw new Error('Could not reach the exchange rate service.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }

  const krwPerJpy = isRecord(data) && isRecord(data.rates) ? data.rates.KRW : undefined;
  const date = isRecord(data) ? data.date : undefined;
  const ratePer100Jpy = typeof krwPerJpy === 'number' ? Math.round(krwPerJpy * 100) : NaN;
  const plausible = ratePer100Jpy >= MIN_LIVE_RATE && ratePer100Jpy <= MAX_LIVE_RATE;
  if (!plausible || typeof date !== 'string') {
    throw new Error('The exchange rate service sent an unusable answer.');
  }
  try {
    localStorage.setItem(
      LIVE_RATE_CACHE_KEY,
      JSON.stringify({ ratePer100Jpy, date, savedAt: Date.now() }),
    );
  } catch {
    // Ignore storage quota errors.
  }
  return { ratePer100Jpy, date };
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export function generateId(prefix = 'item'): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

/** Groups items by day. The sort is stable, so manual ordering within a day is kept. */
export function sortItemsByDayAndOrder(items: ItineraryItem[]): ItineraryItem[] {
  return [...items].sort((a, b) => a.day - b.day);
}
