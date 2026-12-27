/// <reference types="vite/client" />
import type { ItineraryItem, Locale } from '../types/trip';
import { latLonToScene } from './geo';
import { computeHaversineKm, getItemLatLng } from './streetRouting';

/*
 * Hourly weather from MET Norway Locationforecast 2.0, licensed under CC BY 4.0. Show the
 * attribution (`weather.attribution`) wherever this data appears.
 */

export type WeatherCondition =
  | 'clear'
  | 'partly_cloudy'
  | 'cloudy'
  | 'fog'
  | 'rain'
  | 'heavy_rain'
  | 'thunder'
  | 'snow'
  | 'sleet';

export type WeatherMode = 'off' | 'live' | 'manual';

export type WeatherZoneId =
  | 'seoul'
  | 'busan'
  | 'jeju'
  | 'kyushu'
  | 'kansai'
  | 'kanto'
  | 'hokkaido'
  | 'okinawa';

export interface WeatherZone {
  id: WeatherZoneId;
  nameKo: string;
  nameEn: string;
  nameJa: string;
  lat: number;
  lng: number;
  coords: [number, number, number];
  /** Approximate diorama radius in 3D world units for localized 3D precipitation/fog. */
  radius: number;
}

export interface HourlyWeatherPoint {
  /** ISO UTC timestamp aligned to exact 1-hour steps (e.g. 2026-12-27T12:00:00Z). */
  timeIso: string;
  /** Local KST/JST (UTC+9) formatted label like "12/27 21:00". */
  localLabel: string;
  /** Local KST/JST date YYYY-MM-DD. */
  localDate: string;
  /** Local KST/JST hour 0..23. */
  localHour: number;
  condition: WeatherCondition;
  tempC: number;
  precipMm: number;
  cloudCoverPct: number;
  windSpeedMs: number;
  humidityPct: number;
  symbolCode: string;
}

export interface RegionalWeatherSnapshot {
  fetchedAt: string;
  /** Shared 1-hour timeline: up to 48 consecutive hours as ISO UTC timestamps. */
  slots: string[];
  /** Points line up with `slots` by index. A zone that could not be loaded has an empty list. */
  byZone: Record<WeatherZoneId, HourlyWeatherPoint[]>;
}

/* -------------------------------------------------------------------------- */
/* Zones and conditions                                                        */
/* -------------------------------------------------------------------------- */

function zone(
  id: WeatherZoneId,
  nameKo: string,
  nameEn: string,
  nameJa: string,
  lat: number,
  lng: number,
  radius: number,
): WeatherZone {
  return { id, nameKo, nameEn, nameJa, lat, lng, coords: latLonToScene(lat, lng), radius };
}

/** MET Norway rejects coordinates with more than four decimals. */
export const WEATHER_ZONES: WeatherZone[] = [
  zone('seoul', '서울', 'Seoul', 'ソウル', 37.5665, 126.978, 4.8),
  zone('busan', '부산', 'Busan', '釜山', 35.1796, 129.0756, 4.4),
  zone('jeju', '제주', 'Jeju', '済州', 33.4996, 126.5312, 3.5),
  zone('kyushu', '규슈', 'Kyushu', '九州', 33.5902, 130.4017, 5.4),
  zone('kansai', '간사이', 'Kansai', '関西', 34.6937, 135.5023, 5.8),
  zone('kanto', '간토', 'Kanto', '関東', 35.6762, 139.6503, 6),
  zone('hokkaido', '홋카이도', 'Hokkaido', '北海道', 43.0618, 141.3545, 6.5),
  zone('okinawa', '오키나와', 'Okinawa', '沖縄', 26.2124, 127.6809, 3.8),
];

export function localizedZoneName(
  target: Pick<WeatherZone, 'nameKo' | 'nameEn' | 'nameJa'>,
  locale: Locale,
): string {
  if (locale === 'ja') return target.nameJa;
  if (locale === 'en') return target.nameEn;
  return target.nameKo;
}

export interface WeatherConditionMeta {
  emoji: string;
  labelKo: string;
  labelEn: string;
  labelJa: string;
  /** 0 to 1. */
  fogStrength: number;
  /** 0 to 1. */
  cloudDarkness: number;
  /** 0 to 1. */
  precipIntensity: number;
}

function meta(
  emoji: string,
  labelKo: string,
  labelEn: string,
  labelJa: string,
  fogStrength: number,
  cloudDarkness: number,
  precipIntensity: number,
): WeatherConditionMeta {
  return { emoji, labelKo, labelEn, labelJa, fogStrength, cloudDarkness, precipIntensity };
}

export const WEATHER_META: Record<WeatherCondition, WeatherConditionMeta> = {
  clear: meta('☀️', '맑음', 'Clear', '晴れ', 0, 0, 0),
  partly_cloudy: meta('⛅', '구름 조금', 'Partly Cloudy', '晴れ時々曇り', 0, 0.15, 0),
  cloudy: meta('☁️', '흐림', 'Cloudy', '曇り', 0.12, 0.45, 0),
  fog: meta('🌫️', '안개', 'Fog', '霧', 1, 0.35, 0),
  rain: meta('🌧️', '비', 'Rain', '雨', 0.25, 0.6, 0.5),
  heavy_rain: meta('☔', '폭우', 'Heavy Rain', '大雨', 0.45, 0.85, 1),
  thunder: meta('⛈️', '뇌우', 'Thunderstorm', '雷雨', 0.4, 1, 0.9),
  snow: meta('❄️', '눈', 'Snow', '雪', 0.35, 0.4, 0.6),
  sleet: meta('🌨️', '진눈깨비', 'Sleet', 'みぞれ', 0.3, 0.55, 0.55),
};

function classifyCondition(
  symbolCode: string,
  precipMm: number,
  cloudCoverPct: number,
  humidityPct: number,
): WeatherCondition {
  const has = (part: string) => symbolCode.includes(part);
  if (has('thunder')) return 'thunder';
  if (has('snow')) return 'snow';
  if (has('sleet')) return 'sleet';
  if (has('heavyrain') || precipMm >= 4) return 'heavy_rain';
  if (has('rain') || precipMm >= 0.2) return 'rain';
  if (has('fog') || (humidityPct >= 95 && cloudCoverPct >= 75)) return 'fog';
  const isPartlyCloudy = has('partlycloudy');
  if ((has('cloudy') && !isPartlyCloudy) || cloudCoverPct >= 80) return 'cloudy';
  if (isPartlyCloudy || has('fair') || cloudCoverPct >= 30) return 'partly_cloudy';
  return 'clear';
}

/* -------------------------------------------------------------------------- */
/* Time                                                                        */
/* -------------------------------------------------------------------------- */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Korea and Japan share UTC+9 and have no daylight saving time. */
const LOCAL_OFFSET_MS = 9 * HOUR_MS;

type LocalTime = Pick<HourlyWeatherPoint, 'localLabel' | 'localDate' | 'localHour'>;

function toLocalTime(timeMs: number): LocalTime {
  const iso = new Date(timeMs + LOCAL_OFFSET_MS).toISOString();
  return {
    localLabel: `${iso.slice(5, 7)}/${iso.slice(8, 10)} ${iso.slice(11, 16)}`,
    localDate: iso.slice(0, 10),
    localHour: Number(iso.slice(11, 13)),
  };
}

function floorToHour(timeMs: number): number {
  return Math.floor(timeMs / HOUR_MS) * HOUR_MS;
}

/** ISO timestamp without milliseconds, as MET Norway writes them. */
function toHourIso(timeMs: number): string {
  return `${new Date(timeMs).toISOString().slice(0, 19)}Z`;
}

/** "오늘 21시", "Today 21:00" or "今日 21時" for today in KST/JST, and "12/28 21:00" for other days. */
export function formatKstJstSlot(iso: string, locale: Locale): string {
  const timeMs = Date.parse(iso);
  if (Number.isNaN(timeMs)) return '';
  const { localLabel, localDate, localHour } = toLocalTime(timeMs);
  if (localDate !== toLocalTime(Date.now()).localDate) return localLabel;
  if (locale === 'ja') return `今日 ${localHour}時`;
  if (locale === 'en') return `Today ${String(localHour).padStart(2, '0')}:00`;
  return `오늘 ${localHour}시`;
}

/* -------------------------------------------------------------------------- */
/* MET Norway                                                                  */
/* -------------------------------------------------------------------------- */

const MET_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
/** Served by the Cloudflare Worker in `worker/index.ts`. */
const SAME_ORIGIN_PROXY_URL = '/api/weather';

/**
 * Where to ask for the forecast, in order of preference. A proxy can send the identifying
 * User-Agent that browsers do not let a page set. Hosts without the Worker have no proxy, so MET
 * Norway itself comes next. Local servers never have one.
 */
function getForecastUrls(): string[] {
  const customProxy = (import.meta.env.VITE_WEATHER_PROXY_URL as string | undefined)?.trim();
  if (customProxy) return [customProxy];
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  return isLocal ? [MET_URL] : [SAME_ORIGIN_PROXY_URL, MET_URL];
}

const REQUEST_TIMEOUT_MS = 8000;
const BATCH_SIZE = 3;
const BATCH_SPACING_MS = 120;
const SLOT_COUNT = 48;
/** The forecast is hourly for about 60 hours and has 6-hour steps after that. */
const MAX_STEP_MS = 6 * HOUR_MS;

type ForecastEntry = Omit<HourlyWeatherPoint, 'timeIso' | keyof LocalTime> & { timeMs: number };

interface MetPeriod {
  summary?: { symbol_code?: unknown };
  details?: { precipitation_amount?: unknown };
}

interface MetTimeStep {
  time?: unknown;
  data?: {
    instant?: { details?: Record<string, unknown> };
    next_1_hours?: MetPeriod;
    next_6_hours?: MetPeriod;
    next_12_hours?: MetPeriod;
  };
}

function toNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseTimeStep(step: MetTimeStep | null): ForecastEntry | null {
  const timeMs = typeof step?.time === 'string' ? Date.parse(step.time) : NaN;
  const details = step?.data?.instant?.details;
  if (Number.isNaN(timeMs) || typeof details?.air_temperature !== 'number') return null;

  const { next_1_hours: next1, next_6_hours: next6, next_12_hours: next12 } = step?.data ?? {};
  const symbol =
    next1?.summary?.symbol_code ?? next6?.summary?.symbol_code ?? next12?.summary?.symbol_code;
  const symbolCode = typeof symbol === 'string' ? symbol : '';
  // Longer periods give their total, so spread it to stay in mm per hour.
  const precipMm = next1
    ? toNumber(next1.details?.precipitation_amount)
    : toNumber(next6?.details?.precipitation_amount) / 6;
  const cloudCoverPct = toNumber(details.cloud_area_fraction);
  const humidityPct = toNumber(details.relative_humidity);
  return {
    timeMs,
    condition: classifyCondition(symbolCode, precipMm, cloudCoverPct, humidityPct),
    tempC: details.air_temperature,
    precipMm,
    cloudCoverPct,
    windSpeedMs: toNumber(details.wind_speed),
    humidityPct,
    symbolCode,
  };
}

/** Forecast from one source in chronological order. Null when that did not work. Never rejects. */
async function requestForecast(
  baseUrl: string,
  { lat, lng }: WeatherZone,
): Promise<ForecastEntry[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const separator = baseUrl.includes('?') ? '&' : '?';
    // The default cache mode lets the browser honour the Expires header of MET Norway.
    const response = await fetch(`${baseUrl}${separator}lat=${lat}&lon=${lng}`, {
      signal: controller.signal,
    });
    if (!response.ok) return null;
    // Hosts without the proxy may answer with the app's HTML page, which fails to parse here.
    const data = (await response.json()) as { properties?: { timeseries?: unknown } } | null;
    const timeseries = data?.properties?.timeseries;
    if (!Array.isArray(timeseries)) return null;
    const entries = (timeseries as (MetTimeStep | null)[])
      .map(parseTimeStep)
      .filter((entry) => entry !== null);
    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Forecast of one zone from the first source that has it. Null when none does. Never rejects. */
async function requestZone(target: WeatherZone): Promise<ForecastEntry[] | null> {
  for (const baseUrl of getForecastUrls()) {
    const entries = await requestForecast(baseUrl, target);
    if (entries) return entries;
  }
  return null;
}

/** One point per slot. Slots between two forecast steps repeat the earlier one. */
function alignToSlots(entries: ForecastEntry[], slotTimes: number[]): HourlyWeatherPoint[] {
  const points: HourlyWeatherPoint[] = [];
  for (const slotMs of slotTimes) {
    const entry = entries.filter(({ timeMs }) => timeMs <= slotMs).at(-1) ?? entries[0];
    // Points must match the slots by index, so the list ends where the forecast does.
    if (Math.abs(slotMs - entry.timeMs) >= MAX_STEP_MS) break;
    const { timeMs: _timeMs, ...values } = entry;
    points.push({ timeIso: toHourIso(slotMs), ...toLocalTime(slotMs), ...values });
  }
  return points;
}

async function loadSnapshot(): Promise<RegionalWeatherSnapshot> {
  const forecasts: (ForecastEntry[] | null)[] = [];
  for (let start = 0; start < WEATHER_ZONES.length; start += BATCH_SIZE) {
    if (start > 0) await new Promise((resolve) => setTimeout(resolve, BATCH_SPACING_MS));
    const batch = WEATHER_ZONES.slice(start, start + BATCH_SIZE);
    forecasts.push(...(await Promise.all(batch.map(requestZone))));
  }

  const starts = forecasts.flatMap((entries) => (entries ? [entries[0].timeMs] : []));
  if (starts.length === 0) throw new Error('Could not load the weather forecast.');

  const now = Date.now();
  const firstSlot = Math.max(floorToHour(now), Math.min(...starts));
  const slotTimes = Array.from({ length: SLOT_COUNT }, (_, index) => firstSlot + index * HOUR_MS);
  const byZone = Object.fromEntries(
    WEATHER_ZONES.map(({ id }, index) => {
      const entries = forecasts[index];
      return [id, entries ? alignToSlots(entries, slotTimes) : []];
    }),
  ) as Record<WeatherZoneId, HourlyWeatherPoint[]>;

  const slotCount = Math.max(...Object.values(byZone).map(({ length }) => length));
  if (slotCount === 0) throw new Error('The weather forecast does not cover the current time.');
  return {
    fetchedAt: new Date(now).toISOString(),
    slots: slotTimes.slice(0, slotCount).map(toHourIso),
    byZone,
  };
}

/* -------------------------------------------------------------------------- */
/* Cache                                                                       */
/* -------------------------------------------------------------------------- */

const CACHE_KEY = 'krjp-3d-weather-v1';
const CACHE_TTL_MS = 45 * 60_000;
/** Zones that failed get another chance sooner. */
const PARTIAL_CACHE_TTL_MS = 5 * 60_000;

/** Covers browsers that block or have run out of storage. */
let memoryCache: RegionalWeatherSnapshot | null = null;
let pendingSnapshot: Promise<RegionalWeatherSnapshot> | null = null;

function isSnapshot(value: unknown): value is RegionalWeatherSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const { fetchedAt, slots, byZone } = value as Partial<RegionalWeatherSnapshot>;
  return (
    typeof fetchedAt === 'string' &&
    Array.isArray(slots) &&
    typeof byZone === 'object' &&
    byZone !== null &&
    WEATHER_ZONES.every(({ id }) => Array.isArray(byZone[id]))
  );
}

function isFresh({ fetchedAt, byZone }: RegionalWeatherSnapshot): boolean {
  const isComplete = WEATHER_ZONES.every(({ id }) => byZone[id].length > 0);
  const age = Date.now() - Date.parse(fetchedAt);
  return age >= 0 && age < (isComplete ? CACHE_TTL_MS : PARTIAL_CACHE_TTL_MS);
}

function readCache(): RegionalWeatherSnapshot | null {
  if (memoryCache && isFresh(memoryCache)) return memoryCache;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    memoryCache = isSnapshot(stored) && isFresh(stored) ? stored : null;
  } catch {
    memoryCache = null;
  }
  return memoryCache;
}

function writeCache(snapshot: RegionalWeatherSnapshot) {
  memoryCache = snapshot;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // The copy in memory still serves this visit.
  }
}

/** Settles like `promise`, or rejects as soon as the signal aborts. */
function withSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * Forecast for all zones, from the cache when it is recent enough. `force` skips the cache. Rejects
 * when no zone could be loaded, or with the signal's reason when aborted.
 *
 * Simultaneous callers share one request. Aborting only stops the caller from waiting: the request
 * finishes and fills the cache, so that mounting a component again does not start over.
 */
export async function fetchRegionalWeather(
  options: { force?: boolean; signal?: AbortSignal } = {},
): Promise<RegionalWeatherSnapshot> {
  const { force = false, signal } = options;
  signal?.throwIfAborted();
  const cached = force ? null : readCache();
  if (cached) return cached;

  pendingSnapshot ??= loadSnapshot()
    .then((snapshot) => {
      writeCache(snapshot);
      return snapshot;
    })
    .finally(() => {
      pendingSnapshot = null;
    });
  return withSignal(pendingSnapshot, signal);
}

/* -------------------------------------------------------------------------- */
/* Lookups                                                                     */
/* -------------------------------------------------------------------------- */

export function getNearestWeatherZone(lat: number, lng: number): WeatherZoneId {
  const distanceTo = (candidate: WeatherZone) =>
    computeHaversineKm([lat, lng], [candidate.lat, candidate.lng]);
  return WEATHER_ZONES.reduce((nearest, candidate) =>
    distanceTo(candidate) < distanceTo(nearest) ? candidate : nearest,
  ).id;
}

/** Weather of a zone at a slot. Indexes past either end give the first or last hour. */
export function getZoneWeatherAtHour(
  snapshot: RegionalWeatherSnapshot | null,
  zoneId: WeatherZoneId,
  hourIndex: number,
): HourlyWeatherPoint | null {
  const points = snapshot?.byZone[zoneId] ?? [];
  const index = Math.min(points.length - 1, Math.max(0, Math.round(hourIndex)));
  return points[index] ?? null;
}

/** YYYY-MM-DD of a 1-based trip day. Null when the trip has no valid start date. */
function getTripDate(tripStartDate: string, day: number): string | null {
  const startMs = Date.parse(`${tripStartDate}T00:00:00Z`);
  if (Number.isNaN(startMs)) return null;
  return new Date(startMs + (day - 1) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Weather at a stop when the trip gets there. Stops outside the forecast, or without a time, show
 * the hour that is being inspected instead.
 */
export function getWeatherForStop(
  snapshot: RegionalWeatherSnapshot | null,
  item: Pick<ItineraryItem, 'lat' | 'lng' | 'coords' | 'day' | 'time'>,
  tripStartDate: string,
  activeHourIndex: number,
): HourlyWeatherPoint | null {
  if (!snapshot) return null;
  const zoneId = getNearestWeatherZone(...getItemLatLng(item));
  const date = getTripDate(tripStartDate, item.day);
  const hour = Number.parseInt(item.time.split(':')[0], 10);
  const scheduled = snapshot.byZone[zoneId].find(
    ({ localDate, localHour }) => localDate === date && localHour === hour,
  );
  return scheduled ?? getZoneWeatherAtHour(snapshot, zoneId, activeHourIndex);
}

/* -------------------------------------------------------------------------- */
/* Manual preview                                                              */
/* -------------------------------------------------------------------------- */

type ManualValues = Pick<
  HourlyWeatherPoint,
  'tempC' | 'precipMm' | 'cloudCoverPct' | 'windSpeedMs' | 'humidityPct' | 'symbolCode'
>;

function manual(
  tempC: number,
  precipMm: number,
  cloudCoverPct: number,
  windSpeedMs: number,
  humidityPct: number,
  symbolCode: string,
): ManualValues {
  return { tempC, precipMm, cloudCoverPct, windSpeedMs, humidityPct, symbolCode };
}

const MANUAL_VALUES: Record<WeatherCondition, ManualValues> = {
  clear: manual(18, 0, 5, 2, 50, 'clearsky_day'),
  partly_cloudy: manual(16, 0, 45, 2.5, 55, 'partlycloudy_day'),
  cloudy: manual(14, 0, 95, 3, 68, 'cloudy'),
  fog: manual(9, 0, 90, 0.8, 96, 'fog'),
  rain: manual(12, 2.5, 100, 4, 88, 'rain'),
  heavy_rain: manual(11, 8, 100, 8, 94, 'heavyrain'),
  thunder: manual(14, 10, 100, 10, 92, 'heavyrainandthunder'),
  snow: manual(-1, 1.5, 100, 3, 86, 'snow'),
  sleet: manual(1, 1.8, 100, 4, 90, 'sleet'),
};

/** Made-up weather for the current hour, for trying out the effects without a forecast. */
export function buildManualWeatherPoint(condition: WeatherCondition): HourlyWeatherPoint {
  const timeMs = floorToHour(Date.now());
  return {
    timeIso: toHourIso(timeMs),
    ...toLocalTime(timeMs),
    condition,
    ...MANUAL_VALUES[condition],
  };
}
