'use server';

// app/admin/financeiro/actions-custo-folha.ts
// Relatório "Custo da Folha" (pedido do usuário, 2026-11-29): custo do ano mês
// a mês — salários, benefícios, 13º, férias, encargos e rescisões — para
// decisão e custo futuro.
// - Meses que já passaram = REALIZADO (o que saiu nos lotes de pagamento e nos
//   pedidos Flash). Meses atual e futuros = PROJETADO pelo cadastro de hoje.
// - Duas visões: COMPETÊNCIA (13º e férias provisionados em 1/12 por mês) e
//   CAIXA (13º em nov/dez, férias no mês do gozo agendado, lotes pela data
//   de pagamento).
// - Encargos são calculados na tela (FGTS 8% + INSS patronal % configurável)
//   sobre `baseEncargos` = salário REGISTRADO (holerite) dos contratos com
//   holerite da contabilidade, mais o 13º e as férias sobre ele.
// - O simulador (reajuste e contratações) roda na tela, em cima destes números.
import { supabaseAdmin } from '../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../lib/serverAuth';
import { calcularBeneficiosMes } from '../rh/actions/actions-beneficios';
import { calcularFerias } from '../../lib/calculoFerias';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/financeiro/relatorios';

export interface Categorias { salarios: number; beneficios: number; decimo: number; ferias: number; rescisoes: number; baseEncargos: number }
const zero = (): Categorias => ({ salarios: 0, beneficios: 0, decimo: 0, ferias: 0, rescisoes: 0, baseEncargos: 0 });
const r2 = (v: number) => Math.round(v * 100) / 100;

// Fonte do lote → categoria do relatório (OP e Contas a Pagar não são folha).
const CATEGORIA_FONTE: Record<string, keyof Categorias | null> = {
  FOLHA: 'salarios', ADIANTAMENTO: 'salarios', PAGAMENTO: 'salarios',
  BENEFICIOS: 'beneficios',
  DECIMO_TERCEIRO: 'decimo', DECIMO_TERCEIRO_P1: 'decimo', DECIMO_TERCEIRO_P2: 'decimo',
  FERIAS: 'ferias', FERIAS_EMPRESA: 'ferias',
  RESCISAO: 'rescisoes', RESCISAO_CONTABILIDADE: 'rescisoes',
  OP: null, CONTAS_PAGAR: null,
};

export async function relatorioCustoFolhaAction(payload: { ano: number; empresaId?: number | null }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { ano } = payload;
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (payload.empresaId && !empresaPermitida(empresasPermitidas, payload.empresaId)) {
      return { ok: false, erro: 'Você não tem permissão para ver o relatório desta empresa.' };
    }
    const empresaIds: number[] | null = payload.empresaId ? [payload.empresaId] : empresasPermitidas;
    const naEmpresa = (id: number | null | undefined) => empresaIds === null || (id != null && empresaIds.includes(id));

    const meses = Array.from({ length: 12 }, (_, i) => `${ano}-${String(i + 1).padStart(2, '0')}`);
    const hoje = new Date();
    const anoAtual = hoje.getFullYear(), mesAtual = hoje.getMonth() + 1;
    // Mês realizado = já passou (o mês corrente ainda é projeção).
    const ehRealizado = (i: number) => ano < anoAtual || (ano === anoAtual && i + 1 < mesAtual);

    // ---- Pessoas com vínculo no ano (ativas e desligadas durante o ano) ----
    const inicioAno = `${ano}-01-01`, fimAno = `${ano}-12-31`;
    let qFuncs = db.from('folha_funcionarios')
      .select('nome_completo, cargo, departamento, tipo_contrato, empresa_id, salario_folha, salario_contrato, data_admissao, data_desligamento, ativo');
    if (empresaIds) qFuncs = qFuncs.in('empresa_id', empresaIds);
    const { data: funcsBrutos, error: erroFuncs } = await qFuncs;
    if (erroFuncs) throw new Error(erroFuncs.message);
    const funcs = (funcsBrutos || []).filter(f =>
      (!f.data_admissao || f.data_admissao <= fimAno) &&
      (f.data_desligamento ? f.data_desligamento >= inicioAno : f.ativo !== false));

    const { data: regras } = await db.from('folha_parametros')
      .select('nome_regra, recebe_holerite, recebe_fechamento, recebe_holerite_contabilidade, decimo_terceiro_integral, ferias_pela_empresa');
    const regraPorNome: Record<string, any> = {};
    (regras || []).forEach(r => { regraPorNome[r.nome_regra] = r; });

    // ---- Benefícios projetados (cadastro, férias agendadas, desligamento) ----
    const beneficioPorMesPessoa: Record<string, Record<string, number>> = {};
    for (const mes of meses) {
      const { itens } = await calcularBeneficiosMes(db, mes, empresaIds);
      const porPessoa: Record<string, number> = {};
      itens.forEach(it => { porPessoa[it.funcionario_nome] = (porPessoa[it.funcionario_nome] || 0) + it.valorMes; });
      beneficioPorMesPessoa[mes] = porPessoa;
    }

    // ---- 13º já fechado (Via Empresa) e férias agendadas no ano ----
    const nomes = funcs.map(f => f.nome_completo);
    const [{ data: decimos }, { data: feriasAgendadas }] = nomes.length ? await Promise.all([
      db.from('folha_decimo_terceiro').select('funcionario_nome, parcela1_valor, parcela2_valor').eq('ano', ano).in('funcionario_nome', nomes),
      db.from('folha_ferias').select('funcionario_nome, data_inicio_gozo, dias_gozo, dias_abono')
        .eq('status', 'AGENDADA').gte('data_inicio_gozo', inicioAno).lte('data_inicio_gozo', fimAno).in('funcionario_nome', nomes),
    ]) : [{ data: [] as any[] }, { data: [] as any[] }];
    const decimoPorNome: Record<string, { p1: number; p2: number }> = {};
    (decimos || []).forEach(d => { decimoPorNome[d.funcionario_nome] = { p1: Number(d.parcela1_valor || 0), p2: Number(d.parcela2_valor || 0) }; });

    // ---- PROJEÇÃO por pessoa e mês (as duas visões) ----
    const projComp: Record<string, Categorias> = {}, projCaixa: Record<string, Categorias> = {};
    meses.forEach(m => { projComp[m] = zero(); projCaixa[m] = zero(); });
    const pessoas: any[] = [];

    for (const f of funcs) {
      const regra = regraPorNome[f.tipo_contrato] || null;
      const recebeFechamento = regra?.recebe_fechamento !== false;
      const recebeHolerite = regra?.recebe_holerite !== false;
      const contrato = Number(f.salario_contrato || 0), folha = Number(f.salario_folha || 0);
      // Custo de salário: nossa folha paga o contrato total; só holerite = o salário registrado.
      const salarioMensal = recebeFechamento ? (contrato || folha) : (folha || contrato);
      // Encargos (FGTS/INSS patronal) só sobre o salário REGISTRADO (holerite).
      const registrado = recebeHolerite ? (folha || contrato) : 0;
      const tem13 = !!regra && ((regra.decimo_terceiro_integral === true && regra.recebe_holerite === false) || regra.recebe_holerite_contabilidade === true);
      const temFerias = !!regra && ((regra.ferias_pela_empresa === true && recebeFechamento) || regra.recebe_holerite_contabilidade === true);

      const anual = zero();
      let mesesNoAno = 0;
      meses.forEach((mes, i) => {
        const iniMes = `${mes}-01`, fimMes = `${mes}-${String(new Date(ano, i + 1, 0).getDate()).padStart(2, '0')}`;
        const noVinculo = (!f.data_admissao || f.data_admissao <= fimMes) && (!f.data_desligamento || f.data_desligamento >= iniMes);
        if (!noVinculo) return;
        mesesNoAno++;
        const benef = beneficioPorMesPessoa[mes]?.[f.nome_completo] || 0;
        const decimoMes = tem13 ? salarioMensal / 12 : 0;
        const feriasMes = temFerias ? salarioMensal / 12 * 4 / 3 : 0;
        const baseMes = registrado + (tem13 ? registrado / 12 : 0) + (temFerias ? registrado / 12 * 4 / 3 : 0);

        const c = projComp[mes];
        c.salarios += salarioMensal; c.beneficios += benef; c.decimo += decimoMes; c.ferias += feriasMes; c.baseEncargos += baseMes;
        const k = projCaixa[mes];
        k.salarios += salarioMensal; k.beneficios += benef; k.baseEncargos += registrado;

        anual.salarios += salarioMensal; anual.beneficios += benef; anual.decimo += decimoMes; anual.ferias += feriasMes; anual.baseEncargos += baseMes;
      });

      // Caixa: 13º em nov (1ª) e dez (2ª); fechado = valores do fechamento.
      if (tem13 && mesesNoAno > 0) {
        const fechado = decimoPorNome[f.nome_completo];
        const total = salarioMensal * mesesNoAno / 12;
        const p1 = fechado ? fechado.p1 : total / 2, p2 = fechado ? fechado.p2 : total / 2;
        projCaixa[`${ano}-11`].decimo += p1; projCaixa[`${ano}-12`].decimo += p2;
        const baseReg = registrado * mesesNoAno / 12;
        projCaixa[`${ano}-11`].baseEncargos += baseReg / 2; projCaixa[`${ano}-12`].baseEncargos += baseReg / 2;
      }
      // Caixa: férias no mês do gozo agendado (custo cheio, sobre o salário do contrato).
      (feriasAgendadas || []).filter(p => p.funcionario_nome === f.nome_completo && temFerias).forEach(p => {
        const mes = String(p.data_inicio_gozo).slice(0, 7);
        const v = calcularFerias(salarioMensal, p.dias_gozo || 0, p.dias_abono || 0);
        projCaixa[mes].ferias += v.valorTotal;
        const vReg = calcularFerias(registrado, p.dias_gozo || 0, p.dias_abono || 0);
        projCaixa[mes].baseEncargos += vReg.valorTotal;
      });

      if (mesesNoAno > 0) {
        pessoas.push({
          nome: f.nome_completo, cargo: f.cargo || null, departamento: f.departamento || null, tipoContrato: f.tipo_contrato || null,
          empresaId: f.empresa_id ?? null, ativo: f.ativo !== false && !(f.data_desligamento && f.data_desligamento < hoje.toISOString().slice(0, 10)),
          salarioMensal: r2(salarioMensal), registrado: r2(registrado), tem13, temFerias, mesesNoAno,
          anual: { salarios: r2(anual.salarios), beneficios: r2(anual.beneficios), decimo: r2(anual.decimo), ferias: r2(anual.ferias), rescisoes: 0, baseEncargos: r2(anual.baseEncargos) }
        });
      }
    }

    // ---- REALIZADO: lotes de pagamento e pedidos Flash ----
    const realComp: Record<string, Categorias> = {}, realCaixa: Record<string, Categorias> = {};
    meses.forEach(m => { realComp[m] = zero(); realCaixa[m] = zero(); });
    const somar = (alvo: Record<string, Categorias>, mes: string | null | undefined, cat: keyof Categorias, valor: number) => {
      if (mes && alvo[mes]) alvo[mes][cat] += valor;
    };

    // Lotes do ano (competência ou pagamento no ano), sem os desativados.
    const { data: lotes } = await db.from('financeiro_lotes_pagamento')
      .select('mes_referencia, data_pagamento, empresa_id, itens, ativo')
      .or(`mes_referencia.like.${ano}-*,data_pagamento.gte.${inicioAno}`);
    // Pensão alimentícia: descontada do colaborador e paga ao beneficiário por
    // OP (fonte OP do lote) — continua sendo custo da folha. Entra na categoria
    // do pagamento de origem (pensao_referencia: '13-…' = 13º, 'FERIAS-…' =
    // férias, senão salário). Antes do SQL a coluna não existe: ignora.
    const lotesAtivos = (lotes || []).filter(l => l.ativo !== false);
    const opIds = Array.from(new Set(lotesAtivos.flatMap(l => (Array.isArray(l.itens) ? l.itens : []).filter((it: any) => it.fonte === 'OP' && it.opId).map((it: any) => it.opId))));
    const categoriaOpPensao: Record<string, keyof Categorias> = {};
    for (let i = 0; i < opIds.length; i += 200) {
      const { data: opsPensao, error: eOps } = await db.from('op_ordens_pagamento').select('id, pensao_referencia').in('id', opIds.slice(i, i + 200)).not('pensao_id', 'is', null);
      if (eOps) break;
      (opsPensao || []).forEach(o => {
        const ref = String(o.pensao_referencia || '');
        categoriaOpPensao[o.id] = ref.startsWith('13-') ? 'decimo' : ref.startsWith('FERIAS-') ? 'ferias' : 'salarios';
      });
    }

    lotesAtivos.forEach(l => {
      const mesComp = l.mes_referencia;
      const mesCaixa = l.data_pagamento ? String(l.data_pagamento).slice(0, 7) : l.mes_referencia;
      (Array.isArray(l.itens) ? l.itens : []).forEach((it: any) => {
        const cat = it.fonte === 'OP' ? (categoriaOpPensao[it.opId] || null) : CATEGORIA_FONTE[it.fonte];
        if (!cat) return;
        if (it.api_status === 'Erro') return; // não saiu
        if (!naEmpresa(it.empresa_id ?? l.empresa_id)) return;
        const valor = Number(it.valor || 0);
        somar(realComp, mesComp, cat, valor);
        somar(realCaixa, mesCaixa, cat, valor);
      });
    });

    // Pedidos Flash (benefícios no cartão), sem os cancelados.
    const nomesEmpresa = new Set(funcs.map(f => f.nome_completo));
    const { data: pedidos } = await db.from('folha_beneficios_flash_pedidos')
      .select('mes_referencia, pago_em, status, itens').like('mes_referencia', `${ano}-%`);
    (pedidos || []).filter(p => p.status !== 'CANCELADO').forEach(p => {
      const mesCaixa = p.pago_em ? String(p.pago_em).slice(0, 7) : p.mes_referencia;
      (Array.isArray(p.itens) ? p.itens : []).forEach((l: any) => {
        if (!nomesEmpresa.has(l.nome)) return;
        const total = Number(l.total ?? ((l.mobilidade || 0) + (l.refeicao || 0) + (l.alimentacao || 0) + (l.premiacaoCartao || 0) + (l.refeicaoEAlimentacao || 0) + (l.premiacaoVirtual || 0)));
        somar(realComp, p.mes_referencia, 'beneficios', total);
        somar(realCaixa, mesCaixa, 'beneficios', total);
      });
    });

    // ---- Junta: realizado nos meses passados, projeção no resto ----
    // Na COMPETÊNCIA, 13º e férias são sempre a provisão (1/12), mesmo nos
    // meses realizados — o pagamento de fato entra na visão CAIXA.
    const linhaMes = meses.map((mes, i) => {
      const realizado = ehRealizado(i);
      const comp: Categorias = realizado
        ? { ...realComp[mes], decimo: projComp[mes].decimo, ferias: projComp[mes].ferias, baseEncargos: projComp[mes].baseEncargos }
        : { ...projComp[mes] };
      const caixa: Categorias = realizado
        ? { ...realCaixa[mes], baseEncargos: projCaixa[mes].baseEncargos }
        : { ...projCaixa[mes] };
      const arred = (c: Categorias): Categorias => ({ salarios: r2(c.salarios), beneficios: r2(c.beneficios), decimo: r2(c.decimo), ferias: r2(c.ferias), rescisoes: r2(c.rescisoes), baseEncargos: r2(c.baseEncargos) });
      return { mes, realizado, competencia: arred(comp), caixa: arred(caixa) };
    });

    // ---- Base do simulador ----
    const ativos = pessoas.filter(p => p.ativo);
    const comSalario = ativos.filter(p => p.salarioMensal > 0);
    const ultimoMesProj = meses[11];
    const benefUltimo = ativos.reduce((s, p) => s + (beneficioPorMesPessoa[ultimoMesProj]?.[p.nome] || 0), 0);
    const simulacaoBase = {
      headcount: ativos.length,
      salarioMedio: comSalario.length ? r2(comSalario.reduce((s, p) => s + p.salarioMensal, 0) / comSalario.length) : 0,
      beneficioMedio: ativos.length ? r2(benefUltimo / ativos.length) : 0,
    };

    return { ok: true, info: { ano, meses: linhaMes, pessoas, simulacaoBase } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
