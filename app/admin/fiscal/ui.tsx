"use client";

// app/admin/fiscal/ui.tsx — peças comuns das páginas do hub Fiscal (2026-12-15):
// estilos, download de PDF/XML e o cabeçalho com os selos de empresa.
// Visual: componentes padrão do ERP (components/ui/erp), desde 2026-12-16.
import { corSeloEmpresa } from '../../lib/coresEmpresa';
import { AcessoNegado, Aviso, CabecalhoPagina, CarregandoPagina } from '../../components/ui/erp';

// Base dos botões do hub (a cor vem de quem usa). Para os casos comuns, prefira botaoCls() de components/ui/erp.
export const btn = 'inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg text-[13px] font-medium whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none transition-colors';
export const mini = 'inline-flex items-center gap-1 text-[12px] font-medium px-2 py-1 rounded-md border border-line hover:bg-surface-muted disabled:opacity-40';
// Cor e fundo explícitos: sem eles o campo herdava a cor clara do tema escuro do
// sistema (globals.css) e o texto ficava branco sobre branco.
export const inp = 'mt-1 w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface text-ink placeholder:text-subtle';
export const lbl = 'text-[12px] font-medium text-muted';
export const num = (s: string | number) => { const x = Number(String(s ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
export const numBR = (v: number, c = 2) => (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: c });

export function baixar(base64: string, nome: string, tipo: string) {
  const bin = atob(base64); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([b], { type: tipo })); const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export interface Emissora { id: number; nome: string; ambiente: string }

/**
 * Cabeçalho das páginas do hub: título, selos das empresas que
 * emitem (escolhe a empresa ativa) e o aviso de homologação.
 * `travaMotivo`: com a nota em preparo ligada a uma empresa, as outras ficam travadas.
 */
export function CabecalhoFiscal({ titulo, subtitulo, emissoras, ativaId, onEscolher, travaMotivo }: {
  titulo: string; subtitulo: string; emissoras: Emissora[]; ativaId: number | null; onEscolher: (id: number) => void; travaMotivo?: string | null;
}) {
  const ativa = emissoras.find(e => e.id === ativaId) || emissoras[0];
  return (
    <>
      <CabecalhoPagina titulo={titulo} descricao={subtitulo} acoes={
        <div className="flex flex-wrap items-center gap-2">
          {emissoras.length > 1 && <span className="text-[12px] font-medium text-muted">Empresa:</span>}
          {emissoras.map(e => {
            const eh = ativa?.id === e.id;
            const travada = emissoras.length < 2 || (!eh && !!travaMotivo);
            return (
              <button key={e.id} type="button" disabled={travada} onClick={() => onEscolher(e.id)}
                title={emissoras.length < 2 ? undefined : travada ? `${travaMotivo} — limpe o formulário para trocar de empresa.` : 'Usar esta empresa nesta página'}
                className={`text-[12px] font-medium px-2.5 py-1 rounded-full border ${corSeloEmpresa(e.id)} ${emissoras.length > 1 ? (eh ? 'ring-2 ring-offset-1 ring-navy' : 'opacity-50 hover:opacity-100 disabled:hover:opacity-50 disabled:cursor-not-allowed') : 'cursor-default'}`}>
                {e.nome} · {e.ambiente === 'PRODUCAO' ? 'produção' : 'homologação'}
              </button>
            );
          })}
        </div>
      } />
      {ativa && ativa.ambiente !== 'PRODUCAO' && (
        <Aviso tom="alerta">
          <strong>Homologação:</strong> os documentos emitidos aqui não têm valor fiscal (o P2S continua oficial). A troca para produção fica em Fiscal › Parâmetros Fiscais.
        </Aviso>
      )}
    </>
  );
}

/** Tela de acesso negado padrão das páginas do hub. */
export function AcessoNegadoFiscal() {
  return <AcessoNegado mensagem="Você não possui permissão para acessar esta tela do Fiscal." voltarPara="/admin/fiscal" />;
}

export const Carregando = CarregandoPagina;
