"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { buscarRelatorioFinanceiroAction } from '../actions';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import RelatorioLote from './RelatorioLote';
import CustoFolha from './CustoFolha';
import { formatarMoeda } from '../../../lib/formatadores';
import { AcessoNegado, CabecalhoPagina, tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

// ============================================================================
// FORMATADORES
// ============================================================================
const BRL = formatarMoeda;
const fmtMesBR = (m: string) => { const [a, mm] = (m || '').split('-'); return mm ? `${mm}/${a}` : '—'; };
const fmtDataBR = (d: string) => { if (!d) return '—'; const [a, m, dd] = d.split('-'); return `${dd}/${m}/${a}`; };
const fmtDataHora = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Paleta categórica validada (dataviz skill — ordem fixa, nunca ciclada por
// aleatoriedade). Cada ranking (natureza, responsáveis, instituições) usa
// esta mesma ordem para as posições 1ª..5ª; "OUTROS" sempre em cinza neutro.
const CORES_CATEGORICAS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4'];
const COR_NEUTRA = '#94a3b8';
const corRanking = (idx: number, label: string) => (label === 'OUTROS' ? COR_NEUTRA : (CORES_CATEGORICAS[idx] || COR_NEUTRA));

// Status semânticos — mesma paleta de chip já usada no resto do app.
const COR_PAGO = '#16A34A';     // emerald-600
const COR_PENDENTE = '#D97706'; // amber-600
const COR_VENCIDA = '#DC2626';  // red-600

interface ItemRanking { label: string; valor: number; qtd: number; }
interface RelatorioInfo {
  mesReferencia: string;
  ops: {
    qtd: number; valor: number;
    pendenteQtd: number; pendenteValor: number; pagoQtd: number; pagoValor: number;
    natureza: ItemRanking[];
    topResponsaveis: ItemRanking[];
    vencidas: { qtd: number; valor: number; lista: { id: string; os_numero: string; favorecido: string; valor: number; vencimento: string; dias: number; responsavel: string }[] };
    trend: { mes: string; pago: number; pendente: number }[];
  };
  lotes: {
    qtd: number; valor: number;
    statusBreakdown: { status: string; valor: number; qtd: number }[];
    trend: { mes: string; valor: number }[];
    recentes: { id: number; nome: string; mes: string; valor: number; qtd: number; status: string; criadoEm: string }[];
  };
  consignado: {
    qtdAtivos: number; valorMensalTotal: number;
    funcionariosComConsignado: number; funcionariosAtivos: number;
    topInstituicoes: ItemRanking[];
    atualizadoEm: string | null;
  };
}

// ============================================================================
// PEÇAS DE VISUALIZAÇÃO — construídas em HTML/CSS puro (sem lib de gráfico),
// seguindo as specs da skill dataviz: marca fina, ponta arredondada, gap de
// 2px entre segmentos, rótulo direto no valor, legenda sempre que houver
// mais de uma série.
// ============================================================================
function Kpi({ label, value, sub, corValor }: { label: string; value: string; sub?: string; corValor?: string }) {
  return (
    <div className="bg-surface rounded-xl shadow-sm border border-line p-4">
      <p className="text-[12px] font-medium text-subtle mb-1.5">{label}</p>
      <p className="text-2xl font-semibold tabular-nums" style={{ color: corValor || '#0C1D4D' }}>{value}</p>
      {sub && <p className="text-[11px] font-semibold text-subtle mt-1">{sub}</p>}
    </div>
  );
}

function CardVazio({ texto }: { texto: string }) {
  return <div className="text-center text-subtle font-semibold text-xs py-10">{texto}</div>;
}

// Barra horizontal única, ranking (natureza / responsáveis / instituições).
function BarraRanking({ itens, formatarValor }: { itens: ItemRanking[]; formatarValor: (v: number) => string }) {
  if (itens.length === 0) return <CardVazio texto="Sem dados no período" />;
  const max = Math.max(...itens.map(i => i.valor), 1);
  return (
    <div className="space-y-3">
      {itens.map((it, idx) => (
        <div key={it.label} title={`${it.label}: ${formatarValor(it.valor)} (${it.qtd})`}>
          <div className="flex justify-between items-baseline mb-1">
            <span className="text-[11px] font-semibold text-title truncate pr-2">{it.label}</span>
            <span className="text-[11px] font-semibold text-muted tabular-nums shrink-0">{formatarValor(it.valor)}</span>
          </div>
          <div className="h-2.5 rounded-full bg-surface-muted overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${Math.max(2, (it.valor / max) * 100)}%`, backgroundColor: corRanking(idx, it.label) }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

// Barra empilhada única (proporção pago x pendente) + legenda.
function BarraProporcao({ pago, pendente }: { pago: number; pendente: number }) {
  const total = pago + pendente;
  if (total <= 0) return <CardVazio texto="Sem dados no período" />;
  const pctPago = (pago / total) * 100;
  const pctPendente = 100 - pctPago;
  return (
    <div>
      <div className="h-7 rounded-full bg-surface-muted overflow-hidden flex gap-[2px] p-0">
        {pago > 0 && <div className="h-full rounded-full" style={{ width: `${pctPago}%`, backgroundColor: COR_PAGO }} title={`Pago: ${BRL(pago)}`} />}
        {pendente > 0 && <div className="h-full rounded-full" style={{ width: `${pctPendente}%`, backgroundColor: COR_PENDENTE }} title={`Pendente: ${BRL(pendente)}`} />}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 mt-3 text-[11px] font-semibold">
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: COR_PAGO }} />Pago — {BRL(pago)} <span className="text-subtle">({pctPago.toFixed(0)}%)</span></span>
        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: COR_PENDENTE }} />Pendente — {BRL(pendente)} <span className="text-subtle">({pctPendente.toFixed(0)}%)</span></span>
      </div>
    </div>
  );
}

// Colunas verticais — tendência mensal. `serieExtra` (opcional) empilha uma
// segunda cor sobre a primeira (ex.: pago + pendente); sem ela é uma coluna só.
function GraficoMensal({
  dados, mesAtual, corPrincipal, corExtra, campoPrincipal, campoExtra
}: {
  dados: Record<string, any>[];
  mesAtual: string;
  corPrincipal: string;
  corExtra?: string;
  campoPrincipal: string;
  campoExtra?: string;
}) {
  const totais = dados.map(d => Number(d[campoPrincipal] || 0) + (campoExtra ? Number(d[campoExtra] || 0) : 0));
  const max = Math.max(...totais, 1);
  const semDados = totais.every(t => t === 0);
  if (semDados) return <CardVazio texto="Sem histórico nos últimos 6 meses" />;

  return (
    <div>
      <div className="flex items-end justify-between gap-2 h-36 px-1">
        {dados.map((d) => {
          const principal = Number(d[campoPrincipal] || 0);
          const extra = campoExtra ? Number(d[campoExtra] || 0) : 0;
          const total = principal + extra;
          const alturaTotal = Math.max(total > 0 ? 4 : 0, (total / max) * 100);
          const alturaPrincipal = total > 0 ? (principal / total) * 100 : 0;
          const ehMesAtual = d.mes === mesAtual;
          return (
            <div key={d.mes} className="flex flex-col items-center justify-end flex-1 h-full gap-1.5" title={`${fmtMesBR(d.mes)}: ${BRL(total)}`}>
              <div className="w-full max-w-[28px] flex flex-col justify-end rounded-t-[4px] overflow-hidden gap-[2px]" style={{ height: `${alturaTotal}%` }}>
                {extra > 0 && <div style={{ height: `${100 - alturaPrincipal}%`, backgroundColor: corExtra }} />}
                {principal > 0 && <div style={{ height: `${alturaPrincipal}%`, backgroundColor: corPrincipal }} className={extra > 0 ? '' : 'rounded-t-[4px]'} />}
              </div>
              <span className={`text-[11px] font-semibold ${ehMesAtual ? 'text-title' : 'text-subtle'}`}>{fmtMesBR(d.mes).slice(0, 2)}/{fmtMesBR(d.mes).slice(3)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function RelatoriosFinanceiroPage() {
  const router = useRouter();
  const { authLoading, acessoNegado, erro: erroAcesso, tentarNovamente, accessToken, permissaoBruta } = usePageAccess();

  const [mesReferencia, setMesReferencia] = useState(() => {
    const h = new Date();
    return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
  });
  const [dados, setDados] = useState<RelatorioInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  // Aba: visão geral do mês ou relatório de um lote específico
  const [aba, setAba] = useState<'GERAL' | 'LOTE' | 'CUSTO'>('GERAL');
  const [loteRelatorio, setLoteRelatorio] = useState<number | null>(null);
  const abrirLote = (id: number) => { setLoteRelatorio(id); setAba('LOTE'); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  // Empresa (Rentech × AlfaLight) escolhida pra filtrar o relatório — só quem
  // é literalmente "Administrador" (ehAdministradorGlobal) vê todas; os
  // demais ficam restritos ao vínculo em perfis_usuarios_empresas, igual ao
  // resto do sistema. Revalidado no servidor em buscarRelatorioFinanceiroAction.
  const [empresaSelecionada, setEmpresaSelecionada] = useState<number | null>(null);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  const carregar = async () => {
    setLoading(true);
    setErro(null);
    const res = await buscarRelatorioFinanceiroAction({ mesReferencia, empresaId: empresaSelecionada }, accessToken);
    if (res.ok) setDados(res.info);
    else setErro(res.erro || 'Não foi possível carregar o relatório.');
    setLoading(false);
  };

  useEffect(() => {
    if (!authLoading && !acessoNegado) carregar();
  }, [mesReferencia, authLoading, acessoNegado, empresaSelecionada]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  // Se só existe uma empresa visível, trava a escolha nela.
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) {
      setEmpresaSelecionada(empresasCatalogoVisivel[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresasCatalogo, empresasPermitidas]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <p className="text-muted font-semibold text-sm">Validando acesso...</p>
      </div>
    );
  }

  if (erroAcesso) return <HubErro mensagem={erroAcesso} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar os Relatórios do Financeiro." voltarPara="/admin" />;

  const ehMesAtual = mesReferencia === `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const mudarMes = (delta: number) => {
    const [a, m] = mesReferencia.split('-').map(Number);
    const d = new Date(a, m - 1 + delta, 1);
    setMesReferencia(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Relatórios e Dashboard" descricao="OPs, Lotes de Pagamento e Consignado consolidados para decisão e auditoria." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 pb-12 max-w-[1400px] mx-auto w-full">
        {/* Abas */}
        <div className="bg-surface p-1.5 rounded-lg shadow-sm border border-line mb-4 inline-flex gap-1">
          {([['GERAL', '📊 Visão geral do mês'], ['LOTE', '🧾 Relatório de Lote'], ['CUSTO', '💼 Custo da Folha']] as const).map(([valor, rotulo]) => (
            <button key={valor} onClick={() => setAba(valor)}
              className={`px-4 py-2 text-[11px] font-semibold rounded-lg transition-colors ${aba === valor ? 'bg-navy text-white' : 'text-muted hover:text-title'}`}>
              {comIcones(rotulo)}
            </button>
          ))}
        </div>

        {/* Seletor de empresa (as duas abas) e de mês (só a visão geral) */}
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line mb-6 flex flex-wrap items-center gap-3">
          <label className="text-[12px] font-medium text-muted">Empresa</label>
          <select
            value={empresaSelecionada ?? ''}
            onChange={(e) => setEmpresaSelecionada(e.target.value ? Number(e.target.value) : null)}
            disabled={empresasCatalogoVisivel.length <= 1}
            className="text-sm disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          >
            {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
            {empresasCatalogoVisivel.map((e) => (
              <option key={e.id} value={e.id}>{e.nome}</option>
            ))}
          </select>
          {aba === 'GERAL' && (<>
          <label className="text-[12px] font-medium text-muted">Competência</label>
          <button onClick={() => mudarMes(-1)} className="w-8 h-8 flex items-center justify-center rounded-lg border border-line-strong text-muted hover:bg-surface-alt font-semibold">‹</button>
          <input type="month" value={mesReferencia} onChange={e => setMesReferencia(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
          <button onClick={() => mudarMes(1)} className="w-8 h-8 flex items-center justify-center rounded-lg border border-line-strong text-muted hover:bg-surface-alt font-semibold">›</button>
          {!ehMesAtual && (
            <button onClick={() => setMesReferencia(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`)} className="text-[12px] font-medium text-accent hover:underline">Voltar para o mês atual</button>
          )}
          <span className="text-[11px] font-semibold text-subtle ml-auto">
            OPs: mês de criação, sem as reprovadas · Lotes: mês de competência, sem os desativados · Consignado: situação atual (não é filtrado por mês)
          </span>
          </>)}
        </div>

        {aba === 'CUSTO' ? (
          <CustoFolha accessToken={accessToken} empresaId={empresaSelecionada}
            nomeEmpresa={empresaSelecionada ? (empresasCatalogo.find(e => e.id === empresaSelecionada)?.nome || '') : 'Todas as empresas'} />
        ) : aba === 'LOTE' ? (
          <RelatorioLote accessToken={accessToken} empresaId={empresaSelecionada} loteInicial={loteRelatorio} />
        ) : loading ? (
          <div className="bg-surface rounded-xl shadow-sm border border-line p-16 text-center text-subtle font-semibold">Carregando relatório...</div>
        ) : erro ? (
          <div className="bg-red-50 border border-red-200 rounded-xl p-8 text-center text-red-600 font-semibold">{erro}</div>
        ) : dados && (
          <>
            {/* KPIs */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
              <Kpi label="OPs no mês" value={String(dados.ops.qtd)} sub={BRL(dados.ops.valor)} />
              <Kpi label="OPs pagas" value={String(dados.ops.pagoQtd)} sub={BRL(dados.ops.pagoValor)} corValor="#16A34A" />
              <Kpi label="OPs pendentes" value={String(dados.ops.pendenteQtd)} sub={BRL(dados.ops.pendenteValor)} corValor="#D97706" />
              <Kpi label="OPs vencidas" value={String(dados.ops.vencidas.qtd)} sub={BRL(dados.ops.vencidas.valor)} corValor={dados.ops.vencidas.qtd > 0 ? COR_VENCIDA : undefined} />
              <Kpi label="Lotes no mês" value={String(dados.lotes.qtd)} sub={BRL(dados.lotes.valor)} />
              <Kpi label="Consignado ativo" value={String(dados.consignado.qtdAtivos)} sub={`${BRL(dados.consignado.valorMensalTotal)}/mês`} />
            </div>

            {/* Alerta de OPs vencidas — auditoria rápida */}
            {dados.ops.vencidas.qtd > 0 && (
              <div className="bg-surface rounded-xl shadow-sm border border-red-200 overflow-hidden mb-6">
                <div className="px-5 py-3.5 bg-red-50 border-b border-red-200 flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-xs font-semibold text-red-700"><Icone emoji="⚠" /> Ordens de Pagamento vencidas e não pagas</h3>
                  <span className="text-[11px] font-semibold text-red-600">{dados.ops.vencidas.qtd} OP(s) · {BRL(dados.ops.vencidas.valor)}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className={tab.tabela}>
                    <thead>
                      <tr className={tab.cabecalho}>
                        <th className={`${tab.th} text-left`}>OS</th>
                        <th className={`${tab.th} text-left`}>Favorecido</th>
                        <th className={`${tab.th} text-left`}>Responsável</th>
                        <th className={`${tab.th} text-center`}>Venceu em</th>
                        <th className={`${tab.th} text-center`}>Dias em atraso</th>
                        <th className={`${tab.th} text-right`}>Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dados.ops.vencidas.lista.map((op, idx) => (
                        <tr key={op.id} className={`${idx % 2 === 1 ? 'bg-surface-alt' : 'bg-surface'} border-b border-line`}>
                          <td className="px-3 py-2.5 font-semibold text-title">{op.os_numero}</td>
                          <td className="px-3 py-2.5">{op.favorecido}</td>
                          <td className="px-3 py-2.5 text-muted">{op.responsavel}</td>
                          <td className="px-3 py-2.5 text-center">{fmtDataBR(op.vencimento)}</td>
                          <td className="px-3 py-2.5 text-center">
                            <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-100 text-red-700">{op.dias}d</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{BRL(op.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {dados.ops.vencidas.qtd > dados.ops.vencidas.lista.length && (
                  <p className="text-[11px] text-subtle font-semibold text-center py-2 border-t border-line">
                    Mostrando as {dados.ops.vencidas.lista.length} mais antigas de {dados.ops.vencidas.qtd} vencidas.
                  </p>
                )}
              </div>
            )}

            {/* OPs: status x natureza */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
              <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
                <h3 className="text-xs font-semibold text-title mb-4">OPs por status — {fmtMesBR(mesReferencia)}</h3>
                <BarraProporcao pago={dados.ops.pagoValor} pendente={dados.ops.pendenteValor} />
              </div>
              <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
                <h3 className="text-xs font-semibold text-title mb-4">OPs por natureza de pagamento — {fmtMesBR(mesReferencia)}</h3>
                <BarraRanking itens={dados.ops.natureza} formatarValor={BRL} />
              </div>
            </div>

            {/* Tendência 6 meses */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
              <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
                <h3 className="text-xs font-semibold text-title mb-1">Ordens de Pagamento — últimos 6 meses</h3>
                <p className="text-[11px] text-subtle font-semibold mb-4">Valor total por mês de criação</p>
                <GraficoMensal dados={dados.ops.trend} mesAtual={mesReferencia} corPrincipal={COR_PAGO} corExtra={COR_PENDENTE} campoPrincipal="pago" campoExtra="pendente" />
                <div className="flex gap-4 mt-3 text-[11px] font-semibold text-muted">
                  <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: COR_PAGO }} />Pago</span>
                  <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: COR_PENDENTE }} />Pendente</span>
                </div>
              </div>
              <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
                <h3 className="text-xs font-semibold text-title mb-1">Lotes de Pagamento — últimos 6 meses</h3>
                <p className="text-[11px] text-subtle font-semibold mb-4">Valor total por mês de competência</p>
                <GraficoMensal dados={dados.lotes.trend} mesAtual={mesReferencia} corPrincipal="#2a78d6" campoPrincipal="valor" />
              </div>
            </div>

            {/* Responsáveis x Consignado */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
              <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
                <h3 className="text-xs font-semibold text-title mb-4">Top responsáveis por valor solicitado — {fmtMesBR(mesReferencia)}</h3>
                <BarraRanking itens={dados.ops.topResponsaveis} formatarValor={BRL} />
              </div>

              <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-xs font-semibold text-title">Crédito Consignado — situação atual</h3>
                  {dados.consignado.atualizadoEm && (
                    <span className="text-[11px] font-semibold text-subtle">atualizado {fmtDataHora(dados.consignado.atualizadoEm)}</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 mb-4">
                  <div className="bg-surface-alt rounded-lg p-3 text-center">
                    <p className="text-[12px] font-medium text-subtle mb-1">Colaboradores com consignação</p>
                    <p className="text-xl font-semibold text-title tabular-nums">{dados.consignado.funcionariosComConsignado}<span className="text-sm text-subtle">/{dados.consignado.funcionariosAtivos}</span></p>
                  </div>
                  <div className="bg-surface-alt rounded-lg p-3 text-center">
                    <p className="text-[12px] font-medium text-subtle mb-1">Desconto mensal total</p>
                    <p className="text-xl font-semibold text-title tabular-nums">{BRL(dados.consignado.valorMensalTotal)}</p>
                  </div>
                </div>
                <p className="text-[12px] font-medium text-subtle mb-2">Por instituição concessora</p>
                <BarraRanking itens={dados.consignado.topInstituicoes} formatarValor={BRL} />
              </div>
            </div>

            {/* Lotes recentes */}
            <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
              <div className="px-5 py-3.5 border-b border-line flex items-center justify-between">
                <h3 className="text-xs font-semibold text-title">Lotes de pagamento recentes</h3>
                <button onClick={() => router.push('/admin/financeiro/rh')} className="text-[12px] font-medium text-accent hover:underline">Ver todos ➔</button>
              </div>
              {dados.lotes.recentes.length === 0 ? (
                <CardVazio texto="Nenhum lote gerado ainda." />
              ) : (
                <div className="overflow-x-auto">
                  <table className={tab.tabela}>
                    <thead>
                      <tr className={tab.cabecalho}>
                        <th className={`${tab.th} text-left`}>Lote</th>
                        <th className={`${tab.th} text-left`}>Competência</th>
                        <th className={`${tab.th} text-center`}>Pagtos</th>
                        <th className={`${tab.th} text-center`}>Status</th>
                        <th className={`${tab.th} text-right`}>Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dados.lotes.recentes.map((l, idx) => (
                        <tr key={idx} onClick={() => abrirLote(l.id)} title="Abrir o relatório deste lote"
                          className={`${idx % 2 === 1 ? 'bg-surface-alt' : 'bg-surface'} border-b border-line cursor-pointer hover:bg-blue-50`}>
                          <td className="px-3 py-2.5 font-semibold text-title">{l.nome}</td>
                          <td className="px-3 py-2.5 font-semibold">{fmtMesBR(l.mes)}</td>
                          <td className="px-3 py-2.5 text-center font-semibold">{l.qtd}</td>
                          <td className="px-3 py-2.5 text-center">
                            <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-100 text-blue-700">{l.status}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{BRL(l.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
