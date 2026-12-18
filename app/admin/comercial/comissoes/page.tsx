"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { formatarMoeda, formatarDataBR } from '../../../lib/formatadores';
import {
  painelComissoesAction, fecharMesComissoesAction, reabrirFechamentoAction, marcarComissaoPagaAction,
  salvarTaxaVendedorAction, salvarInicioComissoesAction,
  demonstrativoBvAction, enviarAssinaturaBvAction, atualizarAssinaturaBvAction, cancelarAssinaturaBvAction, baixarBvAssinadoAction,
} from './actions';
import { Abas, AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const ASSIN: Record<string, { rotulo: string; cor: string }> = {
  ENVIADO: { rotulo: 'aguardando assinatura', cor: 'bg-amber-50 text-amber-700 ring-amber-200' },
  VISUALIZADO: { rotulo: 'visualizado pelo vendedor', cor: 'bg-amber-50 text-amber-700 ring-amber-200' },
  ASSINADO: { rotulo: 'demonstrativo assinado', cor: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  REJEITADO: { rotulo: 'assinatura recusada', cor: 'bg-red-50 text-red-700 ring-red-200' },
  CANCELADO: { rotulo: 'envio cancelado', cor: 'bg-surface-alt text-muted ring-line' },
};

// Comissões de Vendas (2026-11-17): % por vendedor sobre o valor líquido
// (locação e serviços; frete fora), liberada conforme o cliente paga.

const ROTA = '/admin/comercial/comissoes';
const mesAtual = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7);
const somarMes = (m: string, d: number) => { const [a, mm] = m.split('-').map(Number); const x = new Date(Date.UTC(a, mm - 1 + d, 1)); return x.toISOString().slice(0, 7); };
const nomeMes = (m: string) => { const [a, mm] = m.split('-').map(Number); return new Date(Date.UTC(a, mm - 1, 15)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const pct = (v: number) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

const lerNum = (v: unknown) => { const x = Number(String(v ?? '').trim().replace(',', '.')); return Number.isFinite(x) ? x : NaN; };

function EditorRegra({ t, salvando, onSalvar, onMudar }: { t: any; salvando: boolean; onSalvar: () => void; onMudar: (p: any) => void }) {
  const inp = 'w-20 border border-line-strong rounded px-2 py-1 text-right text-xs';
  const fd: any[] = t.faixas_desconto || [];
  const fp: any[] = t.faixas_prazo || [];
  const setFd = (lista: any[]) => onMudar({ faixas_desconto: lista });
  const setFp = (lista: any[]) => onMudar({ faixas_prazo: lista });
  return (
    <div className={`border rounded-lg p-4 ${t.ativo ? 'border-line' : 'border-dashed border-line-strong opacity-70'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold text-title text-sm">{t.vendedor}</p>
          {t.atualizado_por && <p className="text-[11px] text-subtle">alterado por {t.atualizado_por}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1 font-semibold text-muted">% cheia locação <input value={t.pct_locacao} inputMode="decimal" onChange={e => onMudar({ pct_locacao: e.target.value })} className={inp} /></label>
          <label className="flex items-center gap-1 font-semibold text-muted">% serviços <input value={t.pct_servicos} inputMode="decimal" onChange={e => onMudar({ pct_servicos: e.target.value })} className={inp} /></label>
          <label className="flex items-center gap-1 font-semibold text-muted"><input type="checkbox" checked={t.ativo} onChange={e => onMudar({ ativo: e.target.checked })} className="w-4 h-4" /> comissiona</label>
          <button onClick={onSalvar} disabled={salvando} className={botaoCls('primario', 'sm')}>Salvar</button>
        </div>
      </div>
      <div className="grid md:grid-cols-2 gap-4 mt-3">
        <div className="bg-surface-alt rounded-lg p-3">
          <p className="text-[12px] font-medium text-muted mb-2">Faixas de desconto sobre a tabela</p>
          <p className="text-[11px] text-muted mb-1">Sem desconto → <strong>{t.pct_locacao || 0}%</strong> (cheia)</p>
          {fd.map((f, k) => (
            <div key={k} className="flex items-center gap-1 text-[11px] text-muted mb-1">
              desconto até <input value={f.ate_pct} inputMode="decimal" onChange={e => setFd(fd.map((x, j) => j === k ? { ...x, ate_pct: e.target.value } : x))} className={inp} />%
              → comissão <input value={f.pct} inputMode="decimal" onChange={e => setFd(fd.map((x, j) => j === k ? { ...x, pct: e.target.value } : x))} className={inp} />%
              <button onClick={() => setFd(fd.filter((_, j) => j !== k))} className="text-subtle hover:text-red-500 text-base px-1">×</button>
            </div>
          ))}
          <button onClick={() => setFd([...fd, { ate_pct: '', pct: '' }])} className="text-[11px] font-semibold text-accent mt-1">+ faixa</button>
          {!fd.length && <p className="text-[11px] text-amber-600 mt-1">Sem faixas: desconto não muda a comissão.</p>}
        </div>
        <div className="bg-surface-alt rounded-lg p-3">
          <p className="text-[12px] font-medium text-muted mb-2">Faixas de prazo (dias do evento não cobrados)</p>
          <p className="text-[11px] text-muted mb-1">Todos os dias cobrados → sem redução</p>
          {fp.map((f, k) => (
            <div key={k} className="flex items-center gap-1 text-[11px] text-muted mb-1">
              até <input value={f.ate_dias} inputMode="numeric" onChange={e => setFp(fp.map((x, j) => j === k ? { ...x, ate_dias: e.target.value } : x))} className={inp} /> dia(s) a menos
              → −<input value={f.reducao} inputMode="decimal" onChange={e => setFp(fp.map((x, j) => j === k ? { ...x, reducao: e.target.value } : x))} className={inp} /> ponto(s)
              <button onClick={() => setFp(fp.filter((_, j) => j !== k))} className="text-subtle hover:text-red-500 text-base px-1">×</button>
            </div>
          ))}
          <button onClick={() => setFp([...fp, { ate_dias: '', reducao: '' }])} className="text-[11px] font-semibold text-accent mt-1">+ faixa</button>
          {!fp.length && <p className="text-[11px] text-amber-600 mt-1">Sem faixas: cobrar menos dias não muda a comissão.</p>}
        </div>
      </div>
    </div>
  );
}

/** "N ficha(s) com sublocação" no cabeçalho do vendedor (comissão sobre cobrado − custo). */
function SeloSublocacao({ linhas }: { linhas: any[] }) {
  const fichas = new Set((linhas || []).filter(l => Number(l.valor_sublocacao) > 0).map(l => l.ficha_chave));
  if (!fichas.size) return null;
  return <span className="ml-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-violet-100 text-violet-700 normal-case" title="Comissão sobre o valor cobrado menos o custo da sublocação"><Icone emoji="🤝" /> {fichas.size} ficha(s) com sublocação</span>;
}

function TabelaLinhas({ linhas }: { linhas: any[] }) {
  return (
    <div className="overflow-x-auto mt-3">
      <table className={tab.tabela}>
        <thead>
          <tr className={tab.cabecalho}>
            <th className={tab.th}>Recebido</th><th className={tab.th}>Ficha</th><th className={tab.th}>Cliente</th><th className={tab.th}>Origem</th>
            <th className={`${tab.th} text-right`}>Valor recebido</th><th className={tab.th}>Regra (locação)</th><th className={`${tab.th} text-right`}>% efetiva</th><th className={`${tab.th} text-right`}>Comissão</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={`${l.fonte}-${l.titulo_ref}-${l.ficha_chave}-${i}`} className="border-b border-surface-muted">
              <td className="p-1.5 whitespace-nowrap">{formatarDataBR(l.recebido_em)}</td>
              <td className="p-1.5 whitespace-nowrap font-semibold text-title">
                {l.ficha_id ? <Link href={`/admin/locacoes/reservas/${l.ficha_id}`} className="hover:underline">{l.ficha_numero}</Link> : l.ficha_numero}
                {l.rateio && <span className="ml-1 text-[11px] font-semibold px-1 py-0.5 rounded bg-surface-muted text-muted" title="Título com mais de uma ficha: rateado pelo valor das fichas">rateio</span>}
                {Number(l.valor_sublocacao) > 0 && <span className="ml-1 text-[11px] font-semibold px-1 py-0.5 rounded bg-violet-100 text-violet-700 whitespace-nowrap" title={`Consta sublocação na ficha (${l.sublocacoes || ''}): comissão sobre o valor cobrado menos o custo de ${formatarMoeda(Number(l.valor_sublocacao))}`}><Icone emoji="🤝" /> sublocação</span>}
              </td>
              <td className="p-1.5 min-w-[160px]">{l.cliente}</td>
              <td className="p-1.5"><span className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${l.fonte === 'P2S' ? 'bg-orange-50 text-orange-700 ring-orange-200' : 'bg-blue-50 text-blue-700'}`}>{l.fonte === 'P2S' ? 'P2S' : 'sistema'}</span></td>
              <td className="p-1.5 text-right whitespace-nowrap">{formatarMoeda(Number(l.valor_recebido))}</td>
              <td className="p-1.5 text-[11px] text-muted min-w-[180px]">{l.pct_locacao_aplicada !== null && l.pct_locacao_aplicada !== undefined ? <><strong className="text-title">{pct(Number(l.pct_locacao_aplicada))}</strong> · {l.regra_motivo}</> : '—'}</td>
              <td className="p-1.5 text-right whitespace-nowrap">{pct(Number(l.pct_efetivo))}</td>
              <td className="p-1.5 text-right whitespace-nowrap font-semibold text-title">{formatarMoeda(Number(l.valor_comissao))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ComissoesPage() {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess({ rota: ROTA });

  const [mes, setMes] = useState(mesAtual());
  const [painel, setPainel] = useState<any>(null);
  const [carregando, setCarregando] = useState(true);
  const [erroPainel, setErroPainel] = useState('');
  const [aberto, setAberto] = useState<string | null>(null);
  const [aba, setAba] = useState<'mes' | 'taxas'>('mes');
  const [taxas, setTaxas] = useState<any[]>([]);
  const [inicio, setInicio] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [recarregar, setRecarregar] = useState(0);
  const [modoTeste, setModoTeste] = useState(false);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    (async () => {
      setCarregando(true); setErroPainel('');
      const r = await painelComissoesAction(mes, accessToken);
      setCarregando(false);
      if (!r.ok) { setErroPainel(r.erro || 'Erro ao carregar.'); setPainel(null); return; }
      setPainel(r.info); setTaxas(r.info.taxas); setInicio(r.info.inicio);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, mes, recarregar]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Comissões de Vendas." voltarPara="/admin/comercial" />;

  const gestao = !!painel?.gestao;
  const emAberto: any[] = painel?.emAberto || [];
  const fechamentos: any[] = painel?.fechamentos || [];
  const totalAberto = emAberto.reduce((s, g) => s + g.comissao, 0);
  const totalFechado = fechamentos.reduce((s, f) => s + Number(f.valor_comissao), 0);
  const fechaveis = emAberto.filter(g => !g.jaFechadoNoMes);
  const mesFuturo = mes > mesAtual();

  const fechar = async () => {
    const corrente = mes === mesAtual();
    if (!(await confirmar({
      title: `Fechar ${nomeMes(mes)}`, confirmLabel: 'Fechar mês',
      message: `Grava a comissão de ${fechaveis.length} vendedor(es), total ${formatarMoeda(fechaveis.reduce((s, g) => s + g.comissao, 0))}. Depois de fechado o valor não muda (recebimento que entrar depois vai para o mês seguinte).${corrente ? ' Atenção: o mês ainda não terminou.' : ''}`,
    }))) return;
    setSalvando(true);
    const r = await fecharMesComissoesAction(mes, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao fechar.', 'error');
    toast(`Mês fechado: ${r.info.vendedores} vendedor(es), ${formatarMoeda(r.info.total)}.`, 'success');
    setRecarregar(x => x + 1);
  };

  const acaoFechamento = async (f: any, tipo: 'reabrir' | 'pagar') => {
    if (tipo === 'reabrir' && !(await confirmar({ title: 'Reabrir fechamento', danger: true, confirmLabel: 'Reabrir', message: `Desfaz o fechamento de ${f.vendedor} (${formatarMoeda(Number(f.valor_comissao))}). Os recebimentos voltam a ficar em aberto e são recalculados.` }))) return;
    if (tipo === 'pagar' && !(await confirmar({ title: 'Marcar como paga', confirmLabel: 'Marcar paga', message: `Confirma que a comissão de ${f.vendedor} (${formatarMoeda(Number(f.valor_comissao))}) foi paga?` }))) return;
    setSalvando(true);
    const r = tipo === 'reabrir' ? await reabrirFechamentoAction(f.id, accessToken) : await marcarComissaoPagaAction(f.id, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast(tipo === 'reabrir' ? 'Fechamento reaberto.' : 'Comissão marcada como paga.', 'success');
    setRecarregar(x => x + 1);
  };

  // ---------- fechamento do BV: demonstrativo → assinatura → OP ----------
  const baixarDemonstrativo = async (f: any) => {
    setSalvando(true);
    const r = await demonstrativoBvAction(f.id, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao gerar o demonstrativo.', 'error');
    const bytes = Uint8Array.from(atob(r.info.base64), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const enviarAssinatura = async (f: any) => {
    if (!(await confirmar({
      title: modoTeste ? 'Enviar para assinatura (TESTE)' : 'Enviar para assinatura',
      confirmLabel: 'Enviar',
      message: modoTeste
        ? `Cria o demonstrativo de ${f.vendedor} (${formatarMoeda(Number(f.valor_comissao))}) na Autentique em modo TESTE (sandbox): nada é enviado ao vendedor — você recebe o link para abrir e assinar.`
        : `Envia o demonstrativo do BV de ${f.vendedor} (${formatarMoeda(Number(f.valor_comissao))}) para assinatura na Autentique. O link vai pelo WhatsApp (ou e-mail) da Ficha do RH, e só o CPF dele(a) assina. A OP só pode ser gerada depois da assinatura.`,
    }))) return;
    setSalvando(true);
    const r = await enviarAssinaturaBvAction(f.id, modoTeste, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao enviar.', 'error');
    toast(r.info.teste ? 'Demonstrativo de TESTE criado — use "Abrir link" para assinar.' : `Demonstrativo enviado por ${r.info.canal}.`, 'success');
    setRecarregar(x => x + 1);
  };

  const acaoAssinatura = async (f: any, tipo: 'atualizar' | 'cancelar' | 'baixar') => {
    if (tipo === 'cancelar' && !(await confirmar({ title: 'Cancelar envio', danger: true, confirmLabel: 'Cancelar envio', message: `O link de assinatura de ${f.vendedor} deixa de valer. Depois dá para enviar de novo.` }))) return;
    setSalvando(true);
    const r = tipo === 'atualizar' ? await atualizarAssinaturaBvAction(f.id, accessToken)
      : tipo === 'cancelar' ? await cancelarAssinaturaBvAction(f.id, accessToken)
        : await baixarBvAssinadoAction(f.id, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    if (tipo === 'baixar') { window.open(r.info.url, '_blank'); return; }
    toast(tipo === 'atualizar' ? `Situação: ${ASSIN[r.info.status]?.rotulo || r.info.status}.` : 'Envio cancelado.', 'success');
    setRecarregar(x => x + 1);
  };

  const salvarTaxa = async (t: any) => {
    setSalvando(true);
    const r = await salvarTaxaVendedorAction({
      vendedor_id: t.vendedor_id, pct_locacao: lerNum(t.pct_locacao), pct_servicos: lerNum(t.pct_servicos), ativo: t.ativo,
      faixas_desconto: (t.faixas_desconto || []).map((f: any) => ({ ate_pct: lerNum(f.ate_pct), pct: lerNum(f.pct) })),
      faixas_prazo: (t.faixas_prazo || []).map((f: any) => ({ ate_dias: lerNum(f.ate_dias), reducao: lerNum(f.reducao) })),
    }, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast(`% de ${t.vendedor} salva.`, 'success');
    setRecarregar(x => x + 1);
  };

  const card = 'bg-surface rounded-xl border border-line shadow-sm p-4 md:p-6';

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Comissões de Vendas" descricao="Comissão por vendedor sobre o que o cliente pagou (locação e serviços), fechamento mensal e % de cada vendedor." /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className={card}>
            <div className="flex flex-col lg:flex-row justify-between gap-4">
              <div>
                <p className="text-xs text-muted max-w-2xl">
                  % do vendedor sobre o valor líquido da ficha (locação e serviços; frete fora), liberada conforme o cliente paga.
                  Ficha com sublocação: sobre o valor cobrado menos o custo da sublocação (<Icone emoji="🤝" />). Fichas daqui: o BV só é liberado com o faturamento da OS quitado.
                  Recebimentos do P2S (título com o nº da ficha) e títulos das fichas daqui. Vendedor da ficha = quem recebe.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setMes(m => somarMes(m, -1))} className={botaoCls('secundario', 'md')}>‹</button>
                <input type="month" value={mes} onChange={e => e.target.value && setMes(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                <button onClick={() => setMes(m => somarMes(m, 1))} className={botaoCls('secundario', 'md')}>›</button>
              </div>
            </div>
            {gestao && (
              <div className="mt-4">
                <Abas abas={[{ id: 'mes', rotulo: 'Mês' }, { id: 'taxas', rotulo: '% dos vendedores' }]} ativa={aba} onChange={setAba} />
              </div>
            )}
          </div>

          {erroPainel && <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm">{erroPainel}</div>}
          {carregando && <p className="text-sm text-subtle text-center py-6">Calculando...</p>}

          {!carregando && painel && aba === 'mes' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className={card}><p className="text-[12px] font-medium text-muted">Em aberto até {nomeMes(mes)}</p><p className="text-2xl font-semibold text-title mt-1">{formatarMoeda(totalAberto)}</p><p className="text-[11px] text-subtle mt-1">{emAberto.reduce((s, g) => s + g.linhas.length, 0)} recebimento(s)</p></div>
                <div className={card}><p className="text-[12px] font-medium text-muted">Fechado em {nomeMes(mes)}</p><p className="text-2xl font-semibold text-emerald-700 mt-1">{formatarMoeda(totalFechado)}</p><p className="text-[11px] text-subtle mt-1">{fechamentos.filter(f => f.status === 'PAGO').length} de {fechamentos.length} pago(s)</p></div>
                <div className={card}><p className="text-[12px] font-medium text-muted">Comissões contam a partir de</p><p className="text-2xl font-semibold text-title mt-1">{formatarDataBR(painel.inicio)}</p><p className="text-[11px] text-subtle mt-1">recebimentos anteriores ficam fora</p></div>
              </div>

              {mes < String(painel.inicio).slice(0, 7) && <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-4 text-xs">Este mês é anterior ao início das comissões ({formatarDataBR(painel.inicio)}).</div>}

              <div className={card}>
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-2">
                  <h2 className="text-sm font-semibold text-title">Em aberto</h2>
                  {gestao && <button onClick={fechar} disabled={salvando || !fechaveis.length || mesFuturo} className={botaoCls('sucesso', 'sm')}><Icone emoji="🔒" /> Fechar {nomeMes(mes)}</button>}
                </div>
                <p className="text-[11px] text-subtle mb-3">Recebimentos até o fim do mês ainda não fechados (inclui sobras de meses anteriores). Muda se a ficha, o recebimento ou a % mudar — o fechamento congela.</p>
                {emAberto.length === 0 && <p className="text-sm text-subtle py-4 text-center">Nada em aberto.</p>}
                <div className="space-y-2">
                  {emAberto.map(g => {
                    const chave = `a${g.vendedor_id}`;
                    return (
                      <div key={chave} className="border border-line rounded-lg p-3">
                        <button onClick={() => setAberto(aberto === chave ? null : chave)} className="w-full flex flex-wrap justify-between items-center gap-2 text-left">
                          <span className="font-semibold text-title text-sm">{aberto === chave ? '▾' : '▸'} {g.vendedor}
                            {g.jaFechadoNoMes && <span className="ml-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-surface-muted text-muted normal-case">já fechado neste mês — entra no próximo</span>}
                            {g.deMesesAnteriores > 0 && <span className="ml-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-amber-100 text-amber-700 normal-case">{g.deMesesAnteriores} de mês anterior</span>}
                            <SeloSublocacao linhas={g.linhas} />
                          </span>
                          <span className="text-xs text-muted">{g.linhas.length} receb. · {formatarMoeda(g.recebido)} → <strong className="text-title text-sm">{formatarMoeda(g.comissao)}</strong></span>
                        </button>
                        {aberto === chave && <TabelaLinhas linhas={g.linhas} />}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className={card}>
                <div className="flex flex-col md:flex-row justify-between md:items-center gap-2 mb-3">
                  <h2 className="text-sm font-semibold text-title">Fechamentos de {nomeMes(mes)}</h2>
                  {gestao && fechamentos.length > 0 && (
                    <label className="flex items-center gap-2 text-[12px] font-medium text-muted" title="Assinatura em modo teste (sandbox da Autentique): nada é enviado ao vendedor, você recebe o link">
                      <input type="checkbox" checked={modoTeste} onChange={e => setModoTeste(e.target.checked)} className="w-4 h-4" /> Assinatura em modo teste
                    </label>
                  )}
                </div>
                <p className="text-[11px] text-subtle mb-3">Fluxo do BV: <Icone emoji="📄" /> conferir o demonstrativo → <Icone emoji="✍️" /> enviar para o vendedor assinar → <Icone emoji="💸" /> gerar a OP (RH — 3.20 BV), liberada só depois da assinatura. A OP paga marca o BV como pago.</p>
                {fechamentos.length === 0 && <p className="text-sm text-subtle py-4 text-center">Nenhum fechamento neste mês.</p>}
                <div className="space-y-2">
                  {fechamentos.map(f => {
                    const chave = `f${f.id}`;
                    return (
                      <div key={chave} className="border border-line rounded-lg p-3">
                        <div className="flex flex-wrap justify-between items-center gap-2">
                          <button onClick={() => setAberto(aberto === chave ? null : chave)} className="text-left font-semibold text-title text-sm">
                            {aberto === chave ? '▾' : '▸'} {f.vendedor}
                            <span className={`ml-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${f.status === 'PAGO' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-blue-50 text-blue-700 ring-blue-200'}`}>{f.status === 'PAGO' ? `pago${f.pago_em ? ` em ${new Date(f.pago_em).toLocaleDateString('pt-BR')}` : ''}` : 'fechado'}</span>
                            {f.assinatura_status && <span className={`ml-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset normal-case ${ASSIN[f.assinatura_status]?.cor || ''}`}><Icone emoji="✍️" /> {ASSIN[f.assinatura_status]?.rotulo || f.assinatura_status}{f.assinatura_sandbox ? ' (teste)' : ''}</span>}
                            {f.op && <span className="ml-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset normal-case bg-indigo-100 text-indigo-700"><Icone emoji="💸" /> OP #{f.op.numero_op} · {String(f.op.status).toLowerCase()}</span>}
                            <SeloSublocacao linhas={f.lancamentos} />
                          </button>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <span className="text-xs text-muted">{f.qtd_lancamentos} receb. · {formatarMoeda(Number(f.valor_recebido))} → <strong className="text-title text-sm">{formatarMoeda(Number(f.valor_comissao))}</strong></span>
                            <button onClick={() => baixarDemonstrativo(f)} disabled={salvando} className={botaoCls('secundario', 'sm')}><Icone emoji="📄" /> Demonstrativo</button>
                            {f.assinatura_status === 'ASSINADO' && f.pdf_assinado_path && <button onClick={() => acaoAssinatura(f, 'baixar')} disabled={salvando} className={botaoCls('secundario', 'sm')}><Icone emoji="⬇" /> Assinado</button>}
                            {gestao && f.status === 'FECHADO' && (
                              <>
                                {(!f.assinatura_status || ['REJEITADO', 'CANCELADO'].includes(f.assinatura_status)) && (
                                  <button onClick={() => enviarAssinatura(f)} disabled={salvando} className={botaoCls('primario', 'sm')}><Icone emoji="✍️" /> Enviar p/ assinatura{modoTeste ? ' (teste)' : ''}</button>
                                )}
                                {['ENVIADO', 'VISUALIZADO'].includes(f.assinatura_status) && (
                                  <>
                                    {f.assinatura_link && <a href={f.assinatura_link} target="_blank" rel="noreferrer" className={botaoCls('secundario', 'sm')}><Icone emoji="🔗" /> Abrir link</a>}
                                    <button onClick={() => acaoAssinatura(f, 'atualizar')} disabled={salvando} className={botaoCls('secundario', 'sm')}>↻ Atualizar</button>
                                    <button onClick={() => acaoAssinatura(f, 'cancelar')} disabled={salvando} className={botaoCls('perigo', 'sm')}>Cancelar envio</button>
                                  </>
                                )}
                                {f.assinatura_status === 'ASSINADO' && !f.op && (
                                  <button onClick={() => router.push(`/admin/op/nova?comissaoFechamentoId=${f.id}`)} disabled={salvando} className={botaoCls('primario', 'sm')}><Icone emoji="💸" /> Gerar OP</button>
                                )}
                                {!f.op && <button onClick={() => acaoFechamento(f, 'pagar')} disabled={salvando} className={botaoCls('secundario', 'sm')} title="Só para BV pago por fora, sem OP">Marcar paga</button>}
                                {!f.op && <button onClick={() => acaoFechamento(f, 'reabrir')} disabled={salvando} className={botaoCls('perigo', 'sm')}>Reabrir</button>}
                              </>
                            )}
                          </div>
                        </div>
                        <p className="text-[11px] text-subtle mt-1">
                          Fechado por {f.fechado_por} em {new Date(f.fechado_em).toLocaleString('pt-BR')}
                          {f.assinatura_enviada_em ? ` · enviado p/ assinatura por ${f.assinatura_enviada_por} em ${new Date(f.assinatura_enviada_em).toLocaleString('pt-BR')}` : ''}
                          {f.assinado_em ? ` · assinado em ${new Date(f.assinado_em).toLocaleString('pt-BR')}` : ''}
                          {f.pago_por ? ` · pago por ${f.pago_por}` : ''}
                        </p>
                        {aberto === chave && <TabelaLinhas linhas={f.lancamentos} />}
                      </div>
                    );
                  })}
                </div>
              </div>

              {(painel.aguardando || []).length > 0 && (() => {
                const porFicha = new Map<string, any[]>();
                for (const l of painel.aguardando as any[]) porFicha.set(l.ficha_chave, [...(porFicha.get(l.ficha_chave) || []), l]);
                const totalPrevisto = (painel.aguardando as any[]).reduce((s, l) => s + Number(l.valor_comissao), 0);
                return (
                  <div className={`${card} border-sky-200`}>
                    <button onClick={() => setAberto(aberto === 'aguard' ? null : 'aguard')} className="w-full text-left">
                      <h2 className="text-sm font-semibold text-sky-700">{aberto === 'aguard' ? '▾' : '▸'} BV aguardando quitação da OS ({porFicha.size} OS · previsto {formatarMoeda(totalPrevisto)})</h2>
                      <p className="text-[11px] text-muted mt-1">O BV só é liberado quando o faturamento da OS estiver quitado pelo cliente (nada a faturar e todos os títulos pagos). Os recebimentos abaixo entram juntos no mês da quitação.</p>
                    </button>
                    {aberto === 'aguard' && (
                      <div className="overflow-x-auto mt-3">
                        <table className={tab.tabela}>
                          <thead><tr className={tab.cabecalho}>
                            <th className={tab.th}>Ficha</th><th className={tab.th}>Cliente</th><th className={tab.th}>Vendedor</th><th className={`${tab.th} text-right`}>Total da OS</th><th className={`${tab.th} text-right`}>Faturado</th><th className={`${tab.th} text-right`}>Recebido</th><th className={tab.th}>Falta</th><th className={`${tab.th} text-right`}>BV previsto</th>
                          </tr></thead>
                          <tbody>
                            {[...porFicha.values()].map(ls => {
                              const l0 = ls[0];
                              return (
                                <tr key={l0.ficha_chave} className={tab.linha}>
                                  <td className="p-1.5 whitespace-nowrap font-semibold text-title">
                                    {l0.ficha_id ? <Link href={`/admin/locacoes/reservas/${l0.ficha_id}`} className="hover:underline">{l0.ficha_numero}</Link> : l0.ficha_numero}
                                    {Number(l0.valor_sublocacao) > 0 && <span className="ml-1 text-[11px] font-semibold px-1 py-0.5 rounded bg-violet-100 text-violet-700" title={`Sublocação ${l0.sublocacoes || ''}: custo ${formatarMoeda(Number(l0.valor_sublocacao))} abatido`}><Icone emoji="🤝" /></span>}
                                  </td>
                                  <td className="p-1.5 min-w-[150px]">{l0.cliente}</td>
                                  <td className="p-1.5 whitespace-nowrap">{l0.vendedor}</td>
                                  <td className="p-1.5 text-right whitespace-nowrap">{formatarMoeda(Number(l0.os_total))}</td>
                                  <td className="p-1.5 text-right whitespace-nowrap">{formatarMoeda(Number(l0.os_faturado))}</td>
                                  <td className="p-1.5 text-right whitespace-nowrap">{formatarMoeda(Number(l0.os_pago))}</td>
                                  <td className="p-1.5 text-sky-700 font-semibold whitespace-nowrap">{l0.motivo_espera}</td>
                                  <td className="p-1.5 text-right whitespace-nowrap font-semibold text-title">{formatarMoeda(ls.reduce((s, l) => s + Number(l.valor_comissao), 0))}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

              {gestao && (painel.pendencias.length > 0 || painel.pendenciasAnteriores > 0) && (
                <div className={`${card} border-amber-200`}>
                  <button onClick={() => setAberto(aberto === 'pend' ? null : 'pend')} className="w-full text-left">
                    <h2 className="text-sm font-semibold text-amber-700">{aberto === 'pend' ? '▾' : '▸'} Recebimentos sem comissão neste mês ({painel.pendencias.length})</h2>
                    <p className="text-[11px] text-muted mt-1">Título sem nº de ficha, ficha não importada ou ficha sem vendedor — não geram comissão até serem resolvidos.{painel.pendenciasAnteriores ? ` Há mais ${painel.pendenciasAnteriores} de meses anteriores.` : ''}</p>
                  </button>
                  {aberto === 'pend' && (
                    <div className="overflow-x-auto mt-3">
                      <table className={tab.tabela}>
                        <thead><tr className={tab.cabecalho}><th className={tab.th}>Recebido</th><th className={tab.th}>Cliente</th><th className={tab.th}>Descrição</th><th className={tab.th}>Motivo</th><th className={`${tab.th} text-right`}>Valor</th></tr></thead>
                        <tbody>
                          {painel.pendencias.map((p: any, i: number) => (
                            <tr key={i} className={tab.linha}>
                              <td className="p-1.5 whitespace-nowrap">{formatarDataBR(p.recebido_em)}</td>
                              <td className="p-1.5">{p.cliente}</td>
                              <td className="p-1.5 text-muted max-w-[320px] truncate" title={p.descricao}>{p.descricao}</td>
                              <td className="p-1.5 text-amber-700 font-semibold whitespace-nowrap">{p.motivo}</td>
                              <td className="p-1.5 text-right whitespace-nowrap">{formatarMoeda(p.valor)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {!carregando && painel && aba === 'taxas' && gestao && (
            <div className={card}>
              <h2 className="text-sm font-semibold text-title mb-1">Regra de comissão por vendedor</h2>
              <p className="text-xs text-muted mb-4">
                <strong>% cheia de locação</strong> = preço da tabela padrão e todos os dias do evento cobrados. Deu desconto sobre a tabela → vale a % da <strong>faixa de desconto</strong>.
                Cobrou menos dias que o evento → tira os pontos da <strong>faixa de prazo</strong>. Acima da última faixa vale a última. Serviços: % própria; frete não comissiona.
                As % iniciais vieram do P2S — ajuste aqui (não volta para o P2S). Mudança vale para o que ainda não foi fechado.
              </p>
              <div className="space-y-3">
                {taxas.map((t, i) => (
                  <EditorRegra key={t.vendedor_id} t={t} salvando={salvando} onSalvar={() => salvarTaxa(t)}
                    onMudar={parcial => setTaxas(prev => prev.map((x, j) => j === i ? { ...x, ...parcial } : x))} />
                ))}
              </div>
              <div className="mt-6 border-t border-line pt-4 flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Comissões contam a partir de</label>
                  <input type="date" value={inicio} onChange={e => setInicio(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <button disabled={salvando || !inicio} onClick={async () => {
                  setSalvando(true);
                  const r = await salvarInicioComissoesAction(inicio, accessToken);
                  setSalvando(false);
                  if (!r.ok) return toast(r.erro || 'Erro.', 'error');
                  toast('Início das comissões salvo.', 'success');
                  setRecarregar(x => x + 1);
                }} className={botaoCls('primario', 'sm')}>Salvar</button>
                <p className="text-[11px] text-subtle max-w-md">Recebimentos antes desta data não entram (o que já foi pago por fora).</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
