// lib/baixaFeriasLote.ts
// Baixa das férias (Via Empresa) pagas pelo lote PIX (API do Itaú) — mesmo
// modelo do 13º (app/lib/baixa13Lote.ts). Pedido do usuário, 2026-12-16: o
// período só fica "pago" quando o Itaú confirma "Efetuado".
//
// Duas marcas em folha_ferias (SQL ferias_baixa_banco.sql):
//   - pag_enviado_em / pag_enviado_lote_id (no banco): a API aceitou o pedido.
//     Já tira o período de outro lote (trava contra pagar em dobro).
//   - pago_em / pago_lote_id: o Itaú confirmou "Efetuado".
// "Reabrir para reenvio" (pagamento recusado/expirado no Itaú) limpa as duas.
//
// Item do lote → registro: FERIAS_EMPRESA → folha_ferias.id (item.feriasId).
import { supabaseAdmin } from './supabase';

type Db = ReturnType<typeof supabaseAdmin>;

const ehFeriasEmpresa = (item: any) => item?.fonte === 'FERIAS_EMPRESA' && !!item.feriasId;

// A API aceitou o PIX: trava o período (sai dos próximos lotes). Sem o SQL
// ferias_baixa_banco.sql (colunas pag_enviado_*), cai no comportamento antigo
// (pago_em no envio) para não perder a trava.
export async function travarFeriasNoBanco(db: Db, item: any, loteId: number): Promise<void> {
  if (!ehFeriasEmpresa(item)) return;
  const agora = new Date().toISOString();
  const { error } = await db.from('folha_ferias')
    .update({ pag_enviado_em: agora, pag_enviado_lote_id: loteId })
    .eq('id', item.feriasId);
  if (error) {
    await db.from('folha_ferias').update({ pago_em: agora, pago_lote_id: loteId }).eq('id', item.feriasId);
  }
}

// O Itaú confirmou "Efetuado": o período fica pago (não sobrescreve uma baixa anterior).
export async function confirmarFeriasPaga(db: Db, item: any, loteId: number, quando?: string): Promise<boolean> {
  if (!ehFeriasEmpresa(item)) return false;
  const { data } = await db.from('folha_ferias')
    .update({ pago_em: quando || new Date().toISOString(), pago_lote_id: loteId })
    .eq('id', item.feriasId).is('pago_em', null).select('id');
  return (data || []).length > 0;
}

// Pagamento falhou de vez no Itaú e o item foi reaberto: o período volta a ficar a pagar.
export async function liberarFerias(db: Db, item: any): Promise<void> {
  if (!ehFeriasEmpresa(item)) return;
  const { error } = await db.from('folha_ferias')
    .update({ pag_enviado_em: null, pag_enviado_lote_id: null, pago_em: null, pago_lote_id: null })
    .eq('id', item.feriasId);
  if (error) {
    await db.from('folha_ferias').update({ pago_em: null, pago_lote_id: null }).eq('id', item.feriasId);
  }
}
