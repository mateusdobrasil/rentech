"use client";

// app/admin/fiscal/ui.tsx — peças comuns das páginas do hub Fiscal (2026-12-15):
// estilos, download de PDF/XML e o cabeçalho com os selos de empresa.
import { useRouter } from 'next/navigation';
import { corSeloEmpresa } from '../../lib/coresEmpresa';

export const btn = 'text-[10px] md:text-xs font-black uppercase tracking-wider px-4 py-2.5 rounded-lg shadow-sm disabled:opacity-40 transition-colors';
export const mini = 'text-[10px] font-black uppercase tracking-wider px-2 py-1 rounded-md border border-[#E2E8F0] hover:bg-[#F1F5F9] disabled:opacity-40';
// Cor e fundo explícitos: sem eles o campo herdava a cor clara do tema escuro do
// sistema (globals.css) e o texto ficava branco sobre branco.
export const inp = 'mt-1 w-full border border-[#E2E8F0] rounded-lg px-3 py-2 text-sm bg-white text-[#0A2A4A] placeholder:text-gray-400';
export const lbl = 'text-[11px] font-black uppercase tracking-wider text-gray-500';
export const num = (s: string | number) => { const x = Number(String(s ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
export const numBR = (v: number, c = 2) => (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: c });

export function baixar(base64: string, nome: string, tipo: string) {
  const bin = atob(base64); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([b], { type: tipo })); const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export interface Emissora { id: number; nome: string; ambiente: string }

/**
 * Cabeçalho das páginas do hub: voltar ao hub, título, selos das empresas que
 * emitem (escolhe a empresa ativa) e o aviso de homologação.
 * `travaMotivo`: com a nota em preparo ligada a uma empresa, as outras ficam travadas.
 */
export function CabecalhoFiscal({ titulo, subtitulo, emissoras, ativaId, onEscolher, travaMotivo }: {
  titulo: string; subtitulo: string; emissoras: Emissora[]; ativaId: number | null; onEscolher: (id: number) => void; travaMotivo?: string | null;
}) {
  const router = useRouter();
  const ativa = emissoras.find(e => e.id === ativaId) || emissoras[0];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button onClick={() => router.push('/admin/fiscal')} className="text-xs font-bold text-[#336699] hover:underline">← Fiscal</button>
          <h1 className="text-2xl font-black text-[#0C1D4D] uppercase tracking-tight">{titulo}</h1>
          <p className="text-xs text-gray-500">{subtitulo}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {emissoras.length > 1 && <span className="text-[10px] font-black uppercase text-gray-400">Empresa:</span>}
          {emissoras.map(e => {
            const eh = ativa?.id === e.id;
            const travada = emissoras.length < 2 || (!eh && !!travaMotivo);
            return (
              <button key={e.id} type="button" disabled={travada} onClick={() => onEscolher(e.id)}
                title={emissoras.length < 2 ? undefined : travada ? `${travaMotivo} — limpe o formulário para trocar de empresa.` : 'Usar esta empresa nesta página'}
                className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full border ${corSeloEmpresa(e.id)} ${emissoras.length > 1 ? (eh ? 'ring-2 ring-offset-1 ring-[#0C1D4D]' : 'opacity-50 hover:opacity-100 disabled:hover:opacity-50 disabled:cursor-not-allowed') : 'cursor-default'}`}>
                {e.nome} · {e.ambiente === 'PRODUCAO' ? 'produção' : 'homologação'}
              </button>
            );
          })}
        </div>
      </div>
      {ativa && ativa.ambiente !== 'PRODUCAO' && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-xl px-4 py-3">
          <strong>Homologação:</strong> os documentos emitidos aqui não têm valor fiscal (o P2S continua oficial). A troca para produção fica em Fiscal › Parâmetros Fiscais.
        </div>
      )}
    </>
  );
}

/** Tela de acesso negado padrão das páginas do hub. */
export function AcessoNegadoFiscal() {
  const router = useRouter();
  return (
    <div className="min-h-screen bg-[#F0F4F8] flex items-center justify-center p-4">
      <div className="bg-white p-8 rounded-2xl shadow-xl text-center max-w-md w-full border border-red-200">
        <div className="text-5xl mb-4">⛔</div>
        <h2 className="text-xl font-black text-red-600 uppercase mb-4">Acesso Restrito</h2>
        <button onClick={() => router.push('/admin/fiscal')} className="bg-[#0C1D4D] text-white px-6 py-3 rounded-lg font-bold uppercase text-xs w-full">Voltar ao Fiscal</button>
      </div>
    </div>
  );
}

export const Carregando = () => <div className="min-h-screen bg-[#F0F4F8] flex items-center justify-center pt-16"><div className="w-10 h-10 border-4 border-[#E2E8F0] border-t-[#336699] rounded-full animate-spin" /></div>;
