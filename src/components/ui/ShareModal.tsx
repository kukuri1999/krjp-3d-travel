import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, ReactNode } from 'react';
import {
  CalendarDays,
  CalendarPlus,
  Check,
  Copy,
  Download,
  Eye,
  FileJson,
  FolderDown,
  Image as ImageIcon,
  Info,
  Link2,
  LoaderCircle,
  MapPin,
  MessageSquareText,
  Printer,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { useLocale } from '../../i18n/LocaleContext';
import type { Locale, TripData } from '../../types/trip';
import { buildShareUrl, copyToClipboard, createShortShareUrl } from '../../utils/shareUrl';
import type { ShortShareResult } from '../../utils/shareUrl';
import {
  buildTripJsonFile,
  canNativeShareFile,
  downloadTripIcs,
  downloadTripJsonFile,
  downloadTripShareCardPng,
  formatTripAsText,
  shareTripJsonFile,
} from '../../utils/tripExport';

export interface ShareModalProps {
  isOpen: boolean;
  trip: TripData;
  onClose: () => void;
  onCopied: () => void;
  onImportJson?: (file: File) => void;
  onOpenPrint?: () => void;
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

type ShareTab = 'url' | 'file';

/** A QR code holds 2,953 bytes at most. */
const MAX_QR_LENGTH = 2800;
const QR_MARGIN = 1;
/** Smallest size of the QR code on screen, in CSS pixels. */
const QR_MIN_SIZE = 184;

const COMPACT_PRIVACY_NOTE: Record<Locale, string> = {
  ko: '로그인 없이 일정이 링크 안에 그대로 담겨요. 메모, 숙소 주소, 예약번호는 빠지지만, 링크를 가진 사람은 날짜, 장소, 비용을 볼 수 있어요.',
  en: 'Your itinerary is encoded inside the link with no login. Memos, addresses, and booking codes are excluded, but anyone with the link can see dates, places, and budgets.',
  ja: 'ログイン不要で、プランはリンクの中にそのまま入ります。メモ、宿の住所、予約番号は含まれませんが、リンクを持つ人は日付、場所、費用を見られます。',
};
const SHORT_PRIVACY_NOTE: Record<Locale, string> = {
  ko: '축약 URL을 만들기 위해 일정이 서버에 1년간 보관돼요. 링크를 가진 사람은 메모, 주소, 예약번호까지 볼 수 있으니, 공개하고 싶지 않다면 위의 제외 옵션을 켜 주세요.',
  en: 'To create a short URL, your plan is stored on our server for 1 year. Anyone with the link can view memos, addresses, and booking codes—enable the exclusion toggle above to hide them.',
  ja: '短縮URLを作成するため、プランはサーバーに1年間保管されます。リンクを持つ人はメモ、住所、予約番号まで見られるので、見せたくない場合は上の除外オプションをオンにしてください。',
};
const SHORT_COMPACT_PRIVACY_NOTE: Record<Locale, string> = {
  ko: '축약 URL을 만들기 위해 일정이 서버에 1년간 보관돼요. 메모, 숙소 주소, 예약번호는 빠지지만, 링크를 가진 사람은 날짜, 장소, 비용을 볼 수 있어요.',
  en: 'To create a short URL, your plan is stored on our server for 1 year. Memos, hotel addresses, and booking codes are omitted, while dates, places, and budgets remain visible.',
  ja: '短縮URLを作成するため、プランはサーバーに1年間保管されます。メモ、宿の住所、予約番号は含まれませんが、リンクを持つ人は日付、場所、費用を見られます。',
};
const QR_TOO_MANY_STOPS: Record<Locale, string> = {
  ko: '일정이 많아 메모를 빼도 QR 코드에 다 담을 수 없어요. 위의 "링크 복사"로 공유해 주세요.',
  en: 'This trip has too many stops to fit in a QR code even without memos. Use "Copy Link" above to share.',
  ja: '予定が多く、メモを除いてもQRコードに収まりません。上の「リンクをコピー」で共有してください。',
};
const COPIED: Record<Locale, string> = { ko: '복사 완료! ✓', en: 'Copied! ✓', ja: 'コピー完了 ✓' };
const EMPTY_NOTE: Record<Locale, string> = {
  ko: '아직 비어 있는 여행이에요. 지금 공유해도 되지만, 일정이나 지역 템플릿을 먼저 추가하는 걸 추천해요.',
  en: 'This trip is still empty. You can share it now, or add stops / pick a regional template first.',
  ja: 'まだ予定のない旅行です。このまま共有もできますが、先に予定やエリア別テンプレートを追加するのがおすすめです。',
};
const SAVE_AND_OPEN: Record<Locale, string> = {
  ko: '내 브라우저에 저장하고 열기',
  en: 'Save to Browser & Open',
  ja: 'このブラウザに保存して開く',
};
const PREVIEW_ONLY: Record<Locale, string> = {
  ko: '미리보기만 하기 (내 일정 유지)',
  en: 'Preview Only (Keep My Trip)',
  ja: 'プレビューのみ（自分のプランは維持）',
};
const KEEP_MINE: Record<Locale, string> = {
  ko: '닫고 내 일정 보기',
  en: 'Close & View My Trip',
  ja: '閉じて自分のプランを見る',
};

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
const SOLID_BUTTON = `flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white shadow-sm transition-colors ${FOCUS_RING}`;
const PRIMARY_BUTTON = `${SOLID_BUTTON} bg-rose-600 hover:bg-rose-700`;
const SUCCESS_BUTTON = `${SOLID_BUTTON} bg-emerald-700 hover:bg-emerald-800`;
const SECONDARY_BUTTON = `flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 ${FOCUS_RING}`;

/** Unified Itinerary Sharing Hub: Quick URL Share + Share as File (.json, .png, .ics, PDF). */
export function ShareModal({ isOpen, ...props }: ShareModalProps) {
  return isOpen ? <ShareDialog {...props} /> : null;
}

function ShareDialog({
  trip,
  onClose,
  onCopied,
  onImportJson,
  onOpenPrint,
}: Omit<ShareModalProps, 'isOpen'>) {
  const { locale, t } = useLocale();
  const [tab, setTab] = useState<ShareTab>('url');
  const [omitMemos, setOmitMemos] = useState(false);
  const fallbackUrl = useMemo(() => buildShareUrl(trip, { omitMemos }), [trip, omitMemos]);
  const [created, setCreated] = useState<{ fallbackUrl: string; result: ShortShareResult } | null>(
    null,
  );
  const result = created?.fallbackUrl === fallbackUrl ? created.result : null;
  const isCreatingShort = result === null;
  const isShort = result?.isShort ?? false;
  const url = result?.url ?? fallbackUrl;

  const [copyAttempt, setCopyAttempt] = useState<{ url: string; succeeded: boolean } | null>(null);
  const [textCopied, setTextCopied] = useState(false);
  const [jsonSaved, setJsonSaved] = useState(false);
  const [icsSaved, setIcsSaved] = useState(false);
  const [cardSaved, setCardSaved] = useState(false);
  const [isMakingCard, setIsMakingCard] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const lastCopy = copyAttempt?.url === url ? copyAttempt : null;
  const copied = lastCopy?.succeeded === true;
  const urlRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const canShareJsonFile = useMemo(
    () => canNativeShareFile(buildTripJsonFile(trip, { omitMemos })),
    [trip, omitMemos],
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    createShortShareUrl(trip, { omitMemos }, signal).then((next) => {
      if (!signal.aborted) setCreated({ fallbackUrl, result: next });
    });
    return () => controller.abort();
  }, [trip, omitMemos, fallbackUrl]);

  const handleCopyUrl = async () => {
    const succeeded = await copyToClipboard(url);
    setCopyAttempt({ url, succeeded });
    if (succeeded) onCopied();
    else urlRef.current?.select();
  };

  const handleCopyMessengerText = async () => {
    const summary = formatTripAsText(trip, locale, url, { omitMemos });
    const ok = await copyToClipboard(summary);
    if (ok) {
      setTextCopied(true);
      onCopied();
      setTimeout(() => setTextCopied(false), 2500);
    }
  };

  const handleNativeUrlShare = async () => {
    if (!canWebShare) return;
    try {
      await navigator.share({
        title: trip.title,
        text: `${trip.title} (${trip.dayCount}D · ${trip.items.length} stops)`,
        url,
      });
    } catch {
      // User dismissed OS share sheet.
    }
  };

  const handleSaveJson = () => {
    downloadTripJsonFile(trip, { omitMemos });
    setJsonSaved(true);
    setTimeout(() => setJsonSaved(false), 2500);
  };

  const handleNativeFileShare = async () => {
    const outcome = await shareTripJsonFile(trip, { omitMemos });
    if (outcome === 'shared' || outcome === 'downloaded') {
      setJsonSaved(true);
      setTimeout(() => setJsonSaved(false), 2500);
    }
  };

  const handleDownloadIcs = () => {
    downloadTripIcs(trip, locale, url, { omitMemos });
    setIcsSaved(true);
    setTimeout(() => setIcsSaved(false), 2500);
  };

  const handleDownloadPngCard = async () => {
    setIsMakingCard(true);
    try {
      await downloadTripShareCardPng(trip, locale, url);
      setCardSaved(true);
      setTimeout(() => setCardSaved(false), 2500);
    } finally {
      setIsMakingCard(false);
    }
  };

  const handlePickedFile = (file: File | undefined) => {
    if (!file || !onImportJson) return;
    onImportJson(file);
    onClose();
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    handlePickedFile(file);
  };

  const handleDropFile = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setIsDraggingFile(false);
    handlePickedFile(event.dataTransfer.files?.[0]);
  };

  const privacyNote =
    isShort || isCreatingShort
      ? (omitMemos ? SHORT_COMPACT_PRIVACY_NOTE : SHORT_PRIVACY_NOTE)[locale]
      : omitMemos
        ? COMPACT_PRIVACY_NOTE[locale]
        : t('share.noLoginNote');

  return (
    <ModalShell title={t('share.title')} icon="📤" closeOnBackdrop onDismiss={onClose}>
      <p className="text-sm leading-relaxed break-keep text-slate-600">{t('share.desc')}</p>

      {/* Trip summary banner */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5">
        <p className="min-w-0 truncate font-bold text-slate-900">{trip.title}</p>
        <p className="shrink-0 rounded-md bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700 tabular-nums">
          {t('library.stopCount', { days: trip.dayCount, items: trip.items.length })}
        </p>
      </div>

      {/* Mode switcher: Quick URL Share vs Share as File */}
      <div
        role="tablist"
        aria-label={t('share.title')}
        className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-200/70 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'url'}
          onClick={() => setTab('url')}
          className={`flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-extrabold whitespace-nowrap transition-colors sm:text-sm ${FOCUS_RING} ${
            tab === 'url'
              ? 'bg-white text-rose-700 shadow-sm'
              : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
          }`}
        >
          <Link2 className="size-4 shrink-0" aria-hidden />
          {t('share.tabUrl')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'file'}
          onClick={() => setTab('file')}
          className={`flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-extrabold whitespace-nowrap transition-colors sm:text-sm ${FOCUS_RING} ${
            tab === 'file'
              ? 'bg-white text-sky-800 shadow-sm'
              : 'text-slate-600 hover:bg-white/50 hover:text-slate-900'
          }`}
        >
          <FolderDown className="size-4 shrink-0" aria-hidden />
          {t('share.tabFile')}
        </button>
      </div>

      {trip.items.length === 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed font-medium break-keep text-amber-900">
          {EMPTY_NOTE[locale]}
        </p>
      )}

      {/* Privacy toggle (applies to URL, chat text, .json file, and .ics) */}
      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold break-keep text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-50 sm:text-sm">
        <input
          type="checkbox"
          checked={omitMemos}
          onChange={(event) => setOmitMemos(event.target.checked)}
          className={`size-4.5 shrink-0 cursor-pointer accent-rose-600 ${FOCUS_RING}`}
        />
        <span>
          <span aria-hidden>🔒</span> {t('share.compactToggle')}
        </span>
      </label>

      {tab === 'url' ? (
        <div role="tabpanel" className="space-y-3.5">
          <div className="space-y-2">
            <div role="status" className="flex flex-wrap items-center gap-2 text-xs font-bold empty:hidden">
              {isCreatingShort && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                  {t('share.creatingShort')}
                </span>
              )}
              {isShort && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800">
                  <span aria-hidden>⚡</span> {t('share.shortBadge')}
                </span>
              )}
              <span className="ml-auto text-[11px] font-semibold text-slate-500 tabular-nums">
                {url.length.toLocaleString()} chars
              </span>
            </div>

            <input
              ref={urlRef}
              type="text"
              readOnly
              value={url}
              onFocus={(event) => event.target.select()}
              aria-label={t('toolbar.share')}
              className={`h-11 w-full truncate rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-700 ${FOCUS_RING}`}
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopyUrl}
                className={copied ? SUCCESS_BUTTON : PRIMARY_BUTTON}
              >
                {!copied && <Copy className="size-4" aria-hidden />}
                <span aria-live="polite">{copied ? COPIED[locale] : t('share.copy')}</span>
              </button>
              {canWebShare && (
                <button
                  type="button"
                  onClick={handleNativeUrlShare}
                  aria-label={t('share.nativeShare')}
                  title={t('share.nativeShare')}
                  className={`flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-bold text-slate-800 transition-colors hover:bg-slate-50 ${FOCUS_RING}`}
                >
                  <Share2 className="size-4 text-sky-700" aria-hidden />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleCopyMessengerText}
              className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors ${FOCUS_RING} ${
                textCopied
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : 'border-amber-200 bg-amber-50/80 text-amber-950 hover:border-amber-300 hover:bg-amber-100/70'
              }`}
            >
              {textCopied ? (
                <Check className="size-4 text-emerald-600" aria-hidden />
              ) : (
                <MessageSquareText className="size-4 text-amber-600" aria-hidden />
              )}
              <span>{textCopied ? COPIED[locale] : t('share.copyText')}</span>
            </button>

            {lastCopy?.succeeded === false && (
              <p role="alert" className="text-xs font-medium break-keep text-rose-700">
                {t('share.copyFailed')}
              </p>
            )}
          </div>

          {isCreatingShort ? (
            <QrFigure size={QR_MIN_SIZE}>
              <LoaderCircle className="size-6 animate-spin text-slate-400" aria-hidden />
            </QrFigure>
          ) : url.length <= MAX_QR_LENGTH ? (
            <ShareQrCode url={url} />
          ) : (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed font-medium break-keep text-amber-900">
              {omitMemos ? QR_TOO_MANY_STOPS[locale] : t('share.qrTooLong')}
            </p>
          )}

          <p className="flex gap-2 text-xs leading-relaxed break-keep text-slate-600">
            <Info className="mt-0.5 size-4 shrink-0 text-sky-600" aria-hidden />
            {privacyNote}
          </p>
        </div>
      ) : (
        <div role="tabpanel" className="space-y-2.5">
          {/* 1. Tabiorama JSON Trip File (Export + Direct Import) */}
          <div className="space-y-2.5 rounded-2xl border border-sky-200 bg-sky-50/50 p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-700 text-white shadow-xs">
                <FileJson className="size-4.5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-extrabold text-slate-900">{t('share.fileJsonTitle')}</p>
                <p className="mt-0.5 text-xs leading-relaxed break-keep text-slate-600">
                  {t('share.fileJsonDesc')}
                </p>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSaveJson}
                className={`flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold text-white shadow-xs transition-colors ${FOCUS_RING} ${
                  jsonSaved ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-sky-700 hover:bg-sky-800'
                }`}
              >
                {jsonSaved ? (
                  <Check className="size-4" aria-hidden />
                ) : (
                  <Download className="size-4" aria-hidden />
                )}
                {jsonSaved ? t('share.downloaded') : t('share.fileJsonSave')}
              </button>
              {canShareJsonFile && (
                <button
                  type="button"
                  onClick={handleNativeFileShare}
                  className={`flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-sky-300 bg-white px-3 text-xs font-bold text-sky-900 transition-colors hover:bg-sky-100/70 ${FOCUS_RING}`}
                >
                  <Share2 className="size-3.5" aria-hidden />
                  {t('share.fileJsonNative')}
                </button>
              )}
            </div>

            {onImportJson && (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={handleDropFile}
                  className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-2 text-xs font-bold transition-colors ${FOCUS_RING} ${
                    isDraggingFile
                      ? 'border-sky-600 bg-sky-100 text-sky-950'
                      : 'border-slate-300 bg-white/90 text-slate-700 hover:border-sky-400 hover:bg-white'
                  }`}
                >
                  <Upload className="size-4 text-sky-700" aria-hidden />
                  {t('share.fileImportPrompt')}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </>
            )}
          </div>

          {/* 2. Summary Card PNG */}
          <FileActionCard
            icon={<ImageIcon className="size-4.5" aria-hidden />}
            iconBg="bg-rose-600"
            title={t('share.fileCardTitle')}
            desc={t('share.fileCardDesc')}
            buttonLabel={cardSaved ? t('share.downloaded') : t('share.fileCardSave')}
            done={cardSaved}
            loading={isMakingCard}
            onClick={handleDownloadPngCard}
          />

          {/* 3. Calendar .ics */}
          <FileActionCard
            icon={<CalendarPlus className="size-4.5" aria-hidden />}
            iconBg="bg-emerald-600"
            title={t('share.fileIcsTitle')}
            desc={t('share.fileIcsDesc')}
            buttonLabel={icsSaved ? t('share.downloaded') : t('share.fileIcsSave')}
            done={icsSaved}
            disabled={trip.items.length === 0}
            onClick={handleDownloadIcs}
          />

          {/* 4. Printable PDF Booklet */}
          {onOpenPrint && (
            <FileActionCard
              icon={<Printer className="size-4.5" aria-hidden />}
              iconBg="bg-slate-800"
              title={t('share.filePdfTitle')}
              desc={t('share.filePdfDesc')}
              buttonLabel={t('share.filePdfOpen')}
              onClick={() => {
                onClose();
                onOpenPrint();
              }}
            />
          )}
        </div>
      )}
    </ModalShell>
  );
}

function FileActionCard({
  icon,
  iconBg,
  title,
  desc,
  buttonLabel,
  done = false,
  loading = false,
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  iconBg: string;
  title: string;
  desc: string;
  buttonLabel: string;
  done?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">
      <span
        className={`grid size-9 shrink-0 place-items-center rounded-xl text-white shadow-xs ${iconBg}`}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-extrabold text-slate-900">{title}</p>
        <p className="mt-0.5 text-[11px] leading-snug break-keep text-slate-600">{desc}</p>
      </div>
      <button
        type="button"
        disabled={disabled || loading}
        onClick={onClick}
        className={`flex min-h-9 shrink-0 items-center gap-1 rounded-xl border px-3 text-xs font-bold whitespace-nowrap transition-colors disabled:opacity-45 ${FOCUS_RING} ${
          done
            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
            : 'border-slate-300 bg-slate-50 text-slate-800 hover:border-slate-400 hover:bg-slate-100'
        }`}
      >
        {loading ? (
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
        ) : done ? (
          <Check className="size-3.5 text-emerald-600" aria-hidden />
        ) : (
          <Download className="size-3.5" aria-hidden />
        )}
        {buttonLabel}
      </button>
    </div>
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
    <QrFigure size={size}>
      {image?.url === url && (
        <img src={image.src} alt={t('share.qrTitle')} className="size-full" />
      )}
    </QrFigure>
  );
}

function QrFigure({ size, children }: { size: number; children: ReactNode }) {
  const { t } = useLocale();
  return (
    <figure className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="grid aspect-square max-w-full place-items-center" style={{ width: size }}>
        {children}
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
    <ModalShell title={t('share.incomingTitle')} icon="🔗" onDismiss={onKeepMine}>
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
  icon = '📤',
  closeOnBackdrop = false,
  onDismiss,
  children,
}: {
  title: string;
  icon?: string;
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
    const handleClose = () => {
      if (!dialog.open) dismiss();
    };
    dialog.addEventListener('close', handleClose);
    dialog.showModal();
    return () => {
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
      <div className="flex max-h-full min-h-0 w-full max-w-md flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/96 text-slate-700 shadow-2xl">
        <header className="flex items-center justify-between gap-2 border-b border-slate-200/80 py-3 pr-3 pl-5">
          <h2
            id={headingId}
            className="text-lg font-extrabold tracking-tight break-keep text-slate-900"
          >
            <span aria-hidden>{icon}</span> {title}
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
        <div className="min-h-0 space-y-3.5 overflow-y-auto overscroll-contain p-5">{children}</div>
      </div>
    </dialog>
  );
}
