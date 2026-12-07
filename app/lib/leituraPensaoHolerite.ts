// app/lib/leituraPensaoHolerite.ts
// Lê no holerite da CONTABILIDADE (HOLERITE_MENSAL) quanto foi descontado de
// pensão alimentícia, para confrontar com a pensão cadastrada na ficha
// (pedido do usuário, 2026-12-07). Também lê o INSS, que é a base que a
// contabilidade usa (ex.: 33,33% × (2.236,60 − 176,97) = 686,47).
//
// Duas formas de texto:
// 1. Linha inteira (Textract, PDF escaneado):
//    "531 PENSÃO ALIMENTÍCIA MENSAL 33,33 686,47" → último valor da linha.
// 2. Camada nativa do PDF (o caso de hoje): as colunas saem em blocos —
//    códigos, depois as descrições, depois as referências e os valores, um
//    por linha. A pensão é a descrição de índice k; o valor é o k-ésimo do
//    bloco de valores. Como o bloco de referências (30,00 · 7,91 · 33,33…)
//    pode vir colado no de valores, cada bloco numérico gera candidatos e
//    vence o valor que aparece mais vezes (o holerite tem duas vias); no
//    empate, o maior (referência é dia, hora ou percentual).
//
// Puro (sem AWS, sem banco): testável com tsx.

export interface PensaoLidaItem { descricao: string; valor: number; referencia: number | null }
export interface PensaoLidaHolerite {
  itens: PensaoLidaItem[];      // uma linha por pensão encontrada
  total: number;                // soma dos itens (0 = holerite sem pensão)
  inss: number | null;          // desconto de INSS lido, se achou
}

const MOEDA = /\d{1,3}(?:\.\d{3})*,\d{2}/g;
const SO_MOEDA = /^\d{1,3}(?:\.\d{3})*,\d{2}$/;
const paraNumero = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));
const arred = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

const ehPensao = (l: string) => /PENS[AÃ]O\s+ALIMENT/i.test(l) || /^PENS[AÃ]O\b/i.test(l);
const ehInss = (l: string) => /\bI\.?\s*N\.?\s*S\.?\s*S\.?(\s|$)/i.test(l) && !/SAL\.?\s*CONTR/i.test(l) && !/BASE/i.test(l);
// Linha de descrição do bloco de rubricas: tem letras e não é só número.
const ehDescricao = (l: string) => /[A-Za-zÀ-ú][^A-Za-zÀ-ú]{0,2}[A-Za-zÀ-ú]/.test(l) && !SO_MOEDA.test(l) && !/^\d+$/.test(l);

function limparDescricao(l: string): string {
  return l.replace(MOEDA, '').replace(/^\d+\s+/, '').replace(/\s+\d+\s*$/, '').replace(/\s+/g, ' ').trim();
}

// Candidatos de valor de uma rubrica (por descrição exata), nas duas formas.
function candidatosDaRubrica(linhas: string[], alvo: (l: string) => boolean): Map<string, { contagem: Map<number, number>; referencias: Map<number, number> }> {
  const porDescricao = new Map<string, { contagem: Map<number, number>; referencias: Map<number, number> }>();
  const somar = (desc: string, valor: number, peso: number, ref?: number | null) => {
    if (!(valor > 0)) return;
    const reg = porDescricao.get(desc) || { contagem: new Map(), referencias: new Map() };
    reg.contagem.set(valor, (reg.contagem.get(valor) || 0) + peso);
    if (ref != null && ref > 0) reg.referencias.set(ref, (reg.referencias.get(ref) || 0) + 1);
    porDescricao.set(desc, reg);
  };

  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    if (!alvo(l)) continue;
    const desc = limparDescricao(l);

    // Forma 1: valores na mesma linha (o último é o valor; o anterior, a referência).
    const naLinha = (l.match(MOEDA) || []).map(paraNumero);
    if (naLinha.length > 0) {
      somar(desc, naLinha[naLinha.length - 1], 2, naLinha.length > 1 ? naLinha[naLinha.length - 2] : null);
      continue;
    }

    // Forma 2: bloco de descrições contíguo; índice k dentro dele.
    let ini = i; while (ini > 0 && ehDescricao(linhas[ini - 1])) ini--;
    let fim = i; while (fim + 1 < linhas.length && ehDescricao(linhas[fim + 1])) fim++;
    const n = fim - ini + 1;
    const k = i - ini;

    // Próxima sequência de linhas só com valor (pula até 3 linhas soltas).
    let j = fim + 1, pulos = 0;
    while (j < linhas.length && !SO_MOEDA.test(linhas[j]) && pulos < 3) { j++; pulos++; }
    const bloco: number[] = [];
    while (j < linhas.length && SO_MOEDA.test(linhas[j])) { bloco.push(paraNumero(linhas[j])); j++; }
    if (bloco.length < n) continue;
    const c1 = bloco[k];
    const c2 = bloco.length >= 2 * n ? bloco[n + k] : undefined;
    if (c2 !== undefined) {
      // Bloco de referências + bloco de valores colados: c1 é a referência.
      somar(desc, c1, 1); somar(desc, c2, 1, c1);
    } else {
      somar(desc, c1, 1);
    }
  }
  return porDescricao;
}

function escolher(contagem: Map<number, number>): number | null {
  let melhor: number | null = null, peso = -1;
  for (const [v, c] of contagem) {
    if (c > peso || (c === peso && melhor !== null && v > melhor)) { melhor = v; peso = c; }
  }
  return melhor;
}

export function extrairPensaoHolerite(texto: string): PensaoLidaHolerite {
  const linhas = texto.split(/\r?\n/).map(l => l.replace(/\t/g, ' ').trim()).filter(Boolean);

  const itens: PensaoLidaItem[] = [];
  for (const [descricao, reg] of candidatosDaRubrica(linhas, ehPensao)) {
    const valor = escolher(reg.contagem);
    if (valor == null) continue;
    // A referência é o candidato menor que não é o valor (ex.: 33,33 de 686,47).
    const refs = [...reg.referencias.keys()].filter(r => r !== valor && r <= 100);
    const refNaContagem = [...reg.contagem.keys()].filter(v => v !== valor && v <= 100);
    const referencia = refs[0] ?? refNaContagem[0] ?? null;
    itens.push({ descricao, valor: arred(valor), referencia });
  }

  let inss: number | null = null;
  for (const [, reg] of candidatosDaRubrica(linhas, ehInss)) {
    const v = escolher(reg.contagem);
    if (v != null) { inss = arred(v); break; }
  }

  return { itens, total: arred(itens.reduce((s, i) => s + i.valor, 0)), inss };
}
