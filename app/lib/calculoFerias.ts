// app/lib/calculoFerias.ts
// Valor sugerido das Férias "Via Empresa" (pedidos do usuário, 2026-11-29),
// sem INSS/IRRF — o que aparece é o que se paga, igual ao 13º:
// - Base = salário do CONTRATO (só contrato, ou holerite + contrato = contrato total).
// - Férias = salário ÷ 30 × dias de gozo, + 1/3 constitucional.
// - Abono pecuniário (dias vendidos, até 10) = salário ÷ 30 × dias, + 1/3.
// - Holerite + contrato: a contabilidade paga o holerite de férias dela e a
//   empresa paga a diferença até o contrato total (descontoHoleriteContab).
// O RH pode digitar outro valor total; aí vale o digitado, sem detalhamento.

export interface ResultadoFerias {
  salarioBase: number;
  diasGozo: number;
  diasAbono: number;
  valorGozo: number;
  valorTerco: number;
  valorAbono: number;
  valorTercoAbono: number;
  descontoHoleriteContab: number; // holerite de férias pago pela contabilidade (holerite + contrato)
  valorTotal: number;             // o que a empresa paga
  manual: boolean;
}

const arredonda = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

export function calcularFerias(salarioBase: number, diasGozo: number, diasAbono: number, descontoHoleriteContab = 0): ResultadoFerias {
  const dia = (salarioBase || 0) / 30;
  const valorGozo = arredonda(dia * (diasGozo || 0));
  const valorTerco = arredonda(valorGozo / 3);
  const valorAbono = arredonda(dia * (diasAbono || 0));
  const valorTercoAbono = arredonda(valorAbono / 3);
  const bruto = valorGozo + valorTerco + valorAbono + valorTercoAbono;
  const desconto = arredonda(Math.max(0, descontoHoleriteContab || 0));
  return {
    salarioBase, diasGozo, diasAbono, valorGozo, valorTerco, valorAbono, valorTercoAbono,
    descontoHoleriteContab: desconto, valorTotal: arredonda(Math.max(0, bruto - desconto)), manual: false
  };
}

export function feriasComValorDigitado(salarioBase: number, diasGozo: number, diasAbono: number, valorTotal: number): ResultadoFerias {
  return {
    salarioBase, diasGozo, diasAbono, valorGozo: 0, valorTerco: 0, valorAbono: 0, valorTercoAbono: 0,
    descontoHoleriteContab: 0, valorTotal: arredonda(valorTotal), manual: true
  };
}
