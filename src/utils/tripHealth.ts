import { REGION_META } from '../data/presets';
import type { DayNumber, ItineraryItem, Locale, TripData } from '../types/trip';
import { sortItemsByDayAndOrder } from './storage';
import { computeHaversineKm, formatDistance, getItemLatLng } from './streetRouting';

export type HealthSeverity = 'error' | 'warning' | 'tip';

export type HealthFixAction = 'sort_day' | 'edit_item' | 'add_hotel' | 'jump_item';

export interface TripHealthIssue {
  id: string;
  severity: HealthSeverity;
  day?: DayNumber;
  itemId?: string;
  title: string;
  detail: string;
  fixAction?: HealthFixAction;
}

export interface TripHealthReport {
  score: number;
  errors: number;
  warnings: number;
  tips: number;
  issues: TripHealthIssue[];
}

function parseMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function needsSeaOrAirCrossing(a: ItineraryItem, b: ItineraryItem): boolean {
  const cA = REGION_META[a.region].country;
  const cB = REGION_META[b.region].country;
  if (cA !== cB) return true;
  const islandRegions = new Set(['korea_jeju', 'japan_okinawa']);
  if (islandRegions.has(a.region) !== islandRegions.has(b.region)) return true;
  return false;
}

const COPY: Record<
  Locale,
  {
    timeReversalTitle: (day: number) => string;
    timeReversalDetail: (a: ItineraryItem, b: ItineraryItem) => string;
    duplicateTimeTitle: (day: number, time: string) => string;
    duplicateTimeDetail: (a: ItineraryItem, b: ItineraryItem) => string;
    crossSeaTitle: (day: number) => string;
    crossSeaDetail: (a: ItineraryItem, b: ItineraryItem) => string;
    longWalkTitle: (day: number, dist: string) => string;
    longWalkDetail: (a: ItineraryItem, b: ItineraryItem) => string;
    tightTransferTitle: (day: number, dist: string, mins: number) => string;
    tightTransferDetail: (a: ItineraryItem, b: ItineraryItem) => string;
    emptyDayTitle: (day: number) => string;
    emptyDayDetail: string;
    noHotelTitle: (nights: number) => string;
    noHotelDetail: string;
    missingDateTitle: string;
    missingDateDetail: string;
    hotelInfoTitle: (name: string) => string;
    hotelInfoDetail: string;
    undecidedTimeTitle: (count: number) => string;
    undecidedTimeDetail: string;
  }
> = {
  ko: {
    timeReversalTitle: (day) => `Day ${day} 시간 순서가 역전되었어요`,
    timeReversalDetail: (a, b) => `"${a.title}"(${a.time}) 다음에 "${b.title}"(${b.time})이 배치되어 있어요.`,
    duplicateTimeTitle: (day, time) => `Day ${day} ${time}에 일정이 겹쳐요`,
    duplicateTimeDetail: (a, b) => `"${a.title}"과 "${b.title}"의 시각이 동일해요.`,
    crossSeaTitle: (day) => `Day ${day} 바다 구간에 항공/페리가 필요해요`,
    crossSeaDetail: (a, b) => `${a.locationName} → ${b.locationName} 이동수단을 비행기나 페리로 변경해 주세요.`,
    longWalkTitle: (day, dist) => `Day ${day} 도보 이동 거리가 길어요 (${dist})`,
    longWalkDetail: (a, b) => `${a.locationName} → ${b.locationName} 구간은 대중교통이나 차량을 고려해 보세요.`,
    tightTransferTitle: (day, dist, mins) => `Day ${day} 이동 시간이 빠듯해요 (${dist} / ${mins}분)`,
    tightTransferDetail: (a, b) => `${a.locationName}(${a.time}) → ${b.locationName}(${b.time}) 여유 시간을 늘려 보세요.`,
    emptyDayTitle: (day) => `Day ${day}에 등록된 일정이 없어요`,
    emptyDayDetail: '자유 일정이 아니라면 방문할 장소나 숙소를 추가해 보세요.',
    noHotelTitle: (nights) => `${nights}박 일정에 숙소가 아직 없어요`,
    noHotelDetail: '호텔 위치를 등록하면 동선 확인·택시 주소 보기·예약 요약이 훨씬 편해져요.',
    missingDateTitle: '여행 출발일이 아직 미정이에요',
    missingDateDetail: '출발일을 입력하면 1시간 날씨 매칭과 캘린더(.ics) 내보내기가 정확한 날짜로 동작해요.',
    hotelInfoTitle: (name) => `숙소 "${name}" 예약번호/주소 미입력`,
    hotelInfoDetail: '주소나 예약번호를 적어두면 현지 택시나 체크인 시 바로 꺼내 쓸 수 있어요.',
    undecidedTimeTitle: (count) => `시간 미정 일정이 ${count}곳 있어요`,
    undecidedTimeDetail: '시각을 채워두면 타임라인 정렬과 캘린더 내보내기가 더 정확해져요.',
  },
  en: {
    timeReversalTitle: (day) => `Day ${day} has out-of-order times`,
    timeReversalDetail: (a, b) => `"${b.title}" (${b.time}) is placed after "${a.title}" (${a.time}).`,
    duplicateTimeTitle: (day, time) => `Overlapping stops on Day ${day} at ${time}`,
    duplicateTimeDetail: (a, b) => `"${a.title}" and "${b.title}" share the exact same time.`,
    crossSeaTitle: (day) => `Day ${day} sea crossing needs Flight or Ferry`,
    crossSeaDetail: (a, b) => `Switch ${a.locationName} → ${b.locationName} transport to Flight or Ferry.`,
    longWalkTitle: (day, dist) => `Long walking leg on Day ${day} (${dist})`,
    longWalkDetail: (a, b) => `${a.locationName} → ${b.locationName} may be better by transit or car.`,
    tightTransferTitle: (day, dist, mins) => `Tight transfer on Day ${day} (${dist} in ${mins}m)`,
    tightTransferDetail: (a, b) => `Consider adding buffer time between ${a.locationName} (${a.time}) and ${b.locationName} (${b.time}).`,
    emptyDayTitle: (day) => `Day ${day} has no stops yet`,
    emptyDayDetail: 'Add places or keep it open as a free day.',
    noHotelTitle: (nights) => `No hotel added for a ${nights}-night trip`,
    noHotelDetail: 'Adding your hotel unlocks taxi cards, check-in reminders, and clearer daily routes.',
    missingDateTitle: 'Trip start date is not set',
    missingDateDetail: 'Setting dates enables exact-hour weather matching and calendar (.ics) export.',
    hotelInfoTitle: (name) => `Hotel "${name}" is missing address or booking code`,
    hotelInfoDetail: 'Save the address & confirmation # for instant taxi display and smooth check-in.',
    undecidedTimeTitle: (count) => `${count} stop(s) have no time set`,
    undecidedTimeDetail: 'Adding times keeps your schedule ordered and improves calendar export.',
  },
  ja: {
    timeReversalTitle: (day) => `Day ${day} の時刻順が逆になっています`,
    timeReversalDetail: (a, b) => `「${a.title}」(${a.time}) の後に「${b.title}」(${b.time}) があります。`,
    duplicateTimeTitle: (day, time) => `Day ${day} の ${time} に予定が重なっています`,
    duplicateTimeDetail: (a, b) => `「${a.title}」と「${b.title}」が同じ時刻です。`,
    crossSeaTitle: (day) => `Day ${day} の海越え区間に飛行機/フェリーが必要です`,
    crossSeaDetail: (a, b) => `${a.locationName} → ${b.locationName} の移動手段を飛行機またはフェリーに変更してください。`,
    longWalkTitle: (day, dist) => `Day ${day} の徒歩距離が長すぎます (${dist})`,
    longWalkDetail: (a, b) => `${a.locationName} → ${b.locationName} は電車・バスや車への変更がおすすめです。`,
    tightTransferTitle: (day, dist, mins) => `Day ${day} の移動時間がタイトです (${dist} / ${mins}分)`,
    tightTransferDetail: (a, b) => `${a.locationName}(${a.time}) → ${b.locationName}(${b.time}) の余裕時間を増やしてみてください。`,
    emptyDayTitle: (day) => `Day ${day} の予定がまだありません`,
    emptyDayDetail: '自由行動でない場合はスポットやホテルを追加してみましょう。',
    noHotelTitle: (nights) => `${nights}泊の旅程にホテルが登録されていません`,
    noHotelDetail: 'ホテルを追加するとタクシー用住所カードや予約まとめが便利に使えます。',
    missingDateTitle: '出発日が未設定です',
    missingDateDetail: '出発日を設定すると1時間予報マッチングやカレンダー(.ics)出力が正確になります。',
    hotelInfoTitle: (name) => `ホテル「${name}」の住所または予約番号が未入力`,
    hotelInfoDetail: '住所や予約番号を入れておくと現地タクシーやチェックイン時にすぐ提示できます。',
    undecidedTimeTitle: (count) => `時間未定の予定が${count}件あります`,
    undecidedTimeDetail: '時刻を入力するとタイムライン整列やカレンダー書き出しがさらに正確になります。',
  },
};

export function analyzeTripHealth(trip: TripData, locale: Locale): TripHealthReport {
  const c = COPY[locale];
  const sorted = sortItemsByDayAndOrder(trip.items);
  const issues: TripHealthIssue[] = [];

  if (sorted.length === 0) {
    return { score: 100, errors: 0, warnings: 0, tips: 0, issues: [] };
  }

  // 1. Day-by-day chronological, speed, and crossing checks
  const reversedDays = new Set<number>();
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];

    // Cross-sea check (across days too)
    if (
      needsSeaOrAirCrossing(prev, curr) &&
      curr.transport !== 'flight' &&
      curr.transport !== 'ferry'
    ) {
      issues.push({
        id: `cross-sea-${curr.id}`,
        severity: 'error',
        day: curr.day,
        itemId: curr.id,
        title: c.crossSeaTitle(curr.day),
        detail: c.crossSeaDetail(prev, curr),
        fixAction: 'edit_item',
      });
    }

    if (prev.day !== curr.day) continue;

    const prevMin = parseMinutes(prev.time);
    const currMin = parseMinutes(curr.time);
    const distKm = computeHaversineKm(getItemLatLng(prev), getItemLatLng(curr));

    if (prevMin !== null && currMin !== null) {
      if (currMin < prevMin && !reversedDays.has(curr.day)) {
        reversedDays.add(curr.day);
        issues.push({
          id: `time-rev-${curr.day}`,
          severity: 'error',
          day: curr.day,
          itemId: curr.id,
          title: c.timeReversalTitle(curr.day),
          detail: c.timeReversalDetail(prev, curr),
          fixAction: 'sort_day',
        });
      } else if (currMin === prevMin) {
        issues.push({
          id: `dup-time-${curr.id}`,
          severity: 'warning',
          day: curr.day,
          itemId: curr.id,
          title: c.duplicateTimeTitle(curr.day, curr.time),
          detail: c.duplicateTimeDetail(prev, curr),
          fixAction: 'edit_item',
        });
      } else {
        const gapMin = currMin - prevMin;
        const maxReasonableKmH =
          curr.transport === 'flight'
            ? 820
            : curr.transport === 'shinkansen'
              ? 270
              : curr.transport === 'train'
                ? 110
                : curr.transport === 'walk'
                  ? 6
                  : 85;
        if (distKm >= 12 && gapMin > 0 && distKm / (gapMin / 60) > maxReasonableKmH) {
          issues.push({
            id: `tight-${curr.id}`,
            severity: 'warning',
            day: curr.day,
            itemId: curr.id,
            title: c.tightTransferTitle(curr.day, formatDistance(distKm, locale), gapMin),
            detail: c.tightTransferDetail(prev, curr),
            fixAction: 'edit_item',
          });
        }
      }
    }

    if (curr.transport === 'walk' && distKm >= 6) {
      issues.push({
        id: `long-walk-${curr.id}`,
        severity: 'warning',
        day: curr.day,
        itemId: curr.id,
        title: c.longWalkTitle(curr.day, formatDistance(distKm, locale)),
        detail: c.longWalkDetail(prev, curr),
        fixAction: 'edit_item',
      });
    }
  }

  // 2. Empty days
  for (let day = 1; day <= trip.dayCount; day += 1) {
    if (!sorted.some((item) => item.day === day)) {
      issues.push({
        id: `empty-day-${day}`,
        severity: 'warning',
        day,
        title: c.emptyDayTitle(day),
        detail: c.emptyDayDetail,
      });
    }
  }

  // 3. Multi-day trip missing hotels
  const hotels = sorted.filter((item) => item.category === 'hotel' || item.hotelMeta);
  if (trip.dayCount >= 2 && hotels.length === 0) {
    issues.push({
      id: 'no-hotels',
      severity: 'tip',
      title: c.noHotelTitle(trip.dayCount - 1),
      detail: c.noHotelDetail,
      fixAction: 'add_hotel',
    });
  } else {
    for (const h of hotels) {
      if (!h.hotelMeta?.confirmationCode && !h.hotelMeta?.address) {
        issues.push({
          id: `hotel-info-${h.id}`,
          severity: 'tip',
          day: h.day,
          itemId: h.id,
          title: c.hotelInfoTitle(h.locationName),
          detail: c.hotelInfoDetail,
          fixAction: 'edit_item',
        });
      }
    }
  }

  // 4. Missing startDate
  if (!trip.startDate) {
    issues.push({
      id: 'missing-start-date',
      severity: 'tip',
      title: c.missingDateTitle,
      detail: c.missingDateDetail,
    });
  }

  // 5. Undecided times
  const undecided = sorted.filter((item) => !item.time);
  if (undecided.length > 0) {
    issues.push({
      id: 'undecided-times',
      severity: 'tip',
      itemId: undecided[0].id,
      title: c.undecidedTimeTitle(undecided.length),
      detail: c.undecidedTimeDetail,
      fixAction: 'jump_item',
    });
  }

  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warning').length;
  const tips = issues.filter((i) => i.severity === 'tip').length;
  const score = Math.max(25, 100 - errors * 18 - warnings * 8 - tips * 3);

  return { score, errors, warnings, tips, issues };
}
