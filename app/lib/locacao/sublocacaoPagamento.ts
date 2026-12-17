// app/lib/locacao/sublocacaoPagamento.ts
// Pagamento negociado com o fornecedor da sublocação (2026-12-16): tipos,
// validação e formatação — sem dependências pesadas (usado por sublocacao.ts,
// sublocacaoFinanceiro.ts e pelo formulário). SEM checagem de acesso.
import type { supabaseAdmin } from '../supabase';
import { dataValida, somarDias } from './datas';
import { condicaoPorId } from '../financeiro/condicoesPagamentoDb';
import { calcularParcelasCondicao } from '../financeiro/condicoesPagamento';

type Db = ReturnType<typeof supabaseAdmin>;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const arred = (v: number) => Math.round(v * 100) / 100;
const dig = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const br = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : '—');
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const MSG_SQL_SUBLOCACAO = 'Rode o SQL .sql/Pendentes/locacao_sublocacao_financeiro.sql (sublocação integrada ao Financeiro).';
export const faltaSqlSublocacao = (e: any) => /responsavel_perfil_id|forma_pagamento|pagamento_dados|signatario_|parcelas|previsao_recebimento|alerta_vencimento|correcao_|aguardando_cobranca|cobranca_conferida|financeiro_parametros_gerais|locacao_sublocacao_historico/.test(String(e?.message || ''));

export const formatarCpf = (s: string) => { const d = dig(s); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : s; };
export const formatarDoc = (s: string) => {
  const d = dig(s);
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return formatarCpf(d || s);
};
export const formatarCelular = (s: string) => {
  let d = dig(s);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return s;
};

export const FORMAS_PAGAMENTO_SUB = ['PIX', 'TRANSFERÊNCIA', 'BOLETO'] as const;
export type FormaPagamentoSub = typeof FORMAS_PAGAMENTO_SUB[number];
export const TIPOS_CHAVE_PIX = ['CELULAR', 'EMAIL', 'CPF/CNPJ', 'ALEATÓRIO'] as const;

export interface ParcelaSublocacao { vencimento: string; valor: number }
export interface PagamentoSublocacao {
  forma: FormaPagamentoSub;
  pix_tipo?: string | null;
  pix_chave?: string | null;
  banco_codigo?: string | null;
  banco_agencia?: string | null;
  banco_conta?: string | null;
  banco_tipo?: string | null;
  signatario_cpf: string;
  signatario_celular: string;
  parcelas: ParcelaSublocacao[];
}

/** Valida o pagamento negociado. `custo` = itens + frete (o que as parcelas precisam somar). */
export function validarPagamentoSublocacao(p: PagamentoSublocacao | null | undefined, custo: number, condicoes: string | null | undefined): string | null {
  if (!String(condicoes || '').trim()) return 'Informe a condição de pagamento combinada com o fornecedor.';
  if (!p) return 'Informe a forma de pagamento e os vencimentos combinados com o fornecedor.';
  if (!FORMAS_PAGAMENTO_SUB.includes(p.forma)) return 'Escolha a forma de pagamento ao fornecedor (PIX, transferência ou boleto).';
  if (p.forma === 'PIX' && (!p.pix_tipo || !String(p.pix_chave || '').trim())) return 'Informe o tipo e a chave PIX do fornecedor.';
  if (p.forma === 'TRANSFERÊNCIA' && !(String(p.banco_codigo || '').trim() && String(p.banco_agencia || '').trim() && String(p.banco_conta || '').trim())) return 'Informe banco, agência e conta do fornecedor.';
  if (dig(p.signatario_cpf).length !== 11) return 'Informe o CPF de quem assina o recibo pelo fornecedor.';
  if (dig(p.signatario_celular).length < 10) return 'Informe o celular de quem assina o recibo pelo fornecedor.';
  const ps = p.parcelas || [];
  if (!ps.length) return 'Informe ao menos um vencimento.';
  if (ps.length > 12) return 'No máximo 12 parcelas.';
  if (ps.some(x => !dataValida(x.vencimento))) return 'Vencimento inválido em alguma parcela.';
  if (ps.some(x => !(n(x.valor) > 0))) return 'Toda parcela precisa ter valor maior que zero.';
  const soma = arred(ps.reduce((a, x) => a + n(x.valor), 0));
  if (Math.abs(soma - arred(custo)) > 0.01) return `As parcelas somam ${brl(soma)}, mas o custo (equipamentos + frete) é ${brl(arred(custo))}.`;
  return null;
}

/** Dados de pagamento normalizados para gravar (pagamento_dados + colunas). */
export function colunasPagamento(p: PagamentoSublocacao) {
  const pix = p.forma === 'PIX', ted = p.forma === 'TRANSFERÊNCIA';
  return {
    forma_pagamento: p.forma,
    pagamento_dados: {
      pix_tipo: pix ? p.pix_tipo : null, pix_chave: pix ? String(p.pix_chave || '').trim() : null,
      banco_codigo: ted ? String(p.banco_codigo || '').trim() : null, banco_agencia: ted ? String(p.banco_agencia || '').trim() : null,
      banco_conta: ted ? String(p.banco_conta || '').trim() : null, banco_tipo: ted ? (p.banco_tipo || 'CORRENTE') : null,
    },
    signatario_cpf: formatarCpf(p.signatario_cpf),
    signatario_celular: formatarCelular(p.signatario_celular),
    parcelas: [...p.parcelas].map(x => ({ vencimento: x.vencimento, valor: arred(n(x.valor)) })).sort((a, b) => a.vencimento.localeCompare(b.vencimento)),
  };
}

// ============================================================================
// PREVISÃO DE RECEBIMENTO DA OS + MARGEM
// ============================================================================
export async function margemSublocacaoDias(db: Db): Promise<number> {
  const { data, error } = await db.from('financeiro_parametros_gerais').select('sublocacao_margem_dias').eq('id', 1).maybeSingle();
  if (error || !data) return 10;
  return Math.max(0, n(data.sublocacao_margem_dias));
}

export interface PrevisaoRecebimento { data: string | null; origem: string; margem: number; limite: string | null }

/** 1ª parcela prevista do cliente: títulos da OS; sem títulos, a condição de pagamento da OS; sem ela, o fim do evento. */
export async function previsaoRecebimentoOs(db: Db, fichaId: number): Promise<PrevisaoRecebimento> {
  const margem = await margemSublocacaoDias(db);
  const comLimite = (data: string | null, origem: string): PrevisaoRecebimento => ({ data, origem, margem, limite: data ? somarDias(data, margem) : null });
  const { data: tits } = await db.from('financeiro_titulos_receber').select('vencimento, status')
    .eq('ficha_id', fichaId).eq('origem', 'FICHA').neq('status', 'CANCELADO').order('vencimento').limit(1);
  const t = (tits || [])[0] as any;
  if (t?.vencimento && dataValida(t.vencimento)) return comLimite(t.vencimento, 'título da OS');
  let rF: any = await db.from('locacao_fichas_reserva').select('valor_total, data_inicio, data_fim, data_desmontagem, data_retorno, condicao_pagamento_id').eq('id', fichaId).maybeSingle();
  if (rF.error) rF = await db.from('locacao_fichas_reserva').select('valor_total, data_inicio, data_fim, data_desmontagem, data_retorno').eq('id', fichaId).maybeSingle();
  const f = rF.data as any;
  if (!f) return comLimite(null, 'OS não encontrada');
  const cond = await condicaoPorId(db, f.condicao_pagamento_id ?? null);
  // a fatura sai depois da devolução: estima pela data de retorno / desmontagem / fim
  const fatura = [f.data_retorno, f.data_desmontagem, f.data_fim].find(dataValida) || f.data_fim;
  if (cond && cond.parcelas?.length && dataValida(fatura)) {
    const ps = calcularParcelasCondicao(Math.max(1, n(f.valor_total)), cond.parcelas, { fatura, inicio: f.data_inicio, fim: f.data_fim, retorno: f.data_retorno || f.data_desmontagem });
    const primeira = ps.map(p => p.vencimento).sort()[0];
    if (primeira) return comLimite(primeira, `condição "${cond.nome}" da OS`);
  }
  return comLimite(dataValida(f.data_fim) ? f.data_fim : null, 'fim do evento (a OS não tem condição de pagamento)');
}

/** Texto do alerta quando algum vencimento fica antes do limite (previsão + margem); null = ok. */
export function alertaVencimentos(parcelas: ParcelaSublocacao[], prev: PrevisaoRecebimento): string | null {
  if (!prev.limite) return null;
  const antes = parcelas.filter(p => p.vencimento < prev.limite!);
  if (!antes.length) return null;
  return `Vencimento ${antes.map(p => br(p.vencimento)).join(', ')} antes do recebimento previsto da OS (${br(prev.data)}, ${prev.origem}, + ${prev.margem} dias de margem = ${br(prev.limite)}).`;
}
export function alertaParcela(p: ParcelaSublocacao, prev: PrevisaoRecebimento): string | null {
  if (!prev.limite || p.vencimento >= prev.limite) return null;
  return `VENCIMENTO ANTES DO RECEBIMENTO: vence ${br(p.vencimento)}; recebimento da OS previsto ${br(prev.data)} + ${prev.margem} dias de margem = ${br(prev.limite)}.`;
}

// ============================================================================
// HISTÓRICO
// ============================================================================
export async function registrarHistoricoSublocacao(db: Db, sublocacaoId: number, acao: string, detalhe: string, usuario: string) {
  const { error } = await db.from('locacao_sublocacao_historico').insert({ sublocacao_id: sublocacaoId, acao, detalhe, usuario });
  if (error && !faltaSqlSublocacao(error)) console.error(`[sublocação ${sublocacaoId}] histórico:`, error.message);
}
