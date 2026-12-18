import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabase';
import { conferirBoletosEmitidos } from '../../../lib/financeiro/bolecodeConferencia';

// Conferência ativa dos boletos (BoleCode) no Itaú.
//
// O aviso do Itaú (webhook de boletos) não chega quando o BoleCode é pago pelo
// QR do PIX (visto em 18/12/2026). Este cron consulta no Itaú cada título com
// boleto emitido e dá a baixa dos que foram pagos — boleto ou PIX — e também
// pega aviso perdido. Regras em app/lib/financeiro/bolecodeConferencia.ts.
//
// Agenda (vercel.json): de hora em hora, das 8h20 às 20h20 em Brasília
// (11h20–23h20 UTC). Só consulta (GET) no Itaú; a baixa é no nosso banco.
export const maxDuration = 300;

const ORCAMENTO_MS = 240_000;

export async function GET(request: Request) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Acesso Não Autorizado' }, { status: 401 });
  }
  try {
    const r = await conferirBoletosEmitidos(supabaseAdmin(), ORCAMENTO_MS);
    return NextResponse.json({ success: true, ...r });
  } catch (e) {
    return NextResponse.json({ success: false, erro: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
