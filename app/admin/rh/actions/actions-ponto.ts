'use server';

// Server actions do RH → Ponto (lançamento manual, descarte e abono de dia), com service role.
import { supabaseAdmin } from '../../../lib/supabase';
import { resolverFicha, filtrarPorFuncionario, camposVinculo, type RefFuncionario } from '../../../lib/funcionarioRef';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/ponto';

// Verifica se há folha fechada no mês (trava de alteração do ponto)
async function folhaFechadaDoFuncionario(db: ReturnType<typeof supabaseAdmin>, ref: RefFuncionario, mesAno: string): Promise<boolean> {
  const { data } = await filtrarPorFuncionario(db.from('folha_holerites').select('id'), ref).eq('mes_referencia', mesAno).limit(1);
  return !!(data && data.length);
}

function timeToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return (h * 60) + m;
}

// ============================================================================
// LANÇAMENTO MANUAL DE PONTO — o RH bate o ponto direto por um funcionário,
// sem depender do fluxo de WhatsApp. Só aceita os dois
// padrões válidos de batida (ENTRADA+SAÍDA, ou as 4 batidas completas) — a
// mesma regra usada para bloquear o fechamento da folha em lote.
// ============================================================================
export async function lancarPontoManualAction(payload: {
  // ID da ficha (preferido) — sem ele, localiza pelo nome como antes
  funcionarioId?: string | null;
  funcionarioNome: string;
  dataRegistro: string; // YYYY-MM-DD
  entrada1: string | null;
  saida1: string | null;
  entrada2: string | null;
  saida2: string | null;
  usuarioNome: string;
  confirmarSobreposicaoWhatsapp?: boolean;
  // RH confirmou que é um turno noturno (a saída caiu de madrugada, no dia
  // seguinte a dataRegistro) — sem isso, um horário de saída "menor" que o
  // de entrada é tratado como erro de digitação e a gravação é recusada.
  confirmarViradaNoite?: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { funcionarioNome, dataRegistro, entrada1, saida1, entrada2, saida2, usuarioNome, confirmarSobreposicaoWhatsapp, confirmarViradaNoite } = payload;

  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { ref, ficha: func } = await resolverFicha(db, { funcionarioId: payload.funcionarioId, funcionarioNome });
    if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para lançar ponto para este funcionário.' };
    }

    const mesAno = dataRegistro.slice(0, 7);
    if (await folhaFechadaDoFuncionario(db, ref, mesAno)) {
      return { ok: false, erro: `A folha de ${mesAno} já foi fechada para ${funcionarioNome}. Reabra a folha desse mês na tela de Holerites antes de lançar o ponto.` };
    }

    const padraoEntradaSaida = entrada1 && saida1 && !entrada2 && !saida2;
    const padraoCompleto = entrada1 && saida1 && entrada2 && saida2;
    if (!padraoEntradaSaida && !padraoCompleto) {
      return { ok: false, erro: 'Lance Entrada e Saída, ou as 4 batidas completas (Entrada, Saída Almoço, Retorno Almoço, Saída).' };
    }

    // Um par onde a saída marca um horário "menor" que a entrada normalmente
    // é erro de digitação — mas também é exatamente a cara de um turno
    // noturno (entrada à noite, saída de madrugada no dia seguinte). Sem
    // confirmarViradaNoite, trata como erro; com a confirmação, soma 24h ao
    // par antes de calcular.
    const parVirouNoite = (ini: string, fim: string) => timeToMinutes(fim) - timeToMinutes(ini) < 0;
    const par1Vira = parVirouNoite(entrada1!, saida1!);
    const par2Vira = padraoCompleto ? parVirouNoite(entrada2!, saida2!) : false;

    if ((par1Vira || par2Vira) && !confirmarViradaNoite) {
      return { ok: false, erro: 'VIRADA_NOITE' };
    }

    const diffMin = (ini: string, fim: string, vira: boolean): number => {
      const mins = timeToMinutes(fim) - timeToMinutes(ini);
      return vira ? mins + 1440 : mins;
    };

    let minutosTrabalhados: number;
    if (padraoEntradaSaida) {
      minutosTrabalhados = diffMin(entrada1!, saida1!, par1Vira);
      if (minutosTrabalhados >= 360) minutosTrabalhados -= 60;
    } else {
      minutosTrabalhados = diffMin(entrada1!, saida1!, par1Vira) + diffMin(entrada2!, saida2!, par2Vira);
    }
    if (minutosTrabalhados <= 0) {
      return { ok: false, erro: 'Os horários informados resultam em zero ou tempo negativo trabalhado. Confira as batidas.' };
    }

    const { data: existente } = await filtrarPorFuncionario(db.from('folha_ponto_diaria')
      .select('id, origem'), ref)
      .eq('data_registro', dataRegistro)
      .maybeSingle();

    // O ledger via WhatsApp (folha_ponto_whatsapp_registros) é a fonte legal
    // e nunca é apagado/editado. Mas a linha consolidada em
    // folha_ponto_diaria é só um "retrato" usado para calcular a folha — o
    // RH pode corrigi-la aqui (ex.: remover uma batida a mais feita sem
    // querer), desde que confirme explicitamente a sobreposição. O ledger
    // original continua intacto para auditoria; e como consolidarDia()
    // nunca sobrescreve um dia de origem != WHATSAPP, essa correção fica
    // protegida mesmo se uma justificativa futura for aprovada nesse dia.
    const sobrepondoWhatsapp = existente?.origem === 'WHATSAPP';
    if (sobrepondoWhatsapp && !confirmarSobreposicaoWhatsapp) {
      return { ok: false, erro: 'Este dia já tem batida confirmada via WhatsApp. Confirme a sobreposição para corrigir mesmo assim (o ledger original é preservado para auditoria).' };
    }

    if (existente) {
      const { error } = await db.from('folha_ponto_diaria').update({
        entrada_1: entrada1, saida_1: saida1, entrada_2: entrada2, saida_2: saida2,
        minutos_trabalhados: minutosTrabalhados, origem: 'MANUAL_RH'
      }).eq('id', existente.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from('folha_ponto_diaria').insert({
        ...camposVinculo(ref), empresa_id: func?.empresa_id ?? null, data_registro: dataRegistro,
        entrada_1: entrada1, saida_1: saida1, entrada_2: entrada2, saida_2: saida2,
        minutos_trabalhados: minutosTrabalhados, origem: 'MANUAL_RH'
      });
      if (error) throw new Error(error.message);
    }

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: sobrepondoWhatsapp
        ? `CORREÇÃO MANUAL SOBRE DIA CONSOLIDADO DO WHATSAPP (ledger original preservado) — ${funcionarioNome} em ${dataRegistro}`
        : `LANÇAMENTO MANUAL DE PONTO — ${funcionarioNome} em ${dataRegistro}`,
      setor: 'RECURSOS HUMANOS / PONTO'
    });

    return { ok: true, info: { minutosTrabalhados, sobrepondoWhatsapp } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// DESCARTAR PONTO DO DIA — o RH desconsidera uma batida feita por engano
// (ex.: funcionário bateu entrada num dia que não deveria trabalhar). O
// ledger via WhatsApp nunca é apagado (fica intacto para auditoria); isto só
// zera a linha do RELATÓRIO consolidado usada no cálculo da folha e na
// verificação de inconsistências.
// ============================================================================
export async function descartarPontoManualAction(payload: {
  // ID da ficha (preferido) — sem ele, localiza pelo nome como antes
  funcionarioId?: string | null;
  funcionarioNome: string;
  dataRegistro: string; // YYYY-MM-DD
  usuarioNome: string;
  confirmarSobreposicaoWhatsapp?: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { funcionarioNome, dataRegistro, usuarioNome, confirmarSobreposicaoWhatsapp } = payload;

  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { ref, ficha: func } = await resolverFicha(db, { funcionarioId: payload.funcionarioId, funcionarioNome });
    if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para alterar o ponto deste funcionário.' };
    }

    const mesAno = dataRegistro.slice(0, 7);
    if (await folhaFechadaDoFuncionario(db, ref, mesAno)) {
      return { ok: false, erro: `A folha de ${mesAno} já foi fechada para ${funcionarioNome}. Reabra a folha desse mês na tela de Holerites antes de descartar o ponto.` };
    }

    const { data: existente } = await filtrarPorFuncionario(db.from('folha_ponto_diaria')
      .select('id, origem'), ref)
      .eq('data_registro', dataRegistro)
      .maybeSingle();

    if (!existente) {
      return { ok: false, erro: 'Não há ponto lançado nesse dia pra descartar.' };
    }

    const sobrepondoWhatsapp = existente.origem === 'WHATSAPP';
    if (sobrepondoWhatsapp && !confirmarSobreposicaoWhatsapp) {
      return { ok: false, erro: 'Este dia tem batida confirmada via WhatsApp. Confirme a sobreposição para descartar mesmo assim (o ledger original é preservado para auditoria).' };
    }

    // Zera a linha em vez de excluí-la: mantém a origem MANUAL_RH gravada
    // pra travar consolidarDia() de reconstruir a mesma batida indevida se o
    // ledger do WhatsApp for reprocessado (ex.: uma justificativa aprovada
    // depois nesse mesmo dia) — consolidarDia() nunca sobrescreve um dia de
    // origem != WHATSAPP.
    const { error } = await db.from('folha_ponto_diaria').update({
      entrada_1: null, saida_1: null, entrada_2: null, saida_2: null,
      minutos_trabalhados: 0, origem: 'MANUAL_RH'
    }).eq('id', existente.id);
    if (error) throw new Error(error.message);

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: sobrepondoWhatsapp
        ? `DESCARTE DE PONTO SOBRE DIA CONSOLIDADO DO WHATSAPP (ledger original preservado) — ${funcionarioNome} em ${dataRegistro}`
        : `DESCARTE MANUAL DE PONTO — ${funcionarioNome} em ${dataRegistro}`,
      setor: 'RECURSOS HUMANOS / PONTO'
    });

    return { ok: true, info: { sobrepondoWhatsapp } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// ABONAR DIA — o RH abona um dia inteiro de um funcionário direto por aqui,
// sem depender do fluxo de aprovação via WhatsApp.
// ============================================================================
export async function abonarDiaManualAction(payload: {
  // ID da ficha (preferido) — sem ele, localiza pelo nome como antes
  funcionarioId?: string | null;
  funcionarioNome: string;
  dataAbono: string; // YYYY-MM-DD
  motivo: string;
  usuarioNome: string;
  confirmarSobreposicaoWhatsapp?: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { funcionarioNome, dataAbono, motivo, usuarioNome, confirmarSobreposicaoWhatsapp } = payload;

  try {
    if (!motivo?.trim()) return { ok: false, erro: 'Informe o motivo do abono.' };

    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { ref, ficha: func } = await resolverFicha(db, { funcionarioId: payload.funcionarioId, funcionarioNome });
    if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para abonar dia para este funcionário.' };
    }

    const mesAno = dataAbono.slice(0, 7);
    if (await folhaFechadaDoFuncionario(db, ref, mesAno)) {
      return { ok: false, erro: `A folha de ${mesAno} já foi fechada para ${funcionarioNome}. Reabra a folha desse mês na tela de Holerites antes de abonar o dia.` };
    }

    const { data: existente } = await filtrarPorFuncionario(db.from('folha_ponto_abono')
      .select('id, origem'), ref)
      .eq('data_abono', dataAbono)
      .maybeSingle();

    // Abono aprovado via WhatsApp (origem legal) só é sobrescrito com
    // confirmação explícita — mesma regra usada no lançamento manual de ponto.
    const sobrepondoWhatsapp = existente?.origem === 'WHATSAPP';
    if (sobrepondoWhatsapp && !confirmarSobreposicaoWhatsapp) {
      return { ok: false, erro: 'Este dia já tem abono confirmado via WhatsApp. Confirme a sobreposição para corrigir mesmo assim.' };
    }

    if (existente) {
      const { error } = await db.from('folha_ponto_abono').update({
        dia_todo: true, hora_inicio: null, hora_fim: null,
        minutos_abonados: 480, motivo, origem: 'MANUAL_RH'
      }).eq('id', existente.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from('folha_ponto_abono').insert({
        ...camposVinculo(ref), empresa_id: func?.empresa_id ?? null, data_abono: dataAbono,
        dia_todo: true, hora_inicio: null, hora_fim: null,
        minutos_abonados: 480, motivo, origem: 'MANUAL_RH'
      });
      if (error) throw new Error(error.message);
    }

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: sobrepondoWhatsapp
        ? `CORREÇÃO DE ABONO SOBRE DIA CONFIRMADO VIA WHATSAPP — ${funcionarioNome} em ${dataAbono}`
        : `ABONO DE DIA (MANUAL) — ${funcionarioNome} em ${dataAbono}: ${motivo}`,
      setor: 'RECURSOS HUMANOS / PONTO'
    });

    return { ok: true, info: { sobrepondoWhatsapp } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}