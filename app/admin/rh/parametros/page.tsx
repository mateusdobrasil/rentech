"use client";

import { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { Analytics } from "@vercel/analytics/next";
import {
  salvarFeriadoAction, excluirFeriadoAction,
  adicionarCatalogoAction, removerCatalogoAction, atualizarFontesCargoAction,
  salvarRegraAction, excluirRegraAction
} from '../actions/actions-parametros';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { BASES_FERIAS, type BaseFerias } from '../../../lib/calculoFerias';
import BuscarFeriados from './BuscarFeriados';
import ConvencaoColetiva from './ConvencaoColetiva';
import { listarConvencoesAction } from '../actions/actions-convencao';
import { convencaoNaData, extrasAbaixoDaConvencao, type ConvencaoColetiva as Convencao } from '../../../lib/convencaoColetiva';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';
import { CampoMoeda } from '../../../components/ui/CampoMoeda';

interface RegraRH {
  id?: string;
  nome_regra: string;
  paga_salario_base: boolean;
  calcula_extras_padrao: boolean;
  percentual_extra_semana: number;
  percentual_extra_sabado: number;
  tipo_pagamento_fds: 'HORA_PERCENTUAL' | 'VALOR_DIARIA';
  percentual_extra_dom_fer: number;
  valor_diaria_fds: number;
  desconta_faltas: boolean;
  direito_vr: boolean;
  direito_vt: boolean;
  modalidade_beneficio: 'POR_DIA' | 'VALOR_FECHADO';
  recebe_holerite_contabilidade: boolean;
  so_documental: boolean;
  recebe_fechamento: boolean;
  recebe_holerite: boolean;
  // Diária por dia excedente: cada dia com ponto além de dias_base_mes paga uma
  // diária, no valor da ficha do funcionário (folha_funcionarios.diaria_extra).
  paga_dias_excedentes: boolean;
  dias_base_mes: number | null;
  // Redução sazonal: contrato permite meio salário (base + complemento) em dois
  // meses do ano escolhidos na ficha de cada funcionário (aba Bônus e Descontos
  // do Holerite). Desligado aqui, a opção nem aparece na ficha.
  permite_reducao_sazonal: boolean;
  // 13º Salário Integral: contrato tem direito ao 13º calculado e PAGO por
  // nós (ver /admin/rh/decimo-terceiro — 2 parcelas, INSS/IRRF, lote PIX e
  // assinatura via Autentique). Desligado (padrão) = 13º só pela
  // contabilidade, mesmo fluxo de sempre (OCR dos PDFs importados).
  decimo_terceiro_integral: boolean;
  // Férias pagas pela empresa (/admin/rh/ferias-afastamentos, aba Pagamento):
  // opção separada da do 13º, com a mesma trava — só vale com "Recebe
  // holerite (contabilidade)?" desmarcado.
  ferias_pela_empresa: boolean;
  // Base do valor das férias da Via Empresa (2026-12-03): Contrato (padrão),
  // Contrato + 1/3 ou Holerite — ver app/lib/calculoFerias.ts.
  ferias_base: BaseFerias;
}

interface ItemCatalogo { id: number; nome: string; recebe_fechamento?: boolean | null; recebe_holerite?: boolean | null; }
// empresa_id null = feriado de todas as empresas (nacional/estadual). Preenchido
// = municipal, vale só para quem é daquela empresa: a Rentech fica em São
// Paulo/SP e a Alfa Light em Osasco/SP.
interface Feriado { id: number; data_feriado: string; descricao: string | null; empresa_id: number | null; }

export default function ParametrosRH() {
  const toast = useToast();
  const confirmar = useConfirm();
  const { usuarioAtual, emailUsuario, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });

  const [regras, setRegras] = useState<RegraRH[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletando, setDeletando] = useState<string | null>(null);

  // Aba ativa: motor de regras, catálogos ou feriados
  const [abaAtiva, setAbaAtiva] = useState<'regras' | 'padroes' | 'feriados' | 'convencao'>('regras');

  // Convenção Coletiva (aba própria): a vigente hoje dá os extras mínimos dos
  // Modelos de Contrato — modelo novo nasce com eles; abaixo = ⚠.
  const [convencoes, setConvencoes] = useState<Convencao[]>([]);
  const convencaoAtual = convencaoNaData(convencoes, new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }));

  // Catálogos de padronização (folha_cargo, folha_tipocontrato e folha_departamento)
  const [cargos, setCargos] = useState<ItemCatalogo[]>([]);
  const [tiposContrato, setTiposContrato] = useState<ItemCatalogo[]>([]);
  const [departamentos, setDepartamentos] = useState<ItemCatalogo[]>([]);
  const [novoCargo, setNovoCargo] = useState('');
  const [novoTipoContrato, setNovoTipoContrato] = useState('');
  const [novoDepartamento, setNovoDepartamento] = useState('');
  const [salvandoCatalogo, setSalvandoCatalogo] = useState(false);

  // Feriados (folha_feriados)
  const [feriados, setFeriados] = useState<Feriado[]>([]);
  const [novoFeriado, setNovoFeriado] = useState<{ data_feriado: string; descricao: string; empresa_id: number | null }>({ data_feriado: '', descricao: '', empresa_id: null });
  const [feriadoEditando, setFeriadoEditando] = useState<Feriado | null>(null);
  const [salvandoFeriado, setSalvandoFeriado] = useState(false);

  // Guarda o nome da regra no momento em que foi aberta para edição.
  // É o que permite detectar (e executar) um renomear de verdade.
  const [nomeOriginal, setNomeOriginal] = useState<string | null>(null);
  
  const formPadrao: RegraRH = {
    nome_regra: '', 
    paga_salario_base: true, 
    calcula_extras_padrao: true,
    percentual_extra_semana: 60,
    percentual_extra_sabado: 60,
    tipo_pagamento_fds: 'HORA_PERCENTUAL', 
    percentual_extra_dom_fer: 100, 
    valor_diaria_fds: 0, 
    desconta_faltas: true,
    direito_vr: false,
    direito_vt: false,
    modalidade_beneficio: 'POR_DIA',
    recebe_holerite_contabilidade: true,
    so_documental: false,
    recebe_fechamento: true,
    recebe_holerite: true,
    paga_dias_excedentes: false,
    dias_base_mes: null,
    permite_reducao_sazonal: false,
    decimo_terceiro_integral: false,
    ferias_pela_empresa: false,
    ferias_base: 'CONTRATO'
  };
  
  const [form, setForm] = useState<RegraRH>(formPadrao);

  // Empresas visíveis para o usuário — só o Administrador global cadastra
  // feriado "de todas"; os demais ficam presos ao vínculo em
  // perfis_usuarios_empresas, igual ao resto do sistema (a action confere de novo).
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const podeCadastrarParaTodas = ehAdministradorGlobal(permissaoBruta);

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

  const empresasVisiveis = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  const nomeEmpresa = (id: number | null) =>
    id === null ? 'Todas as empresas' : (empresasCatalogo.find(e => e.id === id)?.nome || 'Empresa removida');

  useEffect(() => {
    if (!authLoading && !acessoNegado) { carregarRegras(); carregarCatalogos(); carregarFeriados(); carregarConvencoes(); }
  }, [authLoading, acessoNegado]);

  const carregarConvencoes = async () => {
    const res = await listarConvencoesAction(accessToken);
    if (res.ok) setConvencoes(res.info?.convencoes || []);
  };

  // ==========================================================================
  // FERIADOS (folha_feriados): listagem, adição, edição e exclusão
  // ==========================================================================
  const carregarFeriados = async () => {
    const { data, error } = await supabase.from('folha_feriados').select('*').order('data_feriado');
    if (error) {
      toast('Erro ao carregar os feriados: ' + error.message, 'error');
      return;
    }
    setFeriados(data || []);
  };

  const formatarDataBR = (dataIso: string) => dataIso ? dataIso.split('-').reverse().join('/') : '';

  const diaSemanaFeriado = (dataIso: string) => {
    const [ano, mes, dia] = dataIso.split('-').map(Number);
    return ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'][new Date(ano, mes - 1, dia).getDay()];
  };

  const adicionarFeriado = async () => {
    if (!novoFeriado.data_feriado) return toast('Informe a data do feriado.', 'error');

    setSalvandoFeriado(true);
    try {
      const res = await salvarFeriadoAction({
        data_feriado: novoFeriado.data_feriado,
        descricao: novoFeriado.descricao,
        empresa_id: novoFeriado.empresa_id
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      // Mantém a empresa escolhida: cadastrar vários feriados seguidos da mesma
      // cidade é o caso comum (calendário municipal do ano inteiro).
      setNovoFeriado({ data_feriado: '', descricao: '', empresa_id: novoFeriado.empresa_id });
      carregarFeriados();
    } catch (e: any) {
      toast('Erro ao adicionar feriado: ' + e.message, 'error');
    } finally {
      setSalvandoFeriado(false);
    }
  };

  const salvarEdicaoFeriado = async () => {
    if (!feriadoEditando) return;
    if (!feriadoEditando.data_feriado) return toast('Informe a data do feriado.', 'error');

    setSalvandoFeriado(true);
    try {
      const res = await salvarFeriadoAction({
        id: feriadoEditando.id,
        data_feriado: feriadoEditando.data_feriado,
        descricao: feriadoEditando.descricao || '',
        empresa_id: feriadoEditando.empresa_id
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setFeriadoEditando(null);
      carregarFeriados();
    } catch (e: any) {
      toast('Erro ao salvar feriado: ' + e.message, 'error');
    } finally {
      setSalvandoFeriado(false);
    }
  };

  const excluirFeriado = async (f: Feriado) => {
    if (!(await confirmar({ message: `Excluir o feriado ${formatarDataBR(f.data_feriado)}${f.descricao ? ` (${f.descricao})` : ''}?\n\n` +
      `Aplica-se a: ${nomeEmpresa(f.empresa_id)}.\n\n` +
      `Atenção: espelhos de ponto e holerites EM ABERTO deste dia serão recalculados como dia útil. Folhas já fechadas não mudam.`, danger: true, confirmLabel: 'Excluir' }))) return;

    setSalvandoFeriado(true);
    try {
      const res = await excluirFeriadoAction(f.id, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregarFeriados();
    } catch (e: any) {
      toast('Erro ao excluir feriado: ' + e.message, 'error');
    } finally {
      setSalvandoFeriado(false);
    }
  };

  const carregarCatalogos = async () => {
    const [{ data: cargosData, error: cargosError }, { data: tiposData, error: tiposError }, { data: deptosData, error: deptosError }] = await Promise.all([
      supabase.from('folha_cargo').select('*').order('nome'),
      supabase.from('folha_tipocontrato').select('*').order('nome'),
      supabase.from('folha_departamento').select('*').order('nome')
    ]);
    if (cargosError || tiposError || deptosError) {
      toast('Erro ao carregar os catálogos: ' + (cargosError?.message || tiposError?.message || deptosError?.message), 'error');
      return;
    }
    setCargos(cargosData || []);
    setTiposContrato(tiposData || []);
    setDepartamentos(deptosData || []);
  };

  // ==========================================================================
  // CATÁLOGOS DE PADRONIZAÇÃO: cargos e tipos de contrato
  // ==========================================================================
  // Atualiza os interruptores de fontes (3 estados) de um cargo, otimista na UI
  const atualizarFontesCargo = async (cargo: ItemCatalogo, campo: 'fechamento' | 'holerite', valor: string) => {
    const novoValor = valor === 'HERDA' ? null : valor === 'SIM';
    const atualizado = {
      ...cargo,
      recebe_fechamento: campo === 'fechamento' ? novoValor : (cargo.recebe_fechamento ?? null),
      recebe_holerite: campo === 'holerite' ? novoValor : (cargo.recebe_holerite ?? null)
    };
    setCargos(prev => prev.map(c => c.id === cargo.id ? atualizado : c));
    const res = await atualizarFontesCargoAction({
      cargoId: cargo.id,
      recebeFechamento: atualizado.recebe_fechamento ?? null,
      recebeHolerite: atualizado.recebe_holerite ?? null
    }, accessToken);
    if (!res.ok) { toast('Erro ao salvar: ' + res.erro, 'error'); carregarCatalogos(); }
  };

  const adicionarCatalogo = async (tabela: 'folha_cargo' | 'folha_tipocontrato' | 'folha_departamento', nome: string) => {
    const nomeNormalizado = nome.toUpperCase().trim();
    if (!nomeNormalizado) return toast('Digite um nome antes de adicionar.', 'error');

    setSalvandoCatalogo(true);
    try {
      const res = await adicionarCatalogoAction({ tabela, nome: nomeNormalizado }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      if (tabela === 'folha_cargo') setNovoCargo('');
      else if (tabela === 'folha_tipocontrato') setNovoTipoContrato('');
      else setNovoDepartamento('');
      carregarCatalogos();
    } catch (e: any) {
      toast('Erro ao adicionar: ' + e.message, 'error');
    } finally {
      setSalvandoCatalogo(false);
    }
  };

  const removerCatalogo = async (tabela: 'folha_cargo' | 'folha_tipocontrato' | 'folha_departamento', item: ItemCatalogo) => {
    // Só pede confirmação especial pra quem tem vínculo verificado (cargo e
    // departamento); a verificação em si é feita dentro da action.
    if (tabela === 'folha_tipocontrato' && !(await confirmar({ message: `Excluir "${item.nome}" do catálogo?`, danger: true, confirmLabel: 'Excluir' }))) return;
    if (tabela === 'folha_cargo' && !(await confirmar({ message: `Excluir "${item.nome}" do catálogo? (Só é possível se nenhum funcionário o utiliza.)`, danger: true, confirmLabel: 'Excluir' }))) return;
    if (tabela === 'folha_departamento' && !(await confirmar({ message: `Excluir "${item.nome}" do catálogo? (Só é possível se nenhum funcionário o utiliza.)`, danger: true, confirmLabel: 'Excluir' }))) return;

    setSalvandoCatalogo(true);
    try {
      const res = await removerCatalogoAction({ tabela, id: item.id, nome: item.nome }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregarCatalogos();
    } catch (e: any) {
      toast('Erro ao excluir: ' + e.message, 'error');
    } finally {
      setSalvandoCatalogo(false);
    }
  };

  const carregarRegras = async () => {
    setLoading(true);
    const { data, error } = await supabase.from('folha_parametros').select('*').order('nome_regra');
    if (error) {
      toast('Erro ao carregar as regras: ' + error.message, 'error');
    } else if (data) {
      setRegras(data.map(r => ({
        ...r,
        percentual_extra_semana: r.percentual_extra_semana ?? 60,
        percentual_extra_sabado: r.percentual_extra_sabado ?? 60,
        percentual_extra_dom_fer: r.percentual_extra_dom_fer ?? 100,
        tipo_pagamento_fds: r.tipo_pagamento_fds === 'HORA_100' ? 'HORA_PERCENTUAL' : r.tipo_pagamento_fds,
        direito_vr: r.direito_vr ?? false,
        direito_vt: r.direito_vt ?? false,
        modalidade_beneficio: r.modalidade_beneficio || 'POR_DIA',
        recebe_holerite_contabilidade: r.recebe_holerite_contabilidade ?? true,
        so_documental: r.so_documental ?? false,
        recebe_fechamento: r.recebe_fechamento ?? true,
        recebe_holerite: r.recebe_holerite ?? true,
        paga_dias_excedentes: r.paga_dias_excedentes ?? false,
        dias_base_mes: r.dias_base_mes ?? null,
        permite_reducao_sazonal: r.permite_reducao_sazonal ?? false
      })));
    }
    setLoading(false);
  };

  const abrirParaEdicao = (r: RegraRH) => {
    setForm(r);
    setNomeOriginal(r.nome_regra);
  };

  // Modelo novo já nasce com os extras da convenção vigente (o RH pode subir).
  const prepararNovo = () => {
    setForm(convencaoAtual ? {
      ...formPadrao,
      percentual_extra_semana: convencaoAtual.extra_semana_pct,
      percentual_extra_sabado: convencaoAtual.extra_sabado_pct,
      percentual_extra_dom_fer: convencaoAtual.extra_dom_fer_pct
    } : formPadrao);
    setNomeOriginal(null);
  };

  // ==========================================================================
  // VALIDAÇÃO: evita que erro de digitação vire folha de pagamento errada
  // ==========================================================================
  const validarRegra = (r: RegraRH): string | null => {
    if (!r.nome_regra) return 'O nome da regra é obrigatório.';
    if (r.paga_dias_excedentes) {
      if (!r.dias_base_mes || r.dias_base_mes <= 0) {
        return 'Informe a quantidade de dias que o funcionário deve trabalhar no mês (base para a diária por dia excedente).';
      }
      if (r.dias_base_mes > 31) {
        return 'A base de dias no mês não pode passar de 31.';
      }
    }
    if (!r.calcula_extras_padrao) return null; // Contrato fechado: extras não se aplicam
    if (r.tipo_pagamento_fds === 'VALOR_DIARIA') {
      // Modelo por diária: percentuais não se aplicam, só o valor da diária importa
      if (!r.valor_diaria_fds || r.valor_diaria_fds <= 0) {
        return 'Para remuneração por diária fechada, informe um valor de diária maior que zero.';
      }
      return null;
    }
    if (r.percentual_extra_semana < 0 || r.percentual_extra_sabado < 0 || r.percentual_extra_dom_fer < 0) {
      return 'Os percentuais de hora extra não podem ser negativos.';
    }
    if (r.percentual_extra_semana > 300 || r.percentual_extra_sabado > 300 || r.percentual_extra_dom_fer > 300) {
      return 'Percentual acima de 300% — confira se o valor foi digitado corretamente.';
    }
    return null;
  };

  const salvarRegra = async () => {
    // Normaliza o nome: o CSS "uppercase" é só visual, o banco grava o que foi digitado.
    // Sem isso, "clt" e "CLT" viram duas regras diferentes de aparência idêntica.
    const nomeNormalizado = form.nome_regra.toUpperCase().trim();
    const payload: RegraRH = { ...form, nome_regra: nomeNormalizado };
    delete payload.id;

    const erroValidacao = validarRegra(payload);
    if (erroValidacao) return toast(erroValidacao, 'error');

    // Abaixo do mínimo da Convenção: permite, mas pede confirmação.
    const abaixo = extrasAbaixoDaConvencao(payload, convencaoAtual);
    if (abaixo.length && !(await confirmar({ message: `Extras abaixo do mínimo da ${convencaoAtual?.nome}:\n\n${abaixo.join('\n')}\n\nSalvar assim mesmo?`, confirmLabel: 'Salvar assim mesmo' }))) return;

    setLoading(true);
    try {
      const res = await salvarRegraAction({ regra: payload, nomeOriginal }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      if (res.info?.renomeada) {
        toast(`Regra renomeada de "${res.info.nomeAntigo}" para "${res.info.nomeNovo}". ${res.info.migrados} funcionário(s) migrado(s) junto.`, 'success');
      } else {
        toast('Parâmetro salvo com sucesso!', 'success');
      }

      carregarRegras();
      prepararNovo();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  // ==========================================================================
  // EXCLUSÃO PROTEGIDA: regra em uso não pode ser apagada (verificado na action)
  // ==========================================================================
  const deletarRegra = async (nome: string) => {
    if (!(await confirmar({ message: `Tem certeza que deseja excluir o modelo ${nome}?\n\nSó será excluído se nenhum funcionário estiver vinculado a ele.`, danger: true, confirmLabel: 'Excluir' }))) return;

    setDeletando(nome);
    try {
      const res = await excluirRegraAction(nome, accessToken);
      if (!res.ok) throw new Error(res.erro);

      if (nomeOriginal === nome) {
        setForm(formPadrao);
        setNomeOriginal(null);
      }
      carregarRegras();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setDeletando(null);
    }
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar os Parâmetros da Folha." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1200px]"><CabecalhoPagina titulo="Parâmetros de Contrato" descricao="Motor de regras de cálculo (CLT, PJ, Temporário, etc)." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1200px] mx-auto w-full">
        <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm mb-6">
          <button onClick={() => setAbaAtiva('regras')} className={`px-5 py-2.5 text-xs font-semibold rounded-lg transition-all ${abaAtiva === 'regras' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title'}`}>
            <Icone emoji="⚙️" /> Motor de Regras
          </button>
          <button onClick={() => setAbaAtiva('padroes')} className={`px-5 py-2.5 text-xs font-semibold rounded-lg transition-all ${abaAtiva === 'padroes' ? 'bg-accent text-white shadow-sm' : 'text-muted hover:text-accent'}`}>
            <Icone emoji="📋" /> Cargos e Tipos de Contrato
          </button>
          <button onClick={() => setAbaAtiva('feriados')} className={`px-5 py-2.5 text-xs font-semibold rounded-lg transition-all ${abaAtiva === 'feriados' ? 'bg-amber-600 text-white shadow-sm' : 'text-muted hover:text-amber-600'}`}>
            <Icone emoji="📅" /> Feriados
          </button>
          <button onClick={() => setAbaAtiva('convencao')} className={`px-5 py-2.5 text-xs font-semibold rounded-lg transition-all ${abaAtiva === 'convencao' ? 'bg-teal-700 text-white shadow-sm' : 'text-muted hover:text-teal-700'}`}>
            <Icone emoji="📜" /> Convenção Coletiva
          </button>
        </div>
      </div>

      {abaAtiva === 'convencao' && (
        <ConvencaoColetiva convencoes={convencoes} accessToken={accessToken} usuarioAtual={usuarioAtual} onAlterado={carregarConvencoes} />
      )}

      {abaAtiva === 'feriados' && (
        <div className="p-4 md:px-8 pb-8 flex-grow max-w-[900px] mx-auto w-full">
          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line">
            <h2 className="text-base font-semibold text-title border-b-2 border-line pb-3 mb-2">Feriados</h2>
            <p className="text-xs text-muted mb-5">
              Dias cadastrados aqui contam como <strong>carga zero</strong>: horas trabalhadas neles pagam extra de dom/feriado (ou diária), e não geram falta. Espelho de ponto e holerites em aberto recalculam automaticamente.
            </p>
            <p className="text-xs text-muted mb-5">
              Use <strong>Todas as empresas</strong> para feriado nacional ou estadual. Feriado <strong>municipal</strong> deve ficar preso à empresa da cidade — a Rentech fica em São Paulo/SP e a Alfa Light em Osasco/SP, então o feriado de uma cidade não pode zerar a carga de quem trabalha na outra.
            </p>

            {/* BUSCAR (nacionais pela BrasilAPI; estaduais e municipais pela IA) */}
            <BuscarFeriados
              accessToken={accessToken}
              nomeEmpresa={id => (id == null ? 'Todas as empresas' : empresasCatalogo.find(e => e.id === id)?.nome || 'Empresa')}
              onImportado={carregarFeriados}
            />

            {/* ADICIONAR */}
            <div className="flex flex-col sm:flex-row gap-2 mb-6 bg-amber-50 border border-amber-200 p-4 rounded-lg">
              <div className="flex-shrink-0">
                <label className="block text-[11px] font-semibold text-amber-700 mb-1">Data</label>
                <input type="date" value={novoFeriado.data_feriado} onChange={e => setNovoFeriado({ ...novoFeriado, data_feriado: e.target.value })} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div className="flex-grow">
                <label className="block text-[11px] font-semibold text-amber-700 mb-1">Descrição</label>
                <input
                  type="text" value={novoFeriado.descricao}
                  onChange={e => setNovoFeriado({ ...novoFeriado, descricao: e.target.value })}
                  onKeyDown={e => { if (e.key === 'Enter') adicionarFeriado(); }}
                  placeholder="Ex: NATAL, ANIVERSÁRIO DA CIDADE..."
                  className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
              </div>
              <div className="flex-shrink-0">
                <label className="block text-[11px] font-semibold text-amber-700 mb-1">Aplica-se a</label>
                <select
                  value={novoFeriado.empresa_id ?? ''}
                  onChange={e => setNovoFeriado({ ...novoFeriado, empresa_id: e.target.value ? Number(e.target.value) : null })}
                  className="text-sm w-full sm:w-auto h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                >
                  {podeCadastrarParaTodas && <option value="">Todas as empresas</option>}
                  {empresasVisiveis.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              </div>
              <div className="flex items-end">
                <button onClick={adicionarFeriado} disabled={salvandoFeriado} className={`${botaoCls('alerta', 'sm')} w-full sm:w-auto`}>
                  + Adicionar
                </button>
              </div>
            </div>

            {/* LISTAGEM COM EDIÇÃO */}
            <div className="border border-line rounded-lg overflow-hidden">
              {feriados.length === 0 ? (
                <p className="p-8 text-center text-xs text-subtle font-semibold ">Nenhum feriado cadastrado</p>
              ) : feriados.map(f => (
                feriadoEditando?.id === f.id ? (
                  <div key={f.id} className="p-3 border-b border-line bg-blue-50 flex flex-col sm:flex-row gap-2 items-center">
                    <input type="date" value={feriadoEditando.data_feriado} onChange={e => setFeriadoEditando({ ...feriadoEditando, data_feriado: e.target.value })} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    <input
                      type="text" value={feriadoEditando.descricao || ''}
                      onChange={e => setFeriadoEditando({ ...feriadoEditando, descricao: e.target.value })}
                      onKeyDown={e => { if (e.key === 'Enter') salvarEdicaoFeriado(); }}
                      placeholder="Descrição"
                      className="flex-grow text-sm w-full h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    />
                    <select
                      value={feriadoEditando.empresa_id ?? ''}
                      onChange={e => setFeriadoEditando({ ...feriadoEditando, empresa_id: e.target.value ? Number(e.target.value) : null })}
                      className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    >
                      {podeCadastrarParaTodas && <option value="">Todas as empresas</option>}
                      {empresasVisiveis.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                    </select>
                    <div className="flex gap-2">
                      <button onClick={salvarEdicaoFeriado} disabled={salvandoFeriado} className={botaoCls('sucesso', 'sm')}>Salvar</button>
                      <button onClick={() => setFeriadoEditando(null)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
                    </div>
                  </div>
                ) : (
                  <div key={f.id} className="p-3 border-b border-line flex justify-between items-center hover:bg-surface-alt transition-colors">
                    <div className="flex items-center gap-3">
                      <span className="font-semibold text-title text-sm">{formatarDataBR(f.data_feriado)}</span>
                      <span className="text-[11px] bg-surface-muted text-muted px-2 py-0.5 rounded font-semibold ">{diaSemanaFeriado(f.data_feriado)}</span>
                      <span className="text-xs font-semibold text-muted ">{f.descricao || '—'}</span>
                      <span className={`text-[11px] px-2 py-0.5 rounded font-semibold ${corSeloEmpresa(f.empresa_id)}`}>
                        {f.empresa_id === null ? <><Icone emoji="🌐" /> Todas</> : <><Icone emoji="🏭" />{` ${nomeEmpresa(f.empresa_id)}`}</>}
                      </span>
                    </div>
                    <div className="flex gap-1">
                      <button onClick={() => setFeriadoEditando(f)} disabled={salvandoFeriado} className="text-accent font-semibold text-xs hover:bg-blue-50 px-3 py-1 rounded disabled:opacity-40"><Icone emoji="✏️" /> Editar</button>
                      <button onClick={() => excluirFeriado(f)} disabled={salvandoFeriado} className="text-red-500 font-semibold text-xs hover:bg-red-50 px-2 py-1 rounded disabled:opacity-40">X</button>
                    </div>
                  </div>
                )
              ))}
            </div>
          </div>
        </div>
      )}

      {abaAtiva === 'padroes' && (
        <div className="p-4 md:px-8 pb-8 flex-grow max-w-[1200px] mx-auto w-full grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* CATÁLOGO DE CARGOS */}
          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line h-fit">
            <h2 className="text-base font-semibold text-title border-b-2 border-line pb-3 mb-4">Cargos</h2>
            <p className="text-xs text-muted mb-4">Lista padrão de cargos. A ficha do colaborador seleciona daqui, evitando o mesmo cargo grafado de formas diferentes.</p>
            <div className="flex gap-2 mb-4">
              <input
                type="text" value={novoCargo} onChange={e => setNovoCargo(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') adicionarCatalogo('folha_cargo', novoCargo); }}
                placeholder="Ex: MOTORISTA, AUXILIAR..."
                className="flex-grow text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
              <button onClick={() => adicionarCatalogo('folha_cargo', novoCargo)} disabled={salvandoCatalogo} className={botaoCls('primario', 'sm')}>
                + Add
              </button>
            </div>
            <div className="border border-line rounded-lg overflow-hidden max-h-[45vh] overflow-y-auto">
              {cargos.length === 0 ? (
                <p className="p-6 text-center text-xs text-subtle font-semibold ">Nenhum cargo cadastrado</p>
              ) : cargos.map(c => (
                <div key={c.id} className="p-3 border-b border-line hover:bg-surface-alt transition-colors">
                  <div className="flex justify-between items-center mb-2">
                    <span className="font-semibold text-title text-sm ">{c.nome}</span>
                    <button onClick={() => removerCatalogo('folha_cargo', c)} disabled={salvandoCatalogo} className="text-red-500 font-semibold text-xs hover:bg-red-50 px-2 py-1 rounded disabled:opacity-40">X</button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[12px] font-medium text-subtle mb-0.5">Fechamento</label>
                      <select
                        value={c.recebe_fechamento === null || c.recebe_fechamento === undefined ? 'HERDA' : c.recebe_fechamento ? 'SIM' : 'NAO'}
                        onChange={e => atualizarFontesCargo(c, 'fechamento', e.target.value)}
                        className="w-full p-1.5 border border-line-strong rounded text-[11px] font-semibold bg-surface">
                        <option value="HERDA">↑ Herda contrato</option>
                        <option value="SIM">✓ Recebe</option>
                        <option value="NAO">✕ Não recebe</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-subtle mb-0.5">Holerite</label>
                      <select
                        value={c.recebe_holerite === null || c.recebe_holerite === undefined ? 'HERDA' : c.recebe_holerite ? 'SIM' : 'NAO'}
                        onChange={e => atualizarFontesCargo(c, 'holerite', e.target.value)}
                        className="w-full p-1.5 border border-line-strong rounded text-[11px] font-semibold bg-surface">
                        <option value="HERDA">↑ Herda contrato</option>
                        <option value="SIM">✓ Recebe</option>
                        <option value="NAO">✕ Não recebe</option>
                      </select>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* CATÁLOGO DE TIPOS DE CONTRATO */}
          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line h-fit">
            <h2 className="text-base font-semibold text-title border-b-2 border-line pb-3 mb-4">Tipos de Contrato</h2>
            <p className="text-xs text-muted mb-4">Nomenclatura padrão dos contratos (Ex: CLT, PJ, TEMPORÁRIO). Ao criar um modelo no Motor de Regras, o nome é sugerido a partir desta lista.</p>
            <div className="flex gap-2 mb-4">
              <input
                type="text" value={novoTipoContrato} onChange={e => setNovoTipoContrato(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') adicionarCatalogo('folha_tipocontrato', novoTipoContrato); }}
                placeholder="Ex: CLT, PJ, TEMPORÁRIO..."
                className="flex-grow text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
              <button onClick={() => adicionarCatalogo('folha_tipocontrato', novoTipoContrato)} disabled={salvandoCatalogo} className={botaoCls('primario', 'sm')}>
                + Add
              </button>
            </div>
            <div className="border border-line rounded-lg overflow-hidden max-h-[45vh] overflow-y-auto">
              {tiposContrato.length === 0 ? (
                <p className="p-6 text-center text-xs text-subtle font-semibold ">Nenhum tipo cadastrado</p>
              ) : tiposContrato.map(t => (
                <div key={t.id} className="p-3 border-b border-line flex justify-between items-center hover:bg-surface-alt transition-colors">
                  <div>
                    <span className="font-semibold text-title text-sm ">{t.nome}</span>
                    {regras.some(r => r.nome_regra === t.nome) ? (
                      <span className="ml-2 text-[11px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded font-semibold ">Regra criada</span>
                    ) : (
                      <span className="ml-2 text-[11px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded font-semibold ">Sem regra no motor</span>
                    )}
                  </div>
                  <button onClick={() => removerCatalogo('folha_tipocontrato', t)} disabled={salvandoCatalogo} className="text-red-500 font-semibold text-xs hover:bg-red-50 px-2 py-1 rounded disabled:opacity-40">X</button>
                </div>
              ))}
            </div>
          </div>

          {/* CATÁLOGO DE DEPARTAMENTOS */}
          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line h-fit">
            <h2 className="text-base font-semibold text-title border-b-2 border-line pb-3 mb-4">Departamentos</h2>
            <p className="text-xs text-muted mb-4">Lista padrão de departamentos/setores. A ficha do colaborador seleciona daqui — usado também no popup de Aniversariantes do hub de RH.</p>
            <div className="flex gap-2 mb-4">
              <input
                type="text" value={novoDepartamento} onChange={e => setNovoDepartamento(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') adicionarCatalogo('folha_departamento', novoDepartamento); }}
                placeholder="Ex: OPERACIONAL, FINANCEIRO..."
                className="flex-grow text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
              <button onClick={() => adicionarCatalogo('folha_departamento', novoDepartamento)} disabled={salvandoCatalogo} className={botaoCls('alerta', 'sm')}>
                + Add
              </button>
            </div>
            <div className="border border-line rounded-lg overflow-hidden max-h-[45vh] overflow-y-auto">
              {departamentos.length === 0 ? (
                <p className="p-6 text-center text-xs text-subtle font-semibold ">Nenhum departamento cadastrado</p>
              ) : departamentos.map(d => (
                <div key={d.id} className="p-3 border-b border-line flex justify-between items-center hover:bg-surface-alt transition-colors">
                  <span className="font-semibold text-title text-sm ">{d.nome}</span>
                  <button onClick={() => removerCatalogo('folha_departamento', d)} disabled={salvandoCatalogo} className="text-red-500 font-semibold text-xs hover:bg-red-50 px-2 py-1 rounded disabled:opacity-40">X</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {abaAtiva === 'regras' && (
      <div className="p-4 md:px-8 flex-grow flex flex-col lg:flex-row gap-6 max-w-[1200px] mx-auto w-full">
        
        {/* LISTA DE REGRAS */}
        <aside className="w-full lg:w-1/3 flex-shrink-0 space-y-4">
          <div className="bg-navy p-5 rounded-xl shadow-sm text-white">
            <h2 className="font-semibold mb-2">Contratos Ativos</h2>
            <p className="text-xs text-blue-200 mb-4">Clique para editar ou crie um novo.</p>
            <button onClick={prepararNovo} className="w-full bg-blue-500 hover:bg-blue-400 text-white font-semibold text-xs py-3 rounded-lg transition-all shadow-sm">
              + Novo modelo
            </button>
          </div>

          <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
            {regras.map((r) => (
              <div key={r.nome_regra} className="p-4 border-b border-line hover:bg-surface-alt flex justify-between items-center transition-colors">
                <button onClick={() => abrirParaEdicao(r)} className="text-left font-semibold text-title text-sm w-full">
                  {r.nome_regra}
                  {extrasAbaixoDaConvencao(r, convencaoAtual).length > 0 && (
                    <span title={`Abaixo da convenção: ${extrasAbaixoDaConvencao(r, convencaoAtual).join(', ')}`} className="ml-2 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 normal-case"><Icone emoji="⚠" /> extras abaixo da convenção</span>
                  )}
                </button>
                <button
                  onClick={() => deletarRegra(r.nome_regra)}
                  disabled={deletando !== null}
                  className="text-red-500 font-semibold text-xs hover:bg-red-50 px-2 py-1 rounded disabled:opacity-40"
                >
                  {deletando === r.nome_regra ? '...' : 'X'}
                </button>
              </div>
            ))}
          </div>
        </aside>

        {/* EDITOR DE REGRAS */}
        <main className="flex-grow bg-surface p-6 md:p-8 rounded-xl shadow-sm border border-line h-fit">
          <h2 className="text-lg font-semibold text-title border-b-2 border-line pb-4 mb-6">
            {nomeOriginal ? `Editando: ${nomeOriginal}` : 'Novo Modelo de Contrato'}
          </h2>

          <div className="space-y-6">
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Nome do Modelo (sugerido do catálogo de Tipos de Contrato)</label>
              <input type="text" list="tipos-contrato-catalogo" value={form.nome_regra} onChange={e => setForm({...form, nome_regra: e.target.value})} className="w-full text-sm uppercase h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              <datalist id="tipos-contrato-catalogo">
                {tiposContrato.map(t => <option key={t.id} value={t.nome} />)}
              </datalist>
              {nomeOriginal && form.nome_regra.toUpperCase().trim() !== nomeOriginal && (
                <p className="text-[11px] font-semibold text-amber-600 mt-1 ">
                  <Icone emoji="⚠" /> Ao salvar, a regra será renomeada e todos os funcionários vinculados serão migrados para o novo nome.
                </p>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold text-title mb-2">Comportamento do Contrato</p>
              <div className="border border-line rounded-lg overflow-hidden divide-y divide-line">
                <div className={`px-4 py-3 ${!form.calcula_extras_padrao ? 'bg-red-50' : ''}`}>
                  <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                    <input type="checkbox" checked={form.calcula_extras_padrao} onChange={e => setForm({...form, calcula_extras_padrao: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-accent" />
                    Calcula Horas Extras?
                  </label>
                  {!form.calcula_extras_padrao && <p className="text-[11px] font-semibold text-red-600 mt-1 pl-7">Contrato fechado: nenhuma hora extra ou diária será paga</p>}
                </div>

                <div className="px-4 py-3">
                  <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                    <input type="checkbox" checked={form.desconta_faltas} onChange={e => setForm({...form, desconta_faltas: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-accent" />
                    Habilitar Desconto de Faltas?
                  </label>
                </div>

                <div className="px-4 py-3">
                  <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                    <input type="checkbox" checked={form.paga_salario_base} onChange={e => setForm({...form, paga_salario_base: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-accent" />
                    Exibir Salário Base na Nossa Folha?
                  </label>
                </div>

                <div className={`px-4 py-3 ${form.so_documental ? 'bg-indigo-50' : ''}`}>
                  <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                    <input type="checkbox" checked={form.so_documental} onChange={e => setForm({...form, so_documental: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-indigo-600" />
                    Contrato só documental (não gera cálculo)?
                  </label>
                  <p className={`text-[11px] font-semibold mt-1 pl-7 ${form.so_documental ? 'text-indigo-600' : 'text-subtle'}`}>
                    {form.so_documental
                      ? 'Não entra na folha/cálculo. Serve só para guardar dados e enviar holerites da contabilidade para assinatura.'
                      : 'Marque para contratos que só recebem holerite da contabilidade, sem cálculo no sistema'}
                  </p>
                </div>

                <div className="px-4 py-3">
                  <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                    <input type="checkbox" checked={form.recebe_fechamento} onChange={e => setForm({ ...form, recebe_fechamento: e.target.checked, ferias_pela_empresa: e.target.checked ? form.ferias_pela_empresa : false })} className="w-4 h-4 flex-shrink-0 accent-accent" />
                    Recebe fechamento (nossa folha)?
                  </label>
                </div>

                <div className="px-4 py-3">
                  <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                    <input type="checkbox" checked={form.recebe_holerite} onChange={e => setForm({ ...form, recebe_holerite: e.target.checked, decimo_terceiro_integral: e.target.checked ? false : form.decimo_terceiro_integral, ferias_base: !e.target.checked && form.ferias_base === 'HOLERITE' ? 'CONTRATO' : form.ferias_base })} className="w-4 h-4 flex-shrink-0 accent-indigo-600" />
                    Recebe holerite (contabilidade)?
                  </label>
                </div>

                <div className="px-4 py-3">
                  <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                    <input type="checkbox" checked={form.recebe_holerite_contabilidade} onChange={e => setForm({...form, recebe_holerite_contabilidade: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-accent" />
                    Entra na separação dos PDFs de holerite da contabilidade?
                  </label>
                </div>

                <div className={`px-4 py-3 ${form.decimo_terceiro_integral ? 'bg-amber-50' : ''} ${form.recebe_holerite ? 'opacity-50' : ''}`}>
                  <label className={`flex items-center gap-3 font-semibold text-sm text-title ${form.recebe_holerite ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input type="checkbox" checked={form.decimo_terceiro_integral} disabled={form.recebe_holerite} onChange={e => setForm({...form, decimo_terceiro_integral: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-amber-600 disabled:cursor-not-allowed" />
                    Recebe 13º Salário pela empresa?
                  </label>
                  <p className={`text-[11px] font-semibold mt-1 pl-7 ${form.decimo_terceiro_integral ? 'text-amber-600' : 'text-subtle'}`}>
                    {form.recebe_holerite
                      ? 'Só habilita com "Recebe holerite (contabilidade)?" desmarcado.'
                      : form.decimo_terceiro_integral
                        ? 'Em /admin/rh/decimo-terceiro, seção "Via Empresa": as 2 parcelas (sem descontos), assinatura e pagamento.'
                        : 'Desmarcado = 13º pela contabilidade (OCR dos PDFs importados) — aparece em /admin/rh/decimo-terceiro, seção "Via Contabilidade", só leitura.'}
                  </p>
                </div>

                <div className={`px-4 py-3 ${form.ferias_pela_empresa ? 'bg-teal-50' : ''} ${!form.recebe_fechamento ? 'opacity-50' : ''}`}>
                  <label className={`flex items-center gap-3 font-semibold text-sm text-title ${!form.recebe_fechamento ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input type="checkbox" checked={form.ferias_pela_empresa} disabled={!form.recebe_fechamento} onChange={e => setForm({...form, ferias_pela_empresa: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-teal-600 disabled:cursor-not-allowed" />
                    Recebe Férias pela empresa?
                  </label>
                  <p className={`text-[11px] font-semibold mt-1 pl-7 ${form.ferias_pela_empresa ? 'text-teal-600' : 'text-subtle'}`}>
                    {!form.recebe_fechamento
                      ? 'Só habilita com "Recebe fechamento (nossa folha)?" marcado — só holerite = férias pela contabilidade.'
                      : form.ferias_pela_empresa
                        ? (form.recebe_holerite
                          ? 'Holerite + contrato: a empresa paga o valor cheio das férias, na base abaixo (aba Pagamento, "Via Empresa"); o holerite de férias da contabilidade aparece só como informação.'
                          : 'Só contrato: férias sobre o salário do contrato (aba Pagamento, "Via Empresa": valor sem descontos, assinatura e pagamento).')
                        : 'Desmarcado = férias pela contabilidade (OCR do holerite de férias) — aba Pagamento, "Via Contabilidade", só leitura.'}
                  </p>
                  {form.ferias_pela_empresa && form.recebe_fechamento && (
                    <div className="pl-7 mt-3">
                      <p className="text-[11px] font-semibold text-teal-700 mb-1.5">Valor das férias</p>
                      <div className="flex flex-wrap gap-1.5">
                        {BASES_FERIAS.map(b => {
                          const bloqueado = b.valor === 'HOLERITE' && !form.recebe_holerite;
                          const ativo = (form.ferias_base || 'CONTRATO') === b.valor;
                          return (
                            <button key={b.valor} type="button" disabled={bloqueado} title={bloqueado ? 'Só com "Recebe holerite (contabilidade)?" marcado' : b.descricao}
                              onClick={() => setForm({ ...form, ferias_base: b.valor })}
                              className={`text-[11px] font-semibold px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${ativo ? 'bg-teal-600 border-teal-600 text-white' : 'bg-surface border-teal-200 text-teal-700 hover:bg-teal-50'}`}>
                              {b.rotulo}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[11px] font-semibold mt-1.5 text-teal-600">
                        {BASES_FERIAS.find(b => b.valor === (form.ferias_base || 'CONTRATO'))?.descricao}
                      </p>
                    </div>
                  )}
                </div>
              </div>
              <p className="text-[12px] font-medium text-subtle mt-2">"Recebe fechamento/holerite" é o padrão do contrato — o cargo e a ficha do funcionário podem sobrescrever isso.</p>
            </div>

            {/* DIÁRIA BÔNUS — paga por dia trabalhado acima da base do mês */}
            <div className={`border-2 p-5 rounded-lg ${form.paga_dias_excedentes ? 'border-violet-300 bg-violet-50/50' : 'border-line'}`}>
              <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                <input type="checkbox" checked={form.paga_dias_excedentes}
                  onChange={e => setForm({ ...form, paga_dias_excedentes: e.target.checked, dias_base_mes: e.target.checked ? (form.dias_base_mes ?? 26) : null })}
                  className="w-4 h-4 flex-shrink-0 accent-violet-600" />
                Paga diária bônus?
              </label>

              {form.paga_dias_excedentes ? (
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-semibold text-violet-700 mb-1">Dias a trabalhar no mês</label>
                    <input type="number" min="1" max="31" value={form.dias_base_mes ?? ''}
                      onChange={e => setForm({ ...form, dias_base_mes: e.target.value ? Number(e.target.value) : null })}
                      className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    <p className="text-[11px] font-semibold text-violet-600 mt-1 ">Cada dia trabalhado acima disso paga uma diária</p>
                  </div>
                  <div className="flex items-end">
                    <p className="text-[11px] font-semibold text-violet-700 leading-relaxed p-2.5 bg-surface border border-violet-200 rounded-lg w-full">
                      <Icone emoji="💡" /> O valor vem do campo <strong>Diária Bônus</strong> da ficha de cada funcionário. Conta todo dia com ponto registrado, inclusive sábado, domingo e feriado. Este crédito <strong>soma</strong> ao que já é pago de hora extra ou diária de fim de semana.
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-[12px] font-medium text-subtle mt-1 pl-7">
                  Ex.: base de 26 dias — quem trabalhar 29 recebe 3 diárias
                </p>
              )}
            </div>

            {/* REDUÇÃO SAZONAL — meio salário em dois meses do ano, por funcionário */}
            <div className={`border-2 p-5 rounded-lg ${form.permite_reducao_sazonal ? 'border-amber-300 bg-amber-50/50' : 'border-line'}`}>
              <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                <input type="checkbox" checked={form.permite_reducao_sazonal}
                  onChange={e => setForm({ ...form, permite_reducao_sazonal: e.target.checked })}
                  className="w-4 h-4 flex-shrink-0 accent-amber-600" />
                Permite redução sazonal (meio salário)?
              </label>
              <p className={`text-[11px] font-semibold mt-1 pl-7 ${form.permite_reducao_sazonal ? 'text-amber-700' : 'text-subtle'}`}>
                {form.permite_reducao_sazonal
                  ? <><Icone emoji="💡" /> Libera, na ficha do funcionário (Holerite → Bônus e Descontos), a opção de receber metade do salário base + complemento em dois meses do ano. Extras, diárias e bônus seguem normais.</>
                  : 'Para meses sem serviço (ex.: janeiro e fevereiro) — o RH escolhe quem e quais meses na ficha'}
              </p>
            </div>

            {/* BENEFÍCIOS VR / VT */}
            <div className="border border-teal-200 bg-teal-50/40 p-5 rounded-lg">
              <h3 className="font-semibold text-teal-800 text-sm mb-3">Benefícios — Vale Refeição e Transporte</h3>
              <div className="bg-surface border border-teal-200 rounded-lg overflow-hidden divide-y divide-teal-100 mb-4">
                <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer px-3 py-2.5">
                  <input type="checkbox" checked={form.direito_vr} onChange={e => setForm({...form, direito_vr: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-teal-600" />
                  Direito a VR (refeição)?
                </label>
                <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer px-3 py-2.5">
                  <input type="checkbox" checked={form.direito_vt} onChange={e => setForm({...form, direito_vt: e.target.checked})} className="w-4 h-4 flex-shrink-0 accent-teal-600" />
                  Direito a VT (transporte)?
                </label>
                <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                  <label className="text-[11px] font-semibold text-teal-700 flex-shrink-0">Modalidade do valor</label>
                  <select value={form.modalidade_beneficio} onChange={e => setForm({...form, modalidade_beneficio: e.target.value as RegraRH['modalidade_beneficio']})} disabled={!form.direito_vr && !form.direito_vt} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                    <option value="POR_DIA">Por Dia (lança a diária)</option>
                    <option value="VALOR_FECHADO">Valor Fechado (lança o mês, ÷30)</option>
                  </select>
                </div>
              </div>
              {(form.direito_vr || form.direito_vt) && (
                <div className="bg-surface border border-teal-100 rounded-lg p-3 text-[11px] text-teal-800 font-medium leading-relaxed">
                  <strong className="text-[11px] block mb-1">Como os benefícios são gerados (automático pelo ponto):</strong>
                  • <strong>Dia de semana:</strong> só gera 1 VR (janta) quando o extra passa de 3h.<br/>
                  • <strong>Sáb/Dom/Feriado até 8h:</strong> 1 VT + 1 VR (almoço).<br/>
                  • <strong>Sáb/Dom/Feriado acima de 8h:</strong> 1 VT + 2 VR (almoço + janta).<br/>
                  • Dia útil normal (8h) não gera benefício. Faltou = não gera (desconto automático).<br/>
                  {form.modalidade_beneficio === 'VALOR_FECHADO' && <span className="text-teal-600">• Modalidade fechada: a diária de cada evento = valor lançado na ficha ÷ 30.</span>}
                </div>
              )}
            </div>

            {!form.calcula_extras_padrao ? (
              <div className="border-2 border-dashed border-line-strong p-6 rounded-lg text-center">
                <p className="text-sm font-semibold text-subtle">Contrato Fechado</p>
                <p className="text-xs text-subtle mt-1">Este modelo paga apenas o valor acordado. Horas além da jornada e trabalho em fins de semana ou feriados não geram pagamento adicional.</p>
              </div>
            ) : (
            <>
            {/* CONFIGURAÇÃO DE HORAS EXTRAS: SEMANA, SÁBADO E DOMINGO/FERIADO */}
            <div className={`border p-5 rounded-lg space-y-4 ${form.tipo_pagamento_fds === 'VALOR_DIARIA' ? 'border-line bg-surface-muted/70' : 'border-line bg-surface-alt/50'}`}>
              <div className="flex justify-between items-center border-b border-line pb-2 flex-wrap gap-2">
                <h3 className="font-semibold text-title text-xs">Horas Extras Padrão</h3>
                {form.tipo_pagamento_fds === 'VALOR_DIARIA' && (
                  <span className="text-[11px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded font-semibold ">Inativo: modelo por diária não paga hora extra</span>
                )}
                {convencaoAtual && form.tipo_pagamento_fds !== 'VALOR_DIARIA' && (
                  <span className="text-[11px] bg-teal-50 text-teal-700 border border-teal-200 px-2 py-0.5 rounded font-semibold ">Mínimo {convencaoAtual.nome}: {convencaoAtual.extra_semana_pct}% / {convencaoAtual.extra_sabado_pct}% / {convencaoAtual.extra_dom_fer_pct}%</span>
                )}
              </div>
              {extrasAbaixoDaConvencao(form, convencaoAtual).length > 0 && (
                <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5 ">
                  <Icone emoji="⚠" /> Abaixo do mínimo da convenção: {extrasAbaixoDaConvencao(form, convencaoAtual).join(' · ')}
                </p>
              )}
              
              <div className={`grid grid-cols-1 md:grid-cols-3 gap-4 ${form.tipo_pagamento_fds === 'VALOR_DIARIA' ? 'opacity-40' : ''}`}>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Extra Semana (Seg a Sex %)</label>
                  <input type="number" min="0" disabled={form.tipo_pagamento_fds === 'VALOR_DIARIA'} value={form.percentual_extra_semana} onChange={e => setForm({...form, percentual_extra_semana: Number(e.target.value)})} className="w-full text-sm disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Extra Sábado (%)</label>
                  <input type="number" min="0" disabled={form.tipo_pagamento_fds === 'VALOR_DIARIA'} value={form.percentual_extra_sabado} onChange={e => setForm({...form, percentual_extra_sabado: Number(e.target.value)})} className="w-full text-sm disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Extra Domingo/Feriado (%)</label>
                  <input type="number" min="0" disabled={form.tipo_pagamento_fds === 'VALOR_DIARIA'} value={form.percentual_extra_dom_fer} onChange={e => setForm({...form, percentual_extra_dom_fer: Number(e.target.value)})} className="w-full text-sm disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
              </div>
            </div>

            {/* TIPO DE REMUNERAÇÃO PARA DOMINGOS E FERIADOS */}
            <div className="border border-amber-200 p-5 rounded-lg bg-amber-50">
              <h3 className="font-semibold text-amber-700 text-xs mb-3">Remuneração de Domingos e Feriados</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-amber-700 mb-1">Tipo de Remuneração</label>
                  <select value={form.tipo_pagamento_fds} onChange={e => setForm({...form, tipo_pagamento_fds: e.target.value as RegraRH['tipo_pagamento_fds']})} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                    <option value="HORA_PERCENTUAL">Hora Extra (calculada pelo ponto)</option>
                    <option value="VALOR_DIARIA">Valor Fechado (Diária de Viagem/Apoio)</option>
                  </select>
                </div>
                
                {form.tipo_pagamento_fds === 'HORA_PERCENTUAL' ? (
                  <div className="flex items-end">
                    <p className="text-[11px] font-semibold text-amber-700 leading-relaxed p-2.5 bg-surface border border-amber-200 rounded-lg w-full">
                      <Icone emoji="✔" /> As horas de dom/fer serão calculadas pelas batidas registradas no banco de dados, com o percentual definido em Horas Extras Padrão.
                    </p>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-700 mb-1">Valor da Diária Fechada (R$)</label>
                    <CampoMoeda valor={form.valor_diaria_fds ?? null} onChange={v => setForm({...form, valor_diaria_fds: v ?? 0})} className="w-full p-2.5 border border-amber-300 rounded-lg text-sm font-semibold text-amber-700 bg-surface" />
                    <p className="text-[11px] font-semibold text-amber-600 mt-1 ">Cada dia trabalhado em dom/fer/sáb paga uma diária deste valor.</p>
                  </div>
                )}
              </div>
            </div>
            </>
            )}

            <button onClick={salvarRegra} disabled={loading} className={`${botaoCls('primario', 'md')} w-full mt-4`}>
              {loading ? 'A salvar...' : <><Icone emoji="💾" /> Gravar parâmetro no motor</>}
            </button>
          </div>
        </main>

      </div>
      )}
    </div>
  );
}