// app/lib/locacao/checklistCorporativo.ts
// Checklist do EVENTO CORPORATIVO (pedido do usuário, 2026-12-16): ao criar o
// orçamento a ficha pergunta se é evento corporativo; se for, estes itens são
// obrigatórios para "Aprovar e reservar". Funções puras (servidor e navegador).
// Mora em locacao_fichas_reserva.evento_corporativo (null = não respondido)
// e .checklist_corporativo (jsonb).

export type Responsavel = 'RENTECH' | 'CLIENTE' | 'MONTADORA' | 'TERCEIRO' | 'NAO_SE_APLICA';
export type CobrancaTestes = 'COBRADO' | 'CORTESIA' | 'INCLUSO';

export const RESPONSAVEIS: { v: Responsavel; rotulo: string }[] = [
  { v: 'RENTECH', rotulo: 'Rentech' },
  { v: 'CLIENTE', rotulo: 'Cliente' },
  { v: 'MONTADORA', rotulo: 'Montadora' },
  { v: 'TERCEIRO', rotulo: 'Terceiro' },
  { v: 'NAO_SE_APLICA', rotulo: 'Não se aplica' },
];
export const COBRANCAS_TESTES: { v: CobrancaTestes; rotulo: string }[] = [
  { v: 'COBRADO', rotulo: 'Cobrado' },
  { v: 'CORTESIA', rotulo: 'Cortesia' },
  { v: 'INCLUSO', rotulo: 'Incluso no orçamento' },
];

export interface ItemResponsavel { resp: Responsavel | null; nome: string; obs: string }
export interface ChecklistCorporativo {
  art_eletrica: ItemResponsavel;
  art_estrutural: ItemResponsavel;
  estrutura: ItemResponsavel;
  acabamento: ItemResponsavel;
  tecnicos: { qtd: number | null; obs: string };
  descarga: { texto: string };
  carregadores: { precisa: boolean | null; qtd: number | null; obs: string };
  inauguracao: { data: string; hora: string; obs: string };
  testes: { precisa: boolean | null; data: string; cobranca: CobrancaTestes | null; valor: number | null; obs: string };
}

const resp0 = (): ItemResponsavel => ({ resp: null, nome: '', obs: '' });
export const checklistVazio = (): ChecklistCorporativo => ({
  art_eletrica: resp0(), art_estrutural: resp0(), estrutura: resp0(), acabamento: resp0(),
  tecnicos: { qtd: null, obs: '' },
  descarga: { texto: '' },
  carregadores: { precisa: null, qtd: null, obs: '' },
  inauguracao: { data: '', hora: '', obs: '' },
  testes: { precisa: null, data: '', cobranca: null, valor: null, obs: '' },
});

const s = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);
const numOuNull = (v: unknown) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const boolOuNull = (v: unknown) => (v === true || v === false ? v : null);
const dataOk = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`));
const horaOk = (h: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
const umDe = <T extends string>(v: unknown, lista: { v: T }[]) => (lista.some(x => x.v === v) ? (v as T) : null);

/** Normaliza o que veio do navegador/banco (campos faltando viram vazios). */
export function normalizarChecklist(bruto: unknown): ChecklistCorporativo {
  const b = (bruto && typeof bruto === 'object' ? bruto : {}) as any;
  const r = (x: any): ItemResponsavel => ({ resp: umDe(x?.resp, RESPONSAVEIS), nome: s(x?.nome, 160), obs: s(x?.obs) });
  return {
    art_eletrica: r(b.art_eletrica), art_estrutural: r(b.art_estrutural), estrutura: r(b.estrutura), acabamento: r(b.acabamento),
    tecnicos: { qtd: numOuNull(b.tecnicos?.qtd), obs: s(b.tecnicos?.obs) },
    descarga: { texto: s(b.descarga?.texto, 1000) },
    carregadores: { precisa: boolOuNull(b.carregadores?.precisa), qtd: numOuNull(b.carregadores?.qtd), obs: s(b.carregadores?.obs) },
    inauguracao: { data: s(b.inauguracao?.data, 10), hora: s(b.inauguracao?.hora, 5), obs: s(b.inauguracao?.obs) },
    testes: { precisa: boolOuNull(b.testes?.precisa), data: s(b.testes?.data, 10), cobranca: umDe(b.testes?.cobranca, COBRANCAS_TESTES), valor: numOuNull(b.testes?.valor), obs: s(b.testes?.obs) },
  };
}

/** O que falta preencher. Vazio = pode aprovar. */
export function pendenciasChecklist(c: ChecklistCorporativo): string[] {
  const p: string[] = [];
  const art = (x: ItemResponsavel, rot: string) => {
    if (!x.resp) p.push(`${rot}: quem fornece`);
    else if (x.resp !== 'NAO_SE_APLICA' && !x.nome) p.push(`${rot}: nome do engenheiro / CREA`);
  };
  const resp = (x: ItemResponsavel, rot: string) => {
    if (!x.resp) p.push(`${rot}: responsável`);
    else if ((x.resp === 'MONTADORA' || x.resp === 'TERCEIRO') && !x.nome) p.push(`${rot}: nome da empresa responsável`);
  };
  art(c.art_eletrica, 'ART elétrica');
  art(c.art_estrutural, 'ART estrutural');
  resp(c.estrutura, 'Responsabilidade pela estrutura');
  resp(c.acabamento, 'Responsabilidade pelo acabamento');
  if (c.tecnicos.qtd === null || c.tecnicos.qtd < 0 || !Number.isInteger(c.tecnicos.qtd)) p.push('Quantidade mínima de técnicos');
  if (c.descarga.texto.length < 3) p.push('Estacionamento e local de descarga');
  if (c.carregadores.precisa === null) p.push('Carregadores: precisa ou não');
  else if (c.carregadores.precisa && !(c.carregadores.qtd && c.carregadores.qtd >= 1 && Number.isInteger(c.carregadores.qtd))) p.push('Carregadores: quantidade');
  if (!dataOk(c.inauguracao.data)) p.push('Inauguração: data');
  if (!horaOk(c.inauguracao.hora)) p.push('Inauguração: horário');
  if (c.testes.precisa === null) p.push('Testes prévios: precisa ou não');
  else if (c.testes.precisa) {
    if (!dataOk(c.testes.data)) p.push('Testes prévios: data');
    if (!c.testes.cobranca) p.push('Testes prévios: cobrança');
    else if (c.testes.cobranca === 'COBRADO' && !(c.testes.valor && c.testes.valor > 0)) p.push('Testes prévios: valor cobrado');
  }
  return p;
}

export const TOTAL_ITENS_CHECKLIST = 8;

const rotResp = (r: Responsavel | null) => RESPONSAVEIS.find(x => x.v === r)?.rotulo || '—';
const br = (d: string) => (dataOk(d) ? d.split('-').reverse().join('/') : '—');
const moeda = (v: number | null) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Linhas "rótulo: valor" para proposta, contrato e OS. */
export function linhasChecklist(c: ChecklistCorporativo): { rotulo: string; valor: string }[] {
  const comNome = (x: ItemResponsavel) => [rotResp(x.resp), x.resp !== 'NAO_SE_APLICA' ? x.nome : '', x.obs].filter(Boolean).join(' — ');
  return [
    { rotulo: 'ART — engenheiro elétrico', valor: comNome(c.art_eletrica) },
    { rotulo: 'ART — engenheiro estrutural', valor: comNome(c.art_estrutural) },
    { rotulo: 'Responsabilidade pela estrutura', valor: comNome(c.estrutura) },
    { rotulo: 'Responsabilidade pelo acabamento', valor: comNome(c.acabamento) },
    { rotulo: 'Quantidade mínima de técnicos', valor: [c.tecnicos.qtd ?? '—', c.tecnicos.obs].filter(x => x !== '').join(' — ') },
    { rotulo: 'Estacionamento e local de descarga', valor: c.descarga.texto || '—' },
    { rotulo: 'Carregadores', valor: c.carregadores.precisa === null ? '—' : c.carregadores.precisa ? [`Sim, ${c.carregadores.qtd ?? '?'}`, c.carregadores.obs].filter(Boolean).join(' — ') : ['Não', c.carregadores.obs].filter(Boolean).join(' — ') },
    { rotulo: 'Inauguração', valor: [`${br(c.inauguracao.data)} às ${c.inauguracao.hora || '—'}`, c.inauguracao.obs].filter(Boolean).join(' — ') },
    { rotulo: 'Testes prévios', valor: c.testes.precisa === null ? '—' : !c.testes.precisa ? ['Não', c.testes.obs].filter(Boolean).join(' — ')
      : [`Sim, em ${br(c.testes.data)}`, c.testes.cobranca === 'COBRADO' ? `cobrado ${moeda(c.testes.valor)}` : COBRANCAS_TESTES.find(x => x.v === c.testes.cobranca)?.rotulo.toLowerCase(), c.testes.obs].filter(Boolean).join(' — ') },
  ];
}

/** "18/03 09:00" para cartões curtos (Agenda, Expedição). */
export const inauguracaoCurta = (c: ChecklistCorporativo) => (dataOk(c.inauguracao.data) ? `${br(c.inauguracao.data).slice(0, 5)}${c.inauguracao.hora ? ` ${c.inauguracao.hora}` : ''}` : '');
