"use client";

// Virada da chave (2026-11-21): tira o P2S de cena empresa por empresa.
// 1 Preparar (checklist + última leitura) → 2 Congelar → 3 OS → 4 Inventário da virada → 5 Contas (receber e pagar) → 6 Concluir.
import { Fragment, useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda } from '../../../lib/formatadores';
import { painelViradaAction, salvarConferenciaAction, lerP2sAgoraAction, simularViradaAction, executarViradaAction, previaEnsaioAction, limparEnsaioAction, liberarInventarioSemContagemAction } from './actions';
import { AcessoNegado, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const ROTA = '/admin/parametros/virada';
const ETAPA: Record<string, { rot: string; cls: string }> = {
  PREPARACAO: { rot: 'preparação', cls: 'bg-surface-alt text-muted ring-line' },
  CONGELADA: { rot: 'P2S congelado', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  CONCLUIDA: { rot: 'virada concluída', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
};
const dataBR = (iso?: string | null) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');
const quando = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
const num = (v: number) => (v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const btn = 'text-[11px] md:text-xs font-medium px-4 py-2.5 rounded-lg shadow-sm disabled:opacity-40 transition-colors';
const card = 'bg-surface rounded-xl border border-line shadow-sm p-4 md:p-5';

function Passo({ n, titulo, feito, ativo, children }: { n: number; titulo: string; feito: boolean; ativo: boolean; children: React.ReactNode }) {
  return (
    <div className={`${card} ${ativo ? 'ring-2 ring-accent/30' : ''} ${!ativo && !feito ? 'opacity-70' : ''}`}>
      <div className="flex items-center gap-3 mb-3">
        <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${feito ? 'bg-emerald-600 text-white' : ativo ? 'bg-navy text-white' : 'bg-line text-muted'}`}>{feito ? '✓' : n}</span>
        <h2 className="text-sm font-semibold text-title">{titulo}</h2>
      </div>
      {children}
    </div>
  );
}
function ResumoContas({ p }: { p: any }) {
  if (!p) return null;
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs text-muted">
        <strong>{p.resumo.aMigrar}</strong> título(s) · <strong>{formatarMoeda(p.resumo.valorAMigrar)}</strong> vencendo desde {dataBR(p.resumo.desde)} migram.
        {' '}{p.resumo.ficamNoP2s} ({formatarMoeda(p.resumo.valorFica)}) mais antigos ficam só no histórico do P2S.
        {p.resumo.ligadosOp ? ` ${p.resumo.ligadosOp} já têm título pela OP (só são ligados).` : ''}
        {p.resumo.semCliente ? ` ⚠ ${p.resumo.semCliente} sem cliente no cadastro.` : ''}
        {p.resumo.semSubcentro ? ` ${p.resumo.semSubcentro} sem natureza correspondente.` : ''}
        {p.resumo.gravados ? ` ✔ ${p.resumo.gravados} gravado(s).` : ''}
      </p>
      <div className="overflow-x-auto"><table className={tab.tabela}>
        <thead><tr className={tab.cabecalho}><th className={tab.th}>Vencimento</th><th className={`${tab.th} text-right`}>Em aberto no P2S</th><th className={`${tab.th} text-right`}>Valor</th><th className={`${tab.th} text-right`}>Migram</th><th className={`${tab.th} text-right`}>Valor que migra</th></tr></thead>
        <tbody>{(p.anos || []).map((a: any) => <tr key={a.ano} className={`border-b border-surface-muted ${a.migra ? '' : 'text-subtle'}`}><td className="p-1.5">{a.ano}</td><td className="p-1.5 text-right">{a.titulos}</td><td className="p-1.5 text-right">{formatarMoeda(a.valor)}</td><td className="p-1.5 text-right font-semibold">{a.migra}</td><td className="p-1.5 text-right font-semibold">{formatarMoeda(a.valorMigra)}</td></tr>)}</tbody>
      </table></div>
    </div>
  );
}

export default function ViradaPage() {
  const toast = useToast();
  const confirmar = useConfirm();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess({ rota: ROTA });
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [info, setInfo] = useState<any>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [conf, setConf] = useState<Record<string, boolean>>({});
  const [desde, setDesde] = useState('');
  const [finDesde, setFinDesde] = useState('');
  const [previas, setPrevias] = useState<Record<string, any>>({});
  // Limpar o ensaio (2026-11-22): prévia item a item; desde 2026-12-16 nada vem marcado —
  // o usuário identifica um a um o que é teste (ids por categoria).
  const [ensaio, setEnsaio] = useState<{ previa: any[]; categorias: any[] } | null>(null);
  const [marcados, setMarcados] = useState<Record<string, number[]>>({});
  const [abertas, setAbertas] = useState<Record<string, boolean>>({});

  const carregar = useCallback(async (id: number | null) => {
    if (!accessToken) return;
    const r = await painelViradaAction(id, accessToken);
    if (!r.ok) { setFalha(r.erro || 'Erro ao carregar.'); return; }
    setInfo(r.info); setFalha(null); setEmpresaId(r.info.empresaId ?? null);
    setConf(r.info.estado?.confirmacoes || {}); setDesde(r.info.contasDesdePadrao || ''); setFinDesde(d => d || r.info.finalizadasDesdePadrao || '');
  }, [accessToken]);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    carregar(null);
  }, [authLoading, acessoNegado, erro, accessToken, carregar]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Só o Administrador conduz a virada da chave." />;

  const tok = accessToken as string;
  const est = info?.estado;
  const etapa: string = est?.etapa || 'PREPARACAO';
  const empresa = info?.empresas?.find((e: any) => e.id === empresaId);
  const checklist = info?.checklist;
  const pendentesAuto = (checklist?.itens || []).filter((i: any) => i.ok === false).length;
  const pendentesManuais = (checklist?.manuais || []).filter((m: any) => !conf[m.chave]).length;

  const rodar = async (chave: string, fn: () => Promise<any>, ok?: string) => {
    setOcupado(chave);
    const r = await fn();
    setOcupado(null);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return null; }
    if (ok) toast(ok, 'success');
    return r;
  };
  const salvarConf = async (novo: Record<string, boolean>) => { setConf(novo); await salvarConferenciaAction(empresaId!, novo, desde || null, tok); };
  const ler = async (qual: 'fichas' | 'locacao' | 'receber' | 'pagar', rot: string) => {
    const r = await rodar(`ler-${qual}`, () => lerP2sAgoraAction(empresaId!, qual, tok));
    if (r) { toast(`${rot}: leitura concluída.`, 'success'); carregar(empresaId); }
  };
  const previa = async (parte: 'os' | 'receber' | 'pagar') => {
    const r = await rodar(`prev-${parte}`, () => simularViradaAction(empresaId!, parte, parte === 'os' ? finDesde : desde, tok));
    if (r) setPrevias(p => ({ ...p, [parte]: r.info }));
  };
  const verEnsaio = async () => {
    const r = await rodar('ensaio-prev', () => previaEnsaioAction(empresaId!, tok));
    if (r) { setEnsaio(r.info); setMarcados({}); setAbertas({}); }
  };
  const alternarItem = (chave: string, id: number, sim: boolean) =>
    setMarcados(m => ({ ...m, [chave]: sim ? [...new Set([...(m[chave] || []), id])] : (m[chave] || []).filter(x => x !== id) }));
  const limparEnsaio = async () => {
    const sel = Object.fromEntries(Object.entries(marcados).filter(([, ids]) => ids.length));
    const total = Object.values(sel).reduce((s, ids) => s + ids.length, 0);
    if (!total) { toast('Nenhum item marcado — marque um a um o que é teste.', 'info'); return; }
    const titulo = (k: string) => ensaio?.categorias.find((c: any) => c.chave === k)?.titulo || k;
    const rotulos = (k: string) => (ensaio?.previa.find((p: any) => p.chave === k)?.itens || []).filter((i: any) => sel[k].includes(i.id)).map((i: any) => i.rotulo);
    const lista = Object.keys(sel).map(k => `• ${titulo(k)}: ${rotulos(k).slice(0, 8).join(', ')}${sel[k].length > 8 ? ` e mais ${sel[k].length - 8}` : ''}`).join('\n');
    if (!(await confirmar({ title: 'Limpar o ensaio', message: `${empresa?.nome}: só estes ${total} item(ns) marcados serão cancelados${sel.caixa?.length ? ` — e ${sel.caixa.length} lançamento(s) de caixa EXCLUÍDO(S)` : ''}:\n${lista}\nO que não foi marcado fica como está. Continuar?`, confirmLabel: `Limpar ${total} item(ns)` }))) return;
    const r = await rodar('ensaio-limpar', () => limparEnsaioAction(empresaId!, sel, tok));
    if (r) {
      const n = Object.values(r.info.feito as Record<string, number>).reduce((s, q) => s + q, 0);
      toast(r.info.erros.length ? `${n} item(ns) limpos; ${r.info.erros.length} com erro: ${r.info.erros.slice(0, 2).join('; ')}` : `Ensaio limpo: ${n} item(ns).`, r.info.erros.length ? 'error' : 'success');
      await verEnsaio(); carregar(empresaId);
    }
  };
  const liberarSemContagem = async () => {
    const inv = info?.inventario?.semContagem;
    if (!inv) return;
    if (!(await confirmar({ title: 'Liberar sem contagem', message: `${empresa?.nome}: o inventário "${inv.nome}" vale para a virada SEM contagem. O estoque NÃO muda — segue o saldo que veio do P2S — até um próximo inventário lançar os números reais. A decisão fica no log da virada. Continuar?`, confirmLabel: 'Liberar sem contagem' }))) return;
    const r = await rodar('inv-liberar', () => liberarInventarioSemContagemAction(empresaId!, tok), 'Inventário liberado para a virada.');
    if (r) carregar(empresaId);
  };
  const executar = async (passo: 'congelar' | 'descongelar' | 'os' | 'receber' | 'pagar' | 'concluir', titulo: string, mensagem: string) => {
    if (!(await confirmar({ title: titulo, message: mensagem, confirmLabel: titulo }))) return;
    const r = await rodar(`exec-${passo}`, () => executarViradaAction(empresaId!, passo, (passo === 'os' ? finDesde : desde) || null, tok), `${titulo}: feito.`);
    if (r) { if (r.info) setPrevias(p => ({ ...p, [passo]: r.info })); carregar(empresaId); }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink pt-6 pb-16 px-3 md:px-8">
      <Analytics />
      <div className="max-w-6xl mx-auto space-y-4">
        <CabecalhoPagina titulo="Virada da chave" descricao={<>Tira o P2S de cena, empresa por empresa: congela a leitura e a escrita no P2S, traz as OS em andamento e as contas em aberto para o sistema e liga o Financeiro e o Faturamento oficiais. Toda migração tem prévia antes de gravar.</>} />
        {falha && <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm">{falha}</div>}

        <div className="flex flex-wrap gap-2">
          {(info?.empresas || []).map((e: any) => (
            <button key={e.id} onClick={() => { setPrevias({}); setEnsaio(null); carregar(e.id); }} className={`px-3 py-2 rounded-lg border text-[13px] font-medium transition-colors ${e.id === empresaId ? 'border-navy bg-surface ring-1 ring-navy' : 'border-line bg-surface/60 hover:border-line-strong'}`}>
              <span className={`px-2 py-0.5 rounded ${corSeloEmpresa(e.id)}`}>{e.nome}</span>
              <span className={`ml-2 px-2 py-0.5 rounded-full text-[11px] ${ETAPA[e.etapa]?.cls}`}>{ETAPA[e.etapa]?.rot}</span>
            </button>
          ))}
        </div>

        {est && (
          <>
            <Passo n={1} titulo="Preparar" feito={etapa !== 'PREPARACAO'} ativo={etapa === 'PREPARACAO'}>
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <p className="text-[12px] font-medium text-muted mb-2">Conferido pelo sistema</p>
                  <ul className="space-y-1.5">
                    {(checklist?.itens || []).map((i: any) => (
                      <li key={i.chave} className="flex gap-2 text-xs">
                        <span className={i.ok === true ? 'text-emerald-600' : i.ok === false ? 'text-red-600' : 'text-subtle'}>{i.ok === true ? <><Icone emoji="✔" /></> : i.ok === false ? <><Icone emoji="✖" /></> : '•'}</span>
                        <span><strong>{i.titulo}</strong> — <span className="text-muted">{i.detalhe}</span>{i.link && <> · <Link href={i.link} className="text-accent font-semibold hover:underline">abrir</Link></>}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="text-[12px] font-medium text-muted mb-2">Conferido por você</p>
                  <ul className="space-y-1.5">
                    {(checklist?.manuais || []).map((m: any) => (
                      <li key={m.chave}><label className="flex gap-2 text-xs cursor-pointer">
                        <input type="checkbox" disabled={etapa === 'CONCLUIDA'} checked={!!conf[m.chave]} onChange={e => salvarConf({ ...conf, [m.chave]: e.target.checked })} className="mt-0.5" />
                        <span><strong>{m.titulo}</strong><span className="block text-muted">{m.dica}</span></span>
                      </label></li>
                    ))}
                  </ul>
                </div>
              </div>
              {etapa === 'PREPARACAO' && (
                <div className="mt-4 border-t border-surface-muted pt-3">
                  <p className="text-[12px] font-medium text-muted mb-2">Última leitura do P2S (logo antes de congelar)</p>
                  <div className="flex flex-wrap gap-2">
                    {([['fichas', 'Fichas de reserva'], ['locacao', 'Fichas de locação (150 dias)'], ['receber', 'Contas a receber'], ['pagar', 'Contas a pagar']] as const).map(([q, rot]) => (
                      <button key={q} disabled={!!ocupado} onClick={() => ler(q, rot)} className={`${btn} bg-surface border border-line-strong text-title hover:bg-surface-alt`}>{ocupado === `ler-${q}` ? 'Lendo…' : rot}</button>
                    ))}
                  </div>
                </div>
              )}
              {etapa === 'PREPARACAO' && (
                <div className="mt-4 border-t border-surface-muted pt-3">
                  <p className="text-[12px] font-medium text-muted mb-1">Limpar o ensaio (antes de congelar)</p>
                  <p className="text-xs text-muted mb-2">O que a equipe criou nas telas novas durante a fase paralela pode ser teste: reserva de teste ocupa a agenda e título de teste entra no DRE e no fluxo de caixa depois da virada. <strong>Nada vem marcado: abra cada grupo e marque um a um só o que você identificar como teste</strong> — o resto fica como está. O marcado é cancelado e fica no histórico (lançamento de caixa feito à mão é excluído). OPs, checklists da Expedição e notas fiscais nunca são tocados.</p>
                  {!ensaio ? (
                    <button disabled={!!ocupado} onClick={verEnsaio} className={`${btn} bg-surface border border-line-strong text-title hover:bg-surface-alt`}>{ocupado === 'ensaio-prev' ? 'Contando…' : 'Ver o que é ensaio'}</button>
                  ) : (
                    <>
                      <div className="overflow-x-auto border border-line rounded-lg">
                        <table className={tab.tabela}>
                          <thead><tr className={tab.cabecalho}><th className={tab.th}>O quê</th><th className={`${tab.th} text-right`}>Itens</th><th className={`${tab.th} text-right`}>Marcados</th><th className={`${tab.th} text-right`}>Valor</th><th className={tab.th}>O que acontece com o marcado</th></tr></thead>
                          <tbody>{ensaio.categorias.map((c: any) => {
                            const p = ensaio.previa.find((x: any) => x.chave === c.chave) || { qtd: 0, valor: null, itens: [] };
                            const sel = marcados[c.chave] || [];
                            const aberta = !!abertas[c.chave] && p.qtd > 0;
                            return (
                              <Fragment key={c.chave}>
                                <tr className={`border-t border-surface-muted ${p.qtd ? 'cursor-pointer hover:bg-surface-alt' : 'text-subtle'}`} onClick={() => p.qtd && setAbertas(a => ({ ...a, [c.chave]: !a[c.chave] }))}>
                                  <td className="px-3 py-2 font-semibold">{p.qtd ? (aberta ? '▾ ' : '▸ ') : ''}{c.titulo}</td>
                                  <td className="px-3 py-2 text-right font-semibold">{p.qtd}</td>
                                  <td className={`px-3 py-2 text-right font-semibold ${sel.length ? 'text-red-700' : ''}`}>{sel.length || '—'}</td>
                                  <td className="px-3 py-2 text-right">{p.valor ? formatarMoeda(p.valor) : '—'}</td>
                                  <td className={`p-2 ${c.chave === 'caixa' ? 'text-red-700' : 'text-muted'}`}>{c.acao}</td>
                                </tr>
                                {aberta && (
                                  <tr className="bg-surface-alt/60">
                                    <td colSpan={5} className="px-3 pb-3 pt-1">
                                      <div className="flex gap-3 text-[11px] mb-1">
                                        <button type="button" className="text-title underline" onClick={() => setMarcados(m => ({ ...m, [c.chave]: p.itens.map((i: any) => i.id) }))}>marcar os {p.qtd} desta lista</button>
                                        <button type="button" className="text-title underline" onClick={() => setMarcados(m => ({ ...m, [c.chave]: [] }))}>desmarcar todos</button>
                                      </div>
                                      <div className="max-h-72 overflow-y-auto border border-line rounded bg-surface">
                                        {p.itens.map((i: any) => (
                                          <label key={i.id} className={`flex items-start gap-2 px-2 py-1.5 border-b border-surface-muted last:border-0 text-[12px] ${sel.includes(i.id) ? 'bg-red-50' : ''}`}>
                                            <input type="checkbox" className="mt-0.5" checked={sel.includes(i.id)} onChange={e => alternarItem(c.chave, i.id, e.target.checked)} />
                                            <span className="flex-1">
                                              <span className="font-semibold">{i.rotulo}</span>{i.detalhe && <span className="text-muted"> — {i.detalhe}</span>}
                                              <span className="block text-[11px] text-subtle">{[i.data && `criado em ${i.data.split('-').reverse().join('/')}`, i.por && `por ${i.por}`].filter(Boolean).join(' ')}</span>
                                            </span>
                                            {i.valor !== null && <span className="font-semibold whitespace-nowrap">{formatarMoeda(i.valor)}</span>}
                                          </label>
                                        ))}
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}</tbody>
                        </table>
                      </div>
                      <div className="flex flex-wrap gap-2 mt-2">
                        <button disabled={!!ocupado} onClick={limparEnsaio} className={`${btn} bg-navy text-white`}>{ocupado === 'ensaio-limpar' ? 'Limpando…' : `Limpar os marcados (${Object.values(marcados).reduce((s, ids) => s + ids.length, 0)})`}</button>
                        <button disabled={!!ocupado} onClick={verEnsaio} className={`${btn} bg-surface border border-line-strong text-title`}>{ocupado === 'ensaio-prev' ? 'Contando…' : 'Contar de novo'}</button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </Passo>

            <Passo n={2} titulo="Congelar o P2S" feito={etapa !== 'PREPARACAO'} ativo={etapa === 'PREPARACAO'}>
              <p className="text-xs text-muted">A partir daqui a <strong>locação</strong> de {empresa?.nome} sai do P2S: nada de importar fichas nem de mandar devolução para lá, e as OS e orçamentos passam a ser do sistema (Passo 3). O <strong>financeiro segue no P2S</strong> — OP e baixas continuam indo para lá — até migrar as contas (Passo 5). Ainda dá para voltar atrás enquanto nada tiver sido migrado.</p>
              {etapa !== 'PREPARACAO' && <p className="text-xs mt-2 text-amber-800">Congelado em {quando(est.congelada_em)} por {est.congelada_por}.</p>}
              <div className="flex flex-wrap gap-2 mt-3">
                {etapa === 'PREPARACAO' && <button disabled={!!ocupado} onClick={() => executar('congelar', 'Congelar o P2S', `${empresa?.nome}: a locação sai do P2S (fichas não são mais importadas; OS e orçamentos passam a ser do sistema). O financeiro segue no P2S até migrar as contas.${pendentesAuto || pendentesManuais ? ` Atenção: ${pendentesAuto + pendentesManuais} item(ns) do checklist ainda pendente(s).` : ''}`)} className={`${btn} bg-amber-600 text-white`}>Congelar</button>}
                {etapa === 'CONGELADA' && <button disabled={!!ocupado} onClick={() => executar('descongelar', 'Descongelar', 'Volta a ler e escrever no P2S (só enquanto nada foi migrado).')} className={`${btn} bg-surface border border-line-strong text-muted`}>Descongelar</button>}
              </div>
            </Passo>

            <Passo n={3} titulo="Migrar OS em andamento" feito={!!est.resultado_os} ativo={etapa === 'CONGELADA' && !est.resultado_os}>
              <p className="text-xs text-muted">OS reservadas, em locação e finalizadas ainda sem Nota de Débito passam a ser do sistema, com o mesmo nº do P2S. As fichas de locação trazem o que já saiu e voltou, a agenda é refeita (na rua = locado, a sair = reservado) e o que o P2S já faturou é abatido do Faturamento.</p>
              <label className="text-xs inline-flex flex-wrap items-center gap-2 mt-3"><span className="font-medium text-muted text-[12px]">Finalizadas &quot;não faturado&quot; devolvidas a partir de</span>
                <input type="date" value={finDesde} disabled={etapa !== 'PREPARACAO' && etapa !== 'CONGELADA'} onChange={e => { setFinDesde(e.target.value); setPrevias(p => ({ ...p, os: null })); }} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                <span className="text-[11px] text-muted">O P2S deixa cerca de 1 em cada 5 fichas devolvidas como &quot;não faturado&quot; — as antigas ficam lá. Sem valor ou já faturadas por inteiro também ficam.</span>
              </label>
              {est.resultado_os && <p className="text-xs mt-2 text-emerald-700 font-semibold"><Icone emoji="✔" /> {est.resultado_os.migradas} de {est.resultado_os.os} OS{est.resultado_os.orcamentos != null ? ` e ${est.resultado_os.orcamentosMigrados} de ${est.resultado_os.orcamentos} orçamento(s)` : ""} migrados em {quando(est.resultado_os.em)}.{est.resultado_os.erros?.length ? ` ${est.resultado_os.erros.length} erro(s): ${est.resultado_os.erros.join('; ')}` : ''}</p>}
              <div className="flex flex-wrap gap-2 mt-3">
                <button disabled={!!ocupado || !finDesde} onClick={() => previa('os')} className={`${btn} bg-surface border border-line-strong text-title`}>{ocupado === 'prev-os' ? 'Calculando…' : 'Prévia'}</button>
                {etapa === 'CONGELADA' && <button disabled={!!ocupado || !previas.os} onClick={() => executar('os', 'Migrar as OS', `${previas.os?.resumo.os ?? ''} OS de ${empresa?.nome} passam a ser do sistema.`)} className={`${btn} bg-navy text-white`}>{ocupado === 'exec-os' ? 'Migrando…' : 'Migrar'}</button>}
              </div>
              {previas.os && (
                <div className="mt-3">
                  <p className="text-xs text-muted mb-2"><strong>{previas.os.resumo.os}</strong> OS + <strong>{previas.os.resumo.orcamentos ?? 0}</strong> orçamento(s) em aberto · {num(previas.os.resumo.naRua)} un. na rua · {num(previas.os.resumo.aSair)} un. a sair · {formatarMoeda(previas.os.resumo.faturadoP2s)} já faturado no P2S{previas.os.resumo.finalizadasSemSaldo ? ` · ${previas.os.resumo.finalizadasSemSaldo} finalizada(s) sem nada a faturar ficam no P2S` : ''}</p>
                  {previas.os.resumo.comAlerta > 0 && <p className="text-xs mb-2 text-amber-700 font-semibold"><Icone emoji="⚠" /> {previas.os.resumo.comAlerta} OS com aviso (veja na tabela). Em locação sem ficha lida: rode &quot;Fichas de locação&quot; na última leitura antes de congelar.</p>}
                  <div className="overflow-x-auto max-h-72 overflow-y-auto border border-line rounded-lg"><table className={tab.tabela}>
                    <thead className="sticky top-0 z-10"><tr className={tab.cabecalho}><th className={tab.th}>OS</th><th className={tab.th}>Cliente</th><th className={tab.th}>Situação</th><th className={tab.th}>Fichas de locação</th><th className={`${tab.th} text-right`}>Na rua</th><th className={`${tab.th} text-right`}>A sair</th><th className={`${tab.th} text-right`}>Valor da OS</th><th className={`${tab.th} text-right`}>Faturado no P2S</th></tr></thead>
                    <tbody>{previas.os.plano.map((p: any) => <tr key={p.id} className="border-t border-surface-muted"><td className="p-1.5 font-semibold whitespace-nowrap">{p.os}</td><td className="p-1.5">{p.cliente}{p.alerta && <span className="block text-[11px] text-amber-700 font-semibold"><Icone emoji="⚠" /> {p.alerta}</span>}</td><td className="p-1.5">{p.status.toLowerCase().replace('_', ' ')}</td><td className="p-1.5">{p.fichasLocacao}</td><td className="p-1.5 text-right">{num(p.unidadesNaRua)}</td><td className="p-1.5 text-right">{num(p.unidadesASair)}</td><td className="p-1.5 text-right">{formatarMoeda(p.valorOs)}</td><td className="p-1.5 text-right">{formatarMoeda(p.faturadoP2s)}</td></tr>)}</tbody>
                  </table></div>
                </div>
              )}
            </Passo>

            <Passo n={4} titulo="Inventário da virada" feito={!!info?.inventario?.valido} ativo={etapa === 'CONGELADA' && !!est.resultado_os && !info?.inventario?.valido}>
              <p className="text-xs text-muted">Contagem completa do estoque de {empresa?.nome}, <strong>depois de migrar as OS</strong>: só então o que está com cliente aparece como &quot;em locação&quot; e o saldo novo fica certo (contado no depósito + em locação). Abra um inventário de <strong>todos os locais e todas as categorias da empresa</strong> (marcar só as categorias dela vale), conte, confira as divergências e conclua. Passo a passo em <Link href="/admin/manuais/inventario-virada" className="text-accent font-semibold hover:underline">Manuais › Inventário da virada</Link>.</p>
              {info?.inventario?.valido ? (
                <p className="text-xs mt-2 text-emerald-700 font-semibold"><Icone emoji="✔" /> {info.inventario.valido.nome} concluído em {quando(info.inventario.valido.concluido_em)} por {info.inventario.valido.concluido_por}.{info.inventario.liberadoSemContagem && <span className="text-amber-700"> Liberado SEM contagem — o estoque segue o saldo do P2S até o próximo inventário.</span>}</p>
              ) : (
                <>
                  {!est.resultado_os && <p className="text-xs mt-2 text-muted">Disponível depois do Passo 3.</p>}
                  {info?.inventario?.semContagem && (
                    <div className="mt-2 space-y-2">
                      <p className="text-xs text-red-700 font-semibold"><Icone emoji="⚠" /> {info.inventario.semContagem.nome} (concluído em {quando(info.inventario.semContagem.concluido_em)}) não tem nenhuma quantidade contada — não mudou o estoque. Abra outro, lance as contagens e conclua — ou, se a contagem fica para depois, libere sem contagem (o estoque segue o saldo do P2S).</p>
                      {etapa === 'CONGELADA' && <button onClick={liberarSemContagem} disabled={!!ocupado} className="text-[11px] font-bold px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-50">{ocupado === 'inv-liberar' ? 'Liberando…' : 'Liberar sem contagem'}</button>}
                    </div>
                  )}
                  {info?.inventario?.abertoAntesDaMigracao && <p className="text-xs mt-2 text-red-700 font-semibold"><Icone emoji="⚠" /> Há um inventário completo aberto ANTES da migração das OS: ele não enxerga o que está com cliente. Cancele e abra outro.</p>}
                  {info?.inventario?.aberto && !info?.inventario?.abertoAntesDaMigracao && <p className="text-xs mt-2 text-amber-800 font-semibold">Em andamento: {info.inventario.aberto.nome} (aberto em {quando(info.inventario.aberto.criado_em)}).</p>}
                </>
              )}
              {etapa === 'CONGELADA' && !!est.resultado_os && <Link href="/admin/estoque/inventario" className={`${btn} inline-block mt-3 bg-navy text-white`}>Abrir o Inventário</Link>}
            </Passo>

            <Passo n={5} titulo="Contas em aberto: data de corte" feito={!!est.resultado_receber && !!est.resultado_pagar} ativo={etapa === 'CONGELADA' && (!est.resultado_receber || !est.resultado_pagar)}>
              <p className="text-xs text-muted">O P2S tem muita conta antiga &quot;em aberto&quot; que nunca foi baixada lá. Só migra o que <strong>vence a partir da data abaixo</strong> (o resto fica no histórico do P2S). Veja a prévia por ano antes de gravar.</p>
              <label className="text-xs inline-flex items-center gap-2 mt-3"><span className="font-medium text-muted text-[12px]">Migrar o que vence a partir de</span>
                <input type="date" value={desde} disabled={etapa === 'CONCLUIDA'} onChange={e => { setDesde(e.target.value); setPrevias(p => ({ ...p, receber: null, pagar: null })); }} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </label>
              <div className="grid md:grid-cols-2 gap-4 mt-3">
                {(['receber', 'pagar'] as const).map(parte => {
                  const feito = parte === 'receber' ? est.resultado_receber : est.resultado_pagar;
                  return (
                    <div key={parte} className="border border-line rounded-lg p-3">
                      <p className="text-xs font-medium text-title">{parte === 'receber' ? 'Contas a receber' : 'Contas a pagar'}</p>
                      {feito && <p className="text-xs mt-1 text-emerald-700 font-semibold"><Icone emoji="✔" /> {feito.gravados} título(s){feito.ligadosOp ? ` + ${feito.ligadosOp} ligados à OP` : ''} · {formatarMoeda(feito.valorAMigrar)} · desde {dataBR(feito.desde)} · {quando(feito.em)}</p>}
                      <div className="flex flex-wrap gap-2 mt-2">
                        <button disabled={!!ocupado || !desde} onClick={() => previa(parte)} className={`${btn} bg-surface border border-line-strong text-title`}>{ocupado === `prev-${parte}` ? 'Calculando…' : 'Prévia'}</button>
                        {etapa === 'CONGELADA' && <button disabled={!!ocupado || !previas[parte]} onClick={() => executar(parte, parte === 'receber' ? 'Migrar contas a receber' : 'Migrar contas a pagar', `${previas[parte]?.resumo.aMigrar ?? ''} título(s), ${formatarMoeda(previas[parte]?.resumo.valorAMigrar || 0)}, vencendo desde ${dataBR(desde)}.`)} className={`${btn} bg-navy text-white`}>{ocupado === `exec-${parte}` ? 'Migrando…' : 'Migrar'}</button>}
                      </div>
                      <ResumoContas p={previas[parte]} />
                    </div>
                  );
                })}
              </div>
            </Passo>

            <Passo n={6} titulo="Concluir" feito={etapa === 'CONCLUIDA'} ativo={etapa === 'CONGELADA' && !!est.resultado_os && !!info?.inventario?.valido && !!est.resultado_receber && !!est.resultado_pagar}>
              <p className="text-xs text-muted">Liga o <strong>Financeiro na fonte Sistema</strong> (baixas geram movimento no caixa) e a <strong>Nota de Débito na série oficial</strong> (continua do último nº do P2S).</p>
              {etapa === 'CONCLUIDA' && <p className="text-xs mt-2 text-emerald-700 font-semibold"><Icone emoji="✔" /> Virada concluída em {quando(est.concluida_em)} por {est.concluida_por}.</p>}
              {etapa === 'CONGELADA' && <button disabled={!!ocupado} onClick={() => executar('concluir', 'Concluir a virada', `${empresa?.nome} passa a operar só pelo sistema.`)} className={`${btn} bg-emerald-700 text-white mt-3`}>Concluir a virada</button>}
            </Passo>

            <div className={card}>
              <h2 className="text-sm font-semibold text-title mb-2">Fiscal</h2>
              {info?.fiscal?.ativo ? (
                <p className="text-xs text-muted">Ambiente atual: <strong>{info.fiscal.ambiente === 'PRODUCAO' ? 'produção' : 'homologação'}</strong>. A troca para produção fica em <Link href="/admin/fiscal/parametros" className="text-accent font-semibold hover:underline">Fiscal › Parâmetros Fiscais</Link> (depois de ajustar a numeração no painel da Focus). Regime: {info.fiscal.lucro_presumido_desde ? `Simples até ${dataBR(info.fiscal.lucro_presumido_desde)}, depois Lucro Presumido (automático)` : (info.fiscal.regime || '—').toLowerCase().replace('_', ' ')}.</p>
              ) : <p className="text-xs text-muted">Esta empresa não emite nota fiscal pelo sistema.</p>}
            </div>

            <div className={card}>
              <h2 className="text-sm font-semibold text-title mb-2">Registro</h2>
              {!(est.log || []).length ? <p className="text-xs text-subtle">Nada ainda.</p> : (
                <ul className="space-y-1 text-xs max-h-60 overflow-y-auto">{[...est.log].reverse().map((l: any, k: number) => <li key={k}><span className="text-subtle">{quando(l.em)}</span> · <strong>{l.acao}</strong> · {l.detalhe} <span className="text-subtle">({l.por})</span></li>)}</ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
