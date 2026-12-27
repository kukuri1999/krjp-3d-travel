import { useEffect } from 'react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import type { Toast, ToastTone } from '../../hooks/useToasts';
import { useLocale } from '../../i18n/LocaleContext';

export interface ToastStackProps {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}

const TONES: Record<ToastTone, { icon: typeof Info; iconClass: string; duration: number }> = {
  success: { icon: CircleCheck, iconClass: 'text-emerald-400', duration: 2600 },
  info: { icon: Info, iconClass: 'text-sky-300', duration: 5000 },
  error: { icon: CircleAlert, iconClass: 'text-rose-300', duration: 7000 },
};

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div aria-live="polite" className="flex w-full flex-col items-center gap-2">
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function ToastCard({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  const { t } = useLocale();
  const { id, message, tone, action } = toast;
  const { icon: Icon, iconClass, duration } = TONES[tone];

  useEffect(() => {
    const timer = setTimeout(() => onDismiss(id), duration);
    return () => clearTimeout(timer);
  }, [id, duration, onDismiss]);

  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className="animate-drop-in pointer-events-auto flex max-w-full items-center gap-2 rounded-2xl bg-slate-900/90 py-1.5 pr-1.5 pl-3.5 text-sm font-semibold text-white shadow-xl backdrop-blur-md"
    >
      <Icon className={`size-4 shrink-0 ${iconClass}`} aria-hidden />
      <span className="min-w-0 py-1 break-keep">{message}</span>
      {action && (
        <button
          type="button"
          onClick={() => {
            action.onClick();
            onDismiss(id);
          }}
          className="shrink-0 rounded-xl bg-white/15 px-3 py-1.5 whitespace-nowrap transition-colors hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-white"
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => onDismiss(id)}
        aria-label={t('toast.close')}
        className="grid size-8 shrink-0 place-items-center rounded-xl text-slate-300 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
