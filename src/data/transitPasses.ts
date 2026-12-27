import type {
  CameraFocusPreset,
  ItineraryItem,
  Locale,
  TransportType,
  TripData,
} from '../types/trip';
import { toKRW } from '../utils/storage';
import { getItemLatLng } from '../utils/streetRouting';

export type TransitPassCategory = 'ic_card' | 'rail_pass';

export interface PassZonePolygon {
  id: string;
  label: Record<Locale, string>;
  /** True for Japan 10-card nationwide interoperable areas outside the card's home region. */
  isInteroperable?: boolean;
  /** Closed [lat, lng] ring in WGS84 degrees. */
  points: [number, number][];
}

export interface TransitPass {
  id: string;
  category: TransitPassCategory;
  country: 'korea' | 'japan';
  /** Signature card/pass accent color on 3D/2D maps and badges. */
  color: string;
  /** Secondary color for interoperable zones (Japan IC nationwide compatibility). */
  interopColor?: string;
  emoji: string;
  name: Record<Locale, string>;
  shortName: Record<Locale, string>;
  badge: string;
  priceSummary: Record<Locale, string>;
  /** Reference single-pass price for value comparison (0 for pay-as-you-go IC cards). */
  referenceCost: number;
  referenceCurrency: 'KRW' | 'JPY';
  focusPreset: CameraFocusPreset;
  /** Transport types this card/pass primarily covers on legs inside its zone. */
  coveredTransports: TransportType[];
  /** True if crossing between two distinct polygons in one ride is not allowed (Japan IC cards). */
  noCrossZoneTap?: boolean;
  summary: Record<Locale, string>;
  includedRules: Record<Locale, string[]>;
  caveats: Record<Locale, string[]>;
  officialUrl: string;
  /** Geographic coverage polygons (home/primary first, optional interoperable zones after). */
  zones: PassZonePolygon[];
  /** Corridor IDs from `DECORATIVE_CORRIDORS` to highlight on the 3D/2D map. */
  corridorIds?: string[];
}

type L3 = Record<Locale, string>;
const L = (ko: string, en: string, ja: string): L3 => ({ ko, en, ja });

/* -------------------------------------------------------------------------- */
/* Reusable Geographic Coverage Polygons ([lat, lng])                          */
/* -------------------------------------------------------------------------- */

const ZONE_KANTO_TOHOKU_IC: [number, number][] = [
  [35.02, 138.68], [35.30, 138.38], [36.25, 137.90], [37.95, 138.85],
  [38.55, 140.25], [38.62, 141.45], [36.55, 140.85], [35.42, 140.95],
  [34.92, 139.95], [34.90, 139.10],
];

const ZONE_KANSAI_WEST_IC: [number, number][] = [
  [34.05, 132.10], [34.72, 132.45], [35.62, 133.05], [35.75, 134.85],
  [36.68, 136.55], [36.45, 137.12], [35.42, 136.38], [34.55, 136.25],
  [33.62, 135.72], [33.75, 134.40], [34.25, 133.95], [34.10, 132.95],
];

const ZONE_KYUSHU_IC: [number, number][] = [
  [33.98, 130.88], [33.85, 131.65], [33.15, 131.95], [31.42, 131.52],
  [31.32, 130.28], [32.62, 129.68], [33.65, 129.88],
];

const ZONE_CHUBU_IC: [number, number][] = [
  [34.58, 136.32], [35.58, 136.38], [35.75, 137.55], [35.22, 139.05],
  [34.62, 138.95], [34.55, 137.45],
];

const ZONE_HOKKAIDO_IC: [number, number][] = [
  [41.68, 140.48], [42.08, 140.48], [42.12, 140.98], [41.72, 140.95],
];

const ZONE_SAPPORO_ASAHIKAWA_IC: [number, number][] = [
  [42.56, 141.35], [43.25, 140.82], [43.88, 142.15], [43.82, 142.65],
  [42.62, 141.92],
];

const ZONE_OKINAWA_MAIN: [number, number][] = [
  [26.08, 127.58], [26.88, 127.78], [26.86, 128.34], [26.12, 127.95],
];

const ZONE_OKINAWA_YUIRAIL: [number, number][] = [
  [26.18, 127.62], [26.27, 127.66], [26.27, 127.77], [26.19, 127.74],
];

const ZONE_KOREA_MAINLAND: [number, number][] = [
  [34.35, 126.10], [36.85, 125.95], [38.45, 126.55], [38.55, 128.75],
  [36.95, 129.58], [35.02, 129.35], [34.60, 127.85],
];

const ZONE_KOREA_JEJU: [number, number][] = [
  [33.16, 126.12], [33.58, 126.22], [33.56, 126.99], [33.20, 126.92],
];

const ZONE_SEOUL_CLIMATE: [number, number][] = [
  [37.42, 126.74], [37.71, 126.76], [37.71, 127.19], [37.42, 127.18],
];

const ZONE_JR_KYUSHU_NORTH: [number, number][] = [
  [33.96, 130.92], [33.75, 131.78], [33.00, 131.88], [32.68, 131.35],
  [32.66, 130.50], [32.66, 129.75], [33.48, 129.68], [33.72, 130.18],
];

const ZONE_JR_KYUSHU_ALL: [number, number][] = [
  [33.96, 130.92], [33.75, 131.78], [32.55, 131.88], [31.22, 131.48],
  [31.18, 130.22], [32.66, 129.68], [33.65, 129.88],
];

const ZONE_JR_KANSAI_WIDE: [number, number][] = [
  [34.25, 133.68], [35.58, 133.85], [35.74, 136.22], [35.35, 136.36],
  [34.55, 136.12], [33.42, 135.98], [33.62, 135.15], [34.20, 134.08],
];

const ZONE_JR_KANSAI_HIROSHIMA: [number, number][] = [
  [34.12, 132.08], [34.72, 132.25], [35.62, 133.95], [35.72, 136.20],
  [35.25, 136.32], [34.58, 136.02], [34.15, 135.12], [34.25, 133.85],
];

const ZONE_JR_TOKYO_WIDE: [number, number][] = [
  [34.62, 138.68], [35.62, 138.28], [36.98, 138.62], [37.05, 140.15],
  [36.35, 140.82], [34.88, 140.55], [34.85, 139.68],
];

const ZONE_JR_HOKKAIDO_ALL: [number, number][] = [
  [41.40, 139.85], [43.35, 140.15], [45.55, 141.55], [44.20, 145.35],
  [42.85, 145.15], [41.90, 143.35], [42.15, 141.20],
];

const ZONE_JR_ALL_HONSHU_SHIKOKU_KYUSHU: [number, number][] = [
  [31.18, 130.18], [33.65, 129.65], [35.65, 132.80], [37.45, 136.75],
  [41.38, 140.15], [41.45, 141.65], [38.20, 141.80], [35.40, 141.05],
  [34.45, 139.20], [33.35, 135.85], [32.68, 132.95], [31.22, 131.55],
];

/* -------------------------------------------------------------------------- */
/* Transit IC Cards & Rail Passes Catalog                                      */
/* -------------------------------------------------------------------------- */

const JP_INTEROP_ZONES: Record<string, PassZonePolygon> = {
  kanto: {
    id: 'interop-kanto',
    label: L('수도권·도호쿠 IC 상호이용', 'Kanto · Tohoku IC Interop', '首都圏・東北 IC相互利用'),
    isInteroperable: true,
    points: ZONE_KANTO_TOHOKU_IC,
  },
  kansai: {
    id: 'interop-kansai',
    label: L('간사이·서일본 IC 상호이용', 'Kansai · West JP IC Interop', '関西・西日本 IC相互利用'),
    isInteroperable: true,
    points: ZONE_KANSAI_WEST_IC,
  },
  kyushu: {
    id: 'interop-kyushu',
    label: L('규슈 IC 상호이용', 'Kyushu IC Interop', '九州 IC相互利用'),
    isInteroperable: true,
    points: ZONE_KYUSHU_IC,
  },
  chubu: {
    id: 'interop-chubu',
    label: L('나고야·주부 IC 상호이용', 'Nagoya · Chubu IC Interop', '名古屋・中部 IC相互利用'),
    isInteroperable: true,
    points: ZONE_CHUBU_IC,
  },
  sapporo: {
    id: 'interop-sapporo',
    label: L('삿포로·아사히카와 IC 상호이용', 'Sapporo IC Interop', '札幌・旭川 IC相互利用'),
    isInteroperable: true,
    points: ZONE_SAPPORO_ASAHIKAWA_IC,
  },
  hakodate: {
    id: 'interop-hakodate',
    label: L('하코다테 IC 상호이용', 'Hakodate IC Interop', '函館 IC相互利用'),
    isInteroperable: true,
    points: ZONE_HOKKAIDO_IC,
  },
  yuirail: {
    id: 'interop-yuirail',
    label: L('오키나와 유이레일 (IC 가능)', 'Okinawa Yui Rail (IC OK)', '沖縄ゆいレール（IC可）'),
    isInteroperable: true,
    points: ZONE_OKINAWA_YUIRAIL,
  },
};

export const TRANSIT_PASSES: TransitPass[] = [
  // =========================================================================
  // Transit IC Cards (교통카드 권역)
  // =========================================================================
  {
    id: 'jp_ic_suica_pasmo',
    category: 'ic_card',
    country: 'japan',
    color: '#16a34a',
    interopColor: '#22c55e',
    emoji: '🐧',
    name: L('Suica · PASMO (동일본 교통카드)', 'Suica · PASMO (East Japan IC)', 'Suica・PASMO（東日本IC）'),
    shortName: L('Suica·PASMO', 'Suica / PASMO', 'Suica・PASMO'),
    badge: 'IC',
    priceSummary: L('충전식 (보증금 ¥500 · 모바일 무료)', 'Prepaid (¥500 deposit · Apple Pay free)', 'チャージ式（デポジット¥500・モバイル無料）'),
    referenceCost: 0,
    referenceCurrency: 'JPY',
    focusPreset: 'kanto',
    coveredTransports: ['train', 'bus'],
    noCrossZoneTap: true,
    summary: L(
      '도쿄·간토·도호쿠 기본 교통카드이며, 일본 10대 전국 상호이용으로 오사카·규슈·삿포로·오키나와 유이레일까지 사용 가능합니다.',
      'Primary IC card for Tokyo & East Japan, also interoperable across Japan’s 10 nationwide IC networks including Osaka, Kyushu, Sapporo, and Okinawa Yui Rail.',
      '東京・関東・東北の定番ICカード。全国相互利用対応で大阪・九州・札幌・沖縄ゆいレールでも使えます。',
    ),
    includedRules: {
      ko: [
        '도쿄 JR·도쿄메트로·도에이·사철·버스·편의점·자판기 태그 결제',
        '전국 10대 IC 상호호환 (ICOCA·SUGOCA·Kitaca·TOICA 권역 및 유이레일)',
        'iPhone Apple 지갑에서 실물 없이 모바일 Suica/PASMO 즉시 발급',
      ],
      en: [
        'Tap-to-pay on Tokyo JR, Metro, Toei, private rails, buses, and convenience stores',
        'Nationwide 10-card interoperability (Kansai, Kyushu, Nagoya, Sapporo, Yui Rail)',
        'Instant Mobile Suica / PASMO issuance directly inside Apple Wallet',
      ],
      ja: [
        '東京のJR・メトロ・都営・私鉄・バス・コンビニ等でタッチ決済',
        '全国10種の交通系ICと相互利用（関西・九州・名古屋・札幌・ゆいレール）',
        'iPhoneのApple PayでモバイルSuica/PASMOを即時発行可能',
      ],
    },
    caveats: {
      ko: [
        '서로 다른 IC 권역 경계를 한 번에 통과 불가 (예: 도쿄→시즈오카·나고야 연속 태그 불가)',
        '신칸센은 일반 태그 불가 (SmartEX 등록 또는 별도 승차권 필요)',
        '오키나와 일반 시내버스는 OKICA 전용 (유이레일만 Suica 가능)',
      ],
      en: [
        'Cannot cross between separate IC regions in one trip (e.g. Tokyo → Shizuoka/Nagoya)',
        'Shinkansen requires separate ticket or SmartEX IC card linking',
        'Okinawa local buses use OKICA only (Suica works on Yui Rail only)',
      ],
      ja: [
        '異なるICエリアをまたぐ乗車は不可（例：東京→静岡・名古屋の連続利用不可）',
        '新幹線は通常のタッチ乗車不可（スマートEX紐付けまたは切符が必要）',
        '沖縄の路線バスはOKICA専用（ゆいレールのみSuica利用可）',
      ],
    },
    officialUrl: 'https://www.jreast.co.jp/multi/pass/suica.html',
    zones: [
      { id: 'suica-home', label: L('Suica · PASMO 본 권역 (간토·도호쿠)', 'Suica · PASMO Home Zone', 'Suica・PASMOエリア'), points: ZONE_KANTO_TOHOKU_IC },
      JP_INTEROP_ZONES.kansai,
      JP_INTEROP_ZONES.kyushu,
      JP_INTEROP_ZONES.chubu,
      JP_INTEROP_ZONES.sapporo,
      JP_INTEROP_ZONES.hakodate,
      JP_INTEROP_ZONES.yuirail,
    ],
    corridorIds: ['jp-tokyo-yamanote-metro', 'jp-tokyo-narita-rail', 'jp-keisei-skyliner', 'jp-tokyo-kamakura-rail', 'jp-tokaido-shonan-rail', 'jp-tokyo-bay-rail'],
  },
  {
    id: 'jp_ic_icoca',
    category: 'ic_card',
    country: 'japan',
    color: '#0284c7',
    interopColor: '#38bdf8',
    emoji: '🦆',
    name: L('ICOCA (간사이 · 서일본 교통카드)', 'ICOCA (Kansai & West Japan IC)', 'ICOCA（関西・西日本IC）'),
    shortName: L('이코카 ICOCA', 'ICOCA', 'ICOCA'),
    badge: 'IC',
    priceSummary: L('충전식 (보증금 ¥500 · 모바일 무료)', 'Prepaid (¥500 deposit · Apple Pay free)', 'チャージ式（デポジット¥500・モバイル無料）'),
    referenceCost: 0,
    referenceCurrency: 'JPY',
    focusPreset: 'kansai',
    coveredTransports: ['train', 'bus'],
    noCrossZoneTap: true,
    summary: L(
      '오사카·교토·고베·나라·히로시마·가나자와 기본 IC 카드이며, 전국 상호이용으로 도쿄·후쿠오카·삿포로에서도 그대로 사용됩니다.',
      'Primary IC card for Osaka, Kyoto, Kobe, Nara, Hiroshima & Kanazawa, interoperable nationwide across Tokyo, Kyushu, Nagoya, and Hokkaido.',
      '大阪・京都・神戸・奈良・広島・金沢の定番ICカード。全国相互利用で東京・福岡・札幌でもそのまま使えます。',
    ),
    includedRules: {
      ko: [
        '간사이공항(KIX)·오사카·교토·고베·나라 JR/사철/지하철/버스 전역 사용',
        '히로시마·오카야마·다카마쓰·가나자와 등 JR 서일본 주요 권역 지원',
        '전국 10대 IC 상호호환 (도쿄·규슈·나고야·삿포로·유이레일) + Apple Pay 지원',
      ],
      en: [
        'Covers Kansai Airport (KIX), Osaka, Kyoto, Kobe & Nara JR, private rails & buses',
        'Works across JR West hubs: Hiroshima, Okayama, Takamatsu & Kanazawa',
        'Nationwide 10-card interop (Tokyo, Kyushu, Nagoya, Sapporo, Yui Rail) + Apple Pay',
      ],
      ja: [
        '関西空港・大阪・京都・神戸・奈良のJR・私鉄・地下鉄・バスで利用可能',
        '広島・岡山・高松・金沢などJR西日本エリアを幅広くカバー',
        '全国相互利用（東京・九州・名古屋・札幌・ゆいレール）＆Apple Pay対応',
      ],
    },
    caveats: {
      ko: [
        '카드 환불은 JR 서일본 창구에서만 가능 (도쿄·규슈에서는 환불 불가)',
        '권역 경계(예: 교토→나고야, 히로시마→고쿠라) 연속 IC 태그 불가',
        '특급 하루카·라피트 등은 별도 특급권 필요',
      ],
      en: [
        'Physical card refunds are only available at JR West stations',
        'Cannot tap across IC region borders (e.g. Kyoto → Nagoya or Hiroshima → Kokura)',
        'Limited express trains (Haruka, Rapi:t) require a separate express surcharge ticket',
      ],
      ja: [
        '払い戻しはJR西日本の駅窓口のみ対応（東京や九州では不可）',
        'ICエリアをまたぐ乗車（例：京都→名古屋、広島→小倉）は不可',
        '特急はるか・ラピート等は別途特急券が必要',
      ],
    },
    officialUrl: 'https://www.westjr.co.jp/global/en/howto/icoca/',
    zones: [
      { id: 'icoca-home', label: L('ICOCA 본 권역 (간사이·서일본)', 'ICOCA Home Zone (Kansai/West)', 'ICOCAエリア（関西・西日本）'), points: ZONE_KANSAI_WEST_IC },
      JP_INTEROP_ZONES.kanto,
      JP_INTEROP_ZONES.kyushu,
      JP_INTEROP_ZONES.chubu,
      JP_INTEROP_ZONES.sapporo,
      JP_INTEROP_ZONES.hakodate,
      JP_INTEROP_ZONES.yuirail,
    ],
    corridorIds: ['jp-kansai-airport-rail', 'jp-kansai-commuter-rail', 'jp-osaka-usj-rail', 'jp-kosei-thunderbird'],
  },
  {
    id: 'jp_ic_sugoca',
    category: 'ic_card',
    country: 'japan',
    color: '#2563eb',
    interopColor: '#60a5fa',
    emoji: '🐸',
    name: L('SUGOCA · nimoca · 하야카켄 (규슈 IC)', 'SUGOCA · nimoca · Hayakaken (Kyushu IC)', 'SUGOCA・nimoca・はやかけん（九州IC）'),
    shortName: L('스고카·니모카', 'SUGOCA / nimoca', 'SUGOCA・nimoca'),
    badge: 'IC',
    priceSummary: L('충전식 (보증금 ¥500)', 'Prepaid (¥500 deposit)', 'チャージ式（デポジット¥500）'),
    referenceCost: 0,
    referenceCurrency: 'JPY',
    focusPreset: 'kyushu',
    coveredTransports: ['train', 'bus'],
    noCrossZoneTap: true,
    summary: L(
      '후쿠오카·구마모토·나가사키·오이타·벳푸·가고시마 등 규슈 주요 도시 전철·버스 IC 카드이며 일본 전국 상호이용을 지원합니다.',
      'Primary IC cards for Fukuoka, Kumamoto, Nagasaki, Beppu & Kagoshima rail/buses, interoperable across Japan’s 10 IC zones.',
      '福岡・熊本・長崎・別府・鹿児島など九州の鉄道・バス対応IC。全国相互利用にも対応します。',
    ),
    includedRules: {
      ko: [
        '후쿠오카 지하철·니시테쓰(다자이후)·JR 규슈 주요 구간 및 시내버스 사용',
        '구마모토 노면전차·벳푸/유후인 시내버스·나가사키 노면전차(nimoca) 호환',
        '전국 10대 IC 상호호환 (Suica·ICOCA 보유 시 규슈에서 바로 사용 가능)',
      ],
      en: [
        'Works on Fukuoka Subway, Nishitetsu (Dazaifu), major JR Kyushu lines & city buses',
        'Compatible with Kumamoto trams, Beppu buses & Nagasaki trams',
        'Full 10-card interop (existing Suica or ICOCA works seamlessly in Kyushu)',
      ],
      ja: [
        '福岡市地下鉄・西鉄（太宰府）・JR九州主要区間および路線バスで利用可',
        '熊本市電・別府バス・長崎電気軌道でも利用可能',
        '全国10種相互利用対応（手持ちのSuica・ICOCAもそのまま利用可）',
      ],
    },
    caveats: {
      ko: [
        '아소·유후인·구로카와 등 농어촌/산간 구간 일부 역·버스는 IC 미지원(현금·승차권 필요)',
        '후쿠오카·구마모토·가고시마·나가사키 등 규슈 내 소권역 간 연속 IC 승차 제한 주의',
        '신칸센·특급(유후인노모리/소닉)은 별도 승차권 또는 규슈 레일패스 필요',
      ],
      en: [
        'Some rural stations & mountain buses around Aso / Kurokawa do not accept IC cards',
        'Cannot tap continuously across separated Kyushu IC sub-areas in a single rail ride',
        'Shinkansen & limited expresses (Yufuin no Mori / Sonic) require separate tickets or pass',
      ],
      ja: [
        '阿蘇・黒川など山間部の一部駅・バスはIC非対応（現金・切符が必要）',
        '九州内の独立したICエリア間をまたぐ連続乗車は不可',
        '新幹線・特急（ゆふいんの森/ソニック）は別途乗車券またはレールパスが必要',
      ],
    },
    officialUrl: 'https://www.jrkyushu.co.jp/sugoca/',
    zones: [
      { id: 'sugoca-home', label: L('SUGOCA · 규슈 IC 본 권역', 'SUGOCA · Kyushu IC Zone', 'SUGOCA・九州ICエリア'), points: ZONE_KYUSHU_IC },
      JP_INTEROP_ZONES.kansai,
      JP_INTEROP_ZONES.kanto,
      JP_INTEROP_ZONES.chubu,
      JP_INTEROP_ZONES.sapporo,
      JP_INTEROP_ZONES.hakodate,
      JP_INTEROP_ZONES.yuirail,
    ],
    corridorIds: ['jp-fukuoka-subway', 'jp-dazaifu-rail', 'jp-nippo-east-kyushu'],
  },
  {
    id: 'jp_ic_kitaca_toica',
    category: 'ic_card',
    country: 'japan',
    color: '#0891b2',
    interopColor: '#22d3ee',
    emoji: '🐿️',
    name: L('Kitaca · TOICA (홋카이도 · 나고야 IC)', 'Kitaca · TOICA (Hokkaido & Nagoya IC)', 'Kitaca・TOICA（北海道・名古屋IC）'),
    shortName: L('키타카·토이카', 'Kitaca / TOICA', 'Kitaca・TOICA'),
    badge: 'IC',
    priceSummary: L('충전식 (보증금 ¥500)', 'Prepaid (¥500 deposit)', 'チャージ式（デポジット¥500）'),
    referenceCost: 0,
    referenceCurrency: 'JPY',
    focusPreset: 'hokkaido',
    coveredTransports: ['train', 'bus'],
    noCrossZoneTap: true,
    summary: L(
      '삿포로·오타루·아사히카와·하코다테(Kitaca)와 나고야·시즈오카(TOICA/manaca) 기본 IC 카드이며 전국 상호호환됩니다.',
      'Primary IC cards for Sapporo/Otaru/Hakodate (Kitaca) and Nagoya/Shizuoka (TOICA/manaca), with nationwide 10-card interop.',
      '札幌・小樽・旭川・函館（Kitaca）と名古屋・静岡（TOICA/manaca）のICカード。全国相互利用対応。',
    ),
    includedRules: {
      ko: [
        '신치토세공항 쾌속 에어포트 · 삿포로 지하철 · 오타루 · 아사히카와 · 하코다테 지원',
        '나고야 주부공항(메이테쓰) · 나고야 지하철 · 시즈오카 JR 도카이선 지원',
        '전국 10대 IC 상호호환 (기존 Suica·ICOCA로도 동일하게 이용 가능)',
      ],
      en: [
        'Covers New Chitose Airport Rapid, Sapporo Subway, Otaru, Asahikawa & Hakodate',
        'Covers Chubu Airport (Meitetsu), Nagoya Subway & Shizuoka JR Tokai lines',
        'Full 10-card interop (existing Suica / ICOCA works identically here)',
      ],
      ja: [
        '新千歳空港快速エアポート・札幌地下鉄・小樽・旭川・函館で利用可',
        '中部国際空港（名鉄）・名古屋市営地下鉄・静岡エリアに対応',
        '全国相互利用対応（手持ちのSuica・ICOCAもそのまま利用可）',
      ],
    },
    caveats: {
      ko: [
        '비에이·후라노·노보리베쓰·도야·구시로·아바시리 등 홋카이도 외곽 노선은 IC 미지원!',
        '삿포로권과 하코다테권 사이는 IC 연속 승차 불가 (레일패스 또는 종이 승차권 필요)',
        '다카야마·시라카와고 고속버스 등은 사전 예약·별도 티켓 필요',
      ],
      en: [
        'Rural Hokkaido lines (Biei, Furano, Toya, Kushiro, Abashiri) do NOT accept IC cards!',
        'Cannot tap continuously between Sapporo and Hakodate (buy paper ticket or Rail Pass)',
        'Takayama / Shirakawa-go highway buses require separate reservations',
      ],
      ja: [
        '美瑛・富良野・洞爺・釧路・網走など北海道の地方区間はIC非対応！',
        '札幌圏と函館圏の間はIC連続利用不可（切符またはレールパスが必要）',
        '高山・白川郷の高速バスは別途予約・乗車券が必要',
      ],
    },
    officialUrl: 'https://www.jrhokkaido.co.jp/kitaca/',
    zones: [
      { id: 'kitaca-sapporo', label: L('Kitaca 권역 (삿포로·오타루·아사히카와)', 'Kitaca (Sapporo · Asahikawa)', 'Kitaca（札幌・旭川）'), points: ZONE_SAPPORO_ASAHIKAWA_IC },
      { id: 'kitaca-hakodate', label: L('Kitaca 권역 (하코다테)', 'Kitaca (Hakodate)', 'Kitaca（函館）'), points: ZONE_HOKKAIDO_IC },
      { id: 'toica-chubu', label: L('TOICA · manaca 권역 (나고야·주부)', 'TOICA · manaca (Nagoya)', 'TOICA・manaca（名古屋）'), points: ZONE_CHUBU_IC },
      JP_INTEROP_ZONES.kanto,
      JP_INTEROP_ZONES.kansai,
      JP_INTEROP_ZONES.kyushu,
    ],
    corridorIds: ['jp-sapporo-otaru-rail', 'jp-hakodate-line'],
  },
  {
    id: 'jp_ic_okica',
    category: 'ic_card',
    country: 'japan',
    color: '#e11d48',
    interopColor: '#fb7185',
    emoji: '🌺',
    name: L('OKICA · 유이레일 (오키나와 교통카드)', 'OKICA · Yui Rail (Okinawa IC)', 'OKICA・ゆいレール（沖縄IC）'),
    shortName: L('오키카 OKICA', 'OKICA (Okinawa)', 'OKICA（沖縄）'),
    badge: 'IC',
    priceSummary: L('충전식 (보증금 ¥500 · 오키나와 전용)', 'Prepaid (¥500 deposit · Okinawa only)', 'チャージ式（デポジット¥500・沖縄専用）'),
    referenceCost: 0,
    referenceCurrency: 'JPY',
    focusPreset: 'okinawa',
    coveredTransports: ['train', 'bus'],
    summary: L(
      '오키나와 본섬 노선버스와 나하 유이레일에서 쓰는 지역 전용 카드입니다. 주의: Suica·ICOCA는 유이레일만 가능하고 버스는 불가합니다!',
      'Okinawa’s local IC card for island buses and Naha Yui Rail. Important: Suica/ICOCA work on Yui Rail ONLY, NOT on Okinawa local buses!',
      '沖縄本島の路線バスとゆいレールで使える地域専用IC。注意：Suica・ICOCAはゆいレールのみ対応で路線バスは不可！',
    ),
    includedRules: {
      ko: [
        '오키나와 본섬 주요 노선버스(나하·아메리칸빌리지·나고·츄라우미) 태그 결제',
        '나하공항 ↔ 국제거리 ↔ 슈리성 유이레일 모노레일 이용 가능',
        '유이레일은 신용카드 컨택리스(Visa/JCB 등) 및 Suica·ICOCA도 사용 가능',
      ],
      en: [
        'Works on Okinawa Main Island local buses (Naha, American Village, Nago, Churaumi)',
        'Covers Yui Rail Monorail (Naha Airport ↔ Kokusai-dori ↔ Shuri)',
        'Yui Rail also accepts Suica/ICOCA & contactless credit cards',
      ],
      ja: [
        '沖縄本島の主要路線バス（那覇・アメリカンビレッジ・名護・美ら海）で利用可',
        '那覇空港〜国際通り〜首里のゆいレールで利用可能',
        'ゆいレールはSuica・ICOCAやクレジットカードのタッチ決済にも対応',
      ],
    },
    caveats: {
      ko: [
        'OKICA는 오키나와 밖(도쿄·오사카·규슈 등)에서는 전혀 사용 불가',
        '반대로 Suica·ICOCA는 오키나와 일반 노선버스에서 사용 불가(현금·OKICA·컨택리스 필요)',
        '오키나와에는 JR 철도가 없어 JR 전국 패스 사용 불가',
      ],
      en: [
        'OKICA cannot be used outside Okinawa (not compatible with Tokyo/Osaka/Kyushu)',
        'Suica & ICOCA do NOT work on Okinawa local buses (use OKICA, cash, or contactless card)',
        'Okinawa has no JR railways — Japan Rail Pass cannot be used here',
      ],
      ja: [
        'OKICAは沖縄県外（東京・大阪・九州など）では利用不可',
        '逆にSuica・ICOCAは沖縄の一般路線バスでは利用不可（現金・OKICA等が必要）',
        '沖縄にはJR線がないためジャパン・レール・パスは利用不可',
      ],
    },
    officialUrl: 'https://info.okica.jp/',
    zones: [
      { id: 'okica-main', label: L('OKICA 권역 (오키나와 본섬 버스)', 'OKICA Zone (Okinawa Buses)', 'OKICAエリア（沖縄本島バス）'), points: ZONE_OKINAWA_MAIN },
      { id: 'okica-yui', label: L('유이레일 (Suica·ICOCA·OKICA 모두 가능)', 'Yui Rail (Suica/ICOCA/OKICA OK)', 'ゆいレール（全国IC・OKICA可）'), isInteroperable: true, points: ZONE_OKINAWA_YUIRAIL },
    ],
    corridorIds: ['jp-okinawa-yuirail'],
  },
  {
    id: 'kr_ic_tmoney',
    category: 'ic_card',
    country: 'korea',
    color: '#7c3aed',
    emoji: '💳',
    name: L('티머니 · 후불교통카드 (한국 전국 호환)', 'T-money · Korea Transit Card (Nationwide)', 'T-money・韓国交通カード（全国対応）'),
    shortName: L('티머니·후불교통', 'T-money / Transit', 'T-money・交通カード'),
    badge: 'KR',
    priceSummary: L('충전식 (카드 ₩3,000~) · 국내 후불교통카드', 'Prepaid (₩3,000~) · Korean postpaid card', 'チャージ式（₩3,000〜）・韓国後払いカード'),
    referenceCost: 0,
    referenceCurrency: 'KRW',
    focusPreset: 'korea',
    coveredTransports: ['train', 'bus'],
    summary: L(
      '서울·인천·부산·대구·대전·광주·제주 등 대한민국 전역의 지하철·시내버스·공항철도 일반열차와 환승 할인이 통합 적용됩니다.',
      'Works nationwide across South Korea on subways, city buses, Jeju buses, and AREX All-Stop trains with integrated transfer discounts.',
      'ソウル・仁川・釜山・大邱・大田・光州・済州など韓国全土の地下鉄・市内バス・空港鉄道一般列車で使えます。',
    ),
    includedRules: {
      ko: [
        '수도권·부산·대구·대전·광주 지하철 및 전국 시내·마을·광역버스 통합 환승',
        '인천공항철도(AREX) 일반열차·김포골드라인·제주 전 노선 시내버스 사용',
        '택시·편의점 결제 지원 (방한 외국인은 WOWPASS·티머니 카드 활용 추천)',
      ],
      en: [
        'Subways & city buses nationwide (Seoul, Busan, Daegu, Daejeon, Gwangju, Jeju)',
        'Covers AREX All-Stop Airport Rail, Gimpo Goldline & Jeju island buses',
        'Also works in taxis & convenience stores (WOWPASS recommended for visitors)',
      ],
      ja: [
        'ソウル・釜山・大邱・大田・光州の地下鉄および全国の路線バス・乗換割引対応',
        '仁川空港鉄道（AREX）一般列車・金浦ゴールドライン・済州バスでも利用可',
        'タクシー・コンビニ決済対応（訪韓旅行者にはWOWPASSも人気）',
      ],
    },
    caveats: {
      ko: [
        'KTX·SRT·무궁화·ITX 및 인천공항철도 직통열차는 별도 승차권 필요',
        '해외 발급 신용카드(Visa/Master)는 한국 지하철/버스 단말기 직접 태그 미지원(티머니 필요)',
        '시외·고속버스는 터미널/앱 예매 승차권(QR) 필요',
      ],
      en: [
        'KTX, SRT, ITX & AREX Express require separate reserved tickets (no tap-in)',
        'Foreign-issued Visa/Mastercard cannot tap directly on Korean transit gates (buy T-money)',
        'Intercity & express buses require QR/paper tickets from terminal or app',
      ],
      ja: [
        'KTX・SRT・ITX・AREX直通列車は別途乗車券が必要（タッチ乗車不可）',
        '海外発行のクレジットカードは韓国改札の直接タッチ非対応（T-money購入が必要）',
        '市外・高速バスはターミナルまたはアプリでの発券が必要',
      ],
    },
    officialUrl: 'https://pay.tmoney.co.kr/',
    zones: [
      { id: 'kr-tmoney-main', label: L('티머니 · 후불교통카드 전국 권역', 'T-money Nationwide Zone', 'T-money全国エリア'), points: ZONE_KOREA_MAINLAND },
      { id: 'kr-tmoney-jeju', label: L('제주 전 노선 버스 가능', 'Jeju Buses Included', '済州島バス利用可'), points: ZONE_KOREA_JEJU },
    ],
    corridorIds: ['kr-arex-rail', 'kr-seoul-metro', 'kr-busan-metro'],
  },
  {
    id: 'kr_ic_climate',
    category: 'ic_card',
    country: 'korea',
    color: '#0d9488',
    emoji: '🌿',
    name: L('기후동행카드 (서울 대중교통 무제한)', 'Climate Card (Seoul Unlimited Pass)', '気候同行カード（ソウル乗り放題）'),
    shortName: L('기후동행카드', 'Climate Card', '気候同行カード'),
    badge: 'SEOUL',
    priceSummary: L('단기권 1~7일 ₩5,000~₩20,000 · 30일 ₩62,000', 'Tourist 1–7d ₩5,000–₩20,000 · 30d ₩62,000', '短期1〜7日 ₩5,000〜₩20,000・30日 ₩62,000'),
    referenceCost: 15000,
    referenceCurrency: 'KRW',
    focusPreset: 'seoul',
    coveredTransports: ['train', 'bus'],
    summary: L(
      '서울 시내 지하철(1~9호선)·서울 시내/마을버스·김포공항 구간을 정액으로 무제한 이용하는 패스(관광객용 1·2·3·5·7일권 지원).',
      'Unlimited Seoul subways, Seoul buses & Gimpo Airport rail for a flat fee — ideal for Seoul-focused trips (1/2/3/5/7-day tourist passes).',
      'ソウル市内の地下鉄・バス・金浦空港区間が定額乗り放題のパス（旅行者向け1・2・3・5・7日券あり）。',
    ),
    includedRules: {
      ko: [
        '서울 구간 지하철(1~9호선·경의중앙·수인분당 일부) & 서울 면허 시내/마을버스 무제한',
        '김포공항역(5·9호선·공항철도) 및 인천공항역 하차 가능 (인천공항 승차는 불가)',
        '관광객용 1일(₩5,000)·3일(₩10,000)·5일(₩15,000)·7일권(₩20,000) 선택 가능',
      ],
      en: [
        'Unlimited Seoul Metro lines & Seoul city/village buses within the Seoul service area',
        'Covers Gimpo Airport & alighting at Incheon Airport (boarding at ICN not included)',
        'Short-term tourist options: 1d (₩5,000), 3d (₩10,000), 5d (₩15,000), 7d (₩20,000)',
      ],
      ja: [
        'ソウル市内区間の地下鉄およびソウル市内・マウルバスが乗り放題',
        '金浦空港駅利用可・仁川空港駅は下車のみ可（仁川空港からの乗車は不可）',
        '旅行者向け短期券：1日(₩5,000)・3日(₩10,000)・5日(₩15,000)・7日(₩20,000)',
      ],
    },
    caveats: {
      ko: [
        '신분당선·GTX·경기도/인천 버스·광역(빨간)버스·공항리무진 제외',
        '인천국제공항에서 서울로 출발할 때는 승차 불가 (별도 공항철도 티켓·티머니 필요)',
        '부산·경주·제주 등 서울 외 지방에서는 사용 불가',
      ],
      en: [
        'Excludes Shinbundang Line, GTX, Gyeonggi/Incheon buses, red express & airport limo buses',
        'Cannot board at Incheon Airport heading into Seoul (buy separate AREX ticket/T-money)',
        'Not valid outside Seoul (Busan, Gyeongju, Jeju, etc.)',
      ],
      ja: [
        '新盆唐線・GTX・京畿/仁川バス・広域バス・空港リムジンバスは対象外',
        '仁川国際空港からソウル行きへの乗車は不可（別途切符またはT-moneyが必要）',
        '釜山・慶州・済州などソウル以外の地域では利用不可',
      ],
    },
    officialUrl: 'https://english.seoul.go.kr/policy/transportation/climate-card/',
    zones: [
      { id: 'kr-climate-seoul', label: L('기후동행카드 권역 (서울 전역)', 'Climate Card Zone (Seoul)', '気候同行カードエリア（ソウル）'), points: ZONE_SEOUL_CLIMATE },
    ],
    corridorIds: ['kr-seoul-metro'],
  },

  // =========================================================================
  // Rail Passes (레일패스 이동 가능 범위)
  // =========================================================================
  {
    id: 'jp_jr_all',
    category: 'rail_pass',
    country: 'japan',
    color: '#dc2626',
    emoji: '🚅',
    name: L('JR 패스 전국판 (All-Japan Rail Pass)', 'Japan Rail Pass (All-Japan)', 'ジャパン・レール・パス（全国版）'),
    shortName: L('JR 전국 패스', 'JR Pass (All JP)', 'JR全国パス'),
    badge: 'JR ALL',
    priceSummary: L('7일 ¥50,000 · 14일 ¥80,000 · 21일 ¥100,000', '7d ¥50,000 · 14d ¥80,000 · 21d ¥100,000', '7日 ¥50,000・14日 ¥80,000・21日 ¥100,000'),
    referenceCost: 50000,
    referenceCurrency: 'JPY',
    focusPreset: 'all',
    coveredTransports: ['shinkansen', 'train'],
    summary: L(
      '홋카이도부터 규슈까지 일본 전역의 JR 신칸센·특급·재래선과 미야지마 페리를 무제한 이용하는 전국 레일패스입니다.',
      'Unlimited rides on JR Shinkansen, limited express, local JR trains & JR Miyajima Ferry nationwide from Hokkaido to Kyushu.',
      '北海道から九州まで日本全国のJR新幹線・特急・在来線とJR宮島フェリーが乗り放題の全国レールパス。',
    ),
    includedRules: {
      ko: [
        '도카이도·산요·규슈·호쿠리쿠·도호쿠·홋카이도 신칸센(히카리·사쿠라·하야부사 등) 무제한',
        '나리타 익스프레스(N\'EX)·하루카·도쿄 모노레일·야마노테선·JR 미야지마 페리 포함',
        '전국 장거리 다권역(예: 도쿄+간사이+히로시마+규슈/홋카이도) 이동 시 유리',
      ],
      en: [
        'Unlimited JR Shinkansen (Hikari, Sakura, Hayabusa, Kagayaki, etc.) & JR lines nationwide',
        'Includes Narita Express (N\'EX), Haruka, Tokyo Monorail, Yamanote Line & JR Miyajima Ferry',
        'Best value for multi-region long-distance trips (e.g. Tokyo + Kansai + Kyushu/Hokkaido)',
      ],
      ja: [
        '東海道・山陽・九州・北陸・東北・北海道新幹線（ひかり・さくら・はやぶさ等）乗り放題',
        '成田エクスプレス・はるか・東京モノレール・山手線・JR宮島フェリーも含む',
        '複数エリアをまたぐ長距離周遊旅行向け',
      ],
    },
    caveats: {
      ko: [
        '노조미(Nozomi)·미즈호(Mizuho) 탑승 시 별도 전용 추가 티켓 구매 필요',
        '사철(도쿄메트로·한큐·난카이·니시테쓰 등) 및 오키나와(JR 노선 없음) 제외',
        '단일 권역 여행(예: 규슈만, 간사이만)은 지역 패스나 개별 발권이 훨씬 저렴',
      ],
      en: [
        'Nozomi & Mizuho Shinkansen require an additional supplemental ticket',
        'Excludes private railways/subways (Tokyo Metro, Hankyu, Nankai) and Okinawa (no JR)',
        'For single-region trips (Kyushu-only or Kansai-only), regional passes are much cheaper',
      ],
      ja: [
        '「のぞみ」「みずほ」乗車には別途専用チケットの購入が必要',
        '私鉄・地下鉄（東京メトロ・阪急・南海等）および沖縄（JR線なし）は対象外',
        '単一エリア旅行はエリア別パスや個別購入の方が大幅に割安',
      ],
    },
    officialUrl: 'https://japanrailpass.net/',
    zones: [
      { id: 'jr-all-main', label: L('JR 전국 패스 (혼슈·시코쿠·규슈)', 'JR Pass (Honshu · Shikoku · Kyushu)', 'JR全国パス（本州・四国・九州）'), points: ZONE_JR_ALL_HONSHU_SHIKOKU_KYUSHU },
      { id: 'jr-all-hokkaido', label: L('JR 전국 패스 (홋카이도 포함)', 'JR Pass (Hokkaido Included)', 'JR全国パス（北海道含む）'), points: ZONE_JR_HOKKAIDO_ALL },
    ],
    corridorIds: [
      'jp-kyushu-shinkansen', 'jp-nagasaki-shinkansen', 'jp-nagasaki-conventional',
      'jp-nippo-east-kyushu', 'jp-hohi-line', 'jp-kyudai-yufuin',
      'jp-sanyo-shinkansen-kyushu', 'jp-kanmon-tunnel', 'jp-sanyo-tokaido-shinkansen',
      'jp-hokuriku-shinkansen', 'jp-kosei-thunderbird', 'jp-joetsu-shinkansen',
      'jp-tohoku-hokkaido-shinkansen', 'jp-seikan-tunnel', 'jp-hokkaido-shinkansen',
      'jp-hokuto-local-rail', 'jp-hakodate-line', 'jp-sapporo-otaru-rail',
      'jp-chuo-local-rail', 'jp-chuo-east-rail', 'jp-kansai-airport-rail',
      'jp-kansai-commuter-rail', 'jp-osaka-usj-rail', 'jp-tokyo-yamanote-metro',
      'jp-tokyo-narita-rail', 'jp-tokyo-kamakura-rail', 'jp-tokaido-shonan-rail',
      'jp-tokyo-bay-rail', 'jp-joban-local-rail', 'jp-nikko-local-rail',
    ],
  },
  {
    id: 'jp_jr_kyushu_north',
    category: 'rail_pass',
    country: 'japan',
    color: '#ea580c',
    emoji: '♨️',
    name: L('JR 북부규슈 레일패스 (Northern Kyushu)', 'JR Northern Kyushu Rail Pass', 'JR北部九州版レールパス'),
    shortName: L('북부규슈 패스', 'N. Kyushu Pass', '北部九州パス'),
    badge: 'JR-Q N',
    priceSummary: L('3일 ¥12,000 · 5일 ¥15,000', '3-day ¥12,000 · 5-day ¥15,000', '3日間 ¥12,000・5日間 ¥15,000'),
    referenceCost: 15000,
    referenceCurrency: 'JPY',
    focusPreset: 'kyushu',
    coveredTransports: ['shinkansen', 'train'],
    summary: L(
      '후쿠오카·구마모토·아소·벳푸·유후인·나가사키·고쿠라를 도는 규슈 인기 코스의 가성비 최강 패스입니다.',
      'Best-value rail pass for Fukuoka, Kumamoto, Aso, Beppu, Yufuin, Nagasaki & Kokura — covers Shinkansen & scenic express trains.',
      '福岡・熊本・阿蘇・別府・由布院・長崎・小倉を巡る九州定番ルートに最適な高コスパパス。',
    ),
    includedRules: {
      ko: [
        '규슈 신칸센(하카타↔구마모토) · 니시큐슈 신칸센(다케오온천↔나가사키) 탑승',
        '유후인노모리 · 소닉(하카타↔벳푸/오이타) · 아소보이 · 하우스텐보스 특급 포함',
        '지정석 최대 6회 무료 예약 (3일권/5일권 기준)',
      ],
      en: [
        'Covers Kyushu Shinkansen (Hakata–Kumamoto) & Nishi-Kyushu Shinkansen (Nagasaki)',
        'Includes Yufuin no Mori, Sonic (Beppu/Oita), Aso Boy! & Huis Ten Bosch expresses',
        'Includes up to 6 free reserved-seat bookings',
      ],
      ja: [
        '九州新幹線（博多〜熊本）・西九州新幹線（武雄温泉〜長崎）に乗車可能',
        'ゆふいんの森・ソニック（別府/大分）・あそぼーい！等の観光特急をカバー',
        '指定席6回まで無料予約可能',
      ],
    },
    caveats: {
      ko: [
        '하카타↔고쿠라 산요 신칸센은 JR서일본 구간이라 탑승 불가 (JR 재래선 소닉·쾌속 이용!)',
        '구마모토·오이타 이남(가고시마·미야자키)은 범위 밖 → 전규슈 패스 필요',
        '후쿠오카 지하철·니시테쓰(다자이후)·규슈 산코 버스(구로카와)는 별도 결제',
      ],
      en: [
        'Sanyo Shinkansen (Hakata–Kokura) is JR West — NOT covered (take JR Sonic/Rapid instead)',
        'South of Kumamoto & Oita (Kagoshima / Miyazaki) is excluded — use All Kyushu Pass',
        'Fukuoka Subway, Nishitetsu (Dazaifu) & highway buses (Kurokawa) are excluded',
      ],
      ja: [
        '山陽新幹線（博多〜小倉）はJR西日本区間のため乗車不可（特急ソニック等を利用）',
        '熊本・大分以南（鹿児島・宮崎）は対象外 → 全九州版パスが必要',
        '福岡市地下鉄・西鉄（太宰府）・高速バス（黒川温泉等）は対象外',
      ],
    },
    officialUrl: 'https://www.jrkyushu.co.jp/english/railpass/railpass.html',
    zones: [
      { id: 'jr-kyushu-north', label: L('JR 북부규슈 패스 범위 (구마모토·오이타 이북)', 'Northern Kyushu Pass Area', '北部九州パス利用エリア'), points: ZONE_JR_KYUSHU_NORTH },
    ],
    corridorIds: ['jp-kyushu-shinkansen', 'jp-nagasaki-shinkansen', 'jp-nagasaki-conventional', 'jp-hohi-line', 'jp-kyudai-yufuin', 'jp-nippo-east-kyushu'],
  },
  {
    id: 'jp_jr_kyushu_all',
    category: 'rail_pass',
    country: 'japan',
    color: '#d97706',
    emoji: '🌋',
    name: L('JR 전규슈 레일패스 (All Kyushu)', 'JR All Kyushu Rail Pass', 'JR全九州版レールパス'),
    shortName: L('전규슈 패스', 'All Kyushu Pass', '全九州パス'),
    badge: 'JR-Q ALL',
    priceSummary: L('3일 ¥22,000 · 5일 ¥24,000 · 7일 ¥26,000', '3d ¥22,000 · 5d ¥24,000 · 7d ¥26,000', '3日 ¥22,000・5日 ¥24,000・7日 ¥26,000'),
    referenceCost: 24000,
    referenceCurrency: 'JPY',
    focusPreset: 'kyushu',
    coveredTransports: ['shinkansen', 'train'],
    summary: L(
      '후쿠오카·구마모토·나가사키·벳푸·유후인에 더해 가고시마(사쿠라지마)·미야자키까지 규슈 전역을 종단하는 패스입니다.',
      'Covers ALL of Kyushu including Hakata–Kumamoto–Kagoshima Shinkansen, Nagasaki, Beppu, Yufuin, and Miyazaki.',
      '福岡・熊本・長崎・別府・由布院に加え、鹿児島・宮崎まで九州全土を網羅するレールパス。',
    ),
    includedRules: {
      ko: [
        '규슈 신칸센 전 구간(하카타↔구마모토↔가고시마추오) & 니시큐슈 신칸센 무제한',
        '유후인노모리 · 소닉 · 니치린(미야자키) · 이부스키노 타마테바코 등 전 규슈 특급 포함',
        '지정석 횟수 제한 없이 예약 가능 (전규슈판 전용 혜택)',
      ],
      en: [
        'Full Kyushu Shinkansen (Hakata–Kumamoto–Kagoshima-Chuo) & Nishi-Kyushu Shinkansen',
        'All JR Kyushu limited expresses (Yufuin no Mori, Sonic, Nichirin, Ibusuki no Tamatebako)',
        'Unlimited free reserved-seat bookings across Kyushu',
      ],
      ja: [
        '九州新幹線全線（博多〜鹿児島中央）および西九州新幹線が乗り放題',
        'ゆふいんの森・ソニック・にちりん・指宿のたまて箱など全九州の特急対応',
        '指定席の予約回数無制限（全九州版特典）',
      ],
    },
    caveats: {
      ko: [
        '하카타↔고쿠라 산요 신칸센은 여전히 JR서일본 구간이라 탑승 불가 (재래선 소닉 이용)',
        '시내 지하철·사철·사쿠라지마 페리·고속버스는 별도 결제',
      ],
      en: [
        'Sanyo Shinkansen (Hakata–Kokura) is JR West and still excluded (use JR Sonic instead)',
        'City subways, private lines, Sakurajima Ferry & buses are excluded',
      ],
      ja: [
        '山陽新幹線（博多〜小倉）はJR西日本区間のため対象外（在来線特急を利用）',
        '市営地下鉄・私鉄・桜島フェリー・高速バスは対象外',
      ],
    },
    officialUrl: 'https://www.jrkyushu.co.jp/english/railpass/railpass.html',
    zones: [
      { id: 'jr-kyushu-all', label: L('JR 전규슈 패스 범위 (가고시마·미야자키 포함)', 'All Kyushu Pass Area', '全九州パス利用エリア'), points: ZONE_JR_KYUSHU_ALL },
    ],
    corridorIds: ['jp-kyushu-shinkansen', 'jp-nagasaki-shinkansen', 'jp-nagasaki-conventional', 'jp-nippo-east-kyushu', 'jp-hohi-line', 'jp-kyudai-yufuin'],
  },
  {
    id: 'jp_jr_kansai_wide',
    category: 'rail_pass',
    country: 'japan',
    color: '#0284c7',
    emoji: '🏯',
    name: L('JR 간사이 와이드 패스 (Kansai Wide)', 'JR West Kansai Wide Area Pass', 'JR関西ワイドエリアパス'),
    shortName: L('간사이 와이드', 'Kansai Wide', '関西ワイド'),
    badge: 'JR-W',
    priceSummary: L('연속 5일 ¥12,000', '5 consecutive days ¥12,000', '連続5日間 ¥12,000'),
    referenceCost: 12000,
    referenceCurrency: 'JPY',
    focusPreset: 'kansai',
    coveredTransports: ['shinkansen', 'train'],
    summary: L(
      '간사이공항 하루카·오사카·교토·고베·나라부터 히메지·오카야마(신칸센)·다카마쓰·시라하마·기노사키·돗토리·쓰루가까지 커버합니다.',
      'Covers KIX Haruka, Osaka, Kyoto, Kobe, Nara, plus Sanyo Shinkansen to Himeji/Okayama, Takamatsu, Shirahama, Tottori & Tsuruga.',
      '関空はるか・大阪・京都・神戸・奈良に加え、姫路・岡山（新幹線）・高松・白浜・城崎・鳥取・敦賀まで対応。',
    ),
    includedRules: {
      ko: [
        '산요 신칸센 신오사카↔히메지↔오카야마 (노조미·미즈호 포함!) 무제한 탑승',
        '간사이공항 특급 하루카(Haruka)·오사카 환상선·USJ 유메사키선·교토/나라/고베 JR선',
        '다카마쓰(마린라이너)·시라하마(쿠로시오)·기노사키온천·돗토리·아마노하시다테 포함',
      ],
      en: [
        'Unlimited Sanyo Shinkansen (Shin-Osaka–Himeji–Okayama, including Nozomi & Mizuho!)',
        'Includes KIX Express Haruka, Osaka Loop, USJ Yumesaki, Kyoto, Nara & Kobe JR lines',
        'Reaches Takamatsu, Shirahama, Kinosaki Onsen, Tottori, Amanohashidate & Tsuruga',
      ],
      ja: [
        '山陽新幹線 新大阪〜姫路〜岡山（のぞみ・みずほ含む！）が乗り放題',
        '関空特急はるか・大阪環状線・ゆめ咲線・京都/奈良/神戸のJR線',
        '高松・白浜・城崎温泉・鳥取・天橋立・敦賀まで広域カバー',
      ],
    },
    caveats: {
      ko: [
        '도카이도 신칸센(신오사카↔교토)은 JR도카이 구간이라 탑승 불가 (JR 신쾌속·특급 이용!)',
        '오사카 지하철·난카이·한큐·게이한·긴테쓰 등 사철은 제외',
        '히로시마까지 가려면 간사이-히로시마 패스(¥17,000) 선택',
      ],
      en: [
        'Tokaido Shinkansen (Shin-Osaka–Kyoto) is JR Central — NOT covered (take JR Special Rapid)',
        'Excludes Osaka Metro, Nankai, Hankyu, Keihan & Kintetsu private lines',
        'To reach Hiroshima/Miyajima, upgrade to Kansai-Hiroshima Pass (¥17,000)',
      ],
      ja: [
        '東海道新幹線（新大阪〜京都）はJR東海区間のため乗車不可（JR新快速等を利用）',
        '大阪メトロ・南海・阪急・京阪・近鉄などの私鉄は対象外',
        '広島・宮島まで行く場合は関西＆広島エリアパス（¥17,000）を選択',
      ],
    },
    officialUrl: 'https://www.westjr.co.jp/global/en/ticket/pass/kansai_wide/',
    zones: [
      { id: 'jr-kansai-wide', label: L('JR 간사이 와이드 패스 범위', 'JR Kansai Wide Area', 'JR関西ワイドエリア'), points: ZONE_JR_KANSAI_WIDE },
    ],
    corridorIds: ['jp-kansai-airport-rail', 'jp-kansai-commuter-rail', 'jp-osaka-usj-rail', 'jp-kosei-thunderbird'],
  },
  {
    id: 'jp_jr_kansai_hiroshima',
    category: 'rail_pass',
    country: 'japan',
    color: '#6366f1',
    emoji: '⛩️',
    name: L('JR 간사이-히로시마 패스', 'JR Kansai-Hiroshima Area Pass', 'JR関西＆広島エリアパス'),
    shortName: L('간사이-히로시마', 'Kansai-Hiroshima', '関西＆広島'),
    badge: 'JR-KH',
    priceSummary: L('연속 5일 ¥17,000', '5 consecutive days ¥17,000', '連続5日間 ¥17,000'),
    referenceCost: 17000,
    referenceCurrency: 'JPY',
    focusPreset: 'kansai',
    coveredTransports: ['shinkansen', 'train', 'ferry'],
    summary: L(
      '오사카·교토·고베·오카야마·히로시마 산요 신칸센 왕복과 미야지마 페리까지 한 번에 해결하는 서일본 인기 패스입니다.',
      'Covers KIX, Osaka, Kyoto, Kobe, Okayama & Hiroshima via Sanyo Shinkansen plus the JR Miyajima Ferry (pays off in one round trip!).',
      '関空・大阪・京都・神戸・岡山・広島の山陽新幹線とJR宮島フェリーを網羅（1往復で元が取れる人気パス）。',
    ),
    includedRules: {
      ko: [
        '산요 신칸센 신오사카↔오카야마↔히로시마 (노조미·미즈호 포함) 무제한',
        'JR 서일본 미야지마 페리(이쓰쿠시마 신사) & 간사이공항 특급 하루카 포함',
        '신오사카↔히로시마 왕복만 해도 약 ¥21,000 이상이라 패스가 즉시 본전 이상!',
      ],
      en: [
        'Unlimited Sanyo Shinkansen Shin-Osaka–Okayama–Hiroshima (Nozomi & Mizuho included!)',
        'Includes JR West Miyajima Ferry (Itsukushima Shrine) & KIX Express Haruka',
        'A single Shin-Osaka ↔ Hiroshima Shinkansen round trip (~¥21,000) already beats the ¥17,000 pass!',
      ],
      ja: [
        '山陽新幹線 新大阪〜岡山〜広島（のぞみ・みずほ含む）が乗り放題',
        'JR西日本宮島フェリー・関空特急はるかも利用可能',
        '新大阪〜広島の往復（約¥21,000）だけで元が取れるお得さ',
      ],
    },
    caveats: {
      ko: [
        '도카이도 신칸센(신오사카↔교토) 및 히로시마 서쪽(하카타 방면) 신칸센 제외',
        '히로시마 노면전차(히로덴) 및 오사카 지하철·사철 제외',
      ],
      en: [
        'Excludes Tokaido Shinkansen (Shin-Osaka–Kyoto) and Sanyo Shinkansen west of Hiroshima',
        'Excludes Hiroshima streetcars (Hiroden) and Osaka private railways/subways',
      ],
      ja: [
        '東海道新幹線（新大阪〜京都）および広島以西（博多方面）の新幹線は対象外',
        '広島電鉄（路面電車）や大阪の私鉄・地下鉄は対象外',
      ],
    },
    officialUrl: 'https://www.westjr.co.jp/global/en/ticket/pass/kansai_hiroshima/',
    zones: [
      { id: 'jr-kansai-hiroshima', label: L('간사이-히로시마 패스 범위 (미야지마 포함)', 'Kansai-Hiroshima Area (incl. Miyajima)', '関西＆広島パスエリア（宮島含む）'), points: ZONE_JR_KANSAI_HIROSHIMA },
    ],
    corridorIds: ['jp-kansai-airport-rail', 'jp-kansai-commuter-rail', 'jp-osaka-usj-rail', 'jp-kosei-thunderbird'],
  },
  {
    id: 'jp_jr_tokyo_wide',
    category: 'rail_pass',
    country: 'japan',
    color: '#059669',
    emoji: '🗻',
    name: L('JR 도쿄 와이드 패스 (Tokyo Wide)', 'JR Tokyo Wide Pass', 'JR東京ワイドパス'),
    shortName: L('도쿄 와이드', 'Tokyo Wide', '東京ワイド'),
    badge: 'JR-E',
    priceSummary: L('연속 3일 ¥15,000', '3 consecutive days ¥15,000', '連続3日間 ¥15,000'),
    referenceCost: 15000,
    referenceCurrency: 'JPY',
    focusPreset: 'kanto',
    coveredTransports: ['shinkansen', 'train'],
    summary: L(
      '도쿄 도심·나리타 익스프레스·하네다 모노레일부터 후지산(가와구치코)·닛코·가루이자와·에치고유자와·이즈까지 커버하는 간토 근교 패스입니다.',
      'Covers Tokyo, Narita Express, Haneda Monorail plus day trips to Mt. Fuji (Kawaguchiko), Nikko, Karuizawa, Gala Yuzawa & Izu.',
      '東京・成田エクスプレス・東京モノレールに加え、富士山（河口湖）・日光・軽井沢・越後湯沢・伊豆までカバー。',
    ),
    includedRules: {
      ko: [
        '나리타 익스프레스(N\'EX)·도쿄 모노레일(하네다)·JR 야마노테/주오/요코스카선(가마쿠라)',
        '후지 회유 특급(신주쿠↔가와구치코)·후지급행선 & 도부 닛코 직통 특급 포함',
        '호쿠리쿠 신칸센(도쿄↔가루이자와) · 조에쓰 신칸센(도쿄↔갈라유자와) · 이즈 특급 포함',
      ],
      en: [
        'Includes Narita Express (N\'EX), Tokyo Monorail (Haneda), Yamanote, Chuo & Kamakura JR',
        'Covers Fuji Excursion express & Fujikyuko Line to Kawaguchiko + Nikko direct express',
        'Covers Shinkansen to Karuizawa & Gala Yuzawa + Odoriko express to Atami/Izu',
      ],
      ja: [
        '成田エクスプレス・東京モノレール・山手線・中央線・鎌倉方面のJR線',
        '特急「富士回遊」・富士急行線（河口湖）・日光直通特急も利用可能',
        '軽井沢・ガーラ湯沢への新幹線および熱海・伊豆方面の特急をカバー',
      ],
    },
    caveats: {
      ko: [
        '도카이도 신칸센(도쿄↔오다와라·아타미)은 JR도카이 구간이라 탑승 불가 (JR 재래선·특급 오도리코 이용!)',
        '도쿄메트로·도에이 지하철·하코네 등산열차/로프웨이(오다큐)는 제외',
      ],
      en: [
        'Tokaido Shinkansen (Tokyo–Odawara–Atami) is JR Central — NOT covered (take JR Odoriko/Tokaido Line)',
        'Excludes Tokyo Metro, Toei Subway & Hakone Tozan/Ropeway (Odakyu)',
      ],
      ja: [
        '東海道新幹線（東京〜小田原・熱海）はJR東海区間のため対象外（在来線・踊り子を利用）',
        '東京メトロ・都営地下鉄・箱根登山鉄道/ロープウェイは対象外',
      ],
    },
    officialUrl: 'https://www.jreast.co.jp/multi/pass/tokyowidepass.html',
    zones: [
      { id: 'jr-tokyo-wide', label: L('JR 도쿄 와이드 패스 범위 (후지산·닛코·가루이자와)', 'JR Tokyo Wide Area', 'JR東京ワイドエリア'), points: ZONE_JR_TOKYO_WIDE },
    ],
    corridorIds: ['jp-tokyo-yamanote-metro', 'jp-tokyo-narita-rail', 'jp-tokyo-kamakura-rail', 'jp-tokaido-shonan-rail', 'jp-tokyo-bay-rail', 'jp-chuo-east-rail', 'jp-nikko-local-rail'],
  },
  {
    id: 'jp_jr_hokkaido',
    category: 'rail_pass',
    country: 'japan',
    color: '#0891b2',
    emoji: '❄️',
    name: L('JR 홋카이도 레일패스 (Hokkaido Pass)', 'JR Hokkaido Rail Pass', 'JR北海道レールパス'),
    shortName: L('홋카이도 패스', 'Hokkaido Pass', '北海道パス'),
    badge: 'JR-H',
    priceSummary: L('5일 ¥21,000 · 7일 ¥27,000 · 10일 ¥33,000', '5d ¥21,000 · 7d ¥27,000 · 10d ¥33,000', '5日 ¥21,000・7日 ¥27,000・10日 ¥33,000'),
    referenceCost: 21000,
    referenceCurrency: 'JPY',
    focusPreset: 'hokkaido',
    coveredTransports: ['train'],
    summary: L(
      '신치토세공항·삿포로·오타루·아사히카와·비에이·후라노·노보리베쓰·도야·하코다테·구시로·아바시리까지 홋카이도 JR 전 노선을 커버합니다.',
      'Unlimited JR Hokkaido trains across Sapporo, New Chitose Airport, Otaru, Asahikawa, Biei/Furano, Noboribetsu, Toya, Hakodate, Kushiro & Abashiri.',
      '新千歳空港・札幌・小樽・旭川・美瑛・富良野・登別・洞爺・函館・釧路・網走までJR北海道全線をカバー。',
    ),
    includedRules: {
      ko: [
        '신치토세공항 쾌속 에어포트 · 삿포로↔하코다테 특급 호쿠토(노보리베쓰·도야 경유)',
        '삿포로↔오타루 · 아사히카와(라일락/카무이) · 비에이/후라노선 · 오비히로/구시로/아바시리',
        '지정석 무료 예약 가능 (광활한 홋카이도 장거리 이동에 필수급)',
      ],
      en: [
        'New Chitose Airport Rapid & Limited Express Hokuto (Sapporo–Noboribetsu–Toya–Hakodate)',
        'Covers Otaru, Asahikawa, Biei/Furano Line, Obihiro, Kushiro, Abashiri & Wakkanai',
        'Free reserved seating included across vast Hokkaido distances',
      ],
      ja: [
        '新千歳空港快速エアポート・特急北斗（札幌〜登別〜洞爺〜函館）',
        '小樽・旭川・美瑛/富良野線・帯広・釧路・網走・稚内まで全線カバー',
        '指定席の無料予約に対応',
      ],
    },
    caveats: {
      ko: [
        '홋카이도 신칸센(신하코다테호쿠토↔아오모리)은 제외 (신칸센 포함은 JR 전국 패스 또는 도호쿠-남홋카이도 패스)',
        '삿포로 시영 지하철·노면전차·비에이/후라노 투어 버스는 별도 결제',
      ],
      en: [
        'Hokkaido Shinkansen (Shin-Hakodate-Hokuto–Aomori) is excluded',
        'Sapporo Subway, streetcars & sightseeing tour buses are excluded',
      ],
      ja: [
        '北海道新幹線（新函館北斗〜新青森）は対象外',
        '札幌市営地下鉄・市電・観光バスは対象外',
      ],
    },
    officialUrl: 'https://www.jrhokkaido.co.jp/global/english/ticket/railpass/',
    zones: [
      { id: 'jr-hokkaido-all', label: L('JR 홋카이도 패스 범위 (전역)', 'JR Hokkaido Pass Area', 'JR北海道パスエリア'), points: ZONE_JR_HOKKAIDO_ALL },
    ],
    corridorIds: ['jp-hokuto-local-rail', 'jp-hakodate-line', 'jp-sapporo-otaru-rail'],
  },
  {
    id: 'kr_korail_pass',
    category: 'rail_pass',
    country: 'korea',
    color: '#1d4ed8',
    emoji: '🚄',
    name: L('KORAIL 패스 (한국 KTX · 기차 패스)', 'KORAIL Pass (Korea KTX & Trains)', 'KORAILパス（韓国KTX・列車）'),
    shortName: L('코레일 패스', 'KORAIL Pass', 'KORAILパス'),
    badge: 'KTX',
    priceSummary: L('연속 3일 ₩148,000 · 5일 ₩210,000 (선택 2/4일)', 'Consec 3d ₩148,000 · 5d ₩210,000 (Flex 2/4d)', '連続3日 ₩148,000・5日 ₩210,000（選択2/4日）'),
    referenceCost: 148000,
    referenceCurrency: 'KRW',
    focusPreset: 'korea',
    coveredTransports: ['shinkansen', 'train'],
    summary: L(
      '외국인(방한 여행객) 전용으로 서울·부산·경주·강릉·전주·여수·대전·대구·광주 등 전국 KTX·ITX·무궁화호를 무제한 이용하는 패스입니다.',
      'Foreign-visitor rail pass for unlimited KTX, ITX & Mugunghwa trains nationwide across Seoul, Busan, Gyeongju, Gangneung, Jeonju & Yeosu.',
      '訪韓旅行者向けの韓国鉄道パス。ソウル・釜山・慶州・江陵・全州・麗水など全国のKTX・ITX・ムグンファ号が乗り放題。',
    ),
    includedRules: {
      ko: [
        '경부·호남·전라·강릉·중앙선 KTX / KTX-이음 및 ITX-새마을·무궁화호 무제한',
        '연속권(3·5일) 또는 선택권(10일 내 2·4일) 및 2~5인 세이버 할인 지원',
        '서울↔부산·경주·강릉·여수 등 2개 이상 지방 도시 방문 시 매우 유리',
      ],
      en: [
        'Unlimited KTX, KTX-Eum, ITX-Saemaeul & Mugunghwa nationwide (Busan, Gyeongju, Gangneung, Yeosu)',
        'Flexible 2/4-day (within 10 days) or consecutive 3/5-day options + group Saver discounts',
        'Great value when combining Seoul with Busan, Gyeongju, Gangneung, or Jeonju',
      ],
      ja: [
        '京釜・湖南・全羅・江陵・中央線のKTX・ITX・ムグンファ号が乗り放題',
        '連続3/5日券または選択2/4日券（10日以内）・グループ割引あり',
        'ソウル＋釜山・慶州・江陵・全州など複数都市の周遊に最適',
      ],
    },
    caveats: {
      ko: [
        '대한민국 여권 소지자는 구매 불가 (외국 국적 방문객 전용 패스)',
        'SRT(수서고속철도)·도시 지하철·공항철도(AREX) 제외',
        '제주도는 철도가 없어 항공·버스/렌터카 이용 필요',
      ],
      en: [
        'Available for non-Korean passport holders only (foreign visitors)',
        'Excludes SRT high-speed rail, urban subways & AREX Airport Rail',
        'Jeju Island has no railways (use domestic flight + T-money bus / car)',
      ],
      ja: [
        '外国籍の訪韓旅行者専用（韓国パスポート所持者は購入不可）',
        'SRT（水西高速鉄道）・地下鉄・仁川空港鉄道（AREX）は対象外',
        '済州島には鉄道がないため航空便＋バス/レンタカーを利用',
      ],
    },
    officialUrl: 'https://www.letskorail.com/ebizbf/EbizbfForeign_pr16100.do',
    zones: [
      { id: 'kr-korail-main', label: L('KORAIL 패스 범위 (전국 KTX·철도)', 'KORAIL Pass Area (Nationwide KTX)', 'KORAILパスエリア（韓国全国KTX）'), points: ZONE_KOREA_MAINLAND },
    ],
    corridorIds: ['kr-gyeongbu-ktx', 'kr-honam-ktx', 'kr-jeolla-ktx', 'kr-gangneung-ktx', 'kr-donghae-local-rail', 'kr-jungang-local-rail'],
  },
];

export function getTransitPassById(id: string | null): TransitPass | null {
  if (!id) return null;
  return TRANSIT_PASSES.find((pass) => pass.id === id) ?? null;
}

/* -------------------------------------------------------------------------- */
/* Point-in-Polygon Coverage & Itinerary Fit Analyzer                          */
/* -------------------------------------------------------------------------- */

function isPointInPolygon(lat: number, lng: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export type StopCoverageStatus = 'home' | 'interoperable' | 'outside';

/** Checks whether a GPS point sits inside a pass's home zone, interoperable zone, or outside. */
export function getPointPassCoverage(
  lat: number,
  lng: number,
  pass: TransitPass,
): { status: StopCoverageStatus; zoneId: string | null } {
  for (const zone of pass.zones) {
    if (!zone.isInteroperable && isPointInPolygon(lat, lng, zone.points)) {
      return { status: 'home', zoneId: zone.id };
    }
  }
  for (const zone of pass.zones) {
    if (zone.isInteroperable && isPointInPolygon(lat, lng, zone.points)) {
      return { status: 'interoperable', zoneId: zone.id };
    }
  }
  return { status: 'outside', zoneId: null };
}

export function getStopPassCoverage(
  item: Pick<ItineraryItem, 'lat' | 'lng' | 'coords'>,
  pass: TransitPass,
): { status: StopCoverageStatus; zoneId: string | null } {
  const [lat, lng] = getItemLatLng(item);
  return getPointPassCoverage(lat, lng, pass);
}

export type PassFitVerdict = 'recommended' | 'good' | 'partial' | 'outside';

export interface TripPassAnalysis {
  pass: TransitPass;
  totalStops: number;
  homeStops: number;
  interopStops: number;
  coveredStops: number;
  totalTransitLegs: number;
  coveredTransitLegs: number;
  crossZoneWarnings: number;
  /** Estimated KRW spend in user's itinerary on transit legs this pass covers. */
  coveredCostKRW: number;
  /** Reference pass cost converted to KRW using trip exchange rate (0 for prepaid IC cards). */
  passPriceKRW: number;
  verdict: PassFitVerdict;
  score: number;
}

/** Evaluates how well a transit card or rail pass fits the user's current itinerary. */
export function analyzeTripForPass(trip: TripData, pass: TransitPass): TripPassAnalysis {
  const { items, exchangeRate } = trip;
  const totalStops = items.length;
  let homeStops = 0;
  let interopStops = 0;

  const stopResults = items.map((item) => {
    const res = getStopPassCoverage(item, pass);
    if (res.status === 'home') homeStops += 1;
    else if (res.status === 'interoperable') interopStops += 1;
    return res;
  });

  const coveredStops = homeStops + interopStops;
  let totalTransitLegs = 0;
  let coveredTransitLegs = 0;
  let crossZoneWarnings = 0;
  let coveredCostKRW = 0;

  for (let i = 1; i < items.length; i += 1) {
    const item = items[i];
    if (item.transport === 'flight' || item.transport === 'walk' || item.transport === 'car') {
      continue;
    }
    totalTransitLegs += 1;
    const prevCov = stopResults[i - 1];
    const currCov = stopResults[i];
    const bothIn = prevCov.status !== 'outside' && currCov.status !== 'outside';
    const transportAllowed = pass.coveredTransports.includes(item.transport);
    if (bothIn && transportAllowed) {
      if (pass.noCrossZoneTap && prevCov.zoneId !== currCov.zoneId) {
        crossZoneWarnings += 1;
      } else {
        coveredTransitLegs += 1;
        // Count only actual transit-expense entries (`category === 'move'`), never hotel/dining costs.
        if (item.category === 'move') {
          coveredCostKRW += toKRW(item.cost, item.currency, exchangeRate);
        }
      }
    }
  }

  const passPriceKRW =
    pass.referenceCost > 0
      ? toKRW(pass.referenceCost, pass.referenceCurrency, exchangeRate)
      : 0;

  // Distinct Japan regions visited (used to prefer value-priced regional passes over nationwide JR Pass).
  const japanRegionsVisited = new Set(
    items.map((item) => item.region).filter((r) => r.startsWith('japan_') && r !== 'japan_okinawa'),
  ).size;

  let verdict: PassFitVerdict = 'outside';
  let score = 0;

  if (totalStops > 0 && coveredStops > 0) {
    const stopRatio = coveredStops / totalStops;
    const homeRatio = homeStops / totalStops;
    const legBoost = coveredTransitLegs * 18;
    // Prefer cheaper, tighter regional passes over broader/pricier ones when they cover the trip equally well.
    const isSingleJapanRegion = japanRegionsVisited <= 1;
    const nationwidePenalty = pass.id === 'jp_jr_all' && isSingleJapanRegion ? -38 : 0;
    const priceEfficiencyBonus =
      pass.category === 'rail_pass' && pass.referenceCost > 0
        ? Math.max(0, Math.round((30000 - pass.referenceCost) / 1500))
        : 0;

    score = Math.round(
      homeRatio * 60 +
        stopRatio * 25 +
        legBoost +
        priceEfficiencyBonus +
        nationwidePenalty -
        crossZoneWarnings * 10,
    );

    if (pass.category === 'ic_card') {
      if (homeStops >= 2 && (coveredTransitLegs >= 1 || homeRatio >= 0.35)) verdict = 'recommended';
      else if (coveredStops >= 2) verdict = 'good';
      else verdict = 'partial';
    } else {
      if (
        coveredTransitLegs >= 2 &&
        homeStops >= 3 &&
        (pass.id !== 'jp_jr_all' || !isSingleJapanRegion)
      ) {
        verdict = 'recommended';
      } else if (coveredTransitLegs >= 1 && homeStops >= 2) {
        verdict = 'good';
      } else {
        verdict = 'partial';
      }
    }
  }

  return {
    pass,
    totalStops,
    homeStops,
    interopStops,
    coveredStops,
    totalTransitLegs,
    coveredTransitLegs,
    crossZoneWarnings,
    coveredCostKRW,
    passPriceKRW,
    verdict,
    score,
  };
}

/** Returns top recommended passes/cards for the user's current itinerary (balanced IC + Rail). */
export function recommendPassesForTrip(trip: TripData): TripPassAnalysis[] {
  if (trip.items.length === 0) return [];
  const analyses = TRANSIT_PASSES.map((pass) => analyzeTripForPass(trip, pass))
    .filter((a) => a.coveredStops >= 2 && a.verdict !== 'outside')
    .sort((a, b) => b.score - a.score);

  const topRail = analyses.filter((a) => a.pass.category === 'rail_pass').slice(0, 2);
  const topIc = analyses.filter((a) => a.pass.category === 'ic_card').slice(0, 2);

  // Present the strongest rail pass + strongest IC card(s) first (max 3 chips).
  const picked: TripPassAnalysis[] = [];
  if (topRail[0]) picked.push(topRail[0]);
  if (topIc[0]) picked.push(topIc[0]);
  const remainder = [...topRail.slice(1), ...topIc.slice(1)].sort((a, b) => b.score - a.score);
  if (remainder[0]) picked.push(remainder[0]);
  return picked;
}
