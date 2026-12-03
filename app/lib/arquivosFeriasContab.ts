// app/lib/arquivosFeriasContab.ts
// Leitura dos dois arquivos de férias que a contabilidade manda por
// colaborador (pedido do usuário, 2026-12-03): o AVISO DE FÉRIAS e o RECIBO
// DE FÉRIAS. Sem I/O — recebe o texto (camada nativa do PDF ou Textract) e
// devolve o que der pra identificar: tipo pelo título, colaborador pela linha
// "Empregado: 44 - NOME - CPF: 000.000.000-00", gozo e, no recibo, o líquido.
// Nunca "chuta": o que não achar volta null e a tela pede revisão.
import { extrairValorLiquido } from './textract';

export type TipoArquivoFerias = 'AVISO' | 'RECIBO';

export interface LeituraArquivoFerias {
  tipo: TipoArquivoFerias | null;
  cpf: string | null;          // só dígitos (11)
  nomeLido: string | null;     // como veio no PDF
  gozoInicio: string | null;   // AAAA-MM-DD
  gozoFim: string | null;
  liquido: number | null;      // só no recibo
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const iso = (d: string) => { const [dd, mm, aa] = d.split('/'); return `${aa}-${mm}-${dd}`; };
const DATA = '(\\d{2}/\\d{2}/\\d{4})';

export function lerArquivoFerias(texto: string): LeituraArquivoFerias {
  const plano = semAcento(texto || '').replace(/\s+/g, ' ').trim();
  // Título vem espaçado ("A V I S O D E F E R I A S"): compara sem espaços,
  // e vale o que aparecer primeiro.
  const compacto = plano.toUpperCase().replace(/\s+/g, '');
  const iAviso = compacto.indexOf('AVISODEFERIAS');
  const iRecibo = compacto.indexOf('RECIBODEFERIAS');
  const tipo: TipoArquivoFerias | null = iAviso < 0 && iRecibo < 0 ? null
    : iRecibo < 0 || (iAviso >= 0 && iAviso < iRecibo) ? 'AVISO' : 'RECIBO';

  // CPF: no aviso "402.645.518-18", no recibo "402.645.518.18".
  const mCpf = plano.match(/CPF\s*:?\s*(\d{3}\.?\d{3}\.?\d{3}[.\-]?\d{2})/i);
  const cpf = mCpf ? mCpf[1].replace(/\D/g, '') : null;

  const mNome = plano.match(/Empregado\s*:\s*(?:\d+\s*-\s*)?(.+?)\s*-?\s*CPF/i);
  const nomeLido = mNome ? mNome[1].trim() || null : null;

  // Gozo: recibo "Periodo das Ferias.....: 21/12/2026 a 19/01/2027"; aviso
  // "concede-las de 21/12/2026 a 19/01/2027". Senão, o 2º par de datas (o 1º
  // é o período aquisitivo nos dois modelos).
  const mGozo = plano.match(new RegExp(`Periodo das Ferias[ .]*:\\s*${DATA}\\s*a\\s*${DATA}`, 'i'))
    || plano.match(new RegExp(`conced\\w*-?\\s*las\\s+de\\s+${DATA}\\s*a\\s*${DATA}`, 'i'));
  let gozoInicio: string | null = null, gozoFim: string | null = null;
  if (mGozo) { gozoInicio = iso(mGozo[1]); gozoFim = iso(mGozo[2]); }
  else {
    const pares = Array.from(plano.matchAll(new RegExp(`${DATA}\\s*a\\s*${DATA}`, 'g')));
    if (pares.length >= 2) { gozoInicio = iso(pares[1][1]); gozoFim = iso(pares[1][2]); }
  }

  let liquido: number | null = null;
  if (tipo === 'RECIBO') {
    const mLiq = plano.match(/Liquidos?[ .]*:\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/i);
    liquido = mLiq ? Number(mLiq[1].replace(/\./g, '').replace(',', '.')) : extrairValorLiquido(texto);
  }

  return { tipo, cpf: cpf && cpf.length === 11 ? cpf : null, nomeLido, gozoInicio, gozoFim, liquido };
}
