// app/lib/financeiro/gerarBoletoPdf.ts
// PDF do BoleCode (boleto Itaú + PIX) — 2026-12-15. O Itaú não devolve PDF na
// emissão: devolve linha digitável, código de barras (44 dígitos) e o PIX
// copia e cola; o boleto é desenhado aqui no leiaute de sempre: Recibo do
// Pagador (com o QR do PIX) + Ficha de Compensação (com o código de barras
// Intercalado 2 de 5).
import { PDFDocument, StandardFonts, rgb, degrees, type PDFPage, type PDFFont } from 'pdf-lib';
import QRCode from 'qrcode';
import { A4, AZUL, CINZA, BRL, dataBR, s, quebrar, larguraReal, formatarDocumento } from '../locacao/pdfBase';
import { formatarLinhaDigitavel } from '../boletoMulta';
import { REGRAS_BOLECODE } from '../bolecodePayload';

const M = 30;
const LARG = A4.w - 2 * M;
const PRETO = rgb(0, 0, 0);
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const limpo = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

// Intercalado 2 de 5: n = estreito, w = largo
const ITF: Record<string, string> = {
  '0': 'nnwwn', '1': 'wnnnw', '2': 'nwnnw', '3': 'wwnnn', '4': 'nnwnw',
  '5': 'wnwnn', '6': 'nwwnn', '7': 'nnnww', '8': 'wnnwn', '9': 'nwnwn',
};

/** Desenha o código de barras do boleto (44 dígitos) — padrão FEBRABAN 103 × 13 mm. */
function desenharCodigoBarras(pg: PDFPage, codigo: string, x: number, y: number, largura = 292, altura = 37) {
  const d = soDigitos(codigo);
  if (d.length !== 44) return;
  const largo = 3;
  // módulos: início (4) + 22 pares × 2 dígitos × (3 estreitos + 2 largos) + fim (largo + 2 estreitos)
  const total = 4 + 22 * 2 * (3 + 2 * largo) + (largo + 2);
  const u = largura / total;
  let cx = x;
  const barra = (w: number) => { pg.drawRectangle({ x: cx, y, width: w * u, height: altura, color: PRETO }); cx += w * u; };
  const espaco = (w: number) => { cx += w * u; };
  barra(1); espaco(1); barra(1); espaco(1); // início
  for (let i = 0; i < 44; i += 2) {
    const b = ITF[d[i]], e = ITF[d[i + 1]];
    for (let k = 0; k < 5; k++) {
      barra(b[k] === 'w' ? largo : 1);
      espaco(e[k] === 'w' ? largo : 1);
    }
  }
  barra(largo); espaco(1); barra(1); // fim
}

export async function gerarBoletoPdf(d: { titulo: any; empresa: any; parceiro: any; idBeneficiario: string }): Promise<Uint8Array> {
  const t = d.titulo;
  const linha = formatarLinhaDigitavel(t.boleto_linha_digitavel);
  const resposta = t.boleto_resposta?.data ?? t.boleto_resposta ?? {};
  const individual = resposta?.dado_boleto?.dados_individuais_boleto?.[0] || {};
  // DAC do nosso número: da resposta; senão do código de barras (campo livre Itaú = carteira 3 + NN 8 + DAC 1 a partir da posição 20)
  const barras = soDigitos(t.boleto_codigo_barras);
  const dac = limpo(individual.dac_titulo) || (barras.length === 44 && barras.slice(19, 22) === REGRAS_BOLECODE.carteira ? barras[30] : '');
  const nossoNumero = `${REGRAS_BOLECODE.carteira}/${String(t.boleto_nosso_numero || '').padStart(8, '0')}${dac ? `-${dac}` : ''}`;
  const idb = soDigitos(d.idBeneficiario); // agência 4 + "00" + conta 5 + DAC
  const agenciaCodigo = idb.length === 12 ? `${idb.slice(0, 4)} / ${idb.slice(6, 11)}-${idb.slice(11)}` : idb;
  const emp = d.empresa || {};
  const beneficiario = `${limpo(emp.razao_social || emp.nome)} - CNPJ ${formatarDocumento(emp.cnpj, null) || ''}`;
  const endBenef = [limpo([emp.logradouro, emp.numero].filter(Boolean).join(', ')), limpo(emp.bairro), [limpo(emp.cidade), limpo(emp.uf)].filter(Boolean).join('/'), emp.cep ? `CEP ${soDigitos(emp.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2')}` : ''].filter(Boolean).join(' - ');
  const p = d.parceiro || {};
  const docPagador = formatarDocumento(p.cnpj_digitos || p.cnpj, p.cpf_digitos || p.cpf) || '';
  const pagador1 = `${limpo(p.nome_completo || p.nome_exibicao)}${docPagador ? ` - ${String(p.natureza).toUpperCase() === 'F' ? 'CPF' : 'CNPJ'} ${docPagador}` : ''}`;
  const pagador2 = [limpo([p.endereco1, p.numero1].filter(Boolean).join(', ')), limpo(p.complemento1), limpo(p.bairro1)].filter(Boolean).join(' - ');
  const pagador3 = [soDigitos(p.cep1).replace(/^(\d{5})(\d{3})$/, '$1-$2'), [limpo(p.cidade1), limpo(p.estado1)].filter(Boolean).join('/')].filter(Boolean).join(' - ');
  const valor = BRL(Number(t.valor));
  const instrucoes = [
    `Após o vencimento, cobrar multa de ${REGRAS_BOLECODE.multaPercentual}% e juros de ${REGRAS_BOLECODE.jurosPercentualMes}% ao mês.`,
    'Não receber valor diferente do calculado.',
    `Ref.: ${limpo(t.descricao)} (título ${t.id}).`,
  ];

  const pdf = await PDFDocument.create();
  pdf.setTitle(`Boleto ${t.boleto_nosso_numero || t.id}`);
  const fr = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pg = pdf.addPage([A4.w, A4.h]);
  const texto = (tx: string, x: number, y: number, tam = 8, f: PDFFont = fr, cor = PRETO) => pg.drawText(s(tx), { x, y, size: tam, font: f, color: cor });
  const direita = (tx: string, xd: number, y: number, tam = 8, f: PDFFont = fr, cor = PRETO) => texto(tx, xd - larguraReal(f, s(tx), tam), y, tam, f, cor);
  const hLinha = (y: number, x1 = M, x2 = M + LARG, esp = 0.6) => pg.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: esp, color: PRETO });
  const vLinha = (x: number, y1: number, y2: number) => pg.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness: 0.6, color: PRETO });
  // campo: rótulo pequeno em cima, valor embaixo
  const campo = (rotulo: string, valorTx: string, x: number, yTopo: number, w: number, alinharDireita = false, negrito = false) => {
    texto(rotulo, x + 3, yTopo - 7, 5.5, fr, CINZA);
    // diminui a letra até caber (razão social longa + CNPJ); só corta abaixo de 6 pt
    const f = negrito ? fb : fr;
    let tam = 8.5;
    while (tam > 6 && larguraReal(f, s(valorTx), tam) > w - 6) tam -= 0.25;
    const v = quebrar(s(valorTx), f, tam, w - 6)[0] || '';
    if (alinharDireita) direita(v, x + w - 3, yTopo - 18, tam, negrito ? fb : fr);
    else texto(v, x + 3, yTopo - 18, tam, negrito ? fb : fr);
  };
  const cabecalhoBanco = (y: number, rotuloDireita: string) => {
    texto('Itaú', M, y - 16, 16, fb, rgb(0.93, 0.44, 0.0));
    vLinha(M + 62, y - 22, y);
    texto('341-7', M + 70, y - 16, 14, fb);
    vLinha(M + 120, y - 22, y);
    direita(rotuloDireita, M + LARG, y - 15, rotuloDireita === linha ? 10.5 : 9, fb);
    hLinha(y - 22, M, M + LARG, 1.4);
    return y - 22;
  };

  if (t.status === 'CANCELADO') pg.drawText('CANCELADO', { x: 110, y: 330, size: 100, font: fb, color: rgb(0.85, 0.1, 0.1), opacity: 0.12, rotate: degrees(35) });
  else if (t.status === 'PAGO') pg.drawText('PAGO', { x: 190, y: 360, size: 120, font: fb, color: rgb(0.1, 0.55, 0.25), opacity: 0.12, rotate: degrees(35) });

  // ===================== RECIBO DO PAGADOR =====================
  let y = A4.h - M;
  y = cabecalhoBanco(y, 'RECIBO DO PAGADOR');
  const colD = 150; // coluna da direita
  const xD = M + LARG - colD;
  const alt = 22;
  const linhaRecibo = (rotE: string, valE: string, rotD: string, valD: string, negritoD = false) => {
    campo(rotE, valE, M, y, LARG - colD);
    vLinha(xD, y - alt, y);
    campo(rotD, valD, xD, y, colD, true, negritoD);
    y -= alt; hLinha(y);
  };
  linhaRecibo('Beneficiário', beneficiario, 'Agência / Código do Beneficiário', agenciaCodigo);
  linhaRecibo('Pagador', pagador1, 'Vencimento', dataBR(t.vencimento), true);
  linhaRecibo('Número do documento', String(t.id), 'Nosso número', nossoNumero);
  linhaRecibo('Descrição', limpo(t.descricao), '(=) Valor do documento', valor, true);
  texto('Linha digitável:', M + 3, y - 12, 7, fr, CINZA);
  texto(linha, M + 62, y - 12, 9, fb);
  y -= 20;

  // QR do PIX
  if (t.boleto_pix_copia_cola) {
    const lado = 112;
    try {
      const png = await QRCode.toBuffer(String(t.boleto_pix_copia_cola), { type: 'png', margin: 1, width: 400, errorCorrectionLevel: 'M' });
      const img = await pdf.embedPng(png);
      pg.drawImage(img, { x: M, y: y - lado, width: lado, height: lado });
    } catch { /* sem QR: fica o copia e cola */ }
    const xt = M + lado + 12;
    texto('Pague com PIX', xt, y - 14, 11, fb, AZUL);
    texto('Aponte a câmera do app do seu banco para o QR Code ou use o PIX copia e cola abaixo.', xt, y - 27, 7.5, fr, CINZA);
    texto('O pagamento por PIX quita este boleto na hora.', xt, y - 37, 7.5, fr, CINZA);
    let yy = y - 52;
    for (const l of quebrar(String(t.boleto_pix_copia_cola), fr, 6.5, LARG - lado - 14).slice(0, 7)) { texto(l, xt, yy, 6.5, fr); yy -= 8.5; }
    y -= lado + 8;
  }
  texto(`Beneficiário: ${endBenef}`, M, y - 6, 6.5, fr, CINZA);
  y -= 20;

  // corte
  for (let x = M; x < M + LARG; x += 8) hLinha(y, x, Math.min(x + 4, M + LARG), 0.5);
  direita('Corte na linha pontilhada', M + LARG, y + 3, 6, fr, CINZA);
  y -= 22;

  // ===================== FICHA DE COMPENSAÇÃO =====================
  y = cabecalhoBanco(y, linha);
  const linhaFicha = (celulas: { rot: string; val: string; w: number; dir?: boolean; neg?: boolean }[], dir: { rot: string; val: string; neg?: boolean }) => {
    let x = M;
    for (const c of celulas) { campo(c.rot, c.val, x, y, c.w, c.dir, c.neg); x += c.w; if (x < xD - 0.5) vLinha(x, y - alt, y); }
    vLinha(xD, y - alt, y);
    campo(dir.rot, dir.val, xD, y, colD, true, dir.neg);
    y -= alt; hLinha(y);
  };
  const wE = LARG - colD;
  linhaFicha([{ rot: 'Local de pagamento', val: 'Pagável em qualquer banco, app ou internet banking até o vencimento. Ou pelo PIX.', w: wE }], { rot: 'Vencimento', val: dataBR(t.vencimento), neg: true });
  linhaFicha([{ rot: 'Beneficiário', val: beneficiario, w: wE }], { rot: 'Agência / Código do Beneficiário', val: agenciaCodigo });
  const c5 = wE / 5;
  linhaFicha([
    { rot: 'Data do documento', val: dataBR(t.boleto_emitido_em ? String(t.boleto_emitido_em).slice(0, 10) : t.data_emissao), w: c5 },
    { rot: 'Nº do documento', val: String(t.id), w: c5 },
    { rot: 'Espécie doc.', val: 'DM', w: c5 },
    { rot: 'Aceite', val: 'N', w: c5 },
    { rot: 'Data processamento', val: dataBR(t.boleto_emitido_em ? String(t.boleto_emitido_em).slice(0, 10) : t.data_emissao), w: c5 },
  ], { rot: 'Nosso número', val: nossoNumero });
  linhaFicha([
    { rot: 'Uso do banco', val: '', w: c5 },
    { rot: 'Carteira', val: REGRAS_BOLECODE.carteira, w: c5 },
    { rot: 'Espécie', val: 'R$', w: c5 },
    { rot: 'Quantidade', val: '', w: c5 },
    { rot: 'Valor', val: '', w: c5 },
  ], { rot: '(=) Valor do documento', val: valor, neg: true });

  // instruções (5 linhas à direita)
  const altInstr = alt * 5;
  vLinha(xD, y - altInstr, y);
  texto('Instruções (de responsabilidade do beneficiário)', M + 3, y - 7, 5.5, fr, CINZA);
  let yi = y - 19;
  for (const ins of instrucoes) for (const l of quebrar(s(ins), fr, 8, wE - 8)) { texto(l, M + 3, yi, 8); yi -= 10.5; }
  ['(-) Desconto / Abatimento', '(-) Outras deduções', '(+) Mora / Multa', '(+) Outros acréscimos', '(=) Valor cobrado'].forEach((r, i) => {
    const yy = y - i * alt;
    texto(r, xD + 3, yy - 7, 5.5, fr, CINZA);
    if (i < 4) hLinha(yy - alt, xD, M + LARG);
  });
  y -= altInstr; hLinha(y);

  // pagador
  texto('Pagador', M + 3, y - 7, 5.5, fr, CINZA);
  texto(pagador1, M + 3, y - 17, 8.5, fb);
  texto(pagador2, M + 3, y - 27, 8);
  texto(pagador3, M + 3, y - 37, 8);
  y -= 44; hLinha(y, M, M + LARG, 1.4);
  direita('Autenticação mecânica - FICHA DE COMPENSAÇÃO', M + LARG, y - 9, 6.5, fr, CINZA);
  y -= 14;

  desenharCodigoBarras(pg, t.boleto_codigo_barras, M, y - 37);
  return pdf.save();
}
