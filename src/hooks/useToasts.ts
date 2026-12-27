import { useCallback, useState } from 'react';
import { generateId } from '../utils/storage';

export type ToastTone = 'success' | 'info' | 'error';

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
  action?: { label: string; onClick: () => void };
}

const MAX_TOASTS = 3;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  /** Repeating a message restarts its toast instead of stacking a copy. */
  const showToast = useCallback(
    (message: string, tone: ToastTone = 'success', action?: Toast['action']) => {
      const toast: Toast = { id: generateId('toast'), message, tone, action };
      setToasts((current) =>
        [...current.filter((other) => other.message !== message), toast].slice(-MAX_TOASTS),
      );
    },
    [],
  );

  return { toasts, showToast, dismissToast };
}
