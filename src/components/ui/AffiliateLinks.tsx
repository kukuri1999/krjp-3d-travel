import { useId } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  AFFILIATES_ENABLED,
  HAS_ACTIVE_PARTNER_IDS,
  buildActivityAffiliateLinks,
  buildFlightAffiliateLinks,
  buildHotelAffiliateLinks,
  buildPassAffiliateLinks,
  buildTravelEssentialsLinks,
  shiftIsoDate,
  trackAffiliateClick,
} from '../../config/affiliates';
import type { AffiliateLinkItem } from '../../config/affiliates';
import type { TransitPass } from '../../data/transitPasses';
import { useLocale } from '../../i18n/LocaleContext';
import type { ItineraryItem, Locale } from '../../types/trip';

type L3 = Record<Locale, string>;

const COPY = {
  disclosure: {
    ko: '제휴 고지: 일부 예약 링크를 통해 예약 시 수수료를 제공받을 수 있으며, 이용자에게 추가 비용은 발생하지 않습니다.',
    en: 'Affiliate disclosure: Some booking links earn a small commission to keep Tabiorama free, at no extra cost to you.',
    ja: '【PR・提携】一部リンクにはアフィリエイト広告が含まれ、ご予約により運営へ紹介料が支払われる場合があります（追加費用なし）。',
  },
  partner: { ko: 'PR·제휴', en: 'Affiliate', ja: 'PR・提携' },
  newTabSponsored: {
    ko: '제휴 링크, 새 탭에서 열림',
    en: 'affiliate link, opens in a new tab',
    ja: 'PR・提携リンク、新しいタブで開きます',
  },
  newTabNeutral: {
    ko: '외부 예약 사이트, 새 탭에서 열림',
    en: 'external booking site, opens in a new tab',
    ja: '外部予約サイト、新しいタブで開きます',
  },
  bookingGroup: { ko: '예약 링크', en: 'Booking links', ja: '予約リンク' },
  passGroup: { ko: '패스 사전 예매', en: 'Pre-book this pass', ja: 'パスの事前予約' },
  essentialsPartner: {
    ko: '여행 필수 예약 (제휴)',
    en: 'Travel essentials (Affiliate)',
    ja: '旅行の必須予約（PR・提携）',
  },
  essentialsNeutral: {
    ko: '여행 필수 예약 바로가기',
    en: 'Travel booking shortcuts',
    ja: '旅行予約ショートカット',
  },
} satisfies Record<string, L3>;

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';

function PartnerTag() {
  const { locale } = useLocale();
  if (!HAS_ACTIVE_PARTNER_IDS) return null;
  return (
    <span className="shrink-0 rounded-full border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] leading-none font-bold text-slate-700">
      {COPY.partner[locale]}
    </span>
  );
}

interface AffiliateAnchorProps {
  link: AffiliateLinkItem;
  /** Where the link is shown, for the click event. */
  placement: string;
  variant: 'pill' | 'button' | 'card';
  className?: string;
}

const VARIANT: Record<AffiliateAnchorProps['variant'], string> = {
  pill: 'inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs',
  button: 'flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-2 text-xs',
  card: 'flex min-h-14 items-center gap-2 rounded-xl px-2.5 py-2 text-xs',
};

function AffiliateAnchor({ link, placement, variant, className = '' }: AffiliateAnchorProps) {
  const { locale } = useLocale();
  const label = link.label[locale];
  const sublabel = link.sublabel?.[locale];
  const rel = HAS_ACTIVE_PARTNER_IDS ? 'sponsored noopener noreferrer' : 'noopener noreferrer';
  const newTabHint = HAS_ACTIVE_PARTNER_IDS
    ? COPY.newTabSponsored[locale]
    : COPY.newTabNeutral[locale];
  return (
    <a
      href={link.href}
      target="_blank"
      rel={rel}
      onClick={(event) => {
        event.stopPropagation();
        trackAffiliateClick(link, placement);
      }}
      aria-label={`${[label, sublabel].filter(Boolean).join(', ')} (${newTabHint})`}
      className={`border font-bold transition-colors ${VARIANT[variant]} ${link.accentClass} ${FOCUS_RING} ${className}`}
    >
      <span aria-hidden className={variant === 'card' ? 'text-lg' : undefined}>
        {link.emoji}
      </span>
      {variant === 'card' ? (
        <span className="min-w-0 flex-1">
          <span className="block leading-snug break-keep">{label}</span>
          {sublabel && (
            <span className="mt-0.5 block text-[11px] leading-snug font-medium break-keep text-slate-700">
              {sublabel}
            </span>
          )}
        </span>
      ) : (
        <span className="whitespace-nowrap">{label}</span>
      )}
      <ExternalLink className="size-3 shrink-0" aria-hidden />
    </a>
  );
}

/** Affiliate disclosure in the current language (shown when partner IDs are configured). */
export function AffiliateDisclosure({ className = '' }: { className?: string }) {
  const { locale } = useLocale();
  if (!AFFILIATES_ENABLED || !HAS_ACTIVE_PARTNER_IDS) return null;
  return (
    <p className={`text-[11px] leading-relaxed break-keep text-slate-600 ${className}`}>
      {COPY.disclosure[locale]}
    </p>
  );
}

export interface ContextualBookingBarProps {
  item: ItineraryItem;
  /** `trip.startDate` (YYYY-MM-DD). Fills in the date of the item's day. */
  tripStartDate?: string;
  /** `trip.travelers`. Fills in the guest count of hotel searches. */
  travelers?: number;
  className?: string;
}

function linksForItem(
  item: ItineraryItem,
  tripStartDate: string | undefined,
  travelers: number | undefined,
  locale: Locale,
): AffiliateLinkItem[] {
  const place = item.locationName.trim();
  if (!place) return [];
  const date = shiftIsoDate(tripStartDate, item.day - 1);

  // A ryokan stay is filed under `onsen` but still checks in like a hotel.
  if (item.category === 'hotel' || (item.category === 'onsen' && item.hotelMeta)) {
    return buildHotelAffiliateLinks({
      hotelName: place,
      checkIn: date,
      nights: item.hotelMeta?.nights,
      travelers,
      locale,
    });
  }
  if (item.category === 'flight') {
    return buildFlightAffiliateLinks({
      departureCode: item.flightMeta?.departureCode,
      arrivalCode: item.flightMeta?.arrivalCode,
      date,
      locale,
    });
  }
  if (item.category === 'sightseeing' || item.category === 'onsen') {
    return buildActivityAffiliateLinks(place, locale);
  }
  return [];
}

/** Compact booking pills for the selected stop. Renders nothing when no booking link fits the stop. */
export function ContextualBookingBar({
  item,
  tripStartDate,
  travelers,
  className = '',
}: ContextualBookingBarProps) {
  const { locale } = useLocale();
  if (!AFFILIATES_ENABLED) return null;
  const links = linksForItem(item, tripStartDate, travelers, locale);
  if (links.length === 0) return null;
  return (
    <div role="group" aria-label={COPY.bookingGroup[locale]} className={`space-y-1 ${className}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {links.map((link) => (
          <AffiliateAnchor key={link.id} link={link} placement="itinerary_item" variant="pill" />
        ))}
        <PartnerTag />
      </div>
      <AffiliateDisclosure />
    </div>
  );
}

export interface PassBookingBarProps {
  pass: TransitPass;
  className?: string;
}

/** Two pre-booking buttons and the disclosure for one transit pass. */
export function PassBookingBar({ pass, className = '' }: PassBookingBarProps) {
  const { locale } = useLocale();
  if (!AFFILIATES_ENABLED) return null;
  return (
    <div
      role="group"
      aria-label={`${COPY.passGroup[locale]}: ${pass.shortName[locale]}`}
      className={`space-y-1.5 ${className}`}
    >
      <div className="grid grid-cols-2 gap-1.5">
        {buildPassAffiliateLinks(pass, locale).map((link) => (
          <AffiliateAnchor key={link.id} link={link} placement="pass_guide" variant="button" />
        ))}
      </div>
      <AffiliateDisclosure />
    </div>
  );
}

/** The country with the most stops, ignoring transfers such as the home airport. */
function detectPrimaryCountry(items: ItineraryItem[], locale: Locale): 'korea' | 'japan' {
  let balance = 0;
  for (const { category, region } of items) {
    if (category === 'move' || category === 'flight') continue;
    balance += region.startsWith('japan_') ? 1 : -1;
  }
  if (balance !== 0) return balance > 0 ? 'japan' : 'korea';
  // Nothing to go by yet: Japanese speakers are most likely heading to Korea, everyone else to Japan.
  return locale === 'ja' ? 'korea' : 'japan';
}

export interface TravelEssentialsCardProps {
  /** `trip.items`. Decides between Korea and Japan links. */
  items: ItineraryItem[];
  /** Where the card is shown, for the click event. */
  placement?: string;
  className?: string;
}

/** Card with the bookings most trips need, for the country this trip visits. */
export function TravelEssentialsCard({
  items,
  placement = 'budget_panel',
  className = '',
}: TravelEssentialsCardProps) {
  const { locale } = useLocale();
  const headingId = useId();
  if (!AFFILIATES_ENABLED) return null;
  const links = buildTravelEssentialsLinks(detectPrimaryCountry(items, locale), locale);
  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-2xl border border-slate-200/70 bg-white/80 p-4 shadow-sm backdrop-blur-xl ${className}`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-bold break-keep text-slate-800">
          <span aria-hidden>✈️ </span>
          {(HAS_ACTIVE_PARTNER_IDS ? COPY.essentialsPartner : COPY.essentialsNeutral)[locale]}
        </h3>
        <PartnerTag />
      </div>
      <ul className="grid grid-cols-2 gap-2">
        {links.map((link) => (
          <li key={link.id} className="last:odd:col-span-2">
            <AffiliateAnchor link={link} placement={placement} variant="card" className="h-full" />
          </li>
        ))}
      </ul>
      <AffiliateDisclosure className="mt-3" />
    </section>
  );
}
