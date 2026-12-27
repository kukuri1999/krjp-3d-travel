/// <reference types="vite/client" />
import { buildRealRouteWaypoints, isAirborneLeg } from '../data/realRoutes';
import type { ItineraryItem, Locale, TransportType } from '../types/trip';
import { sceneToLatLon } from './geo';

/** [lat, lng] in WGS84 degrees, the order Leaflet expects. */
type LatLng = [number, number];

type RouteStop = Pick<ItineraryItem, 'lat' | 'lng' | 'coords'>;

export interface StreetRouteResult {
  /** [lat, lng] pairs, ready for a Leaflet polyline. */
  latLngs: [number, number][];
  distanceKm: number;
  /** Estimated from typical speeds, or from OSRM. Unknown for flights and ferries. */
  durationMin?: number;
  source: 'osrm' | 'graph' | 'flight' | 'ferry';
}

/* -------------------------------------------------------------------------- */
/* Positions and distances                                                     */
/* -------------------------------------------------------------------------- */

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** GPS position of a stop. Stops saved without one get it from their place in the 3D scene. */
export function getItemLatLng(item: RouteStop): [number, number] {
  if (isFiniteNumber(item.lat) && isFiniteNumber(item.lng)) return [item.lat, item.lng];
  const { lat, lng } = sceneToLatLon(item.coords[0], item.coords[2]);
  return [lat, lng];
}

/** Great-circle distance in kilometres. */
export function computeHaversineKm(a: [number, number], b: [number, number]): number {
  const halfLat = toRadians(b[0] - a[0]) / 2;
  const halfLng = toRadians(b[1] - a[1]) / 2;
  const h =
    Math.sin(halfLat) ** 2 +
    Math.cos(toRadians(a[0])) * Math.cos(toRadians(b[0])) * Math.sin(halfLng) ** 2;
  // Rounding can push h just past 1 for opposite points, where asin would return NaN.
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** Length of a polyline in kilometres. */
export function computePolylineKm(latLngs: [number, number][]): number {
  let total = 0;
  for (let index = 1; index < latLngs.length; index += 1) {
    total += computeHaversineKm(latLngs[index - 1], latLngs[index]);
  }
  return total;
}

/* -------------------------------------------------------------------------- */
/* Formatting                                                                  */
/* -------------------------------------------------------------------------- */

/** e.g. "450m", "3.2km" or "128km". */
export function formatDistance(km: number, locale: Locale = 'ko'): string {
  if (km < 0.05) {
    if (locale === 'ja') return '徒歩すぐ';
    if (locale === 'en') return 'Steps away';
    return '바로 인근';
  }
  // Units are picked after rounding, so 0.998 km reads "1.0km" and never "1000m".
  const meters = Math.round(km * 100) * 10;
  if (meters < 1000) return `${meters}m`;
  const tenths = Math.round(km * 10) / 10;
  return tenths < 10 ? `${tenths.toFixed(1)}km` : `${Math.round(km)}km`;
}

/** e.g. "약 25분", "~25 min" or "約25分". */
export function formatDurationMin(minutes: number, locale: Locale = 'ko'): string {
  const total = Math.max(1, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (locale === 'ja') {
    return `約${hours > 0 ? `${hours}時間` : ''}${rest > 0 ? `${rest}分` : ''}`;
  }
  if (locale === 'en') {
    if (hours > 0 && rest > 0) return `~${hours}h ${rest}m`;
    if (hours > 0) return `~${hours}h`;
    return `~${rest} min`;
  }
  const parts = [hours > 0 ? `${hours}시간` : '', rest > 0 ? `${rest}분` : ''];
  return `약 ${parts.filter(Boolean).join(' ')}`;
}

/* -------------------------------------------------------------------------- */
/* Instant routes                                                              */
/* -------------------------------------------------------------------------- */

const FLIGHT_POINTS = 28;
/** Height of the flight arc as a share of the distance flown. */
const FLIGHT_BOW = 0.12;

/** Smooth arc between two airports that bows to the north, like great circles on a flat map. */
function buildFlightArc(from: LatLng, to: LatLng): LatLng[] {
  // Degrees of longitude shrink away from the equator, so measure in degrees of latitude.
  const lngScale = Math.cos(toRadians((from[0] + to[0]) / 2));
  const north = to[0] - from[0];
  const east = (to[1] - from[1]) * lngScale;
  // The perpendicular on the northern side of the straight line
  const side = east < 0 ? -1 : 1;
  const bowNorth = east * side * FLIGHT_BOW;
  const bowEast = (-north * side * FLIGHT_BOW) / lngScale;

  return Array.from({ length: FLIGHT_POINTS }, (_, index): LatLng => {
    if (index === FLIGHT_POINTS - 1) return [...to];
    const t = index / (FLIGHT_POINTS - 1);
    const bow = 4 * t * (1 - t);
    return [
      from[0] + (to[0] - from[0]) * t + bowNorth * bow,
      from[1] + (to[1] - from[1]) * t + bowEast * bow,
    ];
  });
}

const WALKING_KMH = 4.8;
const TRAIN_KMH = 85;
const SHINKANSEN_KMH = 210;
/** Cars and buses speed up from city streets to expressways as the distance grows. */
const ROAD_KMH = { city: 45, expressway: 65 };
const CITY_MAX_KM = 10;
const EXPRESSWAY_MIN_KM = 100;

function getTypicalKmh(transport: TransportType, distanceKm: number): number | null {
  switch (transport) {
    case 'walk':
      return WALKING_KMH;
    case 'car':
    case 'bus': {
      const share = (distanceKm - CITY_MAX_KM) / (EXPRESSWAY_MIN_KM - CITY_MAX_KM);
      const { city, expressway } = ROAD_KMH;
      return city + (expressway - city) * Math.min(1, Math.max(0, share));
    }
    case 'train':
      return TRAIN_KMH;
    case 'shinkansen':
      return SHINKANSEN_KMH;
    case 'flight':
    case 'ferry':
      return null;
  }
}

function estimateDurationMin(transport: TransportType, distanceKm: number): number | undefined {
  const kmh = getTypicalKmh(transport, distanceKm);
  return kmh === null ? undefined : (distanceKm / kmh) * 60;
}

/**
 * Route between two stops without any network access, so a map can draw every leg on its first
 * frame. Starts and ends exactly at the stops.
 */
export function getInstantRoutePreview(
  from: RouteStop,
  to: RouteStop,
  transport: TransportType,
): StreetRouteResult {
  const start = getItemLatLng(from);
  const end = getItemLatLng(to);
  if (isAirborneLeg(from.coords, to.coords, transport)) {
    return {
      latLngs: buildFlightArc(start, end),
      distanceKm: computeHaversineKm(start, end),
      source: 'flight',
    };
  }

  // Scene positions are rounded to about 20 m, so the ends come from the stops themselves.
  const between = buildRealRouteWaypoints(from.coords, to.coords, transport)
    .slice(1, -1)
    .map(([x, , z]): LatLng => {
      const { lat, lng } = sceneToLatLon(x, z);
      return [lat, lng];
    });
  const latLngs = [start, ...between, end];
  const distanceKm = computePolylineKm(latLngs);
  return {
    latLngs,
    distanceKm,
    durationMin: estimateDurationMin(transport, distanceKm),
    source: transport === 'ferry' ? 'ferry' : 'graph',
  };
}

/* -------------------------------------------------------------------------- */
/* Street routes from OSRM                                                     */
/* -------------------------------------------------------------------------- */

/**
 * OSRM server run or licensed by the operator, e.g. "https://osrm.example.com". There is no default
 * on purpose: the public demo server is not meant for production or commercial use.
 */
const CUSTOM_OSRM_BASE = (import.meta.env.VITE_OSRM_BASE_URL as string | undefined)?.trim();
/** False when every route comes from the built-in graph and `fetchStreetRoute` adds nothing. */
export const HAS_STREET_ROUTER = Boolean(CUSTOM_OSRM_BASE);

const OSRM_TIMEOUT_MS = 4000;
const OSRM_MIN_KM = 0.04;
const OSRM_MAX_KM = 450;

type OsrmProfile = 'foot' | 'driving';

interface PendingRoute {
  /** Null when the request failed. Never rejects. */
  promise: Promise<StreetRouteResult | null>;
  controller: AbortController;
  /** Callers still waiting. The request is cancelled once all of them have given up. */
  waiting: number;
}

const routeCache = new Map<string, StreetRouteResult>();
const pendingRoutes = new Map<string, PendingRoute>();

/** Trains follow the rail graph, which matches the real tracks better than any road would. */
function getOsrmProfile(transport: TransportType): OsrmProfile | null {
  if (transport === 'walk') return 'foot';
  return transport === 'car' || transport === 'bus' ? 'driving' : null;
}

function parseOsrmRoute(data: unknown, profile: OsrmProfile): StreetRouteResult | null {
  const route = (
    data as {
      routes?: { distance?: unknown; duration?: unknown; geometry?: { coordinates?: unknown } }[];
    } | null
  )?.routes?.[0];
  const coordinates = route?.geometry?.coordinates;
  if (!route || !Array.isArray(coordinates) || coordinates.length < 2) return null;
  if (!isFiniteNumber(route.distance) || !isFiniteNumber(route.duration)) return null;

  const latLngs: LatLng[] = [];
  for (const point of coordinates as unknown[]) {
    if (!Array.isArray(point)) return null;
    const [lng, lat] = point as unknown[];
    if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) return null;
    latLngs.push([lat, lng]);
  }
  const distanceKm = route.distance / 1000;
  // Servers with only a car profile answer `foot` requests with driving times.
  const durationMin =
    profile === 'foot' ? estimateDurationMin('walk', distanceKm) : route.duration / 60;
  return { latLngs, distanceKm, durationMin, source: 'osrm' };
}

async function requestOsrmRoute(
  url: string,
  profile: OsrmProfile,
  controller: AbortController,
): Promise<StreetRouteResult | null> {
  const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok ? parseOsrmRoute(await response.json(), profile) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function startRequest(key: string, url: string, profile: OsrmProfile): PendingRoute {
  const controller = new AbortController();
  const promise = requestOsrmRoute(url, profile, controller).then((route) => {
    if (route) routeCache.set(key, route);
    // A cancelled request may already have been replaced by a new one for the same leg.
    if (pendingRoutes.get(key)?.controller === controller) pendingRoutes.delete(key);
    return route;
  });
  const pending: PendingRoute = { promise, controller, waiting: 0 };
  pendingRoutes.set(key, pending);
  return pending;
}

/** Waits for a shared request. Resolves to null as soon as this caller's own signal aborts. */
function waitForRoute(
  key: string,
  pending: PendingRoute,
  signal?: AbortSignal,
): Promise<StreetRouteResult | null> {
  pending.waiting += 1;
  return new Promise((resolve) => {
    const giveUp = () => {
      pending.waiting -= 1;
      if (pending.waiting === 0) {
        if (pendingRoutes.get(key) === pending) pendingRoutes.delete(key);
        pending.controller.abort();
      }
      resolve(null);
    };
    signal?.addEventListener('abort', giveUp, { once: true });
    void pending.promise.then((route) => {
      signal?.removeEventListener('abort', giveUp);
      resolve(route);
    });
  });
}

/**
 * Route along real streets for walks, cars and buses when an OSRM server is configured, and the
 * instant preview for everything else. Without one there are no network requests at all.
 * Never rejects: any failure, timeout or abort resolves to the preview. Finished routes are cached
 * and identical legs share one request. Failed ones are tried again on the next call.
 */
export async function fetchStreetRoute(
  from: RouteStop,
  to: RouteStop,
  transport: TransportType,
  signal?: AbortSignal,
): Promise<StreetRouteResult> {
  const fallback = getInstantRoutePreview(from, to, transport);
  const profile = getOsrmProfile(transport);
  if (!CUSTOM_OSRM_BASE || !profile || fallback.source === 'flight' || signal?.aborted) return fallback;

  const start = getItemLatLng(from);
  const end = getItemLatLng(to);
  const straightKm = computeHaversineKm(start, end);
  if (!(straightKm >= OSRM_MIN_KM && straightKm <= OSRM_MAX_KM)) return fallback;

  const key = `${profile}:${toKey(start)}->${toKey(end)}`;
  const cached = routeCache.get(key);
  if (cached) return cached;

  const url =
    `${CUSTOM_OSRM_BASE.replace(/\/+$/, '')}/route/v1/${profile}/${start[1]},${start[0]};${end[1]},${end[0]}` +
    '?overview=full&geometries=geojson';
  const pending = pendingRoutes.get(key) ?? startRequest(key, url, profile);
  return (await waitForRoute(key, pending, signal)) ?? fallback;
}

function toKey([lat, lng]: LatLng): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}
