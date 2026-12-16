"use client";

import { Suspense, useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { supabase } from '../lib/supabase';
import { urlMeuDocumentoAction, urlMeuHoleriteAction } from './actions/actions-documentos';
import { carregarPortalHomeAction } from './actions/actions-home';
import MeuCracha, { type DadosCracha } from './MeuCracha';
import ChecklistVeiculo from './ChecklistVeiculo';
import EspelhoPonto from './EspelhoPonto';
import { formatarDataBR } from '../lib/formatadores';
import { Abas, botaoCls, CarregandoPagina } from '../components/ui/erp';
import { Icone, comIcones } from '../components/ui/Icone';

// Mesma ideia do admin (app/admin/ExigirMFA.tsx), só que com limite de 30min
// em vez de 1h — funcionário no celular/totem tende a esquecer aberto com
// mais frequência. Desloga de verdade (supabase.auth.signOut()), não só
// bloqueia a tela.
const CHAVE_ULTIMA_ATIVIDADE_PORTAL = 'rentech_portal_ultima_atividade';
const LIMITE_INATIVIDADE_PORTAL_MS = 30 * 60 * 1000; // 30 minutos

function tempoInativoPortalMs(): number {
  const ultima = Number(localStorage.getItem(CHAVE_ULTIMA_ATIVIDADE_PORTAL)) || Date.now();
  return Date.now() - ultima;
}

interface DocumentoPortal {
  id: number; categoria: string; titulo: string | null; nome_arquivo: string;
  tipo_mime: string | null; data_validade: string | null; criado_em: string;
}

interface HoleritePortal {
  id: number; mes_referencia: string; status: string; assinado_em: string | null;
}

const fmtData = (d: string | null) => formatarDataBR(d);
const fmtMesReferencia = (m: string) => {
  // Marcadores que não são mês: 13º ("13-AAAA-P1"), rescisão ("RESCISAO-<id>") e férias ("FERIAS-<id>").
  const m13 = m.match(/^13-(\d{4})-P([12])$/);
  if (m13) return `13º Salário - ${m13[2]}ª parcela ${m13[1]}`;
  if (m.startsWith('RESCISAO-')) return 'Rescisão';
  const fContab = m.match(/^FERIAS-CONTAB-(\d{4})$/);
  if (fContab) return `Férias ${fContab[1]}`;
  if (m.startsWith('FERIAS-')) return 'Férias';
  const [ano, mes] = m.split('-');
  if (!ano || !mes) return m;
  return new Date(Number(ano), Number(mes) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
};

const ABAS_VALIDAS = ['documentos', 'holerites', 'ponto', 'checklist'] as const;
type AbaPortal = (typeof ABAS_VALIDAS)[number];

function PortalDashboardConteudo() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [carregandoSessao, setCarregandoSessao] = useState(true);
  const [accessToken, setAccessToken] = useState('');

  // Suporta abrir direto numa aba (?aba=holerites) — usado pelo app mobile
  // pra linkar "Holerite" e "Documentos" pro lugar certo dentro do Portal,
  // que é uma SPA de aba só (sem rota própria por seção).
  const [aba, setAba] = useState<AbaPortal>(() => {
    const abaParam = searchParams.get('aba');
    return (ABAS_VALIDAS as readonly string[]).includes(abaParam || '') ? (abaParam as AbaPortal) : 'documentos';
  });
  const [menuAbasAberto, setMenuAbasAberto] = useState(false);
  const [documentos, setDocumentos] = useState<DocumentoPortal[]>([]);
  const [holerites, setHolerites] = useState<HoleritePortal[]>([]);
  const [cracha, setCracha] = useState<DadosCracha | null>(null);
  const [podeDirigir, setPodeDirigir] = useState(false);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');

  useEffect(() => {
    async function iniciar() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { router.push('/portal/login'); return; }
      setAccessToken(session.access_token);
      setCarregandoSessao(false);
      await carregar(session.access_token);
    }
    iniciar();
  }, [router]);

  // Rastreador de atividade — global na página (SPA de aba só, então um único
  // useEffect já cobre tudo, sem precisar de layout próprio como no admin).
  // Throttlado pra não gravar no localStorage a cada pixel de mousemove.
  useEffect(() => {
    if (localStorage.getItem(CHAVE_ULTIMA_ATIVIDADE_PORTAL) === null) {
      localStorage.setItem(CHAVE_ULTIMA_ATIVIDADE_PORTAL, String(Date.now()));
    }
    let ultimoRegistro = 0;
    const registrarAtividade = () => {
      const agora = Date.now();
      if (agora - ultimoRegistro < 30_000) return;
      ultimoRegistro = agora;
      localStorage.setItem(CHAVE_ULTIMA_ATIVIDADE_PORTAL, String(agora));
    };
    const eventos = ['click', 'keydown', 'mousemove', 'scroll', 'touchstart'] as const;
    eventos.forEach(ev => window.addEventListener(ev, registrarAtividade, { passive: true }));
    return () => eventos.forEach(ev => window.removeEventListener(ev, registrarAtividade));
  }, []);

  // Mesmo efeito do botão "Sair" (ver `sair` abaixo), só que disparado pela
  // inatividade em vez de clique.
  const deslogarPorInatividade = useCallback(async () => {
    await supabase.auth.signOut();
    localStorage.removeItem(CHAVE_ULTIMA_ATIVIDADE_PORTAL);
    router.push('/portal/login?motivo=inatividade');
  }, [router]);

  // Confere já ao montar (cobre quem deixou a aba aberta ou reabriu o
  // navegador/app depois de +30min) e depois a cada 1min enquanto a página
  // ficar aberta.
  useEffect(() => {
    if (tempoInativoPortalMs() >= LIMITE_INATIVIDADE_PORTAL_MS) { deslogarPorInatividade(); return; }
    const id = setInterval(() => {
      if (tempoInativoPortalMs() >= LIMITE_INATIVIDADE_PORTAL_MS) deslogarPorInatividade();
    }, 60_000);
    return () => clearInterval(id);
  }, [deslogarPorInatividade]);

  const carregar = async (token: string) => {
    setLoading(true);
    const res = await carregarPortalHomeAction(token);
    if (res.ok) {
      setDocumentos(res.info.documentos);
      setHolerites(res.info.holerites);
      setCracha(res.info.cracha);
      setPodeDirigir(res.info.podeDirigir);
      const erros = [res.info.erroDocumentos, res.info.erroCracha, res.info.erroPodeDirigir].filter(Boolean);
      if (erros.length > 0) setErro(erros.join(' '));
    } else {
      setErro(res.erro || 'Erro ao carregar seus dados.');
    }
    setLoading(false);
  };

  // Compara só mês/dia (ignora o ano) com a data local do navegador — o
  // aniversariante recebe a saudação o dia todo, sem depender de fuso do servidor.
  const ehAniversarioHoje = useMemo(() => {
    const dataNascimento = cracha?.dataNascimento;
    if (!dataNascimento) return false;
    const [, mesStr, diaStr] = dataNascimento.split('-');
    const hoje = new Date();
    return Number(mesStr) === hoje.getMonth() + 1 && Number(diaStr) === hoje.getDate();
  }, [cracha?.dataNascimento]);

  const abas = useMemo(() => {
    const lista: { id: typeof aba; label: string; icone: string }[] = [
      { id: 'documentos', label: 'Meus Documentos', icone: '📁' },
      { id: 'holerites', label: 'Holerites', icone: '💰' },
      { id: 'ponto', label: 'Espelho de Ponto', icone: '🕒' },
    ];
    if (podeDirigir) lista.push({ id: 'checklist', label: 'Checklist Veículos', icone: '✅' });
    return lista;
  }, [podeDirigir]);
  const abaSelecionada = abas.find(a => a.id === aba) || abas[0];

  const sair = async () => {
    await supabase.auth.signOut();
    router.push('/portal/login');
  };

  const abrirDocumento = async (doc: DocumentoPortal) => {
    const res = await urlMeuDocumentoAction(accessToken, { id: doc.id, download: true });
    if (!res.ok) { setErro(res.erro || 'Erro ao abrir documento.'); return; }
    window.open(res.info.url, '_blank', 'noopener,noreferrer');
  };

  const abrirHolerite = async (h: HoleritePortal) => {
    const res = await urlMeuHoleriteAction(accessToken, { id: h.id });
    if (!res.ok) { setErro(res.erro || 'Erro ao abrir holerite.'); return; }
    window.open(res.info.url, '_blank', 'noopener,noreferrer');
  };

  if (carregandoSessao) {
    return (
      <div className="min-h-screen bg-canvas pt-16"><CarregandoPagina /></div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="bg-white border-b border-line px-4 md:px-8 py-3">
        <div className="max-w-[1200px] mx-auto flex justify-between items-center gap-3">
          <div className="min-w-0">
            <h1 className="text-lg md:text-xl font-semibold text-navy tracking-tight">Portal do Funcionário</h1>
            <p className="text-[13px] text-muted hidden sm:block">Seus documentos pessoais, holerites e ponto.</p>
          </div>
          <button onClick={sair} className={botaoCls('secundario')}>Sair</button>
        </div>
      </div>

      {ehAniversarioHoje && (
        <div className="bg-gradient-to-r from-pink-500 via-fuchsia-500 to-amber-400 px-4 md:px-8 py-3 text-center shadow-sm">
          <p className="text-white font-semibold text-sm md:text-base">
            <Icone emoji="🎉" /><Icone emoji="🎈" /> Feliz Aniversário, {cracha?.nome?.split(' ')[0]}! Que Deus te abençoe muito! Muitas felicidades! <Icone emoji="🎂" /><Icone emoji="🥳" /><Icone emoji="🎊" />
          </p>
        </div>
      )}

      <div className="p-4 md:px-8 pt-6 max-w-[1200px] mx-auto w-full flex-grow flex flex-col lg:flex-row gap-6">
        {cracha && (
          <div className="flex-shrink-0 flex justify-center lg:justify-start lg:sticky lg:top-6 lg:self-start">
            <MeuCracha dados={cracha} />
          </div>
        )}

        <div className="flex flex-col gap-4 flex-grow min-w-0">
          {/* Celular: botão "sanduíche" que abre um menu suspenso com as
              abas — a faixa horizontal (mesmo com rolagem) exigia largura
              maior do que a tela e cortava a última aba fora da janela.
              Desktop: mantém a faixa horizontal de sempre. */}
          <div className="md:hidden relative">
            <button
              onClick={() => setMenuAbasAberto(v => !v)}
              className={`${botaoCls('secundario', 'lg')} w-full justify-between`}
            >
              <span className="text-sm font-medium text-navy">
                <Icone emoji={abaSelecionada?.icone} /> {abaSelecionada.label}
              </span>
              <span className="text-accent text-lg leading-none">{menuAbasAberto ? '✕' : <><Icone emoji="☰" /></>}</span>
            </button>
            {menuAbasAberto && (
              <div className="absolute z-20 mt-1.5 w-full bg-white border border-line rounded-lg shadow-lg overflow-hidden">
                {abas.map(a => (
                  <button
                    key={a.id}
                    onClick={() => { setAba(a.id); setMenuAbasAberto(false); }}
                    className={`w-full text-left px-4 py-3 text-sm transition-colors ${aba === a.id ? 'bg-surface-muted text-navy font-semibold' : 'text-ink hover:bg-surface-alt'}`}
                  >
                    <Icone emoji={a?.icone} /> {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="hidden md:block">
            <Abas abas={abas.map(a => ({ id: a.id, rotulo: <>{comIcones(a.icone)} {a.label}</> }))} ativa={aba} onChange={setAba} />
          </div>

          {erro && <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-3 rounded-lg">{erro}</div>}

          {aba === 'documentos' && (
            <div className="bg-white rounded-xl shadow-sm border border-line p-3 md:p-4 space-y-2">
              {loading ? (
                <p className="text-center py-12 text-gray-400 font-semibold">Carregando...</p>
              ) : documentos.length === 0 ? (
                <p className="text-center py-12 text-gray-400 font-semibold">Nenhum documento disponível ainda.</p>
              ) : documentos.map(doc => (
                <button key={doc.id} onClick={() => abrirDocumento(doc)} className="w-full text-left bg-surface-alt rounded-lg border border-line p-3 flex items-center gap-3 hover:bg-blue-50 transition-colors">
                  <div className="text-2xl"><Icone emoji="📎" /></div>
                  <div className="flex-1 min-w-0">
                    <span className="font-semibold text-navy text-[13px] ">{doc.categoria}</span>
                    {doc.titulo && <p className="text-[11px] text-gray-600 break-words">{doc.titulo}</p>}
                    <p className="text-[11px] text-gray-400 break-words">{doc.nome_arquivo}{doc.data_validade && <> · vence {fmtData(doc.data_validade)}</>}</p>
                  </div>
                  <span className="text-gray-400 shrink-0"><Icone emoji="⬇" /></span>
                </button>
              ))}
            </div>
          )}

          {aba === 'holerites' && (
            <div className="bg-white rounded-xl shadow-sm border border-line p-3 md:p-4 space-y-2">
              {loading ? (
                <p className="text-center py-12 text-gray-400 font-semibold">Carregando...</p>
              ) : holerites.length === 0 ? (
                <p className="text-center py-12 text-gray-400 font-semibold">Nenhum holerite disponível ainda.</p>
              ) : holerites.map(h => (
                <button key={h.id} onClick={() => abrirHolerite(h)} className="w-full text-left bg-surface-alt rounded-lg border border-line p-3 flex items-center gap-3 hover:bg-blue-50 transition-colors">
                  <div className="text-2xl"><Icone emoji="💰" /></div>
                  <div className="flex-1 min-w-0">
                    <span className="font-semibold text-navy text-[13px] ">{fmtMesReferencia(h.mes_referencia)}</span>
                    <p className="text-[11px] text-gray-400">Assinado em {h.assinado_em ? new Date(h.assinado_em).toLocaleDateString('pt-BR') : '—'}</p>
                  </div>
                  <span className="text-gray-400"><Icone emoji="⬇" /></span>
                </button>
              ))}
            </div>
          )}

          {aba === 'ponto' && accessToken && (
            <EspelhoPonto accessToken={accessToken} />
          )}

          {aba === 'checklist' && podeDirigir && accessToken && (
            <ChecklistVeiculo accessToken={accessToken} />
          )}
        </div>
      </div>
    </div>
  );
}

export default function PortalDashboardPage() {
  return (
    <Suspense fallback={null}>
      <PortalDashboardConteudo />
    </Suspense>
  );
}
