"use client";

import { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { registrarLogAuditoria } from '../../../actions';
import { sincronizarParceirosP2sAction, sincronizarColaboradoresP2sAction, buscarColaboradoresAction, buscarColaboradorDetalheAction, buscarUltimaSincronizacaoParceirosAction, buscarUltimaSincronizacaoColaboradoresAction } from './actions';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import UltimaSincronizacaoInfo from '../../../components/ui/UltimaSincronizacaoInfo';
import FormParceiro from './FormParceiro';
import { contextoCadastroParceiroAction, listarRamosParceiroAction } from './actions-cadastro';
import type { UltimaSincronizacao } from '../../../lib/syncLog';
import { Abas, AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface ParceiroGrid {
  id: number;
  codigo_parceiro: number | null;
  nome_exibicao: string | null;
  nome_completo: string | null;
  cnpj: string | null;
  cpf: string | null;
  cidade1: string | null;
  estado1: string | null;
  telefone1: string | null;
  flag_cliente: boolean;
  flag_fornecedor: boolean;
  origem: string | null;
  ramos_ids?: number[] | null;
  contatos?: { nome: string | null; telefone: string | null; principal: boolean }[] | null;
}

interface ContatoItem { nome: string | null; cargo: string | null; departamento: string | null; telefone: string | null; email: string | null; principal: boolean; }
interface EnderecoItem { tipo: string | null; endereco_completo: string | null; cidade: string | null; estado: string | null; cep: string | null; observacoes: string | null; }

// Registro completo (todas as colunas) — usado só no modal de detalhe.
type ParceiroCompleto = Record<string, unknown> & { contatos: ContatoItem[] | null; enderecos: EnderecoItem[] | null };

interface ColaboradorGrid {
  id: number;
  codigo_colaborador: number | null;
  nome_exibicao: string | null;
  nome_completo: string | null;
  cpf: string | null;
  status_colaborador: string | null;
  data_admissao: string | null;
  telefone1: string | null;
  email1: string | null;
}

const TAMANHO_PAGINA = 50;

const CAMPOS_JA_EXIBIDOS_PARCEIRO = new Set([
  'id', 'p2s_oid', 'created_at', 'updated_at', 'contatos', 'enderecos',
  'nome_completo', 'nome_exibicao', 'codigo_parceiro', 'cnpj', 'cpf',
  'flag_cliente', 'flag_fornecedor', 'flag_transportadora', 'flag_vendedor_rep', 'flag_intermediador',
  'cidade1', 'estado1', 'telefone1',
]);

const CAMPOS_JA_EXIBIDOS_COLABORADOR = new Set([
  'id', 'p2s_oid', 'created_at', 'updated_at',
  'nome_completo', 'nome_exibicao', 'codigo_colaborador', 'status_colaborador',
  'funcao_padrao', 'funcao_padrao_nome', 'data_admissao',
]);

const humanizar = (campo: string): string =>
  campo.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const formatarValor = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  return String(v);
};

export default function ParceirosPage() {
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [abaAtiva, setAbaAtiva] = useState<'parceiros' | 'colaboradores'>('parceiros');

  // ---------------------------------------------------------------------
  // ABA PARCEIROS
  // ---------------------------------------------------------------------
  const [sincronizando, setSincronizando] = useState(false);
  const [feedback, setFeedback] = useState<{ show: boolean; msg: string; tipo: 'success' | 'error' }>({ show: false, msg: '', tipo: 'success' });

  const [parceirosGrid, setParceirosGrid] = useState<ParceiroGrid[]>([]);
  const [gridLoading, setGridLoading] = useState(false);
  const [gridErro, setGridErro] = useState('');
  const [filtroTexto, setFiltroTexto] = useState('');
  const [filtroTipo, setFiltroTipo] = useState<'todos' | 'cliente' | 'fornecedor'>('todos');
  // Ramo / serviço (.sql/Pendentes/parceiros_ramos.sql). Sem o SQL a lista funciona como antes.
  const [ramosCatalogo, setRamosCatalogo] = useState<{ id: number; nome: string }[] | null>(null);
  const [filtroRamo, setFiltroRamo] = useState('');
  const [pagina, setPagina] = useState(0);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [refreshGrid, setRefreshGrid] = useState(0);
  // Cadastro próprio (2026-11-23): novo/editar/carteira em FormParceiro.
  // atalho vindo de outras telas (ex.: ficha de reserva): /admin/comercial/parceiros?novo=1
  const [formAberto, setFormAberto] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('novo') === '1');
  const [formId, setFormId] = useState<number | null>(null);
  const [cadCtx, setCadCtx] = useState<{ sistemaOrigem: boolean; vendedores: { id: number; nome: string }[] }>({ sistemaOrigem: false, vendedores: [] });
  const abrirCadastro = (id: number | null) => { setFormId(id); setFormAberto(true); };

  const [parceiroSelecionado, setParceiroSelecionado] = useState<ParceiroCompleto | null>(null);
  const [detalheLoading, setDetalheLoading] = useState(false);

  const [ultimaSyncParceiros, setUltimaSyncParceiros] = useState<UltimaSincronizacao | null>(null);
  const [ultimaSyncParceirosLoading, setUltimaSyncParceirosLoading] = useState(true);

  const carregarUltimaSyncParceiros = async () => {
    setUltimaSyncParceirosLoading(true);
    const res = await buscarUltimaSincronizacaoParceirosAction(accessToken);
    if (res.ok) setUltimaSyncParceiros(res.info);
    setUltimaSyncParceirosLoading(false);
  };

  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;
    let vivo = true;
    contextoCadastroParceiroAction(accessToken).then(r => { if (vivo && r.ok) setCadCtx(r.info); });
    listarRamosParceiroAction(accessToken).then(r => { if (vivo) setRamosCatalogo(r.ok ? r.info.ramos : null); });
    return () => { vivo = false; };
  }, [authLoading, acessoNegado, accessToken]);

  useEffect(() => {
    if (authLoading || acessoNegado || abaAtiva !== 'parceiros') return;
    carregarUltimaSyncParceiros();
  }, [authLoading, acessoNegado, abaAtiva]);

  useEffect(() => {
    if (authLoading || acessoNegado || abaAtiva !== 'parceiros') return;

    const handle = setTimeout(async () => {
      setGridLoading(true);
      setGridErro('');

      let query = supabase
        .from('parceiros')
        .select(`id, codigo_parceiro, nome_exibicao, nome_completo, cnpj, cpf, cidade1, estado1, telefone1, flag_cliente, flag_fornecedor, origem, contatos${ramosCatalogo ? ', ramos_ids' : ''}`, { count: 'exact' })
        .order('codigo_parceiro', { ascending: true })
        .range(pagina * TAMANHO_PAGINA, pagina * TAMANHO_PAGINA + TAMANHO_PAGINA - 1);

      if (filtroTipo === 'cliente') query = query.eq('flag_cliente', true);
      else if (filtroTipo === 'fornecedor') query = query.eq('flag_fornecedor', true);
      if (ramosCatalogo && filtroRamo) query = query.contains('ramos_ids', [Number(filtroRamo)]);

      // Vírgula e parênteses quebram o filtro do PostgREST ("CLIENTE (X)" não achava nada).
      const texto = filtroTexto.replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim();
      if (texto) {
        // espaço = qualquer coisa no meio: "EXEMPLO MANUAL" acha "EXEMPLO (MANUAL)"
        const termo = `%${texto.replace(/ /g, '%')}%`;
        const digitos = texto.replace(/\D/g, '');
        const porDoc = digitos.length >= 5 ? `,cnpj_digitos.ilike.%${digitos}%,cpf_digitos.ilike.%${digitos}%` : '';
        query = query.or(`nome_exibicao.ilike.${termo},nome_completo.ilike.${termo},cnpj.ilike.${termo},cpf.ilike.${termo},cidade1.ilike.${termo}${porDoc}`);
      }

      const { data, error, count } = await query;
      if (error) {
        setGridErro(error.message);
        setParceirosGrid([]);
      } else {
        setParceirosGrid((data || []) as unknown as ParceiroGrid[]); // select montado em string (ramos_ids só depois do SQL)
        setTotalRegistros(count || 0);
      }
      setGridLoading(false);
    }, 300);

    return () => clearTimeout(handle);
  }, [authLoading, acessoNegado, abaAtiva, pagina, filtroTipo, filtroTexto, refreshGrid, ramosCatalogo, filtroRamo]);

  const sincronizarViaApi = async () => {
    setSincronizando(true);
    setFeedback({ show: false, msg: '', tipo: 'success' });
    try {
      const res = await sincronizarParceirosP2sAction({}, accessToken);
      if (!res.ok) {
        setFeedback({ show: true, tipo: 'error', msg: `Falha ao sincronizar com o PrimeStart: ${res.erro}` });
        return;
      }
      await registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'SINCRONIZOU PARCEIROS VIA API (P2S)',
        setor: 'COMERCIAL',
        equipamento_nome: `${res.info.processados} registro(s)`,
      });
      setFeedback({ show: true, tipo: 'success', msg: `${res.info.processados} parceiro(s) sincronizado(s) direto do PrimeStart.` });
      setPagina(0);
      setRefreshGrid(v => v + 1);
      carregarUltimaSyncParceiros();
    } finally {
      setSincronizando(false);
    }
  };

  const abrirDetalhe = async (id: number) => {
    setDetalheLoading(true);
    setParceiroSelecionado(null);
    const { data, error } = await supabase.from('parceiros').select('*').eq('id', id).single();
    if (!error && data) setParceiroSelecionado(data as ParceiroCompleto);
    setDetalheLoading(false);
  };

  // ---------------------------------------------------------------------
  // ABA COLABORADORES — dado sensível, lido via Server Action (não
  // client-side direto) com permissão própria (ver actions.ts). Se a Server
  // Action voltar erro (sem permissão ou outro problema), mostramos um
  // painel de restrição só dentro desta aba, sem afetar a de Parceiros.
  // ---------------------------------------------------------------------
  const [colabSincronizando, setColabSincronizando] = useState(false);
  const [colabFeedback, setColabFeedback] = useState<{ show: boolean; msg: string; tipo: 'success' | 'error' }>({ show: false, msg: '', tipo: 'success' });

  const [colaboradoresGrid, setColaboradoresGrid] = useState<ColaboradorGrid[]>([]);
  const [colabGridLoading, setColabGridLoading] = useState(false);
  const [colabErroAcesso, setColabErroAcesso] = useState('');
  const [filtroTextoColab, setFiltroTextoColab] = useState('');
  const [paginaColab, setPaginaColab] = useState(0);
  const [totalColab, setTotalColab] = useState(0);
  const [refreshColabGrid, setRefreshColabGrid] = useState(0);

  const [colaboradorSelecionado, setColaboradorSelecionado] = useState<Record<string, unknown> | null>(null);
  const [colabDetalheLoading, setColabDetalheLoading] = useState(false);

  const [ultimaSyncColab, setUltimaSyncColab] = useState<UltimaSincronizacao | null>(null);
  const [ultimaSyncColabLoading, setUltimaSyncColabLoading] = useState(true);

  const carregarUltimaSyncColab = async () => {
    setUltimaSyncColabLoading(true);
    const res = await buscarUltimaSincronizacaoColaboradoresAction(accessToken);
    if (res.ok) setUltimaSyncColab(res.info);
    setUltimaSyncColabLoading(false);
  };

  useEffect(() => {
    if (authLoading || acessoNegado || abaAtiva !== 'colaboradores') return;
    carregarUltimaSyncColab();
  }, [authLoading, acessoNegado, abaAtiva]);

  useEffect(() => {
    if (authLoading || acessoNegado || abaAtiva !== 'colaboradores') return;

    const handle = setTimeout(async () => {
      setColabGridLoading(true);
      setColabErroAcesso('');

      const res = await buscarColaboradoresAction({ texto: filtroTextoColab, pagina: paginaColab, tamanhoPagina: TAMANHO_PAGINA }, accessToken);
      if (!res.ok) {
        setColabErroAcesso(res.erro || 'Não foi possível carregar os colaboradores.');
        setColaboradoresGrid([]);
        setTotalColab(0);
      } else {
        setColaboradoresGrid(res.info.registros);
        setTotalColab(res.info.total);
      }
      setColabGridLoading(false);
    }, 300);

    return () => clearTimeout(handle);
  }, [authLoading, acessoNegado, abaAtiva, paginaColab, filtroTextoColab, refreshColabGrid, accessToken]);

  const sincronizarColaboradoresViaApi = async () => {
    setColabSincronizando(true);
    setColabFeedback({ show: false, msg: '', tipo: 'success' });
    try {
      const res = await sincronizarColaboradoresP2sAction({}, accessToken);
      if (!res.ok) {
        setColabFeedback({ show: true, tipo: 'error', msg: `Falha ao sincronizar com o PrimeStart: ${res.erro}` });
        return;
      }
      await registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'SINCRONIZOU COLABORADORES VIA API (P2S)',
        setor: 'COMERCIAL',
        equipamento_nome: `${res.info.processados} registro(s)`,
      });
      setColabFeedback({ show: true, tipo: 'success', msg: `${res.info.processados} colaborador(es) sincronizado(s) direto do PrimeStart.` });
      setPaginaColab(0);
      setRefreshColabGrid(v => v + 1);
      carregarUltimaSyncColab();
    } finally {
      setColabSincronizando(false);
    }
  };

  const abrirDetalheColaborador = async (id: number) => {
    setColabDetalheLoading(true);
    setColaboradorSelecionado(null);
    const res = await buscarColaboradorDetalheAction(id, accessToken);
    if (res.ok) setColaboradorSelecionado(res.info as Record<string, unknown>);
    setColabDetalheLoading(false);
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Parceiros." voltarPara="/admin/comercial" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-6xl"><CabecalhoPagina titulo="Parceiros" descricao={cadCtx.sistemaOrigem
            ? 'Os cadastros são do sistema: clientes e fornecedores novos são cadastrados aqui.'
            : 'Clientes e fornecedores do PrimeStart (sincronizados às 11h e às 17h) e os cadastrados aqui (selo SISTEMA).'} /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-6xl mx-auto space-y-6">

          <Abas abas={[{ id: 'parceiros', rotulo: '🤝 Parceiros' }, { id: 'colaboradores', rotulo: '🧑‍💼 Colaboradores' }]} ativa={abaAtiva} onChange={setAbaAtiva} />

          {abaAtiva === 'parceiros' && (
            <>
              <div className="bg-white rounded-xl border border-line shadow-sm p-6">
                <h2 className="text-base font-semibold text-navy mb-1">Sincronizar via API</h2>
                {cadCtx.sistemaOrigem ? (
                  <p className="text-xs text-muted mb-2">
                    Desde a virada da chave os cadastros são do sistema: clientes e fornecedores novos são cadastrados aqui e a sincronização com o PrimeStart está desligada.
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-muted mb-4">
                      Puxa parceiros (clientes e fornecedores) direto do PrimeStart (produção) — dados cadastrais, contatos e endereços. Enquanto o P2S for oficial ele manda no cadastro; o que foi cadastrado aqui é unido ao do P2S pelo CPF/CNPJ quando chegar de lá.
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
                <UltimaSincronizacaoInfo info={ultimaSyncParceiros} carregando={ultimaSyncParceirosLoading} />
              </div>

              {feedback.show && (
                <div className={`p-4 rounded-lg border font-semibold text-sm ${feedback.tipo === 'success' ? 'bg-green-50 border-green-200 text-green-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
                  {feedback.tipo === 'success' ? <><Icone emoji="✅" /></> : <><Icone emoji="⚠" /></>} {feedback.msg}
                </div>
              )}

              <div className="bg-white rounded-xl border border-line shadow-sm p-6">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                  <h2 className="text-base font-semibold text-navy">Parceiros</h2>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-muted">
                      {totalRegistros} registro(s)
                    </span>
                    <button onClick={() => abrirCadastro(null)} className={botaoCls('primario', 'sm')}>+ Novo cliente / fornecedor</button>
                  </div>
                </div>

                <div className="flex flex-col md:flex-row gap-3 mb-4">
                  <input
                    type="text"
                    value={filtroTexto}
                    onChange={(e) => { setFiltroTexto(e.target.value); setPagina(0); }}
                    placeholder="Buscar por nome, CNPJ, CPF ou cidade..."
                    className="flex-1 border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                  <select
                    value={filtroTipo}
                    onChange={(e) => { setFiltroTipo(e.target.value as typeof filtroTipo); setPagina(0); }}
                    className="border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  >
                    <option value="todos">Todos</option>
                    <option value="cliente">Clientes</option>
                    <option value="fornecedor">Fornecedores</option>
                  </select>
                  {ramosCatalogo && ramosCatalogo.length > 0 && (
                    <select
                      value={filtroRamo}
                      onChange={(e) => { setFiltroRamo(e.target.value); setPagina(0); }}
                      className="border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                    >
                      <option value="">Todos os ramos</option>
                      {ramosCatalogo.map(r => <option key={r.id} value={r.id}>{r.nome}</option>)}
                    </select>
                  )}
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
                        <th className={tab.th}>CNPJ/CPF</th>
                        <th className={tab.th}>Cidade/UF</th>
                        <th className={tab.th}>Telefone</th>
                        <th className={tab.th}>Cliente</th>
                        <th className={tab.th}>Fornecedor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parceirosGrid.length === 0 && !gridLoading ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-subtle font-semibold text-xs">
                            Nenhum parceiro encontrado.
                          </td>
                        </tr>
                      ) : (
                        parceirosGrid.map((p) => (
                          <tr key={p.id} className="border-t border-line hover:bg-surface-alt cursor-pointer" onClick={() => abrirCadastro(p.id)}>
                            <td className="px-3 py-2 font-mono">{p.codigo_parceiro ?? '—'}</td>
                            <td className="px-3 py-2 font-semibold">
                              {p.nome_exibicao || p.nome_completo || '—'}
                              {p.origem === 'SISTEMA' && <span className="ml-2 text-[11px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-700">sistema</span>}
                              <button onClick={e => { e.stopPropagation(); abrirDetalhe(p.id); }} title="Ver todos os campos" className="ml-2 text-[11px] text-gray-400 hover:text-accent"><Icone emoji="🔍" /></button>
                              {ramosCatalogo && (p.ramos_ids || []).length > 0 && (
                                <span className="flex flex-wrap gap-1 mt-1">
                                  {(p.ramos_ids || []).map(id => {
                                    const r = ramosCatalogo.find(x => x.id === id);
                                    return r ? <span key={id} className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">{r.nome}</span> : null;
                                  })}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2">{p.cnpj || p.cpf || '—'}</td>
                            <td className="px-3 py-2">{p.cidade1 ? `${p.cidade1}${p.estado1 ? '/' + p.estado1 : ''}` : '—'}</td>
                            <td className="px-3 py-2">
                              {p.telefone1 || '—'}
                              {(() => {
                                const c = (p.contatos || []).find(x => x.principal) || (p.contatos || [])[0];
                                return c && (c.nome || c.telefone) ? <span className="block text-[11px] text-gray-500">{[c.nome, c.telefone].filter(Boolean).join(' · ')}</span> : null;
                              })()}
                            </td>
                            <td className="px-3 py-2">{p.flag_cliente ? <span className="text-green-600 font-semibold">Sim</span> : '—'}</td>
                            <td className="px-3 py-2">{p.flag_fornecedor ? <span className="text-green-600 font-semibold">Sim</span> : '—'}</td>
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
            </>
          )}

          {abaAtiva === 'colaboradores' && (
            <>
              <div className="bg-white rounded-xl border border-line shadow-sm p-6">
                <h2 className="text-base font-semibold text-navy mb-1">Sincronizar via API</h2>
                {cadCtx.sistemaOrigem ? (
                  <p className="text-xs text-muted mb-2">
                    Desde a virada da chave a sincronização com o PrimeStart está desligada. Quem é vendedor é marcado na Ficha do RH (Papéis comerciais).
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-muted mb-4">
                      Puxa colaboradores direto do PrimeStart (produção) — cadastro completo. Quem é vendedor é marcado na Ficha do RH (Papéis comerciais) e a marcação de lá prevalece sobre a do P2S. Dado sensível: acesso restrito a quem tem permissão própria pra esta aba.
                    </p>
                    <button
                      onClick={sincronizarColaboradoresViaApi}
                      disabled={colabSincronizando}
                      className={botaoCls('sucesso', 'sm')}
                    >
                      {colabSincronizando ? 'Sincronizando...' : <><Icone emoji="🔄" /> Sincronizar agora</>}
                    </button>
                  </>
                )}
                <UltimaSincronizacaoInfo info={ultimaSyncColab} carregando={ultimaSyncColabLoading} />
              </div>

              {colabFeedback.show && (
                <div className={`p-4 rounded-lg border font-semibold text-sm ${colabFeedback.tipo === 'success' ? 'bg-green-50 border-green-200 text-green-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
                  {colabFeedback.tipo === 'success' ? <><Icone emoji="✅" /></> : <><Icone emoji="⚠" /></>} {colabFeedback.msg}
                </div>
              )}

              {colabErroAcesso ? (
                <div className="bg-white p-8 rounded-xl border border-red-200 shadow-sm text-center">
                  <div className="text-4xl mb-3"><Icone emoji="⛔" /></div>
                  <h2 className="text-base font-semibold text-red-600 mb-2">Acesso Restrito</h2>
                  <p className="text-sm text-gray-500">{colabErroAcesso}</p>
                </div>
              ) : (
                <div className="bg-white rounded-xl border border-line shadow-sm p-6">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                    <h2 className="text-base font-semibold text-navy">Colaboradores</h2>
                    <span className="text-xs font-medium text-muted">
                      {totalColab} registro(s)
                    </span>
                  </div>

                  <input
                    type="text"
                    value={filtroTextoColab}
                    onChange={(e) => { setFiltroTextoColab(e.target.value); setPaginaColab(0); }}
                    placeholder="Buscar por nome ou CPF..."
                    className="w-full border border-line rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-accent"
                  />

                  <div className="overflow-x-auto max-h-96 border border-line rounded-lg relative min-h-[120px]">
                    {colabGridLoading && (
                      <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-10">
                        <div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin"></div>
                      </div>
                    )}
                    <table className={tab.tabela}>
                      <thead className="sticky top-0 z-10">
                        <tr className={tab.cabecalho}>
                          <th className={tab.th}>Código</th>
                          <th className={tab.th}>Nome</th>
                          <th className={tab.th}>CPF</th>
                          <th className={tab.th}>Status</th>
                          <th className={tab.th}>Admissão</th>
                          <th className={tab.th}>Telefone</th>
                          <th className={tab.th}>E-mail</th>
                        </tr>
                      </thead>
                      <tbody>
                        {colaboradoresGrid.length === 0 && !colabGridLoading ? (
                          <tr>
                            <td colSpan={7} className="p-6 text-center text-subtle font-semibold text-xs">
                              Nenhum colaborador encontrado.
                            </td>
                          </tr>
                        ) : (
                          colaboradoresGrid.map((c) => (
                            <tr key={c.id} className="border-t border-line hover:bg-surface-alt cursor-pointer" onClick={() => abrirDetalheColaborador(c.id)}>
                              <td className="px-3 py-2 font-mono">{c.codigo_colaborador ?? '—'}</td>
                              <td className="px-3 py-2 font-semibold">{c.nome_exibicao || c.nome_completo || '—'}</td>
                              <td className="px-3 py-2">{c.cpf || '—'}</td>
                              <td className="px-3 py-2">{c.status_colaborador === 'A' ? <span className="text-green-600 font-semibold">Ativo</span> : (c.status_colaborador || '—')}</td>
                              <td className="px-3 py-2">{c.data_admissao || '—'}</td>
                              <td className="px-3 py-2">{c.telefone1 || '—'}</td>
                              <td className="px-3 py-2">{c.email1 || '—'}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap justify-between items-center gap-2 mt-4">
                    <button
                      onClick={() => setPaginaColab(p => Math.max(0, p - 1))}
                      disabled={paginaColab === 0 || colabGridLoading}
                      className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
                    >
                      <Icone emoji="⬅" /> Anterior
                    </button>
                    <span className="text-xs font-semibold text-muted">
                      Página {totalColab === 0 ? 0 : paginaColab + 1} de {Math.max(1, Math.ceil(totalColab / TAMANHO_PAGINA))}
                    </span>
                    <button
                      onClick={() => setPaginaColab(p => p + 1)}
                      disabled={(paginaColab + 1) * TAMANHO_PAGINA >= totalColab || colabGridLoading}
                      className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
                    >
                      Próxima <Icone emoji="➡" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {(parceiroSelecionado || detalheLoading) && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setParceiroSelecionado(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
            {detalheLoading ? (
              <p className="text-center text-muted font-semibold text-xs py-8">Carregando...</p>
            ) : parceiroSelecionado && (
              <>
                <h2 className="text-base font-semibold text-navy mb-1">{String(parceiroSelecionado.nome_exibicao || parceiroSelecionado.nome_completo || '—')}</h2>
                <p className="text-[12px] text-gray-400 font-medium mb-1">
                  {String(parceiroSelecionado.codigo_parceiro ?? '—')} · {String(parceiroSelecionado.cnpj || parceiroSelecionado.cpf || '—')}
                </p>
                <p className="text-[12px] text-gray-400 font-medium mb-4">
                  {parceiroSelecionado.flag_cliente ? 'Cliente' : ''}{parceiroSelecionado.flag_cliente && parceiroSelecionado.flag_fornecedor ? ' · ' : ''}{parceiroSelecionado.flag_fornecedor ? 'Fornecedor' : ''}
                  {!parceiroSelecionado.flag_cliente && !parceiroSelecionado.flag_fornecedor ? '—' : ''}
                </p>

                {Array.isArray(parceiroSelecionado.contatos) && parceiroSelecionado.contatos.length > 0 && (
                  <div className="mb-4">
                    <h3 className="text-[11px] font-bold text-gray-500 mb-2">Contatos ({parceiroSelecionado.contatos.length})</h3>
                    <div className="border border-line rounded-lg overflow-hidden">
                      <table className={tab.tabela}>
                        <tbody>
                          {parceiroSelecionado.contatos.map((c, idx) => (
                            <tr key={idx} className="border-t border-line first:border-t-0">
                              <td className="px-3 py-2 font-semibold">{c.nome || '—'}{c.principal ? <> <Icone emoji="⭐" /></> : ''}</td>
                              <td className="px-3 py-2">{c.cargo || c.departamento || '—'}</td>
                              <td className="px-3 py-2">{c.telefone || '—'}</td>
                              <td className="px-3 py-2">{c.email || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {Array.isArray(parceiroSelecionado.enderecos) && parceiroSelecionado.enderecos.length > 0 && (
                  <div className="mb-4">
                    <h3 className="text-[11px] font-bold text-gray-500 mb-2">Endereços ({parceiroSelecionado.enderecos.length})</h3>
                    <div className="border border-line rounded-lg overflow-hidden">
                      <table className={tab.tabela}>
                        <tbody>
                          {parceiroSelecionado.enderecos.map((e, idx) => (
                            <tr key={idx} className="border-t border-line first:border-t-0">
                              <td className="px-3 py-2">{e.tipo || '—'}</td>
                              <td className="px-3 py-2 font-semibold">{e.endereco_completo || '—'}</td>
                              <td className="px-3 py-2">{e.cidade || '—'}{e.estado ? '/' + e.estado : ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <h3 className="text-[11px] font-bold text-gray-500 mb-2">Demais atributos</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  {Object.entries(parceiroSelecionado)
                    .filter(([campo, valor]) => !CAMPOS_JA_EXIBIDOS_PARCEIRO.has(campo) && valor !== null && valor !== '' && valor !== false)
                    .map(([campo, valor]) => (
                      <div key={campo} className="flex justify-between gap-2 border-b border-gray-100 py-1">
                        <span className="text-gray-400 font-semibold">{humanizar(campo)}</span>
                        <span className="text-right font-medium">{formatarValor(valor)}</span>
                      </div>
                    ))}
                </div>

                <button onClick={() => setParceiroSelecionado(null)} className="w-full mt-5 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold text-xs py-3 rounded-lg">
                  Fechar
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {(colaboradorSelecionado || colabDetalheLoading) && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setColaboradorSelecionado(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
            {colabDetalheLoading ? (
              <p className="text-center text-muted font-semibold text-xs py-8">Carregando...</p>
            ) : colaboradorSelecionado && (
              <>
                <h2 className="text-base font-semibold text-navy mb-1">{String(colaboradorSelecionado.nome_exibicao || colaboradorSelecionado.nome_completo || '—')}</h2>
                <p className="text-[12px] text-gray-400 font-medium mb-4">
                  {String(colaboradorSelecionado.codigo_colaborador ?? '—')} · {String(colaboradorSelecionado.funcao_padrao_nome || '—')} · {colaboradorSelecionado.status_colaborador === 'A' ? 'Ativo' : String(colaboradorSelecionado.status_colaborador || '—')}
                </p>

                <h3 className="text-[11px] font-bold text-gray-500 mb-2">Demais atributos</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  {Object.entries(colaboradorSelecionado)
                    .filter(([campo, valor]) => !CAMPOS_JA_EXIBIDOS_COLABORADOR.has(campo) && valor !== null && valor !== '' && valor !== false)
                    .map(([campo, valor]) => (
                      <div key={campo} className="flex justify-between gap-2 border-b border-gray-100 py-1">
                        <span className="text-gray-400 font-semibold">{humanizar(campo)}</span>
                        <span className="text-right font-medium">{formatarValor(valor)}</span>
                      </div>
                    ))}
                </div>

                <button onClick={() => setColaboradorSelecionado(null)} className="w-full mt-5 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold text-xs py-3 rounded-lg">
                  Fechar
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {formAberto && <FormParceiro
        key={formId ?? 'novo'}
        aberto={formAberto}
        parceiroId={formId}
        accessToken={accessToken}
        vendedores={cadCtx.vendedores}
        onClose={() => setFormAberto(false)}
        onSalvo={() => { setFormAberto(false); setRefreshGrid(v => v + 1); listarRamosParceiroAction(accessToken).then(r => { if (r.ok) setRamosCatalogo(r.info.ramos); }); }}
      />}
    </div>
  );
}
