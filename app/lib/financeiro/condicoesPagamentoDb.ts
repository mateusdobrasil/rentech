// app/lib/financeiro/condicoesPagamentoDb.ts
// Leitura das condições de pagamento no banco (servidor). Antes do SQL
// financeiro_condicoes_pagamento.sql a tabela não existe: devolve lista vazia.
import type { supabaseAdmin } from '../supabase';
import { normalizarParcelas, type CondicaoPagamento } from './condicoesPagamento';

type Db = ReturnType<typeof supabaseAdmin>;

export async function carregarCondicoes(db: Db, opts: { soAtivas?: boolean } = {}): Promise<CondicaoPagamento[]> {
  let q = db.from('financeiro_condicoes_pagamento').select('id, nome, empresa_id, parcelas, observacoes, ativo, ordem').order('ordem').order('nome');
  if (opts.soAtivas) q = q.eq('ativo', true);
  const { data, error } = await q;
  if (error) return [];
  return ((data || []) as any[]).map(c => ({ ...c, parcelas: normalizarParcelas(c.parcelas) }));
}

export async function condicaoPorId(db: Db, id: number | null | undefined): Promise<CondicaoPagamento | null> {
  if (!id) return null;
  const { data, error } = await db.from('financeiro_condicoes_pagamento').select('id, nome, empresa_id, parcelas, observacoes, ativo, ordem').eq('id', id).maybeSingle();
  if (error || !data) return null;
  return { ...(data as any), parcelas: normalizarParcelas((data as any).parcelas) };
}
