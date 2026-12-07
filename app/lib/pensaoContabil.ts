// app/lib/pensaoContabil.ts
// Pensão alimentícia × holerites da CONTABILIDADE (pedido do usuário,
// 2026-12-07). Para quem tem pensão cadastrada, lê nos PDFs importados
// (bucket documentos-folha) quanto a contabilidade descontou de pensão e de
// INSS (app/lib/leituraPensaoHolerite.ts), grava em folha_documentos_contabeis
// (pensao_ocr…) e confronta com o nosso pagamento. Três documentos:
// - HOLERITE_MENSAL  (mes_referencia 'AAAA-MM')   × folha fechada do mês;
// - DECIMO_TERCEIRO  (mes_referencia 'AAAA-P1/P2') × 13º Via Empresa (pensao_parcelaN);
// - FERIAS           (mes_referencia 'AAAA', recibo) × férias Via Empresa (pag_valor_pensao).
//
// Regra do usuário:
// - Quem recebe o NOSSO pagamento (folha / 13º e férias Via Empresa): o
//   desconto é o nosso, e a OP do beneficiário sai com esse valor (como já era).
// - Quem recebe só o da contabilidade (contrato só documental; 13º e férias
//   Via Contabilidade): a contabilidade desconta, e a OP sai com o valor LIDO
//   no holerite dela (gerarOpPensaoPelaContabilidade, abaixo).
//
// SEM 'use server': só o servidor chama, depois de validar a sessão.
import type { SupabaseClient } from '@supabase/supabase-js';
import { extrairTextoPdf } from './textract';
import { extrairPensaoHolerite, type PensaoLidaItem } from './leituraPensaoHolerite';
import { filtrarPorFuncionario, filtrarFicha, type RefFuncionario } from './funcionarioRef';
import {
  pensaoAtivaNoMes, rotuloPensao, quintoDiaUtilAposCompetencia, vencimento13, vencimentoFerias,
  referenciaPensaoFolha, referenciaPensao13, referenciaPensaoFerias, type PensaoNoHolerite,
} from './pensaoAlimenticia';
import { gerarOpsPensao, resultadoOpsVazio, pensoesDoFuncionario, type ResultadoOpsPensao } from './opPensao';
import { indexarFeriados, feriadosDaEmpresa } from './feriados';

const BUCKET = 'documentos-folha';
export const MSG_SQL_PENSAO_OCR = 'Rode o SQL .sql/Pendentes/folha_documentos_pensao_ocr.sql para ler a pensão nos holerites da contabilidade.';
const ehErroColuna = (msg: string | undefined) => /pensao_ocr|inss_ocr/.test(msg || '');
const arred = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%`;
const dataBR = (iso: string) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

export type TipoDocPensao = 'HOLERITE_MENSAL' | 'DECIMO_TERCEIRO' | 'FERIAS';
const TIPOS: TipoDocPensao[] = ['HOLERITE_MENSAL', 'DECIMO_TERCEIRO', 'FERIAS'];
// Formato de mes_referencia que cada tipo usa hoje (13º antigo '2026-11'/'2026' fica de fora).
const FORMATO: Record<TipoDocPensao, RegExp> = {
  HOLERITE_MENSAL: /^\d{4}-\d{2}$/,
  DECIMO_TERCEIRO: /^\d{4}-P[12]$/,
  FERIAS: /^\d{4}$/,
};
const LIMITE: Record<TipoDocPensao, number> = { HOLERITE_MENSAL: 6, DECIMO_TERCEIRO: 4, FERIAS: 2 };

export function rotuloDocPensao(tipo: TipoDocPensao, mesReferencia: string): string {
  if (tipo === 'HOLERITE_MENSAL') return `Folha ${mesReferencia.slice(5, 7)}/${mesReferencia.slice(0, 4)}`;
  if (tipo === 'DECIMO_TERCEIRO') return `13º ${mesReferencia.slice(0, 4)} — ${mesReferencia.slice(-1)}ª parcela`;
  return `Férias ${mesReferencia} (recibo)`;
}

const CAMPOS_DOC = 'id, tipo, mes_referencia, storage_path, pensao_ocr, pensao_ocr_detalhe, inss_ocr, pensao_ocr_lido_em';

export interface LeituraPensaoDoc {
  documentoId: number;
  tipo: TipoDocPensao;
  mesReferencia: string;
  lido: boolean;                 // já passou pelo leitor
  erro: string | null;           // não conseguiu ler o PDF
  total: number | null;          // pensão descontada pela contabilidade (0 = sem pensão)
  itens: PensaoLidaItem[];
  inss: number | null;
}

function docParaLeitura(d: any): LeituraPensaoDoc {
  const det = d.pensao_ocr_detalhe || {};
  return {
    documentoId: d.id, tipo: d.tipo, mesReferencia: d.mes_referencia,
    lido: !!d.pensao_ocr_lido_em,
    erro: det.erro || null,
    total: d.pensao_ocr == null ? null : Number(d.pensao_ocr),
    itens: Array.isArray(det.itens) ? det.itens : [],
    inss: d.inss_ocr == null ? null : Number(d.inss_ocr),
  };
}

// Lê o PDF do documento e grava o resultado. Falha de leitura também é
// gravada (com o motivo), para não reler a cada vez que a tela abre.
export async function lerPensaoDoDocumento(db: SupabaseClient, doc: { id: number; tipo: string; mes_referencia: string; storage_path: string }): Promise<LeituraPensaoDoc | { semColuna: true }> {
  let total: number | null = null, itens: PensaoLidaItem[] = [], inss: number | null = null, erro: string | null = null;
  try {
    const { data: blob, error } = await db.storage.from(BUCKET).download(doc.storage_path);
    if (error || !blob) throw new Error(error?.message || 'PDF não encontrado no Storage');
    const texto = await extrairTextoPdf(Buffer.from(await blob.arrayBuffer()).toString('base64'));
    if (!texto.trim()) throw new Error('nenhum texto no PDF');
    const leitura = extrairPensaoHolerite(texto);
    total = leitura.total; itens = leitura.itens; inss = leitura.inss;
  } catch (e: any) {
    erro = e?.message || String(e);
  }
  const { error } = await db.from('folha_documentos_contabeis').update({
    pensao_ocr: total,
    pensao_ocr_detalhe: erro ? { erro } : { itens },
    inss_ocr: inss,
    pensao_ocr_lido_em: new Date().toISOString(),
  }).eq('id', doc.id);
  if (error && ehErroColuna(error.message)) return { semColuna: true };
  return { documentoId: doc.id, tipo: doc.tipo as TipoDocPensao, mesReferencia: doc.mes_referencia, lido: true, erro, total, itens, inss };
}

// Reimportar troca o PDF: a pensão lida do arquivo anterior deixa de valer.
// Separado do upsert da importação para não quebrar antes do SQL (coluna nova).
export async function zerarLeituraPensao(db: SupabaseClient, funcionarioNome: string, mesReferencia: string, tipo: string) {
  if (!(TIPOS as string[]).includes(tipo)) return;
  await db.from('folha_documentos_contabeis')
    .update({ pensao_ocr: null, pensao_ocr_detalhe: null, inss_ocr: null, pensao_ocr_lido_em: null })
    .eq('funcionario_nome', funcionarioNome).eq('mes_referencia', mesReferencia).eq('tipo', tipo);
}

// Documentos da contabilidade do funcionário (mais recentes primeiro), lendo
// os que ainda não passaram pelo leitor. `forcar` relê aquele documento.
export async function leiturasPensaoContabil(db: SupabaseClient, ref: RefFuncionario, opts: {
  tipos?: TipoDocPensao[];
  mesReferencia?: string;                 // só um documento (com tipos de 1 elemento)
  lerPendentes: boolean;
  forcar?: { tipo: string; mesReferencia: string } | null;
}): Promise<{ leituras: LeituraPensaoDoc[]; semColuna: boolean }> {
  const tipos = opts.tipos || TIPOS;
  let q = filtrarPorFuncionario(db.from('folha_documentos_contabeis').select(CAMPOS_DOC), ref).in('tipo', tipos);
  if (opts.mesReferencia) q = q.eq('mes_referencia', opts.mesReferencia);
  const { data, error } = await q.order('mes_referencia', { ascending: false }).limit(60);
  if (error) return { leituras: [], semColuna: ehErroColuna(error.message) };

  const porTipo: Record<string, number> = {};
  const leituras: LeituraPensaoDoc[] = [];
  for (const d of data || []) {
    const tipo = d.tipo as TipoDocPensao;
    if (!FORMATO[tipo]?.test(d.mes_referencia)) continue;
    porTipo[tipo] = (porTipo[tipo] || 0) + 1;
    if (porTipo[tipo] > LIMITE[tipo]) continue;
    const forcado = opts.forcar?.tipo === tipo && opts.forcar?.mesReferencia === d.mes_referencia;
    if ((forcado || (opts.lerPendentes && !d.pensao_ocr_lido_em)) && d.storage_path) {
      const r = await lerPensaoDoDocumento(db, d);
      if ('semColuna' in r) return { leituras: [], semColuna: true };
      leituras.push(r);
    } else {
      leituras.push(docParaLeitura(d));
    }
  }
  return { leituras, semColuna: false };
}

// ---------------------------------------------------------------------------
// Como o funcionário recebe cada pagamento (Modelo de Contrato)
// ---------------------------------------------------------------------------
export type ViaPagamento = 'EMPRESA' | 'CONTABILIDADE' | 'NENHUMA';
export interface ViasPensao { HOLERITE_MENSAL: ViaPagamento; DECIMO_TERCEIRO: ViaPagamento; FERIAS: ViaPagamento }

export function viasDaRegra(regra: any): ViasPensao {
  if (!regra) return { HOLERITE_MENSAL: 'EMPRESA', DECIMO_TERCEIRO: 'NENHUMA', FERIAS: 'NENHUMA' };
  const contab = regra.recebe_holerite_contabilidade === true;
  // Mesmas regras de actions-decimo-terceiro.ts e actions-ferias-pagamento.ts.
  const feriasEmpresa = regra.ferias_pela_empresa === true && regra.recebe_fechamento !== false;
  return {
    HOLERITE_MENSAL: regra.so_documental ? 'CONTABILIDADE' : 'EMPRESA',
    DECIMO_TERCEIRO: regra.decimo_terceiro_integral === true ? 'EMPRESA' : contab ? 'CONTABILIDADE' : 'NENHUMA',
    FERIAS: feriasEmpresa ? 'EMPRESA' : contab ? 'CONTABILIDADE' : 'NENHUMA',
  };
}

export async function viasDoFuncionario(db: SupabaseClient, ref: RefFuncionario): Promise<{ vias: ViasPensao; empresaId: number | null; fichaId: string | null }> {
  const { data: ficha } = await filtrarFicha(db.from('folha_funcionarios').select('id, tipo_contrato, empresa_id'), ref).maybeSingle();
  const { data: regra } = ficha?.tipo_contrato
    ? await db.from('folha_parametros').select('*').eq('nome_regra', ficha.tipo_contrato).maybeSingle()
    : { data: null };
  return { vias: viasDaRegra(regra), empresaId: ficha?.empresa_id ?? null, fichaId: ficha?.id ?? null };
}

// ---------------------------------------------------------------------------
// Conferência (quadro ⚖️ do Holerite)
// ---------------------------------------------------------------------------
export interface LinhaConferenciaPensao {
  chave: string;                            // `${tipo}:${mesReferencia}`
  tipo: TipoDocPensao;
  mesReferencia: string;
  rotulo: string;
  via: ViaPagamento;
  leitura: LeituraPensaoDoc;
  pensaoAtiva: boolean;                     // pensão cadastrada vale neste pagamento
  nosso: number | null;                     // descontado no nosso pagamento fechado (null = não fechado / não é Via Empresa)
  nossoDetalhe: string[];
  opTotal: number | null;                   // OPs de pensão deste pagamento (não reprovadas)
  opNumeros: number[];
  diferenca: number | null;                 // contabilidade − (nosso | OP, na Via Contabilidade)
  podeGerarOp: boolean;                     // Via Contabilidade, com pensão lida e sem OP
}

// Valor de pensão que a nossa folha fechada descontou: as pensões do motor e,
// antes do cadastro, o desconto lançado à mão com "PENSÃO" na descrição.
export function pensaoDescontadaNaFolha(dados: any): { total: number; detalhe: string[] } {
  const detalhe: string[] = [];
  let total = 0;
  for (const p of dados?.pensoes || []) {
    const v = Number(p.valor) || 0;
    if (v > 0) { total += v; detalhe.push(`${p.descricao}: ${moeda(v)}`); }
  }
  for (const d of dados?.descontosAtivos || []) {
    if (!/PENS[AÃ]O/i.test(d.descricao || '')) continue;
    const v = Number(d.valor_parcela) || 0;
    if (v > 0) { total += v; detalhe.push(`${d.descricao} (lançado em Descontos): ${moeda(v)}`); }
  }
  return { total: arred(total), detalhe };
}

// Mês em que a pensão precisa estar ativa para valer naquele pagamento.
function mesVigencia(tipo: TipoDocPensao, mesReferencia: string, inicioGozo?: string | null): string {
  if (tipo === 'HOLERITE_MENSAL') return mesReferencia;
  if (tipo === 'DECIMO_TERCEIRO') return `${mesReferencia.slice(0, 4)}-${mesReferencia.endsWith('1') ? '11' : '12'}`;
  return inicioGozo ? inicioGozo.slice(0, 7) : `${mesReferencia}-12`;
}

export async function conferirPensaoContabil(db: SupabaseClient, p: {
  ref: RefFuncionario;
  pensoes: { id: number; mes_inicio: string; mes_fim: string | null; incide_13?: boolean; incide_ferias?: boolean; tipo_valor?: string }[];
  lerPendentes: boolean;
  forcar?: { tipo: string; mesReferencia: string } | null;
}): Promise<{ linhas: LinhaConferenciaPensao[]; semColuna: boolean; vias: ViasPensao | null }> {
  const { leituras, semColuna } = await leiturasPensaoContabil(db, p.ref, { lerPendentes: p.lerPendentes, forcar: p.forcar });
  if (semColuna || leituras.length === 0) return { linhas: [], semColuna, vias: null };
  const { vias, fichaId } = await viasDoFuncionario(db, p.ref);
  const refFicha: RefFuncionario = { funcionarioId: fichaId ?? p.ref.funcionarioId, funcionarioNome: p.ref.funcionarioNome };

  const meses = leituras.filter(l => l.tipo === 'HOLERITE_MENSAL').map(l => l.mesReferencia);
  const anos13 = Array.from(new Set(leituras.filter(l => l.tipo === 'DECIMO_TERCEIRO').map(l => Number(l.mesReferencia.slice(0, 4)))));
  const anosFerias = leituras.filter(l => l.tipo === 'FERIAS').map(l => l.mesReferencia);

  const folhaPorMes = new Map<string, any>();
  if (meses.length) {
    const { data } = await db.from('folha_holerites').select('mes_referencia, dados').eq('funcionario_nome', p.ref.funcionarioNome).in('mes_referencia', meses);
    (data || []).forEach(f => folhaPorMes.set(f.mes_referencia, f.dados));
  }
  const decimoPorAno = new Map<number, any>();
  if (anos13.length) {
    const { data } = await filtrarPorFuncionario(db.from('folha_decimo_terceiro').select('ano, fechado_em, pensao_parcela1, pensao_parcela2'), refFicha).in('ano', anos13);
    (data || []).forEach(d => decimoPorAno.set(Number(d.ano), d));
  }
  // Períodos de férias com gozo no ano do recibo.
  const periodosPorAno = new Map<string, any[]>();
  if (anosFerias.length) {
    const { data } = await filtrarPorFuncionario(db.from('folha_ferias').select('id, data_inicio_gozo, pag_fechado_em, pag_valor_pensao, status'), refFicha).not('data_inicio_gozo', 'is', null);
    (data || []).forEach(f => {
      const ano = String(f.data_inicio_gozo).slice(0, 4);
      if (!anosFerias.includes(ano) || f.status === 'CANCELADA') return;
      periodosPorAno.set(ano, [...(periodosPorAno.get(ano) || []), f]);
    });
  }

  const refsOp = (l: LeituraPensaoDoc): string[] => {
    if (l.tipo === 'HOLERITE_MENSAL') return [referenciaPensaoFolha(l.mesReferencia)];
    if (l.tipo === 'DECIMO_TERCEIRO') return [referenciaPensao13(Number(l.mesReferencia.slice(0, 4)), l.mesReferencia.endsWith('1') ? 1 : 2)];
    return (periodosPorAno.get(l.mesReferencia) || []).map(f => referenciaPensaoFerias(f.id));
  };
  const ids = p.pensoes.map(x => x.id);
  const todasRefs = leituras.flatMap(refsOp);
  const opsPorRef = new Map<string, { total: number; numeros: number[] }>();
  if (ids.length && todasRefs.length) {
    const { data: ops } = await db.from('op_ordens_pagamento').select('numero_op, total_geral, pensao_referencia')
      .in('pensao_id', ids).in('pensao_referencia', todasRefs).neq('status', 'REPROVADA');
    (ops || []).forEach(o => {
      const reg = opsPorRef.get(o.pensao_referencia) || { total: 0, numeros: [] };
      reg.total = arred(reg.total + Number(o.total_geral || 0)); reg.numeros.push(o.numero_op);
      opsPorRef.set(o.pensao_referencia, reg);
    });
  }

  const linhas: LinhaConferenciaPensao[] = [];
  for (const l of leituras) {
    const via = vias[l.tipo];
    let nosso: { total: number; detalhe: string[] } | null = null;
    let inicioGozo: string | null = null;
    if (l.tipo === 'HOLERITE_MENSAL') {
      const dados = folhaPorMes.get(l.mesReferencia);
      if (dados && via === 'EMPRESA') nosso = pensaoDescontadaNaFolha(dados);
    } else if (l.tipo === 'DECIMO_TERCEIRO') {
      const d = decimoPorAno.get(Number(l.mesReferencia.slice(0, 4)));
      if (d?.fechado_em && via === 'EMPRESA') {
        const v = Number(l.mesReferencia.endsWith('1') ? d.pensao_parcela1 : d.pensao_parcela2) || 0;
        nosso = { total: arred(v), detalhe: v > 0 ? [`Pensão no 13º (Via Empresa): ${moeda(v)}`] : [] };
      }
    } else {
      const periodos = periodosPorAno.get(l.mesReferencia) || [];
      inicioGozo = periodos[0]?.data_inicio_gozo || null;
      const fechados = periodos.filter(f => f.pag_fechado_em);
      if (fechados.length && via === 'EMPRESA') {
        const v = arred(fechados.reduce((s, f) => s + (Number(f.pag_valor_pensao) || 0), 0));
        nosso = { total: v, detalhe: fechados.map(f => `Férias de ${dataBR(f.data_inicio_gozo)} (Via Empresa): ${moeda(Number(f.pag_valor_pensao) || 0)}`) };
      }
    }
    const vig = mesVigencia(l.tipo, l.mesReferencia, inicioGozo);
    const pensaoAtiva = p.pensoes.some(x => pensaoAtivaNoMes(x, vig));
    const ops = refsOp(l).map(r => opsPorRef.get(r)).filter(Boolean) as { total: number; numeros: number[] }[];
    const op = ops.length ? { total: arred(ops.reduce((s, o) => s + o.total, 0)), numeros: ops.flatMap(o => o.numeros) } : null;

    // Só mostra pagamento em que há o que conferir.
    if (!pensaoAtiva && !(l.total && l.total > 0) && !(nosso && nosso.total > 0) && !op) continue;
    const comparado = via === 'CONTABILIDADE' ? (op ? op.total : null) : (nosso ? nosso.total : null);
    linhas.push({
      chave: `${l.tipo}:${l.mesReferencia}`,
      tipo: l.tipo, mesReferencia: l.mesReferencia, rotulo: rotuloDocPensao(l.tipo, l.mesReferencia) + (inicioGozo ? ` — gozo ${dataBR(inicioGozo)}` : ''),
      via, leitura: l, pensaoAtiva,
      nosso: nosso ? nosso.total : null,
      nossoDetalhe: nosso ? nosso.detalhe : [],
      opTotal: op ? op.total : null,
      opNumeros: op ? op.numeros : [],
      diferenca: l.total != null && comparado != null ? arred(l.total - comparado) : null,
      podeGerarOp: via === 'CONTABILIDADE' && pensaoAtiva && !op && !!l.total && l.total > 0,
    });
  }
  const ordem: Record<TipoDocPensao, number> = { HOLERITE_MENSAL: 0, DECIMO_TERCEIRO: 1, FERIAS: 2 };
  linhas.sort((a, b) => ordem[a.tipo] - ordem[b.tipo] || b.mesReferencia.localeCompare(a.mesReferencia));
  return { linhas, semColuna: false, vias };
}

// Aviso no fechamento do NOSSO pagamento (folha, 13º ou férias Via Empresa):
// só quando o documento da contabilidade já foi importado e a pensão difere.
export async function avisoConferenciaPensao(db: SupabaseClient, ref: RefFuncionario, tipo: TipoDocPensao, mesReferencia: string, descontadoAqui: number, rotulo: string): Promise<string | null> {
  try {
    const { leituras } = await leiturasPensaoContabil(db, ref, { tipos: [tipo], mesReferencia, lerPendentes: true });
    const l = leituras[0];
    if (!l || l.total == null) return null;
    if (Math.abs(l.total - descontadoAqui) < 0.01) return null;
    return `${ref.funcionarioNome}: no ${rotulo} a contabilidade descontou ${moeda(l.total)} de pensão e o nosso pagamento ${moeda(descontadoAqui)}. A OP sai com o nosso valor; confira o cadastro da pensão (⚖️) se a diferença não for esperada.`;
  } catch {
    return null;
  }
}

// Pagamento feito pela contabilidade (contrato só documental; 13º ou férias
// Via Contabilidade): a OP do beneficiário sai com o valor que a contabilidade
// descontou no documento.
export async function gerarOpPensaoPelaContabilidade(db: SupabaseClient, p: {
  ref: RefFuncionario;
  tipo: TipoDocPensao;
  mesReferencia: string;                    // 'AAAA-MM' | 'AAAA-P1' | 'AAAA'
  solicitante: { nome: string; email: string };
  reler?: boolean;
}): Promise<ResultadoOpsPensao> {
  const r = resultadoOpsVazio();
  const quem = p.ref.funcionarioNome;
  const rotuloDoc = rotuloDocPensao(p.tipo, p.mesReferencia);
  const { vias, empresaId, fichaId } = await viasDoFuncionario(db, p.ref);
  const ref: RefFuncionario = { funcionarioId: fichaId ?? p.ref.funcionarioId, funcionarioNome: quem };
  if (vias[p.tipo] !== 'CONTABILIDADE') {
    r.avisos.push(`${quem}: "${rotuloDoc}" não é pago pela contabilidade — a OP da pensão nasce ao fechar o nosso pagamento.`);
    return r;
  }
  const { data: pensoes, error } = await filtrarPorFuncionario(db.from('folha_pensao_alimenticia').select('id, descricao, beneficiario_nome, mes_inicio, mes_fim'), ref).order('id');
  if (error || !pensoes?.length) return r;

  // Referência, rótulo e vencimento da OP, como nos nossos fechamentos.
  const { data: fers } = await db.from('folha_feriados').select('*');
  const feriados = feriadosDaEmpresa(indexarFeriados(fers), empresaId);
  const ano = Number(p.mesReferencia.slice(0, 4));
  let referencia: string, rotuloPagamento: string, vencimento: string, vig: string;
  if (p.tipo === 'HOLERITE_MENSAL') {
    referencia = referenciaPensaoFolha(p.mesReferencia);
    rotuloPagamento = `Folha ${p.mesReferencia.slice(5, 7)}/${ano}`;
    vencimento = quintoDiaUtilAposCompetencia(p.mesReferencia, feriados);
    vig = p.mesReferencia;
  } else if (p.tipo === 'DECIMO_TERCEIRO') {
    const parcela = p.mesReferencia.endsWith('1') ? 1 : 2;
    referencia = referenciaPensao13(ano, parcela);
    rotuloPagamento = `13º ${ano} — ${parcela}ª parcela`;
    vencimento = vencimento13(ano, parcela, feriados);
    vig = mesVigencia(p.tipo, p.mesReferencia);
  } else {
    const { data: periodos } = await filtrarPorFuncionario(db.from('folha_ferias').select('id, data_inicio_gozo, status'), ref)
      .gte('data_inicio_gozo', `${ano}-01-01`).lte('data_inicio_gozo', `${ano}-12-31`);
    const validos = (periodos || []).filter(f => f.status !== 'CANCELADA');
    if (validos.length !== 1) {
      r.avisos.push(`${quem}: ${validos.length === 0 ? 'nenhum período de férias' : `${validos.length} períodos de férias`} com gozo em ${ano} — não dá para saber a que férias a pensão do recibo se refere. Lance a OP à mão.`);
      return r;
    }
    const f = validos[0];
    referencia = referenciaPensaoFerias(f.id);
    rotuloPagamento = `Férias ${dataBR(f.data_inicio_gozo)}`;
    vencimento = vencimentoFerias(f.data_inicio_gozo, feriados, hojeSP());
    vig = String(f.data_inicio_gozo).slice(0, 7);
  }

  const ativas = pensoes.filter(x => pensaoAtivaNoMes(x, vig));
  const ids = pensoes.map(x => x.id as number);
  const { leituras, semColuna } = await leiturasPensaoContabil(db, ref, {
    tipos: [p.tipo], mesReferencia: p.mesReferencia, lerPendentes: true,
    forcar: p.reler ? { tipo: p.tipo, mesReferencia: p.mesReferencia } : null,
  });
  if (semColuna) { r.avisos.push(`${quem}: OP da pensão não gerada. ${MSG_SQL_PENSAO_OCR}`); return r; }
  const l = leituras[0];

  let linhas: PensaoNoHolerite[] = [];
  if (ativas.length === 0) {
    // nada a gerar; gerarOpsPensao ainda avisa de OP órfã
  } else if (!l) {
    r.avisos.push(`${quem}: OP da pensão (${rotuloPagamento}) não gerada — o documento da contabilidade ainda não foi importado. Depois de importar, gere pelo quadro ⚖️ (Holerite → Bônus e Descontos).`);
    return r;
  } else if (l.erro || l.total == null) {
    r.avisos.push(`${quem}: OP da pensão (${rotuloPagamento}) não gerada — não foi possível ler o documento da contabilidade (${l.erro || 'sem leitura'}).`);
    return r;
  } else if (l.total <= 0) {
    r.avisos.push(`${quem}: o documento da contabilidade (${rotuloPagamento}) não tem desconto de pensão — OP não gerada. Confira com a contabilidade.`);
    return r;
  } else {
    const formula = (it?: PensaoLidaItem) => `Valor descontado pela contabilidade${it?.referencia ? ` (ref. ${pct(it.referencia)})` : ''}`;
    if (ativas.length === 1) {
      const a = ativas[0];
      linhas = [{ pensaoId: a.id, descricao: rotuloPensao(a), beneficiario: a.beneficiario_nome, valor: l.total, formula: formula(l.itens.length === 1 ? l.itens[0] : undefined) }];
    } else if (l.itens.length === ativas.length) {
      linhas = ativas.map((a, i) => ({ pensaoId: a.id, descricao: rotuloPensao(a), beneficiario: a.beneficiario_nome, valor: l.itens[i].valor, formula: formula(l.itens[i]) }));
    } else {
      r.avisos.push(`${quem}: ${ativas.length} pensões cadastradas e ${l.itens.length} linha(s) de pensão no documento da contabilidade (${rotuloPagamento}) — OP não gerada. Lance a OP à mão.`);
      return r;
    }
  }

  return gerarOpsPensao(db, {
    referencia, rotuloPagamento, vencimento,
    funcionario: { nome: quem, empresaId },
    linhas,
    pensaoIdsDoFuncionario: ids,
    solicitante: p.solicitante,
  });
}

// ---------------------------------------------------------------------------
// "Usar o valor descontado pela contabilidade" (pedido de 2026-12-07)
// ---------------------------------------------------------------------------
// Preenche `contabil` (chave → valor) nas pensões com a opção marcada, a partir
// dos documentos da contabilidade do funcionário (lê os pendentes). A regra
// pura em app/lib/pensaoAlimenticia.ts usa esse valor no lugar do cálculo.
// Rateio por documento: funcionário com UMA pensão fica com o total lido; com
// várias, só se o documento tiver uma linha de pensão para cada uma (na ordem
// do cadastro). Fora isso, o documento não entra e vale o cálculo normal.
export async function anexarValoresContabil<T extends Record<string, any>>(db: SupabaseClient, pensoes: T[]): Promise<T[]> {
  const comOpcao = pensoes.filter(p => p.usar_valor_contabilidade);
  if (!comOpcao.length) return pensoes;
  const chaveFunc = (p: any) => p.funcionario_id || `nome:${p.funcionario_nome}`;
  const porFunc = new Map<string, T[]>();
  pensoes.forEach(p => porFunc.set(chaveFunc(p), [...(porFunc.get(chaveFunc(p)) || []), p]));

  const contabilPorId = new Map<number, Record<string, number>>();
  for (const k of new Set(comOpcao.map(chaveFunc))) {
    const doFunc = (porFunc.get(k) || []).slice().sort((a, b) => Number(a.id) - Number(b.id));
    const ref: RefFuncionario = { funcionarioId: doFunc[0].funcionario_id || null, funcionarioNome: doFunc[0].funcionario_nome };
    try {
      const { leituras } = await leiturasPensaoContabil(db, ref, { lerPendentes: true });
      for (const l of leituras) {
        if (l.erro || l.total == null) continue;
        const chave = `${l.tipo}:${l.mesReferencia}`;
        doFunc.forEach((p, i) => {
          if (!p.usar_valor_contabilidade) return;
          const valor = doFunc.length === 1 ? l.total : (l.itens.length === doFunc.length ? l.itens[i].valor : null);
          if (valor == null) return;
          const reg = contabilPorId.get(Number(p.id)) || {};
          reg[chave] = valor;
          contabilPorId.set(Number(p.id), reg);
        });
      }
    } catch (e) {
      console.error('Pensão: falha ao ler os documentos da contabilidade de', ref.funcionarioNome, e);
    }
  }
  return pensoes.map(p => p.usar_valor_contabilidade ? { ...p, contabil: contabilPorId.get(Number(p.id)) || {} } : p);
}

// pensoesDoFuncionario (opPensao.ts) + os valores da contabilidade.
export async function pensoesComValorContabil(db: SupabaseClient, funcionarioId: string | null | undefined, funcionarioNome: string): Promise<any[]> {
  return anexarValoresContabil(db, await pensoesDoFuncionario(db, funcionarioId, funcionarioNome));
}
