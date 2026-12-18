"use client";

import { useState, useEffect } from 'react';
import { Analytics } from "@vercel/analytics/next";
import {
  listarContasReceberAction, resumoContasReceberAction, sincronizarContasReceberP2sAction, buscarUltimaSincronizacaoContasReceberAction,
  type SituacaoReceber,
} from './actions';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import UltimaSincronizacaoInfo from '../../../components/ui/UltimaSincronizacaoInfo';
import type { UltimaSincronizacao } from '../../../lib/syncLog';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { AcessoNegado, Aviso, BarraFiltros, Botao, CabecalhoPagina, Card, Carregando, CarregandoPagina, ChipFiltro, cls, Indicador, Indicadores, PaginaErp, Selo, tab, Vazio } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Contas a Receber sincronizadas do PrimeStart (pedido de 2026-11-15) —
// irmã de /admin/financeiro/contas-pagar. A leitura vem do servidor, já
// filtrada pelas empresas do usuário (ver actions.ts).

interface ContaReceberGrid {
  id: number; empresa_id: number | null; cliente: string | null; descricao: string | null;
  documento: string | null; num_documento: string | null; num_parcela: string | null; evento: string | null;
  centro_financeiro: string | null; forma_pagamento: string | null; conta_financeira: string | null;
  valor_final: number | null; valor_pago: number | null;
  data_emissao: string | null; data_vencimento: string | null; data_quitacao: string | null; quitado: boolean; prorrogado: boolean;
}
type ValorQtd = { valor: number; qtd: number };
interface Resumo { aVencer: ValorQtd; aVencer7d: ValorQtd; vencidoAte1Ano: ValorQtd; vencidoMais1Ano: ValorQtd; recebidoMes: ValorQtd }
interface EmpresaOpcao { id: number; nome: string; fonte_recebimentos: 'P2S' | 'EXTERNA' }

const formatarDataBR = (iso: string | null): string => {
  if (!iso) return '—';
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
};
const formatarMoeda = (v: number | null | undefined): string =>
  v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const diasEntre = (de: string, ate: string) => Math.round((new Date(`${ate}T12:00:00Z`).getTime() - new Date(`${de}T12:00:00Z`).getTime()) / 86_400_000);

const SITUACOES: { valor: SituacaoReceber; rotulo: string }[] = [
  { valor: 'abertas', rotulo: 'Em aberto (todas)' },
  { valor: 'a_vencer', rotulo: 'A vencer' },
  { valor: 'vencidas_ate_1_ano', rotulo: 'Vencidas (até 1 ano)' },
  { valor: 'vencidas_mais_1_ano', rotulo: 'Vencidas há mais de 1 ano' },
  { valor: 'vencidas', rotulo: 'Vencidas (todas)' },
  { valor: 'quitadas', rotulo: 'Recebidas' },
  { valor: 'todas', rotulo: 'Todas' },
];

export default function ContasReceberPage() {
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [sincronizando, setSincronizando] = useState(false);
  const [feedback, setFeedback] = useState<{ show: boolean; msg: string; tipo: 'success' | 'error' }>({ show: false, msg: '', tipo: 'success' });

  const [linhas, setLinhas] = useState<ContaReceberGrid[]>([]);
  const [empresas, setEmpresas] = useState<EmpresaOpcao[]>([]);
  const [gridLoading, setGridLoading] = useState(true);
  const [gridErro, setGridErro] = useState('');
  const [filtroTexto, setFiltroTexto] = useState('');
  const [filtroSituacao, setFiltroSituacao] = useState<SituacaoReceber>('vencidas_ate_1_ano');
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  const [filtroDataDe, setFiltroDataDe] = useState('');
  const [filtroDataAte, setFiltroDataAte] = useState('');
  const [pagina, setPagina] = useState(0);
  const [total, setTotal] = useState(0);
  const [soma, setSoma] = useState(0);
  const [tamanhoPagina, setTamanhoPagina] = useState(50);
  const [hoje, setHoje] = useState(new Date().toISOString().slice(0, 10));
  const [refresh, setRefresh] = useState(0);

  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [ultimaSync, setUltimaSync] = useState<UltimaSincronizacao | null>(null);
  const [ultimaSyncLoading, setUltimaSyncLoading] = useState(true);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    let ativo = true;
    buscarUltimaSincronizacaoContasReceberAction(accessToken).then(res => {
      if (!ativo) return;
      if (res.ok) setUltimaSync(res.info);
      setUltimaSyncLoading(false);
    });
    return () => { ativo = false; };
  }, [authLoading, acessoNegado, accessToken, refresh]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    let ativo = true;
    resumoContasReceberAction(filtroEmpresa, accessToken).then(res => { if (ativo && res.ok) setResumo(res.info); });
    return () => { ativo = false; };
  }, [authLoading, acessoNegado, accessToken, filtroEmpresa, refresh]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    let ativo = true;
    const handle = setTimeout(async () => {
      setGridLoading(true);
      const res = await listarContasReceberAction({ texto: filtroTexto, situacao: filtroSituacao, empresaId: filtroEmpresa, de: filtroDataDe, ate: filtroDataAte, pagina }, accessToken);
      if (!ativo) return;
      if (!res.ok) { setGridErro(res.erro || 'Erro ao carregar.'); setLinhas([]); }
      else {
        setGridErro('');
        setLinhas(res.info.linhas); setEmpresas(res.info.empresas); setTotal(res.info.total); setSoma(res.info.soma);
        setTamanhoPagina(res.info.tamanhoPagina); if (res.info.hoje) setHoje(res.info.hoje);
      }
      setGridLoading(false);
    }, 300);
    return () => { ativo = false; clearTimeout(handle); };
  }, [authLoading, acessoNegado, accessToken, pagina, filtroSituacao, filtroTexto, filtroEmpresa, filtroDataDe, filtroDataAte, refresh]);

  const sincronizarViaApi = async () => {
    setSincronizando(true);
    setFeedback({ show: false, msg: '', tipo: 'success' });
    try {
      const res = await sincronizarContasReceberP2sAction(accessToken);
      if (!res.ok) { setFeedback({ show: true, tipo: 'error', msg: `Falha ao sincronizar com o PrimeStart: ${res.erro}` }); return; }
      setFeedback({ show: true, tipo: 'success', msg: `${res.info.processados} título(s) sincronizado(s) do PrimeStart (${res.info.abertas} em aberto, ${res.info.quitadas} recebidos).` });
      setPagina(0);
      setUltimaSyncLoading(true);
      setRefresh(v => v + 1);
    } finally {
      setSincronizando(false);
    }
  };

  const mudar = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setPagina(0); };
  const quitadas = filtroSituacao === 'quitadas';
  const empresaFonteExterna = filtroEmpresa ? empresas.find(e => e.id === filtroEmpresa)?.fonte_recebimentos === 'EXTERNA' : false;

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Contas a Receber." voltarPara="/admin/financeiro" />;

  const cartoes: { titulo: string; v?: ValorQtd; destaque?: boolean; filtro: SituacaoReceber; dica?: string }[] = [
    { titulo: 'A vencer', v: resumo?.aVencer, filtro: 'a_vencer', dica: resumo ? `${formatarMoeda(resumo.aVencer7d.valor)} nos próximos 7 dias` : undefined },
    { titulo: 'Vencido até 1 ano', v: resumo?.vencidoAte1Ano, destaque: (resumo?.vencidoAte1Ano.qtd ?? 0) > 0, filtro: 'vencidas_ate_1_ano', dica: 'Inadimplência real' },
    { titulo: 'Vencido há mais de 1 ano', v: resumo?.vencidoMais1Ano, filtro: 'vencidas_mais_1_ano', dica: 'Quase sempre baixa pendente no P2S' },
    { titulo: 'Recebido no mês', v: resumo?.recebidoMes, filtro: 'quitadas', dica: `Desde 01/${hoje.slice(5, 7)}` },
  ];

  return (
    <PaginaErp>
      <Analytics />
      <CabecalhoPagina
        titulo="Contas a Receber"
        descricao="Títulos a receber sincronizados do PrimeStart (P2S) — a vencer, inadimplência por empresa e recebidos."
        acoes={<Botao variante="primario" onClick={sincronizarViaApi} carregando={sincronizando}>{!sincronizando && <Icone emoji="🔄" />} {sincronizando ? 'Sincronizando…' : 'Sincronizar agora'}</Botao>}
      />

      <Indicadores>
        {cartoes.map(c => (
          <Indicador
            key={c.titulo}
            rotulo={c.titulo}
            valor={c.v ? formatarMoeda(c.v.valor) : '—'}
            sub={<>{c.v ? `${c.v.qtd} título(s)` : 'carregando...'}{c.dica ? ` · ${c.dica}` : ''}</>}
            tom={c.destaque ? 'perigo' : 'padrao'}
            ativo={filtroSituacao === c.filtro}
            onClick={() => { setFiltroSituacao(c.filtro); setFiltroDataDe(''); setFiltroDataAte(''); setPagina(0); }}
          />
        ))}
      </Indicadores>

      <Aviso tom="neutro">
        A sincronização puxa do PrimeStart (produção) todos os títulos em aberto (inclusive vencidos) e os recebidos com vencimento nos últimos ~13 meses. Roda sozinha às 9h30, 11h e 17h e leva cerca de 1 minuto.
        <UltimaSincronizacaoInfo info={ultimaSync} carregando={ultimaSyncLoading} />
      </Aviso>

      {feedback.show && (
        <Aviso tom={feedback.tipo === 'success' ? 'sucesso' : 'perigo'}>
          <Icone emoji={feedback.tipo === 'success' ? '✅' : '⚠'} /> {feedback.msg}
        </Aviso>
      )}

      <Card semPadding titulo="Títulos" acoes={<span className="text-[12px] font-medium text-muted">{total} título(s) · {formatarMoeda(soma)}</span>}>
        <div className="space-y-3 border-b border-line p-4">
          <BarraFiltros
            acoes={(filtroDataDe || filtroDataAte) ? (
              <Botao variante="fantasma" tamanho="sm" onClick={() => { setFiltroDataDe(''); setFiltroDataAte(''); setPagina(0); }}>✕ Limpar datas</Botao>
            ) : undefined}
          >
            <input type="text" value={filtroTexto} onChange={(e) => mudar(setFiltroTexto)(e.target.value)}
              placeholder="Cliente, descrição, nº do documento, evento ou centro…"
              className={`${cls.filtro} w-full sm:w-80`} />
            <select value={filtroSituacao} onChange={(e) => mudar(setFiltroSituacao)(e.target.value as SituacaoReceber)} className={cls.filtro}>
              {SITUACOES.map(s => <option key={s.valor} value={s.valor}>{s.rotulo}</option>)}
            </select>
            <label className="flex items-center gap-2 text-[12px] font-medium text-muted">
              {quitadas ? 'Recebido de' : 'Vencimento de'}
              <input type="date" value={filtroDataDe} onChange={(e) => mudar(setFiltroDataDe)(e.target.value)} className={cls.filtro} />
            </label>
            <label className="flex items-center gap-2 text-[12px] font-medium text-muted">
              até
              <input type="date" value={filtroDataAte} onChange={(e) => mudar(setFiltroDataAte)(e.target.value)} className={cls.filtro} />
            </label>
          </BarraFiltros>
          {empresas.length > 1 && (
            <BarraFiltros>
              <ChipFiltro ativo={filtroEmpresa === null} corAtivo={corSeloEmpresa(null)} onClick={() => mudar(setFiltroEmpresa)(null)}>Todas</ChipFiltro>
              {empresas.map(e => (
                <ChipFiltro key={e.id} ativo={filtroEmpresa === e.id} corAtivo={corSeloEmpresa(e.id)} onClick={() => mudar(setFiltroEmpresa)(e.id)}>{e.nome}</ChipFiltro>
              ))}
            </BarraFiltros>
          )}
          {empresaFonteExterna && (
            <Aviso tom="alerta">
              Os recebimentos desta empresa estão marcados como “outra fonte” em Empresas do Grupo — os títulos do P2S abaixo podem não refletir o que foi recebido.
            </Aviso>
          )}
        </div>

        {gridErro && <div className="p-4 pb-0"><Aviso tom="perigo"><Icone emoji="⚠" /> {gridErro}</Aviso></div>}

        {gridLoading && linhas.length === 0 ? <Carregando /> : linhas.length === 0 ? (
          <Vazio icone="📭">Nenhum título encontrado com esses filtros.</Vazio>
        ) : (
          <div className={`${tab.rolagem} max-h-[560px] ${gridLoading ? 'opacity-60' : ''}`}>
            <table className={tab.tabela}>
              <thead className="sticky top-0 z-10">
                <tr className={tab.cabecalho}>
                  <th className={tab.th}>{quitadas ? 'Recebido em' : 'Vencimento'}</th>
                  <th className={tab.th}>Cliente</th>
                  <th className={tab.th}>Documento</th>
                  <th className={tab.th}>Evento</th>
                  <th className={tab.th}>Centro</th>
                  {empresas.length > 1 && <th className={tab.th}>Empresa</th>}
                  <th className={`${tab.th} text-right`}>Valor</th>
                  <th className={tab.th}>Situação</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map(c => {
                  const vencida = !c.quitado && !!c.data_vencimento && c.data_vencimento < hoje;
                  const atraso = vencida && c.data_vencimento ? diasEntre(c.data_vencimento, hoje) : 0;
                  const empresa = empresas.find(e => e.id === c.empresa_id);
                  return (
                    <tr key={c.id} className={tab.linha}>
                      <td className={`${tab.td} whitespace-nowrap ${vencida && atraso <= 365 ? 'font-medium text-danger' : ''}`}>{formatarDataBR(c.quitado ? c.data_quitacao : c.data_vencimento)}</td>
                      <td className={`${tab.td} font-medium text-title`}>{c.cliente || '—'}</td>
                      <td className={`${tab.td} whitespace-nowrap`}>{[c.documento, c.num_documento].filter(Boolean).join(' ') || '—'}{c.num_parcela ? <span className="text-subtle"> · {c.num_parcela}</span> : null}</td>
                      <td className={tab.td}>{c.evento || '—'}</td>
                      <td className={tab.td}>{c.centro_financeiro || '—'}</td>
                      {empresas.length > 1 && (
                        <td className={tab.td}>{empresa ? <span className={`inline-flex w-fit items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${corSeloEmpresa(empresa.id)}`}>{empresa.nome}</span> : '—'}</td>
                      )}
                      <td className={`${tab.td} ${tab.num} font-semibold`}>{formatarMoeda(c.quitado ? (c.valor_pago || c.valor_final) : c.valor_final)}</td>
                      <td className={`${tab.td} whitespace-nowrap`}>
                        {c.quitado
                          ? <Selo tom="sucesso">Recebido</Selo>
                          : vencida
                            ? <Selo tom={atraso > 365 ? 'neutro' : 'perigo'} title={atraso > 365 ? 'Vencido há mais de 1 ano — provável baixa pendente no P2S' : undefined}>Vencido há {atraso} dia{atraso === 1 ? '' : 's'}</Selo>
                            : <Selo tom="info">Em aberto{c.prorrogado ? ' (prorrogado)' : ''}</Selo>}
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
          <span className="text-[12px] font-medium text-muted">Página {total === 0 ? 0 : pagina + 1} de {Math.max(1, Math.ceil(total / tamanhoPagina))}</span>
          <Botao tamanho="sm" onClick={() => setPagina(p => p + 1)} disabled={(pagina + 1) * tamanhoPagina >= total || gridLoading}>Próxima <Icone emoji="➡" /></Botao>
        </div>
      </Card>
    </PaginaErp>
  );
}
