'use client';

import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

type Tone = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  tone: Tone;
  message: string;
}

const LIFETIME_MS = 6000;
const ToastContext = createContext<(message: string, tone?: Tone) => void>(() => {});
export const useToast = () => useContext(ToastContext);

const ICONS = { success: CheckCircle2, error: CircleAlert, info: Info };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((item) => item.id !== id)), []);
  const push = useCallback(
    (message: string, tone: Tone = 'success') => {
      next.current += 1;
      const id = next.current;
      setToasts((list) => [...list.slice(-3), { id, tone, message }]);
      // Errors stay until dismissed.
      if (tone !== 'error') setTimeout(() => dismiss(id), LIFETIME_MS);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => {
          const Icon = ICONS[toast.tone];
          return (
            <div key={toast.id} className="toast" role={toast.tone === 'error' ? 'alert' : 'status'}>
              <Icon size={20} aria-hidden="true" />
              <span className="grow">{toast.message}</span>
              <button type="button" className="btn btn-quiet btn-icon" onClick={() => dismiss(toast.id)} aria-label="Fechar aviso">
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
