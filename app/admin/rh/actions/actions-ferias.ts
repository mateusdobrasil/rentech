'use server';

// app/admin/rh/actions/actions-ferias.ts
// Controle de períodos aquisitivos e agendamento de férias.
// v1: um agendamento por período aquisitivo (5 a 30 dias, sem fracionamento
// em até 3 períodos — regra CLT que fica para uma próxima versão) e sem
// integração com o cálculo de holerite (só agendamento e prazos por enquanto).
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { contarMesesProporcionais } from '../../../lib/calculoRescisao';
import { indexarFeriados, feriadosDaEmpresa } from '../../../lib/feriados';
import { listarConvencoes, convencaoNaData, motivoInicioFeriasVedado } from '../../../lib/convencaoColetiva';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/ferias-afastamentos';

const addAnos = (iso: string, anos: number): string => {
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(a + anos, m - 1, d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};
const addDias = (iso: string, dias: number): string => {
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(a, m - 1, d + dias);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};
const hojeIso = (): string => {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
};

// ============================================================================
// GARANTE que todo período aquisitivo já completado (admissão → hoje, ou
// admissão → desligamento) tenha uma linha em folha_ferias. Idempotente:
// usa o unique(funcionario_nome, periodo_aquisitivo_inicio) para não duplicar.
// ============================================================================
async function ensurePeriodos(db: ReturnType<typeof supabaseAdmin>) {
  const hoje = hojeIso();
  const { data: funcs } = await db.from('folha_funcionarios')
    .select('nome_completo, data_admissao, data_desligamento, empresa_id, ativo')
    .not('data_admissao', 'is', null);

  const { data: existentes } = await db.from('folha_ferias').select('funcionario_nome, periodo_aquisitivo_inicio');
  const jaExiste = new Set((existentes || []).map(r => `${r.funcionario_nome}|${r.periodo_aquisitivo_inicio}`));

  const novos: any[] = [];
  (funcs || []).forEach(f => {
    if (!f.data_admissao) return;
    const tetoData = f.data_desligamento && f.data_desligamento < hoje ? f.data_desligamento : hoje;
    let inicioCiclo = f.data_admissao;
    while (true) {
      const fimCiclo = addAnos(inicioCiclo, 1);
      if (fimCiclo > tetoData) break; // ciclo ainda não completou
      const chave = `${f.nome_completo}|${inicioCiclo}`;
      if (!jaExiste.has(chave)) {
        novos.push({
          funcionario_nome: f.nome_completo,
          empresa_id: f.empresa_id,
          periodo_aquisitivo_inicio: inicioCiclo,
          periodo_aquisitivo_fim: fimCiclo,
          periodo_concessivo_fim: addAnos(fimCiclo, 1),
          status: 'DISPONIVEL'
        });
      }
      inicioCiclo = fimCiclo;
    }
    // Período EM AQUISIÇÃO (ciclo atual, ainda incompleto) de quem continua na
    // empresa: entra na lista para poder ser agendado nas férias coletivas
    // (proporcionais) — pedido do usuário, 2026-11-29, caso Javier (menos de
    // 1 ano de casa não aparecia). Quando o ciclo completa, é a mesma linha
    // (mesmo início), sem duplicar.
    const continua = f.ativo !== false && (!f.data_desligamento || f.data_desligamento > hoje);
    if (continua && !jaExiste.has(`${f.nome_completo}|${inicioCiclo}`)) {
      const fimCiclo = addAnos(inicioCiclo, 1);
      novos.push({
        funcionario_nome: f.nome_completo,
        empresa_id: f.empresa_id,
        periodo_aquisitivo_inicio: inicioCiclo,
        periodo_aquisitivo_fim: fimCiclo,
        periodo_concessivo_fim: addAnos(fimCiclo, 1),
        status: 'DISPONIVEL'
      });
    }
  });

  if (novos.length) await db.from('folha_ferias').insert(novos);
}

// ============================================================================
// PAINEL: uma linha por período de férias (aquisitivo), com status calculado
// (agendada/em gozo/concluída derivado das datas — só CANCELADA/DISPONIVEL/
// AGENDADA ficam gravadas) e alerta de vencimento do período concessivo.
// ============================================================================
export async function painelFeriasAction(accessToken: string): Promise<Resultado> {
  let acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) {
    // Também usada pelo painel de pendências do hub /admin/rh.
    const acessoHub = await validarAcesso(accessToken, '/admin/rh');
    if (!acessoHub.ok) return { ok: false, erro: acesso.message };
    acesso = acessoHub;
  }

  const db = supabaseAdmin();
  try {
    await ensurePeriodos(db);

    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    // Só quem continua na empresa: desligado (inativo, ou com data de
    // desligamento já passada) sai da lista e dos contadores — as férias
    // dele são acertadas na rescisão.
    let qFuncs = db.from('folha_funcionarios')
      .select('nome_completo, cargo, departamento, ativo, empresa_id, tipo_contrato, data_admissao, data_desligamento')
      .eq('ativo', true).order('nome_completo');
    if (empresasPermitidas) qFuncs = qFuncs.in('empresa_id', empresasPermitidas);
    const { data: funcsBrutos } = await qFuncs;
    const hojeRef = hojeIso();
    // Só contratos que pagam férias (pedido do usuário, 2026-11-29) — as
    // mesmas regras da aba Pagamento: "Recebe Férias pela empresa?" (com
    // "Recebe fechamento", nossa folha) ou holerite da contabilidade.
    // Freelancer/PJ e os demais ficam de fora.
    const { data: regras } = await db.from('folha_parametros').select('nome_regra, ferias_pela_empresa, recebe_holerite_contabilidade, recebe_fechamento');
    const contratosComFerias = new Set((regras || [])
      .filter(r => (r.ferias_pela_empresa === true && r.recebe_fechamento !== false) || r.recebe_holerite_contabilidade === true)
      .map(r => r.nome_regra));
    const funcs = (funcsBrutos || []).filter(f =>
      (!f.data_desligamento || f.data_desligamento > hojeRef) && contratosComFerias.has(f.tipo_contrato));

    let qPeriodos = db.from('folha_ferias').select('*')
      .order('periodo_aquisitivo_inicio', { ascending: true });
    if (empresasPermitidas) qPeriodos = qPeriodos.or(`empresa_id.is.null,empresa_id.in.(${empresasPermitidas.join(',') || '0'})`);
    const { data: periodos } = await qPeriodos;

    const hoje = hojeIso();
    const em60 = addDias(hoje, 60);

    const porFunc: Record<string, any[]> = {};
    (periodos || []).forEach(p => {
      let statusExibicao: 'DISPONIVEL' | 'AGENDADA' | 'EM_GOZO' | 'CONCLUIDA' | 'CANCELADA' = p.status;
      if (p.status === 'AGENDADA' && p.data_fim_gozo) {
        if (hoje > p.data_fim_gozo) statusExibicao = 'CONCLUIDA';
        else if (hoje >= p.data_inicio_gozo) statusExibicao = 'EM_GOZO';
      }
      const vencida = p.status === 'DISPONIVEL' && p.periodo_concessivo_fim < hoje;
      const vencendo = p.status === 'DISPONIVEL' && !vencida && p.periodo_concessivo_fim <= em60;
      // Ciclo ainda incompleto: férias proporcionais (avos até hoje).
      const emAquisicao = p.periodo_aquisitivo_fim > hoje;
      const avos = emAquisicao ? Math.min(12, Math.max(0, contarMesesProporcionais(p.periodo_aquisitivo_inicio, hoje))) : 12;
      (porFunc[p.funcionario_nome] ||= []).push({ ...p, statusExibicao, vencida, vencendo, emAquisicao, avos });
    });

    // Religado (ver folha_historico_vinculos): só os períodos do vínculo atual,
    // a partir da admissão vigente — os do vínculo antigo foram acertados na
    // rescisão dele.
    const doVinculoAtual = (f: any) => (porFunc[f.nome_completo] || [])
      .filter(p => !f.data_admissao || p.periodo_aquisitivo_inicio >= f.data_admissao);
    const linhas = (funcs || [])
      .filter(f => doVinculoAtual(f).length > 0)
      .map(f => {
        const periodosFunc = doVinculoAtual(f);
        return {
          nome: f.nome_completo, cargo: f.cargo, departamento: f.departamento, ativo: f.ativo,
          empresaId: f.empresa_id ?? null,
          periodos: periodosFunc,
          temVencida: periodosFunc.some(p => p.vencida),
          temVencendo: periodosFunc.some(p => p.vencendo)
        };
      });

    const todosPeriodos = linhas.flatMap(l => l.periodos);
    const totais = {
      funcionarios: linhas.length,
      vencidas: todosPeriodos.filter(p => p.vencida).length,
      vencendo: todosPeriodos.filter(p => p.vencendo).length,
      agendadas: todosPeriodos.filter(p => p.statusExibicao === 'AGENDADA' || p.statusExibicao === 'EM_GOZO').length
    };

    return { ok: true, info: { linhas, totais } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// AGENDAR/EDITAR o gozo de um período (5 a 30 dias corridos + até 10 dias de
// abono pecuniário, respeitando o teto de 30 dias somados).
// ============================================================================
export async function agendarFeriasAction(payload: {
  id: number;
  dataInicioGozo: string;
  diasGozo: number;
  diasAbono?: number;
  observacao?: string | null;
  usuarioNome: string;
  // Convenção Coletiva: início em sexta/sábado/domingo/feriado só se o RH
  // marcar que é dia normal de trabalho do empregado (fica registrado).
  inicioDiaNormal?: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { id, dataInicioGozo, diasGozo, diasAbono = 0, observacao, usuarioNome } = payload;

  if (!dataInicioGozo || !diasGozo) return { ok: false, erro: 'Informe a data de início e a quantidade de dias.' };
  if (diasGozo < 5 || diasGozo > 30) return { ok: false, erro: 'O período de gozo deve ter entre 5 e 30 dias.' };
  if (diasAbono < 0 || diasAbono > 10) return { ok: false, erro: 'O abono pecuniário vai de 0 a 10 dias.' };
  if (diasGozo + diasAbono > 30) return { ok: false, erro: 'Gozo + abono não pode passar de 30 dias.' };

  try {
    const { data: periodo } = await db.from('folha_ferias').select('empresa_id, pag_fechado_em').eq('id', id).maybeSingle();
    if (!periodo) return { ok: false, erro: 'Período de férias não encontrado.' };
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!empresaPermitida(empresasPermitidas, periodo.empresa_id)) return { ok: false, erro: 'Período de férias não encontrado.' };
    // O valor do pagamento congelado depende dos dias: reabrir antes de mudar.
    if (periodo.pag_fechado_em) return { ok: false, erro: 'O pagamento destas férias já está fechado. Reabra o pagamento (aba Pagamento) antes de mudar o agendamento.' };

    // Convenção Coletiva vigente na data de início: dia vedado bloqueia, salvo
    // exceção marcada. Sem convenção cadastrada (ou antes do SQL), sem trava.
    const convencoes = await listarConvencoes(db);
    const convencao = convencaoNaData(convencoes, dataInicioGozo);
    let motivoVedado: string | null = null;
    if (convencao?.ferias_inicio_restrito) {
      const { data: linhasFeriado } = await db.from('folha_feriados').select('*');
      motivoVedado = motivoInicioFeriasVedado(dataInicioGozo, feriadosDaEmpresa(indexarFeriados(linhasFeriado), periodo.empresa_id), convencao);
      if (motivoVedado && !payload.inicioDiaNormal) {
        return { ok: false, erro: `Pela ${convencao.nome}, as férias não podem começar em ${motivoVedado}. Escolha outro dia ou marque "É dia normal de trabalho dele".` };
      }
    }

    const dataFimGozo = addDias(dataInicioGozo, diasGozo - 1);
    const registro: any = {
      status: 'AGENDADA', data_inicio_gozo: dataInicioGozo, data_fim_gozo: dataFimGozo,
      dias_gozo: diasGozo, dias_abono: diasAbono, observacao: observacao || null,
      criado_por: usuarioNome, atualizado_em: new Date().toISOString()
    };
    // As colunas da exceção vêm no mesmo SQL da convenção: só grava com ele rodado.
    if (convencoes.length) {
      const excecao = !!motivoVedado && !!payload.inicioDiaNormal;
      const { data: atual } = await db.from('folha_ferias').select('data_inicio_gozo, inicio_excecao_por, inicio_excecao_em').eq('id', id).maybeSingle();
      // Mesma data já com exceção: mantém quem marcou primeiro.
      const manter = excecao && atual?.inicio_excecao_por && atual.data_inicio_gozo === dataInicioGozo;
      registro.inicio_excecao_por = excecao ? (manter ? atual!.inicio_excecao_por : usuarioNome) : null;
      registro.inicio_excecao_em = excecao ? (manter ? atual!.inicio_excecao_em : new Date().toISOString()) : null;
    }
    const { error } = await db.from('folha_ferias').update(registro).eq('id', id);
    if (error) throw new Error(error.message);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export async function cancelarAgendamentoFeriasAction(payload: { id: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const { data: periodo } = await db.from('folha_ferias').select('empresa_id, pag_fechado_em').eq('id', payload.id).maybeSingle();
    if (!periodo) return { ok: false, erro: 'Período de férias não encontrado.' };
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!empresaPermitida(empresasPermitidas, periodo.empresa_id)) return { ok: false, erro: 'Período de férias não encontrado.' };
    if (periodo.pag_fechado_em) return { ok: false, erro: 'O pagamento destas férias já está fechado. Reabra o pagamento (aba Pagamento) antes de cancelar o agendamento.' };

    const { error } = await db.from('folha_ferias').update({
      status: 'DISPONIVEL', data_inicio_gozo: null, data_fim_gozo: null,
      dias_gozo: null, dias_abono: 0, atualizado_em: new Date().toISOString()
    }).eq('id', payload.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
