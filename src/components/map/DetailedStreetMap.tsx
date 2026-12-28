/// <reference types="vite/client" />
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Map as MapIcon, Minus, Plus, Route, Satellite } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { TRANSPORT_META, getDayColor, inferRegionFromCoords } from '../../data/presets';
import { DECORATIVE_CORRIDORS } from '../../data/realRoutes';
import { getStopPassCoverage } from '../../data/transitPasses';
import type { TransitPass } from '../../data/transitPasses';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { translate } from '../../i18n/translations';
import type { TranslationKey } from '../../i18n/translations';
import type {
  CameraFocusPreset,
  CategoryType,
  DayNumber,
  ItineraryItem,
  Locale,
  RegionId,
  TransportType,
} from '../../types/trip';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsPlaceUrl,
  latLonToScene,
  sceneToLatLon,
} from '../../utils/geo';
import {
  HAS_STREET_ROUTER,
  fetchStreetRoute,
  formatDistance,
  formatDurationMin,
  getInstantRoutePreview,
  getItemLatLng,
} from '../../utils/streetRouting';
import type { StreetRouteResult } from '../../utils/streetRouting';
import {
  buildManualWeatherPoint,
  getWeatherForStop,
  WEATHER_META,
} from '../../utils/weather';
import type {
  HourlyWeatherPoint,
  RegionalWeatherSnapshot,
  WeatherCondition,
  WeatherMode,
} from '../../utils/weather';
import { formatFlight } from '../scene/RouteNetwork';

export interface DetailedStreetMapProps {
  items: ItineraryItem[];
  selectedDay: DayNumber | 'all';
  selectedItemId: string | null;
  locale: Locale;
  pickMode: boolean;
  /** Pixels covered by the sidebar on the left. Every view is centred on the rest. */
  insetLeft: number;
  focusPreset: CameraFocusPreset | null;
  /** Bump to go to the selected stop again. */
  focusItemNonce: number;
  /** Bump to fit the selected day, or the whole trip, into view again. */
  fitDayNonce: number;
  isTourActive: boolean;
  /** Continuous position along the itinerary, 0 to items.length - 1. */
  tourProgress: number;
  tripStartDate?: string;
  weatherMode?: WeatherMode;
  manualWeather?: WeatherCondition;
  weatherSnapshot?: RegionalWeatherSnapshot | null;
  weatherHourIndex?: number;
  activePass?: TransitPass | null;
  /** Bump to dismiss any open marker popup (e.g. when a right-side overlay panel opens). */
  dismissPopupNonce?: number;
  onSelectItem: (id: string) => void;
  onEditItem: (item: ItineraryItem) => void;
  onPickLocation: (coords: [number, number, number], region: RegionId) => void;
  /** Called when a marker opens its popup, which needs the space of any floating panel. */
  onOpenStopPopup?: () => void;
}

/** [lat, lng] in WGS84 degrees. */
type LatLng = [number, number];

/* -------------------------------------------------------------------------- */
/* Base maps                                                                   */
/* -------------------------------------------------------------------------- */

type BaseLayerId = 'voyager' | 'osm' | 'satellite';

const OSM_LINK = '<a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const MAX_ZOOM = 19;

interface BaseLayer {
  id: BaseLayerId;
  label: TranslationKey;
  Icon: LucideIcon;
  url: string;
  options: L.TileLayerOptions;
}

const GSI_CREDIT: Record<Locale, string> = {
  ko: '출처: <a href="https://maps.gsi.go.jp/development/ichiran.html">일본 국토지리원 (GSI)</a> (CC BY 4.0)',
  en: 'Source: <a href="https://maps.gsi.go.jp/development/ichiran.html">GSI Japan</a> (CC BY 4.0)',
  ja: '出典：<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a> (CC BY 4.0)',
};

/*
 * Operators can switch to tile hosts of their own. Those usually ask for a credit too, which goes
 * into the matching attribution variable as HTML.
 */
const CUSTOM_OSM_TILE_URL = (import.meta.env.VITE_OSM_TILE_URL as string | undefined)?.trim();
const OSM_TILE_URL = CUSTOM_OSM_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_TILE_CREDIT = (import.meta.env.VITE_OSM_TILE_ATTRIBUTION as string | undefined)?.trim();

const CUSTOM_SAT_TILE_URL = (
  import.meta.env.VITE_SATELLITE_TILE_URL as string | undefined
)?.trim();
const SAT_TILE_URL =
  CUSTOM_SAT_TILE_URL || 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg';
const SAT_TILE_CREDIT = (
  import.meta.env.VITE_SATELLITE_TILE_ATTRIBUTION as string | undefined
)?.trim();

/**
 * None of these need an API key. OpenStreetMap is the default because it covers both countries with
 * native street and station names. The other two come from the Geospatial Information Authority of
 * Japan and have no detail outside of Japan.
 */
const BASE_LAYERS: BaseLayer[] = [
  {
    id: 'osm',
    label: 'detailMap.layerOsm',
    Icon: Route,
    url: OSM_TILE_URL,
    options: {
      maxZoom: MAX_ZOOM,
      attribution: [`© ${OSM_LINK} contributors`, OSM_TILE_CREDIT].filter(Boolean).join(' · '),
    },
  },
  {
    id: 'voyager',
    label: 'detailMap.layerVoyager',
    Icon: MapIcon,
    url: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png',
    // Tiles end at 18. Enlarging them beyond that beats a blank map.
    options: { maxNativeZoom: 18, maxZoom: MAX_ZOOM, attribution: GSI_CREDIT.ja },
  },
  {
    id: 'satellite',
    label: 'detailMap.layerSatellite',
    Icon: Satellite,
    url: SAT_TILE_URL,
    options: {
      maxNativeZoom: 18,
      maxZoom: MAX_ZOOM,
      attribution: CUSTOM_SAT_TILE_URL ? SAT_TILE_CREDIT : GSI_CREDIT.ja,
    },
  },
];

const ZOOM_IN: Record<Locale, string> = { ko: '확대', en: 'Zoom in', ja: '拡大' };
const ZOOM_OUT: Record<Locale, string> = { ko: '축소', en: 'Zoom out', ja: '縮小' };

/* -------------------------------------------------------------------------- */
/* Styles                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Markers are plain HTML that Leaflet owns, and Leaflet's own rules are unlayered, so Tailwind
 * utilities cannot override them.
 */
const MAP_STYLES = `
.dm-map .leaflet-container { font: inherit; background: #dfe8ee; }
.dm-map .leaflet-control-attribution { font-size: 10px; line-height: 16px; }
.dm-map.is-picking .leaflet-container,
.dm-map.is-picking .leaflet-grab { cursor: crosshair; }
.dm-map.is-picking .leaflet-interactive { pointer-events: none !important; }

.dm-pin {
  position: absolute; left: -19px; bottom: 0; width: 38px; height: 50px;
  transform-origin: 50% 100%;
  transform: rotate(var(--tilt)) scale(1);
  transition: transform 0.22s ease-out, opacity 0.22s ease-out;
}
.dm-pin svg { display: block; }
.dm-face {
  position: absolute; left: 0; top: -1px; width: 38px; height: 38px;
  display: grid; place-items: center; transform: rotate(calc(var(--tilt) * -1));
  color: #0f172a; font-size: 15px; font-weight: 800; line-height: 1; letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
}
.dm-badge {
  position: absolute; top: -5px; right: -6px; width: 20px; height: 20px;
  display: grid; place-items: center; border-radius: 50%; background: #fff;
  box-shadow: 0 0 0 1.5px var(--color); font-size: 11px; letter-spacing: 0;
}
.dm-halo { display: none; position: absolute; inset: 0; border-radius: 50%; }
.dm-stop:hover .dm-pin { transform: rotate(var(--tilt)) scale(1.12); }
.dm-stop.is-dimmed .dm-pin { opacity: 0.25; transform: rotate(var(--tilt)) scale(0.72); }
.dm-stop.is-dimmed:hover .dm-pin { opacity: 0.9; }
.dm-stop.is-selected .dm-pin { transform: rotate(var(--tilt)) scale(1.25); }
.dm-stop.is-selected .dm-halo {
  display: block; box-shadow: 0 0 0 3px #fff, 0 0 0 7px var(--color);
  animation: dm-pulse 1.7s ease-out infinite;
}
.dm-stop:focus-visible { outline: none; }
.dm-stop:focus-visible .dm-face { border-radius: 50%; outline: 3px solid #e11d48; outline-offset: 2px; }
@keyframes dm-pulse {
  from { transform: scale(0.9); opacity: 1; }
  to { transform: scale(1.55); opacity: 0; }
}

.dm-arrow svg { display: block; }
.dm-leg {
  position: absolute; width: max-content; padding: 3px 8px; border-radius: 999px;
  background: rgb(255 255 255 / 0.96); color: #0f172a;
  box-shadow: 0 0 0 1.5px var(--color), 0 2px 6px rgb(15 23 42 / 0.25);
  font-size: 11.5px; font-weight: 700; line-height: 1.35; white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dm-vehicle {
  position: absolute; left: -24px; top: -24px; width: 48px; height: 48px;
  display: grid; place-items: center; border-radius: 50%; background: #fff;
  border: 3px solid var(--color); font-size: 25px; line-height: 1;
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--color) 30%, transparent),
    0 0 26px 8px var(--color), 0 5px 14px rgb(15 23 42 / 0.35);
}

.dm-map .leaflet-tooltip.dm-tooltip {
  padding: 5px 10px; border: 0; border-radius: 10px; background: #0f172a; color: #fff;
  font-size: 12.5px; font-weight: 700; box-shadow: 0 4px 14px rgb(15 23 42 / 0.3);
}
.dm-map .leaflet-tooltip-top.dm-tooltip::before { border-top-color: #0f172a; }

.dm-map .dm-popup .leaflet-popup-content-wrapper {
  padding: 0; border-radius: 18px; box-shadow: 0 14px 38px rgb(15 23 42 / 0.3);
}
.dm-map .dm-popup .leaflet-popup-content { margin: 14px; font-size: 13px; line-height: 1.4; }
.dm-map .dm-popup a.leaflet-popup-close-button {
  top: 8px; right: 8px; width: 28px; height: 28px; line-height: 26px; font-size: 20px; color: #64748b;
}
`;

const CATEGORY_EMOJI: Record<Exclude<CategoryType, 'move'>, string> = {
  flight: '✈️',
  hotel: '🏨',
  onsen: '♨️',
  food: '🍜',
  sightseeing: '🏯',
  shopping: '🛍️',
};

/** Stops that are only about getting there show how one arrives. */
function getStopEmoji({ category, transport }: ItineraryItem): string {
  return category === 'move' ? TRANSPORT_META[transport].emoji : CATEGORY_EMOJI[category];
}

/** An icon without a size of its own: its content is placed around the exact map position. */
function createIcon(className: string, html: string): L.DivIcon {
  return L.divIcon({ className, html, iconSize: [0, 0] });
}

/* -------------------------------------------------------------------------- */
/* Stop positions                                                              */
/* -------------------------------------------------------------------------- */

/** About 40 m. */
const SHARED_STOP_SPREAD_DEG = 0.00035;
const MAX_FAN_STEP_DEG = 72;

interface StopPlacement {
  latLng: LatLng;
  /** Clockwise lean of the pin in degrees. */
  tilt: number;
}

/**
 * Stops at the very same spot, such as a hotel one returns to, are spread around it. Forty metres
 * vanish at city zoom, so their pins also lean apart like a fan and every number stays readable.
 */
function placeStops(items: ItineraryItem[]): StopPlacement[] {
  const groups = new Map<string, number[]>();
  const positions = items.map(getItemLatLng);
  positions.forEach(([lat, lng], index) => {
    const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  });

  const placements = positions.map((latLng): StopPlacement => ({ latLng, tilt: 0 }));
  for (const group of groups.values()) {
    if (group.length === 1) continue;
    const step = Math.min(MAX_FAN_STEP_DEG, 360 / group.length);
    group.forEach((itemIndex, slot) => {
      const [lat, lng] = positions[itemIndex];
      const tilt = (slot - (group.length - 1) / 2) * step;
      const angle = (tilt * Math.PI) / 180;
      const lngScale = Math.cos((lat * Math.PI) / 180);
      placements[itemIndex] = {
        latLng: [
          lat + Math.cos(angle) * SHARED_STOP_SPREAD_DEG,
          lng + (Math.sin(angle) * SHARED_STOP_SPREAD_DEG) / lngScale,
        ],
        tilt,
      };
    });
  }
  return placements;
}

/** Pixel offset from a stop to a point this far up along its leaning pin. */
function alongPin(tilt: number, distance: number): L.PointTuple {
  const angle = (tilt * Math.PI) / 180;
  return [Math.sin(angle) * distance, -Math.cos(angle) * distance];
}

/* -------------------------------------------------------------------------- */
/* Paths                                                                       */
/* -------------------------------------------------------------------------- */

/** A route measured in Mercator pixels at zoom 0. Each zoom level doubles them. */
interface MeasuredPath {
  points: L.Point[];
  /** Distance from the start to each point. */
  distances: number[];
  length: number;
}

const { EPSG3857 } = L.CRS;

function measurePath(latLngs: LatLng[]): MeasuredPath {
  const points = latLngs.map((latLng) => EPSG3857.latLngToPoint(L.latLng(latLng), 0));
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + points[index].distanceTo(points[index - 1]));
  }
  return { points, distances, length: distances[distances.length - 1] };
}

function getPointAt({ points, distances, length }: MeasuredPath, distance: number): L.Point {
  const target = Math.min(length, Math.max(0, distance));
  const next = distances.findIndex((value) => value >= target);
  if (next <= 0) return points[0];
  const start = distances[next - 1];
  const share = (target - start) / (distances[next] - start);
  return points[next - 1].add(points[next].subtract(points[next - 1]).multiplyBy(share));
}

function toLatLng(point: L.Point): L.LatLng {
  return EPSG3857.pointToLatLng(point, 0);
}

/** Direction of travel in screen radians, measured over a few pixels to even out tiny bends. */
function getHeadingAt(path: MeasuredPath, distance: number, zoom: number): number {
  const reach = 6 / 2 ** zoom;
  const ahead = getPointAt(path, distance + reach);
  const behind = getPointAt(path, distance - reach);
  return Math.atan2(ahead.y - behind.y, ahead.x - behind.x);
}

/** Streets end at the nearest road, so the stops themselves close the gap to their pins. */
function connectToStops(from: LatLng, route: StreetRouteResult, to: LatLng): LatLng[] {
  return [from, ...route.latLngs, to];
}

/* -------------------------------------------------------------------------- */
/* Legs                                                                        */
/* -------------------------------------------------------------------------- */

interface Leg {
  /** Identifies the pair of places, so finished routes survive unrelated edits. */
  routeKey: string;
  from: ItineraryItem;
  to: ItineraryItem;
  preview: StreetRouteResult;
}

function buildLegs(items: ItineraryItem[]): Leg[] {
  return items.slice(1).map((to, index) => {
    const from = items[index];
    const [start, end] = [from, to].map((item) =>
      getItemLatLng(item)
        .map((degrees) => degrees.toFixed(5))
        .join(','),
    );
    return {
      routeKey: `${to.transport}:${start}->${end}`,
      from,
      to,
      preview: getInstantRoutePreview(from, to, to.transport),
    };
  });
}

/** Keeps the load on the routing server low. Queued requests would run into their timeout. */
const PARALLEL_REQUESTS = 3;

/** Street routes that have arrived so far, by `routeKey`. Stays empty without a routing server. */
function useStreetRoutes(legs: Leg[]): Record<string, StreetRouteResult> {
  const [routes, setRoutes] = useState<Record<string, StreetRouteResult>>({});
  const loaded = useRef(new Set<string>());

  useEffect(() => {
    if (!HAS_STREET_ROUTER) return;
    const controller = new AbortController();
    const { signal } = controller;
    const queue = legs.filter(
      ({ routeKey, to, preview }) =>
        preview.source === 'graph' &&
        (to.transport === 'walk' || to.transport === 'car' || to.transport === 'bus') &&
        !loaded.current.has(routeKey),
    );
    const work = async () => {
      for (let leg = queue.shift(); leg && !signal.aborted; leg = queue.shift()) {
        const { routeKey, from, to } = leg;
        const route = await fetchStreetRoute(from, to, to.transport, signal);
        if (signal.aborted) return;
        if (route.source !== 'osrm') continue;
        loaded.current.add(routeKey);
        setRoutes((current) => ({ ...current, [routeKey]: route }));
      }
    };
    for (let worker = 0; worker < PARALLEL_REQUESTS; worker += 1) void work();
    return () => controller.abort();
  }, [legs]);

  return routes;
}

/** What actually moves along a route: a bus trip across the sea has to be a flight. */
function getRouteTransport(route: StreetRouteResult, transport: TransportType): TransportType {
  return route.source === 'flight' || route.source === 'ferry' ? route.source : transport;
}

function formatLeg(route: StreetRouteResult, transport: TransportType, locale: Locale): string {
  const { emoji } = TRANSPORT_META[getRouteTransport(route, transport)];
  const distance = formatDistance(route.distanceKm, locale);
  return route.durationMin === undefined
    ? `${emoji} ${distance}`
    : `${emoji} ${distance} · ${formatDurationMin(route.durationMin, locale)}`;
}

/** Strokes of a route from bottom to top. */
function getStrokes(transport: TransportType, color: string): L.PolylineOptions[] {
  const casing = (weight: number, opacity = 0.95): L.PolylineOptions => ({
    color: '#ffffff',
    weight,
    opacity,
  });
  switch (transport) {
    case 'flight':
      return [casing(6, 0.6), { color, weight: 3, dashArray: '8 8' }];
    case 'ferry':
      return [casing(6, 0.6), { color, weight: 3.5, dashArray: '14 7' }];
    case 'walk':
      return [casing(7), { color, weight: 4, dashArray: '2 7' }];
    case 'shinkansen':
    case 'train':
      return [
        { color: '#334155', weight: 9.5, opacity: 0.45 },
        casing(8),
        { color, weight: 4.5 },
        // Sleepers, as railways have on paper maps
        { color: '#ffffff', weight: 1.5, dashArray: '5 9', lineCap: 'butt' },
      ];
    case 'bus':
    case 'car':
      return [casing(8), { color, weight: 4.5 }];
  }
}

const DIMMED_ROUTE_OPACITY = 0.2;
const ROUTE_HIT_WEIGHT = 20;

/** Routes shorter than this on screen have no room for an arrow, or for a label. */
const MIN_ARROW_LENGTH_PX = 44;
const MIN_LABEL_LENGTH_PX = 56;
/** Legs of the selected stop are labelled even when they are this short. */
const MIN_SELECTED_LABEL_LENGTH_PX = 26;
/** From here on single streets matter and labels no longer pile up. */
const LABEL_ZOOM = 11;

/** Distances from the start at which arrows go, in pixels. */
function getArrowDistances(length: number): number[] {
  if (length < MIN_ARROW_LENGTH_PX) return [];
  if (length < 150) return [length / 2];
  const arrows = [length * 0.35, length * 0.65];
  // Up close the middle of a long leg is far off screen, so show the way at both ends too.
  return length < 700 ? arrows : [80, ...arrows, length - 80];
}

const ARROW_PANE = 'dm-arrows';
const LABEL_PANE = 'dm-labels';

interface RouteLegProps {
  map: L.Map;
  zoom: number;
  route: StreetRouteResult;
  from: LatLng;
  to: LatLng;
  transport: TransportType;
  day: DayNumber;
  dimmed: boolean;
  /** Text of the badge. */
  label: string;
  showLabel: boolean;
  /** One end of the leg is the selected stop. */
  touchesSelection: boolean;
  destinationId: string;
  onSelect: (id: string) => void;
}

const RouteLeg = memo(function RouteLeg({
  map,
  zoom,
  route,
  from,
  to,
  transport,
  day,
  dimmed,
  label,
  showLabel,
  touchesSelection,
  destinationId,
  onSelect,
}: RouteLegProps) {
  const latLngs = useMemo(() => connectToStops(from, route, to), [from, route, to]);
  const path = useMemo(() => measurePath(latLngs), [latLngs]);
  const routeTransport = getRouteTransport(route, transport);
  const color = getDayColor(day);

  useEffect(() => {
    const strokes = getStrokes(routeTransport, color).map((options) =>
      L.polyline(latLngs, {
        lineCap: 'round',
        lineJoin: 'round',
        ...options,
        opacity: (options.opacity ?? 1) * (dimmed ? DIMMED_ROUTE_OPACITY : 1),
        interactive: false,
      }),
    );
    // Invisible and wide, because thin lines are hard to hit.
    const target = L.polyline(latLngs, {
      weight: ROUTE_HIT_WEIGHT,
      opacity: 0,
      bubblingMouseEvents: false,
    }).on('click', () => onSelect(destinationId));

    const lines = [...strokes, target];
    lines.forEach((line) => line.addTo(map));
    // Legs of other days never cover those of the selected one.
    if (dimmed) [...lines].reverse().forEach((line) => line.bringToBack());
    return () => lines.forEach((line) => line.remove());
  }, [map, latLngs, routeTransport, color, dimmed, destinationId, onSelect]);

  const scale = 2 ** zoom;
  const screenLength = path.length * scale;

  useEffect(() => {
    if (dimmed) return;
    const arrows = getArrowDistances(screenLength).map((distance) => {
      const at = distance / scale;
      const degrees = (getHeadingAt(path, at, zoom) * 180) / Math.PI;
      return L.marker(toLatLng(getPointAt(path, at)), {
        pane: ARROW_PANE,
        interactive: false,
        keyboard: false,
        icon: createIcon(
          'dm-arrow',
          `<svg width="20" height="20" viewBox="-10 -10 20 20" style="position:absolute;left:-10px;top:-10px;transform:rotate(${degrees.toFixed(1)}deg)"><path d="M-5 -6.5 L7 0 L-5 6.5 L-2.2 0 Z" fill="${color}" stroke="#fff" stroke-width="2.6" stroke-linejoin="round" paint-order="stroke"/></svg>`,
        ),
      }).addTo(map);
    });
    return () => arrows.forEach((arrow) => arrow.remove());
  }, [map, path, zoom, scale, screenLength, color, dimmed]);

  const minLabelLength = touchesSelection ? MIN_SELECTED_LABEL_LENGTH_PX : MIN_LABEL_LENGTH_PX;
  const isLabelled = showLabel && !dimmed && screenLength >= minLabelLength;

  useEffect(() => {
    if (!isLabelled) return;
    const middle = path.length / 2;
    const heading = getHeadingAt(path, middle, zoom);
    // Sits beside the line rather than on it: above, or to the right of steep ones.
    let normal = { x: Math.sin(heading), y: -Math.cos(heading) };
    if (normal.y > 0.2 || (Math.abs(normal.y) <= 0.2 && normal.x < 0)) {
      normal = { x: -normal.x, y: -normal.y };
    }
    const shift = (share: number) =>
      `calc(${(share * 50 - 50).toFixed(1)}% + ${(share * 11).toFixed(1)}px)`;
    const marker = L.marker(toLatLng(getPointAt(path, middle)), {
      pane: LABEL_PANE,
      interactive: false,
      keyboard: false,
      icon: createIcon(
        '',
        `<div class="dm-leg" style="--color:${color};transform:translate(${shift(normal.x)},${shift(normal.y)})">${label}</div>`,
      ),
    }).addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, path, zoom, color, label, isLabelled]);

  return null;
});

/* -------------------------------------------------------------------------- */
/* Stop markers                                                                */
/* -------------------------------------------------------------------------- */

interface StopMarkerProps {
  map: L.Map;
  item: ItineraryItem;
  sequence: number;
  placement: StopPlacement;
  locale: Locale;
  dimmed: boolean;
  selected: boolean;
  onOpen: (id: string) => void;
}

const StopMarker = memo(function StopMarker({
  map,
  item,
  sequence,
  placement,
  locale,
  dimmed,
  selected,
  onOpen,
}: StopMarkerProps) {
  const markerRef = useRef<L.Marker | null>(null);
  const { id } = item;
  const color = getDayColor(item.day);
  const emoji = getStopEmoji(item);
  const time = item.time || translate(locale, 'item.timeUndecided');
  const label = `#${sequence} · ${time} ${item.locationName}`;

  useEffect(() => {
    const { latLng, tilt } = placement;
    const marker = L.marker(latLng, {
      riseOnHover: true,
      riseOffset: 2000,
      icon: createIcon(
        'dm-stop',
        `<div class="dm-pin" style="--tilt:${tilt.toFixed(1)}deg;--color:${color}">
          <svg width="38" height="50" viewBox="0 0 38 50" aria-hidden="true">
            <path d="M19 48.5 C16.5 43 3 30.5 3 18 A16 16 0 0 1 35 18 C35 30.5 21.5 43 19 48.5 Z" fill="${color}" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>
            <circle cx="19" cy="18" r="11.5" fill="#fff"/>
          </svg>
          <div class="dm-face"><span class="dm-halo"></span>${sequence}<span class="dm-badge" aria-hidden="true">${emoji}</span></div>
        </div>`,
      ),
    });
    // Names come from the user, so they go in as text and never as HTML.
    const text = document.createElement('span');
    text.textContent = label;
    const [x, y] = alongPin(tilt, 46);
    marker.bindTooltip(text, { direction: 'top', offset: [x, y - 8], className: 'dm-tooltip' });
    marker.on('click', () => onOpen(id));
    marker.addTo(map);
    marker.getElement()?.setAttribute('aria-label', label);
    markerRef.current = marker;
    return () => {
      marker.remove();
    };
  }, [map, id, sequence, placement, color, emoji, label, onOpen]);

  // On every render, because the effect above may just have replaced the marker.
  useEffect(() => {
    const marker = markerRef.current;
    marker?.getElement()?.classList.toggle('is-dimmed', dimmed && !selected);
    marker?.getElement()?.classList.toggle('is-selected', selected);
    marker?.setZIndexOffset(selected ? 1000 : dimmed ? -1000 : 0);
  });

  return null;
});

/* -------------------------------------------------------------------------- */
/* Popup                                                                       */
/* -------------------------------------------------------------------------- */

const POPUP_WIDTH = 268;

interface StopPopupProps {
  map: L.Map;
  placement: StopPlacement;
  onClose: () => void;
  children: ReactNode;
}

/** Leaflet positions the popup and React renders what is inside. */
function StopPopup({ map, placement, onClose, children }: StopPopupProps) {
  const [content] = useState(() => document.createElement('div'));

  useEffect(() => {
    const [x, y] = alongPin(placement.tilt, 58);
    const popup = L.popup({
      className: 'dm-popup',
      minWidth: POPUP_WIDTH,
      maxWidth: POPUP_WIDTH,
      offset: [x, y],
      // The map is already gliding to the stop and leaves room for the popup.
      autoPan: false,
    })
      .setLatLng(placement.latLng)
      .setContent(content)
      .openOn(map);
    popup.on('remove', onClose);
    return () => {
      popup.off('remove', onClose);
      popup.remove();
    };
  }, [map, placement, content, onClose]);

  return createPortal(children, content);
}

/** Without a Google query the exact GPS spot beats the name, which may be private wording. */
function getPlaceUrl(item: ItineraryItem, locale: Locale): string {
  const [lat, lng] = getItemLatLng(item);
  return buildGoogleMapsPlaceUrl(item.googleQuery ?? '', lat, lng, locale);
}

interface StopCardProps {
  item: ItineraryItem;
  sequence: number;
  previous: ItineraryItem | undefined;
  /** Distance from the previous stop, for example "🚶 450m". */
  arrival: string | null;
  weather: HourlyWeatherPoint | null;
  isLiveWeather: boolean;
  activePass?: TransitPass | null;
  locale: Locale;
  onEdit: () => void;
}

function StopCard({
  item,
  sequence,
  previous,
  arrival,
  weather,
  isLiveWeather,
  activePass = null,
  locale,
  onEdit,
}: StopCardProps) {
  const flight = formatFlight(item.flightMeta);
  const { nights, checkIn } = item.hotelMeta ?? {};
  const passCoverage = activePass ? getStopPassCoverage(item, activePass) : null;
  const action =
    'flex min-h-9 items-center justify-center rounded-xl px-3 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';

  return (
    <div className="text-slate-800">
      <div className="flex items-center gap-1.5 pr-6 text-xs font-bold">
        <span
          className="rounded-lg px-1.5 py-0.5 font-extrabold text-slate-950"
          style={{ backgroundColor: getDayColor(item.day) }}
        >
          {translate(locale, 'day.short', { day: item.day })}
        </span>
        <span className="text-slate-600 tabular-nums">
          #{sequence} · {item.time || translate(locale, 'item.timeUndecided')}
        </span>
      </div>
      <div className="mt-2 text-[15px] leading-snug font-bold break-keep [overflow-wrap:anywhere] text-slate-950">
        {item.title}
      </div>
      <div className="mt-0.5 text-xs break-keep [overflow-wrap:anywhere] text-slate-600">
        📍 {item.locationName}
      </div>

      {weather && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-sky-50/80 px-2.5 py-1.5 text-xs font-bold text-sky-950 tabular-nums">
          <span>
            {WEATHER_META[weather.condition].emoji} {Math.round(weather.tempC)}°C ·{' '}
            {translate(locale, `weather.${weather.condition}`)}
          </span>
          {weather.precipMm >= 0.1 && (
            <span className="text-[11px] font-semibold text-sky-700">
              {weather.precipMm.toFixed(1)}mm/h
            </span>
          )}
        </div>
      )}
      {weather && isLiveWeather && (
        <div className="mt-0.5 text-[10px] text-slate-500">
          {translate(locale, 'weather.attribution')}
        </div>
      )}

      {activePass && passCoverage && (
        <div
          className={`mt-2 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${
            passCoverage.status === 'home'
              ? 'text-white'
              : passCoverage.status === 'interoperable'
                ? 'border-sky-300 bg-sky-50 text-sky-900'
                : 'border-slate-200 bg-slate-100 text-slate-500'
          }`}
          style={
            passCoverage.status === 'home'
              ? { backgroundColor: activePass.color, borderColor: activePass.color }
              : undefined
          }
        >
          <span aria-hidden>{activePass.emoji}</span>
          <span>
            {translate(
              locale,
              passCoverage.status === 'home'
                ? 'pass.stopBadgeHome'
                : passCoverage.status === 'interoperable'
                  ? 'pass.stopBadgeInterop'
                  : 'pass.stopBadgeOutside',
              { name: activePass.shortName[locale] },
            )}
          </span>
        </div>
      )}

      {(flight || nights || checkIn) && (
        <div className="mt-2 flex flex-wrap gap-1 text-xs font-semibold">
          {flight && (
            <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-800">✈️ {flight}</span>
          )}
          {(nights || checkIn) && (
            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-indigo-800">
              🏨{' '}
              {[
                nights && translate(locale, 'item.nights', { nights }),
                checkIn && translate(locale, 'item.checkIn', { time: checkIn }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </div>
      )}

      {item.memo && (
        <div className="mt-2 line-clamp-2 text-xs break-keep [overflow-wrap:anywhere] text-slate-600">
          {item.memo}
        </div>
      )}

      <div className="mt-2 rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs text-slate-700">
        {previous ? (
          <>
            <div className="truncate">
              {translate(locale, 'detailMap.fromPrev')}: {previous.locationName}
            </div>
            <div className="font-bold text-slate-900 tabular-nums">{arrival}</div>
          </>
        ) : (
          translate(locale, 'detailMap.firstStop')
        )}
      </div>

      <div className="mt-2.5 flex gap-1.5">
        <a
          href={
            previous
              ? buildGoogleMapsDirectionsUrl(previous, item, item.transport, locale)
              : getPlaceUrl(item, locale)
          }
          target="_blank"
          rel="noopener noreferrer"
          title={translate(locale, previous ? 'item.directionsHint' : 'item.mapHint')}
          className={`${action} flex-1 bg-sky-700 text-white! hover:bg-sky-800`}
        >
          {translate(locale, previous ? 'detailMap.directions' : 'item.directions')} ↗
        </a>
        <button
          type="button"
          onClick={onEdit}
          className={`${action} shrink-0 bg-slate-200 text-slate-800 hover:bg-slate-300`}
        >
          {translate(locale, 'detailMap.editStop')}
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Views                                                                       */
/* -------------------------------------------------------------------------- */

const KOREA_AND_JAPAN: L.LatLngBoundsLiteral = [
  [26, 124.6],
  [45.5, 145.8],
];

const REGION_BOUNDS: Record<CameraFocusPreset, L.LatLngBoundsLiteral> = {
  all: KOREA_AND_JAPAN,
  // Marado to the DMZ and east to Ulleungdo
  korea: [
    [33.1, 125.6],
    [38.6, 130.95],
  ],
  // Incheon Airport to Jamsil
  seoul: [
    [37.4, 126.38],
    [37.68, 127.14],
  ],
  busan_jeju: [
    [33.15, 126.1],
    [35.4, 129.35],
  ],
  // Kagoshima to Kitakyushu
  kyushu: [
    [31.3, 129.6],
    [34, 131.9],
  ],
  // Kansai Airport and Kobe to Nara and Kyoto
  kansai: [
    [34.38, 135.1],
    [35.1, 135.9],
  ],
  // Mt. Fuji to Narita
  kanto: [
    [35.1, 138.6],
    [35.95, 140.45],
  ],
  hokkaido: [
    [41.4, 139.7],
    [45.5, 145.6],
  ],
  // Naha to Cape Hedo
  okinawa: [
    [26.05, 127.6],
    [26.9, 128.35],
  ],
};

/** Room for the toolbar and pins at the top. The bar at the bottom is taller during the tour. */
const PADDING = { side: 36, top: 92, bottom: 172, tourBottom: 216 };
const MIN_STOP_ZOOM = 14;
const MAX_FIT_ZOOM = 15;
const FLIGHT_SECONDS = 1.1;
/** Stops sit below the middle, which leaves room for the popup above. */
const STOP_HEIGHT_SHARE = 0.62;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function fitInto(
  map: L.Map,
  bounds: L.LatLngBounds,
  insetLeft: number,
  animate: boolean,
  bottom = PADDING.bottom,
) {
  const options: L.FitBoundsOptions = {
    paddingTopLeft: [insetLeft + PADDING.side, PADDING.top],
    paddingBottomRight: [PADDING.side, bottom],
    maxZoom: MAX_FIT_ZOOM,
  };
  if (animate) map.flyToBounds(bounds, { ...options, duration: FLIGHT_SECONDS });
  else map.fitBounds(bounds, { ...options, animate: false });
}

function goToStop(map: L.Map, latLng: LatLng, insetLeft: number, animate: boolean) {
  const zoom = Math.min(MAX_FIT_ZOOM, Math.max(map.getZoom(), MIN_STOP_ZOOM));
  const { x: width, y: height } = map.getSize();
  const goal = L.point(
    (insetLeft + width) / 2,
    PADDING.top + (height - PADDING.top - PADDING.bottom) * STOP_HEIGHT_SHARE,
  );
  const center = map.unproject(
    map
      .project(latLng, zoom)
      .add([width / 2, height / 2])
      .subtract(goal),
    zoom,
  );
  if (animate) map.flyTo(center, zoom, { duration: FLIGHT_SECONDS });
  else map.setView(center, zoom, { animate: false });
}

/** The part of the map that nothing covers during the tour, in container pixels. */
function getTourArea(map: L.Map, insetLeft: number): L.Bounds {
  const { x: width, y: height } = map.getSize();
  return L.bounds(
    [insetLeft + PADDING.side, PADDING.top],
    [width - PADDING.side, height - PADDING.tourBottom],
  );
}

/** Legs that look shorter than this are zoomed in on during the tour. */
const MIN_TOUR_LEG_PX = 160;

function isLegFramed(map: L.Map, bounds: L.LatLngBounds, insetLeft: number): boolean {
  const onScreen = L.bounds(
    map.latLngToContainerPoint(bounds.getNorthWest()),
    map.latLngToContainerPoint(bounds.getSouthEast()),
  );
  const { x, y } = onScreen.getSize();
  return (
    getTourArea(map, insetLeft).contains(onScreen) &&
    (Math.hypot(x, y) >= MIN_TOUR_LEG_PX || map.getZoom() >= MAX_FIT_ZOOM)
  );
}

type ViewRequest = Pick<
  DetailedStreetMapProps,
  | 'items'
  | 'selectedDay'
  | 'selectedItemId'
  | 'insetLeft'
  | 'focusPreset'
  | 'focusItemNonce'
  | 'fitDayNonce'
>;

interface ViewState {
  /** What the current view was made for. A new map starts from scratch. */
  map: L.Map;
  request: ViewRequest;
  /** Leg of the tour that the view shows. Null makes the tour frame its leg again. */
  framedLeg: number | null;
  /** Progress of the tour at which something else moved the map. */
  interruptedAt: number | null;
  /** The user looks elsewhere. The tour takes over again on its next leg. */
  isTourReleased: boolean;
}

type ViewTarget = 'day' | 'item' | 'region' | null;

function getViewTarget(
  previous: ViewRequest | null,
  next: ViewRequest,
  isTourActive: boolean,
): ViewTarget {
  const selected = next.items.find(({ id }) => id === next.selectedItemId);
  if (!previous) {
    if (isTourActive) return null;
    const isInView =
      selected && (next.selectedDay === 'all' || selected.day === next.selectedDay);
    return isInView ? 'item' : 'day';
  }

  if (next.fitDayNonce !== previous.fitDayNonce) return 'day';
  if (selected) {
    if (next.focusItemNonce !== previous.focusItemNonce) return 'item';
    // The tour selects every stop it passes.
    if (next.selectedItemId !== previous.selectedItemId && !isTourActive) return 'item';
  }
  if (next.focusPreset !== null && next.focusPreset !== previous.focusPreset) return 'region';
  // Starting the tour switches to all days, which is no request to see them.
  if (next.selectedDay !== previous.selectedDay && !(isTourActive && next.selectedDay === 'all')) {
    return 'day';
  }

  const knownIds = new Set(previous.items.map(({ id }) => id));
  const isAnotherTrip =
    next.items !== previous.items &&
    next.items.length > 0 &&
    !next.items.some(({ id }) => knownIds.has(id));
  return isAnotherTrip ? 'day' : null;
}

/* -------------------------------------------------------------------------- */
/* Map                                                                         */
/* -------------------------------------------------------------------------- */

export function DetailedStreetMap({
  items,
  selectedDay,
  selectedItemId,
  locale,
  pickMode,
  insetLeft,
  focusPreset,
  focusItemNonce,
  fitDayNonce,
  isTourActive,
  tourProgress,
  tripStartDate = '',
  weatherMode = 'off',
  manualWeather = 'clear',
  weatherSnapshot = null,
  weatherHourIndex = 0,
  activePass = null,
  dismissPopupNonce = 0,
  onSelectItem,
  onEditItem,
  onPickLocation,
  onOpenStopPopup,
}: DetailedStreetMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [zoom, setZoom] = useState(5);
  /** Leaflet cannot work out any view while its container has no size. */
  const [hasSize, setHasSize] = useState(false);
  const [baseLayerId, setBaseLayerId] = useState<BaseLayerId>(BASE_LAYERS[0].id);
  const [popupItemId, setPopupItemId] = useState<string | null>(null);
  const isMoving = useRef(false);
  const viewRef = useRef<ViewState | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const instance = L.map(container, {
      center: [36, 134],
      zoom: 5,
      minZoom: 4,
      maxZoom: MAX_ZOOM,
      zoomControl: false,
      // Lines reach beyond the edges, so they are not cut off while the map is dragged.
      renderer: L.svg({ padding: 0.5 }),
    });
    instance.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    for (const [pane, zIndex] of [
      [ARROW_PANE, 580],
      [LABEL_PANE, 590],
    ] as const) {
      const element = instance.createPane(pane);
      element.style.zIndex = String(zIndex);
      element.style.pointerEvents = 'none';
    }

    const releaseTour = () => {
      if (viewRef.current) viewRef.current.isTourReleased = true;
    };
    instance.on({
      zoomend: () => setZoom(instance.getZoom()),
      movestart: () => {
        isMoving.current = true;
      },
      moveend: () => {
        isMoving.current = false;
      },
      dragstart: releaseTour,
    });
    container.addEventListener('wheel', releaseTour, { passive: true });

    const observer = new ResizeObserver(() => {
      instance.invalidateSize();
      const { x, y } = instance.getSize();
      setHasSize(x > 0 && y > 0);
    });
    observer.observe(container);
    setMap(instance);

    return () => {
      observer.disconnect();
      container.removeEventListener('wheel', releaseTour);
      instance.remove();
      isMoving.current = false;
      setMap(null);
    };
  }, []);

  /* ------------------------------ Trip on the map ------------------------------ */

  const placements = useMemo(() => placeStops(items), [items]);
  const legs = useMemo(() => buildLegs(items), [items]);
  const streetRoutes = useStreetRoutes(legs);
  const getRoute = ({ routeKey, preview }: Leg) => streetRoutes[routeKey] ?? preview;

  const selectItem = useLatestCallback(onSelectItem);
  const openStop = useLatestCallback((id: string) => {
    if (pickMode) return;
    setPopupItemId(id);
    onOpenStopPopup?.();
    onSelectItem(id);
  });
  const [closePopup] = useState(() => () => setPopupItemId(null));

  // A popup belongs to the selection. Picking another stop elsewhere closes it.
  useEffect(() => {
    setPopupItemId((current) => (current === selectedItemId ? current : null));
  }, [selectedItemId]);

  useEffect(() => {
    if (dismissPopupNonce > 0) setPopupItemId(null);
  }, [dismissPopupNonce]);

  const popupIndex = pickMode ? -1 : items.findIndex(({ id }) => id === popupItemId);

  /* ------------------------------------ Tour ----------------------------------- */

  const lastLeg = legs.length - 1;
  const isTouring = isTourActive && lastLeg >= 0;
  const tourLegIndex = Math.max(0, Math.min(Math.floor(tourProgress), lastLeg));
  const tourLeg = isTouring ? legs[tourLegIndex] : undefined;
  const tourRoute = tourLeg && getRoute(tourLeg);
  const tourPath = useMemo(() => {
    if (!tourRoute) return null;
    const latLngs = connectToStops(
      placements[tourLegIndex].latLng,
      tourRoute,
      placements[tourLegIndex + 1].latLng,
    );
    return { ...measurePath(latLngs), bounds: L.latLngBounds(latLngs) };
  }, [tourRoute, placements, tourLegIndex]);

  const vehicleEmoji =
    tourLeg && tourRoute
      ? TRANSPORT_META[getRouteTransport(tourRoute, tourLeg.to.transport)].emoji
      : null;
  const vehicleColor = tourLeg ? getDayColor(tourLeg.to.day) : null;
  const vehicleRef = useRef<L.Marker | null>(null);

  useEffect(() => {
    if (!map || !vehicleEmoji || !vehicleColor) return;
    const marker = L.marker([0, 0], {
      interactive: false,
      keyboard: false,
      zIndexOffset: 3000,
      icon: createIcon(
        '',
        `<div class="dm-vehicle" style="--color:${vehicleColor}">${vehicleEmoji}</div>`,
      ),
    }).addTo(map);
    vehicleRef.current = marker;
    return () => {
      vehicleRef.current = null;
      marker.remove();
    };
  }, [map, vehicleEmoji, vehicleColor]);

  useEffect(() => {
    if (!tourPath) return;
    const share = Math.min(1, Math.max(0, tourProgress - tourLegIndex));
    vehicleRef.current?.setLatLng(toLatLng(getPointAt(tourPath, share * tourPath.length)));
  }, [map, vehicleEmoji, vehicleColor, tourPath, tourProgress, tourLegIndex]);

  /* ------------------------------------ View ----------------------------------- */

  // One effect for everything that moves the map, so that requests never compete.
  useEffect(() => {
    if (!map || !hasSize) return;
    const request: ViewRequest = {
      items,
      selectedDay,
      selectedItemId,
      insetLeft,
      focusPreset,
      focusItemNonce,
      fitDayNonce,
    };
    const last = viewRef.current?.map === map ? viewRef.current : null;
    const view: ViewState = last ?? {
      map,
      request,
      framedLeg: null,
      interruptedAt: null,
      isTourReleased: false,
    };
    const previous = last?.request ?? null;
    view.request = request;
    viewRef.current = view;

    const animate = previous !== null && !prefersReducedMotion();
    const target = getViewTarget(previous, request, isTouring);

    if (target) {
      const stopIndex = items.findIndex(({ id }) => id === selectedItemId);
      if (target === 'item') {
        goToStop(map, placements[stopIndex].latLng, insetLeft, animate);
      } else if (target === 'region') {
        fitInto(map, L.latLngBounds(REGION_BOUNDS[focusPreset ?? 'all']), insetLeft, animate);
      } else {
        const ofDay = placements.filter(
          (_, index) => selectedDay === 'all' || items[index].day === selectedDay,
        );
        // A day that is still empty shows the rest of the trip.
        const stops = (ofDay.length > 0 ? ofDay : placements).map(({ latLng }) => latLng);
        const bounds = L.latLngBounds(stops.length > 0 ? stops : KOREA_AND_JAPAN);
        fitInto(map, bounds, insetLeft, animate);
      }
      view.interruptedAt = tourProgress;
      view.isTourReleased = true;
      // Paused at a stop, the leg ahead has not been shown yet.
      if (Math.abs(tourProgress - Math.round(tourProgress)) < 1e-3) view.framedLeg = null;
      return;
    }

    if (!tourPath) {
      view.framedLeg = null;
      view.interruptedAt = null;
    } else if (tourProgress !== view.interruptedAt) {
      view.interruptedAt = null;
      if (view.framedLeg !== tourLegIndex) {
        view.framedLeg = tourLegIndex;
        view.isTourReleased = false;
        if (!isLegFramed(map, tourPath.bounds, insetLeft)) {
          fitInto(map, tourPath.bounds, insetLeft, animate, PADDING.tourBottom);
        }
      } else if (!view.isTourReleased && !isMoving.current && vehicleRef.current) {
        const position = map.latLngToContainerPoint(vehicleRef.current.getLatLng());
        const area = getTourArea(map, insetLeft);
        if (!area.contains(position)) {
          map.panBy(position.subtract(area.getCenter()), { animate, duration: 0.8 });
        }
      }
      return;
    }

    // Keeps the same place in the middle when the sidebar opens or closes.
    if (previous && previous.insetLeft !== insetLeft && !isMoving.current) {
      map.panBy([(previous.insetLeft - insetLeft) / 2, 0], { animate, duration: 0.3 });
    }
  }, [
    map,
    hasSize,
    items,
    placements,
    selectedDay,
    selectedItemId,
    insetLeft,
    focusPreset,
    focusItemNonce,
    fitDayNonce,
    isTouring,
    tourProgress,
    tourLegIndex,
    tourPath,
  ]);

  // After the first view has been set, so that no tiles are loaded for the initial one.
  useEffect(() => {
    if (!map || !hasSize) return;
    const base = BASE_LAYERS.find(({ id }) => id === baseLayerId) ?? BASE_LAYERS[0];
    const attribution =
      base.id === 'voyager' || (base.id === 'satellite' && !CUSTOM_SAT_TILE_URL)
        ? GSI_CREDIT[locale]
        : base.options.attribution;
    const layer = L.tileLayer(base.url, { ...base.options, attribution }).addTo(map);
    return () => {
      layer.remove();
    };
  }, [map, hasSize, baseLayerId, locale]);

  /* -------------------------- Transit pass coverage -------------------------- */

  useEffect(() => {
    if (!map || !activePass) return;
    const layers: L.Layer[] = [];

    // Coverage polygons (non-interactive so picking and clicks pass through)
    for (const zone of activePass.zones) {
      const isInterop = Boolean(zone.isInteroperable);
      const color = isInterop ? (activePass.interopColor ?? activePass.color) : activePass.color;
      const polygon = L.polygon(zone.points, {
        color,
        weight: isInterop ? 2 : 3,
        dashArray: isInterop ? '6 6' : undefined,
        fillColor: color,
        fillOpacity: isInterop ? 0.1 : 0.19,
        interactive: false,
      }).addTo(map);
      polygon.bringToBack();
      layers.push(polygon);
    }

    // Highlighted rail corridors covered by the pass
    if (activePass.corridorIds?.length) {
      const wanted = new Set(activePass.corridorIds);
      for (const corridor of DECORATIVE_CORRIDORS) {
        if (!wanted.has(corridor.id) || corridor.points.length < 2) continue;
        const latLngs: LatLng[] = corridor.points.map(([x, , z]) => {
          const { lat, lng } = sceneToLatLon(x, z);
          return [lat, lng];
        });
        const glow = L.polyline(latLngs, {
          color: activePass.color,
          weight: corridor.kind === 'rail' ? 7 : 5,
          opacity: 0.35,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(map);
        const core = L.polyline(latLngs, {
          color: activePass.color,
          weight: corridor.kind === 'rail' ? 3 : 2.2,
          opacity: 0.9,
          dashArray: corridor.kind === 'rail' ? undefined : '5 5',
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(map);
        layers.push(glow, core);
      }
    }

    return () => {
      layers.forEach((layer) => layer.remove());
    };
  }, [map, activePass]);

  /* ----------------------------------- Picking --------------------------------- */

  const pickLocation = useLatestCallback(onPickLocation);

  useEffect(() => {
    if (!map || !pickMode) return;
    const handleClick = ({ latlng }: L.LeafletMouseEvent) => {
      const coords = latLonToScene(latlng.lat, latlng.lng);
      pickLocation(coords, inferRegionFromCoords(coords[0], coords[2]));
    };
    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [map, pickMode, pickLocation]);

  /* ----------------------------------- Layout ---------------------------------- */

  const popupItem = items.at(popupIndex);
  const popupLeg = popupIndex > 0 ? legs[popupIndex - 1] : undefined;
  const controlClass =
    'transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-rose-500';
  const glassClass =
    'pointer-events-auto flex flex-col overflow-hidden rounded-2xl border border-white/70 bg-white/88 shadow-xl backdrop-blur-xl';

  return (
    // `isolate` keeps Leaflet's z-indexes, which go up to 1000, below the app's own overlays.
    <div className={`dm-map relative isolate h-full w-full ${pickMode ? 'is-picking' : ''}`}>
      <style>{MAP_STYLES}</style>
      <div ref={containerRef} className="absolute inset-0" />

      {map &&
        legs.map((leg, index) => {
          const { from, to } = leg;
          const route = getRoute(leg);
          const touchesSelection = from.id === selectedItemId || to.id === selectedItemId;
          return (
            <RouteLeg
              key={`${from.id}->${to.id}`}
              map={map}
              zoom={zoom}
              route={route}
              from={placements[index].latLng}
              to={placements[index + 1].latLng}
              transport={to.transport}
              day={to.day}
              dimmed={selectedDay !== 'all' && to.day !== selectedDay}
              label={formatLeg(route, to.transport, locale)}
              showLabel={selectedDay !== 'all' || touchesSelection || zoom >= LABEL_ZOOM}
              touchesSelection={touchesSelection}
              destinationId={to.id}
              onSelect={selectItem}
            />
          );
        })}
      {map &&
        items.map((item, index) => (
          <StopMarker
            key={item.id}
            map={map}
            item={item}
            sequence={index + 1}
            placement={placements[index]}
            locale={locale}
            dimmed={selectedDay !== 'all' && item.day !== selectedDay}
            selected={item.id === selectedItemId}
            onOpen={openStop}
          />
        ))}
      {map && popupIndex >= 0 && popupItem && (
        <StopPopup
          key={popupItem.id}
          map={map}
          placement={placements[popupIndex]}
          onClose={closePopup}
        >
          <StopCard
            item={popupItem}
            sequence={popupIndex + 1}
            previous={popupLeg?.from}
            arrival={popupLeg ? formatLeg(getRoute(popupLeg), popupItem.transport, locale) : null}
            weather={
              weatherMode === 'manual'
                ? buildManualWeatherPoint(manualWeather)
                : weatherMode === 'live'
                  ? getWeatherForStop(weatherSnapshot, popupItem, tripStartDate, weatherHourIndex)
                  : null
            }
            isLiveWeather={weatherMode === 'live'}
            activePass={activePass}
            locale={locale}
            onEdit={() => onEditItem(popupItem)}
          />
        </StopPopup>
      )}

      {/* The uncovered part of the map. Controls size themselves to it, not to the window. */}
      <div
        className="pointer-events-none absolute inset-y-0 right-0 z-10 @container"
        style={{ left: insetLeft }}
      >
        {items.length === 0 && !pickMode && (
          <div className="absolute inset-x-4 top-1/2 mx-auto w-fit max-w-sm -translate-y-1/2 rounded-2xl border border-white/70 bg-white/92 px-5 py-4 text-center text-sm font-semibold break-keep text-slate-700 shadow-xl backdrop-blur-xl">
            🗺️ {translate(locale, 'detailMap.emptyHint')}
          </div>
        )}

        {/* Beside the bar at the bottom where there is room, and above it otherwise. */}
        <div className="absolute right-2.5 bottom-54 flex flex-col items-end gap-2 @min-[54rem]:bottom-7">
          <div className={glassClass}>
            <button
              type="button"
              onClick={() => map?.zoomIn()}
              aria-label={ZOOM_IN[locale]}
              title={ZOOM_IN[locale]}
              className={`grid size-10 place-items-center text-slate-700 hover:bg-white ${controlClass}`}
            >
              <Plus className="size-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => map?.zoomOut()}
              aria-label={ZOOM_OUT[locale]}
              title={ZOOM_OUT[locale]}
              className={`grid size-10 place-items-center border-t border-slate-200/80 text-slate-700 hover:bg-white ${controlClass}`}
            >
              <Minus className="size-5" aria-hidden />
            </button>
          </div>
          <div className={glassClass}>
            {BASE_LAYERS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === baseLayerId}
                onClick={() => setBaseLayerId(id)}
                className={`flex min-h-12 w-17 flex-col items-center justify-center gap-0.5 px-1 text-[11px] leading-tight font-bold break-keep ${controlClass} ${
                  id === baseLayerId ? 'bg-sky-700 text-white' : 'text-slate-700 hover:bg-white'
                }`}
              >
                <Icon className="size-4.5" aria-hidden />
                {translate(locale, label)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
