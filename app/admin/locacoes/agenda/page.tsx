"use client";

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { agendaAction } from './actions';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import { useToast } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarDataBR } from '../../../lib/formatadores';
import { somarDias, hojeISO, semDataDeFim } from '../../../lib/locacao/datas';
import { STATUS_FICHA, numeroFicha } from '../reservas/statusFicha';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Agenda de disponibilidade (2026-11-17): uma linha por equipamento, uma
// coluna por dia; a célula mostra quanto sobra LIVRE (estoque − reservado).
// Ocupação = fichas do P2S importadas (aprovadas/em locação) + fichas daqui
// reservadas, com dias de preparo/retorno de cada produto.

interface Produto {
  produto_id: number; nome: string; codigo: string | null; controle: 'INDIVIDUAL' | 'QUANTIDADE';
  capacidade: number; ocupacao: number[]; categoria: string | null; unidade: string | null;
  alocacoes: { ficha_id: number; quantidade: number; inicio: string; fim: string }[];
}
interface FichaRef {
  id: number; status: keyof typeof STATUS_FICHA; origem: 'SISTEMA' | 'P2S'; p2s_numero: string | null; p2s_status: string | null;
  data_inicio: string; data_fim: string; cliente: string; evento: string | null;
}

const PERIODOS = [14, 30, 60, 90];
const SEMANA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const diaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

function corCelula(ocup: number, cap: number): string {
  if (ocup <= 0) return '';
  const livre = cap - ocup;
  if (livre < 0) return 'bg-red-500 text-white font-semibold';
  if (livre === 0) return 'bg-orange-400 text-white font-semibold';
  const uso = cap > 0 ? ocup / cap : 1;
  if (uso >= 0.75) return 'bg-amber-300 text-amber-900 font-semibold';
  if (uso >= 0.4) return 'bg-amber-100 text-amber-800 font-semibold';
  return 'bg-emerald-100 text-emerald-800 font-semibold';
}

export default function AgendaPage() {
  const router = useRouter();
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [empresas, setEmpresas] = useState<{ id: number; nome: string }[]>([]);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [inicio, setInicio] = useState(hojeISO());
  const [periodo, setPeriodo] = useState(30);
  const [dias, setDias] = useState<string[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [fichas, setFichas] = useState<Record<number, FichaRef>>({});
  const [ultimaImportacao, setUltimaImportacao] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  const [busca, setBusca] = useState('');
  const [categoria, setCategoria] = useState('');
  const [soComReserva, setSoComReserva] = useState(true);
  const [soConflito, setSoConflito] = useState(false);
  const [detalhe, setDetalhe] = useState<{ produto: Produto; dia: string | null } | null>(null);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    let cancelado = false;
    (async () => {
      setCarregando(true);
      const r = await agendaAction({ empresa_id: empresaId, inicio, dias: periodo }, accessToken);
      if (cancelado) return;
      if (r.ok) {
        setEmpresas(r.info.empresas); setDias(r.info.dias); setProdutos(r.info.produtos); setFichas(r.info.fichas);
        setUltimaImportacao(r.info.ultimaImportacaoP2s);
        if (r.info.empresaId && r.info.empresaId !== empresaId) setEmpresaId(r.info.empresaId);
      } else toast(r.erro || 'Erro ao carregar a agenda.', 'error');
      setCarregando(false);
    })();
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, empresaId, inicio, periodo]);

  const categorias = useMemo(() => [...new Set(produtos.map(p => p.categoria).filter(Boolean) as string[])].sort(), [produtos]);
  const temConflito = (p: Produto) => p.ocupacao.some(o => o > p.capacidade);
  const temReserva = (p: Produto) => p.ocupacao.some(o => o > 0);

  const visiveis = produtos.filter(p => {
    if (soComReserva && !temReserva(p)) return false;
    if (soConflito && !temConflito(p)) return false;
    if (categoria && p.categoria !== categoria) return false;
    const t = busca.trim().toLowerCase();
    if (t && ![p.nome, p.codigo, p.categoria].some(x => (x || '').toLowerCase().includes(t))) return false;
    return true;
  });

  const comConflito = produtos.filter(temConflito);
  const diasConflito = produtos.reduce((s, p) => s + p.ocupacao.filter(o => o > p.capacidade).length, 0);
  const fichasNoPeriodo = new Set(produtos.flatMap(p => p.alocacoes.map(a => a.ficha_id))).size;
  const hoje = hojeISO();

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar a Agenda de Disponibilidade." voltarPara="/admin/locacoes" />;

  const fichasDoDetalhe = detalhe
    ? detalhe.produto.alocacoes.filter(a => !detalhe.dia || (a.inicio <= detalhe.dia && a.fim >= detalhe.dia))
    : [];
  const rotuloFicha = (f?: FichaRef, id?: number) => (f?.origem === 'P2S' ? `P2S ${f.p2s_numero}` : numeroFicha(f?.id || id || 0));

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1800px]"><CabecalhoPagina titulo="Agenda de Disponibilidade" descricao="Calendário por equipamento: quanto sobra livre em cada dia, com as reservas do P2S e as daqui, e as faltas em destaque." /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-[1800px] mx-auto space-y-4">

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button onClick={() => { setSoConflito(true); setSoComReserva(true); }}
              className={`text-left bg-surface p-4 rounded-xl border shadow-sm ${comConflito.length ? 'border-red-200 hover:border-red-400' : 'border-line'}`}>
              <p className={`text-2xl font-semibold ${comConflito.length ? 'text-red-600' : 'text-title'}`}>{carregando ? '—' : comConflito.length}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Equipamentos com falta</p>
              <p className="text-[11px] text-subtle mt-1">{carregando ? '' : `${diasConflito} dia(s)-equipamento acima do estoque`}</p>
            </button>
            <div className="bg-surface p-4 rounded-xl border border-line shadow-sm">
              <p className="text-2xl font-semibold text-title">{carregando ? '—' : produtos.filter(temReserva).length}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Equipamentos reservados</p>
              <p className="text-[11px] text-subtle mt-1">{carregando ? '' : `de ${produtos.length} com estoque/reserva`}</p>
            </div>
            <div className="bg-surface p-4 rounded-xl border border-line shadow-sm">
              <p className="text-2xl font-semibold text-title">{carregando ? '—' : fichasNoPeriodo}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Fichas ocupando o período</p>
            </div>
            <div className="bg-surface p-4 rounded-xl border border-line shadow-sm">
              <p className="text-xs font-semibold text-title mt-1">{ultimaImportacao ? new Date(ultimaImportacao).toLocaleString('pt-BR') : '—'}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Última importação do P2S</p>
              <p className="text-[11px] text-subtle mt-1">automática às 11h e 17h</p>
            </div>
          </div>

          <div className="bg-surface rounded-xl border border-line shadow-sm p-4">
            <div className="flex flex-wrap items-center gap-2">
              {empresas.length > 1 && empresas.map(e => (
                <button key={e.id} onClick={() => setEmpresaId(e.id)}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border-2 ${empresaId === e.id ? `${corSeloEmpresa(e.id)} border-current` : 'bg-surface text-muted border-line'}`}>{e.nome}</button>
              ))}
              <div className="flex items-center gap-1 ml-1">
                <button onClick={() => setInicio(somarDias(inicio, -periodo))} className={botaoCls('secundario', 'sm')} title="Período anterior"><Icone emoji="◀" /></button>
                <input type="date" value={inicio} onChange={e => e.target.value && setInicio(e.target.value)} className="border border-line-strong rounded-lg px-2 py-1.5 text-xs" />
                <button onClick={() => setInicio(somarDias(inicio, periodo))} className={botaoCls('secundario', 'sm')} title="Próximo período"><Icone emoji="▶" /></button>
                <button onClick={() => setInicio(hojeISO())} className={botaoCls('secundario', 'sm')}>Hoje</button>
              </div>
              <div className="flex rounded-lg border border-line-strong overflow-hidden">
                {PERIODOS.map(p => (
                  <button key={p} onClick={() => setPeriodo(p)} className={`px-2.5 py-1.5 text-[11px] font-semibold ${periodo === p ? 'bg-navy text-white' : 'bg-surface text-muted'}`}>{p}d</button>
                ))}
              </div>
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar equipamento..."
                className="border border-line-strong rounded-lg px-3 py-1.5 text-xs w-52 focus:outline-none focus:border-accent" />
              <select value={categoria} onChange={e => setCategoria(e.target.value)} className="border border-line-strong rounded-lg px-2 py-1.5 text-xs font-semibold text-title max-w-[180px]">
                <option value="">Todas as categorias</option>
                {categorias.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-[12px] font-medium text-muted"><input type="checkbox" checked={soComReserva} onChange={e => setSoComReserva(e.target.checked)} />Só reservados</label>
              <label className="flex items-center gap-1.5 text-[12px] font-medium text-red-600"><input type="checkbox" checked={soConflito} onChange={e => setSoConflito(e.target.checked)} />Só com falta</label>
            </div>
            <div className="flex flex-wrap items-center gap-3 mt-3 text-[11px] text-muted">
              <span className="font-semibold ">Célula = quanto sobra livre:</span>
              <span className="flex items-center gap-1"><span className="w-4 h-3 rounded bg-emerald-100 border border-emerald-200" />pouco uso</span>
              <span className="flex items-center gap-1"><span className="w-4 h-3 rounded bg-amber-100" />40%+</span>
              <span className="flex items-center gap-1"><span className="w-4 h-3 rounded bg-amber-300" />75%+</span>
              <span className="flex items-center gap-1"><span className="w-4 h-3 rounded bg-orange-400" />esgotado (0)</span>
              <span className="flex items-center gap-1"><span className="w-4 h-3 rounded bg-red-500" />falta (negativo)</span>
              <span>· vazio = nada reservado · clique na célula para ver as fichas</span>
            </div>
          </div>

          <div className="bg-surface rounded-xl border border-line shadow-sm overflow-hidden">
            {carregando ? (
              <p className="text-sm text-subtle py-10 text-center">Carregando agenda...</p>
            ) : visiveis.length === 0 ? (
              <p className="text-sm text-subtle py-10 text-center">Nenhum equipamento com esses filtros no período.</p>
            ) : (
              <div className="overflow-auto max-h-[70vh]">
                <table className="text-[11px] border-separate border-spacing-0">
                  <thead className="sticky top-0 z-10">
                    <tr className={tab.cabecalho}>
                      <th className={`${tab.th} sticky left-0 z-30 bg-surface border-b border-r border-line text-left min-w-[260px]`}>Equipamento · estoque</th>
                      {dias.map(d => {
                        const ds = diaSemana(d), fds = ds === 0 || ds === 6;
                        return (
                          <th key={d} className={`border-b border-line px-0.5 py-1 min-w-[34px] text-center font-semibold ${d === hoje ? 'bg-navy text-white' : fds ? 'bg-surface-muted text-muted' : 'bg-surface text-muted'}`}>
                            <div className="text-[11px]">{SEMANA[ds]}</div>
                            <div>{d.slice(8, 10)}</div>
                            {(d.slice(8, 10) === '01' || d === dias[0]) && <div className="text-[11px] uppercase">{['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(d.slice(5, 7)) - 1]}</div>}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {visiveis.map(p => (
                      <tr key={p.produto_id} className="group">
                        <td className="sticky left-0 z-10 bg-surface group-hover:bg-surface-alt border-b border-r border-surface-muted p-1.5">
                          <button onClick={() => setDetalhe({ produto: p, dia: null })} className="text-left w-full">
                            <p className={`font-semibold text-[11px] leading-tight truncate max-w-[250px] ${temConflito(p) ? 'text-red-600' : 'text-title'}`} title={p.nome}>{p.nome}</p>
                            <p className="text-[11px] text-subtle truncate max-w-[250px]">
                              {[p.codigo, `estoque ${fmt(p.capacidade)}${p.unidade ? ` ${p.unidade}` : ''}`, p.controle === 'INDIVIDUAL' ? 'patrimônio' : null].filter(Boolean).join(' · ')}
                            </p>
                          </button>
                        </td>
                        {p.ocupacao.map((o, i) => {
                          const d = dias[i];
                          const ds = diaSemana(d);
                          const livre = p.capacidade - o;
                          return (
                            <td key={d} onClick={() => o > 0 && setDetalhe({ produto: p, dia: d })}
                              title={o > 0 ? `${formatarDataBR(d)}: ${fmt(o)} reservado(s) de ${fmt(p.capacidade)} — ${livre < 0 ? `FALTAM ${fmt(-livre)}` : `${fmt(livre)} livre(s)`}` : `${formatarDataBR(d)}: livre (${fmt(p.capacidade)})`}
                              className={`border-b border-surface-muted text-center h-8 ${o > 0 ? 'cursor-pointer hover:ring-2 hover:ring-accent hover:ring-inset' : ''} ${corCelula(o, p.capacidade) || (ds === 0 || ds === 6 ? 'bg-surface-alt' : '')} ${d === hoje ? 'border-x-2 border-x-navy/30' : ''}`}>
                              {o > 0 ? fmt(livre) : ''}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {!carregando && visiveis.length > 0 && (
              <p className="text-[11px] text-subtle px-4 py-2 border-t border-surface-muted">
                {visiveis.length} equipamento(s) · {formatarDataBR(dias[0])} a {formatarDataBR(dias[dias.length - 1])}. Estoque = saldo menos manutenção (ou patrimônios ativos). O período de cada reserva já inclui os dias de preparo e retorno do equipamento.
              </p>
            )}
          </div>
        </div>
      </div>

      <Modal open={!!detalhe} onClose={() => setDetalhe(null)} maxWidthClassName="max-w-3xl"
        title={detalhe ? `${detalhe.produto.nome}${detalhe.dia ? ` · ${formatarDataBR(detalhe.dia)}` : ''}` : ''}>
        {detalhe && (
          <>
            <div className="flex flex-wrap gap-4 text-xs">
              <span>Estoque: <strong>{fmt(detalhe.produto.capacidade)}</strong></span>
              {detalhe.dia && (() => {
                const o = detalhe.produto.ocupacao[dias.indexOf(detalhe.dia)] || 0;
                const livre = detalhe.produto.capacidade - o;
                return <>
                  <span>Reservado no dia: <strong>{fmt(o)}</strong></span>
                  <span className={livre < 0 ? 'text-red-600 font-semibold' : 'text-emerald-700 font-semibold'}>{livre < 0 ? `Faltam ${fmt(-livre)}` : `Livre: ${fmt(livre)}`}</span>
                </>;
              })()}
              {!detalhe.dia && <span className="text-muted">Todas as reservas no período mostrado</span>}
            </div>
            {fichasDoDetalhe.length === 0 ? (
              <p className="text-sm text-subtle">Nenhuma reserva.</p>
            ) : (
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Ficha</th><th className={tab.th}>Cliente / evento</th><th className={tab.th}>Na agenda</th><th className={`${tab.th} text-right`}>Qtd</th><th className={tab.th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {fichasDoDetalhe.map(a => {
                    const f = fichas[a.ficha_id];
                    return (
                      <tr key={a.ficha_id} onClick={() => router.push(`/admin/locacoes/reservas/${a.ficha_id}`)} className="border-b border-surface-muted hover:bg-surface-alt cursor-pointer">
                        <td className="px-3 py-2 font-semibold text-title whitespace-nowrap">
                          {f?.origem === 'P2S' && <span className="text-[11px] font-semibold px-1 py-0.5 rounded bg-orange-100 text-orange-700 mr-1">P2S</span>}
                          {rotuloFicha(f, a.ficha_id)}
                        </td>
                        <td className="px-3 py-2"><p className="font-semibold">{f?.cliente || '—'}</p>{f?.evento && <p className="text-[11px] text-muted">{f.evento}</p>}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{formatarDataBR(a.inicio)} a {semDataDeFim(a.fim) ? <span className="font-semibold text-red-600" title="Passou o retorno e não houve baixa: segue preso até a devolução">até a baixa (atrasado)</span> : formatarDataBR(a.fim)}</td>
                        <td className="px-3 py-2 text-right font-semibold">{fmt(a.quantidade)}</td>
                        <td className="px-3 py-2">{f && <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap ${STATUS_FICHA[f.status]?.cls}`}>{STATUS_FICHA[f.status]?.rotulo}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <p className="text-[11px] text-subtle">"Na agenda" já inclui preparo e retorno. Clique na ficha para abrir.</p>
          </>
        )}
      </Modal>
    </div>
  );
}
