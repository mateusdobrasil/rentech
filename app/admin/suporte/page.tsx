"use client";

// Suporte e Chamados (2026-11-17) — abrir e acompanhar chamados; fila da área
// para os atendentes; visão geral para quem tem a gestão (/admin/suporte/areas).
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../components/hooks/usePageAccess';
import { HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, Indicador as IndicadorErp, Indicadores } from '../../components/ui/erp';
import { useToast } from '../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../lib/coresEmpresa';
import { PRIORIDADES, STATUS, STATUS_EM_ABERTO, ROTA_SUPORTE_AREAS } from '../../lib/suporte/constantes';
import { painelSuporteAction } from './actions';
import NovoChamado from './NovoChamado';
import DetalheChamado from './DetalheChamado';
import { dataHora, situacaoPrazo, type AreaSuporte, type ChamadoLista } from './tipos';
import { Icone } from '../../components/ui/Icone';

type Aba = 'MEUS' | 'FILA' | 'TODOS';
type FiltroStatus = 'ABERTOS' | 'RESOLVIDOS' | 'ENCERRADOS' | 'TODOS';
const ORDEM_PRIO: Record<string, number> = { URGENTE: 0, ALTA: 1, MEDIA: 2, BAIXA: 3 };

export default function SuportePage() {
  const router = useRouter();
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [carregando, setCarregando] = useState(true);
  const [eu, setEu] = useState<{ id: string; nome: string } | null>(null);
  const [gestor, setGestor] = useState(false);
  const [minhasAreas, setMinhasAreas] = useState<number[]>([]);
  const [areas, setAreas] = useState<AreaSuporte[]>([]);
  const [empresas, setEmpresas] = useState<{ id: number; nome: string }[]>([]);
  const [chamados, setChamados] = useState<ChamadoLista[]>([]);
  const [aba, setAba] = useState<Aba>('MEUS');
  const [filtroStatus, setFiltroStatus] = useState<FiltroStatus>('ABERTOS');
  const [filtroArea, setFiltroArea] = useState<number | 'TODAS'>('TODAS');
  const [soMeus, setSoMeus] = useState(false);
  const [busca, setBusca] = useState('');
  const [novo, setNovo] = useState(false);
  const [aberto, setAberto] = useState<number | null>(null);

  const carregar = async (primeira = false) => {
    const r = await painelSuporteAction(accessToken);
    setCarregando(false);
    if (!r.ok) { toast(r.erro || 'Erro ao carregar os chamados.', 'error'); return; }
    const i = r.info;
    setEu(i.eu); setGestor(i.gestor); setMinhasAreas(i.minhasAreas); setAreas(i.areas); setEmpresas(i.empresas); setChamados(i.chamados);
    if (primeira) {
      const atende = i.minhasAreas.length > 0;
      if (atende) setAba('FILA');
      if (atende && i.minhasAreas.length === 1) setFiltroArea(i.minhasAreas[0]);
    }
  };

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    carregar(true);
    // link direto do aviso: /admin/suporte?chamado=123 (sem useSearchParams → sem Suspense)
    const id = Number(new URLSearchParams(window.location.search).get('chamado'));
    if (id > 0) setAberto(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado]);

  // atualiza a lista a cada 60s com a aba visível
  useEffect(() => {
    if (authLoading || acessoNegado) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') carregar(); }, 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, accessToken]);

  const abrir = (id: number | null) => {
    setAberto(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('chamado', String(id)); else url.searchParams.delete('chamado');
    window.history.replaceState(null, '', url.toString());
  };

  const areaPor = useMemo(() => new Map(areas.map(a => [a.id, a])), [areas]);
  const atendeAlguma = minhasAreas.length > 0;

  const daAba = useMemo(() => chamados.filter(c =>
    aba === 'MEUS' ? c.sou_solicitante
      : aba === 'FILA' ? minhasAreas.includes(c.area_id)
        : true), [chamados, aba, minhasAreas]);

  const contadores = useMemo(() => {
    const abertos = (l: ChamadoLista[]) => l.filter(c => STATUS_EM_ABERTO.includes(c.status));
    const fila = chamados.filter(c => minhasAreas.includes(c.area_id));
    return {
      meusAbertos: abertos(chamados.filter(c => c.sou_solicitante)).length,
      meusParaAvaliar: chamados.filter(c => c.sou_solicitante && c.status === 'RESOLVIDO').length,
      semResponsavel: fila.filter(c => c.status === 'ABERTO' && !c.responsavel_id).length,
      comigo: abertos(fila.filter(c => c.responsavel_id === eu?.id)).length,
      atrasados: abertos(aba === 'TODOS' ? chamados : fila).filter(c => situacaoPrazo(c)?.atrasado).length,
      naoLidosMeus: chamados.filter(c => c.sou_solicitante && c.nao_lido).length,
      naoLidosFila: fila.filter(c => c.nao_lido).length,
    };
  }, [chamados, minhasAreas, eu, aba]);

  const lista = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return daAba
      .filter(c => filtroStatus === 'TODOS' ? true
        : filtroStatus === 'ABERTOS' ? STATUS_EM_ABERTO.includes(c.status)
          : filtroStatus === 'RESOLVIDOS' ? c.status === 'RESOLVIDO'
            : ['FECHADO', 'CANCELADO'].includes(c.status))
      .filter(c => aba === 'MEUS' || filtroArea === 'TODAS' || c.area_id === filtroArea)
      .filter(c => !soMeus || c.responsavel_id === eu?.id)
      .filter(c => !termo || `#${c.id} ${c.titulo} ${c.solicitante_nome} ${c.responsavel_nome || ''} ${c.categoria || ''}`.toLowerCase().includes(termo))
      .sort((a, b) => {
        if (filtroStatus === 'ABERTOS' && aba !== 'MEUS') {
          const pa = ORDEM_PRIO[a.prioridade] - ORDEM_PRIO[b.prioridade];
          if (pa) return pa;
          return new Date(a.prazo_em || 0).getTime() - new Date(b.prazo_em || 0).getTime();
        }
        return new Date(b.ultima_interacao_em).getTime() - new Date(a.ultima_interacao_em).getTime();
      });
  }, [daAba, filtroStatus, filtroArea, soMeus, busca, aba, eu]);

  if (authLoading || (carregando && !acessoNegado && !erro)) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Suporte e Chamados." />;

  const abas: { id: Aba; rotulo: string; badge: number; visivel: boolean }[] = [
    { id: 'MEUS', rotulo: 'Meus chamados', badge: contadores.naoLidosMeus, visivel: true },
    { id: 'FILA', rotulo: minhasAreas.length === 1 ? `Fila · ${areaPor.get(minhasAreas[0])?.nome || ''}` : 'Fila das minhas áreas', badge: contadores.naoLidosFila, visivel: atendeAlguma },
    { id: 'TODOS', rotulo: 'Todos', badge: 0, visivel: gestor },
  ];
  const areasDoFiltro = aba === 'FILA' ? areas.filter(a => minhasAreas.includes(a.id)) : areas;

  return (
    <div className="min-h-screen bg-canvas text-ink pt-6 pb-4 px-4">
      <Analytics />
      <div className="max-w-6xl mx-auto">
        <div className="mb-5">
          <CabecalhoPagina titulo="Suporte e Chamados" descricao="Peça ajuda para TI, Financeiro, Operacional e as outras áreas — e acompanhe cada pedido até a solução."
            acoes={<>
              {gestor && <button onClick={() => router.push(ROTA_SUPORTE_AREAS)} className={botaoCls('secundario')}><Icone emoji="⚙️" /> Áreas e atendentes</button>}
              <button onClick={() => setNovo(true)} className={botaoCls('primario')}>+ Abrir chamado</button>
            </>} />
        </div>

        {/* indicadores */}
        <div className="mb-6"><Indicadores colunas={4}>
          {aba === 'MEUS' ? (<>
            <Indicador rotulo="Meus em aberto" valor={contadores.meusAbertos} />
            <Indicador rotulo="Para avaliar" valor={contadores.meusParaAvaliar} destaque={contadores.meusParaAvaliar > 0 ? 'emerald' : undefined} onClick={() => setFiltroStatus('RESOLVIDOS')} />
            <Indicador rotulo="Com novidade" valor={contadores.naoLidosMeus} destaque={contadores.naoLidosMeus > 0 ? 'blue' : undefined} />
            <Indicador rotulo="Total aberto por mim" valor={chamados.filter(c => c.sou_solicitante).length} />
          </>) : (<>
            <Indicador rotulo="Sem responsável" valor={contadores.semResponsavel} destaque={contadores.semResponsavel > 0 ? 'blue' : undefined} onClick={() => { setFiltroStatus('ABERTOS'); setSoMeus(false); }} />
            <Indicador rotulo="Comigo" valor={contadores.comigo} onClick={() => { setFiltroStatus('ABERTOS'); setSoMeus(true); }} />
            <Indicador rotulo="Atrasados" valor={contadores.atrasados} destaque={contadores.atrasados > 0 ? 'red' : undefined} />
            <Indicador rotulo="Em aberto" valor={daAba.filter(c => STATUS_EM_ABERTO.includes(c.status)).length} />
          </>)}
        </Indicadores></div>

        {/* abas + filtros */}
        <div className="bg-surface rounded-xl border border-line shadow-sm">
          <div className="flex overflow-x-auto border-b border-line px-2">
            {abas.filter(a => a.visivel).map(a => (
              <button key={a.id} onClick={() => { setAba(a.id); setSoMeus(false); if (a.id !== 'FILA') setFiltroArea('TODAS'); else if (minhasAreas.length === 1) setFiltroArea(minhasAreas[0]); }}
                className={`relative whitespace-nowrap px-4 py-3 text-sm transition-colors ${aba === a.id ? 'text-title font-semibold' : 'text-muted font-medium hover:text-ink'}`}>
                {a.rotulo}
                {a.badge > 0 && <span className="ml-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-white text-[11px]">{a.badge}</span>}
                {aba === a.id && <span className="absolute left-3 right-3 -bottom-px h-[3px] rounded-full bg-navy" />}
              </button>
            ))}
          </div>

          <div className="p-4 flex flex-col lg:flex-row gap-3 lg:items-center">
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por número, assunto, pessoa…"
              className="flex-1 min-w-0 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            <div className="flex flex-wrap gap-2">
              <div className="inline-flex rounded-lg border border-line-strong overflow-hidden text-[12px] font-medium">
                {(['ABERTOS', 'RESOLVIDOS', 'ENCERRADOS', 'TODOS'] as FiltroStatus[]).map(s => (
                  <button key={s} onClick={() => setFiltroStatus(s)} className={`px-3 py-2 ${filtroStatus === s ? 'bg-navy text-white' : 'bg-surface text-muted hover:bg-surface-muted'}`}>
                    {s === 'ABERTOS' ? 'Em aberto' : s === 'RESOLVIDOS' ? 'Resolvidos' : s === 'ENCERRADOS' ? 'Encerrados' : 'Todos'}
                  </button>
                ))}
              </div>
              {aba !== 'MEUS' && areasDoFiltro.length > 1 && (
                <select value={filtroArea} onChange={e => setFiltroArea(e.target.value === 'TODAS' ? 'TODAS' : Number(e.target.value))}
                  className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="TODAS">Todas as áreas</option>
                  {areasDoFiltro.map(a => <option key={a.id} value={a.id}>{a.icone} {a.nome}</option>)}
                </select>
              )}
              {aba !== 'MEUS' && (
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted px-2 cursor-pointer">
                  <input type="checkbox" checked={soMeus} onChange={e => setSoMeus(e.target.checked)} /> Só comigo
                </label>
              )}
            </div>
          </div>

          {/* lista */}
          {lista.length === 0 ? (
            <div className="px-6 pb-12 pt-6 text-center">
              <div className="text-4xl mb-2">{aba === 'MEUS' ? <><Icone emoji="🙌" /></> : <><Icone emoji="✨" /></>}</div>
              <p className="text-sm font-semibold text-muted">
                {aba === 'MEUS' && chamados.filter(c => c.sou_solicitante).length === 0 ? 'Você ainda não abriu nenhum chamado.' : 'Nada por aqui com esses filtros.'}
              </p>
              {aba === 'MEUS' && <button onClick={() => setNovo(true)} className="mt-4 text-xs font-semibold text-accent hover:text-title">+ Abrir chamado</button>}
            </div>
          ) : (
            <ul className="divide-y divide-surface-muted">
              {lista.map(c => {
                const area = areaPor.get(c.area_id);
                const prio = PRIORIDADES.find(p => p.valor === c.prioridade);
                const prazo = situacaoPrazo(c);
                const emp = c.empresa_id ? empresas.find(e => e.id === c.empresa_id) : null;
                return (
                  <li key={c.id}>
                    <button onClick={() => abrir(c.id)} className="w-full text-left px-4 py-3.5 hover:bg-surface-alt transition-colors flex gap-3 items-start">
                      <span className="w-1.5 self-stretch rounded-full shrink-0" style={{ background: area?.cor || '#CBD5E1' }} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {c.nao_lido && <span className="w-2 h-2 rounded-full bg-accent shrink-0" title="Novidade" />}
                          <span className="text-[11px] font-semibold text-subtle shrink-0">#{c.id}</span>
                          <span className={`truncate text-sm ${c.nao_lido ? 'font-semibold text-title' : 'font-semibold text-ink'}`}>{c.titulo}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-muted">
                          <span className="font-semibold"><Icone emoji={area?.icone} /> {area?.nome || '—'}{c.categoria ? ` · ${c.categoria}` : ''}</span>
                          {aba !== 'MEUS' && <span>de <strong className="text-muted">{c.solicitante_nome}</strong></span>}
                          <span>{c.responsavel_nome ? <>com <strong className="text-muted">{c.responsavel_nome}</strong></> : <em className="text-subtle">na fila</em>}</span>
                          <span>{dataHora(c.ultima_interacao_em)}</span>
                          {emp && <span className={`px-1.5 py-0.5 rounded font-semibold text-[11px] ${corSeloEmpresa(emp.id)}`}>{emp.nome}</span>}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <div className="flex gap-1">
                          {prio && <span className={`hidden sm:inline text-[11px] font-semibold px-2 py-0.5 rounded-full border ${prio.cor}`}>{prio.rotulo}</span>}
                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${STATUS[c.status]?.cor}`}>{STATUS[c.status]?.rotulo}</span>
                        </div>
                        {prazo && <span className={`text-[11px] ${prazo.cor}`}>{prazo.texto}</span>}
                        {c.avaliacao && <span className="text-[11px] text-amber-500">{'★'.repeat(c.avaliacao)}</span>}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <HubBackButton />
      </div>

      <NovoChamado aberto={novo} onFechar={() => setNovo(false)} areas={areas} empresas={empresas} accessToken={accessToken}
        onCriado={id => { setNovo(false); setAba('MEUS'); setFiltroStatus('ABERTOS'); carregar(); abrir(id); }} />
      <DetalheChamado id={aberto} onFechar={() => abrir(null)} onMudou={() => carregar()} areas={areas} empresas={empresas} euId={eu?.id || ''} accessToken={accessToken} />
    </div>
  );
}

function Indicador({ rotulo, valor, destaque, onClick }: { rotulo: string; valor: number; destaque?: 'red' | 'blue' | 'emerald'; onClick?: () => void }) {
  // Cartão padrão do ERP; o destaque vira o tom (vermelho = atrasado, verde = para avaliar, âmbar = novidade/sem responsável).
  const tom = destaque === 'red' ? 'perigo' : destaque === 'emerald' ? 'sucesso' : destaque === 'blue' ? 'alerta' : 'padrao';
  return <IndicadorErp rotulo={rotulo} valor={valor} tom={tom} onClick={onClick} />;
}
