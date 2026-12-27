/// <reference types="vite/client" />
import { translate } from '../i18n/translations';
import type { ItineraryItem, Locale, RegionId, TransportType } from '../types/trip';

/*
 * Google Maps projection (Web Mercator, EPSG:3857) scaled down to scene units.
 * North is -Z, south is +Z, west is -X and east is +X.
 */

export const GEO_ORIGIN_LAT = 35.2;
export const GEO_ORIGIN_LNG = 129.6;
/** Scene units per degree of longitude. */
export const GEO_SCALE = 5.4;

/** Radius of the Mercator sphere in scene units. */
const MERCATOR_RADIUS = (GEO_SCALE * 180) / Math.PI;

export function mercatorY(latDeg: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (latDeg * Math.PI) / 360));
}

const ORIGIN_MERCATOR_Y = mercatorY(GEO_ORIGIN_LAT);

export function latLonToXZ(lat: number, lng: number): [number, number] {
  return [
    (lng - GEO_ORIGIN_LNG) * GEO_SCALE,
    (ORIGIN_MERCATOR_Y - mercatorY(lat)) * MERCATOR_RADIUS,
  ];
}

/** Exact inverse of `latLonToXZ`. */
export function sceneToLatLon(x: number, z: number): { lat: number; lng: number } {
  const y = ORIGIN_MERCATOR_Y - z / MERCATOR_RADIUS;
  return {
    lat: (Math.atan(Math.exp(y)) * 360) / Math.PI - 90,
    lng: x / GEO_SCALE + GEO_ORIGIN_LNG,
  };
}

/* -------------------------------------------------------------------------- */
/* Terrain                                                                     */
/* -------------------------------------------------------------------------- */

/** Height of the land plateau above the ocean surface at y = 0. */
export const LAND_BASE_Y = 0.42;

interface MountainDome {
  x: number;
  z: number;
  /** Footprint in scene units: the dome has practically levelled out at this distance. */
  radius: number;
  height: number;
}

function dome(lat: number, lng: number, radius: number, height: number): MountainDome {
  const [x, z] = latLonToXZ(lat, lng);
  return { x, z, radius, height };
}

const MOUNTAIN_DOMES: MountainDome[] = [
  // Kyushu
  dome(32.8842, 131.084, 1.35, 0.68), // Mt. Aso caldera
  dome(33.245, 131.34, 0.95, 0.42), // Kuju / Yufu
  dome(33.285, 131.43, 0.95, 0.42), // Tsurumidake
  dome(31.59, 130.66, 1.1, 0.48), // Kirishima / Sakurajima
  dome(32.76, 130.29, 0.62, 0.34), // Mt. Unzen, Shimabara
  // South Korea
  dome(33.3617, 126.5292, 1.1, 0.52), // Hallasan, Jeju
  dome(35.337, 127.731, 1.3, 0.44), // Jirisan
  dome(35.86, 127.75, 0.95, 0.34), // Deogyusan
  dome(35.13, 126.99, 0.65, 0.26), // Mudeungsan
  dome(36.02, 128.70, 0.72, 0.26), // Palgongsan
  dome(37.1, 128.4, 1.6, 0.38), // Baekdudaegan / Sobaeksan
  dome(37.1, 128.92, 1.05, 0.36), // Taebaeksan
  dome(38.119, 128.465, 1.2, 0.48), // Seoraksan
  dome(37.68, 126.98, 0.42, 0.2), // Bukhansan, north of Seoul
  // Western Honshu, Shikoku & Kii
  dome(35.37, 133.54, 1.1, 0.44), // Mt. Daisen, Chugoku
  dome(33.77, 133.12, 1.15, 0.46), // Mt. Ishizuchi, Shikoku
  dome(34.22, 135.94, 1.15, 0.42), // Kii Mountains / Mt. Omine
  // Central Honshu & Kanto
  dome(35.3606, 138.7274, 1.6, 1.35), // Mt. Fuji
  dome(35.23, 139.02, 0.62, 0.32), // Mt. Hakone
  dome(36.289, 137.648, 1.8, 0.72), // Hotaka, Japanese Alps
  // Tohoku
  dome(37.60, 140.07, 1.05, 0.42), // Mt. Bandai / Aizu
  dome(38.14, 140.44, 1.15, 0.46), // Mt. Zao
  dome(39.85, 141.00, 1.15, 0.48), // Mt. Iwate
  dome(40.66, 140.88, 0.95, 0.38), // Hakkoda Mountains
  // Hokkaido
  dome(42.83, 140.81, 0.95, 0.56), // Mt. Yotei ("Ezo Fuji")
  dome(43.663, 142.854, 2, 0.7), // Daisetsuzan, Hokkaido
  dome(42.65, 142.85, 1.15, 0.42), // Hidaka Mountains
  dome(43.45, 144.01, 1.05, 0.38), // Akan volcanic range
];

/** Footprint radius measured in Gaussian standard deviations. */
const DOME_SIGMAS = 2.5;
/** Overlapping domes merge into a smooth maximum, so neighbours never exceed their real peak. */
const DOME_BLEND = 4;

/**
 * Ground height at a point of the scene. Terrain meshes, landmarks and routes all use this, so
 * they always agree. It ignores coastlines: points out at sea get the plateau height as well.
 */
export function getTerrainElevationAt(x: number, z: number): number {
  let sum = 0;
  for (const { x: peakX, z: peakZ, radius, height } of MOUNTAIN_DOMES) {
    const sigmas = (Math.hypot(x - peakX, z - peakZ) / radius) * DOME_SIGMAS;
    sum += (height * Math.exp(-0.5 * sigmas * sigmas)) ** DOME_BLEND;
  }
  return LAND_BASE_Y + sum ** (1 / DOME_BLEND);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Scene position standing on the terrain at a GPS coordinate. */
export function latLonToScene(lat: number, lng: number, yOffset = 0): [number, number, number] {
  const [x, z] = latLonToXZ(lat, lng);
  return [round3(x), round3(getTerrainElevationAt(x, z) + yOffset), round3(z)];
}

/* -------------------------------------------------------------------------- */
/* Countries and regions                                                       */
/* -------------------------------------------------------------------------- */

export type Country = 'korea' | 'japan';

/** True in South Korea and its waters. Jeju and Ulleungdo are included, Tsushima and Goto are not. */
export function isKoreaLatLng(lat: number, lng: number): boolean {
  if (lat < 32.9 || lat > 38.7 || lng < 124.5) return false;
  return (
    lng < 128.3 ||
    (lat > 33.3 && lng < 129.15) ||
    (lat > 34.9 && lng < 131) ||
    (lat > 36.8 && lng < 132)
  );
}

function koreaRegionAt(lat: number, lng: number): RegionId {
  if (lat < 34 && lng < 127.2) return 'korea_jeju';
  if (lat > 36.95 && lng < 127.7) return 'korea_capital';
  // Gyeongsang lies east of Jirisan and south of the Sobaek range. Ulleungdo belongs to it too.
  const gyeongsang =
    lng > 130 ||
    (lat < 35.9 && lng > 127.72) ||
    (lat < 36.9 && lng > 127.95) ||
    (lat < 37.1 && lng > 129.2);
  return gyeongsang ? 'korea_busan' : 'korea_etc';
}

/** The Kanmon Strait separates Kyushu from Honshu, and the Bungo Channel from Shikoku. */
function isKyushu(lat: number, lng: number): boolean {
  if (lng < 130.85) return lat < 34.8;
  if (lng < 130.92) return lat < 33.905;
  if (lng < 130.97) return lat < 33.925 + (lng - 130.92) * 0.8;
  if (lng < 131.1) return lat < 33.97;
  if (lng < 132) return lat < 33.76;
  return lng < 132.12 && lat < 33.2;
}

function japanRegionAt(lat: number, lng: number): RegionId {
  if (lat < 29 && lng < 132) return 'japan_okinawa';
  // The Tsugaru Strait bends north around Oma.
  if (lng > 139.3 && lat > (lng < 140.55 ? 41.35 : 41.6)) return 'japan_hokkaido';
  if (isKyushu(lat, lng)) return 'japan_kyushu';

  // Kinki, Chugoku and Shikoku, with Shiga and the Ise side of Mie in the east
  if (lng < 136 || (lat < 34.75 && lng < 136.93) || (lat < 35.5 && lng < 136.45)) {
    return 'japan_kansai';
  }
  // Chubu reaches Izu in the south, Yatsugatake inland and Niigata in the north. Mt. Fuji and
  // Hakone are usually visited from Tokyo, so they count as Kanto.
  const chubu =
    lng < 138.65 ||
    (lat > 34.55 && lat < 35.15 && lng < 139.12) ||
    (lat > 36.85 && lat < 38.5 && lng < 139.55);
  return chubu ? 'japan_chubu' : 'japan_kanto';
}

/** Travel region of a GPS position, or null outside South Korea and Japan. */
export function inferRegionFromLatLng(lat: number, lng: number): RegionId | null {
  if (isKoreaLatLng(lat, lng)) return koreaRegionAt(lat, lng);
  if (lat < 24 || lat > 45.6 || lng < 122.9 || lng > 146) return null;
  // The Asian mainland across the Sea of Japan, and the East China Sea off its coast
  if ((lat > 38.7 && lng < 139) || (lat > 29 && lng < 128.3)) return null;
  return japanRegionAt(lat, lng);
}

export function getRegionCountry(region: RegionId): Country {
  return region.startsWith('korea') ? 'korea' : 'japan';
}

/* -------------------------------------------------------------------------- */
/* Google Maps links                                                           */
/* -------------------------------------------------------------------------- */

const GOOGLE_TRAVEL_MODES: Record<TransportType, 'walking' | 'driving' | 'transit'> = {
  walk: 'walking',
  car: 'driving',
  bus: 'transit',
  train: 'transit',
  shinkansen: 'transit',
  ferry: 'transit',
  flight: 'transit',
};

export function buildGoogleMapsPlaceUrl(
  query: string,
  lat?: number,
  lng?: number,
  locale: Locale = 'ko',
): string {
  const hasCoords = lat !== undefined && lng !== undefined;
  const params = new URLSearchParams({
    api: '1',
    query: query.trim() || (hasCoords ? `${lat},${lng}` : ''),
    hl: locale,
  });
  return `https://www.google.com/maps/search/?${params}`;
}

interface DirectionsStop {
  locationName: string;
  googleQuery?: string;
  lat?: number;
  lng?: number;
}

/** GPS beats the display name, which may be private wording such as "우리 집". */
function toDirectionsQuery({ locationName, googleQuery, lat, lng }: DirectionsStop): string {
  const query = googleQuery?.trim();
  if (query) return query;
  return lat !== undefined && lng !== undefined ? `${lat},${lng}` : locationName.trim();
}

export function buildGoogleMapsDirectionsUrl(
  from: { locationName: string; googleQuery?: string; lat?: number; lng?: number },
  to: { locationName: string; googleQuery?: string; lat?: number; lng?: number },
  transport: TransportType,
  locale: Locale = 'ko',
): string {
  const params = new URLSearchParams({
    api: '1',
    origin: toDirectionsQuery(from),
    destination: toDirectionsQuery(to),
    travelmode: GOOGLE_TRAVEL_MODES[transport],
    hl: locale,
  });
  return `https://www.google.com/maps/dir/?${params}`;
}

/** Google Maps takes nine waypoints at most, and only three in mobile browsers. */
const MAX_WAYPOINTS = 8;

function isSamePlace(a: DirectionsStop, b: DirectionsStop): boolean {
  if (toDirectionsQuery(a) === toDirectionsQuery(b)) return true;
  return a.lat !== undefined && a.lng !== undefined && a.lat === b.lat && a.lng === b.lng;
}

/** Up to `count` entries spread evenly over the list, in their original order. */
function pickEvenly<T>(entries: T[], count: number): T[] {
  if (entries.length <= count) return entries;
  return Array.from(
    { length: count },
    (_, index) => entries[Math.round((index * (entries.length - 1)) / (count - 1))],
  );
}

/** The mode most legs use. Each stop's transport is the one used to arrive there. */
function pickTravelMode(arrivals: ItineraryItem[]): 'walking' | 'driving' | 'transit' {
  const isMajority = (transport: TransportType) =>
    arrivals.filter((item) => item.transport === transport).length > arrivals.length / 2;
  if (isMajority('walk')) return 'walking';
  return isMajority('car') ? 'driving' : 'transit';
}

/**
 * Directions through all stops of a day, or a link to the place when there is only one. Null when
 * there is nothing to show. Days with too many stops keep an even selection of them.
 */
export function buildGoogleMapsDayUrl(
  dayItems: ItineraryItem[],
  locale: Locale = 'ko',
): string | null {
  const stops = dayItems
    .filter((item) => toDirectionsQuery(item) !== '')
    .filter((item, index, items) => index === 0 || !isSamePlace(items[index - 1], item));
  if (stops.length === 0) return null;

  const origin = stops[0];
  if (stops.length === 1) {
    return buildGoogleMapsPlaceUrl(toDirectionsQuery(origin), origin.lat, origin.lng, locale);
  }

  const params = new URLSearchParams({
    api: '1',
    origin: toDirectionsQuery(origin),
    destination: toDirectionsQuery(stops[stops.length - 1]),
  });
  const waypoints = pickEvenly(stops.slice(1, -1), MAX_WAYPOINTS);
  if (waypoints.length > 0) {
    // A pipe separates waypoints, so it must not appear inside of one.
    const queries = waypoints.map((stop) => toDirectionsQuery(stop).replaceAll('|', ' '));
    params.set('waypoints', queries.join('|'));
  }
  params.set('travelmode', pickTravelMode(stops.slice(1)));
  params.set('hl', locale);
  return `https://www.google.com/maps/dir/?${params}`;
}

/* -------------------------------------------------------------------------- */
/* Place search                                                                */
/* -------------------------------------------------------------------------- */

export interface GeocodedPlace {
  /** Full address line. */
  displayName: string;
  /** Just the name of the place. */
  shortName: string;
  lat: number;
  lng: number;
  country: Country;
  region: RegionId;
  coords: [number, number, number];
}

/** Search endpoint of another Nominatim-compatible server, e.g. "https://geo.example.com/search". */
const CUSTOM_GEOCODER_URL = (import.meta.env.VITE_GEOCODER_URL as string | undefined)?.trim();
const GEOCODER_URL = CUSTOM_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';

const SEARCH_TIMEOUT_MS = 7000;

const SEARCH_CACHE_KEY = 'krjp-3d-place-search-v1';
const SEARCH_CACHE_TTL_MS = 24 * 60 * 60_000;
const SEARCH_CACHE_LIMIT = 50;

interface CachedSearch {
  key: string;
  savedAt: number;
  places: GeocodedPlace[];
}

/** Recent searches, latest first. Read from storage on the first search. */
let searchCache: CachedSearch[] | null = null;

function isCachedSearch(value: unknown): value is CachedSearch {
  if (typeof value !== 'object' || value === null) return false;
  const { key, savedAt, places } = value as Partial<CachedSearch>;
  return typeof key === 'string' && typeof savedAt === 'number' && Array.isArray(places);
}

function getFreshSearches(): CachedSearch[] {
  if (searchCache === null) {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(SEARCH_CACHE_KEY) ?? '[]');
      searchCache = Array.isArray(stored) ? stored.filter(isCachedSearch) : [];
    } catch {
      searchCache = [];
    }
  }
  const now = Date.now();
  return searchCache.filter(
    ({ savedAt }) => savedAt <= now && now - savedAt < SEARCH_CACHE_TTL_MS,
  );
}

function rememberSearch(key: string, places: GeocodedPlace[]) {
  const others = getFreshSearches().filter((entry) => entry.key !== key);
  searchCache = [{ key, savedAt: Date.now(), places }, ...others].slice(0, SEARCH_CACHE_LIMIT);
  try {
    localStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(searchCache));
  } catch {
    // Storage is blocked or full. The copy in memory still serves this visit.
  }
}

function toGeocodedPlace(entry: unknown): GeocodedPlace | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const { lat: rawLat, lon, display_name: displayName, name } = entry as Record<string, unknown>;
  const lat = Number.parseFloat(String(rawLat));
  const lng = Number.parseFloat(String(lon));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || typeof displayName !== 'string') return null;

  const region = inferRegionFromLatLng(lat, lng);
  if (region === null) return null;
  return {
    displayName,
    shortName: (typeof name === 'string' && name.trim()) || displayName.split(',')[0].trim(),
    lat,
    lng,
    country: getRegionCountry(region),
    region,
    coords: latLonToScene(lat, lng),
  };
}

/**
 * Live search on OpenStreetMap Nominatim, limited to South Korea and Japan. Throws an Error with a
 * message for the user when the service cannot be reached.
 *
 * Nominatim allows one request per second and no search-as-you-type, so call this when the user
 * submits a search rather than on every key press, and show the OpenStreetMap attribution. Answers
 * are kept for a day, so repeating a search sends nothing.
 */
export async function searchKoreaJapanPlaces(
  query: string,
  locale: Locale = 'ko',
): Promise<GeocodedPlace[]> {
  const trimmed = query.trim();
  if (trimmed === '') return [];

  const cacheKey = `${locale}:${trimmed.toLowerCase().replace(/\s+/g, ' ')}`;
  const cached = getFreshSearches().find(({ key }) => key === cacheKey);
  if (cached) return cached.places;

  const languages =
    locale === 'ja' ? 'ja,en,ko' : locale === 'en' ? 'en,ja,ko' : 'ko,ja,en';
  const url =
    `${GEOCODER_URL}${GEOCODER_URL.includes('?') ? '&' : '?'}` +
    'format=json&limit=6&countrycodes=kr,jp' +
    `&accept-language=${languages}&q=${encodeURIComponent(trimmed)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  let results: unknown;
  try {
    const response = await fetch(url, { signal: controller.signal });
    results = response.ok ? await response.json() : null;
  } catch {
    const reason = controller.signal.aborted ? 'error.search.timeout' : 'error.search.network';
    throw new Error(translate(locale, reason));
  } finally {
    clearTimeout(timer);
  }
  if (!Array.isArray(results)) throw new Error(translate(locale, 'error.search.server'));

  const places = results.map(toGeocodedPlace).filter((place) => place !== null);
  // The same spot often comes back as both a point and an outline.
  const distinct = places.filter(
    (place, index) =>
      places.findIndex((other) => other.displayName === place.displayName) === index,
  );
  rememberSearch(cacheKey, distinct);
  return distinct;
}
