"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { comIcones } from './Icone';

type ToastType = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
}

interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface PromptOptions {
  title?: string;
  message: string;
  placeholder?: string;
  defaultValue?: string;
  // 'date' abre o seletor de data (valor no formato AAAA-MM-DD)
  inputType?: 'text' | 'date';
  confirmLabel?: string;
  cancelLabel?: string;
}

interface NotificationContextValue {
  toast: (message: string, type?: ToastType) => void;
  confirm: (options: ConfirmOptions | string) => Promise<boolean>;
  prompt: (options: PromptOptions | string) => Promise<string | null>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

function useNotification(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotification/useToast/useConfirm/usePrompt precisam estar dentro de <NotificationProvider>.');
  return ctx;
}

export function useToast() { return useNotification().toast; }
export function useConfirm() { return useNotification().confirm; }
export function usePrompt() { return useNotification().prompt; }

const TOAST_STYLES: Record<ToastType, { bg: string; text: string; border: string; icon: string }> = {
  success: { bg: 'bg-green-50', text: 'text-green-700', border: 'border-green-300', icon: '✅' },
  error: { bg: 'bg-red-50', text: 'text-red-600', border: 'border-red-300', icon: '❌' },
  info: { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-300', icon: 'ℹ️' },
};

interface ConfirmState extends ConfirmOptions {
  open: boolean;
  resolve?: (value: boolean) => void;
}

interface PromptState extends PromptOptions {
  open: boolean;
  value: string;
  resolve?: (value: string | null) => void;
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismissToast = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const toast = useCallback((message: string, type: ToastType = 'info') => {
    const id = nextId.current++;
    setToasts(prev => [...prev, { id, type, message }]);
    setTimeout(() => dismissToast(id), type === 'error' ? 6000 : 4000);
  }, [dismissToast]);

  const [confirmState, setConfirmState] = useState<ConfirmState>({ open: false, message: '' });

  const confirm = useCallback((options: ConfirmOptions | string) => {
    const opts = typeof options === 'string' ? { message: options } : options;
    return new Promise<boolean>((resolve) => {
      setConfirmState({ ...opts, open: true, resolve });
    });
  }, []);

  const respondConfirm = (value: boolean) => {
    confirmState.resolve?.(value);
    setConfirmState(prev => ({ ...prev, open: false }));
  };

  const [promptState, setPromptState] = useState<PromptState>({ open: false, message: '', value: '' });

  const prompt = useCallback((options: PromptOptions | string) => {
    const opts = typeof options === 'string' ? { message: options } : options;
    return new Promise<string | null>((resolve) => {
      setPromptState({ ...opts, open: true, value: opts.defaultValue || '', resolve });
    });
  }, []);

  const respondPrompt = (value: string | null) => {
    promptState.resolve?.(value);
    setPromptState(prev => ({ ...prev, open: false }));
  };

  // Teclado nas caixas: Esc cancela; Enter confirma (no prompt, o Enter já
  // é tratado no próprio campo).
  useEffect(() => {
    if (!confirmState.open && !promptState.open) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmState.open) respondConfirm(false); else respondPrompt(null);
      } else if (e.key === 'Enter' && confirmState.open) {
        e.preventDefault();
        respondConfirm(true);
      }
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  });

  return (
    <NotificationContext.Provider value={{ toast, confirm, prompt }}>
      {children}

      {/* Toasts */}
      <div className="fixed top-4 right-4 z-[9999] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
        {toasts.map(t => {
          const s = TOAST_STYLES[t.type];
          return (
            <div
              key={t.id}
              className={`pointer-events-auto ${s.bg} ${s.text} border ${s.border} rounded-lg shadow-lg px-4 py-3 flex items-start gap-3 text-sm font-medium animate-[fadeIn_0.15s_ease-out]`}
            >
              <span className="text-base leading-none">{comIcones(s.icon)}</span>
              <p className="flex-1 whitespace-pre-line">{t.message}</p>
              <button onClick={() => dismissToast(t.id)} className="text-lg leading-none opacity-60 hover:opacity-100">&times;</button>
            </div>
          );
        })}
      </div>

      {/* Confirm dialog */}
      {confirmState.open && (
        <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div role="alertdialog" aria-modal="true" className="bg-surface p-6 rounded-xl shadow-2xl text-left max-w-md w-full">
            <h3 className="text-base font-semibold mb-2 text-title">
              {confirmState.title || (confirmState.danger ? 'Atenção' : 'Confirmar ação')}
            </h3>
            <p className="text-sm text-muted leading-relaxed mb-6 whitespace-pre-line max-h-[55vh] overflow-y-auto">{confirmState.message}</p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => respondConfirm(false)}
                className="h-9 px-4 bg-surface border border-line-strong text-ink font-medium text-sm rounded-lg hover:bg-surface-alt transition-colors"
              >
                {confirmState.cancelLabel || 'Cancelar'}
              </button>
              <button
                autoFocus
                onClick={() => respondConfirm(true)}
                className={`h-9 px-4 text-white font-medium text-sm rounded-lg transition-colors ${confirmState.danger ? 'bg-red-700 hover:bg-red-800' : 'bg-navy hover:bg-navy-hover'}`}
              >
                {confirmState.confirmLabel || 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prompt dialog */}
      {promptState.open && (
        <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div role="dialog" aria-modal="true" className="bg-surface p-6 rounded-xl shadow-2xl text-left max-w-md w-full">
            <h3 className="text-base font-semibold mb-2 text-title">
              {promptState.title || 'Informe um valor'}
            </h3>
            <p className="text-sm text-muted leading-relaxed mb-4 whitespace-pre-line max-h-[45vh] overflow-y-auto">{promptState.message}</p>
            <input
              autoFocus
              type={promptState.inputType || 'text'}
              value={promptState.value}
              onChange={e => setPromptState(prev => ({ ...prev, value: e.target.value }))}
              placeholder={promptState.placeholder}
              onKeyDown={e => { if (e.key === 'Enter') respondPrompt(promptState.value); }}
              className="w-full h-9 text-sm mb-6 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => respondPrompt(null)}
                className="h-9 px-4 bg-surface border border-line-strong text-ink font-medium text-sm rounded-lg hover:bg-surface-alt transition-colors"
              >
                {promptState.cancelLabel || 'Cancelar'}
              </button>
              <button
                onClick={() => respondPrompt(promptState.value)}
                className="h-9 px-4 bg-navy hover:bg-navy-hover text-white font-medium text-sm rounded-lg transition-colors"
              >
                {promptState.confirmLabel || 'OK'}
              </button>
            </div>
          </div>
        </div>
      )}
    </NotificationContext.Provider>
  );
}
