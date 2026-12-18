// app/lib/financeiro/itauPixWebhook.ts
// Webhook de PIX do Itaú (API PIX Recebimentos, padrão do Banco Central).
//
// Por quê: o BoleCode pago pelo QR do PIX não gera o aviso de boletos
// (visto em 18/12/2026). O aviso de PIX chega na hora; a conferência de hora em
// hora (bolecodeConferencia.ts) continua como garantia.
//
// Cadastro: PUT /pix_recebimentos/v2/webhook/{chave} { webhookUrl }. O Itaú
// chama POST {webhookUrl}/pix com { pix: [ { endToEndId, txid, valor, horario,
// chave, ... } ] } — por isso existem as duas rotas (/itau-pix e /itau-pix/pix).
//
// Segurança: o padrão do BC autentica o banco por mTLS, que a Vercel não
// confere. Então NADA do corpo é aceito como verdade: o aviso só diz "confira
// este txid". O título é achado pelo txid gravado na emissão e a baixa sai da
// consulta ao próprio Itaú (boletoscash; se ainda não refletiu, a cobrança PIX
// /cob/{txid}). PIX recebido sem título nosso (QR estático, transferência) é
// ignorado e não fica gravado.
import { supabaseAdmin } from '../supabase';
import { chamarApiItauUrl, type AmbienteItau } from '../itauSispag';
import { baixarTituloPagoNoItau } from '../itauCobranca';
import { conferirPagamentoTitulo } from './bolecodeConferencia';

type Db = ReturnType<typeof supabaseAdmin>;

export const USUARIO_WEBHOOK_PIX = 'ITAÚ (AVISO DE PIX)';
export const URL_WEBHOOK_PIX_ITAU = 'https://secure.api.itau/pix_recebimentos/v2/webhook';
export const urlAvisoPix = () => `${(process.env.NEXT_PUBLIC_SITE_URL || 'https://rentech.tech').replace(/\/+$/, '')}/api/webhooks/itau-pix`;

const TXID_VALIDO = /^[a-zA-Z0-9]{26,35}$/;

/** Cobrança PIX no Itaú: status e soma do que foi pago. */
async function cobNoItau(ambiente: AmbienteItau, txid: string) {
  const r = await chamarApiItauUrl(ambiente, `https://secure.api.itau/pix_recebimentos/v2/cob/${encodeURIComponent(txid)}`);
  if (!r.ok) return null;
  const pix: any[] = Array.isArray(r.data?.pix) ? r.data.pix : [];
  const valor = Math.round(pix.reduce((s, p) => s + (Number(p.valor) || 0), 0) * 100) / 100;
  const ultimo = pix.map(p => String(p.horario || '')).filter(Boolean).sort().pop() || '';
  return { status: String(r.data?.status || ''), valor, data: /^\d{4}-\d{2}-\d{2}/.test(ultimo) ? ultimo.slice(0, 10) : null };
}

export async function processarAvisoPix(corpo: unknown): Promise<{ recebidos: number; nossos: number; baixados: number }> {
  const db = supabaseAdmin();
  const lista: any[] = Array.isArray((corpo as any)?.pix) ? (corpo as any).pix : [];
  const txids = [...new Set(lista.map(p => String(p?.txid || '').trim()).filter(t => TXID_VALIDO.test(t)))].slice(0, 50);
  let nossos = 0, baixados = 0;

  for (const txid of txids) {
    const { data: ts } = await db.from('financeiro_titulos_receber')
      .select('id, empresa_id, parceiro_id, descricao, valor, status, observacoes, avaria_id, boleto_status, boleto_ambiente, boleto_nosso_numero')
      .eq('boleto_txid', txid).limit(2);
    if (!ts || ts.length !== 1) continue;           // não é de título nosso (ou ambíguo): ignora
    const t: any = ts[0];
    nossos++;
    if (t.boleto_status !== 'EMITIDO') continue;    // já resolvido (pago, baixado)

    const r = await conferirPagamentoTitulo(db, t.id, USUARIO_WEBHOOK_PIX, 'PIX');
    if (!('erro' in r) && r.situacao === 'BAIXADO') { baixados++; continue; }

    // A consulta de boletos ainda não refletiu o PIX: confirma pela cobrança PIX.
    if (!('erro' in r) && r.situacao === 'EM_ABERTO' && t.status === 'ABERTO' && t.boleto_ambiente) {
      const cob = await cobNoItau(t.boleto_ambiente, txid);
      if (cob && cob.status === 'CONCLUIDA' && cob.valor > 0) {
        const b = await baixarTituloPagoNoItau(db, t, {
          valorPago: cob.valor, dataPagamento: cob.data || new Date().toISOString().slice(0, 10), pix: true, nossoNumero: t.boleto_nosso_numero,
        }, USUARIO_WEBHOOK_PIX, 'pelo aviso de PIX do Itaú');
        await db.from('financeiro_itau_notificacoes').insert({
          empresa_id: t.empresa_id, origem: 'PIX', nosso_numero: t.boleto_nosso_numero, txid,
          valor_pago: cob.valor, data_pagamento: cob.data, titulo_id: t.id, resultado: b.resultado, mensagem: b.mensagem || null,
          payload: { fonte: 'cob', status: cob.status },
        });
        if (b.resultado === 'BAIXADO') baixados++;
      }
    }
  }
  return { recebidos: lista.length, nossos, baixados };
}

/** Webhook de PIX cadastrado para a chave (null = nenhum). */
export async function consultarWebhookPix(ambiente: AmbienteItau, chave: string) {
  const r = await chamarApiItauUrl(ambiente, `${URL_WEBHOOK_PIX_ITAU}/${encodeURIComponent(chave)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Itaú HTTP ${r.status}: ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data as { webhookUrl: string; chave: string; criacao: string };
}

/** Cadastra (ou troca) o webhook de PIX da chave. */
export async function cadastrarWebhookPix(ambiente: AmbienteItau, chave: string, webhookUrl = urlAvisoPix()) {
  const r = await chamarApiItauUrl(ambiente, `${URL_WEBHOOK_PIX_ITAU}/${encodeURIComponent(chave)}`, {
    method: 'PUT', body: JSON.stringify({ webhookUrl }),
  });
  return { ok: r.ok, status: r.status, data: r.data };
}
