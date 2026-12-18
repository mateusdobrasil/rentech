"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarDataBR, formatarMoeda } from '../../../lib/formatadores';
import { hojeISO, somarDias } from '../../../lib/locacao/datas';
import { listarSublocacoesAction, rankingSublocacaoAction } from './actions';
import FormSublocacao from './FormSublocacao';
import { Abas, AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';

// Sublocação (2026-11-20): equipamento que pegamos com parceiros quando falta
// no nosso estoque — pedidos, situação física e de pagamento, e ranking.
const STATUS: Record<string, { rotulo: string; cls: string }> = {
  SOLICITADO: { rotulo: 'Solicitada', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  CONFIRMADO: { rotulo: 'Confirmada', cls: 'bg-blue-50 text-blue-700 ring-blue-200' },
  ENCERRADO: { rotulo: 'Encerrada', cls: 'bg-line text-muted' },
  CANCELADO: { rotulo: 'Cancelada', cls: 'bg-red-50 text-red-400' },
};
const PAGTO: Record<string, { rotulo: string; cls: string }> = {
  SEM_OP: { rotulo: 'sem OP', cls: 'text-red-600' }, PARCIAL: { rotulo: 'OP parcial', cls: 'text-amber-700' },
  EM_OP: { rotulo: 'em OP', cls: 'text-blue-700' }, PAGO: { rotulo: 'pago', cls: 'text-emerald-700' }, SEM_CUSTO: { rotulo: 'sem custo', cls: 'text-subtle' },
};
const SIT_FIN: Record<string, string> = {
  CORRECAO: 'text-red-600', SEM_OP: 'text-red-600', AGUARDANDO_COBRANCA: 'text-amber-700', CONFERIDA: 'text-blue-700', PAGA: 'text-emerald-700',
};
const q3 = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

export default function SublocacoesPage() {
  const router = useRouter();
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [aba, setAba] = useState<'lista' | 'ranking'>('lista');
  const [status, setStatus] = useState('');
  const [busca, setBusca] = useState('');
  const [linhas, setLinhas] = useState<any[]>([]);
  const [podeEditar, setPodeEditar] = useState(false);

  const [carregando, setCarregando] = useState(true);
  const [recarregar, setRecarregar] = useState(0);
  const [nova, setNova] = useState(false);
  const [de, setDe] = useState(somarDias(hojeISO(), -365));
  const [ate, setAte] = useState(hojeISO());
  const [ranking, setRanking] = useState<any>(null);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken || aba !== 'lista') return;
    let vivo = true;
    (async () => {
      setCarregando(true);
      const r = await listarSublocacoesAction({ status, busca: '' }, accessToken);
      if (!vivo) return;
      if (r.ok) { setLinhas(r.info.linhas); setPodeEditar(r.info.podeEditar); } else toast(r.erro || 'Erro ao carregar.', 'error');
      setCarregando(false);
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, status, recarregar, aba]);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken || aba !== 'ranking') return;
    let vivo = true;
    rankingSublocacaoAction(de, ate, accessToken).then(r => { if (vivo) { if (r.ok) setRanking(r.info); else toast(r.erro || 'Erro.', 'error'); } });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, aba, de, ate]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado voltarPara="/admin/locacoes" />;

  const t = busca.trim().toLowerCase();
  const visiveis = linhas.filter(l => !t || [l.numero, l.fornecedor, l.os, l.cliente, l.evento, l.itens].some((x: string | null) => (x || '').toLowerCase().includes(t)));
  const ativas = linhas.filter(l => l.status === 'CONFIRMADO');
  const kpis = [
    { rotulo: 'Solicitadas', valor: String(linhas.filter(l => l.status === 'SOLICITADO').length) },
    { rotulo: 'Confirmadas', valor: String(ativas.length) },
    { rotulo: 'Com a gente agora', valor: q3(ativas.reduce((a, l) => a + l.recebido - l.devolvido, 0)) + ' un.' },
    { rotulo: 'A pagar (fora de OP)', valor: formatarMoeda(linhas.filter(l => l.status !== 'CANCELADO').reduce((a, l) => a + Math.max(0, l.custo - l.emOp), 0)) },
  ];

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl">
          <CabecalhoPagina
            titulo="Sublocações"
            descricao="Equipamento de parceiros quando falta no nosso estoque: pedido, confirmação, retirada e devolução."
            acoes={podeEditar ? <button onClick={() => setNova(true)} className={botaoCls('primario', 'md')}>+ Nova sublocação</button> : undefined}
          />
        </div>
      </div>

      <div className="flex-1 p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-5">
          <Abas abas={[{ id: 'lista' as const, rotulo: 'Sublocações' }, { id: 'ranking' as const, rotulo: 'Ranking de parceiros e produtos' }]} ativa={aba} onChange={setAba} />

          {aba === 'lista' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {kpis.map(k => (
                  <div key={k.rotulo} className="bg-surface p-4 rounded-xl border border-line shadow-sm">
                    <p className="text-xl font-semibold text-title">{carregando ? '—' : k.valor}</p>
                    <p className="text-[12px] font-medium text-muted mt-1">{k.rotulo}</p>
                  </div>
                ))}
              </div>
              <div className="bg-surface rounded-xl border border-line shadow-sm p-4 flex flex-col md:flex-row gap-3">
                <select value={status} onChange={e => setStatus(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">Todas as situações</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
                </select>
                <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por SL, parceiro, OS, cliente, evento ou equipamento…" className="flex-1 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto relative min-h-[120px]">
                {carregando && <div className="absolute inset-0 bg-surface/70 flex items-center justify-center z-10"><div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin" /></div>}
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={tab.th}>Sublocação</th><th className={tab.th}>Parceiro</th><th className={tab.th}>OS / cliente</th><th className={tab.th}>Equipamentos</th>
                      <th className={tab.th}>Período</th><th className={`${tab.th} text-right`}>Recebido / devolvido</th><th className={`${tab.th} text-right`}>Custo</th><th className={tab.th}>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!carregando && !visiveis.length && <tr><td colSpan={8} className="p-8 text-center text-subtle font-semibold text-xs ">Nenhuma sublocação. Elas nascem da falta na OS (“Sublocar o que falta”) ou em “+ Nova sublocação”, sempre vinculadas a uma OS.</td></tr>}
                    {visiveis.map(l => (
                      <tr key={l.id} onClick={() => router.push(`/admin/locacoes/sublocacoes/${l.id}`)} className="border-t border-line hover:bg-surface-alt cursor-pointer">
                        <td className="px-3 py-2.5 whitespace-nowrap"><span className="font-semibold text-title">{l.numero}</span><span className={`ml-2 text-[11px] font-semibold px-1.5 py-0.5 rounded ${corSeloEmpresa(l.empresa_id)}`}>●</span></td>
                        <td className="px-3 py-2.5 font-semibold min-w-[160px]">{l.fornecedor}</td>
                        <td className="px-3 py-2.5 min-w-[180px]">{l.os ? <><p className="font-semibold">{l.os}</p><p className="text-[11px] text-muted">{[l.cliente, l.evento].filter(Boolean).join(' · ')}</p></> : <span className="text-subtle">sem OS</span>}</td>
                        <td className="px-3 py-2.5 min-w-[200px] text-muted">{l.itens}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{formatarDataBR(l.retirada)} a {formatarDataBR(l.devolucao)}</td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">{q3(l.recebido)} / {q3(l.devolvido)} <span className="text-subtle">de {q3(l.quantidade)}</span></td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap"><p className="font-semibold">{formatarMoeda(l.custo)}</p><p className={`text-[11px] font-semibold ${PAGTO[l.pagamento]?.cls}`}>{PAGTO[l.pagamento]?.rotulo}</p></td>
                        <td className="px-3 py-2.5 min-w-[150px]"><span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS[l.status]?.cls}`}>{STATUS[l.status]?.rotulo}</span>
                          {l.financeiro && SIT_FIN[l.financeiro.codigo] && <p className={`mt-1 text-[11px] font-semibold ${SIT_FIN[l.financeiro.codigo]}`}>💳 {l.financeiro.rotulo}</p>}
                          {l.correcao && <p className="mt-1 text-[11px] text-red-600" title={l.correcao}>↩ {String(l.correcao).slice(0, 60)}{String(l.correcao).length > 60 ? '…' : ''}</p>}
                          {l.alerta && l.status !== 'CANCELADO' && <p className="mt-1 text-[11px] text-orange-700" title={l.alerta}>⚠ vence antes do recebimento</p>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {aba === 'ranking' && (
            <>
              <div className="bg-surface rounded-xl border border-line shadow-sm p-4 flex flex-wrap gap-3 items-end">
                <label className="text-xs font-semibold">De<input type="date" value={de} onChange={e => setDe(e.target.value)} className="mt-1 block text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" /></label>
                <label className="text-xs font-semibold">Até<input type="date" value={ate} onChange={e => setAte(e.target.value)} className="mt-1 block text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" /></label>
                {ranking && <p className="text-xs text-muted pb-2">{ranking.sublocacoes} sublocação(ões) pela data de retirada · <strong>{formatarMoeda(ranking.total)}</strong> gastos com parceiros</p>}
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                <TabelaRanking titulo="Parceiros" colunas={['Parceiro', 'Sublocações', 'Unidades', 'Gasto']}
                  linhas={(ranking?.fornecedores || []).map((f: any) => [f.fornecedor, String(f.sublocacoes), q3(f.unidades), formatarMoeda(f.valor)])} />
                <TabelaRanking titulo="Equipamentos mais sublocados (candidatos a compra)" colunas={['Equipamento', 'Vezes', 'Unidades', 'Gasto']}
                  linhas={(ranking?.produtos || []).map((p: any) => [p.produto, String(p.vezes), q3(p.unidades), formatarMoeda(p.valor)])} />
              </div>
              <p className="text-[11px] text-muted">Equipamento sublocado várias vezes, com gasto alto, é candidato a compra: compare o gasto no período com o custo de aquisição.</p>
            </>
          )}
        </div>
      </div>

      {accessToken && (
        <FormSublocacao aberto={nova} onClose={() => setNova(false)} accessToken={accessToken} inicial={{ itens: [] }}
          onSalvo={(id, aviso) => { setNova(false); if (aviso) toast(aviso, 'info'); setRecarregar(v => v + 1); router.push(`/admin/locacoes/sublocacoes/${id}`); }} />
      )}
    </div>
  );
}

function TabelaRanking({ titulo, colunas, linhas }: { titulo: string; colunas: string[]; linhas: string[][] }) {
  return (
    <div className="bg-surface rounded-xl border border-line shadow-sm overflow-hidden">
      <h2 className="px-5 py-3 border-b border-line text-sm font-semibold text-title">{titulo}</h2>
      <table className={tab.tabela}>
        <thead><tr className={tab.cabecalho}>{colunas.map((c, i) => <th key={c} className={`p-3 ${i ? 'text-right' : 'text-left'}`}>{c}</th>)}</tr></thead>
        <tbody>
          {!linhas.length && <tr><td colSpan={colunas.length} className="p-6 text-center text-subtle">Sem dados no período.</td></tr>}
          {linhas.slice(0, 30).map((l, i) => <tr key={i} className="border-t border-line">{l.map((c, j) => <td key={j} className={`p-3 ${j ? 'text-right' : 'font-semibold'}`}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
