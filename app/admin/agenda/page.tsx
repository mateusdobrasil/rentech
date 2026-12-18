"use client";

// app/admin/agenda/page.tsx
// Agenda da operação (2026-12-16): tela para a TV da operação com as entregas,
// os eventos em andamento e as retiradas das fichas aprovadas.
// Visões: Dia (3 colunas + faixa de amanhã), Semana (7 colunas) e Mês (calendário).
// Atualiza sozinha a cada minuto e, enquanto estiver aberta, não deixa o
// logout por inatividade derrubar a TV (decisão do usuário).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePageAccess } from '../../components/hooks/usePageAccess';
import { HubErro } from '../../components/ui/HubStates';
import { AcessoNegado, CarregandoPagina, botaoCls } from '../../components/ui/erp';
import { supabase } from '../../lib/supabase';
import { corSeloEmpresa } from '../../lib/coresEmpresa';
import { somarDias, hojeISO } from '../../lib/locacao/datas';
import { agendaOperacaoAction, type DadosAgenda, type FichaAgenda, type EventoAgenda } from './actions';

type Modo = 'DIA' | 'SEMANA' | 'MES';
type Tipo = 'ENTREGA' | 'ANDAMENTO' | 'RETIRADA';

const CHAVE_MODO = 'rentech_agenda_modo';
const CHAVE_EMPRESA = 'rentech_agenda_empresa';
// Mesma chave do ExigirMFA (logout por inatividade): a Agenda fica na TV.
const CHAVE_ULTIMA_ATIVIDADE = 'rentech_admin_ultima_atividade';
const ATUALIZAR_MS = 60_000;

const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const diaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const dataLonga = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
};
const inicioSemana = (iso: string) => somarDias(iso, -((diaSemana(iso) + 6) % 7)); // segunda
const primeiroDoMes = (iso: string) => `${iso.slice(0, 8)}01`;
const somarMeses = (iso: string, n: number) => {
  const d = new Date(`${primeiroDoMes(iso)}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const ultimoDoMes = (iso: string) => somarDias(somarMeses(iso, 1), -1);

function janela(modo: Modo, ancora: string): { inicio: string; fim: string } {
  if (modo === 'DIA') return { inicio: ancora, fim: somarDias(ancora, 1) };
  if (modo === 'SEMANA') { const i = inicioSemana(ancora); return { inicio: i, fim: somarDias(i, 6) }; }
  const i = inicioSemana(primeiroDoMes(ancora));
  const f = somarDias(inicioSemana(ultimoDoMes(ancora)), 6);
  return { inicio: i, fim: f };
}

function diasEntre(inicio: string, fim: string): string[] {
  const r: string[] = [];
  for (let d = inicio; d <= fim; d = somarDias(d, 1)) r.push(d);
  return r;
}

/** Em que coluna(s) a ficha entra no dia D. */
function tiposNoDia(f: FichaAgenda, dia: string, hoje: string): Tipo[] {
  const t: Tipo[] = [];
  if (f.entrega === dia) t.push('ENTREGA');
  if (!f.longa && f.inicio <= dia && dia <= f.fim) t.push('ANDAMENTO');
  if (f.retirada === dia || (dia === hoje && atrasada(f, hoje))) t.push('RETIRADA');
  return t;
}
const atrasada = (f: FichaAgenda, hoje: string) => f.status === 'EM_LOCACAO' && f.retirada < hoje;

interface Grupo { chave: string; evento: EventoAgenda; fichas: FichaAgenda[] }

function agrupar(fichas: FichaAgenda[], eventos: Record<string, EventoAgenda>): Grupo[] {
  const m = new Map<string, FichaAgenda[]>();
  for (const f of fichas) m.set(f.evento, [...(m.get(f.evento) || []), f]);
  return [...m.entries()]
    .map(([chave, fs]) => ({ chave, evento: eventos[chave] || { chave, nome: fs[0].cliente, local: null, responsavel: null, checklists: [] }, fichas: fs }))
    .sort((a, b) => a.evento.nome.localeCompare(b.evento.nome, 'pt-BR'));
}

const ESTILO_TIPO: Record<Tipo, { titulo: string; icone: string; cab: string; chip: string; borda: string }> = {
  ENTREGA: { titulo: 'Entregas', icone: '🚚', cab: 'bg-info-soft text-info border-info/30', chip: 'bg-info-soft text-info', borda: 'border-l-info' },
  ANDAMENTO: { titulo: 'Em andamento', icone: '🎪', cab: 'bg-success-soft text-success border-success/30', chip: 'bg-success-soft text-success', borda: 'border-l-success' },
  RETIRADA: { titulo: 'Retiradas', icone: '↩️', cab: 'bg-warning-soft text-warning border-warning/30', chip: 'bg-warning-soft text-warning', borda: 'border-l-warning' },
};

export default function AgendaPage() {
  const { authLoading, acessoNegado, erro: erroAcesso, tentarNovamente, accessToken } = usePageAccess();
  const [modo, setModo] = useState<Modo>('DIA');
  const [ancora, setAncora] = useState<string | null>(null); // null = hoje
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [dados, setDados] = useState<DadosAgenda | null>(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [agora, setAgora] = useState(() => new Date());
  const [telaCheia, setTelaCheia] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);

  // Preferências da TV
  useEffect(() => {
    const m = localStorage.getItem(CHAVE_MODO);
    if (m === 'DIA' || m === 'SEMANA' || m === 'MES') setModo(m);
    const e = Number(localStorage.getItem(CHAVE_EMPRESA));
    if (e) setEmpresaId(e);
  }, []);

  const dia = ancora || hojeISO();
  const { inicio, fim } = janela(modo, dia);

  const carregar = useCallback(async () => {
    if (!accessToken) return;
    setCarregando(true);
    // Token sempre atual: a TV fica aberta o dia inteiro.
    const token = (await supabase.auth.getSession()).data.session?.access_token || accessToken;
    const r = await agendaOperacaoAction(token, { inicio, fim, empresaId });
    setCarregando(false);
    if (!r.ok) { setErro(r.erro); return; }
    setErro('');
    setDados(r.dados);
  }, [accessToken, inicio, fim, empresaId]);

  useEffect(() => { carregar(); }, [carregar]);

  // Atualiza a cada minuto, mantém a TV logada e o relógio andando.
  useEffect(() => {
    const marcarAtividade = () => localStorage.setItem(CHAVE_ULTIMA_ATIVIDADE, String(Date.now()));
    marcarAtividade();
    const id = setInterval(() => { marcarAtividade(); setAgora(new Date()); carregar(); }, ATUALIZAR_MS);
    const relogio = setInterval(() => setAgora(new Date()), 15_000);
    return () => { clearInterval(id); clearInterval(relogio); };
  }, [carregar]);

  useEffect(() => {
    const aoMudar = () => setTelaCheia(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', aoMudar);
    return () => document.removeEventListener('fullscreenchange', aoMudar);
  }, []);

  const mudarModo = (m: Modo) => { setModo(m); localStorage.setItem(CHAVE_MODO, m); };
  const mudarEmpresa = (id: number | null) => { setEmpresaId(id); if (id) localStorage.setItem(CHAVE_EMPRESA, String(id)); else localStorage.removeItem(CHAVE_EMPRESA); };
  const andar = (sentido: 1 | -1) => {
    const base = ancora || hojeISO();
    const prox = modo === 'DIA' ? somarDias(base, sentido) : modo === 'SEMANA' ? somarDias(base, 7 * sentido) : somarMeses(base, sentido);
    setAncora(prox === hojeISO() ? null : prox);
  };
  const alternarTelaCheia = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else raiz.current?.requestFullscreen?.();
  };

  const hoje = dados?.hoje || hojeISO();
  const nomeEmpresa = useMemo(() => new Map((dados?.empresas || []).map(e => [e.id, e.nome])), [dados]);

  if (authLoading) return <CarregandoPagina />;
  if (erroAcesso) return <HubErro mensagem={erroAcesso} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar a Agenda." voltarPara="/admin" />;

  const tituloPeriodo = modo === 'DIA' ? maiuscula(dataLonga(dia))
    : modo === 'SEMANA' ? `Semana de ${ddmm(inicio)} a ${ddmm(fim)}`
    : `${maiuscula(MESES[Number(dia.slice(5, 7)) - 1])} de ${dia.slice(0, 4)}`;
  const ehAtual = !ancora;

  return (
    <div ref={raiz} className={`bg-canvas font-sans text-ink flex flex-col ${telaCheia ? 'h-screen p-5' : 'p-4 md:p-6 lg:h-[calc(100vh-3.5rem)]'}`}>
      {/* Cabeçalho */}
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-title">📅 Agenda da operação</h1>
          <p className="mt-0.5 text-lg font-medium text-ink">{tituloPeriodo}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-lg border border-line-strong bg-surface">
            {(['DIA', 'SEMANA', 'MES'] as Modo[]).map(m => (
              <button key={m} onClick={() => mudarModo(m)}
                className={`px-3 py-1.5 text-sm font-medium ${modo === m ? 'bg-navy text-white' : 'text-ink hover:bg-surface-muted'}`}>
                {m === 'DIA' ? 'Dia' : m === 'SEMANA' ? 'Semana' : 'Mês'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => andar(-1)} className={botaoCls('secundario', 'sm')} title="Anterior">◀</button>
            <button onClick={() => setAncora(null)} disabled={ehAtual} className={botaoCls(ehAtual ? 'secundario' : 'primario', 'sm')}>Hoje</button>
            <button onClick={() => andar(1)} className={botaoCls('secundario', 'sm')} title="Próximo">▶</button>
          </div>
          {(dados?.empresas.length || 0) > 1 && (
            <select value={empresaId ?? ''} onChange={e => mudarEmpresa(e.target.value ? Number(e.target.value) : null)}
              className="rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-sm">
              <option value="">Todas as empresas</option>
              {dados!.empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          )}
          <button onClick={alternarTelaCheia} className={botaoCls('secundario', 'sm')}>{telaCheia ? '✕ Sair da tela cheia' : '⛶ Tela cheia'}</button>
          <div className="text-right leading-tight">
            <div className="text-2xl font-semibold tabular-nums text-title">{agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>
            <div className="text-[11px] text-subtle">
              {carregando ? 'atualizando…' : dados ? `atualizado ${new Date(dados.atualizado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}
            </div>
          </div>
        </div>
      </header>

      {erro && <div className="mt-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{erro}{dados ? ' Mostrando a última leitura.' : ''}</div>}

      <main className="mt-4 flex min-h-0 flex-1 flex-col">
        {!dados ? <div className="py-20 text-center text-muted">Carregando a agenda…</div>
          : modo === 'DIA' ? <VisaoDia dados={dados} dia={dia} hoje={hoje} nomeEmpresa={nomeEmpresa} />
          : modo === 'SEMANA' ? <VisaoSemana dados={dados} hoje={hoje} irPara={d => { setAncora(d === hojeISO() ? null : d); mudarModo('DIA'); }} />
          : <VisaoMes dados={dados} mes={dia.slice(0, 7)} hoje={hoje} irPara={d => { setAncora(d === hojeISO() ? null : d); mudarModo('DIA'); }} />}
      </main>

      <footer className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <span>🚚 Entrega: dia em que o material sai</span>
        <span>🎪 Em andamento: evento acontecendo</span>
        <span>↩️ Retirada: dia em que o material volta</span>
        <span><b className="text-warning">estimada</b> = a OS não tem a data: montagem 2 dias antes do início, desmontagem no fim do evento</span>
        <span>Só fichas aprovadas (reservadas, em locação ou finalizadas). Locações com mais de 31 dias não aparecem como “em andamento”.</span>
      </footer>
    </div>
  );
}

/* ─────────────── Dia ─────────────── */

function VisaoDia({ dados, dia, hoje, nomeEmpresa }: { dados: DadosAgenda; dia: string; hoje: string; nomeEmpresa: Map<number, string> }) {
  const colunas = (['ENTREGA', 'ANDAMENTO', 'RETIRADA'] as Tipo[]).map(tipo => ({
    tipo, grupos: agrupar(dados.fichas.filter(f => tiposNoDia(f, dia, hoje).includes(tipo)), dados.eventos),
  }));
  const amanha = somarDias(dia, 1);
  const resumoAmanha = (['ENTREGA', 'ANDAMENTO', 'RETIRADA'] as Tipo[]).map(tipo => ({
    tipo, grupos: agrupar(dados.fichas.filter(f => {
      const t = tiposNoDia(f, amanha, '');
      return t.includes(tipo);
    }), dados.eventos),
  }));

  return (
    <>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-3">
        {colunas.map(({ tipo, grupos }) => (
          <section key={tipo} className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
            <h2 className={`flex items-center justify-between border-b px-4 py-2.5 text-lg font-semibold ${ESTILO_TIPO[tipo].cab}`}>
              <span>{ESTILO_TIPO[tipo].icone} {ESTILO_TIPO[tipo].titulo}</span>
              <span className="rounded-full bg-surface/70 px-2.5 text-base tabular-nums">{grupos.length}</span>
            </h2>
            <RolagemAutomatica>
              {grupos.length === 0
                ? <p className="py-10 text-center text-muted">Nada {tipo === 'ANDAMENTO' ? 'acontecendo' : 'previsto'} neste dia.</p>
                : grupos.map(g => <CartaoEvento key={g.chave} grupo={g} tipo={tipo} dia={dia} hoje={hoje} nomeEmpresa={nomeEmpresa} />)}
            </RolagemAutomatica>
          </section>
        ))}
      </div>
      <div className="mt-3 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm">
        <span className="mr-3 font-semibold text-title">Amanhã · {maiuscula(DIAS_SEMANA[diaSemana(amanha)])} {ddmm(amanha)}</span>
        {resumoAmanha.map(({ tipo, grupos }) => (
          <span key={tipo} className="mr-4 inline-block">
            <span className={`rounded px-1.5 py-0.5 font-medium ${ESTILO_TIPO[tipo].chip}`}>{ESTILO_TIPO[tipo].icone} {grupos.length}</span>
            {tipo !== 'ANDAMENTO' && grupos.length > 0 && (
              <span className="ml-1.5 text-muted">{grupos.slice(0, 4).map(g => g.evento.nome).join(' · ')}{grupos.length > 4 ? ` +${grupos.length - 4}` : ''}</span>
            )}
          </span>
        ))}
      </div>
    </>
  );
}

function CartaoEvento({ grupo, tipo, dia, hoje, nomeEmpresa }: { grupo: Grupo; tipo: Tipo; dia: string; hoje: string; nomeEmpresa: Map<number, string> }) {
  const { evento, fichas } = grupo;
  const clientes = [...new Set(fichas.map(f => f.cliente))];
  const empresas = [...new Set(fichas.map(f => f.empresa_id))];
  const saiu = fichas.filter(f => f.status !== 'RESERVADA').length;
  const voltou = fichas.filter(f => f.status === 'FINALIZADA').length;
  const estimada = tipo === 'ENTREGA' ? fichas.every(f => f.entrega_estimada) : tipo === 'RETIRADA' ? fichas.every(f => f.retirada_estimada) : false;
  const emAtraso = tipo === 'RETIRADA' && fichas.some(f => atrasada(f, hoje) && f.retirada < dia);
  const fimEvento = fichas.reduce((m, f) => (f.fim > m ? f.fim : m), fichas[0].fim);
  const inicioEvento = fichas.reduce((m, f) => (f.inicio < m ? f.inicio : m), fichas[0].inicio);
  const total = fichas.length;
  const montagem = fichas.reduce((m, f) => (f.montagem < m ? f.montagem : m), fichas[0].montagem);
  const desmontagem = fichas.reduce((m, f) => (f.desmontagem > m ? f.desmontagem : m), fichas[0].desmontagem);
  const corporativo = fichas.some(f => f.corporativo);
  const inauguracao = fichas.map(f => f.inauguracao).filter(Boolean).sort()[0] || '';

  let situacao: { texto: string; cor: string };
  if (tipo === 'ENTREGA') {
    situacao = saiu === total ? { texto: '✓ Saiu', cor: 'bg-success-soft text-success' }
      : saiu === 0 ? { texto: 'A sair', cor: 'bg-warning-soft text-warning' }
      : { texto: `${saiu}/${total} saíram`, cor: 'bg-info-soft text-info' };
  } else if (tipo === 'RETIRADA') {
    situacao = voltou === total ? { texto: '✓ Retornou', cor: 'bg-success-soft text-success' }
      : emAtraso ? { texto: `Atrasada · era ${ddmm(fichas.filter(f => f.status === 'EM_LOCACAO').reduce((m, f) => (f.retirada < m ? f.retirada : m), '9999-12-31'))}`, cor: 'bg-danger-soft text-danger' }
      : voltou === 0 ? { texto: 'A retirar', cor: 'bg-warning-soft text-warning' }
      : { texto: `${voltou}/${total} retornaram`, cor: 'bg-info-soft text-info' };
  } else {
    const dias = Math.round((Date.parse(`${fimEvento}T12:00:00Z`) - Date.parse(`${inicioEvento}T12:00:00Z`)) / 86400000) + 1;
    const n = Math.round((Date.parse(`${dia}T12:00:00Z`) - Date.parse(`${inicioEvento}T12:00:00Z`)) / 86400000) + 1;
    situacao = { texto: dias > 1 ? `Dia ${n} de ${dias} · até ${ddmm(fimEvento)}` : 'Hoje', cor: 'bg-success-soft text-success' };
  }

  return (
    <article className={`mb-3 rounded-lg border border-line border-l-4 ${emAtraso ? 'border-l-danger' : ESTILO_TIPO[tipo].borda} bg-surface px-3 py-2.5 shadow-sm`}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-base font-semibold leading-snug text-title">{evento.nome}</h3>
        <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold ${situacao.cor}`}>{situacao.texto}</span>
      </div>
      {evento.local && <p className="mt-0.5 line-clamp-1 text-sm text-muted">📍 {evento.local}</p>}
      {(clientes.length > 1 || clientes[0] !== evento.nome) && (
        <p className="mt-0.5 line-clamp-2 text-sm text-ink">{clientes.slice(0, 3).join(' · ')}{clientes.length > 3 ? ` +${clientes.length - 3}` : ''}</p>
      )}
      <p className="mt-1 text-xs text-muted">Montagem {ddmm(montagem)} · Evento {inicioEvento === fimEvento ? ddmm(inicioEvento) : `${ddmm(inicioEvento)} a ${ddmm(fimEvento)}`} · Desmontagem {ddmm(desmontagem)}</p>
      {(evento.inauguracao || evento.desmontagem) && (
        <p className="mt-0.5 text-xs font-medium text-ink">{evento.inauguracao ? `🎉 Inauguração ${evento.inauguracao}` : ''}{evento.inauguracao && evento.desmontagem ? ' · ' : ''}{evento.desmontagem ? `🔧 Desmontagem ${evento.desmontagem}` : ''}</p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
        {empresas.map(id => <span key={id} className={`rounded px-1.5 py-0.5 font-semibold ${corSeloEmpresa(id)}`}>{nomeEmpresa.get(id) || `Empresa ${id}`}</span>)}
        {corporativo && <span className="rounded bg-navy px-1.5 py-0.5 font-semibold text-white">🏢 Corporativo{inauguracao ? ` · Inauguração ${inauguracao}` : ''}</span>}
        <span className="text-muted">{total === 1 ? `OS ${fichas[0].numero}` : `${total} OS`}</span>
        {estimada && <span className="rounded bg-warning-soft px-1.5 py-0.5 font-semibold text-warning" title={tipo === 'ENTREGA' ? 'Sem montagem informada na OS: 2 dias antes do início do evento' : 'Sem desmontagem informada na OS: pela desmontagem do evento ou no fim do evento'}>estimada</span>}
        {evento.responsavel && <span className="text-muted">· 👤 {evento.responsavel}</span>}
        {evento.checklists.length > 0 && (
          <span className="text-muted">· Expedição {evento.checklists.map(c => `#${c.numero} ${c.status === 'FINALIZADO' ? 'finalizado' : c.status === 'SAIDA_CONFERIDA' ? 'saída conferida' : 'rascunho'}`).join(', ')}</span>
        )}
      </div>
    </article>
  );
}

/** Rola a coluna devagar quando o conteúdo não cabe (TV sem ninguém mexendo). */
function RolagemAutomatica({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let pausaAte = Date.now() + 5000;
    let mexendo = 0;
    const id = setInterval(() => {
      if (Date.now() < pausaAte || Date.now() - mexendo < 30_000) return;
      if (el.scrollHeight <= el.clientHeight + 4) return;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) { pausaAte = Date.now() + 5000; setTimeout(() => { el.scrollTop = 0; }, 4000); return; }
      el.scrollTop += 1;
    }, 50);
    const parar = () => { mexendo = Date.now(); };
    el.addEventListener('wheel', parar, { passive: true });
    el.addEventListener('touchstart', parar, { passive: true });
    return () => { clearInterval(id); el.removeEventListener('wheel', parar); el.removeEventListener('touchstart', parar); };
  }, []);
  return <div ref={ref} className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>;
}

/* ─────────────── Semana ─────────────── */

function LinhaCompacta({ grupo, tipo, hoje, dia }: { grupo: Grupo; tipo: Tipo; hoje: string; dia: string }) {
  const emAtraso = tipo === 'RETIRADA' && grupo.fichas.some(f => atrasada(f, hoje) && f.retirada < dia);
  const feito = tipo === 'ENTREGA' ? grupo.fichas.every(f => f.status !== 'RESERVADA') : tipo === 'RETIRADA' ? grupo.fichas.every(f => f.status === 'FINALIZADA') : false;
  return (
    <div className={`mb-1 truncate rounded px-1.5 py-0.5 text-xs ${emAtraso ? 'bg-danger-soft text-danger' : ESTILO_TIPO[tipo].chip}`} title={`${ESTILO_TIPO[tipo].titulo}: ${grupo.evento.nome}${grupo.evento.local ? ` — ${grupo.evento.local}` : ''}`}>
      {ESTILO_TIPO[tipo].icone} {feito ? '✓ ' : ''}{grupo.evento.nome}
    </div>
  );
}

function VisaoSemana({ dados, hoje, irPara }: { dados: DadosAgenda; hoje: string; irPara: (d: string) => void }) {
  const dias = diasEntre(dados.inicio, dados.fim);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-7">
      {dias.map(d => {
        const porTipo = (['ENTREGA', 'ANDAMENTO', 'RETIRADA'] as Tipo[]).map(tipo => ({ tipo, grupos: agrupar(dados.fichas.filter(f => tiposNoDia(f, d, hoje).includes(tipo)), dados.eventos) }));
        return (
          <section key={d} className={`flex min-h-[12rem] flex-col overflow-hidden rounded-xl border bg-surface ${d === hoje ? 'border-navy ring-2 ring-navy/20' : 'border-line'}`}>
            <button onClick={() => irPara(d)} className={`border-b border-line px-2 py-1.5 text-left ${d === hoje ? 'bg-navy text-white' : 'bg-surface-alt text-title hover:bg-surface-muted'}`} title="Abrir o dia">
              <span className="text-sm font-semibold">{maiuscula(DIAS_SEMANA[diaSemana(d)])}</span> <span className="text-sm">{ddmm(d)}</span>
              <span className="float-right text-[11px] opacity-80">🚚{porTipo[0].grupos.length} 🎪{porTipo[1].grupos.length} ↩️{porTipo[2].grupos.length}</span>
            </button>
            <RolagemAutomatica>
              {porTipo.every(p => !p.grupos.length) && <p className="py-4 text-center text-xs text-subtle">—</p>}
              {porTipo.map(({ tipo, grupos }) => grupos.map(g => <LinhaCompacta key={`${tipo}-${g.chave}`} grupo={g} tipo={tipo} hoje={hoje} dia={d} />))}
            </RolagemAutomatica>
          </section>
        );
      })}
    </div>
  );
}

/* ─────────────── Mês ─────────────── */

const MAX_LINHAS_CELULA = 4;

function VisaoMes({ dados, mes, hoje, irPara }: { dados: DadosAgenda; mes: string; hoje: string; irPara: (d: string) => void }) {
  const dias = diasEntre(dados.inicio, dados.fim);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div className="grid grid-cols-7 border-b border-line bg-surface-alt text-center text-xs font-semibold uppercase text-muted">
        {['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map(d => <div key={d} className="py-1.5">{d}</div>)}
      </div>
      <div className="grid flex-1 grid-cols-7 auto-rows-fr">
        {dias.map(d => {
          const entregas = agrupar(dados.fichas.filter(f => f.entrega === d), dados.eventos);
          const retiradas = agrupar(dados.fichas.filter(f => tiposNoDia(f, d, hoje).includes('RETIRADA')), dados.eventos);
          const andamento = agrupar(dados.fichas.filter(f => !f.longa && f.inicio <= d && d <= f.fim), dados.eventos).length;
          const linhas = [...entregas.map(g => ({ g, tipo: 'ENTREGA' as Tipo })), ...retiradas.map(g => ({ g, tipo: 'RETIRADA' as Tipo }))];
          const foraDoMes = d.slice(0, 7) !== mes;
          return (
            <button key={d} onClick={() => irPara(d)} title="Abrir o dia"
              className={`flex min-h-[6.5rem] flex-col justify-start border-b border-r border-line p-1.5 text-left hover:bg-surface-muted ${foraDoMes ? 'bg-surface-alt/60 opacity-50' : ''}`}>
              <div className="mb-1 flex items-center justify-between">
                <span className={`text-sm font-semibold ${d === hoje ? 'rounded-full bg-navy px-1.5 text-white' : 'text-title'}`}>{Number(d.slice(8, 10))}</span>
                {andamento > 0 && <span className="rounded bg-success-soft px-1 text-[11px] font-semibold text-success" title="Eventos em andamento">🎪 {andamento}</span>}
              </div>
              {linhas.slice(0, MAX_LINHAS_CELULA).map(({ g, tipo }) => <LinhaCompacta key={`${tipo}-${g.chave}`} grupo={g} tipo={tipo} hoje={hoje} dia={d} />)}
              {linhas.length > MAX_LINHAS_CELULA && <div className="text-[11px] text-muted">+{linhas.length - MAX_LINHAS_CELULA} mais</div>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
