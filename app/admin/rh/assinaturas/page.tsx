"use client";

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Analytics } from "@vercel/analytics/next";
import
  {
    listarAssinaturasAction, consultarAssinaturaAction, enviarDocumentoAvulsoAction,
    listarFuncionariosAtivosAction, baixarAssinadoAction,
    cancelarAssinaturaAction
  } from '../actions/actions-assinatura';
import { listarAssinaturasRescisaoAction } from '../actions/actions-rescisao';
import { listarAssinaturas13Action } from '../actions/actions-decimo-terceiro';
import { listarAssinaturasFeriasAction } from '../actions/actions-ferias-pagamento';
import logoColorido from '../../../../app/imgs/logo.png';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import AssinaturasPorColaborador from './AssinaturasPorColaborador';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface Assinatura {
  id: number;
  funcionario_nome: string;
  funcionario_id?: string | null;
  mes_referencia: string;
  cpf: string | null;
  autentique_doc_id: string | null;
  link_assinatura: string | null;
  status: string;
  sandbox: boolean;
  arquivo_assinado: string | null;
  enviado_por: string | null;
  enviado_em: string | null;
  visualizado_em: string | null;
  assinado_em: string | null;
  titulo_avulso?: string | null;
  // Vem do select(*) da action; as actions já restringem por empresa no servidor,
  // este campo é para o filtro visual e o selo na lista.
  empresa_id?: number | null;
}

const formatarMesAnoBR = (iso: string) => { if (!iso) return ''; const [a, m] = iso.split('-'); return `${m}/${a}`; };
const dataHora = (iso: string | null) => iso ? new Date(iso).toLocaleString('pt-BR') : '—';

const STATUS_INFO: Record<string, { label: string; cor: string; bg: string; icone: string }> = {
  ENVIADO:     { label: 'Enviado',     cor: '#4F46E5', bg: '#EEF2FF', icone: '📤' },
  VISUALIZADO: { label: 'Visualizado', cor: '#2563EB', bg: '#EFF6FF', icone: '👁' },
  ASSINADO:    { label: 'Assinado',    cor: '#16A34A', bg: '#F0FDF4', icone: '✅' },
  REJEITADO:   { label: 'Rejeitado',   cor: '#DC2626', bg: '#FEF2F2', icone: '✖' },
  PENDENTE:    { label: 'Pendente',    cor: '#64748B', bg: '#F8FAFC', icone: '⏳' },
  CANCELADO:   { label: 'Cancelado',   cor: '#94A3B8', bg: '#F1F5F9', icone: '🚫' },
};

export default function AssinaturasPage() {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();
  const { usuarioAtual, emailUsuario, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });
  const [aba, setAba] = useState<'HOLERITES' | 'RESCISAO' | 'DECIMO_TERCEIRO' | 'FERIAS' | 'COLABORADOR'>('HOLERITES');
  // ?aba=colaborador&funcionario=<id> — atalho "Ver assinaturas" da Ficha do Funcionário
  const [funcionarioInicial, setFuncionarioInicial] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if ((p.get('aba') || '').toLowerCase() === 'colaborador') {
      setFuncionarioInicial(p.get('funcionario'));
      setAba('COLABORADOR');
    }
  }, []);

  const [loading, setLoading] = useState(true);
  const [assinaturas, setAssinaturas] = useState<Assinatura[]>([]);
  const [atualizando, setAtualizando] = useState<string | null>(null);
  const [baixandoAssinado, setBaixandoAssinado] = useState<string | null>(null);
  const [atualizandoTodas, setAtualizandoTodas] = useState<string | null>(null); // progresso "3/12"
  const [filtro, setFiltro] = useState<'TODOS' | 'ENVIADO' | 'VISUALIZADO' | 'ASSINADO' | 'REJEITADO' | 'CANCELADO'>('TODOS');
  const [cancelando, setCancelando] = useState<string | null>(null);
  // Empresa: as actions já cortam o que o usuário não pode ver (servidor). Aqui é
  // só a escolha dele dentro do que sobrou — mesmo padrão de /admin/rh/holerite.
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [filtroEmpresa, setFiltroEmpresa] = useState<string>('TODAS');

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(data || []);

      if (ehAdministradorGlobal(permissaoBruta)) { setEmpresasPermitidas(null); return; }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  const nomeEmpresa = (id: number | null | undefined) =>
    id == null ? 'Sem empresa' : (empresasCatalogo.find(e => e.id === id)?.nome || 'Empresa removida');

  const daEmpresaEscolhida = (a: Assinatura) =>
    filtroEmpresa === 'TODAS' || String(a.empresa_id) === filtroEmpresa;

  // Filtro por colaborador — um por aba ('' = todos), já que a lista de
  // nomes de cada aba é diferente (quem tem holerite ≠ quem tem rescisão).
  const [filtroFuncionario, setFiltroFuncionario] = useState('');
  const [filtroFuncionarioRescisao, setFiltroFuncionarioRescisao] = useState('');
  const nomesUnicos = (lista: Assinatura[]) =>
    [...new Set(lista.filter(daEmpresaEscolhida).map(a => a.funcionario_nome).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));


  // ==========================================================================
  // ABA RESCISÃO — mesmo mecanismo de assinatura (folha_holerite_assinaturas),
  // só que sem recorte de mês: cada rescisão tem seu próprio marcador
  // (RESCISAO-{id}), então lista tudo de uma vez e linka de volta pra tela
  // de detalhe da rescisão.
  // ==========================================================================
  const [assinaturasRescisao, setAssinaturasRescisao] = useState<(Assinatura & { rescisaoId: number | null })[]>([]);
  const [loadingRescisao, setLoadingRescisao] = useState(true);
  const [atualizandoRescisao, setAtualizandoRescisao] = useState<string | null>(null);
  const [baixandoRescisao, setBaixandoRescisao] = useState<string | null>(null);
  const [filtroRescisao, setFiltroRescisao] = useState<'TODOS' | 'ENVIADO' | 'VISUALIZADO' | 'ASSINADO' | 'REJEITADO' | 'CANCELADO'>('TODOS');
  const [cancelandoRescisao, setCancelandoRescisao] = useState<string | null>(null);

  const carregarRescisoes = async () => {
    setLoadingRescisao(true);
    try {
      const res = await listarAssinaturasRescisaoAction(accessToken);
      if (!res.ok) throw new Error(res.erro);
      setAssinaturasRescisao(res.info.assinaturas);
    } catch (e: any) {
      toast('Erro ao carregar assinaturas de rescisão: ' + e.message, 'error');
    } finally {
      setLoadingRescisao(false);
    }
  };

  useEffect(() => { if (accessToken) carregarRescisoes(); }, [accessToken]);

  const atualizarStatusRescisao = async (a: Assinatura) => {
    setAtualizandoRescisao(a.funcionario_nome);
    try {
      const res = await consultarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregarRescisoes();
    } catch (e: any) {
      toast('Erro ao atualizar status: ' + e.message, 'error');
    } finally {
      setAtualizandoRescisao(null);
    }
  };

  const cancelarEnvioRescisao = async (a: Assinatura) => {
    if (!(await confirmar(`Cancelar o envio do TRCT de ${a.funcionario_nome}?\n\n` +
      `O link de assinatura deixa de funcionar e o registro fica marcado como CANCELADO (não é apagado).`))) return;
    setCancelandoRescisao(a.funcionario_nome);
    try {
      const res = await cancelarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia, canceladoPor: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast('Envio cancelado.', 'success');
      carregarRescisoes();
    } catch (e: any) {
      toast('Erro ao cancelar: ' + e.message, 'error');
    } finally {
      setCancelandoRescisao(null);
    }
  };

  const abrirAssinadoRescisao = async (a: Assinatura) => {
    setBaixandoRescisao(a.funcionario_nome);
    try {
      const res = await baixarAssinadoAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      toast('Erro ao abrir o documento assinado: ' + e.message, 'error');
    } finally {
      setBaixandoRescisao(null);
    }
  };

  const doFuncionarioRescisao = (a: Assinatura) => !filtroFuncionarioRescisao || a.funcionario_nome === filtroFuncionarioRescisao;
  const nomesRescisao = useMemo(() => nomesUnicos(assinaturasRescisao), [assinaturasRescisao, filtroEmpresa]);

  const filtradasRescisao = useMemo(() =>
    assinaturasRescisao.filter(daEmpresaEscolhida).filter(doFuncionarioRescisao).filter(a => filtroRescisao === 'TODOS' || a.status === filtroRescisao),
    [assinaturasRescisao, filtroRescisao, filtroEmpresa, filtroFuncionarioRescisao]);

  const contagemRescisao = useMemo(() => {
    const daEmpresa = assinaturasRescisao.filter(daEmpresaEscolhida).filter(doFuncionarioRescisao);
    const c = { total: daEmpresa.length, ENVIADO: 0, VISUALIZADO: 0, ASSINADO: 0, REJEITADO: 0, CANCELADO: 0 };
    daEmpresa.forEach(a => { if (a.status in c) (c as any)[a.status]++; });
    return c;
  }, [assinaturasRescisao, filtroEmpresa, filtroFuncionarioRescisao]);
  // Selo vermelho da aba: só o que ainda precisa de atenção (aguardando ou
  // visualizado, mas não assinado ainda) — contagemRescisao.total conta TUDO
  // que já foi enviado, inclusive o que já foi assinado, então usava o
  // selo pra mostrar rescisão pendente mesmo com tudo já assinado.
  const contagemRescisaoPendentes = contagemRescisao.ENVIADO + contagemRescisao.VISUALIZADO;

  // ==========================================================================
  // ABA 13º SALÁRIO — mesmo mecanismo, marcador sintético "13-{ano}-P{parcela}"
  // (ver actions-decimo-terceiro.ts). Cada linha é UMA PARCELA (um 13º fechado
  // pode aparecer como até 2 linhas: 1ª e 2ª parcela, cada uma com seu próprio
  // envio/status).
  // ==========================================================================
  type AssinaturaDecimo13 = Assinatura & { ano13: number | null; parcela13: number | null; decimoTerceiroId: number | null };
  const [assinaturasDecimo13, setAssinaturasDecimo13] = useState<AssinaturaDecimo13[]>([]);
  const [loadingDecimo13, setLoadingDecimo13] = useState(true);
  const [atualizandoDecimo13, setAtualizandoDecimo13] = useState<string | null>(null);
  const [baixandoDecimo13, setBaixandoDecimo13] = useState<string | null>(null);
  const [cancelandoDecimo13, setCancelandoDecimo13] = useState<string | null>(null);
  const [filtroDecimo13, setFiltroDecimo13] = useState<'TODOS' | 'ENVIADO' | 'VISUALIZADO' | 'ASSINADO' | 'REJEITADO' | 'CANCELADO'>('TODOS');
  const [filtroFuncionarioDecimo13, setFiltroFuncionarioDecimo13] = useState('');

  const carregarDecimo13 = async () => {
    setLoadingDecimo13(true);
    try {
      const res = await listarAssinaturas13Action(accessToken);
      if (!res.ok) throw new Error(res.erro);
      setAssinaturasDecimo13(res.info.assinaturas);
    } catch (e: any) {
      toast('Erro ao carregar assinaturas do 13º: ' + e.message, 'error');
    } finally {
      setLoadingDecimo13(false);
    }
  };

  useEffect(() => { if (accessToken) carregarDecimo13(); }, [accessToken]);

  const chaveLinha = (a: AssinaturaDecimo13) => `${a.funcionario_nome}::${a.ano13}::${a.parcela13}`;

  const atualizarStatusDecimo13 = async (a: AssinaturaDecimo13) => {
    setAtualizandoDecimo13(chaveLinha(a));
    try {
      const res = await consultarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregarDecimo13();
    } catch (e: any) {
      toast('Erro ao atualizar status: ' + e.message, 'error');
    } finally {
      setAtualizandoDecimo13(null);
    }
  };

  const cancelarEnvioDecimo13 = async (a: AssinaturaDecimo13) => {
    if (!(await confirmar(`Cancelar o envio da ${a.parcela13}ª parcela do 13º (${a.ano13}) de ${a.funcionario_nome}?\n\n` +
      `O link de assinatura deixa de funcionar e o registro fica marcado como CANCELADO (não é apagado).`))) return;
    setCancelandoDecimo13(chaveLinha(a));
    try {
      const res = await cancelarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia, canceladoPor: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast('Envio cancelado.', 'success');
      carregarDecimo13();
    } catch (e: any) {
      toast('Erro ao cancelar: ' + e.message, 'error');
    } finally {
      setCancelandoDecimo13(null);
    }
  };

  const abrirAssinadoDecimo13 = async (a: AssinaturaDecimo13) => {
    setBaixandoDecimo13(chaveLinha(a));
    try {
      const res = await baixarAssinadoAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      toast('Erro ao abrir o documento assinado: ' + e.message, 'error');
    } finally {
      setBaixandoDecimo13(null);
    }
  };

  const doFuncionarioDecimo13 = (a: AssinaturaDecimo13) => !filtroFuncionarioDecimo13 || a.funcionario_nome === filtroFuncionarioDecimo13;
  const nomesDecimo13 = useMemo(() => nomesUnicos(assinaturasDecimo13), [assinaturasDecimo13, filtroEmpresa]);

  const filtradasDecimo13 = useMemo(() =>
    assinaturasDecimo13.filter(daEmpresaEscolhida).filter(doFuncionarioDecimo13).filter(a => filtroDecimo13 === 'TODOS' || a.status === filtroDecimo13),
    [assinaturasDecimo13, filtroDecimo13, filtroEmpresa, filtroFuncionarioDecimo13]);

  const contagemDecimo13 = useMemo(() => {
    const daEmpresa = assinaturasDecimo13.filter(daEmpresaEscolhida).filter(doFuncionarioDecimo13);
    const c = { total: daEmpresa.length, ENVIADO: 0, VISUALIZADO: 0, ASSINADO: 0, REJEITADO: 0, CANCELADO: 0 };
    daEmpresa.forEach(a => { if (a.status in c) (c as any)[a.status]++; });
    return c;
  }, [assinaturasDecimo13, filtroEmpresa, filtroFuncionarioDecimo13]);
  const contagemDecimo13Pendentes = contagemDecimo13.ENVIADO + contagemDecimo13.VISUALIZADO;

  // ↻ Atualizar Todas (13º): consulta na Autentique, uma por vez, as
  // pendentes (Enviado/Visualizado) da empresa e do colaborador filtrados.
  const [atualizandoTodasDecimo13, setAtualizandoTodasDecimo13] = useState<string | null>(null); // progresso "3/12"
  const atualizarTodasDecimo13 = async () => {
    const pendentes = assinaturasDecimo13.filter(daEmpresaEscolhida).filter(doFuncionarioDecimo13)
      .filter(a => a.status === 'ENVIADO' || a.status === 'VISUALIZADO');
    if (pendentes.length === 0) { toast('Não há assinaturas do 13º pendentes para atualizar.', 'info'); return; }
    const mudancas: string[] = [];
    const falhas: string[] = [];
    try {
      for (let i = 0; i < pendentes.length; i++) {
        const a = pendentes[i];
        setAtualizandoTodasDecimo13(`${i + 1}/${pendentes.length}`);
        const rotulo = `${a.funcionario_nome} (${a.parcela13}ª parcela ${a.ano13})`;
        try {
          const res = await consultarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
          if (!res.ok) { falhas.push(`${rotulo}: ${res.erro}`); continue; }
          if (res.info?.status && res.info.status !== a.status) mudancas.push(`${rotulo}: ${a.status} → ${res.info.status}`);
        } catch (e: any) {
          falhas.push(`${rotulo}: ${e.message}`);
        }
      }
      toast(
        `${pendentes.length - falhas.length} de ${pendentes.length} assinatura(s) do 13º consultada(s).` +
        (mudancas.length ? `\n\nMudanças:\n${mudancas.join('\n')}` : '\n\nNenhuma mudança de status desde a última consulta.') +
        (falhas.length ? `\n\nNão consultadas (${falhas.length}):\n${falhas.join('\n')}` : ''),
        falhas.length ? 'error' : 'success'
      );
      carregarDecimo13();
    } finally {
      setAtualizandoTodasDecimo13(null);
    }
  };

  // ==========================================================================
  // ABA FÉRIAS — mesmo mecanismo da aba 13º (pedido de 2026-12-11). Marcadores
  // "FERIAS-{id}" (Via Empresa, um por período de gozo) e
  // "FERIAS-CONTAB-{ano}" (Via Contabilidade, aviso + recibo do ano).
  // ==========================================================================
  type AssinaturaFerias = Assinatura & { viaFerias: 'EMPRESA' | 'CONTABILIDADE' | null; feriasId: number | null; anoFerias: number | null; gozoInicio: string | null; gozoFim: string | null };
  const [assinaturasFerias, setAssinaturasFerias] = useState<AssinaturaFerias[]>([]);
  const [loadingFerias, setLoadingFerias] = useState(true);
  const [atualizandoFerias, setAtualizandoFerias] = useState<string | null>(null);
  const [baixandoFerias, setBaixandoFerias] = useState<string | null>(null);
  const [cancelandoFerias, setCancelandoFerias] = useState<string | null>(null);
  const [filtroFerias, setFiltroFerias] = useState<'TODOS' | 'ENVIADO' | 'VISUALIZADO' | 'ASSINADO' | 'REJEITADO' | 'CANCELADO'>('TODOS');
  const [filtroFuncionarioFerias, setFiltroFuncionarioFerias] = useState('');

  const carregarFerias = async () => {
    setLoadingFerias(true);
    try {
      const res = await listarAssinaturasFeriasAction(accessToken);
      if (!res.ok) throw new Error(res.erro);
      setAssinaturasFerias(res.info.assinaturas);
    } catch (e: any) {
      toast('Erro ao carregar assinaturas de férias: ' + e.message, 'error');
    } finally {
      setLoadingFerias(false);
    }
  };

  useEffect(() => { if (accessToken) carregarFerias(); }, [accessToken]);

  const chaveLinhaFerias = (a: AssinaturaFerias) => `${a.funcionario_nome}::${a.mes_referencia}`;
  const dataCurta = (iso: string | null) => iso ? iso.split('-').reverse().join('/') : '—';
  const rotuloFerias = (a: AssinaturaFerias) => a.viaFerias === 'CONTABILIDADE'
    ? `Férias ${a.anoFerias ?? ''} — Via Contabilidade (aviso + recibo)`
    : a.gozoInicio
      ? `Férias — Via Empresa · gozo ${dataCurta(a.gozoInicio)} a ${dataCurta(a.gozoFim)}`
      : 'Férias — Via Empresa';

  const atualizarStatusFerias = async (a: AssinaturaFerias) => {
    setAtualizandoFerias(chaveLinhaFerias(a));
    try {
      const res = await consultarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregarFerias();
    } catch (e: any) {
      toast('Erro ao atualizar status: ' + e.message, 'error');
    } finally {
      setAtualizandoFerias(null);
    }
  };

  const cancelarEnvioFerias = async (a: AssinaturaFerias) => {
    if (!(await confirmar(`Cancelar o envio de "${rotuloFerias(a)}" de ${a.funcionario_nome}?\n\n` +
      `O link de assinatura deixa de funcionar e o registro fica marcado como CANCELADO (não é apagado).`))) return;
    setCancelandoFerias(chaveLinhaFerias(a));
    try {
      const res = await cancelarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia, canceladoPor: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast('Envio cancelado.', 'success');
      carregarFerias();
    } catch (e: any) {
      toast('Erro ao cancelar: ' + e.message, 'error');
    } finally {
      setCancelandoFerias(null);
    }
  };

  const abrirAssinadoFerias = async (a: AssinaturaFerias) => {
    setBaixandoFerias(chaveLinhaFerias(a));
    try {
      const res = await baixarAssinadoAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      toast('Erro ao abrir o documento assinado: ' + e.message, 'error');
    } finally {
      setBaixandoFerias(null);
    }
  };

  const doFuncionarioFerias = (a: AssinaturaFerias) => !filtroFuncionarioFerias || a.funcionario_nome === filtroFuncionarioFerias;
  const nomesFerias = useMemo(() => nomesUnicos(assinaturasFerias), [assinaturasFerias, filtroEmpresa]);

  const filtradasFerias = useMemo(() =>
    assinaturasFerias.filter(daEmpresaEscolhida).filter(doFuncionarioFerias).filter(a => filtroFerias === 'TODOS' || a.status === filtroFerias),
    [assinaturasFerias, filtroFerias, filtroEmpresa, filtroFuncionarioFerias]);

  const contagemFerias = useMemo(() => {
    const daEmpresa = assinaturasFerias.filter(daEmpresaEscolhida).filter(doFuncionarioFerias);
    const c = { total: daEmpresa.length, ENVIADO: 0, VISUALIZADO: 0, ASSINADO: 0, REJEITADO: 0, CANCELADO: 0 };
    daEmpresa.forEach(a => { if (a.status in c) (c as any)[a.status]++; });
    return c;
  }, [assinaturasFerias, filtroEmpresa, filtroFuncionarioFerias]);
  const contagemFeriasPendentes = contagemFerias.ENVIADO + contagemFerias.VISUALIZADO;

  // ↻ Atualizar Todas (Férias): consulta na Autentique, uma por vez, as
  // pendentes (Enviado/Visualizado) da empresa e do colaborador filtrados.
  const [atualizandoTodasFerias, setAtualizandoTodasFerias] = useState<string | null>(null);
  const atualizarTodasFerias = async () => {
    const pendentes = assinaturasFerias.filter(daEmpresaEscolhida).filter(doFuncionarioFerias)
      .filter(a => a.status === 'ENVIADO' || a.status === 'VISUALIZADO');
    if (pendentes.length === 0) { toast('Não há assinaturas de férias pendentes para atualizar.', 'info'); return; }
    const mudancas: string[] = [];
    const falhas: string[] = [];
    try {
      for (let i = 0; i < pendentes.length; i++) {
        const a = pendentes[i];
        setAtualizandoTodasFerias(`${i + 1}/${pendentes.length}`);
        const rotulo = `${a.funcionario_nome} (${rotuloFerias(a)})`;
        try {
          const res = await consultarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
          if (!res.ok) { falhas.push(`${rotulo}: ${res.erro}`); continue; }
          if (res.info?.status && res.info.status !== a.status) mudancas.push(`${rotulo}: ${a.status} → ${res.info.status}`);
        } catch (e: any) {
          falhas.push(`${rotulo}: ${e.message}`);
        }
      }
      toast(
        `${pendentes.length - falhas.length} de ${pendentes.length} assinatura(s) de férias consultada(s).` +
        (mudancas.length ? `\n\nMudanças:\n${mudancas.join('\n')}` : '\n\nNenhuma mudança de status desde a última consulta.') +
        (falhas.length ? `\n\nNão consultadas (${falhas.length}):\n${falhas.join('\n')}` : ''),
        falhas.length ? 'error' : 'success'
      );
      carregarFerias();
    } finally {
      setAtualizandoTodasFerias(null);
    }
  };

  // Upload avulso
  const [mostrarUpload, setMostrarUpload] = useState(false);
  const [funcionarios, setFuncionarios] = useState<{ nome_completo: string; cpf: string | null }[]>([]);
  const [avulsoFunc, setAvulsoFunc] = useState('');
  const [avulsoTitulo, setAvulsoTitulo] = useState('');
  const [avulsoArquivo, setAvulsoArquivo] = useState<File | null>(null);
  const [avulsoSandbox, setAvulsoSandbox] = useState(true);
  const [enviandoAvulso, setEnviandoAvulso] = useState(false);
  const avulsoFileRef = useRef<HTMLInputElement>(null);


  const [mesReferencia, setMesReferencia] = useState(() => {
    const h = new Date();
    const comp = new Date(h.getFullYear(), h.getMonth() - 1, 1);
    return `${comp.getFullYear()}-${String(comp.getMonth() + 1).padStart(2, '0')}`;
  });

  useEffect(() => { if (accessToken) carregar(mesReferencia); }, [mesReferencia, accessToken]);

  const carregar = async (mes: string) => {
    setLoading(true);
    try {
      const res = await listarAssinaturasAction({ mesReferencia: mes }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setAssinaturas(res.info.assinaturas);
    } catch (e: any) {
      toast('Erro ao carregar assinaturas: ' + e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const atualizarStatus = async (a: Assinatura) => {
    setAtualizando(a.funcionario_nome);
    try {
      const res = await consultarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregar(mesReferencia);
    } catch (e: any) {
      toast('Erro ao atualizar status: ' + e.message, 'error');
    } finally {
      setAtualizando(null);
    }
  };

  const cancelarEnvio = async (a: Assinatura) => {
    if (!(await confirmar(`Cancelar o envio de "${a.titulo_avulso || 'Holerite'}" para ${a.funcionario_nome}?\n\n` +
      `O link de assinatura deixa de funcionar e o registro fica marcado como CANCELADO (não é apagado).\n` +
      `Você pode enviar um novo documento para este funcionário depois.`))) return;
    setCancelando(a.funcionario_nome);
    try {
      const res = await cancelarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia, canceladoPor: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast('Envio cancelado.', 'success');
      carregar(mesReferencia);
    } catch (e: any) {
      toast('Erro ao cancelar: ' + e.message, 'error');
    } finally {
      setCancelando(null);
    }
  };

  // ↻ Atualizar Todas (Holerites) — mesmo modelo do 13º (pedido de
  // 2026-12-03): consulta na Autentique, uma por vez, só as que faltam
  // assinar (Enviado/Visualizado) da empresa e do colaborador filtrados; o
  // botão mostra quantas são. Antes o servidor consultava todas as pendentes
  // do mês de uma vez, ignorando os filtros e sem mostrar a quantidade.
  const atualizarTodas = async () => {
    const pendentes = assinaturas.filter(daEmpresaEscolhida).filter(doFuncionario)
      .filter(a => a.status === 'ENVIADO' || a.status === 'VISUALIZADO');
    if (pendentes.length === 0) { toast('Não há assinaturas pendentes para atualizar.', 'info'); return; }
    const mudancas: string[] = [];
    const falhas: string[] = [];
    try {
      for (let i = 0; i < pendentes.length; i++) {
        const a = pendentes[i];
        setAtualizandoTodas(`${i + 1}/${pendentes.length}`);
        try {
          const res = await consultarAssinaturaAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
          if (!res.ok) { falhas.push(`${a.funcionario_nome}: ${res.erro}`); continue; }
          if (res.info?.status && res.info.status !== a.status) mudancas.push(`${a.funcionario_nome}: ${a.status} → ${res.info.status}`);
        } catch (e: any) {
          falhas.push(`${a.funcionario_nome}: ${e.message}`);
        }
      }
      toast(
        `${pendentes.length - falhas.length} de ${pendentes.length} assinatura(s) consultada(s).` +
        (mudancas.length ? `\n\nMudanças:\n${mudancas.join('\n')}` : '\n\nNenhuma mudança de status desde a última consulta.') +
        (falhas.length ? `\n\nNão consultadas (${falhas.length}):\n${falhas.join('\n')}` : ''),
        falhas.length ? 'error' : 'success'
      );
      carregar(mesReferencia);
    } finally {
      setAtualizandoTodas(null);
    }
  };

  const abrirAssinado = async (a: Assinatura) => {
    setBaixandoAssinado(a.funcionario_nome);
    try {
      const res = await baixarAssinadoAction({ funcionarioId: a.funcionario_id ?? null, funcionarioNome: a.funcionario_nome, mesReferencia: a.mes_referencia }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      toast('Erro ao abrir o documento assinado: ' + e.message, 'error');
    } finally {
      setBaixandoAssinado(null);
    }
  };

  const abrirUpload = async () => {
    setMostrarUpload(true);
    if (funcionarios.length === 0) {
      const res = await listarFuncionariosAtivosAction(accessToken);
      if (res.ok) setFuncionarios(res.info.funcionarios);
    }
  };

  const fileParaBase64 = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const enviarAvulso = async () => {
    if (!avulsoFunc) { toast('Selecione o funcionário.', 'error'); return; }
    if (!avulsoTitulo.trim()) { toast('Informe o título do documento (ex: Advertência).', 'error'); return; }
    if (!avulsoArquivo) { toast('Selecione o arquivo PDF.', 'error'); return; }
    if (avulsoArquivo.type !== 'application/pdf') { toast('O arquivo deve ser PDF.', 'error'); return; }

    if (!(await confirmar(`Enviar "${avulsoTitulo}" para ${avulsoFunc} assinar?\n\n` +
      (avulsoSandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : '⚠ MODO REAL: consome um documento do plano Autentique.')))) return;

    setEnviandoAvulso(true);
    try {
      const pdfBase64 = await fileParaBase64(avulsoArquivo);
      const res = await enviarDocumentoAvulsoAction({
        funcionarioNome: avulsoFunc, tituloDocumento: avulsoTitulo, pdfBase64,
        mesReferencia, enviadoPor: '', sandbox: avulsoSandbox
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const anexosMsg = res.info?.anexados?.length ? `\n\nAnexado: resumo + ${res.info.anexados.join(' + ')}` : '';
      toast(`Documento enviado para assinatura!${anexosMsg}${res.info?.link ? `\n\nLink: ${res.info.link}` : ''}`, 'success');
      setAvulsoFunc(''); setAvulsoTitulo(''); setAvulsoArquivo(null);
      if (avulsoFileRef.current) avulsoFileRef.current.value = '';
      setMostrarUpload(false);
      carregar(mesReferencia);
    } catch (e: any) {
      toast('Erro ao enviar: ' + e.message, 'error');
    } finally {
      setEnviandoAvulso(false);
    }
  };

  const doFuncionario = (a: Assinatura) => !filtroFuncionario || a.funcionario_nome === filtroFuncionario;
  const nomesHolerites = useMemo(() => nomesUnicos(assinaturas), [assinaturas, filtroEmpresa]);

  const filtradas = useMemo(() =>
    assinaturas.filter(daEmpresaEscolhida).filter(doFuncionario).filter(a => filtro === 'TODOS' || a.status === filtro),
    [assinaturas, filtro, filtroEmpresa, filtroFuncionario]);

  const contagem = useMemo(() => {
    const daEmpresa = assinaturas.filter(daEmpresaEscolhida).filter(doFuncionario);
    const c = { total: daEmpresa.length, ENVIADO: 0, VISUALIZADO: 0, ASSINADO: 0, REJEITADO: 0, CANCELADO: 0 };
    daEmpresa.forEach(a => { if (a.status in c) (c as any)[a.status]++; });
    return c;
  }, [assinaturas, filtroEmpresa, filtroFuncionario]);
  const contagemPendentes = contagem.ENVIADO + contagem.VISUALIZADO;

  // Cancelados saem do cálculo: não são nem pendência nem conclusão, são um
  // envio retratado — contá-los no total deprimiria o progresso artificialmente.
  const totalParaProgresso = contagem.total - contagem.CANCELADO;
  const pctAssinado = totalParaProgresso > 0 ? Math.round((contagem.ASSINADO / totalParaProgresso) * 100) : 0;

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar esta página." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8 print:hidden">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Gestão de Assinaturas" descricao="Gestão de Assinaturas de contratos e documentos." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full space-y-6">

        {/* ABAS */}
        <div className="flex bg-surface p-1 rounded-lg border border-line w-fit max-w-full overflow-x-auto shadow-sm gap-1">
          <button onClick={() => setAba('HOLERITES')} className={`px-5 py-2.5 text-[11px] font-bold rounded-lg transition-all ${aba === 'HOLERITES' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:bg-surface-alt'}`}>
            <Icone emoji="💰" /> Holerites
          </button>
          <button onClick={() => setAba('RESCISAO')} className={`px-5 py-2.5 text-[11px] font-bold rounded-lg transition-all ${aba === 'RESCISAO' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:bg-surface-alt'}`}>
            <Icone emoji="📤" /> Rescisão {contagemRescisaoPendentes > 0 && <span className="ml-1 bg-red-500 text-white rounded-full px-1.5 py-0.5 text-[11px]">{contagemRescisaoPendentes}</span>}
          </button>
          <button onClick={() => setAba('DECIMO_TERCEIRO')} className={`px-5 py-2.5 text-[11px] font-bold rounded-lg transition-all ${aba === 'DECIMO_TERCEIRO' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:bg-surface-alt'}`}>
            <Icone emoji="🎄" /> 13º Salário {contagemDecimo13Pendentes > 0 && <span className="ml-1 bg-red-500 text-white rounded-full px-1.5 py-0.5 text-[11px]">{contagemDecimo13Pendentes}</span>}
          </button>
          <button onClick={() => setAba('FERIAS')} className={`px-5 py-2.5 text-[11px] font-bold rounded-lg transition-all ${aba === 'FERIAS' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:bg-surface-alt'}`}>
            <Icone emoji="🏖️" /> Férias {contagemFeriasPendentes > 0 && <span className="ml-1 bg-red-500 text-white rounded-full px-1.5 py-0.5 text-[11px]">{contagemFeriasPendentes}</span>}
          </button>
          <button onClick={() => setAba('COLABORADOR')} className={`px-5 py-2.5 text-[11px] font-bold rounded-lg transition-all ${aba === 'COLABORADOR' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:bg-surface-alt'}`}>
            <Icone emoji="👤" /> Por Colaborador
          </button>
        </div>

        {aba === 'COLABORADOR' && (
          <AssinaturasPorColaborador
            accessToken={accessToken}
            usuarioAtual={usuarioAtual}
            empresasVisiveis={empresasCatalogoVisivel}
            funcionarioInicial={funcionarioInicial}
          />
        )}

        {aba === 'HOLERITES' && (<>

        {/* Painel Superior de Ações */}
        <div className="bg-surface p-6 rounded-xl shadow-sm border border-line flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <h1 className="text-xl font-semibold text-title">Assinaturas — {formatarMesAnoBR(mesReferencia)}</h1>
            <p className="text-sm text-muted font-medium mt-1">{contagem.total} holerite(s) enviado(s) • {pctAssinado}% assinado(s)</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
            <input type="month" value={mesReferencia} onChange={e => setMesReferencia(e.target.value)} className="p-2.5 border border-line-strong rounded-lg text-sm font-semibold bg-surface-alt outline-none focus:border-accent" />
            <button onClick={atualizarTodas} disabled={atualizandoTodas !== null || contagemPendentes === 0} title="Consulta na Autentique só as que faltam assinar (Enviado/Visualizado), da empresa e do colaborador filtrados" className={botaoCls('primario', 'sm')}>
              {atualizandoTodas ? <><Icone emoji="⏳" />{` Atualizando ${atualizandoTodas}`}</> : `↻ Atualizar Todas (${contagemPendentes})`}
            </button>
            <button onClick={abrirUpload} className={botaoCls('primario', 'sm')}>
              <Icone emoji="📎" /> Enviar Documento
            </button>
            <button onClick={() => router.push('/admin/rh/holerite')} className={botaoCls('primario', 'sm')}>
              Ir para Holerites
            </button>
          </div>
        </div>

        {/* Componente Modular de Upload Avulso */}
        {mostrarUpload && (
          <div className="bg-surface p-6 rounded-xl shadow-sm border-2 border-indigo-200 transition-all">
            <div className="flex justify-between items-center border-b border-line pb-3 mb-4">
              <h2 className="text-base font-semibold text-title flex items-center gap-2"><Icone emoji="📎" /> Enviar Documento Avulso para Assinatura</h2>
              <button onClick={() => setMostrarUpload(false)} className="text-[11px] font-bold bg-surface-muted hover:bg-line text-muted px-3 py-1.5 rounded-lg">Fechar</button>
            </div>
            <p className="text-xs text-muted font-medium mb-4">Utilize para advertências, comunicados ou contratos avulsos. A validação por CPF e o envio via canais digitais seguem o mesmo ecossistema integrado dos holerites.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Funcionário</label>
                <select value={avulsoFunc} onChange={e => setAvulsoFunc(e.target.value)} className="w-full p-2.5 border border-line-strong rounded-lg text-sm font-semibold bg-surface outline-none cursor-pointer">
                  <option value="">— Selecione —</option>
                  {funcionarios.map(f => (
                    <option key={f.nome_completo} value={f.nome_completo}>{f.nome_completo}{!f.cpf ? ' (sem CPF )' : ''}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Título do documento</label>
                <input type="text" value={avulsoTitulo} onChange={e => setAvulsoTitulo(e.target.value)} placeholder="Ex: Advertência por atraso" className="w-full p-2.5 border border-line-strong rounded-lg text-sm font-medium outline-none focus:border-indigo-500 bg-surface" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Arquivo PDF</label>
                <input ref={avulsoFileRef} type="file" accept="application/pdf" onChange={e => setAvulsoArquivo(e.target.files?.[0] || null)} className="w-full text-sm file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-navy file:text-white file:font-semibold file:text-[11px] file:uppercase cursor-pointer border border-line-strong rounded-lg p-1 bg-surface-alt" />
              </div>
              <div className="flex gap-2 w-full">
                <label className="flex items-center justify-center gap-2 text-[11px] font-semibold cursor-pointer bg-surface-alt px-3 h-[42px] rounded-lg border border-line select-none min-w-[90px]">
                  <input type="checkbox" checked={avulsoSandbox} onChange={e => setAvulsoSandbox(e.target.checked)} className="accent-amber-600" />
                  <span className={avulsoSandbox ? 'text-amber-600' : 'text-red-600'}>{avulsoSandbox ? <><Icone emoji="🧪" /> Teste</> : <><Icone emoji="⚠" /> Real</>}</span>
                </label>
                <button onClick={enviarAvulso} disabled={enviandoAvulso} className={botaoCls('primario', 'sm')}>
                  {enviandoAvulso ? <><Icone emoji="⏳" /> ...</> : <><Icone emoji="📤" /> Enviar</>}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Grelha de Indicadores Operacionais */}
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          {[
            { k: 'total', lbl: 'Total Enviados', val: contagem.total, cor: '#0C1D4D', bg: 'border-t-navy' },
            { k: 'ENVIADO', lbl: 'Aguardando', val: contagem.ENVIADO, cor: '#4F46E5', bg: 'border-t-[#4F46E5]' },
            { k: 'VISUALIZADO', lbl: 'Visualizados', val: contagem.VISUALIZADO, cor: '#2563EB', bg: 'border-t-[#2563EB]' },
            { k: 'ASSINADO', lbl: 'Assinados', val: contagem.ASSINADO, cor: '#16A34A', bg: 'border-t-green-600' },
            { k: 'REJEITADO', lbl: 'Rejeitados', val: contagem.REJEITADO, cor: '#DC2626', bg: 'border-t-red-600' },
            { k: 'CANCELADO', lbl: 'Cancelados', val: contagem.CANCELADO, cor: '#94A3B8', bg: 'border-t-subtle' },
          ].map(c => (
            <div key={c.k} className={`bg-surface rounded-xl shadow-sm border border-line border-t-4 ${c.bg} p-4 text-center`}>
              <p className="text-[12px] font-medium text-subtle mb-1">{c.lbl}</p>
              <p className="text-3xl font-bold" style={{ color: c.cor }}>{c.val}</p>
            </div>
          ))}
        </div>

        {/* Progresso de Assinatura — cancelados saem do denominador: não
            representam trabalho pendente nem concluído, são retratados. */}
        {contagem.total > 0 && (
          <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
            <div className="flex justify-between items-center mb-2">
              <span className="text-xs font-semibold text-title">Progresso de Assinaturas</span>
              <span className="text-xs font-bold text-green-600 bg-[#F0FDF4] px-2 py-0.5 rounded-md">{pctAssinado}% concluído</span>
            </div>
            <div className="w-full h-3 bg-surface-muted rounded-full overflow-hidden shadow-inner">
              <div className="h-full bg-green-600 rounded-full transition-all duration-500 ease-out" style={{ width: `${pctAssinado}%` }} />
            </div>
          </div>
        )}

        {/* Barra de Seleção de Filtros */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm gap-1 flex-wrap">
            {(['TODOS', 'ENVIADO', 'VISUALIZADO', 'ASSINADO', 'REJEITADO', 'CANCELADO'] as const).map(f => (
              <button key={f} onClick={() => setFiltro(f)} className={`px-4 py-2 text-[11px] font-bold rounded-lg transition-all ${filtro === f ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title hover:bg-surface-alt'}`}>
                {f === 'TODOS' ? 'Todos' : STATUS_INFO[f].label}
              </button>
            ))}
          </div>
          {empresasCatalogoVisivel.length > 1 && (
            <select
              value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
              className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer"
            >
              <option value="TODAS">Todas as empresas</option>
              {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          )}
          <select
            value={filtroFuncionario} onChange={e => setFiltroFuncionario(e.target.value)}
            className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer max-w-full"
          >
            <option value="">Todos os colaboradores</option>
            {/* Mantém o escolhido na lista mesmo se ele não tiver nada no mês atual */}
            {(filtroFuncionario && !nomesHolerites.includes(filtroFuncionario) ? [filtroFuncionario, ...nomesHolerites] : nomesHolerites)
              .map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          {filtroFuncionario && (
            <button onClick={() => setFiltroFuncionario('')} className="text-[11px] font-bold text-muted hover:text-red-600 underline">Limpar</button>
          )}
        </div>

        {/* Tabela de Dados Concretos */}
        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
              Buscando registros técnicos...
            </div>
          ) : filtradas.length === 0 ? (
            <div className="p-16 text-center text-subtle font-semibold">
              {assinaturas.length === 0
                ? 'Nenhum holerite enviado para assinatura neste mês. Envie pela tela de Holerites.'
                : 'Nenhuma assinatura com este status.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Colaborador / Tipo</th>
                    <th className={`${tab.th} text-center w-36`}>Status</th>
                    <th className={tab.th}>Enviado em</th>
                    <th className={tab.th}>Visualizado em</th>
                    <th className={tab.th}>Assinado em</th>
                    <th className={`${tab.th} text-center w-40`}>Ações Mecânicas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-medium">
                  {filtradas.map(a => {
                    const info = STATUS_INFO[a.status] || STATUS_INFO.PENDENTE;
                    return (
                      <tr key={a.id} className="hover:bg-surface-alt transition-colors">
                        <td className="p-4">
                          <span className="font-bold text-title text-sm block">{a.funcionario_nome}</span>
                          {a.titulo_avulso
                            ? <span className="text-[11px] text-indigo-600 font-bold block mt-0.5"><Icone emoji="📎" /> {a.titulo_avulso}</span>
                            : <span className="text-[12px] text-subtle font-medium block mt-0.5">Holerite Consolidado</span>}
                          <span className="text-[11px] text-muted font-medium block mt-0.5">
                            CPF {a.cpf || '—'}{a.sandbox && <span className="ml-1.5 text-amber-600 font-bold bg-amber-50 px-1.5 py-0.5 rounded text-[11px]">Amb. teste</span>}
                          </span>
                          {empresasCatalogoVisivel.length > 1 && (
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded inline-block mt-1 ${corSeloEmpresa(a.empresa_id)}`}>
                              <Icone emoji="🏭" /> {nomeEmpresa(a.empresa_id)}
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-center">
                          <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset tracking-wider inline-flex items-center gap-1" style={{ color: info.cor, background: info.bg }}>
                            <Icone emoji={info?.icone} /> {info.label}
                          </span>
                        </td>
                        <td className="p-4 text-[11px] text-muted">{dataHora(a.enviado_em)}</td>
                        <td className="p-4 text-[11px] text-muted">{dataHora(a.visualizado_em)}</td>
                        <td className="p-4 text-[11px] text-muted">{dataHora(a.assinado_em)}</td>
                        <td className="p-4 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {a.status !== 'ASSINADO' && a.status !== 'REJEITADO' && a.status !== 'CANCELADO' && (
                              <button onClick={() => atualizarStatus(a)} disabled={atualizando !== null} className={botaoCls('secundario', 'sm')}>
                                {atualizando === a.funcionario_nome ? '...' : '↻ Consultar'}
                              </button>
                            )}
                            {a.link_assinatura && a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                              <a href={a.link_assinatura} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-surface transition-colors inline-block">
                                <Icone emoji="🔗" /> Link
                              </a>
                            )}
                            {a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                              <button onClick={() => cancelarEnvio(a)} disabled={cancelando !== null} className={botaoCls('secundario', 'sm')}>
                                {cancelando === a.funcionario_nome ? '...' : <><Icone emoji="🚫" /> Cancelar</>}
                              </button>
                            )}
                            {a.status === 'ASSINADO' && (
                              <button onClick={() => abrirAssinado(a)} disabled={baixandoAssinado !== null} className={botaoCls('secundario', 'sm')}>
                                {baixandoAssinado === a.funcionario_nome ? '...' : <><Icone emoji="⬇" /> Obter PDF</>}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-[12px] text-subtle font-medium mt-2 text-center">
          A atualização sincroniza nativamente através dos webhooks da infraestrutura da Autentique. Use "↻ Consultar" se precisar forçar uma varredura manual.
        </p>
        </>)}

        {/* ============================================================================ */}
        {/* ABA: RESCISÃO — mesmo mecanismo, sem recorte de mês */}
        {/* ============================================================================ */}
        {aba === 'RESCISAO' && (<>
          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
            <div>
              <h1 className="text-xl font-semibold text-title">Assinaturas de Rescisão</h1>
              <p className="text-sm text-muted font-medium mt-1">{contagemRescisao.total} TRCT(s) enviado(s) para assinatura</p>
            </div>
            <button onClick={() => router.push('/admin/rh/rescisao')} className={botaoCls('primario', 'sm')}>
              Ir para Rescisões
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            {[
              { k: 'total', lbl: 'Total Enviados', val: contagemRescisao.total, cor: '#0C1D4D', bg: 'border-t-navy' },
              { k: 'ENVIADO', lbl: 'Aguardando', val: contagemRescisao.ENVIADO, cor: '#4F46E5', bg: 'border-t-[#4F46E5]' },
              { k: 'VISUALIZADO', lbl: 'Visualizados', val: contagemRescisao.VISUALIZADO, cor: '#2563EB', bg: 'border-t-[#2563EB]' },
              { k: 'ASSINADO', lbl: 'Assinados', val: contagemRescisao.ASSINADO, cor: '#16A34A', bg: 'border-t-green-600' },
              { k: 'REJEITADO', lbl: 'Rejeitados', val: contagemRescisao.REJEITADO, cor: '#DC2626', bg: 'border-t-red-600' },
              { k: 'CANCELADO', lbl: 'Cancelados', val: contagemRescisao.CANCELADO, cor: '#94A3B8', bg: 'border-t-subtle' },
            ].map(c => (
              <div key={c.k} className={`bg-surface rounded-xl shadow-sm border border-line border-t-4 ${c.bg} p-4 text-center`}>
                <p className="text-[12px] font-medium text-subtle mb-1">{c.lbl}</p>
                <p className="text-3xl font-bold" style={{ color: c.cor }}>{c.val}</p>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm gap-1 flex-wrap">
              {(['TODOS', 'ENVIADO', 'VISUALIZADO', 'ASSINADO', 'REJEITADO', 'CANCELADO'] as const).map(f => (
                <button key={f} onClick={() => setFiltroRescisao(f)} className={`px-4 py-2 text-[11px] font-bold rounded-lg transition-all ${filtroRescisao === f ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title hover:bg-surface-alt'}`}>
                  {f === 'TODOS' ? 'Todos' : STATUS_INFO[f].label}
                </button>
              ))}
            </div>
            {empresasCatalogoVisivel.length > 1 && (
              <select
                value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
                className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer"
              >
                <option value="TODAS">Todas as empresas</option>
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            )}
            <select
              value={filtroFuncionarioRescisao} onChange={e => setFiltroFuncionarioRescisao(e.target.value)}
              className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer max-w-full"
            >
              <option value="">Todos os colaboradores</option>
              {(filtroFuncionarioRescisao && !nomesRescisao.includes(filtroFuncionarioRescisao) ? [filtroFuncionarioRescisao, ...nomesRescisao] : nomesRescisao)
                .map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            {filtroFuncionarioRescisao && (
              <button onClick={() => setFiltroFuncionarioRescisao('')} className="text-[11px] font-bold text-muted hover:text-red-600 underline">Limpar</button>
            )}
          </div>

          <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
            {loadingRescisao ? (
              <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
                <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
                Buscando registros técnicos...
              </div>
            ) : filtradasRescisao.length === 0 ? (
              <div className="p-16 text-center text-subtle font-semibold">
                {assinaturasRescisao.length === 0
                  ? 'Nenhum TRCT enviado para assinatura ainda. Envie pela tela de Rescisão (depois de homologada).'
                  : 'Nenhuma assinatura com este status.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={tab.th}>Colaborador</th>
                      <th className={`${tab.th} text-center w-36`}>Status</th>
                      <th className={tab.th}>Enviado em</th>
                      <th className={tab.th}>Visualizado em</th>
                      <th className={tab.th}>Assinado em</th>
                      <th className={`${tab.th} text-center w-56`}>Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line font-medium">
                    {filtradasRescisao.map(a => {
                      const info = STATUS_INFO[a.status] || STATUS_INFO.PENDENTE;
                      return (
                        <tr key={a.id} className="hover:bg-surface-alt transition-colors">
                          <td className="p-4">
                            <span className="font-bold text-title text-sm block">{a.funcionario_nome}</span>
                            <span className="text-[12px] text-subtle font-medium block mt-0.5">TRCT — Rescisão</span>
                            <span className="text-[11px] text-muted font-medium block mt-0.5">
                              CPF {a.cpf || '—'}{a.sandbox && <span className="ml-1.5 text-amber-600 font-bold bg-amber-50 px-1.5 py-0.5 rounded text-[11px]">Amb. teste</span>}
                            </span>
                            {empresasCatalogoVisivel.length > 1 && (
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded inline-block mt-1 ${corSeloEmpresa(a.empresa_id)}`}>
                                <Icone emoji="🏭" /> {nomeEmpresa(a.empresa_id)}
                              </span>
                            )}
                          </td>
                          <td className="p-4 text-center">
                            <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset tracking-wider inline-flex items-center gap-1" style={{ color: info.cor, background: info.bg }}>
                              <Icone emoji={info?.icone} /> {info.label}
                            </span>
                          </td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.enviado_em)}</td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.visualizado_em)}</td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.assinado_em)}</td>
                          <td className="p-4 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              {a.rescisaoId && (
                                <button onClick={() => router.push(`/admin/rh/rescisao/${a.rescisaoId}`)} className={botaoCls('secundario', 'sm')}>
                                  <Icone emoji="↗" /> Rescisão
                                </button>
                              )}
                              {a.status !== 'ASSINADO' && a.status !== 'REJEITADO' && a.status !== 'CANCELADO' && (
                                <button onClick={() => atualizarStatusRescisao(a)} disabled={atualizandoRescisao !== null} className={botaoCls('secundario', 'sm')}>
                                  {atualizandoRescisao === a.funcionario_nome ? '...' : '↻ Consultar'}
                                </button>
                              )}
                              {a.link_assinatura && a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                                <a href={a.link_assinatura} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-surface transition-colors inline-block">
                                  <Icone emoji="🔗" /> Link
                                </a>
                              )}
                              {a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                                <button onClick={() => cancelarEnvioRescisao(a)} disabled={cancelandoRescisao !== null} className={botaoCls('secundario', 'sm')}>
                                  {cancelandoRescisao === a.funcionario_nome ? '...' : <><Icone emoji="🚫" /> Cancelar</>}
                                </button>
                              )}
                              {a.status === 'ASSINADO' && (
                                <button onClick={() => abrirAssinadoRescisao(a)} disabled={baixandoRescisao !== null} className={botaoCls('secundario', 'sm')}>
                                  {baixandoRescisao === a.funcionario_nome ? '...' : <><Icone emoji="⬇" /> Obter PDF</>}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>)}

        {/* ============================================================================ */}
        {/* ABA: 13º SALÁRIO — mesmo mecanismo, cada linha é uma parcela */}
        {/* ============================================================================ */}
        {aba === 'DECIMO_TERCEIRO' && (<>
          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
            <div>
              <h1 className="text-xl font-semibold text-title">Assinaturas de 13º Salário</h1>
              <p className="text-sm text-muted font-medium mt-1">{contagemDecimo13.total} parcela(s) enviada(s) para assinatura</p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={atualizarTodasDecimo13}
                disabled={atualizandoTodasDecimo13 !== null || atualizandoDecimo13 !== null || contagemDecimo13Pendentes === 0}
                title="Consulta na Autentique todas as parcelas Enviadas/Visualizadas (respeita os filtros de empresa e colaborador)"
                className={botaoCls('primario', 'sm')}
              >
                {atualizandoTodasDecimo13 ? <><Icone emoji="⏳" />{` Atualizando ${atualizandoTodasDecimo13}`}</> : `↻ Atualizar Todas (${contagemDecimo13Pendentes})`}
              </button>
              <button onClick={() => router.push('/admin/rh/decimo-terceiro')} className={botaoCls('primario', 'sm')}>
                Ir para 13º Salário
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            {[
              { k: 'total', lbl: 'Total Enviados', val: contagemDecimo13.total, cor: '#0C1D4D', bg: 'border-t-navy' },
              { k: 'ENVIADO', lbl: 'Aguardando', val: contagemDecimo13.ENVIADO, cor: '#4F46E5', bg: 'border-t-[#4F46E5]' },
              { k: 'VISUALIZADO', lbl: 'Visualizados', val: contagemDecimo13.VISUALIZADO, cor: '#2563EB', bg: 'border-t-[#2563EB]' },
              { k: 'ASSINADO', lbl: 'Assinados', val: contagemDecimo13.ASSINADO, cor: '#16A34A', bg: 'border-t-green-600' },
              { k: 'REJEITADO', lbl: 'Rejeitados', val: contagemDecimo13.REJEITADO, cor: '#DC2626', bg: 'border-t-red-600' },
              { k: 'CANCELADO', lbl: 'Cancelados', val: contagemDecimo13.CANCELADO, cor: '#94A3B8', bg: 'border-t-subtle' },
            ].map(c => (
              <div key={c.k} className={`bg-surface rounded-xl shadow-sm border border-line border-t-4 ${c.bg} p-4 text-center`}>
                <p className="text-[12px] font-medium text-subtle mb-1">{c.lbl}</p>
                <p className="text-3xl font-bold" style={{ color: c.cor }}>{c.val}</p>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm gap-1 flex-wrap">
              {(['TODOS', 'ENVIADO', 'VISUALIZADO', 'ASSINADO', 'REJEITADO', 'CANCELADO'] as const).map(f => (
                <button key={f} onClick={() => setFiltroDecimo13(f)} className={`px-4 py-2 text-[11px] font-bold rounded-lg transition-all ${filtroDecimo13 === f ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title hover:bg-surface-alt'}`}>
                  {f === 'TODOS' ? 'Todos' : STATUS_INFO[f].label}
                </button>
              ))}
            </div>
            {empresasCatalogoVisivel.length > 1 && (
              <select
                value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
                className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer"
              >
                <option value="TODAS">Todas as empresas</option>
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            )}
            <select
              value={filtroFuncionarioDecimo13} onChange={e => setFiltroFuncionarioDecimo13(e.target.value)}
              className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer max-w-full"
            >
              <option value="">Todos os colaboradores</option>
              {(filtroFuncionarioDecimo13 && !nomesDecimo13.includes(filtroFuncionarioDecimo13) ? [filtroFuncionarioDecimo13, ...nomesDecimo13] : nomesDecimo13)
                .map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            {filtroFuncionarioDecimo13 && (
              <button onClick={() => setFiltroFuncionarioDecimo13('')} className="text-[11px] font-bold text-muted hover:text-red-600 underline">Limpar</button>
            )}
          </div>

          <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
            {loadingDecimo13 ? (
              <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
                <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
                Buscando registros técnicos...
              </div>
            ) : filtradasDecimo13.length === 0 ? (
              <div className="p-16 text-center text-subtle font-semibold">
                {assinaturasDecimo13.length === 0
                  ? 'Nenhuma parcela de 13º enviada para assinatura ainda. Envie pela tela de 13º Salário (depois de fechado).'
                  : 'Nenhuma assinatura com este status.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={tab.th}>Colaborador</th>
                      <th className={`${tab.th} text-center w-36`}>Status</th>
                      <th className={tab.th}>Enviado em</th>
                      <th className={tab.th}>Visualizado em</th>
                      <th className={tab.th}>Assinado em</th>
                      <th className={`${tab.th} text-center w-56`}>Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line font-medium">
                    {filtradasDecimo13.map(a => {
                      const info = STATUS_INFO[a.status] || STATUS_INFO.PENDENTE;
                      return (
                        <tr key={chaveLinha(a)} className="hover:bg-surface-alt transition-colors">
                          <td className="p-4">
                            <span className="font-bold text-title text-sm block">{a.funcionario_nome}</span>
                            <span className="text-[12px] text-subtle font-medium block mt-0.5">13º Salário — {a.parcela13}ª Parcela / {a.ano13}</span>
                            <span className="text-[11px] text-muted font-medium block mt-0.5">
                              CPF {a.cpf || '—'}{a.sandbox && <span className="ml-1.5 text-amber-600 font-bold bg-amber-50 px-1.5 py-0.5 rounded text-[11px]">Amb. teste</span>}
                            </span>
                            {empresasCatalogoVisivel.length > 1 && (
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded inline-block mt-1 ${corSeloEmpresa(a.empresa_id)}`}>
                                <Icone emoji="🏭" /> {nomeEmpresa(a.empresa_id)}
                              </span>
                            )}
                          </td>
                          <td className="p-4 text-center">
                            <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset tracking-wider inline-flex items-center gap-1" style={{ color: info.cor, background: info.bg }}>
                              <Icone emoji={info?.icone} /> {info.label}
                            </span>
                          </td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.enviado_em)}</td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.visualizado_em)}</td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.assinado_em)}</td>
                          <td className="p-4 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              {a.decimoTerceiroId && (
                                <button onClick={() => router.push('/admin/rh/decimo-terceiro')} className={botaoCls('secundario', 'sm')}>
                                  <Icone emoji="↗" /> 13º Salário
                                </button>
                              )}
                              {a.status !== 'ASSINADO' && a.status !== 'REJEITADO' && a.status !== 'CANCELADO' && (
                                <button onClick={() => atualizarStatusDecimo13(a)} disabled={atualizandoDecimo13 !== null} className={botaoCls('secundario', 'sm')}>
                                  {atualizandoDecimo13 === chaveLinha(a) ? '...' : '↻ Consultar'}
                                </button>
                              )}
                              {a.link_assinatura && a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                                <a href={a.link_assinatura} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-surface transition-colors inline-block">
                                  <Icone emoji="🔗" /> Link
                                </a>
                              )}
                              {a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                                <button onClick={() => cancelarEnvioDecimo13(a)} disabled={cancelandoDecimo13 !== null} className={botaoCls('secundario', 'sm')}>
                                  {cancelandoDecimo13 === chaveLinha(a) ? '...' : <><Icone emoji="🚫" /> Cancelar</>}
                                </button>
                              )}
                              {a.status === 'ASSINADO' && (
                                <button onClick={() => abrirAssinadoDecimo13(a)} disabled={baixandoDecimo13 !== null} className={botaoCls('secundario', 'sm')}>
                                  {baixandoDecimo13 === chaveLinha(a) ? '...' : <><Icone emoji="⬇" /> Obter PDF</>}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>)}
        {aba === 'FERIAS' && (<>
          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
            <div>
              <h1 className="text-xl font-semibold text-title">Assinaturas de Férias</h1>
              <p className="text-sm text-muted font-medium mt-1">{contagemFerias.total} férias enviada(s) para assinatura</p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={atualizarTodasFerias}
                disabled={atualizandoTodasFerias !== null || atualizandoFerias !== null || contagemFeriasPendentes === 0}
                title="Consulta na Autentique todas as férias Enviadas/Visualizadas (respeita os filtros de empresa e colaborador)"
                className={botaoCls('primario', 'sm')}
              >
                {atualizandoTodasFerias ? <><Icone emoji="⏳" />{` Atualizando ${atualizandoTodasFerias}`}</> : `↻ Atualizar Todas (${contagemFeriasPendentes})`}
              </button>
              <button onClick={() => router.push('/admin/rh/ferias-afastamentos')} className={botaoCls('primario', 'sm')}>
                Ir para Férias
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            {[
              { k: 'total', lbl: 'Total Enviados', val: contagemFerias.total, cor: '#0C1D4D', bg: 'border-t-navy' },
              { k: 'ENVIADO', lbl: 'Aguardando', val: contagemFerias.ENVIADO, cor: '#4F46E5', bg: 'border-t-[#4F46E5]' },
              { k: 'VISUALIZADO', lbl: 'Visualizados', val: contagemFerias.VISUALIZADO, cor: '#2563EB', bg: 'border-t-[#2563EB]' },
              { k: 'ASSINADO', lbl: 'Assinados', val: contagemFerias.ASSINADO, cor: '#16A34A', bg: 'border-t-green-600' },
              { k: 'REJEITADO', lbl: 'Rejeitados', val: contagemFerias.REJEITADO, cor: '#DC2626', bg: 'border-t-red-600' },
              { k: 'CANCELADO', lbl: 'Cancelados', val: contagemFerias.CANCELADO, cor: '#94A3B8', bg: 'border-t-subtle' },
            ].map(c => (
              <div key={c.k} className={`bg-surface rounded-xl shadow-sm border border-line border-t-4 ${c.bg} p-4 text-center`}>
                <p className="text-[12px] font-medium text-subtle mb-1">{c.lbl}</p>
                <p className="text-3xl font-bold" style={{ color: c.cor }}>{c.val}</p>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm gap-1 flex-wrap">
              {(['TODOS', 'ENVIADO', 'VISUALIZADO', 'ASSINADO', 'REJEITADO', 'CANCELADO'] as const).map(f => (
                <button key={f} onClick={() => setFiltroFerias(f)} className={`px-4 py-2 text-[11px] font-bold rounded-lg transition-all ${filtroFerias === f ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title hover:bg-surface-alt'}`}>
                  {f === 'TODOS' ? 'Todos' : STATUS_INFO[f].label}
                </button>
              ))}
            </div>
            {empresasCatalogoVisivel.length > 1 && (
              <select
                value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
                className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer"
              >
                <option value="TODAS">Todas as empresas</option>
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            )}
            <select
              value={filtroFuncionarioFerias} onChange={e => setFiltroFuncionarioFerias(e.target.value)}
              className="p-2.5 border border-line rounded-lg text-xs font-semibold bg-surface text-title shadow-sm cursor-pointer max-w-full"
            >
              <option value="">Todos os colaboradores</option>
              {(filtroFuncionarioFerias && !nomesFerias.includes(filtroFuncionarioFerias) ? [filtroFuncionarioFerias, ...nomesFerias] : nomesFerias)
                .map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            {filtroFuncionarioFerias && (
              <button onClick={() => setFiltroFuncionarioFerias('')} className="text-[11px] font-bold text-muted hover:text-red-600 underline">Limpar</button>
            )}
          </div>

          <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
            {loadingFerias ? (
              <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
                <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
                Buscando registros técnicos...
              </div>
            ) : filtradasFerias.length === 0 ? (
              <div className="p-16 text-center text-subtle font-semibold">
                {assinaturasFerias.length === 0
                  ? 'Nenhuma férias enviada para assinatura ainda. Envie pela aba Pagamento de Férias e Afastamentos (depois de fechada).'
                  : 'Nenhuma assinatura com este status.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={tab.th}>Colaborador</th>
                      <th className={`${tab.th} text-center w-36`}>Status</th>
                      <th className={tab.th}>Enviado em</th>
                      <th className={tab.th}>Visualizado em</th>
                      <th className={tab.th}>Assinado em</th>
                      <th className={`${tab.th} text-center w-56`}>Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line font-medium">
                    {filtradasFerias.map(a => {
                      const info = STATUS_INFO[a.status] || STATUS_INFO.PENDENTE;
                      return (
                        <tr key={chaveLinhaFerias(a)} className="hover:bg-surface-alt transition-colors">
                          <td className="p-4">
                            <span className="font-bold text-title text-sm block">{a.funcionario_nome}</span>
                            <span className="text-[12px] text-subtle font-medium block mt-0.5">{rotuloFerias(a)}</span>
                            <span className="text-[11px] text-muted font-medium block mt-0.5">
                              CPF {a.cpf || '—'}{a.sandbox && <span className="ml-1.5 text-amber-600 font-bold bg-amber-50 px-1.5 py-0.5 rounded text-[11px]">Amb. teste</span>}
                            </span>
                            {empresasCatalogoVisivel.length > 1 && (
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded inline-block mt-1 ${corSeloEmpresa(a.empresa_id)}`}>
                                <Icone emoji="🏭" /> {nomeEmpresa(a.empresa_id)}
                              </span>
                            )}
                          </td>
                          <td className="p-4 text-center">
                            <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset tracking-wider inline-flex items-center gap-1" style={{ color: info.cor, background: info.bg }}>
                              <Icone emoji={info?.icone} /> {info.label}
                            </span>
                          </td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.enviado_em)}</td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.visualizado_em)}</td>
                          <td className="p-4 text-[11px] text-muted">{dataHora(a.assinado_em)}</td>
                          <td className="p-4 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              {(a.feriasId || a.viaFerias === 'CONTABILIDADE') && (
                                <button onClick={() => router.push('/admin/rh/ferias-afastamentos')} className={botaoCls('secundario', 'sm')}>
                                  <Icone emoji="↗" /> Férias
                                </button>
                              )}
                              {a.status !== 'ASSINADO' && a.status !== 'REJEITADO' && a.status !== 'CANCELADO' && (
                                <button onClick={() => atualizarStatusFerias(a)} disabled={atualizandoFerias !== null} className={botaoCls('secundario', 'sm')}>
                                  {atualizandoFerias === chaveLinhaFerias(a) ? '...' : '↻ Consultar'}
                                </button>
                              )}
                              {a.link_assinatura && a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                                <a href={a.link_assinatura} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-surface transition-colors inline-block">
                                  <Icone emoji="🔗" /> Link
                                </a>
                              )}
                              {a.status !== 'ASSINADO' && a.status !== 'CANCELADO' && (
                                <button onClick={() => cancelarEnvioFerias(a)} disabled={cancelandoFerias !== null} className={botaoCls('secundario', 'sm')}>
                                  {cancelandoFerias === chaveLinhaFerias(a) ? '...' : <><Icone emoji="🚫" /> Cancelar</>}
                                </button>
                              )}
                              {a.status === 'ASSINADO' && (
                                <button onClick={() => abrirAssinadoFerias(a)} disabled={baixandoFerias !== null} className={botaoCls('secundario', 'sm')}>
                                  {baixandoFerias === chaveLinhaFerias(a) ? '...' : <><Icone emoji="⬇" /> Obter PDF</>}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>)}
      </div>
    </div>
  );
}