"use client";

import type { ReactNode } from 'react';
import { comIcones } from './Icone';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Cor de destaque (faixa fina no topo). Usada para diferenciar entrada/saída, perigo etc. */
  headerColor?: string;
  maxWidthClassName?: string;
  zIndex?: number;
  footer?: ReactNode;
  children: ReactNode;
}

// Padrão visual do ERP (2026-12-15): cabeçalho branco com título navy. A cor
// que antes pintava o cabeçalho inteiro virou uma faixa fina no topo.
export default function Modal({
  open,
  onClose,
  title,
  headerColor,
  maxWidthClassName = 'max-w-2xl',
  zIndex = 100,
  footer,
  children,
}: ModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      style={{ zIndex }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`flex max-h-[90vh] w-full flex-col overflow-hidden rounded-xl bg-surface text-ink shadow-2xl ${maxWidthClassName}`}
        onClick={e => e.stopPropagation()}
        style={headerColor ? { borderTop: `3px solid ${headerColor}` } : undefined}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-5 py-4">
          <h3 className="text-base font-semibold text-title">{comIcones(title)}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink"
          >
            &times;
          </button>
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="shrink-0 border-t border-line bg-surface-alt px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}
