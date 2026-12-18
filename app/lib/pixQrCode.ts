// app/lib/pixQrCode.ts
// Leitura do PIX "copia e cola" (BR Code / EMV do Banco Central) — usada para
// pagar pela API do SISPAG um boleto híbrido (BoleCode) ou qualquer cobrança
// com QR Code (OP com Forma = PIX e Tipo de Chave = "QR Code / copia e cola").
//
// Sem dependências: roda no navegador (prévia na Nova OP) e no servidor
// (revalidação no criarOP e no envio do lote). A leitura do VALOR de um QR
// dinâmico (que mora no endereço do PSP) fica em pixQrCodeServidor.ts.
//
// Formato: TLV — 2 dígitos de id + 2 de tamanho + valor. Campos usados:
//   00 versão "01" · 26 conta do recebedor (00 = "BR.GOV.BCB.PIX", 01 = chave
//   [estático], 25 = endereço do payload [dinâmico]) · 54 valor · 59 nome ·
//   60 cidade · 62/05 txid · 63 CRC16-CCITT (sobre todo o texto até "6304").

export const TIPO_CHAVE_QRCODE = 'QRCODE';

export type LeituraQrPix = {
  valido: boolean;
  erro: string | null;
  dinamico: boolean;           // tem endereço (26/25): valor e dados no PSP
  url: string | null;          // endereço do payload (sem "https://")
  chave: string | null;        // chave do QR estático
  valor: number | null;        // campo 54 (ausente = valor livre ou no payload)
  nome: string | null;         // 59 — nome do recebedor
  cidade: string | null;       // 60
  txid: string | null;         // 62/05
};

function tlv(s: string): Map<string, string> | null {
  const m = new Map<string, string>();
  let i = 0;
  while (i < s.length) {
    if (i + 4 > s.length) return null;
    const id = s.slice(i, i + 2), n = Number(s.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !Number.isInteger(n) || i + 4 + n > s.length) return null;
    m.set(id, s.slice(i + 4, i + 4 + n));
    i += 4 + n;
  }
  return m;
}

function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Tira espaços/quebras que vêm ao copiar de PDF ou e-mail. */
export const limparEmv = (s: string | null | undefined) => String(s ?? '').replace(/[\r\n\t]/g, '').trim();

export function lerQrPix(texto: string | null | undefined): LeituraQrPix {
  const emv = limparEmv(texto);
  const base: LeituraQrPix = { valido: false, erro: null, dinamico: false, url: null, chave: null, valor: null, nome: null, cidade: null, txid: null };
  const falha = (erro: string): LeituraQrPix => ({ ...base, erro });
  if (!emv) return falha('Cole o PIX copia e cola.');
  if (!emv.startsWith('000201')) return falha('Isto não parece um PIX copia e cola (ele começa com "000201"). Confira se não colou a linha digitável do boleto.');
  const campos = tlv(emv);
  if (!campos) return falha('PIX copia e cola incompleto ou alterado — copie de novo, inteiro.');
  const crc = campos.get('63');
  if (!crc || !emv.endsWith('6304' + crc) || crc16(emv.slice(0, -4)).toUpperCase() !== crc.toUpperCase()) {
    return falha('PIX copia e cola com dígito de conferência (CRC) errado — copie de novo, inteiro.');
  }
  const conta = tlv(campos.get('26') || '');
  if (!conta || (conta.get('00') || '').toUpperCase() !== 'BR.GOV.BCB.PIX') return falha('O código não é de PIX (falta "BR.GOV.BCB.PIX").');
  const url = conta.get('25') || null;
  const chave = conta.get('01') || null;
  if (!url && !chave) return falha('O PIX copia e cola não tem chave nem endereço do recebedor.');
  const v = campos.get('54');
  const valor = v != null && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null;
  const adicionais = tlv(campos.get('62') || '');
  const txid = adicionais?.get('05') || null;
  return {
    valido: true, erro: null, dinamico: !!url, url, chave, valor,
    nome: campos.get('59') || null, cidade: campos.get('60') || null,
    txid: txid && txid !== '***' ? txid : null,
  };
}
