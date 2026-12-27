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
    title: '타비오라마 (Tabiorama) | 한·일 3D 여행 디오라마 플래너',
    description:
      '대한민국과 일본 전역의 실제 3D 지형·도로·KTX·신칸센·항공 경로와 1시간 단위 실시간 날씨로 여행 일정을 계획하고, 로그인 없이 짧은 URL로 공유하는 타비오라마.',
    ogLocale: 'ko_KR',
  },
  en: {
    title: 'Tabiorama | Japan & Korea 3D Travel Diorama Planner',
    description:
      'Plan South Korea & Japan trips on a real 3D diorama with roads, Shinkansen, KTX, flights, hourly live weather FX, budget splitting, and instant short URL sharing—no login required.',
    ogLocale: 'en_US',
  },
  ja: {
    title: 'タビオラマ (Tabiorama) | 日韓 3D 旅行ジオラマプランナー',
    description:
      '日本全土と韓国全土のリアルな3D地形と道路・新幹線・KTX・航空ルート・1時間ごとの天気で旅行日程を作成し、ログイン不要で短縮URL共有できるタビオラマ。',
    ogLocale: 'ja_JP',
  },
};

function updateMetaTag(selector: string, content: string) {
  const el = document.querySelector<HTMLMetaElement>(selector);
  if (el) el.content = content;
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
    document.title = seo.title;
    updateMetaTag('meta[name="description"]', seo.description);
    updateMetaTag('meta[property="og:title"]', seo.title);
    updateMetaTag('meta[property="og:description"]', seo.description);
    updateMetaTag('meta[property="og:locale"]', seo.ogLocale);
    updateMetaTag('meta[name="twitter:title"]', seo.title);
    updateMetaTag('meta[name="twitter:description"]', seo.description);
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
