import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CalendarDays, Copy, Download, Eye, Info, MapPin, X } from 'lucide-react';
import QRCode from 'qrcode';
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

/** Trips whose full link is longer than this open with the short link, so that a QR code fits. */
const AUTO_COMPACT_LENGTH = 2400;
/** A QR code holds 2,953 bytes at most. */
const MAX_QR_LENGTH = 2800;
const QR_MARGIN = 1;
/** Smallest size of the QR code on screen, in CSS pixels. */
const QR_MIN_SIZE = 184;

const COMPACT_DESC: Record<Locale, string> = {
  ko: '일정과 이동 경로를 담은 짧은 링크예요. 메모, 숙소 주소, 예약번호와 아직 체크하지 않은 기본 준비물은 빠져요.',
  ja: '予定と移動ルートを入れた短縮リンクです。メモ、宿の住所、予約番号、まだチェックしていない標準の持ち物は含まれません。',
};
const COMPACT_PRIVACY_NOTE: Record<Locale, string> = {
  ko: '로그인도 서버 저장도 없어요. 메모, 숙소 주소, 예약번호는 빠지지만, 링크를 가진 사람은 날짜, 장소, 비용을 볼 수 있어요.',
  ja: 'ログインもサーバー保存も不要です。メモ、宿の住所、予約番号は含まれませんが、リンクを持つ人は日付、場所、費用を見られます。',
};
const QR_TOO_MANY_STOPS: Record<Locale, string> = {
  ko: '일정이 많아 짧은 링크로도 QR 코드에 다 담을 수 없어요. 위의 "링크 복사"로 공유해 주세요.',
  ja: '予定が多く、短縮リンクでもQRコードに収まりません。上の「リンクをコピー」で共有してください。',
};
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
  const [omitMemos, setOmitMemos] = useState(
    () => buildShareUrl(trip).length > AUTO_COMPACT_LENGTH,
  );
  const url = useMemo(() => buildShareUrl(trip, { omitMemos }), [trip, omitMemos]);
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
      <p className="text-sm leading-relaxed break-keep text-slate-600">
        {omitMemos ? COMPACT_DESC[locale] : t('share.desc')}
      </p>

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

      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold break-keep text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-50">
        <input
          type="checkbox"
          checked={omitMemos}
          onChange={(event) => {
            setOmitMemos(event.target.checked);
            // Whatever was copied before is not the link shown now.
            setCopyState('idle');
          }}
          className={`size-5 shrink-0 cursor-pointer accent-rose-600 ${FOCUS_RING}`}
        />
        <span>
          <span aria-hidden>⚡</span> {t('share.compactToggle')}
        </span>
      </label>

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

      {url.length <= MAX_QR_LENGTH ? (
        <ShareQrCode url={url} />
      ) : (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed font-medium break-keep text-amber-900">
          {omitMemos ? QR_TOO_MANY_STOPS[locale] : t('share.qrTooLong')}
        </p>
      )}

      <p className="flex gap-2 text-xs leading-relaxed break-keep text-slate-600">
        <Info className="mt-0.5 size-4 shrink-0 text-sky-600" aria-hidden />
        {omitMemos ? COMPACT_PRIVACY_NOTE[locale] : t('share.noLoginNote')}
      </p>
    </ModalShell>
  );
}

/**
 * Long links make dense codes, so every module gets the same whole number of pixels, and at least
 * two. Squeezed into a fixed size, phones could not read them.
 */
function ShareQrCode({ url }: { url: string }) {
  const { t } = useLocale();
  const [image, setImage] = useState<{ url: string; src: string } | null>(null);
  const size = useMemo(() => {
    const { modules } = QRCode.create(url, { errorCorrectionLevel: 'L' });
    const side = modules.size + 2 * QR_MARGIN;
    return side * Math.max(2, Math.ceil(QR_MIN_SIZE / side));
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    // Twice the size on screen keeps it sharp on high-density displays.
    QRCode.toDataURL(url, { width: size * 2, margin: QR_MARGIN, errorCorrectionLevel: 'L' }).then(
      (src) => {
        if (!cancelled) setImage({ url, src });
      },
      (error: unknown) => console.warn('Could not draw the QR code.', error),
    );
    return () => {
      cancelled = true;
    };
  }, [url, size]);

  return (
    <figure className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="aspect-square max-w-full" style={{ width: size }}>
        {/* Until the new code is drawn, the old one would open the wrong link. */}
        {image?.url === url && (
          <img src={image.src} alt={t('share.qrTitle')} className="size-full" />
        )}
      </div>
      <figcaption className="text-xs font-bold text-slate-700">
        <span aria-hidden>📱</span> {t('share.qrTitle')}
      </figcaption>
    </figure>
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
