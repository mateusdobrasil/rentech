"use client";

// app/admin/estoque/marcas/page.tsx
// Cadastro próprio de marcas (2026-12-17), desvinculado do P2S: tabela
// produtos_marcas, botão "+ Nova marca", ativar/inativar e o aviso das marcas
// que aparecem em produtos sem cadastro. Abrir uma marca lista os produtos
// dela com o mesmo modal de detalhe da tela de Produtos.
import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../../lib/supabase';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { AcessoNegado, Aviso, botaoCls, CabecalhoPagina, CarregandoPagina, cls, Selo, tab } from '../../../components/ui/erp';
import Modal from '../../../components/ui/Modal';
import { useToast } from '../../../components/ui/NotificationProvider';
import { listarMarcasAction, criarMarcaAction, ativarMarcaAction, cadastrarMarcasDosProdutosAction } from './actions';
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
  id: number;
  nome: string;
  ativo: boolean;
  origem: 'SISTEMA' | 'P2S';
  criado_por: string | null;
  qtdProdutos: number;
}
const chaveMarca = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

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
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const toast = useToast();

  const [marcas, setMarcas] = useState<Marca[]>([]);
  const [semCadastro, setSemCadastro] = useState<{ nome: string; qtdProdutos: number }[]>([]);
  const [mostrarInativas, setMostrarInativas] = useState(false);
  const [novaAberta, setNovaAberta] = useState(false);
  const [novoNome, setNovoNome] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [recarregar, setRecarregar] = useState(0);
  const [listaLoading, setListaLoading] = useState(false);
  const [listaErro, setListaErro] = useState('');
  const [buscaMarca, setBuscaMarca] = useState('');

  const [marcaSelecionada, setMarcaSelecionada] = useState<Marca | null>(null);
  const [produtosMarca, setProdutosMarca] = useState<ProdutoGrid[]>([]);
  const [produtosLoading, setProdutosLoading] = useState(false);

  const [produtoSelecionado, setProdutoSelecionado] = useState<Record<string, unknown> | null>(null);
  const [detalheLoading, setDetalheLoading] = useState(false);

  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;

    (async () => {
      setListaLoading(true);
      setListaErro('');
      const r = await listarMarcasAction(accessToken);
      if (!r.ok) {
        setListaErro(r.erro || 'Erro ao carregar as marcas.');
        setMarcas([]); setSemCadastro([]);
      } else {
        setMarcas(r.info.marcas); setSemCadastro(r.info.semCadastro);
      }
      setListaLoading(false);
    })();
  }, [authLoading, acessoNegado, accessToken, recarregar]);

  const marcasFiltradas = useMemo(() => {
    const termo = buscaMarca.trim().toLowerCase();
    return marcas.filter(m => (mostrarInativas || m.ativo) && (!termo || m.nome.toLowerCase().includes(termo)));
  }, [marcas, buscaMarca, mostrarInativas]);
  const inativas = marcas.filter(m => !m.ativo).length;
  const parecida = useMemo(() => {
    const k = chaveMarca(novoNome.trim());
    return k.length >= 2 ? marcas.find(m => chaveMarca(m.nome) === k) || null : null;
  }, [novoNome, marcas]);

  const criar = async () => {
    setSalvando(true);
    const r = await criarMarcaAction(novoNome, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao cadastrar.', 'error');
    toast(`Marca ${r.info.nome} cadastrada.`, 'success');
    setNovaAberta(false); setNovoNome(''); setRecarregar(x => x + 1);
  };
  const cadastrarDosProdutos = async () => {
    setSalvando(true);
    const r = await cadastrarMarcasDosProdutosAction(accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast(`${r.info.cadastradas} marca(s) cadastrada(s).`, 'success');
    setRecarregar(x => x + 1);
  };
  const alternarAtiva = async (m: Marca) => {
    setSalvando(true);
    const r = await ativarMarcaAction(m.id, !m.ativo, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast(m.ativo ? 'Marca inativada — sai da lista do cadastro de produto.' : 'Marca reativada.', 'success');
    setMarcaSelecionada({ ...m, ativo: !m.ativo }); setRecarregar(x => x + 1);
  };

  const abrirMarca = async (m: Marca) => {
    const nome = m.nome;
    setMarcaSelecionada(m);
    setProdutosLoading(true);
    setProdutosMarca([]);
    const { data, error } = await supabase
      .from('produtos')
      .select('id, codigo, codigo_formatado, nome_item, categoria_nome, modelo, unidade, habilitado_para_locacao, habilitado_para_venda')
      .ilike('marca_nome', nome)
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
        <div className="mx-auto max-w-6xl"><CabecalhoPagina titulo="Marcas" descricao="Cadastro das marcas dos produtos, feito no próprio sistema (sem o P2S), com a contagem de itens de cada uma."
          acoes={marcaSelecionada
            ? <>
                <button disabled={salvando} onClick={() => alternarAtiva(marcaSelecionada)} className={botaoCls('secundario')}>{marcaSelecionada.ativo ? 'Inativar marca' : 'Reativar marca'}</button>
                <button onClick={() => setMarcaSelecionada(null)} className={botaoCls('secundario')}>← Voltar às marcas</button>
              </>
            : <button onClick={() => { setNovoNome(''); setNovaAberta(true); }} className={botaoCls('primario')}>+ Nova marca</button>} /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-6xl mx-auto space-y-6">

          {!marcaSelecionada ? (
            <div className="bg-surface rounded-xl border border-line shadow-sm p-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                <h2 className="text-base font-semibold text-title">Marcas</h2>
                <span className="flex items-center gap-3 text-xs font-medium text-muted">
                  {inativas > 0 && <label className="flex items-center gap-1"><input type="checkbox" checked={mostrarInativas} onChange={e => setMostrarInativas(e.target.checked)} /> mostrar inativas ({inativas})</label>}
                  {marcas.length - inativas} marca(s) ativa(s)
                </span>
              </div>

              <input
                type="text"
                value={buscaMarca}
                onChange={(e) => setBuscaMarca(e.target.value)}
                placeholder="Buscar marca..."
                className="w-full text-sm mb-4 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />

              {listaErro && <p className="mb-3 text-sm font-semibold text-red-600"><Icone emoji="⚠" /> {listaErro}</p>}

              {semCadastro.length > 0 && (
                <Aviso tom="alerta" className="mb-4" titulo={`${semCadastro.length} marca(s) usada(s) em produtos sem cadastro`}>
                  <span className="block text-xs">{semCadastro.slice(0, 12).map(m => `${m.nome} (${m.qtdProdutos})`).join(', ')}{semCadastro.length > 12 ? '…' : ''}</span>
                  <button disabled={salvando} onClick={cadastrarDosProdutos} className={`${botaoCls('secundario', 'sm')} mt-2`}>Cadastrar todas</button>
                </Aviso>
              )}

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
                      key={m.id}
                      onClick={() => abrirMarca(m)}
                      className={`text-left bg-surface-alt hover:bg-canvas border border-line hover:border-accent rounded-lg p-4 transition-colors ${m.ativo ? '' : 'opacity-60'}`}
                    >
                      <p className="font-bold text-title text-sm truncate">{m.nome}</p>
                      <p className="text-xs text-muted font-medium mt-1 flex items-center gap-1.5">{m.qtdProdutos} produto(s)
                        {m.origem === 'SISTEMA' ? <Selo tom="info">SISTEMA</Selo> : <Selo tom="neutro">P2S</Selo>}
                        {!m.ativo && <Selo tom="alerta">inativa</Selo>}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-surface rounded-xl border border-line shadow-sm p-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                <h2 className="text-base font-semibold text-title">{marcaSelecionada.nome}{!marcaSelecionada.ativo && <Selo tom="alerta" className="ml-2">inativa</Selo>}</h2>
                <span className="text-xs font-medium text-muted">
                  {produtosMarca.length} produto(s)
                </span>
              </div>

              <div className="overflow-x-auto max-h-[28rem] border border-line rounded-lg relative min-h-[120px]">
                {produtosLoading && (
                  <div className="absolute inset-0 bg-surface/70 flex items-center justify-center z-10">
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

      {novaAberta && (
        <Modal open onClose={() => setNovaAberta(false)} title="+ Nova marca" maxWidthClassName="max-w-md"
          footer={<div className="flex justify-end gap-2">
            <button onClick={() => setNovaAberta(false)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
            <button onClick={criar} disabled={salvando || novoNome.trim().length < 2 || !!parecida} className={botaoCls('primario', 'sm')}>{salvando ? 'Salvando...' : 'Cadastrar'}</button>
          </div>}>
          <div>
            <label className={cls.rotulo}>Nome da marca</label>
            <input autoFocus value={novoNome} onChange={e => setNovoNome(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && novoNome.trim().length >= 2 && !parecida) criar(); }} maxLength={80} placeholder="Ex.: SAMSUNG" className={cls.input} />
            <p className="text-[11px] text-muted mt-1">Fica em maiúsculas. Depois aparece na lista de marcas do cadastro de produto.</p>
            {parecida && <p className="text-xs text-red-600 font-semibold mt-2">Já existe a marca &quot;{parecida.nome}&quot;{parecida.ativo ? '' : ' (inativa — reative em vez de cadastrar de novo)'}.</p>}
          </div>
        </Modal>
      )}

      {(produtoSelecionado || detalheLoading) && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setProdutoSelecionado(null)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
            {detalheLoading ? (
              <p className="text-center text-muted font-semibold text-xs py-8">Carregando...</p>
            ) : produtoSelecionado && (
              <>
                <h2 className="text-base font-semibold text-title mb-1">{String(produtoSelecionado.nome_item || '—')}</h2>
                <p className="text-[12px] text-subtle font-medium mb-4">
                  {String(produtoSelecionado.codigo_formatado || produtoSelecionado.codigo || '—')} · {String(produtoSelecionado.categoria_nome || '—')} · {String(produtoSelecionado.marca_nome || '—')}
                </p>

                <h3 className="text-[11px] font-bold text-muted mb-2">Demais atributos</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  {Object.entries(produtoSelecionado)
                    .filter(([campo, valor]) => !CAMPOS_JA_EXIBIDOS.has(campo) && valor !== null && valor !== '' && valor !== false)
                    .map(([campo, valor]) => (
                      <div key={campo} className="flex justify-between gap-2 border-b border-line py-1">
                        <span className="text-subtle font-semibold">{humanizar(campo)}</span>
                        <span className="text-right font-medium">{formatarValor(valor)}</span>
                      </div>
                    ))}
                </div>

                <button onClick={() => setProdutoSelecionado(null)} className="w-full mt-5 bg-surface-muted hover:bg-line text-muted font-bold text-xs py-3 rounded-lg">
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
