"use client";

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../../lib/supabase';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { Abas, AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

interface LogEntry {
  id: string;
  data_hora: string;
  usuario_nome: string;
  acao: string;
  setor: string | null;
  equipamento_id: string | null;
  equipamento_nome: string | null;
}

// Uma linha por execução de sincronização com o PrimeStart (ver
// app/lib/syncLog.ts) — cada "sincronização" é, na prática, uma chamada de
// leitura (GET) na API do P2S buscando o que mudou desde o último cursor.
interface IntegracaoLogEntry {
  id: number;
  integracao: string;
  ambiente: 'SANDBOX' | 'PRODUCAO';
  tipo: 'completa' | 'incremental';
  cursor_desde: string | null;
  cursor_ate: string | null;
  registros_encontrados: number | null;
  registros_processados: number | null;
  status: 'sucesso' | 'erro';
  erro: string | null;
  iniciado_em: string;
  finalizado_em: string | null;
}

const PAGE_SIZE = 75;

const INTEGRACOES = ['produtos', 'parceiros', 'colaboradores', 'fichas_reserva', 'eventos_feiras', 'contas_pagar'];

const INTEGRACAO_LABEL: Record<string, string> = {
  produtos: '📦 Produtos',
  parceiros: '🤝 Parceiros',
  colaboradores: '👤 Colaboradores',
  fichas_reserva: '📋 Fichas de Reserva',
  eventos_feiras: '🎪 Eventos/Feiras',
  contas_pagar: '💰 Contas a Pagar',
};

function formatarDataHoraCompleta(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
}

const SETORES = ['ACESSO', 'OP', 'ESTOQUE', 'FREELANCE', 'CONTEÚDO', 'PERMISSÕES'];

const SETOR_STYLE: Record<string, string> = {
  'ACESSO':     'bg-purple-100 text-purple-700 border-purple-200',
  'OP':         'bg-blue-100 text-blue-700 border-blue-200',
  'ESTOQUE':    'bg-amber-100 text-amber-700 border-amber-200',
  'FREELANCE':  'bg-green-100 text-green-700 border-green-200',
  'CONTEÚDO':   'bg-cyan-100 text-cyan-700 border-cyan-200',
  'PERMISSÕES': 'bg-red-100 text-red-700 border-red-200',
};

const SETOR_ICON: Record<string, string> = {
  'ACESSO':     '🔐',
  'OP':         '💳',
  'ESTOQUE':    '📦',
  'FREELANCE':  '👷',
  'CONTEÚDO':   '🌐',
  'PERMISSÕES': '⚙️',
};

function formatarDataHora(iso: string) {
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
}

export default function PainelAuditoria() {
  const { authLoading, acessoNegado, erro, tentarNovamente, permissaoBruta } = usePageAccess();

  const [abaAtiva, setAbaAtiva] = useState<'acoes' | 'integracoes'>('acoes');

  // Estados dos Dados
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [filtroSetor, setFiltroSetor] = useState('');
  const [filtroData, setFiltroData] = useState('');
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);

  // Aba "Chamadas de API" (integracoes_sync_log)
  const [logsIntegracao, setLogsIntegracao] = useState<IntegracaoLogEntry[]>([]);
  const [loadingIntegracao, setLoadingIntegracao] = useState(false);
  const [totalCountIntegracao, setTotalCountIntegracao] = useState(0);
  const [hasMoreIntegracao, setHasMoreIntegracao] = useState(false);
  const [filtroIntegracao, setFiltroIntegracao] = useState('');
  const [filtroAmbienteIntegracao, setFiltroAmbienteIntegracao] = useState('');
  const [filtroStatusIntegracao, setFiltroStatusIntegracao] = useState('');
  const [filtroDataIntegracao, setFiltroDataIntegracao] = useState('');

  // logs_auditoria não guarda empresa_id (é um trilho de auditoria que cobre
  // ações sem uma empresa clara, ex.: alterar permissão de outro usuário) —
  // o filtro aproxima pela empresa do AUTOR da ação (usuario_nome), via
  // perfis_usuarios_empresas. Não reflete a empresa do registro afetado: um
  // admin com acesso às duas empresas continua aparecendo nas duas.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [nomesPorEmpresa, setNomesPorEmpresa] = useState<Record<number, string[]>>({});

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const [{ data: empresasData }, { data: perfisData }, { data: vinculosData }] = await Promise.all([
        supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome'),
        supabase.from('perfis_usuarios').select('id, nome'),
        supabase.from('perfis_usuarios_empresas').select('perfil_id, empresa_id'),
      ]);
      setEmpresasCatalogo(empresasData || []);

      const nomePorPerfilId: Record<string, string> = {};
      (perfisData || []).forEach(p => { nomePorPerfilId[p.id] = p.nome; });
      const mapa: Record<number, string[]> = {};
      (vinculosData || []).forEach(v => {
        const nome = nomePorPerfilId[v.perfil_id];
        if (nome) (mapa[v.empresa_id] ||= []).push(nome);
      });
      setNomesPorEmpresa(mapa);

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

  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresa(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  const carregarLogs = useCallback(async (reset: boolean, currentLogs: LogEntry[]) => {
    setLoading(true);
    const offset = reset ? 0 : currentLogs.length;

    let query = supabase
      .from('logs_auditoria')
      .select('*', { count: 'exact' })
      .order('data_hora', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (filtroSetor) query = query.eq('setor', filtroSetor);

    if (filtroData) {
      query = query
        .gte('data_hora', `${filtroData}T00:00:00`)
        .lte('data_hora', `${filtroData}T23:59:59`);
    }

    if (buscaAplicada) {
      query = query.or(
        `usuario_nome.ilike.%${buscaAplicada}%,acao.ilike.%${buscaAplicada}%,equipamento_nome.ilike.%${buscaAplicada}%`
      );
    }

    if (filtroEmpresa) query = query.in('usuario_nome', nomesPorEmpresa[filtroEmpresa] || ['']);

    const { data, count, error } = await query;

    if (!error && data) {
      setLogs(prev => reset ? data : [...prev, ...data]);
      setTotalCount(count ?? 0);
      setHasMore(data.length === PAGE_SIZE);
    }
    setLoading(false);
  }, [filtroSetor, filtroData, buscaAplicada, filtroEmpresa, nomesPorEmpresa]);

  useEffect(() => {
    // Só carrega os logs se a autenticação estiver concluída e aprovada
    if (!authLoading && !acessoNegado && abaAtiva === 'acoes') {
      carregarLogs(true, []);
    }
  }, [authLoading, acessoNegado, abaAtiva, filtroSetor, filtroData, buscaAplicada, filtroEmpresa, nomesPorEmpresa]); // eslint-disable-line react-hooks/exhaustive-deps

  const carregarLogsIntegracao = useCallback(async (reset: boolean, currentLogs: IntegracaoLogEntry[]) => {
    setLoadingIntegracao(true);
    const offset = reset ? 0 : currentLogs.length;

    let query = supabase
      .from('integracoes_sync_log')
      .select('*', { count: 'exact' })
      .order('iniciado_em', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (filtroIntegracao) query = query.eq('integracao', filtroIntegracao);
    if (filtroAmbienteIntegracao) query = query.eq('ambiente', filtroAmbienteIntegracao);
    if (filtroStatusIntegracao) query = query.eq('status', filtroStatusIntegracao);
    if (filtroDataIntegracao) {
      query = query
        .gte('iniciado_em', `${filtroDataIntegracao}T00:00:00`)
        .lte('iniciado_em', `${filtroDataIntegracao}T23:59:59`);
    }

    const { data, count, error } = await query;

    if (!error && data) {
      setLogsIntegracao(prev => reset ? data : [...prev, ...data]);
      setTotalCountIntegracao(count ?? 0);
      setHasMoreIntegracao(data.length === PAGE_SIZE);
    }
    setLoadingIntegracao(false);
  }, [filtroIntegracao, filtroAmbienteIntegracao, filtroStatusIntegracao, filtroDataIntegracao]);

  useEffect(() => {
    if (!authLoading && !acessoNegado && abaAtiva === 'integracoes') {
      carregarLogsIntegracao(true, []);
    }
  }, [authLoading, acessoNegado, abaAtiva, filtroIntegracao, filtroAmbienteIntegracao, filtroStatusIntegracao, filtroDataIntegracao]); // eslint-disable-line react-hooks/exhaustive-deps

  const limparFiltrosIntegracao = () => {
    setFiltroIntegracao('');
    setFiltroAmbienteIntegracao('');
    setFiltroStatusIntegracao('');
    setFiltroDataIntegracao('');
  };

  const temFiltroIntegracao = filtroIntegracao || filtroAmbienteIntegracao || filtroStatusIntegracao || filtroDataIntegracao;

  const limparFiltros = () => {
    setBusca('');
    setBuscaAplicada('');
    setFiltroSetor('');
    setFiltroData('');
    if (empresasCatalogoVisivel.length > 1) setFiltroEmpresa(null);
  };

  const temFiltro = filtroSetor || filtroData || buscaAplicada || (empresasCatalogoVisivel.length > 1 && filtroEmpresa);

  // ============================================================================
  // BARREIRAS DE ACESSO VISUAIS
  // ============================================================================
  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar os Logs de Auditoria." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />

      <div className="px-4 md:px-8 pt-2 flex-shrink-0">
        <CabecalhoPagina titulo="Log de Auditoria" descricao="Histórico completo de ações no sistema e das chamadas às APIs externas." />
        <div className="mt-4">
          <Abas abas={[{ id: 'acoes', rotulo: '🔍 Ações do Sistema' }, { id: 'integracoes', rotulo: '🔌 Chamadas de API' }]} ativa={abaAtiva} onChange={setAbaAtiva} />
        </div>
      </div>

      {abaAtiva === 'acoes' && (
      <>
      {/* MÉTRICAS */}
      <div className="px-4 md:px-8 pt-6 pb-2 flex-shrink-0">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
          <div className="bg-surface p-4 rounded-lg shadow-sm border-l-4 border-navy">
            <p className="text-[12px] font-medium text-muted">Total de Registos</p>
            <p className="text-2xl font-bold text-title mt-1">{totalCount.toLocaleString('pt-BR')}</p>
          </div>
          <div className="bg-surface p-4 rounded-lg shadow-sm border-l-4 border-purple-500">
            <p className="text-[12px] font-medium text-muted">Carregados</p>
            <p className="text-2xl font-bold text-purple-600 mt-1">{logs.length.toLocaleString('pt-BR')}</p>
          </div>
          <div className="bg-surface p-4 rounded-lg shadow-sm border-l-4 border-accent md:col-span-2">
            <p className="text-[12px] font-medium text-muted">Filtros Activos</p>
            <p className="text-sm font-bold text-accent mt-1 truncate">
              {temFiltro
                ? [
                    filtroSetor && `Setor: ${filtroSetor}`,
                    filtroData && `Data: ${filtroData}`,
                    buscaAplicada && `Busca: "${buscaAplicada}"`,
                    (empresasCatalogoVisivel.length > 1 && filtroEmpresa) && `Empresa: ${empresasCatalogo.find(e => e.id === filtroEmpresa)?.nome}`,
                  ].filter(Boolean).join(' | ')
                : 'Nenhum — exibindo todos os registos'}
            </p>
          </div>
        </div>

        {/* FILTROS */}
        <div className="bg-surface p-4 rounded-lg shadow-sm border border-line flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
          <div className="flex flex-1 gap-2 min-w-0">
            <input
              type="text"
              placeholder="Buscar por usuário, ação ou contexto..."
              value={busca}
              onChange={e => setBusca(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && setBuscaAplicada(busca)}
              className="flex-1 text-sm min-w-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            />
            <button
              onClick={() => setBuscaAplicada(busca)}
              className={`${botaoCls('primario', 'sm')} shrink-0`}
            >
              Buscar
            </button>
          </div>

          <select
            value={filtroSetor}
            onChange={e => setFiltroSetor(e.target.value)}
            className="text-sm lg:w-44 shrink-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          >
            <option value="">Todos os setores</option>
            {SETORES.map(s => (
              <option key={s} value={s}>{SETOR_ICON[s]} {s}</option>
            ))}
          </select>

          <input
            type="date"
            value={filtroData}
            onChange={e => setFiltroData(e.target.value)}
            className="text-sm lg:w-44 shrink-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          />

          <select
            value={filtroEmpresa ?? ''}
            onChange={e => setFiltroEmpresa(e.target.value ? Number(e.target.value) : null)}
            disabled={empresasCatalogoVisivel.length <= 1}
            className="text-sm lg:w-44 shrink-0 disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            title="Aproxima pela empresa do usuário que fez a ação — não reflete necessariamente a empresa do registro afetado"
          >
            {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
            {empresasCatalogoVisivel.map(e => (
              <option key={e.id} value={e.id}>{e.nome}</option>
            ))}
          </select>

          {temFiltro && (
            <button
              onClick={limparFiltros}
              className="px-4 py-2.5 bg-red-50 border border-red-200 text-red-500 font-semibold text-xs rounded-lg hover:bg-red-100 transition-colors shrink-0"
            >
              ✕ Limpar
            </button>
          )}
        </div>
      </div>

      {/* TABELA */}
      <div className="px-4 md:px-8 py-4 flex-grow overflow-hidden flex flex-col">
        <div className="bg-surface rounded-lg shadow-sm border border-line flex-grow overflow-auto">
          <table className={`${tab.tabela} min-w-[900px]`}>
            <thead className="sticky top-0 z-10">
              <tr className={tab.cabecalho}>
                <th className={`${tab.th} w-40`}>Data / Hora</th>
                <th className={`${tab.th} w-28 text-center`}>Setor</th>
                <th className={`${tab.th} w-44`}>Usuário</th>
                <th className={tab.th}>Ação</th>
                <th className={tab.th}>Contexto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-xs">
              {loading && logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center py-16 text-subtle font-semibold text-sm">
                    Carregando registos...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center py-16 text-subtle font-semibold text-sm">
                    Nenhum registo encontrado para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                logs.map(log => (
                  <tr key={log.id} className="hover:bg-surface-alt transition-colors">
                    <td className="p-4 whitespace-nowrap">
                      <span className="text-muted font-semibold font-mono text-[11px]">
                        {formatarDataHora(log.data_hora)}
                      </span>
                    </td>

                    <td className="p-4 text-center">
                      {log.setor ? (
                        <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold tracking-wider border whitespace-nowrap ${SETOR_STYLE[log.setor] ?? 'bg-surface-muted text-muted border-line'}`}>
                          {comIcones(SETOR_ICON[log.setor] ?? '•')} {log.setor}
                        </span>
                      ) : (
                        <span className="text-line-strong">—</span>
                      )}
                    </td>

                    <td className="p-4">
                      <span className="font-semibold text-title block truncate max-w-[160px]" title={log.usuario_nome}>
                        {log.usuario_nome}
                      </span>
                    </td>

                    <td className="p-4">
                      <span className="font-medium text-accent text-[11px]">
                        {log.acao}
                      </span>
                    </td>

                    <td className="p-4">
                      <span className="text-muted font-medium block truncate max-w-[280px]" title={log.equipamento_nome ?? ''}>
                        {log.equipamento_nome ?? <span className="text-line-strong">—</span>}
                      </span>
                      {log.equipamento_id && (
                        <span className="text-subtle font-mono text-[11px] block mt-0.5 truncate max-w-[280px]">
                          ID: {log.equipamento_id}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* LOAD MORE */}
        <div className="pt-4 flex justify-center items-center gap-4 pb-4">
          {hasMore && !loading && (
            <button
              onClick={() => carregarLogs(false, logs)}
              className={botaoCls('primario', 'sm')}
            >
              Carregar Mais Registos
            </button>
          )}
          {loading && logs.length > 0 && (
            <div className="flex items-center gap-3 text-muted font-semibold text-sm">
              <div className="w-5 h-5 border-2 border-line border-t-accent rounded-full animate-spin" />
              Carregando...
            </div>
          )}
          {!hasMore && logs.length > 0 && !loading && (
            <p className="text-[12px] text-subtle font-medium">
              Todos os {totalCount.toLocaleString('pt-BR')} registos carregados
            </p>
          )}
        </div>
      </div>
      </>
      )}

      {abaAtiva === 'integracoes' && (
      <>
      {/* MÉTRICAS */}
      <div className="px-4 md:px-8 pt-6 pb-2 flex-shrink-0">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
          <div className="bg-surface p-4 rounded-lg shadow-sm border-l-4 border-navy">
            <p className="text-[12px] font-medium text-muted">Total de Chamadas</p>
            <p className="text-2xl font-bold text-title mt-1">{totalCountIntegracao.toLocaleString('pt-BR')}</p>
          </div>
          <div className="bg-surface p-4 rounded-lg shadow-sm border-l-4 border-purple-500">
            <p className="text-[12px] font-medium text-muted">Carregadas</p>
            <p className="text-2xl font-bold text-purple-600 mt-1">{logsIntegracao.length.toLocaleString('pt-BR')}</p>
          </div>
          <div className="bg-surface p-4 rounded-lg shadow-sm border-l-4 border-accent md:col-span-2">
            <p className="text-[12px] font-medium text-muted">Filtros Activos</p>
            <p className="text-sm font-bold text-accent mt-1 truncate">
              {temFiltroIntegracao
                ? [
                    filtroIntegracao && `Integração: ${INTEGRACAO_LABEL[filtroIntegracao] || filtroIntegracao}`,
                    filtroAmbienteIntegracao && `Ambiente: ${filtroAmbienteIntegracao}`,
                    filtroStatusIntegracao && `Status: ${filtroStatusIntegracao}`,
                    filtroDataIntegracao && `Data: ${filtroDataIntegracao}`,
                  ].filter(Boolean).join(' | ')
                : 'Nenhum — exibindo todas as chamadas'}
            </p>
          </div>
        </div>

        {/* FILTROS */}
        <div className="bg-surface p-4 rounded-lg shadow-sm border border-line flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
          <select
            value={filtroIntegracao}
            onChange={e => setFiltroIntegracao(e.target.value)}
            className="text-sm lg:w-52 shrink-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          >
            <option value="">Todas as integrações</option>
            {INTEGRACOES.map(i => (
              <option key={i} value={i}>{INTEGRACAO_LABEL[i] || i}</option>
            ))}
          </select>

          <select
            value={filtroAmbienteIntegracao}
            onChange={e => setFiltroAmbienteIntegracao(e.target.value)}
            className="text-sm lg:w-40 shrink-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          >
            <option value="">Todos os ambientes</option>
            <option value="SANDBOX">Sandbox</option>
            <option value="PRODUCAO">Produção</option>
          </select>

          <select
            value={filtroStatusIntegracao}
            onChange={e => setFiltroStatusIntegracao(e.target.value)}
            className="text-sm lg:w-36 shrink-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          >
            <option value="">Todos os status</option>
            <option value="sucesso">Sucesso</option>
            <option value="erro">Erro</option>
          </select>

          <input
            type="date"
            value={filtroDataIntegracao}
            onChange={e => setFiltroDataIntegracao(e.target.value)}
            className="text-sm lg:w-44 shrink-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          />

          {temFiltroIntegracao && (
            <button
              onClick={limparFiltrosIntegracao}
              className="px-4 py-2.5 bg-red-50 border border-red-200 text-red-500 font-semibold text-xs rounded-lg hover:bg-red-100 transition-colors shrink-0"
            >
              ✕ Limpar
            </button>
          )}
        </div>
      </div>

      {/* TABELA */}
      <div className="px-4 md:px-8 py-4 flex-grow overflow-hidden flex flex-col">
        <div className="bg-surface rounded-lg shadow-sm border border-line flex-grow overflow-auto">
          <table className={`${tab.tabela} min-w-[900px]`}>
            <thead className="sticky top-0 z-10">
              <tr className={tab.cabecalho}>
                <th className={`${tab.th} w-44`}>Iniciado em</th>
                <th className={tab.th}>Integração</th>
                <th className={`${tab.th} w-28 text-center`}>Ambiente</th>
                <th className={`${tab.th} w-28 text-center`}>Tipo</th>
                <th className={`${tab.th} w-24 text-center`}>Status</th>
                <th className={`${tab.th} w-32 text-right`}>Encontrados</th>
                <th className={`${tab.th} w-32 text-right`}>Processados</th>
                <th className={tab.th}>Detalhe</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-xs">
              {loadingIntegracao && logsIntegracao.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-16 text-subtle font-semibold text-sm">
                    Carregando registos...
                  </td>
                </tr>
              ) : logsIntegracao.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-16 text-subtle font-semibold text-sm">
                    Nenhuma chamada encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                logsIntegracao.map(log => (
                  <tr key={log.id} className="hover:bg-surface-alt transition-colors">
                    <td className="p-4 whitespace-nowrap">
                      <span className="text-muted font-semibold font-mono text-[11px]">
                        {formatarDataHoraCompleta(log.iniciado_em)}
                      </span>
                    </td>

                    <td className="p-4">
                      <span className="font-bold text-title block">
                        {comIcones(INTEGRACAO_LABEL[log.integracao] || log.integracao)}
                      </span>
                    </td>

                    <td className="p-4 text-center">
                      <span className={`inline-flex items-center px-2 py-1 rounded-full text-[11px] font-bold tracking-wider border whitespace-nowrap ${log.ambiente === 'PRODUCAO' ? 'bg-red-50 text-red-700 border-red-200' : 'bg-surface-muted text-muted border-line'}`}>
                        {log.ambiente}
                      </span>
                    </td>

                    <td className="p-4 text-center">
                      <span className="text-muted font-medium text-[12px]">{log.tipo}</span>
                    </td>

                    <td className="p-4 text-center">
                      <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold tracking-wider border whitespace-nowrap ${log.status === 'sucesso' ? 'bg-green-100 text-green-700 border-green-200' : 'bg-red-100 text-red-700 border-red-200'}`}>
                        {log.status === 'sucesso' ? <><Icone emoji="✅" /></> : <><Icone emoji="❌" /></>} {log.status}
                      </span>
                    </td>

                    <td className="p-4 text-right font-mono text-muted">{log.registros_encontrados ?? '—'}</td>
                    <td className="p-4 text-right font-mono text-muted">{log.registros_processados ?? '—'}</td>

                    <td className="p-4">
                      {log.status === 'erro' ? (
                        <span className="text-red-600 font-medium block truncate max-w-[320px]" title={log.erro ?? ''}>
                          {log.erro ?? '—'}
                        </span>
                      ) : (
                        <span className="text-subtle font-mono text-[11px] block truncate max-w-[320px]">
                          {log.cursor_desde || log.cursor_ate
                            ? `Cursor: ${log.cursor_desde ?? '—'} → ${log.cursor_ate ?? '—'}`
                            : '—'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* LOAD MORE */}
        <div className="pt-4 flex justify-center items-center gap-4 pb-4">
          {hasMoreIntegracao && !loadingIntegracao && (
            <button
              onClick={() => carregarLogsIntegracao(false, logsIntegracao)}
              className={botaoCls('primario', 'sm')}
            >
              Carregar Mais Registos
            </button>
          )}
          {loadingIntegracao && logsIntegracao.length > 0 && (
            <div className="flex items-center gap-3 text-muted font-semibold text-sm">
              <div className="w-5 h-5 border-2 border-line border-t-accent rounded-full animate-spin" />
              Carregando...
            </div>
          )}
          {!hasMoreIntegracao && logsIntegracao.length > 0 && !loadingIntegracao && (
            <p className="text-[12px] text-subtle font-medium">
              Todas as {totalCountIntegracao.toLocaleString('pt-BR')} chamadas carregadas
            </p>
          )}
        </div>
      </div>
      </>
      )}
    </div>
  );
}