import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Locale } from '../types/trip';
import { translate } from './translations';
import type { TranslationKey, TranslationParams } from './translations';

export { localizedDescription, localizedLabel, localizedName } from './translations';

export const LOCALE_STORAGE_KEY = 'krjp-3d-locale';

const DEFAULT_LOCALE: Locale = 'ko';

export type TranslateFn = (key: TranslationKey, params?: TranslationParams) => string;

export interface LocaleContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  /** Text in the current language, e.g. `t('day.short', { day: 3 })`. */
  t: TranslateFn;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

const SEO_META: Record<Locale, { title: string; description: string; ogLocale: string }> = {
  ko: {
    title: '타비오라마 (Tabiorama) | 한·일 3D 여행 디오라마 플래너 · タビオラマ',
    description:
      '한국·일본 전역 3D 지형·4단계 도로/철도·15종 교통카드(Suica·ICOCA·티머니)·JR 레일패스 권역·1시간 날씨·일정 점검·택시 카드를 지원하고, 로그인 없이 URL·파일(.json·PNG·.ics·PDF)로 공유하는 무료 여행 플래너.',
    ogLocale: 'ko_KR',
  },
  en: {
    title: 'Tabiorama | Japan & Korea 3D Travel Diorama Planner',
    description:
      'Plan South Korea & Japan trips on a real-scale 3D diorama with 4-tier roads & rail, 15 IC card & JR Rail Pass coverage zones, 1-hour live weather FX, Trip Inspector, Taxi Card, and zero-login URL/file (.json, PNG, .ics, PDF) sharing.',
    ogLocale: 'en_US',
  },
  ja: {
    title: 'タビオラマ (Tabiorama) | 日韓 3D 旅行ジオラマプランナー',
    description:
      '日本・韓国全土の3D地形と道路・新幹線・KTX、15種の交通系IC・JRレールパス利用エリア、1時間天気、旅程チェック、タクシーカードを網羅。ログイン不要でURL・ファイル(.json・PNG・.ics・PDF)共有できる無料プランナー。',
    ogLocale: 'ja_JP',
  },
};

const SITE_ORIGIN = 'https://go.tabiorama.workers.dev';

function updateMetaTag(selector: string, content: string) {
  const el = document.querySelector<HTMLMetaElement>(selector);
  if (el) el.content = content;
}

function updateCanonical(href: string) {
  const el = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (el) el.href = href;
}

function isLocale(value: string | null): value is Locale {
  return value === 'ko' || value === 'en' || value === 'ja';
}

/** Reads `?lang=ko|en|ja` first (for hreflang SEO links), then localStorage, then browser language. */
export function readSavedLocale(): Locale {
  try {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('lang');
      if (isLocale(param)) return param;
    }
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(saved)) return saved;
    if (typeof navigator !== 'undefined') {
      const lang = (navigator.language || '').toLowerCase();
      if (lang.startsWith('ja')) return 'ja';
      if (lang.startsWith('en')) return 'en';
      if (lang.startsWith('ko')) return 'ko';
    }
    return DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(readSavedLocale);

  useEffect(() => {
    const seo = SEO_META[locale];
    document.documentElement.lang = locale;

    // Preserve dynamic OG metadata injected by Worker on /s/:id shared links.
    const isSharedPath =
      typeof window !== 'undefined' && /^\/s\/[a-z0-9]{6,12}\/?$/i.test(window.location.pathname);
    if (!isSharedPath) {
      document.title = seo.title;
      updateMetaTag('meta[name="description"]', seo.description);
      updateMetaTag('meta[property="og:title"]', seo.title);
      updateMetaTag('meta[property="og:description"]', seo.description);
      updateMetaTag('meta[property="og:locale"]', seo.ogLocale);
      updateMetaTag('meta[name="twitter:title"]', seo.title);
      updateMetaTag('meta[name="twitter:description"]', seo.description);

      // Keep canonical self-referencing for explicit ?lang=ko|en|ja hreflang alternates.
      if (typeof window !== 'undefined') {
        const param = new URLSearchParams(window.location.search).get('lang');
        const canonical = isLocale(param) ? `${SITE_ORIGIN}/?lang=${param}` : `${SITE_ORIGIN}/`;
        updateCanonical(canonical);
        updateMetaTag('meta[property="og:url"]', canonical);
      }
    }
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch (error) {
      console.warn('Could not save the language setting.', error);
    }
  }, [locale]);

  const toggleLocale = useCallback(
    () => setLocale((current) => (current === 'ko' ? 'en' : current === 'en' ? 'ja' : 'ko')),
    [],
  );
  const t = useCallback<TranslateFn>((key, params) => translate(locale, key, params), [locale]);

  const value = useMemo(
    () => ({ locale, setLocale, toggleLocale, t }),
    [locale, toggleLocale, t],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (!value) throw new Error('useLocale must be used inside <LocaleProvider>');
  return value;
}
