"use client";

import { useState, useEffect, useMemo } from 'react';
import { usePrompt } from '../../../components/ui/NotificationProvider';
import Image from 'next/image';
import { listarOPs, atualizarStatus, dispararEmailOP, reprovarOPAction, reabrirOPAction, conferirCobrancaOPAction } from '../../op/actions';
import { conciliarOpsComContasPagarAction, conciliarOpsComItauAction, enviarOpParaPrimeStartAction } from './actions';
import { sincronizarContasPagarP2sAction } from '../contas-pagar/actions';
import { sincronizarParceirosP2sAction, sincronizarColaboradoresP2sAction } from '../../comercial/parceiros/actions';
import { registrarLogAuditoria } from '../../../actions';
import { Analytics } from "@vercel/analytics/next";
import logoColorido from '../../../../app/imgs/logo.png';
import { useAcessoRota } from '../../op/useAcessoRota';
import { normalizarItensOP, ItemOPNormalizado } from '../../op/utils';
import { DialogOP, DialogOPState, BotaoLinkAssinatura } from '../../op/DialogOP';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { formatarMoeda } from '../../../lib/formatadores';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, cls, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Os itens em memória já chegam normalizados (ver normalizarItensOP) — não há
// mais motivo para este tipo carregar os campos legados (description/quantity)
// de OPs antigas, então reaproveitamos o mesmo tipo canônico de utils.ts.
type ItemOP = ItemOPNormalizado;

interface OP {
  id: string;
  numero_op: number;
  data_criacao: string;
  responsavel_nome: string;
  natureza_pagamento: string;
  os_numero: string;
  os_cliente: string;
  os_evento: string;
  os_periodo: string;
  empresa_id: number | null;
  empresa_recebedora: string;
  cnpj_cpf_recebedora?: string;
  tipo_pagamento: string;
  dados_pagamento: string;
  total_geral: number;
  data_vencimento: string;
  status: string;
  itens: ItemOP[];
  file_url: string;
  file_urls?: string[];
  recibo_url?: string;
  data_assinatura?: string;
  p2s_conta_pagar_oid?: string | null;
  // Preenchido pelo lote de pagamento do Financeiro (/admin/financeiro/rh,
  // fonte "Ordem de Pagamento") quando a API Pix do Itaú aceita o envio —
  // não significa status='PAGO' ainda: SISPAG passa por aprovação manual no
  // Itaú Empresas antes de ser efetivado de verdade, então isso só é um
  // aviso pra não reenviar manualmente, não uma confirmação de pagamento.
  pago_em?: string | null;
  pago_lote_id?: number | null;
  // Sublocação × Financeiro (2026-12-16): OP de sublocação nasce aguardando a
  // cobrança do fornecedor; o Financeiro confere antes de pagar.
  sublocacao_id?: number | null;
  aguardando_cobranca?: boolean | null;
  cobranca_conferida_em?: string | null;
  cobranca_conferida_por?: string | null;
  alerta_vencimento?: string | null;
}

// Barra de filtros: rótulo fixo em cima de cada campo, pra saber qual é qual
// mesmo depois de escolher um valor.
const ROTULO_FILTRO = 'block text-[10px] font-semibold text-muted mb-1';
const SELECT_FILTRO = 'w-full min-w-0 p-2.5 border border-line-strong rounded-lg text-sm font-semibold text-ink truncate';

export default function PainelFinanceiro() {
  const perguntar = usePrompt();

  // Sessão + permissão da rota, resolvidas pelo hook compartilhado do módulo.
  const { authLoading, acessoNegado, perfil } = useAcessoRota('/admin/financeiro/ops');

  // Estados de Dados
  const [ops, setOps] = useState<OP[]>([]);
  const [loading, setLoading] = useState(true);

  // Estados de Filtro
  const [busca, setBusca] = useState('');
  const [tipoFiltroData, setTipoFiltroData] = useState<'DIA' | 'MES' | 'ANO'>('MES');
  const [filtroData, setFiltroData] = useState('');
  const [filtroResponsavel, setFiltroResponsavel] = useState('');
  const [filtroFavorecido, setFiltroFavorecido] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  const [filtroVencimentoDe, setFiltroVencimentoDe] = useState('');
  const [filtroVencimentoAte, setFiltroVencimentoAte] = useState('');

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight): só quem é
  // literalmente "Administrador" (ehAdministradorGlobal) vê todas — Diretoria/
  // Gerência/demais ficam restritos ao vínculo em perfis_usuarios_empresas,
  // igual ao resto do sistema (mesmo padrão de /admin/op/responsavel).
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  // Estados de UI (Modais)
  const [modalDetalhes, setModalDetalhes] = useState<{ open: boolean; op: OP | null }>({ open: false, op: null });
  const [modalRecibo, setModalRecibo] = useState<{ open: boolean; op: OP | null }>({ open: false, op: null });
  const [dialog, setDialog] = useState<DialogOPState>({ open: false, type: 'loading', title: '', msg: '' });
  const [conciliando, setConciliando] = useState(false);
  const [sincronizandoContasPagar, setSincronizandoContasPagar] = useState(false);

  // Busca os dados iniciais do banco — só executa depois que o hook resolve
  // sessão + permissão.
  const carregarDados = async (tokenOverride?: string) => {
    const token = tokenOverride || perfil?.accessToken;
    if (!token) return;
    setLoading(true);
    const res = await listarOPs(token, '/admin/financeiro/ops');
    if (res.success && res.data) {
      const opsNormalizadas = res.data.map((op: any) => ({ ...op, itens: normalizarItensOP(op.itens) }));
      setOps(opsNormalizadas);
    } else if (!res.success) {
      // Antes uma falha aqui (sessão expirada, permissão negada etc.) ficava
      // muda — a tela só mostrava a tabela vazia, indistinguível de realmente
      // não haver OPs.
      setDialog({ open: true, type: 'error', title: 'Erro ao Carregar', msg: res.message || 'Não foi possível carregar as Ordens de Pagamento.' });
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!authLoading && perfil) carregarDados(perfil.accessToken);
  }, [authLoading, perfil]);

  useEffect(() => {
    if (!perfil) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(perfil!.permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', perfil!.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [perfil]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  // Se só existe uma empresa visível, trava o filtro nela.
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) {
      setFiltroEmpresa(empresasCatalogoVisivel[0].id);
    }
  }, [empresasCatalogoVisivel]);

  const responsaveisUnicos = useMemo(() => {
    const nomes = ops.map(op => (op.responsavel_nome || '').toUpperCase().trim()).filter(Boolean);
    return [...new Set(nomes)].sort();
  }, [ops]);

  const favorecidosUnicos = useMemo(() => {
    const nomes = ops.map(op => (op.empresa_recebedora || '').toUpperCase().trim()).filter(Boolean);
    return [...new Set(nomes)].sort();
  }, [ops]);

  const statusUnicos = useMemo(() => {
    const status = ops.map(op => (op.status || '').toUpperCase().trim()).filter(Boolean);
    return [...new Set(status)].sort();
  }, [ops]);

  // Formatadores Básicos
    const formatarData = (d: string) => {
    if (!d) return '---';
    const date = new Date(d);
    return date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  };

  // Filtro Dinâmico Multi-Critérios
  const opsFiltradas = useMemo(() => {
    const termoBusca = busca.toLowerCase().trim();

    return ops.filter(op => {
      const matchBusca = !termoBusca || [
        String(op.numero_op), // Adicionado número da OP na busca
        op.os_numero,
        op.os_cliente,
        op.os_evento,
        op.os_periodo,
        op.responsavel_nome,
        op.natureza_pagamento,
        op.empresa_recebedora
      ].some((campo) => (campo || '').toLowerCase().includes(termoBusca));

      const nomeResponsavelLimpo = (op.responsavel_nome || '').toUpperCase().trim();
      const matchResponsavel = !filtroResponsavel || nomeResponsavelLimpo === filtroResponsavel;

      const nomeFavorecidoLimpo = (op.empresa_recebedora || '').toUpperCase().trim();
      const matchFavorecido = !filtroFavorecido || nomeFavorecidoLimpo === filtroFavorecido;

      const statusLimpo = (op.status || '').toUpperCase().trim();
      const matchStatus = !filtroStatus || statusLimpo === filtroStatus;

      let matchData = true;
      if (filtroData) {
        const opDate = op.data_criacao ? op.data_criacao.split('T')[0] : '';
        matchData = opDate.startsWith(filtroData);
      }

      // Vencimento é um filtro de PERÍODO (de/até), diferente do filtro acima
      // (que é por Dia/Mês/Ano de CRIAÇÃO da OP) — datas ausentes (data_vencimento
      // vazia) nunca batem com um filtro de vencimento ativo.
      let matchVencimento = true;
      if (filtroVencimentoDe || filtroVencimentoAte) {
        const opVenc = op.data_vencimento ? op.data_vencimento.split('T')[0] : '';
        matchVencimento = !!opVenc
          && (!filtroVencimentoDe || opVenc >= filtroVencimentoDe)
          && (!filtroVencimentoAte || opVenc <= filtroVencimentoAte);
      }

      // OPs antigas (anteriores à coluna empresa_id) ficam com empresa_id
      // nulo — tratadas como visíveis independente do filtro, mesmo critério
      // já usado no resto do sistema (empresaPermitida em app/lib/serverAuth.ts).
      const matchEmpresa = !filtroEmpresa || op.empresa_id == null || op.empresa_id === filtroEmpresa;

      return matchBusca && matchResponsavel && matchFavorecido && matchStatus && matchData && matchVencimento && matchEmpresa;
    });
  }, [ops, busca, filtroResponsavel, filtroFavorecido, filtroStatus, filtroData, filtroVencimentoDe, filtroVencimentoAte, filtroEmpresa]);

  const limparFiltros = () => {
    setBusca('');
    setFiltroData('');
    setFiltroResponsavel('');
    setFiltroFavorecido('');
    setFiltroStatus('');
    setFiltroVencimentoDe('');
    setFiltroVencimentoAte('');
    // Só libera "Todas" se o usuário de fato tem mais de uma empresa — senão
    // o filtro fica travado e não é uma opção pra limpar.
    if (empresasCatalogoVisivel.length > 1) setFiltroEmpresa(null);
  };

  const temFiltroAtivo = busca || filtroData || filtroResponsavel || filtroFavorecido || filtroStatus || filtroVencimentoDe || filtroVencimentoAte || (empresasCatalogoVisivel.length > 1 && filtroEmpresa);

  // Baixa de Pagamento
  const confirmarBaixa = (id: string, osNum: string) => {
    if (!perfil) return;
    setDialog({
      open: true,
      type: 'confirm',
      title: 'Baixar OP',
      msg: `Confirma o pagamento e a baixa da OS ${osNum} no sistema?`,
      onConfirm: async () => {
        setDialog({ open: true, type: 'loading', title: 'Aguarde...', msg: 'Atualizando o banco de dados...' });
        const res = await atualizarStatus(id, 'PAGO', perfil.accessToken);
        if (res.success) {
          await carregarDados();
          setDialog(d => ({ ...d, open: false }));
        } else {
          setDialog({ open: true, type: 'error', title: 'Erro', msg: res.message });
        }
      }
    });
  };

  // Reprovar OP (criada mas não autorizada pelo Financeiro) — pede o motivo
  // antes de confirmar, igual ao "Nome do lote" em /admin/financeiro/rh.
  // Cancelar o prompt (null) aborta sem nenhuma chamada.
  const reprovarOP = async (op: OP) => {
    if (!perfil) return;
    const motivo = (await perguntar({ message: op.sublocacao_id
      ? `Motivo da reprovação da OP #${op.numero_op} — ${op.empresa_recebedora} (obrigatório: volta para a vendedora corrigir a sublocação):`
      : `Motivo da reprovação da OP #${op.numero_op} — ${op.empresa_recebedora} (opcional):`, defaultValue: '' }));
    if (motivo === null) return;
    if (op.sublocacao_id && !motivo.trim()) { setDialog({ open: true, type: 'error', title: 'Informe o motivo', msg: 'OP de sublocação: o motivo é obrigatório — ele volta para a vendedora corrigir.' }); return; }
    setDialog({
      open: true,
      type: 'confirm',
      title: 'Reprovar OP',
      msg: `Confirma a reprovação da OP #${op.numero_op} (OS ${op.os_numero || 'S/N'})? Ela deixa de poder ser paga ou incluída em lote até ser reaberta.`,
      onConfirm: async () => {
        setDialog({ open: true, type: 'loading', title: 'Aguarde...', msg: 'Atualizando o banco de dados...' });
        const res = await reprovarOPAction(op.id, motivo.trim(), perfil.accessToken);
        if (res.success) {
          await carregarDados();
          if ((res as any).devolvida) setDialog({ open: true, type: 'success', title: 'OP reprovada', msg: `${(res as any).devolvida} Ela recebe o aviso com o motivo.` });
          else setDialog(d => ({ ...d, open: false }));
        } else {
          setDialog({ open: true, type: 'error', title: 'Erro', msg: res.message });
        }
      }
    });
  };

  // Cobrança conferida (OP de sublocação): o fornecedor mandou a cobrança formal
  // e ela bate com a OP — libera o pagamento e o BV da OS.
  const conferirCobranca = async (op: OP) => {
    if (!perfil) return;
    const obs = await perguntar({ message: `Cobrança do fornecedor da OP #${op.numero_op} — ${op.empresa_recebedora} (${formatarMoeda(op.total_geral)}, vence ${formatarData(op.data_vencimento)}) recebida e conferida? Observação (opcional, ex.: nº da NF):`, defaultValue: '' });
    if (obs === null) return;
    setDialog({ open: true, type: 'loading', title: 'Aguarde...', msg: 'Registrando a conferência...' });
    const res = await conferirCobrancaOPAction(op.id, obs.trim(), perfil.accessToken);
    if (res.success) { await carregarDados(); setDialog(d => ({ ...d, open: false })); }
    else setDialog({ open: true, type: 'error', title: 'Erro', msg: res.message || 'Falha.' });
  };

  // Reabrir OP reprovada por engano — volta pra PENDENTE.
  const reabrirOP = (op: OP) => {
    if (!perfil) return;
    setDialog({
      open: true,
      type: 'confirm',
      title: 'Reabrir OP',
      msg: `Reabrir a OP #${op.numero_op} (OS ${op.os_numero || 'S/N'})? Ela volta para PENDENTE e passa a poder ser paga ou incluída em lote de novo.`,
      onConfirm: async () => {
        setDialog({ open: true, type: 'loading', title: 'Aguarde...', msg: 'Atualizando o banco de dados...' });
        const res = await reabrirOPAction(op.id, perfil.accessToken);
        if (res.success) {
          await carregarDados();
          setDialog(d => ({ ...d, open: false }));
        } else {
          setDialog({ open: true, type: 'error', title: 'Erro', msg: res.message });
        }
      }
    });
  };

  // Mesma Server Action do botão "Sincronizar agora" em
  // /admin/financeiro/contas-pagar — trazida pra cá pra permitir atualizar
  // as contas a pagar sem sair da tela de OPs antes de conciliar. Usa a
  // mesma permissão daquela tela (checada dentro da action), não a de
  // /admin/financeiro/ops. Dispara junto Parceiros e Colaboradores (mesmas
  // actions de /admin/comercial/parceiros) — é a base que "Enviar pro
  // PrimeStart" usa pra achar o CPF/CNPJ do favorecido e vincular a
  // Entidade certa, então mantê-la atualizada aqui evita ter que ir em duas
  // telas separadas antes de mandar uma OP. Cada sincronização usa sua
  // própria permissão (checada dentro de cada action) — se o usuário não
  // tiver acesso a Parceiros/Colaboradores, aquela parte falha sem impedir
  // as demais.
  const sincronizarContasPagar = async () => {
    if (!perfil) return;
    setSincronizandoContasPagar(true);
    try {
      const [resContas, resParceiros, resColaboradores] = await Promise.all([
        sincronizarContasPagarP2sAction({}, perfil.accessToken),
        sincronizarParceirosP2sAction({}, perfil.accessToken),
        sincronizarColaboradoresP2sAction({}, perfil.accessToken),
      ]);

      const partes: string[] = [];
      const erros: string[] = [];

      if (resContas.ok) partes.push(`${resContas.info.processados} conta(s) a pagar`);
      else erros.push(`Contas a Pagar: ${resContas.erro}`);

      if (resParceiros.ok) partes.push(`${resParceiros.info.processados} parceiro(s)`);
      else erros.push(`Parceiros: ${resParceiros.erro}`);

      if (resColaboradores.ok) partes.push(`${resColaboradores.info.processados} colaborador(es)`);
      else erros.push(`Colaboradores: ${resColaboradores.erro}`);

      setDialog({
        open: true,
        type: resContas.ok ? 'success' : 'error',
        title: erros.length > 0 ? 'Sincronizado com Ressalvas' : 'Sincronizado',
        msg: [
          partes.length > 0 ? `Sincronizado: ${partes.join(', ')}.` : '',
          erros.length > 0 ? `⚠ ${erros.join(' | ')}` : '',
        ].filter(Boolean).join(' '),
      });
    } finally {
      setSincronizandoContasPagar(false);
    }
  };

  // Concilia por DOIS caminhos, no mesmo clique:
  // 1) PrimeStart — lê as Contas a Pagar já quitadas lá (sincronizadas) em
  //    busca do padrão "OP: <número>" ou "#<número>" na descrição.
  // 2) Itaú — reconsulta a API pra OPs que já foram enviadas num lote (ver
  //    enviarLoteAoBancoAction) mas ainda não confirmadas como pagas de fato
  //    (aceito pela API ≠ efetivado; passa por aprovação manual no Itaú
  //    Empresas). Cobre o pagamento feito direto pela nossa integração, que o
  //    PrimeStart nunca fica sabendo sozinho (ver
  //    project_p2s_baixa_conta_pagar.md).
  // Os dois baixam a OP pra PAGO sem precisar clicar "Baixar OP" uma por uma.
  const conciliarPagamentos = async () => {
    if (!perfil) return;
    setConciliando(true);
    try {
      const [resP2s, resItau] = await Promise.all([
        conciliarOpsComContasPagarAction(perfil.accessToken),
        conciliarOpsComItauAction(perfil.accessToken),
      ]);

      if (!resP2s.ok && !resItau.ok) {
        setDialog({ open: true, type: 'error', title: 'Erro na Conciliação', msg: `PrimeStart: ${resP2s.erro} — Itaú: ${resItau.erro}` });
        return;
      }

      const partes: string[] = [];
      let houveBaixa = false;
      let houveProblema = false;

      if (resP2s.ok) {
        const { baixadas, semCorrespondencia, jaEstavamPagas } = resP2s.info;
        if (baixadas.length > 0) { partes.push(`PrimeStart: ${baixadas.length} OP(s) baixada(s): ${baixadas.map((b: any) => `#${b.numero_op}`).join(', ')}.`); houveBaixa = true; }
        if (jaEstavamPagas > 0) partes.push(`PrimeStart: ${jaEstavamPagas} já estava(m) paga(s).`);
        if (semCorrespondencia.length > 0) { partes.push(`⚠ PrimeStart: ${semCorrespondencia.length} conta(s) citam uma OP que não existe: ${semCorrespondencia.map((s: any) => `#${s.numero_op}`).join(', ')}.`); houveProblema = true; }
      } else {
        partes.push(`⚠ PrimeStart: ${resP2s.erro}`); houveProblema = true;
      }

      if (resItau.ok) {
        const { baixadas, aindaPendentes, falhasConsulta } = resItau.info;
        if (baixadas.length > 0) { partes.push(`Itaú: ${baixadas.length} OP(s) confirmada(s) e baixada(s) (PAGO + quitada no PrimeStart): ${baixadas.map(b => `#${b.numero_op} (${b.status_itau})`).join(', ')}.`); houveBaixa = true; }
        const avisosP2s = baixadas.filter(b => b.avisoP2s);
        if (avisosP2s.length > 0) { partes.push(`⚠ PrimeStart não quitou automaticamente: ${avisosP2s.map(b => `#${b.numero_op} (${b.avisoP2s})`).join('; ')}.`); houveProblema = true; }
        if (aindaPendentes.length > 0) partes.push(`Itaú: ${aindaPendentes.length} OP(s) ainda não efetivada(s): ${aindaPendentes.map(p => `#${p.numero_op} (${p.status_itau})`).join(', ')}.`);
        if (falhasConsulta.length > 0) { partes.push(`⚠ Itaú: falha ao consultar ${falhasConsulta.length} OP(s): ${falhasConsulta.map(f => `#${f.numero_op}`).join(', ')}.`); houveProblema = true; }
      } else {
        partes.push(`⚠ Itaú: ${resItau.erro}`); houveProblema = true;
      }

      if (partes.length === 0) {
        setDialog({ open: true, type: 'success', title: 'Nada a Conciliar', msg: 'Nenhuma conta paga no PrimeStart citando uma OP, e nenhuma OP pendente de confirmação no Itaú.' });
        return;
      }

      setDialog({ open: true, type: houveBaixa || !houveProblema ? 'success' : 'error', title: 'Conciliação Concluída', msg: partes.join(' ') });
      if (houveBaixa) await carregarDados();
    } finally {
      setConciliando(false);
    }
  };

  // Cria a Conta a Pagar correspondente no PrimeStart (produção) — evita
  // redigitar a OP manualmente lá. Disparo manual, um clique por OP; depois
  // de enviada, o backend bloqueia reenvio (p2s_conta_pagar_oid já setado).
  const enviarParaPrimeStart = (op: OP) => {
    if (!perfil) return;
    setDialog({
      open: true,
      type: 'confirm',
      title: 'Enviar pro PrimeStart',
      msg: `Confirma a criação de uma Conta a Pagar no PrimeStart (produção) pra OP #${op.numero_op} — ${op.empresa_recebedora}, valor ${formatarMoeda(op.total_geral)}?`,
      onConfirm: async () => {
        setDialog({ open: true, type: 'loading', title: 'Aguarde...', msg: 'Criando lançamento no PrimeStart...' });
        const res = await enviarOpParaPrimeStartAction(op.id, perfil.accessToken);
        if (!res.ok) {
          setDialog({ open: true, type: 'error', title: 'Erro no Envio', msg: res.erro });
          return;
        }
        await carregarDados();
        const mensagemVinculo: Record<string, string> = {
          parceiro: 'vinculada ao parceiro já cadastrado no PrimeStart.',
          colaborador: 'vinculada ao colaborador já cadastrado no PrimeStart.',
          parceiro_criado: 'e um novo Parceiro/Fornecedor foi cadastrado automaticamente no PrimeStart (cadastro mínimo — vale complementar os dados depois).',
        };
        setDialog({
          open: true,
          type: res.info.fornecedorVinculado ? 'success' : 'error',
          title: res.info.fornecedorVinculado ? 'Enviado!' : 'Enviado — Sem CNPJ/CPF',
          msg: res.info.fornecedorVinculado
            ? `Conta a pagar criada no PrimeStart ${mensagemVinculo[res.info.origemVinculo || ''] || 'e vinculada ao fornecedor.'}`
            : 'Conta a pagar criada no PrimeStart, mas a OP não tem CNPJ/CPF do favorecido preenchido — não deu pra buscar nem cadastrar o fornecedor. Vincule manualmente no PrimeStart.',
        });
      }
    });
  };

  const dispararReenvio = (op: OP) => {
    if (!perfil) return;
    setDialog({
      open: true,
      type: 'confirm',
      title: 'Reenviar E-mail',
      msg: `Deseja enviar a OP ${op.os_numero || 'S/N'} para o seu e-mail (${perfil.email}) e para o Financeiro?`,
      onConfirm: async () => {
        setDialog({ open: true, type: 'loading', title: 'Enviando E-mail...', msg: 'Isso pode levar alguns segundos.' });
        try {
          const res = await dispararEmailOP(op.id, perfil.accessToken);
          if (res.success) {
            registrarLogAuditoria({
              usuario_nome: perfil.nome,
              acao: 'REENVIO DE E-MAIL DA OP',
              setor: 'OP',
              equipamento_id: op.id,
              equipamento_nome: `OP #${op.numero_op} — OS ${op.os_numero || 'S/N'}`,
            });
            setDialog({ open: true, type: 'success', title: 'E-mail Enviado!', msg: 'A cópia da OP foi enviada com sucesso para os departamentos.' });
          } else {
            throw new Error(res.message);
          }
        } catch (error: any) {
          setDialog({ open: true, type: 'error', title: 'Erro no Envio', msg: error.message || 'Não foi possível enviar o e-mail.' });
        }
      }
    });
  };

  if (authLoading) return <CarregandoPagina />;

  if (acessoNegado || !perfil) return <AcessoNegado mensagem="Você não possui permissão para acessar o Painel Financeiro de OPs." voltarPara="/admin/financeiro" />;

  const anoAtual = new Date().getFullYear();
  const anosDisponiveis = [anoAtual - 1, anoAtual, anoAtual + 1, anoAtual + 2];

  // ============================================================================
  // TEMPLATE DO RECIBO (COM Nº DA OP)
  // ============================================================================
  const renderReciboLayout = (op: OP) => (
    <div className="border-2 border-black p-8 md:p-12 rounded-lg bg-white w-full max-w-4xl mx-auto text-black shadow-none print:border-none">
      <div className="flex justify-between items-center border-b-2 border-black pb-6 mb-8">
        <Image src={logoColorido} alt="Rentech Logo" width={180} height={55} className="print:grayscale" />
        <div className="text-right">
          <h1 className="text-2xl font-semibold">RECIBO</h1>
          <p className="text-lg font-semibold text-gray-700">
            Nº da OP: <span className="text-black">#{op.numero_op}</span>
            <span className="text-sm font-normal ml-2">/ OS: {op.os_numero || 'S/N'}</span>
          </p>
        </div>
      </div>

      <div className="bg-gray-100 border border-gray-400 p-5 rounded-lg flex justify-between items-center mb-10 print:bg-gray-100">
        <span className="text-sm font-semibold uppercase tracking-widest text-gray-600">Valor Deste Recibo</span>
        <span className="text-4xl font-bold">{formatarMoeda(op.total_geral)}</span>
      </div>

      <div className="text-lg leading-relaxed mb-10 text-justify">
        <p className="mb-4">
          Recebi(emos) da empresa <strong>RENTECH LOCADORA E SERVIÇOS</strong>, a importância supramencionada de <strong>{formatarMoeda(op.total_geral)}</strong>.
        </p>
        <p>
          Pagamento referente à prestação de serviços de <strong>{op.natureza_pagamento}</strong>, vinculados ao projeto/evento <strong>{op.os_cliente || 'N/A'}</strong>.
        </p>
      </div>

      <div className="mb-16">
        <h4 className="font-bold text-xs mb-3 border-b border-gray-400 pb-2">Detalhamento dos Serviços</h4>
        <table className={tab.tabela}>
          <thead>
            <tr className={tab.cabecalho}>
              <th className={tab.th}>Descrição do Serviço / Item</th>
              <th className={`${tab.th} text-center`}>Qtd</th>
              <th className={`${tab.th} text-right`}>V. Unitário</th>
              <th className={`${tab.th} text-right`}>Total</th>
            </tr>
          </thead>
          <tbody>
            {op.itens?.map((it, idx) => (
              <tr key={idx} className="border-b border-gray-300">
                <td className="py-3 uppercase">{it.descricao}</td>
                <td className="py-3 text-center">{it.qtd}</td>
                <td className="py-3 text-right">{formatarMoeda(it.valor_unitario)}</td>
                <td className="py-3 text-right font-semibold">{formatarMoeda(it.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-20 pt-8 flex flex-col items-center justify-center border-t-2 border-black w-3/4 mx-auto">
        <strong className="text-xl uppercase tracking-wider">{op.empresa_recebedora}</strong>
        <p className="text-base mt-1">CPF/CNPJ: {op.cnpj_cpf_recebedora || '__________________________________'}</p>
      </div>

      <div className="text-center mt-12 text-base font-medium">
        São Paulo, ______ de __________________________ de 20____.
      </div>
    </div>
  );

  return (
    <>
      {/* Interface Admin (Escondida na hora de imprimir) */}
      <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6 print:hidden">
        <Analytics />

        <div className="px-4 md:px-8 pt-2">
          <CabecalhoPagina
            titulo="Ordens de Pagamento"
            descricao="Aprovação, pagamento e conciliação das OPs solicitadas pelas áreas."
            acoes={<>
            <button
              onClick={sincronizarContasPagar}
              disabled={sincronizandoContasPagar}
              title="Puxa contas a pagar quitadas, parceiros e colaboradores direto do PrimeStart — atualiza a base usada pra vincular o fornecedor ao enviar uma OP"
              className={botaoCls('secundario', 'sm')}
            >
              {sincronizandoContasPagar ? <><Icone emoji="🔄" /> Sincronizando...</> : <><Icone emoji="🔄" /> Sincronizar Contas a Pagar</>}
            </button>
            <button
              onClick={conciliarPagamentos}
              disabled={conciliando}
              title='Busca contas a pagar já quitadas no PrimeStart com "OP: número" ou "#número" na descrição, E reconsulta o Itaú pras OPs já enviadas via nosso lote — baixa pra PAGO o que confirmar nos dois'
              className={botaoCls('sucesso', 'sm')}
            >
              {conciliando ? 'Conciliando...' : <><Icone emoji="🔗" /> Conciliar Contas Pagas</>}
            </button>
            </>}
          />
        </div>

        {/* Filtros — os cartões de total que ficavam aqui foram pro hub
            /admin/financeiro (indicadores, 2026-11-05). */}
        <div className="px-4 md:px-8 pt-6 pb-2 flex-shrink-0">
          {/* Busca numa linha; filtros numa grade com rótulo em cima de cada um.
              Antes era tudo numa linha só a partir de 1024px (~1.500px de
              controles) — em notebook de 13–14" a busca sumia e os selects
              ficavam espremidos, sem dar pra saber qual filtro era qual. */}
          <div className="bg-white p-4 rounded-lg shadow-sm border border-line flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <input type="text" placeholder="Busca livre (Nº OP, OS, Cliente, Evento, Período, etc)..." className={`${cls.input} flex-1 min-w-0`} value={busca} onChange={(e) => setBusca(e.target.value)} />
              {temFiltroAtivo && (
                <button onClick={limparFiltros} className={botaoCls('perigo', 'md')}>
                  ✕ Limpar filtros
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="min-w-0">
                <label className={ROTULO_FILTRO}><Icone emoji="📅" /> Criação</label>
                <div className="flex shadow-sm rounded-lg">
                  <select className="p-2.5 border-y border-l border-line-strong rounded-l-lg text-xs font-semibold text-navy outline-none focus:border-accent bg-surface-alt cursor-pointer shrink-0" value={tipoFiltroData} onChange={(e) => { setTipoFiltroData(e.target.value as 'DIA' | 'MES' | 'ANO'); setFiltroData(''); }}>
                    <option value="DIA">Dia</option>
                    <option value="MES">Mês</option>
                    <option value="ANO">Ano</option>
                  </select>
                  {tipoFiltroData === 'DIA' && <input type="date" className="w-full min-w-0 p-2.5 border border-line-strong rounded-r-lg text-sm font-semibold text-ink outline-none" value={filtroData} onChange={(e) => setFiltroData(e.target.value)} />}
                  {tipoFiltroData === 'MES' && <input type="month" className="w-full min-w-0 p-2.5 border border-line-strong rounded-r-lg text-sm font-semibold text-ink outline-none" value={filtroData} onChange={(e) => setFiltroData(e.target.value)} />}
                  {tipoFiltroData === 'ANO' && (
                    <select className="w-full min-w-0 p-2.5 border border-line-strong rounded-r-lg text-sm font-semibold text-muted outline-none cursor-pointer" value={filtroData} onChange={(e) => setFiltroData(e.target.value)}>
                      <option value="">Todos</option>
                      {anosDisponiveis.map(ano => <option key={ano} value={ano}>{ano}</option>)}
                    </select>
                  )}
                </div>
              </div>

              <div className="min-w-0">
                <label className={ROTULO_FILTRO}><Icone emoji="🏭" /> Empresa</label>
                <select
                  className={`${SELECT_FILTRO} disabled:opacity-70 disabled:cursor-not-allowed`}
                  value={filtroEmpresa ?? ''}
                  onChange={(e) => setFiltroEmpresa(e.target.value ? Number(e.target.value) : null)}
                  disabled={empresasCatalogoVisivel.length <= 1}
                >
                  {empresasCatalogoVisivel.length !== 1 && <option value="">Todas</option>}
                  {empresasCatalogoVisivel.map((e) => (
                    <option key={e.id} value={e.id}>{e.nome}</option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label className={ROTULO_FILTRO}><Icone emoji="👤" /> Solicitante</label>
                <select className={SELECT_FILTRO} value={filtroResponsavel} onChange={(e) => setFiltroResponsavel(e.target.value)}>
                  <option value="">Todos</option>
                  {responsaveisUnicos.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>

              <div className="min-w-0">
                <label className={ROTULO_FILTRO}><Icone emoji="🏢" /> Favorecido</label>
                <select className={SELECT_FILTRO} value={filtroFavorecido} onChange={(e) => setFiltroFavorecido(e.target.value)}>
                  <option value="">Todos</option>
                  {favorecidosUnicos.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>

              <div className="min-w-0">
                <label className={ROTULO_FILTRO}><Icone emoji="🏷️" /> Status</label>
                <select className={SELECT_FILTRO} value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value)}>
                  <option value="">Todos</option>
                  {statusUnicos.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>

              <div className="min-w-0 sm:col-span-2 lg:col-span-1">
                <label className={ROTULO_FILTRO}><Icone emoji="📆" /> Vencimento</label>
                <div className="flex items-center gap-1.5">
                  <input type="date" title="Vencimento de" className="w-full min-w-0 p-2.5 border border-line-strong rounded-lg text-sm font-semibold text-ink outline-none focus:border-accent" value={filtroVencimentoDe} onChange={(e) => setFiltroVencimentoDe(e.target.value)} />
                  <span className="text-subtle text-xs shrink-0">até</span>
                  <input type="date" title="Vencimento até" className="w-full min-w-0 p-2.5 border border-line-strong rounded-lg text-sm font-semibold text-ink outline-none focus:border-accent" value={filtroVencimentoAte} onChange={(e) => setFiltroVencimentoAte(e.target.value)} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Tabela de Dados */}
        <div className="px-4 md:px-8 pb-8 flex-grow overflow-hidden flex flex-col mt-2">
          <div className="bg-white rounded-lg shadow-sm border border-line flex-grow overflow-auto">
            <table className={`${tab.tabela} min-w-[1000px]`}>
              <thead className="sticky top-0 z-10">
                <tr className={tab.cabecalho}>
                  <th className={`${tab.th} border-b-2 border-line w-20`}>Data OP</th>
                  <th className={`${tab.th} border-b-2 border-line w-16`}>Nº OP</th>
                  <th className={`${tab.th} border-b-2 border-line min-w-[120px] max-w-[135px]`}>OS / Evento / Período</th>
                  <th className={`${tab.th} border-b-2 border-line w-28`}>Solicitante</th>
                  <th className={`${tab.th} border-b-2 border-line min-w-[100px] max-w-[115px]`}>Cliente</th>
                  <th className={`${tab.th} border-b-2 border-line min-w-[130px] max-w-[150px]`}>Descrição Resumida</th>
                  <th className={`${tab.th} border-b-2 border-line min-w-[110px] max-w-[130px]`}>Favorecido</th>
                  <th className={`${tab.th} border-b-2 border-line w-24`}>Valor Total</th>
                  <th className={`${tab.th} border-b-2 border-line w-20`}>Vencimento</th>
                  <th className={`${tab.th} border-b-2 border-line w-20`}>Status</th>
                  <th className={`${tab.th} border-b-2 border-line w-32 text-center`}>Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {loading ? (
                  <tr><td colSpan={11} className="text-center py-12 text-subtle font-semibold text-sm">Carregando registros do banco de dados...</td></tr>
                ) : opsFiltradas.length === 0 ? (
                  <tr><td colSpan={11} className="text-center py-12 text-subtle font-semibold text-sm">Nenhuma Ordem de Pagamento encontrada.</td></tr>
                ) : (
                  opsFiltradas.map((op) => {
                    const statusAtual = op.status;
                    return (
                      <tr key={op.id} className="hover:bg-surface-alt transition-colors">
                        <td className="px-3 py-2.5 font-semibold text-subtle whitespace-nowrap">{formatarData(op.data_criacao)}</td>
                        <td className="px-3 py-2.5 font-bold text-navy">#{op.numero_op}</td>
                        <td className="px-3 py-2.5">
                          <div className="whitespace-nowrap mb-1">
                            <span className="bg-sky-100 text-sky-700 font-semibold px-2 py-1 rounded-md text-xs mr-1.5 inline-block">{op.os_numero || 'S/N'}</span>
                            {((op.file_urls && op.file_urls.length > 0) ? op.file_urls : (op.file_url ? [op.file_url] : [])).map((url, i, arr) => (
                              <a key={i} href={url} target="_blank" rel="noreferrer" className="text-base hover:scale-110 transition-transform inline-block mr-0.5" title={arr.length > 1 ? `Ver Comprovante ${i + 1} de ${arr.length}` : 'Ver Comprovante'}><Icone emoji="📎" /></a>
                            ))}
                          </div>
                          <div className="text-xs text-muted font-semibold truncate max-w-[120px]" title={op.os_evento}>{op.os_evento || '—'}</div>
                          <div className="text-xs text-subtle truncate max-w-[120px]" title={op.os_periodo}>{op.os_periodo || '—'}</div>
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-accent truncate max-w-[110px]" title={op.responsavel_nome}>{op.responsavel_nome}</td>
                        <td className="px-3 py-2.5 font-semibold truncate max-w-[115px]" title={op.os_cliente}>{op.os_cliente}</td>
                        <td className="px-3 py-2.5">
                          <div className="truncate max-w-[150px] font-semibold text-muted mb-1">
                            {op.itens && op.itens.length > 0 ? op.itens[0].descricao : 'Sem descrição'}
                          </div>
                          <button onClick={() => setModalDetalhes({ open: true, op })} className="text-[9px] font-bold text-accent hover:underline">
                            Ver Detalhes ({op.itens?.length || 0})
                          </button>
                        </td>
                        <td className="px-3 py-2.5 font-semibold truncate max-w-[130px]" title={op.empresa_recebedora}>{op.empresa_recebedora}</td>
                        <td className="px-3 py-2.5 font-bold text-navy whitespace-nowrap">{formatarMoeda(op.total_geral)}</td>
                        <td className="px-3 py-2.5 font-semibold text-red-500 whitespace-nowrap">{formatarData(op.data_vencimento)}</td>
                        <td className="px-3 py-2.5">
                          <span className={`px-2 py-1 rounded-full text-[9px] font-bold tracking-wider whitespace-nowrap ${statusAtual.includes('ASSINADO') ? 'bg-purple-100 text-purple-700 border border-purple-200' : statusAtual === 'PAGO' ? 'bg-green-100 text-green-700 border border-green-200' : statusAtual === 'REPROVADA' ? 'bg-red-100 text-red-700 border border-red-200' : 'bg-amber-100 text-amber-700 border border-amber-200'}`}>
                            {statusAtual}
                          </span>
                          {statusAtual === 'PENDENTE' && op.aguardando_cobranca && (
                            <span title="OP de sublocação: aguardando a cobrança formal do fornecedor. Confira (📨) antes de pagar — só então entra em lote e libera o BV da OS." className="block mt-1 px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider whitespace-nowrap bg-sky-100 text-sky-700 border border-sky-200">
                              <Icone emoji="📨" /> Aguardando cobrança
                            </span>
                          )}
                          {op.cobranca_conferida_em && (
                            <span title={`Cobrança conferida por ${op.cobranca_conferida_por || '—'} em ${formatarData(op.cobranca_conferida_em)}`} className="block mt-1 px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider whitespace-nowrap bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Icone emoji="✔" /> Cobrança conferida
                            </span>
                          )}
                          {op.alerta_vencimento && statusAtual !== 'REPROVADA' && (
                            <span title={op.alerta_vencimento} className="block mt-1 px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider whitespace-nowrap bg-red-50 text-red-700 border border-red-200">
                              <Icone emoji="⚠" /> Vence antes do recebimento
                            </span>
                          )}
                          {statusAtual === 'PENDENTE' && op.pago_em && (
                            <span title={`Enviado via Pix pelo lote do Financeiro em ${formatarData(op.pago_em)} — aguardando confirmação bancária, ainda não baixado como pago.`} className="block mt-1 px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider whitespace-nowrap bg-blue-100 text-blue-700 border border-blue-200">
                              <Icone emoji="📡" /> Enviado via Pix
                            </span>
                          )}
                        </td>

                        {/* Ações Inteligentes e Modulares — ícones lado a lado em vez de
                            botões de texto empilhados, pra caber sem estourar a largura */}
                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-center gap-1 flex-wrap">
                            {statusAtual === 'PENDENTE' ? (
                              <>
                                {op.aguardando_cobranca ? (
                                  <button onClick={() => conferirCobranca(op)} title="Cobrança do fornecedor recebida e conferida" className={`${botaoCls('primario', 'md')} w-8 justify-center shrink-0`}>
                                    <Icone emoji="📨" />
                                  </button>
                                ) : (
                                  <button onClick={() => confirmarBaixa(op.id, op.os_numero)} title="Baixar OP" className={`${botaoCls('sucesso', 'md')} w-8 justify-center shrink-0`}>
                                    <Icone emoji="✅" />
                                  </button>
                                )}
                                <button onClick={() => reprovarOP(op)} title="Reprovar OP" className={`${botaoCls('perigo', 'md')} w-8 justify-center shrink-0`}>
                                  <Icone emoji="❌" />
                                </button>
                              </>
                            ) : statusAtual === 'REPROVADA' ? (
                              <>
                                <span title="Reprovada" className="w-8 h-8 flex items-center justify-center bg-red-50 text-red-600 rounded shrink-0"><Icone emoji="❌" /></span>
                                <button onClick={() => reabrirOP(op)} title="Reabrir OP (volta pra Pendente)" className={`${botaoCls('secundario', 'md')} w-8 justify-center shrink-0`}>
                                  ↺
                                </button>
                              </>
                            ) : (
                              <span title="Pago" className="w-8 h-8 flex items-center justify-center bg-green-50 text-green-600 rounded shrink-0"><Icone emoji="✅" /></span>
                            )}

                            <button onClick={() => setModalRecibo({ open: true, op })} disabled={statusAtual === 'REPROVADA'} title={statusAtual === 'REPROVADA' ? 'OP reprovada — sem ações disponíveis' : 'Gerar Recibo'} className={`${botaoCls('secundario', 'md')} w-8 justify-center shrink-0`}>
                              <Icone emoji="📄" />
                            </button>

                            <BotaoLinkAssinatura opId={op.id} disabled={statusAtual === 'REPROVADA'} />

                            {op.recibo_url && (
                              statusAtual === 'REPROVADA' ? (
                                <span title="OP reprovada — sem ações disponíveis" className="w-8 h-8 flex items-center justify-center bg-purple-50 border border-purple-100 text-purple-300 rounded shrink-0 opacity-40 cursor-not-allowed"><Icone emoji="👁️" /></span>
                              ) : (
                                <a href={op.recibo_url} target="_blank" rel="noreferrer" title="Ver Assinatura" className="w-8 h-8 flex items-center justify-center bg-purple-100 hover:bg-purple-200 border border-purple-300 text-purple-700 rounded transition-colors shadow-sm shrink-0">
                                  <Icone emoji="👁️" />
                                </a>
                              )
                            )}

                            <button onClick={() => dispararReenvio(op)} disabled={statusAtual === 'REPROVADA'} title={statusAtual === 'REPROVADA' ? 'OP reprovada — sem ações disponíveis' : 'Reenviar'} className="w-8 h-8 flex items-center justify-center bg-orange-50 hover:bg-orange-100 border border-orange-200 text-orange-600 rounded transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-orange-50">
                              <Icone emoji="🔄" />
                            </button>

                            {statusAtual === 'REPROVADA' ? (
                              op.p2s_conta_pagar_oid && (
                                <span title="Já enviado pro PrimeStart" className="w-8 h-8 flex items-center justify-center bg-blue-50 text-blue-600 rounded shrink-0 opacity-40"><Icone emoji="🏦" /></span>
                              )
                            ) : op.p2s_conta_pagar_oid ? (
                              <span title="Já enviado pro PrimeStart" className="w-8 h-8 flex items-center justify-center bg-blue-50 text-blue-600 rounded shrink-0"><Icone emoji="🏦" /></span>
                            ) : (
                              <button onClick={() => enviarParaPrimeStart(op)} title="Enviar pro PrimeStart (cria Conta a Pagar)" className={`${botaoCls('secundario', 'md')} w-8 justify-center shrink-0`}>
                                <Icone emoji="🏦" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal: Detalhes dos Itens */}
        {modalDetalhes.open && modalDetalhes.op && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
              <div className="bg-navy p-5 flex justify-between items-center text-white">
                <h3 className="font-bold text-sm">Detalhes da OP: #{modalDetalhes.op.numero_op} - OS: {modalDetalhes.op.os_numero}</h3>
                <button onClick={() => setModalDetalhes({ open: false, op: null })} className="text-white hover:text-red-400 text-2xl leading-none">&times;</button>
              </div>
              <div className="p-6 overflow-y-auto">
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6 bg-surface-alt p-4 rounded-lg border border-line">
                  <div><span className="block text-[10px] uppercase text-muted font-semibold">Natureza</span><strong className="text-xs">{modalDetalhes.op.natureza_pagamento}</strong></div>
                  <div><span className="block text-[10px] uppercase text-muted font-semibold">Favorecido</span><strong className="text-xs truncate block" title={modalDetalhes.op.empresa_recebedora}>{modalDetalhes.op.empresa_recebedora}</strong></div>
                  <div><span className="block text-[10px] uppercase text-muted font-semibold">Pagamento</span><strong className="text-xs">{modalDetalhes.op.tipo_pagamento}</strong></div>
                </div>
                <h4 className="text-xs font-bold text-navy mb-3 border-b border-line pb-2">Itens Solicitados</h4>
                <div className="space-y-2">
                  {modalDetalhes.op.itens?.map((it, idx) => (
                    <div key={idx} className="flex justify-between items-center bg-white border border-line p-3 rounded-lg text-xs">
                      <span className="flex-grow font-semibold text-ink uppercase">{it.descricao} <span className="text-subtle font-normal">(x{it.qtd})</span></span>
                      <strong className="w-24 text-right text-accent">{formatarMoeda(it.total)}</strong>
                    </div>
                  ))}
                </div>
              </div>
              <div className="bg-surface-alt p-5 border-t border-line flex justify-between items-center">
                <span className="text-xs font-semibold text-muted uppercase">Valor Total a Pagar</span>
                <span className="text-2xl font-bold text-navy">{formatarMoeda(modalDetalhes.op.total_geral)}</span>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Preview do Recibo */}
        {modalRecibo.open && modalRecibo.op && (
          <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
            <div className="bg-gray-100 rounded-xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[95vh]">
              <div className="bg-navy p-4 flex justify-between items-center text-white flex-shrink-0">
                <h3 className="font-bold text-sm"><Icone emoji="📄" /> Gerador de Recibo de Pagamento</h3>
                <div className="flex gap-3">
                  <button onClick={() => window.print()} className={botaoCls('sucesso', 'sm')}>
                    <Icone emoji="🖨️" /> Imprimir Recibo
                  </button>
                  <button onClick={() => setModalRecibo({ open: false, op: null })} className="bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-lg text-[11px] font-semibold">
                    Fechar
                  </button>
                </div>
              </div>
              <div className="p-6 overflow-y-auto flex justify-center bg-gray-200">
                <div className="bg-white shadow-xl">
                  {renderReciboLayout(modalRecibo.op)}
                </div>
              </div>
            </div>
          </div>
        )}

        <DialogOP dialog={dialog} onClose={() => setDialog(d => ({ ...d, open: false }))} />
      </div>

      {/* Visão de Impressão (Fica ativa estritamente na folha do papel) */}
      {modalRecibo.open && modalRecibo.op && (
        <div className="hidden print:block bg-white w-full h-full text-black font-sans">
          {renderReciboLayout(modalRecibo.op)}
        </div>
      )}
    </>
  );
}
