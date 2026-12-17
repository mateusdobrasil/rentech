// app/lib/financeiro/baixaTituloReceber.ts
// Baixa de um título a receber (financeiro_titulos_receber) — usada pela baixa
// manual da tela (baixarTituloAction) e pelo aviso de pagamento do Itaú
// (webhook de cobrança, app/lib/itauCobranca.ts).
//
// Financeiro completo (2026-11-20): com a fonte da empresa = SISTEMA (depois
// da virada da chave), o recebimento entra no caixa — na conta informada, na
// conta do banco preferido (ex.: 341 para o que o Itaú avisou) ou na 1ª conta
// bancária ativa da empresa. Com fonte P2S fica só registrado no título.
//
// Segura contra baixa em dobro: o título só passa de ABERTO para PAGO uma vez
// (update condicional) — dois avisos simultâneos do banco não lançam duas
// entradas no caixa.
import type { supabaseAdmin } from '../supabase';
import { fontesDasEmpresas } from './caixa';
import { aoMudarPagamentoDaOcorrencia } from '../locacao/ocorrencias';

type Db = ReturnType<typeof supabaseAdmin>;
const arred = (v: number) => Math.round(v * 100) / 100;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

export type DadosBaixaTitulo = {
  data_pagamento: string;          // yyyy-mm-dd
  valor_pago: number;
  forma_pagamento: string;
  juros_multa?: number;
  desconto?: number;
  observacoes?: string | null;
  conta_id?: number | null;
  bancoPreferido?: string | null;  // código COMPE da conta a usar quando conta_id não vem (ex.: '341')
};

export type ResultadoBaixaTitulo =
  | { ok: true; contaId: number | null; movimentoId: number | null }
  | { ok: false; erro: string; jaBaixado?: boolean };

// Campos do título (financeiro_titulos_receber) que a baixa usa.
export type TituloParaBaixa = {
  id: number; empresa_id: number; descricao: string; parceiro_id: number | null;
  observacoes: string | null; avaria_id: number | null;
};

export async function registrarBaixaTituloReceber(db: Db, t: TituloParaBaixa, d: DadosBaixaTitulo, usuario: string): Promise<ResultadoBaixaTitulo> {
  // 1) Decide a conta ANTES de mexer em qualquer coisa — sem conta, nada muda.
  const usaCaixa = (await fontesDasEmpresas(db, [t.empresa_id])).get(t.empresa_id) === 'SISTEMA';
  let contaId: number | null = d.conta_id ?? null;
  if (usaCaixa && !contaId) {
    const { data: cs } = await db.from('financeiro_contas').select('id, banco_codigo')
      .eq('empresa_id', t.empresa_id).eq('ativa', true).eq('tipo', 'BANCO').order('ordem');
    const contas = (cs || []) as { id: number; banco_codigo: string | null }[];
    const doBanco = d.bancoPreferido ? contas.find(c => String(c.banco_codigo || '').replace(/\D/g, '') === d.bancoPreferido) : undefined;
    contaId = (doBanco || contas[0])?.id ?? null;
    if (!contaId) return { ok: false, erro: 'Cadastre uma conta em Caixa e Bancos para receber.' };
  }

  // 2) Reserva o título: só um processo consegue passar de ABERTO para PAGO.
  const { data: reservado, error: eRes } = await db.from('financeiro_titulos_receber').update({
    status: 'PAGO', data_pagamento: d.data_pagamento, valor_pago: arred(n(d.valor_pago)), forma_pagamento: d.forma_pagamento || null,
    juros_multa: arred(n(d.juros_multa)), desconto: arred(n(d.desconto)), observacoes: d.observacoes?.trim() || t.observacoes,
    baixado_por: usuario, atualizado_em: new Date().toISOString(), conta_id: usaCaixa ? contaId : (d.conta_id ?? null), movimento_id: null,
  }).eq('id', t.id).eq('status', 'ABERTO').select('id');
  if (eRes) return { ok: false, erro: eRes.message };
  if (!reservado || reservado.length === 0) return { ok: false, erro: 'Título não está em aberto.', jaBaixado: true };

  // 3) Entrada no caixa (só com a empresa já operando pelo sistema).
  let movimentoId: number | null = null;
  if (usaCaixa) {
    const { data: m, error: eM } = await db.from('financeiro_movimentos').insert({
      empresa_id: t.empresa_id, conta_id: contaId, data: d.data_pagamento, tipo: 'ENTRADA', valor: arred(n(d.valor_pago)), descricao: t.descricao,
      parceiro_id: t.parceiro_id, origem: 'TITULO_RECEBER', ref_id: String(t.id), criado_por: usuario,
    }).select('id').single();
    if (eM) {
      // desfaz a reserva para o título não ficar PAGO sem entrada no caixa
      await db.from('financeiro_titulos_receber').update({
        status: 'ABERTO', data_pagamento: null, valor_pago: null, forma_pagamento: null, juros_multa: 0, desconto: 0,
        baixado_por: null, conta_id: null, movimento_id: null, atualizado_em: new Date().toISOString(),
      }).eq('id', t.id);
      return { ok: false, erro: eM.message };
    }
    movimentoId = (m as { id: number }).id;
    await db.from('financeiro_titulos_receber').update({ movimento_id: movimentoId }).eq('id', t.id);
  }

  // ocorrência (avaria/extravio): resolvida só com todas as parcelas pagas
  if (t.avaria_id) await aoMudarPagamentoDaOcorrencia(db, t.avaria_id, usuario).catch(e => console.error('Ocorrência após a baixa:', e.message));
  return { ok: true, contaId: usaCaixa ? contaId : (d.conta_id ?? null), movimentoId };
}
