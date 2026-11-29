// lib/baixa13Lote.ts
// Baixa do 13º pago pelo lote PIX (API do Itaú) — Via Empresa e Via
// Contabilidade. Pedido do usuário, 2026-11-29: o 13º vai todo pela API, com
// autorização no Itaú Empresas; a parcela só fica "paga" quando o Itaú
// confirma "Efetuado".
//
// Duas marcas por parcela (SQL decimo_terceiro_baixa_banco.sql):
//   - enviado (no banco): a API aceitou o pedido. Já tira a parcela de
//     outro lote (trava contra pagar em dobro).
//   - pago: o Itaú confirmou "Efetuado".
// "Reabrir para reenvio" (pagamento recusado/expirado no Itaú) limpa as duas.
//
// Item do lote → registro:
//   DECIMO_TERCEIRO_P1/P2 → folha_decimo_terceiro.id (item.decimoTerceiroId)
//   DECIMO_TERCEIRO (contabilidade) → folha_documentos_contabeis
//     (tipo DECIMO_TERCEIRO, funcionario_nome, mes_referencia = item.documentoContabilRef "AAAA-Pn").
//     Lote montado antes desta mudança não tem a referência: não faz nada.
import { supabaseAdmin } from './supabase';

type Db = ReturnType<typeof supabaseAdmin>;

export const FONTES_13 = ['DECIMO_TERCEIRO_P1', 'DECIMO_TERCEIRO_P2', 'DECIMO_TERCEIRO'];

const parcelaDaFonte = (fonte: string) => (fonte === 'DECIMO_TERCEIRO_P1' ? 1 : fonte === 'DECIMO_TERCEIRO_P2' ? 2 : null);

function docContab(db: Db, item: any) {
  return {
    filtro: (q: any) => q.eq('tipo', 'DECIMO_TERCEIRO').eq('funcionario_nome', item.funcionario_nome).eq('mes_referencia', item.documentoContabilRef),
    tabela: () => db.from('folha_documentos_contabeis'),
  };
}

// A API aceitou o PIX: trava a parcela (sai dos próximos lotes).
export async function travarItem13NoBanco(db: Db, item: any, loteId: number): Promise<void> {
  const agora = new Date().toISOString();
  const p = parcelaDaFonte(item.fonte);
  if (p && item.decimoTerceiroId) {
    await db.from('folha_decimo_terceiro')
      .update({ [`parcela${p}_enviado_em`]: agora, [`parcela${p}_enviado_lote_id`]: loteId })
      .eq('id', item.decimoTerceiroId);
  } else if (item.fonte === 'DECIMO_TERCEIRO' && item.documentoContabilRef) {
    const d = docContab(db, item);
    await d.filtro(d.tabela().update({ enviado_em: agora, enviado_lote_id: loteId }));
  }
}

// O Itaú confirmou "Efetuado": a parcela fica paga (não sobrescreve uma baixa anterior).
export async function confirmarItem13Pago(db: Db, item: any, loteId: number, quando?: string): Promise<boolean> {
  const em = quando || new Date().toISOString();
  const p = parcelaDaFonte(item.fonte);
  if (p && item.decimoTerceiroId) {
    const { data } = await db.from('folha_decimo_terceiro')
      .update({ [`parcela${p}_pago_em`]: em, [`parcela${p}_pago_lote_id`]: loteId })
      .eq('id', item.decimoTerceiroId).is(`parcela${p}_pago_em`, null).select('id');
    return (data || []).length > 0;
  }
  if (item.fonte === 'DECIMO_TERCEIRO' && item.documentoContabilRef) {
    const d = docContab(db, item);
    const { data } = await d.filtro(d.tabela().update({ pago_em: em, pago_lote_id: loteId })).is('pago_em', null).select('funcionario_nome');
    return (data || []).length > 0;
  }
  return false;
}

// Pagamento falhou de vez no Itaú e o item foi reaberto: a parcela volta a ficar a pagar.
export async function liberarItem13(db: Db, item: any): Promise<void> {
  const p = parcelaDaFonte(item.fonte);
  if (p && item.decimoTerceiroId) {
    await db.from('folha_decimo_terceiro').update({
      [`parcela${p}_enviado_em`]: null, [`parcela${p}_enviado_lote_id`]: null,
      [`parcela${p}_pago_em`]: null, [`parcela${p}_pago_lote_id`]: null,
    }).eq('id', item.decimoTerceiroId);
  } else if (item.fonte === 'DECIMO_TERCEIRO' && item.documentoContabilRef) {
    const d = docContab(db, item);
    await d.filtro(d.tabela().update({ enviado_em: null, enviado_lote_id: null, pago_em: null, pago_lote_id: null }));
  }
}
