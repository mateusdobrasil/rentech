// app/lib/formatadores.ts
// Formatadores de exibição compartilhados (tela e servidor). Antes cada página
// tinha a sua cópia local (BRL, fmtBRL, formatCurrency, fmtData, dataBR...) —
// tour de melhorias 2026-11-11, item 7. Os nomes locais antigos continuam
// existindo nos arquivos como apelido destes (ex.: `const BRL = formatarMoeda`).
//
// Ficaram de fora, de propósito, os que têm comportamento próprio: data com
// fuso de São Paulo (timestamps), data por extenso, "---" de vazio e o valor
// com espaço comum no lugar do não separável (texto enviado ao P2S).

// R$ 1.234,56 — aceita número, texto numérico, null e undefined (vira R$ 0,00).
export const formatarMoeda = (valor: number | string | null | undefined): string =>
  (Number(valor) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// "2026-11-11" (ou "2026-11-11T15:00:00Z", só a parte da data) → "11/11/2026".
// Vazio/null → `vazio` (padrão "—"). Data pura, sem conversão de fuso.
export const formatarDataBR = (iso: string | null | undefined, vazio = '—'): string => {
  if (!iso) return vazio;
  const [ano, mes, dia] = String(iso).slice(0, 10).split('-');
  return dia && mes && ano ? `${dia}/${mes}/${ano}` : vazio;
};

// ============================================================================
// DIGITAÇÃO DE VALOR EM REAIS (padrão BR, 2026-12-18)
// Campo de valor: os dígitos entram pela direita e os dois últimos são sempre
// os centavos ("150000" → "1.500,00"). O texto do campo fica sem "R$".
// ============================================================================

// 1500.5 → "1.500,50" (sem símbolo) — para preencher o campo ao editar.
export const numeroParaMoedaBR = (valor: number | string | null | undefined): string => {
  if (valor === null || valor === undefined || valor === '') return '';
  const n = Number(valor);
  return Number.isFinite(n) ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
};

// Máscara aplicada a cada tecla: "150000" → "1.500,00"; vazio fica vazio.
export const mascaraMoedaBR = (texto: string): string => {
  const negativo = /^\s*-/.test(texto || '');
  const digitos = (texto || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digitos) return negativo ? '-' : '';
  const txt = (Number(digitos.slice(-15)) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return negativo ? `-${txt}` : txt;
};

// Lê o valor digitado no padrão BR: vírgula = decimal, ponto = milhar.
// "1.500,00" → 1500 · "1.500" → 1500 · "12,5" → 12.5 · "12.5" → 12.5 (ponto
// com 1–2 casas ainda é decimal) · "R$ 10" → 10. Vazio → null; inválido → NaN.
export const lerMoedaBR = (texto: string | number | null | undefined): number | null => {
  if (typeof texto === 'number') return Number.isFinite(texto) ? texto : NaN;
  const t = String(texto ?? '').replace(/\s|R\$|\u00A0/g, '');
  if (!t || t === '-') return null;
  const v = Number(t.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(v) ? v : NaN;
};

// ============================================================================
// VALOR POR EXTENSO (pt-BR) — holerite e rescisão (protege o valor numérico
// contra adulteração). Ex.: 1234.5 → "MIL DUZENTOS E TRINTA E QUATRO REAIS E
// CINQUENTA CENTAVOS".
// ============================================================================
const UNIDADES = ['', 'UM', 'DOIS', 'TRÊS', 'QUATRO', 'CINCO', 'SEIS', 'SETE', 'OITO', 'NOVE'];
const DEZ_A_DEZENOVE = ['DEZ', 'ONZE', 'DOZE', 'TREZE', 'QUATORZE', 'QUINZE', 'DEZESSEIS', 'DEZESSETE', 'DEZOITO', 'DEZENOVE'];
const DEZENAS = ['', '', 'VINTE', 'TRINTA', 'QUARENTA', 'CINQUENTA', 'SESSENTA', 'SETENTA', 'OITENTA', 'NOVENTA'];
const CENTENAS = ['', 'CENTO', 'DUZENTOS', 'TREZENTOS', 'QUATROCENTOS', 'QUINHENTOS', 'SEISCENTOS', 'SETECENTOS', 'OITOCENTOS', 'NOVECENTOS'];

const trioParaExtenso = (n: number): string => {
  if (n === 0) return '';
  if (n === 100) return 'CEM';
  const c = Math.floor(n / 100);
  const resto = n % 100;
  const d = Math.floor(resto / 10);
  const u = resto % 10;
  const partes: string[] = [];
  if (c > 0) partes.push(CENTENAS[c]);
  if (resto >= 10 && resto <= 19) {
    partes.push(DEZ_A_DEZENOVE[resto - 10]);
  } else {
    if (d > 0) partes.push(DEZENAS[d]);
    if (u > 0) partes.push(UNIDADES[u]);
  }
  return partes.join(' E ');
};

export const numeroParaExtenso = (valor: number): string => {
  const negativo = valor < 0;
  const absoluto = Math.abs(valor || 0);
  let reais = Math.floor(absoluto);
  let centavos = Math.round((absoluto - reais) * 100);
  if (centavos === 100) { reais += 1; centavos = 0; }

  const milhoes = Math.floor(reais / 1_000_000);
  const milhares = Math.floor((reais % 1_000_000) / 1000);
  const resto = reais % 1000;

  const partes: string[] = [];
  if (milhoes > 0) partes.push(`${trioParaExtenso(milhoes)} ${milhoes === 1 ? 'MILHÃO' : 'MILHÕES'}`);
  if (milhares > 0) partes.push(milhares === 1 ? 'MIL' : `${trioParaExtenso(milhares)} MIL`);
  if (resto > 0) partes.push(trioParaExtenso(resto));

  let texto = partes.length > 0 ? partes.join(' E ') : 'ZERO';
  if (reais === 1) texto += ' REAL';
  else if (milhoes > 0 && reais % 1_000_000 === 0) texto += ' DE REAIS';
  else texto += ' REAIS';
  if (centavos > 0) texto += ` E ${trioParaExtenso(centavos)} ${centavos === 1 ? 'CENTAVO' : 'CENTAVOS'}`;
  return `${negativo ? 'MENOS ' : ''}${texto}`;
};
