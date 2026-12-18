"use client";

// app/components/ui/erp.tsx
// Componentes padrão do ERP (padrão visual de 2026-12-15 — corporativo sóbrio).
// Toda tela nova ou mexida usa estas peças em vez de montar botão, tabela,
// selo e cabeçalho na mão. As cores vêm dos tokens do app/globals.css
// (navy, accent, ink, muted, line, canvas...), nunca de hex direto.
//
//   <PaginaErp>                      fundo + largura + respiro da página
//     <CabecalhoPagina titulo descricao acoes />
//     <Indicadores> <Indicador .../> </Indicadores>
//     <Card titulo acoes> ... <table className={tab.tabela}> ... </Card>
//   </PaginaErp>
//
// Classes prontas (para quem precisa do elemento nativo): cls.input,
// cls.rotulo, tab.* (tabela), botaoCls(variante, tamanho).

import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { comIcones, Icone } from './Icone';

const juntar = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ─────────────── Página e cabeçalho ─────────────── */

export function PaginaErp({ children, larga = false, className }: { children: ReactNode; larga?: boolean; className?: string }) {
  return (
    <div className="min-h-screen bg-canvas pb-12 pt-6 text-ink print:bg-surface print:p-0">
      <div className={juntar('mx-auto space-y-5 px-4 lg:px-6', larga ? 'max-w-[1600px]' : 'max-w-7xl', className)}>{children}</div>
    </div>
  );
}

export function CabecalhoPagina({ titulo, descricao, acoes, children }: {
  titulo: ReactNode;
  descricao?: ReactNode;
  /** Botões à direita do título. */
  acoes?: ReactNode;
  /** Conteúdo extra abaixo da descrição (abas, avisos curtos). */
  children?: ReactNode;
}) {
  return (
    <header className="border-b border-line pb-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-title">{comIcones(titulo)}</h1>
          {descricao && <p className="mt-1 max-w-3xl text-sm text-muted">{descricao}</p>}
        </div>
        {acoes && <div className="flex shrink-0 flex-wrap items-center gap-2">{acoes}</div>}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </header>
  );
}

/* ─────────────── Botões ─────────────── */

export type VarianteBotao = 'primario' | 'secundario' | 'perigo' | 'sucesso' | 'alerta' | 'fantasma' | 'link';
/** lg = alvo de toque de 44px, para as telas de celular (portais). icone = quadrado de 32px (coluna de ações de tabela). */
export type TamanhoBotao = 'sm' | 'md' | 'lg' | 'icone';

const VARIANTES: Record<VarianteBotao, string> = {
  primario: 'bg-navy text-white hover:bg-navy-hover border border-navy',
  secundario: 'bg-surface text-ink border border-line-strong hover:bg-surface-alt hover:border-subtle',
  perigo: 'bg-surface text-danger border border-red-200 hover:bg-danger-soft hover:border-red-300',
  sucesso: 'bg-success text-white border border-success hover:bg-green-800',
  alerta: 'bg-amber-600 text-white border border-amber-600 hover:bg-amber-700',
  fantasma: 'text-muted border border-transparent hover:bg-surface-muted hover:text-ink',
  link: 'text-accent hover:text-title hover:underline underline-offset-2',
};

const TAMANHOS: Record<TamanhoBotao, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-9 px-4 text-sm gap-2',
  lg: 'h-11 px-5 text-[15px] gap-2',
  icone: 'h-8 w-8 px-0 text-sm',
};

export function botaoCls(variante: VarianteBotao = 'secundario', tamanho: TamanhoBotao = 'md') {
  if (variante === 'link') return juntar('inline-flex items-center gap-1 text-[13px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40', VARIANTES.link);
  return juntar(
    'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg font-medium transition-colors',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
    'disabled:pointer-events-none disabled:opacity-45',
    VARIANTES[variante], TAMANHOS[tamanho],
  );
}

export function Botao({ variante = 'secundario', tamanho = 'md', carregando, className, children, type = 'button', disabled, ...resto }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variante?: VarianteBotao; tamanho?: TamanhoBotao; carregando?: boolean }) {
  return (
    <button type={type} disabled={disabled || carregando} className={juntar(botaoCls(variante, tamanho), className)} {...resto}>
      {carregando && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

/** Link com cara de botão (navegação). */
export function BotaoLink({ href, variante = 'secundario', tamanho = 'md', className, children }:
  { href: string; variante?: VarianteBotao; tamanho?: TamanhoBotao; className?: string; children: ReactNode }) {
  return <Link href={href} className={juntar(botaoCls(variante, tamanho), className)}>{children}</Link>;
}

/* ─────────────── Cartões e indicadores ─────────────── */

export function Card({ titulo, descricao, acoes, children, className, corpoClassName, semPadding = false }: {
  titulo?: ReactNode;
  descricao?: ReactNode;
  acoes?: ReactNode;
  children?: ReactNode;
  className?: string;
  corpoClassName?: string;
  /** Sem respiro interno (ex.: tabela encostando nas bordas). */
  semPadding?: boolean;
}) {
  return (
    <section className={juntar('rounded-xl border border-line bg-surface shadow-sm', className)}>
      {(titulo || acoes) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            {titulo && <h2 className="text-[15px] font-semibold text-title">{titulo}</h2>}
            {descricao && <p className="mt-0.5 text-[13px] text-muted">{descricao}</p>}
          </div>
          {acoes && <div className="flex flex-wrap items-center gap-2">{acoes}</div>}
        </div>
      )}
      <div className={juntar(!semPadding && 'p-5', corpoClassName)}>{children}</div>
    </section>
  );
}

export function Indicadores({ children, colunas = 4 }: { children: ReactNode; colunas?: 2 | 3 | 4 | 5 | 6 }) {
  const grade = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6' }[colunas];
  return <div className={juntar('grid grid-cols-2 gap-3 md:grid-cols-3', grade)}>{children}</div>;
}

export type TomIndicador = 'padrao' | 'perigo' | 'sucesso' | 'alerta';

const TOM_VALOR: Record<TomIndicador, string> = {
  padrao: 'text-title',
  perigo: 'text-danger',
  sucesso: 'text-success',
  alerta: 'text-warning',
};

/** Cartão de número (KPI). Com onClick vira botão (filtro); ativo = selecionado. */
export function Indicador({ rotulo, valor, sub, icone, tom = 'padrao', ativo = false, onClick, title }: {
  rotulo: ReactNode;
  valor: ReactNode;
  sub?: ReactNode;
  icone?: ReactNode;
  tom?: TomIndicador;
  ativo?: boolean;
  onClick?: () => void;
  title?: string;
}) {
  const corpo = (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-[12px] font-medium text-muted">{comIcones(rotulo)}</span>
        {icone && <span className="shrink-0 text-subtle">{typeof icone === 'string' ? <Icone emoji={icone} /> : icone}</span>}
      </span>
      <span className={juntar('mt-1.5 block truncate text-xl font-semibold tabular-nums', TOM_VALOR[tom])} title={typeof valor === 'string' ? valor : undefined}>{valor}</span>
      {sub && <span className="mt-0.5 block truncate text-[12px] text-subtle">{sub}</span>}
    </>
  );
  const base = juntar(
    'block min-w-0 rounded-xl border bg-surface px-4 py-3.5 text-left shadow-sm',
    ativo ? 'border-accent ring-1 ring-accent' : tom === 'perigo' ? 'border-red-200' : 'border-line',
  );
  if (!onClick) return <div className={base} title={title}>{corpo}</div>;
  return (
    <button type="button" onClick={onClick} title={title} className={juntar(base, 'transition-[border-color,box-shadow] hover:border-accent/50 hover:shadow-md')}>
      {corpo}
    </button>
  );
}

/* ─────────────── Selos e avisos ─────────────── */

export type TomSelo = 'neutro' | 'info' | 'sucesso' | 'alerta' | 'perigo' | 'roxo' | 'navy';

const TOM_SELO: Record<TomSelo, string> = {
  neutro: 'bg-surface-muted text-muted ring-line',
  info: 'bg-blue-50 text-blue-700 ring-blue-200',
  sucesso: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  alerta: 'bg-amber-50 text-amber-800 ring-amber-200',
  perigo: 'bg-red-50 text-red-700 ring-red-200',
  roxo: 'bg-violet-50 text-violet-700 ring-violet-200',
  navy: 'bg-navy text-white ring-navy',
};

/** Selo de situação (Pago, Vencido, Em aberto...). Para selo de EMPRESA use corSeloEmpresa(). */
export function Selo({ tom = 'neutro', children, className, title }: { tom?: TomSelo; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={juntar('inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', TOM_SELO[tom], className)}>
      {children}
    </span>
  );
}

export type TomAviso = 'info' | 'sucesso' | 'alerta' | 'perigo' | 'neutro';

const TOM_AVISO: Record<TomAviso, string> = {
  info: 'border-blue-200 bg-info-soft text-blue-900',
  sucesso: 'border-emerald-200 bg-success-soft text-emerald-900',
  alerta: 'border-amber-200 bg-warning-soft text-amber-900',
  perigo: 'border-red-200 bg-danger-soft text-red-800',
  neutro: 'border-line bg-surface-alt text-ink',
};

/** Caixa de aviso/explicação dentro da página. */
export function Aviso({ tom = 'info', titulo, children, className }: { tom?: TomAviso; titulo?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={juntar('rounded-lg border px-4 py-3 text-[13px] leading-relaxed', TOM_AVISO[tom], className)}>
      {titulo && <p className="mb-0.5 font-semibold">{titulo}</p>}
      {children}
    </div>
  );
}

/* ─────────────── Formulários ─────────────── */

export const cls = {
  rotulo: 'mb-1 block text-[12px] font-medium text-muted',
  input: 'h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt',
  /** Campo de filtro (barra de filtros acima de tabelas). */
  filtro: 'h-9 rounded-lg border border-line-strong bg-surface px-3 text-[13px] text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15',
  textarea: 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15',
};

export function Campo({ rotulo, dica, children, className }: { rotulo: ReactNode; dica?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className={cls.rotulo}>{rotulo}</label>
      {children}
      {dica && <p className="mt-1 text-[12px] text-subtle">{dica}</p>}
    </div>
  );
}

/** Barra de filtros acima de uma tabela: filtros à esquerda, ações à direita. */
export function BarraFiltros({ children, acoes }: { children: ReactNode; acoes?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {acoes && <div className="ml-auto flex flex-wrap items-center gap-2">{acoes}</div>}
    </div>
  );
}

/** Pílula de filtro (ex.: empresas). Passe a cor do selo da empresa em corAtivo. */
export function ChipFiltro({ ativo, onClick, corAtivo, children }: { ativo: boolean; onClick: () => void; corAtivo?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={juntar(
        'h-8 rounded-full border px-3 text-[12px] font-medium transition-colors',
        ativo ? juntar(corAtivo || 'bg-navy text-white', 'border-current') : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

/* ─────────────── Abas ─────────────── */

export function Abas<T extends string>({ abas, ativa, onChange }: {
  abas: { id: T; rotulo: ReactNode; contador?: number }[];
  ativa: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist">
      {abas.map(a => {
        const sel = a.id === ativa;
        return (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={sel}
            onClick={() => onChange(a.id)}
            className={juntar(
              '-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors',
              sel ? 'border-navy font-semibold text-title' : 'border-transparent font-medium text-muted hover:border-line-strong hover:text-ink',
            )}
          >
            {comIcones(a.rotulo)}
            {!!a.contador && (
              <span className={juntar('rounded-full px-1.5 text-[11px] font-semibold leading-[18px]', sel ? 'bg-navy text-white' : 'bg-surface-muted text-muted')}>
                {a.contador}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ─────────────── Tabelas ─────────────── */

/** Classes da tabela padrão: densa, cabeçalho cinza claro, linhas com divisória. */
export const tab = {
  /** envolve a <table> para rolar na horizontal */
  rolagem: 'overflow-x-auto',
  tabela: 'w-full border-collapse text-[13px]',
  cabecalho: 'border-b border-line bg-surface-alt text-left',
  th: 'whitespace-nowrap px-3 py-2.5 text-[12px] font-semibold text-muted',
  linha: 'border-b border-line/70 last:border-0 hover:bg-surface-alt/70',
  td: 'px-3 py-2.5 align-top',
  /** número/valor: alinhado à direita */
  num: 'text-right tabular-nums whitespace-nowrap',
  rodape: 'border-t border-line bg-surface-alt font-semibold',
};

/* ─────────────── Estados ─────────────── */

export function Vazio({ children, icone }: { children: ReactNode; icone?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center text-sm text-muted">
      {icone && <div className="mb-2 flex justify-center text-subtle">{typeof icone === 'string' ? <Icone emoji={icone} className="h-7 w-7" strokeWidth={1.5} /> : icone}</div>}
      {children}
    </div>
  );
}

export function Carregando({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
      {texto}
    </div>
  );
}

export function CarregandoPagina() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-line border-t-accent" aria-label="Carregando" />
    </div>
  );
}

/** Tela de acesso negado padrão. */
export function AcessoNegado({ mensagem = 'Você não possui permissão para acessar esta tela.', voltarPara = '/admin' }: { mensagem?: ReactNode; voltarPara?: string }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-danger-soft text-xl text-danger"><Icone emoji="⛔" /></div>
        <h2 className="mb-1 text-lg font-semibold text-title">Acesso restrito</h2>
        <p className="mb-6 text-sm text-muted">{mensagem}</p>
        <BotaoLink href={voltarPara} variante="primario" className="w-full">Voltar</BotaoLink>
      </div>
    </div>
  );
}
