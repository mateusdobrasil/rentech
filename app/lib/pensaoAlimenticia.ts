// app/lib/pensaoAlimenticia.ts
// Pensão alimentícia do colaborador (pedido do usuário, 2026-12-05): cadastro
// em /admin/rh/holerite → aba Bônus e Descontos. Cada pensão:
// - valor fixo OU percentual sobre a base escolhida na própria pensão
//   (Salário = base + complemento; Só o Salário Folha; Bruto sem VR/VT);
// - desconta no holerite mensal e, se marcado, no 13º e nas férias (Via
//   Empresa) — nesses dois, sempre em % do valor pago (pensão em valor fixo é
//   só mensal);
// - gera uma OP para o beneficiário ao fechar (folha, 13º ou férias), com
//   vencimento na data do pagamento do colaborador (5º dia útil na folha).
// Só funções puras: quem consulta passa as linhas já lidas.

export type TipoValorPensao = 'VALOR' | 'PERCENTUAL';
export type BasePensao = 'SALARIO' | 'SALARIO_FOLHA' | 'BRUTO';

export const ROTULO_BASE_PENSAO: Record<BasePensao, string> = {
  SALARIO: 'Salário (base + complemento)',
  SALARIO_FOLHA: 'Só o Salário Folha',
  BRUTO: 'Bruto sem VR/VT',
};

// Campos que o cálculo usa (a tela e as actions têm o registro inteiro).
export interface PensaoCalculo {
  id?: number;
  descricao?: string | null;
  beneficiario_nome: string;
  tipo_valor: TipoValorPensao;
  valor: number | null;
  percentual: number | null;
  base_percentual: BasePensao | null;
  incide_13: boolean;
  incide_ferias: boolean;
  mes_inicio: string;          // AAAA-MM (competência)
  mes_fim: string | null;      // AAAA-MM ou null = sem fim
}

// Linha da pensão no holerite (fica no snapshot do fechamento).
export interface PensaoNoHolerite {
  pensaoId: number | null;
  descricao: string;
  beneficiario: string;
  valor: number;
  formula: string;
}

const arred = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%`;

export const pensaoAtivaNoMes = (p: Pick<PensaoCalculo, 'mes_inicio' | 'mes_fim'>, mesRef: string) =>
  !!p.mes_inicio && p.mes_inicio <= mesRef && (!p.mes_fim || mesRef <= p.mes_fim);

export const rotuloPensao = (p: Pick<PensaoCalculo, 'descricao' | 'beneficiario_nome'>) =>
  (p.descricao || '').trim() || `PENSÃO ALIMENTÍCIA — ${p.beneficiario_nome}`;

// Holerite mensal: cada pensão ativa na competência, na base dela.
export function pensoesDoHolerite(
  pensoes: PensaoCalculo[] | null | undefined,
  mesRef: string,
  bases: Record<BasePensao, number>
): PensaoNoHolerite[] {
  return (pensoes || [])
    .filter(p => pensaoAtivaNoMes(p, mesRef))
    .map(p => {
      if (p.tipo_valor === 'VALOR') {
        const valor = arred(Number(p.valor) || 0);
        return { pensaoId: p.id ?? null, descricao: rotuloPensao(p), beneficiario: p.beneficiario_nome, valor, formula: 'Valor fixo' };
      }
      const base = p.base_percentual || 'SALARIO';
      const baseValor = Math.max(0, bases[base] || 0);
      const perc = Number(p.percentual) || 0;
      return {
        pensaoId: p.id ?? null, descricao: rotuloPensao(p), beneficiario: p.beneficiario_nome,
        valor: arred(baseValor * perc / 100),
        formula: `${pct(perc)} × ${moeda(baseValor)} (${ROTULO_BASE_PENSAO[base]})`
      };
    })
    .filter(l => l.valor > 0);
}

// 13º e férias: % do valor pago, só nas pensões em percentual que marcam a
// incidência e estão ativas no mês do pagamento.
export function pensoesSobrePagamento(
  pensoes: PensaoCalculo[] | null | undefined,
  mesRef: string,
  valorPago: number,
  incidencia: 'incide_13' | 'incide_ferias',
  rotuloPagamento: string
): PensaoNoHolerite[] {
  return (pensoes || [])
    .filter(p => pensaoAtivaNoMes(p, mesRef) && p.tipo_valor === 'PERCENTUAL' && p[incidencia])
    .map(p => {
      const perc = Number(p.percentual) || 0;
      return {
        pensaoId: p.id ?? null, descricao: rotuloPensao(p), beneficiario: p.beneficiario_nome,
        valor: arred(Math.max(0, valorPago) * perc / 100),
        formula: `${pct(perc)} × ${moeda(valorPago)} (${rotuloPagamento})`
      };
    })
    .filter(l => l.valor > 0);
}

export const totalPensoes = (linhas: PensaoNoHolerite[] | null | undefined) =>
  arred((linhas || []).reduce((s, l) => s + (Number(l.valor) || 0), 0));

// ---------------------------------------------------------------------------
// Datas de pagamento (vencimento da OP do beneficiário)
// ---------------------------------------------------------------------------
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ehDiaUtil = (d: Date, feriados: Set<string>) => d.getDay() !== 0 && d.getDay() !== 6 && !feriados.has(iso(d));

// Folha mensal: 5º dia útil do mês seguinte à competência (mesma regra de
// calcularDataPagamento em app/lib/gerarReciboPdf.ts).
export function quintoDiaUtilAposCompetencia(mesCompetencia: string, feriados: Set<string>): string {
  const [ano, mes] = mesCompetencia.split('-').map(Number);
  const d = new Date(ano, mes, 1); // dia 1 do mês seguinte
  let uteis = 0;
  for (let i = 0; i < 31; i++) {
    if (ehDiaUtil(d, feriados) && ++uteis === 5) return iso(d);
    d.setDate(d.getDate() + 1);
  }
  return iso(d);
}

// Data-limite que cai em sábado, domingo ou feriado: antecipa para o dia útil
// anterior (13º: 30/11 e 20/12; férias: 2 dias antes do gozo).
export function diaUtilAteData(dataIso: string, feriados: Set<string>): string {
  const [a, m, dd] = dataIso.split('-').map(Number);
  const d = new Date(a, m - 1, dd);
  for (let i = 0; i < 10 && !ehDiaUtil(d, feriados); i++) d.setDate(d.getDate() - 1);
  return iso(d);
}

// Férias: pagas até 2 dias antes do início do gozo (CLT art. 145). Se já
// passou, vence hoje.
export function vencimentoFerias(inicioGozo: string, feriados: Set<string>, hojeIso: string): string {
  const [a, m, dd] = inicioGozo.split('-').map(Number);
  const d = new Date(a, m - 1, dd - 2);
  const venc = diaUtilAteData(iso(d), feriados);
  return venc < hojeIso ? hojeIso : venc;
}

export const vencimento13 = (ano: number, parcela: 1 | 2, feriados: Set<string>) =>
  diaUtilAteData(parcela === 1 ? `${ano}-11-30` : `${ano}-12-20`, feriados);

// Chave da OP por pagamento (op_ordens_pagamento.pensao_referencia).
export const referenciaPensaoFolha = (mesRef: string) => mesRef;               // '2026-11'
export const referenciaPensao13 = (ano: number, parcela: 1 | 2) => `13-${ano}-P${parcela}`;
export const referenciaPensaoFerias = (feriasId: number) => `FERIAS-${feriasId}`;
