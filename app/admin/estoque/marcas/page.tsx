"use client";

// app/admin/estoque/marcas/page.tsx
// Visão somente-leitura das marcas já presentes no catálogo de Produtos
// (sincronizado do PrimeStart em /admin/estoque/produtos) — sem tabela
// própria, sem sincronização própria. Agrupa `produtos.marca_nome` no
// client (catálogo pequeno, ~500 registros) e permite abrir a lista de
// produtos de uma marca reaproveitando as mesmas colunas/modal de detalhe
// da tela de Produtos.
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../../lib/supabase';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface ProdutoGrid {
  id: number;
  codigo: number | null;
  codigo_formatado: string | null;
  nome_item: string | null;
  categoria_nome: string | null;
  modelo: string | null;
  unidade: string | null;
  habilitado_para_locacao: boolean;
  habilitado_para_venda: boolean;
}

interface Marca {
  nome: string;
  qtdProdutos: number;
}

const CAMPOS_JA_EXIBIDOS = new Set([
  'id', 'p2s_oid', 'created_at', 'updated_at', 'precos', 'estoques',
  'nome_item', 'codigo', 'codigo_formatado', 'categoria_nome', 'sub_categoria_nome', 'marca_nome',
  'categoria', 'sub_categoria', 'marca',
]);

const humanizar = (campo: string): string =>
  campo.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const formatarValor = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  return String(v);
};

export default function MarcasPage() {
  const { authLoading, acessoNegado, erro, tentarNovamente } = usePageAccess();

  const [marcas, setMarcas] = useState<Marca[]>([]);
  const [listaLoading, setListaLoading] = useState(false);
  const [listaErro, setListaErro] = useState('');
  const [buscaMarca, setBuscaMarca] = useState('');

  const [marcaSelecionada, setMarcaSelecionada] = useState<string | null>(null);
  const [produtosMarca, setProdutosMarca] = useState<ProdutoGrid[]>([]);
  const [produtosLoading, setProdutosLoading] = useState(false);

  const [produtoSelecionado, setProdutoSelecionado] = useState<Record<string, unknown> | null>(null);
  const [detalheLoading, setDetalheLoading] = useState(false);

  useEffect(() => {
    if (authLoading || acessoNegado) return;

    (async () => {
      setListaLoading(true);
      setListaErro('');
      const { data, error } = await supabase.from('produtos').select('marca_nome').not('marca_nome', 'is', null);
      if (error) {
        setListaErro(error.message);
        setMarcas([]);
      } else {
        const contagem = new Map<string, number>();
        (data || []).forEach(p => {
          const nome = (p.marca_nome as string) || '';
          if (!nome) return;
          contagem.set(nome, (contagem.get(nome) || 0) + 1);
        });
        const lista = [...contagem.entries()]
          .map(([nome, qtdProdutos]) => ({ nome, qtdProdutos }))
          .sort((a, b) => a.nome.localeCompare(b.nome));
        setMarcas(lista);
      }
      setListaLoading(false);
    })();
  }, [authLoading, acessoNegado]);

  const marcasFiltradas = useMemo(() => {
    const termo = buscaMarca.trim().toLowerCase();
    if (!termo) return marcas;
    return marcas.filter(m => m.nome.toLowerCase().includes(termo));
  }, [marcas, buscaMarca]);

  const abrirMarca = async (nome: string) => {
    setMarcaSelecionada(nome);
    setProdutosLoading(true);
    setProdutosMarca([]);
    const { data, error } = await supabase
      .from('produtos')
      .select('id, codigo, codigo_formatado, nome_item, categoria_nome, modelo, unidade, habilitado_para_locacao, habilitado_para_venda')
      .eq('marca_nome', nome)
      .order('nome_item', { ascending: true });
    if (!error) setProdutosMarca(data || []);
    setProdutosLoading(false);
  };

  const abrirDetalheProduto = async (id: number) => {
    setDetalheLoading(true);
    setProdutoSelecionado(null);
    const { data, error } = await supabase.from('produtos').select('*').eq('id', id).single();
    if (!error && data) setProdutoSelecionado(data as Record<string, unknown>);
    setDetalheLoading(false);
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Marcas." voltarPara="/admin/estoque" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-6xl"><CabecalhoPagina titulo="Marcas" descricao="Marcas dos produtos sincronizados do PrimeStart, agrupadas com a contagem de itens de cada uma."
          acoes={marcaSelecionada ? <button onClick={() => setMarcaSelecionada(null)} className={botaoCls('secundario')}>← Voltar às marcas</button> : undefined} /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-6xl mx-auto space-y-6">

          {!marcaSelecionada ? (
            <div className="bg-white rounded-xl border border-line shadow-sm p-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                <h2 className="text-base font-semibold text-navy">Marcas</h2>
                <span className="text-xs font-medium text-muted">
                  {marcas.length} marca(s)
                </span>
              </div>

              <input
                type="text"
                value={buscaMarca}
                onChange={(e) => setBuscaMarca(e.target.value)}
                placeholder="Buscar marca..."
                className="w-full border border-line rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-accent"
              />

              {listaErro && <p className="mb-3 text-sm font-semibold text-red-600"><Icone emoji="⚠" /> {listaErro}</p>}

              {listaLoading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin"></div>
                </div>
              ) : marcasFiltradas.length === 0 ? (
                <p className="p-6 text-center text-subtle font-semibold text-xs">Nenhuma marca encontrada.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {marcasFiltradas.map(m => (
                    <button
                      key={m.nome}
                      onClick={() => abrirMarca(m.nome)}
                      className="text-left bg-surface-alt hover:bg-canvas border border-line hover:border-accent rounded-lg p-4 transition-colors"
                    >
                      <p className="font-bold text-navy text-sm truncate">{m.nome}</p>
                      <p className="text-xs text-muted font-medium mt-1">{m.qtdProdutos} produto(s)</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-line shadow-sm p-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                <h2 className="text-base font-semibold text-navy">{marcaSelecionada}</h2>
                <span className="text-xs font-medium text-muted">
                  {produtosMarca.length} produto(s)
                </span>
              </div>

              <div className="overflow-x-auto max-h-[28rem] border border-line rounded-lg relative min-h-[120px]">
                {produtosLoading && (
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
                      <th className={tab.th}>Modelo</th>
                      <th className={tab.th}>Un.</th>
                      <th className={tab.th}>Locação</th>
                      <th className={tab.th}>Venda</th>
                    </tr>
                  </thead>
                  <tbody>
                    {produtosMarca.length === 0 && !produtosLoading ? (
                      <tr>
                        <td colSpan={7} className="p-6 text-center text-subtle font-semibold text-xs">
                          Nenhum produto encontrado.
                        </td>
                      </tr>
                    ) : (
                      produtosMarca.map((p) => (
                        <tr key={p.id} className="border-t border-line hover:bg-surface-alt cursor-pointer" onClick={() => abrirDetalheProduto(p.id)}>
                          <td className="px-3 py-2 font-mono">{p.codigo_formatado || p.codigo || '—'}</td>
                          <td className="px-3 py-2 font-semibold">{p.nome_item || '—'}</td>
                          <td className="px-3 py-2">{p.categoria_nome || '—'}</td>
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
            </div>
          )}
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
    </div>
  );
}
