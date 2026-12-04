// app/lib/calculoFerias.ts
// Valor sugerido das Férias "Via Empresa" (pedidos do usuário, 2026-11-29 e
// 2026-12-03), sem INSS/IRRF — o que aparece é o que se paga, igual ao 13º.
// A base sai do Modelo de Contrato (folha_parametros.ferias_base, escolhida em
// /admin/rh/parametros):
// - CONTRATO (padrão): salário do contrato ÷ 30 × dias de gozo — o valor das
//   férias é o contrato total, a menos que o holerite de férias da
//   contabilidade seja maior (aí a empresa não complementa nada).
// - CONTRATO_TERCO: contrato ÷ 30 × dias + 1/3 constitucional.
// - HOLERITE: vale o holerite de férias da contabilidade; a empresa não
//   complementa (só faz sentido com holerite + contrato).
// Abono pecuniário (dias vendidos, até 10) segue a mesma base (com 1/3 só em
// CONTRATO_TERCO). Holerite + contrato: a contabilidade paga o holerite de
// férias dela e a empresa paga a diferença até o total (descontoHoleriteContab).
// O RH pode digitar outro valor total; aí vale o digitado, sem detalhamento.

export type BaseFerias = 'CONTRATO' | 'CONTRATO_TERCO' | 'HOLERITE';

export const BASES_FERIAS: { valor: BaseFerias; rotulo: string; descricao: string }[] = [
  { valor: 'CONTRATO', rotulo: 'Contrato', descricao: 'Salário do contrato ÷ 30 × dias. Se o holerite de férias da contabilidade for maior, vale ele.' },
  { valor: 'CONTRATO_TERCO', rotulo: 'Contrato + 1/3', descricao: 'Salário do contrato ÷ 30 × dias + 1/3. Se o holerite de férias da contabilidade for maior, vale ele.' },
  { valor: 'HOLERITE', rotulo: 'Holerite', descricao: 'Vale o holerite de férias da contabilidade — a empresa não complementa. Só com holerite + contrato.' },
];

export const normalizarBaseFerias = (v: unknown): BaseFerias =>
  v === 'CONTRATO_TERCO' || v === 'HOLERITE' ? v : 'CONTRATO';

export const rotuloBaseFerias = (b: BaseFerias) => BASES_FERIAS.find(x => x.valor === b)?.rotulo || b;

export interface ResultadoFerias {
  salarioBase: number;
  diasGozo: number;
  diasAbono: number;
  base: BaseFerias;
  valorGozo: number;
  valorTerco: number;
  valorAbono: number;
  valorTercoAbono: number;
  descontoHoleriteContab: number; // holerite de férias pago pela contabilidade (holerite + contrato)
  valorTotal: number;             // o que a empresa paga
  manual: boolean;
}

const arredonda = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

// `base` padrão = CONTRATO_TERCO para quem só projeta custo (Custo da Folha).
export function calcularFerias(salarioBase: number, diasGozo: number, diasAbono: number, descontoHoleriteContab = 0, base: BaseFerias = 'CONTRATO_TERCO'): ResultadoFerias {
  const desconto = arredonda(Math.max(0, descontoHoleriteContab || 0));
  if (base === 'HOLERITE') {
    return {
      salarioBase, diasGozo, diasAbono, base, valorGozo: 0, valorTerco: 0, valorAbono: 0, valorTercoAbono: 0,
      descontoHoleriteContab: desconto, valorTotal: 0, manual: false
    };
  }
  const comTerco = base === 'CONTRATO_TERCO';
  const dia = (salarioBase || 0) / 30;
  const valorGozo = arredonda(dia * (diasGozo || 0));
  const valorTerco = comTerco ? arredonda(valorGozo / 3) : 0;
  const valorAbono = arredonda(dia * (diasAbono || 0));
  const valorTercoAbono = comTerco ? arredonda(valorAbono / 3) : 0;
  const bruto = valorGozo + valorTerco + valorAbono + valorTercoAbono;
  // Holerite maior que o total = a empresa não paga nada (vale o holerite).
  return {
    salarioBase, diasGozo, diasAbono, base, valorGozo, valorTerco, valorAbono, valorTercoAbono,
    descontoHoleriteContab: desconto, valorTotal: arredonda(Math.max(0, bruto - desconto)), manual: false
  };
}

export function feriasComValorDigitado(salarioBase: number, diasGozo: number, diasAbono: number, valorTotal: number, base: BaseFerias = 'CONTRATO'): ResultadoFerias {
  return {
    salarioBase, diasGozo, diasAbono, base, valorGozo: 0, valorTerco: 0, valorAbono: 0, valorTercoAbono: 0,
    descontoHoleriteContab: 0, valorTotal: arredonda(valorTotal), manual: true
  };
}
