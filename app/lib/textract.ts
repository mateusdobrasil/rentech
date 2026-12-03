// app/lib/textract.ts
// Helper compartilhado para leitura de PDFs. Usado hoje pelo OCR de valores
// em app/admin/rh/actions/actions-financeiro.ts e pelo reconhecimento
// automático do funcionário nos holerites da contabilidade em
// app/admin/rh/actions/actions-documentos.ts. Credenciais AWS via
// AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_REGION (lidas
// automaticamente pelo SDK a partir do ambiente).
import { TextractClient, DetectDocumentTextCommand } from "@aws-sdk/client-textract";

const textractClient = new TextractClient({
  region: process.env.AWS_REGION || "us-east-1"
});

// Tenta ler a camada de texto NATIVA do PDF (sem OCR) — documentos digitados
// (recibos, TRCTs, holerites emitidos por sistema) sempre têm essa camada, é
// mais rápido, mais barato e mais confiável que o Textract, cuja ordem de
// leitura (linha a linha, sem entender a estrutura de tabela) embaralha
// formulários com colunas/campos numerados lado a lado (ex.: TRCT de
// rescisão — ver .sql/folha_documentos_contabeis_tipo_rescisao.sql), fazendo
// o nome do funcionário ou o "VALOR LÍQUIDO" não baterem com o texto lido.
// Só PDF realmente escaneado (foto, sem OCR prévio) não tem essa camada —
// devolve string vazia/curta e cai para o Textract abaixo.
//
// import() DINÂMICO DE PROPÓSITO (não no topo do arquivo): "pdf-parse" carrega
// pdfjs-dist, que referencia DOMMatrix (API de navegador) na avaliação do
// módulo. Um import estático quebrava a IMPORTAÇÃO DO ARQUIVO INTEIRO no
// servidor Vercel ("ReferenceError: DOMMatrix is not defined") — e como
// app/admin/rh/actions/actions-financeiro.ts importa este arquivo, isso
// derrubava TODAS as Server Actions de lá (inclusive montarLoteSalariosAction,
// que nem usa OCR) com "Server Components render error" genérico. Bug
// reportado pelo usuário 2026-09-18, poucas horas depois de eu ter adicionado
// esta lib. Com import() aqui dentro, o carregamento só acontece quando esta
// função É CHAMADA DE VERDADE, dentro do try/catch de extrairTextoPdf — se
// travar de novo pelo mesmo motivo, cai pro Textract em vez de derrubar tudo.
export async function extrairTextoNativoPdf(pdfBase64: string): Promise<string> {
  const { PDFParse } = await import('pdf-parse');
  const bytes = Buffer.from(pdfBase64, 'base64');
  const parser = new PDFParse({ data: bytes });
  try {
    const resultado = await parser.getText();
    return resultado.text || '';
  } finally {
    await parser.destroy();
  }
}

// Mesma camada nativa, uma string por página (arquivo da contabilidade com
// vários colaboradores, um por página). Mesmo import() dinâmico acima.
export async function extrairTextoNativoPorPagina(pdfBase64: string): Promise<string[]> {
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: Buffer.from(pdfBase64, 'base64') });
  try {
    const resultado = await parser.getText();
    return (resultado.pages || []).map(p => p.text || '');
  } finally {
    await parser.destroy();
  }
}

// Devolve o texto do PDF, linha a linha: primeiro tenta a camada nativa do
// PDF; só chama o Textract (OCR de verdade, via AWS) se o PDF não tiver
// texto embutido suficiente (documento escaneado).
export async function extrairTextoPdf(pdfBase64: string): Promise<string> {
  try {
    const textoNativo = await extrairTextoNativoPdf(pdfBase64);
    if (textoNativo.trim().length > 20) return textoNativo;
  } catch {
    // PDF corrompido pro parser nativo, ou sem camada de texto de fato — segue pro Textract.
  }

  const documentBytes = Buffer.from(pdfBase64, 'base64');
  const command = new DetectDocumentTextCommand({
    Document: { Bytes: documentBytes },
  });
  const response = await textractClient.send(command);
  if (!response.Blocks) return '';
  return response.Blocks
    .filter(block => block.BlockType === 'LINE' && block.Text)
    .map(block => block.Text)
    .join('\n');
}

// Valor líquido de um holerite/recibo a partir do texto lido.
// 1º: trinca de valores consecutivos em que vencimentos − descontos = líquido
//     (conta fechando, então não depende da posição do rótulo). Só vale se
//     houver UMA trinca assim — mais de uma é ambíguo.
// 2º: número logo depois do rótulo "VALOR LÍQUIDO" (funciona na ordem de
//     leitura do Textract; na camada nativa de alguns PDFs o rótulo fica longe
//     do número — caso dos holerites de outubro/2026, em que só a trinca achou).
export function extrairValorLiquido(texto: string): number | null {
  const paraNumero = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));
  const valores = (texto.match(/\d{1,3}(?:\.\d{3})*,\d{2}/g) || []).map(paraNumero);
  const trincas = new Set<number>();
  for (let i = 0; i + 2 < valores.length; i++) {
    const [venc, desc, liq] = [valores[i], valores[i + 1], valores[i + 2]];
    if (venc > 0 && liq > 0 && Math.abs(venc - desc - liq) < 0.015) trincas.add(liq);
  }
  if (trincas.size === 1) return [...trincas][0];

  const t = texto.toUpperCase().replace(/\s+/g, ' ');
  const m = t.match(/VALOR\s*L[IÍ]QUIDO[^\d,]{0,30}(\d{1,3}(?:\.\d{3})*,\d{2})/);
  return m ? paraNumero(m[1]) : null;
}

const normalizarTexto = (s: string): string => s
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase()
  .replace(/[^A-Z\s]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export type MatchFuncionario = { nome: string; confianca: 'ALTA' | 'MEDIA' };

// Procura, dentre os nomes elegíveis, qual aparece no texto lido do
// cabeçalho do holerite. Evita associar errado: em caso de nome duplicado no
// texto ou empate na pontuação por similaridade, devolve null (revisão
// manual) em vez de arriscar um "chute".
export function identificarFuncionarioNoTexto(
  textoOcr: string,
  nomesElegiveis: string[]
): MatchFuncionario | null {
  const textoNorm = normalizarTexto(textoOcr);
  if (!textoNorm) return null;

  const exatos = nomesElegiveis.filter(nome => textoNorm.includes(normalizarTexto(nome)));
  if (exatos.length === 1) return { nome: exatos[0], confianca: 'ALTA' };
  if (exatos.length > 1) return null;

  const candidatos = nomesElegiveis
    .map(nome => {
      const palavras = normalizarTexto(nome).split(' ').filter(Boolean);
      if (palavras.length < 2) return { nome, score: 0 };
      const achadas = palavras.filter(p => new RegExp(`\\b${p}\\b`).test(textoNorm)).length;
      return { nome, score: achadas / palavras.length };
    })
    .filter(c => c.score >= 0.75)
    .sort((a, b) => b.score - a.score);

  if (candidatos.length === 0) return null;
  if (candidatos.length > 1 && candidatos[0].score === candidatos[1].score) return null;
  return { nome: candidatos[0].nome, confianca: 'MEDIA' };
}
