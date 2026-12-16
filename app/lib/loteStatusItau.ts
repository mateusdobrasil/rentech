// lib/loteStatusItau.ts
// Grava no próprio item do lote (financeiro_lotes_pagamento.itens) o status
// REAL do pagamento no Itaú. O api_status salvo no envio só diz que a API
// aceitou o pedido ("Sucesso"); o "Efetuado" de verdade só aparece consultando
// o SISPAG de novo. Sem gravar, quem lê o lote depois (ex.: Resumo de
// Recebimentos do holerite, pra saber se o benefício foi pago) não tinha como
// distinguir "aceito" de "pago".
import { supabaseAdmin } from './supabase';
import { semAcento, STATUS_ITAU_EFETUADO } from './itauSispag';
import { FONTES_13, confirmarItem13Pago } from './baixa13Lote';
import { confirmarFeriasPaga } from './baixaFeriasLote';

// Motivo que o Itaú dá na consulta (GET /pagamentos_sispag/{id}) para um
// pagamento que falhou depois de aceito — ex.: "Não Efetuado" do lote #117
// (2026-12-05). O envio responde "Sucesso" sem motivo, então só a consulta o
// traz; antes era descartado e a coluna Motivo/Erro ficava em branco.
export function motivoRejeicaoItau(dadosPagamento: any): any[] | null {
  const m = dadosPagamento?.motivo_rejeicao;
  return Array.isArray(m) && m.length > 0 ? m : null;
}

// Grava status + motivo num item já carregado (sem salvar).
export function aplicarStatusItauNoItem(item: any, statusItauBruto: string, motivo: any[] | null, agora = new Date().toISOString()) {
  item.itau_status_atual = statusItauBruto || null;
  item.itau_consultado_em = agora;
  item.itau_motivo = motivo;
  if (semAcento(statusItauBruto) === STATUS_ITAU_EFETUADO && !item.itau_efetuado_em) item.itau_efetuado_em = agora;
}

export async function gravarStatusItauItemLote(
  db: ReturnType<typeof supabaseAdmin>,
  loteId: number,
  codPagamento: string,
  statusItauBruto: string,
  motivo: any[] | null = null
): Promise<void> {
  const { data: lote } = await db.from('financeiro_lotes_pagamento').select('itens').eq('id', loteId).maybeSingle();
  const itens: any[] = Array.isArray(lote?.itens) ? lote!.itens : [];
  const item = itens.find(i => i.api_cod_pagamento === codPagamento);
  if (!item) return;
  aplicarStatusItauNoItem(item, statusItauBruto, motivo);
  await db.from('financeiro_lotes_pagamento').update({ itens }).eq('id', loteId);
  // 13º (Via Empresa ou Contabilidade): "Efetuado" é a baixa da parcela.
  if (item.itau_efetuado_em && FONTES_13.includes(item.fonte)) {
    await confirmarItem13Pago(db, item, loteId, item.itau_efetuado_em);
  }
  // Férias (Via Empresa): idem.
  if (item.itau_efetuado_em && item.fonte === 'FERIAS_EMPRESA') {
    await confirmarFeriasPaga(db, item, loteId, item.itau_efetuado_em);
  }
}
