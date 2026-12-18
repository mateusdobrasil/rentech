"use client";

import { useState, useEffect, Fragment } from 'react';
import { Analytics } from "@vercel/analytics/next";
import * as XLSX from 'xlsx';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { formatarMoeda, formatarDataBR } from '../../../lib/formatadores';
import { hojeISO, somarDias } from '../../../lib/locacao/datas';
import { GraficoBarras, SERIE_1, SERIE_2 } from '../../relatorios/ui';
import { fluxoCaixaAction, dreAction } from './actions';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';

// Fluxo de Caixa e DRE (Financeiro completo, 2026-11-20).
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotuloPeriodo = (p: string, g: string) => g === 'MES' ? `${MESES[Number(p.slice(5, 7)) - 1]}/${p.slice(2, 4)}` : g === 'SEMANA' ? `sem ${formatarDataBR(p).slice(0, 5)}` : formatarDataBR(p).slice(0, 5);
const curta = (v: number) => Math.abs(v) >= 1e6 ? `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : Math.abs(v) >= 1e3 ? `R$ ${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil` : formatarMoeda(v);
const GRUPOS: Record<string, string> = { RECEITA: 'Receitas', DESPESA: 'Despesas', ENTRADA_FINANCEIRA: 'Entradas financeiras', SAIDA_FINANCEIRA: 'Investimentos e saídas financeiras' };

export default function FluxoPage() {
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [aba, setAba] = useState<'fluxo' | 'dre'>('fluxo');
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [empresas, setEmpresas] = useState<{ id: number; nome: string }[]>([]);
  const [carregando, setCarregando] = useState(false);
  // fluxo
  const [fDe, setFDe] = useState(somarDias(hojeISO(), -30));
  const [fAte, setFAte] = useState(somarDias(hojeISO(), 90));
  const [agrup, setAgrup] = useState<'DIA' | 'SEMANA' | 'MES'>('SEMANA');
  const [fluxo, setFluxo] = useState<any>(null);
  // dre
  const [dDe, setDDe] = useState(`${hojeISO().slice(0, 4)}-01-01`);
  const [dAte, setDAte] = useState(hojeISO());
  const [regime, setRegime] = useState<'CAIXA' | 'COMPETENCIA'>('CAIXA');
  const [dreD, setDreD] = useState<any>(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    let vivo = true;
    (async () => {
      setCarregando(true);
      const r = aba === 'fluxo'
        ? await fluxoCaixaAction({ empresaId, de: fDe, ate: fAte, agrupamento: agrup }, accessToken)
        : await dreAction({ empresaId, de: dDe, ate: dAte, regime }, accessToken);
      if (!vivo) return;
      if (r.ok) { setEmpresas(r.info.empresas); if (aba === 'fluxo') setFluxo(r.info.dados); else setDreD(r.info.dados); }
      else toast(r.erro || 'Erro ao carregar.', 'error');
      setCarregando(false);
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, aba, empresaId, fDe, fAte, agrup, dDe, dAte, regime]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado voltarPara="/admin/financeiro" />;

  const exportarFluxo = () => {
    if (!fluxo) return;
    const ws = XLSX.utils.json_to_sheet(fluxo.linhas.map((l: any) => ({ Período: rotuloPeriodo(l.periodo, fluxo.agrupamento), 'Entradas realizadas': l.entradas_realizadas, 'Saídas realizadas': l.saidas_realizadas, 'Entradas previstas': l.entradas_previstas, 'Saídas previstas': l.saidas_previstas, Saldo: l.saldo })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Fluxo'); XLSX.writeFile(wb, `fluxo-caixa-${fDe}-a-${fAte}.xlsx`);
  };
  const exportarDre = () => {
    if (!dreD) return;
    const linhas: any[] = [];
    const add = (rot: string, meses: Record<string, number>, total: number) => linhas.push({ Conta: rot, ...Object.fromEntries(dreD.meses.map((m: string) => [rotuloPeriodo(m, 'MES'), meses[m] || 0])), Total: total });
    for (const g of ['RECEITA', 'DESPESA']) { for (const l of dreD.linhas.filter((x: any) => x.grupo === g)) add(`${GRUPOS[g]} · ${l.centro} · ${l.sub}`, l.meses, l.total); add(`TOTAL ${GRUPOS[g].toUpperCase()}`, (g === 'RECEITA' ? dreD.totais.receitas : dreD.totais.despesas).meses, (g === 'RECEITA' ? dreD.totais.receitas : dreD.totais.despesas).total); }
    add('RESULTADO OPERACIONAL', dreD.totais.resultado_operacional.meses, dreD.totais.resultado_operacional.total);
    for (const g of ['ENTRADA_FINANCEIRA', 'SAIDA_FINANCEIRA']) for (const l of dreD.linhas.filter((x: any) => x.grupo === g)) add(`${GRUPOS[g]} · ${l.centro} · ${l.sub}`, l.meses, l.total);
    add('RESULTADO LÍQUIDO', dreD.totais.resultado_liquido.meses, dreD.totais.resultado_liquido.total);
    const ws = XLSX.utils.json_to_sheet(linhas); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'DRE'); XLSX.writeFile(wb, `dre-${regime.toLowerCase()}-${dDe}-a-${dAte}.xlsx`);
  };

  const sel = 'border border-line rounded-lg px-3 py-2 text-sm bg-surface';
  const kpi = (rotulo: string, valor: string, tom = 'text-title', detalhe?: string) => (
    <div className="bg-surface p-4 rounded-xl border border-line shadow-sm"><p className={`text-xl font-semibold ${tom}`}>{valor}</p><p className="text-[12px] font-medium text-muted mt-1">{rotulo}</p>{detalhe && <p className="text-[11px] text-subtle mt-0.5">{detalhe}</p>}</div>
  );

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Fluxo de Caixa e DRE" descricao="Saldo projetado (realizado × previsto a pagar/receber) por dia, semana ou mês e DRE gerencial pelo plano de contas, em caixa ou competência." /></div>
      </div>
      <div className="flex-1 p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-5">
          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex rounded-lg border border-line overflow-hidden text-[11px] font-semibold bg-surface">
              {([['fluxo', 'Fluxo de caixa'], ['dre', 'DRE']] as const).map(([v, r]) => <button key={v} onClick={() => setAba(v)} className={`px-4 py-2.5 ${aba === v ? 'bg-emerald-700 text-white' : 'text-muted hover:bg-surface-alt'}`}>{r}</button>)}
            </div>
            <select value={empresaId ?? ''} onChange={e => setEmpresaId(e.target.value ? Number(e.target.value) : null)} className={sel}><option value="">Todas as empresas</option>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select>
            {aba === 'fluxo' ? (
              <>
                <label className="text-[11px] font-semibold">De<input type="date" value={fDe} onChange={e => setFDe(e.target.value)} className={`block ${sel}`} /></label>
                <label className="text-[11px] font-semibold">Até<input type="date" value={fAte} onChange={e => setFAte(e.target.value)} className={`block ${sel}`} /></label>
                <select value={agrup} onChange={e => setAgrup(e.target.value as any)} className={sel}><option value="DIA">Por dia</option><option value="SEMANA">Por semana</option><option value="MES">Por mês</option></select>
                <button onClick={exportarFluxo} disabled={!fluxo} className={botaoCls('secundario', 'sm')}>Excel</button>
              </>
            ) : (
              <>
                <label className="text-[11px] font-semibold">De<input type="date" value={dDe} onChange={e => setDDe(e.target.value)} className={`block ${sel}`} /></label>
                <label className="text-[11px] font-semibold">Até<input type="date" value={dAte} onChange={e => setDAte(e.target.value)} className={`block ${sel}`} /></label>
                <select value={regime} onChange={e => setRegime(e.target.value as any)} className={sel}><option value="CAIXA">Regime de caixa (pago/recebido)</option><option value="COMPETENCIA">Regime de competência</option></select>
                <button onClick={exportarDre} disabled={!dreD} className={botaoCls('secundario', 'sm')}>Excel</button>
              </>
            )}
            {carregando && <span className="text-xs text-subtle pb-2">carregando…</span>}
          </div>

          {aba === 'fluxo' && fluxo && (
            <>
              {fluxo.contas_sem_saldo && <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Nenhuma conta financeira com saldo — cadastre em Caixa e Bancos para o fluxo partir do saldo real. Sem isso, o saldo mostrado é só a variação do período.</p>}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                {kpi('Saldo no início', formatarMoeda(fluxo.saldo_inicial), 'text-title', formatarDataBR(somarDias(fluxo.de, -1)))}
                {kpi('Saldo projetado no fim', formatarMoeda(fluxo.saldo_final), fluxo.saldo_final < 0 ? 'text-red-600' : 'text-emerald-700', formatarDataBR(fluxo.ate))}
                {kpi('Menor saldo no período', formatarMoeda(Math.min(...fluxo.linhas.map((l: any) => l.saldo), fluxo.saldo_inicial)), Math.min(...fluxo.linhas.map((l: any) => l.saldo)) < 0 ? 'text-red-600' : 'text-title')}
                {kpi('A receber vencido', formatarMoeda(fluxo.vencidos.receber), 'text-amber-700', 'até 90 dias — fora da projeção')}
                {kpi('A pagar vencido', formatarMoeda(fluxo.vencidos.pagar), 'text-red-600', 'até 90 dias — fora da projeção')}
              </div>
              <GraficoBarras titulo="Entradas × saídas (realizado até hoje, previsto depois)" categorias={fluxo.linhas.map((l: any) => rotuloPeriodo(l.periodo, fluxo.agrupamento))} formatar={curta}
                series={[
                  { nome: 'Entradas', cor: SERIE_1, valores: fluxo.linhas.map((l: any) => l.entradas_realizadas + l.entradas_previstas) },
                  { nome: 'Saídas', cor: SERIE_2, valores: fluxo.linhas.map((l: any) => l.saidas_realizadas + l.saidas_previstas) },
                ]} />
              <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
                <table className={tab.tabela}>
                  <thead><tr className={tab.cabecalho}>
                    <th className={`${tab.th} text-left`}>Período</th><th className={`${tab.th} text-right`}>Entradas realizadas</th><th className={`${tab.th} text-right`}>Saídas realizadas</th><th className={`${tab.th} text-right`}>Entradas previstas</th><th className={`${tab.th} text-right`}>Saídas previstas</th><th className={`${tab.th} text-right`}>Saldo</th>
                  </tr></thead>
                  <tbody>
                    {fluxo.linhas.map((l: any) => (
                      <tr key={l.periodo} className="border-t border-line">
                        <td className="px-3 py-2.5 font-semibold whitespace-nowrap">{rotuloPeriodo(l.periodo, fluxo.agrupamento)}</td>
                        <td className="px-3 py-2.5 text-right">{l.entradas_realizadas ? formatarMoeda(l.entradas_realizadas) : '—'}</td>
                        <td className="px-3 py-2.5 text-right">{l.saidas_realizadas ? formatarMoeda(l.saidas_realizadas) : '—'}</td>
                        <td className="px-3 py-2.5 text-right text-muted">{l.entradas_previstas ? formatarMoeda(l.entradas_previstas) : '—'}</td>
                        <td className="px-3 py-2.5 text-right text-muted">{l.saidas_previstas ? formatarMoeda(l.saidas_previstas) : '—'}</td>
                        <td className={`p-3 text-right font-semibold ${l.saldo < 0 ? 'text-red-600' : ''}`}>{formatarMoeda(l.saldo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                {([['Maiores entradas previstas', fluxo.maiores_entradas], ['Maiores saídas previstas', fluxo.maiores_saidas]] as const).map(([t, lista]) => (
                  <div key={t} className="bg-surface rounded-xl border border-line shadow-sm p-4">
                    <h3 className="text-xs font-semibold text-title mb-2">{t}</h3>
                    {!(lista as any[]).length && <p className="text-xs text-subtle">Nada previsto.</p>}
                    <ul className="space-y-1 text-xs">{(lista as any[]).map((p, i) => <li key={i} className="flex justify-between gap-3"><span className="truncate"><strong>{formatarDataBR(p.data)}</strong> · {p.nome}{p.descricao ? <span className="text-subtle"> · {p.descricao}</span> : null}</span><strong className="whitespace-nowrap">{formatarMoeda(p.valor)}</strong></li>)}</ul>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-muted">Realizado = movimentos das contas (sem transferências entre contas). Previsto = contas a pagar e a receber em aberto pelo vencimento (na transição, as do P2S + OPs pendentes ainda não lançadas lá).</p>
            </>
          )}

          {aba === 'dre' && dreD && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {kpi('Receitas', formatarMoeda(dreD.totais.receitas.total), 'text-emerald-700')}
                {kpi('Despesas', formatarMoeda(dreD.totais.despesas.total), 'text-red-600')}
                {kpi('Resultado operacional', formatarMoeda(dreD.totais.resultado_operacional.total), dreD.totais.resultado_operacional.total < 0 ? 'text-red-600' : 'text-emerald-700', dreD.totais.receitas.total > 0 ? `margem ${Math.round(dreD.totais.resultado_operacional.total / dreD.totais.receitas.total * 100)}%` : undefined)}
                {kpi('Resultado líquido', formatarMoeda(dreD.totais.resultado_liquido.total), dreD.totais.resultado_liquido.total < 0 ? 'text-red-600' : 'text-title', 'com entradas/saídas financeiras')}
              </div>
              <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
                <table className={tab.tabela}>
                  <thead><tr className={tab.cabecalho}>
                    <th className={`${tab.th} text-left min-w-[260px]`}>Conta</th>{dreD.meses.map((m: string) => <th key={m} className="p-3 text-right whitespace-nowrap">{rotuloPeriodo(m, 'MES')}</th>)}<th className={`${tab.th} text-right`}>Total</th>
                  </tr></thead>
                  <tbody>
                    {(['RECEITA', 'DESPESA', 'RESULTADO', 'ENTRADA_FINANCEIRA', 'SAIDA_FINANCEIRA', 'LIQUIDO'] as const).map(g => {
                      if (g === 'RESULTADO' || g === 'LIQUIDO') {
                        const t = g === 'RESULTADO' ? dreD.totais.resultado_operacional : dreD.totais.resultado_liquido;
                        return <tr key={g} className="border-t-2 border-navy bg-surface-alt font-semibold"><td className="px-3 py-2.5 ">{g === 'RESULTADO' ? 'Resultado operacional' : 'Resultado líquido'}</td>{dreD.meses.map((m: string) => <td key={m} className={`p-3 text-right ${(t.meses[m] || 0) < 0 ? 'text-red-600' : ''}`}>{formatarMoeda(t.meses[m] || 0)}</td>)}<td className={`p-3 text-right ${t.total < 0 ? 'text-red-600' : ''}`}>{formatarMoeda(t.total)}</td></tr>;
                      }
                      const linhas = dreD.linhas.filter((l: any) => l.grupo === g);
                      if (!linhas.length) return null;
                      const tot = g === 'RECEITA' ? dreD.totais.receitas : g === 'DESPESA' ? dreD.totais.despesas : g === 'ENTRADA_FINANCEIRA' ? dreD.totais.entradas_financeiras : dreD.totais.saidas_financeiras;
                      // centros do grupo (soma dos sub-centros), expansíveis
                      const centros = new Map<string, any[]>();
                      for (const l of linhas) centros.set(l.centro, [...(centros.get(l.centro) || []), l]);
                      return (
                        <Fragment key={g}>
                          <tr className="border-t border-line font-semibold text-title"><td className="px-3 py-2.5 ">{GRUPOS[g]}</td>{dreD.meses.map((m: string) => <td key={m} className="p-3 text-right">{formatarMoeda(tot.meses[m] || 0)}</td>)}<td className="px-3 py-2.5 text-right">{formatarMoeda(tot.total)}</td></tr>
                          {[...centros.entries()].sort((a, b) => b[1].reduce((s: number, x: any) => s + x.total, 0) - a[1].reduce((s: number, x: any) => s + x.total, 0)).map(([c, subs]) => {
                            const k = `${g}|${c}`;
                            const soma = (m?: string) => subs.reduce((s: number, x: any) => s + (m ? (x.meses[m] || 0) : x.total), 0);
                            return (
                              <Fragment key={k}>
                                <tr onClick={() => setAbertos(prev => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; })} className="border-t border-surface-muted cursor-pointer hover:bg-surface-alt">
                                  <td className="px-3 py-2.5 pl-6 font-semibold">{abertos.has(k) ? '▾' : '▸'} {c}</td>{dreD.meses.map((m: string) => <td key={m} className="p-3 text-right">{soma(m) ? formatarMoeda(soma(m)) : '—'}</td>)}<td className="px-3 py-2.5 text-right font-semibold">{formatarMoeda(soma())}</td>
                                </tr>
                                {abertos.has(k) && subs.map((s: any) => (
                                  <tr key={`${k}|${s.sub}`} className="text-muted"><td className="px-3 py-2 pl-12">{s.sub}</td>{dreD.meses.map((m: string) => <td key={m} className="p-2 text-right">{s.meses[m] ? formatarMoeda(s.meses[m]) : '—'}</td>)}<td className="px-3 py-2 text-right">{formatarMoeda(s.total)}</td></tr>
                                ))}
                              </Fragment>
                            );
                          })}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-muted">Pelo plano de contas. Investimento (compra de equipamento), empréstimo, resgate, aplicação, devolução, conta garantida e sócios ficam fora do resultado operacional. Na transição, os valores vêm das contas a pagar/receber do P2S.{regime === 'COMPETENCIA' ? ' Competência: receitas pela data de competência/emissão; despesas pela emissão (ou vencimento).' : ''}</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
