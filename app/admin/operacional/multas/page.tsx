"use client";

// /admin/operacional/multas — Gerenciamento de Multas e Débitos.
// Consulta automática (Infosimples DETRAN/SP) dos veículos PRÓPRIOS (alugado
// é lançamento manual), controle de status, condutor sugerido pelo Checklist
// de Veículos, NIC ligada à infração de origem, desconto em folha com aviso
// por WhatsApp, OP de pagamento (uma ou várias multas) e relatórios.
// Regras de negócio em app/admin/operacional/actions/actions-multas.ts e
// app/lib/multasCore.ts.

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import * as XLSX from 'xlsx';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { supabase } from '../../../lib/supabase';
import { formatarLinhaDigitavel, normalizarBoleto } from '../../../lib/boletoMulta';
import {
  carregarPainelMultasAction, consultarDebitosVeiculoAction, sugerirCondutorAction, definirCondutorAction,
  lancarDescontoFolhaAction, atualizarStatusDebitoAction, salvarObservacaoDebitoAction,
  salvarDebitoManualAction, excluirDebitoManualAction, avisarCondutorAction,
  lerNotificacaoMultaAction, anexarNotificacaoAction, marcarIndicacaoCondutorAction,
  salvarBoletoAction, buscarBoletoAction, buscarPrazosSenatranAction, dadosIndicacaoCondutorAction, salvarRecursoAction,
  type DebitoMulta, type VeiculoMultas, type ConsultaMulta, type TipoDebitoMulta, type StatusDebito, type PedagioFreeFlow,
  consultarPedagiosAction, marcarPedagioPagoAction,
} from '../actions/actions-multas';
import { formatarMoeda, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

// ============================================================================
// Apoio visual
// ============================================================================
const ICONE_TIPO: Record<TipoDebitoMulta, string> = { MULTA: '🚨', IPVA: '🧾', LICENCIAMENTO: '🪪', OUTRO: '📎' };
const LABEL_TIPO: Record<TipoDebitoMulta, string> = { MULTA: 'Multa', IPVA: 'IPVA', LICENCIAMENTO: 'Licenciamento', OUTRO: 'Outro' };

const fmtBRL = formatarMoeda;
const fmtData = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
const fmtDataHora = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const fmtHora = (h?: string | null) => (h && !/^00:00(:00)?$/.test(h) ? h.slice(0, 5) : '');
const hojeIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const mesAtualIso = () => hojeIso().slice(0, 7);

type SituacaoVisual = 'VENCIDO' | 'VENCE_LOGO' | 'ABERTO' | 'PAGO' | 'CANCELADO';
function situacao(d: DebitoMulta): SituacaoVisual {
  if (d.status === 'PAGO') return 'PAGO';
  if (d.status === 'CANCELADO') return 'CANCELADO';
  if (d.data_vencimento) {
    const dias = Math.ceil((new Date(`${d.data_vencimento}T00:00:00`).getTime() - new Date(`${hojeIso()}T00:00:00`).getTime()) / 86400000);
    if (dias < 0) return 'VENCIDO';
    if (dias <= 10) return 'VENCE_LOGO';
  }
  return 'ABERTO';
}
const SELO_SITUACAO: Record<SituacaoVisual, { label: string; cls: string }> = {
  VENCIDO: { label: 'Vencido', cls: 'bg-red-100 text-red-700 border-red-300' },
  VENCE_LOGO: { label: 'Vence em breve', cls: 'bg-amber-100 text-amber-700 border-amber-300' },
  ABERTO: { label: 'Em aberto', cls: 'bg-blue-100 text-blue-700 border-blue-300' },
  PAGO: { label: 'Pago', cls: 'bg-green-100 text-green-700 border-green-300' },
  CANCELADO: { label: 'Cancelado', cls: 'bg-surface-muted text-muted border-line-strong' },
};

// Restrição "relevante" = qualquer texto que não seja nada consta / não consta.
const restricaoRelevante = (s: string | null | undefined) => !!s && !/^(nada consta|n[aã]o consta.*|n[aã]o)$/i.test(s.trim());

interface Empresa { id: number; nome: string }
interface Candidato { checklist_id: string | null; numero: number | null; motorista_nome: string; saida_em: string | null; retorno_em: string | null; destino: string | null; precisao: 'ORIGEM' | 'HORARIO' | 'DIA' }
interface Motorista { nome: string; pode_dirigir: boolean }
interface OrigemNic { id: string; auto_infracao: string | null; data_infracao: string | null; hora_infracao: string | null; condutor_nome: string | null }
interface Certificado { titular: string; validoAte: string; diasRestantes: number }

// Prazo de indicação do condutor: em aberto = multa ABERTA com prazo e sem
// indicação marcada. Alerta a partir de 7 dias antes.
const diasAte = (data: string) => Math.ceil((new Date(`${data}T00:00:00`).getTime() - new Date(`${hojeIso()}T00:00:00`).getTime()) / 86400000);
const prazoIndicacaoPendente = (d: DebitoMulta) => d.tipo === 'MULTA' && d.status === 'ABERTO' && !!d.prazo_indicacao_condutor && !d.condutor_indicado_em;
const prazoIndicacaoUrgente = (d: DebitoMulta) => prazoIndicacaoPendente(d) && diasAte(d.prazo_indicacao_condutor!) <= 7;

// Foto de celular costuma ter 3–8MB: reduz pra no máx. 2400px / JPEG 85%
// antes de subir (fica legível pra IA e bem mais leve). PDF vai como está.
async function prepararArquivoNotificacao(arquivo: File): Promise<{ blob: Blob; extensao: string }> {
  if (arquivo.type === 'application/pdf' || /\.pdf$/i.test(arquivo.name)) return { blob: arquivo, extensao: 'pdf' };
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new window.Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Não foi possível abrir esta imagem (formato HEIC? tire a foto pelo botão da câmera ou envie em JPG).'));
      i.src = url;
    });
    const escala = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * escala);
    canvas.height = Math.round(img.naturalHeight * escala);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) throw new Error('Falha ao preparar a imagem.');
    return { blob, extensao: 'jpg' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface LeituraNotificacao {
  observacoes: string | null; tipo_documento: string; veiculoDescricao: string | null; placa: string | null;
  duplicado: { id: string; tipo: string; valor: number; prazo_indicacao_condutor: string | null } | null;
  arquivoUrl: string; prazo: string | null; codigo: string | null;
  boleto: { linha: string; codigo: string; valido: boolean } | null;
}

const FORM_MANUAL_VAZIO = {
  id: null as string | null, veiculoId: '', tipo: 'MULTA' as TipoDebitoMulta, descricao: '', autoInfracao: '', orgaoAutuador: '',
  dataInfracao: '', horaInfracao: '', localInfracao: '', valor: '', dataVencimento: '', observacao: '',
  prazoIndicacao: '', codigoInfracao: '', notificacaoUrl: '', linhaDigitavel: '',
};

// ============================================================================
export default function MultasDebitosPage() {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [veiculos, setVeiculos] = useState<VeiculoMultas[]>([]);
  const [debitos, setDebitos] = useState<DebitoMulta[]>([]);
  const [consultas, setConsultas] = useState<ConsultaMulta[]>([]);
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [provedorOk, setProvedorOk] = useState(true);
  const [leituraOk, setLeituraOk] = useState(false);
  const [prefeituraOk, setPrefeituraOk] = useState(false);
  const [pedagios, setPedagios] = useState<PedagioFreeFlow[]>([]);
  const [pedagiosDisponivel, setPedagiosDisponivel] = useState(true);
  // Acessa /admin/operacional/multas/controle: vê veículos restritos e o botão Gerenciar.
  const [privilegiado, setPrivilegiado] = useState(false);
  const [lendoNotificacao, setLendoNotificacao] = useState(false);
  const [leitura, setLeitura] = useState<LeituraNotificacao | null>(null);
  const [certificado, setCertificado] = useState<Certificado | null>(null);

  const [aba, setAba] = useState<'debitos' | 'veiculos' | 'pedagios' | 'relatorios' | 'consultas'>('debitos');
  const [filtroEmpresa, setFiltroEmpresa] = useState('TODAS');
  const [filtroStatus, setFiltroStatus] = useState<'ABERTOS' | 'PAGO' | 'CANCELADO' | 'TODOS'>('ABERTOS');
  const [filtroTipo, setFiltroTipo] = useState<'TODOS' | TipoDebitoMulta | 'NIC' | 'PRAZO'>('TODOS');
  const [filtroVeiculo, setFiltroVeiculo] = useState('TODOS');
  const [busca, setBusca] = useState('');

  const [consultandoIds, setConsultandoIds] = useState<Set<string>>(new Set());
  const [lote, setLote] = useState<{ atual: number; total: number } | null>(null);
  const [prazoIds, setPrazoIds] = useState<Set<string>>(new Set());
  const travaPrazos = useRef<Set<string>>(new Set());
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());

  const [detalheId, setDetalheId] = useState<string | null>(null);
  const [manual, setManual] = useState<typeof FORM_MANUAL_VAZIO | null>(null);
  const [salvandoManual, setSalvandoManual] = useState(false);

  const carregar = useCallback(async () => {
    if (!accessToken) return;
    const res = await carregarPainelMultasAction(accessToken);
    if (!res.ok) { setErroCarga(res.erro || 'Falha ao carregar.'); setCarregando(false); return; }
    setErroCarga(null);
    setVeiculos(res.info.veiculos);
    setDebitos(res.info.debitos);
    setConsultas(res.info.consultas);
    setEmpresas(res.info.empresas);
    setProvedorOk(res.info.provedorConfigurado);
    setCertificado(res.info.certificado || null);
    setLeituraOk(!!res.info.leituraConfigurada);
    setPrefeituraOk(!!res.info.prefeituraSpConfigurada);
    setPedagios(res.info.pedagios || []);
    setPedagiosDisponivel(res.info.pedagiosDisponivel !== false);
    setPrivilegiado(!!res.info.privilegiado);
    setCarregando(false);
  }, [accessToken]);

  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;
    carregar();
    // só na liberação do acesso — o token renovado não precisa recarregar tudo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado]);

  const veiculoPorId = useMemo(() => new Map(veiculos.map(v => [v.id, v])), [veiculos]);
  const debitoPorId = useMemo(() => new Map(debitos.map(d => [d.id, d])), [debitos]);
  const empresaNome = (id: number | null) => (id === null ? 'Todas as empresas' : empresas.find(e => e.id === id)?.nome || `Empresa ${id}`);

  // Escopo central por empresa — todos os consumidores abaixo partem daqui.
  const debitosEscopo = useMemo(
    () => (filtroEmpresa === 'TODAS' ? debitos : debitos.filter(d => String(d.empresa_id) === filtroEmpresa)),
    [debitos, filtroEmpresa]
  );
  const veiculosEscopo = useMemo(
    () => (filtroEmpresa === 'TODAS' ? veiculos : veiculos.filter(v => String(v.empresa_id) === filtroEmpresa)),
    [veiculos, filtroEmpresa]
  );

  const kpis = useMemo(() => {
    const abertos = debitosEscopo.filter(d => d.status === 'ABERTO');
    const nics = debitosEscopo.filter(d => d.eh_nic && d.status !== 'CANCELADO');
    return {
      totalAberto: abertos.reduce((s, d) => s + d.valor, 0),
      qtdAbertos: abertos.length,
      vencidos: abertos.filter(d => situacao(d) === 'VENCIDO').length,
      valorVencido: abertos.filter(d => situacao(d) === 'VENCIDO').reduce((s, d) => s + d.valor, 0),
      semCondutor: abertos.filter(d => d.tipo === 'MULTA' && !d.condutor_nome).length,
      nicQtd: nics.length,
      nicValor: nics.reduce((s, d) => s + d.valor, 0),
    };
  }, [debitosEscopo]);

  const debitosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return debitosEscopo.filter(d => {
      if (filtroStatus === 'ABERTOS' && d.status !== 'ABERTO') return false;
      if (filtroStatus !== 'ABERTOS' && filtroStatus !== 'TODOS' && d.status !== filtroStatus) return false;
      if (filtroTipo === 'NIC' && !d.eh_nic) return false;
      if (filtroTipo === 'PRAZO' && !prazoIndicacaoPendente(d)) return false;
      if (filtroTipo !== 'TODOS' && filtroTipo !== 'NIC' && filtroTipo !== 'PRAZO' && d.tipo !== filtroTipo) return false;
      if (filtroVeiculo !== 'TODOS' && d.veiculo_id !== filtroVeiculo) return false;
      if (termo) {
        const v = veiculoPorId.get(d.veiculo_id);
        const alvo = [d.auto_infracao, d.descricao, d.condutor_nome, d.local_infracao, d.orgao_autuador, v?.placa, v?.apelido].join(' ').toLowerCase();
        if (!alvo.includes(termo)) return false;
      }
      return true;
    }).sort((a, b) => {
      // Abertos: vencimento mais próximo primeiro; demais: mais recentes primeiro.
      if (a.status === 'ABERTO' && b.status === 'ABERTO') return (a.data_vencimento || '9999').localeCompare(b.data_vencimento || '9999');
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    });
  }, [debitosEscopo, filtroStatus, filtroTipo, filtroVeiculo, busca, veiculoPorId]);

  const consultasEscopo = useMemo(
    () => (filtroEmpresa === 'TODAS' ? consultas : consultas.filter(c => String(c.veiculo_id ? veiculoPorId.get(c.veiculo_id)?.empresa_id : null) === filtroEmpresa)),
    [consultas, filtroEmpresa, veiculoPorId]
  );

  const abertoPorVeiculo = useMemo(() => {
    const m = new Map<string, { qtd: number; valor: number }>();
    debitos.filter(d => d.status === 'ABERTO').forEach(d => {
      const a = m.get(d.veiculo_id) || { qtd: 0, valor: 0 };
      a.qtd++; a.valor += d.valor; m.set(d.veiculo_id, a);
    });
    return m;
  }, [debitos]);

  // --------------------------------------------------------------------------
  // Seleção para OP (várias multas numa OP só)
  // --------------------------------------------------------------------------
  const podeSelecionar = (d: DebitoMulta) => d.status === 'ABERTO' && !(d.op && d.op.status !== 'REPROVADA');
  const selecionadosLista = useMemo(() => Array.from(selecionados).map(id => debitoPorId.get(id)).filter((d): d is DebitoMulta => !!d && podeSelecionar(d)), [selecionados, debitoPorId]);
  const alternarSelecao = (id: string) => setSelecionados(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selecionaveisVisiveis = debitosFiltrados.filter(podeSelecionar);
  const todosVisiveisSelecionados = selecionaveisVisiveis.length > 0 && selecionaveisVisiveis.every(d => selecionados.has(d.id));
  const alternarTodos = () => setSelecionados(s => {
    const n = new Set(s);
    if (todosVisiveisSelecionados) selecionaveisVisiveis.forEach(d => n.delete(d.id));
    else selecionaveisVisiveis.forEach(d => n.add(d.id));
    return n;
  });

  const gerarOpSelecionados = () => {
    if (selecionadosLista.length === 0) return;
    const empresasSel = new Set(selecionadosLista.map(d => d.empresa_id ?? 'null'));
    if (empresasSel.size > 1) { toast('Os débitos selecionados são de empresas diferentes — gere uma OP por empresa.', 'error'); return; }
    router.push(`/admin/op/nova?multaIds=${selecionadosLista.map(d => d.id).join(',')}`);
  };

  // Busca de boletos em lote (SENATRAN primeiro, com 40% do SNE quando houver).
  const [boletosLote, setBoletosLote] = useState<{ feitos: number; total: number } | null>(null);
  const buscarBoletosSelecionados = async () => {
    const alvos = selecionadosLista.filter(d => d.tipo === 'MULTA');
    if (alvos.length === 0) { toast('Selecione ao menos uma multa.', 'info'); return; }
    if (!(await confirm({
      message: `Buscar o boleto de ${alvos.length} multa(s) na SENATRAN (tenta primeiro com 40% de desconto do SNE)? Cada consulta é cobrada pela Infosimples (~R$ 0,38; até 2 por multa se o desconto não estiver disponível) e pode levar até 1 minuto.`,
      confirmLabel: 'Buscar boletos',
    }))) return;
    let ok = 0;
    let solicitados = 0;
    const falhas: string[] = [];
    setBoletosLote({ feitos: 0, total: alvos.length });
    for (let k = 0; k < alvos.length; k++) {
      const d = alvos[k];
      const res = await buscarBoletoAction({ debitoId: d.id }, accessToken);
      if (res.ok && res.info?.atualizados) ok++;
      else if (res.ok && res.info?.solicitado) solicitados++;
      else falhas.push(`${d.auto_infracao || d.descricao}: ${res.ok ? 'sem boleto disponível' : res.erro}`);
      setBoletosLote({ feitos: k + 1, total: alvos.length });
    }
    setBoletosLote(null);
    toast(`${ok} de ${alvos.length} boleto(s) encontrado(s) e guardado(s).`, ok ? 'success' : 'info');
    if (solicitados) toast(`${solicitados} boleto(s) solicitado(s) à SENATRAN — o órgão tem até 72h; o sistema busca de novo sozinho todo dia às 9h.`, 'info');
    falhas.slice(0, 3).forEach(f => toast(f, 'error'));
    if (falhas.length > 3) toast(`… e mais ${falhas.length - 3} sem boleto.`, 'info');
    await carregar();
  };

  // --------------------------------------------------------------------------
  // Consulta automática (só veículos PRÓPRIOS)
  // --------------------------------------------------------------------------
  const consultarVeiculo = async (v: VeiculoMultas, silencioso = false): Promise<boolean> => {
    setConsultandoIds(s => new Set(s).add(v.id));
    const res = await consultarDebitosVeiculoAction({ veiculoId: v.id }, accessToken);
    setConsultandoIds(s => { const n = new Set(s); n.delete(v.id); return n; });
    if (!res.ok) {
      toast(`${v.apelido} (${v.placa}): ${res.erro}`, 'error');
      return false;
    }
    if (!silencioso) {
      const i = res.info;
      const partes = [`${i.encontrados} débito(s) em aberto`, i.novos ? `${i.novos} novo(s)` : null, i.baixados ? `${i.baixados} baixado(s)` : null].filter(Boolean);
      toast(`${v.apelido} (${v.placa}): ${partes.join(' · ')}`, 'success');
      if (i.avisos?.length) toast(`Aviso do Detran: ${i.avisos.join(' | ')}`, 'info');
    }
    return true;
  };

  // Senatran: infrações em aberto + prazo de indicação do condutor (cobrado por chamada).
  const buscarPrazos = async (v: VeiculoMultas) => {
    // Trava já no clique (antes do confirm): duplo clique abria dois pedidos
    // e a busca rodava 2x, pagando os detalhes em dobro (visto 2026-11-11).
    if (travaPrazos.current.has(v.id)) return;
    travaPrazos.current.add(v.id);
    try {
      const ok = await confirm({
        title: 'Prazos de indicação (Senatran)',
        message: `Buscar na Senatran as infrações em aberto do ${v.apelido} (${v.placa}) e o prazo para indicar o condutor? Custa ~R$ 0,28 pela lista + ~R$ 0,28 por infração nova ou ainda sem prazo. Infrações que ainda não chegaram ao Detran já entram aqui.`,
        confirmLabel: 'Buscar',
      });
      if (!ok) return;
      setPrazoIds(s => new Set(s).add(v.id));
      const res = await buscarPrazosSenatranAction({ veiculoId: v.id }, accessToken);
      setPrazoIds(s => { const n = new Set(s); n.delete(v.id); return n; });
      tratarResultadoPrazos(v, res);
    } finally {
      travaPrazos.current.delete(v.id);
    }
  };

  const tratarResultadoPrazos = async (v: VeiculoMultas, res: Awaited<ReturnType<typeof buscarPrazosSenatranAction>>) => {
    if (!res.ok) { toast(`${v.apelido}: ${res.erro}`, 'error'); return; }
    const i = res.info;
    toast(`${v.apelido}: ${i.infracoes} infração(ões) em aberto na Senatran · ${i.novas} nova(s) · ${i.prazos} prazo(s) atualizado(s)${i.indicadas ? ` · ${i.indicadas} já com condutor indicado` : ''}${i.historico ? ` · ${i.historico} paga(s) no histórico` : ''}${i.pagasFora ? ` · ${i.pagasFora} marcada(s) como paga(s) (pagas fora do sistema)` : ''} · custo ~${formatarMoeda(Number(i.preco || 0))}`, 'success');
    (i.avisos || []).slice(0, 2).forEach((a: string) => toast(a, 'info'));
    await carregar();
  };

  const consultarUm = async (v: VeiculoMultas) => {
    await consultarVeiculo(v);
    await carregar();
  };

  const consultarTodos = async () => {
    const alvos = veiculosEscopo.filter(v => v.propriedade !== 'ALUGADO' && v.placa && v.renavam);
    if (alvos.length === 0) { toast('Nenhum veículo próprio com placa e Renavam cadastrados.', 'info'); return; }
    const ok = await confirm({
      title: 'Consultar veículos próprios',
      message: `Vai consultar ${alvos.length} veículo(s) próprio(s) no Detran-SP, um por vez (~1 min cada, R$ 0,28 cada). Alugados ficam de fora — lançamento manual. A consulta semanal automática já faz isso toda segunda. Continuar?`,
      confirmLabel: 'Consultar',
    });
    if (!ok) return;
    let sucesso = 0;
    for (let i = 0; i < alvos.length; i++) {
      setLote({ atual: i + 1, total: alvos.length });
      if (await consultarVeiculo(alvos[i], true)) sucesso++;
    }
    setLote(null);
    await carregar();
    toast(`Consulta concluída: ${sucesso} de ${alvos.length} veículo(s) consultados.`, sucesso === alvos.length ? 'success' : 'info');
  };

  // --------------------------------------------------------------------------
  // Lançamento manual
  // --------------------------------------------------------------------------
  const abrirManual = (d?: DebitoMulta, veiculoId?: string) => {
    if (d) {
      setManual({
        id: d.id, veiculoId: d.veiculo_id, tipo: d.tipo, descricao: d.descricao || '', autoInfracao: d.auto_infracao || '',
        orgaoAutuador: d.orgao_autuador || '', dataInfracao: d.data_infracao || '', horaInfracao: fmtHora(d.hora_infracao),
        localInfracao: d.local_infracao || '', valor: String(d.valor || ''), dataVencimento: d.data_vencimento || '', observacao: d.observacao || '',
        prazoIndicacao: d.prazo_indicacao_condutor || '', codigoInfracao: d.codigo_infracao || '', notificacaoUrl: d.notificacao_url || '',
        linhaDigitavel: d.linha_digitavel || '',
      });
    } else {
      setManual({ ...FORM_MANUAL_VAZIO, veiculoId: veiculoId || (filtroVeiculo !== 'TODOS' ? filtroVeiculo : '') });
    }
  };

  const salvarManual = async () => {
    if (!manual) return;
    if (!manual.veiculoId) { toast('Selecione o veículo.', 'error'); return; }
    setSalvandoManual(true);
    const res = await salvarDebitoManualAction({
      id: manual.id, veiculoId: manual.veiculoId, tipo: manual.tipo, descricao: manual.descricao,
      autoInfracao: manual.autoInfracao, orgaoAutuador: manual.orgaoAutuador, dataInfracao: manual.dataInfracao || null,
      horaInfracao: manual.horaInfracao || null, localInfracao: manual.localInfracao,
      valor: Number(String(manual.valor).replace(/\./g, '').replace(',', '.')), dataVencimento: manual.dataVencimento || null, observacao: manual.observacao,
      prazoIndicacaoCondutor: manual.prazoIndicacao || null, codigoInfracao: manual.codigoInfracao || null, notificacaoUrl: manual.notificacaoUrl || null,
      linhaDigitavel: manual.linhaDigitavel || null, boletoFonte: leitura?.boleto && manual.linhaDigitavel ? 'ESCANEADO' : 'MANUAL',
    }, accessToken);
    setSalvandoManual(false);
    if (!res.ok) { toast(res.erro || 'Falha ao salvar.', 'error'); return; }
    toast(manual.id ? 'Lançamento atualizado.' : 'Débito lançado.', 'success');
    setManual(null);
    await carregar();
  };

  // --------------------------------------------------------------------------
  // Escanear notificação: sobe pro Storage → IA lê → preenche o formulário
  // --------------------------------------------------------------------------
  const escanearNotificacao = async (arquivo: File | undefined) => {
    if (!arquivo || !manual) return;
    setLendoNotificacao(true);
    setLeitura(null);
    try {
      const { blob, extensao } = await prepararArquivoNotificacao(arquivo);
      // randomUUID só existe em contexto seguro (HTTPS/localhost) — no teste
      // pelo IP da rede local cai no nome por data + aleatório.
      const nomeArquivo = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const caminho = `multas/notificacoes/${nomeArquivo}.${extensao}`;
      const { error: erroUpload } = await supabase.storage.from('frota').upload(caminho, blob, { contentType: extensao === 'pdf' ? 'application/pdf' : 'image/jpeg' });
      if (erroUpload) throw new Error(`Falha ao enviar o arquivo: ${erroUpload.message}`);

      const res = await lerNotificacaoMultaAction({ caminho }, accessToken);
      if (!res.ok) throw new Error(res.erro || 'Falha na leitura.');
      const { dados: x, veiculoId, veiculoDescricao, duplicado, arquivoUrl, boleto } = res.info;

      setManual(m => m && ({
        ...m,
        tipo: 'MULTA',
        veiculoId: veiculoId || m.veiculoId,
        autoInfracao: x.auto_infracao || m.autoInfracao,
        orgaoAutuador: x.orgao_autuador || m.orgaoAutuador,
        codigoInfracao: x.codigo_infracao || m.codigoInfracao,
        descricao: x.descricao_infracao || m.descricao,
        dataInfracao: x.data_infracao || m.dataInfracao,
        horaInfracao: x.hora_infracao || m.horaInfracao,
        localInfracao: [x.local_infracao, x.municipio].filter(Boolean).join(' — ') || m.localInfracao,
        valor: x.valor != null ? String(x.valor).replace('.', ',') : m.valor,
        dataVencimento: x.data_vencimento || m.dataVencimento,
        prazoIndicacao: x.prazo_indicacao_condutor || m.prazoIndicacao,
        notificacaoUrl: arquivoUrl,
        linhaDigitavel: boleto?.linha || m.linhaDigitavel,
      }));
      setLeitura({
        observacoes: x.observacoes, tipo_documento: x.tipo_documento, veiculoDescricao, placa: x.placa,
        duplicado, arquivoUrl, prazo: x.prazo_indicacao_condutor, codigo: x.codigo_infracao, boleto: boleto || null,
      });
      toast(duplicado ? 'Notificação lida — este AIT já está cadastrado (veja o aviso).' : 'Notificação lida — confira os campos antes de salvar.', duplicado ? 'info' : 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setLendoNotificacao(false);
    }
  };

  const anexarAoExistente = async () => {
    if (!leitura?.duplicado) return;
    const res = await anexarNotificacaoAction({
      debitoId: leitura.duplicado.id, notificacaoUrl: leitura.arquivoUrl,
      prazoIndicacaoCondutor: manual?.prazoIndicacao || leitura.prazo, codigoInfracao: leitura.codigo,
      linhaDigitavel: manual?.linhaDigitavel || leitura.boleto?.linha || null,
    }, accessToken);
    if (!res.ok) { toast(res.erro || 'Falha ao anexar.', 'error'); return; }
    toast('Notificação anexada à multa existente.', 'success');
    const id = leitura.duplicado.id;
    setManual(null); setLeitura(null);
    await carregar();
    setDetalheId(id);
  };

  const prazosUrgentes = debitosEscopo.filter(prazoIndicacaoUrgente);

  // ==========================================================================
  // Render
  // ==========================================================================
  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar esta página." voltarPara="/admin/operacional" />;

  const detalhe = detalheId ? debitoPorId.get(detalheId) || null : null;
  const consultandoAlgum = consultandoIds.size > 0 || !!lote;
  const totalSelecionado = selecionadosLista.reduce((s, d) => s + d.valor, 0);

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink pt-4 pb-24">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Multas e Débitos" descricao="Consulta no Detran-SP, condutor, desconto em folha e pagamento."
          acoes={privilegiado ? <button onClick={() => router.push('/admin/operacional/multas/controle')} className={botaoCls('primario')}><Icone emoji="⚙️" /> Gerenciar</button> : undefined} /></div>
      </div>

      <div className="max-w-7xl mx-auto px-4 md:px-8 mt-6">
        {certificado && certificado.diasRestantes <= 30 && (
          <div className={`mb-4 rounded-lg p-3 text-xs font-medium border ${certificado.diasRestantes < 0 ? 'bg-red-50 border-red-300 text-red-700' : 'bg-amber-50 border-amber-300 text-amber-800'}`}>
            <Icone emoji="🔐" /> {certificado.diasRestantes < 0
              ? <>O certificado digital A1 de <strong>{certificado.titular}</strong> <strong>venceu em {fmtData(certificado.validoAte)}</strong>. A consulta automática de multas está parada até ele ser renovado no servidor.</>
              : <>O certificado digital A1 de <strong>{certificado.titular}</strong> vence em <strong>{fmtData(certificado.validoAte)}</strong> ({certificado.diasRestantes === 0 ? 'hoje' : `${certificado.diasRestantes} dia(s)`}). Sem ele a consulta automática de multas para — renove e atualize no servidor.</>}
          </div>
        )}
        {(() => {
          const urgentes = pedagios.filter(p => p.status === 'ABERTO' && p.data_limite_pagamento && diasAte(p.data_limite_pagamento) <= 3);
          if (!urgentes.length) return null;
          const total = urgentes.reduce((s2, p) => s2 + (p.valor || 0), 0);
          return (
            <button onClick={() => setAba('pedagios')} className="w-full text-left mb-4 rounded-lg p-3 text-xs font-medium border bg-orange-50 border-orange-300 text-orange-800 hover:bg-orange-100">
              <Icone emoji="🛣️" /> <strong>{urgentes.length} pedágio(s) Free Flow para pagar em até 3 dias</strong> ({fmtBRL(total)}). Não pago no prazo vira multa de evasão + possível multa por não identificação. Clique para ver.
            </button>
          );
        })()}
        {prazosUrgentes.length > 0 && (
          <button onClick={() => { setAba('debitos'); setFiltroTipo('PRAZO'); setFiltroStatus('ABERTOS'); }}
            className="w-full text-left mb-4 rounded-lg p-3 text-xs font-medium border bg-red-50 border-red-300 text-red-700 hover:bg-red-100">
            <Icone emoji="⏳" /> <strong>{prazosUrgentes.length} multa(s) com prazo para indicar o condutor vencendo</strong> (até 7 dias ou já vencido). Sem a indicação, o órgão aplica a multa por não identificação do condutor. Clique para ver.
          </button>
        )}
        {!provedorOk && (
          <div className="mb-4 bg-amber-50 border border-amber-300 text-amber-800 rounded-lg p-3 text-xs font-medium">
            <Icone emoji="⚠️" /> Consulta automática ainda não configurada no servidor: precisa do <code className="font-mono">INFOSIMPLES_TOKEN</code> e do login GOV.BR — certificado A1 da empresa + <code className="font-mono">INFOSIMPLES_ENCRYPTION_KEY</code> (ou <code className="font-mono">INFOSIMPLES_DETRAN_SP_CPF</code>/<code className="font-mono">_SENHA</code>). Os lançamentos manuais funcionam normalmente.
          </div>
        )}
        {erroCarga && (
          <div className="mb-4 bg-red-50 border border-red-300 text-red-700 rounded-lg p-3 text-xs font-medium flex justify-between items-center gap-3">
            <span><Icone emoji="❌" /> {erroCarga}</span>
            <button onClick={() => { setCarregando(true); carregar(); }} className="font-semibold text-[11px] underline">Tentar de novo</button>
          </div>
        )}

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-5">
          <Kpi titulo="Total em aberto" valor={carregando ? '—' : fmtBRL(kpis.totalAberto)} sub={`${kpis.qtdAbertos} débito(s)`} />
          <Kpi titulo="Vencidos" valor={carregando ? '—' : String(kpis.vencidos)} sub={fmtBRL(kpis.valorVencido)} destaque={kpis.vencidos > 0} />
          <Kpi titulo="Multas sem condutor" valor={carregando ? '—' : String(kpis.semCondutor)} sub="confirmar pelo checklist" destaque={kpis.semCondutor > 0} />
          <Kpi titulo="Por não indicar condutor" valor={carregando ? '—' : fmtBRL(kpis.nicValor)} sub={`${kpis.nicQtd} multa(s) NIC`} destaque={kpis.nicQtd > 0}
            onClick={() => { setAba('debitos'); setFiltroTipo('NIC'); setFiltroStatus('TODOS'); }} />
          <Kpi titulo="Selecionados p/ OP" valor={String(selecionadosLista.length)} sub={fmtBRL(totalSelecionado)} />
        </div>

        {/* Abas + ações */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {([['debitos', '📋 Débitos'], ['veiculos', '🚚 Veículos'], ['pedagios', '🛣️ Pedágios'], ['relatorios', '📊 Relatórios'], ['consultas', '🔎 Consultas']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setAba(k)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${aba === k ? 'bg-navy text-white border-navy' : 'bg-surface text-title border-line hover:border-accent'}`}>
              {comIcones(l)}
            </button>
          ))}
          <div className="flex-1" />
          {empresas.length > 1 && (
            <select value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              <option value="TODAS">Todas as empresas</option>
              {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          )}
          <button onClick={() => abrirManual()} className={botaoCls('secundario', 'sm')}>
            ＋ Lançamento manual
          </button>
          <button onClick={consultarTodos} disabled={!provedorOk || consultandoAlgum}
            className={botaoCls('primario', 'sm')}>
            {lote ? `Consultando ${lote.atual}/${lote.total}...` : <><Icone emoji="🔄" /> Consultar próprios</>}
          </button>
        </div>

        {carregando ? (
          <div className="bg-surface rounded-xl border border-line p-10 text-center text-sm text-subtle">Carregando...</div>
        ) : aba === 'debitos' ? (
          <>
            {/* Filtros */}
            <div className="bg-surface rounded-xl border border-line shadow-sm p-3 mb-3 grid grid-cols-2 md:grid-cols-4 gap-2">
              <select value={filtroStatus} onChange={e => setFiltroStatus(e.target.value as typeof filtroStatus)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="ABERTOS">Em aberto</option>
                <option value="PAGO">Pagos</option>
                <option value="CANCELADO">Cancelados</option>
                <option value="TODOS">Todos</option>
              </select>
              <select value={filtroTipo} onChange={e => setFiltroTipo(e.target.value as typeof filtroTipo)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="TODOS">Todos os tipos</option>
                {(Object.keys(LABEL_TIPO) as TipoDebitoMulta[]).map(t => <option key={t} value={t}>{ICONE_TIPO[t]} {LABEL_TIPO[t]}</option>)}
                <option value="NIC">Só não identificação do condutor</option>
                <option value="PRAZO">Prazo de indicação pendente</option>
              </select>
              <select value={filtroVeiculo} onChange={e => setFiltroVeiculo(e.target.value)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="TODOS">Todos os veículos</option>
                {veiculosEscopo.map(v => <option key={v.id} value={v.id}>{v.apelido} · {v.placa}</option>)}
              </select>
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar AIT, condutor, local..." className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </div>

            {debitosFiltrados.length === 0 ? (
              <div className="bg-surface rounded-xl border border-line p-10 text-center">
                <div className="text-4xl mb-2"><Icone emoji="✅" /></div>
                <p className="text-sm font-semibold text-title">Nenhum débito {filtroStatus === 'ABERTOS' ? 'em aberto' : 'encontrado'} com esses filtros.</p>
                {debitos.length === 0 && <p className="text-xs text-subtle mt-1">Use “Consultar próprios” ou consulte um veículo na aba Veículos.</p>}
              </div>
            ) : (
              <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
                <table className={`${tab.tabela} min-w-[900px]`}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={`${tab.th} w-8`}>
                        <input type="checkbox" aria-label="Selecionar todos os visíveis" checked={todosVisiveisSelecionados} disabled={selecionaveisVisiveis.length === 0} onChange={alternarTodos} />
                      </th>
                      <th className={tab.th}>Tipo</th>
                      <th className={tab.th}>Veículo</th>
                      <th className={tab.th}>Descrição</th>
                      <th className={tab.th}>Infração</th>
                      <th className={tab.th}>Condutor</th>
                      <th className={`${tab.th} text-right`}>Valor</th>
                      <th className={tab.th}>Vencimento</th>
                      <th className={tab.th}>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {debitosFiltrados.map(d => {
                      const v = veiculoPorId.get(d.veiculo_id);
                      const s = SELO_SITUACAO[situacao(d)];
                      const selecionavel = podeSelecionar(d);
                      return (
                        <tr key={d.id} onClick={() => setDetalheId(d.id)} className={`border-t border-surface-muted hover:bg-blue-50/40 cursor-pointer ${selecionados.has(d.id) ? 'bg-indigo-50/60' : ''}`}>
                          <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                            {selecionavel && <input type="checkbox" aria-label="Selecionar para OP" checked={selecionados.has(d.id)} onChange={() => alternarSelecao(d.id)} />}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{comIcones(ICONE_TIPO[d.tipo])} {LABEL_TIPO[d.tipo]}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-semibold text-title">{v?.apelido || '—'}{v?.restrito && <span title="Veículo restrito — só quem acessa o controle vê" className="ml-1 text-[11px] font-semibold text-amber-700"><Icone emoji="🔒" /></span>}</div>
                            <div className="text-[11px] text-subtle font-mono">{v?.placa}</div>
                          </td>
                          <td className="px-3 py-2.5 max-w-[260px]">
                            <div className="truncate" title={d.descricao || ''}>{d.descricao || '—'}</div>
                            <div className="text-[11px] text-subtle flex gap-2 flex-wrap">
                              {d.auto_infracao && <span className="font-mono">AIT {d.auto_infracao}</span>}
                              {d.eh_nic && <span className="text-red-600 font-semibold">Não ident. condutor</span>}
                              {prazoIndicacaoPendente(d) && (() => {
                                const dias = diasAte(d.prazo_indicacao_condutor!);
                                return <span className={`font-semibold ${dias <= 3 ? 'text-red-600' : dias <= 7 ? 'text-amber-600' : 'text-sky-700'}`}><Icone emoji="⏳" /> Indicar até {fmtData(d.prazo_indicacao_condutor)}{dias < 0 ? ' (Vencido)' : ''}</span>;
                              })()}
                              {d.condutor_indicado_em && <span className="text-emerald-600 font-semibold"><Icone emoji="✔" /> Condutor indicado</span>}
                              {d.recurso_status && <span className={`font-semibold ${d.recurso_status === 'DEFERIDO' ? 'text-emerald-600' : d.recurso_status === 'INDEFERIDO' ? 'text-red-600' : 'text-violet-600'}`}><Icone emoji="⚖️" /> Recurso {d.recurso_status}</span>}
                              {d.origem === 'MANUAL' && <span className="text-violet-600 font-semibold">Manual</span>}
                              {d.fonte === 'RENAINF' && <span className="text-orange-600 font-semibold">RENAINF</span>}
                              {d.fonte === 'SENATRAN' && <span className="text-sky-700 font-semibold" title="Veio da Senatran — ainda não aparece no Detran (autuação em prazo de indicação)">SENATRAN</span>}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">{d.tipo === 'MULTA' ? <>{fmtData(d.data_infracao)} <span className="text-subtle">{fmtHora(d.hora_infracao)}</span></> : '—'}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {d.tipo !== 'MULTA' ? <span className="text-subtle">—</span>
                              : d.condutor_nome ? <span className="font-semibold">{d.condutor_nome}</span>
                              : <span className="text-amber-600 font-semibold"><Icone emoji="⚠" /> definir</span>}
                            {d.desconto_lancado_em && <div className="text-[11px] text-emerald-600 font-semibold"><Icone emoji="💸" /> desconto {d.desconto_parcelas}x</div>}
                            {d.condutor_avisado_em && <div className="text-[11px] text-sky-600 font-semibold"><Icone emoji="📲" /> avisado</div>}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">{fmtBRL(d.valor)}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">{fmtData(d.data_vencimento)}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-medium ${s.cls}`}>{s.label}</span>
                            {d.linha_digitavel && !(d.op && d.op.status !== 'REPROVADA') && d.status === 'ABERTO' && <div className="text-[11px] text-emerald-700 font-semibold mt-0.5"><Icone emoji="🧾" /> boleto pronto</div>}
                            {!d.linha_digitavel && d.boleto_solicitado_em && d.status === 'ABERTO' && <div className="text-[11px] text-amber-700 font-semibold mt-0.5"><Icone emoji="⏳" /> boleto solicitado</div>}
                            {d.op && d.op.status !== 'REPROVADA' && <div className="text-[11px] text-indigo-600 font-semibold mt-0.5"><Icone emoji="💳" /> OP #{d.op.numero_op} · {d.op.status}</div>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : aba === 'veiculos' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {veiculosEscopo.map(v => {
              const ab = abertoPorVeiculo.get(v.id);
              const consultando = consultandoIds.has(v.id);
              const alugado = v.propriedade === 'ALUGADO';
              const semDoc = !v.placa || !v.renavam;
              const sit = v.situacao;
              const restricoes = sit ? [
                ['Financeira', sit.restricao_financeira], ['Administrativa', sit.restricao_administrativa],
                ['Judicial', sit.restricao_judiciaria], ['Tributária', sit.restricao_tributaria], ['Furto', sit.bloqueio_furto],
              ].filter(([, valor]) => restricaoRelevante(valor)) as [string, string][] : [];
              return (
                <div key={v.id} className="bg-surface rounded-xl border border-line shadow-sm p-4 flex flex-col gap-2">
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <p className="font-semibold text-title ">{v.apelido}{v.restrito && <span title="Restrito — não aparece para a equipe" className="ml-1.5 text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 align-middle"><Icone emoji="🔒" /> Restrito</span>}</p>
                      <p className="text-xs font-mono text-muted">{v.placa || 'sem placa'} · Renavam {v.renavam || '—'}</p>
                    </div>
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${corSeloEmpresa(v.empresa_id)}`}>{v.empresa_id === null ? <><Icone emoji="🌐" /> Todas</> : empresaNome(v.empresa_id)}</span>
                  </div>
                  <div className="flex gap-1.5 flex-wrap text-[11px] font-medium">
                    <span className={`px-2 py-0.5 rounded-full border ${alugado ? 'bg-indigo-100 text-indigo-700 border-indigo-300' : 'bg-surface-muted text-muted border-line-strong'}`}>{v.propriedade || '—'}</span>
                    {!v.exibir_na_frota && <span className="px-2 py-0.5 rounded-full border bg-surface-alt text-subtle border-line">fora da frota</span>}
                    {sit?.ultimo_licenciamento && (() => {
                      const ano = sit.ultimo_licenciamento.replace(/exerc[ií]cio\s*/i, '').trim();
                      const atrasado = /^\d{4}$/.test(ano) && Number(ano) < Number(hojeIso().slice(0, 4));
                      return (
                        <span title={atrasado ? 'Licenciamento do ano corrente ainda não consta no Detran — confira o calendário pelo final da placa.' : ''}
                          className={`px-2 py-0.5 rounded-full border ${atrasado ? 'bg-amber-50 text-amber-700 border-amber-300' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                          {atrasado ? <><Icone emoji="⚠" /> </> : ''}Licenc. {ano}
                        </span>
                      );
                    })()}
                    {restricoes.map(([tipo, valor]) => (
                      <span key={tipo} title={valor} className="px-2 py-0.5 rounded-full border bg-orange-50 text-orange-700 border-orange-200"><Icone emoji="⚠" /> {tipo}: {valor.length > 22 ? valor.slice(0, 22) + '…' : valor}</span>
                    ))}
                  </div>
                  {alugado && <p className="text-[11px] text-indigo-600">Alugado: fora da consulta automática — lance as multas que a locadora repassar manualmente.</p>}
                  <div className="bg-surface-alt rounded-lg p-3 text-xs">
                    <p className="font-semibold text-title">{ab ? `${ab.qtd} débito(s) · ${fmtBRL(ab.valor)}` : 'Nada em aberto'}</p>
                    {!alugado && (
                      <>
                        <p className="text-[11px] text-muted mt-1">
                          {v.ultima_consulta
                            ? <>Última consulta: {fmtDataHora(v.ultima_consulta.consultado_em)} {v.ultima_consulta.status === 'ERRO' ? <span className="text-red-600 font-semibold">· erro</span> : <span className="text-green-600 font-semibold">· ok</span>}</>
                            : 'Nunca consultado'}
                        </p>
                        {v.ultima_consulta?.status === 'ERRO' && <p className="text-[11px] text-red-500 mt-0.5 line-clamp-2" title={v.ultima_consulta.mensagem || ''}>{v.ultima_consulta.mensagem}</p>}
                      </>
                    )}
                  </div>
                  <div className="flex gap-2 mt-auto">
                    <button onClick={() => { setFiltroVeiculo(v.id); setFiltroStatus('ABERTOS'); setFiltroTipo('TODOS'); setAba('debitos'); }}
                      className={`${botaoCls('secundario', 'sm')} flex-1`}>Ver débitos</button>
                    {alugado ? (
                      <button onClick={() => abrirManual(undefined, v.id)}
                        className={`${botaoCls('primario', 'sm')} flex-1`}>＋ Lançar multa</button>
                    ) : (
                      <button onClick={() => consultarUm(v)} disabled={!provedorOk || semDoc || consultando || !!lote}
                        title={semDoc ? 'Cadastre placa e Renavam no Controle de Frota' : ''}
                        className={`${botaoCls('primario', 'sm')} flex-1`}>
                        {consultando ? 'Consultando...' : <><Icone emoji="🔄" /> Consultar</>}
                      </button>
                    )}
                  </div>
                  {!alugado && (
                    <button onClick={() => buscarPrazos(v)} disabled={!provedorOk || !v.placa || consultando || prazoIds.has(v.id) || !!lote}
                      title="Busca na Senatran (SNE) as infrações em aberto e o prazo para indicar o condutor de cada uma"
                      className={`${botaoCls('secundario', 'sm')} w-full`}>
                      {prazoIds.has(v.id) ? 'Buscando na Senatran...' : <><Icone emoji="⏳" /> Prazos de indicação (Senatran)</>}
                    </button>
                  )}
                </div>
              );
            })}
            {veiculosEscopo.length === 0 && <div className="bg-surface rounded-xl border border-line p-10 text-center text-sm text-subtle col-span-full">Nenhum veículo cadastrado no Controle de Frota.</div>}
          </div>
        ) : aba === 'pedagios' ? (
          <AbaPedagios
            pedagios={filtroEmpresa === 'TODAS' ? pedagios : pedagios.filter(p => String(p.empresa_id) === filtroEmpresa)}
            disponivel={pedagiosDisponivel}
            provedorOk={provedorOk}
            veiculoPorId={veiculoPorId}
            accessToken={accessToken}
            onAlterado={carregar}
          />
        ) : aba === 'relatorios' ? (
          <Relatorios debitos={debitosEscopo} veiculoPorId={veiculoPorId} empresaNome={empresaNome} />
        ) : (
          <>
          <ResumoCustos consultas={consultasEscopo} debitos={debitosEscopo} />
          <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
            <table className={`${tab.tabela} min-w-[860px]`}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={tab.th}>Quando</th><th className={tab.th}>Serviço</th><th className={tab.th}>Veículo</th><th className={tab.th}>Resultado</th>
                  <th className={`${tab.th} text-right`}>Encontrados</th><th className={`${tab.th} text-right`}>Novos</th><th className={`${tab.th} text-right`}>Baixados</th>
                  <th className={`${tab.th} text-right`}>Custo</th><th className={tab.th}>Por</th><th className={tab.th}></th>
                </tr>
              </thead>
              <tbody>
                {consultasEscopo.map(c => {
                  const v = c.veiculo_id ? veiculoPorId.get(c.veiculo_id) : undefined;
                  return (
                    <tr key={c.id} className="border-t border-surface-muted">
                      <td className="px-3 py-2.5 whitespace-nowrap">{fmtDataHora(c.consultado_em)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap"><span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${c.provedor === 'ANTHROPIC' ? 'bg-violet-50 text-violet-700 ring-violet-200' : 'bg-surface-alt text-muted ring-line'}`}>{rotuloServico(c)}</span></td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{v?.apelido || '—'} <span className="font-mono text-subtle font-normal">{v?.placa}</span></td>
                      <td className="px-3 py-2.5 max-w-[280px]">
                        <span className={`font-semibold ${c.status === 'OK' ? 'text-green-600' : 'text-red-600'}`}>{c.status}</span>
                        {c.mensagem && <span className="text-muted"> · <span title={c.mensagem}>{c.mensagem.length > 90 ? c.mensagem.slice(0, 90) + '…' : c.mensagem}</span></span>}
                      </td>
                      <td className="px-3 py-2.5 text-right">{c.encontrados}</td>
                      <td className="px-3 py-2.5 text-right">{c.novos}</td>
                      <td className="px-3 py-2.5 text-right">{c.baixados}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">{c.preco === null ? '—' : c.provedor === 'ANTHROPIC' ? fmtUSD(c.preco) : fmtBRL(c.preco)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted">{c.consultado_por || '—'}</td>
                      <td className="px-3 py-2.5">{c.site_receipt && <a href={c.site_receipt} target="_blank" rel="noreferrer" className="text-accent font-semibold underline whitespace-nowrap">comprovante</a>}</td>
                    </tr>
                  );
                })}
                {consultasEscopo.length === 0 && <tr><td colSpan={10} className="p-10 text-center text-subtle">Nenhuma consulta feita ainda.</td></tr>}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Barra de seleção para OP */}
      {selecionadosLista.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-indigo-200 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] px-4 py-3">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-3">
            <p className="text-sm font-semibold text-title">{selecionadosLista.length} selecionado(s) · {fmtBRL(totalSelecionado)}</p>
            <button onClick={() => setSelecionados(new Set())} className="text-[11px] font-semibold text-muted underline">Limpar</button>
            <span className="flex-1" />
            <button onClick={buscarBoletosSelecionados} disabled={!!boletosLote}
              className={botaoCls('primario', 'sm')}>
              {boletosLote ? `Buscando ${boletosLote.feitos}/${boletosLote.total}...` : <><Icone emoji="🧾" />{` Buscar boletos (${selecionadosLista.filter(d => d.tipo === 'MULTA').length})`}</>}
            </button>
            <button onClick={gerarOpSelecionados}className={botaoCls('primario', 'sm')}>
              <Icone emoji="💳" /> Gerar uma OP com {selecionadosLista.length}
            </button>
          </div>
        </div>
      )}

      {detalhe && (
        <DetalheDebito
          key={detalhe.id}
          debito={detalhe}
          veiculo={veiculoPorId.get(detalhe.veiculo_id) || null}
          empresaNome={empresaNome(detalhe.empresa_id)}
          origem={detalhe.multa_origem_id ? debitoPorId.get(detalhe.multa_origem_id) || null : null}
          nicsDaOrigem={debitos.filter(x => x.multa_origem_id === detalhe.id)}
          accessToken={accessToken}
          onFechar={() => setDetalheId(null)}
          onAbrir={id => setDetalheId(id)}
          onAlterado={carregar}
          onEditarManual={() => { abrirManual(detalhe); setDetalheId(null); }}
          prefeituraOk={prefeituraOk}
          onCriarOp={() => router.push(`/admin/op/nova?multaIds=${detalhe.id}`)}
        />
      )}

      {manual && (
        <Modal titulo={manual.id ? 'Editar lançamento manual' : 'Lançamento manual'} onFechar={() => { setManual(null); setLeitura(null); }}>
          {!manual.id && (
            <div className="mb-4 rounded-lg border border-dashed border-indigo-300 bg-indigo-50/60 p-3">
              <p className="text-[11px] font-medium text-indigo-700 mb-2"><Icone emoji="📷" /> Escanear notificação — a IA preenche os campos</p>
              {leituraOk ? (
                <div className="flex flex-wrap gap-2">
                  <label className={`px-3 py-2 rounded-lg text-[11px] font-semibold bg-indigo-600 text-white cursor-pointer hover:bg-indigo-700 ${lendoNotificacao ? 'opacity-50 pointer-events-none' : ''}`}>
                    <Icone emoji="📸" /> Tirar foto
                    <input type="file" accept="image/*" capture="environment" className="hidden" disabled={lendoNotificacao}
                      onChange={e => { escanearNotificacao(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                  <label className={`px-3 py-2 rounded-lg text-[11px] font-semibold bg-surface border border-indigo-300 text-indigo-700 cursor-pointer hover:bg-indigo-50 ${lendoNotificacao ? 'opacity-50 pointer-events-none' : ''}`}>
                    <Icone emoji="📄" /> Enviar foto ou PDF
                    <input type="file" accept="image/*,application/pdf" className="hidden" disabled={lendoNotificacao}
                      onChange={e => { escanearNotificacao(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                  {lendoNotificacao && <span className="text-xs text-indigo-700 font-semibold self-center animate-pulse">Lendo a notificação... (até ~30s)</span>}
                </div>
              ) : (
                <p className="text-xs text-muted">Leitura automática não configurada no servidor (falta <code className="font-mono">ANTHROPIC_API_KEY</code>).</p>
              )}
              {leitura && (
                <div className="mt-3 space-y-2 text-xs">
                  <p className="text-indigo-800">
                    {leitura.tipo_documento === 'NOTIFICACAO_AUTUACAO' ? 'Notificação de Autuação' : leitura.tipo_documento === 'NOTIFICACAO_PENALIDADE' ? 'Notificação de Penalidade' : 'Documento não reconhecido como notificação'}
                    {' · '}{leitura.veiculoDescricao ? <>veículo <strong>{leitura.veiculoDescricao}</strong></> : <span className="text-red-600 font-semibold">placa {leitura.placa || 'não lida'} não encontrada na frota — escolha o veículo</span>}
                    {' · '}<a href={leitura.arquivoUrl} target="_blank" rel="noreferrer" className="underline font-semibold">ver arquivo</a>
                  </p>
                  {leitura.observacoes && <p className="text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2"><Icone emoji="⚠" /> {leitura.observacoes}</p>}
                  {leitura.boleto && (
                    <p className={leitura.boleto.valido ? 'text-emerald-700' : 'text-amber-700'}>
                      <Icone emoji="🧾" /> Boleto lido{leitura.boleto.valido ? ' — dígitos verificadores conferem.' : ' — os dígitos verificadores NÃO conferem: confira a linha digitável com o papel.'}
                    </p>
                  )}
                  {leitura.duplicado && (
                    <div className="bg-amber-50 border border-amber-300 rounded-lg p-2 text-amber-800 flex flex-wrap items-center gap-2">
                      <span>Este AIT já está cadastrado ({LABEL_TIPO[leitura.duplicado.tipo as TipoDebitoMulta] || leitura.duplicado.tipo}, {fmtBRL(leitura.duplicado.valor)}). Em vez de lançar de novo, anexe a notificação{leitura.prazo ? ' e o prazo de indicação' : ''} a ele.</span>
                      <button onClick={anexarAoExistente} className={botaoCls('alerta', 'sm')}><Icone emoji="📎" /> Anexar à multa existente</button>
                    </div>
                  )}
                  <p className="text-[11px] text-muted">Confira todos os campos abaixo antes de salvar — a leitura pode errar.</p>
                </div>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Campo label="Veículo *" className="sm:col-span-2">
              <select value={manual.veiculoId} onChange={e => setManual({ ...manual, veiculoId: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="">Selecione...</option>
                {veiculos.map(v => <option key={v.id} value={v.id}>{v.apelido} · {v.placa}{v.propriedade === 'ALUGADO' ? ' (alugado)' : ''}</option>)}
              </select>
            </Campo>
            <Campo label="Tipo *">
              <select value={manual.tipo} onChange={e => setManual({ ...manual, tipo: e.target.value as TipoDebitoMulta })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                {(Object.keys(LABEL_TIPO) as TipoDebitoMulta[]).map(t => <option key={t} value={t}>{LABEL_TIPO[t]}</option>)}
              </select>
            </Campo>
            <Campo label="Valor (R$) *">
              <input inputMode="numeric" value={manual.valor} onChange={e => setManual({ ...manual, valor: mascaraMoedaBR(e.target.value) })} className="w-full text-sm text-right tabular-nums h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder="0,00" />
            </Campo>
            {manual.tipo === 'MULTA' && (
              <>
                <Campo label="Nº do auto de infração (AIT)">
                  <input value={manual.autoInfracao} onChange={e => setManual({ ...manual, autoInfracao: e.target.value.toUpperCase() })} className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </Campo>
                <Campo label="Órgão autuador">
                  <input value={manual.orgaoAutuador} onChange={e => setManual({ ...manual, orgaoAutuador: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder="Ex.: DER-SP, CET, PRF" />
                </Campo>
                <Campo label="Data da infração">
                  <input type="date" value={manual.dataInfracao} onChange={e => setManual({ ...manual, dataInfracao: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </Campo>
                <Campo label="Código da infração">
                  <input value={manual.codigoInfracao} onChange={e => setManual({ ...manual, codigoInfracao: e.target.value })} className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder="Ex.: 7455-0" />
                </Campo>
                <Campo label="Prazo p/ indicar condutor">
                  <input type="date" value={manual.prazoIndicacao} onChange={e => setManual({ ...manual, prazoIndicacao: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </Campo>
                <Campo label="Hora da infração">
                  <input type="time" value={manual.horaInfracao} onChange={e => setManual({ ...manual, horaInfracao: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </Campo>
                <Campo label="Local" className="sm:col-span-2">
                  <input value={manual.localInfracao} onChange={e => setManual({ ...manual, localInfracao: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </Campo>
              </>
            )}
            <Campo label="Descrição" className="sm:col-span-2">
              <input value={manual.descricao} onChange={e => setManual({ ...manual, descricao: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder={manual.tipo === 'MULTA' ? 'Ex.: Transitar em velocidade superior à máxima permitida em até 20%' : ''} />
            </Campo>
            <Campo label="Linha digitável / código de barras" className="sm:col-span-2">
              <input inputMode="numeric" value={manual.linhaDigitavel} onChange={e => setManual({ ...manual, linhaDigitavel: e.target.value })}
                className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder="Cole a linha digitável do boleto (opcional)" />
              {manual.linhaDigitavel.trim() && (() => {
                const b = normalizarBoleto(manual.linhaDigitavel);
                return !b ? <p className="text-[11px] text-red-600 font-semibold mt-1">Precisa ter 47 ou 48 dígitos (linha digitável) ou 44 (código de barras).</p>
                  : b.valido ? <p className="text-[11px] text-emerald-700 font-semibold mt-1"><Icone emoji="✔" /> Dígitos verificadores conferem.</p>
                  : <p className="text-[11px] text-amber-700 font-semibold mt-1"><Icone emoji="⚠" /> Dígitos verificadores não conferem — confira com o boleto antes de pagar.</p>;
              })()}
            </Campo>
            <Campo label="Vencimento">
              <input type="date" value={manual.dataVencimento} onChange={e => setManual({ ...manual, dataVencimento: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </Campo>
            <Campo label="Observação" className="sm:col-span-2">
              <textarea value={manual.observacao} onChange={e => setManual({ ...manual, observacao: e.target.value })} rows={2} className="w-full text-sm py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </Campo>
          </div>
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={() => setManual(null)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
            <button onClick={salvarManual} disabled={salvandoManual} className={botaoCls('primario', 'sm')}>
              {salvandoManual ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const fmtUSD = (v: number | null | undefined) => `US$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const ROTULO_SERVICO: Record<string, string> = {
  'detran/sp/debitos': 'Detran-SP', 'senatran/infracoes': 'Senatran lista', 'senatran/download-infracao': 'Senatran detalhe',
  'der/sp/penalidades': 'DER boleto', 'pref/sp/sao-paulo/multas-guias': 'Prefeitura boleto',
  'senatran/pedagio/listagem': 'Pedágios Free Flow',
};
const rotuloServico = (c: ConsultaMulta) => c.provedor === 'ANTHROPIC' ? 'Leitura IA' : (ROTULO_SERVICO[c.servico || ''] || c.servico || 'Detran-SP');

// ============================================================================
// Aba Pedágios: passagens Free Flow em aberto (SENATRAN). Pagamento é no
// site/app da concessionária; aqui só controla prazo e "Paguei".
// ============================================================================
function AbaPedagios({ pedagios, disponivel, provedorOk, veiculoPorId, accessToken, onAlterado }: {
  pedagios: PedagioFreeFlow[]; disponivel: boolean; provedorOk: boolean; veiculoPorId: Map<string, VeiculoMultas>;
  accessToken: string; onAlterado: () => Promise<void>;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [consultando, setConsultando] = useState(false);
  const [filtro, setFiltro] = useState<'ABERTO' | 'PAGO' | 'TODOS'>('ABERTO');
  const [salvandoId, setSalvandoId] = useState<string | null>(null);
  const trava = useRef(false);

  if (!disponivel) {
    return <div className="bg-amber-50 border border-amber-300 text-amber-800 rounded-xl p-6 text-sm"><Icone emoji="⚠️" /> Controle de pedágios ainda não instalado no banco — falta rodar <code className="font-mono">.sql/Pendentes/operacional_pedagios_free_flow.sql</code>.</div>;
  }

  const abertos = pedagios.filter(p => p.status === 'ABERTO');
  const vencendo = abertos.filter(p => p.data_limite_pagamento && diasAte(p.data_limite_pagamento) >= 0 && diasAte(p.data_limite_pagamento) <= 3);
  const vencidos = abertos.filter(p => p.data_limite_pagamento && diasAte(p.data_limite_pagamento) < 0);
  const lista = pedagios.filter(p => filtro === 'TODOS' || p.status === filtro);
  const soma = (l: PedagioFreeFlow[]) => l.reduce((s2, p) => s2 + (p.valor || 0), 0);

  const consultar = async () => {
    if (trava.current) return;
    trava.current = true;
    try {
      const ok = await confirm({
        title: 'Consultar pedágios Free Flow',
        message: 'Buscar na SENATRAN as passagens de pedágio eletrônico em aberto de toda a frota (últimos 45 dias)? Custa ~R$ 0,32 por página de resultado. A consulta automática já roda segunda e quinta.',
        confirmLabel: 'Consultar',
      });
      if (!ok) return;
      setConsultando(true);
      const res = await consultarPedagiosAction(accessToken);
      setConsultando(false);
      if (!res.ok) { toast(res.erro || 'Falha na consulta.', 'error'); return; }
      const i = res.info;
      toast(`${i.encontrados} passagem(ns) em aberto · ${i.novos} nova(s) · ${i.baixados} paga(s) · custo ~${formatarMoeda(Number(i.preco || 0))}`, 'success');
      if (i.aviso) toast(i.aviso, 'info');
      await onAlterado();
    } finally {
      trava.current = false;
      setConsultando(false);
    }
  };

  const marcar = async (p: PedagioFreeFlow, desfazer: boolean) => {
    if (!desfazer && !(await confirm({ message: `Confirmar que o pedágio de ${p.placa} (${p.valor != null ? fmtBRL(p.valor) : 'valor em processamento'}) já foi pago na concessionária?`, confirmLabel: 'Paguei' }))) return;
    setSalvandoId(p.id);
    const res = await marcarPedagioPagoAction({ id: p.id, desfazer }, accessToken);
    setSalvandoId(null);
    if (!res.ok) { toast(res.erro || 'Falha.', 'error'); return; }
    toast(desfazer ? 'Pedágio reaberto.' : 'Pedágio marcado como pago.', 'success');
    await onAlterado();
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi titulo="Em aberto" valor={fmtBRL(soma(abertos))} sub={`${abertos.length} passagem(ns)`} />
        <Kpi titulo="Pagar em até 3 dias" valor={String(vencendo.length)} sub={fmtBRL(soma(vencendo))} destaque={vencendo.length > 0} />
        <Kpi titulo="Prazo vencido" valor={String(vencidos.length)} sub="risco de multa de evasão" destaque={vencidos.length > 0} />
        <Kpi titulo="Pagos" valor={String(pedagios.filter(p => p.status === 'PAGO').length)} sub="nos registros" />
      </div>

      <div className="bg-surface rounded-xl border border-line shadow-sm p-3 flex flex-wrap items-center gap-2">
        {(['ABERTO', 'PAGO', 'TODOS'] as const).map(k => (
          <button key={k} onClick={() => setFiltro(k)} className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border ${filtro === k ? 'bg-navy text-white border-navy' : 'bg-surface text-title border-line'}`}>
            {k === 'ABERTO' ? 'Em aberto' : k === 'PAGO' ? 'Pagos' : 'Todos'}
          </button>
        ))}
        <span className="flex-1" />
        <p className="text-[11px] text-muted">Pague no site/app da concessionária (ou pela CNH do Brasil) e marque “Paguei”.</p>
        <button onClick={consultar} disabled={!provedorOk || consultando}
          className={botaoCls('primario', 'sm')}>
          {consultando ? 'Consultando...' : <><Icone emoji="🔄" /> Consultar pedágios (Senatran)</>}
        </button>
      </div>

      {lista.length === 0 ? (
        <div className="bg-surface rounded-xl border border-line p-10 text-center text-sm text-subtle">
          {filtro === 'ABERTO' ? <><Icone emoji="✅" /> Nenhum pedágio Free Flow em aberto.</> : 'Nenhum registro.'}
        </div>
      ) : (
        <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
          <table className={`${tab.tabela} min-w-[860px]`}>
            <thead>
              <tr className={tab.cabecalho}>
                <th className={tab.th}>Veículo</th><th className={tab.th}>Passagem</th><th className={tab.th}>Pórtico / concessionária</th>
                <th className={`${tab.th} text-right`}>Valor</th><th className={tab.th}>Pagar até</th><th className={tab.th}>Situação</th><th className={tab.th}></th>
              </tr>
            </thead>
            <tbody>
              {lista.map(p => {
                const v = p.veiculo_id ? veiculoPorId.get(p.veiculo_id) : undefined;
                const dias = p.data_limite_pagamento ? diasAte(p.data_limite_pagamento) : null;
                const corPrazo = p.status !== 'ABERTO' || dias === null ? 'text-muted' : dias < 0 ? 'text-red-600 font-semibold' : dias <= 3 ? 'text-orange-600 font-semibold' : 'text-title';
                return (
                  <tr key={p.id} className="border-t border-surface-muted">
                    <td className="px-3 py-2.5 whitespace-nowrap"><div className="font-semibold text-title">{v?.apelido || '—'}</div><div className="text-[11px] font-mono text-subtle">{p.placa}</div></td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{fmtDataHora(p.datahora)}</td>
                    <td className="px-3 py-2.5 max-w-[260px]"><div className="truncate" title={p.portico || ''}>{p.portico || '—'}</div><div className="text-[11px] text-subtle truncate">{p.concessionaria || ''}</div></td>
                    <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">{p.valor != null ? fmtBRL(p.valor) : <span className="text-subtle font-medium">em processamento</span>}</td>
                    <td className={`p-3 whitespace-nowrap ${corPrazo}`}>
                      {p.data_limite_pagamento ? fmtData(p.data_limite_pagamento) : '—'}
                      {p.status === 'ABERTO' && dias !== null && <div className="text-[11px]">{dias < 0 ? `vencido há ${-dias} dia(s)` : dias === 0 ? 'vence hoje' : `em ${dias} dia(s)`}</div>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {p.status === 'PAGO'
                        ? <><span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-green-50 text-green-700 ring-green-200">Pago</span><div className="text-[11px] text-subtle mt-0.5">{p.pago_por}</div></>
                        : <span className="text-[11px] font-semibold text-muted">{p.situacao_origem || 'Pendente'}</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-right">
                      {p.status === 'ABERTO'
                        ? <button onClick={() => marcar(p, false)} disabled={salvandoId === p.id} className={botaoCls('sucesso', 'sm')}><Icone emoji="✔" /> Paguei</button>
                        : !p.baixa_automatica && <button onClick={() => marcar(p, true)} disabled={salvandoId === p.id} className="text-[11px] font-semibold text-muted underline">Reabrir</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-subtle">Passagens Free Flow consultadas na SENATRAN (segunda e quinta automaticamente). Quando a passagem some da lista de pendentes, o sistema marca como paga.</p>
    </div>
  );
}

// ============================================================================
// Resumo de custos do mês (aba Consultas): o que se gastou consultando e
// o que se gastou com as multas em si.
// ============================================================================
function ResumoCustos({ consultas, debitos }: { consultas: ConsultaMulta[]; debitos: DebitoMulta[] }) {
  const [mes, setMes] = useState(mesAtualIso());
  const doMes = consultas.filter(c => c.consultado_em.slice(0, 7) === mes);
  const infosimples = doMes.filter(c => c.provedor !== 'ANTHROPIC');
  const ia = doMes.filter(c => c.provedor === 'ANTHROPIC');
  const somaInfo = infosimples.reduce((s, c) => s + (Number(c.preco) || 0), 0);
  const somaIa = ia.reduce((s, c) => s + (Number(c.preco) || 0), 0);
  const porServico = new Map<string, { qtd: number; valor: number }>();
  infosimples.forEach(c => { const k = rotuloServico(c); const a = porServico.get(k) || { qtd: 0, valor: 0 }; a.qtd++; a.valor += Number(c.preco) || 0; porServico.set(k, a); });

  const pagasMes = debitos.filter(d => d.status === 'PAGO' && (d.pago_em || '').slice(0, 7) === mes);
  const nicsMes = debitos.filter(d => d.eh_nic && d.status !== 'CANCELADO' && (d.primeira_consulta_em || d.created_at).slice(0, 7) === mes);
  const novasMes = debitos.filter(d => d.tipo === 'MULTA' && (d.primeira_consulta_em || d.created_at).slice(0, 7) === mes);

  return (
    <div className="bg-surface rounded-xl border border-line shadow-sm p-4 mb-3">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <p className="text-[12px] font-medium text-muted"><Icone emoji="💰" /> Custos do mês</p>
        <input type="month" value={mes} onChange={e => setMes(e.target.value || mesAtualIso())} className="p-1.5 border border-line rounded-lg text-xs" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi titulo="Consultas Infosimples" valor={fmtBRL(somaInfo)} sub={`${infosimples.length} chamada(s)`} />
        <Kpi titulo="Leituras por IA" valor={fmtUSD(somaIa)} sub={`${ia.length} leitura(s)`} />
        <Kpi titulo="Multas pagas no mês" valor={fmtBRL(pagasMes.reduce((s, d) => s + d.valor, 0))} sub={`${pagasMes.length} débito(s)`} />
        <Kpi titulo="Por não indicar condutor" valor={fmtBRL(nicsMes.reduce((s, d) => s + d.valor, 0))} sub={`${nicsMes.length} NIC nova(s) · ${novasMes.length} multa(s) nova(s) no mês`} destaque={nicsMes.length > 0} />
      </div>
      {porServico.size > 0 && (
        <p className="text-[11px] text-muted mt-2">
          {Array.from(porServico.entries()).map(([k, v]) => `${k}: ${v.qtd}× = ${fmtBRL(v.valor)}`).join(' · ')}
        </p>
      )}
      <p className="text-[11px] text-subtle mt-1">Considera as últimas 200 consultas carregadas. Leituras por IA em dólar (cobradas pela Anthropic).</p>
    </div>
  );
}

// ============================================================================
// Relatórios: ranking por condutor / veículo / órgão + exportação Excel
// ============================================================================
function Relatorios({ debitos, veiculoPorId, empresaNome }: {
  debitos: DebitoMulta[]; veiculoPorId: Map<string, VeiculoMultas>; empresaNome: (id: number | null) => string;
}) {
  const [periodo, setPeriodo] = useState<'12M' | 'ANO' | 'TUDO'>('12M');

  const base = useMemo(() => {
    const hoje = hojeIso();
    const corte = periodo === '12M' ? `${Number(hoje.slice(0, 4)) - 1}${hoje.slice(4)}` : periodo === 'ANO' ? `${hoje.slice(0, 4)}-01-01` : '0000';
    // Cancelado (recurso deferido etc.) não conta como custo.
    return debitos.filter(d => d.status !== 'CANCELADO' && (d.data_infracao || d.data_vencimento || d.created_at.slice(0, 10)) >= corte);
  }, [debitos, periodo]);

  const multas = base.filter(d => d.tipo === 'MULTA');

  const agrupar = (lista: DebitoMulta[], chave: (d: DebitoMulta) => string) => {
    const m = new Map<string, { qtd: number; valor: number; nic: number; aberto: number }>();
    lista.forEach(d => {
      const k = chave(d);
      const a = m.get(k) || { qtd: 0, valor: 0, nic: 0, aberto: 0 };
      a.qtd++; a.valor += d.valor; if (d.eh_nic) a.nic++; if (d.status === 'ABERTO') a.aberto += d.valor;
      m.set(k, a);
    });
    return Array.from(m.entries()).map(([nome, v]) => ({ nome, ...v })).sort((a, b) => b.valor - a.valor);
  };

  const porCondutor = agrupar(multas, d => d.condutor_nome || '— sem condutor definido —');
  const porVeiculo = agrupar(base, d => { const v = veiculoPorId.get(d.veiculo_id); return v ? `${v.apelido} (${v.placa})` : '—'; });
  const porOrgao = agrupar(multas, d => d.orgao_autuador || '—');
  const nics = multas.filter(d => d.eh_nic);

  const exportar = () => {
    const linhas = base.map(d => {
      const v = veiculoPorId.get(d.veiculo_id);
      return {
        Empresa: empresaNome(d.empresa_id), Veículo: v?.apelido || '', Placa: v?.placa || '', Propriedade: v?.propriedade || '',
        Tipo: LABEL_TIPO[d.tipo], 'Não ident. condutor': d.eh_nic ? 'SIM' : '', AIT: d.auto_infracao || '', Descrição: d.descricao || '',
        'Órgão autuador': d.orgao_autuador || '', 'Data infração': fmtData(d.data_infracao).replace('—', ''), Hora: fmtHora(d.hora_infracao),
        Local: [d.local_infracao, d.municipio].filter(Boolean).join(' — '), Valor: d.valor, Vencimento: fmtData(d.data_vencimento).replace('—', ''),
        Situação: SELO_SITUACAO[situacao(d)].label, Condutor: d.condutor_nome || '',
        'Desconto em folha': d.desconto_lancado_em ? `${d.desconto_parcelas}x ${fmtBRL(d.desconto_valor_parcela)} a partir de ${d.desconto_mes_inicio}` : '',
        OP: d.op && d.op.status !== 'REPROVADA' ? `#${d.op.numero_op} (${d.op.status})` : '', Origem: d.origem === 'MANUAL' ? 'Manual' : 'Consulta Detran',
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), 'Débitos');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(porCondutor.map(r => ({ Condutor: r.nome, Multas: r.qtd, 'Valor total': r.valor, 'Não ident. condutor': r.nic, 'Em aberto': r.aberto }))), 'Por condutor');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(porVeiculo.map(r => ({ Veículo: r.nome, Débitos: r.qtd, 'Valor total': r.valor, 'Não ident. condutor': r.nic, 'Em aberto': r.aberto }))), 'Por veículo');
    XLSX.writeFile(wb, `multas-e-debitos-${hojeIso()}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="bg-surface rounded-xl border border-line shadow-sm p-3 flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-medium text-muted">Período (data da infração)</span>
        {([['12M', 'Últimos 12 meses'], ['ANO', 'Este ano'], ['TUDO', 'Tudo']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setPeriodo(k)} className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border ${periodo === k ? 'bg-navy text-white border-navy' : 'bg-surface text-title border-line'}`}>{comIcones(l)}</button>
        ))}
        <span className="flex-1" />
        <button onClick={exportar} disabled={base.length === 0} className={botaoCls('sucesso', 'sm')}><Icone emoji="📥" /> Exportar Excel</button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi titulo="Multas no período" valor={String(multas.length)} sub={fmtBRL(multas.reduce((s, d) => s + d.valor, 0))} />
        <Kpi titulo="Não identificação do condutor" valor={String(nics.length)} sub={fmtBRL(nics.reduce((s, d) => s + d.valor, 0))} destaque={nics.length > 0} />
        <Kpi titulo="Com desconto em folha" valor={String(multas.filter(d => d.desconto_lancado_em).length)} sub={fmtBRL(multas.filter(d => d.desconto_lancado_em).reduce((s, d) => s + d.valor, 0))} />
        <Kpi titulo="Sem condutor definido" valor={String(multas.filter(d => !d.condutor_nome).length)} sub={fmtBRL(multas.filter(d => !d.condutor_nome).reduce((s, d) => s + d.valor, 0))} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TabelaRanking titulo="👤 Multas por condutor" colNome="Condutor" linhas={porCondutor} colQtd="Multas" />
        <TabelaRanking titulo="🚚 Débitos por veículo" colNome="Veículo" linhas={porVeiculo} colQtd="Débitos" />
        <TabelaRanking titulo="🏛️ Multas por órgão autuador" colNome="Órgão" linhas={porOrgao} colQtd="Multas" />
      </div>
    </div>
  );
}

function TabelaRanking({ titulo, colNome, colQtd, linhas }: { titulo: string; colNome: string; colQtd: string; linhas: { nome: string; qtd: number; valor: number; nic: number; aberto: number }[] }) {
  const max = Math.max(1, ...linhas.map(l => l.valor));
  return (
    <div className="bg-surface rounded-xl border border-line shadow-sm overflow-hidden">
      <p className="px-4 pt-4 pb-2 text-[12px] font-medium text-muted">{comIcones(titulo)}</p>
      {linhas.length === 0 ? <p className="px-4 pb-4 text-xs text-subtle">Nada no período.</p> : (
        <div className="overflow-x-auto">
          <table className={`${tab.tabela} min-w-[420px]`}>
            <thead>
              <tr className={tab.cabecalho}>
                <th className={tab.th}>{colNome}</th><th className={`${tab.th} text-right`}>{colQtd}</th><th className={`${tab.th} text-right`}>NIC</th>
                <th className={`${tab.th} text-right`}>Em aberto</th><th className={`${tab.th} text-right`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map(l => (
                <tr key={l.nome} className="border-t border-surface-muted">
                  <td className="px-4 py-2">
                    <div className="font-semibold text-title">{l.nome}</div>
                    <div className="h-1.5 mt-1 rounded-full bg-surface-muted"><div className="h-1.5 rounded-full bg-rose-400" style={{ width: `${(l.valor / max) * 100}%` }} /></div>
                  </td>
                  <td className="px-2 py-2 text-right">{l.qtd}</td>
                  <td className={`px-2 py-2 text-right ${l.nic ? 'text-red-600 font-semibold' : 'text-subtle'}`}>{l.nic || '—'}</td>
                  <td className="px-2 py-2 text-right whitespace-nowrap">{l.aberto ? fmtBRL(l.aberto) : '—'}</td>
                  <td className="px-4 py-2 text-right font-semibold whitespace-nowrap">{fmtBRL(l.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Detalhe do débito: dados, NIC, condutor, desconto em folha, aviso, OP, status
// ============================================================================
function DetalheDebito({ debito: d, veiculo, empresaNome, origem, nicsDaOrigem, accessToken, prefeituraOk, onFechar, onAbrir, onAlterado, onEditarManual, onCriarOp }: {
  debito: DebitoMulta; veiculo: VeiculoMultas | null; empresaNome: string; origem: DebitoMulta | null; nicsDaOrigem: DebitoMulta[]; accessToken: string; prefeituraOk: boolean;
  onFechar: () => void; onAbrir: (id: string) => void; onAlterado: () => Promise<void>; onEditarManual: () => void; onCriarOp: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [salvando, setSalvando] = useState<string | null>(null);

  const [candidatos, setCandidatos] = useState<Candidato[] | null>(null);
  const [motoristas, setMotoristas] = useState<Motorista[]>([]);
  const [origemInfo, setOrigemInfo] = useState<OrigemNic | null>(null);
  const [escolhaManual, setEscolhaManual] = useState('');

  const [parcelas, setParcelas] = useState(1);
  const [mesInicio, setMesInicio] = useState(mesAtualIso());
  const [valorDesconto, setValorDesconto] = useState(numeroParaMoedaBR(d.valor));
  const [observacao, setObservacao] = useState(d.observacao || '');

  const s = SELO_SITUACAO[situacao(d)];
  const ehMulta = d.tipo === 'MULTA';

  useEffect(() => {
    if (!ehMulta) return;
    sugerirCondutorAction({ debitoId: d.id }, accessToken).then(res => {
      if (!res.ok) { toast(res.erro || 'Falha ao buscar o checklist.', 'error'); setCandidatos([]); return; }
      setCandidatos(res.info.candidatos);
      setMotoristas(res.info.motoristas);
      setOrigemInfo(res.info.origem || null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.id]);

  const executar = async (chave: string, fn: () => Promise<{ ok: boolean; erro?: string; info?: { avisoEnviado?: boolean; avisoErro?: string | null } }>, msgOk: string) => {
    setSalvando(chave);
    const res = await fn();
    setSalvando(null);
    if (!res.ok) { toast(res.erro || 'Falha.', 'error'); return false; }
    toast(msgOk, 'success');
    if (res.info && 'avisoEnviado' in res.info) {
      if (res.info.avisoEnviado) toast('Condutor avisado por WhatsApp.', 'info');
      else if (res.info.avisoErro) toast(`WhatsApp ao condutor não enviado: ${res.info.avisoErro}`, 'info');
    }
    await onAlterado();
    return true;
  };

  const definirCondutor = (nome: string | null, checklistId: string | null) =>
    executar('condutor', () => definirCondutorAction({ debitoId: d.id, condutorNome: nome, checklistId }, accessToken), nome ? `Condutor definido: ${nome}` : 'Condutor removido.');

  const valorDescontoNum = Number(valorDesconto.replace(/\./g, '').replace(',', '.')) || 0;
  const valorParcela = parcelas > 0 ? Math.round((valorDescontoNum / parcelas) * 100) / 100 : 0;

  const lancarDesconto = async () => {
    const ok = await confirm({
      title: 'Lançar desconto em folha',
      message: `Lançar ${parcelas}x de ${fmtBRL(valorParcela)} no holerite de ${d.condutor_nome}, a partir de ${mesInicio.split('-').reverse().join('/')}? O desconto aparece em RH › Holerite › Bônus e Descontos, e o condutor é avisado por WhatsApp.${d.eh_nic ? '\n\nAtenção: esta é a multa por NÃO IDENTIFICAÇÃO do condutor — avalie se a falha de indicação foi dele.' : ''}`,
      confirmLabel: 'Lançar desconto',
    });
    if (!ok) return;
    await executar('desconto', () => lancarDescontoFolhaAction({ debitoId: d.id, parcelas, mesInicio, valorTotal: valorDescontoNum }, accessToken), 'Desconto lançado no Holerite.');
  };

  // Indicação do condutor: copia os dados que o app SNE pede, ou gera o FICI em PDF.
  const prepararIndicacao = async (modo: 'SNE' | 'FICI') => {
    setSalvando(`indicacao-${modo}`);
    try {
      const res = await dadosIndicacaoCondutorAction({ debitoId: d.id }, accessToken);
      if (!res.ok) { toast(res.erro || 'Falha ao carregar os dados.', 'error'); return; }
      const x = res.info;
      if (x.faltando.length) toast(`Cadastro de ${x.condutor.nome} sem: ${x.faltando.join(', ')}. Complete em RH › Funcionários (os campos ficam em branco).`, 'info');
      if (x.cnhVencida) toast(`Atenção: a CNH de ${x.condutor.nome} está vencida no cadastro.`, 'error');
      if (modo === 'SNE') {
        const cpf = (x.condutor.cpf || '').replace(/\D/g, '');
        const linhas = [
          `AIT: ${x.multa.auto_infracao || ''}`,
          `Placa: ${x.veiculo?.placa || ''}`,
          `Órgão: ${x.multa.orgao_autuador || ''}`,
          `Infração: ${fmtData(x.multa.data_infracao)} ${fmtHora(x.multa.hora_infracao)}`.trim(),
          `Condutor: ${x.condutor.nome}`,
          `CPF: ${cpf ? `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}` : '(sem CPF no cadastro)'}`,
          `CNH: ${x.condutor.cnh_numero || '(sem CNH no cadastro)'}${x.condutor.cnh_categoria ? ` · categoria ${x.condutor.cnh_categoria}` : ''}${x.condutor.cnh_validade ? ` · validade ${fmtData(x.condutor.cnh_validade)}` : ''}`,
          x.multa.prazo_indicacao ? `Indicar até: ${fmtData(x.multa.prazo_indicacao)}` : null,
        ].filter(Boolean).join('\n');
        try { await navigator.clipboard.writeText(linhas); toast('Dados copiados — cole no app SNE (Indicar condutor).', 'success'); }
        catch { toast(linhas, 'info'); }
      } else {
        const { gerarFiciPdf } = await import('./gerarFici');
        const blob = await gerarFiciPdf(x);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `FICI-${x.multa.auto_infracao || 'multa'}-${x.veiculo?.placa || ''}.pdf`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        toast('Formulário gerado — colha a assinatura do condutor e anexe cópia da CNH.', 'success');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSalvando(null);
    }
  };

  const avisarCondutor = async () => {
    if (!(await confirm({ message: `Enviar WhatsApp para ${d.condutor_nome} avisando desta multa?`, confirmLabel: 'Enviar' }))) return;
    await executar('aviso', () => avisarCondutorAction({ debitoId: d.id }, accessToken), 'Condutor avisado por WhatsApp.');
  };

  const marcarIndicacao = async (desfazer: boolean) => {
    if (!desfazer && !(await confirm({ message: `Confirmar que ${d.condutor_nome} já foi indicado como condutor no órgão autuador (${d.orgao_autuador || 'órgão'})? O alerta de prazo deixa de aparecer.`, confirmLabel: 'Indicação feita' }))) return;
    await executar('indicacao', () => marcarIndicacaoCondutorAction({ debitoId: d.id, desfazer }, accessToken), desfazer ? 'Indicação desmarcada.' : 'Indicação do condutor registrada.');
  };

  const mudarStatus = async (status: StatusDebito) => {
    const textos: Record<StatusDebito, string> = {
      PAGO: 'Marcar este débito como pago?',
      CANCELADO: 'Cancelar este débito (ex.: recurso deferido, multa indevida)? Ele sai da lista de abertos.',
      ABERTO: 'Reabrir este débito?',
    };
    if (!(await confirm({ message: textos[status], danger: status === 'CANCELADO' }))) return;
    await executar('status', () => atualizarStatusDebitoAction({ debitoId: d.id, status, observacao }, accessToken), 'Status atualizado.');
  };

  const excluir = async () => {
    if (!(await confirm({ message: 'Excluir este lançamento manual? Não tem como desfazer.', danger: true, confirmLabel: 'Excluir' }))) return;
    if (await executar('excluir', () => excluirDebitoManualAction({ debitoId: d.id }, accessToken), 'Lançamento excluído.')) onFechar();
  };

  const [linhaEditada, setLinhaEditada] = useState(d.linha_digitavel || '');
  const [recursoStatus, setRecursoStatus] = useState<'' | 'PROTOCOLADO' | 'DEFERIDO' | 'INDEFERIDO'>(d.recurso_status || '');
  const [recursoProtocolo, setRecursoProtocolo] = useState(d.recurso_protocolo || '');
  const [prazoDefesa, setPrazoDefesa] = useState(d.prazo_defesa || '');
  const recursoMudou = recursoStatus !== (d.recurso_status || '') || recursoProtocolo !== (d.recurso_protocolo || '') || prazoDefesa !== (d.prazo_defesa || '');

  const salvarRecurso = async () => {
    if (recursoStatus === 'DEFERIDO' && d.status === 'ABERTO'
      && !(await confirm({ message: 'Recurso deferido anula a multa: o débito será CANCELADO. Confirmar?', confirmLabel: 'Confirmar' }))) return;
    setSalvando('recurso');
    const res = await salvarRecursoAction({ debitoId: d.id, status: recursoStatus || null, protocolo: recursoProtocolo || null, prazoDefesa: prazoDefesa || null }, accessToken);
    setSalvando(null);
    if (!res.ok) { toast(res.erro || 'Falha ao salvar o recurso.', 'error'); return; }
    toast(res.info?.cancelado ? 'Recurso deferido — débito cancelado.' : res.info?.reaberto ? 'Recurso atualizado — débito reaberto.' : 'Recurso salvo.', 'success');
    await onAlterado();
  };
  const [buscandoBoleto, setBuscandoBoleto] = useState(false);
  const ehPrefeituraSP = /MUNICIPAL|PREFEITURA|\bCET\b|\bDSV\b/i.test(d.orgao_autuador || '') && /S[AÃ]O PAULO/i.test(d.municipio || '');
  const ehDerSP = /\bD\.?\s?E\.?\s?R\b\.?/i.test(d.orgao_autuador || '');
  const boletoAtual = d.linha_digitavel ? normalizarBoleto(d.linha_digitavel) : null;

  const copiarLinha = async () => {
    try { await navigator.clipboard.writeText(d.linha_digitavel || ''); toast('Linha digitável copiada.', 'success'); }
    catch { toast('Não foi possível copiar — selecione e copie manualmente.', 'error'); }
  };

  const buscarBoleto = async () => {
    const reserva = ehPrefeituraSP ? ' (se não houver, tenta a Prefeitura de São Paulo)' : ehDerSP ? ' (se não houver, tenta o DER-SP)' : '';
    if (!(await confirm({ message: `Buscar o boleto na SENATRAN, primeiro com 40% de desconto do SNE${reserva}? Cada consulta é cobrada pela Infosimples (~R$ 0,38; até 2 se o desconto não estiver disponível) e pode levar até 1 minuto.`, confirmLabel: 'Buscar' }))) return;
    setBuscandoBoleto(true);
    const res = await buscarBoletoAction({ debitoId: d.id }, accessToken);
    setBuscandoBoleto(false);
    if (!res.ok) { toast(res.erro || 'Falha ao buscar o boleto.', 'error'); return; }
    const i = res.info;
    if (i.fonte === 'SENATRAN' && i.solicitado) {
      toast(`Boleto solicitado à SENATRAN${i.comDesconto ? ' (com 40% de desconto)' : ' (sem desconto — o órgão não ofereceu os 40%)'}. O órgão tem até 72h para liberar; o sistema busca de novo sozinho todo dia às 9h.`, 'info');
    } else if (i.fonte === 'SENATRAN') {
      const valor = i.valorAPagar ?? i.valor;
      toast(`Boleto da SENATRAN guardado${valor != null ? ` — ${fmtBRL(valor)}` : ''}${i.vencimento ? `, vence ${fmtData(i.vencimento)}` : ''}${i.comDesconto ? ' (com 40% de desconto do SNE)' : ' (sem desconto)'}.`, 'success');
    } else if (i.atualizados) toast(`${i.atualizados} boleto(s) encontrado(s) e guardado(s).`, 'success');
    else if (!i.viaSne?.length) toast('Nenhum boleto disponível no órgão para esta multa.', 'info');
    // Aviso do SNE vem primeiro na lista (empresa aderida: paga pelo app, com 40% de desconto).
    (i.avisos || []).slice(0, 2).forEach((a: string) => toast(a, 'info'));
    await onAlterado();
  };

  const opAtiva = d.op && d.op.status !== 'REPROVADA' ? d.op : null;

  return (
    <Modal titulo={`${ICONE_TIPO[d.tipo]} ${LABEL_TIPO[d.tipo]}${d.auto_infracao ? ` · AIT ${d.auto_infracao}` : ''}`} onFechar={onFechar} largo>
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${s.cls}`}>{s.label}</span>
        {d.baixa_automatica && <span className="text-[11px] text-green-700 font-semibold">baixado automaticamente (sumiu da consulta do Detran)</span>}
        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${corSeloEmpresa(d.empresa_id)}`}>{d.empresa_id === null ? <><Icone emoji="🌐" /> Todas as empresas</> : empresaNome}</span>
        {d.origem === 'MANUAL' && <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-violet-50 text-violet-700 ring-violet-200">Manual</span>}
        {d.fonte === 'RENAINF' && <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-orange-50 text-orange-700 ring-orange-200">RENAINF (outro estado)</span>}
        <span className="flex-1" />
        <span className="text-2xl font-semibold text-title">{fmtBRL(d.valor)}</span>
      </div>

      {/* NIC: ligação com a infração original */}
      {d.eh_nic && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-xs">
          <p className="font-medium text-red-700 text-[11px] mb-1"><Icone emoji="⚠" /> Multa por não identificação do condutor</p>
          <p className="text-red-800">Cobrada da empresa porque o condutor da infração original não foi indicado no prazo.</p>
          {origem ? (
            <button onClick={() => onAbrir(origem.id)} className="mt-2 text-left underline font-semibold text-red-800">
              Infração original: AIT {origem.auto_infracao || 'S/N'} · {fmtData(origem.data_infracao)} {fmtHora(origem.hora_infracao)} · {fmtBRL(origem.valor)}{origem.condutor_nome ? ` · condutor ${origem.condutor_nome}` : ''} →
            </button>
          ) : (
            <p className="mt-2 text-red-700">Infração original não encontrada no sistema — provavelmente já foi paga e saiu do Detran antes da primeira consulta.</p>
          )}
        </div>
      )}
      {nicsDaOrigem.length > 0 && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          <Icone emoji="⚠" /> Esta infração gerou {nicsDaOrigem.length} multa(s) por não identificação do condutor ({fmtBRL(nicsDaOrigem.reduce((s2, n) => s2 + n.valor, 0))}):{' '}
          {nicsDaOrigem.map(n => <button key={n.id} onClick={() => onAbrir(n.id)} className="underline font-semibold mr-2">AIT {n.auto_infracao || 'S/N'}</button>)}
        </div>
      )}

      {/* Prazo de indicação do condutor + notificação escaneada */}
      {ehMulta && (d.prazo_indicacao_condutor || d.notificacao_url) && (() => {
        const pendente = prazoIndicacaoPendente(d);
        const dias = d.prazo_indicacao_condutor ? diasAte(d.prazo_indicacao_condutor) : null;
        const cor = d.condutor_indicado_em ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : pendente && dias !== null && dias <= 3 ? 'border-red-300 bg-red-50 text-red-800'
          : pendente && dias !== null && dias <= 7 ? 'border-amber-300 bg-amber-50 text-amber-800'
          : 'border-sky-200 bg-sky-50 text-sky-800';
        return (
          <div className={`mb-4 rounded-lg border p-3 text-xs flex flex-wrap items-center gap-2 ${cor}`}>
            {d.prazo_indicacao_condutor && (
              <span>
                <Icone emoji="⏳" /> Prazo para indicar o condutor: <strong>{fmtData(d.prazo_indicacao_condutor)}</strong>
                {d.condutor_indicado_em ? <> — indicação feita <Icone emoji="✔" /></>
                  : d.status !== 'ABERTO' ? ''
                  : dias !== null && dias < 0 ? <strong> — VENCIDO há {-dias} dia(s)</strong>
                  : dias === 0 ? <strong> — vence HOJE</strong>
                  : <> — faltam {dias} dia(s)</>}
              </span>
            )}
            <span className="flex-1" />
            {d.notificacao_url && <a href={d.notificacao_url} target="_blank" rel="noreferrer" className="underline font-semibold"><Icone emoji="📎" /> Ver notificação</a>}
            {d.prazo_indicacao_condutor && d.status === 'ABERTO' && (
              d.condutor_indicado_em
                ? <button onClick={() => marcarIndicacao(true)} disabled={!!salvando} className="text-[11px] font-semibold underline">Desfazer</button>
                : <button onClick={() => marcarIndicacao(false)} disabled={!!salvando || !d.condutor_nome}
                    title={!d.condutor_nome ? 'Defina o condutor primeiro' : ''}
                    className={botaoCls('sucesso', 'sm')}><Icone emoji="✔" /> Indicação feita no órgão</button>
            )}
          </div>
        );
      })()}

      {/* Dados */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3 bg-surface-alt rounded-lg p-4 text-xs mb-4">
        <Info label="Veículo" valor={veiculo ? `${veiculo.apelido} · ${veiculo.placa}` : '—'} />
        <Info label="Vencimento" valor={fmtData(d.data_vencimento)} />
        {ehMulta && <Info label={d.eh_nic ? 'Data da NIC' : 'Infração'} valor={`${fmtData(d.data_infracao)} ${fmtHora(d.hora_infracao)}`} />}
        {ehMulta && <Info label="Órgão autuador" valor={d.orgao_autuador || '—'} />}
        {ehMulta && <Info label="Local" valor={[d.local_infracao, d.municipio].filter(Boolean).join(' — ') || '—'} className="col-span-2" />}
        {!ehMulta && <Info label="Exercício" valor={d.exercicio || '—'} />}
        {d.cota && <Info label="Cota" valor={d.cota} />}
        <Info label="Descrição" valor={d.descricao || '—'} className="col-span-2 md:col-span-3" />
        <Info label="Na consulta desde" valor={fmtDataHora(d.primeira_consulta_em || d.created_at)} />
        <Info label="Última consulta" valor={fmtDataHora(d.ultima_consulta_em)} />
        {d.status_alterado_por && <Info label="Status alterado por" valor={`${d.status_alterado_por}${d.pago_em ? ` em ${fmtDataHora(d.pago_em)}` : ''}`} />}
      </div>

      {/* Condutor */}
      {ehMulta && (
        <Secao titulo="👤 Condutor responsável">
          {d.condutor_nome ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-title">{d.condutor_nome}</p>
                <p className="text-[11px] text-muted">Confirmado por {d.condutor_confirmado_por} em {fmtDataHora(d.condutor_confirmado_em)}{d.condutor_checklist_id ? ' · pelo checklist' : ' · escolha manual'}</p>
                {d.condutor_avisado_em && <p className="text-[11px] text-sky-700 font-semibold"><Icone emoji="📲" /> Avisado por WhatsApp em {fmtDataHora(d.condutor_avisado_em)} ({d.condutor_avisado_por})</p>}
                {d.condutor_indicado_em && <p className="text-[11px] text-emerald-700 font-semibold"><Icone emoji="✔" /> Indicado ao órgão em {fmtDataHora(d.condutor_indicado_em)} ({d.condutor_indicado_por})</p>}
              </div>
              <div className="flex gap-3 items-center">
                <button onClick={avisarCondutor} disabled={!!salvando} className={botaoCls('primario', 'sm')}>
                  {salvando === 'aviso' ? 'Enviando...' : d.condutor_avisado_em ? <><Icone emoji="📲" /> Avisar de novo</> : <><Icone emoji="📲" /> Avisar condutor</>}
                </button>
                {!d.desconto_lancado_em && (
                  <button onClick={() => definirCondutor(null, null)} disabled={!!salvando} className="text-[11px] font-semibold text-red-600 underline">Trocar</button>
                )}
              </div>
              {!d.eh_nic && !d.condutor_indicado_em && d.status === 'ABERTO' && (
                <div className="w-full flex flex-wrap items-center gap-2 pt-2 border-t border-surface-muted">
                  <span className="text-[12px] font-medium text-subtle">Indicar ao órgão:</span>
                  <button onClick={() => prepararIndicacao('SNE')} disabled={!!salvando}
                    className={botaoCls('secundario', 'sm')}>
                    {salvando === 'indicacao-SNE' ? '...' : <><Icone emoji="📋" /> Dados para o SNE</>}
                  </button>
                  <button onClick={() => prepararIndicacao('FICI')} disabled={!!salvando}
                    className={botaoCls('secundario', 'sm')}>
                    {salvando === 'indicacao-FICI' ? 'Gerando...' : <><Icone emoji="📄" /> Formulário FICI (PDF)</>}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {d.eh_nic && origemInfo && !origemInfo.condutor_nome && (
                <p className="text-[11px] text-muted mb-2">Buscando quem dirigia na infração original (AIT {origemInfo.auto_infracao || 'S/N'}, {fmtData(origemInfo.data_infracao)} {fmtHora(origemInfo.hora_infracao)}).</p>
              )}
              {candidatos === null ? <p className="text-xs text-subtle">Buscando no checklist de veículos...</p>
                : candidatos.length === 0 ? <p className="text-xs text-muted">Nenhum checklist de saída/retorno deste veículo cobre a data {d.eh_nic && origemInfo ? 'da infração original' : 'da infração'}. Escolha o condutor manualmente.</p>
                : (
                  <div className="space-y-2 mb-3">
                    {candidatos.map((c, i) => (
                      <div key={`${c.checklist_id || 'origem'}-${i}`} className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border ${c.precisao !== 'DIA' ? 'border-emerald-300 bg-emerald-50' : 'border-line bg-surface'}`}>
                        <div className="text-xs">
                          <p className="font-semibold text-title">
                            {c.motorista_nome}{' '}
                            {c.precisao === 'ORIGEM' ? <span className="text-emerald-700 text-[11px]"><Icone emoji="✔" /> condutor já confirmado na infração original</span>
                              : c.precisao === 'HORARIO' ? <span className="text-emerald-700 text-[11px]"><Icone emoji="✔" /> estava com o veículo no horário</span>
                              : <span className="text-amber-600 text-[11px]">usou o veículo no dia</span>}
                          </p>
                          {c.numero !== null && <p className="text-[11px] text-muted">CKL-VEI-{String(c.numero).padStart(6, '0')} · saída {fmtDataHora(c.saida_em)} · retorno {c.retorno_em ? fmtDataHora(c.retorno_em) : 'sem retorno'}{c.destino ? ` · ${c.destino}` : ''}</p>}
                        </div>
                        <button onClick={() => definirCondutor(c.motorista_nome, c.checklist_id)} disabled={!!salvando}
                          className={botaoCls('sucesso', 'sm')}>Confirmar</button>
                      </div>
                    ))}
                  </div>
                )}
              <div className="flex gap-2">
                <select value={escolhaManual} onChange={e => setEscolhaManual(e.target.value)} className="flex-1 text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">Escolher outro colaborador...</option>
                  {motoristas.map(m => <option key={m.nome} value={m.nome}>{m.nome}{m.pode_dirigir ? ' ' : ''}</option>)}
                </select>
                <button onClick={() => escolhaManual && definirCondutor(escolhaManual, null)} disabled={!escolhaManual || !!salvando}
                  className={botaoCls('primario', 'sm')}>Definir</button>
              </div>
            </>
          )}
        </Secao>
      )}

      {/* Desconto em folha */}
      {ehMulta && d.condutor_nome && (
        <Secao titulo="💸 Desconto em folha">
          {d.desconto_lancado_em ? (
            <div className="text-xs">
              <p className="font-semibold text-emerald-700">{d.desconto_parcelas}x de {fmtBRL(d.desconto_valor_parcela)} a partir de {(d.desconto_mes_inicio || '').split('-').reverse().join('/')}</p>
              <p className="text-[11px] text-muted">“{d.desconto_descricao}” · lançado por {d.desconto_lancado_por} em {fmtDataHora(d.desconto_lancado_em)}. Ajustes ou exclusão: RH › Holerite › Bônus e Descontos.</p>
            </div>
          ) : d.status === 'CANCELADO' ? (
            <p className="text-xs text-muted">Débito cancelado — sem desconto.</p>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end">
              <Campo label="Valor a descontar">
                <input inputMode="numeric" placeholder="0,00" value={valorDesconto} onChange={e => setValorDesconto(mascaraMoedaBR(e.target.value))} className="w-full text-sm text-right tabular-nums h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </Campo>
              <Campo label="Parcelas">
                <select value={parcelas} onChange={e => setParcelas(Number(e.target.value))} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}x</option>)}
                </select>
              </Campo>
              <Campo label="1º desconto em">
                <input type="month" value={mesInicio} min={mesAtualIso()} onChange={e => setMesInicio(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </Campo>
              <button onClick={lancarDesconto} disabled={!!salvando || !(valorDescontoNum > 0) || !mesInicio}
                className={botaoCls('sucesso', 'sm')}>
                {salvando === 'desconto' ? 'Lançando...' : `Lançar ${parcelas}x ${fmtBRL(valorParcela)}`}
              </button>
            </div>
          )}
        </Secao>
      )}

      {/* Defesa / recurso */}
      {ehMulta && (
        <Secao titulo="⚖️ Defesa / recurso">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
            <Campo label="Prazo de defesa">
              <input type="date" value={prazoDefesa} onChange={e => setPrazoDefesa(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </Campo>
            <Campo label="Situação do recurso">
              <select value={recursoStatus} onChange={e => setRecursoStatus(e.target.value as typeof recursoStatus)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="">Sem recurso</option>
                <option value="PROTOCOLADO">Protocolado (aguardando)</option>
                <option value="DEFERIDO">Deferido (multa anulada)</option>
                <option value="INDEFERIDO">Indeferido</option>
              </select>
            </Campo>
            <Campo label="Nº do protocolo">
              <input value={recursoProtocolo} onChange={e => setRecursoProtocolo(e.target.value)} className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </Campo>
          </div>
          {d.prazo_defesa && d.status === 'ABERTO' && !d.recurso_status && (() => {
            const dias = diasAte(d.prazo_defesa);
            return <p className={`text-[11px] font-semibold mt-2 ${dias < 0 ? 'text-subtle' : dias <= 7 ? 'text-amber-700' : 'text-sky-700'}`}>
              {dias < 0 ? `Prazo de defesa encerrado em ${fmtData(d.prazo_defesa)}.` : `Defesa prévia até ${fmtData(d.prazo_defesa)} (${dias === 0 ? 'hoje' : `${dias} dia(s)`}).`}
            </p>;
          })()}
          {d.recurso_atualizado_em && <p className="text-[11px] text-subtle mt-1">Atualizado por {d.recurso_atualizado_por} em {fmtDataHora(d.recurso_atualizado_em)}.</p>}
          {recursoMudou && (
            <button onClick={salvarRecurso} disabled={!!salvando} className={`${botaoCls('primario', 'sm')} mt-2`}>
              {salvando === 'recurso' ? 'Salvando...' : 'Salvar recurso'}
            </button>
          )}
        </Secao>
      )}

      {/* Pagamento (OP) */}
      <Secao titulo="💳 Pagamento">
        {ehMulta && (
          <div className="mb-3 pb-3 border-b border-surface-muted">
            {d.linha_digitavel ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] font-medium text-subtle">Linha digitável</span>
                  {d.boleto_fonte && <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-surface-muted text-muted">{d.boleto_fonte === 'SENATRAN' ? 'SENATRAN (SNE)' : d.boleto_fonte === 'PREFEITURA_SP' ? 'Prefeitura SP' : d.boleto_fonte === 'DER_SP' ? 'DER-SP (lido do PDF)' : d.boleto_fonte === 'ESCANEADO' ? 'Escaneado' : 'Digitado'}</span>}
                  {boletoAtual && !boletoAtual.valido && <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-700"><Icone emoji="⚠" /> DV não confere</span>}
                  {d.boleto_com_desconto && <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">40% SNE</span>}
                </div>
                {(d.boleto_valor != null || d.boleto_vencimento) && (
                  <p className="text-xs text-muted">
                    {d.boleto_valor != null && <>A pagar: <b className="text-title">{fmtBRL(d.boleto_valor)}</b>{d.boleto_com_desconto && Number(d.valor) > Number(d.boleto_valor) && <span className="text-subtle"> (de {fmtBRL(d.valor)})</span>}</>}
                    {d.boleto_vencimento && <>{d.boleto_valor != null ? ' · ' : ''}Vence <b className={diasAte(d.boleto_vencimento) < 0 ? 'text-red-600' : 'text-title'}>{fmtData(d.boleto_vencimento)}</b></>}
                  </p>
                )}
                <p className="font-mono text-sm font-semibold text-title break-all">{formatarLinhaDigitavel(d.linha_digitavel)}</p>
                <div className="flex flex-wrap gap-3 text-[11px] font-medium">
                  <button onClick={copiarLinha} className="text-accent underline"><Icone emoji="📋" /> Copiar</button>
                  {d.boleto_url && <a href={d.boleto_url} target="_blank" rel="noreferrer" className="text-accent underline"><Icone emoji="🧾" /> Abrir boleto (PDF)</a>}
                  {d.boleto_atualizado_em && <span className="text-subtle normal-case font-medium">atualizado em {fmtDataHora(d.boleto_atualizado_em)}</span>}
                </div>
              </div>
            ) : (
              d.boleto_solicitado_em ? (
                <div className="mb-2 p-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  <Icone emoji="⏳" /> <b>Boleto solicitado à SENATRAN</b> em {fmtDataHora(d.boleto_solicitado_em)}
                  {d.boleto_solicitado_com_desconto ? ' (com 40% de desconto)' : ' (sem desconto)'}. O órgão tem até 72h para liberar; o sistema busca de novo sozinho todo dia às 9h
                  {d.boleto_tentativa_em && d.boleto_tentativa_em !== d.boleto_solicitado_em ? ` (última tentativa ${fmtDataHora(d.boleto_tentativa_em)})` : ''}.
                </div>
              ) : (
                <p className="text-xs text-muted mb-2">Sem boleto guardado para esta multa.</p>
              )
            )}
            {d.boleto_desconto_indisponivel && !d.boleto_com_desconto && d.status === 'ABERTO' && (
              <p className="text-[11px] text-subtle mb-1">O órgão autuador não ofereceu o boleto com 40% do SNE para esta multa.</p>
            )}
            {d.status === 'ABERTO' && (
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <button onClick={buscarBoleto} disabled={buscandoBoleto}
                  className={botaoCls('primario', 'sm')}>
                  {buscandoBoleto ? 'Buscando...' : d.linha_digitavel ? <><Icone emoji="🔄" /> Atualizar boleto</> : d.boleto_solicitado_em ? <><Icone emoji="🔄" /> Ver se já liberou</> : <><Icone emoji="🔎" /> Buscar boleto (SENATRAN)</>}
                </button>
                <input value={linhaEditada} onChange={e => setLinhaEditada(e.target.value)} inputMode="numeric"
                  className="flex-1 min-w-[220px] p-1.5 border border-line rounded-lg text-xs font-mono" placeholder="ou cole a linha digitável aqui" />
                {linhaEditada.replace(/\D/g, '') !== (d.linha_digitavel || '') && (
                  <button onClick={() => executar('boleto', () => salvarBoletoAction({ debitoId: d.id, linhaOuCodigo: linhaEditada }, accessToken), linhaEditada.trim() ? 'Linha digitável salva.' : 'Boleto removido.')}
                    disabled={!!salvando || (!!linhaEditada.trim() && !normalizarBoleto(linhaEditada))}
                    className={botaoCls('sucesso', 'sm')}>Salvar</button>
                )}
              </div>
            )}
            {ehPrefeituraSP && !prefeituraOk && d.status === 'ABERTO' && (
              <p className="text-[11px] text-subtle mt-1">A reserva pela Prefeitura de SP ainda não está configurada (login do portal no servidor) — a busca usa só a SENATRAN.</p>
            )}
          </div>
        )}
        {opAtiva ? (
          <p className="text-xs"><span className="font-semibold text-indigo-700">OP #{opAtiva.numero_op}</span> · {opAtiva.status}{opAtiva.pago_em ? ` · paga em ${fmtDataHora(opAtiva.pago_em)}` : ''}. Acompanhe em Financeiro › OPs.</p>
        ) : d.status === 'ABERTO' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">{d.op?.status === 'REPROVADA' ? `A OP #${d.op.numero_op} foi reprovada. ` : ''}Gera a OP pré-preenchida (natureza Multas e Débitos Veiculares). Para pagar várias de uma vez, marque-as na lista e use “Gerar uma OP”.</p>
            <button onClick={onCriarOp} className={botaoCls('primario', 'sm')}>Criar OP de pagamento</button>
          </div>
        ) : <p className="text-xs text-muted">Sem OP.</p>}
      </Secao>

      {/* Observação + status */}
      <Secao titulo="📝 Observação">
        <textarea value={observacao} onChange={e => setObservacao(e.target.value)} rows={2} className="w-full text-sm py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder="Ex.: recurso protocolado em 10/11, indicação de condutor enviada..." />
        {observacao !== (d.observacao || '') && (
          <button onClick={() => executar('obs', () => salvarObservacaoDebitoAction({ debitoId: d.id, observacao }, accessToken), 'Observação salva.')}
            disabled={!!salvando} className={`${botaoCls('primario', 'sm')} mt-2`}>Salvar observação</button>
        )}
      </Secao>

      <div className="flex flex-wrap justify-end gap-2 mt-4 pt-4 border-t border-surface-muted">
        {d.origem === 'MANUAL' && (
          <>
            <button onClick={excluir} disabled={!!salvando} className={botaoCls('secundario', 'sm')}>Excluir</button>
            <button onClick={onEditarManual} disabled={!!salvando} className={botaoCls('secundario', 'sm')}>Editar</button>
          </>
        )}
        {d.status === 'ABERTO' ? (
          <>
            <button onClick={() => mudarStatus('CANCELADO')} disabled={!!salvando} className={botaoCls('secundario', 'sm')}>Cancelar débito</button>
            <button onClick={() => mudarStatus('PAGO')} disabled={!!salvando} className={botaoCls('sucesso', 'sm')}>Marcar como pago</button>
          </>
        ) : (
          <button onClick={() => mudarStatus('ABERTO')} disabled={!!salvando} className={botaoCls('secundario', 'sm')}>Reabrir</button>
        )}
      </div>
    </Modal>
  );
}

// ============================================================================
// Componentes pequenos
// ============================================================================
function Kpi({ titulo, valor, sub, destaque, onClick }: { titulo: string; valor: string; sub?: string; destaque?: boolean; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag onClick={onClick} className={`text-left bg-surface p-4 rounded-xl border shadow-sm ${destaque ? 'border-red-200' : 'border-line'} ${onClick ? 'hover:shadow-md hover:border-red-400 transition-all' : ''}`}>
      <p className={`text-xl md:text-2xl font-semibold leading-tight ${destaque ? 'text-red-600' : 'text-title'}`}>{valor}</p>
      <p className="text-[12px] font-medium text-muted leading-tight mt-1">{comIcones(titulo)}</p>
      {sub && <p className="text-[11px] text-subtle font-medium mt-1 truncate">{sub}</p>}
    </Tag>
  );
}

function Modal({ titulo, onFechar, children, largo }: { titulo: string; onFechar: () => void; children: React.ReactNode; largo?: boolean }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onFechar]);
  return (
    // my-auto em vez de items-center: centraliza quando cabe na tela e, quando o
    // conteúdo é mais alto que a janela, começa no topo e rola inteiro. Com
    // items-center o excesso saía pelos dois lados e o topo (título, ×) ficava
    // inalcançável. overscroll-contain: rolar o modal não rola a página de trás.
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center p-3 overflow-y-auto overscroll-contain" onClick={onFechar}>
      <div className={`bg-surface rounded-xl shadow-2xl w-full ${largo ? 'max-w-3xl' : 'max-w-xl'} my-auto`} onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center px-5 py-4 border-b border-surface-muted">
          <h3 className="font-semibold text-title text-sm">{comIcones(titulo)}</h3>
          <button onClick={onFechar} className="text-subtle hover:text-ink text-xl leading-none" aria-label="Fechar">×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="border border-line rounded-lg p-4 mb-3">
      <p className="text-[12px] font-medium text-muted mb-2">{comIcones(titulo)}</p>
      {children}
    </div>
  );
}

function Campo({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="text-[12px] font-medium text-muted block mb-1">{label}</label>
      {children}
    </div>
  );
}

function Info({ label, valor, className = '' }: { label: string; valor: string; className?: string }) {
  return (
    <div className={className}>
      <p className="text-[12px] font-medium text-subtle">{label}</p>
      <p className="font-semibold text-title break-words">{valor}</p>
    </div>
  );
}
