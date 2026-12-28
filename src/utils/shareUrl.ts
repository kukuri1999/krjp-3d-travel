import LZString from 'lz-string';
import { DEFAULT_EXCHANGE_RATE } from '../data/defaultTrip';
import { PRESET_LOCATIONS } from '../data/presets';
import { localizedName, translate } from '../i18n/translations';
import type {
  ChecklistItem,
  FlightMeta,
  HotelMeta,
  ItineraryItem,
  Locale,
  TripData,
} from '../types/trip';
import { latLonToScene } from './geo';
import { parseImportedTrip } from './storage';

/*
 * A whole trip packed into the hash of a link. Browsers never send the hash to a server, so these
 * links work without an account or a backend.
 *
 * Where the Cloudflare Worker (`worker/index.ts`) is available, it can store the same payload for a
 * year and hand out a short `/s/:id` link instead.
 */

export const SHARE_HASH_PREFIX = '#share=';
export const SHORT_SHARE_PATH_PREFIX = '/s/';

/** Raise this when the short keys below change their meaning. */
const PAYLOAD_VERSION = 1;

type JsonObject = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Short keys. Links in the wild depend on them, so never reuse one for something else.
// ---------------------------------------------------------------------------

const TRIP_KEYS = {
  title: 't',
  subtitle: 's',
  startDate: 'a',
  endDate: 'z',
  dayCount: 'n',
  exchangeRate: 'x',
  travelers: 'p',
} satisfies Partial<Record<keyof TripData, string>>;

const ITEM_KEYS = {
  day: 'd',
  time: 'h',
  title: 't',
  locationName: 'l',
  region: 'r',
  lat: 'a',
  lng: 'o',
  googleQuery: 'q',
  routeSummary: 's',
  transport: 'v',
  category: 'c',
  cost: 'p',
  currency: 'u',
  memo: 'm',
} satisfies Partial<Record<keyof ItineraryItem, string>>;

const FLIGHT_KEYS = {
  airline: 'a',
  flightNumber: 'n',
  departureCode: 'd',
  arrivalCode: 'r',
  departureTime: 'h',
  terminal: 't',
} satisfies Record<keyof FlightMeta, string>;

const HOTEL_KEYS = {
  checkIn: 'i',
  checkOut: 'o',
  nights: 'n',
  confirmationCode: 'c',
  address: 'a',
} satisfies Record<keyof HotelMeta, string>;

const CHECKLIST_KEYS = {
  text: 't',
  category: 'c',
} satisfies Partial<Record<keyof ChecklistItem, string>>;

/** The known fields of `source` under their short keys, without the ones that hold nothing. */
function pack<K extends string>(
  source: Partial<Record<NoInfer<K>, unknown>>,
  keys: Record<K, string>,
): JsonObject {
  const packed: JsonObject = {};
  for (const [key, short] of Object.entries(keys) as [K, string][]) {
    const value = source[key];
    if (value !== undefined && value !== null && value !== '') packed[short] = value;
  }
  return packed;
}

/** FNV-1a. A changed character in a link often still unpacks, only into garbled text. */
function checksum(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function unpack(packed: JsonObject, keys: Record<string, string>): JsonObject {
  const source: JsonObject = {};
  for (const [key, short] of Object.entries(keys)) {
    if (Object.hasOwn(packed, short)) source[key] = packed[short];
  }
  return source;
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

export interface ShareEncodeOptions {
  /**
   * Makes a shorter link without memos, hotel addresses, confirmation codes and the built-in
   * checklist entries that are not ticked off yet.
   */
  omitMemos?: boolean;
}

/** Checklist entries from a template are numbered. The ones people add have random ids. */
const TEMPLATE_CHECKLIST_ID = /^check-\d+$/;

const PRESET_BY_ID = new Map(PRESET_LOCATIONS.map((preset) => [preset.id, preset]));

function findMatchingPreset(item: ItineraryItem) {
  if (item.lat === undefined || item.lng === undefined) return undefined;
  return PRESET_LOCATIONS.find(
    (preset) =>
      Math.abs(preset.lat - item.lat!) < 0.0005 && Math.abs(preset.lng - item.lng!) < 0.0005,
  );
}

/** What is left of a trip in a short link. */
function trimTrip(trip: TripData): TripData {
  return {
    ...trip,
    items: trip.items.map((item) => ({
      ...item,
      memo: '',
      routeSummary: undefined,
      googleQuery: undefined,
      hotelMeta: item.hotelMeta && {
        ...item.hotelMeta,
        address: undefined,
        confirmationCode: undefined,
      },
    })),
    checklist: trip.checklist.filter(
      ({ id, checked }) => checked || !TEMPLATE_CHECKLIST_ID.test(id),
    ),
  };
}

/** Four decimals are about 11 m on the ground. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function packItem(item: ItineraryItem, usePresetRef: boolean): JsonObject {
  const { lat, lng, coords, cost, currency, completed, flightMeta, hotelMeta } = item;
  const preset = usePresetRef ? findMatchingPreset(item) : undefined;
  const matchesPresetName =
    preset !== undefined &&
    (item.locationName === preset.name ||
      item.locationName === preset.nameEn ||
      item.locationName === preset.nameJa);
  const hasGps = lat !== undefined && lng !== undefined;
  const packed = pack(
    {
      ...item,
      locationName: matchesPresetName ? undefined : item.locationName,
      region: preset ? undefined : item.region,
      lat: preset ? undefined : hasGps ? round4(lat) : undefined,
      lng: preset ? undefined : hasGps ? round4(lng) : undefined,
      googleQuery: preset && item.googleQuery === preset.googleQuery ? undefined : item.googleQuery,
      cost: cost || undefined,
      currency: currency === 'KRW' ? undefined : currency,
    },
    ITEM_KEYS,
  );
  if (preset) packed.y = preset.id;
  if (!preset && !hasGps) packed.g = coords.map(round4);
  if (completed) packed.k = 1;

  const flight = pack(flightMeta ?? {}, FLIGHT_KEYS);
  if (Object.keys(flight).length > 0) packed.f = flight;
  const hotel = pack(hotelMeta ?? {}, HOTEL_KEYS);
  if (Object.keys(hotel).length > 0) packed.b = hotel;
  return packed;
}

function packTrip(trip: TripData, usePresetRef: boolean): JsonObject {
  const { exchangeRate, travelers = 1, dayThemes = {}, items, checklist } = trip;
  const packed: JsonObject = {
    v: PAYLOAD_VERSION,
    ...pack(
      {
        ...trip,
        exchangeRate: exchangeRate === DEFAULT_EXCHANGE_RATE ? undefined : exchangeRate,
        travelers: travelers > 1 ? travelers : undefined,
      },
      TRIP_KEYS,
    ),
  };
  const themes = Object.entries(dayThemes).filter(([, theme]) => theme !== '');
  if (themes.length > 0) packed.e = Object.fromEntries(themes);
  if (items.length > 0) packed.i = items.map((item) => packItem(item, usePresetRef));
  if (checklist.length > 0) {
    packed.c = checklist.map((entry) => ({
      ...pack(entry, CHECKLIST_KEYS),
      ...(entry.checked && { k: 1 }),
    }));
  }
  return packed;
}

/** `#share=…` with the whole trip inside. */
export function encodeTripToShareHash(
  trip: TripData,
  { omitMemos = false }: ShareEncodeOptions = {},
): string {
  const packed = packTrip(omitMemos ? trimTrip(trip) : trip, omitMemos);
  const json = JSON.stringify({ ...packed, h: checksum(JSON.stringify(packed)) });
  return SHARE_HASH_PREFIX + LZString.compressToEncodedURIComponent(json);
}

/** Link that opens this planner with the trip. */
export function buildShareUrl(trip: TripData, options?: ShareEncodeOptions): string {
  const { origin, pathname } = window.location;
  // Behind a short link, the hash would be ignored in favour of the trip that link stands for.
  const path = getShortShareIdFromLocation(pathname) ? '/' : pathname;
  return `${origin}${path}${encodeTripToShareHash(trip, options)}`;
}

// ---------------------------------------------------------------------------
// Decoding. Links are untrusted, so only their outline is handled here: `parseImportedTrip` checks
// every value afterwards, just as it does for a file.
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Applies `unpackEntry` to every object of a list. Anything else is left for validation to reject. */
function unpackList(
  list: unknown,
  unpackEntry: (packed: JsonObject, index: number) => JsonObject,
): unknown {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return list;
  return list.map((entry: unknown, index) => (isRecord(entry) ? unpackEntry(entry, index) : entry));
}

function unpackItem(packed: JsonObject, index: number, locale: Locale): JsonObject {
  const item = unpack(packed, ITEM_KEYS);
  const preset = typeof packed.y === 'string' ? PRESET_BY_ID.get(packed.y) : undefined;
  const lat = typeof item.lat === 'number' ? item.lat : preset?.lat;
  const lng = typeof item.lng === 'number' ? item.lng : preset?.lng;
  const hasGps = typeof lat === 'number' && typeof lng === 'number';
  return {
    id: `shared-item-${index + 1}`,
    time: '',
    title: '',
    locationName: preset ? localizedName(preset, locale) : '',
    region: preset?.region,
    googleQuery: preset?.googleQuery,
    cost: 0,
    currency: 'KRW',
    memo: '',
    ...item,
    ...(hasGps && { lat, lng }),
    coords: hasGps ? latLonToScene(lat, lng) : packed.g,
    completed: packed.k === 1,
    ...(isRecord(packed.f) && { flightMeta: unpack(packed.f, FLIGHT_KEYS) }),
    ...(isRecord(packed.b) && { hotelMeta: unpack(packed.b, HOTEL_KEYS) }),
  };
}

function unpackTrip(packed: JsonObject, locale: Locale): JsonObject {
  return {
    title: '',
    subtitle: '',
    startDate: '',
    endDate: '',
    ...unpack(packed, TRIP_KEYS),
    ...(isRecord(packed.e) && { dayThemes: packed.e }),
    items: unpackList(packed.i, (entry, idx) => unpackItem(entry, idx, locale)),
    checklist: unpackList(packed.c, (entry, index) => ({
      id: `shared-check-${index + 1}`,
      text: '',
      ...unpack(entry, CHECKLIST_KEYS),
      checked: entry.k === 1,
    })),
  };
}

/** The packed trip inside a link, or null when the link is cut off or damaged. */
function readPayload(compressed: string): JsonObject | null {
  try {
    // Some messengers percent-encode the `+` and `$` that lz-string leaves in links.
    const text = compressed.includes('%') ? decodeURIComponent(compressed) : compressed;
    const payload: unknown = JSON.parse(LZString.decompressFromEncodedURIComponent(text) ?? '');
    if (!isRecord(payload)) return null;
    const { h: expected, ...packed } = payload;
    const intact = checksum(JSON.stringify(packed)) === expected;
    return intact && packed.v === PAYLOAD_VERSION ? packed : null;
  } catch {
    return null;
  }
}

/**
 * The trip inside a `#share=…` hash, or null when the hash is not a share link. Throws an Error with
 * a message for the user in the given language when the link is damaged.
 */
export function decodeTripFromHash(hash: string, locale: Locale = 'ko'): TripData | null {
  if (!hasShareHash(hash)) return null;
  const payload = readPayload(hash.slice(SHARE_HASH_PREFIX.length));
  if (!payload) throw new Error(translate(locale, 'share.invalidLink'));
  return parseImportedTrip(JSON.stringify(unpackTrip(payload, locale)), locale);
}

// ---------------------------------------------------------------------------
// Short links
// ---------------------------------------------------------------------------

const SHARE_API_PATH = '/api/share';
const CREATE_TIMEOUT_MS = 5000;
const FETCH_TIMEOUT_MS = 7000;
const DEFAULT_EXPIRY_DAYS = 365;
const SHORT_CACHE_KEY = 'tabiorama-short-url-cache-v1';
const SHORT_CACHE_MAX = 40;

/** Caches created short links per compressed payload so reopening Share never burns extra KV calls. */
const shortUrlMemoryCache = new Map<string, ShortShareResult>();

function readCachedShortUrl(payload: string): ShortShareResult | null {
  const inMem = shortUrlMemoryCache.get(payload);
  if (inMem) return inMem;
  try {
    const raw = sessionStorage.getItem(SHORT_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, ShortShareResult>;
    const hit = map?.[payload];
    if (hit && typeof hit.url === 'string' && hit.isShort) {
      shortUrlMemoryCache.set(payload, hit);
      return hit;
    }
  } catch {
    // Ignore storage failures.
  }
  return null;
}

function writeCachedShortUrl(payload: string, result: ShortShareResult) {
  shortUrlMemoryCache.set(payload, result);
  try {
    const raw = sessionStorage.getItem(SHORT_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, ShortShareResult>) : {};
    const entries = Object.entries(parsed).filter(([k]) => k !== payload);
    entries.unshift([payload, result]);
    sessionStorage.setItem(
      SHORT_CACHE_KEY,
      JSON.stringify(Object.fromEntries(entries.slice(0, SHORT_CACHE_MAX))),
    );
  } catch {
    // Memory cache still prevents duplicate calls in this tab.
  }
}

/** A share link that cannot be opened, with a message for the user. Trying again will not help. */
export class ShareLinkError extends Error {}

export interface ShortShareResult {
  url: string;
  id?: string;
  isShort: boolean;
  expiresInDays?: number;
}

interface ApiResponse {
  status: number;
  /** Null unless the request succeeded with a JSON object. */
  data: JsonObject | null;
}

function parseJsonObject(text: string): JsonObject | null {
  try {
    const data: unknown = JSON.parse(text);
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

/** Rejects only when there is no answer: offline, timed out or aborted. */
async function requestApi(
  path: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ApiResponse> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  const timer = setTimeout(
    () => controller.abort(new DOMException('The request timed out.', 'TimeoutError')),
    timeoutMs,
  );
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(path, { ...init, signal: controller.signal });
    const { ok, status, headers } = response;
    // Hosts without the API may answer any path with the app's HTML page and status 200.
    const isJson = headers.get('Content-Type')?.includes('application/json') ?? false;
    return { status, data: ok && isJson ? parseJsonObject(await response.text()) : null };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Stores the trip on the server for a short link. Never rejects: without the server, the result is
 * the long link that holds the trip itself.
 */
export async function createShortShareUrl(
  trip: TripData,
  options?: ShareEncodeOptions,
  signal?: AbortSignal,
): Promise<ShortShareResult> {
  const payload = encodeTripToShareHash(trip, options).slice(SHARE_HASH_PREFIX.length);
  const fallbackUrl = buildShareUrl(trip, options);
  const cached = readCachedShortUrl(payload);
  if (cached) return cached;

  // Local dev servers do not host the Cloudflare Worker API; fall back immediately with 0 wasted fetches.
  const isLocal =
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  if (isLocal) {
    return { url: fallbackUrl, isShort: false };
  }

  const routePreview = trip.items
    .map((i) => i.locationName)
    .filter((name, idx, arr) => Boolean(name) && (idx === 0 || arr[idx - 1] !== name))
    .slice(0, 5)
    .join(' → ')
    .slice(0, 120);

  try {
    const { data } = await requestApi(
      SHARE_API_PATH,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload,
          meta: {
            title: trip.title.slice(0, 80),
            days: trip.dayCount,
            items: trip.items.length,
            route: routePreview,
          },
        }),
      },
      CREATE_TIMEOUT_MS,
      signal,
    );
    const { id, url, expiresInDays } = data ?? {};
    if (
      typeof id === 'string' &&
      typeof url === 'string' &&
      url.includes(SHORT_SHARE_PATH_PREFIX)
    ) {
      const result: ShortShareResult = {
        url,
        id,
        isShort: true,
        expiresInDays: typeof expiresInDays === 'number' ? expiresInDays : DEFAULT_EXPIRY_DAYS,
      };
      writeCachedShortUrl(payload, result);
      return result;
    }
  } catch {
    // The long link works without the server (including if daily KV free quota is reached).
  }
  return { url: fallbackUrl, isShort: false };
}

/**
 * The trip behind a short link. Rejects with a ShareLinkError when there is no such trip, and with
 * the error of `fetch` when the server could not be reached.
 */
export async function fetchTripFromShortId(
  id: string,
  locale: Locale = 'ko',
  signal?: AbortSignal,
): Promise<TripData> {
  const { status, data } = await requestApi(
    `${SHARE_API_PATH}/${encodeURIComponent(id)}`,
    {},
    FETCH_TIMEOUT_MS,
    signal,
  );
  if (status === 404) throw new ShareLinkError(translate(locale, 'share.notFound'));
  let trip: TripData | null = null;
  if (typeof data?.payload === 'string') {
    try {
      trip = decodeTripFromHash(SHARE_HASH_PREFIX + data.payload, locale);
    } catch (error) {
      console.warn('Could not read the shared trip.', error);
    }
  }
  if (!trip) throw new ShareLinkError(translate(locale, 'share.invalidLink'));
  return trip;
}

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------

const SHORT_SHARE_PATH = /^\/s\/([a-z0-9]{6,12})\/?$/i;

/** The id of a short link, or null on any other page. */
export function getShortShareIdFromLocation(
  pathname: string = window.location.pathname,
): string | null {
  return SHORT_SHARE_PATH.exec(pathname)?.[1] ?? null;
}

/** True for a share link. Looks at the address bar unless a hash is given. */
export function hasShareHash(hash: string = window.location.hash): boolean {
  return hash.startsWith(SHARE_HASH_PREFIX);
}

/** Takes the trip out of the address bar without reloading the page. */
export function clearShareHash(): void {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

/** Takes either kind of share link out of the address bar without reloading the page. */
export function clearShareLocation(): void {
  if (getShortShareIdFromLocation()) {
    window.history.replaceState(null, '', '/' + window.location.search);
  } else if (hasShareHash()) {
    clearShareHash();
  }
}

/** Copying for pages without clipboard access, such as plain HTTP or a sandboxed frame. */
function copyWithTextarea(text: string): boolean {
  const focused = document.activeElement;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  // Everything outside an open modal dialog is inert, so the text has to be selected inside it.
  const host = focused?.closest('dialog, [role="dialog"]') ?? document.body;
  host.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}

/** Resolves to false when the browser refused to copy. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyWithTextarea(text);
  }
}
