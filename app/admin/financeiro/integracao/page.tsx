"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import {
  consultarPagamentosItauAction, consultarPagamentoItauAction, conciliarP2sComItauAction, darBaixaContaPagarConciliacaoAction,
  type FiltrosConsultaItau, type CandidatoConciliacaoP2sItau, type CandidatoJaQuitadoP2s,
} from './actions';
import { listarIntegracoesAction, statusItauApiAction } from '../../parametros/integracao/actions';
import { conciliarOpsComContasPagarAction, conciliarOpsComItauAction } from '../ops/actions';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { supabase } from '../../../lib/supabase';
import { AcessoNegado, botaoCls, CabecalhoPagina, tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

const BRL = (v: string | number | null | undefined) => 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtData = (d: string | null | undefined) => {
  if (!d) return '—';
  const iso = /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null;
  if (!iso) return d;
  const [a, m, dd] = iso.split('-');
  return `${dd}/${m}/${a}`;
};

// Formata a chave bruta de um campo do retorno do Itaú (snake_case) como
// rótulo legível — sem dicionário de tradução, então acentos não entram.
const humanizarLabel = (chave: string) => chave.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const formatarValorCampo = (chave: string, valor: unknown): string => {
  if (valor === null || valor === undefined || valor === '') return '—';
  if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não';
  const chaveLower = chave.toLowerCase();
  if (chaveLower.includes('valor') && !Number.isNaN(Number(valor))) return BRL(valor as string);
  if (chaveLower.includes('data') && typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}/.test(valor)) return fmtData(valor);
  return String(valor);
};

// Renderiza qualquer objeto do retorno da API do Itaú como campo -> valor,
// sem depender de conhecer os nomes de antemão — a Especificação Técnica
// varia por tipo de pagamento (PIX/TED/boleto/DOC), então em vez de mapear
// campo a campo (e deixar coisa de fora sempre que a API retornar algo a
// mais), qualquer chave presente no objeto aparece automaticamente.
function CamposGenericos({ objeto, omitir = [] }: { objeto: any; omitir?: string[] }) {
  if (!objeto || typeof objeto !== 'object') return null;
  const entradas = Object.entries(objeto).filter(([k, v]) => !omitir.includes(k) && v !== null && v !== undefined && v !== '');
  if (entradas.length === 0) return null;

  return (
    <div className="space-y-2">
      {entradas.map(([chave, valor]) => {
        if (Array.isArray(valor)) {
          if (valor.length === 0) return null;
          if (typeof valor[0] === 'object') {
            return (
              <div key={chave}>
                <p className="text-[12px] font-medium text-subtle mb-1">{humanizarLabel(chave)}</p>
                <div className="space-y-2 pl-2 border-l-2 border-line">
                  {(valor as any[]).map((item, i) => (
                    <div key={i} className="bg-surface rounded-lg p-2 border border-line">
                      <CamposGenericos objeto={item} />
                    </div>
                  ))}
                </div>
              </div>
            );
          }
          return (
            <div key={chave} className="text-xs flex justify-between gap-3 border-b border-line pb-1">
              <span className="text-subtle">{humanizarLabel(chave)}</span>
              <strong className="text-right">{(valor as unknown[]).join(', ')}</strong>
            </div>
          );
        }
        if (typeof valor === 'object') {
          return (
            <div key={chave}>
              <p className="text-[12px] font-medium text-subtle mb-1">{humanizarLabel(chave)}</p>
              <div className="bg-surface rounded-lg p-2 pl-3 border-l-2 border-line">
                <CamposGenericos objeto={valor} />
              </div>
            </div>
          );
        }
        return (
          <div key={chave} className="text-xs flex justify-between gap-3 border-b border-line pb-1">
            <span className="text-subtle">{humanizarLabel(chave)}</span>
            <strong className="text-right">{formatarValorCampo(chave, valor)}</strong>
          </div>
        );
      })}
    </div>
  );
}

// Domínio documentado pela Especificação Técnica do Itaú (GET /pagamentos_sispag)
const STATUS_LABEL: Record<string, string> = { AE: 'A Efetuar', EF: 'Efetuado', NE: 'Não Efetuado', TD: 'Todos' };
const STATUS_COR: Record<string, string> = {
  AE: 'bg-amber-50 text-amber-700 ring-amber-200',
  EF: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  NE: 'bg-red-50 text-red-600 ring-red-200',
};

// O filtro vai pra API como código (AE/EF/NE), mas a API devolve o status por
// EXTENSO ("Efetuado", "Pendente de autorização", "Não Efetuado"). Nunca
// conseguimos confirmar se ela realmente honra o filtro (o sandbox ignora:
// devolve a mesma lista pra qualquer valor). Este mapa faz a conferência do
// lado do cliente pra tela nunca mostrar linha que contradiz o filtro
// escolhido — se a API filtrar certo, não muda nada; se ignorar, a tela
// continua coerente e avisa quantas linhas escondeu.
const semAcento = (s: string) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const codigoDoStatusTexto = (statusTexto: string): 'AE' | 'EF' | 'NE' | null => {
  const s = semAcento(statusTexto);
  if (!s) return null;
  if (s.startsWith('nao efetuado') || s.includes('rejeitad') || s.includes('cancelad') || s.includes('estornad')) return 'NE';
  if (s.startsWith('efetuad')) return 'EF';
  if (s.includes('pendente') || s.includes('a efetuar') || s.includes('agendad') || s.includes('autorizac')) return 'AE';
  return null;
};

interface ItemPagamentoItau {
  id_pagamento?: string;
  numero_lote?: string;
  numero_lancamento?: string;
  nome_favorecido?: string;
  nome_beneficiario?: string;
  cpf_cnpj?: string;
  codigo_banco?: string;
  numero_agencia?: string;
  numero_conta?: string;
  referencia_empresa?: string;
  data_pagamento?: string;
  valor_pagamento?: string;
  tipo_pagamento?: string;
  status?: string;
  motivo?: string;
}

interface Integracao {
  id: number; parceiro: string; nome_exibicao: string; tipo: string;
  ativo: boolean; ambiente: string; config: any;
  empresa_id: number | null;
}
interface StatusItauApiAmbiente {
  clientIdConfigurado: boolean; clientSecretConfigurado: boolean;
  certificadoConfigurado: boolean; chaveConfigurada: boolean;
}

export default function IntegracaoFinanceiraPage() {
  const router = useRouter();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess({ nomeFallback: 'Usuário' });
  const toast = useToast();

  // Abas por instituição bancária — hoje só o Itaú está integrado via API;
  // se outro banco entrar no futuro, basta somar um item aqui e um painel
  // próprio, sem mexer no resto da tela.
  const INSTITUICOES = [{ chave: 'ITAU', rotulo: '🏦 Itaú' }] as const;
  const [instituicaoAtiva, setInstituicaoAtiva] = useState<typeof INSTITUICOES[number]['chave']>('ITAU');

  const [integracaoItau, setIntegracaoItau] = useState<Integracao | null>(null);
  const [statusItauApi, setStatusItauApi] = useState<{ sandbox: StatusItauApiAmbiente; producao: StatusItauApiAmbiente } | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  useEffect(() => {
    supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome').then(({ data }) => setEmpresasCatalogo(data || []));
  }, []);

  const hoje = () => new Date().toISOString().slice(0, 10);
  const trintaDiasAtras = () => new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const [filtros, setFiltros] = useState<FiltrosConsultaItau>({
    tipoLista: 'Detalhada', dataInicial: trintaDiasAtras(), dataFinal: hoje(), status: undefined,
  });
  const [consultando, setConsultando] = useState(false);
  const [resultados, setResultados] = useState<ItemPagamentoItau[]>([]);
  const [totalResultado, setTotalResultado] = useState<string | null>(null);
  const [jaConsultou, setJaConsultou] = useState(false);
  const [paginacao, setPaginacao] = useState({ paginaAtual: 0, totalPaginas: 1, totalItens: 0, tamanhoPagina: 20 });
  // true = a action já trouxe TODAS as páginas e ordenou o conjunto inteiro
  // (mais recentes primeiro), então quem pagina daqui pra frente é a tela.
  // false = resultado grande demais pra agregar; a paginação continua sendo a
  // da API e a ordenação vale só dentro de cada página (a tela avisa).
  const [ordemCompleta, setOrdemCompleta] = useState(true);
  // Filtro escolhido no momento da última consulta — usado só pra conferir a
  // resposta (ver codigoDoStatusTexto), não pra refazer a busca.
  const [statusConsultado, setStatusConsultado] = useState<FiltrosConsultaItau['status']>(undefined);

  const [detalheId, setDetalheId] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<any | null>(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);

  useEffect(() => {
    if (!authLoading && !acessoNegado) carregar(accessToken);
  }, [authLoading, acessoNegado, accessToken]);

  const carregar = async (token: string) => {
    const [integRes, statusRes] = await Promise.all([listarIntegracoesAction(token), statusItauApiAction(token)]);
    if (integRes.ok) setIntegracaoItau(integRes.info.integracoes.find((i: Integracao) => i.parceiro === 'ITAU') || null);
    if (statusRes.ok) setStatusItauApi(statusRes.info);
  };

  // "🔗 Conciliar Contas" — mesma conciliação de duas pontas já usada em
  // /admin/financeiro/ops (botão "Conciliar Contas Pagas"), exposta aqui
  // também (pedido do usuário 2026-09-18) pra quem cuida da integração
  // bancária não precisar ir noutra tela: 1) PrimeStart — contas já quitadas
  // lá citando "OP: número" na descrição; 2) Itaú — reconsulta pagamentos já
  // enviados (aceitos pela API) mas ainda não confirmados como efetivados de
  // fato, e já dá baixa na Conta a Pagar correspondente no PrimeStart quando
  // confirma (ver conciliarOpsComItauAction).
  const [conciliando, setConciliando] = useState(false);
  const conciliarContas = async () => {
    setConciliando(true);
    try {
      const [resP2s, resItau] = await Promise.all([
        conciliarOpsComContasPagarAction(accessToken),
        conciliarOpsComItauAction(accessToken),
      ]);

      if (!resP2s.ok && !resItau.ok) {
        toast(`Erro na conciliação — PrimeStart: ${resP2s.erro} — Itaú: ${resItau.erro}`, 'error');
        return;
      }

      const partes: string[] = [];
      let houveProblema = false;

      if (resP2s.ok) {
        const { baixadas, semCorrespondencia, jaEstavamPagas } = resP2s.info;
        if (baixadas.length > 0) partes.push(`PrimeStart: ${baixadas.length} OP(s) baixada(s): ${baixadas.map((b: any) => `#${b.numero_op}`).join(', ')}.`);
        if (jaEstavamPagas > 0) partes.push(`PrimeStart: ${jaEstavamPagas} já estava(m) paga(s).`);
        if (semCorrespondencia.length > 0) { partes.push(`⚠ PrimeStart: ${semCorrespondencia.length} conta(s) citam OP inexistente: ${semCorrespondencia.map((s: any) => `#${s.numero_op}`).join(', ')}.`); houveProblema = true; }
      } else {
        partes.push(`⚠ PrimeStart: ${resP2s.erro}`); houveProblema = true;
      }

      if (resItau.ok) {
        const { baixadas, aindaPendentes, falhasConsulta } = resItau.info;
        if (baixadas.length > 0) partes.push(`Itaú: ${baixadas.length} OP(s) confirmada(s) e baixada(s) (PAGO + quitada no PrimeStart): ${baixadas.map(b => `#${b.numero_op} (${b.status_itau})`).join(', ')}.`);
        const avisosP2s = baixadas.filter(b => b.avisoP2s);
        if (avisosP2s.length > 0) { partes.push(`⚠ PrimeStart não quitou automaticamente: ${avisosP2s.map(b => `#${b.numero_op} (${b.avisoP2s})`).join('; ')}.`); houveProblema = true; }
        if (aindaPendentes.length > 0) partes.push(`Itaú: ${aindaPendentes.length} OP(s) ainda não efetivada(s): ${aindaPendentes.map(p => `#${p.numero_op} (${p.status_itau})`).join(', ')}.`);
        if (falhasConsulta.length > 0) { partes.push(`⚠ Itaú: falha ao consultar ${falhasConsulta.length} OP(s): ${falhasConsulta.map(f => `#${f.numero_op}`).join(', ')}.`); houveProblema = true; }
      } else {
        partes.push(`⚠ Itaú: ${resItau.erro}`); houveProblema = true;
      }

      if (partes.length === 0) {
        toast('Nada a conciliar — nenhuma conta paga no PrimeStart citando uma OP, e nenhuma OP pendente de confirmação no Itaú.', 'info');
        return;
      }

      toast(partes.join(' '), houveProblema ? 'error' : 'success');
    } finally {
      setConciliando(false);
    }
  };

  // "🔍 Conciliar P2S x Itaú" — cobre o caso de contas lançadas direto no
  // PrimeStart e pagas direto no banco, sem passar pela OP do Rentech (por
  // isso não têm o "OP: número" que a conciliação acima procura). Casa por
  // valor + nome do favorecido/fornecedor; nenhuma baixa é automática aqui —
  // o usuário revisa o grid e confirma.
  const CONFIANCA_LABEL: Record<string, string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
  const CONFIANCA_COR: Record<string, string> = {
    alta: 'bg-emerald-50 text-emerald-700 ring-emerald-200', media: 'bg-amber-50 text-amber-700 ring-amber-200', baixa: 'bg-surface-alt text-muted ring-line',
  };
  const centoOitentaDiasAtras = () => new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [filtrosP2sItau, setFiltrosP2sItau] = useState({
    dataInicial: trintaDiasAtras(), dataFinal: hoje(),
    vencimentoInicial: centoOitentaDiasAtras(), vencimentoFinal: hoje(),
  });
  const [conciliandoP2s, setConciliandoP2s] = useState(false);
  const [jaConciliouP2s, setJaConciliouP2s] = useState(false);
  const [candidatosP2s, setCandidatosP2s] = useState<CandidatoConciliacaoP2sItau[]>([]);
  const [jaQuitadasP2s, setJaQuitadasP2s] = useState<CandidatoJaQuitadoP2s[]>([]);
  const [resumoP2s, setResumoP2s] = useState<{ totalPagamentosItau: number; totalContasEncontradas: number; valoresTruncados: boolean; pagamentosTruncados: boolean } | null>(null);
  const [selecionadosP2s, setSelecionadosP2s] = useState<Set<string>>(new Set());
  const [baixandoP2s, setBaixandoP2s] = useState<Set<string>>(new Set());
  const [confirmacaoP2s, setConfirmacaoP2s] = useState<CandidatoConciliacaoP2sItau[] | null>(null);

  const conciliarP2sItau = async () => {
    setConciliandoP2s(true);
    setSelecionadosP2s(new Set());
    try {
      const res = await conciliarP2sComItauAction(filtrosP2sItau, accessToken);
      if (!res.ok) { toast(res.erro || 'Não foi possível conciliar.', 'error'); return; }
      const candidatos: CandidatoConciliacaoP2sItau[] = res.info.candidatos || [];
      setCandidatosP2s(candidatos);
      setJaQuitadasP2s(res.info.jaQuitadas || []);
      setResumoP2s(res.info);
      setJaConciliouP2s(true);
      if (candidatos.length === 0) {
        toast('Nenhuma correspondência encontrada no período — confira se há pagamentos "Efetuado" no Itaú com valor igual ao de alguma conta em aberto no PrimeStart.', 'info');
      }
    } finally {
      setConciliandoP2s(false);
    }
  };

  const alternarSelecaoP2s = (oid: string) => {
    setSelecionadosP2s(prev => {
      const next = new Set(prev);
      if (next.has(oid)) next.delete(oid); else next.add(oid);
      return next;
    });
  };

  const executarBaixasP2s = async (candidatos: CandidatoConciliacaoP2sItau[]) => {
    setConfirmacaoP2s(null);
    const oids = candidatos.map(c => c.p2sOid);
    setBaixandoP2s(prev => new Set([...prev, ...oids]));
    const sucesso: string[] = [];
    let jaEstavamQuitadas = 0;
    const falhas: { fornecedor: string | null; erro: string }[] = [];
    for (const cand of candidatos) {
      try {
        const res = await darBaixaContaPagarConciliacaoAction({
          p2sOid: cand.p2sOid, valor: cand.valor, fornecedor: cand.fornecedor, descricao: cand.descricao,
          dataQuitacao: cand.pagamentoItau.dataPagamento || undefined,
        }, accessToken);
        if (res.ok) {
          sucesso.push(cand.p2sOid);
          if (res.info?.jaEstavaQuitada) jaEstavamQuitadas++;
        } else {
          falhas.push({ fornecedor: cand.fornecedor, erro: res.erro || 'erro desconhecido' });
        }
      } catch (e: any) {
        falhas.push({ fornecedor: cand.fornecedor, erro: e.message });
      }
    }
    setBaixandoP2s(prev => { const next = new Set(prev); oids.forEach(o => next.delete(o)); return next; });
    if (sucesso.length > 0) {
      setCandidatosP2s(prev => prev.filter(c => !sucesso.includes(c.p2sOid)));
      setSelecionadosP2s(prev => { const next = new Set(prev); sucesso.forEach(o => next.delete(o)); return next; });
    }
    const baixadasDeVerdade = sucesso.length - jaEstavamQuitadas;
    const partes: string[] = [];
    if (baixadasDeVerdade > 0) partes.push(`${baixadasDeVerdade} conta(s) baixada(s) no PrimeStart.`);
    if (jaEstavamQuitadas > 0) partes.push(`${jaEstavamQuitadas} já estava(m) quitada(s) no PrimeStart (nenhuma ação necessária).`);
    if (falhas.length > 0) partes.push(`Falha(s): ${falhas.map(f => `${f.fornecedor || 's/nome'} (${f.erro})`).join('; ')}`);
    if (partes.length > 0) toast(partes.join(' '), falhas.length > 0 ? 'error' : 'success');
  };

  // `pagina` é 0-based, igual ao que a API do Itaú devolve em pagination.page.
  const consultar = async (pagina = 0) => {
    setConsultando(true);
    try {
      const res = await consultarPagamentosItauAction({ ...filtros, page: pagina }, accessToken);
      if (!res.ok) { toast(res.erro || 'Não foi possível consultar.', 'error'); setResultados([]); setTotalResultado(null); return; }
      setResultados(res.info.itens || []);
      setTotalResultado(res.info.total ?? null);
      setStatusConsultado(filtros.status);
      setOrdemCompleta(res.info.ordemCompleta !== false);
      setPaginacao({
        paginaAtual: res.info.paginaAtual ?? pagina,
        totalPaginas: res.info.totalPaginas ?? 1,
        totalItens: res.info.totalItens ?? (res.info.itens || []).length,
        tamanhoPagina: res.info.tamanhoPagina ?? 20,
      });
      setJaConsultou(true);
    } finally {
      setConsultando(false);
    }
  };

  // Com o conjunto inteiro já em mãos, virar página é só recortar o array —
  // sem ida ao Itaú. Só o modo não-agregado precisa reconsultar.
  const irParaPagina = (pagina: number) => {
    if (ordemCompleta) setPaginacao(p => ({ ...p, paginaAtual: pagina }));
    else consultar(pagina);
  };

  const verDetalhe = async (idPagamento: string) => {
    setDetalheId(idPagamento);
    setDetalhe(null);
    setCarregandoDetalhe(true);
    try {
      const res = await consultarPagamentoItauAction(idPagamento, accessToken);
      if (!res.ok) { toast(res.erro || 'Não foi possível abrir o detalhe.', 'error'); setDetalheId(null); return; }
      setDetalhe(res.info.pagamento);
    } finally {
      setCarregandoDetalhe(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <p className="text-muted font-semibold text-sm">Validando acesso...</p>
      </div>
    );
  }

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar esta página." voltarPara="/admin" />;

  const ambienteAtual = integracaoItau?.ambiente === 'PRODUCAO' ? 'PRODUCAO' : 'SANDBOX';
  const credenciaisAmbiente = statusItauApi ? (ambienteAtual === 'PRODUCAO' ? statusItauApi.producao : statusItauApi.sandbox) : null;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Integração Bancária" descricao="Consulta direta às APIs dos bancos integrados (Itaú SISPAG) para conciliação." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">
        <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm mb-4">
          {INSTITUICOES.map(inst => (
            <button key={inst.chave} onClick={() => setInstituicaoAtiva(inst.chave)}
              className={`px-5 py-2.5 text-xs font-bold rounded-lg transition-all ${instituicaoAtiva === inst.chave ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title'}`}>
              {comIcones(inst.rotulo)}
            </button>
          ))}
        </div>

        {instituicaoAtiva === 'ITAU' && (<>
          {/* Status da integração — espelha o que está configurado em Integrações, sem duplicar o cadastro */}
          <div className="bg-surface p-4 rounded-xl shadow-sm border border-line mb-4 flex flex-wrap items-center gap-4">
            <div>
              <h3 className="text-xs font-bold text-title mb-1"><Icone emoji="🏦" /> API SISPAG (Cash Management)</h3>
              <p className="text-[11px] text-muted">Consulta de pagamentos já lançados no SISPAG — via API ou arquivo CNAB manual.</p>
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-surface-muted text-muted">
                <Icone emoji="🏭" /> {integracaoItau?.empresa_id ? (empresasCatalogo.find(e => e.id === integracaoItau.empresa_id)?.nome || 'Empresa removida') : 'Todas as empresas'}
              </span>
              <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${ambienteAtual === 'PRODUCAO' ? 'bg-red-50 text-red-600 ring-red-200' : 'bg-blue-50 text-blue-700 ring-blue-200'}`}>
                Ambiente: {ambienteAtual === 'PRODUCAO' ? 'Produção' : 'Sandbox'}
              </span>
              <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${integracaoItau?.ativo ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-surface-alt text-muted ring-line'}`}>
                {integracaoItau?.ativo ? '✓ Ativa' : '✕ Inativa'}
              </span>
              <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${credenciaisAmbiente?.clientIdConfigurado && credenciaisAmbiente?.clientSecretConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>
                {!statusItauApi ? '…' : credenciaisAmbiente?.clientIdConfigurado && credenciaisAmbiente?.clientSecretConfigurado ? '✓ Credenciais OK' : '✕ Credenciais incompletas'}
              </span>
              <button onClick={() => router.push('/admin/parametros/integracao')} className="text-[11px] font-bold bg-surface-alt border border-line-strong text-muted hover:bg-surface-muted px-3 py-1.5 rounded-lg transition-colors">
                <Icone emoji="⚙" /> Configurar
              </button>
            </div>
          </div>

          {/* Conciliação de duas pontas — PrimeStart (contas já quitadas lá
              citando "OP: número") e Itaú (pagamentos aceitos pela API, mas
              ainda não confirmados como efetivados) */}
          <div className="bg-surface p-4 rounded-xl shadow-sm border border-line mb-4 flex flex-wrap items-center gap-4">
            <div>
              <h3 className="text-xs font-bold text-title mb-1"><Icone emoji="🔗" /> Conciliação de Pagamentos</h3>
              <p className="text-[11px] text-muted">Confere OPs pagas no PrimeStart (contas com "OP: número" na descrição) e no Itaú (reconsulta pagamentos aceitos pela API) — baixa pra PAGO e quita a Conta a Pagar no PrimeStart automaticamente.</p>
            </div>
            <button onClick={conciliarContas} disabled={conciliando} className={`${botaoCls('sucesso', 'sm')} ml-auto`}>
              {conciliando ? <><Icone emoji="⏳" /> Conciliando...</> : <><Icone emoji="🔗" /> Conciliar Contas</>}
            </button>
          </div>

          {/* Conciliação P2S x Itaú — contas lançadas direto no PrimeStart e
              pagas direto no banco, fora do fluxo de OP (por isso não têm
              "OP: número" e não entram na conciliação acima). Casa por valor
              + nome do favorecido; baixa sempre manual, mediante confirmação. */}
          <div className="bg-surface p-4 rounded-xl shadow-sm border border-line mb-4">
            <div className="mb-3">
              <h3 className="text-xs font-bold text-title mb-1"><Icone emoji="🔍" /> Conciliar P2S x Itaú</h3>
              <p className="text-[11px] text-muted max-w-lg">Para contas lançadas direto no PrimeStart e pagas direto no banco (sem passar por uma OP). Casa contas em aberto por valor e nome do favorecido com pagamentos já Efetuados no Itaú — você confere e confirma a baixa.</p>
            </div>

            <div className="bg-surface-alt rounded-lg p-3 mb-2 border border-line">
              <p className="text-[12px] font-medium text-subtle mb-2"><Icone emoji="🏦" /> Pagamento no Itaú (data efetiva do pagamento)</p>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">De</label>
                  <input type="date" value={filtrosP2sItau.dataInicial} onChange={e => setFiltrosP2sItau(f => ({ ...f, dataInicial: e.target.value }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Até</label>
                  <input type="date" value={filtrosP2sItau.dataFinal} onChange={e => setFiltrosP2sItau(f => ({ ...f, dataFinal: e.target.value }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
              </div>
            </div>

            <div className="bg-surface-alt rounded-lg p-3 mb-3 border border-line">
              <p className="text-[12px] font-medium text-subtle mb-2"><Icone emoji="🏢" /> Vencimento no PrimeStart (data de vencimento da conta, não a de lançamento)</p>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">De</label>
                  <input type="date" value={filtrosP2sItau.vencimentoInicial} onChange={e => setFiltrosP2sItau(f => ({ ...f, vencimentoInicial: e.target.value }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Até</label>
                  <input type="date" value={filtrosP2sItau.vencimentoFinal} onChange={e => setFiltrosP2sItau(f => ({ ...f, vencimentoFinal: e.target.value }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
              </div>
            </div>

            <button onClick={conciliarP2sItau} disabled={conciliandoP2s} className={`${botaoCls('primario', 'sm')} w-full md:w-auto`}>
              {conciliandoP2s ? <><Icone emoji="⏳" /> Buscando...</> : <><Icone emoji="🔍" /> Conciliar P2S x Itaú</>}
            </button>

            {jaConciliouP2s && (
              <div className="pt-3 border-t border-line mt-2">
                <p className="text-[11px] text-muted font-semibold mb-2">
                  {candidatosP2s.length} correspondência(s) encontrada(s)
                  {resumoP2s ? ` · ${resumoP2s.totalPagamentosItau} pagamento(s) Efetuado(s) no Itaú no período` : ''}
                </p>
                {resumoP2s?.pagamentosTruncados && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2 font-semibold">
                    <Icone emoji="⚠" /> Muitos pagamentos no período — nem todos foram considerados. Estreite o intervalo de datas para um resultado completo.
                  </p>
                )}
                {resumoP2s?.valoresTruncados && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2 font-semibold">
                    <Icone emoji="⚠" /> Muitos valores distintos no período — nem todos foram consultados no PrimeStart. Estreite o intervalo de datas.
                  </p>
                )}

                {candidatosP2s.length === 0 ? (
                  <p className="text-xs text-subtle italic py-4 text-center">Nenhuma correspondência para o período informado.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="flex items-center justify-between mb-2">
                      <button onClick={() => setSelecionadosP2s(new Set(candidatosP2s.filter(c => c.confianca === 'alta').map(c => c.p2sOid)))} className="text-[12px] font-medium text-blue-800 hover:underline">
                        Selecionar todas de alta confiança
                      </button>
                      <button
                        onClick={() => setConfirmacaoP2s(candidatosP2s.filter(c => selecionadosP2s.has(c.p2sOid)))}
                        disabled={selecionadosP2s.size === 0}
                        className={botaoCls('sucesso', 'sm')}
                      >
                        Dar baixa nos selecionados ({selecionadosP2s.size})
                      </button>
                    </div>
                    <table className={tab.tabela}>
                      <thead>
                        <tr className={tab.cabecalho}>
                          <th className={`${tab.th} pr-2`}></th>
                          <th className={`${tab.th} pr-3`}>Conta a Pagar (PrimeStart)</th>
                          <th className={`${tab.th} pr-3`}>Pagamento (Itaú)</th>
                          <th className={`${tab.th} pr-3`}>Confiança</th>
                          <th className={`${tab.th} pr-3`}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {candidatosP2s.map(cand => (
                          <tr key={cand.p2sOid} className={`${tab.linha} align-top`}>
                            <td className="py-2 pr-2 pt-3">
                              <input type="checkbox" checked={selecionadosP2s.has(cand.p2sOid)} onChange={() => alternarSelecaoP2s(cand.p2sOid)} />
                            </td>
                            <td className="py-2 pr-3">
                              <p className="font-semibold">{cand.fornecedor || '— sem fornecedor —'}</p>
                              <p className="text-subtle">{cand.descricao || '—'} {cand.dataVencimento ? `· venc. ${fmtData(cand.dataVencimento)}` : ''}</p>
                              <p className="font-semibold">{BRL(cand.valor)}</p>
                            </td>
                            <td className="py-2 pr-3">
                              <p className="font-semibold">{cand.pagamentoItau.nomeFavorecido || '—'}</p>
                              <p className="text-subtle">{fmtData(cand.pagamentoItau.dataPagamento)}{cand.pagamentoItau.numeroLote ? ` · lote ${cand.pagamentoItau.numeroLote}` : ''}</p>
                              <p className="font-semibold">{BRL(cand.pagamentoItau.valor)}</p>
                            </td>
                            <td className="py-2 pr-3 pt-3">
                              <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${CONFIANCA_COR[cand.confianca]}`}>
                                {CONFIANCA_LABEL[cand.confianca]}
                              </span>
                            </td>
                            <td className="py-2 pr-3 pt-3">
                              <button
                                onClick={() => setConfirmacaoP2s([cand])}
                                disabled={baixandoP2s.has(cand.p2sOid)}
                                className="text-[11px] font-bold bg-surface-alt border border-line-strong hover:bg-surface-muted disabled:opacity-40 text-ink px-3 py-1.5 rounded-lg"
                              >
                                {baixandoP2s.has(cand.p2sOid) ? <><Icone emoji="⏳" /></> : 'Dar baixa'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Contas que o /qpo trouxe como candidatas (valor + vencimento
                    batendo) mas que, na reconferência direta do objeto, já
                    estão quitadas no PrimeStart de verdade — só informativo,
                    nenhuma ação necessária. */}
                {jaQuitadasP2s.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-line">
                    <p className="text-[12px] font-medium text-subtle mb-2">
                      ✓ {jaQuitadasP2s.length} conta(s) já quitada(s) no PrimeStart (nenhuma ação necessária)
                    </p>
                    <div className="space-y-1.5">
                      {jaQuitadasP2s.map(c => (
                        <div key={c.p2sOid} className="flex justify-between gap-3 text-xs bg-surface-alt rounded-lg px-3 py-2">
                          <div>
                            <span className="font-semibold">{c.fornecedor || '— sem fornecedor —'}</span>
                            <span className="text-subtle"> {c.descricao ? `· ${c.descricao}` : ''}</span>
                          </div>
                          <div className="text-subtle whitespace-nowrap">
                            {BRL(c.valor)}{c.dataQuitacao ? ` · quitada em ${fmtData(c.dataQuitacao)}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Consulta de pagamentos — GET /pagamentos_sispag */}
          <div className="bg-surface p-4 rounded-xl shadow-sm border border-line mb-4">
            <h3 className="text-xs font-bold text-title mb-3"><Icone emoji="🔎" /> Consulta de Pagamentos</h3>
            <div className="flex flex-wrap items-end gap-3 mb-2">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Data inicial</label>
                <input type="date" value={filtros.dataInicial || ''} onChange={e => setFiltros(f => ({ ...f, dataInicial: e.target.value }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Data final</label>
                <input type="date" value={filtros.dataFinal || ''} onChange={e => setFiltros(f => ({ ...f, dataFinal: e.target.value }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Status</label>
                <select value={filtros.status || ''} onChange={e => setFiltros(f => ({ ...f, status: (e.target.value || undefined) as FiltrosConsultaItau['status'] }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">Todos</option>
                  <option value="AE">A Efetuar</option>
                  <option value="EF">Efetuado</option>
                  <option value="NE">Não Efetuado</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Nº do lote</label>
                <input type="text" placeholder="opcional" value={filtros.numeroLote || ''} onChange={e => setFiltros(f => ({ ...f, numeroLote: e.target.value }))} className="text-[13px] w-32 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Lista</label>
                <select value={filtros.tipoLista || 'Detalhada'} onChange={e => setFiltros(f => ({ ...f, tipoLista: e.target.value as FiltrosConsultaItau['tipoLista'] }))} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="Detalhada">Detalhada</option>
                  <option value="Lote">Por lote</option>
                </select>
              </div>
              <button onClick={() => consultar(0)} disabled={consultando} className={botaoCls('primario', 'sm')}>
                {consultando ? <><Icone emoji="⏳" /> Consultando...</> : <><Icone emoji="🔎" /> Consultar</>}
              </button>
            </div>

            {jaConsultou && (() => {
              // Confere a resposta contra o filtro pedido — ver
              // codigoDoStatusTexto. Sem filtro (Todos), mostra tudo.
              const filtrados = !statusConsultado || statusConsultado === 'TD'
                ? resultados
                : resultados.filter(p => codigoDoStatusTexto(p.status || '') === statusConsultado);
              const ocultos = resultados.length - filtrados.length;
              // No modo agregado a fatia da página sai daqui, do conjunto
              // inteiro já ordenado; no outro, o recorte veio pronto da API.
              const totalPaginas = ordemCompleta
                ? Math.max(1, Math.ceil(filtrados.length / paginacao.tamanhoPagina))
                : paginacao.totalPaginas;
              const paginaAtual = Math.max(0, Math.min(paginacao.paginaAtual, totalPaginas - 1));
              const visiveis = ordemCompleta
                ? filtrados.slice(paginaAtual * paginacao.tamanhoPagina, (paginaAtual + 1) * paginacao.tamanhoPagina)
                : filtrados;
              return (
              <div className="pt-3 border-t border-line mt-2">
                {/* Mostra o total REAL (pagination.totalElements) e não só o
                    tamanho da página — antes a tela exibia 20 de 68 sem avisar
                    que havia mais, e dava a impressão de "pagamento sumiu". */}
                <p className="text-[11px] text-muted font-semibold mb-2">
                  {paginacao.totalItens} pagamento(s) encontrado(s){totalResultado ? ` · Total: ${BRL(totalResultado)}` : ''}
                  {totalPaginas > 1 && (
                    <span className="text-subtle"> · mostrando {visiveis.length} (página {paginaAtual + 1} de {totalPaginas})</span>
                  )}
                  <span className="text-subtle"> · mais recentes primeiro</span>
                </p>
                {ocultos > 0 && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2 font-semibold">
                    <Icone emoji="⚠" /> {ocultos} pagamento(s) {ordemCompleta ? '' : 'desta página '}foram ocultados por não corresponderem ao status filtrado — a API do Itaú devolveu itens fora do filtro pedido.
                  </p>
                )}
                {!ordemCompleta && paginacao.totalPaginas > 1 && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2 font-semibold">
                    <Icone emoji="⚠" /> Resultado grande demais ({paginacao.totalPaginas} páginas) para ordenar por completo — aqui a ordem de mais recentes primeiro vale só dentro de cada página. Estreite o período para ver os pagamentos realmente mais recentes no topo.
                  </p>
                )}
                {visiveis.length === 0 ? (
                  <p className="text-xs text-subtle italic py-4 text-center">Nenhum pagamento encontrado para os filtros informados.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className={tab.tabela}>
                      <thead>
                        <tr className={tab.cabecalho}>
                          <th className={`${tab.th} pr-3`}>Favorecido</th>
                          <th className={`${tab.th} pr-3`}>Valor</th>
                          <th className={`${tab.th} pr-3`}>Data pagto.</th>
                          <th className={`${tab.th} pr-3`}>Tipo</th>
                          <th className={`${tab.th} pr-3`}>Lote / Lanç.</th>
                          <th className={`${tab.th} pr-3`}>Status</th>
                          <th className={`${tab.th} pr-3`}>Motivo</th>
                          <th className={`${tab.th} pr-3`}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {visiveis.map((p, idx) => (
                          <tr key={p.id_pagamento || idx} className={tab.linha}>
                            <td className="py-2 pr-3 font-semibold">{p.nome_favorecido || p.nome_beneficiario || '—'}</td>
                            <td className="py-2 pr-3 font-semibold">{BRL(p.valor_pagamento)}</td>
                            <td className="py-2 pr-3">{fmtData(p.data_pagamento)}</td>
                            <td className="py-2 pr-3">{p.tipo_pagamento || '—'}</td>
                            <td className="py-2 pr-3 text-subtle">{p.numero_lote || '—'} / {p.numero_lancamento || '—'}</td>
                            <td className="py-2 pr-3">
                              <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS_COR[p.status || ''] || 'bg-surface-alt text-muted ring-line'}`}>
                                {STATUS_LABEL[p.status || ''] || p.status || '—'}
                              </span>
                            </td>
                            <td className="py-2 pr-3 text-subtle">{p.motivo || '—'}</td>
                            <td className="py-2 pr-3">
                              {p.id_pagamento && (
                                <button onClick={() => verDetalhe(p.id_pagamento!)} className="text-[12px] font-medium text-blue-800 hover:underline">
                                  Detalhes
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {totalPaginas > 1 && (
                      <div className="flex items-center justify-between gap-3 pt-3 mt-2 border-t border-line">
                        <button
                          onClick={() => irParaPagina(paginaAtual - 1)}
                          disabled={consultando || paginaAtual <= 0}
                          className="text-[11px] font-bold bg-surface-alt border border-line-strong text-muted hover:bg-surface-muted px-3 py-1.5 rounded-lg disabled:opacity-40"
                        >
                          ← Anterior
                        </button>
                        <span className="text-[12px] font-medium text-subtle">
                          Página {paginaAtual + 1} de {totalPaginas}
                        </span>
                        <button
                          onClick={() => irParaPagina(paginaAtual + 1)}
                          disabled={consultando || paginaAtual + 1 >= totalPaginas}
                          className="text-[11px] font-bold bg-surface-alt border border-line-strong text-muted hover:bg-surface-muted px-3 py-1.5 rounded-lg disabled:opacity-40"
                        >
                          Próxima →
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              );
            })()}
          </div>
        </>)}
      </div>

      {/* Confirmação de baixa — ação real no PrimeStart (marcarContaPagarQuitada),
          sem desfazer fácil, por isso sempre passa por esta revisão antes de disparar,
          seja baixa única ou em lote. */}
      {confirmacaoP2s && confirmacaoP2s.length > 0 && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setConfirmacaoP2s(null)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-lg w-full max-h-[85vh] overflow-y-auto p-5" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-xs font-bold text-title">Confirmar Baixa no PrimeStart</h3>
              <button onClick={() => setConfirmacaoP2s(null)} className="text-subtle hover:text-muted text-lg leading-none">✕</button>
            </div>
            <p className="text-[11px] text-muted mb-3">
              {confirmacaoP2s.length === 1 ? 'Esta conta será marcada como quitada no PrimeStart.' : `Estas ${confirmacaoP2s.length} contas serão marcadas como quitadas no PrimeStart.`} Esta ação altera o ERP e não tem desfazer automático.
            </p>
            <div className="space-y-2 mb-4">
              {confirmacaoP2s.map(cand => (
                <div key={cand.p2sOid} className="bg-surface-alt rounded-lg p-2.5 text-xs flex justify-between gap-3">
                  <div>
                    <p className="font-semibold">{cand.fornecedor || '— sem fornecedor —'}</p>
                    <p className="text-subtle">{cand.descricao || '—'}</p>
                  </div>
                  <p className="font-semibold whitespace-nowrap">{BRL(cand.valor)}</p>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmacaoP2s(null)} className="text-xs font-bold bg-surface-alt border border-line-strong text-muted hover:bg-surface-muted px-4 py-2 rounded-lg">
                Cancelar
              </button>
              <button onClick={() => executarBaixasP2s(confirmacaoP2s)} className={botaoCls('sucesso', 'sm')}>
                Confirmar Baixa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de detalhe — GET /pagamentos_sispag/{id}, inclui histórico de etapas */}
      {detalheId && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setDetalheId(null)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-5" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-xs font-bold text-title">Detalhe do Pagamento</h3>
              <button onClick={() => setDetalheId(null)} className="text-subtle hover:text-muted text-lg leading-none">✕</button>
            </div>

            {carregandoDetalhe && <p className="text-xs text-subtle py-6 text-center">Carregando...</p>}

            {!carregandoDetalhe && detalhe && (
              <div className="space-y-4">
                {detalhe.dados_pagamento && (
                  <div className="bg-surface-alt rounded-lg p-3">
                    <p className="text-[12px] font-medium text-subtle mb-2">Dados do Pagamento</p>
                    <CamposGenericos objeto={detalhe.dados_pagamento} />
                  </div>
                )}
                {detalhe.dados_debito && (
                  <div className="bg-surface-alt rounded-lg p-3">
                    <p className="text-[12px] font-medium text-subtle mb-2">Dados do Débito</p>
                    <CamposGenericos objeto={detalhe.dados_debito} />
                  </div>
                )}
                {Array.isArray(detalhe.historico_pagamento) && detalhe.historico_pagamento.length > 0 && (
                  <div>
                    <p className="text-[12px] font-medium text-subtle mb-2">Histórico</p>
                    <div className="space-y-2">
                      {detalhe.historico_pagamento.map((h: any, i: number) => (
                        <div key={i} className="bg-surface-alt rounded-lg p-2.5 text-xs">
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-semibold">{h.status}</span>
                            <span className="text-subtle">{h.data} {h.nome_operador ? `· ${h.nome_operador}` : ''}</span>
                          </div>
                          <CamposGenericos objeto={h} omitir={['status', 'data', 'nome_operador']} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Qualquer outro campo devolvido pelo Itaú que não caiu nas seções
                    acima — garante que nada do retorno da API fica escondido, mesmo
                    que a Especificação Técnica mude ou varie por tipo de pagamento. */}
                {Object.keys(detalhe).some(k => !['dados_pagamento', 'dados_debito', 'historico_pagamento'].includes(k) && detalhe[k] !== null && detalhe[k] !== undefined && detalhe[k] !== '') && (
                  <div>
                    <p className="text-[12px] font-medium text-subtle mb-2">Outras Informações</p>
                    <CamposGenericos objeto={detalhe} omitir={['dados_pagamento', 'dados_debito', 'historico_pagamento']} />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
