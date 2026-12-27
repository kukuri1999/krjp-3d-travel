import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, Copy, MapPin, Plus, Trash2, X } from 'lucide-react';
import { useLatestCallback } from '../../hooks/useLatestCallback';
import { useLocale } from '../../i18n/LocaleContext';
import type { SavedTripEntry, TripLibrary, TripTemplateId } from '../../types/trip';
import { TemplateList } from './BudgetPanel';

export interface TripLibraryModalProps {
  isOpen: boolean;
  library: TripLibrary;
  onClose: () => void;
  onSelectTrip: (entryId: string) => void;
  onCreateBlankTrip: () => void;
  onCreateFromTemplate: (templateId: TripTemplateId) => void;
  onDuplicateTrip: (entryId: string) => void;
  onDeleteTrip: (entryId: string) => void;
}

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500';
const ACTION_BUTTON = `flex h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded-xl px-2 text-xs font-bold whitespace-nowrap transition-colors ${FOCUS_RING}`;

/** Every trip saved in this browser, with ways to start another one. */
export function TripLibraryModal({ isOpen, ...props }: TripLibraryModalProps) {
  return isOpen ? <LibraryDialog {...props} /> : null;
}

function LibraryDialog({
  library,
  onClose,
  onSelectTrip,
  onCreateBlankTrip,
  onCreateFromTemplate,
  onDuplicateTrip,
  onDeleteTrip,
}: Omit<TripLibraryModalProps, 'isOpen'>) {
  const { t } = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const templatesId = useId();
  const dismiss = useLatestCallback(onClose);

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
      dialog.removeEventListener('close', handleClose);
      dialog.close();
    };
  }, [dismiss]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none place-items-center bg-slate-900/35 p-3 backdrop-blur-sm backdrop:bg-transparent open:grid sm:p-6"
    >
      <div className="flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/95 text-slate-700 shadow-2xl">
        <header className="flex items-center justify-between gap-2 border-b border-slate-200/80 py-3 pr-3 pl-5">
          <div>
            <h2
              id={headingId}
              className="flex items-center gap-2 text-lg font-extrabold tracking-tight break-keep text-slate-900"
            >
              <span aria-hidden>📚</span> {t('library.title')}
              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-xs font-bold text-slate-600 tabular-nums">
                {library.entries.length}
              </span>
            </h2>
            <p className="text-xs break-keep text-slate-600">{t('library.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            title={t('common.close')}
            className={`grid size-10 shrink-0 place-items-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 ${FOCUS_RING}`}
          >
            <X className="size-5" aria-hidden />
          </button>
        </header>

        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <ul className="space-y-2">
            {library.entries.map((entry) => (
              <TripCard
                key={entry.id}
                entry={entry}
                isActive={entry.id === library.activeId}
                onSelect={() => {
                  onSelectTrip(entry.id);
                  onClose();
                }}
                onDuplicate={() => onDuplicateTrip(entry.id)}
                onDelete={() => onDeleteTrip(entry.id)}
              />
            ))}
          </ul>

          <button
            type="button"
            onClick={() => {
              onCreateBlankTrip();
              onClose();
            }}
            className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-rose-600 px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-rose-700 ${FOCUS_RING}`}
          >
            <Plus className="size-4" aria-hidden />
            {t('library.newBlank')}
          </button>

          <section aria-labelledby={templatesId} className="border-t border-slate-200/80 pt-4">
            <h3 id={templatesId} className="mb-3 text-sm font-bold break-keep text-slate-900">
              {t('library.fromTemplate')}
            </h3>
            {/* Nothing gets replaced here, so the templates apply without asking first. */}
            <TemplateList
              startFresh
              onApply={(templateId) => {
                onCreateFromTemplate(templateId);
                onClose();
              }}
            />
          </section>
        </div>
      </div>
    </dialog>
  );
}

function TripCard({
  entry,
  isActive,
  onSelect,
  onDuplicate,
  onDelete,
}: {
  entry: SavedTripEntry;
  isActive: boolean;
  onSelect: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { t } = useLocale();
  const [confirming, setConfirming] = useState(false);
  const { title, startDate, endDate, dayCount, items } = entry.trip;

  const formatDate = (date: string) => date.replaceAll('-', '.') || t('trip.dateUndecided');

  return (
    <li
      className={`relative flex items-center gap-1 rounded-2xl border p-3 transition-[background-color,border-color,box-shadow] ${
        isActive
          ? 'border-emerald-400 bg-emerald-50/70 shadow-sm'
          : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-md'
      }`}
    >
      {/* Stretched over the whole card. The buttons after it are raised above. */}
      <button
        type="button"
        aria-current={isActive || undefined}
        onClick={onSelect}
        className="min-w-0 flex-1 rounded-lg text-left after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-rose-500"
      >
        <span className="flex items-start gap-2">
          <span className="min-w-0 text-sm font-bold break-words text-slate-900">{title}</span>
          {isActive && (
            <span className="shrink-0 rounded-full bg-emerald-700 px-2 py-0.5 text-xs font-bold whitespace-nowrap text-white">
              {t('library.activeBadge')}
            </span>
          )}
        </span>
        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs font-medium text-slate-600 tabular-nums">
          <span className="flex items-center gap-1">
            <CalendarDays className="size-3.5 shrink-0 text-rose-600" aria-hidden />
            {formatDate(startDate)} ~ {formatDate(endDate)}
          </span>
          <span className="flex items-center gap-1">
            <MapPin className="size-3.5 shrink-0 text-rose-600" aria-hidden />
            {t('library.stopCount', { days: dayCount, items: items.length })}
          </span>
        </span>
      </button>

      <div className="relative z-10 flex shrink-0">
        <button
          type="button"
          onClick={onDuplicate}
          aria-label={`${title} · ${t('library.duplicate')}`}
          title={t('library.duplicate')}
          className={`${ACTION_BUTTON} text-slate-600 hover:bg-slate-200/70 hover:text-slate-900`}
        >
          <Copy className="size-4" aria-hidden />
          <span className="max-sm:hidden">{t('library.duplicate')}</span>
        </button>
        {/* One element for both states, so focus survives the first press and blur cancels. */}
        <button
          type="button"
          onClick={() => (confirming ? onDelete() : setConfirming(true))}
          onBlur={() => setConfirming(false)}
          onMouseLeave={() => setConfirming(false)}
          aria-label={
            confirming
              ? t('item.deleteConfirmLabel', { title })
              : `${title} · ${t('library.delete')}`
          }
          title={t(confirming ? 'item.deleteConfirmHint' : 'library.delete')}
          className={`${ACTION_BUTTON} ${
            confirming
              ? 'bg-rose-600 text-white'
              : 'text-slate-600 hover:bg-rose-50 hover:text-rose-700'
          }`}
        >
          <Trash2 className="size-4" aria-hidden />
          <span className={confirming ? undefined : 'max-sm:hidden'}>
            {t(confirming ? 'library.deleteConfirm' : 'library.delete')}
          </span>
        </button>
      </div>
    </li>
  );
}
