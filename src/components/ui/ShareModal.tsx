import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CalendarDays, Copy, Download, Eye, Info, MapPin, X } from 'lucide-react';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { useLocale } from '../../i18n/LocaleContext';
import type { Locale, TripData } from '../../types/trip';
import { buildShareUrl, copyToClipboard } from '../../utils/shareUrl';

export interface ShareModalProps {
  isOpen: boolean;
  trip: TripData;
  onClose: () => void;
  onCopied: () => void;
}

export interface IncomingShareModalProps {
  sharedTrip: TripData;
  /** Number of stops in the trip that is already saved in this browser. */
  existingCount: number;
  onSaveToBrowser: () => void;
  onPreviewOnly: () => void;
  /** Also called when the dialog is dismissed. */
  onKeepMine: () => void;
}

const COPIED: Record<Locale, string> = { ko: '복사 완료! ✓', ja: 'コピー完了 ✓' };
const EMPTY_NOTE: Record<Locale, string> = {
  ko: '아직 비어 있는 여행이에요. 지금 공유해도 되지만, 일정이나 지역 템플릿을 먼저 추가하는 걸 추천해요.',
  ja: 'まだ予定のない旅行です。このまま共有もできますが、先に予定やエリア別テンプレートを追加するのがおすすめです。',
};
const SAVE_AND_OPEN: Record<Locale, string> = {
  ko: '내 브라우저에 저장하고 열기',
  ja: 'このブラウザに保存して開く',
};
const PREVIEW_ONLY: Record<Locale, string> = {
  ko: '미리보기만 하기 (내 일정 유지)',
  ja: 'プレビューのみ（自分のプランは維持）',
};
const KEEP_MINE: Record<Locale, string> = {
  ko: '닫고 내 일정 보기',
  ja: '閉じて自分のプランを見る',
};

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
const SOLID_BUTTON = `flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white shadow-sm transition-colors ${FOCUS_RING}`;
const PRIMARY_BUTTON = `${SOLID_BUTTON} bg-rose-600 hover:bg-rose-700`;
const SUCCESS_BUTTON = `${SOLID_BUTTON} bg-emerald-700 hover:bg-emerald-800`;
const SECONDARY_BUTTON = `flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 ${FOCUS_RING}`;

/** Shows the link that holds the whole trip. */
export function ShareModal({ isOpen, ...props }: ShareModalProps) {
  return isOpen ? <ShareDialog {...props} /> : null;
}

function ShareDialog({ trip, onClose, onCopied }: Omit<ShareModalProps, 'isOpen'>) {
  const { locale, t } = useLocale();
  const url = useMemo(() => buildShareUrl(trip), [trip]);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const urlRef = useRef<HTMLInputElement>(null);
  const copied = copyState === 'copied';

  const handleCopy = async () => {
    if (await copyToClipboard(url)) {
      setCopyState('copied');
      onCopied();
    } else {
      setCopyState('failed');
      urlRef.current?.select();
    }
  };

  return (
    <ModalShell title={t('share.title')} closeOnBackdrop onDismiss={onClose}>
      <p className="text-sm leading-relaxed break-keep text-slate-600">{t('share.desc')}</p>

      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
        <p className="font-bold break-keep text-slate-900">{trip.title}</p>
        <p className="mt-1.5 w-fit rounded-md bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700 tabular-nums">
          {t('share.stats', {
            days: trip.dayCount,
            items: trip.items.length,
            length: url.length.toLocaleString(),
          })}
        </p>
      </div>

      {trip.items.length === 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed font-medium break-keep text-amber-900">
          {EMPTY_NOTE[locale]}
        </p>
      )}

      <div className="space-y-2">
        <input
          ref={urlRef}
          type="text"
          readOnly
          value={url}
          onFocus={(event) => event.target.select()}
          aria-label={t('toolbar.share')}
          className={`h-11 w-full truncate rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-700 ${FOCUS_RING}`}
        />
        <button
          type="button"
          onClick={handleCopy}
          className={copied ? SUCCESS_BUTTON : PRIMARY_BUTTON}
        >
          {!copied && <Copy className="size-4" aria-hidden />}
          <span aria-live="polite">{copied ? COPIED[locale] : t('share.copy')}</span>
        </button>
        {copyState === 'failed' && (
          <p role="alert" className="text-xs font-medium break-keep text-rose-700">
            {t('share.copyFailed')}
          </p>
        )}
      </div>

      <p className="flex gap-2 text-xs leading-relaxed break-keep text-slate-600">
        <Info className="mt-0.5 size-4 shrink-0 text-sky-600" aria-hidden />
        {t('share.noLoginNote')}
      </p>
    </ModalShell>
  );
}

/** Asks what to do with a shared trip when this browser already holds one. Mount it to open it. */
export function IncomingShareModal({
  sharedTrip,
  existingCount,
  onSaveToBrowser,
  onPreviewOnly,
  onKeepMine,
}: IncomingShareModalProps) {
  const { locale, t } = useLocale();
  const { title, subtitle, dayCount, items } = sharedTrip;

  return (
    <ModalShell title={t('share.incomingTitle')} onDismiss={onKeepMine}>
      <div className="rounded-2xl border border-sky-200 bg-linear-to-br from-sky-50 to-rose-50 px-4 py-3">
        <p className="text-base font-extrabold break-keep text-slate-900">{title}</p>
        {subtitle && <p className="mt-0.5 text-sm break-keep text-slate-600">{subtitle}</p>}
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-slate-700 tabular-nums">
          <span className="flex items-center gap-1.5">
            <CalendarDays className="size-4 text-rose-600" aria-hidden />
            {dayCount === 1
              ? t('trip.dayTrip')
              : t('trip.duration', { nights: dayCount - 1, days: dayCount })}
          </span>
          <span className="flex items-center gap-1.5">
            <MapPin className="size-4 text-rose-600" aria-hidden />
            {t('day.itemCount', { count: items.length })}
          </span>
        </p>
      </div>

      <p className="text-sm leading-relaxed break-keep text-slate-600">
        {t('share.incomingDesc', { title, days: dayCount, items: items.length })}
      </p>

      <div className="space-y-2">
        <button type="button" onClick={onSaveToBrowser} className={PRIMARY_BUTTON}>
          <Download className="size-4" aria-hidden />
          {SAVE_AND_OPEN[locale]}
        </button>
        <button type="button" onClick={onPreviewOnly} className={SECONDARY_BUTTON}>
          <Eye className="size-4" aria-hidden />
          {PREVIEW_ONLY[locale]}
        </button>
        <button type="button" onClick={onKeepMine} className={SECONDARY_BUTTON}>
          {KEEP_MINE[locale]}
          <span className="font-medium text-slate-500">
            {t('day.itemCount', { count: existingCount })}
          </span>
        </button>
      </div>
    </ModalShell>
  );
}

function ModalShell({
  title,
  closeOnBackdrop = false,
  onDismiss,
  children,
}: {
  title: string;
  closeOnBackdrop?: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const dismiss = useLatestCallback(onDismiss);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // Escape closes the dialog natively. StrictMode's effect replay also ends up here, but then the
    // dialog is open again.
    const handleClose = () => {
      if (!dialog.open) dismiss();
    };
    dialog.addEventListener('close', handleClose);
    dialog.showModal();
    return () => {
      // Removed first, so that choosing a button does not count as dismissing the dialog too.
      dialog.removeEventListener('close', handleClose);
      dialog.close();
    };
  }, [dismiss]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onDismiss();
      }}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-slate-900/35 p-3 backdrop-blur-sm backdrop:bg-transparent open:grid sm:p-6"
    >
      <div className="flex max-h-full min-h-0 w-full max-w-md flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/95 text-slate-700 shadow-2xl">
        <header className="flex items-center justify-between gap-2 border-b border-slate-200/80 py-3 pr-3 pl-5">
          <h2
            id={headingId}
            className="text-lg font-extrabold tracking-tight break-keep text-slate-900"
          >
            <span aria-hidden>🔗</span> {title}
          </h2>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t('common.close')}
            title={t('common.close')}
            className={`grid size-10 shrink-0 place-items-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 ${FOCUS_RING}`}
          >
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-5">{children}</div>
      </div>
    </dialog>
  );
}
