/// <reference types="vite/client" />
import type { TransitPass } from '../data/transitPasses';
import type { Locale } from '../types/trip';

/* -------------------------------------------------------------------------- */
/* Environment                                                                 */
/* -------------------------------------------------------------------------- */

function clean(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

/** Accepts only absolute http(s) URLs, so a typo in an env var never becomes a broken or unsafe link. */
function cleanUrl(value: unknown): string | undefined {
  const text = clean(value);
  if (!text) return undefined;
  try {
    const { protocol, href } = new URL(text);
    return protocol === 'https:' || protocol === 'http:' ? href : undefined;
  } catch {
    return undefined;
  }
}

const AGODA_CID = clean(import.meta.env.VITE_AFFILIATE_AGODA_CID);
const BOOKING_AID = clean(import.meta.env.VITE_AFFILIATE_BOOKING_AID);
const KLOOK_AID = clean(import.meta.env.VITE_AFFILIATE_KLOOK_AID);
const KKDAY_CID = clean(import.meta.env.VITE_AFFILIATE_KKDAY_CID);
const SKYSCANNER_REF = clean(import.meta.env.VITE_AFFILIATE_SKYSCANNER_REF);
const TRIP_ALLIANCE_ID = clean(import.meta.env.VITE_AFFILIATE_TRIP_ALLIANCE_ID);
const ESIM_URL = cleanUrl(import.meta.env.VITE_AFFILIATE_ESIM_URL);
const ESIM_REF = clean(import.meta.env.VITE_AFFILIATE_ESIM_REF);
const INSURANCE_URL = cleanUrl(import.meta.env.VITE_AFFILIATE_INSURANCE_URL);

/** `VITE_AFFILIATES_ENABLED=false` hides every affiliate link in the app. */
export const AFFILIATES_ENABLED: boolean =
  clean(import.meta.env.VITE_AFFILIATES_ENABLED)?.toLowerCase() !== 'false';

/** True once at least one partner ID or custom partner URL is configured. */
export const HAS_ACTIVE_PARTNER_IDS: boolean = [
  AGODA_CID,
  BOOKING_AID,
  KLOOK_AID,
  KKDAY_CID,
  SKYSCANNER_REF,
  TRIP_ALLIANCE_ID,
  ESIM_URL,
  ESIM_REF,
  INSURANCE_URL,
].some(Boolean);

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export type AffiliatePartnerId =
  | 'agoda'
  | 'booking'
  | 'klook'
  | 'kkday'
  | 'skyscanner'
  | 'trip'
  | 'esim'
  | 'insurance';

export interface AffiliateLinkItem {
  id: string;
  /** One of `AffiliatePartnerId` for the built-in partners. Reported in click events. */
  partner: string;
  emoji: string;
  label: Record<Locale, string>;
  sublabel?: Record<Locale, string>;
  href: string;
  category: 'hotel' | 'flight' | 'pass' | 'esim' | 'activity' | 'insurance';
  /** Tailwind classes for border, background and text. */
  accentClass: string;
}

type L3 = Record<Locale, string>;
const L = (ko: string, en: string, ja: string): L3 => ({ ko, en, ja });

const ACCENT: Record<AffiliatePartnerId, string> = {
  agoda: 'border-rose-200 bg-rose-50 text-rose-900 hover:border-rose-300 hover:bg-rose-100',
  booking: 'border-blue-200 bg-blue-50 text-blue-900 hover:border-blue-300 hover:bg-blue-100',
  klook: 'border-orange-200 bg-orange-50 text-orange-900 hover:border-orange-300 hover:bg-orange-100',
  kkday: 'border-teal-200 bg-teal-50 text-teal-900 hover:border-teal-300 hover:bg-teal-100',
  skyscanner: 'border-sky-200 bg-sky-50 text-sky-900 hover:border-sky-300 hover:bg-sky-100',
  trip: 'border-indigo-200 bg-indigo-50 text-indigo-900 hover:border-indigo-300 hover:bg-indigo-100',
  esim: 'border-violet-200 bg-violet-50 text-violet-900 hover:border-violet-300 hover:bg-violet-100',
  insurance:
    'border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-300 hover:bg-emerald-100',
};

/* -------------------------------------------------------------------------- */
/* URL and date helpers                                                        */
/* -------------------------------------------------------------------------- */

/** Adds the parameters that have a value, URL-encoded. */
function withParams(base: string, params: Record<string, string | number | undefined>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }
  return url.href;
}

/** Shifts a YYYY-MM-DD date by whole days. Returns undefined for anything that is not a real date. */
export function shiftIsoDate(date: string | undefined, days: number): string | undefined {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return undefined;
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString().slice(0, 10);
}

/** Booking sites reject past dates, so those are left out and the traveler picks new ones. */
function bookableDate(date: string | undefined): string | undefined {
  const valid = shiftIsoDate(date, 0);
  if (!valid) return undefined;
  const now = new Date();
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  return valid >= today ? valid : undefined;
}

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function iataCode(code: string | undefined): string | undefined {
  const normalized = code?.trim().toUpperCase();
  return normalized && /^[A-Z]{3}$/.test(normalized) ? normalized : undefined;
}

/* -------------------------------------------------------------------------- */
/* Partner search URLs                                                         */
/* -------------------------------------------------------------------------- */

interface StaySearch {
  query: string;
  checkIn?: string;
  nights: number;
  adults: number;
}

const AGODA_SEARCH: L3 = L(
  'https://www.agoda.com/ko-kr/search',
  'https://www.agoda.com/search',
  'https://www.agoda.com/ja-jp/search',
);
const BOOKING_SEARCH: L3 = L(
  'https://www.booking.com/searchresults.ko.html',
  'https://www.booking.com/searchresults.html',
  'https://www.booking.com/searchresults.ja.html',
);
const KLOOK_SEARCH: L3 = L(
  'https://www.klook.com/ko/search/result/',
  'https://www.klook.com/en-US/search/result/',
  'https://www.klook.com/ja/search/result/',
);
const KKDAY_SEARCH: L3 = L(
  'https://www.kkday.com/ko/product/productlist',
  'https://www.kkday.com/en/product/productlist',
  'https://www.kkday.com/ja/product/productlist',
);
const SKYSCANNER_ORIGIN: L3 = L(
  'https://www.skyscanner.co.kr',
  'https://www.skyscanner.net',
  'https://www.skyscanner.jp',
);
const TRIP_ORIGIN: L3 = L('https://kr.trip.com', 'https://www.trip.com', 'https://jp.trip.com');

function agodaUrl({ query, checkIn, nights, adults }: StaySearch, locale: Locale): string {
  return withParams(AGODA_SEARCH[locale], {
    textToSearch: query,
    checkIn,
    checkOut: shiftIsoDate(checkIn, nights),
    los: checkIn ? nights : undefined,
    adults,
    rooms: 1,
    cid: AGODA_CID,
  });
}

function bookingUrl({ query, checkIn, nights, adults }: StaySearch, locale: Locale): string {
  return withParams(BOOKING_SEARCH[locale], {
    ss: query,
    checkin: checkIn,
    checkout: shiftIsoDate(checkIn, nights),
    group_adults: adults,
    group_children: 0,
    no_rooms: 1,
    aid: BOOKING_AID,
  });
}

const klookUrl = (query: string, locale: Locale): string =>
  withParams(KLOOK_SEARCH[locale], { query, aid: KLOOK_AID });

const kkdayUrl = (query: string, locale: Locale): string =>
  withParams(KKDAY_SEARCH[locale], { keyword: query, cid: KKDAY_CID });

/** Trip.com searches by city code. Airports not listed here share the code of their city. */
const TRIP_CITY_CODE: Record<string, string> = {
  ICN: 'SEL',
  GMP: 'SEL',
  NRT: 'TYO',
  HND: 'TYO',
  KIX: 'OSA',
  ITM: 'OSA',
  UKB: 'OSA',
  CTS: 'SPK',
  OKD: 'SPK',
};

function skyscannerUrl(
  from: string | undefined,
  to: string | undefined,
  date: string | undefined,
  locale: Locale,
): string {
  const origin = SKYSCANNER_ORIGIN[locale];
  const params = { associateid: SKYSCANNER_REF };
  if (!from || !to) return withParams(`${origin}/flights`, params);
  // The path takes the date as YYMMDD. Without one, Skyscanner shows prices for the whole month.
  const day = date ? `${date.slice(2).replaceAll('-', '')}/` : '';
  return withParams(
    `${origin}/transport/flights/${from.toLowerCase()}/${to.toLowerCase()}/${day}`,
    params,
  );
}

function tripUrl(
  from: string | undefined,
  to: string | undefined,
  date: string | undefined,
  locale: Locale,
): string {
  const origin = TRIP_ORIGIN[locale];
  // The results page needs a full route and date. The search form is the safe fallback.
  if (!from || !to || !date) {
    return withParams(`${origin}/flights/`, { Allianceid: TRIP_ALLIANCE_ID });
  }
  return withParams(`${origin}/flights/showfarefirst`, {
    dcity: (TRIP_CITY_CODE[from] ?? from).toLowerCase(),
    acity: (TRIP_CITY_CODE[to] ?? to).toLowerCase(),
    dairport: from.toLowerCase(),
    aairport: to.toLowerCase(),
    ddate: date,
    triptype: 'ow',
    class: 'y',
    quantity: 1,
    Allianceid: TRIP_ALLIANCE_ID,
  });
}

/* -------------------------------------------------------------------------- */
/* Link builders                                                               */
/* -------------------------------------------------------------------------- */

export function buildHotelAffiliateLinks(params: {
  hotelName: string;
  /** YYYY-MM-DD */
  checkIn?: string;
  nights?: number;
  travelers?: number;
  locale: Locale;
}): AffiliateLinkItem[] {
  const query = params.hotelName.trim();
  if (!AFFILIATES_ENABLED || !query) return [];
  const search: StaySearch = {
    query,
    checkIn: bookableDate(params.checkIn),
    nights: clampInt(params.nights, 1, 30, 1),
    adults: clampInt(params.travelers, 1, 20, 2),
  };
  return [
    {
      id: 'hotel-agoda',
      partner: 'agoda',
      emoji: '🏨',
      label: L('아고다 최저가 검색', 'Agoda deals', 'Agodaで料金を検索'),
      href: agodaUrl(search, params.locale),
      category: 'hotel',
      accentClass: ACCENT.agoda,
    },
    {
      id: 'hotel-booking',
      partner: 'booking',
      emoji: '🛏️',
      label: L('Booking.com', 'Booking.com', 'Booking.com'),
      href: bookingUrl(search, params.locale),
      category: 'hotel',
      accentClass: ACCENT.booking,
    },
  ];
}

export function buildFlightAffiliateLinks(params: {
  departureCode?: string;
  arrivalCode?: string;
  /** YYYY-MM-DD */
  date?: string;
  locale: Locale;
}): AffiliateLinkItem[] {
  if (!AFFILIATES_ENABLED) return [];
  const from = iataCode(params.departureCode);
  const to = iataCode(params.arrivalCode);
  const date = bookableDate(params.date);
  const route = from && to ? `${from} → ${to}` : undefined;
  const sublabel = route ? L(route, route, route) : undefined;
  return [
    {
      id: 'flight-skyscanner',
      partner: 'skyscanner',
      emoji: '✈️',
      label: L('스카이스캐너', 'Skyscanner', 'スカイスキャナー'),
      sublabel,
      href: skyscannerUrl(from, to, date, params.locale),
      category: 'flight',
      accentClass: ACCENT.skyscanner,
    },
    {
      id: 'flight-trip',
      partner: 'trip',
      emoji: '🎫',
      label: L('트립닷컴', 'Trip.com', 'Trip.com'),
      sublabel,
      href: tripUrl(from, to, date, params.locale),
      category: 'flight',
      accentClass: ACCENT.trip,
    },
  ];
}

/** Short product names that ticket shops recognize. The display names in the catalog are too long. */
const PASS_QUERY: Record<string, L3> = {
  jp_ic_suica_pasmo: L('스이카', 'Suica', 'Suica'),
  jp_ic_icoca: L('이코카', 'ICOCA', 'ICOCA'),
  jp_ic_sugoca: L('후쿠오카 교통카드', 'Fukuoka IC card', '福岡 交通系ICカード'),
  jp_ic_kitaca_toica: L('일본 교통카드', 'Japan IC card', '交通系ICカード'),
  jp_ic_okica: L('오키나와 유이레일', 'Okinawa Yui Rail', 'ゆいレール'),
  kr_ic_tmoney: L('티머니', 'T-money', 'T-money'),
  kr_ic_climate: L('기후동행카드', 'Climate Card Seoul', '気候同行カード'),
  jp_jr_all: L('JR 패스 전국', 'Japan Rail Pass', 'ジャパンレールパス'),
  jp_jr_kyushu_north: L('JR 북큐슈 레일패스', 'JR Northern Kyushu Rail Pass', 'JR九州レールパス 北部九州'),
  jp_jr_kyushu_all: L('JR 전큐슈 레일패스', 'JR All Kyushu Rail Pass', 'JR九州レールパス 全九州'),
  jp_jr_kansai_wide: L('JR 간사이 와이드 패스', 'JR Kansai Wide Area Pass', 'JR関西ワイドエリアパス'),
  jp_jr_kansai_hiroshima: L(
    'JR 간사이 히로시마 패스',
    'JR Kansai Hiroshima Area Pass',
    'JR関西広島エリアパス',
  ),
  jp_jr_tokyo_wide: L('JR 도쿄 와이드 패스', 'JR Tokyo Wide Pass', 'JR東京ワイドパス'),
  jp_jr_hokkaido: L('JR 홋카이도 레일패스', 'JR Hokkaido Rail Pass', 'JR北海道レールパス'),
  kr_korail_pass: L('코레일 패스', 'KORAIL Pass', 'KORAILパス'),
};

export function buildPassAffiliateLinks(pass: TransitPass, locale: Locale): AffiliateLinkItem[] {
  if (!AFFILIATES_ENABLED) return [];
  const query = (PASS_QUERY[pass.id] ?? pass.shortName)[locale];
  return [
    {
      id: `pass-klook-${pass.id}`,
      partner: 'klook',
      emoji: '🎟️',
      label: L('Klook 예매', 'Book on Klook', 'Klookで予約'),
      sublabel: pass.shortName,
      href: klookUrl(query, locale),
      category: 'pass',
      accentClass: ACCENT.klook,
    },
    {
      id: `pass-kkday-${pass.id}`,
      partner: 'kkday',
      emoji: '🎫',
      label: L('KKday 예매', 'Book on KKday', 'KKdayで予約'),
      sublabel: pass.shortName,
      href: kkdayUrl(query, locale),
      category: 'pass',
      accentClass: ACCENT.kkday,
    },
  ];
}

export function buildActivityAffiliateLinks(placeName: string, locale: Locale): AffiliateLinkItem[] {
  const query = placeName.trim();
  if (!AFFILIATES_ENABLED || !query) return [];
  return [
    {
      id: 'activity-klook',
      partner: 'klook',
      emoji: '🎟️',
      label: L('클룩 입장권', 'Klook tickets', 'Klook チケット'),
      href: klookUrl(query, locale),
      category: 'activity',
      accentClass: ACCENT.klook,
    },
    {
      id: 'activity-kkday',
      partner: 'kkday',
      emoji: '🧭',
      label: L('KKday 투어', 'KKday tours', 'KKday ツアー'),
      href: kkdayUrl(query, locale),
      category: 'activity',
      accentClass: ACCENT.kkday,
    },
  ];
}

const COUNTRY_NAME: Record<'korea' | 'japan', L3> = {
  korea: L('한국', 'South Korea', '韓国'),
  japan: L('일본', 'Japan', '日本'),
};
const TRANSFER_QUERY: Record<'korea' | 'japan', L3> = {
  korea: L('공항철도', 'AREX airport train', '空港鉄道 AREX'),
  japan: L('JR 패스', 'JR Pass', 'JRパス'),
};
const AIRALO_URL: Record<'korea' | 'japan', string> = {
  korea: 'https://www.airalo.com/south-korea-esim',
  japan: 'https://www.airalo.com/japan-esim',
};

export function buildTravelEssentialsLinks(
  primaryCountry: 'korea' | 'japan',
  locale: Locale,
): AffiliateLinkItem[] {
  if (!AFFILIATES_ENABLED) return [];
  const country = COUNTRY_NAME[primaryCountry];
  const links: AffiliateLinkItem[] = [
    {
      id: `essential-esim-${primaryCountry}`,
      partner: 'esim',
      emoji: '📶',
      label: L('eSIM · 데이터', 'eSIM & data', 'eSIM・データ通信'),
      sublabel: L(
        `${country.ko} 도착 즉시 연결`,
        `Get online in ${country.en}`,
        `${country.ja}到着後すぐ接続`,
      ),
      href: ESIM_URL ?? withParams(AIRALO_URL[primaryCountry], { ref: ESIM_REF }),
      category: 'esim',
      accentClass: ACCENT.esim,
    },
    {
      id: `essential-transfer-${primaryCountry}`,
      partner: 'klook',
      emoji: '🚄',
      label:
        primaryCountry === 'japan'
          ? L('레일패스 · 교통', 'Rail passes', 'レールパス・交通')
          : L('공항철도 · 교통', 'Airport train', '空港鉄道・交通'),
      sublabel: L('Klook에서 예매', 'Book on Klook', 'Klookで予約'),
      href: klookUrl(TRANSFER_QUERY[primaryCountry][locale], locale),
      category: 'pass',
      accentClass: ACCENT.klook,
    },
    {
      id: `essential-tours-${primaryCountry}`,
      partner: 'kkday',
      emoji: '🎡',
      label: L('투어 · 입장권', 'Tours & tickets', 'ツアー・チケット'),
      sublabel: L('KKday에서 찾기', 'Browse on KKday', 'KKdayで探す'),
      href: kkdayUrl(country[locale], locale),
      category: 'activity',
      accentClass: ACCENT.kkday,
    },
    {
      id: `essential-hotels-${primaryCountry}`,
      partner: 'booking',
      emoji: '🏨',
      label: L('호텔 · 숙소', 'Hotels & stays', 'ホテル・宿'),
      sublabel: L('Booking.com에서 비교', 'Compare on Booking.com', 'Booking.comで比較'),
      href: bookingUrl({ query: country[locale], nights: 1, adults: 2 }, locale),
      category: 'hotel',
      accentClass: ACCENT.booking,
    },
  ];
  if (INSURANCE_URL) {
    links.push({
      id: 'essential-insurance',
      partner: 'insurance',
      emoji: '🛡️',
      label: L('여행자 보험', 'Travel insurance', '海外旅行保険'),
      sublabel: L('출발 전에 가입', 'Get covered before you go', '出発前に加入'),
      href: INSURANCE_URL,
      category: 'insurance',
      accentClass: ACCENT.insurance,
    });
  }
  return links;
}

/* -------------------------------------------------------------------------- */
/* Click event                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Announces a click as a `tabiorama:affiliate_click` window event. Nothing leaves the browser here.
 * An analytics tool can subscribe with `window.addEventListener`.
 */
export function trackAffiliateClick(item: AffiliateLinkItem, placement: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent('tabiorama:affiliate_click', {
        detail: { partner: item.partner, category: item.category, placement },
      }),
    );
  } catch {
    // Reporting must never get in the way of opening the link.
  }
}
