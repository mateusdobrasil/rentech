"use client";

import { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { registrarLogAuditoria } from '../../../actions';
import { sincronizarContasPagarP2sAction, buscarUltimaSincronizacaoContasPagarAction } from './actions';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import UltimaSincronizacaoInfo from '../../../components/ui/UltimaSincronizacaoInfo';
import type { UltimaSincronizacao } from '../../../lib/syncLog';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface ContaPagarGrid {
  id: number;
  descricao: string | null;
  fornecedor: string | null;
  centro: string | null;
  valor: number | null;
  data_vencimento: string | null;
  quitado: boolean;
  forma_pagamento: string | null;
}

const TAMANHO_PAGINA = 50;

const formatarDataBR = (iso: string | null): string => {
  if (!iso) return '—';
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
};

const formatarMoeda = (v: number | null): string =>
  v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const hojeISO = (): string => new Date().toISOString().slice(0, 10);

export default function ContasPagarPage() {
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [sincronizando, setSincronizando] = useState(false);
  const [feedback, setFeedback] = useState<{ show: boolean; msg: string; tipo: 'success' | 'error' }>({ show: false, msg: '', tipo: 'success' });

  const [contasGrid, setContasGrid] = useState<ContaPagarGrid[]>([]);
  const [gridLoading, setGridLoading] = useState(false);
  const [gridErro, setGridErro] = useState('');
  const [filtroTexto, setFiltroTexto] = useState('');
  const [filtroSituacao, setFiltroSituacao] = useState<'abertas' | 'vencidas' | 'quitadas' | 'todas'>('quitadas');
  const [filtroDataDe, setFiltroDataDe] = useState('');
  const [filtroDataAte, setFiltroDataAte] = useState('');
  const [pagina, setPagina] = useState(0);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [refreshGrid, setRefreshGrid] = useState(0);

  const [ultimaSync, setUltimaSync] = useState<UltimaSincronizacao | null>(null);
  const [ultimaSyncLoading, setUltimaSyncLoading] = useState(true);

  const carregarUltimaSync = async () => {
    setUltimaSyncLoading(true);
    const res = await buscarUltimaSincronizacaoContasPagarAction(accessToken);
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
        .from('financeiro_contas_pagar')
        .select('id, descricao, fornecedor, centro, valor, data_vencimento, quitado, forma_pagamento', { count: 'exact' })
        .order('data_vencimento', { ascending: true, nullsFirst: false })
        .range(pagina * TAMANHO_PAGINA, pagina * TAMANHO_PAGINA + TAMANHO_PAGINA - 1);

      if (filtroSituacao === 'abertas') query = query.eq('quitado', false);
      else if (filtroSituacao === 'vencidas') query = query.eq('quitado', false).lt('data_vencimento', hojeISO());
      else if (filtroSituacao === 'quitadas') query = query.eq('quitado', true);

      if (filtroTexto.trim()) {
        const termo = `%${filtroTexto.trim()}%`;
        query = query.or(`descricao.ilike.${termo},fornecedor.ilike.${termo},centro.ilike.${termo}`);
      }

      if (filtroDataDe) query = query.gte('data_vencimento', filtroDataDe);
      if (filtroDataAte) query = query.lte('data_vencimento', filtroDataAte);

      const { data, error, count } = await query;
      if (error) {
        setGridErro(error.message);
        setContasGrid([]);
      } else {
        setContasGrid(data || []);
        setTotalRegistros(count || 0);
      }
      setGridLoading(false);
    }, 300);

    return () => clearTimeout(handle);
  }, [authLoading, acessoNegado, pagina, filtroSituacao, filtroTexto, filtroDataDe, filtroDataAte, refreshGrid]);

  const sincronizarViaApi = async () => {
    setSincronizando(true);
    setFeedback({ show: false, msg: '', tipo: 'success' });
    try {
      const res = await sincronizarContasPagarP2sAction({}, accessToken);
      if (!res.ok) {
        setFeedback({ show: true, tipo: 'error', msg: `Falha ao sincronizar com o PrimeStart: ${res.erro}` });
        return;
      }
      await registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'SINCRONIZOU CONTAS A PAGAR VIA API (P2S)',
        setor: 'FINANCEIRO',
        equipamento_nome: `${res.info.processados} registro(s)`,
      });
      setFeedback({ show: true, tipo: 'success', msg: `${res.info.processados} conta(s) sincronizada(s) direto do PrimeStart (${res.info.totalEncontradas} encontrada(s) no total).` });
      setPagina(0);
      setRefreshGrid(v => v + 1);
      carregarUltimaSync();
    } finally {
      setSincronizando(false);
    }
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Contas a Pagar." voltarPara="/admin/financeiro" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-6xl"><CabecalhoPagina titulo="Contas a Pagar" descricao="Contas a pagar da locadora sincronizadas direto do PrimeStart (P2S) — em aberto, vencidas e quitadas." /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-6xl mx-auto space-y-6">

          <div className="bg-surface rounded-xl border border-line shadow-sm p-6">
            <h2 className="text-base font-semibold text-title mb-1">Sincronizar via API</h2>
            <p className="text-xs text-muted mb-4">
              Puxa direto do PrimeStart (produção) as contas a pagar já quitadas com vencimento nos últimos ~13 meses (sem limite pra frente) e as em aberto com vencimento a partir de hoje. Contas em aberto já vencidas (antes de hoje) não são trazidas. Sem tela de upload manual — essa integração é só via API.
            </p>
            <button
              onClick={sincronizarViaApi}
              disabled={sincronizando}
              className={botaoCls('sucesso', 'sm')}
            >
              {sincronizando ? 'Sincronizando...' : <><Icone emoji="🔄" /> Sincronizar agora</>}
            </button>
            <UltimaSincronizacaoInfo info={ultimaSync} carregando={ultimaSyncLoading} />
          </div>

          {feedback.show && (
            <div className={`p-4 rounded-lg border font-semibold text-sm ${feedback.tipo === 'success' ? 'bg-green-50 border-green-200 text-green-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
              {feedback.tipo === 'success' ? <><Icone emoji="✅" /></> : <><Icone emoji="⚠" /></>} {feedback.msg}
            </div>
          )}

          <div className="bg-surface rounded-xl border border-line shadow-sm p-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
              <h2 className="text-base font-semibold text-title">Contas a Pagar</h2>
              <span className="text-xs font-semibold text-muted">
                {totalRegistros} registro(s)
              </span>
            </div>

            <div className="flex flex-col md:flex-row gap-3 mb-4">
              <input
                type="text"
                value={filtroTexto}
                onChange={(e) => { setFiltroTexto(e.target.value); setPagina(0); }}
                placeholder="Buscar por descrição, fornecedor ou centro..."
                className="flex-1 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
              <select
                value={filtroSituacao}
                onChange={(e) => { setFiltroSituacao(e.target.value as typeof filtroSituacao); setPagina(0); }}
                className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              >
                <option value="abertas">Em aberto</option>
                <option value="vencidas">Vencidas</option>
                <option value="quitadas">Quitadas</option>
                <option value="todas">Todas</option>
              </select>
            </div>

            <div className="flex flex-wrap items-end gap-3 mb-4">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Vencimento de</label>
                <input
                  type="date"
                  value={filtroDataDe}
                  onChange={(e) => { setFiltroDataDe(e.target.value); setPagina(0); }}
                  className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Vencimento até</label>
                <input
                  type="date"
                  value={filtroDataAte}
                  onChange={(e) => { setFiltroDataAte(e.target.value); setPagina(0); }}
                  className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
              </div>
              {(filtroDataDe || filtroDataAte) && (
                <button
                  onClick={() => { setFiltroDataDe(''); setFiltroDataAte(''); setPagina(0); }}
                  className="text-xs font-bold bg-red-50 text-red-500 border border-red-200 px-4 py-2 rounded-lg hover:bg-red-100 transition-colors"
                >
                  ✕ Limpar datas
                </button>
              )}
            </div>

            {gridErro && (
              <p className="mb-3 text-sm font-semibold text-red-600"><Icone emoji="⚠" /> {gridErro}</p>
            )}

            <div className="overflow-x-auto max-h-96 border border-line rounded-lg relative min-h-[120px]">
              {gridLoading && (
                <div className="absolute inset-0 bg-surface/70 flex items-center justify-center z-10">
                  <div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin"></div>
                </div>
              )}
              <table className={tab.tabela}>
                <thead className="sticky top-0 z-10">
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Vencimento</th>
                    <th className={tab.th}>Descrição</th>
                    <th className={tab.th}>Fornecedor</th>
                    <th className={tab.th}>Centro</th>
                    <th className={tab.th}>Forma Pagto</th>
                    <th className={tab.th}>Valor</th>
                    <th className={tab.th}>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {contasGrid.length === 0 && !gridLoading ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-subtle font-semibold text-xs">
                        Nenhuma conta encontrada.
                      </td>
                    </tr>
                  ) : (
                    contasGrid.map((c) => {
                      const vencida = !c.quitado && c.data_vencimento && c.data_vencimento < hojeISO();
                      return (
                        <tr key={c.id} className="border-t border-line hover:bg-surface-alt">
                          <td className="px-3 py-2">{formatarDataBR(c.data_vencimento)}</td>
                          <td className="px-3 py-2 font-semibold">{c.descricao || '—'}</td>
                          <td className="px-3 py-2">{c.fornecedor || '—'}</td>
                          <td className="px-3 py-2">{c.centro || '—'}</td>
                          <td className="px-3 py-2">{c.forma_pagamento || '—'}</td>
                          <td className="px-3 py-2">{formatarMoeda(c.valor)}</td>
                          <td className="px-3 py-2">
                            {c.quitado
                              ? <span className="text-green-600 font-semibold">Quitada</span>
                              : vencida
                                ? <span className="text-red-600 font-semibold">Vencida</span>
                                : <span className="text-amber-600 font-semibold">Em aberto</span>}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap justify-between items-center gap-2 mt-4">
              <button
                onClick={() => setPagina(p => Math.max(0, p - 1))}
                disabled={pagina === 0 || gridLoading}
                className="text-xs font-bold bg-canvas text-title px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
              >
                <Icone emoji="⬅" /> Anterior
              </button>
              <span className="text-xs font-semibold text-muted">
                Página {totalRegistros === 0 ? 0 : pagina + 1} de {Math.max(1, Math.ceil(totalRegistros / TAMANHO_PAGINA))}
              </span>
              <button
                onClick={() => setPagina(p => p + 1)}
                disabled={(pagina + 1) * TAMANHO_PAGINA >= totalRegistros || gridLoading}
                className="text-xs font-bold bg-canvas text-title px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
              >
                Próxima <Icone emoji="➡" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
