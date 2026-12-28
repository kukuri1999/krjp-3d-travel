import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Download,
  Link2,
  LayoutTemplate,
  ListChecks,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { TRIP_TEMPLATES } from '../../data/defaultTrip';
import { CATEGORY_META, getDayColor } from '../../data/presets';
import { localizedLabel, useLocale } from '../../i18n/LocaleContext';
import type {
  CategoryType,
  ChecklistCategory,
  Locale,
  TripData,
  TripTemplateId,
  TripTemplateMeta,
} from '../../types/trip';
import {
  fetchLiveJpyToKrwRate,
  formatJPY,
  formatKRW,
  toJPY,
  toKRW,
} from '../../utils/storage';
import { TravelEssentialsCard } from './AffiliateLinks';

export interface BudgetPanelProps {
  mode: 'budget' | 'checklist';
  trip: TripData;
  onUpdateExchangeRate: (rate: number) => void;
  onUpdateTravelers: (travelers: number) => void;
  onToggleChecklist: (id: string) => void;
  onAddChecklist: (text: string, category: ChecklistCategory) => void;
  onAddChecklistBatch?: (items: { text: string; category: ChecklistCategory }[]) => void;
  onDeleteChecklist: (id: string) => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onApplyTemplate: (id: TripTemplateId) => void;
  onOpenShare: () => void;
  onOpenPrint: () => void;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const MAX_TRAVELERS = 20;

const BUDGET_CATEGORIES: CategoryType[] = [
  'flight',
  'move',
  'hotel',
  'food',
  'sightseeing',
  'onsen',
  'shopping',
];

export const CHECKLIST_GROUPS: { key: ChecklistCategory; emoji: string }[] = [
  { key: 'docs', emoji: '🛂' },
  { key: 'transit', emoji: '📶' },
  { key: 'clothes', emoji: '🧳' },
  { key: 'etc', emoji: '🎒' },
];

const TEMPLATE_EMOJI: Record<TripTemplateId, string> = {
  kyushu_7d: '♨️',
  tokyo_5d: '🗼',
  osaka_4d: '🏯',
  hokkaido_5d: '❄️',
  okinawa_4d: '🐠',
  chubu_4d: '🏔️',
  seoul_4d: '🏙️',
  busan_gyeongju_4d: '🌊',
  jeju_4d: '🍊',
  blank: '✏️',
};

const TEMPLATE_GROUPS: {
  country: NonNullable<TripTemplateMeta['country']>;
  title: Record<Locale, string>;
}[] = [
  {
    country: 'japan',
    title: { ko: '🇯🇵 일본 지역 대표 투어', en: '🇯🇵 Signature Japan Routes', ja: '🇯🇵 日本エリアの代表ツアー' },
  },
  {
    country: 'korea',
    title: { ko: '🇰🇷 한국 지역 대표 투어', en: '🇰🇷 Signature Korea Routes', ja: '🇰🇷 韓国エリアの代表ツアー' },
  },
  {
    country: 'custom',
    title: { ko: '✨ 빈 여행으로 시작', en: '✨ Start from Scratch', ja: '✨ 白紙の旅行から始める' },
  },
];

const SHARE_BY_URL: Record<Locale, string> = {
  ko: '일정 공유하기 (URL · 파일)',
  en: 'Share Itinerary (URL & Files)',
  ja: 'プランを共有（URL・ファイル）',
};
const PRINT_ITINERARY: Record<Locale, string> = {
  ko: '일정표 인쇄 / PDF',
  en: 'Print / Save PDF',
  ja: '旅程表を印刷 / PDF',
};
const FEWER_TRAVELERS: Record<Locale, string> = {
  ko: '인원 줄이기',
  en: 'Decrease travelers',
  ja: '人数を減らす',
};
const MORE_TRAVELERS: Record<Locale, string> = {
  ko: '인원 늘리기',
  en: 'Increase travelers',
  ja: '人数を増やす',
};

/** Every source outside the project. Details are in THIRD_PARTY_LICENSES.md. */
const CREDITS: {
  title: Record<Locale, string>;
  sources: { name: string; url: string; license: string; licenseUrl?: string }[];
}[] = [
  {
    title: { ko: '날씨 (1시간 단위로 재구성)', en: 'Hourly Weather (Reconstructed)', ja: '天気（1時間単位に再構成）' },
    sources: [
      {
        name: 'MET Norway',
        url: 'https://www.met.no/',
        license: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      },
    ],
  },
  {
    title: { ko: '지도 데이터', en: 'Map Data', ja: '地図データ' },
    sources: [
      {
        name: '© OpenStreetMap contributors',
        url: 'https://www.openstreetmap.org/copyright',
        license: 'ODbL',
        licenseUrl: 'https://opendatacommons.org/licenses/odbl/',
      },
      {
        name: '国土地理院 (GSI Japan)',
        url: 'https://maps.gsi.go.jp/development/ichiran.html',
        license: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      },
    ],
  },
  {
    title: { ko: '해안선', en: 'Coastlines', ja: '海岸線' },
    sources: [
      {
        name: 'Natural Earth 1:10m',
        url: 'https://www.naturalearthdata.com/',
        license: 'Public Domain',
        licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      },
    ],
  },
  {
    title: { ko: '환율', en: 'Exchange Rates', ja: '為替レート' },
    sources: [{ name: 'Frankfurter / ECB', url: 'https://frankfurter.dev/', license: 'MIT' }],
  },
  {
    title: { ko: '글꼴', en: 'Fonts', ja: 'フォント' },
    sources: [
      {
        name: 'Pretendard · Pretendard JP',
        url: 'https://github.com/orioncactus/pretendard',
        license: 'SIL OFL 1.1',
        licenseUrl: 'https://openfontlicense.org/',
      },
    ],
  },
  {
    title: { ko: '오픈소스 라이브러리', en: 'Open-Source Libraries', ja: 'オープンソースライブラリ' },
    sources: [
      { name: 'React', url: 'https://react.dev/', license: 'MIT' },
      { name: 'Three.js', url: 'https://threejs.org/', license: 'MIT' },
      {
        name: 'React Three Fiber · Drei',
        url: 'https://github.com/pmndrs/react-three-fiber',
        license: 'MIT',
      },
      { name: 'Leaflet', url: 'https://leafletjs.com/', license: 'BSD-2-Clause' },
      { name: 'Lucide', url: 'https://lucide.dev/', license: 'ISC' },
      { name: 'lz-string', url: 'https://github.com/pieroxy/lz-string', license: 'MIT' },
      { name: 'qrcode', url: 'https://github.com/soldair/node-qrcode', license: 'MIT' },
      {
        name: 'MediaPipe · Draco · hls.js',
        url: 'https://github.com/pmndrs/drei',
        license: 'Apache-2.0',
      },
    ],
  },
];

const CARD = 'rounded-2xl border border-slate-200/70 bg-white/80 p-4 shadow-sm';
const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';

export function BudgetPanel(props: BudgetPanelProps) {
  return (
    <div className="h-full min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 pt-1 pb-5 text-slate-700 [scrollbar-color:#cbd5e1_transparent] [scrollbar-width:thin]">
      {props.mode === 'budget' ? <BudgetView {...props} /> : <ChecklistView {...props} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

function BudgetView({
  trip,
  onUpdateExchangeRate,
  onUpdateTravelers,
  onExportJson,
  onImportJson,
  onApplyTemplate,
  onOpenShare,
  onOpenPrint,
  onNotify,
}: BudgetPanelProps) {
  const { locale, t } = useLocale();
  const { items, exchangeRate, dayCount, dayThemes, travelers = 1 } = trip;

  const sumKRW = (predicate: (item: TripData['items'][number]) => boolean) =>
    items
      .filter(predicate)
      .reduce((sum, item) => sum + toKRW(item.cost, item.currency, exchangeRate), 0);

  const total = sumKRW(() => true);
  const totalJPY = toJPY(total, 'KRW', exchangeRate);
  const byDay = Array.from({ length: dayCount }, (_, index) => {
    const day = index + 1;
    return { day, amount: sumKRW((item) => item.day === day) };
  });
  const byCategory = BUDGET_CATEGORIES.map((key) => ({
    key,
    amount: sumKRW((item) => item.category === key),
  }));
  const maxDay = Math.max(...byDay.map((entry) => entry.amount));

  return (
    <>
      <section className="rounded-2xl border border-rose-200/70 bg-linear-to-br from-rose-50 to-amber-50 p-4 shadow-sm">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-600">
          <Wallet className="size-4 text-rose-600" aria-hidden />
          {t('budget.total')}
        </h3>
        <p className="mt-1 text-3xl font-extrabold tracking-tight text-slate-900 tabular-nums">
          {formatKRW(total)}
        </p>
        <p className="mt-0.5 text-sm font-medium text-slate-600 tabular-nums">
          {t('budget.approx', { amount: formatJPY(totalJPY) })}
        </p>
        <TravelersStepper travelers={travelers} onChange={onUpdateTravelers} />
        {travelers > 1 && (
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl bg-rose-600 px-3 py-2 text-white tabular-nums">
            <p className="text-xs font-bold">{t('budget.perPerson')}</p>
            <p className="text-lg font-extrabold">
              {formatKRW(total / travelers)}{' '}
              <span className="text-xs font-semibold">
                {t('budget.approx', { amount: formatJPY(totalJPY / travelers) })}
              </span>
            </p>
          </div>
        )}
      </section>

      <ExchangeRateBox rate={exchangeRate} onChange={onUpdateExchangeRate} onNotify={onNotify} />

      <section className={CARD}>
        <h3 className="mb-3 text-sm font-bold text-slate-800">{t('budget.byDay')}</h3>
        <ul className="space-y-2.5">
          {byDay.map(({ day, amount }) => (
            <li
              key={day}
              title={dayThemes?.[day]}
              className="grid grid-cols-[4.75rem_1fr_5.5rem] items-center gap-2"
            >
              <span className="text-xs font-bold text-slate-700">{t('day.short', { day })}</span>
              <Bar ratio={maxDay > 0 ? amount / maxDay : 0} color={getDayColor(day)} />
              <span className="text-right text-xs font-semibold tabular-nums">
                {formatKRW(amount)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className={CARD}>
        <h3 className="mb-3 text-sm font-bold text-slate-800">{t('budget.byCategory')}</h3>
        <ul className="space-y-2.5">
          {byCategory.map(({ key, amount }) => {
            const ratio = total > 0 ? amount / total : 0;
            return (
              <li key={key} className="grid grid-cols-[4.75rem_1fr_5.5rem] items-center gap-2">
                <span className="text-xs font-bold text-slate-700">
                  {localizedLabel(CATEGORY_META[key], locale)}
                </span>
                <div className="flex items-center gap-2">
                  <Bar ratio={ratio} color={CATEGORY_META[key].color} />
                  <span className="w-8 shrink-0 text-right text-xs text-slate-500 tabular-nums">
                    {Math.round(ratio * 100)}%
                  </span>
                </div>
                <span className="text-right text-xs font-semibold tabular-nums">
                  {formatKRW(amount)}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <BackupSection
        onExportJson={onExportJson}
        onImportJson={onImportJson}
        onOpenShare={onOpenShare}
        onOpenPrint={onOpenPrint}
      />

      <section className={CARD}>
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
          <LayoutTemplate className="size-4 text-rose-600" aria-hidden />
          {t('template.title')}
        </h3>
        <p className="mt-1 mb-3 text-xs leading-relaxed text-slate-500">{t('template.hint')}</p>
        <TemplateList onApply={onApplyTemplate} />
      </section>

      <TravelEssentialsCard items={trip.items} placement="budget_panel" />

      <LicenseCard />
    </>
  );
}

function LicenseCard() {
  const { locale, t } = useLocale();
  const linkClass = `rounded underline decoration-slate-300 underline-offset-2 transition-colors hover:text-sky-800 hover:decoration-sky-600 ${FOCUS_RING}`;
  return (
    <details className={`group ${CARD}`}>
      <summary
        className={`flex cursor-pointer list-none items-center justify-between gap-2 rounded text-sm font-bold break-keep text-slate-800 [&::-webkit-details-marker]:hidden ${FOCUS_RING}`}
      >
        {t('license.title')}
        <ChevronDown
          className="size-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <p className="mt-2 text-xs leading-relaxed break-keep text-slate-600">
        {t('license.summary')}
      </p>
      <dl className="mt-3 space-y-3 text-xs">
        {CREDITS.map(({ title, sources }) => (
          <div key={title.ko}>
            <dt className="font-bold text-slate-800">{title[locale]}</dt>
            {sources.map(({ name, url, license, licenseUrl }) => (
              <dd key={name} className="mt-1 flex items-baseline justify-between gap-2">
                <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {name}
                </a>
                <span className="shrink-0 text-slate-600">
                  {licenseUrl ? (
                    <a
                      href={licenseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={linkClass}
                    >
                      {license}
                    </a>
                  ) : (
                    license
                  )}
                </span>
              </dd>
            ))}
          </div>
        ))}
      </dl>
    </details>
  );
}

function Bar({ ratio, color }: { ratio: number; color: string }) {
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/70">
      <div
        className="h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
        style={{ width: `${ratio * 100}%`, backgroundColor: color }}
      />
    </div>
  );
}

function TravelersStepper({
  travelers,
  onChange,
}: {
  travelers: number;
  onChange: (travelers: number) => void;
}) {
  const { locale, t } = useLocale();
  const headingId = useId();
  const buttonClass = `grid size-10 place-items-center rounded-lg text-slate-700 transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:pointer-events-none disabled:text-slate-300 ${FOCUS_RING}`;

  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="mt-3 flex items-center justify-between gap-2 border-t border-rose-200/70 pt-3"
    >
      <h4 id={headingId} className="flex items-center gap-1.5 text-sm font-semibold text-slate-600">
        <Users className="size-4 text-rose-600" aria-hidden />
        {t('budget.travelers')}
      </h4>
      <div className="flex items-center rounded-xl border border-slate-200 bg-white p-0.5">
        <button
          type="button"
          disabled={travelers <= 1}
          onClick={() => onChange(travelers - 1)}
          aria-label={FEWER_TRAVELERS[locale]}
          className={buttonClass}
        >
          <Minus className="size-4" aria-hidden />
        </button>
        <span
          aria-live="polite"
          className="min-w-12 text-center text-base font-bold text-slate-900 tabular-nums"
        >
          {t('budget.travelerUnit', { count: travelers })}
        </span>
        <button
          type="button"
          disabled={travelers >= MAX_TRAVELERS}
          onClick={() => onChange(travelers + 1)}
          aria-label={MORE_TRAVELERS[locale]}
          className={buttonClass}
        >
          <Plus className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

function ExchangeRateBox({
  rate,
  onChange,
  onNotify,
}: {
  rate: number;
  onChange: (rate: number) => void;
  onNotify: BudgetPanelProps['onNotify'];
}) {
  const { t } = useLocale();
  // Non-null only while the field is being edited, so outside updates show through otherwise.
  const [draft, setDraft] = useState<string | null>(null);
  const rateAtFocus = useRef(rate);
  const [isFetching, setIsFetching] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  const handleFetchRate = async () => {
    const controller = new AbortController();
    request.current = controller;
    setIsFetching(true);
    try {
      const { ratePer100Jpy, date } = await fetchLiveJpyToKrwRate(controller.signal);
      if (controller.signal.aborted) return;
      // Replaces whatever was typed in the meantime.
      setDraft(null);
      rateAtFocus.current = ratePer100Jpy;
      onChange(ratePer100Jpy);
      onNotify?.(t('budget.liveRateUpdated', { rate: ratePer100Jpy, date }), 'success');
    } catch {
      if (!controller.signal.aborted) onNotify?.(t('budget.liveRateFailed'), 'error');
    } finally {
      if (!controller.signal.aborted) setIsFetching(false);
    }
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value.replace(/[^\d.]/g, '');
    setDraft(text);
    const next = Number(text);
    if (Number.isFinite(next) && next > 0) onChange(next);
  };

  const handleBlur = () => {
    // Clearing "920" passes through "9", so an abandoned edit has to restore the original rate.
    if (draft !== null && !(Number(draft) > 0)) onChange(rateAtFocus.current);
    setDraft(null);
  };

  return (
    <section className={`${CARD} flex flex-wrap items-center justify-between gap-2`}>
      <h3 className="flex w-full items-center gap-1.5 text-sm font-bold text-slate-800">
        <ArrowLeftRight className="size-4 text-rose-600" aria-hidden />
        {t('budget.rate')}
      </h3>
      <label className="flex items-center gap-2 text-sm font-medium">
        {t('budget.ratePrefix')}
        <input
          type="text"
          inputMode="decimal"
          aria-label={t('budget.rateLabel')}
          value={draft ?? String(rate)}
          onFocus={(event) => {
            rateAtFocus.current = rate;
            event.target.select();
          }}
          onChange={handleChange}
          onBlur={handleBlur}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
          className={`h-10 w-20 rounded-xl border border-slate-300 bg-white px-2 text-right text-base font-bold text-slate-900 tabular-nums ${FOCUS_RING}`}
        />
        {t('budget.rateSuffix')}
      </label>
      <button
        type="button"
        disabled={isFetching}
        onClick={handleFetchRate}
        className={`flex h-10 items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 text-xs font-bold whitespace-nowrap text-sky-900 transition-colors hover:border-sky-300 hover:bg-sky-100 disabled:cursor-progress disabled:opacity-70 ${FOCUS_RING}`}
      >
        <RefreshCw className={`size-3.5 ${isFetching ? 'animate-spin' : ''}`} aria-hidden />
        {t(isFetching ? 'budget.fetchingRate' : 'budget.fetchLiveRate')}
      </button>
    </section>
  );
}

function BackupSection({
  onExportJson,
  onImportJson,
  onOpenShare,
  onOpenPrint,
}: Pick<BudgetPanelProps, 'onExportJson' | 'onImportJson' | 'onOpenShare' | 'onOpenPrint'>) {
  const { locale, t } = useLocale();
  const fileInput = useRef<HTMLInputElement>(null);

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so that choosing the same file again still fires a change event.
    event.target.value = '';
    if (file) onImportJson(file);
  };

  const buttonClass = `flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 ${FOCUS_RING}`;

  return (
    <section className={CARD}>
      <h3 className="text-sm font-bold text-slate-800">{t('backup.title')}</h3>
      <p className="mt-1 mb-3 text-xs leading-relaxed text-slate-500">{t('backup.hint')}</p>

      <div className="space-y-2">
        <button
          type="button"
          onClick={onOpenShare}
          aria-haspopup="dialog"
          className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 text-sm font-bold text-white transition-colors hover:bg-rose-700 ${FOCUS_RING}`}
        >
          <Link2 className="size-4" aria-hidden />
          {SHARE_BY_URL[locale]}
        </button>
        <button
          type="button"
          onClick={onOpenPrint}
          aria-haspopup="dialog"
          className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-800 px-3 text-sm font-bold text-white transition-colors hover:bg-slate-900 ${FOCUS_RING}`}
        >
          <Printer className="size-4" aria-hidden />
          {PRINT_ITINERARY[locale]}
        </button>
        <button type="button" onClick={onExportJson} className={buttonClass}>
          <Download className="size-4" aria-hidden />
          {t('backup.export')}
        </button>
        <button type="button" onClick={() => fileInput.current?.click()} className={buttonClass}>
          <Upload className="size-4" aria-hidden />
          {t('backup.import')}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          onChange={handleFile}
          className="hidden"
        />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/** The trip templates, grouped by the country they visit. */
export function TemplateList({
  onApply,
  startFresh = false,
}: {
  onApply: (id: TripTemplateId) => void;
  /** For a trip that is still empty: applies at once and leaves out the empty template. */
  startFresh?: boolean;
}) {
  const { locale, t } = useLocale();
  const [confirming, setConfirming] = useState<TripTemplateId | null>(null);

  const handleChoose = (id: TripTemplateId) => {
    // Asks first, because a template replaces the current trip.
    if (startFresh) onApply(id);
    else setConfirming(confirming === id ? null : id);
  };

  return (
    <div className="@container space-y-4 text-left">
      {TEMPLATE_GROUPS.map(({ country, title }) => {
        if (startFresh && country === 'custom') return null;
        const templates = TRIP_TEMPLATES.filter((template) => template.country === country);
        return (
          <section key={country}>
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-700">
              {title[locale]}
              {country !== 'custom' && (
                <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 leading-none text-slate-600 tabular-nums">
                  {templates.length}
                </span>
              )}
            </h4>
            <ul className="grid grid-cols-1 items-start gap-2 @lg:grid-cols-2">
              {templates.map(({ id, name, highlights, days }) => (
                <li key={id}>
                  <button
                    type="button"
                    aria-expanded={startFresh ? undefined : confirming === id}
                    onClick={() => handleChoose(id)}
                    className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${FOCUS_RING} ${
                      confirming === id
                        ? 'border-rose-300 bg-rose-50'
                        : 'border-slate-200 bg-white hover:border-rose-200 hover:bg-rose-50/40'
                    }`}
                  >
                    <span aria-hidden className="text-2xl">
                      {TEMPLATE_EMOJI[id]}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2">
                        <span className="text-sm font-bold break-keep text-slate-900">
                          {name[locale]}
                        </span>
                        <span className="shrink-0 rounded-md bg-rose-50 px-1.5 py-0.5 text-xs font-bold text-rose-700 tabular-nums">
                          {t('template.days', { days })}
                        </span>
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed break-keep text-slate-600">
                        {highlights[locale]}
                      </span>
                    </span>
                  </button>

                  {confirming === id && (
                    <div
                      role="alert"
                      className="mt-1.5 rounded-xl border border-rose-200 bg-rose-50 p-3"
                    >
                      <p className="text-sm font-semibold break-keep text-rose-900">
                        {t('template.confirm', { name: name[locale] })}
                      </p>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          className={`min-h-10 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 ${FOCUS_RING}`}
                        >
                          {t('common.cancel')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirming(null);
                            onApply(id);
                          }}
                          className={`min-h-10 rounded-lg bg-rose-600 text-sm font-semibold text-white transition-colors hover:bg-rose-700 ${FOCUS_RING}`}
                        >
                          {t('template.confirmButton')}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Template picker opened from the toolbar. Mount it to open it. */
export function TemplateDialog({
  onApply,
  onClose,
}: {
  onApply: (id: TripTemplateId) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={(event) => {
        // StrictMode's effect replay also fires this event, but then the dialog is open again.
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-slate-900/35 p-3 backdrop-blur-sm backdrop:bg-transparent open:grid sm:p-6"
    >
      <div className="flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/95 text-slate-700 shadow-2xl">
        <header className="flex items-center justify-between gap-2 border-b border-slate-200/80 py-3 pr-3 pl-5">
          <div>
            <h2 id={headingId} className="text-lg font-extrabold tracking-tight text-slate-900">
              {t('template.title')}
            </h2>
            <p className="text-xs break-keep text-slate-600">{t('template.hint')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className={`grid size-10 shrink-0 place-items-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 ${FOCUS_RING}`}
          >
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
          <TemplateList onApply={onApply} />
        </div>
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

const PACKING_PRESETS: {
  id: string;
  labelKey: 'checklist.presetJapan' | 'checklist.presetKorea' | 'checklist.presetOnsen' | 'checklist.presetFlight';
  items: Record<Locale, { text: string; category: ChecklistCategory }[]>;
}[] = [
  {
    id: 'japan',
    labelKey: 'checklist.presetJapan',
    items: {
      ko: [
        { text: 'Visit Japan Web 입국·세관 QR 등록', category: 'docs' },
        { text: '110V 돼지코 어댑터 (일본용)', category: 'transit' },
        { text: '동전지갑 · 현금 엔화 (소도시/현금전용 식당)', category: 'etc' },
        { text: 'Suica / ICOCA / 모바일 교통카드 충전', category: 'transit' },
      ],
      en: [
        { text: 'Visit Japan Web immigration & customs QR', category: 'docs' },
        { text: 'Type-A power adapter (100V Japan)', category: 'transit' },
        { text: 'Coin pouch & JPY cash (cash-only spots)', category: 'etc' },
        { text: 'Suica / ICOCA / Apple Wallet transit card', category: 'transit' },
      ],
      ja: [
        { text: 'パスポート・ホテル予約確認書', category: 'docs' },
        { text: 'Suica / ICOCA / 交通系ICカードチャージ', category: 'transit' },
        { text: '現金・小銭入れ（現金のみのお店用）', category: 'etc' },
        { text: 'モバイルバッテリー・充電ケーブル', category: 'transit' },
      ],
    },
  },
  {
    id: 'korea',
    labelKey: 'checklist.presetKorea',
    items: {
      ko: [
        { text: '티머니 / 후불교통카드 확인', category: 'transit' },
        { text: '네이버지도 · 카카오맵 오프라인 저장', category: 'transit' },
        { text: '보조배터리 · 220V 충전기', category: 'etc' },
      ],
      en: [
        { text: 'K-ETA / Q-CODE check (if applicable)', category: 'docs' },
        { text: 'T-money / WOWPASS transit card', category: 'transit' },
        { text: 'Naver Map / KakaoMap + Type-C/F 220V plug', category: 'transit' },
        { text: 'KRW cash for street markets', category: 'etc' },
      ],
      ja: [
        { text: 'K-ETA・電子入国申告書（必要時）', category: 'docs' },
        { text: 'T-money / WOWPASS 交通カード', category: 'transit' },
        { text: 'SE/Cタイプ変換プラグ（韓国220V用）', category: 'transit' },
        { text: 'NAVERマップ / KakaoMap インストール', category: 'transit' },
      ],
    },
  },
  {
    id: 'onsen',
    labelKey: 'checklist.presetOnsen',
    items: {
      ko: [
        { text: '작은 손수건 · 헤어밴드 (온천용)', category: 'clothes' },
        { text: '보습 로션 · 립밤', category: 'clothes' },
        { text: '핫팩 · 방풍 아우터 · 접이식 우산', category: 'clothes' },
      ],
      en: [
        { text: 'Small hand towel & hair tie (onsen)', category: 'clothes' },
        { text: 'Moisturizer & lip balm', category: 'clothes' },
        { text: 'Heat packs, windproof layer & compact umbrella', category: 'clothes' },
      ],
      ja: [
        { text: 'ハンドタオル・ヘアゴム（温泉用）', category: 'clothes' },
        { text: '保湿クリーム・リップクリーム', category: 'clothes' },
        { text: '防寒アウター・折りたたみ傘', category: 'clothes' },
      ],
    },
  },
  {
    id: 'flight',
    labelKey: 'checklist.presetFlight',
    items: {
      ko: [
        { text: '여권 (유효기간 6개월 이상 확인)', category: 'docs' },
        { text: '해외 여행자 보험 가입 증서', category: 'docs' },
        { text: 'eSIM / 로밍 개통 확인', category: 'transit' },
        { text: '보조배터리 (기내 반입 필수 · 위탁 불가)', category: 'etc' },
      ],
      en: [
        { text: 'Passport (6+ months validity)', category: 'docs' },
        { text: 'Travel insurance policy', category: 'docs' },
        { text: 'eSIM / pocket Wi-Fi activation', category: 'transit' },
        { text: 'Power bank (carry-on bag only)', category: 'etc' },
      ],
      ja: [
        { text: 'パスポート（残存有効期間を確認）', category: 'docs' },
        { text: '海外旅行保険の加入証書', category: 'docs' },
        { text: 'eSIM / ポケットWi-Fi 設定確認', category: 'transit' },
        { text: 'モバイルバッテリー（機内持ち込み必須）', category: 'etc' },
      ],
    },
  },
];

function ChecklistView({
  trip,
  onToggleChecklist,
  onAddChecklist,
  onAddChecklistBatch,
  onDeleteChecklist,
}: BudgetPanelProps) {
  const { locale, t } = useLocale();
  const [text, setText] = useState('');
  const [category, setCategory] = useState<ChecklistCategory>('docs');

  const { checklist } = trip;
  const total = checklist.length;
  const done = checklist.filter((item) => item.checked).length;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onAddChecklist(trimmed, category);
    setText('');
  };

  return (
    <>
      <section className={CARD}>
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
            <ListChecks className="size-4 text-emerald-600" aria-hidden />
            {t(total > 0 && done === total ? 'checklist.allDone' : 'checklist.progress')}
          </h3>
          <p className="text-sm font-semibold text-slate-600 tabular-nums">
            {t('checklist.count', { done, total })}
          </p>
        </div>
        <Bar ratio={total > 0 ? done / total : 0} color="#10b981" />
      </section>

      {onAddChecklistBatch && (
        <section className={CARD}>
          <p className="mb-2 text-xs font-bold text-slate-700">
            <span aria-hidden>✨</span> {t('checklist.presetsTitle')}
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {PACKING_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onAddChecklistBatch(preset.items[locale])}
                className={`flex min-h-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50/80 px-2 text-xs font-bold whitespace-nowrap text-slate-800 transition-colors hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-900 ${FOCUS_RING}`}
              >
                + {t(preset.labelKey)}
              </button>
            ))}
          </div>
        </section>
      )}

      <form onSubmit={handleSubmit} className={`${CARD} space-y-2`}>
        <input
          type="text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label={t('checklist.newItem')}
          placeholder={t('checklist.placeholder')}
          className={`h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 ${FOCUS_RING}`}
        />
        <div className="flex gap-2">
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value as ChecklistCategory)}
            aria-label={t('checklist.category')}
            className={`h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 ${FOCUS_RING}`}
          >
            {CHECKLIST_GROUPS.map(({ key }) => (
              <option key={key} value={key}>
                {t(`checklist.${key}`)}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!text.trim()}
            className={`flex h-11 items-center gap-1 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 ${FOCUS_RING}`}
          >
            <Plus className="size-4" aria-hidden />
            {t('checklist.add')}
          </button>
        </div>
      </form>

      {total === 0 && (
        <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">
          {t('checklist.empty')}
        </p>
      )}

      {CHECKLIST_GROUPS.map(({ key, emoji }) => {
        const group = checklist.filter((item) => item.category === key);
        if (group.length === 0) return null;
        return (
          <section key={key} className={CARD}>
            <h3 className="mb-1.5 flex items-center justify-between text-sm font-bold text-slate-800">
              <span>
                <span aria-hidden>{emoji}</span> {t(`checklist.${key}`)}
              </span>
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                {group.filter((item) => item.checked).length}/{group.length}
              </span>
            </h3>
            <ul className="-mx-2">
              {group.map((item) => (
                <li key={item.id} className="group flex items-center">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={item.checked}
                    onClick={() => onToggleChecklist(item.id)}
                    className={`flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left text-sm transition-colors hover:bg-slate-100/80 ${FOCUS_RING}`}
                  >
                    <span
                      className={`grid size-6 shrink-0 place-items-center rounded-lg border-2 transition-colors ${
                        item.checked
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white text-transparent'
                      }`}
                    >
                      <Check className="size-4" strokeWidth={3} aria-hidden />
                    </span>
                    <span
                      className={`min-w-0 py-2 break-words ${
                        item.checked ? 'text-slate-500 line-through' : 'font-medium text-slate-800'
                      }`}
                    >
                      {item.text}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteChecklist(item.id)}
                    aria-label={t('checklist.deleteLabel', { text: item.text })}
                    title={t('common.delete')}
                    className={`grid size-10 shrink-0 place-items-center rounded-xl text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 ${FOCUS_RING}`}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
