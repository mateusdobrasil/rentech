"use client";

// Cartões dos hubs. Padrão visual do ERP (2026-12-15): um só desenho de cartão
// para todos os hubs — ícone num quadrado com a cor da área, título e
// descrição. As variantes antigas continuam aceitas (só mudam de onde vem a
// cor do ícone), para nenhum hub precisar mudar.

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icone } from './Icone';

export interface ModuloCard {
  titulo: string;
  descricao: string;
  icone: string;
  link: string;
  cor: string;
  hover?: string;
  bgIcon?: string;
  /** Contador opcional no canto do card (ex.: chamados com novidade). 0/undefined = sem selo. */
  badge?: number;
}

type Variant = 'link-icon' | 'button-icon' | 'button-plain';

interface ModuleGridProps {
  modulos: ModuloCard[];
  variant: Variant;
  emptyState?: ReactNode;
  /** true (padrão): estado vazio fica dentro do grid (col-span-full). false: estado vazio substitui o grid inteiro. */
  emptyWrapsGrid?: boolean;
}

const DEFAULT_EMPTY = (
  <div className="col-span-full rounded-xl border border-dashed border-line-strong bg-surface p-8 text-center text-sm text-muted">
    Você não tem permissão para acessar nenhum módulo desta área.
  </div>
);

// Cor do quadrado do ícone: bgIcon (hub principal e Parâmetros) ou, nos hubs
// de área, as classes de cor do próprio cartão (bg-*-50 border-*-200 text-*-700).
function corIcone(m: ModuloCard, variant: Variant) {
  if (m.bgIcon) return m.bgIcon;
  if (variant === 'button-plain') return `${m.cor} border`;
  return 'bg-surface-muted text-title';
}

export default function ModuleGrid({ modulos, variant, emptyState = DEFAULT_EMPTY, emptyWrapsGrid = true }: ModuleGridProps) {
  if (modulos.length === 0) {
    return emptyWrapsGrid
      ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{emptyState}</div>
      : <>{emptyState}</>;
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {modulos.map(m => (
        <Link
          href={m.link}
          key={m.link}
          className="group relative flex items-start gap-4 rounded-xl border border-line bg-surface p-5 shadow-sm transition-[border-color,box-shadow] duration-150 hover:border-accent/40 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${corIcone(m, variant)}`}>
            <Icone emoji={m.icone} className="h-[22px] w-[22px]" />
          </span>
          <span className="min-w-0 flex-1 pr-6">
            <span className="block text-[15px] font-semibold leading-snug text-title group-hover:text-accent">{m.titulo}</span>
            <span className="mt-1 block text-[13px] leading-relaxed text-muted">{m.descricao}</span>
          </span>
          {!!m.badge && m.badge > 0 ? (
            <span className="absolute right-4 top-4 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white" title={`${m.badge} pendente(s)`}>
              {m.badge > 99 ? '99+' : m.badge}
            </span>
          ) : (
            <svg viewBox="0 0 16 16" className="absolute right-4 top-5 h-4 w-4 text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-accent" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M6 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </Link>
      ))}
    </div>
  );
}
