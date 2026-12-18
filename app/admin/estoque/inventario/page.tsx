"use client";

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Analytics } from "@vercel/analytics/next";
import * as XLSX from 'xlsx';
import {
  listarInventariosAction, criarInventarioAction, carregarInventarioAction, contarItemAction,
  lerPecaInventarioAction, removerPecaInventarioAction, concluirInventarioAction, cancelarInventarioAction,
} from './actions';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import LeitorQR, { bipLeitura } from '../../../components/ui/LeitorQR';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda } from '../../../lib/formatadores';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, cls, tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

// Inventário de estoque (2026-11-17). Regras em ./actions.ts.

interface Inventario {
  id: number; empresa_id: number; nome: string; local: string | null; categorias: string[] | null;
  status: 'ABERTO' | 'CONCLUIDO' | 'CANCELADO'; criado_por: string; criado_em: string; concluido_por: string | null; concluido_em: string | null;
  resumo_aplicacao: any; total_itens?: number; contados?: number;
}
interface Item {
  id: number; produto_id: number; controle: 'INDIVIDUAL' | 'QUANTIDADE'; saldo_sistema: number; manutencao_sistema: number; em_locacao: number;
  contado: number | null; contado_por: string | null; contado_em: string | null; observacao: string | null;
  nome: string; codigo: string | null; categoria: string | null; unidade: string | null; valor_unitario: number | null;
}
interface Peca { id: number; codigo: string; patrimonio_id: number | null; produto_id: number | null; numero: string | null; lido_por: string; lido_em: string }
type Aba = 'contar' | 'qr' | 'divergencias';

const fmt = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
function lerNum(s: string): number | null {
  const t = (s || '').trim();
  if (!t) return null;
  const v = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(v) ? v : NaN;
}
const esperado = (i: Item) => Math.max(0, i.saldo_sistema - i.em_locacao);

export default function InventarioPage() {
  const toast = useToast();
  const confirmar = useConfirm();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  // lista
  const [empresas, setEmpresas] = useState<{ id: number; nome: string; congelada?: boolean }[]>([]);
  const [categoriasDisp, setCategoriasDisp] = useState<string[]>([]);
  const [locaisDisp, setLocaisDisp] = useState<string[]>([]);
  const [inventarios, setInventarios] = useState<Inventario[]>([]);
  const [carregandoLista, setCarregandoLista] = useState(true);
  const [modalNovo, setModalNovo] = useState(false);
  const [novo, setNovo] = useState({ empresa_id: 0, nome: '', local: '', categorias: [] as string[], buscaCat: '' });
  const [criando, setCriando] = useState(false);

  // detalhe
  const [inv, setInv] = useState<Inventario | null>(null);
  const [itens, setItens] = useState<Item[]>([]);
  const [pecas, setPecas] = useState<Peca[]>([]);
  const [esperados, setEsperados] = useState<{ id: number; produto_id: number; numero_patrimonio: string; situacao: string }[]>([]);
  const [aba, setAba] = useState<Aba>('contar');
  const [cega, setCega] = useState(true);
  const [busca, setBusca] = useState('');
  const [categoria, setCategoria] = useState('');
  const [filtro, setFiltro] = useState<'pendentes' | 'contados' | 'todos'>('pendentes');
  const [edicao, setEdicao] = useState<Record<number, string>>({});
  const [msgQR, setMsgQR] = useState<{ tipo: 'ok' | 'erro' | 'aviso'; texto: string } | null>(null);
  const [soDiferenca, setSoDiferenca] = useState(true);
  const [modalConcluir, setModalConcluir] = useState(false);
  const [marcarExtraviados, setMarcarExtraviados] = useState(false);
  const [concluindo, setConcluindo] = useState(false);

  const carregarLista = useCallback(async () => {
    setCarregandoLista(true);
    const r = await listarInventariosAction(accessToken);
    if (r.ok) { setEmpresas(r.info.empresas); setCategoriasDisp(r.info.categorias); setLocaisDisp(r.info.locais); setInventarios(r.info.inventarios); }
    else toast(r.erro || 'Erro.', 'error');
    setCarregandoLista(false);
  }, [accessToken, toast]);

  const abrir = useCallback(async (id: number) => {
    const r = await carregarInventarioAction(id, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro ao abrir.', 'error');
    setInv(r.info.inventario); setItens(r.info.itens); setPecas(r.info.pecas); setEsperados(r.info.esperados);
    setEdicao({});
  }, [accessToken, toast]);

  useEffect(() => {
    if (!authLoading && !acessoNegado && !erro && accessToken) carregarLista();
  }, [authLoading, acessoNegado, erro, accessToken, carregarLista]);

  const nomeEmpresa = (id: number) => empresas.find(e => e.id === id)?.nome || '';
  const aberto = inv?.status === 'ABERTO';

  // ---------------- criar ----------------
  const abrirNovo = () => {
    const mes = new Date().toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '');
    setNovo({ empresa_id: empresas[0]?.id || 0, nome: `Inventário ${mes}`, local: '', categorias: [], buscaCat: '' });
    setModalNovo(true);
  };
  const criar = async () => {
    setCriando(true);
    const r = await criarInventarioAction({ empresa_id: novo.empresa_id, nome: novo.nome, local: novo.local || null, categorias: novo.categorias }, accessToken);
    setCriando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    setModalNovo(false);
    toast('Inventário aberto — saldos do sistema congelados.', 'success');
    await carregarLista();
    abrir(r.info.id);
  };

  // ---------------- contar ----------------
  const salvarContagem = async (it: Item) => {
    const txt = edicao[it.id];
    if (txt === undefined) return;
    const v = lerNum(txt);
    if (Number.isNaN(v)) return toast('Quantidade inválida.', 'error');
    const r = await contarItemAction(it.id, v, it.observacao, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    setItens(prev => prev.map(x => x.id === it.id ? { ...x, contado: v, contado_por: v === null ? null : r.info.contado_por, contado_em: new Date().toISOString() } : x));
    setEdicao(e => { const c = { ...e }; delete c[it.id]; return c; });
  };

  const lerQR = async (codigo: string) => {
    if (!inv) return;
    const r = await lerPecaInventarioAction(inv.id, codigo, accessToken);
    if (!r.ok) { setMsgQR({ tipo: r.info?.duplicada ? 'aviso' : 'erro', texto: r.erro || 'Erro.' }); bipLeitura(false); return; }
    if (r.info.desconhecido) { setMsgQR({ tipo: 'aviso', texto: `Código ${r.info.codigo} não é de nenhum patrimônio cadastrado — ficou como desconhecido.` }); bipLeitura(false); }
    else {
      setMsgQR({ tipo: r.info.situacao === 'ATIVO' || r.info.situacao === 'MANUTENCAO' ? 'ok' : 'aviso', texto: `✔ ${r.info.numero} — ${r.info.produto} (${r.info.contagem} lida(s) deste produto)${r.info.situacao === 'EXTRAVIADO' ? ' · estava EXTRAVIADO: volta a ativo ao concluir' : r.info.situacao === 'BAIXADO' ? ' · está BAIXADO' : ''}` });
      bipLeitura(true);
    }
    abrir(inv.id);
  };

  const removerPeca = async (p: Peca) => {
    const r = await removerPecaInventarioAction(p.id, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    if (inv) abrir(inv.id);
  };

  // ---------------- divergências ----------------
  const contados = itens.filter(i => i.contado !== null);
  const linhasDiv = contados.map(i => ({ ...i, esperado: esperado(i), diferenca: (i.contado || 0) - esperado(i) }));
  const comDif = linhasDiv.filter(l => Math.abs(l.diferenca) > 0.0005);
  const valorDif = comDif.reduce((s, l) => s + l.diferenca * (l.valor_unitario || 0), 0);
  const lidosSet = new Set(pecas.map(p => p.patrimonio_id).filter(Boolean));
  const naoLidos = esperados.filter(e => !lidosSet.has(e.id));
  const desconhecidos = pecas.filter(p => !p.patrimonio_id);
  const emLocacaoPorProduto = new Map(itens.map(i => [i.produto_id, i.em_locacao]));

  const visiveis = useMemo(() => itens.filter(i => {
    if (filtro === 'pendentes' && i.contado !== null) return false;
    if (filtro === 'contados' && i.contado === null) return false;
    if (categoria && i.categoria !== categoria) return false;
    const t = busca.trim().toLowerCase();
    if (t && ![i.nome, i.codigo, i.categoria].some(x => (x || '').toLowerCase().includes(t))) return false;
    return true;
  }), [itens, filtro, categoria, busca]);
  const categoriasInv = useMemo(() => [...new Set(itens.map(i => i.categoria).filter(Boolean) as string[])].sort(), [itens]);

  const exportar = () => {
    if (!inv) return;
    const ws = XLSX.utils.json_to_sheet(itens.map(i => ({
      Código: i.codigo, Produto: i.nome, Categoria: i.categoria, Controle: i.controle === 'INDIVIDUAL' ? 'Patrimônio' : 'Quantidade',
      'Saldo sistema': i.saldo_sistema, 'Em locação': i.em_locacao, 'Esperado no depósito': esperado(i), Contado: i.contado,
      Diferença: i.contado === null ? null : i.contado - esperado(i), 'Valor unitário': i.valor_unitario,
      'Valor da diferença': i.contado === null || !i.valor_unitario ? null : (i.contado - esperado(i)) * i.valor_unitario,
      'Contado por': i.contado_por, Observação: i.observacao,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventário');
    if (naoLidos.length || desconhecidos.length) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
        ...naoLidos.map(e => ({ Tipo: 'Não encontrado', Patrimônio: e.numero_patrimonio, Produto: itens.find(i => i.produto_id === e.produto_id)?.nome })),
        ...desconhecidos.map(d => ({ Tipo: 'Código desconhecido', Patrimônio: d.codigo, Produto: '' })),
      ]), 'Patrimônios');
    }
    XLSX.writeFile(wb, `inventario-${inv.id}.xlsx`);
  };

  const concluir = async () => {
    if (!inv) return;
    setConcluindo(true);
    const r = await concluirInventarioAction(inv.id, { marcarExtraviados }, accessToken);
    setConcluindo(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    setModalConcluir(false);
    toast(`Inventário concluído: ${r.info.saldosAjustados} saldo(s) ajustado(s)${r.info.extraviados ? `, ${r.info.extraviados} extraviado(s)` : ''}${r.info.reativados ? `, ${r.info.reativados} reativado(s)` : ''}.`, 'success');
    abrir(inv.id);
    carregarLista();
  };

  const cancelar = async () => {
    if (!inv || !(await confirmar({ title: 'Cancelar inventário', danger: true, confirmLabel: 'Cancelar inventário', message: 'As contagens ficam registradas, mas nada é aplicado no estoque.' }))) return;
    const r = await cancelarInventarioAction(inv.id, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    abrir(inv.id); carregarLista();
  };

  // ============================================================================
  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar o Inventário." voltarPara="/admin/estoque" />;

  const inputCls = cls.input;
  const labelCls = cls.rotulo;
  const progresso = itens.length ? contados.length / itens.length : 0;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-6xl"><CabecalhoPagina titulo="Inventário" descricao="Contagem geral ou parcial do estoque (quantidade e QR por patrimônio), divergências em valor e ajuste dos saldos."
          acoes={inv ? <button onClick={() => { setInv(null); carregarLista(); }} className={botaoCls('secundario')}>← Voltar aos inventários</button> : undefined} /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 md:p-8">
        <div className="max-w-6xl mx-auto space-y-4">

          {/* ===================== LISTA ===================== */}
          {!inv && (
            <div className="bg-surface rounded-xl border border-line shadow-sm p-4 md:p-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-title">Inventários</h2>
                  <p className="text-xs text-muted">Geral (na virada do P2S) ou parcial, por local e/ou categorias. O que está em locação não é contado no depósito.</p>
                </div>
                <button onClick={abrirNovo} disabled={!empresas.length} className={botaoCls('primario', 'sm')}>+ Novo inventário</button>
              </div>
              {carregandoLista ? <p className="text-sm text-subtle py-6 text-center">Carregando...</p> : inventarios.length === 0 ? (
                <p className="text-sm text-subtle py-6 text-center">Nenhum inventário ainda.</p>
              ) : (
                <div className="space-y-2">
                  {inventarios.map(i => {
                    const p = i.total_itens ? (i.contados || 0) / i.total_itens : 0;
                    return (
                      <button key={i.id} onClick={() => abrir(i.id)} className="w-full text-left border border-line hover:border-accent rounded-lg p-3 flex flex-col md:flex-row md:items-center gap-2 md:gap-4">
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-title">#{i.id} · {i.nome}</p>
                          <p className="text-[11px] text-muted">
                            <span className={`font-semibold px-1.5 py-0.5 rounded-full mr-1 ${corSeloEmpresa(i.empresa_id)}`}>{nomeEmpresa(i.empresa_id)}</span>
                            {i.local ? `local ${i.local} · ` : ''}{i.categorias?.length ? `${i.categorias.length} categoria(s) · ` : 'todas as categorias · '}
                            aberto por {i.criado_por} em {new Date(i.criado_em).toLocaleDateString('pt-BR')}
                          </p>
                        </div>
                        <div className="w-full md:w-48">
                          <div className="h-2 bg-surface-muted rounded-full overflow-hidden"><div className="h-full bg-accent" style={{ width: `${p * 100}%` }} /></div>
                          <p className="text-[11px] text-muted mt-1">{i.contados}/{i.total_itens} contados</p>
                        </div>
                        <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset self-start md:self-center ${i.status === 'ABERTO' ? 'bg-blue-50 text-blue-700 ring-blue-200' : i.status === 'CONCLUIDO' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-surface-alt text-muted ring-line'}`}>{i.status === 'ABERTO' ? 'Em contagem' : i.status === 'CONCLUIDO' ? 'Concluído' : 'Cancelado'}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ===================== DETALHE ===================== */}
          {inv && (
            <>
              <div className="bg-surface rounded-xl border border-line shadow-sm p-4 md:p-6">
                <div className="flex flex-col md:flex-row justify-between items-start gap-3">
                  <div>
                    <h1 className="text-xl font-semibold text-title">#{inv.id} · {inv.nome}</h1>
                    <p className="text-xs text-muted">
                      <span className={`font-semibold px-1.5 py-0.5 rounded-full mr-1 text-[11px] ${corSeloEmpresa(inv.empresa_id)}`}>{nomeEmpresa(inv.empresa_id)}</span>
                      {inv.local ? `Local ${inv.local}` : 'Todos os locais'} · {inv.categorias?.length ? inv.categorias.join(', ') : 'todas as categorias'}
                    </p>
                    {inv.status === 'CONCLUIDO' && inv.resumo_aplicacao && (
                      <p className="text-xs text-emerald-700 font-semibold mt-1">Concluído por {inv.concluido_por} em {new Date(inv.concluido_em!).toLocaleString('pt-BR')}: {inv.resumo_aplicacao.saldosAjustados} saldo(s) ajustado(s), {inv.resumo_aplicacao.extraviados} extraviado(s), {inv.resumo_aplicacao.naoContados} não contado(s).</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={exportar} className={botaoCls('secundario', 'sm')}><Icone emoji="⬇" /> Excel</button>
                    {aberto && <button onClick={cancelar} className={botaoCls('secundario', 'sm')}>Cancelar</button>}
                    {aberto && <button onClick={() => setModalConcluir(true)} className={botaoCls('sucesso', 'sm')}><Icone emoji="✔" /> Concluir e aplicar</button>}
                  </div>
                </div>
                <div className="mt-3">
                  <div className="h-2.5 bg-surface-muted rounded-full overflow-hidden"><div className="h-full bg-accent" style={{ width: `${progresso * 100}%` }} /></div>
                  <p className="text-[11px] text-muted mt-1">{contados.length} de {itens.length} produtos contados · {comDif.length} com diferença · {pecas.length} etiqueta(s) lida(s)</p>
                </div>
              </div>

              <div className="flex rounded-lg border border-line-strong overflow-hidden bg-surface">
                {([['contar', '🔢 Contar'], ['qr', '📷 Patrimônios'], ['divergencias', `⚠ Divergências (${comDif.length + naoLidos.length + desconhecidos.length})`]] as [Aba, string][]).map(([a, r]) => (
                  <button key={a} onClick={() => setAba(a)} className={`flex-1 py-3 text-xs font-semibold ${aba === a ? 'bg-navy text-white' : 'text-muted'}`}>{comIcones(r)}</button>
                ))}
              </div>

              {/* ---------- CONTAR ---------- */}
              {aba === 'contar' && (
                <div className="bg-surface rounded-xl border border-line shadow-sm p-3 md:p-5 space-y-3">
                  <div className="flex flex-wrap gap-2 items-center">
                    <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto ou código..." className="text-sm flex-1 min-w-[180px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    <select value={categoria} onChange={e => setCategoria(e.target.value)} className="text-[13px] max-w-[180px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                      <option value="">Todas as categorias</option>
                      {categoriasInv.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <select value={filtro} onChange={e => setFiltro(e.target.value as any)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                      <option value="pendentes">Não contados</option><option value="contados">Contados</option><option value="todos">Todos</option>
                    </select>
                    <label className="flex items-center gap-1.5 text-[12px] font-medium text-muted"><input type="checkbox" checked={cega} onChange={e => setCega(e.target.checked)} />Contagem cega</label>
                  </div>
                  {cega && <p className="text-[11px] text-subtle">Contagem cega: o esperado fica escondido para não influenciar quem conta (desmarque para ver).</p>}
                  <div className="divide-y divide-surface-muted">
                    {visiveis.length === 0 && <p className="text-sm text-subtle py-6 text-center">Nada aqui.</p>}
                    {visiveis.slice(0, 300).map(i => (
                      <div key={i.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-sm text-title">{i.nome}</p>
                          <p className="text-[11px] text-subtle">
                            {[i.codigo, i.unidade, i.categoria].filter(Boolean).join(' · ')}
                            {!cega && <> · esperado <strong>{fmt(esperado(i))}</strong>{i.em_locacao ? ` (saldo ${fmt(i.saldo_sistema)} − ${fmt(i.em_locacao)} em locação)` : ''}</>}
                            {i.contado_por && <span className="text-emerald-700 font-semibold"> · contado por {i.contado_por}</span>}
                          </p>
                        </div>
                        {i.controle === 'INDIVIDUAL' ? (
                          <button onClick={() => setAba('qr')} className={`${botaoCls('secundario', 'sm')} whitespace-nowrap`}>
                            {i.contado ?? 0} lida(s) · ler QR
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <input value={edicao[i.id] ?? (i.contado === null ? '' : String(i.contado).replace('.', ','))}
                              onChange={e => setEdicao(x => ({ ...x, [i.id]: e.target.value }))}
                              onKeyDown={e => { if (e.key === 'Enter') salvarContagem(i); }}
                              disabled={!aberto} inputMode="decimal" placeholder="qtd"
                              className={`w-24 border-2 rounded-lg px-3 py-2 text-lg font-semibold text-right ${i.contado !== null && edicao[i.id] === undefined ? 'border-emerald-300 bg-emerald-50' : 'border-line-strong'}`} />
                            {aberto && edicao[i.id] !== undefined && <button onClick={() => salvarContagem(i)} className={botaoCls('primario', 'sm')}>OK</button>}
                          </div>
                        )}
                      </div>
                    ))}
                    {visiveis.length > 300 && <p className="text-[11px] text-subtle pt-2">Mostrando 300 de {visiveis.length} — use a busca ou a categoria.</p>}
                  </div>
                </div>
              )}

              {/* ---------- PATRIMÔNIOS (QR) ---------- */}
              {aba === 'qr' && (
                <div className="bg-surface rounded-xl border border-line shadow-sm p-3 md:p-5 space-y-3">
                  {aberto ? <LeitorQR onLer={lerQR} /> : <p className="text-xs text-muted">Inventário encerrado — só consulta.</p>}
                  {msgQR && <p className={`text-sm font-semibold rounded-lg p-3 border ${msgQR.tipo === 'ok' ? 'bg-green-50 border-green-200 text-green-700' : msgQR.tipo === 'aviso' ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-red-50 border-red-200 text-red-700'}`}>{msgQR.texto}</p>}
                  <div className="grid md:grid-cols-2 gap-4">
                    <div>
                      <p className="text-[12px] font-medium text-muted mb-1">Por produto (lidas / esperadas no depósito)</p>
                      <ul className="text-xs divide-y divide-surface-muted border border-line rounded-lg max-h-80 overflow-y-auto">
                        {itens.filter(i => i.controle === 'INDIVIDUAL').map(i => {
                          const c = i.contado || 0, e = esperado(i);
                          return (
                            <li key={i.id} className="flex justify-between px-3 py-2 gap-2">
                              <span className="truncate">{i.nome}</span>
                              <span className={`font-semibold whitespace-nowrap ${c === e ? 'text-emerald-700' : c > e ? 'text-blue-700' : 'text-title'}`}>{c} / {fmt(e)}</span>
                            </li>
                          );
                        })}
                        {!itens.some(i => i.controle === 'INDIVIDUAL') && <li className="px-3 py-3 text-subtle">Nenhum produto por patrimônio neste inventário.</li>}
                      </ul>
                    </div>
                    <div>
                      <p className="text-[12px] font-medium text-muted mb-1">Últimas leituras ({pecas.length})</p>
                      <ul className="text-xs divide-y divide-surface-muted border border-line rounded-lg max-h-80 overflow-y-auto">
                        {[...pecas].reverse().slice(0, 100).map(p => (
                          <li key={p.id} className="flex justify-between px-3 py-1.5 gap-2">
                            <span className={p.patrimonio_id ? 'font-semibold text-title' : 'font-semibold text-amber-700'}>{p.numero || p.codigo}{!p.patrimonio_id && ' (desconhecido)'}</span>
                            <span className="text-subtle whitespace-nowrap">{p.lido_por}{aberto && <button onClick={() => removerPeca(p)} className="ml-2 text-red-400 font-semibold">desfazer</button>}</span>
                          </li>
                        ))}
                        {pecas.length === 0 && <li className="px-3 py-3 text-subtle">Nenhuma leitura.</li>}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* ---------- DIVERGÊNCIAS ---------- */}
              {aba === 'divergencias' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="bg-surface p-4 rounded-xl border border-line"><p className="text-xl font-semibold text-title">{comDif.filter(l => l.diferenca < 0).length}</p><p className="text-[12px] font-medium text-muted">Produtos com falta</p></div>
                    <div className="bg-surface p-4 rounded-xl border border-line"><p className="text-xl font-semibold text-title">{comDif.filter(l => l.diferenca > 0).length}</p><p className="text-[12px] font-medium text-muted">Produtos com sobra</p></div>
                    <div className="bg-surface p-4 rounded-xl border border-line"><p className={`text-xl font-semibold ${valorDif < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{formatarMoeda(valorDif)}</p><p className="text-[12px] font-medium text-muted">Diferença em valor (reposição)</p></div>
                    <div className="bg-surface p-4 rounded-xl border border-line"><p className="text-xl font-semibold text-amber-600">{itens.length - contados.length}</p><p className="text-[12px] font-medium text-muted">Ainda não contados</p></div>
                  </div>
                  <div className="bg-surface rounded-xl border border-line shadow-sm p-3 md:p-5">
                    <label className="flex items-center gap-2 text-[12px] font-medium text-muted mb-2"><input type="checkbox" checked={soDiferenca} onChange={e => setSoDiferenca(e.target.checked)} />Só com diferença</label>
                    <div className="overflow-x-auto">
                      <table className={tab.tabela}>
                        <thead><tr className={tab.cabecalho}>
                          <th className={tab.th}>Produto</th><th className={`${tab.th} text-right`}>Saldo</th><th className={`${tab.th} text-right`}>Em locação</th><th className={`${tab.th} text-right`}>Esperado</th><th className={`${tab.th} text-right`}>Contado</th><th className={`${tab.th} text-right`}>Diferença</th><th className={`${tab.th} text-right`}>Valor</th>
                        </tr></thead>
                        <tbody>
                          {(soDiferenca ? comDif : linhasDiv).sort((a, b) => Math.abs(b.diferenca * (b.valor_unitario || 1)) - Math.abs(a.diferenca * (a.valor_unitario || 1))).map(l => (
                            <tr key={l.id} className={tab.linha}>
                              <td className="px-3 py-2"><p className="font-semibold text-title">{l.nome}</p><p className="text-[11px] text-subtle">{[l.codigo, l.contado_por].filter(Boolean).join(' · ')}</p></td>
                              <td className="px-3 py-2 text-right">{fmt(l.saldo_sistema)}</td>
                              <td className="px-3 py-2 text-right text-muted">{fmt(l.em_locacao)}</td>
                              <td className="px-3 py-2 text-right">{fmt(l.esperado)}</td>
                              <td className="px-3 py-2 text-right font-semibold">{fmt(l.contado || 0)}</td>
                              <td className={`p-2 text-right font-semibold ${l.diferenca < 0 ? 'text-red-600' : l.diferenca > 0 ? 'text-blue-700' : 'text-subtle'}`}>{l.diferenca > 0 ? '+' : ''}{fmt(l.diferenca)}</td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">{l.valor_unitario ? formatarMoeda(l.diferenca * l.valor_unitario) : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  {(naoLidos.length > 0 || desconhecidos.length > 0) && (
                    <div className="bg-surface rounded-xl border border-line shadow-sm p-3 md:p-5 grid md:grid-cols-2 gap-4 text-xs">
                      <div>
                        <p className="text-[11px] font-semibold text-red-600 mb-1">Patrimônios não lidos ({naoLidos.length})</p>
                        <p className="text-[11px] text-subtle mb-1">Se o produto tem peças em locação, parte deles pode estar com cliente.</p>
                        <ul className="max-h-60 overflow-y-auto divide-y divide-surface-muted">
                          {naoLidos.map(e => <li key={e.id} className="py-1"><strong>{e.numero_patrimonio}</strong> · {itens.find(i => i.produto_id === e.produto_id)?.nome}{e.situacao === 'MANUTENCAO' && <span className="text-blue-600"> · em manutenção (pode estar no conserto)</span>}{(emLocacaoPorProduto.get(e.produto_id) || 0) > 0 && <span className="text-amber-600"> · produto com peças em locação</span>}</li>)}
                        </ul>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-amber-700 mb-1">Códigos desconhecidos ({desconhecidos.length})</p>
                        <p className="text-[11px] text-subtle mb-1">Etiqueta lida que não é de nenhum patrimônio — cadastre em Equipamentos de Locação.</p>
                        <ul className="max-h-60 overflow-y-auto divide-y divide-surface-muted">{desconhecidos.map(d => <li key={d.id} className="py-1 font-semibold">{d.codigo}</li>)}</ul>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* ---------- MODAL NOVO ---------- */}
      <Modal open={modalNovo} onClose={() => setModalNovo(false)} title="Novo inventário"
        footer={<div className="flex justify-end gap-2">
          <button onClick={() => setModalNovo(false)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
          <button onClick={criar} disabled={criando} className={botaoCls('primario', 'sm')}>{criando ? 'Abrindo...' : 'Abrir inventário'}</button>
        </div>}>
        <p className="text-xs text-muted">Ao abrir, o sistema congela o saldo atual e o que está em locação de cada produto do escopo. A contagem é comparada com isso.</p>
        <div><label className={labelCls}>Nome</label><input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} className={inputCls} /></div>
        {empresas.length > 1 && (
          <div><label className={labelCls}>Empresa</label>
            <select value={novo.empresa_id} onChange={e => setNovo({ ...novo, empresa_id: Number(e.target.value) })} className={inputCls}>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select>
          </div>
        )}
        <div><label className={labelCls}>Local (opcional)</label>
          <select value={novo.local} onChange={e => setNovo({ ...novo, local: e.target.value })} className={inputCls}>
            <option value="">Todos os locais</option>{locaisDisp.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls}>Categorias (vazio = todas)</label>
          <input value={novo.buscaCat} onChange={e => setNovo({ ...novo, buscaCat: e.target.value })} placeholder="Filtrar categorias..." className={`${inputCls} mb-2`} />
          <div className="max-h-48 overflow-y-auto border border-line rounded-lg p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
            {categoriasDisp.filter(c => c.toLowerCase().includes(novo.buscaCat.toLowerCase())).map(c => (
              <label key={c} className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={novo.categorias.includes(c)} onChange={e => setNovo({ ...novo, categorias: e.target.checked ? [...novo.categorias, c] : novo.categorias.filter(x => x !== c) })} />{c}
              </label>
            ))}
          </div>
          {novo.categorias.length > 0 && <p className="text-[11px] text-muted mt-1">{novo.categorias.length} selecionada(s)</p>}
        </div>
      </Modal>

      {/* ---------- MODAL CONCLUIR ---------- */}
      <Modal open={modalConcluir} onClose={() => setModalConcluir(false)} title="Concluir e aplicar inventário"
        footer={<div className="flex justify-end gap-2">
          <button onClick={() => setModalConcluir(false)} className={botaoCls('secundario', 'sm')}>Voltar</button>
          <button onClick={concluir} disabled={concluindo} className={botaoCls('sucesso', 'sm')}>{concluindo ? 'Aplicando...' : 'Concluir e aplicar'}</button>
        </div>}>
        <ul className="text-sm space-y-1">
          <li><strong>{contados.length}</strong> produto(s) contado(s) — os de quantidade passam a ter saldo = contado + em locação.</li>
          <li><strong>{itens.length - contados.length}</strong> não contado(s) — ficam como estão.</li>
          <li><strong>{comDif.length}</strong> com diferença · {formatarMoeda(valorDif)} em valor de reposição.</li>
          <li><strong>{naoLidos.length}</strong> patrimônio(s) não lido(s) · <strong>{desconhecidos.length}</strong> código(s) desconhecido(s).</li>
        </ul>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={marcarExtraviados} onChange={e => setMarcarExtraviados(e.target.checked)} className="mt-1" />
          <span>Marcar como <strong>Extraviado</strong> os patrimônios <strong>ativos</strong> não lidos de produtos sem nada em locação (não são marcados os de produtos com peças em locação — podem estar com cliente — nem os em manutenção — podem estar no conserto).</span>
        </label>
        {inv && !empresas.find(e => e.id === inv.empresa_id)?.congelada && (
          <p className="text-xs bg-red-50 border border-red-200 text-red-800 rounded-lg p-3"><strong>Fase paralela — isto é ensaio.</strong> Enquanto {nomeEmpresa(inv.empresa_id)} não virar a chave, o que está com cliente pelo P2S <strong>não aparece em &quot;em locação&quot;</strong>: concluir agora tira esses itens do saldo. O inventário que vale é o da virada (Parâmetros › Virada da chave, Passo 4), aberto depois de migrar as OS.</p>
        )}
      </Modal>
    </div>
  );
}
