// app/api/webhooks/itau-cobranca/route.ts
// Aviso de pagamento de boleto / BoleCode do Itaú (webhook_url do cadastro em
// /boletos/v3/notificacoes_boletos). O Itaú pega antes um token em
// ./token e chama aqui com "Authorization: Bearer <token>" e o corpo
// { boletos: [ { numeroNossoNumero, idBoleto, valorPagoTotalCobranca,
// dataCredito, txid, ... } ] }. Cada boleto é ligado ao título a receber e
// baixado (uma vez só) — regras em app/lib/itauCobranca.ts.
import { NextRequest, NextResponse } from 'next/server';
import { processarAvisoCobranca, validarTokenWebhook } from '../../../lib/itauCobranca';

export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') || '';
  const token = /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, '').trim() : '';
  const empresaId = token ? await validarTokenWebhook(token) : null;
  if (empresaId == null) return NextResponse.json({ error: 'invalid_token' }, { status: 401 });

  let corpo: unknown;
  try {
    corpo = JSON.parse(await req.text());
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }

  try {
    const r = await processarAvisoCobranca(empresaId, corpo);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    // 500 faz o Itaú tentar de novo; a baixa é idempotente (não paga em dobro)
    console.error('[webhook itau-cobranca]', e);
    return NextResponse.json({ error: 'falha ao processar' }, { status: 500 });
  }
}

// O Itaú (ou quem for conferir a URL) pode testar se o endereço responde.
export async function GET() {
  return NextResponse.json({ ok: true, servico: 'aviso de pagamento Itaú (cobrança)' });
}
