"use client";

import { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { registrarLogAuditoria } from '../../../actions';
import { sincronizarProdutosP2sAction, buscarUltimaSincronizacaoProdutosAction } from './actions';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import UltimaSincronizacaoInfo from '../../../components/ui/UltimaSincronizacaoInfo';
import type { UltimaSincronizacao } from '../../../lib/syncLog';
import FormProduto, { type CatalogoCategorias } from './FormProduto';
import { contextoCadastroProdutoAction } from './actions-cadastro';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface ProdutoGrid {
  id: number;
  codigo: number | null;
  codigo_formatado: string | null;
  nome_item: string | null;
  categoria_nome: string | null;
  marca_nome: string | null;
  modelo: string | null;
  unidade: string | null;
  habilitado_para_locacao: boolean;
  habilitado_para_venda: boolean;
  peso_unitario: number | null;
  origem: string | null;
}

interface PrecoItem { tabela: string | null; preco: number | null; }
interface EstoqueItem { estoque: string | null; custo_medio: number | null; localizacao: string | null; }

// Registro completo (todas as ~115 colunas) — usado só no modal de detalhe.
type ProdutoCompleto = Record<string, unknown> & { precos: PrecoItem[] | null; estoques: EstoqueItem[] | null };

const TAMANHO_PAGINA = 50;

// Campos que já têm exibição dedicada no modal (cabeçalho + tabelas) —
// não repetir na lista genérica "Demais atributos".
const CAMPOS_JA_EXIBIDOS = new Set([
  'id', 'p2s_oid', 'created_at', 'updated_at', 'precos', 'estoques',
  'nome_item', 'codigo', 'codigo_formatado', 'categoria_nome', 'sub_categoria_nome', 'marca_nome',
  'categoria', 'sub_categoria', 'marca',
]);

// snake_case -> Rótulo Legível, só pra exibição (não muda o nome real da coluna).
const humanizar = (campo: string): string =>
  campo.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const formatarValor = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  return String(v);
};

const formatarMoeda = (v: number | null): string =>
  v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function ProdutosPage() {
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [sincronizando, setSincronizando] = useState(false);
  const [feedback, setFeedback] = useState<{ show: boolean; msg: string; tipo: 'success' | 'error' }>({ show: false, msg: '', tipo: 'success' });

  const [produtosGrid, setProdutosGrid] = useState<ProdutoGrid[]>([]);
  const [gridLoading, setGridLoading] = useState(false);
  const [gridErro, setGridErro] = useState('');
  const [filtroTexto, setFiltroTexto] = useState('');
  const [filtroDisponibilidade, setFiltroDisponibilidade] = useState<'todos' | 'locacao' | 'venda'>('todos');
  const [pagina, setPagina] = useState(0);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [refreshGrid, setRefreshGrid] = useState(0);
  // Cadastro próprio (2026-11-23): novo/editar em FormProduto (montado só quando abre).
  const [formAberto, setFormAberto] = useState(false);
  const [formId, setFormId] = useState<number | null>(null);
  const [cadCtx, setCadCtx] = useState<CatalogoCategorias & { sistemaOrigem: boolean }>({ sistemaOrigem: false, categorias: [], marcas: [] });
  const abrirCadastro = (id: number | null) => { setFormId(id); setFormAberto(true); };

  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;
    let vivo = true;
    contextoCadastroProdutoAction(accessToken).then(r => { if (vivo && r.ok) setCadCtx(r.info); });
    return () => { vivo = false; };
  }, [authLoading, acessoNegado, accessToken, refreshGrid]);

  const [produtoSelecionado, setProdutoSelecionado] = useState<ProdutoCompleto | null>(null);
  const [detalheLoading, setDetalheLoading] = useState(false);

  const [ultimaSync, setUltimaSync] = useState<UltimaSincronizacao | null>(null);
  const [ultimaSyncLoading, setUltimaSyncLoading] = useState(true);

  const carregarUltimaSync = async () => {
    setUltimaSyncLoading(true);
    const res = await buscarUltimaSincronizacaoProdutosAction(accessToken);
    if (res.ok) setUltimaSync(res.info);
    setUltimaSyncLoading(false);
  };

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    carregarUltimaSync();
  }, [authLoading, acessoNegado]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;

    const handle = setTimeout(async () => {
      setGridLoading(true);
      setGridErro('');

      let query = supabase
        .from('produtos')
        .select('id, codigo, codigo_formatado, nome_item, categoria_nome, marca_nome, modelo, unidade, habilitado_para_locacao, habilitado_para_venda, peso_unitario, origem', { count: 'exact' })
        .order('codigo_formatado', { ascending: true })
        .range(pagina * TAMANHO_PAGINA, pagina * TAMANHO_PAGINA + TAMANHO_PAGINA - 1);

      if (filtroDisponibilidade === 'locacao') query = query.eq('habilitado_para_locacao', true);
      else if (filtroDisponibilidade === 'venda') query = query.eq('habilitado_para_venda', true);

      // vírgula e parênteses quebram o filtro do PostgREST
      const texto = filtroTexto.replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      if (texto) {
        const termo = `%${texto}%`;
        query = query.or(`nome_item.ilike.${termo},codigo_formatado.ilike.${termo},marca_nome.ilike.${termo},categoria_nome.ilike.${termo},modelo.ilike.${termo}`);
      }

      const { data, error, count } = await query;
      if (error) {
        setGridErro(error.message);
        setProdutosGrid([]);
      } else {
        setProdutosGrid(data || []);
        setTotalRegistros(count || 0);
      }
      setGridLoading(false);
    }, 300);

    return () => clearTimeout(handle);
  }, [authLoading, acessoNegado, pagina, filtroDisponibilidade, filtroTexto, refreshGrid]);

  const sincronizarViaApi = async () => {
    setSincronizando(true);
    setFeedback({ show: false, msg: '', tipo: 'success' });
    try {
      const res = await sincronizarProdutosP2sAction({}, accessToken);
      if (!res.ok) {
        setFeedback({ show: true, tipo: 'error', msg: `Falha ao sincronizar com o PrimeStart: ${res.erro}` });
        return;
      }
      await registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'SINCRONIZOU PRODUTOS VIA API (P2S)',
        setor: 'OPERACIONAL',
        equipamento_nome: `${res.info.processados} registro(s)`,
      });
      setFeedback({ show: true, tipo: 'success', msg: `${res.info.processados} produto(s) sincronizado(s) direto do PrimeStart (${res.info.totalEncontradas} no catálogo).` });
      setPagina(0);
      setRefreshGrid(v => v + 1);
      carregarUltimaSync();
    } finally {
      setSincronizando(false);
    }
  };

  const abrirDetalhe = async (id: number) => {
    setDetalheLoading(true);
    setProdutoSelecionado(null);
    const { data, error } = await supabase.from('produtos').select('*').eq('id', id).single();
    if (!error && data) setProdutoSelecionado(data as ProdutoCompleto);
    setDetalheLoading(false);
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Produtos." voltarPara="/admin/estoque" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-6xl"><CabecalhoPagina titulo="Produtos" descricao="Catálogo de produtos sincronizado direto do PrimeStart (P2S) — todos os atributos, preços por tabela e estoque por local." /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-6xl mx-auto space-y-6">

          <div className="bg-white rounded-xl border border-line shadow-sm p-6">
            <h2 className="text-base font-semibold text-navy mb-1">Sincronizar via API</h2>
            {cadCtx.sistemaOrigem ? (
              <p className="text-xs text-muted mb-2">
                Desde a virada da chave o catálogo é do sistema: produtos novos são cadastrados aqui e a sincronização com o PrimeStart está desligada.
              </p>
            ) : (
              <>
                <p className="text-xs text-muted mb-4">
                  Puxa o catálogo de produtos direto do PrimeStart (produção). Enquanto o P2S for oficial ele manda no cadastro; o produto cadastrado aqui é unido ao do P2S (mesmo código ou mesmo nome) quando chegar de lá.
                </p>
                <button
                  onClick={sincronizarViaApi}
                  disabled={sincronizando}
                  className={botaoCls('sucesso', 'sm')}
                >
                  {sincronizando ? 'Sincronizando...' : <><Icone emoji="🔄" /> Sincronizar agora</>}
                </button>
              </>
            )}
            <UltimaSincronizacaoInfo info={ultimaSync} carregando={ultimaSyncLoading} />
          </div>

          {feedback.show && (
            <div className={`p-4 rounded-lg border font-semibold text-sm ${feedback.tipo === 'success' ? 'bg-green-50 border-green-200 text-green-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
              {feedback.tipo === 'success' ? <><Icone emoji="✅" /></> : <><Icone emoji="⚠" /></>} {feedback.msg}
            </div>
          )}

          <div className="bg-white rounded-xl border border-line shadow-sm p-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
              <h2 className="text-base font-semibold text-navy">Produtos</h2>
              <div className="flex items-center gap-3">
                <span className="text-xs font-medium text-muted">
                  {totalRegistros} registro(s)
                </span>
                <button onClick={() => abrirCadastro(null)} className={botaoCls('primario', 'sm')}>+ Novo produto</button>
              </div>
            </div>

            <div className="flex flex-col md:flex-row gap-3 mb-4">
              <input
                type="text"
                value={filtroTexto}
                onChange={(e) => { setFiltroTexto(e.target.value); setPagina(0); }}
                placeholder="Buscar por nome, código, marca, categoria ou modelo..."
                className="flex-1 border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
              <select
                value={filtroDisponibilidade}
                onChange={(e) => { setFiltroDisponibilidade(e.target.value as typeof filtroDisponibilidade); setPagina(0); }}
                className="border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <option value="todos">Todos</option>
                <option value="locacao">Habilitados p/ Locação</option>
                <option value="venda">Habilitados p/ Venda</option>
              </select>
            </div>

            {gridErro && (
              <p className="mb-3 text-sm font-semibold text-red-600"><Icone emoji="⚠" /> {gridErro}</p>
            )}

            <div className="overflow-x-auto max-h-96 border border-line rounded-lg relative min-h-[120px]">
              {gridLoading && (
                <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-10">
                  <div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin"></div>
                </div>
              )}
              <table className={tab.tabela}>
                <thead className="sticky top-0 z-10">
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Código</th>
                    <th className={tab.th}>Nome</th>
                    <th className={tab.th}>Categoria</th>
                    <th className={tab.th}>Marca</th>
                    <th className={tab.th}>Modelo</th>
                    <th className={tab.th}>Un.</th>
                    <th className={tab.th}>Locação</th>
                    <th className={tab.th}>Venda</th>
                  </tr>
                </thead>
                <tbody>
                  {produtosGrid.length === 0 && !gridLoading ? (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-subtle font-semibold text-xs">
                        Nenhum produto encontrado.
                      </td>
                    </tr>
                  ) : (
                    produtosGrid.map((p) => (
                      <tr key={p.id} className="border-t border-line hover:bg-surface-alt cursor-pointer" onClick={() => abrirCadastro(p.id)}>
                        <td className="px-3 py-2 font-mono">{p.codigo_formatado || p.codigo || '—'}</td>
                        <td className="px-3 py-2 font-semibold">
                          {p.nome_item || '—'}
                          {p.origem === 'SISTEMA' && <span className="ml-2 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-sky-100 text-sky-700">sistema</span>}
                          <button onClick={e => { e.stopPropagation(); abrirDetalhe(p.id); }} title="Ver todos os campos" className="ml-2 text-[11px] text-gray-400 hover:text-accent"><Icone emoji="🔍" /></button>
                        </td>
                        <td className="px-3 py-2">{p.categoria_nome || '—'}</td>
                        <td className="px-3 py-2">{p.marca_nome || '—'}</td>
                        <td className="px-3 py-2">{p.modelo || '—'}</td>
                        <td className="px-3 py-2">{p.unidade || '—'}</td>
                        <td className="px-3 py-2">{p.habilitado_para_locacao ? <span className="text-green-600 font-semibold">Sim</span> : '—'}</td>
                        <td className="px-3 py-2">{p.habilitado_para_venda ? <span className="text-green-600 font-semibold">Sim</span> : '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap justify-between items-center gap-2 mt-4">
              <button
                onClick={() => setPagina(p => Math.max(0, p - 1))}
                disabled={pagina === 0 || gridLoading}
                className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
              >
                <Icone emoji="⬅" /> Anterior
              </button>
              <span className="text-xs font-semibold text-muted">
                Página {totalRegistros === 0 ? 0 : pagina + 1} de {Math.max(1, Math.ceil(totalRegistros / TAMANHO_PAGINA))}
              </span>
              <button
                onClick={() => setPagina(p => p + 1)}
                disabled={(pagina + 1) * TAMANHO_PAGINA >= totalRegistros || gridLoading}
                className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
              >
                Próxima <Icone emoji="➡" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {(produtoSelecionado || detalheLoading) && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setProdutoSelecionado(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
            {detalheLoading ? (
              <p className="text-center text-muted font-semibold text-xs py-8">Carregando...</p>
            ) : produtoSelecionado && (
              <>
                <h2 className="text-base font-semibold text-navy mb-1">{String(produtoSelecionado.nome_item || '—')}</h2>
                <p className="text-[12px] text-gray-400 font-medium mb-4">
                  {String(produtoSelecionado.codigo_formatado || produtoSelecionado.codigo || '—')} · {String(produtoSelecionado.categoria_nome || '—')} · {String(produtoSelecionado.marca_nome || '—')}
                </p>

                {Array.isArray(produtoSelecionado.precos) && produtoSelecionado.precos.length > 0 && (
                  <div className="mb-4">
                    <h3 className="text-[11px] font-bold text-gray-500 mb-2">Preços por Tabela ({produtoSelecionado.precos.length})</h3>
                    <div className="border border-line rounded-lg overflow-hidden">
                      <table className={tab.tabela}>
                        <tbody>
                          {produtoSelecionado.precos.map((p, idx) => (
                            <tr key={idx} className="border-t border-line first:border-t-0">
                              <td className="px-3 py-2">{p.tabela || '—'}</td>
                              <td className="px-3 py-2 text-right font-semibold">{formatarMoeda(p.preco)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {Array.isArray(produtoSelecionado.estoques) && produtoSelecionado.estoques.length > 0 && (
                  <div className="mb-4">
                    <h3 className="text-[11px] font-bold text-gray-500 mb-2">Estoques ({produtoSelecionado.estoques.length})</h3>
                    <div className="border border-line rounded-lg overflow-hidden">
                      <table className={tab.tabela}>
                        <thead>
                          <tr className={tab.cabecalho}>
                            <th className={tab.th}>Estoque</th>
                            <th className={tab.th}>Localização</th>
                            <th className={`${tab.th} text-right`}>Custo Médio</th>
                          </tr>
                        </thead>
                        <tbody>
                          {produtoSelecionado.estoques.map((e, idx) => (
                            <tr key={idx} className="border-t border-line">
                              <td className="px-3 py-2">{e.estoque || '—'}</td>
                              <td className="px-3 py-2">{e.localizacao || '—'}</td>
                              <td className="px-3 py-2 text-right font-semibold">{formatarMoeda(e.custo_medio)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <h3 className="text-[11px] font-bold text-gray-500 mb-2">Demais atributos</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  {Object.entries(produtoSelecionado)
                    .filter(([campo, valor]) => !CAMPOS_JA_EXIBIDOS.has(campo) && valor !== null && valor !== '' && valor !== false)
                    .map(([campo, valor]) => (
                      <div key={campo} className="flex justify-between gap-2 border-b border-gray-100 py-1">
                        <span className="text-gray-400 font-semibold">{humanizar(campo)}</span>
                        <span className="text-right font-medium">{formatarValor(valor)}</span>
                      </div>
                    ))}
                </div>

                <button onClick={() => setProdutoSelecionado(null)} className="w-full mt-5 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold text-xs py-3 rounded-lg">
                  Fechar
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {formAberto && (
        <FormProduto
          key={formId ?? 'novo'}
          produtoId={formId}
          accessToken={accessToken}
          catalogo={cadCtx}
          onClose={() => setFormAberto(false)}
          onSalvo={() => { setFormAberto(false); setRefreshGrid(v => v + 1); }}
        />
      )}
    </div>
  );
}
