import { localizedName } from '../i18n/translations';
import type {
  ChecklistCategory,
  FlightMeta,
  HotelMeta,
  ItineraryItem,
  Locale,
  PresetLocation,
  TripData,
  TripTemplateId,
  TripTemplateMeta,
} from '../types/trip';
import { latLonToScene } from '../utils/geo';
import { PRESET_LOCATIONS } from './presets';

/** KRW per 100 JPY */
export const DEFAULT_EXCHANGE_RATE = 920;

type Localized = Record<Locale, string>;

function L(ko: string, en: string, ja: string): Localized {
  return { ko, en, ja };
}

interface Stop
  extends Pick<ItineraryItem, 'time' | 'transport' | 'category' | 'cost' | 'currency'> {
  /** Id of a preset location or of one of the `TEMPLATE_PLACES`. */
  place: string;
  title: Localized;
  memo: Localized;
  /** Route from the previous stop, in words that can be searched on Google Maps. */
  route: Localized;
  flight?: Omit<FlightMeta, 'airline'> & { airline: Localized };
  hotel?: HotelMeta;
}

interface TemplateDay {
  theme: Localized | null;
  stops: Stop[];
}

interface TemplateContent {
  /** Title and subtitle of the trip, where they differ from the ones in the picker. */
  title?: Localized;
  subtitle?: Localized;
  /** YYYY-MM-DD, or null to start today. */
  startDate: string | null;
  days: TemplateDay[];
  checklist: [ChecklistCategory, Localized][];
}

type TemplatePlace = Pick<
  PresetLocation,
  'id' | 'name' | 'nameEn' | 'nameJa' | 'region' | 'coords' | 'lat' | 'lng' | 'googleQuery'
>;

/** Real Google Maps places that only the templates visit. */
export const TEMPLATE_PLACES: TemplatePlace[] = (
  [
    {
      id: 'hakodate_station',
      name: '하코다테역 · 베이 에어리어',
      nameEn: 'Hakodate Station & Bay Area',
      nameJa: '函館駅・ベイエリア',
      region: 'japan_hokkaido',
      lat: 41.7737,
      lng: 140.7264,
      googleQuery: 'Hakodate Station',
    },
    {
      id: 'shuri_castle',
      name: '슈리성',
      nameEn: 'Shuri Castle',
      nameJa: '首里城',
      region: 'japan_okinawa',
      lat: 26.217,
      lng: 127.7195,
      googleQuery: 'Shuri Castle',
    },
    {
      id: 'manzamo',
      name: '만좌모',
      nameEn: 'Cape Manzamo',
      nameJa: '万座毛',
      region: 'japan_okinawa',
      lat: 26.505,
      lng: 127.8503,
      googleQuery: 'Cape Manzamo',
    },
    {
      id: 'nagoya_castle',
      name: '나고야성',
      nameEn: 'Nagoya Castle',
      nameJa: '名古屋城',
      region: 'japan_chubu',
      lat: 35.1848,
      lng: 136.8997,
      googleQuery: 'Nagoya Castle',
    },
    {
      id: 'takayama',
      name: '다카야마 옛 거리',
      nameEn: 'Takayama Old Town',
      nameJa: '高山 古い町並',
      region: 'japan_chubu',
      lat: 36.1421,
      lng: 137.2592,
      googleQuery: 'Sanmachi Suji Takayama',
    },
    {
      id: 'gyeongju_wolji',
      name: '경주 동궁과 월지 · 첨성대',
      nameEn: 'Gyeongju Donggung Palace & Wolji Pond · Cheomseongdae',
      nameJa: '慶州 東宮と月池・瞻星台',
      region: 'korea_busan',
      lat: 35.8341,
      lng: 129.2266,
      googleQuery: '경주 동궁과 월지',
    },
    {
      id: 'hallasan_eorimok',
      name: '한라산 어리목',
      nameEn: 'Hallasan Eorimok Trail',
      nameJa: '漢拏山 御里牧',
      region: 'korea_jeju',
      lat: 33.3923,
      lng: 126.4943,
      googleQuery: '한라산국립공원 어리목탐방안내소',
    },
  ] satisfies Omit<TemplatePlace, 'coords'>[]
).map((place) => ({ ...place, coords: latLonToScene(place.lat, place.lng) }));

/*
 * In every template, `time` is the arrival or start time at the stop, costs are rough per-person
 * estimates, and each leg starts where the previous stop ended.
 */

const KOREAN_AIR = L('대한항공', 'Korean Air', '大韓航空');
const AIR_BUSAN = L('에어부산', 'Air Busan', 'エアプサン');
const ANA = L('전일본공수 ANA', 'ANA (All Nippon Airways)', '全日空 ANA');

const LEAVE_HOME: Omit<Stop, 'time'> = {
  place: 'home',
  title: L('서울 우리 집 출발', 'Depart Home in Seoul', 'ソウルの自宅を出発'),
  transport: 'walk',
  category: 'move',
  cost: 0,
  currency: 'KRW',
  memo: L(
    '여권 · 지갑 · 휴대폰 마지막 확인! 가스와 창문도 점검하고 출발해요. 출발지는 서울시청 기준이니 실제 집 위치로 바꿔 두면 경로가 정확해져요.',
    'Final check for passport, wallet, and phone! Make sure the gas is off and windows are locked before heading out. Starting point is set to Seoul City Hall—update it to your actual address for accurate routes.',
    'パスポート・財布・スマホを最終確認！ガスと窓も点検して出発しましょう。出発地はソウル市庁を基準にしているので、実際の自宅の位置に変えるとルートが正確になります。',
  ),
  route: L(
    '여행 출발지 (서울특별시청 기준)',
    'Trip starting point (based on Seoul City Hall)',
    '旅の出発地（ソウル特別市庁を基準）',
  ),
};

const GO_TO_INCHEON: Omit<Stop, 'time'> = {
  place: 'icn',
  title: L(
    '인천국제공항 도착 · 출국 수속',
    'Arrive at Incheon Airport & Check-in',
    '仁川国際空港に到着・出国手続き',
  ),
  transport: 'bus',
  category: 'move',
  cost: 17000,
  currency: 'KRW',
  memo: L(
    '공항 리무진이나 공항철도 AREX 이용. 출발 2시간 이상 전 도착 기준이며, 터미널(T1/T2)을 미리 확인하세요. 비짓재팬웹 QR은 캡처해 두면 편해요.',
    'Take the Airport Limousine bus or AREX Airport Railroad. Aim to arrive at least 2 hours before departure and confirm your terminal (T1/T2) in advance. Saving a screenshot of your Visit Japan Web QR code is handy.',
    '空港リムジンバスか空港鉄道AREXを利用。出発の2時間以上前に着く予定で、ターミナル（T1/T2）は事前に確認を。Visit Japan WebのQRコードはスクリーンショットしておくと便利です。',
  ),
  route: L(
    '인천공항 리무진 6002 / AREX · 인천공항고속도로 (서울→인천국제공항)',
    'Incheon Airport Limousine 6002 / AREX · Incheon Airport Expy (Seoul → Incheon Int\'l Airport)',
    '空港リムジン6002 / AREX・仁川空港高速道路（ソウル→仁川国際空港）',
  ),
};

function returnHome(time: string, memo: Localized): Stop {
  return {
    place: 'home',
    time,
    title: L(
      '서울 우리 집 도착 · 여행 끝!',
      'Arrive Home in Seoul · Trip Complete!',
      'ソウルの自宅に到着・旅の終わり！',
    ),
    transport: 'bus',
    category: 'move',
    cost: 17000,
    currency: 'KRW',
    memo,
    route: L(
      '인천공항 리무진 / 공항철도 AREX (인천국제공항→서울)',
      'Incheon Airport Limousine / AREX (Incheon Int\'l Airport → Seoul)',
      '空港リムジン / 空港鉄道AREX（仁川国際空港→ソウル）',
    ),
  };
}

/** Closes the memo of every flight, because schedules change every season. */
const SAMPLE_FLIGHT = L(
  '편명과 시각은 예시이니 예약한 항공편으로 바꿔 주세요.',
  'Flight number and times are examples—update them with your booked flight.',
  '便名と時刻は一例です。予約した便に書き換えてください。',
);

function flightMemo(ko: string, en: string, ja: string): Localized {
  return L(`${ko} ${SAMPLE_FLIGHT.ko}`, `${en} ${SAMPLE_FLIGHT.en}`, `${ja}${SAMPLE_FLIGHT.ja}`);
}

const RETURN_FLIGHT_MEMO = flightMemo(
  '항공료는 Day 1 왕복 요금에 포함했어요. 육류 가공품은 반입이 제한되고, 면세 한도를 넘으면 자진 신고하세요.',
  'Airfare is included in the Day 1 round-trip estimate. Processed meat products are restricted, and items exceeding duty-free limits must be declared.',
  '航空券代はDay 1の往復料金に含めています。肉の加工品は持ち込みが制限され、免税範囲を超えたら申告が必要です。',
);

/* -------------------------------------------------------------------------- */
/* Kyushu, 7 days                                                              */
/* -------------------------------------------------------------------------- */

/** JR fares from Day 2 to Day 5 are covered by the JR pass bought on Day 1. */
const KYUSHU_DAYS: TemplateDay[] = [
  {
    theme: L('집 → 인천 → 후쿠오카', 'Home → Incheon → Fukuoka', '自宅 → 仁川 → 福岡'),
    stops: [
      { ...LEAVE_HOME, time: '06:00' },
      { ...GO_TO_INCHEON, time: '08:00' },
      {
        place: 'fuk_airport',
        time: '11:50',
        title: L(
          '후쿠오카 공항 도착 · 입국 심사',
          'Arrive at Fukuoka Airport & Immigration',
          '福岡空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 320000,
        currency: 'KRW',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 국제선에서 무료 셔틀버스로 국내선 터미널로 이동하면 지하철을 탈 수 있어요.',
          'Estimated round-trip airfare. Take the free shuttle bus from the International Terminal to the Domestic Terminal to board the subway.',
          '往復航空券の目安です。国際線から無料シャトルバスで国内線ターミナルへ移動すると地下鉄に乗れます。',
        ),
        route: L(
          '인천→후쿠오카 직항 (ICN→FUK 1시간 20분)',
          'Direct flight Incheon → Fukuoka (ICN→FUK, 1h 20m)',
          '仁川→福岡 直行便（ICN→FUK 1時間20分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE787',
          departureCode: 'ICN',
          arrivalCode: 'FUK',
          departureTime: '10:30',
          terminal: 'T2',
        },
      },
      {
        place: 'hakata',
        time: '13:20',
        title: L(
          '하카타역 · JR 패스 교환과 호텔 짐 맡기기',
          'Hakata Station · JR Pass Exchange & Luggage Drop',
          '博多駅・JRパス引き換えとホテルに荷物預け',
        ),
        transport: 'train',
        category: 'hotel',
        cost: 26300,
        currency: 'JPY',
        memo: L(
          'JR 북규슈 패스 5일권 약 17,000엔 + 호텔 1박 약 9,000엔 + 지하철 약 300엔. 패스는 Day 2부터 개시하고 지정석도 한 번에 예약하세요. 구간권 합계와 비교해 보고, 구매 전 최신 가격 확인!',
          'JR Northern Kyushu 5-Day Pass ~¥17,000 + 1 night hotel ~¥9,000 + subway ~¥300. Activate the pass starting Day 2 and reserve your seats all at once. Compare against individual ticket totals and check current pricing before buying!',
          'JR北九州レールパス5日券 約17,000円 + ホテル1泊 約9,000円 + 地下鉄 約300円。パスはDay 2から使い始め、指定席もまとめて予約しましょう。通常のきっぷの合計と比べて、購入前に最新価格の確認を！',
        ),
        route: L(
          '후쿠오카 지하철 공항선 (후쿠오카공항→하카타 5분)',
          'Fukuoka Subway Kuko Line (Fukuoka Airport → Hakata, 5m)',
          '福岡市地下鉄空港線（福岡空港→博多 5分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '10:00', nights: 1 },
      },
      {
        place: 'nakasu',
        time: '19:00',
        title: L(
          '나카스 포장마차에서 첫날 밤 건배',
          'First-Night Drinks & Street Food at Nakasu Yatai',
          '中洲の屋台で初日の夜に乾杯',
        ),
        transport: 'walk',
        category: 'food',
        cost: 3500,
        currency: 'JPY',
        memo: L(
          '하카타 라멘, 교자, 명란 달걀말이 추천. 현금만 받는 곳이 많고 자리가 좁으니 큰 짐은 호텔에 두고 가세요. 비가 오면 쉬는 가게도 있어요.',
          'Try Hakata ramen, gyoza, and mentaiko tamagoyaki. Many stalls are cash-only with tight seating, so leave large bags at the hotel. Some stalls close in the rain.',
          '博多ラーメン、餃子、明太子入り卵焼きがおすすめ。現金のみの店が多く席も狭いので、大きな荷物はホテルに置いていきましょう。雨の日は休む屋台もあります。',
        ),
        route: L(
          '지하철 공항선 / 도보 (하카타역→나카스카와바타 12분)',
          'Subway Kuko Line / Walk (Hakata Station → Nakasu-Kawabata, 12m)',
          '地下鉄空港線 / 徒歩（博多駅→中洲川端 12分）',
        ),
      },
    ],
  },
  {
    theme: L('구마모토성 투어', 'Kumamoto Castle Tour', '熊本城めぐり'),
    stops: [
      {
        place: 'hakata',
        time: '08:50',
        title: L(
          '하카타역에서 신칸센 탑승 준비',
          'Prepare to Board the Shinkansen at Hakata Station',
          '博多駅で新幹線に乗る準備',
        ),
        transport: 'train',
        category: 'move',
        cost: 0,
        currency: 'JPY',
        memo: L(
          '전날 묵은 하카타역 근처 호텔에서 출발해요. 역 안에서 에키벤이나 크루아상을 사서 신칸센에서 아침으로 먹어도 좋아요.',
          'Depart from your hotel near Hakata Station. Grab an ekiben or fresh croissants inside the station to enjoy for breakfast aboard the Shinkansen.',
          '前日泊まった博多駅近くのホテルから出発。駅で駅弁やクロワッサンを買って、新幹線での朝ごはんにするのもおすすめです。',
        ),
        route: L(
          '지하철 공항선 (나카스카와바타→하카타역)',
          'Subway Kuko Line (Nakasu-Kawabata → Hakata Station)',
          '地下鉄空港線（中洲川端→博多駅）',
        ),
      },
      {
        place: 'kumamoto_station',
        time: '09:50',
        title: L(
          '규슈 신칸센으로 구마모토 도착',
          'Arrive in Kumamoto via Kyushu Shinkansen',
          '九州新幹線で熊本に到着',
        ),
        transport: 'shinkansen',
        category: 'move',
        cost: 0,
        currency: 'JPY',
        memo: L(
          'JR 패스 이용. 하카타역에서 사쿠라로 약 38분, 각 역에 서는 쓰바메는 50분 정도 걸려요. 역 안 쿠마몬과 인증샷을 찍고 짐은 호텔이나 코인로커에 맡겨요.',
          'Covered by JR Pass. About 38 min from Hakata on the Sakura, or ~50 min on the all-stops Tsubame. Snap a photo with Kumamon in the station and store your luggage at your hotel or a coin locker.',
          'JRパス利用。博多駅からさくらで約38分、各駅停車のつばめは50分ほど。駅のくまモンと記念撮影をして、荷物はホテルかコインロッカーへ。',
        ),
        route: L(
          '규슈 신칸센 사쿠라 (하카타→구마모토 38분)',
          'Kyushu Shinkansen Sakura (Hakata → Kumamoto, 38m)',
          '九州新幹線さくら（博多→熊本 38分）',
        ),
      },
      {
        place: 'kumamoto_castle',
        time: '10:40',
        title: L(
          '구마모토성 천수각 관람',
          'Explore Kumamoto Castle Main Keep',
          '熊本城の天守閣を見学',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1000,
        currency: 'JPY',
        memo: L(
          '입장료 약 800엔 + 노면전차 약 200엔. 2016년 지진 피해를 복구 중인 돌담도 볼거리예요. 천수각 전망대까지 1시간 30분 정도 잡으세요.',
          'Admission ~¥800 + streetcar ~¥200. The stone walls undergoing restoration from the 2016 earthquake are also worth seeing. Allow about 1.5 hours including the top observation floor.',
          '入園料 約800円 + 市電 約200円。2016年の地震から復旧中の石垣も見どころです。天守閣の展望フロアまで1時間30分ほど見ておきましょう。',
        ),
        route: L(
          '구마모토 시덴 A계통 (구마모토역앞→구마모토성·시야쿠쇼마에 17분)',
          'Kumamoto City Tram Line A (Kumamoto-Ekimae → Kumamotojo/Shiyakushomae, 17m)',
          '熊本市電A系統（熊本駅前→熊本城・市役所前 17分）',
        ),
      },
      {
        place: 'josaien',
        time: '12:40',
        title: L(
          '조사이엔에서 구마모토 향토 점심',
          'Local Kumamoto Lunch at Josaien',
          '城彩苑で熊本の郷土ランチ',
        ),
        transport: 'walk',
        category: 'food',
        cost: 2000,
        currency: 'JPY',
        memo: L(
          '겨자 연근(카라시렌콘), 말고기 고로케, 이키나리 당고를 맛보세요. 성 바로 아래라 걸어서 이동할 수 있어요.',
          'Sample karashi renkon (mustard lotus root), horse-meat croquettes, and ikinari dango. It sits right at the foot of the castle within easy walking distance.',
          '辛子蓮根、馬肉コロッケ、いきなり団子を味わいましょう。お城のすぐ下なので歩いて移動できます。',
        ),
        route: L(
          '도보 (구마모토성→사쿠라노바바 조사이엔 5분)',
          'Walk (Kumamoto Castle → Sakuranobaba Josaien, 5m)',
          '徒歩（熊本城→桜の馬場 城彩苑 5分）',
        ),
      },
      {
        place: 'shimotori',
        time: '16:00',
        title: L(
          '호텔 체크인 · 시모토리 아케이드 산책',
          'Hotel Check-in & Shimotori Arcade Stroll',
          'ホテルにチェックイン・下通アーケード散策',
        ),
        transport: 'walk',
        category: 'hotel',
        cost: 19000,
        currency: 'JPY',
        memo: L(
          '시내 호텔 2박 약 16,000엔 + 저녁 약 3,000엔. 저녁은 마늘 향 진한 구마모토 라멘이나 타이피엔 추천. 쿠마몬 굿즈도 여기서!',
          'Downtown hotel 2 nights ~¥16,000 + dinner ~¥3,000. Try rich garlicky Kumamoto ramen or taipi-en (glass-noodle soup) for dinner—and pick up Kumamon souvenirs here!',
          '市内ホテル2泊 約16,000円 + 夕食 約3,000円。夕食はにんにくの香り豊かな熊本ラーメンか太平燕がおすすめ。くまモングッズもここで！',
        ),
        route: L(
          '도보 (사쿠라노바바 조사이엔→시모토리 아케이드 10분)',
          'Walk (Sakuranobaba Josaien → Shimotori Arcade, 10m)',
          '徒歩（桜の馬場 城彩苑→下通アーケード 10分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 2 },
      },
    ],
  },
  {
    theme: L('아소산 · 스이젠지', 'Mt. Aso & Suizenji', '阿蘇山・水前寺'),
    stops: [
      {
        place: 'kumamoto_station',
        time: '08:40',
        title: L(
          '구마모토역에서 아소행 열차 탑승',
          'Board Train for Aso at Kumamoto Station',
          '熊本駅から阿蘇行きの列車へ',
        ),
        transport: 'train',
        category: 'move',
        cost: 200,
        currency: 'JPY',
        memo: L(
          '노면전차 약 200엔. 아소보이!는 주말과 휴가철 위주로 운행하는 전석 지정 관광열차예요. 운행일이 아니면 JR 호히 본선 열차나 산코버스를 이용하세요.',
          'Streetcar ~¥200. The Aso Boy! is an all-reserved sightseeing train operating mainly on weekends and holidays. On non-operating days, take a JR Hohi Main Line train or Sanko Bus.',
          '市電 約200円。「あそぼーい！」は週末や休暇シーズン中心に走る全席指定の観光列車です。運行日でなければJR豊肥本線の列車か産交バスを利用しましょう。',
        ),
        route: L(
          '구마모토 시덴 A계통 (도리초스지→구마모토역앞)',
          'Kumamoto City Tram Line A (Torichosuji → Kumamoto-Ekimae)',
          '熊本市電A系統（通町筋→熊本駅前）',
        ),
      },
      {
        place: 'mt_aso',
        time: '11:00',
        title: L(
          '아소산 쿠사센리 초원 산책',
          'Stroll Kusasenri Grasslands at Mt. Aso',
          '阿蘇山・草千里の草原さんぽ',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1500,
        currency: 'JPY',
        memo: L(
          'JR로 아소역까지 간 뒤(패스 이용) 산코버스로 환승, 버스 왕복 약 1,500엔. 1시간 30분은 아소역까지의 시간이고 쿠사센리까지 버스로 30분쯤 더 걸려요. 화구는 가스 농도와 분화 경계에 따라 통제되니 당일 아침 확인하세요. 산 위는 쌀쌀해서 겉옷이 꼭 필요해요.',
          'Take JR to Aso Station (covered by pass), then transfer to a Sanko Bus (~¥1,500 round trip). The 1h 30m ride gets you to Aso Station; Kusasenri is another ~30 min by bus. Crater access depends on volcanic gas levels and alerts—check the morning of your visit, and bring a warm layer for the chilly mountain air.',
          'JRで阿蘇駅まで行き（パス利用）、産交バスに乗り換え。バス往復 約1,500円。1時間30分は阿蘇駅までの時間で、草千里まではバスでさらに30分ほど。火口は火山ガスや噴火警戒で規制されるので当日の朝に確認を。山の上は肌寒く、上着が必須です。',
        ),
        route: L(
          'JR 특급 아소보이! / 산코버스 (구마모토→아소 1시간 30분, 국도 57호선)',
          'JR Limited Express Aso Boy! / Sanko Bus (Kumamoto → Aso, 1h 30m, Route 57)',
          'JR特急あそぼーい！ / 産交バス（熊本→阿蘇 1時間30分、国道57号）',
        ),
      },
      {
        place: 'mt_aso',
        time: '12:30',
        title: L(
          '아소 명물 아카우시동 점심',
          'Aso Specialty Akaushi Beef Bowl Lunch',
          '阿蘇名物あか牛丼のランチ',
        ),
        transport: 'walk',
        category: 'food',
        cost: 2500,
        currency: 'JPY',
        memo: L(
          '아소 방목 소고기 덮밥이에요. 인기 식당은 대기가 길 수 있으니 돌아가는 버스 시간을 먼저 확인하고 식사하세요.',
          'A rice bowl topped with tender pasture-raised Aso beef. Popular spots can have long waits, so check your return bus departure time before sitting down.',
          '阿蘇の草原で育った牛肉の丼です。人気店は待ち時間が長いことがあるので、帰りのバスの時間を確認してから食事しましょう。',
        ),
        route: L(
          '도보 (쿠사센리 휴게소 주변)',
          'Walk (around Kusasenri Rest House)',
          '徒歩（草千里レストハウス周辺）',
        ),
      },
      {
        place: 'suizenji',
        time: '15:50',
        title: L(
          '스이젠지 조주엔 정원 산책',
          'Walk Through Suizenji Jojuen Garden',
          '水前寺成趣園の庭園さんぽ',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 400,
        currency: 'JPY',
        memo: L(
          '아소에서 돌아오는 길에 들르기 좋아요. 17시 무렵 닫으니 16시 전후 도착을 목표로 하고, 연못가 찻집에서 말차 한 잔 어때요?',
          'An easy stop on the way back from Aso. It closes around 17:00, so aim to arrive around 16:00 and enjoy a bowl of matcha at the pondside teahouse.',
          '阿蘇からの帰り道に立ち寄るのにぴったり。17時ごろ閉まるので16時前後の到着を目標に。池のほとりの茶屋で抹茶を一服いかが？',
        ),
        route: L(
          '산코버스 + JR 호히 본선 (쿠사센리→아소역→신스이젠지역) · 구마모토 시덴 (→스이젠지코엔)',
          'Sanko Bus + JR Hohi Line (Kusasenri → Aso → Shin-Suizenji) · Kumamoto Tram (→Suizenji Koen)',
          '産交バス + JR豊肥本線（草千里→阿蘇駅→新水前寺駅）・熊本市電（→水前寺公園）',
        ),
      },
      {
        place: 'shimotori',
        time: '18:30',
        title: L(
          '시모토리에서 말고기 · 이자카야 저녁',
          'Basashi & Izakaya Dinner in Shimotori',
          '下通で馬刺しと居酒屋ディナー',
        ),
        transport: 'train',
        category: 'food',
        cost: 4500,
        currency: 'JPY',
        memo: L(
          '바사시(말고기 육회)와 구마모토 지역 술에 도전! 숙소도 바로 근처예요. 내일 아침 이동을 위해 짐은 미리 싸두세요.',
          'Try basashi (horse sashimi) paired with local Kumamoto sake! Your hotel is right nearby. Pack early tonight for tomorrow morning\'s departure.',
          '馬刺しと熊本の地酒に挑戦！宿もすぐ近くです。明日の朝の移動に備えて荷造りは早めに。',
        ),
        route: L(
          '구마모토 시덴 A계통 (스이젠지코엔→도리초스지 12분)',
          'Kumamoto City Tram Line A (Suizenji Koen → Torichosuji, 12m)',
          '熊本市電A系統（水前寺公園→通町筋 12分）',
        ),
      },
    ],
  },
  {
    theme: L('벳푸 지옥온천 · 료칸', 'Beppu Hells & Onsen Ryokan', '別府地獄めぐり・旅館'),
    stops: [
      {
        place: 'beppu_station',
        time: '12:20',
        title: L(
          '규슈 횡단 버스로 벳푸 도착 · 토리텐 점심',
          'Arrive in Beppu by Trans-Kyushu Bus & Toriten Lunch',
          '九州横断バスで別府へ・とり天ランチ',
        ),
        transport: 'bus',
        category: 'food',
        cost: 7800,
        currency: 'JPY',
        memo: L(
          '버스 약 6,000엔(예상가, JR 패스 사용 불가) + 점심 약 1,800엔. 시모토리에서 가까운 사쿠라마치 버스터미널에서 아침 첫차를 타세요. 3시간은 최단 기준이고 경유지와 휴식에 따라 훨씬 길어질 수 있으며, 벳푸까지 가는 편수도 적어요. 시각표 확인과 예약은 필수! 점심은 오이타 명물 닭튀김 토리텐!',
          'Bus ~¥6,000 (estimate; not covered by JR Pass) + lunch ~¥1,800. Catch the first morning bus from Sakuramachi Bus Terminal near Shimotori. Three hours is the minimum—stops and breaks can extend it significantly, and direct Beppu buses are limited, so check schedules and book ahead! Enjoy Oita\'s famous toriten (chicken tempura) for lunch.',
          'バス 約6,000円（目安、JRパス利用不可）+ 昼食 約1,800円。下通に近い桜町バスターミナルから朝の始発に乗りましょう。3時間は最短の目安で、経由地や休憩によってはかなり長くなり、別府まで行く便も少なめです。時刻表の確認と予約は必須！昼食は大分名物のとり天で。',
        ),
        route: L(
          '규슈 횡단 버스 (야마나미 하이웨이: 구마모토→아소→구로카와→벳푸 3시간)',
          'Kyushu Odan Bus (Yamanami Highway: Kumamoto → Aso → Kurokawa → Beppu, 3h)',
          '九州横断バス（やまなみハイウェイ：熊本→阿蘇→黒川→別府 3時間）',
        ),
      },
      {
        place: 'umi_jigoku',
        time: '14:00',
        title: L('우미지고쿠 바다 지옥 관람', 'Visit Umi Jigoku (Sea Hell)', '海地獄を見学'),
        transport: 'bus',
        category: 'sightseeing',
        cost: 2800,
        currency: 'JPY',
        memo: L(
          '지옥 순례 공통권 약 2,400엔 + 버스 약 400엔. 근처 가마도 지옥에서 온천 달걀과 라무네를 즐기고, 여유가 있으면 족욕도 해보세요.',
          'Seven Hells combo ticket ~¥2,400 + bus ~¥400. Grab steamed hot-spring eggs and ramune at nearby Kamado Jigoku, and dip your feet in the footbath if you have time.',
          '地獄めぐり共通券 約2,400円 + バス 約400円。近くのかまど地獄で温泉卵とラムネを楽しみ、時間があれば足湯もぜひ。',
        ),
        route: L(
          '카메노이 버스 (벳푸역→우미지고쿠마에 20분)',
          'Kamenoi Bus (Beppu Station → Umi Jigoku-mae, 20m)',
          '亀の井バス（別府駅→海地獄前 20分）',
        ),
      },
      {
        place: 'chinoike',
        time: '15:50',
        title: L('치노이케 피의 연못 지옥', 'Chinoike Jigoku (Blood Pond Hell)', '血の池地獄'),
        transport: 'bus',
        category: 'sightseeing',
        cost: 200,
        currency: 'JPY',
        memo: L(
          '입장은 공통권에 포함, 버스 요금만 들어요. 17시에 닫으니 늦지 않게 이동하세요. 옆의 다쓰마키 지옥 간헐천은 30~40분 간격으로 솟아요.',
          'Entry is covered by the combo pass—just pay the bus fare. It closes at 17:00, so head over in time. Next door, the Tatsumaki Jigoku geyser erupts every 30–40 minutes.',
          '入場は共通券に含まれ、かかるのはバス代だけ。17時に閉まるので早めに移動しましょう。隣の龍巻地獄の間欠泉は30〜40分間隔で噴き出します。',
        ),
        route: L(
          '카메노이 버스 (간나와→치노이케지고쿠마에 8분)',
          'Kamenoi Bus (Kannawa → Chinoike Jigoku-mae, 8m)',
          '亀の井バス（鉄輪→血の池地獄前 8分）',
        ),
      },
      {
        place: 'beppu_ryokan',
        time: '17:30',
        title: L(
          '벳푸 온천 료칸 체크인 · 전망 노천탕',
          'Beppu Onsen Ryokan Check-in & Open-Air Bath',
          '別府の温泉旅館にチェックイン・展望露天風呂',
        ),
        transport: 'bus',
        category: 'onsen',
        cost: 25000,
        currency: 'JPY',
        memo: L(
          '석식 · 조식 포함 1박 예상가예요. 벳푸역에서 숙소 셔틀을 확인하세요. 몸을 먼저 씻고 탕에 들어가며, 수건은 탕에 담그지 않아요. 문신이 있다면 입욕 규정을 미리 문의하세요.',
          'Estimated 1-night stay with dinner & breakfast. Check the ryokan\'s shuttle from Beppu Station. Wash thoroughly before soaking, keep towels out of the water, and ask ahead about tattoo policies if applicable.',
          '夕食・朝食付き1泊の目安です。別府駅からの送迎バスを確認しましょう。体を洗ってから湯船に入り、タオルはお湯につけないのがマナー。タトゥーがある場合は入浴の可否を事前に問い合わせて。',
        ),
        route: L(
          '카메노이 버스 (치노이케지고쿠마에→스기노이 호텔 15분)',
          'Kamenoi Bus (Chinoike Jigoku-mae → Suginoi Hotel, 15m)',
          '亀の井バス（血の池地獄前→杉乃井ホテル 15分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 1 },
      },
    ],
  },
  {
    theme: L('유후인 · 후쿠오카 복귀', 'Yufuin & Return to Fukuoka', '由布院・福岡へ戻る'),
    stops: [
      {
        place: 'yufuin',
        time: '10:50',
        title: L(
          '유후인 긴린코 호수 · 유노츠보 거리',
          'Yufuin Kinrin Lake & Yunotsubo Street',
          '由布院 金鱗湖・湯の坪街道',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 4400,
        currency: 'JPY',
        memo: L(
          '버스 약 1,200엔 + 점심과 간식 약 2,500엔 + 코인로커 약 700엔. 이대로 하카타로 가니 짐은 유후인역 코인로커에 맡기고, 유노츠보 거리를 따라 호수까지 20분쯤 걸어요. 금상 고로케와 롤케이크가 인기 간식이에요.',
          'Bus ~¥1,200 + lunch & snacks ~¥2,500 + coin locker ~¥700. Since you\'re heading straight to Hakata next, stash bags in a Yufuin Station locker and stroll ~20 min down Yunotsubo Street to the lake. Kinsho croquettes and Swiss roll cake are local favorites.',
          'バス 約1,200円 + 昼食とおやつ 約2,500円 + コインロッカー 約700円。このまま博多へ向かうので荷物は由布院駅のロッカーに預け、湯の坪街道を湖まで20分ほど散策。金賞コロッケとロールケーキが人気のおやつです。',
        ),
        route: L(
          '카메노이 버스 36번 (벳푸→쓰루미다케 경유→유후인 50분)',
          'Kamenoi Bus #36 (Beppu → via Mt. Tsurumi → Yufuin, 50m)',
          '亀の井バス36番（別府→鶴見岳経由→由布院 50分）',
        ),
      },
      {
        place: 'hakata',
        time: '17:00',
        title: L(
          '유후인노모리로 하카타 복귀 · 호텔 체크인',
          'Return to Hakata on Yufuin no Mori & Hotel Check-in',
          'ゆふいんの森で博多へ・ホテルにチェックイン',
        ),
        transport: 'train',
        category: 'hotel',
        cost: 18000,
        currency: 'JPY',
        memo: L(
          'JR 패스 이용, 전석 지정이라 미리 예약하세요. 하카타역 근처 호텔 2박 예상가예요. 표가 없으면 특급 유후를 타거나, 벳푸역으로 돌아가 특급 소닉(고쿠라 경유 약 2시간)을 타는 방법도 있어요.',
          'Covered by JR Pass—all seats are reserved, so book early. Cost reflects 2 nights at a hotel near Hakata Station. If sold out, take the Limited Express Yufu, or head back to Beppu for the Limited Express Sonic (~2h via Kokura).',
          'JRパス利用。全席指定なので早めに予約を。費用は博多駅近くのホテル2泊の目安です。満席なら特急ゆふか、別府駅に戻って特急ソニック（小倉経由 約2時間）に乗る方法もあります。',
        ),
        route: L(
          'JR 특급 유후인노모리 (유후인→히타→구루메→하카타 2시간 15분)',
          'JR Limited Express Yufuin no Mori (Yufuin → Hita → Kurume → Hakata, 2h 15m)',
          'JR特急ゆふいんの森（由布院→日田→久留米→博多 2時間15分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '10:00', nights: 2 },
      },
      {
        place: 'canal_city',
        time: '18:30',
        title: L(
          '캐널시티 분수쇼 · 라멘 스타디움 저녁',
          'Canal City Fountain Show & Ramen Stadium Dinner',
          'キャナルシティの噴水ショー・ラーメンスタジアム',
        ),
        transport: 'walk',
        category: 'shopping',
        cost: 7000,
        currency: 'JPY',
        memo: L(
          '저녁 약 2,000엔 + 선물 쇼핑 약 5,000엔. 라멘 스타디움에서 지역별 라멘을 골라 먹어요. 분수쇼 시간은 현장에서 확인하세요.',
          'Dinner ~¥2,000 + souvenirs ~¥5,000. Sample regional ramen styles from across Japan at Ramen Stadium, and check the on-site schedule for the fountain show.',
          '夕食 約2,000円 + お土産 約5,000円。ラーメンスタジアムで各地のラーメンを食べ比べ。噴水ショーの時間は現地で確認しましょう。',
        ),
        route: L(
          '도보 (하카타역→캐널시티 하카타 10분)',
          'Walk (Hakata Station → Canal City Hakata, 10m)',
          '徒歩（博多駅→キャナルシティ博多 10分）',
        ),
      },
    ],
  },
  {
    theme: L('다자이후 · 텐진 · 후쿠오카 타워', 'Dazaifu · Tenjin · Fukuoka Tower', '太宰府・天神・福岡タワー'),
    stops: [
      {
        place: 'hakata',
        time: '08:50',
        title: L(
          '하카타 버스터미널에서 출발',
          'Depart from Hakata Bus Terminal',
          '博多バスターミナルから出発',
        ),
        transport: 'walk',
        category: 'move',
        cost: 0,
        currency: 'JPY',
        memo: L(
          '하카타역 바로 옆 버스터미널에서 다자이후행 직행버스를 타요. 전철이 편하면 텐진으로 이동해 니시테츠 텐진오무타선을 이용하세요.',
          'Catch the direct bus to Dazaifu from the bus terminal right beside Hakata Station. If you prefer trains, head to Tenjin and ride the Nishitetsu Tenjin Omuta Line.',
          '博多駅のすぐ隣のバスターミナルから太宰府行きの直行バスに乗ります。電車がよければ天神へ移動して西鉄天神大牟田線を利用しましょう。',
        ),
        route: L(
          '도보 (캐널시티 하카타→하카타역 10분)',
          'Walk (Canal City Hakata → Hakata Station, 10m)',
          '徒歩（キャナルシティ博多→博多駅 10分）',
        ),
      },
      {
        place: 'dazaifu',
        time: '09:40',
        title: L(
          '다자이후 텐만구 참배 · 우메가에모치',
          'Dazaifu Tenmangu Shrine & Umegae Mochi',
          '太宰府天満宮に参拝・梅ヶ枝餅',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 1300,
        currency: 'JPY',
        memo: L(
          '직행버스 약 700엔(JR 패스 사용 불가) + 간식 약 600엔. 오전 일찍 가면 한산해요. 독특한 목조 디자인의 스타벅스도 들러보세요.',
          'Direct bus ~¥700 (not covered by JR Pass) + snacks ~¥600. Going early avoids the crowds. Don\'t miss the famous Kengo Kuma-designed wooden Starbucks on the approach.',
          '直行バス 約700円（JRパス利用不可）+ おやつ 約600円。午前の早い時間は空いています。個性的な木組みデザインのスターバックスにも立ち寄ってみて。',
        ),
        route: L(
          '니시테츠 전철 / 직행버스 다비토 (하카타→다자이후 40분)',
          'Nishitetsu Train / Direct Bus Tabito (Hakata → Dazaifu, 40m)',
          '西鉄電車 / 直行バス「旅人」（博多→太宰府 40分）',
        ),
      },
      {
        place: 'tenjin',
        time: '13:00',
        title: L(
          '텐진 점심 · 지하상가 쇼핑',
          'Lunch & Underground Mall Shopping in Tenjin',
          '天神でランチ・地下街ショッピング',
        ),
        transport: 'train',
        category: 'shopping',
        cost: 10500,
        currency: 'JPY',
        memo: L(
          '전철 약 500엔 + 점심 약 1,500엔 + 쇼핑 예산. 드럭스토어와 백화점 면세를 받으려면 여권 실물이 필요해요. 면세 제도는 바뀔 수 있으니 매장에서 확인하세요.',
          'Train ~¥500 + lunch ~¥1,500 + shopping budget. Bring your physical passport for tax-free shopping at drugstores and department stores—confirm current tax-free rules in store.',
          '電車 約500円 + 昼食 約1,500円 + 買い物の予算。ドラッグストアや百貨店の免税にはパスポートの実物が必要です。免税制度は変わることがあるので店頭で確認を。',
        ),
        route: L(
          '니시테츠 다자이후선 · 텐진오무타선 (다자이후→니시테츠후쿠오카(텐진) 30분)',
          'Nishitetsu Dazaifu & Tenjin Omuta Lines (Dazaifu → Nishitetsu Fukuoka (Tenjin), 30m)',
          '西鉄太宰府線・天神大牟田線（太宰府→西鉄福岡（天神）30分）',
        ),
      },
      {
        place: 'fukuoka_tower',
        time: '17:30',
        title: L(
          '후쿠오카 타워 노을 · 모모치 해변',
          'Sunset at Fukuoka Tower & Momochi Beach',
          '福岡タワーの夕日・百道浜',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1300,
        currency: 'JPY',
        memo: L(
          '전망대 약 1,000엔 + 지하철 약 300엔. 일몰 30분 전에 올라가면 노을과 야경을 모두 볼 수 있어요. 해변 바람이 강하니 겉옷을 챙기세요.',
          'Observation deck ~¥1,000 + subway ~¥300. Head up 30 minutes before sunset to catch both the golden hour and city lights. Bring a jacket for the sea breeze.',
          '展望室 約1,000円 + 地下鉄 約300円。日没の30分前に上がれば夕日と夜景の両方が見られます。海辺は風が強いので上着を忘れずに。',
        ),
        route: L(
          '지하철 공항선 + 도보 (텐진→니시진→후쿠오카 타워 20분)',
          'Subway Kuko Line + Walk (Tenjin → Nishijin → Fukuoka Tower, 20m)',
          '地下鉄空港線 + 徒歩（天神→西新→福岡タワー 20分）',
        ),
      },
      {
        place: 'hakata',
        time: '20:00',
        title: L(
          '하카타 모츠나베 · 마지막 밤 저녁',
          'Hakata Motsunabe · Final Night Dinner',
          '博多もつ鍋・最後の夜のディナー',
        ),
        transport: 'train',
        category: 'food',
        cost: 3300,
        currency: 'JPY',
        memo: L(
          '저녁 약 3,000엔 + 지하철 약 300엔. 부추와 마늘을 듬뿍 넣은 곱창전골로 따뜻한 마무리! 마지막엔 짬뽕면을 추가하세요. 인기 가게는 예약을 추천해요.',
          'Dinner ~¥3,000 + subway ~¥300. Wrap up the trip with a hearty hot pot loaded with garlic and chives, and finish with champon noodles in the broth. Reservations recommended for popular spots.',
          '夕食 約3,000円 + 地下鉄 約300円。ニラとにんにくたっぷりのもつ鍋で温かく締めくくり！最後はちゃんぽん麺を追加して。人気店は予約がおすすめです。',
        ),
        route: L(
          '지하철 공항선 (니시진→하카타)',
          'Subway Kuko Line (Nishijin → Hakata)',
          '地下鉄空港線（西新→博多）',
        ),
      },
    ],
  },
  {
    theme: L('후쿠오카 → 인천 → 귀가', 'Fukuoka → Incheon → Home', '福岡 → 仁川 → 帰宅'),
    stops: [
      {
        place: 'fuk_airport',
        time: '10:00',
        title: L(
          '후쿠오카 공항 · 출국 수속과 면세점',
          'Fukuoka Airport · Departure & Duty-Free',
          '福岡空港・出国手続きと免税店',
        ),
        transport: 'train',
        category: 'move',
        cost: 3300,
        currency: 'JPY',
        memo: L(
          '지하철 약 300엔 + 선물 약 3,000엔. 지하철역은 국내선 쪽이라 국제선까지 무료 셔틀버스를 타야 하니 여유 있게 출발하세요. 명란 제품이나 100ml가 넘는 액체류는 위탁 수하물로 부치고, 남은 동전은 여기서 써요.',
          'Subway ~¥300 + souvenirs ~¥3,000. Leave extra time since the subway stops at the Domestic Terminal and requires a free shuttle to International. Pack mentaiko products and liquids over 100ml in checked luggage, and spend leftover coins here.',
          '地下鉄 約300円 + お土産 約3,000円。地下鉄の駅は国内線側で、国際線へは無料シャトルバスに乗るため余裕をもって出発を。明太子や100mlを超える液体は預け荷物に入れ、残った小銭はここで使い切りましょう。',
        ),
        route: L(
          '후쿠오카 지하철 공항선 (하카타→후쿠오카공항 5분)',
          'Fukuoka Subway Kuko Line (Hakata → Fukuoka Airport, 5m)',
          '福岡市地下鉄空港線（博多→福岡空港 5分）',
        ),
      },
      {
        place: 'icn',
        time: '14:00',
        title: L('인천국제공항 입국', 'Arrive at Incheon International Airport', '仁川国際空港に到着・入国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'KRW',
        memo: RETURN_FLIGHT_MEMO,
        route: L(
          '후쿠오카→인천 직항 (FUK→ICN 1시간 25분)',
          'Direct flight Fukuoka → Incheon (FUK→ICN, 1h 25m)',
          '福岡→仁川 直行便（FUK→ICN 1時間25分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE788',
          departureCode: 'FUK',
          arrivalCode: 'ICN',
          departureTime: '12:35',
        },
      },
      returnHome(
        '16:00',
        L(
          '6박 7일 수고했어요! 빨래를 돌리고, 사진을 백업하며 추억을 정리해요.',
          'Welcome home after 7 great days! Toss in the laundry, back up your photos, and relive the memories.',
          '6泊7日お疲れさまでした！洗濯をして、写真をバックアップしながら思い出を整理しましょう。',
        ),
      ),
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Tokyo, 5 days                                                               */
/* -------------------------------------------------------------------------- */

const TOKYO_DAYS: TemplateDay[] = [
  {
    theme: L('서울 → 나리타 → 신주쿠', 'Seoul → Narita → Shinjuku', 'ソウル → 成田 → 新宿'),
    stops: [
      { ...LEAVE_HOME, time: '06:00' },
      { ...GO_TO_INCHEON, time: '07:50' },
      {
        place: 'nrt',
        time: '12:35',
        title: L(
          '나리타공항 도착 · 입국 심사',
          'Arrive at Narita Airport & Immigration',
          '成田空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 400000,
        currency: 'KRW',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 공항에서 스이카나 파스모를 준비해 두면 전철과 편의점에서 모두 쓸 수 있어요.',
          'Estimated round-trip airfare. Pick up a Suica or PASMO card at the airport—it works on trains and at convenience stores.',
          '往復航空券の目安です。空港でSuicaかPASMOを用意しておくと、電車でもコンビニでも使えて便利です。',
        ),
        route: L(
          '인천→나리타 직항 (ICN→NRT 2시간 25분)',
          'Direct flight Incheon → Narita (ICN→NRT, 2h 25m)',
          '仁川→成田 直行便（ICN→NRT 2時間25分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE703',
          departureCode: 'ICN',
          arrivalCode: 'NRT',
          departureTime: '10:10',
          terminal: 'T2',
        },
      },
      {
        place: 'shinjuku',
        time: '15:30',
        title: L('신주쿠 호텔 체크인', 'Shinjuku Hotel Check-in', '新宿のホテルにチェックイン'),
        transport: 'train',
        category: 'hotel',
        cost: 59300,
        currency: 'JPY',
        memo: L(
          '호텔 4박 약 56,000엔 + 나리타 익스프레스 약 3,300엔. 가와구치코행 고속버스가 출발하는 버스타 신주쿠와 가까운 숙소가 편해요.',
          'Hotel 4 nights ~¥56,000 + Narita Express ~¥3,300. Staying near Busta Shinjuku makes catching the highway bus to Lake Kawaguchiko easy.',
          'ホテル4泊 約56,000円 + 成田エクスプレス 約3,300円。河口湖行きの高速バスが出るバスタ新宿に近い宿が便利です。',
        ),
        route: L(
          'JR 나리타 익스프레스 (나리타공항→신주쿠 1시간 25분)',
          'JR Narita Express (Narita Airport → Shinjuku, 1h 25m)',
          'JR成田エクスプレス（成田空港→新宿 1時間25分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 4 },
      },
      {
        place: 'shinjuku',
        time: '18:30',
        title: L(
          '오모이데요코초 꼬치구이 · 도청 전망대',
          'Omoide Yokocho Yakitori & Metro Govt Observatory',
          '思い出横丁の焼き鳥・都庁展望室',
        ),
        transport: 'walk',
        category: 'food',
        cost: 3500,
        currency: 'JPY',
        memo: L(
          '도쿄도청 전망대는 무료예요. 입장 마감 시간을 확인하고 먼저 야경을 본 뒤, 좁은 골목의 꼬치구이 가게로 가요.',
          'The Tokyo Metropolitan Government Building observatory is free. Check the last entry time to catch the skyline first, then head to the narrow yakitori alleys.',
          '東京都庁の展望室は無料。最終入室時間を確認して先に夜景を眺め、そのあと路地の焼き鳥店へ。',
        ),
        route: L(
          '도보 (신주쿠역 서쪽 출구 주변)',
          'Walk (around Shinjuku Station West Exit)',
          '徒歩（新宿駅西口周辺）',
        ),
      },
    ],
  },
  {
    theme: L(
      '아사쿠사 · 스카이트리 · 도쿄타워',
      'Asakusa · Skytree · Tokyo Tower',
      '浅草・スカイツリー・東京タワー',
    ),
    stops: [
      {
        place: 'asakusa',
        time: '09:30',
        title: L(
          '센소지 참배 · 나카미세 거리 간식',
          'Senso-ji Temple & Nakamise Street Snacks',
          '浅草寺に参拝・仲見世通りで食べ歩き',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1500,
        currency: 'JPY',
        memo: L(
          '오전에 가면 가미나리몬 앞에서 여유롭게 사진을 찍을 수 있어요. 닌교야키와 멜론빵이 인기 간식이에요.',
          'Going in the morning lets you snap photos at Kaminarimon Gate with fewer crowds. Ningyo-yaki cakes and warm melonpan are popular treats.',
          '午前中なら雷門の前でゆっくり写真が撮れます。人形焼とメロンパンが人気のおやつです。',
        ),
        route: L(
          'JR 주오선 + 도쿄메트로 긴자선 (신주쿠→간다→아사쿠사 35분)',
          'JR Chuo Line + Tokyo Metro Ginza Line (Shinjuku → Kanda → Asakusa, 35m)',
          'JR中央線 + 東京メトロ銀座線（新宿→神田→浅草 35分）',
        ),
      },
      {
        place: 'skytree',
        time: '12:00',
        title: L(
          '도쿄 스카이트리 전망대 · 소라마치 점심',
          'Tokyo Skytree Observatory & Solamachi Lunch',
          '東京スカイツリー展望台・ソラマチでランチ',
        ),
        transport: 'walk',
        category: 'sightseeing',
        cost: 5000,
        currency: 'JPY',
        memo: L(
          '전망대 약 3,000엔 + 점심 약 2,000엔. 온라인으로 미리 사면 줄을 덜 서요. 맑은 날에는 후지산도 보여요.',
          'Observatory ~¥3,000 + lunch ~¥2,000. Booking tickets online saves time in line. On clear days, you can spot Mt. Fuji in the distance.',
          '展望台 約3,000円 + 昼食 約2,000円。オンラインの前売りなら待ち時間が短くなります。晴れた日は富士山も見えます。',
        ),
        route: L(
          '도보 (스미다강 산책로: 아사쿠사→스카이트리 20분)',
          'Walk (Sumida River Promenade: Asakusa → Skytree, 20m)',
          '徒歩（隅田川沿い：浅草→スカイツリー 20分）',
        ),
      },
      {
        place: 'tokyo_tower',
        time: '17:00',
        title: L(
          '도쿄타워 노을 · 시바공원 산책',
          'Tokyo Tower at Sunset & Shiba Park Stroll',
          '東京タワーの夕暮れ・芝公園さんぽ',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1900,
        currency: 'JPY',
        memo: L(
          '메인 데크 약 1,500엔 + 지하철 약 400엔. 조조지 절 너머로 보이는 타워가 사진 명소예요.',
          'Main Deck ~¥1,500 + subway ~¥400. The view of the tower rising behind Zojo-ji Temple is a classic photo spot.',
          'メインデッキ 約1,500円 + 地下鉄 約400円。増上寺越しに見えるタワーが撮影スポットです。',
        ),
        route: L(
          '도에이 아사쿠사선 (오시아게→다이몬 20분) + 도보',
          'Toei Asakusa Line (Oshiage → Daimon, 20m) + Walk',
          '都営浅草線（押上→大門 20分）+ 徒歩',
        ),
      },
      {
        place: 'shinjuku',
        time: '20:00',
        title: L(
          '신주쿠로 돌아와 돈카츠 저녁',
          'Return to Shinjuku for Tonkatsu Dinner',
          '新宿に戻ってとんかつディナー',
        ),
        transport: 'train',
        category: 'food',
        cost: 2800,
        currency: 'JPY',
        memo: L(
          '저녁 약 2,500엔 + 지하철 약 300엔. 내일은 가마쿠라 당일치기라 일찍 쉬어요.',
          'Dinner ~¥2,500 + subway ~¥300. Turn in early tonight for tomorrow\'s day trip to Kamakura.',
          '夕食 約2,500円 + 地下鉄 約300円。明日は鎌倉へ日帰りなので早めに休みましょう。',
        ),
        route: L(
          '도에이 오에도선 (아카바네바시→신주쿠 15분)',
          'Toei Oedo Line (Akabanebashi → Shinjuku, 15m)',
          '都営大江戸線（赤羽橋→新宿 15分）',
        ),
      },
    ],
  },
  {
    theme: L('가마쿠라 · 에노시마 · 시부야', 'Kamakura · Enoshima · Shibuya', '鎌倉・江の島・渋谷'),
    stops: [
      {
        place: 'kamakura',
        time: '10:00',
        title: L('가마쿠라 대불 · 하세데라', 'Great Buddha of Kamakura & Hasedera', '鎌倉大仏・長谷寺'),
        transport: 'train',
        category: 'sightseeing',
        cost: 1700,
        currency: 'JPY',
        memo: L(
          '전철 약 1,000엔 + 입장료 합계 약 700엔. 가마쿠라역에서 에노덴으로 갈아타 하세역에서 내려요.',
          'Train ~¥1,000 + combined admission ~¥700. Transfer to the Enoden at Kamakura Station and get off at Hase Station.',
          '電車 約1,000円 + 拝観料の合計 約700円。鎌倉駅で江ノ電に乗り換え、長谷駅で降ります。',
        ),
        route: L(
          'JR 쇼난신주쿠라인 + 에노덴 (신주쿠→가마쿠라→하세 1시간 15분)',
          'JR Shonan-Shinjuku Line + Enoden (Shinjuku → Kamakura → Hase, 1h 15m)',
          'JR湘南新宿ライン + 江ノ電（新宿→鎌倉→長谷 1時間15分）',
        ),
      },
      {
        place: 'kamakura',
        time: '13:00',
        title: L(
          '에노덴 타고 시라스동 점심 · 에노시마',
          'Enoden Ride, Shirasu-don Lunch & Enoshima',
          '江ノ電でしらす丼ランチ・江の島',
        ),
        transport: 'train',
        category: 'food',
        cost: 2800,
        currency: 'JPY',
        memo: L(
          '점심 약 2,000엔 + 에노덴 약 800엔. 가마쿠라코코마에역 건널목은 슬램덩크 배경으로 유명해요. 차도로 내려가지 말고 안전하게 촬영하세요.',
          'Lunch ~¥2,000 + Enoden ~¥800. The railroad crossing at Kamakurakokomae Station is famous from Slam Dunk—stay on the sidewalk and shoot safely.',
          '昼食 約2,000円 + 江ノ電 約800円。鎌倉高校前駅の踏切は『スラムダンク』の舞台として有名です。車道に出ず、安全に撮影しましょう。',
        ),
        route: L(
          '에노시마 전철 (하세→에노시마 20분)',
          'Enoshima Electric Railway (Hase → Enoshima, 20m)',
          '江ノ島電鉄（長谷→江ノ島 20分）',
        ),
      },
      {
        place: 'shibuya',
        time: '17:30',
        title: L(
          '시부야 스크램블 · 시부야 스카이 야경',
          'Shibuya Scramble & SHIBUYA SKY Night View',
          '渋谷スクランブル交差点・SHIBUYA SKYの夜景',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 4000,
        currency: 'JPY',
        memo: L(
          '전망대 약 3,000엔 + 전철 약 1,000엔. 노을 시간대 표는 일찍 매진되니 예매가 열리는 날 바로 예약하세요.',
          'Observatory ~¥3,000 + train ~¥1,000. Sunset time slots sell out fast—book as soon as tickets open.',
          '展望台 約3,000円 + 電車 約1,000円。夕暮れの時間帯はすぐ売り切れるので、発売日に予約しましょう。',
        ),
        route: L(
          '에노덴 + JR (에노시마→후지사와→시부야 1시간 10분)',
          'Enoden + JR (Enoshima → Fujisawa → Shibuya, 1h 10m)',
          '江ノ電 + JR（江ノ島→藤沢→渋谷 1時間10分）',
        ),
      },
      {
        place: 'shinjuku',
        time: '20:30',
        title: L(
          '신주쿠 호텔 복귀 · 야식 라멘',
          'Back to Shinjuku Hotel & Late-Night Ramen',
          '新宿のホテルへ・夜食のラーメン',
        ),
        transport: 'train',
        category: 'food',
        cost: 1400,
        currency: 'JPY',
        memo: L(
          '라멘 약 1,200엔 + 전철 약 200엔. 내일 아침 고속버스 시간을 다시 확인해 두세요.',
          'Ramen ~¥1,200 + train ~¥200. Double-check tomorrow morning\'s highway bus departure time.',
          'ラーメン 約1,200円 + 電車 約200円。明日の朝の高速バスの時間をもう一度確認しておきましょう。',
        ),
        route: L(
          'JR 야마노테선 (시부야→신주쿠 7분)',
          'JR Yamanote Line (Shibuya → Shinjuku, 7m)',
          'JR山手線（渋谷→新宿 7分）',
        ),
      },
    ],
  },
  {
    theme: L('후지산 가와구치코 · 하코네', 'Mt. Fuji Kawaguchiko & Hakone', '富士山 河口湖・箱根'),
    stops: [
      {
        place: 'hakone_fuji',
        time: '10:00',
        title: L(
          '가와구치코에서 후지산 감상',
          'Mt. Fuji Views at Lake Kawaguchiko',
          '河口湖で富士山を満喫',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 6500,
        currency: 'JPY',
        memo: L(
          '고속버스 왕복 약 4,500엔 + 로프웨이와 주유버스 약 2,000엔. 후지산은 오전에 구름이 적은 편이에요. 온천이 우선이면 오다큐 로망스카로 하코네에 가는 코스로 바꿔도 좋아요.',
          'Round-trip highway bus ~¥4,500 + ropeway & sightseeing bus ~¥2,000. Mt. Fuji is usually clearest in the morning. If hot springs are a priority, you can swap this for Hakone via the Odakyu Romancecar.',
          '高速バス往復 約4,500円 + ロープウェイと周遊バス 約2,000円。富士山は午前中のほうが雲が少なめ。温泉を優先するなら、小田急ロマンスカーで箱根へ行くコースに変えるのもおすすめです。',
        ),
        route: L(
          '고속버스 주오 자동차도 (버스타 신주쿠→가와구치코역 1시간 45분)',
          'Highway Bus · Chuo Expy (Busta Shinjuku → Kawaguchiko Station, 1h 45m)',
          '高速バス・中央自動車道（バスタ新宿→河口湖駅 1時間45分）',
        ),
      },
      {
        place: 'hakone_fuji',
        time: '12:30',
        title: L(
          '야마나시 명물 호토 점심 · 호숫가 산책',
          'Yamanashi Hoto Noodles & Lakeside Walk',
          '山梨名物ほうとうランチ・湖畔さんぽ',
        ),
        transport: 'walk',
        category: 'food',
        cost: 2000,
        currency: 'JPY',
        memo: L(
          '단호박을 넣은 넓적한 면 전골이에요. 오이시 공원에서는 호수 너머로 후지산이 정면에 보여요.',
          'A hearty flat-noodle stew simmered with kabocha squash. Oishi Park offers a head-on view of Mt. Fuji across the lake.',
          'かぼちゃ入りの平打ち麺の鍋料理です。大石公園からは湖越しに富士山が正面に見えます。',
        ),
        route: L(
          '도보 · 가와구치코 주유버스',
          'Walk & Kawaguchiko Sightseeing Bus',
          '徒歩・河口湖周遊バス',
        ),
      },
      {
        place: 'shinjuku',
        time: '18:30',
        title: L(
          '신주쿠 복귀 · 마지막 밤 쇼핑',
          'Back to Shinjuku · Final Night Shopping',
          '新宿に戻って最後の夜のショッピング',
        ),
        transport: 'bus',
        category: 'shopping',
        cost: 12000,
        currency: 'JPY',
        memo: L(
          '저녁 약 3,000엔 + 쇼핑 예산. 오후 상행 고속도로는 막히기 쉬우니 저녁 예약은 여유 있게 잡으세요.',
          'Dinner ~¥3,000 + shopping budget. Afternoon traffic back into Tokyo can be heavy, so leave buffer time for dinner reservations.',
          '夕食 約3,000円 + 買い物の予算。午後の上り高速道路は渋滞しやすいので、夕食の予約は余裕をもって。',
        ),
        route: L(
          '고속버스 주오 자동차도 (가와구치코역→버스타 신주쿠 1시간 45분)',
          'Highway Bus · Chuo Expy (Kawaguchiko Station → Busta Shinjuku, 1h 45m)',
          '高速バス・中央自動車道（河口湖駅→バスタ新宿 1時間45分）',
        ),
      },
    ],
  },
  {
    theme: L('나리타 → 인천 → 귀가', 'Narita → Incheon → Home', '成田 → 仁川 → 帰宅'),
    stops: [
      {
        place: 'nrt',
        time: '10:40',
        title: L(
          '나리타공항 · 출국 수속과 면세점',
          'Narita Airport · Departure & Duty-Free',
          '成田空港・出国手続きと免税店',
        ),
        transport: 'train',
        category: 'move',
        cost: 6300,
        currency: 'JPY',
        memo: L(
          '나리타 익스프레스 약 3,300엔 + 선물 약 3,000엔. 항공사마다 터미널이 다르니 내리는 역을 미리 확인하세요.',
          'Narita Express ~¥3,300 + souvenirs ~¥3,000. Terminals vary by airline, so verify which airport station stop you need.',
          '成田エクスプレス 約3,300円 + お土産 約3,000円。航空会社ごとにターミナルが違うので、降りる駅を事前に確認しましょう。',
        ),
        route: L(
          'JR 나리타 익스프레스 (신주쿠→나리타공항 1시간 25분)',
          'JR Narita Express (Shinjuku → Narita Airport, 1h 25m)',
          'JR成田エクスプレス（新宿→成田空港 1時間25分）',
        ),
      },
      {
        place: 'icn',
        time: '16:10',
        title: L('인천국제공항 입국', 'Arrive at Incheon International Airport', '仁川国際空港に到着・入国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'KRW',
        memo: RETURN_FLIGHT_MEMO,
        route: L(
          '나리타→인천 직항 (NRT→ICN 2시간 40분)',
          'Direct flight Narita → Incheon (NRT→ICN, 2h 40m)',
          '成田→仁川 直行便（NRT→ICN 2時間40分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE704',
          departureCode: 'NRT',
          arrivalCode: 'ICN',
          departureTime: '13:30',
          terminal: 'T1',
        },
      },
      returnHome(
        '18:10',
        L(
          '4박 5일 수고했어요! 남은 스이카 잔액은 다음 여행에서 쓸 수 있어요.',
          'Welcome home after 5 great days! Any leftover Suica balance stays valid for your next Japan trip.',
          '4泊5日お疲れさまでした！Suicaの残額は次の旅行でも使えます。',
        ),
      ),
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Osaka, 4 days                                                               */
/* -------------------------------------------------------------------------- */

const OSAKA_DAYS: TemplateDay[] = [
  {
    theme: L('서울 → 간사이 → 난바', 'Seoul → Kansai → Namba', 'ソウル → 関西 → なんば'),
    stops: [
      { ...LEAVE_HOME, time: '06:00' },
      { ...GO_TO_INCHEON, time: '08:00' },
      {
        place: 'kix',
        time: '12:20',
        title: L(
          '간사이공항 도착 · 입국 심사',
          'Arrive at Kansai Airport & Immigration',
          '関西空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 330000,
        currency: 'KRW',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 김포에서도 간사이행이 있으니 집에서 가까운 공항과 비교해 보세요.',
          'Estimated round-trip airfare. Flights to Kansai also depart from Gimpo, so compare with whichever airport is closer.',
          '往復航空券の目安です。金浦からも関西行きがあるので、家から近い空港と比べてみましょう。',
        ),
        route: L(
          '인천→간사이 직항 (ICN→KIX 1시간 50분)',
          'Direct flight Incheon → Kansai (ICN→KIX, 1h 50m)',
          '仁川→関西 直行便（ICN→KIX 1時間50分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE723',
          departureCode: 'ICN',
          arrivalCode: 'KIX',
          departureTime: '10:30',
          terminal: 'T2',
        },
      },
      {
        place: 'osaka_namba',
        time: '14:40',
        title: L('난바 호텔 체크인', 'Namba Hotel Check-in', 'なんばのホテルにチェックイン'),
        transport: 'train',
        category: 'hotel',
        cost: 37500,
        currency: 'JPY',
        memo: L(
          '호텔 3박 약 36,000엔 + 라피트 약 1,500엔. 체크인 전이면 짐만 맡기고 바로 나가요. 간사이공항과 나라로 가는 전철이 모두 난바에서 출발해요.',
          'Hotel 3 nights ~¥36,000 + Rapi:t express ~¥1,500. Drop your bags early if before check-in. Both the Kansai Airport and Nara trains depart directly from Namba.',
          'ホテル3泊 約36,000円 + ラピート 約1,500円。チェックイン前なら荷物だけ預けて出かけましょう。関西空港行きも奈良行きも、なんばから電車が出ています。',
        ),
        route: L(
          '난카이 특급 라피트 (간사이공항→난바 40분)',
          'Nankai Limited Express Rapi:t (Kansai Airport → Namba, 40m)',
          '南海特急ラピート（関西空港→なんば 40分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '10:00', nights: 3 },
      },
      {
        place: 'osaka_namba',
        time: '18:00',
        title: L(
          '도톤보리 타코야키 · 오코노미야키',
          'Dotonbori Takoyaki & Okonomiyaki',
          '道頓堀でたこ焼き・お好み焼き',
        ),
        transport: 'walk',
        category: 'food',
        cost: 3500,
        currency: 'JPY',
        memo: L(
          '글리코 간판 앞에서 인증샷을 찍고, 호젠지요코초 골목까지 걸어 보세요. 인기 가게는 대기 줄이 길어요.',
          'Snap a photo by the Glico sign and wander down atmospheric Hozenji Yokocho alley. Popular eateries often have long lines.',
          'グリコの看板の前で記念撮影をして、法善寺横丁まで歩いてみましょう。人気店は行列ができます。',
        ),
        route: L(
          '도보 (난바역→도톤보리 7분)',
          'Walk (Namba Station → Dotonbori, 7m)',
          '徒歩（なんば駅→道頓堀 7分）',
        ),
      },
    ],
  },
  {
    theme: L(
      '교토 기요미즈데라 · 후시미 이나리 · 아라시야마',
      'Kyoto Kiyomizu-dera · Fushimi Inari · Arashiyama',
      '京都 清水寺・伏見稲荷・嵐山',
    ),
    stops: [
      {
        place: 'kiyomizudera',
        time: '09:00',
        title: L(
          '기요미즈데라 · 산넨자카 산책',
          'Kiyomizu-dera Temple & Sannenzaka Stroll',
          '清水寺・三年坂さんぽ',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1200,
        currency: 'JPY',
        memo: L(
          '입장료 약 500엔 + 교통비 약 700엔. 단체 관광객이 몰리기 전인 오전 일찍 가는 것이 좋아요.',
          'Admission ~¥500 + transit ~¥700. Visit early in the morning before tour groups fill the slopes.',
          '拝観料 約500円 + 交通費 約700円。団体客で混み合う前の早い時間がおすすめです。',
        ),
        route: L(
          '게이한 본선 (요도야바시→기요미즈고조 50분) + 도보',
          'Keihan Main Line (Yodoyabashi → Kiyomizu-Gojo, 50m) + Walk',
          '京阪本線（淀屋橋→清水五条 50分）+ 徒歩',
        ),
      },
      {
        place: 'fushimi_inari',
        time: '11:40',
        title: L(
          '후시미 이나리 센본도리이',
          'Fushimi Inari Taisha Thousand Torii Gates',
          '伏見稲荷大社の千本鳥居',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1800,
        currency: 'JPY',
        memo: L(
          '입장은 무료, 점심 약 1,500엔 + 전철 약 300엔. 위로 올라갈수록 한적하니 요쓰쓰지 전망대까지 가 보세요.',
          'Free entry; lunch ~¥1,500 + train ~¥300. Crowds thin out as you climb—hike up to the Yotsutsuji viewpoint for sweeping city views.',
          '参拝は無料、昼食 約1,500円 + 電車 約300円。上へ行くほど空いているので、四ツ辻の展望スポットまで登ってみましょう。',
        ),
        route: L(
          '게이한 본선 (기요미즈고조→후시미이나리 8분)',
          'Keihan Main Line (Kiyomizu-Gojo → Fushimi-Inari, 8m)',
          '京阪本線（清水五条→伏見稲荷 8分）',
        ),
      },
      {
        place: 'arashiyama',
        time: '15:00',
        title: L(
          '아라시야마 대나무숲 · 도게쓰교',
          'Arashiyama Bamboo Grove & Togetsukyo Bridge',
          '嵐山 竹林の小径・渡月橋',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1300,
        currency: 'JPY',
        memo: L(
          '덴류지 정원 약 500엔 + 전철 약 400엔 + 간식. 대나무숲은 늦은 오후로 갈수록 한산해져요.',
          'Tenryu-ji garden ~¥500 + train ~¥400 + snacks. The bamboo grove gets quieter toward late afternoon.',
          '天龍寺庭園 約500円 + 電車 約400円 + おやつ。竹林は夕方に近づくほど空いてきます。',
        ),
        route: L(
          'JR 나라선 + 사가노선 (이나리→교토→사가아라시야마 40분)',
          'JR Nara Line + Sagano Line (Inari → Kyoto → Saga-Arashiyama, 40m)',
          'JR奈良線 + 嵯峨野線（稲荷→京都→嵯峨嵐山 40分）',
        ),
      },
      {
        place: 'kyoto_station',
        time: '18:00',
        title: L(
          '교토역 저녁 · 스카이가든',
          'Kyoto Station Dinner & Sky Garden',
          '京都駅でディナー・大空広場',
        ),
        transport: 'train',
        category: 'food',
        cost: 2800,
        currency: 'JPY',
        memo: L(
          '저녁 약 2,500엔 + 전철 약 300엔. 역 건물 옥상의 스카이가든은 무료이고 교토타워 야경이 보여요.',
          'Dinner ~¥2,500 + train ~¥300. The rooftop Sky Garden is free and overlooks illuminated Kyoto Tower.',
          '夕食 約2,500円 + 電車 約300円。駅ビル屋上の大空広場は無料で、京都タワーの夜景が見えます。',
        ),
        route: L(
          'JR 사가노선 (사가아라시야마→교토 17분)',
          'JR Sagano Line (Saga-Arashiyama → Kyoto, 17m)',
          'JR嵯峨野線（嵯峨嵐山→京都 17分）',
        ),
      },
      {
        place: 'osaka_namba',
        time: '20:40',
        title: L('난바 호텔 복귀', 'Return to Namba Hotel', 'なんばのホテルへ戻る'),
        transport: 'train',
        category: 'move',
        cost: 900,
        currency: 'JPY',
        memo: L(
          '신쾌속은 추가 요금 없이 탈 수 있어요. 오사카역에서 지하철 미도스지선으로 갈아타요.',
          'The Special Rapid train requires no express surcharge. Transfer to the Midosuji Subway Line at Osaka Station.',
          '新快速は追加料金なしで乗れます。大阪駅で地下鉄御堂筋線に乗り換えましょう。',
        ),
        route: L(
          'JR 교토선 신쾌속 + 미도스지선 (교토→오사카→난바 50분)',
          'JR Kyoto Line Special Rapid + Midosuji Line (Kyoto → Osaka → Namba, 50m)',
          'JR京都線新快速 + 御堂筋線（京都→大阪→なんば 50分）',
        ),
      },
    ],
  },
  {
    theme: L('나라 사슴공원 · 오사카성', 'Nara Deer Park & Osaka Castle', '奈良公園・大阪城'),
    stops: [
      {
        place: 'nara_park',
        time: '10:00',
        title: L(
          '나라 공원 사슴 · 도다이지 대불',
          'Nara Park Deer & Todai-ji Great Buddha',
          '奈良公園の鹿・東大寺の大仏',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1700,
        currency: 'JPY',
        memo: L(
          '전철 약 700엔 + 대불전 약 800엔 + 사슴 센베이 약 200엔. 사슴이 종이나 봉지를 물 수 있으니 가방을 잘 닫아 두세요.',
          'Train ~¥700 + Great Buddha Hall ~¥800 + deer crackers ~¥200. Keep bags zipped—the deer love to nibble on paper and plastic.',
          '電車 約700円 + 大仏殿 約800円 + 鹿せんべい 約200円。鹿が紙や袋をくわえることがあるので、かばんはしっかり閉めておきましょう。',
        ),
        route: L(
          '긴테쓰 나라선 (오사카난바→긴테쓰나라 40분)',
          'Kintetsu Nara Line (Osaka-Namba → Kintetsu-Nara, 40m)',
          '近鉄奈良線（大阪難波→近鉄奈良 40分）',
        ),
      },
      {
        place: 'nara_park',
        time: '12:40',
        title: L(
          '나라마치 점심 · 가키노하즈시',
          'Lunch in Naramachi · Kakinoha-zushi',
          '奈良町でランチ・柿の葉寿司',
        ),
        transport: 'walk',
        category: 'food',
        cost: 1800,
        currency: 'JPY',
        memo: L(
          '감잎으로 감싼 초밥이 나라 명물이에요. 옛 상가 골목 나라마치의 카페도 들러 보세요.',
          'Persimmon-leaf-wrapped sushi is a Nara classic. Stop by a machiya townhouse cafe along the historic Naramachi lanes.',
          '柿の葉で包んだお寿司が奈良の名物。古い町家が残る奈良町のカフェにも寄ってみましょう。',
        ),
        route: L(
          '도보 (나라 공원→나라마치 15분)',
          'Walk (Nara Park → Naramachi, 15m)',
          '徒歩（奈良公園→奈良町 15分）',
        ),
      },
      {
        place: 'osaka_castle',
        time: '15:20',
        title: L(
          '오사카성 천수각 관람',
          'Explore Osaka Castle Main Keep',
          '大阪城の天守閣を見学',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 1900,
        currency: 'JPY',
        memo: L(
          '입장료 약 1,200엔 + 전철 약 700엔. 천수각은 저녁 전에 입장이 끝나니 16시까지는 도착하세요.',
          'Admission ~¥1,200 + train ~¥700. Last entry to the main keep closes before evening, so arrive by 16:00.',
          '入館料 約1,200円 + 電車 約700円。天守閣は夕方前に入館が締め切られるので、16時までに到着しましょう。',
        ),
        route: L(
          '긴테쓰 나라선 + JR 오사카 순환선 (긴테쓰나라→쓰루하시→오사카조코엔 45분)',
          'Kintetsu Nara Line + JR Osaka Loop Line (Kintetsu-Nara → Tsuruhashi → Osakajokoen, 45m)',
          '近鉄奈良線 + JR大阪環状線（近鉄奈良→鶴橋→大阪城公園 45分）',
        ),
      },
      {
        place: 'osaka_namba',
        time: '18:30',
        title: L(
          '신사이바시 쇼핑 · 구시카츠 저녁',
          'Shinsaibashi Shopping & Kushikatsu Dinner',
          '心斎橋ショッピング・串カツディナー',
        ),
        transport: 'train',
        category: 'shopping',
        cost: 13300,
        currency: 'JPY',
        memo: L(
          '쇼핑 약 10,000엔 + 저녁 약 3,000엔 + 지하철 약 300엔. 구시카츠 소스는 한 번만 찍는 것이 매너예요.',
          'Shopping ~¥10,000 + dinner ~¥3,000 + subway ~¥300. Remember Osaka\'s golden kushikatsu rule: no double-dipping in the shared sauce!',
          '買い物 約10,000円 + 夕食 約3,000円 + 地下鉄 約300円。串カツのソースは二度漬け禁止がマナーです。',
        ),
        route: L(
          '지하철 주오선 + 미도스지선 (다니마치욘초메→난바 15분)',
          'Chuo Line + Midosuji Line (Tanimachi 4-chome → Namba, 15m)',
          '地下鉄中央線 + 御堂筋線（谷町四丁目→なんば 15分）',
        ),
      },
    ],
  },
  {
    theme: L('간사이 → 인천 → 귀가', 'Kansai → Incheon → Home', '関西 → 仁川 → 帰宅'),
    stops: [
      {
        place: 'kix',
        time: '10:20',
        title: L(
          '간사이공항 · 출국 수속과 면세점',
          'Kansai Airport · Departure & Duty-Free',
          '関西空港・出国手続きと免税店',
        ),
        transport: 'train',
        category: 'move',
        cost: 4500,
        currency: 'JPY',
        memo: L(
          '라피트 약 1,500엔 + 선물 약 3,000엔. 바람이 강한 날은 연결 다리가 통제될 수 있으니 운행 정보를 확인하세요.',
          'Rapi:t ~¥1,500 + souvenirs ~¥3,000. On windy days, the airport access bridge can face restrictions—check rail status before departing.',
          'ラピート 約1,500円 + お土産 約3,000円。風の強い日は連絡橋が規制されることがあるので、運行情報を確認しましょう。',
        ),
        route: L(
          '난카이 특급 라피트 (난바→간사이공항 40분)',
          'Nankai Limited Express Rapi:t (Namba → Kansai Airport, 40m)',
          '南海特急ラピート（なんば→関西空港 40分）',
        ),
      },
      {
        place: 'icn',
        time: '14:55',
        title: L('인천국제공항 입국', 'Arrive at Incheon International Airport', '仁川国際空港に到着・入国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'KRW',
        memo: RETURN_FLIGHT_MEMO,
        route: L(
          '간사이→인천 직항 (KIX→ICN 1시간 55분)',
          'Direct flight Kansai → Incheon (KIX→ICN, 1h 55m)',
          '関西→仁川 直行便（KIX→ICN 1時間55分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE724',
          departureCode: 'KIX',
          arrivalCode: 'ICN',
          departureTime: '13:00',
          terminal: 'T1',
        },
      },
      returnHome(
        '17:00',
        L(
          '3박 4일 수고했어요! 사진을 정리하고 다음 간사이 여행 후보도 적어 두세요.',
          'Welcome home after 4 great days! Sort through your photos and jot down spots for your next Kansai visit.',
          '3泊4日お疲れさまでした！写真を整理して、次の関西旅行の候補もメモしておきましょう。',
        ),
      ),
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Hokkaido, 5 days                                                            */
/* -------------------------------------------------------------------------- */

const HOKKAIDO_DAYS: TemplateDay[] = [
  {
    theme: L('서울 → 신치토세 → 삿포로', 'Seoul → New Chitose → Sapporo', 'ソウル → 新千歳 → 札幌'),
    stops: [
      { ...LEAVE_HOME, time: '06:00' },
      { ...GO_TO_INCHEON, time: '07:50' },
      {
        place: 'cts',
        time: '12:50',
        title: L(
          '신치토세공항 도착 · 입국 심사',
          'Arrive at New Chitose Airport & Immigration',
          '新千歳空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 480000,
        currency: 'KRW',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 여름 라벤더철과 겨울 눈축제 기간은 요금이 크게 오르니 일찍 예약하세요.',
          'Estimated round-trip airfare. Fares jump sharply during summer lavender season and the winter Snow Festival, so book early.',
          '往復航空券の目安です。夏のラベンダーシーズンと冬の雪まつりの時期は料金が大きく上がるので、早めの予約を。',
        ),
        route: L(
          '인천→신치토세 직항 (ICN→CTS 2시간 45분)',
          'Direct flight Incheon → New Chitose (ICN→CTS, 2h 45m)',
          '仁川→新千歳 直行便（ICN→CTS 2時間45分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE765',
          departureCode: 'ICN',
          arrivalCode: 'CTS',
          departureTime: '10:05',
          terminal: 'T2',
        },
      },
      {
        place: 'sapporo_station',
        time: '15:00',
        title: L(
          '삿포로역 호텔 체크인',
          'Sapporo Station Hotel Check-in',
          '札幌駅近くのホテルにチェックイン',
        ),
        transport: 'train',
        category: 'hotel',
        cost: 40200,
        currency: 'JPY',
        memo: L(
          '호텔 3박 약 39,000엔 + 쾌속 에어포트 약 1,200엔. 오타루와 비에이로 떠나기 편한 삿포로역 주변을 추천해요.',
          'Hotel 3 nights ~¥39,000 + Rapid Airport train ~¥1,200. Staying around Sapporo Station makes day trips to Otaru and Biei effortless.',
          'ホテル3泊 約39,000円 + 快速エアポート 約1,200円。小樽や美瑛へ出かけやすい札幌駅周辺がおすすめです。',
        ),
        route: L(
          'JR 쾌속 에어포트 (신치토세공항→삿포로 40분)',
          'JR Rapid Airport (New Chitose Airport → Sapporo, 40m)',
          'JR快速エアポート（新千歳空港→札幌 40分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 3 },
      },
      {
        place: 'sapporo_station',
        time: '18:30',
        title: L(
          '스스키노 라멘 요코초에서 미소라멘',
          'Miso Ramen at Susukino Ramen Alley',
          'すすきの・ラーメン横丁で味噌ラーメン',
        ),
        transport: 'walk',
        category: 'food',
        cost: 1500,
        currency: 'JPY',
        memo: L(
          '버터와 옥수수를 올린 미소라멘이 정석이에요. 오도리공원과 삿포로 TV타워 야경을 보며 걸어가요.',
          'Miso ramen topped with butter and sweet corn is the Sapporo classic. Stroll past Odori Park and the lit-up Sapporo TV Tower on the way.',
          'バターとコーンをのせた味噌ラーメンが定番。大通公園とさっぽろテレビ塔の夜景を眺めながら歩きましょう。',
        ),
        route: L(
          '도보 (삿포로역→오도리공원→스스키노 25분)',
          'Walk (Sapporo Station → Odori Park → Susukino, 25m)',
          '徒歩（札幌駅→大通公園→すすきの 25分）',
        ),
      },
    ],
  },
  {
    theme: L('오타루 운하 · 스시 거리', 'Otaru Canal & Sushi Street', '小樽運河・寿司屋通り'),
    stops: [
      {
        place: 'otaru',
        time: '10:00',
        title: L(
          '오타루 운하 산책 · 오르골당',
          'Otaru Canal Stroll & Music Box Museum',
          '小樽運河さんぽ・オルゴール堂',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 2800,
        currency: 'JPY',
        memo: L(
          '전철 약 800엔 + 유리 공예와 오르골 기념품. 기차 오른쪽 자리에 앉으면 바다가 보여요.',
          'Train ~¥800 + glassware and music box souvenirs. Sit on the right side of the train for coastal ocean views.',
          '電車 約800円 + ガラス細工やオルゴールのお土産。電車は進行方向右側の席から海が見えます。',
        ),
        route: L(
          'JR 하코다테 본선 (삿포로→오타루 35분)',
          'JR Hakodate Main Line (Sapporo → Otaru, 35m)',
          'JR函館本線（札幌→小樽 35分）',
        ),
      },
      {
        place: 'otaru',
        time: '12:30',
        title: L(
          '오타루 스시 점심 · 르타오 치즈케이크',
          'Otaru Sushi Lunch & LeTAO Cheesecake',
          '小樽の寿司ランチ・ルタオのチーズケーキ',
        ),
        transport: 'walk',
        category: 'food',
        cost: 4500,
        currency: 'JPY',
        memo: L(
          '스시 약 3,500엔 + 디저트 약 1,000엔. 성게와 연어알이 특히 신선해요. 메르헨 교차로 쪽으로 걸으며 디저트 가게를 둘러보세요.',
          'Sushi ~¥3,500 + sweets ~¥1,000. The sea urchin and salmon roe are especially fresh. Walk toward Marchen Square to browse dessert shops.',
          '寿司 約3,500円 + スイーツ 約1,000円。ウニとイクラが特に新鮮です。メルヘン交差点へ歩きながらスイーツ店をめぐりましょう。',
        ),
        route: L(
          '도보 (오타루 운하→스시야도리 10분)',
          'Walk (Otaru Canal → Sushiya-dori, 10m)',
          '徒歩（小樽運河→寿司屋通り 10分）',
        ),
      },
      {
        place: 'sapporo_station',
        time: '17:30',
        title: L(
          '삿포로 복귀 · 수프카레 저녁',
          'Back to Sapporo for Soup Curry Dinner',
          '札幌に戻ってスープカレーディナー',
        ),
        transport: 'train',
        category: 'food',
        cost: 2800,
        currency: 'JPY',
        memo: L(
          '저녁 약 2,000엔 + 전철 약 800엔. 삿포로에서 시작된 수프카레는 채소가 듬뿍 들어가요.',
          'Dinner ~¥2,000 + train ~¥800. Born in Sapporo, Hokkaido soup curry comes loaded with roasted seasonal vegetables.',
          '夕食 約2,000円 + 電車 約800円。札幌生まれのスープカレーは野菜がたっぷりです。',
        ),
        route: L(
          'JR 하코다테 본선 (오타루→삿포로 35분)',
          'JR Hakodate Main Line (Otaru → Sapporo, 35m)',
          'JR函館本線（小樽→札幌 35分）',
        ),
      },
    ],
  },
  {
    theme: L('비에이 청의 호수 · 후라노 라벤더', 'Biei Blue Pond & Furano Lavender', '美瑛 青い池・富良野ラベンダー'),
    stops: [
      {
        place: 'biei_furano',
        time: '11:00',
        title: L(
          '비에이 청의 호수 · 패치워크 언덕',
          'Biei Blue Pond & Patchwork Road',
          '美瑛 青い池・パッチワークの丘',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 8000,
        currency: 'JPY',
        memo: L(
          '삿포로 출발 당일 버스 투어 예상가예요. 대중교통만으로는 하루에 돌기 어려우니 투어나 렌터카를 추천해요. 밭은 사유지라 안으로 들어가면 안 돼요.',
          'Estimated price for a day bus tour from Sapporo. Public transit alone is tough for a one-day loop, so a tour or rental car works best. Stay out of farm fields—they are private property.',
          '札幌発の日帰りバスツアーの目安です。公共交通だけで1日で回るのは難しいため、ツアーかレンタカーがおすすめ。畑は私有地なので立ち入らないようにしましょう。',
        ),
        route: L(
          '당일 버스 투어 · 도오 자동차도 (삿포로→비에이 2시간 40분)',
          'Day Bus Tour · Doo Expy (Sapporo → Biei, 2h 40m)',
          '日帰りバスツアー・道央自動車道（札幌→美瑛 2時間40分）',
        ),
      },
      {
        place: 'biei_furano',
        time: '14:00',
        title: L(
          '후라노 팜 도미타 라벤더밭',
          'Farm Tomita Lavender Fields in Furano',
          '富良野 ファーム富田のラベンダー畑',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 1500,
        currency: 'JPY',
        memo: L(
          '입장은 무료, 라벤더 아이스크림과 후라노 멜론은 꼭 맛보세요. 라벤더는 7월 중순 무렵이 절정이에요.',
          'Free admission—don\'t miss the lavender soft-serve and sweet Furano melon. Lavender blooms peak around mid-July.',
          '入園は無料。ラベンダーソフトクリームと富良野メロンはぜひ味わって。ラベンダーは7月中旬ごろが見ごろです。',
        ),
        route: L(
          '버스 투어 (비에이→나카후라노 40분)',
          'Bus Tour (Biei → Nakafurano, 40m)',
          'バスツアー（美瑛→中富良野 40分）',
        ),
      },
      {
        place: 'sapporo_station',
        time: '19:00',
        title: L(
          '삿포로 비어가든 징기스칸 저녁',
          'Genghis Khan BBQ at Sapporo Beer Garden',
          'サッポロビール園でジンギスカン',
        ),
        transport: 'bus',
        category: 'food',
        cost: 5000,
        currency: 'JPY',
        memo: L(
          '양고기 구이와 갓 뽑은 생맥주 조합! 냄새가 옷에 배니 겉옷은 봉투에 넣어 두세요. 예약을 추천해요.',
          'Grilled lamb paired with fresh draft beer! Slip your coat into the provided bag to keep grill smoke off it. Reservations recommended.',
          'ジンギスカンとできたての生ビールの組み合わせ！服に匂いがつくので上着は袋に入れておきましょう。予約がおすすめです。',
        ),
        route: L(
          '버스 투어 · 도오 자동차도 (후라노→삿포로 2시간 40분)',
          'Bus Tour · Doo Expy (Furano → Sapporo, 2h 40m)',
          'バスツアー・道央自動車道（富良野→札幌 2時間40分）',
        ),
      },
    ],
  },
  {
    theme: L('특급 호쿠토 · 하코다테 야경', 'Limited Express Hokuto & Hakodate Night View', '特急北斗・函館の夜景'),
    stops: [
      {
        place: 'sapporo_station',
        time: '08:30',
        title: L(
          '니조 시장 해산물 덮밥 아침',
          'Seafood Rice Bowl Breakfast at Nijo Market',
          '二条市場で海鮮丼の朝ごはん',
        ),
        transport: 'walk',
        category: 'food',
        cost: 3500,
        currency: 'JPY',
        memo: L(
          '게, 성게, 연어알을 올린 덮밥이 인기예요. 식사 뒤에는 호텔에서 짐을 찾아 삿포로역으로 가요.',
          'Bowls piled high with crab, uni, and ikura are favorites here. Afterward, collect your bags from the hotel and head to Sapporo Station.',
          'カニ、ウニ、イクラをのせた丼が人気。食後はホテルで荷物を受け取って札幌駅へ向かいましょう。',
        ),
        route: L(
          '도보 (삿포로역→니조 시장 20분)',
          'Walk (Sapporo Station → Nijo Market, 20m)',
          '徒歩（札幌駅→二条市場 20分）',
        ),
      },
      {
        place: 'hakodate_station',
        time: '14:40',
        title: L(
          '하코다테 도착 · 호텔 체크인',
          'Arrive in Hakodate & Hotel Check-in',
          '函館に到着・ホテルにチェックイン',
        ),
        transport: 'train',
        category: 'hotel',
        cost: 22500,
        currency: 'JPY',
        memo: L(
          '호텔 1박 약 13,000엔 + 특급 약 9,500엔. 전석 지정이니 미리 예약하고, 바다가 보이는 쪽 자리를 골라 보세요.',
          'Hotel 1 night ~¥13,000 + limited express ~¥9,500. All seats are reserved—book ahead and pick a sea-view seat.',
          'ホテル1泊 約13,000円 + 特急 約9,500円。全席指定なので早めに予約し、海側の席を選んでみましょう。',
        ),
        route: L(
          'JR 특급 호쿠토 (삿포로→도야→하코다테 3시간 50분)',
          'JR Limited Express Hokuto (Sapporo → Toya → Hakodate, 3h 50m)',
          'JR特急北斗（札幌→洞爺→函館 3時間50分）',
        ),
        hotel: { checkIn: '14:00', checkOut: '10:00', nights: 1 },
      },
      {
        place: 'hakodate_station',
        time: '16:30',
        title: L(
          '가네모리 붉은 벽돌 창고 · 시오라멘 저녁',
          'Kanemori Red Brick Warehouse & Shio Ramen Dinner',
          '金森赤レンガ倉庫・塩ラーメンディナー',
        ),
        transport: 'walk',
        category: 'food',
        cost: 3000,
        currency: 'JPY',
        memo: L(
          '저녁 약 1,500엔 + 간식 약 1,500엔. 맑은 국물의 시오라멘은 하코다테가 본고장이에요.',
          'Dinner ~¥1,500 + snacks ~¥1,500. Hakodate is the birthplace of clear-broth shio (salt) ramen.',
          '夕食 約1,500円 + おやつ 約1,500円。澄んだスープの塩ラーメンは函館が本場です。',
        ),
        route: L(
          '도보 (하코다테역→가네모리 창고 20분)',
          'Walk (Hakodate Station → Kanemori Warehouse, 20m)',
          '徒歩（函館駅→金森倉庫 20分）',
        ),
      },
      {
        place: 'hakodate',
        time: '19:20',
        title: L(
          '하코다테산 로프웨이 야경',
          'Mt. Hakodate Ropeway Night View',
          '函館山ロープウェイで夜景観賞',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 2100,
        currency: 'JPY',
        memo: L(
          '로프웨이 왕복 약 1,800엔 + 버스 약 300엔. 해가 지기 30분 전에 올라가면 자리를 잡기 좋아요. 산 위는 여름에도 쌀쌀해요.',
          'Round-trip ropeway ~¥1,800 + bus ~¥300. Head up 30 minutes before sunset to claim a good viewing spot. The summit is chilly even in summer.',
          'ロープウェイ往復 約1,800円 + バス 約300円。日没の30分前に上がると場所を確保しやすいです。山の上は夏でも肌寒いです。',
        ),
        route: L(
          '노선버스 + 하코다테산 로프웨이 (주지가이→산로쿠→산정 20분)',
          'Local Bus + Mt. Hakodate Ropeway (Jujigai → Sanroku → Summit, 20m)',
          '路線バス + 函館山ロープウェイ（十字街→山麓→山頂 20分）',
        ),
      },
    ],
  },
  {
    theme: L(
      '하코다테 → 신치토세 → 인천 → 귀가',
      'Hakodate → New Chitose → Incheon → Home',
      '函館 → 新千歳 → 仁川 → 帰宅',
    ),
    stops: [
      {
        place: 'cts',
        time: '11:10',
        title: L(
          '신치토세공항 · 디저트 쇼핑과 출국 수속',
          'New Chitose Airport · Sweets Shopping & Departure',
          '新千歳空港・スイーツ巡りと出国手続き',
        ),
        transport: 'train',
        category: 'move',
        cost: 12500,
        currency: 'JPY',
        memo: L(
          '열차 약 8,500엔 + 선물 약 4,000엔. 첫차 시간대의 특급을 타야 여유가 있어요. 하코다테공항에서 다른 도시를 거쳐 귀국하는 편과도 비교해 보세요.',
          'Train ~¥8,500 + souvenirs ~¥4,000. Catch an early limited express to leave comfortable margin. You can also compare flying home via Hakodate Airport with a connection.',
          '列車 約8,500円 + お土産 約4,000円。朝早い特急に乗ると余裕があります。函館空港から他の都市を経由して帰国する便とも比べてみましょう。',
        ),
        route: L(
          'JR 특급 호쿠토 (하코다테→미나미치토세→신치토세공항 3시간 30분)',
          'JR Limited Express Hokuto (Hakodate → Minami-Chitose → New Chitose Airport, 3h 30m)',
          'JR特急北斗（函館→南千歳→新千歳空港 3時間30分）',
        ),
      },
      {
        place: 'icn',
        time: '17:10',
        title: L('인천국제공항 입국', 'Arrive at Incheon International Airport', '仁川国際空港に到着・入国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'KRW',
        memo: RETURN_FLIGHT_MEMO,
        route: L(
          '신치토세→인천 직항 (CTS→ICN 3시간 10분)',
          'Direct flight New Chitose → Incheon (CTS→ICN, 3h 10m)',
          '新千歳→仁川 直行便（CTS→ICN 3時間10分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE766',
          departureCode: 'CTS',
          arrivalCode: 'ICN',
          departureTime: '14:00',
        },
      },
      returnHome(
        '19:10',
        L(
          '4박 5일 수고했어요! 냉장 보관이 필요한 디저트부터 챙겨 넣으세요.',
          'Welcome home after 5 great days! Put any chilled Hokkaido sweets straight into the fridge first.',
          '4泊5日お疲れさまでした！要冷蔵のスイーツから先に冷蔵庫へ入れましょう。',
        ),
      ),
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Okinawa, 4 days                                                             */
/* -------------------------------------------------------------------------- */

const OKINAWA_DAYS: TemplateDay[] = [
  {
    theme: L('서울 → 나하 · 국제거리', 'Seoul → Naha & Kokusai-dori', 'ソウル → 那覇・国際通り'),
    stops: [
      { ...LEAVE_HOME, time: '06:20' },
      { ...GO_TO_INCHEON, time: '08:20' },
      {
        place: 'oka',
        time: '12:55',
        title: L(
          '나하공항 도착 · 입국 심사',
          'Arrive at Naha Airport & Immigration',
          '那覇空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 380000,
        currency: 'KRW',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 7~9월은 태풍으로 결항될 수 있으니 변경 조건을 확인해 두세요.',
          'Estimated round-trip airfare. Typhoons can cause cancellations from July to September, so review your ticket\'s change policy.',
          '往復航空券の目安です。7〜9月は台風で欠航することがあるので、変更条件を確認しておきましょう。',
        ),
        route: L(
          '인천→나하 직항 (ICN→OKA 2시간 20분)',
          'Direct flight Incheon → Naha (ICN→OKA, 2h 20m)',
          '仁川→那覇 直行便（ICN→OKA 2時間20分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE755',
          departureCode: 'ICN',
          arrivalCode: 'OKA',
          departureTime: '10:35',
          terminal: 'T2',
        },
      },
      {
        place: 'kokusai_dori',
        time: '15:00',
        title: L(
          '국제거리 근처 호텔 체크인',
          'Check-in at Hotel Near Kokusai-dori',
          '国際通り近くのホテルにチェックイン',
        ),
        transport: 'train',
        category: 'hotel',
        cost: 36300,
        currency: 'JPY',
        memo: L(
          '호텔 3박 약 36,000엔 + 모노레일 약 300엔. 셋째 날 렌터카를 빌리니 주차장이 있는 호텔이 편해요.',
          'Hotel 3 nights ~¥36,000 + Yui Rail ~¥300. Since you\'ll rent a car on Day 3, a hotel with parking is convenient.',
          'ホテル3泊 約36,000円 + ゆいレール 約300円。3日目にレンタカーを借りるので、駐車場のあるホテルが便利です。',
        ),
        route: L(
          '유이레일 (나하공항→겐초마에 13분)',
          'Yui Rail (Naha Airport → Kencho-mae, 13m)',
          'ゆいレール（那覇空港→県庁前 13分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 3 },
      },
      {
        place: 'kokusai_dori',
        time: '18:00',
        title: L(
          '국제거리 산책 · 마키시 시장 저녁',
          'Kokusai-dori Stroll & Makishi Market Dinner',
          '国際通りさんぽ・牧志公設市場でディナー',
        ),
        transport: 'walk',
        category: 'food',
        cost: 4000,
        currency: 'JPY',
        memo: L(
          '오키나와 소바, 고야 참푸루, 블루씰 아이스크림이 대표 메뉴예요. 시장은 일찍 닫는 가게가 많으니 먼저 들르세요.',
          'Okinawa soba, goya champuru, and Blue Seal ice cream are local staples. Visit the market first, as many stalls close early.',
          '沖縄そば、ゴーヤーチャンプルー、ブルーシールアイスが定番です。市場は早く閉まる店が多いので先に立ち寄りましょう。',
        ),
        route: L(
          '도보 (겐초마에→국제거리 5분)',
          'Walk (Kencho-mae → Kokusai-dori, 5m)',
          '徒歩（県庁前→国際通り 5分）',
        ),
      },
    ],
  },
  {
    theme: L(
      '슈리성 · 아메리칸 빌리지 노을',
      'Shuri Castle & American Village Sunset',
      '首里城・アメリカンビレッジの夕日',
    ),
    stops: [
      {
        place: 'shuri_castle',
        time: '09:30',
        title: L('류큐 왕국의 슈리성 관람', 'Explore Shuri Castle of the Ryukyu Kingdom', '琉球王国の首里城を見学'),
        transport: 'train',
        category: 'sightseeing',
        cost: 700,
        currency: 'JPY',
        memo: L(
          '입장료 약 400엔 + 모노레일 약 300엔. 2019년 화재로 불탄 정전의 복원과 공개 상황은 공식 사이트에서 확인하세요.',
          'Admission ~¥400 + Yui Rail ~¥300. Check the official website for restoration progress and open areas of the main hall lost in the 2019 fire.',
          '入場料 約400円 + ゆいレール 約300円。2019年の火災で焼失した正殿の復元と公開の状況は公式サイトで確認しましょう。',
        ),
        route: L(
          '유이레일 (겐초마에→슈리 17분) + 도보 15분',
          'Yui Rail (Kencho-mae → Shuri, 17m) + 15m Walk',
          'ゆいレール（県庁前→首里 17分）+ 徒歩15分',
        ),
      },
      {
        place: 'american_village',
        time: '14:00',
        title: L(
          '아메리칸 빌리지 쇼핑 · 타코라이스',
          'American Village Shopping & Taco Rice',
          'アメリカンビレッジで買い物・タコライス',
        ),
        transport: 'bus',
        category: 'shopping',
        cost: 6800,
        currency: 'JPY',
        memo: L(
          '점심 약 1,000엔 + 쇼핑 약 5,000엔 + 버스 약 800엔. 알록달록한 건물마다 사진 명소가 숨어 있어요.',
          'Lunch ~¥1,000 + shopping ~¥5,000 + bus ~¥800. Fun photo spots are tucked around every colorful storefront.',
          '昼食 約1,000円 + 買い物 約5,000円 + バス 約800円。カラフルな建物のあちこちに撮影スポットがあります。',
        ),
        route: L(
          '노선버스 · 국도 58호선 (나하→미하마 아메리칸 빌리지 50분)',
          'Local Bus · Route 58 (Naha → Mihama American Village, 50m)',
          '路線バス・国道58号（那覇→美浜アメリカンビレッジ 50分）',
        ),
      },
      {
        place: 'american_village',
        time: '18:30',
        title: L('선셋 비치 노을 감상', 'Watch the Sunset at Sunset Beach', 'サンセットビーチで夕日を満喫'),
        transport: 'walk',
        category: 'sightseeing',
        cost: 0,
        currency: 'JPY',
        memo: L(
          '빌리지 바로 옆 해변이라 걸어서 갈 수 있어요. 일몰 시각은 계절마다 다르니 미리 확인하세요.',
          'Right beside the village within easy walking distance. Check the sunset time beforehand since it shifts by season.',
          'ビレッジのすぐ隣のビーチなので歩いて行けます。日の入りの時刻は季節で変わるので事前に確認を。',
        ),
        route: L(
          '도보 (아메리칸 빌리지→선셋 비치 5분)',
          'Walk (American Village → Sunset Beach, 5m)',
          '徒歩（アメリカンビレッジ→サンセットビーチ 5分）',
        ),
      },
      {
        place: 'kokusai_dori',
        time: '20:30',
        title: L(
          '나하 복귀 · 아구 돼지 샤부샤부',
          'Back to Naha for Agu Pork Shabu-shabu',
          '那覇に戻ってアグー豚しゃぶしゃぶ',
        ),
        transport: 'bus',
        category: 'food',
        cost: 4800,
        currency: 'JPY',
        memo: L(
          '저녁 약 4,000엔 + 버스 약 800엔. 막차가 이르니 버스 시각표를 먼저 확인하세요.',
          'Dinner ~¥4,000 + bus ~¥800. Last buses run early, so check the timetable before heading to dinner.',
          '夕食 約4,000円 + バス 約800円。終バスが早いので、先に時刻表を確認しましょう。',
        ),
        route: L(
          '노선버스 · 국도 58호선 (미하마 아메리칸 빌리지→나하 50분)',
          'Local Bus · Route 58 (Mihama American Village → Naha, 50m)',
          '路線バス・国道58号（美浜アメリカンビレッジ→那覇 50分）',
        ),
      },
    ],
  },
  {
    theme: L(
      '츄라우미 수족관 · 만좌모 드라이브',
      'Churaumi Aquarium & Cape Manzamo Drive',
      '美ら海水族館・万座毛ドライブ',
    ),
    stops: [
      {
        place: 'churaumi',
        time: '10:30',
        title: L(
          '츄라우미 수족관 고래상어 관람',
          'See Whale Sharks at Churaumi Aquarium',
          '美ら海水族館でジンベエザメに会う',
        ),
        transport: 'car',
        category: 'sightseeing',
        cost: 12200,
        currency: 'JPY',
        memo: L(
          '렌터카 하루 약 10,000엔 + 입장료 약 2,200엔. 한국 운전자는 국제운전면허증이 필요하고, 일본은 왼쪽 통행이에요.',
          '1-day car rental ~¥10,000 + admission ~¥2,200. Korean drivers need an International Driving Permit, and remember Japan drives on the left.',
          'レンタカー1日 約10,000円 + 入館料 約2,200円。韓国の運転者は国際運転免許証が必要で、日本は左側通行です。',
        ),
        route: L(
          '렌터카 · 오키나와 자동차도 (나하→교다 IC→모토부 2시간)',
          'Rental Car · Okinawa Expy (Naha → Kyoda IC → Motobu, 2h)',
          'レンタカー・沖縄自動車道（那覇→許田IC→本部 2時間）',
        ),
      },
      {
        place: 'churaumi',
        time: '13:00',
        title: L('모토부 오키나와 소바 점심', 'Okinawa Soba Lunch in Motobu', '本部で沖縄そばランチ'),
        transport: 'walk',
        category: 'food',
        cost: 1200,
        currency: 'JPY',
        memo: L(
          '모토부는 소바 거리로 유명해요. 식사 뒤에는 해양박공원의 무료 돌고래 쇼 시간을 확인해 보세요.',
          'Motobu is famous for its Okinawa soba road. After lunch, check the schedule for the free dolphin show at Ocean Expo Park.',
          '本部はそば街道で有名です。食後は海洋博公園の無料イルカショーの時間も確認してみましょう。',
        ),
        route: L('도보 (해양박공원 주변)', 'Walk (around Ocean Expo Park)', '徒歩（海洋博公園周辺）'),
      },
      {
        place: 'manzamo',
        time: '15:40',
        title: L(
          '만좌모 코끼리 바위 절벽 산책',
          'Cape Manzamo Elephant-Trunk Cliff Walk',
          '万座毛・象の鼻の断崖さんぽ',
        ),
        transport: 'car',
        category: 'sightseeing',
        cost: 100,
        currency: 'JPY',
        memo: L(
          '입장료 약 100엔. 절벽 위 산책로는 바람이 강하니 모자를 조심하세요.',
          'Admission ~¥100. The clifftop trail gets gusty, so hold onto your hat.',
          '入場料 約100円。断崖の遊歩道は風が強いので帽子に気をつけましょう。',
        ),
        route: L(
          '렌터카 · 국도 58호선 (모토부→나고→온나손 1시간)',
          'Rental Car · Route 58 (Motobu → Nago → Onna Village, 1h)',
          'レンタカー・国道58号（本部→名護→恩納村 1時間）',
        ),
      },
      {
        place: 'kokusai_dori',
        time: '18:30',
        title: L(
          '나하 복귀 · 차 반납과 마지막 밤 저녁',
          'Return Car in Naha & Final Night Dinner',
          '那覇に戻って車を返却・最後の夜のディナー',
        ),
        transport: 'car',
        category: 'food',
        cost: 6500,
        currency: 'JPY',
        memo: L(
          '저녁 약 4,000엔 + 주유와 통행료 약 2,500엔. 저녁 시간대 나하 시내는 막히니 반납 시간을 여유 있게 잡으세요.',
          'Dinner ~¥4,000 + fuel & tolls ~¥2,500. Evening traffic in Naha gets congested, so leave buffer time before returning the car.',
          '夕食 約4,000円 + ガソリン代と通行料 約2,500円。夕方の那覇市内は渋滞するので、返却時間には余裕をもって。',
        ),
        route: L(
          '렌터카 · 오키나와 자동차도 (온나손→나하 1시간)',
          'Rental Car · Okinawa Expy (Onna Village → Naha, 1h)',
          'レンタカー・沖縄自動車道（恩納村→那覇 1時間）',
        ),
      },
    ],
  },
  {
    theme: L('나하 → 인천 → 귀가', 'Naha → Incheon → Home', '那覇 → 仁川 → 帰宅'),
    stops: [
      {
        place: 'oka',
        time: '11:20',
        title: L(
          '나하공항 · 출국 수속과 면세점',
          'Naha Airport · Departure & Duty-Free',
          '那覇空港・出国手続きと免税店',
        ),
        transport: 'train',
        category: 'move',
        cost: 3300,
        currency: 'JPY',
        memo: L(
          '모노레일 약 300엔 + 선물 약 3,000엔. 자색고구마 타르트와 친스코가 인기 선물이에요.',
          'Yui Rail ~¥300 + souvenirs ~¥3,000. Beni-imo purple sweet potato tarts and chinsuko cookies make popular gifts.',
          'ゆいレール 約300円 + お土産 約3,000円。紅いもタルトとちんすこうが人気のお土産です。',
        ),
        route: L(
          '유이레일 (겐초마에→나하공항 13분)',
          'Yui Rail (Kencho-mae → Naha Airport, 13m)',
          'ゆいレール（県庁前→那覇空港 13分）',
        ),
      },
      {
        place: 'icn',
        time: '16:15',
        title: L('인천국제공항 입국', 'Arrive at Incheon International Airport', '仁川国際空港に到着・入国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'KRW',
        memo: RETURN_FLIGHT_MEMO,
        route: L(
          '나하→인천 직항 (OKA→ICN 2시간 20분)',
          'Direct flight Naha → Incheon (OKA→ICN, 2h 20m)',
          '那覇→仁川 直行便（OKA→ICN 2時間20分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE756',
          departureCode: 'OKA',
          arrivalCode: 'ICN',
          departureTime: '13:55',
        },
      },
      returnHome(
        '18:15',
        L(
          '3박 4일 수고했어요! 바닷바람을 맞은 옷과 신발부터 정리해요.',
          'Welcome home after 4 sunny days! Rinse and air out any beachwear and shoes first.',
          '3泊4日お疲れさまでした！潮風を浴びた服と靴から片づけましょう。',
        ),
      ),
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Nagoya and Chubu, 4 days                                                    */
/* -------------------------------------------------------------------------- */

const CHUBU_DAYS: TemplateDay[] = [
  {
    theme: L('서울 → 나고야 · 나고야성', 'Seoul → Nagoya & Nagoya Castle', 'ソウル → 名古屋・名古屋城'),
    stops: [
      { ...LEAVE_HOME, time: '06:00' },
      { ...GO_TO_INCHEON, time: '07:50' },
      {
        place: 'ngo',
        time: '12:05',
        title: L(
          '주부국제공항 도착 · 입국 심사',
          'Arrive at Chubu Centrair Airport & Immigration',
          '中部国際空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 330000,
        currency: 'KRW',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 공항역에서 나고야행 특급 뮤스카이를 바로 탈 수 있어요.',
          'Estimated round-trip airfare. You can board the Meitetsu µ-SKY express to Nagoya right from the airport station.',
          '往復航空券の目安です。空港駅から名古屋行きの特急ミュースカイにすぐ乗れます。',
        ),
        route: L(
          '인천→나고야 주부 직항 (ICN→NGO 1시간 55분)',
          'Direct flight Incheon → Nagoya Chubu (ICN→NGO, 1h 55m)',
          '仁川→名古屋（中部）直行便（ICN→NGO 1時間55分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE741',
          departureCode: 'ICN',
          arrivalCode: 'NGO',
          departureTime: '10:10',
          terminal: 'T2',
        },
      },
      {
        place: 'nagoya_station',
        time: '13:50',
        title: L(
          '나고야역 호텔에 짐 맡기기',
          'Drop Luggage at Nagoya Station Hotel',
          '名古屋駅のホテルに荷物を預ける',
        ),
        transport: 'train',
        category: 'hotel',
        cost: 12500,
        currency: 'JPY',
        memo: L(
          '호텔 1박 약 11,000엔 + 뮤스카이 약 1,500엔. 내일 아침 다카야마행 특급을 타니 나고야역 근처가 좋아요.',
          'Hotel 1 night ~¥11,000 + µ-SKY ~¥1,500. Staying near Nagoya Station makes catching tomorrow morning\'s limited express to Takayama easy.',
          'ホテル1泊 約11,000円 + ミュースカイ 約1,500円。明日の朝は高山行きの特急に乗るので、名古屋駅の近くが便利です。',
        ),
        route: L(
          '메이테쓰 뮤스카이 (주부국제공항→메이테쓰나고야 28분)',
          'Meitetsu µ-SKY (Chubu Int\'l Airport → Meitetsu Nagoya, 28m)',
          '名鉄ミュースカイ（中部国際空港→名鉄名古屋 28分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '10:00', nights: 1 },
      },
      {
        place: 'nagoya_castle',
        time: '15:00',
        title: L(
          '나고야성 혼마루 어전 관람',
          'Tour Nagoya Castle Hommaru Palace',
          '名古屋城・本丸御殿を見学',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 800,
        currency: 'JPY',
        memo: L(
          '입장료 약 500엔 + 지하철 약 300엔. 천수각은 내부 관람이 중단된 상태일 수 있으니, 금빛 장식의 혼마루 어전을 중심으로 둘러보세요.',
          'Admission ~¥500 + subway ~¥300. The main keep interior may be closed, so focus on the richly gilded Hommaru Palace.',
          '観覧料 約500円 + 地下鉄 約300円。天守閣は内部を見学できないことがあるので、金の装飾が美しい本丸御殿を中心に回りましょう。',
        ),
        route: L(
          '지하철 히가시야마선 + 메이조선 (나고야→사카에→나고야조 15분)',
          'Higashiyama Line + Meijo Line (Nagoya → Sakae → Nagoyajo, 15m)',
          '地下鉄東山線 + 名城線（名古屋→栄→名古屋城 15分）',
        ),
      },
      {
        place: 'nagoya_station',
        time: '18:30',
        title: L(
          '히쓰마부시 · 미소카쓰 저녁',
          'Hitsumabushi & Miso Katsu Dinner',
          'ひつまぶし・味噌カツのディナー',
        ),
        transport: 'train',
        category: 'food',
        cost: 4800,
        currency: 'JPY',
        memo: L(
          '장어덮밥 히쓰마부시 약 4,500엔 + 지하철 약 300엔. 그대로, 양념과 함께, 차를 부어서 세 가지로 즐겨요.',
          'Hitsumabushi grilled eel bowl ~¥4,500 + subway ~¥300. Enjoy it three ways: plain, with condiments, and poured over with warm broth.',
          'ひつまぶし 約4,500円 + 地下鉄 約300円。そのまま、薬味と、お茶漬けの三通りで楽しめます。',
        ),
        route: L(
          '지하철 메이조선 + 히가시야마선 (나고야조→사카에→나고야 15분)',
          'Meijo Line + Higashiyama Line (Nagoyajo → Sakae → Nagoya, 15m)',
          '地下鉄名城線 + 東山線（名古屋城→栄→名古屋 15分）',
        ),
      },
    ],
  },
  {
    theme: L('다카야마 옛 거리', 'Takayama Old Town', '高山の古い町並'),
    stops: [
      {
        place: 'takayama',
        time: '11:10',
        title: L(
          '다카야마 산마치 옛 거리 산책',
          'Stroll Takayama Sanmachi Old Town',
          '高山・三町の古い町並さんぽ',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 6200,
        currency: 'JPY',
        memo: L(
          '특급 히다 약 6,200엔. 게로를 지나는 계곡 풍경이 아름다워요. 에도 시대 상가와 양조장이 그대로 남아 있어요.',
          'Limited Express Hida ~¥6,200. Enjoy scenic river-gorge views past Gero on the way to Takayama\'s preserved Edo-period merchant houses and sake breweries.',
          '特急ひだ 約6,200円。下呂を通る渓谷の車窓が美しい路線です。江戸時代の商家と造り酒屋がそのまま残っています。',
        ),
        route: L(
          'JR 특급 히다 (나고야→게로→다카야마 2시간 20분)',
          'JR Limited Express Hida (Nagoya → Gero → Takayama, 2h 20m)',
          'JR特急ひだ（名古屋→下呂→高山 2時間20分）',
        ),
      },
      {
        place: 'takayama',
        time: '13:00',
        title: L(
          '히다규 초밥 · 다카야마 라멘 점심',
          'Hida Beef Sushi & Takayama Ramen Lunch',
          '飛騨牛にぎり・高山ラーメンのランチ',
        ),
        transport: 'walk',
        category: 'food',
        cost: 2500,
        currency: 'JPY',
        memo: L(
          '센베이 위에 올린 히다규 초밥은 걸으며 먹기 좋아요. 미타라시 당고도 이곳은 달지 않은 간장 맛이에요.',
          'Hida beef nigiri served on a rice cracker is perfect for grazing as you stroll. Local mitarashi dango here has a savory, unsweetened soy glaze.',
          'せんべいにのせた飛騨牛にぎりは食べ歩きにぴったり。みたらし団子もここでは甘くない醤油味です。',
        ),
        route: L('도보 (산마치 옛 거리 주변)', 'Walk (around Sanmachi Old Town)', '徒歩（三町の古い町並周辺）'),
      },
      {
        place: 'takayama',
        time: '16:00',
        title: L(
          '다카야마 온천 호텔 체크인',
          'Takayama Onsen Hotel Check-in',
          '高山の温泉ホテルにチェックイン',
        ),
        transport: 'walk',
        category: 'hotel',
        cost: 18000,
        currency: 'JPY',
        memo: L(
          '석식 포함 1박 예상가예요. 다음 날 버스를 타기 편하게 다카야마역 근처로 잡으세요.',
          'Estimated 1-night stay with dinner. Stay close to Takayama Station for an easy bus departure the next morning.',
          '夕食付き1泊の目安です。翌日のバスに乗りやすいよう、高山駅の近くを選びましょう。',
        ),
        route: L(
          '도보 (산마치→다카야마역 12분)',
          'Walk (Sanmachi → Takayama Station, 12m)',
          '徒歩（三町→高山駅 12分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '10:00', nights: 1 },
      },
    ],
  },
  {
    theme: L('시라카와고 · 가나자와 겐로쿠엔', 'Shirakawa-go & Kanazawa Kenroku-en', '白川郷・金沢 兼六園'),
    stops: [
      {
        place: 'shirakawago',
        time: '09:50',
        title: L(
          '시라카와고 합장촌 · 시로야마 전망대',
          'Shirakawa-go Thatched Village & Shiroyama Viewpoint',
          '白川郷の合掌造り集落・城山展望台',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 3600,
        currency: 'JPY',
        memo: L(
          '버스 약 2,800엔 + 와다 가옥 등 입장료와 간식 약 800엔. 주민이 사는 마을이니 정해진 길로 다니세요.',
          'Bus ~¥2,800 + Wada House admission & snacks ~¥800. People still live here, so please stick to public walkways.',
          'バス 約2,800円 + 和田家などの入館料とおやつ 約800円。住民が暮らす集落なので決められた道を歩きましょう。',
        ),
        route: L(
          '노히 버스 (다카야마→시라카와고 50분)',
          'Nohi Bus (Takayama → Shirakawa-go, 50m)',
          '濃飛バス（高山→白川郷 50分）',
        ),
      },
      {
        place: 'kanazawa',
        time: '14:20',
        title: L(
          '가나자와 겐로쿠엔 정원 산책',
          'Walk Through Kanazawa Kenroku-en Garden',
          '金沢・兼六園の庭園さんぽ',
        ),
        transport: 'bus',
        category: 'sightseeing',
        cost: 3300,
        currency: 'JPY',
        memo: L(
          '버스 약 2,800엔 + 입장료 약 320엔 + 시내버스. 다카야마 · 시라카와고 · 가나자와 구간 버스는 예약제가 많으니 미리 예약하세요.',
          'Bus ~¥2,800 + admission ~¥320 + city bus. Many buses linking Takayama, Shirakawa-go, and Kanazawa require advance seat reservations.',
          'バス 約2,800円 + 入園料 約320円 + 市内バス。高山・白川郷・金沢を結ぶバスは予約制の便が多いので早めに予約を。',
        ),
        route: L(
          '노히 · 호쿠리쿠 철도 버스 (시라카와고→가나자와 1시간 15분)',
          'Nohi / Hokutetsu Bus (Shirakawa-go → Kanazawa, 1h 15m)',
          '濃飛・北陸鉄道バス（白川郷→金沢 1時間15分）',
        ),
      },
      {
        place: 'kanazawa',
        time: '16:40',
        title: L(
          '히가시 찻집 거리 · 금박 아이스크림',
          'Higashi Chaya District & Gold-Leaf Soft Serve',
          'ひがし茶屋街・金箔ソフト',
        ),
        transport: 'walk',
        category: 'sightseeing',
        cost: 1500,
        currency: 'JPY',
        memo: L(
          '격자창 찻집이 늘어선 거리예요. 가게가 17시 무렵 닫기 시작하니 늦지 않게 가세요.',
          'A charming lane lined with lattice-fronted geisha teahouses. Shops start closing around 17:00, so arrive with time to browse.',
          '格子戸の茶屋が並ぶ通りです。17時ごろから店が閉まり始めるので早めに向かいましょう。',
        ),
        route: L(
          '도보 (겐로쿠엔→히가시 찻집 거리 20분)',
          'Walk (Kenroku-en → Higashi Chaya District, 20m)',
          '徒歩（兼六園→ひがし茶屋街 20分）',
        ),
      },
      {
        place: 'kanazawa',
        time: '18:30',
        title: L(
          '가나자와 호텔 체크인 · 해산물 저녁',
          'Kanazawa Hotel Check-in & Seafood Dinner',
          '金沢のホテルにチェックイン・海鮮ディナー',
        ),
        transport: 'bus',
        category: 'hotel',
        cost: 16200,
        currency: 'JPY',
        memo: L(
          '호텔 1박 약 12,000엔 + 저녁 약 4,000엔 + 버스 약 200엔. 노도구로(눈볼대)와 회덮밥이 유명해요.',
          'Hotel 1 night ~¥12,000 + dinner ~¥4,000 + bus ~¥200. Don\'t miss local specialties like nodoguro (blackthroat seaperch) and fresh sashimi bowls.',
          'ホテル1泊 約12,000円 + 夕食 約4,000円 + バス 約200円。のどぐろと海鮮丼が有名です。',
        ),
        route: L(
          '가나자와 주유버스 (하시바초→가나자와역 15분)',
          'Kanazawa Loop Bus (Hashibacho → Kanazawa Station, 15m)',
          '城下まち金沢周遊バス（橋場町→金沢駅 15分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '10:00', nights: 1 },
      },
    ],
  },
  {
    theme: L(
      '가나자와 → 나고야 → 인천 → 귀가',
      'Kanazawa → Nagoya → Incheon → Home',
      '金沢 → 名古屋 → 仁川 → 帰宅',
    ),
    stops: [
      {
        place: 'nagoya_station',
        time: '11:50',
        title: L(
          '나고야로 이동 · 기시멘 점심',
          'Travel to Nagoya & Kishimen Noodle Lunch',
          '名古屋へ移動・きしめんランチ',
        ),
        transport: 'train',
        category: 'food',
        cost: 10200,
        currency: 'JPY',
        memo: L(
          '열차 약 9,000엔 + 점심 약 1,200엔. 쓰루가역에서 한 번 갈아타요. 고마쓰공항 출발 항공편이 있으면 이동을 줄일 수 있어요.',
          'Train ~¥9,000 + lunch ~¥1,200. Transfer once at Tsuruga Station. If flights from Komatsu Airport suit your dates, you can skip the ride back to Nagoya.',
          '列車 約9,000円 + 昼食 約1,200円。敦賀駅で一度乗り換えます。小松空港発の便があれば移動を短くできます。',
        ),
        route: L(
          '호쿠리쿠 신칸센 + JR 특급 시라사기 (가나자와→쓰루가→나고야 2시간 45분)',
          'Hokuriku Shinkansen + JR Limited Express Shirasagi (Kanazawa → Tsuruga → Nagoya, 2h 45m)',
          '北陸新幹線 + JR特急しらさぎ（金沢→敦賀→名古屋 2時間45分）',
        ),
      },
      {
        place: 'ngo',
        time: '14:40',
        title: L(
          '주부국제공항 · 출국 수속과 면세점',
          'Chubu Centrair Airport · Departure & Duty-Free',
          '中部国際空港・出国手続きと免税店',
        ),
        transport: 'train',
        category: 'move',
        cost: 4500,
        currency: 'JPY',
        memo: L(
          '뮤스카이 약 1,500엔 + 선물 약 3,000엔. 시간이 남으면 비행기가 보이는 전망 데크에 올라가 보세요.',
          'µ-SKY ~¥1,500 + souvenirs ~¥3,000. If you have spare time, head up to the open-air Sky Deck to watch planes take off.',
          'ミュースカイ 約1,500円 + お土産 約3,000円。時間があれば飛行機が見えるスカイデッキへ上がってみましょう。',
        ),
        route: L(
          '메이테쓰 뮤스카이 (메이테쓰나고야→주부국제공항 28분)',
          'Meitetsu µ-SKY (Meitetsu Nagoya → Chubu Int\'l Airport, 28m)',
          '名鉄ミュースカイ（名鉄名古屋→中部国際空港 28分）',
        ),
      },
      {
        place: 'icn',
        time: '19:10',
        title: L('인천국제공항 입국', 'Arrive at Incheon International Airport', '仁川国際空港に到着・入国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'KRW',
        memo: RETURN_FLIGHT_MEMO,
        route: L(
          '나고야 주부→인천 직항 (NGO→ICN 2시간 10분)',
          'Direct flight Nagoya Chubu → Incheon (NGO→ICN, 2h 10m)',
          '名古屋（中部）→仁川 直行便（NGO→ICN 2時間10分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE742',
          departureCode: 'NGO',
          arrivalCode: 'ICN',
          departureTime: '17:00',
          terminal: 'T1',
        },
      },
      returnHome(
        '21:00',
        L(
          '3박 4일 수고했어요! 산골 마을과 정원 사진을 골라 앨범으로 남겨 보세요.',
          'Welcome home after 4 great days! Gather your favorite mountain village and garden shots into a trip album.',
          '3泊4日お疲れさまでした！山里と庭園の写真を選んでアルバムに残しましょう。',
        ),
      ),
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Seoul, 4 days, from Tokyo                                                   */
/* -------------------------------------------------------------------------- */

const RETURN_TO_JAPAN_MEMO = flightMemo(
  '항공료는 Day 1 왕복 요금에 포함했어요. 육류 제품과 생과일은 일본에 반입할 수 없어요.',
  'Airfare is included in the Day 1 round-trip estimate. Meat products and fresh fruit cannot be brought into Japan.',
  '航空券代はDay 1の往復料金に含めています。肉製品や生の果物は日本に持ち込めません。',
);

const SEOUL_DAYS: TemplateDay[] = [
  {
    theme: L('도쿄 → 김포 → 명동', 'Tokyo → Gimpo → Myeongdong', '東京 → 金浦 → 明洞'),
    stops: [
      {
        place: 'tokyo_station',
        time: '08:00',
        title: L('도쿄역 출발', 'Depart Tokyo Station', '東京駅を出発'),
        transport: 'walk',
        category: 'move',
        cost: 0,
        currency: 'JPY',
        memo: L(
          '여권 · 지갑 · 휴대폰 마지막 확인! 출발지는 도쿄역 기준이니 실제 출발 위치로 바꿔 두면 경로가 정확해져요.',
          'Final check for passport, wallet, and phone! Starting point is set to Tokyo Station—update it to your actual departure address for accurate routes.',
          'パスポート・財布・スマホを最終確認！出発地は東京駅を基準にしているので、実際の出発場所に変えるとルートが正確になります。',
        ),
        route: L(
          '여행 출발지 (도쿄역 기준)',
          'Trip starting point (based on Tokyo Station)',
          '旅の出発地（東京駅を基準）',
        ),
      },
      {
        place: 'hnd',
        time: '08:50',
        title: L(
          '하네다공항 도착 · 출국 수속',
          'Arrive at Haneda Airport & Check-in',
          '羽田空港に到着・出国手続き',
        ),
        transport: 'train',
        category: 'move',
        cost: 700,
        currency: 'JPY',
        memo: L(
          '국제선은 제3터미널에서 출발하는 편이 많지만 제2터미널을 쓰는 편도 있어요. 예약 확인서에서 터미널을 확인하세요.',
          'Most international flights depart from Terminal 3, though some use Terminal 2—check your booking confirmation.',
          '国際線は第3ターミナル発が多いですが、第2ターミナルを使う便もあります。予約確認書でターミナルを確認しましょう。',
        ),
        route: L(
          'JR + 도쿄 모노레일 (도쿄역→하마마쓰초→하네다공항 제3터미널 25분)',
          'JR + Tokyo Monorail (Tokyo Station → Hamamatsucho → Haneda Airport T3, 25m)',
          'JR + 東京モノレール（東京駅→浜松町→羽田空港第3ターミナル 25分）',
        ),
      },
      {
        place: 'gmp',
        time: '13:20',
        title: L(
          '김포국제공항 도착 · 입국 심사',
          'Arrive at Gimpo Airport & Immigration',
          '金浦国際空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 45000,
        currency: 'JPY',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 공항에서 교통카드 티머니를 사서 충전해 두세요.',
          'Estimated round-trip airfare. Buy and load a T-money transit card at the airport for subways and buses.',
          '往復航空券の目安です。空港で交通カードのT-moneyを買ってチャージしておきましょう。',
        ),
        route: L(
          '하네다→김포 직항 (HND→GMP 2시간 30분)',
          'Direct flight Haneda → Gimpo (HND→GMP, 2h 30m)',
          '羽田→金浦 直行便（HND→GMP 2時間30分）',
        ),
        flight: {
          airline: ANA,
          flightNumber: 'NH863',
          departureCode: 'HND',
          arrivalCode: 'GMP',
          departureTime: '10:50',
          terminal: 'T3',
        },
      },
      {
        place: 'myeongdong',
        time: '15:00',
        title: L('명동 호텔 체크인', 'Myeongdong Hotel Check-in', '明洞のホテルにチェックイン'),
        transport: 'train',
        category: 'hotel',
        cost: 422000,
        currency: 'KRW',
        memo: L(
          '호텔 3박 약 420,000원 + 지하철 약 2,000원. 구글 지도는 한국에서 도보 길찾기가 제한될 수 있으니 네이버 지도도 설치해 두세요.',
          'Hotel 3 nights ~₩420,000 + subway ~₩2,000. Walking directions on Google Maps can be limited in Korea, so install Naver Map too.',
          'ホテル3泊 約420,000ウォン + 地下鉄 約2,000ウォン。韓国ではGoogleマップの徒歩ルート案内が制限されることがあるので、NAVERマップも入れておきましょう。',
        ),
        route: L(
          '공항철도 AREX + 지하철 4호선 (김포공항→서울역→명동 35분)',
          'AREX + Subway Line 4 (Gimpo Airport → Seoul Station → Myeongdong, 35m)',
          '空港鉄道AREX + 地下鉄4号線（金浦空港→ソウル駅→明洞 35分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 3 },
      },
      {
        place: 'myeongdong',
        time: '18:00',
        title: L(
          '명동 길거리 음식 · 화장품 쇼핑',
          'Myeongdong Street Food & K-Beauty Shopping',
          '明洞の屋台グルメ・コスメショッピング',
        ),
        transport: 'walk',
        category: 'shopping',
        cost: 90000,
        currency: 'KRW',
        memo: L(
          '저녁과 간식 약 30,000원 + 화장품 약 60,000원. 즉시 환급 매장에서는 여권을 보여 주면 부가세를 바로 빼 줘요.',
          'Dinner & snacks ~₩30,000 + cosmetics ~₩60,000. Show your passport at instant tax-refund shops to get VAT deducted right at checkout.',
          '夕食とおやつ 約30,000ウォン + コスメ 約60,000ウォン。即時還付の店ではパスポートを見せるとその場で免税になります。',
        ),
        route: L('도보 (명동거리 주변)', 'Walk (around Myeongdong Shopping Street)', '徒歩（明洞通り周辺）'),
      },
    ],
  },
  {
    theme: L('경복궁 · 서촌 · N서울타워', 'Gyeongbokgung · Seochon · N Seoul Tower', '景福宮・西村・Nソウルタワー'),
    stops: [
      {
        place: 'gyeongbokgung',
        time: '09:40',
        title: L(
          '경복궁 한복 산책 · 수문장 교대식',
          'Gyeongbokgung Palace in Hanbok & Guard Changing',
          '景福宮で韓服さんぽ・守門将交代式',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 22000,
        currency: 'KRW',
        memo: L(
          '한복 대여 약 20,000원 + 지하철 약 2,000원. 한복을 입으면 입장이 무료예요. 화요일은 쉬는 날이니 일정을 바꿀 때 주의하세요.',
          'Hanbok rental ~₩20,000 + subway ~₩2,000. Palace admission is free when wearing hanbok. Note that Gyeongbokgung is closed on Tuesdays.',
          '韓服レンタル 約20,000ウォン + 地下鉄 約2,000ウォン。韓服を着ていると入場無料です。火曜日は休館なので、日程を変えるときは注意しましょう。',
        ),
        route: L(
          '지하철 4호선 + 3호선 (명동→충무로→경복궁 15분)',
          'Subway Line 4 + Line 3 (Myeongdong → Chungmuro → Gyeongbokgung, 15m)',
          '地下鉄4号線 + 3号線（明洞→忠武路→景福宮 15分）',
        ),
      },
      {
        place: 'gyeongbokgung',
        time: '12:30',
        title: L(
          '서촌 삼계탕 점심 · 통인시장',
          'Samgyetang Lunch in Seochon & Tongin Market',
          '西村で参鶏湯ランチ・通仁市場',
        ),
        transport: 'walk',
        category: 'food',
        cost: 20000,
        currency: 'KRW',
        memo: L(
          '점심시간에는 줄이 기니 조금 일찍 가세요. 식사 뒤에는 한옥 골목과 작은 카페를 둘러봐요.',
          'Arrive a bit early to beat the lunchtime queue, then wander the hanok alleys and cozy indie cafes afterward.',
          '昼どきは行列ができるので少し早めに。食後は韓屋の路地と小さなカフェをめぐりましょう。',
        ),
        route: L('도보 (경복궁→서촌 10분)', 'Walk (Gyeongbokgung → Seochon, 10m)', '徒歩（景福宮→西村 10分）'),
      },
      {
        place: 'n_seoul_tower',
        time: '17:30',
        title: L('N서울타워 노을과 야경', 'N Seoul Tower Sunset & Night View', 'Nソウルタワーの夕日と夜景'),
        transport: 'bus',
        category: 'sightseeing',
        cost: 28000,
        currency: 'KRW',
        memo: L(
          '전망대 약 26,000원 + 버스 약 2,000원. 주말 저녁 케이블카는 오래 기다릴 수 있으니 남산순환버스도 확인해 보세요.',
          'Observatory ~₩26,000 + bus ~₩2,000. Weekend evening cable-car queues can be long, so the Namsan Sunhwan shuttle bus is a great alternative.',
          '展望台 約26,000ウォン + バス 約2,000ウォン。週末の夜のケーブルカーは待ち時間が長いので、南山循環バスも確認してみましょう。',
        ),
        route: L(
          '지하철 3호선 + 남산순환버스 01A (경복궁→충무로→N서울타워 35분)',
          'Subway Line 3 + Namsan Bus 01A (Gyeongbokgung → Chungmuro → N Seoul Tower, 35m)',
          '地下鉄3号線 + 南山循環バス01A（景福宮→忠武路→Nソウルタワー 35分）',
        ),
      },
      {
        place: 'myeongdong',
        time: '20:30',
        title: L(
          '명동 복귀 · 치킨과 맥주',
          'Return to Myeongdong for Fried Chicken & Beer',
          '明洞に戻ってチキンとビール',
        ),
        transport: 'walk',
        category: 'food',
        cost: 25000,
        currency: 'KRW',
        memo: L(
          '한국식 치맥으로 하루를 마무리해요. 남산에서 명동까지는 내리막이라 걷기 편해요.',
          'Cap off the day with Korean chimaek (fried chicken & beer). The walk downhill from Namsan back to Myeongdong is easy and scenic.',
          '韓国流の「チメク」で一日を締めくくり。南山から明洞までは下り坂で歩きやすいです。',
        ),
        route: L(
          '도보 (N서울타워→명동 25분)',
          'Walk (N Seoul Tower → Myeongdong, 25m)',
          '徒歩（Nソウルタワー→明洞 25分）',
        ),
      },
    ],
  },
  {
    theme: L('강남 · 코엑스 · 홍대', 'Gangnam · COEX · Hongdae', '江南・COEX・弘大'),
    stops: [
      {
        place: 'gangnam',
        time: '10:40',
        title: L(
          '코엑스 별마당 도서관 · 봉은사',
          'COEX Starfield Library & Bongeunsa Temple',
          'COEXのピョルマダン図書館・奉恩寺',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 2000,
        currency: 'KRW',
        memo: L(
          '도서관과 사찰 모두 무료로 둘러볼 수 있어요. 빌딩 숲 사이의 봉은사 대불이 사진 명소예요.',
          'Both the library and temple are free to visit. Bongeunsa\'s giant Buddha framed against skyscrapers makes a striking photo.',
          '図書館もお寺も無料で見学できます。高層ビルを背にした奉恩寺の大仏が撮影スポットです。',
        ),
        route: L(
          '지하철 4호선 + 2호선 (명동→사당→삼성 45분)',
          'Subway Line 4 + Line 2 (Myeongdong → Sadang → Samseong, 45m)',
          '地下鉄4号線 + 2号線（明洞→舎堂→三成 45分）',
        ),
      },
      {
        place: 'gangnam',
        time: '12:40',
        title: L('강남역 한우 점심 · 카페', 'Hanwoo Beef Lunch & Cafe in Gangnam', '江南駅で韓牛ランチ・カフェ'),
        transport: 'train',
        category: 'food',
        cost: 37000,
        currency: 'KRW',
        memo: L(
          '점심 특선 약 28,000원 + 카페 약 7,000원 + 지하철 약 2,000원. 점심에는 같은 가게라도 훨씬 저렴한 메뉴가 있어요.',
          'Lunch special ~₩28,000 + cafe ~₩7,000 + subway ~₩2,000. Many high-end restaurants offer much better value on their midday lunch sets.',
          'ランチ 約28,000ウォン + カフェ 約7,000ウォン + 地下鉄 約2,000ウォン。昼は同じ店でもずっとお得なメニューがあります。',
        ),
        route: L(
          '지하철 2호선 (삼성→강남 7분)',
          'Subway Line 2 (Samseong → Gangnam, 7m)',
          '地下鉄2号線（三成→江南 7分）',
        ),
      },
      {
        place: 'hongdae',
        time: '15:40',
        title: L('홍대 카페 · 편집숍 구경', 'Hongdae Cafes & Boutique Hopping', '弘大でカフェ・雑貨店めぐり'),
        transport: 'train',
        category: 'shopping',
        cost: 42000,
        currency: 'KRW',
        memo: L(
          '카페와 쇼핑 약 40,000원 + 지하철 약 2,000원. 옆 동네 연남동 숲길도 산책하기 좋아요.',
          'Cafes & shopping ~₩40,000 + subway ~₩2,000. Nearby Yeonnam-dong\'s Gyeongui Line Forest Park is also lovely for a stroll.',
          'カフェと買い物 約40,000ウォン + 地下鉄 約2,000ウォン。隣の延南洞の並木道も散歩にぴったりです。',
        ),
        route: L(
          '지하철 2호선 (강남→홍대입구 40분)',
          'Subway Line 2 (Gangnam → Hongik Univ., 40m)',
          '地下鉄2号線（江南→弘大入口 40分）',
        ),
      },
      {
        place: 'hongdae',
        time: '18:30',
        title: L(
          '홍대 거리 공연 · 삼겹살 저녁',
          'Hongdae Street Busking & Samgyeopsal Dinner',
          '弘大の路上ライブ・サムギョプサル',
        ),
        transport: 'walk',
        category: 'food',
        cost: 25000,
        currency: 'KRW',
        memo: L(
          '레드로드 주변에서 저녁마다 버스킹이 열려요. 고깃집은 2인분부터 주문하는 곳이 많아요.',
          'Catch live street performances along Hongdae Red Road most evenings. Note that many Korean BBQ spots require a 2-serving minimum.',
          'レッドロード周辺では毎晩のように路上ライブが開かれます。焼肉店は2人前からの注文が多いです。',
        ),
        route: L(
          '도보 (홍대입구역→홍대 레드로드 8분)',
          'Walk (Hongik Univ. Station → Hongdae Red Road, 8m)',
          '徒歩（弘大入口駅→弘大レッドロード 8分）',
        ),
      },
      {
        place: 'myeongdong',
        time: '21:00',
        title: L('명동 호텔 복귀', 'Return to Myeongdong Hotel', '明洞のホテルへ戻る'),
        transport: 'train',
        category: 'move',
        cost: 2000,
        currency: 'KRW',
        memo: L(
          '내일은 귀국일이에요. 선물과 액체류는 위탁 수하물 가방에 미리 옮겨 담으세요.',
          'Tomorrow is departure day—pack souvenirs and liquids into your checked suitcase tonight.',
          '明日は帰国日です。お土産と液体は預け荷物のかばんに移しておきましょう。',
        ),
        route: L(
          '지하철 2호선 + 4호선 (홍대입구→동대문역사문화공원→명동 30분)',
          'Subway Line 2 + Line 4 (Hongik Univ. → Dongdaemun History & Culture Park → Myeongdong, 30m)',
          '地下鉄2号線 + 4号線（弘大入口→東大門歴史文化公園→明洞 30分）',
        ),
      },
    ],
  },
  {
    theme: L('김포 → 하네다 → 귀가', 'Gimpo → Haneda → Home', '金浦 → 羽田 → 帰宅'),
    stops: [
      {
        place: 'gmp',
        time: '10:00',
        title: L(
          '김포국제공항 · 출국 수속과 면세점',
          'Gimpo Airport · Departure & Duty-Free',
          '金浦国際空港・出国手続きと免税店',
        ),
        transport: 'train',
        category: 'move',
        cost: 32000,
        currency: 'KRW',
        memo: L(
          '지하철 약 2,000원 + 선물 약 30,000원. 세금 환급은 짐을 부치기 전에 키오스크에서 먼저 처리하세요.',
          'Subway ~₩2,000 + souvenirs ~₩30,000. Process any tax-refund receipts at the kiosk before checking your luggage.',
          '地下鉄 約2,000ウォン + お土産 約30,000ウォン。免税の払い戻しは荷物を預ける前にキオスクで手続きを。',
        ),
        route: L(
          '지하철 4호선 + 공항철도 AREX (명동→서울역→김포공항 35분)',
          'Subway Line 4 + AREX (Myeongdong → Seoul Station → Gimpo Airport, 35m)',
          '地下鉄4号線 + 空港鉄道AREX（明洞→ソウル駅→金浦空港 35分）',
        ),
      },
      {
        place: 'hnd',
        time: '14:20',
        title: L('하네다공항 도착 · 귀국', 'Arrive at Haneda Airport', '羽田空港に到着・帰国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'JPY',
        memo: RETURN_TO_JAPAN_MEMO,
        route: L(
          '김포→하네다 직항 (GMP→HND 2시간 15분)',
          'Direct flight Gimpo → Haneda (GMP→HND, 2h 15m)',
          '金浦→羽田 直行便（GMP→HND 2時間15分）',
        ),
        flight: {
          airline: ANA,
          flightNumber: 'NH864',
          departureCode: 'GMP',
          arrivalCode: 'HND',
          departureTime: '12:05',
        },
      },
      {
        place: 'tokyo_station',
        time: '15:50',
        title: L('도쿄역 도착 · 여행 끝!', 'Arrive at Tokyo Station · Trip Complete!', '東京駅に到着・旅の終わり！'),
        transport: 'train',
        category: 'move',
        cost: 700,
        currency: 'JPY',
        memo: L(
          '3박 4일 수고했어요! 티머니 잔액은 다음 한국 여행에서 쓸 수 있어요.',
          'Welcome home after 4 great days! Your remaining T-money balance stays valid for your next Korea trip.',
          '3泊4日お疲れさまでした！T-moneyの残額は次の韓国旅行でも使えます。',
        ),
        route: L(
          '도쿄 모노레일 + JR (하네다공항 제3터미널→하마마쓰초→도쿄역 25분)',
          'Tokyo Monorail + JR (Haneda Airport T3 → Hamamatsucho → Tokyo Station, 25m)',
          '東京モノレール + JR（羽田空港第3ターミナル→浜松町→東京駅 25分）',
        ),
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Busan and Gyeongju, 4 days, from Fukuoka                                    */
/* -------------------------------------------------------------------------- */

const BUSAN_GYEONGJU_DAYS: TemplateDay[] = [
  {
    theme: L('후쿠오카 → 김해 → 해운대', 'Fukuoka → Gimhae → Haeundae', '福岡 → 金海 → 海雲台'),
    stops: [
      {
        place: 'hakata',
        time: '08:30',
        title: L('하카타역 출발', 'Depart Hakata Station', '博多駅を出発'),
        transport: 'walk',
        category: 'move',
        cost: 0,
        currency: 'JPY',
        memo: L(
          '여권 · 지갑 · 휴대폰 마지막 확인! 간사이에서 출발한다면 이 일정과 다음 일정을 간사이공항으로 바꾸세요.',
          'Final check for passport, wallet, and phone! If departing from Kansai, swap this and the next stop to Kansai Airport.',
          'パスポート・財布・スマホを最終確認！関西から出発する場合は、この予定と次の予定を関西空港に変えてください。',
        ),
        route: L(
          '여행 출발지 (하카타역 기준)',
          'Trip starting point (based on Hakata Station)',
          '旅の出発地（博多駅を基準）',
        ),
      },
      {
        place: 'fuk_airport',
        time: '09:00',
        title: L(
          '후쿠오카 공항 도착 · 출국 수속',
          'Arrive at Fukuoka Airport & Check-in',
          '福岡空港に到着・出国手続き',
        ),
        transport: 'train',
        category: 'move',
        cost: 300,
        currency: 'JPY',
        memo: L(
          '지하철역은 국내선 쪽이에요. 무료 셔틀버스로 국제선 터미널까지 이동하는 시간을 잡아 두세요.',
          'The subway arrives at the Domestic Terminal—allow extra time for the free shuttle bus to the International Terminal.',
          '地下鉄の駅は国内線側です。無料シャトルバスで国際線ターミナルへ移動する時間を見込んでおきましょう。',
        ),
        route: L(
          '후쿠오카 지하철 공항선 (하카타→후쿠오카공항 5분)',
          'Fukuoka Subway Kuko Line (Hakata → Fukuoka Airport, 5m)',
          '福岡市地下鉄空港線（博多→福岡空港 5分）',
        ),
      },
      {
        place: 'pus',
        time: '12:10',
        title: L(
          '김해국제공항 도착 · 입국 심사',
          'Arrive at Gimhae Airport & Immigration',
          '金海国際空港に到着・入国審査',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 25000,
        currency: 'JPY',
        memo: flightMemo(
          '왕복 항공권 예상가예요. 간사이공항에서도 김해행 직항(약 1시간 30분)이 있어요.',
          'Estimated round-trip airfare. Direct flights to Gimhae (~1h 30m) also operate from Kansai Airport.',
          '往復航空券の目安です。関西空港からも金海行きの直行便（約1時間30分）があります。',
        ),
        route: L(
          '후쿠오카→김해 직항 (FUK→PUS 1시간)',
          'Direct flight Fukuoka → Gimhae (FUK→PUS, 1h)',
          '福岡→金海 直行便（FUK→PUS 1時間）',
        ),
        flight: {
          airline: AIR_BUSAN,
          flightNumber: 'BX143',
          departureCode: 'FUK',
          arrivalCode: 'PUS',
          departureTime: '11:10',
        },
      },
      {
        place: 'haeundae',
        time: '15:00',
        title: L(
          '해운대 호텔 체크인 · 해변 산책',
          'Haeundae Hotel Check-in & Beach Walk',
          '海雲台のホテルにチェックイン・ビーチさんぽ',
        ),
        transport: 'train',
        category: 'hotel',
        cost: 453000,
        currency: 'KRW',
        memo: L(
          '호텔 3박 약 450,000원 + 교통비 약 3,000원. 해변열차를 타면 청사포와 송정까지 바다를 보며 갈 수 있어요.',
          'Hotel 3 nights ~₩450,000 + transit ~₩3,000. Ride the Haeundae Beach Train for ocean views out to Cheongsapo and Songjeong.',
          'ホテル3泊 約450,000ウォン + 交通費 約3,000ウォン。海岸列車に乗れば青沙浦や松亭まで海を眺めながら行けます。',
        ),
        route: L(
          '부산김해경전철 + 부산 지하철 2호선 (공항→사상→해운대 1시간 10분)',
          'Busan-Gimhae LRT + Busan Subway Line 2 (Airport → Sasang → Haeundae, 1h 10m)',
          '釜山金海軽電鉄 + 釜山地下鉄2号線（空港→沙上→海雲台 1時間10分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 3 },
      },
      {
        place: 'haeundae',
        time: '18:30',
        title: L(
          '해운대 시장 회와 조개구이 저녁',
          'Sashimi & Grilled Shellfish at Haeundae Market',
          '海雲台市場で刺身と貝焼きのディナー',
        ),
        transport: 'walk',
        category: 'food',
        cost: 45000,
        currency: 'KRW',
        memo: L(
          '가격이 시세로 적힌 메뉴는 주문하기 전에 금액을 확인하세요.',
          'For dishes listed at market price, be sure to confirm the cost before ordering.',
          '「時価」と書かれたメニューは、注文前に値段を確認しましょう。',
        ),
        route: L(
          '도보 (해운대 해수욕장→해운대 시장 7분)',
          'Walk (Haeundae Beach → Haeundae Market, 7m)',
          '徒歩（海雲台ビーチ→海雲台市場 7分）',
        ),
      },
    ],
  },
  {
    theme: L('감천문화마을 · 광안대교 야경', 'Gamcheon Culture Village & Gwangan Bridge', '甘川文化村・広安大橋の夜景'),
    stops: [
      {
        place: 'gamcheon',
        time: '10:40',
        title: L(
          '감천문화마을 골목 산책',
          'Explore Gamcheon Culture Village Alleys',
          '甘川文化村の路地さんぽ',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 15000,
        currency: 'KRW',
        memo: L(
          '교통비 약 4,000원 + 지도와 간식 약 11,000원. 어린 왕자 조형물 앞은 줄이 길어요. 주민이 사는 마을이니 조용히 둘러보세요.',
          'Transit ~₩4,000 + map & snacks ~₩11,000. Expect a line at the Little Prince statue, and please keep voices low in this residential neighborhood.',
          '交通費 約4,000ウォン + 地図とおやつ 約11,000ウォン。星の王子さまの像の前は行列ができます。住民が暮らす村なので静かに見学しましょう。',
        ),
        route: L(
          '부산 지하철 2호선 + 1호선 (해운대→서면→토성) + 마을버스 (1시간 15분)',
          'Busan Subway Line 2 + Line 1 (Haeundae → Seomyeon → Toseong) + Village Bus (1h 15m)',
          '釜山地下鉄2号線 + 1号線（海雲台→西面→土城）+ マウルバス（1時間15分）',
        ),
      },
      {
        place: 'busan_station',
        time: '13:30',
        title: L(
          '초량 이바구길 · 밀면 점심',
          'Choryang Ibagu-gil & Milmyeon Noodle Lunch',
          '草梁イバグキル・ミルミョンのランチ',
        ),
        transport: 'bus',
        category: 'food',
        cost: 12000,
        currency: 'KRW',
        memo: L(
          '밀면은 부산에서 시작된 시원한 밀가루 국수예요. 168계단에 오르면 부산항이 내려다보여요.',
          'Milmyeon is Busan\'s signature chilled wheat-noodle dish. Climb the 168 Stairs nearby for panoramic views over Busan Port.',
          'ミルミョンは釜山生まれの小麦の冷麺。168階段を上がると釜山港が見渡せます。',
        ),
        route: L(
          '시내버스 (감천문화마을→부산역 30분)',
          'City Bus (Gamcheon Culture Village → Busan Station, 30m)',
          '市内バス（甘川文化村→釜山駅 30分）',
        ),
      },
      {
        place: 'gwangalli',
        time: '17:30',
        title: L(
          '광안리 노을 · 광안대교 야경',
          'Gwangalli Sunset & Gwangan Bridge Night View',
          '広安里の夕暮れ・広安大橋の夜景',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 32000,
        currency: 'KRW',
        memo: L(
          '저녁 약 30,000원 + 지하철 약 2,000원. 토요일 밤에는 드론쇼가 열리기도 하니 공식 일정을 확인하세요.',
          'Dinner ~₩30,000 + subway ~₩2,000. Check the official schedule for the Saturday-night drone light show over the bay.',
          '夕食 約30,000ウォン + 地下鉄 約2,000ウォン。土曜の夜はドローンショーが開かれることもあるので、公式スケジュールを確認しましょう。',
        ),
        route: L(
          '부산 지하철 1호선 + 2호선 (부산역→서면→광안 35분)',
          'Busan Subway Line 1 + Line 2 (Busan Station → Seomyeon → Gwangan, 35m)',
          '釜山地下鉄1号線 + 2号線（釜山駅→西面→広安 35分）',
        ),
      },
      {
        place: 'haeundae',
        time: '20:40',
        title: L('해운대 호텔 복귀', 'Return to Haeundae Hotel', '海雲台のホテルへ戻る'),
        transport: 'train',
        category: 'move',
        cost: 2000,
        currency: 'KRW',
        memo: L(
          '내일은 경주 당일치기예요. 돌아오는 열차까지 미리 예매해 두면 마음이 편해요.',
          'Tomorrow is a day trip to Gyeongju—booking your return train ticket in advance gives peace of mind.',
          '明日は慶州へ日帰りです。帰りの列車まで予約しておくと安心です。',
        ),
        route: L(
          '부산 지하철 2호선 (광안→해운대 15분)',
          'Busan Subway Line 2 (Gwangan → Haeundae, 15m)',
          '釜山地下鉄2号線（広安→海雲台 15分）',
        ),
      },
    ],
  },
  {
    theme: L('천년 고도 경주 · 불국사와 동궁', 'Ancient Capital Gyeongju · Bulguksa & Donggung', '千年の古都 慶州・仏国寺と東宮'),
    stops: [
      {
        place: 'gyeongju',
        time: '10:40',
        title: L(
          '경주 불국사 · 다보탑과 석가탑',
          'Bulguksa Temple · Dabotap & Seokgatap Pagodas',
          '慶州 仏国寺・多宝塔と釈迦塔',
        ),
        transport: 'train',
        category: 'sightseeing',
        cost: 14000,
        currency: 'KRW',
        memo: L(
          '열차와 버스 약 14,000원, 불국사 입장은 무료예요. 여유가 있으면 석굴암까지 버스로 다녀와도 좋아요.',
          'Train & bus ~₩14,000; admission to Bulguksa is free. If you have time, take the bus up to Seokguram Grotto too.',
          '列車とバス 約14,000ウォン、仏国寺の拝観は無料です。時間があれば石窟庵までバスで足を延ばすのもおすすめ。',
        ),
        route: L(
          '동해선 열차 + 시내버스 (신해운대→경주역→불국사 1시간 50분)',
          'Donghae Line Train + City Bus (Sinhaeundae → Gyeongju Station → Bulguksa, 1h 50m)',
          '東海線の列車 + 市内バス（新海雲台→慶州駅→仏国寺 1時間50分）',
        ),
      },
      {
        place: 'gyeongju_wolji',
        time: '14:00',
        title: L(
          '황리단길 점심 · 대릉원과 첨성대',
          'Hwangnidan-gil Lunch · Daereungwon & Cheomseongdae',
          '皇理団キルでランチ・大陵苑と瞻星台',
        ),
        transport: 'bus',
        category: 'food',
        cost: 23000,
        currency: 'KRW',
        memo: L(
          '점심과 카페 약 18,000원 + 천마총 약 3,000원 + 버스 약 2,000원. 십원빵과 황남빵이 인기 간식이에요.',
          'Lunch & cafe ~₩18,000 + Cheonmachong Tomb ~₩3,000 + bus ~₩2,000. 10-won coin bread and Hwangnam red-bean pastries are local favorites.',
          '昼食とカフェ 約18,000ウォン + 天馬塚 約3,000ウォン + バス 約2,000ウォン。10ウォンパンと皇南パンが人気のおやつです。',
        ),
        route: L(
          '시내버스 (불국사→대릉원 40분)',
          'City Bus (Bulguksa → Daereungwon, 40m)',
          '市内バス（仏国寺→大陵苑 40分）',
        ),
      },
      {
        place: 'gyeongju_wolji',
        time: '18:40',
        title: L(
          '동궁과 월지 야경',
          'Donggung Palace & Wolji Pond Night View',
          '東宮と月池の夜景',
        ),
        transport: 'walk',
        category: 'sightseeing',
        cost: 3000,
        currency: 'KRW',
        memo: L(
          '입장료 약 3,000원. 해가 지고 조명이 켜지면 연못에 누각이 거울처럼 비쳐요.',
          'Admission ~₩3,000. Once the evening lights come on after dusk, the pavilions reflect like a mirror on the still pond.',
          '入場料 約3,000ウォン。日が沈んで明かりがともると、池に楼閣が鏡のように映ります。',
        ),
        route: L(
          '도보 (첨성대→동궁과 월지 10분)',
          'Walk (Cheomseongdae → Donggung Palace & Wolji Pond, 10m)',
          '徒歩（瞻星台→東宮と月池 10分）',
        ),
      },
      {
        place: 'haeundae',
        time: '21:40',
        title: L('해운대로 복귀', 'Return to Haeundae', '海雲台へ戻る'),
        transport: 'train',
        category: 'move',
        cost: 14000,
        currency: 'KRW',
        memo: L(
          '저녁 열차는 편수가 적으니 시각을 꼭 확인하세요. 놓쳤다면 KTX로 부산역까지 가는 방법도 있어요.',
          'Evening trains are infrequent, so double-check departure times. If you miss one, you can take the KTX to Busan Station instead.',
          '夜の列車は本数が少ないので時刻を必ず確認しましょう。逃したらKTXで釜山駅まで行く方法もあります。',
        ),
        route: L(
          '시내버스 + 동해선 열차 (동궁과 월지→경주역→신해운대 1시간 40분)',
          'City Bus + Donghae Line Train (Donggung & Wolji → Gyeongju Station → Sinhaeundae, 1h 40m)',
          '市内バス + 東海線の列車（東宮と月池→慶州駅→新海雲台 1時間40分）',
        ),
      },
    ],
  },
  {
    theme: L('김해 → 후쿠오카 → 귀가', 'Gimhae → Fukuoka → Home', '金海 → 福岡 → 帰宅'),
    stops: [
      {
        place: 'pus',
        time: '10:00',
        title: L(
          '김해국제공항 · 출국 수속과 면세점',
          'Gimhae Airport · Departure & Duty-Free',
          '金海国際空港・出国手続きと免税店',
        ),
        transport: 'train',
        category: 'move',
        cost: 33000,
        currency: 'KRW',
        memo: L(
          '교통비 약 3,000원 + 선물 약 30,000원. 세금 환급은 짐을 부치기 전에 키오스크에서 먼저 처리하세요. 김치처럼 국물이 있는 식품은 위탁 수하물로 부쳐요.',
          'Transit ~₩3,000 + souvenirs ~₩30,000. Complete tax refunds at the kiosk before bag drop, and pack liquid-heavy foods like kimchi in checked luggage.',
          '交通費 約3,000ウォン + お土産 約30,000ウォン。免税の払い戻しは荷物を預ける前にキオスクで手続きを。キムチなど汁気のある食品は預け荷物に入れましょう。',
        ),
        route: L(
          '부산 지하철 2호선 + 부산김해경전철 (해운대→사상→공항 1시간 10분)',
          'Busan Subway Line 2 + Busan-Gimhae LRT (Haeundae → Sasang → Airport, 1h 10m)',
          '釜山地下鉄2号線 + 釜山金海軽電鉄（海雲台→沙上→空港 1時間10分）',
        ),
      },
      {
        place: 'fuk_airport',
        time: '13:00',
        title: L('후쿠오카 공항 도착 · 귀국', 'Arrive at Fukuoka Airport', '福岡空港に到着・帰国'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'JPY',
        memo: RETURN_TO_JAPAN_MEMO,
        route: L(
          '김해→후쿠오카 직항 (PUS→FUK 55분)',
          'Direct flight Gimhae → Fukuoka (PUS→FUK, 55m)',
          '金海→福岡 直行便（PUS→FUK 55分）',
        ),
        flight: {
          airline: AIR_BUSAN,
          flightNumber: 'BX144',
          departureCode: 'PUS',
          arrivalCode: 'FUK',
          departureTime: '12:05',
        },
      },
      {
        place: 'hakata',
        time: '14:10',
        title: L('하카타역 도착 · 여행 끝!', 'Arrive at Hakata Station · Trip Complete!', '博多駅に到着・旅の終わり！'),
        transport: 'train',
        category: 'move',
        cost: 300,
        currency: 'JPY',
        memo: L(
          '3박 4일 수고했어요! 다음에는 하카타항에서 배를 타고 부산에 가 보는 것도 좋아요.',
          'Welcome home after 4 great days! Next time, try crossing to Busan by ferry from Hakata Port.',
          '3泊4日お疲れさまでした！次は博多港から船で釜山へ渡るのもおすすめです。',
        ),
        route: L(
          '후쿠오카 지하철 공항선 (후쿠오카공항→하카타 5분)',
          'Fukuoka Subway Kuko Line (Fukuoka Airport → Hakata, 5m)',
          '福岡市地下鉄空港線（福岡空港→博多 5分）',
        ),
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Jeju, 4 days, once around the island                                        */
/* -------------------------------------------------------------------------- */

const JEJU_DAYS: TemplateDay[] = [
  {
    theme: L('김포 → 제주 · 애월 해안도로', 'Gimpo → Jeju & Aewol Coastal Road', '金浦 → 済州・涯月海岸道路'),
    stops: [
      { ...LEAVE_HOME, time: '07:20' },
      {
        place: 'gmp',
        time: '08:20',
        title: L(
          '김포공항 국내선 · 탑승 수속',
          'Gimpo Airport Domestic · Check-in',
          '金浦空港 国内線・搭乗手続き',
        ),
        transport: 'train',
        category: 'move',
        cost: 2000,
        currency: 'KRW',
        memo: L(
          '국내선도 신분증이 꼭 필요해요. 일본에서 온다면 하네다·간사이→김포로 입국해 바로 갈아탈 수 있어요.',
          'Photo ID (or passport) is required even for domestic flights. Travelers arriving from Haneda or Kansai into Gimpo can transfer right here.',
          '国内線でも身分証（パスポート）が必要です。日本からは羽田・関西→金浦で入国してそのまま乗り継げます。',
        ),
        route: L(
          '공항철도 AREX (서울역→김포공항 23분)',
          'AREX Airport Railroad (Seoul Station → Gimpo Airport, 23m)',
          '空港鉄道AREX（ソウル駅→金浦空港 23分）',
        ),
      },
      {
        place: 'cju',
        time: '10:50',
        title: L(
          '제주공항 도착 · 렌터카 인수',
          'Arrive at Jeju Airport & Rental Car Pickup',
          '済州空港に到着・レンタカー受け取り',
        ),
        transport: 'flight',
        category: 'flight',
        cost: 330000,
        currency: 'KRW',
        memo: flightMemo(
          '왕복 항공권 약 130,000원 + 렌터카 4일 약 200,000원(예상가). 렌터카 회사 셔틀버스를 타고 차고지로 이동해요.',
          'Round-trip flight ~₩130,000 + 4-day car rental ~₩200,000 (estimate). Take your rental company\'s shuttle bus to the pickup depot.',
          '往復航空券 約130,000ウォン + レンタカー4日 約200,000ウォン（目安）。レンタカー会社のシャトルバスで営業所へ移動します。',
        ),
        route: L(
          '김포→제주 직항 (GMP→CJU 1시간 10분)',
          'Direct flight Gimpo → Jeju (GMP→CJU, 1h 10m)',
          '金浦→済州 直行便（GMP→CJU 1時間10分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE1211',
          departureCode: 'GMP',
          arrivalCode: 'CJU',
          departureTime: '09:40',
        },
      },
      {
        place: 'aewol',
        time: '13:00',
        title: L(
          '애월 해안 드라이브 · 고기국수 점심',
          'Aewol Coastal Drive & Pork Noodle Lunch',
          '涯月の海岸ドライブ・コギククスのランチ',
        ),
        transport: 'car',
        category: 'sightseeing',
        cost: 20000,
        currency: 'KRW',
        memo: L(
          '점심 약 11,000원 + 바다 전망 카페 약 9,000원. 한담 해안산책로를 따라 걸으면 물빛이 특히 예뻐요.',
          'Lunch ~₩11,000 + ocean-view cafe ~₩9,000. Stroll along the Handam Coastal Walk for crystal-clear turquoise water views.',
          '昼食 約11,000ウォン + 海の見えるカフェ 約9,000ウォン。漢潭海岸散策路を歩くと海の色が特にきれいです。',
        ),
        route: L(
          '렌터카 · 애월해안로 (제주공항→애월 40분)',
          'Rental Car · Aewol Coastal Rd (Jeju Airport → Aewol, 40m)',
          'レンタカー・涯月海岸路（済州空港→涯月 40分）',
        ),
      },
      {
        place: 'seogwipo',
        time: '17:00',
        title: L(
          '중문 호텔 체크인 · 흑돼지 저녁',
          'Jungmun Hotel Check-in & Black Pork BBQ',
          '中文のホテルにチェックイン・黒豚ディナー',
        ),
        transport: 'car',
        category: 'hotel',
        cost: 335000,
        currency: 'KRW',
        memo: L(
          '호텔 2박 약 300,000원 + 저녁 약 35,000원. 흑돼지는 멜젓에 찍어 먹는 것이 제주식이에요.',
          'Hotel 2 nights ~₩300,000 + dinner ~₩35,000. Dip grilled Jeju black pork into warm meljeot (anchovy sauce) like a local.',
          'ホテル2泊 約300,000ウォン + 夕食 約35,000ウォン。黒豚はカタクチイワシの塩辛「メルジョッ」につけるのが済州流です。',
        ),
        route: L(
          '렌터카 · 일주서로 (애월→한림→중문 1시간)',
          'Rental Car · Iljuseo-ro (Aewol → Hallim → Jungmun, 1h)',
          'レンタカー・一周西路（涯月→翰林→中文 1時間）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 2 },
      },
    ],
  },
  {
    theme: L('한라산 · 서귀포 중문', 'Hallasan & Seogwipo Jungmun', '漢拏山・西帰浦 中文'),
    stops: [
      {
        place: 'hallasan_eorimok',
        time: '09:00',
        title: L(
          '한라산 어승생악 가벼운 트레킹',
          'Easy Trek up Hallasan Eoseungsaengak',
          '漢拏山・御乗生岳の軽いトレッキング',
        ),
        transport: 'car',
        category: 'sightseeing',
        cost: 2000,
        currency: 'KRW',
        memo: L(
          '주차료 약 2,000원. 왕복 1시간 정도의 짧은 코스예요. 백록담까지 오르려면 탐방 예약을 하고 하루를 통째로 비우세요.',
          'Parking ~₩2,000. A short ~1-hour round-trip trail. If you want to hike all the way to Baengnokdam Crater, book a trail permit and set aside a full day.',
          '駐車料金 約2,000ウォン。往復1時間ほどの短いコースです。白鹿潭まで登るなら探訪予約をして丸一日あけておきましょう。',
        ),
        route: L(
          '렌터카 · 1100도로 (중문→어리목 40분)',
          'Rental Car · 1100 Road (Jungmun → Eorimok, 40m)',
          'レンタカー・1100道路（中文→御里牧 40分）',
        ),
      },
      {
        place: 'seogwipo',
        time: '13:00',
        title: L(
          '갈치조림 점심 · 주상절리대',
          'Braised Hairtail Lunch & Jusangjeolli Cliffs',
          '太刀魚の煮付けランチ・柱状節理帯',
        ),
        transport: 'car',
        category: 'food',
        cost: 27000,
        currency: 'KRW',
        memo: L(
          '점심 약 25,000원 + 주상절리 입장료 약 2,000원. 육각기둥 절벽에 부딪히는 파도를 전망대에서 볼 수 있어요.',
          'Lunch ~₩25,000 + cliff admission ~₩2,000. Watch ocean waves crash dramatically against hexagonal volcanic basalt columns from the overlook.',
          '昼食 約25,000ウォン + 柱状節理の入場料 約2,000ウォン。六角形の岩柱に打ちつける波を展望台から眺められます。',
        ),
        route: L(
          '렌터카 · 1100도로 (어리목→중문 40분)',
          'Rental Car · 1100 Road (Eorimok → Jungmun, 40m)',
          'レンタカー・1100道路（御里牧→中文 40分）',
        ),
      },
      {
        place: 'seogwipo',
        time: '15:30',
        title: L(
          '천제연폭포 · 중문색달해변 산책',
          'Cheonjeyeon Falls & Jungmun Saekdal Beach',
          '天帝淵瀑布・中文セクタル海岸さんぽ',
        ),
        transport: 'car',
        category: 'sightseeing',
        cost: 2500,
        currency: 'KRW',
        memo: L(
          '폭포 입장료 약 2,500원. 해변은 파도가 세서 물놀이보다 산책과 노을 감상에 어울려요.',
          'Waterfall admission ~₩2,500. Surf can be strong here, making the beach best for coastal walks and sunset views.',
          '滝の入場料 約2,500ウォン。海岸は波が高いので、海水浴より散歩と夕日を楽しむのに向いています。',
        ),
        route: L(
          '렌터카 (중문관광단지 안 10분)',
          'Rental Car (within Jungmun Tourist Complex, 10m)',
          'レンタカー（中文観光団地内 10分）',
        ),
      },
    ],
  },
  {
    theme: L('성산일출봉 · 동쪽 해안', 'Seongsan Ilchulbong & East Coast', '城山日出峰・東海岸'),
    stops: [
      {
        place: 'seongsan',
        time: '11:00',
        title: L('성산일출봉 오르기', 'Climb Seongsan Ilchulbong (Sunrise Peak)', '城山日出峰に登る'),
        transport: 'car',
        category: 'sightseeing',
        cost: 5000,
        currency: 'KRW',
        memo: L(
          '입장료 약 5,000원. 정상까지 계단으로 25분쯤 걸려요. 쉬는 날이 있으니 방문 전에 운영일을 확인하세요.',
          'Admission ~₩5,000. The stairway climb to the crater rim takes about 25 minutes. Check regular closure days before visiting.',
          '入場料 約5,000ウォン。頂上まで階段で25分ほど。休みの日があるので、訪れる前に営業日を確認しましょう。',
        ),
        route: L(
          '렌터카 · 일주동로 (중문→서귀포→표선→성산 1시간 20분)',
          'Rental Car · Iljudong-ro (Jungmun → Seogwipo → Pyoseon → Seongsan, 1h 20m)',
          'レンタカー・一周東路（中文→西帰浦→表善→城山 1時間20分）',
        ),
      },
      {
        place: 'seongsan',
        time: '13:00',
        title: L('해녀의 집 해산물 점심', 'Seafood Lunch at Haenyeo\'s House', '海女の家で海鮮ランチ'),
        transport: 'walk',
        category: 'food',
        cost: 25000,
        currency: 'KRW',
        memo: L(
          '전복죽과 성게미역국이 대표 메뉴예요. 일출봉 아래 우뭇개 해안에서 해녀 물질 공연이 열리기도 해요.',
          'Abalone porridge and sea urchin seaweed soup are house favorites. You may also catch a live haenyeo (female diver) demonstration at the cove below the peak.',
          'アワビのお粥とウニのわかめスープが定番です。日出峰の下の海岸では海女の実演が見られることもあります。',
        ),
        route: L(
          '도보 (성산일출봉→성산항 주변 10분)',
          'Walk (Seongsan Ilchulbong → Seongsan Port area, 10m)',
          '徒歩（城山日出峰→城山港周辺 10分）',
        ),
      },
      {
        place: 'seongsan',
        time: '16:00',
        title: L(
          '성산 숙소 체크인 · 광치기해변 산책',
          'Seongsan Check-in & Gwangchigi Beach Walk',
          '城山の宿にチェックイン・クァンチギ海岸さんぽ',
        ),
        transport: 'car',
        category: 'hotel',
        cost: 150000,
        currency: 'KRW',
        memo: L(
          '호텔 1박 약 120,000원 + 저녁 약 30,000원. 썰물 때 드러나는 초록빛 바위와 일출봉을 한 장에 담아 보세요.',
          'Hotel 1 night ~₩120,000 + dinner ~₩30,000. At low tide, capture the mossy green tidal rocks with Seongsan Ilchulbong rising behind them.',
          'ホテル1泊 約120,000ウォン + 夕食 約30,000ウォン。干潮で現れる緑の岩と日出峰を一枚に収めてみましょう。',
        ),
        route: L(
          '렌터카 (성산항→광치기해변 7분)',
          'Rental Car (Seongsan Port → Gwangchigi Beach, 7m)',
          'レンタカー（城山港→クァンチギ海岸 7分）',
        ),
        hotel: { checkIn: '15:00', checkOut: '11:00', nights: 1 },
      },
    ],
  },
  {
    theme: L('함덕 해안 → 제주공항 → 귀가', 'Hamdeok Beach → Jeju Airport → Home', '咸徳の海岸 → 済州空港 → 帰宅'),
    stops: [
      {
        place: 'cju',
        time: '12:00',
        title: L(
          '함덕 해안 경유 · 렌터카 반납과 탑승 수속',
          'Stop at Hamdeok Beach · Car Return & Check-in',
          '咸徳の海岸に寄って車を返却・搭乗手続き',
        ),
        transport: 'car',
        category: 'move',
        cost: 50000,
        currency: 'KRW',
        memo: L(
          '주유비 약 30,000원 + 감귤 초콜릿 등 선물 약 20,000원. 함덕해수욕장에 들러 커피 한 잔 하고 공항으로 가요.',
          'Fuel ~₩30,000 + tangerine chocolates & souvenirs ~₩20,000. Pause at emerald Hamdeok Beach for a coffee before heading to the airport.',
          'ガソリン代 約30,000ウォン + みかんチョコなどのお土産 約20,000ウォン。咸徳海水浴場でコーヒーを一杯飲んでから空港へ。',
        ),
        route: L(
          '렌터카 · 일주동로 (성산→김녕→함덕→제주공항 1시간 20분)',
          'Rental Car · Iljudong-ro (Seongsan → Gimnyeong → Hamdeok → Jeju Airport, 1h 20m)',
          'レンタカー・一周東路（城山→金寧→咸徳→済州空港 1時間20分）',
        ),
      },
      {
        place: 'gmp',
        time: '14:40',
        title: L('김포공항 도착', 'Arrive at Gimpo Airport', '金浦空港に到着'),
        transport: 'flight',
        category: 'flight',
        cost: 0,
        currency: 'KRW',
        memo: flightMemo(
          '항공료는 Day 1 왕복 요금에 포함했어요. 바람이 강한 날은 지연이 잦으니 운항 정보를 확인하세요.',
          'Airfare is included in the Day 1 round-trip estimate. Jeju flights can be delayed on windy days, so keep an eye on flight status.',
          '航空券代はDay 1の往復料金に含めています。風の強い日は遅れやすいので、運航情報を確認しましょう。',
        ),
        route: L(
          '제주→김포 직항 (CJU→GMP 1시간 10분)',
          'Direct flight Jeju → Gimpo (CJU→GMP, 1h 10m)',
          '済州→金浦 直行便（CJU→GMP 1時間10分）',
        ),
        flight: {
          airline: KOREAN_AIR,
          flightNumber: 'KE1222',
          departureCode: 'CJU',
          arrivalCode: 'GMP',
          departureTime: '13:30',
        },
      },
      {
        place: 'home',
        time: '15:50',
        title: L(
          '서울 우리 집 도착 · 여행 끝!',
          'Arrive Home in Seoul · Trip Complete!',
          'ソウルの自宅に到着・旅の終わり！',
        ),
        transport: 'train',
        category: 'move',
        cost: 2000,
        currency: 'KRW',
        memo: L(
          '3박 4일 수고했어요! 제주 한 바퀴를 모두 돌았어요. 다음엔 우도와 마라도에도 가 보세요.',
          'Welcome home after circling all of Jeju in 4 days! Next time, add a ferry ride out to Udo or Marado Island.',
          '3泊4日お疲れさまでした！済州島をぐるりと一周しました。次は牛島と馬羅島にも行ってみましょう。',
        ),
        route: L(
          '공항철도 AREX (김포공항→서울역 23분)',
          'AREX Airport Railroad (Gimpo Airport → Seoul Station, 23m)',
          '空港鉄道AREX（金浦空港→ソウル駅 23分）',
        ),
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Checklists                                                                  */
/* -------------------------------------------------------------------------- */

type ChecklistEntry = TemplateContent['checklist'][number];

const PASSPORT: ChecklistEntry = [
  'docs',
  L(
    '여권 (유효기간 확인 · 사본 준비)',
    'Passport (check validity & bring a copy)',
    'パスポート（有効期限の確認・コピーの用意）',
  ),
];
const TICKETS: ChecklistEntry = [
  'docs',
  L(
    '항공권 e-티켓 · 호텔 예약 확인서',
    'Flight e-tickets & hotel confirmations',
    '航空券のeチケット・ホテルの予約確認書',
  ),
];
const VISIT_JAPAN: ChecklistEntry = [
  'docs',
  L(
    '비짓재팬웹 등록 후 QR 캡처',
    'Register Visit Japan Web & save QR code',
    'Visit Japan Webの登録とQRコードの保存',
  ),
];
const INSURANCE: ChecklistEntry = [
  'docs',
  L('여행자 보험 가입', 'Travel insurance', '海外旅行保険に加入'),
];
const ESIM: ChecklistEntry = [
  'transit',
  L('eSIM 또는 포켓 와이파이', 'eSIM or pocket Wi-Fi', 'eSIMまたはポケットWi-Fi'),
];
const JAPAN_ADAPTER: ChecklistEntry = [
  'transit',
  L(
    '돼지코 110V 어댑터 · 충전기 · 보조배터리',
    'Type A (110V) plug adapter, charger & power bank',
    '110V用変換プラグ・充電器・モバイルバッテリー',
  ),
];
const IC_CARD: ChecklistEntry = [
  'transit',
  L('스이카 · 이코카 등 교통카드', 'IC transit card (Suica, ICOCA, etc.)', 'Suica・ICOCAなどの交通系ICカード'),
];
const SHOES: ChecklistEntry = [
  'clothes',
  L(
    '오래 걸어도 편한 운동화 · 여벌 양말',
    'Comfortable walking shoes & extra socks',
    '長く歩いても疲れない靴・替えの靴下',
  ),
];
const JAPAN_MONEY: ChecklistEntry = [
  'etc',
  L(
    '동전지갑 · 엔화 현금 · 해외결제 카드',
    'Coin pouch, JPY cash & travel-friendly card',
    '小銭入れ・日本円の現金・海外で使えるカード',
  ),
];
const ENTER_KOREA: ChecklistEntry = [
  'docs',
  L(
    'K-ETA · 전자 입국신고서 필요 여부 확인',
    'Check K-ETA / e-Arrival Card requirements',
    'K-ETA・電子入国申告書が必要か確認',
  ),
];
const T_MONEY: ChecklistEntry = [
  'transit',
  L(
    '티머니 교통카드 · 네이버 지도 앱',
    'T-money transit card & Naver Map app',
    'T-moneyカード・NAVERマップのアプリ',
  ),
];
const KOREA_ADAPTER: ChecklistEntry = [
  'transit',
  L(
    '220V용 C/SE 타입 어댑터 · 충전기 · 보조배터리',
    'Type C/F (220V) plug adapter, charger & power bank',
    '220V用C/SEタイプの変換プラグ・充電器・モバイルバッテリー',
  ),
];
const KOREA_MONEY: ChecklistEntry = [
  'etc',
  L(
    '원화 현금 · 해외결제 카드',
    'KRW cash & travel-friendly card',
    '韓国ウォンの現金・海外で使えるカード',
  ),
];
const EVENING_JACKET: ChecklistEntry = [
  'clothes',
  L('저녁용 얇은 겉옷', 'Light jacket for evenings', '夜用の薄手の上着'),
];
const SEA_BREEZE_JACKET: ChecklistEntry = [
  'clothes',
  L('바닷바람 대비 얇은 겉옷', 'Light jacket for coastal wind', '海風に備えた薄手の上着'),
];
const SUN_PROTECTION: ChecklistEntry = [
  'clothes',
  L('모자 · 선크림', 'Hat & sunscreen', '帽子・日焼け止め'),
];
const MEDICINE: ChecklistEntry = [
  'etc',
  L('상비약 · 접이식 우산', 'Personal medicine & folding umbrella', '常備薬・折りたたみ傘'),
];

/* -------------------------------------------------------------------------- */
/* Templates                                                                   */
/* -------------------------------------------------------------------------- */

const TEMPLATES: Record<TripTemplateId, TemplateContent> = {
  kyushu_7d: {
    startDate: '2027-04-08',
    days: KYUSHU_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      VISIT_JAPAN,
      INSURANCE,
      [
        'transit',
        L(
          'JR 북규슈 패스 5일권 예약 · 교환 정보',
          'JR Northern Kyushu 5-Day Pass booking & exchange info',
          'JR北九州レールパス5日券の予約・引き換え情報',
        ),
      ],
      ESIM,
      JAPAN_ADAPTER,
      [
        'clothes',
        L(
          '온천용 방수 파우치 · 작은 수건',
          'Waterproof pouch & small towel for onsen',
          '温泉用の防水ポーチ・小さなタオル',
        ),
      ],
      [
        'clothes',
        L(
          '아소산용 바람막이 · 얇은 겉옷',
          'Windbreaker & light layer for Mt. Aso',
          '阿蘇山用のウインドブレーカー・薄手の上着',
        ),
      ],
      SHOES,
      JAPAN_MONEY,
      MEDICINE,
    ],
  },
  tokyo_5d: {
    startDate: '2027-04-01',
    days: TOKYO_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      VISIT_JAPAN,
      INSURANCE,
      [
        'docs',
        L(
          '시부야 스카이 · 스카이트리 예약 확인서',
          'SHIBUYA SKY & Tokyo Skytree ticket confirmations',
          'SHIBUYA SKY・スカイツリーの予約確認書',
        ),
      ],
      [
        'transit',
        L(
          '가와구치코 고속버스 왕복 예약',
          'Round-trip highway bus booking for Kawaguchiko',
          '河口湖行き高速バスの往復予約',
        ),
      ],
      IC_CARD,
      ESIM,
      JAPAN_ADAPTER,
      [
        'clothes',
        L(
          '후지산 · 해변용 바람막이',
          'Windbreaker for Mt. Fuji & the coast',
          '富士山・海辺用のウインドブレーカー',
        ),
      ],
      SHOES,
      JAPAN_MONEY,
      MEDICINE,
    ],
  },
  osaka_4d: {
    startDate: '2027-04-01',
    days: OSAKA_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      VISIT_JAPAN,
      INSURANCE,
      [
        'transit',
        L(
          '라피트 왕복권 · 교통 패스 비교',
          'Rapi:t round-trip ticket & transit pass comparison',
          'ラピートの往復券・交通パスの比較',
        ),
      ],
      IC_CARD,
      ESIM,
      JAPAN_ADAPTER,
      EVENING_JACKET,
      SHOES,
      JAPAN_MONEY,
      MEDICINE,
    ],
  },
  hokkaido_5d: {
    startDate: '2027-07-08',
    days: HOKKAIDO_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      VISIT_JAPAN,
      INSURANCE,
      [
        'transit',
        L(
          '비에이 · 후라노 버스 투어 예약',
          'Biei & Furano day bus tour reservation',
          '美瑛・富良野バスツアーの予約',
        ),
      ],
      [
        'transit',
        L(
          '특급 호쿠토 지정석 왕복 예약',
          'Round-trip reserved seats on Limited Express Hokuto',
          '特急北斗の指定席を往復予約',
        ),
      ],
      IC_CARD,
      ESIM,
      JAPAN_ADAPTER,
      [
        'clothes',
        L(
          '일교차 대비 긴팔 겉옷',
          'Long-sleeve layer for cool evenings',
          '寒暖差に備えた長袖の上着',
        ),
      ],
      SUN_PROTECTION,
      SHOES,
      JAPAN_MONEY,
      [
        'etc',
        L(
          '디저트용 보냉백 · 벌레 퇴치제',
          'Insulated cooler bag for sweets & insect repellent',
          'スイーツ用の保冷バッグ・虫よけ',
        ),
      ],
      MEDICINE,
    ],
  },
  okinawa_4d: {
    startDate: '2027-05-13',
    days: OKINAWA_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      VISIT_JAPAN,
      INSURANCE,
      [
        'docs',
        L(
          '국제운전면허증 · 렌터카 예약 확인서',
          'International Driving Permit & car rental confirmation',
          '国際運転免許証・レンタカーの予約確認書',
        ),
      ],
      ESIM,
      JAPAN_ADAPTER,
      [
        'clothes',
        L('수영복 · 아쿠아슈즈', 'Swimwear & water shoes', '水着・マリンシューズ'),
      ],
      SUN_PROTECTION,
      SHOES,
      JAPAN_MONEY,
      MEDICINE,
    ],
  },
  chubu_4d: {
    startDate: '2027-04-15',
    days: CHUBU_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      VISIT_JAPAN,
      INSURANCE,
      [
        'transit',
        L(
          '다카야마 · 시라카와고 · 가나자와 버스 예약',
          'Bus reservations for Takayama, Shirakawa-go & Kanazawa',
          '高山・白川郷・金沢のバス予約',
        ),
      ],
      [
        'transit',
        L(
          '특급 히다 지정석 예약',
          'Reserved seat on Limited Express Hida',
          '特急ひだの指定席を予約',
        ),
      ],
      IC_CARD,
      ESIM,
      JAPAN_ADAPTER,
      [
        'clothes',
        L(
          '산골 마을용 따뜻한 겉옷',
          'Warm jacket for mountain towns',
          '山里用の暖かい上着',
        ),
      ],
      SHOES,
      JAPAN_MONEY,
      MEDICINE,
    ],
  },
  seoul_4d: {
    startDate: '2027-05-12',
    days: SEOUL_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      ENTER_KOREA,
      INSURANCE,
      T_MONEY,
      ESIM,
      KOREA_ADAPTER,
      EVENING_JACKET,
      SHOES,
      KOREA_MONEY,
      MEDICINE,
    ],
  },
  busan_gyeongju_4d: {
    startDate: '2027-05-13',
    days: BUSAN_GYEONGJU_DAYS,
    checklist: [
      PASSPORT,
      TICKETS,
      ENTER_KOREA,
      INSURANCE,
      [
        'transit',
        L(
          '부산↔경주 열차 승차권 예매',
          'Busan ↔ Gyeongju train tickets',
          '釜山↔慶州の列車のきっぷを予約',
        ),
      ],
      T_MONEY,
      ESIM,
      KOREA_ADAPTER,
      SEA_BREEZE_JACKET,
      SHOES,
      KOREA_MONEY,
      MEDICINE,
    ],
  },
  jeju_4d: {
    startDate: '2027-05-20',
    days: JEJU_DAYS,
    checklist: [
      [
        'docs',
        L(
          '신분증 · 여권 (국내선 탑승용)',
          'Photo ID or passport (for domestic flight)',
          '身分証・パスポート（国内線の搭乗用）',
        ),
      ],
      TICKETS,
      [
        'docs',
        L(
          '운전면허증 · 렌터카 예약 확인서',
          'Driver\'s license & car rental confirmation',
          '運転免許証・レンタカーの予約確認書',
        ),
      ],
      [
        'transit',
        L(
          '차량용 거치대 · 충전기 · 보조배터리',
          'Car phone mount, charger & power bank',
          '車載ホルダー・充電器・モバイルバッテリー',
        ),
      ],
      SEA_BREEZE_JACKET,
      SUN_PROTECTION,
      SHOES,
      KOREA_MONEY,
      MEDICINE,
    ],
  },
  blank: {
    title: L('나만의 한·일 여행', 'My Korea & Japan Trip', 'マイ日韓旅行'),
    subtitle: L('한국 · 일본 자유 일정', 'Custom Korea & Japan Itinerary', '韓国・日本フリープラン'),
    startDate: null,
    days: [{ theme: null, stops: [] }],
    checklist: [
      ['docs', L('여권', 'Passport', 'パスポート')],
      [
        'docs',
        L('항공권 · 숙소 예약 확인서', 'Flight & hotel confirmations', '航空券・宿の予約確認書'),
      ],
      ['transit', L('eSIM 또는 유심', 'eSIM or SIM card', 'eSIMまたはSIMカード')],
      ['etc', L('결제 카드 · 현금', 'Payment cards & cash', '決済カード・現金')],
    ],
  },
};

/** Templates for the picker: Japanese regions, Korean regions, then the empty trip. */
export const TRIP_TEMPLATES: (TripTemplateMeta &
  Required<Pick<TripTemplateMeta, 'country' | 'highlights'>>)[] = [
  {
    id: 'kyushu_7d',
    name: L('규슈 대표 투어', 'Kyushu Highlights', '九州ハイライト'),
    subtitle: L(
      '후쿠오카 · 구마모토 · 벳푸 6박 7일',
      'Fukuoka · Kumamoto · Beppu · 7 Days',
      '福岡・熊本・別府 6泊7日',
    ),
    direction: 'kr-to-jp',
    days: TEMPLATES.kyushu_7d.days.length,
    country: 'japan',
    highlights: L(
      '하카타 · 구마모토성 · 아소산 · 벳푸 지옥온천 · 유후인 · 다자이후 · 후쿠오카타워',
      'Hakata · Kumamoto Castle · Mt. Aso · Beppu Hells · Yufuin · Dazaifu · Fukuoka Tower',
      '博多・熊本城・阿蘇山・別府地獄めぐり・由布院・太宰府・福岡タワー',
    ),
  },
  {
    id: 'tokyo_5d',
    name: L('도쿄 · 간토 대표 투어', 'Tokyo & Kanto Highlights', '東京・関東ハイライト'),
    subtitle: L(
      '도쿄 · 가마쿠라 · 후지산 4박 5일',
      'Tokyo · Kamakura · Mt. Fuji · 5 Days',
      '東京・鎌倉・富士山 4泊5日',
    ),
    direction: 'kr-to-jp',
    days: TEMPLATES.tokyo_5d.days.length,
    country: 'japan',
    highlights: L(
      '신주쿠 · 아사쿠사 · 도쿄타워 · 가마쿠라 · 시부야 · 하코네/후지산',
      'Shinjuku · Asakusa · Tokyo Tower · Kamakura · Shibuya · Hakone/Mt. Fuji',
      '新宿・浅草・東京タワー・鎌倉・渋谷・箱根/富士山',
    ),
  },
  {
    id: 'osaka_4d',
    name: L(
      '오사카 · 교토 · 나라 대표 투어',
      'Osaka, Kyoto & Nara Highlights',
      '大阪・京都・奈良ハイライト',
    ),
    subtitle: L(
      '간사이 미식과 고도 산책 3박 4일',
      'Kansai Food & Ancient Capitals · 4 Days',
      '関西グルメと古都さんぽ 3泊4日',
    ),
    direction: 'kr-to-jp',
    days: TEMPLATES.osaka_4d.days.length,
    country: 'japan',
    highlights: L(
      '도톤보리 · 기요미즈데라 · 후시미이나리 · 아라시야마 · 나라공원 · 오사카성',
      'Dotonbori · Kiyomizu-dera · Fushimi Inari · Arashiyama · Nara Park · Osaka Castle',
      '道頓堀・清水寺・伏見稲荷・嵐山・奈良公園・大阪城',
    ),
  },
  {
    id: 'hokkaido_5d',
    name: L('홋카이도 대표 투어', 'Hokkaido Highlights', '北海道ハイライト'),
    subtitle: L(
      '삿포로 · 비에이 · 하코다테 4박 5일',
      'Sapporo · Biei · Hakodate · 5 Days',
      '札幌・美瑛・函館 4泊5日',
    ),
    direction: 'kr-to-jp',
    days: TEMPLATES.hokkaido_5d.days.length,
    country: 'japan',
    highlights: L(
      '삿포로 오도리 · 오타루 운하 · 비에이/후라노 · 하코다테 야경',
      'Sapporo Odori · Otaru Canal · Biei/Furano · Hakodate Night View',
      '札幌大通・小樽運河・美瑛/富良野・函館の夜景',
    ),
  },
  {
    id: 'okinawa_4d',
    name: L('오키나와 대표 투어', 'Okinawa Highlights', '沖縄ハイライト'),
    subtitle: L(
      '나하와 에메랄드 바다 3박 4일',
      'Naha & Emerald Coast · 4 Days',
      '那覇とエメラルドの海 3泊4日',
    ),
    direction: 'kr-to-jp',
    days: TEMPLATES.okinawa_4d.days.length,
    country: 'japan',
    highlights: L(
      '국제거리 · 슈리성 · 아메리칸 빌리지 · 츄라우미 수족관 · 만좌모',
      'Kokusai-dori · Shuri Castle · American Village · Churaumi Aquarium · Cape Manzamo',
      '国際通り・首里城・アメリカンビレッジ・美ら海水族館・万座毛',
    ),
  },
  {
    id: 'chubu_4d',
    name: L('나고야 · 주부 대표 투어', 'Nagoya & Chubu Highlights', '名古屋・中部ハイライト'),
    subtitle: L(
      '나고야 · 다카야마 · 가나자와 3박 4일',
      'Nagoya · Takayama · Kanazawa · 4 Days',
      '名古屋・高山・金沢 3泊4日',
    ),
    direction: 'kr-to-jp',
    days: TEMPLATES.chubu_4d.days.length,
    country: 'japan',
    highlights: L(
      '나고야성 · 다카야마 옛 거리 · 시라카와고 · 가나자와 겐로쿠엔',
      'Nagoya Castle · Takayama Old Town · Shirakawa-go · Kanazawa Kenroku-en',
      '名古屋城・高山の古い町並・白川郷・金沢 兼六園',
    ),
  },
  {
    id: 'seoul_4d',
    name: L('서울 · 수도권 대표 투어', 'Seoul Highlights', 'ソウル・首都圏ハイライト'),
    subtitle: L(
      '도쿄 출발, 궁궐과 쇼핑 3박 4일',
      'From Tokyo · Palaces & Shopping · 4 Days',
      '東京発、王宮とショッピング 3泊4日',
    ),
    direction: 'jp-to-kr',
    days: TEMPLATES.seoul_4d.days.length,
    country: 'korea',
    highlights: L(
      '명동 · 경복궁 · N서울타워 · 강남 · 홍대',
      'Myeongdong · Gyeongbokgung · N Seoul Tower · Gangnam · Hongdae',
      '明洞・景福宮・Nソウルタワー・江南・弘大',
    ),
  },
  {
    id: 'busan_gyeongju_4d',
    name: L('부산 · 경주 대표 투어', 'Busan & Gyeongju Highlights', '釜山・慶州ハイライト'),
    subtitle: L(
      '후쿠오카 출발, 바다와 천년 고도 3박 4일',
      'From Fukuoka · Beaches & Ancient History · 4 Days',
      '福岡発、海と千年の古都 3泊4日',
    ),
    direction: 'jp-to-kr',
    days: TEMPLATES.busan_gyeongju_4d.days.length,
    country: 'korea',
    highlights: L(
      '해운대 · 감천문화마을 · 광안리 · 경주 불국사 · 동궁과 월지',
      'Haeundae · Gamcheon Culture Village · Gwangalli · Bulguksa · Donggung & Wolji',
      '海雲台・甘川文化村・広安里・慶州 仏国寺・東宮と月池',
    ),
  },
  {
    id: 'jeju_4d',
    name: L('제주도 일주 대표 투어', 'Jeju Island Road Trip', '済州島一周ハイライト'),
    subtitle: L(
      '김포 출발, 렌터카로 한 바퀴 3박 4일',
      'From Gimpo · Scenic Island Loop by Car · 4 Days',
      '金浦発、レンタカーで一周 3泊4日',
    ),
    direction: 'jp-to-kr',
    days: TEMPLATES.jeju_4d.days.length,
    country: 'korea',
    highlights: L(
      '애월 해안 · 한라산 · 서귀포 중문 · 성산일출봉',
      'Aewol Coast · Hallasan · Seogwipo Jungmun · Seongsan Ilchulbong',
      '涯月海岸・漢拏山・西帰浦 中文・城山日出峰',
    ),
  },
  {
    id: 'blank',
    name: L('빈 여행으로 초기화', 'Start Blank Trip', '白紙の旅行にリセット'),
    subtitle: L(
      '빈 일정에서 처음부터 만들기',
      'Build your itinerary from scratch',
      '白紙のスケジュールから自由に作成',
    ),
    direction: 'custom',
    days: TEMPLATES.blank.days.length,
    country: 'custom',
    highlights: L(
      '가고 싶은 곳을 직접 추가',
      'Add the destinations you want to visit',
      '行きたい場所を自由に追加',
    ),
  },
];

/* -------------------------------------------------------------------------- */
/* Building trips                                                              */
/* -------------------------------------------------------------------------- */

function toItem(day: number, index: number, stop: Stop, locale: Locale): ItineraryItem {
  const location = [...PRESET_LOCATIONS, ...TEMPLATE_PLACES].find(({ id }) => id === stop.place);
  if (!location) throw new Error(`Unknown template place: ${stop.place}`);

  const item: ItineraryItem = {
    id: `day${day}-${index + 1}`,
    day,
    time: stop.time,
    title: stop.title[locale],
    locationName: localizedName(location, locale),
    region: location.region,
    coords: [...location.coords],
    lat: location.lat,
    lng: location.lng,
    googleQuery: location.googleQuery,
    routeSummary: stop.route[locale],
    transport: stop.transport,
    category: stop.category,
    cost: stop.cost,
    currency: stop.currency,
    memo: stop.memo[locale],
    completed: false,
  };
  if (stop.flight) item.flightMeta = { ...stop.flight, airline: stop.flight.airline[locale] };
  if (stop.hotel) item.hotelMeta = { ...stop.hotel };
  return item;
}

function toIsoDate(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

function today(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return toIsoDate(year, month - 1, day + days);
}

/** A fresh trip from a template, with all of its text in the given language. */
export function createTripFromTemplate(templateId: TripTemplateId, locale: Locale = 'ko'): TripData {
  const meta = TRIP_TEMPLATES.find(({ id }) => id === templateId);
  if (!meta) throw new Error(`Unknown trip template: ${templateId}`);
  const { title, subtitle, startDate: fixedStart, days, checklist } = TEMPLATES[templateId];
  const startDate = fixedStart ?? today();
  const dayThemes = Object.fromEntries(
    days.flatMap(({ theme }, index) => (theme ? [[index + 1, theme[locale]]] : [])),
  );

  return {
    title: (title ?? meta.name)[locale],
    subtitle: (subtitle ?? meta.subtitle)[locale],
    startDate,
    endDate: addDays(startDate, days.length - 1),
    dayCount: days.length,
    dayThemes,
    exchangeRate: DEFAULT_EXCHANGE_RATE,
    items: days.flatMap(({ stops }, dayIndex) =>
      stops.map((stop, index) => toItem(dayIndex + 1, index, stop, locale)),
    ),
    checklist: checklist.map(([category, text], index) => ({
      id: `check-${index + 1}`,
      text: text[locale],
      category,
      checked: false,
    })),
  };
}

/** What a first visit starts with: one empty day and a short checklist. */
export function createDefaultTrip(locale: Locale = 'ko'): TripData {
  return createTripFromTemplate('blank', locale);
}
