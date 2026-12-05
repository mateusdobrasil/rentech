// app/lib/convencaoColetiva.ts
// Convenção Coletiva parametrizada (pedido do usuário, 2026-12-05) — aba
// "📜 Convenção Coletiva" em /admin/rh/parametros, tabela
// folha_convencao_coletiva (uma linha por vigência). Funções puras sobre a
// linha já lida + um leitor para o servidor. Quem usa:
// - Parâmetros (Modelos de Contrato): extras mínimos — ⚠ quando abaixo.
// - Férias (agendamento): início não pode cair em sexta, sábado, domingo ou
//   feriado, salvo dia normal de trabalho (exceção marcada pelo RH).
// - Rescisão: dias de aviso prévio (base + por ano, teto; aviso especial).
// - Benefícios / Ficha do Funcionário: avisos de VR mínimo, piso e
//   adiantamento mínimo.

export interface ConvencaoColetiva {
  id: number;
  nome: string;
  sindicato: string | null;
  vigencia_inicio: string;
  vigencia_fim: string;
  reajuste_pct: number | null;
  extra_semana_pct: number;
  extra_sabado_pct: number;
  extra_dom_fer_pct: number;
  ferias_inicio_restrito: boolean;
  piso_salarial: number | null;
  piso_horas_mes: number | null;
  vr_minimo_dia: number | null;
  adiantamento_min_pct: number | null;
  vt_desconto_max_pct: number | null;
  aviso_dias_base: number;
  aviso_dias_por_ano: number;
  aviso_dias_max: number;
  aviso_especial_dias: number | null;
  aviso_especial_idade: number | null;
  aviso_especial_anos_casa: number | null;
  observacoes: string | null;
  arquivo_path: string | null; // PDF da convenção (bucket documentos-funcionarios)
}

const num = (v: any): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

// Normaliza a linha do banco (numeric chega como string).
export function normalizarConvencao(r: any): ConvencaoColetiva {
  return {
    id: Number(r.id), nome: r.nome, sindicato: r.sindicato ?? null,
    vigencia_inicio: r.vigencia_inicio, vigencia_fim: r.vigencia_fim,
    reajuste_pct: num(r.reajuste_pct),
    extra_semana_pct: Number(r.extra_semana_pct ?? 0), extra_sabado_pct: Number(r.extra_sabado_pct ?? 0), extra_dom_fer_pct: Number(r.extra_dom_fer_pct ?? 0),
    ferias_inicio_restrito: r.ferias_inicio_restrito !== false,
    piso_salarial: num(r.piso_salarial), piso_horas_mes: num(r.piso_horas_mes),
    vr_minimo_dia: num(r.vr_minimo_dia), adiantamento_min_pct: num(r.adiantamento_min_pct), vt_desconto_max_pct: num(r.vt_desconto_max_pct),
    aviso_dias_base: Number(r.aviso_dias_base ?? 30), aviso_dias_por_ano: Number(r.aviso_dias_por_ano ?? 3), aviso_dias_max: Number(r.aviso_dias_max ?? 90),
    aviso_especial_dias: num(r.aviso_especial_dias), aviso_especial_idade: num(r.aviso_especial_idade), aviso_especial_anos_casa: num(r.aviso_especial_anos_casa),
    observacoes: r.observacoes ?? null,
    arquivo_path: r.arquivo_path ?? null,
  };
}

// A convenção que vale numa data (ISO yyyy-mm-dd). Sem nenhuma cobrindo a
// data, null — as regras ficam como sempre foram (sem trava, sem aviso).
export function convencaoNaData(lista: ConvencaoColetiva[], dataIso: string): ConvencaoColetiva | null {
  const d = (dataIso || '').slice(0, 10);
  return lista.find(c => c.vigencia_inicio <= d && d <= c.vigencia_fim) || null;
}

// Leitor para server actions (supabaseAdmin). Tolerante a tabela inexistente
// (antes do SQL): devolve lista vazia.
export async function listarConvencoes(db: any): Promise<ConvencaoColetiva[]> {
  const { data, error } = await db.from('folha_convencao_coletiva').select('*').order('vigencia_inicio', { ascending: false });
  if (error) return [];
  return (data || []).map(normalizarConvencao);
}

export async function convencaoVigente(db: any, dataIso: string): Promise<ConvencaoColetiva | null> {
  return convencaoNaData(await listarConvencoes(db), dataIso);
}

// ---------------------------------------------------------------------------
// Extras: quais percentuais de um Modelo de Contrato ficam abaixo do mínimo.
// Modelo por diária fechada (VALOR_DIARIA) não paga hora extra: não compara.
// ---------------------------------------------------------------------------
export function extrasAbaixoDaConvencao(
  regra: { percentual_extra_semana?: number | null; percentual_extra_sabado?: number | null; percentual_extra_dom_fer?: number | null; tipo_pagamento_fds?: string | null; calcula_extras_padrao?: boolean | null },
  c: ConvencaoColetiva | null
): string[] {
  if (!c || regra.calcula_extras_padrao === false || regra.tipo_pagamento_fds === 'VALOR_DIARIA') return [];
  const v = (x: any) => Number(x ?? 0);
  const faltas: string[] = [];
  if (v(regra.percentual_extra_semana) < c.extra_semana_pct) faltas.push(`semana ${v(regra.percentual_extra_semana)}% < ${c.extra_semana_pct}%`);
  if (v(regra.percentual_extra_sabado) < c.extra_sabado_pct) faltas.push(`sábado ${v(regra.percentual_extra_sabado)}% < ${c.extra_sabado_pct}%`);
  if (v(regra.percentual_extra_dom_fer) < c.extra_dom_fer_pct) faltas.push(`domingo/feriado ${v(regra.percentual_extra_dom_fer)}% < ${c.extra_dom_fer_pct}%`);
  return faltas;
}

// ---------------------------------------------------------------------------
// Férias: motivo pelo qual o início cai em dia vedado (ou null se pode).
// ---------------------------------------------------------------------------
const NOME_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta-feira', 'sábado'];
export function motivoInicioFeriasVedado(dataIso: string, feriados: Set<string>, c: ConvencaoColetiva | null): string | null {
  if (!c || !c.ferias_inicio_restrito || !dataIso) return null;
  const [a, m, d] = dataIso.slice(0, 10).split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  if (feriados.has(dataIso.slice(0, 10))) return 'feriado';
  if (dia === 5 || dia === 6 || dia === 0) return NOME_DIA[dia];
  return null;
}

// ---------------------------------------------------------------------------
// Aviso prévio: base + dias por ano completo (teto). Aviso especial: quem tem
// a idade mínima E mais que os anos de casa exigidos parte dos dias especiais
// (ex.: 45) em vez da base, sem perder os dias por ano, respeitando o teto.
// Sem convenção: Lei 12.506/2011 (30 + 3/ano, teto 90).
// ---------------------------------------------------------------------------
export interface RegraAvisoPrevio {
  base: number; porAno: number; max: number;
  especialDias: number | null; especialIdade: number | null; especialAnosCasa: number | null;
  origem: string; // ex.: 'Convenção Coletiva 2026/2027' ou 'Lei 12.506/2011'
}

export function regraAvisoPrevio(c: ConvencaoColetiva | null): RegraAvisoPrevio {
  if (!c) return { base: 30, porAno: 3, max: 90, especialDias: null, especialIdade: null, especialAnosCasa: null, origem: 'Lei 12.506/2011' };
  return {
    base: c.aviso_dias_base, porAno: c.aviso_dias_por_ano, max: c.aviso_dias_max,
    especialDias: c.aviso_especial_dias, especialIdade: c.aviso_especial_idade, especialAnosCasa: c.aviso_especial_anos_casa,
    origem: c.nome
  };
}

// Idade (anos completos) numa data.
export function idadeEm(dataNascimento: string | null | undefined, dataIso: string): number | null {
  if (!dataNascimento) return null;
  const [an, mn, dn] = dataNascimento.slice(0, 10).split('-').map(Number);
  const [a, m, d] = dataIso.slice(0, 10).split('-').map(Number);
  let idade = a - an;
  if (m < mn || (m === mn && d < dn)) idade--;
  return idade;
}

export function diasAvisoComRegra(anosCompletos: number, idade: number | null, regra: RegraAvisoPrevio): { dias: number; especial: boolean } {
  const especial = regra.especialDias != null && regra.especialIdade != null && regra.especialAnosCasa != null
    && idade != null && idade >= regra.especialIdade && anosCompletos > regra.especialAnosCasa;
  const base = especial ? (regra.especialDias as number) : regra.base;
  return { dias: Math.min(regra.max, base + regra.porAno * Math.max(0, anosCompletos)), especial };
}

// ---------------------------------------------------------------------------
// VR/VA: valor por dia abaixo do mínimo (aviso nos Benefícios). Valor único
// mensal vira diária por ÷ 22 dias úteis — mesma conta do mês incompleto.
// ---------------------------------------------------------------------------
export function ehTipoRefeicao(nomeTipo: string | null | undefined): boolean {
  const n = (nomeTipo || '').toUpperCase();
  return n.includes('REFEI') || n.includes('ALIMENTA');
}

export function vrPorDia(valor: number, modalidade: string): number {
  return modalidade === 'VALOR_UNICO' ? Number(valor || 0) / 22 : Number(valor || 0);
}

const brl = (v: number) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function avisoVrAbaixoDoMinimo(nomeTipo: string | null | undefined, valor: number, modalidade: string, c: ConvencaoColetiva | null): string | null {
  if (!c?.vr_minimo_dia || !ehTipoRefeicao(nomeTipo) || !(Number(valor) > 0)) return null;
  const dia = vrPorDia(valor, modalidade);
  if (dia + 0.005 >= c.vr_minimo_dia) return null;
  return `${brl(dia)}/dia${modalidade === 'VALOR_UNICO' ? ' (÷ 22)' : ''} abaixo do mínimo da ${c.nome} (${brl(c.vr_minimo_dia)}/dia)`;
}

// ---------------------------------------------------------------------------
// Ficha do Funcionário: piso e adiantamento mínimo.
// ---------------------------------------------------------------------------
export function avisoPisoSalarial(salario: number, c: ConvencaoColetiva | null): string | null {
  if (!c?.piso_salarial || !(Number(salario) > 0) || Number(salario) + 0.005 >= c.piso_salarial) return null;
  return `Abaixo do piso da ${c.nome}: ${brl(c.piso_salarial)}${c.piso_horas_mes ? ` (${c.piso_horas_mes}h/mês)` : ''}`;
}

export function avisoAdiantamentoMinimo(adiantamento: number, salario: number, c: ConvencaoColetiva | null): string | null {
  if (!c?.adiantamento_min_pct || !(Number(adiantamento) > 0) || !(Number(salario) > 0)) return null;
  const minimo = Number(salario) * c.adiantamento_min_pct / 100;
  if (Number(adiantamento) + 0.005 >= minimo) return null;
  return `Abaixo de ${c.adiantamento_min_pct}% do salário (${brl(minimo)}) — mínimo do vale quinzenal na ${c.nome}`;
}
