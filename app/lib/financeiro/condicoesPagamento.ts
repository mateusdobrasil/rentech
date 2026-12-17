// app/lib/financeiro/condicoesPagamento.ts
// Condições de pagamento cadastradas (2026-12-16) — Financeiro → Parâmetros.
// Funções puras (navegador e servidor): validar a condição, montar o resumo e
// calcular as parcelas. A ficha de locação escolhe uma condição (obrigatória
// para aprovar) e o faturamento/títulos sugerem as parcelas por ela.
import { somarDias } from '../locacao/datas';

export type BaseParcela = 'FATURA' | 'INICIO' | 'FIM' | 'RETORNO';
export const BASES_PARCELA: { v: BaseParcela; rotulo: string; curto: string }[] = [
  { v: 'FATURA', rotulo: 'Emissão da fatura', curto: 'da fatura' },
  { v: 'INICIO', rotulo: 'Início do evento', curto: 'do início do evento' },
  { v: 'FIM', rotulo: 'Fim do evento', curto: 'do fim do evento' },
  { v: 'RETORNO', rotulo: 'Retorno do material', curto: 'da devolução' },
];

export interface ParcelaCondicao { pct: number; dias: number; base: BaseParcela }
export interface CondicaoPagamento {
  id: number;
  nome: string;
  empresa_id: number | null;
  parcelas: ParcelaCondicao[];
  observacoes: string | null;
  ativo: boolean;
  ordem: number;
}

const arred = (v: number) => Math.round(v * 100) / 100;
const baseOk = (b: unknown): b is BaseParcela => BASES_PARCELA.some(x => x.v === b);

/** Normaliza as parcelas vindas do banco/navegador. */
export function normalizarParcelas(bruto: unknown): ParcelaCondicao[] {
  if (!Array.isArray(bruto)) return [];
  return bruto.map(p => {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    return { pct: Number(o.pct), dias: Math.trunc(Number(o.dias)), base: baseOk(o.base) ? o.base : 'FATURA' };
  });
}

/** Erro de validação (ou null): 1 a 24 parcelas, % > 0 somando 100, prazo de 0 a 365 dias. */
export function validarParcelas(ps: ParcelaCondicao[]): string | null {
  if (!ps.length) return 'Informe ao menos uma parcela.';
  if (ps.length > 24) return 'No máximo 24 parcelas.';
  for (const [i, p] of ps.entries()) {
    if (!(p.pct > 0) || p.pct > 100) return `Parcela ${i + 1}: o percentual deve ser maior que 0 e no máximo 100.`;
    if (!Number.isInteger(p.dias) || p.dias < 0 || p.dias > 365) return `Parcela ${i + 1}: o prazo deve ser de 0 a 365 dias.`;
  }
  const soma = arred(ps.reduce((a, p) => a + p.pct, 0));
  if (Math.abs(soma - 100) > 0.011) return `Os percentuais somam ${String(soma).replace('.', ',')}% — precisam somar 100%.`;
  return null;
}

const NO_DIA: Record<BaseParcela, string> = { FATURA: 'na emissão da fatura', INICIO: 'no início do evento', FIM: 'no fim do evento', RETORNO: 'na devolução' };
const pctTxt = (n: number) =>`${String(arred(n)).replace('.', ',')}%`;
/** "50% em 3 dias da fatura · 50% no fim do evento" */
export function resumoCondicao(ps: ParcelaCondicao[]): string {
  if (!ps.length) return '—';
  return ps.map(p => {
    const b = BASES_PARCELA.find(x => x.v === p.base)!;
    const quando = p.dias === 0 ? NO_DIA[p.base] : `em ${p.dias} dia${p.dias === 1 ? '' : 's'} ${b.curto}`;
    return ps.length === 1 && p.pct === 100 ? quando.charAt(0).toUpperCase() + quando.slice(1) : `${pctTxt(p.pct)} ${quando}`;
  }).join(' · ');
}

export interface DatasBase { fatura: string; inicio?: string | null; fim?: string | null; retorno?: string | null }
export interface ParcelaCalculada { valor: number; vencimento: string; descricao: string }

/**
 * Parcelas de um valor pela condição. Base sem data (ex.: retorno não
 * informado) cai no fim do evento e, sem ele, na fatura. Vencimento nunca
 * fica antes da emissão da fatura. Centavos da divisão vão para a última.
 */
export function calcularParcelasCondicao(total: number, ps: ParcelaCondicao[], datas: DatasBase): ParcelaCalculada[] {
  if (!(total > 0) || !ps.length) return [];
  const soma = ps.reduce((a, p) => a + p.pct, 0) || 1;
  const vals = ps.map(p => arred((total * p.pct) / soma));
  vals[vals.length - 1] = arred(vals[vals.length - 1] + arred(total - vals.reduce((a, v) => a + v, 0)));
  const dataDa = (b: BaseParcela) => (b === 'INICIO' ? datas.inicio : b === 'FIM' ? datas.fim : b === 'RETORNO' ? (datas.retorno || datas.fim) : null) || datas.fatura;
  return ps.map((p, i) => {
    let venc = somarDias(dataDa(p.base), p.dias);
    if (venc < datas.fatura) venc = datas.fatura;
    return { valor: vals[i], vencimento: venc, descricao: ps.length === 1 ? 'parcela única' : `${i + 1}/${ps.length} · ${pctTxt(p.pct)}` };
  });
}

/** Condições que a ficha da empresa pode usar (ativas, da empresa ou de todas). */
export const condicoesDaEmpresa = (lista: CondicaoPagamento[], empresaId: number | null) =>
  lista.filter(c => c.ativo && (c.empresa_id == null || c.empresa_id === empresaId));
