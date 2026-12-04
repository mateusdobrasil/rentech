// app/lib/calculoFerias.ts
// Valor das Férias "Via Empresa" (pedidos do usuário, 2026-11-29 e
// 2026-12-03), sem INSS/IRRF — o que aparece é o que se paga, igual ao 13º.
// A base sai do Modelo de Contrato (folha_parametros.ferias_base, escolhida em
// /admin/rh/parametros). Ex.: contrato 7.000, 30 dias, recibo 3.531,69:
// - CONTRATO (padrão): salário do contrato ÷ 30 × dias de gozo → 7.000,00.
// - CONTRATO_TERCO: contrato ÷ 30 × dias + 1/3 → 9.333,33.
// - HOLERITE: o valor do holerite (recibo) de férias da contabilidade → 3.531,69.
// O valor é CHEIO: o holerite da contabilidade NÃO é descontado (pedido de
// 2026-12-03 — até então a empresa pagava só a diferença); ele só aparece como
// informação. Abono pecuniário (dias vendidos, até 10) segue a mesma base (com
// 1/3 só em CONTRATO_TERCO). O RH pode digitar outro valor total; aí vale o
// digitado, sem detalhamento.

export type BaseFerias = 'CONTRATO' | 'CONTRATO_TERCO' | 'HOLERITE';

export const BASES_FERIAS: { valor: BaseFerias; rotulo: string; descricao: string }[] = [
  { valor: 'CONTRATO', rotulo: 'Contrato', descricao: 'Salário do contrato ÷ 30 × dias de gozo (cheio, sem descontar o holerite da contabilidade).' },
  { valor: 'CONTRATO_TERCO', rotulo: 'Contrato + 1/3', descricao: 'Salário do contrato ÷ 30 × dias de gozo + 1/3 (cheio, sem descontar o holerite da contabilidade).' },
  { valor: 'HOLERITE', rotulo: 'Holerite', descricao: 'O valor do holerite (recibo) de férias da contabilidade. Só com holerite + contrato.' },
];

export const normalizarBaseFerias = (v: unknown): BaseFerias =>
  v === 'CONTRATO_TERCO' || v === 'HOLERITE' ? v : 'CONTRATO';

export const rotuloBaseFerias = (b: BaseFerias) => BASES_FERIAS.find(x => x.valor === b)?.rotulo || b;

export interface ResultadoFerias {
  salarioBase: number;
  diasGozo: number;
  diasAbono: number;
  base: BaseFerias;
  valorGozo: number;       // na base HOLERITE, o valor do holerite da contabilidade
  valorTerco: number;
  valorAbono: number;
  valorTercoAbono: number;
  holeriteContab: number;  // holerite de férias da contabilidade — só informação (não desconta)
  valorTotal: number;      // o que a empresa paga
  manual: boolean;
}

const arredonda = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

// `base` padrão = CONTRATO_TERCO para quem só projeta custo (Custo da Folha).
export function calcularFerias(salarioBase: number, diasGozo: number, diasAbono: number, holeriteContab = 0, base: BaseFerias = 'CONTRATO_TERCO'): ResultadoFerias {
  const holerite = arredonda(Math.max(0, holeriteContab || 0));
  if (base === 'HOLERITE') {
    return {
      salarioBase, diasGozo, diasAbono, base, valorGozo: holerite, valorTerco: 0, valorAbono: 0, valorTercoAbono: 0,
      holeriteContab: holerite, valorTotal: holerite, manual: false
    };
  }
  const comTerco = base === 'CONTRATO_TERCO';
  const dia = (salarioBase || 0) / 30;
  const valorGozo = arredonda(dia * (diasGozo || 0));
  const valorTerco = comTerco ? arredonda(valorGozo / 3) : 0;
  const valorAbono = arredonda(dia * (diasAbono || 0));
  const valorTercoAbono = comTerco ? arredonda(valorAbono / 3) : 0;
  return {
    salarioBase, diasGozo, diasAbono, base, valorGozo, valorTerco, valorAbono, valorTercoAbono,
    holeriteContab: holerite, valorTotal: arredonda(valorGozo + valorTerco + valorAbono + valorTercoAbono), manual: false
  };
}

export function feriasComValorDigitado(salarioBase: number, diasGozo: number, diasAbono: number, valorTotal: number, base: BaseFerias = 'CONTRATO', holeriteContab = 0): ResultadoFerias {
  return {
    salarioBase, diasGozo, diasAbono, base, valorGozo: 0, valorTerco: 0, valorAbono: 0, valorTercoAbono: 0,
    holeriteContab: arredonda(Math.max(0, holeriteContab || 0)), valorTotal: arredonda(valorTotal), manual: true
  };
}
