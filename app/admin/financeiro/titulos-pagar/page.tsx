"use client";

import { useState, useEffect } from 'react';
import { Analytics } from "@vercel/analytics/next";
import * as XLSX from 'xlsx';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { hojeISO, somarDias } from '../../../lib/locacao/datas';
import {
  painelPagarAction, buscarFornecedoresPagarAction, salvarTituloAction, baixarTituloAction, estornarTituloAction, cancelarTituloPagarAction,
  salvarRecorrenciaAction, definirFonteAction,
} from './actions';
import AnexosConta from './AnexosConta';
import { AcessoNegado, CabecalhoPagina, CarregandoPagina, tab, botaoCls } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Contas a Pagar próprio + Recorrentes + OP (Financeiro completo, 2026-11-20).
const FORMAS = ['BOLETO', 'TRANSFERÊNCIA', 'PIX', 'DÉBITO AUTOMÁTICO', 'CARTÃO', 'DINHEIRO'];
const PERIODOS: Record<string, string> = { MENSAL: 'Mensal', BIMESTRAL: 'Bimestral', TRIMESTRAL: 'Trimestral', SEMESTRAL: 'Semestral', ANUAL: 'Anual' };
const ORIGEM: Record<string, { rot: string; cls: string }> = { MANUAL: { rot: 'lançada', cls: 'bg-surface-alt text-muted ring-line' }, OP: { rot: 'OP', cls: 'bg-blue-50 text-blue-700 ring-blue-200' }, RECORRENCIA: { rot: 'recorrente', cls: 'bg-violet-50 text-violet-700 ring-violet-200' } };
const num = (s: string) => { const x = Number(String(s || '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
const vs = (v: number | null | undefined) => (v == null ? '' : numeroParaMoedaBR(v));
const btn = 'text-[11px] md:text-xs font-semibold px-4 py-2.5 rounded-lg shadow-sm disabled:opacity-40 transition-colors';
const inp = 'mt-1 w-full border border-line rounded-lg px-3 py-2 text-sm';

export default function TitulosPagarPage() {
  const toast = useToast();
  const confirmar = useConfirm();
  const pedir = usePrompt();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [aba, setAba] = useState<'contas' | 'recorrentes' | 'virada'>('contas');
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [status, setStatus] = useState('ABERTO');
  const [de, setDe] = useState(somarDias(hojeISO(), -90));
  const [ate, setAte] = useState(somarDias(hojeISO(), 60));
  const [busca, setBusca] = useState('');
  const [info, setInfo] = useState<any>(null);
  const [carregando, setCarregando] = useState(true);
  const [recarregar, setRecarregar] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [form, setForm] = useState<any>(null);         // título
  const [baixa, setBaixa] = useState<any>(null);
  const [rec, setRec] = useState<any>(null);           // recorrência
  const [anexosDe, setAnexosDe] = useState<any>(null);  // conta com a janela de anexos aberta
  const [fornBusca, setFornBusca] = useState('');
  const [fornAchados, setFornAchados] = useState<any[]>([]);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    let vivo = true;
    (async () => {
      setCarregando(true);
      const r = await painelPagarAction({ empresaId, de, ate, status }, accessToken);
      if (!vivo) return;
      if (r.ok) setInfo(r.info); else toast(r.erro || 'Erro ao carregar.', 'error');
      setCarregando(false);
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, empresaId, de, ate, status, recarregar]);

  useEffect(() => {
    if ((!form && !rec) || fornBusca.trim().length < 2 || !accessToken) return;
    const t = setTimeout(async () => { const r = await buscarFornecedoresPagarAction(fornBusca, accessToken); if (r.ok) setFornAchados(r.info); }, 300);
    return () => clearTimeout(t);
  }, [form, rec, fornBusca, accessToken]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado voltarPara="/admin/financeiro" />;

  const tok = accessToken as string;
  const atualizar = () => setRecarregar(v => v + 1);
  const empresas: any[] = info?.empresas || [];
  const hoje = info?.hoje || hojeISO();
  const fonteDe = (id: number) => empresas.find(e => e.id === id)?.fonte || 'P2S';
  const nomeEmpresa = (id: number) => empresas.find(e => e.id === id)?.nome || '';
  const t = busca.trim().toLowerCase();
  const titulos: any[] = (info?.titulos || []).filter((x: any) => !t || [x.fornecedor_nome, x.descricao, x.documento, x.classificacao].some(v => (v || '').toLowerCase().includes(t)));
  const contasDaEmpresa = (id: number) => (info?.contas || []).filter((c: any) => c.empresa_id === id);

  const abrirTitulo = (x?: any) => {
    setFornBusca(''); setFornAchados([]);
    setForm(x ? {
      id: x.id, empresa_id: x.empresa_id, fornecedor_id: x.fornecedor_id, fornecedor_nome: x.fornecedor_nome, descricao: x.descricao, documento: x.documento || '',
      subcentro_id: x.subcentro_id ? String(x.subcentro_id) : '', competencia: x.competencia || '', vencimento: x.vencimento, valor: vs(x.valor), parcelas: '1',
      forma_pagamento: x.forma_pagamento || '', boleto_linha: x.boleto_linha || '', pix_chave: x.pix_chave || '', conta_prevista_id: x.conta_prevista_id ? String(x.conta_prevista_id) : '', observacoes: x.observacoes || '', origem: x.origem,
    } : { id: null, empresa_id: empresaId || empresas[0]?.id, fornecedor_id: null, fornecedor_nome: '', descricao: '', documento: '', subcentro_id: '', competencia: '', vencimento: hoje, valor: '', parcelas: '1', forma_pagamento: 'BOLETO', boleto_linha: '', pix_chave: '', conta_prevista_id: '', observacoes: '' });
  };
  const salvarTitulo = async () => {
    setOcupado(true);
    const r = await salvarTituloAction(form.id, {
      empresa_id: Number(form.empresa_id), fornecedor_id: form.fornecedor_id, fornecedor_nome: form.fornecedor_nome, descricao: form.descricao, documento: form.documento,
      subcentro_id: form.subcentro_id ? Number(form.subcentro_id) : null, competencia: form.competencia || null, vencimento: form.vencimento, valor: num(form.valor),
      parcelas: Number(form.parcelas) || 1, forma_pagamento: form.forma_pagamento || null, boleto_linha: form.boleto_linha, pix_chave: form.pix_chave,
      conta_prevista_id: form.conta_prevista_id ? Number(form.conta_prevista_id) : null, observacoes: form.observacoes,
    }, tok);
    setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha ao salvar.', 'error'); return; }
    toast(form.id ? 'Conta atualizada.' : `Conta lançada${r.info.ids.length > 1 ? ` em ${r.info.ids.length} parcelas` : ''}.`, 'success'); setForm(null); atualizar();
  };
  const abrirBaixa = (x: any) => setBaixa({ id: x.id, empresa_id: x.empresa_id, descricao: x.descricao, valor: x.valor, data: hoje, conta: String(x.conta_prevista_id || contasDaEmpresa(x.empresa_id)[0]?.id || ''), juros: '', desconto: '' });
  const salvarBaixa = async () => {
    setOcupado(true);
    const r = await baixarTituloAction(baixa.id, { data_pagamento: baixa.data, conta_id: baixa.conta ? Number(baixa.conta) : null, juros_multa: num(baixa.juros), desconto: num(baixa.desconto) }, tok);
    setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast(r.info.movimentou ? 'Pago — a saída entrou no caixa.' : 'Pago (ensaio): enquanto a fonte for o P2S, o caixa usa o pagamento lançado lá.', 'success'); setBaixa(null); atualizar();
  };
  const estornar = async (x: any) => {
    if (!(await confirmar({ message: `Estornar o pagamento de "${x.descricao}"? A conta volta a ficar em aberto (e a saída sai do caixa).`, danger: true, confirmLabel: 'Estornar' }))) return;
    const r = await estornarTituloAction(x.id, tok);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast('Pagamento estornado.', 'success'); atualizar();
  };
  const cancelar = async (x: any) => {
    const motivo = await pedir({ title: 'Cancelar conta a pagar', message: `Motivo do cancelamento de "${x.descricao}":`, confirmLabel: 'Cancelar conta' });
    if (!motivo) return;
    const r = await cancelarTituloPagarAction(x.id, motivo, tok);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast('Conta cancelada.', 'success'); atualizar();
  };
  const abrirRec = (r?: any) => {
    setFornBusca(''); setFornAchados([]);
    setRec(r ? { id: r.id, empresa_id: r.empresa_id, fornecedor_id: r.fornecedor_id, fornecedor_nome: r.fornecedor_nome || '', descricao: r.descricao, subcentro_id: r.subcentro_id ? String(r.subcentro_id) : '', valor: vs(r.valor), dia_vencimento: String(r.dia_vencimento), periodicidade: r.periodicidade, inicio: r.inicio, fim: r.fim || '', forma_pagamento: r.forma_pagamento || '', conta_id: r.conta_id ? String(r.conta_id) : '', ativa: r.ativa }
      : { id: null, empresa_id: empresaId || empresas[0]?.id, fornecedor_id: null, fornecedor_nome: '', descricao: '', subcentro_id: '', valor: '', dia_vencimento: '10', periodicidade: 'MENSAL', inicio: `${hoje.slice(0, 8)}01`, fim: '', forma_pagamento: 'BOLETO', conta_id: '', ativa: true });
  };
  const salvarRec = async () => {
    setOcupado(true);
    const r = await salvarRecorrenciaAction(rec.id, {
      empresa_id: Number(rec.empresa_id), fornecedor_id: rec.fornecedor_id, fornecedor_nome: rec.fornecedor_nome, descricao: rec.descricao, subcentro_id: rec.subcentro_id ? Number(rec.subcentro_id) : null,
      valor: num(rec.valor), dia_vencimento: Number(rec.dia_vencimento), periodicidade: rec.periodicidade, inicio: rec.inicio, fim: rec.fim || null, forma_pagamento: rec.forma_pagamento || null,
      conta_id: rec.conta_id ? Number(rec.conta_id) : null, ativa: rec.ativa,
    }, tok);
    setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast('Conta recorrente salva — os vencimentos dos próximos 45 dias já estão em Contas.', 'success'); setRec(null); atualizar();
  };
  const virar = async (e: any, fonte: 'P2S' | 'SISTEMA') => {
    const msg = fonte === 'SISTEMA'
      ? `Virar a chave do financeiro da ${e.nome}?\n\nA partir de agora: caixa, fluxo e DRE usam as contas a pagar/receber DO SISTEMA; os pagamentos aqui geram as saídas no caixa; a sincronização dos pagamentos do P2S para o caixa PARA para esta empresa.\n\nFaça isso só quando as contas em aberto estiverem lançadas aqui.`
      : `Voltar o financeiro da ${e.nome} para o P2S? O caixa volta a receber os pagamentos do P2S.`;
    if (!(await confirmar({ title: 'Virada da chave', message: msg, danger: fonte === 'SISTEMA', confirmLabel: fonte === 'SISTEMA' ? 'Virar a chave' : 'Voltar ao P2S' }))) return;
    const r = await definirFonteAction(e.id, fonte, tok);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast(`Financeiro da ${e.nome}: fonte ${fonte === 'SISTEMA' ? 'SISTEMA' : 'P2S'}.`, 'success'); atualizar();
  };
  const exportar = () => {
    const ws = XLSX.utils.json_to_sheet(titulos.map(x => ({
      Empresa: nomeEmpresa(x.empresa_id), Vencimento: formatarDataBR(x.vencimento), Fornecedor: x.fornecedor_nome, Descrição: x.descricao, Documento: x.documento || '', Classificação: x.classificacao || '',
      Origem: ORIGEM[x.origem]?.rot, Valor: x.valor, Situação: x.status, 'Pago em': formatarDataBR(x.data_pagamento, ''), 'Valor pago': x.valor_pago ?? '', Conta: x.conta_pagamento || '',
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Contas a pagar'); XLSX.writeFile(wb, `contas-a-pagar-${de}-a-${ate}.xlsx`);
  };

  const campoFornecedor = (obj: any, set: (v: any) => void) => (
    <div className="text-xs font-semibold md:col-span-2">Fornecedor
      <input value={obj.fornecedor_nome} onChange={e => { set({ ...obj, fornecedor_nome: e.target.value, fornecedor_id: null }); setFornBusca(e.target.value); if (e.target.value.trim().length < 2) setFornAchados([]); }} placeholder="Busque no cadastro ou digite o nome" className={inp} />
      {fornAchados.length > 0 && (
        <div className="border border-line rounded-lg max-h-36 overflow-y-auto divide-y divide-line mt-1 font-normal">
          {fornAchados.map(p => <button key={p.id} onClick={() => { set({ ...obj, fornecedor_id: p.id, fornecedor_nome: p.nome }); setFornAchados([]); setFornBusca(''); }} className="w-full text-left px-3 py-2 text-xs hover:bg-surface-alt"><strong>{p.nome}</strong> <span className="text-subtle">{p.detalhe}</span></button>)}
        </div>
      )}
      {obj.fornecedor_id && <span className="text-[11px] text-emerald-700 font-normal">ligado ao cadastro</span>}
    </div>
  );
  const kpi = (rot: string, v: { qtd: number; valor: number } | undefined, tom: string) => (
    <div className="bg-surface p-4 rounded-xl border border-line shadow-sm"><p className={`text-xl font-semibold ${tom}`}>{v ? formatarMoeda(v.valor) : '—'}</p><p className="text-[12px] font-medium text-muted mt-1">{rot} {v ? `· ${v.qtd}` : ''}</p></div>
  );

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Contas a Pagar (Sistema)" descricao="Contas lançadas (boletos, impostos, fornecedores), recorrentes (aluguel, luz, internet) e as OPs — pagamento, parcelas e a virada da chave do P2S." /></div>
      </div>
      <div className="flex-1 p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-5">
          <div className="flex flex-wrap gap-2 items-center">
            <div className="flex rounded-lg border border-line overflow-hidden text-[11px] font-semibold bg-surface">
              {([['contas', 'Contas'], ['recorrentes', 'Recorrentes'], ['virada', 'Virada da chave']] as const).map(([v, r]) => <button key={v} onClick={() => setAba(v)} className={`px-4 py-2.5 ${aba === v ? 'bg-emerald-700 text-white' : 'text-muted hover:bg-surface-alt'}`}>{r}</button>)}
            </div>
            <select value={empresaId ?? ''} onChange={e => setEmpresaId(e.target.value ? Number(e.target.value) : null)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"><option value="">Todas as empresas</option>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select>
            {aba === 'contas' && <button onClick={() => abrirTitulo()} className={`${btn} bg-navy text-white`}>+ Nova conta</button>}
            {aba === 'recorrentes' && <button onClick={() => abrirRec()} className={`${btn} bg-navy text-white`}>+ Nova recorrente</button>}
            {carregando && <span className="text-xs text-subtle">carregando…</span>}
          </div>
          {empresas.some(e => e.fonte === 'P2S') && aba !== 'virada' && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Transição: enquanto a fonte da empresa for o P2S, pagar aqui é ENSAIO — fica registrado, mas o caixa usa o pagamento lançado no P2S. Na virada da chave, os pagamentos daqui passam a movimentar o caixa.</p>
          )}

          {aba === 'contas' && (
            <>
              <div className="grid grid-cols-3 gap-3">
                {kpi('Vencidas', info?.kpis.vencidos, 'text-red-600')}
                {kpi('Vencem em 7 dias', info?.kpis.proximos7, 'text-amber-700')}
                {kpi('Pagas no mês', info?.kpis.pagosMes, 'text-emerald-700')}
              </div>
              <div className="bg-surface rounded-xl border border-line shadow-sm p-3 flex flex-wrap gap-2 items-end">
                <select value={status} onChange={e => setStatus(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"><option value="ABERTO">Em aberto</option><option value="VENCIDO">Vencidas</option><option value="PAGO">Pagas</option><option value="CANCELADO">Canceladas</option><option value="">Todas</option></select>
                <label className="text-[11px] font-semibold">Vencimento de<input type="date" value={de} onChange={e => setDe(e.target.value)} className="block border border-line rounded-lg px-2 py-1.5 text-xs" /></label>
                <label className="text-[11px] font-semibold">até<input type="date" value={ate} onChange={e => setAte(e.target.value)} className="block border border-line rounded-lg px-2 py-1.5 text-xs" /></label>
                <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar fornecedor, descrição, documento…" className="flex-1 min-w-[200px] text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                <button onClick={exportar} disabled={!titulos.length} className={`${btn} bg-surface border border-line`}>Excel</button>
              </div>
              <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
                <table className={tab.tabela}>
                  <thead><tr className={tab.cabecalho}>
                    <th className={tab.th}>Vencimento</th><th className={tab.th}>Fornecedor / descrição</th><th className={tab.th}>Classificação</th><th className={`${tab.th} text-right`}>Valor</th><th className={tab.th}>Situação</th><th className={tab.th}></th>
                  </tr></thead>
                  <tbody>
                    {!carregando && !titulos.length && <tr><td colSpan={6} className="p-8 text-center text-subtle">Nenhuma conta nesse filtro.</td></tr>}
                    {titulos.map(x => {
                      const vencida = x.status === 'ABERTO' && x.vencimento < hoje;
                      return (
                        <tr key={x.id} className={`border-t border-line ${vencida ? 'bg-red-50/50' : ''}`}>
                          <td className={`p-3 whitespace-nowrap font-semibold ${vencida ? 'text-red-600' : ''}`}>{formatarDataBR(x.vencimento)}</td>
                          <td className="px-3 py-2.5 min-w-[240px]">
                            <p className="font-semibold">{x.fornecedor_nome} <span className={`ml-1 text-[11px] font-semibold px-1.5 py-0.5 rounded ${ORIGEM[x.origem]?.cls}`}>{ORIGEM[x.origem]?.rot}</span> <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${corSeloEmpresa(x.empresa_id)}`}>{nomeEmpresa(x.empresa_id)}</span></p>
                            <p className="text-[11px] text-muted">{x.descricao}{x.documento ? ` · ${x.documento}` : ''}{x.forma_pagamento ? ` · ${x.forma_pagamento}` : ''}</p>
                          </td>
                          <td className="px-3 py-2.5 text-muted min-w-[160px]">{x.classificacao || <span className="text-amber-700">sem classificação</span>}</td>
                          <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">{formatarMoeda(x.valor)}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {x.status === 'PAGO' ? <span className="text-emerald-700 font-semibold">pago {formatarDataBR(x.data_pagamento)}{x.conta_pagamento ? ` · ${x.conta_pagamento}` : ''}</span>
                              : x.status === 'CANCELADO' ? <span className="text-subtle">cancelada</span>
                                : vencida ? <span className="text-red-600 font-semibold">vencida</span> : <span className="text-muted">em aberto</span>}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-right space-x-2">
                            <button onClick={() => setAnexosDe(x)} title="Anexos (boleto, nota, comprovante)" className={`text-[11px] font-semibold ${(x.anexos || []).length || x.op_id ? 'text-accent' : 'text-subtle hover:text-accent'}`}><Icone emoji="📎" />{(x.anexos || []).length ? ` ${x.anexos.length}` : ''}</button>
                            {x.status === 'ABERTO' && x.origem !== 'OP' && <button onClick={() => abrirBaixa(x)} className={botaoCls('sucesso', 'sm')}>Pagar</button>}
                            {x.status === 'ABERTO' && x.origem === 'OP' && <span className="text-[11px] text-subtle">paga pela OP</span>}
                            {x.status === 'ABERTO' && x.origem !== 'OP' && <button onClick={() => abrirTitulo(x)} className="text-[11px] font-semibold text-accent">editar</button>}
                            {x.status === 'ABERTO' && x.origem !== 'OP' && <button onClick={() => cancelar(x)} className="text-[11px] font-semibold text-subtle hover:text-red-500">cancelar</button>}
                            {x.status === 'PAGO' && x.origem !== 'OP' && <button onClick={() => estornar(x)} className="text-[11px] font-semibold text-subtle hover:text-red-500">estornar</button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {aba === 'recorrentes' && (
            <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
              <table className={tab.tabela}>
                <thead><tr className={tab.cabecalho}>
                  <th className={tab.th}>Conta recorrente</th><th className={tab.th}>Periodicidade</th><th className={`${tab.th} text-right`}>Valor base</th><th className={tab.th}>Próximo vencimento</th><th className={tab.th}>Vigência</th><th className={tab.th}></th>
                </tr></thead>
                <tbody>
                  {!(info?.recorrencias || []).length && <tr><td colSpan={6} className="p-8 text-center text-subtle">Nenhuma conta recorrente. Cadastre aluguel, luz, água, internet, sistemas, contador… — os vencimentos aparecem sozinhos em Contas para pagar.</td></tr>}
                  {(info?.recorrencias || []).map((r: any) => (
                    <tr key={r.id} className={`border-t border-line ${r.ativa ? '' : 'opacity-50'}`}>
                      <td className="px-3 py-2.5"><p className="font-semibold">{r.descricao}</p><p className="text-[11px] text-muted">{[r.fornecedor_nome, r.subcentro_nome, nomeEmpresa(r.empresa_id)].filter(Boolean).join(' · ')}</p></td>
                      <td className="px-3 py-2.5">{PERIODOS[r.periodicidade]} · dia {r.dia_vencimento}</td>
                      <td className="px-3 py-2.5 text-right font-semibold">{formatarMoeda(r.valor)}</td>
                      <td className="px-3 py-2.5">{r.proximo ? <>{formatarDataBR(r.proximo.vencimento)} · {formatarMoeda(Number(r.proximo.valor))}</> : '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{formatarDataBR(r.inicio)}{r.fim ? ` a ${formatarDataBR(r.fim)}` : ' em diante'}{r.ativa ? '' : ' · inativa'}</td>
                      <td className="px-3 py-2.5"><button onClick={() => abrirRec(r)} className="text-[11px] font-semibold text-accent">editar</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="p-3 text-[11px] text-muted">Os vencimentos dos próximos 45 dias viram contas a pagar sozinhos (uma por vencimento). Conta de valor variável (luz, água): ajuste o valor da conta do mês em Contas antes de pagar.</p>
            </div>
          )}

          {aba === 'virada' && (
            <div className="bg-surface rounded-xl border border-line shadow-sm p-5 space-y-4">
              <p className="text-sm text-ink">Enquanto o P2S é oficial, o financeiro de cada empresa roda <strong>em paralelo</strong>: caixa, fluxo e DRE usam os pagamentos/recebimentos do P2S. Na virada da chave, passam a usar as contas a pagar/receber do sistema e os pagamentos daqui movimentam o caixa.</p>
              {empresas.map(e => (
                <div key={e.id} className="flex flex-col md:flex-row md:items-center justify-between gap-3 border border-line rounded-lg p-4">
                  <div><p className="font-semibold text-title">{e.nome}</p><p className="text-xs text-muted">Fonte atual: <strong className={e.fonte === 'SISTEMA' ? 'text-emerald-700' : 'text-amber-700'}>{e.fonte === 'SISTEMA' ? 'SISTEMA (rentech-web)' : 'P2S (paralelo)'}</strong></p></div>
                  {info?.podeVirarChave
                    ? (e.fonte === 'SISTEMA'
                      ? <button onClick={() => virar(e, 'P2S')} className={`${btn} bg-surface border border-line text-muted`}>Voltar ao P2S</button>
                      : <button onClick={() => virar(e, 'SISTEMA')} className={`${btn} bg-red-600 text-white`}>Virar a chave</button>)
                    : <span className="text-xs text-subtle">só o Administrador</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? '✏️ Editar conta a pagar' : '+ Nova conta a pagar'} maxWidthClassName="max-w-3xl"
        footer={<div className="flex justify-end gap-2"><button onClick={() => setForm(null)} className={`${btn} bg-surface border border-line`}>Cancelar</button><button disabled={ocupado} onClick={salvarTitulo} className={`${btn} bg-navy text-white`}>Salvar</button></div>}>
        {form && (
          <div className="grid md:grid-cols-2 gap-3">
            {!form.id && <label className="text-xs font-semibold">Empresa<select value={form.empresa_id} onChange={e => setForm({ ...form, empresa_id: Number(e.target.value) })} className={inp}>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></label>}
            <label className="text-xs font-semibold">Documento (NF / boleto)<input value={form.documento} onChange={e => setForm({ ...form, documento: e.target.value })} className={inp} /></label>
            {campoFornecedor(form, setForm)}
            <label className="text-xs font-semibold md:col-span-2">Descrição<input value={form.descricao} onChange={e => setForm({ ...form, descricao: e.target.value })} className={inp} /></label>
            <label className="text-xs font-semibold md:col-span-2">Classificação (plano de contas)<select value={form.subcentro_id} onChange={e => setForm({ ...form, subcentro_id: e.target.value })} className={inp}><option value="">— escolha —</option>{(info?.subcentros || []).map((s: any) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
            <label className="text-xs font-semibold">Valor{!form.id && Number(form.parcelas) > 1 ? ' total' : ''} (R$)<input placeholder="0,00" inputMode="numeric" value={form.valor} onChange={e => setForm({ ...form, valor: mascaraMoedaBR(e.target.value) })} className={`${inp} text-right tabular-nums`} /></label>
            {!form.id ? <label className="text-xs font-semibold">Parcelas (mensais)<input type="number" min={1} max={60} value={form.parcelas} onChange={e => setForm({ ...form, parcelas: e.target.value })} className={inp} /></label> : <div />}
            <label className="text-xs font-semibold">{!form.id && Number(form.parcelas) > 1 ? '1º vencimento' : 'Vencimento'}<input type="date" value={form.vencimento} onChange={e => setForm({ ...form, vencimento: e.target.value })} className={inp} /></label>
            <label className="text-xs font-semibold">Competência (mês da despesa)<input type="date" value={form.competencia} onChange={e => setForm({ ...form, competencia: e.target.value })} className={inp} /></label>
            <label className="text-xs font-semibold">Forma de pagamento<select value={form.forma_pagamento} onChange={e => setForm({ ...form, forma_pagamento: e.target.value })} className={inp}><option value="">—</option>{FORMAS.map(f => <option key={f} value={f}>{f}</option>)}</select></label>
            <label className="text-xs font-semibold">Conta prevista<select value={form.conta_prevista_id} onChange={e => setForm({ ...form, conta_prevista_id: e.target.value })} className={inp}><option value="">—</option>{contasDaEmpresa(Number(form.empresa_id)).map((c: any) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
            {form.forma_pagamento === 'BOLETO' && <label className="text-xs font-semibold md:col-span-2">Linha digitável<input value={form.boleto_linha} onChange={e => setForm({ ...form, boleto_linha: e.target.value })} className={inp} /></label>}
            {form.forma_pagamento === 'PIX' && <label className="text-xs font-semibold md:col-span-2">Chave PIX<input value={form.pix_chave} onChange={e => setForm({ ...form, pix_chave: e.target.value })} className={inp} /></label>}
            <label className="text-xs font-semibold md:col-span-2">Observações<input value={form.observacoes} onChange={e => setForm({ ...form, observacoes: e.target.value })} className={inp} /></label>
          </div>
        )}
      </Modal>

      <AnexosConta titulo={anexosDe} accessToken={accessToken as string} onClose={() => setAnexosDe(null)} onMudou={() => setRecarregar(v => v + 1)} />

      <Modal open={!!baixa} onClose={() => setBaixa(null)} title="💸 Pagar conta" headerColor="#047857"
        footer={<div className="flex justify-end gap-2"><button onClick={() => setBaixa(null)} className={`${btn} bg-surface border border-line`}>Cancelar</button><button disabled={ocupado} onClick={salvarBaixa} className={`${btn} bg-emerald-700 text-white`}>Confirmar pagamento</button></div>}>
        {baixa && (
          <>
            <p className="text-sm"><strong>{baixa.descricao}</strong> · {formatarMoeda(baixa.valor)}</p>
            {fonteDe(baixa.empresa_id) === 'P2S' && <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Ensaio: a fonte desta empresa ainda é o P2S — o pagamento fica registrado aqui, mas o caixa usa o lançado no P2S.</p>}
            <div className="grid md:grid-cols-2 gap-3">
              <label className="text-xs font-semibold">Data do pagamento<input type="date" value={baixa.data} max={hoje} onChange={e => setBaixa({ ...baixa, data: e.target.value })} className={inp} /></label>
              <label className="text-xs font-semibold">Conta de onde saiu<select value={baixa.conta} onChange={e => setBaixa({ ...baixa, conta: e.target.value })} className={inp}><option value="">—</option>{contasDaEmpresa(baixa.empresa_id).map((c: any) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
              <label className="text-xs font-semibold">Juros / multa (R$)<input inputMode="numeric" value={baixa.juros} onChange={e => setBaixa({ ...baixa, juros: mascaraMoedaBR(e.target.value) })} placeholder="0,00" className={`${inp} text-right tabular-nums`} /></label>
              <label className="text-xs font-semibold">Desconto (R$)<input inputMode="numeric" value={baixa.desconto} onChange={e => setBaixa({ ...baixa, desconto: mascaraMoedaBR(e.target.value) })} placeholder="0,00" className={`${inp} text-right tabular-nums`} /></label>
            </div>
            <p className="text-sm font-semibold text-emerald-700">Valor pago: {formatarMoeda(baixa.valor + num(baixa.juros) - num(baixa.desconto))}</p>
          </>
        )}
      </Modal>

      <Modal open={!!rec} onClose={() => setRec(null)} title={rec?.id ? '✏️ Editar conta recorrente' : '🔁 Nova conta recorrente'} maxWidthClassName="max-w-3xl"
        footer={<div className="flex justify-end gap-2"><button onClick={() => setRec(null)} className={`${btn} bg-surface border border-line`}>Cancelar</button><button disabled={ocupado} onClick={salvarRec} className={`${btn} bg-navy text-white`}>Salvar</button></div>}>
        {rec && (
          <div className="grid md:grid-cols-2 gap-3">
            {!rec.id && <label className="text-xs font-semibold md:col-span-2">Empresa<select value={rec.empresa_id} onChange={e => setRec({ ...rec, empresa_id: Number(e.target.value) })} className={inp}>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></label>}
            <label className="text-xs font-semibold md:col-span-2">Descrição<input value={rec.descricao} onChange={e => setRec({ ...rec, descricao: e.target.value })} placeholder="ex.: Aluguel galpão, Energia (Enel), Internet" className={inp} /></label>
            {campoFornecedor(rec, setRec)}
            <label className="text-xs font-semibold md:col-span-2">Classificação (plano de contas)<select value={rec.subcentro_id} onChange={e => setRec({ ...rec, subcentro_id: e.target.value })} className={inp}><option value="">— escolha —</option>{(info?.subcentros || []).map((s: any) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
            <label className="text-xs font-semibold">Valor (R$)<input placeholder="0,00" inputMode="numeric" value={rec.valor} onChange={e => setRec({ ...rec, valor: mascaraMoedaBR(e.target.value) })} className={`${inp} text-right tabular-nums`} /></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-semibold">Dia do vencimento<input type="number" min={1} max={31} value={rec.dia_vencimento} onChange={e => setRec({ ...rec, dia_vencimento: e.target.value })} className={inp} /></label>
              <label className="text-xs font-semibold">Periodicidade<select value={rec.periodicidade} onChange={e => setRec({ ...rec, periodicidade: e.target.value })} className={inp}>{Object.entries(PERIODOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </div>
            <label className="text-xs font-semibold">Início<input type="date" value={rec.inicio} onChange={e => setRec({ ...rec, inicio: e.target.value })} className={inp} /></label>
            <label className="text-xs font-semibold">Fim (opcional)<input type="date" value={rec.fim} onChange={e => setRec({ ...rec, fim: e.target.value })} className={inp} /></label>
            <label className="text-xs font-semibold">Forma de pagamento<select value={rec.forma_pagamento} onChange={e => setRec({ ...rec, forma_pagamento: e.target.value })} className={inp}><option value="">—</option>{FORMAS.map(f => <option key={f} value={f}>{f}</option>)}</select></label>
            <label className="text-xs font-semibold">Conta prevista<select value={rec.conta_id} onChange={e => setRec({ ...rec, conta_id: e.target.value })} className={inp}><option value="">—</option>{contasDaEmpresa(Number(rec.empresa_id)).map((c: any) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
            <label className="flex items-center gap-2 text-xs font-semibold md:col-span-2"><input type="checkbox" checked={rec.ativa} onChange={e => setRec({ ...rec, ativa: e.target.checked })} /> Ativa (desmarque para parar de gerar)</label>
          </div>
        )}
      </Modal>
    </div>
  );
}
