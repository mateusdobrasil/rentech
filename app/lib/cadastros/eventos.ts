// app/lib/cadastros/eventos.ts
// Cadastro PRÓPRIO de eventos e feiras (2026-11-23). Só servidor, SEM
// checagem de acesso. Desde 2026-12-16 os eventos são criados SÓ aqui: a
// sincronização com o P2S foi desligada (histórico todo já importado) e todo
// evento é editável, inclusive os que vieram do P2S. A importação de fichas
// do P2S ainda pode trazer um evento que falte (garantirEventosPorOid, só
// insere — nunca regrava um existente).
// Local: o evento escolhe um Local de Evento cadastrado (local_id →
// comercial_locais_eventos); a coluna texto "local" guarda o nome dele para as
// telas e documentos que já leem dela (app/lib/cadastros/locaisEventos.ts).
// O status (Futuro / Em Execução / Finalizado) segue a data: a rotina diária
// recalcula com atualizarStatusEventos — antes só a sync do P2S fazia isso.
import type { supabaseAdmin } from '../supabase';
import { hojeISO, somarDias } from '../locacao/datas';
import { eventosSemelhantes, type EventoSemelhante } from './eventosDuplicidade';

type Db = ReturnType<typeof supabaseAdmin>;

export function statusDoEvento(dataInicial: string, dataFinal: string | null, hoje = hojeISO()): string {
  const fim = dataFinal || dataInicial;
  if (fim < hoje) return 'Finalizado';
  if (dataInicial <= hoje) return 'Em Execução';
  return 'Futuro';
}

/** Recalcula o status de todos os eventos pela data (rotina diária, sem P2S). */
export async function atualizarStatusEventos(db: Db): Promise<{ ok: true; info: { atualizados: number } }> {
  const hoje = hojeISO();
  let atualizados = 0;
  const upd = (status: string) => db.from('eventos_feiras').update({ status, updated_at: new Date().toISOString() });
  const rodadas = await Promise.all([
    upd('Finalizado').lt('data_final', hoje).neq('status', 'Finalizado').select('id'),
    upd('Em Execução').lte('data_inicial', hoje).gte('data_final', hoje).neq('status', 'Em Execução').select('id'),
    upd('Futuro').gt('data_inicial', hoje).neq('status', 'Futuro').select('id'),
  ]);
  for (const { data, error } of rodadas) {
    if (error) throw new Error(error.message);
    atualizados += (data || []).length;
  }
  return { ok: true, info: { atualizados } };
}

/** Sem sincronização com o P2S (2026-12-16), todo evento é editável aqui. */
export async function eventoEditavel(_db: Db, _ev: { p2s_oid?: string | null }): Promise<{ editavel: boolean; motivo: string | null }> {
  return { editavel: true, motivo: null };
}

export interface DadosEvento {
  id?: string | null;
  nome: string;
  data_inicial: string;
  data_final?: string | null;
  /** Inauguração = data inicial + esta hora (HH:MM). */
  hora_inauguracao?: string | null;
  data_desmontagem?: string | null;
  hora_desmontagem?: string | null;
  /** Local de Evento cadastrado; sem ele, mantém o texto "local" (evento antigo sem local ligado). */
  local_id?: string | null;
  local?: string | null;
  montadora?: string | null;
  promotor?: string | null;
  tipo_evento?: string | null;
  colaborador_responsavel?: string | null;
  observacoes?: string | null;
  /** O usuário respondeu "Sim" ao alerta de datas e horários da agenda operacional. */
  confirmou_datas?: boolean;
  /** Havia evento semelhante e o usuário decidiu criar/manter assim mesmo (motivo obrigatório). */
  justificativa_duplicidade?: string | null;
}

export const ALERTA_DATAS_AGENDA = 'Estas informações serão enviadas diretamente à agenda operacional e impactarão a programação logística. Confirma as datas e os horários informados?';

export type ResultadoSalvarEvento =
  | { salvo: true; id: string; novo: boolean }
  | { salvo: false; pendencia: 'DUPLICIDADE'; semelhantes: EventoSemelhante[] }
  | { salvo: false; pendencia: 'DATAS'; mensagem: string };

const txt = (v: unknown, max = 300) => { const s = String(v ?? '').trim().replace(/\s+/g, ' '); return s ? s.slice(0, max) : null; };
const dataOk = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const horaOk = (v: unknown) => /^([01]\d|2[0-3]):[0-5]\d(:\d{2})?$/.test(String(v || ''));
const hhmm = (v: unknown) => (v ? String(v).slice(0, 5) : null);
const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Campos que entram no histórico (rótulo legível). */
const CAMPOS_HISTORICO: Record<string, string> = {
  nome: 'Nome', data_inicial: 'Data inicial', data_final: 'Data final', hora_inauguracao: 'Hora da inauguração',
  data_desmontagem: 'Data da desmontagem', hora_desmontagem: 'Hora da desmontagem', local: 'Local', montadora: 'Montadora',
  promotor: 'Promotor', tipo_evento: 'Tipo', colaborador_responsavel: 'Responsável', observacoes: 'Observações',
};
const CAMPOS_AGENDA = ['data_inicial', 'data_final', 'hora_inauguracao', 'data_desmontagem', 'hora_desmontagem'];
/** Valor comparável: hora como HH:MM, o resto como texto. */
const comparavel = (campo: string, v: unknown) => String((campo.startsWith('hora_') ? hhmm(v) : v) ?? '');

export async function salvarEvento(db: Db, d: DadosEvento, usuario: string): Promise<ResultadoSalvarEvento> {
  const nome = txt(d.nome, 200)?.toUpperCase();
  if (!nome) throw new Error('Informe o nome do evento.');
  if (!dataOk(d.data_inicial)) throw new Error('Informe a data inicial (inauguração).');
  const fim = dataOk(d.data_final) ? String(d.data_final) : d.data_inicial;
  if (fim < d.data_inicial) throw new Error(`As datas parecem invertidas: a data final (${br(fim)}) é anterior à inicial (${br(d.data_inicial)}). Corrija antes de salvar.`);
  if (!horaOk(d.hora_inauguracao)) throw new Error('Informe a hora da inauguração.');
  if (!dataOk(d.data_desmontagem)) throw new Error('Informe a data da desmontagem.');
  if (!horaOk(d.hora_desmontagem)) throw new Error('Informe a hora da desmontagem.');
  const desm = String(d.data_desmontagem);
  if (desm < fim) throw new Error(`A desmontagem (${br(desm)}) não pode ser antes do fim do evento (${br(fim)}).`);
  if (desm > somarDias(fim, 30)) throw new Error(`A desmontagem (${br(desm)}) está mais de 30 dias depois do fim do evento (${br(fim)}). Confira a data.`);

  let atual: any = null;
  if (d.id) {
    const { data, error } = await db.from('eventos_feiras').select('*').eq('id', d.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('Evento não encontrado.');
    atual = data;
  }

  let localId: string | null = null;
  let localNome = txt(d.local, 200)?.toUpperCase() || null;
  if (d.local_id) {
    const { data: l, error: eL } = await db.from('comercial_locais_eventos').select('id, nome').eq('id', String(d.local_id)).maybeSingle();
    if (eL) throw new Error(eL.message);
    if (!l) throw new Error('Local de evento não encontrado.');
    localId = l.id as string; localNome = l.nome as string;
  }

  const linha: Record<string, any> = {
    nome, data_inicial: d.data_inicial, data_final: fim, status: statusDoEvento(d.data_inicial, fim),
    hora_inauguracao: hhmm(d.hora_inauguracao), data_desmontagem: desm, hora_desmontagem: hhmm(d.hora_desmontagem),
    local_id: localId, local: localNome, montadora: txt(d.montadora, 120)?.toUpperCase() || null,
    promotor: txt(d.promotor, 120)?.toUpperCase() || null, tipo_evento: txt(d.tipo_evento, 60),
    colaborador_responsavel: txt(d.colaborador_responsavel, 120), observacoes: txt(d.observacoes, 2000),
    updated_at: new Date().toISOString(),
  };

  // 1) duplicidade: alerta enquanto o usuário não justificar a criação/manutenção
  const precisaChecar = !atual || ['nome', 'data_inicial', 'data_final', 'local'].some(c => String(atual[c] ?? '') !== String(linha[c] ?? ''));
  const semelhantes = precisaChecar ? await eventosSemelhantes(db, { id: d.id, nome, data_inicial: d.data_inicial, data_final: fim, local_id: localId, local: localNome, promotor: linha.promotor, montadora: linha.montadora }) : [];
  const justificativa = txt(d.justificativa_duplicidade, 500);
  if (semelhantes.length && (!justificativa || justificativa.length < 10)) return { salvo: false, pendencia: 'DUPLICIDADE', semelhantes };

  // 2) datas e horários da agenda: confirmação obrigatória ao criar ou ao mudar
  const mudouAgenda = !atual || CAMPOS_AGENDA.some(c => comparavel(c, atual[c]) !== comparavel(c, linha[c]));
  if (mudouAgenda && !d.confirmou_datas) return { salvo: false, pendencia: 'DATAS', mensagem: ALERTA_DATAS_AGENDA };
  if (mudouAgenda) { linha.datas_confirmadas_por = usuario; linha.datas_confirmadas_em = new Date().toISOString(); }

  // nome + data inicial idênticos continua barrado (chave da tabela)
  let qDup = db.from('eventos_feiras').select('id').eq('nome', nome).eq('data_inicial', d.data_inicial).limit(1);
  if (d.id) qDup = qDup.neq('id', d.id);
  const { data: dup } = await qDup;
  if (dup?.length) throw new Error('Já existe um evento com este nome e esta data inicial. Use o cadastro existente.');

  // histórico: o que mudou
  const alteracoes: Record<string, { de: any; para: any }> = {};
  for (const c of Object.keys(CAMPOS_HISTORICO)) {
    const antes = atual ? (c.startsWith('hora_') ? hhmm(atual[c]) : atual[c] ?? null) : null;
    const depois = linha[c] ?? null;
    if (comparavel(c, antes) !== comparavel(c, depois)) alteracoes[CAMPOS_HISTORICO[c]] = { de: antes, para: depois };
  }

  let id: string;
  if (atual) {
    if (!Object.keys(alteracoes).length) return { salvo: true, id: atual.id, novo: false };
    const { error } = await db.from('eventos_feiras').update({ ...linha, atualizado_por: usuario }).eq('id', atual.id);
    if (error) throw new Error(error.message);
    id = atual.id;
  } else {
    const { data, error } = await db.from('eventos_feiras').insert({ id: crypto.randomUUID(), ...linha, criado_por: usuario, atualizado_por: usuario }).select('id').single();
    if (error) throw new Error(error.message);
    id = data.id as string;
  }
  const { error: eH } = await db.from('eventos_feiras_historico').insert({
    evento_id: id, acao: atual ? 'ALTEROU' : 'CADASTROU', usuario, alteracoes,
    datas_confirmadas: mudouAgenda,
    semelhantes: semelhantes.length ? semelhantes.map(x => ({ id: x.id, nome: x.nome, data_inicial: x.data_inicial, data_final: x.data_final, motivos: x.motivos })) : null,
    justificativa_duplicidade: semelhantes.length ? justificativa : null,
  });
  if (eH) console.error('[eventos] histórico não gravado:', eH.message);
  return { salvo: true, id, novo: !atual };
}

export async function historicoEvento(db: Db, id: string) {
  const { data, error } = await db.from('eventos_feiras_historico').select('acao, usuario, alteracoes, datas_confirmadas, semelhantes, justificativa_duplicidade, criado_em')
    .eq('evento_id', id).order('criado_em', { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  return data || [];
}
