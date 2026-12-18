"use client";

import { useState, useEffect } from 'react';
import { Analytics } from "@vercel/analytics/next";
import {
  listarAutomacoesAction, alternarStatusAutomacaoAction,
  criarAutomacaoAction, atualizarAutomacaoAction, excluirAutomacaoAction, duplicarAutomacaoAction,
  listarFuncionariosParaAutomacaoAction, contarEnviosMesAction,
  type RotinaAutomacaoDB, type FormAutomacao, type FuncionarioParaAutomacao
} from './actions';
import { FONTES_DADOS_DISPONIVEIS, EVENTOS_SISTEMA_DISPONIVEIS } from './catalogoAutomacoes';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Tipos de Automação (RotinaAutomacaoDB vem de ./actions, refletindo a tabela parametros_automacoes)

// Automação sem empresa (null) é "de todas" — continua aparecendo independente
// do filtro, mesmo critério usado no resto do sistema.
const filtrarPorEmpresa = (rotinas: RotinaAutomacaoDB[], empresaId: number | null) =>
  !empresaId ? rotinas : rotinas.filter(r => r.empresa_id == null || r.empresa_id === empresaId);

// PRÓXIMO DISPARO — calculado a partir das rotinas que a tela já carregou,
// sem ida ao servidor. Só entram as CRON ativas com horário: WEBHOOK dispara
// por evento do sistema, não por relógio.
const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DIAS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MINUTOS_NO_DIA = 24 * 60;
const MINUTOS_NA_SEMANA = 7 * MINUTOS_NO_DIA;

// Os crons rodam em America/Sao_Paulo, então o relógio do navegador daria
// resposta errada pra quem abrir a tela de outro fuso.
function agoraEmSaoPaulo() {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const valor = (tipo: string) => partes.find(p => p.type === tipo)?.value || '';
  const diaSemana = DIAS_EN.indexOf(valor('weekday'));
  // hour12:false devolve '24' à meia-noite em algumas engines
  const hora = Number(valor('hour')) % 24;
  return {
    diaSemana: diaSemana < 0 ? new Date().getDay() : diaSemana,
    minutosDoDia: hora * 60 + Number(valor('minute')),
  };
}

function proximoDisparoDe(rotinas: RotinaAutomacaoDB[]): { nome: string; horario: string; quando: string } | null {
  const { diaSemana, minutosDoDia } = agoraEmSaoPaulo();
  let melhor: { nome: string; horario: string; espera: number } | null = null;

  for (const r of rotinas) {
    if (!r.ativo || r.tipo !== 'CRON' || !r.horario) continue;
    const [h, m] = r.horario.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) continue;
    const alvo = h * 60 + m;
    // Sem dias marcados, trata como todo dia — mesma leitura do disparo.
    const dias = r.dias_semana?.length ? r.dias_semana : [0, 1, 2, 3, 4, 5, 6];
    for (const dia of dias) {
      let espera = ((dia - diaSemana + 7) % 7) * MINUTOS_NO_DIA + (alvo - minutosDoDia);
      if (espera < 0) espera += MINUTOS_NA_SEMANA; // já passou hoje: cai na semana que vem
      if (!melhor || espera < melhor.espera) melhor = { nome: r.nome, horario: r.horario, espera };
    }
  }
  if (!melhor) return null;

  const diasAdiante = Math.floor((minutosDoDia + melhor.espera) / MINUTOS_NO_DIA);
  const quando = melhor.espera < 60 ? `em ${Math.max(1, Math.round(melhor.espera))} min`
    : diasAdiante === 0 ? 'hoje'
    : diasAdiante === 1 ? 'amanhã'
    : DIAS_CURTOS[(diaSemana + diasAdiante) % 7];

  return { nome: melhor.nome, horario: melhor.horario, quando };
}

export default function GestaoAgendamentos() {
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Gestor' });
  const toast = useToast();
  const confirmar = useConfirm();

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — só quem é
  // literalmente "Administrador" (ehAdministradorGlobal) vê/edita automações
  // de todas; os demais ficam restritos ao vínculo em perfis_usuarios_empresas,
  // igual ao resto do sistema.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  // Filtro de exibição dos cards por empresa — trava sozinho se só há uma
  // empresa disponível.
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresa(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  const [rotinas, setRotinas] = useState<RotinaAutomacaoDB[]>([]);
  const [rotinasLoading, setRotinasLoading] = useState(true);

  // Carrega as automações reais da tabela parametros_automacoes
  const carregarRotinas = async () => {
    const res = await listarAutomacoesAction(accessToken);
    if (!res.ok) {
      toast('Erro ao carregar as automações: ' + res.erro, 'error');
    } else {
      setRotinas(res.data || []);
    }
    setRotinasLoading(false);
  };

  useEffect(() => {
    if (accessToken) carregarRotinas();
  }, [accessToken]);

  const rotinasVisiveis = filtrarPorEmpresa(rotinas, filtroEmpresa);

  // Contadores reais de envio (mês corrente) — antes eram números fixos no código.
  const [enviosMes, setEnviosMes] = useState<{ whatsapp: number; email: number } | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    contarEnviosMesAction(accessToken).then(res => { if (res.ok) setEnviosMes(res.data || { whatsapp: 0, email: 0 }); });
  }, [accessToken]);

  // Próximo disparo agendado. Fica em estado (e não calculado no render) porque
  // depende do relógio: o intervalo mantém o "em X min" andando sozinho.
  const [proximoDisparo, setProximoDisparo] = useState<{ nome: string; horario: string; quando: string } | null>(null);

  useEffect(() => {
    const atualizar = () => setProximoDisparo(proximoDisparoDe(filtrarPorEmpresa(rotinas, filtroEmpresa)));
    atualizar();
    const timer = setInterval(atualizar, 60_000);
    return () => clearInterval(timer);
  }, [rotinas, filtroEmpresa]);

  // Funcionários ativos disponíveis para seleção como destinatários (agrupados por cargo,
  // já que não existe uma coluna de "departamento" na tabela de funcionários).
  const [funcionarios, setFuncionarios] = useState<FuncionarioParaAutomacao[]>([]);
  const gruposCargo = funcionarios.reduce<Record<string, FuncionarioParaAutomacao[]>>((acc, f) => {
    const cargo = f.cargo || 'Sem Cargo';
    (acc[cargo] ||= []).push(f);
    return acc;
  }, {});

  // Modal de criação/edição de automação
  const formVazio: FormAutomacao = {
    nome: '', descricao: '', tipo: 'CRON', gatilho: '', canais: [], publico_alvo: '', empresaId: null, destinatarios: [], mensagem: '', horario: '08:00', dias_semana: [1, 2, 3, 4, 5],
    provedor_whatsapp: 'PADRAO', meta_template_nome: '', meta_template_idioma: 'pt_BR', meta_template_variaveis: 'primeiro_nome',
    publico_dinamico: 'PADRAO',
    fonte_dados: null, evento_sistema: null, apenas_agendamento: false,
  };
  const [modalAutomacao, setModalAutomacao] = useState<{ open: boolean; isNew: boolean; id: number | null; chave?: string; modoTodos: boolean; form: FormAutomacao } | null>(null);
  const [salvandoAutomacao, setSalvandoAutomacao] = useState(false);

  // Recarrega os funcionários disponíveis toda vez que a empresa escolhida no
  // modal muda, pra não deixar marcar gente de outra empresa como destinatário.
  useEffect(() => {
    if (!accessToken || !modalAutomacao?.open) return;
    listarFuncionariosParaAutomacaoAction(modalAutomacao.form.empresaId, accessToken).then(res => {
      if (res.ok) setFuncionarios(res.data || []);
    });
  }, [accessToken, modalAutomacao?.open, modalAutomacao?.form.empresaId]);

  const abrirModalCriar = () => setModalAutomacao({
    open: true, isNew: true, id: null, modoTodos: true,
    form: { ...formVazio, empresaId: empresasCatalogoVisivel.length === 1 ? empresasCatalogoVisivel[0].id : null },
  });

  const abrirModalEditar = (rotina: RotinaAutomacaoDB) => setModalAutomacao({
    open: true,
    isNew: false,
    id: rotina.id,
    chave: rotina.chave,
    modoTodos: (rotina.destinatarios || []).length === 0,
    form: {
      nome: rotina.nome,
      descricao: rotina.descricao || '',
      tipo: rotina.tipo,
      gatilho: rotina.gatilho || '',
      canais: rotina.canais || [],
      publico_alvo: rotina.publico_alvo || '',
      empresaId: rotina.empresa_id,
      destinatarios: rotina.destinatarios || [],
      mensagem: rotina.mensagem || '',
      horario: rotina.horario || '08:00',
      dias_semana: (rotina.dias_semana && rotina.dias_semana.length > 0) ? rotina.dias_semana : [1, 2, 3, 4, 5],
      provedor_whatsapp: rotina.provedor_whatsapp || 'PADRAO',
      meta_template_nome: rotina.meta_template_nome || '',
      meta_template_idioma: rotina.meta_template_idioma || 'pt_BR',
      meta_template_variaveis: (rotina.meta_template_variaveis || ['primeiro_nome']).join(', '),
      publico_dinamico: rotina.publico_dinamico || 'PADRAO',
      fonte_dados: rotina.fonte_dados || null,
      evento_sistema: rotina.evento_sistema || null,
      apenas_agendamento: (rotina.canais || []).length === 0,
    }
  });

  const alternarDiaSemana = (dia: number) => {
    if (!modalAutomacao) return;
    const jaTem = modalAutomacao.form.dias_semana.includes(dia);
    const dias_semana = jaTem ? modalAutomacao.form.dias_semana.filter(d => d !== dia) : [...modalAutomacao.form.dias_semana, dia];
    setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, dias_semana } });
  };

  const alternarCanalModal = (canal: string) => {
    if (!modalAutomacao) return;
    const jaTem = modalAutomacao.form.canais.includes(canal);
    const canais = jaTem ? modalAutomacao.form.canais.filter(c => c !== canal) : [...modalAutomacao.form.canais, canal];
    setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, canais } });
  };

  const alternarDestinatario = (nome: string) => {
    if (!modalAutomacao) return;
    const jaTem = modalAutomacao.form.destinatarios.includes(nome);
    const destinatarios = jaTem ? modalAutomacao.form.destinatarios.filter(n => n !== nome) : [...modalAutomacao.form.destinatarios, nome];
    setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, destinatarios } });
  };

  const alternarGrupoCargo = (nomesDoGrupo: string[]) => {
    if (!modalAutomacao) return;
    const todosMarcados = nomesDoGrupo.every(n => modalAutomacao.form.destinatarios.includes(n));
    const destinatarios = todosMarcados
      ? modalAutomacao.form.destinatarios.filter(n => !nomesDoGrupo.includes(n))
      : [...new Set([...modalAutomacao.form.destinatarios, ...nomesDoGrupo])];
    setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, destinatarios } });
  };

  const salvarAutomacao = async () => {
    if (!modalAutomacao) return;
    // Público dinâmico (aniversariantes, ponto incompleto) calcula os destinatários sozinho
    const modoAniversariantes = modalAutomacao.form.publico_dinamico !== 'PADRAO';
    if (!modalAutomacao.form.apenas_agendamento && !modoAniversariantes && !modalAutomacao.modoTodos && modalAutomacao.form.destinatarios.length === 0) {
      toast('Selecione ao menos um funcionário, ou marque "Todos os funcionários ativos".', 'error');
      return;
    }

    setSalvandoAutomacao(true);
    const payload: FormAutomacao = {
      ...modalAutomacao.form,
      destinatarios: modoAniversariantes || modalAutomacao.modoTodos ? [] : modalAutomacao.form.destinatarios,
    };
    const res = modalAutomacao.isNew
      ? await criarAutomacaoAction(payload, accessToken)
      : await atualizarAutomacaoAction(modalAutomacao.id!, payload, accessToken);
    setSalvandoAutomacao(false);

    if (!res.ok) {
      toast('Erro ao salvar a automação: ' + res.erro, 'error');
      return;
    }
    setModalAutomacao(null);
    carregarRotinas();
  };

  const excluirAutomacao = async () => {
    if (!modalAutomacao?.id) return;
    if (!(await confirmar({ message: `Excluir a automação "${modalAutomacao.form.nome}"? Isso não pode ser desfeito.`, danger: true, confirmLabel: 'Excluir' }))) return;

    setSalvandoAutomacao(true);
    const res = await excluirAutomacaoAction(modalAutomacao.id, accessToken);
    setSalvandoAutomacao(false);

    if (!res.ok) {
      toast('Erro ao excluir a automação: ' + res.erro, 'error');
      return;
    }
    setModalAutomacao(null);
    carregarRotinas();
  };

  // Função para alternar o status da rotina (Ligar/Desligar).
  // Atualiza otimisticamente e grava em parametros_automacoes: é essa coluna `ativo`
  // que o Cron consulta antes de disparar, então isto realmente liga/desliga o envio.
  const toggleStatus = async (id: number, ativoAtual: boolean) => {
    const novoStatus = !ativoAtual;
    setRotinas(prev => prev.map(r => r.id === id ? { ...r, ativo: novoStatus } : r));

    const res = await alternarStatusAutomacaoAction(id, novoStatus, accessToken);
    if (!res.ok) {
      toast('Erro ao atualizar o status: ' + res.erro, 'error');
      setRotinas(prev => prev.map(r => r.id === id ? { ...r, ativo: ativoAtual } : r));
    }
  };

  // Duplicar: clone do card (tudo igual, só ID e nome novos — "Nome(1)"), nasce desligado
  const [duplicandoId, setDuplicandoId] = useState<number | null>(null);
  const duplicar = async (rotina: RotinaAutomacaoDB) => {
    setDuplicandoId(rotina.id);
    const res = await duplicarAutomacaoAction(rotina.id, accessToken);
    setDuplicandoId(null);
    if (!res.ok) { toast('Erro ao duplicar: ' + res.erro, 'error'); return; }
    toast(`Cópia criada: ${res.data?.nome} — nasce DESLIGADA pra não disparar em dobro. Ajuste e ligue quando quiser.`, 'success');
    carregarRotinas();
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar os Agendamentos e Disparos." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      {/* HEADER TÉCNICO */}
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Agendamentos e Disparos" descricao="Automações de lembretes e rotinas diárias via WhatsApp e e-mail." /></div>
      </div>

      <div className="flex-grow p-4 md:p-8 max-w-7xl mx-auto w-full space-y-6">
        
        <div className="flex justify-end">
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <select
              value={filtroEmpresa ?? ''}
              onChange={(e) => setFiltroEmpresa(e.target.value ? Number(e.target.value) : null)}
              disabled={empresasCatalogoVisivel.length <= 1}
              className="h-9 text-sm disabled:cursor-not-allowed px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            >
              {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
              {empresasCatalogoVisivel.map((e) => (
                <option key={e.id} value={e.id}>{e.nome}</option>
              ))}
            </select>
            <button onClick={abrirModalCriar} className={`${botaoCls('primario')} flex-1`}>
              <Icone emoji="➕" /> Criar Nova Automação
            </button>
          </div>
        </div>

        {/* MÉTRICAS RÁPIDAS */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line border-l-4 border-l-navy">
            <p className="text-[12px] font-medium text-subtle mb-1">Rotinas Ativas</p>
            <p className="text-2xl font-semibold text-title">{rotinasVisiveis.filter(r => r.ativo).length}</p>
          </div>
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line border-l-4 border-l-green-600">
            <p className="text-[12px] font-medium text-subtle mb-1">WhatsApp Enviados</p>
            <p className="text-2xl font-semibold text-green-600">{enviosMes === null ? '…' : enviosMes.whatsapp} <span className="text-[11px] text-subtle font-medium">este mês</span></p>
          </div>
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line border-l-4 border-l-accent">
            <p className="text-[12px] font-medium text-subtle mb-1">E-mails Enviados</p>
            <p className="text-2xl font-semibold text-accent">{enviosMes === null ? '…' : enviosMes.email} <span className="text-[11px] text-subtle font-medium">este mês</span></p>
          </div>
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line border-l-4 border-l-[#7C3AED]">
            <p className="text-[12px] font-medium text-subtle mb-1">Próximo Disparo</p>
            {proximoDisparo === null ? (
              <p className="text-sm font-semibold text-subtle mt-2">Nenhum agendado</p>
            ) : (
              <>
                <p className="text-2xl font-semibold text-[#7C3AED]">
                  {proximoDisparo.horario} <span className="text-[11px] text-subtle font-medium">{proximoDisparo.quando}</span>
                </p>
                <p className="text-[11px] text-muted font-semibold truncate" title={proximoDisparo.nome}>{proximoDisparo.nome}</p>
              </>
            )}
          </div>
        </div>

        {/* GRID DE CARDS DE AUTOMAÇÃO */}
        {rotinasLoading ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin"></div>
          </div>
        ) : rotinasVisiveis.length === 0 ? (
          <div className="text-center py-16 text-sm text-subtle font-medium">
            {rotinas.length === 0
              ? <>Nenhuma automação cadastrada em <code>parametros_automacoes</code> ainda.</>
              : 'Nenhuma automação para esta empresa.'}
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 pt-4">
          {rotinasVisiveis.map((rotina) => (
            <div key={rotina.id} className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden flex flex-col transition-all hover:shadow-md">
              <div className="p-5 flex-grow">
                <div className="flex justify-between items-start mb-4">
                  <span className={`text-[11px] font-semibold px-3 py-1 rounded-full ${rotina.tipo === 'CRON' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200'}`}>
                    {rotina.tipo === 'CRON' ? <><Icone emoji="⏱️" /> Agendamento (Cron)</> : <><Icone emoji="⚡" /> Evento (Webhook)</>}
                  </span>
                  
                  {/* Toggle Switch */}
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" className="sr-only peer" checked={rotina.ativo} onChange={() => toggleStatus(rotina.id, rotina.ativo)} />
                    <div className="w-11 h-6 bg-line-strong peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-surface after:border-line-strong after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-green-600"></div>
                  </label>
                </div>

                <h3 className={`text-lg font-semibold tracking-tight mb-2 ${rotina.ativo ? 'text-title' : 'text-subtle'}`}>
                  {rotina.nome}
                </h3>
                <p className="text-sm text-muted font-medium leading-relaxed mb-6">
                  {rotina.descricao}
                </p>

                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="text-subtle text-sm"><Icone emoji="🎯" /></span>
                    <span className="text-xs font-semibold text-ink">{rotina.publico_alvo}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-subtle text-sm"><Icone emoji="🔄" /></span>
                    <span className="text-xs font-semibold text-accent bg-blue-50 px-2 py-0.5 rounded border border-blue-100">{rotina.gatilho}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-subtle text-sm"><Icone emoji="🏭" /></span>
                    <span className="text-xs font-semibold text-ink">
                      {rotina.empresa_id ? (empresasCatalogo.find(e => e.id === rotina.empresa_id)?.nome || 'Empresa removida') : 'Todas as empresas'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-surface-alt border-t border-line p-4 flex justify-between items-center">
                <div className="flex gap-2 flex-wrap">
                  {rotina.canais.length === 0 && (
                    <span className="bg-sky-100 text-sky-700 text-[11px] font-medium px-2 py-1 rounded-md border border-sky-200" title="Card só de controle — não envia mensagem">
                      <Icone emoji="⏱️" /> Apenas agendamento
                    </span>
                  )}
                  {rotina.canais.includes('WhatsApp') && (
                    <>
                      <span className="bg-emerald-100 text-emerald-700 text-[11px] font-medium px-2 py-1 rounded-md border border-emerald-200">
                        WhatsApp
                      </span>
                      <span
                        className="bg-sky-100 text-sky-700 text-[11px] font-medium px-2 py-1 rounded-md border border-sky-200"
                        title="Provedor usado para o disparo por WhatsApp desta automação"
                      >
                        {rotina.provedor_whatsapp === 'ZAPI' ? 'Z-API' : rotina.provedor_whatsapp === 'META' ? 'Meta' : 'Padrão'}
                      </span>
                    </>
                  )}
                  {rotina.canais.includes('E-mail') && (
                    <span className="bg-line text-ink text-[11px] font-medium px-2 py-1 rounded-md border border-line-strong">
                      E-mail
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button onClick={() => duplicar(rotina)} disabled={duplicandoId === rotina.id} title="Cria uma cópia deste card (desligada), com o nome + (1)" className="text-[12px] font-medium text-muted hover:underline disabled:opacity-50">
                    {duplicandoId === rotina.id ? 'Duplicando...' : 'Duplicar ⧉'}
                  </button>
                  <button onClick={() => abrirModalEditar(rotina)} className="text-[12px] font-medium text-accent hover:underline">
                    Configurar <Icone emoji="⚙️" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
        )}

      </div>

      {/* MODAL DE CRIAR/EDITAR AUTOMAÇÃO */}
      {modalAutomacao?.open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <h3 className="text-base font-semibold text-title">
                {modalAutomacao.isNew ? <><Icone emoji="➕" /> Nova Automação</> : <><Icone emoji="⚙️" /> Configurar Automação</>}
              </h3>
              <button onClick={() => setModalAutomacao(null)} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Nome da Automação</label>
                <input
                  type="text"
                  className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={modalAutomacao.form.nome}
                  onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, nome: e.target.value } })}
                  placeholder="Ex: Cobrança Preventiva (Locação)"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Empresa</label>
                <select
                  className="w-full text-sm cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={modalAutomacao.form.empresaId ?? ''}
                  onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, empresaId: e.target.value ? Number(e.target.value) : null } })}
                  disabled={empresasCatalogoVisivel.length <= 1}
                >
                  {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
                  {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
                <p className="text-[11px] text-subtle mt-1">
                  Restringe quem recebe (funcionários dessa empresa) e quem pode configurar esta automação. "Todas as empresas" mantém o comportamento de sempre.
                </p>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Descrição</label>
                <textarea
                  className="w-full text-sm py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  rows={2}
                  value={modalAutomacao.form.descricao}
                  onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, descricao: e.target.value } })}
                  placeholder="O que esta automação faz?"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Tipo</label>
                <select
                  className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={modalAutomacao.form.tipo}
                  onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, tipo: e.target.value as 'CRON' | 'WEBHOOK' } })}
                >
                  <option value="CRON">Agendamento (Cron)</option>
                  <option value="WEBHOOK">Evento (Webhook)</option>
                </select>
              </div>

              {modalAutomacao.form.tipo === 'CRON' ? (
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Horário do Disparo</label>
                  <input
                    type="time"
                    step={300}
                    className="w-full text-sm mb-3 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={modalAutomacao.form.horario}
                    onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, horario: e.target.value } })}
                  />
                  <label className="block text-[12px] font-medium text-muted mb-2">Dias da Semana</label>
                  <div className="flex gap-1.5 flex-wrap">
                    {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((label, dia) => (
                      <button
                        type="button"
                        key={dia}
                        onClick={() => alternarDiaSemana(dia)}
                        className={`w-11 h-9 rounded-lg text-[11px] font-semibold transition-colors ${modalAutomacao.form.dias_semana.includes(dia) ? 'bg-accent text-white' : 'bg-surface-muted text-muted border border-line-strong'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-subtle mt-1">O motor de Cron verifica os horários a cada 5 minutos.</p>

                  <label className="block text-[12px] font-medium text-muted mb-1 mt-3">Fonte de Dados (lista dinâmica)</label>
                  <select
                    className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={modalAutomacao.form.fonte_dados ?? ''}
                    onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, fonte_dados: e.target.value || null } })}
                  >
                    <option value="">Nenhuma (mensagem simples)</option>
                    {FONTES_DADOS_DISPONIVEIS.map(f => <option key={f.valor} value={f.valor}>{f.label}</option>)}
                  </select>
                  <p className="text-[11px] text-subtle mt-1">
                    {modalAutomacao.form.fonte_dados
                      ? <>Preenche <code>{'{{lista}}'}</code> e <code>{'{{quantidade}}'}</code> na mensagem automaticamente a cada execução. Se não houver nada a reportar no dia, esta automação não dispara.</>
                      : 'Sem fonte de dados, a mensagem usa só as variáveis do funcionário destinatário (nome) — nenhuma lista é calculada.'}
                  </p>
                </div>
              ) : (
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Evento do Sistema</label>
                  <select
                    disabled={modalAutomacao.form.apenas_agendamento}
                    className="w-full text-sm cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={modalAutomacao.form.evento_sistema ?? ''}
                    onChange={e => {
                      const evento = EVENTOS_SISTEMA_DISPONIVEIS.find(ev => ev.valor === e.target.value);
                      setModalAutomacao({
                        ...modalAutomacao,
                        form: { ...modalAutomacao.form, evento_sistema: evento?.valor || null, gatilho: evento?.label || '' },
                      });
                    }}
                  >
                    <option value="">Nenhum (não dispara sozinho)</option>
                    {EVENTOS_SISTEMA_DISPONIVEIS.map(ev => <option key={ev.valor} value={ev.valor}>{ev.label}</option>)}
                  </select>
                  {modalAutomacao.form.apenas_agendamento ? (
                    <p className="text-[11px] text-subtle mt-1">Card de controle — não reage a evento (a rotina é chamada pelo agendamento do sistema).</p>
                  ) : modalAutomacao.form.evento_sistema ? (
                    <p className="text-[11px] text-subtle mt-1">
                      Variáveis disponíveis: {EVENTOS_SISTEMA_DISPONIVEIS.find(ev => ev.valor === modalAutomacao.form.evento_sistema)?.variaveis.map(v => <code key={v} className="mr-1">{`{{${v}}}`}</code>)}
                      {' '}(além de <code>{'{{primeiro_nome}}'}</code>/<code>{'{{nome_completo}}'}</code>/<code>{'{{empresa}}'}</code> do destinatário). Pode haver mais de uma automação para o mesmo evento.
                    </p>
                  ) : (
                    <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 mt-1">
                      <Icone emoji="⚠️" /> Sem evento de sistema vinculado — esta automação nunca vai disparar sozinha. Um evento novo, que o sistema ainda não sabe detectar, precisa ser adicionado ao código uma vez.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Mensagem</label>
                <textarea
                  className="w-full text-sm font-mono py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  rows={4}
                  value={modalAutomacao.form.mensagem}
                  onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, mensagem: e.target.value } })}
                  placeholder={'Olá, *{{primeiro_nome}}*! Não esqueça de bater o ponto.'}
                />
                <p className="text-[11px] text-subtle mt-1">
                  Placeholders disponíveis: <code>{'{{primeiro_nome}}'}</code>, <code>{'{{nome_completo}}'}</code> e <code>{'{{empresa}}'}</code> sempre; mais as variáveis da Fonte de Dados ou do Evento do Sistema escolhidos acima, se houver. <code>{'{{empresa}}'}</code> resolve o nome curto da empresa do próprio destinatário.
                </p>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Público-Alvo</label>
                <input
                  type="text"
                  className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={modalAutomacao.form.publico_alvo}
                  onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, publico_alvo: e.target.value } })}
                  placeholder="Ex: Técnicos de Campo"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-2">Canais de Disparo</label>
                <div className="flex flex-wrap gap-4">
                  <label className={`flex items-center gap-2 text-xs font-semibold text-ink ${modalAutomacao.form.apenas_agendamento ? 'opacity-40' : 'cursor-pointer'}`}>
                    <input type="checkbox" disabled={modalAutomacao.form.apenas_agendamento} checked={modalAutomacao.form.canais.includes('WhatsApp')} onChange={() => alternarCanalModal('WhatsApp')} />
                    WhatsApp
                  </label>
                  <label className={`flex items-center gap-2 text-xs font-semibold text-ink ${modalAutomacao.form.apenas_agendamento ? 'opacity-40' : 'cursor-pointer'}`}>
                    <input type="checkbox" disabled={modalAutomacao.form.apenas_agendamento} checked={modalAutomacao.form.canais.includes('E-mail')} onChange={() => alternarCanalModal('E-mail')} />
                    E-mail
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!modalAutomacao.form.apenas_agendamento}
                      onChange={e => setModalAutomacao({
                        ...modalAutomacao,
                        modoTodos: e.target.checked ? true : modalAutomacao.modoTodos,
                        form: e.target.checked
                          ? { ...modalAutomacao.form, apenas_agendamento: true, canais: [], evento_sistema: null, fonte_dados: null, destinatarios: [], publico_dinamico: 'PADRAO' }
                          : { ...modalAutomacao.form, apenas_agendamento: false },
                      })}
                    />
                    <Icone emoji="⏱️" /> Apenas agendamento (sem mensagem)
                  </label>
                </div>
                {modalAutomacao.form.apenas_agendamento && (
                  <p className="text-[11px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-2 py-1.5 mt-2">
                    Card só de controle: liga/desliga uma rotina automática do sistema (ex.: consulta semanal de multas). Não envia mensagem a ninguém — sem evento, destinatários ou template.
                  </p>
                )}
              </div>

              {modalAutomacao.form.canais.includes('WhatsApp') && (
                <div className="p-3 bg-surface-alt rounded-lg space-y-3">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-2">Provedor WhatsApp</label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['PADRAO', 'ZAPI', 'META'] as const).map(p => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, provedor_whatsapp: p } })}
                          className={`p-2 rounded-lg text-[11px] font-semibold border-2 ${modalAutomacao.form.provedor_whatsapp === p ? 'border-accent bg-blue-50 text-accent' : 'border-line text-subtle'}`}
                        >
                          {p === 'PADRAO' ? 'Padrão do sistema' : p === 'ZAPI' ? 'Z-API' : 'Meta'}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-subtle mt-1">
                      "Padrão" segue o interruptor global de Envio em /admin/integração. Z-API ou Meta forçam esse provedor só para esta automação.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Template da Meta (opcional)</label>
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      <input
                        type="text"
                        className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                        value={modalAutomacao.form.meta_template_nome}
                        onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, meta_template_nome: e.target.value } })}
                        placeholder="Nome do template (ex: lembrete_ponto_entrada)"
                      />
                      <input
                        type="text"
                        className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                        value={modalAutomacao.form.meta_template_idioma}
                        onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, meta_template_idioma: e.target.value } })}
                        placeholder="Idioma (ex: pt_BR)"
                      />
                    </div>
                    <input
                      type="text"
                      className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                      value={modalAutomacao.form.meta_template_variaveis}
                      onChange={e => setModalAutomacao({ ...modalAutomacao, form: { ...modalAutomacao.form, meta_template_variaveis: e.target.value } })}
                      placeholder="Variáveis, na ordem do template (ex: primeiro_nome)"
                    />
                    <p className="text-[11px] text-subtle mt-1">
                      Só é usado quando o provedor efetivo do disparo (Padrão ou explícito) for a Meta. Sem template configurado, tenta texto livre — só funciona se o destinatário tiver falado com o número nas últimas 24h.
                    </p>
                  </div>
                </div>
              )}

              <div className={modalAutomacao.form.apenas_agendamento ? 'hidden' : ''}>
                <label className="block text-[12px] font-medium text-muted mb-2">Destinatários do Disparo</label>
                <div className="flex flex-wrap gap-4 mb-3">
                  <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="radio"
                      name="modoDestinatarios"
                      checked={modalAutomacao.modoTodos && modalAutomacao.form.publico_dinamico === 'PADRAO'}
                      onChange={() => setModalAutomacao({ ...modalAutomacao, modoTodos: true, form: { ...modalAutomacao.form, publico_dinamico: 'PADRAO' } })}
                    />
                    Todos os funcionários ativos
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="radio"
                      name="modoDestinatarios"
                      checked={!modalAutomacao.modoTodos && modalAutomacao.form.publico_dinamico === 'PADRAO'}
                      onChange={() => setModalAutomacao({ ...modalAutomacao, modoTodos: false, form: { ...modalAutomacao.form, publico_dinamico: 'PADRAO' } })}
                    />
                    Selecionar funcionários específicos
                  </label>
                  <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="radio"
                      name="modoDestinatarios"
                      checked={modalAutomacao.form.publico_dinamico === 'ANIVERSARIANTES_FUNCIONARIOS'}
                      onChange={() => setModalAutomacao({
                        ...modalAutomacao,
                        modoTodos: true,
                        form: {
                          ...modalAutomacao.form,
                          publico_dinamico: 'ANIVERSARIANTES_FUNCIONARIOS',
                          destinatarios: [],
                          mensagem: modalAutomacao.form.mensagem || '🎉 Feliz aniversário, {{primeiro_nome}}! Toda a equipe {{empresa}} deseja um dia incrível! 🎂',
                        }
                      })}
                    />
                    <Icone emoji="🎂" /> Aniversariantes do dia (funcionários)
                  </label>
                  {modalAutomacao.form.tipo === 'CRON' && (
                    <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                      <input
                        type="radio"
                        name="modoDestinatarios"
                        checked={modalAutomacao.form.publico_dinamico === 'PONTO_INCOMPLETO_ONTEM'}
                        onChange={() => setModalAutomacao({
                          ...modalAutomacao,
                          modoTodos: true,
                          form: {
                            ...modalAutomacao.form,
                            publico_dinamico: 'PONTO_INCOMPLETO_ONTEM',
                            destinatarios: [],
                            canais: modalAutomacao.form.canais.includes('WhatsApp') ? modalAutomacao.form.canais : [...modalAutomacao.form.canais, 'WhatsApp'],
                            mensagem: modalAutomacao.form.mensagem || 'Olá, {{primeiro_nome}}! Vimos que você não bateu o ponto de {{batida}} ontem ({{data}}). Deseja justificar agora? Responda SIM e informe o horário, ou já mande o horário direto (ex: 18:00). Se não quiser, responda NÃO.',
                          }
                        })}
                      />
                      <Icone emoji="⏰" /> Ponto incompleto ontem (só entrada ou só saída)
                    </label>
                  )}
                  {modalAutomacao.form.tipo === 'CRON' && (
                    <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                      <input
                        type="radio"
                        name="modoDestinatarios"
                        checked={modalAutomacao.form.publico_dinamico === 'SEM_PONTO_ONTEM'}
                        onChange={() => setModalAutomacao({
                          ...modalAutomacao,
                          modoTodos: true,
                          form: {
                            ...modalAutomacao.form,
                            publico_dinamico: 'SEM_PONTO_ONTEM',
                            destinatarios: [],
                            canais: modalAutomacao.form.canais.includes('WhatsApp') ? modalAutomacao.form.canais : [...modalAutomacao.form.canais, 'WhatsApp'],
                            mensagem: modalAutomacao.form.mensagem || 'Olá, {{primeiro_nome}}! Vimos que você não registrou ponto ontem ({{data}}). Foi falta justificada ou atestado? Responda ABONAR para justificar e enviar o atestado, ou NÃO.',
                          }
                        })}
                      />
                      <Icone emoji="🩺" /> Não bateu ponto ontem (oferece abonar)
                    </label>
                  )}
                </div>

                {modalAutomacao.form.publico_dinamico === 'ANIVERSARIANTES_FUNCIONARIOS' && (
                  <p className="text-[11px] text-muted bg-surface-alt border border-line rounded-lg p-2 mb-1">
                    Recalculado a cada execução: dispara só para quem faz aniversário no dia, com base na Data de Nascimento cadastrada em RH → Funcionários. Configure o horário/dias abaixo cobrindo todos os 7 dias da semana, já que aniversário não respeita dia útil.
                  </p>
                )}
                {modalAutomacao.form.publico_dinamico === 'SEM_PONTO_ONTEM' && (
                  <p className="text-[11px] text-muted bg-surface-alt border border-line rounded-lg p-2 mb-1">
                    Recalculado a cada execução: dispara pra quem usa o ponto via WhatsApp, tem <strong>contrato que desconta falta</strong> e não registrou nenhuma batida ontem num dia em que deveria trabalhar — dia útil (fora feriado da empresa dele) ou, pra quem aparece na Escala de Trabalho nos últimos 30 dias, só se estava escalado ontem. Ficam de fora férias, afastamento, abono e quem já tem pedido pendente. Variável: <strong>{'{{data}}'}</strong>. Respondendo ABONAR, o bot pede o motivo e o atestado e cria um abono <strong>pendente pro RH aprovar</strong>. Só WhatsApp.
                  </p>
                )}
                {modalAutomacao.form.publico_dinamico === 'PONTO_INCOMPLETO_ONTEM' && (
                  <p className="text-[11px] text-muted bg-surface-alt border border-line rounded-lg p-2 mb-1">
                    Recalculado a cada execução: dispara só para quem usa o ponto via WhatsApp e ontem bateu só a entrada ou só a saída (sem justificativa pendente nem abono). Variáveis: <strong>{'{{batida}}'}</strong> (entrada/saída) e <strong>{'{{data}}'}</strong> (dd/mm/aaaa). A resposta cai direto no bot: o funcionário manda só o horário e vira uma justificativa <strong>pendente pro RH aprovar</strong>, já com a data de ontem. Quem estiver no meio de outra conversa com o bot na hora do disparo fica de fora daquele dia. Só WhatsApp.
                  </p>
                )}

                {!modalAutomacao.modoTodos && modalAutomacao.form.publico_dinamico === 'PADRAO' && (
                  <div className="border border-line-strong rounded-lg max-h-56 overflow-y-auto">
                    {Object.keys(gruposCargo).length === 0 ? (
                      <p className="text-xs text-center text-subtle py-4">Nenhum funcionário ativo cadastrado.</p>
                    ) : (
                      Object.entries(gruposCargo).map(([cargo, lista]) => {
                        const nomesDoGrupo = lista.map(f => f.nome_completo);
                        const todosMarcados = nomesDoGrupo.every(n => modalAutomacao.form.destinatarios.includes(n));
                        return (
                          <div key={cargo} className="border-b border-line last:border-b-0">
                            <label className="flex items-center gap-2 px-3 py-2 bg-surface-alt cursor-pointer">
                              <input type="checkbox" checked={todosMarcados} onChange={() => alternarGrupoCargo(nomesDoGrupo)} />
                              <span className="text-[11px] font-medium text-ink">{cargo} ({lista.length})</span>
                            </label>
                            {lista.map(f => (
                              <label key={f.nome_completo} className="flex items-center gap-2 px-6 py-1.5 cursor-pointer hover:bg-surface-alt">
                                <input
                                  type="checkbox"
                                  checked={modalAutomacao.form.destinatarios.includes(f.nome_completo)}
                                  onChange={() => alternarDestinatario(f.nome_completo)}
                                />
                                <span className="text-xs font-medium text-ink">{f.nome_completo}</span>
                              </label>
                            ))}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
                {modalAutomacao.form.publico_dinamico === 'PADRAO' && (
                <p className="text-[11px] text-subtle mt-1">
                  {modalAutomacao.modoTodos
                    ? 'Válido apenas para automações que disparam para a equipe interna cadastrada em Funcionários.'
                    : `${modalAutomacao.form.destinatarios.length} funcionário(s) selecionado(s).`}
                </p>
                )}
              </div>

              {!modalAutomacao.isNew && modalAutomacao.chave && (
                <div className="bg-surface-alt border border-line rounded-lg p-3">
                  <p className="text-[12px] font-medium text-muted mb-1">Identificador Técnico (chave)</p>
                  <p className="text-xs font-mono text-accent">{modalAutomacao.chave}</p>
                  <p className="text-[11px] text-subtle mt-1">Identificador interno estável, usado nos registros de envio e na última execução. Não muda ao editar o nome. Quem liga esta automação ao Cron ou a um evento do sistema são os campos "Fonte de Dados"/"Evento do Sistema" acima, não esta chave.</p>
                </div>
              )}
            </div>

            <div className="border-t border-line p-4 flex justify-between items-center flex-shrink-0 bg-surface-alt">
              {!modalAutomacao.isNew ? (
                <button
                  onClick={excluirAutomacao}
                  disabled={salvandoAutomacao}
                  className="text-[12px] font-medium text-red-600 hover:underline disabled:opacity-50"
                >
                  <Icone emoji="🗑️" /> Excluir
                </button>
              ) : <span />}
              <div className="flex gap-2">
                <button
                  onClick={() => setModalAutomacao(null)}
                  disabled={salvandoAutomacao}
                  className="px-5 py-2.5 rounded-lg font-semibold text-xs text-muted hover:bg-surface-muted transition-colors disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  onClick={salvarAutomacao}
                  disabled={salvandoAutomacao}
                  className={botaoCls('primario', 'sm')}
                >
                  {salvandoAutomacao ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}