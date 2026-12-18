"use client";

import { useEffect, useState } from 'react';
import { listarMetasDiretoriaAction, salvarMetasDiretoriaAction } from './actions';
import { useToast } from '../../components/ui/NotificationProvider';
import { formatarMoeda, mascaraMoedaBR, numeroParaMoedaBR } from '../../lib/formatadores';
import { botaoCls, tab } from '../../components/ui/erp';

// Editor das metas mensais por empresa (aba Parâmetros de /admin/diretoria) —
// tabela diretoria_metas, lida por app/lib/diretoria/metas.ts em todos os
// relatórios e nos alertas de teto. Campo vazio = sem meta naquele mês.

const TIPOS = [
  { tipo: 'FATURAMENTO', rotulo: 'Faturamento', ajuda: 'Fichas emitidas no mês' },
  { tipo: 'RECEBIMENTO', rotulo: 'Recebimento', ajuda: 'Recebido no mês (P2S)' },
  { tipo: 'TETO_OPS', rotulo: 'Teto de OPs', ajuda: 'Máximo em OPs criadas' },
  { tipo: 'TETO_INADIMPLENCIA', rotulo: 'Teto de inadimplência', ajuda: 'Máximo vencido até 1 ano' },
] as const;
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

const paraTexto = (v: number | null | undefined) => (v == null ? '' : numeroParaMoedaBR(v));
const paraNumero = (s: string): number | null => {
  const limpo = s.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.');
  if (!limpo) return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : NaN;
};

export default function Metas({ accessToken, empresaId, empresaNome }: { accessToken: string; empresaId: number; empresaNome: string }) {
  const toast = useToast();
  const anoAtual = new Date().getFullYear();
  const [ano, setAno] = useState(anoAtual);
  const [valores, setValores] = useState<Record<string, string> | null>(null);
  const [originais, setOriginais] = useState<Record<string, string>>({});
  const [progresso, setProgresso] = useState<any>(null);
  const [salvando, setSalvando] = useState(false);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let ativo = true;
    listarMetasDiretoriaAction(empresaId, ano, accessToken).then(res => {
      if (!ativo) return;
      if (!res.ok) { toast(res.erro || 'Erro ao carregar metas.', 'error'); setValores({}); return; }
      const mapa: Record<string, string> = {};
      for (const m of res.info.metas as { mes: number; tipo: string; valor: number }[]) mapa[`${m.mes}:${m.tipo}`] = paraTexto(Number(m.valor));
      setValores(mapa); setOriginais(mapa); setProgresso(res.info.progresso);
    });
    return () => { ativo = false; };
  }, [empresaId, ano, accessToken, toast, recarga]);

  const alterados = valores ? Object.keys({ ...valores, ...originais }).filter(k => (valores[k] || '') !== (originais[k] || '')) : [];

  const copiarParaFrente = (mes: number) => {
    if (!valores) return;
    const novo = { ...valores };
    for (const t of TIPOS) for (let m = mes + 1; m <= 12; m++) if (valores[`${mes}:${t.tipo}`]) novo[`${m}:${t.tipo}`] = valores[`${mes}:${t.tipo}`];
    setValores(novo);
  };

  const salvar = async () => {
    if (!valores || !alterados.length) return;
    const itens = alterados.map(k => { const [mes, tipo] = k.split(':'); return { mes: Number(mes), tipo, valor: paraNumero(valores[k] || '') }; });
    if (itens.some(i => i.valor != null && Number.isNaN(i.valor))) { toast('Há valores que não são números.', 'error'); return; }
    setSalvando(true);
    const res = await salvarMetasDiretoriaAction(empresaId, ano, itens, accessToken);
    setSalvando(false);
    if (res.ok) { toast('Metas salvas.', 'success'); setRecarga(r => r + 1); } else toast(res.erro || 'Erro ao salvar metas.', 'error');
  };

  return (
    <section className="bg-surface rounded-xl border border-line shadow-sm p-5">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <p className="text-sm font-semibold text-title">Metas mensais — {empresaNome}</p>
          <p className="text-xs text-muted">Em reais. Deixe em branco o que não tiver meta. Tetos: o Diretor avisa ao passar de 80% e de 100% (OPs) ou do teto (inadimplência).</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={ano} onChange={e => setAno(Number(e.target.value))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
            {[anoAtual - 1, anoAtual, anoAtual + 1].map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <button onClick={salvar} disabled={salvando || !alterados.length}
            className={botaoCls('primario', 'sm')}>
            {salvando ? 'Salvando…' : alterados.length ? `Salvar (${alterados.length})` : 'Salvar'}
          </button>
        </div>
      </div>

      {progresso && (progresso.metas as any[]).some(m => m.meta) && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
          {(progresso.metas as any[]).filter(m => m.meta).map(m => (
            <div key={m.tipo} className="bg-canvas rounded-lg p-3">
              <p className="text-[12px] font-medium text-muted">{TIPOS.find(t => t.tipo === m.tipo)?.rotulo} · mês atual</p>
              <p className="text-sm font-semibold text-title mt-0.5">{m.realizado == null ? 'sem dado' : `${String(m.pct_da_meta).replace('.', ',')}%`}</p>
              <p className="text-[11px] text-muted">{m.realizado == null ? '' : `${formatarMoeda(m.realizado)} de ${formatarMoeda(m.meta)}`}</p>
            </div>
          ))}
        </div>
      )}

      {valores === null ? <p className="text-xs text-subtle">Carregando…</p> : (
        <div className="overflow-x-auto">
          <table className={`${tab.tabela} min-w-[640px]`}>
            <thead>
              <tr className={tab.cabecalho}>
                <th className={`${tab.th} pr-2`}>Mês</th>
                {TIPOS.map(t => <th key={t.tipo} className="pb-2 pr-2" title={t.ajuda}>{t.rotulo}<span className="block normal-case font-medium text-subtle">{t.ajuda}</span></th>)}
                <th className={tab.th} />
              </tr>
            </thead>
            <tbody>
              {MESES.map((nome, i) => {
                const mes = i + 1;
                return (
                  <tr key={mes} className="border-t border-line">
                    <td className="py-1.5 pr-2 font-semibold text-title">{nome}</td>
                    {TIPOS.map(t => {
                      const k = `${mes}:${t.tipo}`;
                      const mudou = (valores[k] || '') !== (originais[k] || '');
                      return (
                        <td key={t.tipo} className="py-1 pr-2">
                          <input type="text" inputMode="numeric" value={valores[k] || ''} placeholder="—"
                            onChange={e => setValores({ ...valores, [k]: mascaraMoedaBR(e.target.value) })}
                            className={`w-full p-1.5 border rounded-md text-right font-semibold outline-none focus:border-accent ${mudou ? 'border-accent bg-blue-50' : 'border-line bg-surface-alt'} text-ink`} />
                        </td>
                      );
                    })}
                    <td className="py-1 text-right">
                      {mes < 12 && <button onClick={() => copiarParaFrente(mes)} title="Copiar as metas deste mês para os meses seguintes" className="text-[12px] font-medium text-accent hover:underline whitespace-nowrap">copiar ↓</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
