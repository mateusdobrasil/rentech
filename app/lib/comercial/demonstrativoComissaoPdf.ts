// app/lib/comercial/demonstrativoComissaoPdf.ts
// Demonstrativo do BV (comissão de vendas) de um fechamento (2026-12-15):
// vai para assinatura do vendedor na Autentique antes de gerar a OP
// (RH — 3.20 BV). Uma linha por recebimento × ficha, com a regra aplicada e o
// selo de sublocação (comissão sobre cobrado − custo). Só servidor.
import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFImage, type PDFFont } from 'pdf-lib';
import { A4, AZUL, CINZA, CINZA_CLARO, FUNDO, BRANCO, BRL, dataBR, num, s, quebrar, lerLogo, larguraReal } from '../locacao/pdfBase';

export interface LinhaDemonstrativo {
  recebido_em: string; ficha_numero: string; cliente: string;
  valor_recebido: number; pct_efetivo: number; valor_comissao: number;
  regra_motivo?: string | null; valor_sublocacao?: number | null; sublocacoes?: string | null;
}
export interface DadosDemonstrativo {
  logo: 'RENTECH' | 'ALFALIGHT';
  empresa: string; empresaCnpj?: string | null;
  competencia: string;            // AAAA-MM-01
  vendedor: string; cpf?: string | null;
  fechadoPor?: string | null; fechadoEm?: string | null;
  linhas: LinhaDemonstrativo[];
  valorRecebido: number; valorComissao: number;
}

const M = 32;
const LARG = A4.w - 2 * M;
const MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
export const nomeCompetencia = (iso: string) => { const [a, m] = iso.slice(0, 7).split('-').map(Number); return `${MESES[m - 1]}/${a}`; };
const mascararCpf = (cpf?: string | null) => { const d = (cpf || '').replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : ''; };

export async function gerarDemonstrativoComissaoPdf(d: DadosDemonstrativo): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Demonstrativo de BV - ${nomeCompetencia(d.competencia)} - ${d.vendedor}`);
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  const b = lerLogo(d.logo);
  try { logo = b ? await pdf.embedPng(b) : null; } catch { logo = null; }

  let pg!: PDFPage;
  let y = 0;
  let folha = 0;
  const texto = (t: string, x: number, yy: number, tam = 8, fonte: PDFFont = f, cor = AZUL) => pg.drawText(s(t), { x, y: yy, size: tam, font: fonte, color: cor });
  const direita = (t: string, xd: number, yy: number, tam = 8, fonte: PDFFont = f, cor = AZUL) => texto(t, xd - larguraReal(fonte, s(t), tam), yy, tam, fonte, cor);

  // colunas: recebido | ficha | cliente | recebido R$ | % | BV
  const C = { data: M + 4, ficha: M + 58, cliente: M + 120, valor: M + 380, pct: M + 440, bv: A4.w - M - 4 };
  const cabecalhoTabela = () => {
    pg.drawRectangle({ x: M, y: y - 16, width: LARG, height: 16, color: CINZA_CLARO });
    texto('RECEBIDO', C.data, y - 11, 7, fb); texto('FICHA', C.ficha, y - 11, 7, fb); texto('CLIENTE', C.cliente, y - 11, 7, fb);
    direita('VALOR RECEBIDO', C.valor, y - 11, 7, fb); direita('% EFETIVA', C.pct, y - 11, 7, fb); direita('BV', C.bv, y - 11, 7, fb);
    y -= 20;
  };
  const novaFolha = () => {
    folha++;
    pg = pdf.addPage([A4.w, A4.h]);
    y = A4.h - M;
    pg.drawRectangle({ x: M, y: y - 44, width: LARG, height: 44, color: AZUL });
    let xt = M + 12;
    if (logo) {
      const h = 30, w = Math.min(110, h * (logo.width / logo.height)), hh = w / (logo.width / logo.height);
      pg.drawRectangle({ x: M + 8, y: y - 22 - hh / 2 - 3, width: w + 6, height: hh + 6, color: BRANCO });
      pg.drawImage(logo, { x: M + 11, y: y - 22 - hh / 2, width: w, height: hh });
      xt = M + w + 26;
    }
    texto('DEMONSTRATIVO DE BV (COMISSÃO DE VENDAS)', xt, y - 18, 11, fb, BRANCO);
    texto(`${d.empresa}${d.empresaCnpj ? ` · CNPJ ${d.empresaCnpj}` : ''}`, xt, y - 32, 8, f, rgb(0.85, 0.9, 1));
    direita(nomeCompetencia(d.competencia), A4.w - M - 12, y - 20, 12, fb, BRANCO);
    if (folha > 1) direita(`folha ${folha}`, A4.w - M - 12, y - 33, 7, f, rgb(0.85, 0.9, 1));
    y -= 56;
    if (folha === 1) {
      pg.drawRectangle({ x: M, y: y - 34, width: LARG, height: 34, color: FUNDO });
      texto('VENDEDOR(A)', M + 8, y - 12, 7, fb, CINZA);
      texto(d.vendedor, M + 8, y - 26, 10, fb);
      if (d.cpf) { texto('CPF', M + 330, y - 12, 7, fb, CINZA); texto(mascararCpf(d.cpf), M + 330, y - 26, 10, fb); }
      texto('COMPETÊNCIA', M + 440, y - 12, 7, fb, CINZA); texto(nomeCompetencia(d.competencia), M + 440, y - 26, 10, fb);
      y -= 46;
    }
    cabecalhoTabela();
  };
  const garantir = (altura: number) => { if (y - altura < M + 30) novaFolha(); };

  novaFolha();
  for (const [i, l] of d.linhas.entries()) {
    const temSub = Number(l.valor_sublocacao) > 0;
    const clienteLinhas = quebrar(l.cliente || '—', f, 7.5, C.valor - C.cliente - 70).slice(0, 2);
    const motivo = l.regra_motivo ? quebrar(`Regra: ${l.regra_motivo}`, f, 6.5, LARG - (C.ficha - M) - 8).slice(0, 2) : [];
    const alt = 12 + (clienteLinhas.length - 1) * 9 + motivo.length * 8 + 4;
    garantir(alt);
    if (i % 2 === 1) pg.drawRectangle({ x: M, y: y - alt + 4, width: LARG, height: alt, color: FUNDO });
    texto(dataBR(l.recebido_em), C.data, y - 6, 7.5);
    texto(l.ficha_numero || '—', C.ficha, y - 6, 7.5, fb);
    clienteLinhas.forEach((t, k) => texto(t, C.cliente, y - 6 - k * 9, 7.5));
    direita(num(Number(l.valor_recebido)), C.valor, y - 6, 7.5);
    direita(`${num(Number(l.pct_efetivo), 2)}%`, C.pct, y - 6, 7.5);
    direita(num(Number(l.valor_comissao)), C.bv, y - 6, 7.5, fb);
    let yy = y - 6 - clienteLinhas.length * 9;
    for (const t of motivo) { texto(t, C.ficha, yy, 6.5, f, temSub ? rgb(0.43, 0.16, 0.6) : CINZA); yy -= 8; }
    y -= alt;
  }

  garantir(120);
  y -= 4;
  pg.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 0.8, color: AZUL });
  y -= 14;
  texto(`TOTAL · ${d.linhas.length} recebimento(s)`, C.data, y, 8.5, fb);
  direita(num(d.valorRecebido), C.valor, y, 8.5, fb);
  direita(BRL(d.valorComissao), C.bv, y, 10, fb);
  y -= 16;
  const comSub = new Set(d.linhas.filter(l => Number(l.valor_sublocacao) > 0).map(l => l.ficha_numero));
  if (comSub.size) {
    for (const t of quebrar(`Consta sublocação em ${comSub.size} ficha(s) (${[...comSub].join(', ')}): nelas o BV é calculado sobre o valor cobrado menos o custo da sublocação, proporcional a cada recebimento.`, f, 7.5, LARG)) { texto(t, M, y, 7.5, f, rgb(0.43, 0.16, 0.6)); y -= 10; }
  }
  for (const t of quebrar('BV calculado sobre o valor líquido recebido de cada ficha (locação e serviços; frete não comissiona), pela regra de comissão vigente no fechamento.', f, 7.5, LARG)) { texto(t, M, y, 7.5, f, CINZA); y -= 10; }
  if (d.fechadoPor) { texto(`Fechado por ${d.fechadoPor}${d.fechadoEm ? ` em ${dataBR(d.fechadoEm)}` : ''}.`, M, y, 7.5, f, CINZA); y -= 10; }

  y -= 16;
  for (const t of quebrar(`Declaro que conferi os recebimentos e os valores acima e concordo com o BV de ${BRL(d.valorComissao)} referente a ${nomeCompetencia(d.competencia).toLowerCase()}.`, fb, 9, LARG)) { texto(t, M, y, 9, fb); y -= 12; }
  y -= 30;
  pg.drawLine({ start: { x: M + 120, y }, end: { x: A4.w - M - 120, y }, thickness: 0.6, color: AZUL });
  y -= 11;
  const nome = s(d.vendedor);
  texto(nome, (A4.w - larguraReal(f, nome, 8)) / 2, y, 8);
  y -= 10;
  const sub = 'assinatura eletrônica (Autentique)';
  texto(sub, (A4.w - larguraReal(f, sub, 7)) / 2, y, 7, f, CINZA);

  return pdf.save();
}
