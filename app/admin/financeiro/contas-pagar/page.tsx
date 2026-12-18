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
import { AcessoNegado, Aviso, BarraFiltros, Botao, CabecalhoPagina, Card, Carregando, CarregandoPagina, cls, PaginaErp, Selo, tab, Vazio } from '../../../components/ui/erp';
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
    <PaginaErp>
      <Analytics />
      <CabecalhoPagina
        titulo="Contas a Pagar"
        descricao="Contas a pagar da locadora sincronizadas direto do PrimeStart (P2S) — em aberto, vencidas e quitadas."
        acoes={<Botao variante="primario" onClick={sincronizarViaApi} carregando={sincronizando}>{!sincronizando && <Icone emoji="🔄" />} {sincronizando ? 'Sincronizando…' : 'Sincronizar agora'}</Botao>}
      />

      <Aviso tom="neutro">
        A sincronização puxa do PrimeStart (produção) as contas quitadas com vencimento nos últimos ~13 meses (sem limite para a frente) e as em aberto com vencimento a partir de hoje. Contas em aberto já vencidas antes de hoje não são trazidas. Não há envio manual de arquivo: a integração é só pela API.
        <UltimaSincronizacaoInfo info={ultimaSync} carregando={ultimaSyncLoading} />
      </Aviso>

      {feedback.show && (
        <Aviso tom={feedback.tipo === 'success' ? 'sucesso' : 'perigo'}>
          <Icone emoji={feedback.tipo === 'success' ? '✅' : '⚠'} /> {feedback.msg}
        </Aviso>
      )}

      <Card semPadding titulo="Contas" acoes={<span className="text-[12px] font-medium text-muted">{totalRegistros} registro(s)</span>}>
        <div className="border-b border-line p-4">
          <BarraFiltros
            acoes={(filtroDataDe || filtroDataAte) ? (
              <Botao variante="fantasma" tamanho="sm" onClick={() => { setFiltroDataDe(''); setFiltroDataAte(''); setPagina(0); }}>✕ Limpar datas</Botao>
            ) : undefined}
          >
            <input
              type="text"
              value={filtroTexto}
              onChange={(e) => { setFiltroTexto(e.target.value); setPagina(0); }}
              placeholder="Descrição, fornecedor ou centro…"
              className={`${cls.filtro} w-full sm:w-72`}
            />
            <select
              value={filtroSituacao}
              onChange={(e) => { setFiltroSituacao(e.target.value as typeof filtroSituacao); setPagina(0); }}
              className={cls.filtro}
            >
              <option value="abertas">Em aberto</option>
              <option value="vencidas">Vencidas</option>
              <option value="quitadas">Quitadas</option>
              <option value="todas">Todas</option>
            </select>
            <label className="flex items-center gap-2 text-[12px] font-medium text-muted">
              Vencimento de
              <input type="date" value={filtroDataDe} onChange={(e) => { setFiltroDataDe(e.target.value); setPagina(0); }} className={cls.filtro} />
            </label>
            <label className="flex items-center gap-2 text-[12px] font-medium text-muted">
              até
              <input type="date" value={filtroDataAte} onChange={(e) => { setFiltroDataAte(e.target.value); setPagina(0); }} className={cls.filtro} />
            </label>
          </BarraFiltros>
        </div>

        {gridErro && <div className="p-4 pb-0"><Aviso tom="perigo"><Icone emoji="⚠" /> {gridErro}</Aviso></div>}

        {gridLoading && contasGrid.length === 0 ? <Carregando /> : contasGrid.length === 0 ? (
          <Vazio icone="📭">Nenhuma conta encontrada com esses filtros.</Vazio>
        ) : (
          <div className={`${tab.rolagem} relative max-h-[560px] ${gridLoading ? 'opacity-60' : ''}`}>
            <table className={tab.tabela}>
              <thead className="sticky top-0 z-10">
                <tr className={tab.cabecalho}>
                  <th className={tab.th}>Vencimento</th>
                  <th className={tab.th}>Descrição</th>
                  <th className={tab.th}>Fornecedor</th>
                  <th className={tab.th}>Centro</th>
                  <th className={tab.th}>Forma de pagamento</th>
                  <th className={`${tab.th} text-right`}>Valor</th>
                  <th className={tab.th}>Situação</th>
                </tr>
              </thead>
              <tbody>
                {contasGrid.map((c) => {
                  const vencida = !c.quitado && !!c.data_vencimento && c.data_vencimento < hojeISO();
                  return (
                    <tr key={c.id} className={tab.linha}>
                      <td className={`${tab.td} whitespace-nowrap ${vencida ? 'font-medium text-danger' : ''}`}>{formatarDataBR(c.data_vencimento)}</td>
                      <td className={`${tab.td} font-medium text-title`}>{c.descricao || '—'}</td>
                      <td className={tab.td}>{c.fornecedor || '—'}</td>
                      <td className={tab.td}>{c.centro || '—'}</td>
                      <td className={tab.td}>{c.forma_pagamento || '—'}</td>
                      <td className={`${tab.td} ${tab.num} font-semibold`}>{formatarMoeda(c.valor)}</td>
                      <td className={tab.td}>
                        <Selo tom={c.quitado ? 'sucesso' : vencida ? 'perigo' : 'info'}>{c.quitado ? 'Quitada' : vencida ? 'Vencida' : 'Em aberto'}</Selo>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
          <Botao tamanho="sm" onClick={() => setPagina(p => Math.max(0, p - 1))} disabled={pagina === 0 || gridLoading}><Icone emoji="⬅" /> Anterior</Botao>
          <span className="text-[12px] font-medium text-muted">
            Página {totalRegistros === 0 ? 0 : pagina + 1} de {Math.max(1, Math.ceil(totalRegistros / TAMANHO_PAGINA))}
          </span>
          <Botao tamanho="sm" onClick={() => setPagina(p => p + 1)} disabled={(pagina + 1) * TAMANHO_PAGINA >= totalRegistros || gridLoading}>Próxima <Icone emoji="➡" /></Botao>
        </div>
      </Card>
    </PaginaErp>
  );
}
