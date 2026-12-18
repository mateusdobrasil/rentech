// app/api/webhooks/itau-pix/route.ts
// Aviso de PIX recebido do Itaú (webhook da API PIX Recebimentos, cadastrado
// para a chave PIX da empresa). O padrão do Banco Central chama {webhookUrl}/pix
// — ./pix/route.ts reaproveita este handler.
// O corpo NÃO é tomado como verdade: cada txid só dispara a conferência do
// título no próprio Itaú. Regras em app/lib/financeiro/itauPixWebhook.ts.
import { NextRequest, NextResponse } from 'next/server';
import { processarAvisoPix } from '../../../lib/financeiro/itauPixWebhook';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let corpo: unknown;
  try {
    corpo = JSON.parse(await req.text());
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }
  try {
    const r = await processarAvisoPix(corpo);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    // 500 faz o Itaú tentar de novo; a baixa é idempotente (não paga em dobro)
    console.error('[webhook itau-pix]', e);
    return NextResponse.json({ error: 'falha ao processar' }, { status: 500 });
  }
}

// O Itaú (ou quem for conferir a URL) pode testar se o endereço responde.
export async function GET() {
  return NextResponse.json({ ok: true, servico: 'aviso de PIX Itaú' });
}
