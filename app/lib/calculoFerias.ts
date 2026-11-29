// app/lib/calculoFerias.ts
// Valor sugerido das Férias "Via Empresa" (pedido do usuário, 2026-11-29),
// sem INSS/IRRF — o que aparece é o que se paga, igual ao 13º:
// - Férias = salário ÷ 30 × dias de gozo, + 1/3 constitucional.
// - Abono pecuniário (dias vendidos, até 10) = salário ÷ 30 × dias, + 1/3.
// O RH pode digitar outro valor total; aí vale o digitado, sem detalhamento.

export interface ResultadoFerias {
  salarioBase: number;
  diasGozo: number;
  diasAbono: number;
  valorGozo: number;
  valorTerco: number;
  valorAbono: number;
  valorTercoAbono: number;
  valorTotal: number;
  manual: boolean;
}

const arredonda = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

export function calcularFerias(salarioBase: number, diasGozo: number, diasAbono: number): ResultadoFerias {
  const dia = (salarioBase || 0) / 30;
  const valorGozo = arredonda(dia * (diasGozo || 0));
  const valorTerco = arredonda(valorGozo / 3);
  const valorAbono = arredonda(dia * (diasAbono || 0));
  const valorTercoAbono = arredonda(valorAbono / 3);
  return {
    salarioBase, diasGozo, diasAbono, valorGozo, valorTerco, valorAbono, valorTercoAbono,
    valorTotal: arredonda(valorGozo + valorTerco + valorAbono + valorTercoAbono), manual: false
  };
}

export function feriasComValorDigitado(salarioBase: number, diasGozo: number, diasAbono: number, valorTotal: number): ResultadoFerias {
  return {
    salarioBase, diasGozo, diasAbono, valorGozo: 0, valorTerco: 0, valorAbono: 0, valorTercoAbono: 0,
    valorTotal: arredonda(valorTotal), manual: true
  };
}
