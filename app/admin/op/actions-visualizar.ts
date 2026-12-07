'use server';

// app/admin/op/actions-visualizar.ts
// "Ver OP completa" (Minhas OPs, 2026-12-07): além dos dados da OP, que a
// tela já tem, traz o histórico (logs_auditoria pelo id da OP: criou, editou,
// enviou ao P2S, baixou, reprovou, assinatura…) e o lote de pagamento em que
// ela entrou, com o resultado no banco. Mesma régua de acesso do buscarOP:
// quem não tem Financeiro nem alta gestão só vê as próprias OPs.
import { supabaseAdmin } from '../../lib/supabase';
import { buscarOP } from './actions';

type Resultado = { ok: boolean; erro?: string; info?: any };

export async function detalhesCompletosOPAction(opId: string, accessToken: string): Promise<Resultado> {
  // buscarOP valida a rota, o 2FA e se a pessoa pode ver esta OP
  const r = await buscarOP(opId, accessToken);
  if (!r.success || !r.data) return { ok: false, erro: r.message || 'OP não encontrada.' };
  const op = r.data as any;

  try {
    const db = supabaseAdmin();
    const [logsRes, loteRes, empresaRes] = await Promise.all([
      db.from('logs_auditoria').select('data_hora, usuario_nome, acao').eq('equipamento_id', op.id).order('data_hora', { ascending: true }).limit(200),
      op.pago_lote_id
        ? db.from('financeiro_lotes_pagamento').select('id, nome_lote, status, data_pagamento, criado_por, criado_em, itens').eq('id', op.pago_lote_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      op.empresa_id ? db.from('empresas').select('nome').eq('id', op.empresa_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);

    let lote: any = null;
    if (loteRes.data) {
      const l = loteRes.data as any;
      const item = ((l.itens || []) as any[]).find(i => i?.opId === op.id) || null;
      lote = {
        id: l.id, nome: l.nome_lote || null, status: l.status || null, dataPagamento: l.data_pagamento || null,
        criadoPor: l.criado_por || null, criadoEm: l.criado_em || null,
        // resultado desta OP dentro do lote
        metodo: item?.metodo || null, apiStatus: item?.api_status || null, valor: item?.valor ?? null,
      };
    }

    return {
      ok: true,
      info: {
        historico: ((logsRes.data || []) as any[]).map(l => ({ dataHora: l.data_hora, usuario: l.usuario_nome, acao: l.acao })),
        lote,
        empresaNome: (empresaRes.data as any)?.nome || null,
      },
    };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
