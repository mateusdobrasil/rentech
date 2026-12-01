// app/api/webhooks/itau-cobranca/token/route.ts
// Endpoint OAuth2 que o Itaú chama ANTES de cada aviso de pagamento
// (webhook_oauth_url do cadastro em /boletos/v3/notificacoes_boletos).
// Padrão pedido pelo Itaú: client_id e client_secret no header
// Authorization: Basic base64(id:secret) e grant_type=client_credentials no
// corpo ("client_secret_basic"). Também aceita id/secret no corpo, por
// segurança. As credenciais são as geradas pelo sistema e guardadas no cofre
// da empresa — ver app/lib/itauCobranca.ts.
import { NextRequest, NextResponse } from 'next/server';
import { emitirTokenWebhook } from '../../../../lib/itauCobranca';

const SEM_CACHE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

async function lerCorpo(req: NextRequest): Promise<Record<string, string>> {
  const bruto = await req.text().catch(() => '');
  if (!bruto) return {};
  if ((req.headers.get('content-type') || '').includes('application/json')) {
    try { return JSON.parse(bruto) as Record<string, string>; } catch { return {}; }
  }
  return Object.fromEntries(new URLSearchParams(bruto));
}

export async function POST(req: NextRequest) {
  const corpo = await lerCorpo(req);
  if (corpo.grant_type && corpo.grant_type !== 'client_credentials') {
    return NextResponse.json({ error: 'unsupported_grant_type' }, { status: 400, headers: SEM_CACHE });
  }

  let clientId = '', clientSecret = '';
  const auth = req.headers.get('authorization') || '';
  if (/^basic\s+/i.test(auth)) {
    const decodificado = Buffer.from(auth.replace(/^basic\s+/i, ''), 'base64').toString('utf8');
    const i = decodificado.indexOf(':');
    if (i > 0) { clientId = decodeURIComponent(decodificado.slice(0, i)); clientSecret = decodeURIComponent(decodificado.slice(i + 1)); }
  }
  if (!clientId) { clientId = String(corpo.client_id || ''); clientSecret = String(corpo.client_secret || ''); }

  const emitido = clientId && clientSecret ? await emitirTokenWebhook(clientId, clientSecret) : null;
  if (!emitido) {
    return NextResponse.json({ error: 'invalid_client' }, { status: 401, headers: { ...SEM_CACHE, 'WWW-Authenticate': 'Basic realm="itau-cobranca"' } });
  }
  return NextResponse.json({ access_token: emitido.token, token_type: 'Bearer', expires_in: emitido.expiraEm }, { headers: SEM_CACHE });
}
