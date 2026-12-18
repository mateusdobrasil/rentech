// app/lib/pixQrCodeServidor.ts
// Valor de um PIX copia e cola, inclusive do QR DINÂMICO (o do BoleCode e da
// maioria das cobranças), cujo valor não vem no código e sim no endereço do
// banco do recebedor (campo 26/25): um JWS público, igual ao que o app do
// banco do pagador lê ao escanear. Só servidor (faz a busca na internet).
//
// Por quê: o Itaú recusa o PIX por QR quando o valor enviado é diferente do
// valor do QR (motivo 908 "Valor do pagamento divergente do valor do qrcode").
// A Nova OP confere isso ao salvar.
import { lerQrPix, type LeituraQrPix } from './pixQrCode';

export type ConferenciaQrPix = LeituraQrPix & {
  valorCobrado: number | null;  // valor a pagar (estático: campo 54; dinâmico: payload)
  situacao: string | null;      // status da cobrança no payload (ATIVA, CONCLUIDA...)
  devedor: string | null;
  vencimento: string | null;    // cobrança com vencimento (cobv)
  consultaFalhou: string | null; // não deu para ler o payload (rede/endereço)
};

// Endereço do payload: só domínio público (nada de IP, localhost ou porta),
// porque vem de texto colado pelo usuário.
function urlSegura(semEsquema: string): URL | null {
  try {
    const u = new URL('https://' + semEsquema.replace(/^https?:\/\//i, ''));
    if (u.port || u.username || u.password) return null;
    const h = u.hostname.toLowerCase();
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) || /^\d+(\.\d+)+$/.test(h) || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return null;
    return u;
  } catch {
    return null;
  }
}

function payloadDoJws(texto: string): any | null {
  const partes = texto.trim().split('.');
  if (partes.length < 2) return null;
  try {
    return JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

const num = (v: unknown) => {
  const x = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) && x > 0 ? Math.round(x * 100) / 100 : null;
};

export async function conferirQrPix(texto: string): Promise<ConferenciaQrPix> {
  const l = lerQrPix(texto);
  const r: ConferenciaQrPix = { ...l, valorCobrado: l.valor, situacao: null, devedor: null, vencimento: null, consultaFalhou: null };
  if (!l.valido || !l.dinamico || !l.url) return r;

  const u = urlSegura(l.url);
  if (!u) return { ...r, consultaFalhou: 'Endereço do PIX dinâmico inválido.' };
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const resp = await fetch(u.toString(), { signal: ctl.signal, redirect: 'error', headers: { Accept: 'application/jose, */*' } });
    clearTimeout(timer);
    const corpo = (await resp.text()).slice(0, 100_000);
    if (!resp.ok) {
      // Padrão do BC: cobrança paga, expirada ou removida responde 4xx com
      // CobPayloadOperacaoInvalida / "Cobrança Pix indisponível para pagamento"
      // (visto em 18/12/2026 no QR do título 48, já pago).
      let erro: any = null;
      try { erro = JSON.parse(corpo); } catch { /* corpo não é JSON */ }
      const razao = Array.isArray(erro?.violacoes) ? erro.violacoes.map((v: any) => v?.razao).filter(Boolean).join('; ') : '';
      if (/CobPayload|indispon/i.test(`${erro?.type || ''} ${razao} ${erro?.detail || ''}`)) {
        return { ...r, situacao: 'INDISPONÍVEL PARA PAGAMENTO', consultaFalhou: null };
      }
      return { ...r, consultaFalhou: `O banco do recebedor respondeu HTTP ${resp.status} ao ler o QR.` };
    }
    const p = payloadDoJws(corpo);
    if (!p) return { ...r, consultaFalhou: 'Não deu para ler os dados do QR dinâmico.' };
    const valor = p.valor || {};
    return {
      ...r,
      valorCobrado: num(valor.final) ?? num(valor.original) ?? l.valor,
      situacao: p.status ? String(p.status) : null,
      devedor: p.devedor?.nome ? String(p.devedor.nome) : (typeof p.devedor === 'string' ? p.devedor : null),
      vencimento: p.calendario?.dataDeVencimento ? String(p.calendario.dataDeVencimento) : null,
      nome: r.nome || (p.recebedor?.nome ? String(p.recebedor.nome) : null),
      txid: r.txid || (p.txid ? String(p.txid) : null),
    };
  } catch (e: any) {
    return { ...r, consultaFalhou: e?.name === 'AbortError' ? 'O banco do recebedor demorou demais para responder.' : `Falha ao ler o QR dinâmico: ${e?.message || e}` };
  }
}

/** Regra da OP: devolve a mensagem que impede salvar, ou null. */
export function problemaQrPixParaOp(c: ConferenciaQrPix, totalOp: number): string | null {
  if (!c.valido) return c.erro;
  if (c.situacao && !/^ATIVA$/i.test(c.situacao)) {
    return `A cobrança deste QR Code está "${c.situacao}" no banco do recebedor — não aceita mais pagamento. Peça um código novo.`;
  }
  if (c.valorCobrado != null && Math.abs(c.valorCobrado - Number(totalOp || 0)) >= 0.005) {
    return `O valor do QR Code é ${c.valorCobrado.toFixed(2).replace('.', ',')} e o total da OP é ${Number(totalOp || 0).toFixed(2).replace('.', ',')}. O Itaú recusa o pagamento se os dois forem diferentes — ajuste os itens da OP.`;
  }
  return null;
}
