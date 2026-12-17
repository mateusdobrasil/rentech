// app/lib/locacao/termoDescontoAvariaPdf.ts
// Termo de ciência e autorização de desconto por avaria/extravio (2026-12-16).
// Vai para o funcionário assinar na Autentique (CPF travado); só depois de
// assinado o desconto entra na folha (folha_descontos). Base: CLT art. 462,
// §1º — desconto por dano causado pelo empregado só com acordo (culpa) ou dolo.
// Só servidor.
import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFImage, type PDFFont } from 'pdf-lib';
import { A4, AZUL, CINZA, FUNDO, BRANCO, BRL, dataBR, s, quebrar, lerLogo, larguraReal } from './pdfBase';

export interface DadosTermoDesconto {
  logo: 'RENTECH' | 'ALFALIGHT';
  empresa: string; empresaCnpj?: string | null;
  ocorrencia: number;
  tipo: 'AVARIA' | 'EXTRAVIO';
  equipamento: string;
  descricao: string;
  dataOcorrencia: string;
  os?: string | null;
  funcionario: string; cpf?: string | null;
  valorTotal: number;        // prejuízo total da ocorrência
  valorParte: number;        // parte atribuída a este funcionário
  percentual?: number | null;
  abatimento: number;
  parcelas: number;
  valorParcela: number;
  mesInicio: string;         // AAAA-MM
  apuracao?: string | null;
  emitidoPor: string;
}

const M = 40;
const LARG = A4.w - 2 * M;
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (am: string) => { const [a, m] = am.split('-').map(Number); return `${MESES[m - 1]}/${a}`; };
const mascararCpf = (cpf?: string | null) => { const d = (cpf || '').replace(/\D/g, ''); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : ''; };

export async function gerarTermoDescontoAvariaPdf(d: DadosTermoDesconto): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Termo de autorização de desconto - ocorrência ${d.ocorrencia} - ${d.funcionario}`);
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  const b = lerLogo(d.logo);
  try { logo = b ? await pdf.embedPng(b) : null; } catch { logo = null; }

  const pg: PDFPage = pdf.addPage([A4.w, A4.h]);
  let y = A4.h - M;
  const texto = (t: string, x: number, yy: number, tam = 9, fonte: PDFFont = f, cor = AZUL) => pg.drawText(s(t), { x, y: yy, size: tam, font: fonte, color: cor });
  const paragrafo = (t: string, tam = 9.5, fonte: PDFFont = f, cor = AZUL, entre = 13) => {
    for (const l of quebrar(t, fonte, tam, LARG)) { texto(l, M, y, tam, fonte, cor); y -= entre; }
    y -= 4;
  };

  // cabeçalho
  pg.drawRectangle({ x: M, y: y - 46, width: LARG, height: 46, color: AZUL });
  let xt = M + 12;
  if (logo) {
    const h = 30, w = Math.min(110, h * (logo.width / logo.height)), hh = w / (logo.width / logo.height);
    pg.drawRectangle({ x: M + 8, y: y - 23 - hh / 2 - 3, width: w + 6, height: hh + 6, color: BRANCO });
    pg.drawImage(logo, { x: M + 11, y: y - 23 - hh / 2, width: w, height: hh });
    xt = M + w + 26;
  }
  texto('TERMO DE CIÊNCIA E AUTORIZAÇÃO DE DESCONTO', xt, y - 19, 11, fb, BRANCO);
  texto(`${d.empresa}${d.empresaCnpj ? ` · CNPJ ${d.empresaCnpj}` : ''}`, xt, y - 33, 8, f, rgb(0.85, 0.9, 1));
  y -= 62;

  // quadro do funcionário e da ocorrência
  const quadro = (linhas: [string, string][]) => {
    const alt = 14 + linhas.length * 15;
    pg.drawRectangle({ x: M, y: y - alt, width: LARG, height: alt, color: FUNDO });
    let yy = y - 14;
    for (const [rot, val] of linhas) {
      texto(rot, M + 10, yy, 7.5, fb, CINZA);
      const v = quebrar(val, f, 9, LARG - 140)[0] || '';
      texto(v, M + 130, yy, 9, f);
      yy -= 15;
    }
    y -= alt + 12;
  };
  quadro([
    ['FUNCIONÁRIO(A)', d.funcionario],
    ['CPF', mascararCpf(d.cpf) || '—'],
    ['OCORRÊNCIA', `#${d.ocorrencia} · ${d.tipo === 'EXTRAVIO' ? 'Extravio' : 'Avaria'} em ${dataBR(d.dataOcorrencia)}${d.os ? ` · OS ${d.os}` : ''}`],
    ['EQUIPAMENTO', d.equipamento],
  ]);

  texto('O QUE ACONTECEU', M, y, 7.5, fb, CINZA); y -= 13;
  paragrafo(d.descricao || '—');
  if (d.apuracao) { texto('APURAÇÃO', M, y, 7.5, fb, CINZA); y -= 13; paragrafo(d.apuracao); }

  // valores
  const valorDescontar = Math.max(0, Math.round((d.valorParte - d.abatimento) * 100) / 100);
  quadro([
    ['PREJUÍZO DA OCORRÊNCIA', BRL(d.valorTotal)],
    ['SUA PARTE', `${BRL(d.valorParte)}${d.percentual ? ` (${String(d.percentual).replace('.', ',')}%)` : ''}`],
    ['ABATIMENTO', d.abatimento > 0 ? `${BRL(d.abatimento)} (absorvido pela empresa)` : '—'],
    ['A DESCONTAR', `${BRL(valorDescontar)} em ${d.parcelas}x de ${BRL(d.valorParcela)}, a partir da folha de ${nomeMes(d.mesInicio)}`],
  ]);

  paragrafo(
    `Declaro estar ciente da ocorrência acima e, nos termos do art. 462, § 1º, da Consolidação das Leis do Trabalho (CLT), ` +
    `autorizo a ${d.empresa} a descontar do meu salário o valor de ${BRL(valorDescontar)}, em ${d.parcelas} parcela(s) mensal(is) de ${BRL(d.valorParcela)}, ` +
    `a partir da folha de ${nomeMes(d.mesInicio)}, a título de ressarcimento pelo dano ou extravio do equipamento descrito.`,
    9.5, fb,
  );
  paragrafo(
    'Em caso de desligamento antes da quitação, o saldo restante poderá ser descontado nas verbas rescisórias, respeitados os limites legais. ' +
    'Recusar a assinatura deste termo não impede a apuração do caso; nesse caso, nenhum desconto é lançado sem nova tratativa com o RH.',
    8.5, f, CINZA, 12,
  );
  texto(`Emitido por ${d.emitidoPor} em ${dataBR(new Date().toISOString())}.`, M, y, 8, f, CINZA);

  // assinatura
  y -= 60;
  pg.drawLine({ start: { x: M + 120, y }, end: { x: A4.w - M - 120, y }, thickness: 0.6, color: AZUL });
  y -= 12;
  const nome = s(d.funcionario);
  texto(nome, (A4.w - larguraReal(f, nome, 9)) / 2, y, 9);
  y -= 11;
  const sub = 'assinatura eletrônica (Autentique)';
  texto(sub, (A4.w - larguraReal(f, sub, 7.5)) / 2, y, 7.5, f, CINZA);

  return pdf.save();
}
