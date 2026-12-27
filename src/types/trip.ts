export type Locale = 'ko' | 'en' | 'ja';

/** 1-based day of the trip, up to 30. */
export type DayNumber = number;

export type RegionId =
  | 'korea_capital'
  | 'korea_busan'
  | 'korea_jeju'
  | 'korea_etc'
  | 'japan_kyushu'
  | 'japan_kansai'
  | 'japan_kanto'
  | 'japan_chubu'
  | 'japan_hokkaido'
  | 'japan_okinawa';

export type TransportType = 'car' | 'bus' | 'flight' | 'shinkansen' | 'train' | 'walk' | 'ferry';

export type CategoryType = 'move' | 'flight' | 'sightseeing' | 'food' | 'hotel' | 'onsen' | 'shopping';

export type CurrencyCode = 'KRW' | 'JPY';

export type TimeOfDay = 'day' | 'sunset' | 'night';

export type CameraFocusPreset =
  | 'all'
  | 'korea'
  | 'seoul'
  | 'busan_jeju'
  | 'kyushu'
  | 'kansai'
  | 'kanto'
  | 'hokkaido'
  | 'okinawa';

export type ChecklistCategory = 'docs' | 'transit' | 'clothes' | 'etc';

export interface FlightMeta {
  /** e.g. "대한항공" */
  airline?: string;
  /** e.g. "KE787" */
  flightNumber?: string;
  /** IATA code, e.g. "ICN" */
  departureCode?: string;
  /** IATA code, e.g. "FUK" */
  arrivalCode?: string;
  /** HH:mm. The arrival time is the item's own `time`. */
  departureTime?: string;
  /** Departure terminal, e.g. "T2" */
  terminal?: string;
}

export interface HotelMeta {
  /** HH:mm */
  checkIn?: string;
  /** HH:mm */
  checkOut?: string;
  nights?: number;
  confirmationCode?: string;
  address?: string;
}

export interface ItineraryItem {
  id: string;
  day: DayNumber;
  /** HH:mm */
  time: string;
  title: string;
  locationName: string;
  region: RegionId;
  /** World position [x, y, z], Y-up, ocean surface at y = 0. */
  coords: [number, number, number];
  /** WGS84 degrees, as shown by Google Maps. */
  lat?: number;
  lng?: number;
  /** Place query that finds this stop on Google Maps. */
  googleQuery?: string;
  /** Real transit or road route used to arrive here, e.g. "규슈 신칸센 사쿠라 (하카타→구마모토 38분)". */
  routeSummary?: string;
  /** Transport used to arrive at (or during) this step. */
  transport: TransportType;
  category: CategoryType;
  cost: number;
  currency: CurrencyCode;
  memo: string;
  completed?: boolean;
  /** Set on the item that arrives by plane. */
  flightMeta?: FlightMeta;
  /** Set on the item that checks in. */
  hotelMeta?: HotelMeta;
}

export interface ChecklistItem {
  id: string;
  text: string;
  category: ChecklistCategory;
  checked: boolean;
}

export interface TripData {
  title: string;
  subtitle: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD */
  endDate: string;
  /** Number of days, including days that have no items yet. */
  dayCount: number;
  /** Short theme per day number. */
  dayThemes?: Record<number, string>;
  /** KRW per 100 JPY */
  exchangeRate: number;
  /** Number of people sharing the budget, 1 to 20. Missing means 1. */
  travelers?: number;
  items: ItineraryItem[];
  checklist: ChecklistItem[];
}

/** One trip in the library of this browser. */
export interface SavedTripEntry {
  id: string;
  /** ISO timestamp */
  updatedAt: string;
  trip: TripData;
}

/** Every trip saved in this browser. There is always at least one. */
export interface TripLibrary {
  /** Id of the entry that is open in the planner. */
  activeId: string;
  entries: SavedTripEntry[];
}

export interface PresetLocation {
  id: string;
  /** Korean name */
  name: string;
  /** English name */
  nameEn: string;
  /** Japanese name */
  nameJa: string;
  country: 'korea' | 'japan';
  region: RegionId;
  /** World position [x, y, z], Y-up, ocean surface at y = 0. */
  coords: [number, number, number];
  /** WGS84 degrees, as shown by Google Maps. */
  lat: number;
  lng: number;
  /** Place query that finds this location on Google Maps. */
  googleQuery: string;
  /** Korean description */
  description: string;
  /** English description */
  descriptionEn: string;
  /** Japanese description */
  descriptionJa: string;
  defaultCategory: CategoryType;
  isAirport?: boolean;
  /** IATA code, e.g. "ICN" */
  airportCode?: string;
}

export type TripTemplateId =
  | 'kyushu_7d'
  | 'tokyo_5d'
  | 'osaka_4d'
  | 'hokkaido_5d'
  | 'okinawa_4d'
  | 'chubu_4d'
  | 'seoul_4d'
  | 'busan_gyeongju_4d'
  | 'jeju_4d'
  | 'blank';

export interface TripTemplateMeta {
  id: TripTemplateId;
  name: Record<Locale, string>;
  subtitle: Record<Locale, string>;
  direction: 'kr-to-jp' | 'jp-to-kr' | 'custom';
  days: number;
  /** Country being visited. Groups the templates in the picker. */
  country?: 'korea' | 'japan' | 'custom';
  /** Signature landmarks on one line, separated by middle dots. */
  highlights?: Record<Locale, string>;
}
