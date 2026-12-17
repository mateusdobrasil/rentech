'use server';

// app/admin/agenda/actions.ts
// Agenda da operação (2026-12-16): fichas de reserva APROVADAS (reservada, em
// locação ou finalizada) com o dia da entrega, o período do evento e o dia da
// retirada, para a tela grande da operação. Só leitura.
//
// Datas (regra do usuário, 2026-12-16): valem as datas informadas na OS.
// Sem montagem informada, ela é 2 dias antes do início do evento; sem
// desmontagem, ela é no fim do evento. Sem saída, sai na montagem; sem
// retorno, volta na desmontagem. Data deduzida aparece como "estimada".
// Desde 2026-12-16 o EVENTO traz inauguração e desmontagem com data e hora
// (confirmadas no cadastro do evento): a desmontagem do evento vale para a OS
// que não informou a dela, e o cartão mostra os horários.

import { supabaseAdmin } from '../../lib/supabase';
import { inauguracaoCurta, normalizarChecklist } from '../../lib/locacao/checklistCorporativo';
import { validarAcesso, obterEmpresasPermitidas } from '../../lib/serverAuth';
import { buscarTodasPaginas } from '../../lib/paginacao';
import { dataValida, diasInclusivos, somarDias, hojeISO } from '../../lib/locacao/datas';

const ROTA = '/admin/agenda';
const STATUS_APROVADOS = ['RESERVADA', 'EM_LOCACAO', 'FINALIZADA'];
const MAX_DIAS_JANELA = 62;
/** Folga para achar fichas cuja saída vem antes do início (ou a volta depois do fim). */
const FOLGA_DIAS = 15;
export type StatusFichaAgenda = 'RESERVADA' | 'EM_LOCACAO' | 'FINALIZADA';

export interface FichaAgenda {
  id: number;
  numero: string;
  status: StatusFichaAgenda;
  empresa_id: number;
  cliente: string;
  evento: string; // chave do grupo (evento ou a própria ficha)
  entrega: string;
  entrega_estimada: boolean;
  montagem: string;
  desmontagem: string;
  inicio: string;
  fim: string;
  retirada: string;
  retirada_estimada: boolean;
  longa: boolean;
  /** Evento corporativo (checklist da ficha) e a inauguração curta "18/03 09:00". */
  corporativo: boolean;
  inauguracao: string;
}

export interface EventoAgenda {
  chave: string;
  nome: string;
  local: string | null;
  responsavel: string | null;
  /** Do cadastro do evento: "18/03 09:00". */
  inauguracao?: string;
  desmontagem?: string;
  checklists: { numero: number; status: string }[];
}

export interface DadosAgenda {
  hoje: string;
  inicio: string;
  fim: string;
  empresas: { id: number; nome: string }[];
  fichas: FichaAgenda[];
  eventos: Record<string, EventoAgenda>;
  atualizado_em: string;
}

type Resultado = { ok: true; dados: DadosAgenda } | { ok: false; erro: string };

/** Montagem sem data informada: 2 dias antes do início do evento. */
const DIAS_MONTAGEM_PADRAO = 2;
/** Período de evento maior que isso é locação longa: não conta como "evento rolando". */
const LONGA_DIAS = 31;

export async function agendaOperacaoAction(accessToken: string, args: { inicio: string; fim: string; empresaId?: number | null }): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const { inicio, fim } = args;
  if (!dataValida(inicio) || !dataValida(fim) || fim < inicio) return { ok: false, erro: 'Período inválido.' };
  if (diasInclusivos(inicio, fim) > MAX_DIAS_JANELA) return { ok: false, erro: `O período pode ter no máximo ${MAX_DIAS_JANELA} dias.` };

  try {
    const db = supabaseAdmin();
    const permitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { data: emps } = await db.from('empresas').select('id, nome, nome_curto').eq('ativo', true).order('id');
    const empresas = ((emps || []) as any[])
      .filter(e => permitidas === null || permitidas.includes(e.id))
      .map(e => ({ id: e.id as number, nome: String(e.nome_curto || e.nome || '').trim() }));
    const hoje = hojeISO();
    const base: DadosAgenda = { hoje, inicio, fim, empresas, fichas: [], eventos: {}, atualizado_em: new Date().toISOString() };
    let ids = empresas.map(e => e.id);
    if (args.empresaId) ids = ids.filter(id => id === args.empresaId);
    if (!ids.length) return { ok: true, dados: base };

    // evento_corporativo/checklist_corporativo só existem depois do SQL locacao_evento_corporativo.sql
    const temCorp = !(await db.from('locacao_fichas_reserva').select('evento_corporativo').limit(1)).error;
    const colunas = 'id, status, empresa_id, parceiro_id, evento_id, origem, p2s_numero, local_entrega, data_saida, data_montagem, data_inicio, data_fim, data_desmontagem, data_retorno'
      + (temCorp ? ', evento_corporativo, checklist_corporativo' : '');
    // Janela larga no banco; o recorte exato (entrega/retirada/evento no período) é feito abaixo.
    const { data: noPeriodo, error } = await buscarTodasPaginas<any>((de, ate) => db.from('locacao_fichas_reserva').select(colunas)
      .in('status', STATUS_APROVADOS).in('empresa_id', ids)
      .lte('data_inicio', somarDias(fim, FOLGA_DIAS)).gte('data_fim', somarDias(inicio, -FOLGA_DIAS))
      .order('id').range(de, ate));
    if (error) throw error;
    // Material que deveria ter voltado e ainda está em locação, sem limite de idade (segue preso até a baixa).
    let atrasadas: any[] = [];
    if (inicio <= hoje && hoje <= fim) {
      const r = await db.from('locacao_fichas_reserva').select(colunas)
        .eq('status', 'EM_LOCACAO').in('empresa_id', ids)
        .lt('data_fim', hoje).order('data_fim', { ascending: false }).limit(1000);
      if (r.error) throw r.error;
      atrasadas = r.data || [];
    }
    const vistas = new Map<number, any>();
    for (const f of [...(noPeriodo || []), ...atrasadas]) vistas.set(f.id, f);

    const fichas: FichaAgenda[] = [];
    const brutas: any[] = [];
    for (const f of vistas.values()) {
      if (!dataValida(f.data_inicio)) continue;
      const fimEv = dataValida(f.data_fim) && f.data_fim >= f.data_inicio ? f.data_fim : f.data_inicio;
      const montagem = dataValida(f.data_montagem) ? f.data_montagem : somarDias(f.data_inicio, -DIAS_MONTAGEM_PADRAO);
      const desmontagem = dataValida(f.data_desmontagem) ? f.data_desmontagem : fimEv;
      const entrega = dataValida(f.data_saida) ? f.data_saida : montagem;
      const retirada = dataValida(f.data_retorno) ? f.data_retorno : desmontagem;
      const saidaReal = dataValida(f.data_saida) || dataValida(f.data_montagem);
      const voltaReal = dataValida(f.data_retorno) || dataValida(f.data_desmontagem);
      const atrasada = f.status === 'EM_LOCACAO' && retirada < hoje;
      const toca = (entrega >= inicio && entrega <= fim) || (retirada >= inicio && retirada <= fim) || (f.data_inicio <= fim && fimEv >= inicio) || atrasada;
      if (!toca) continue;
      brutas.push(f);
      fichas.push({
        id: f.id,
        numero: f.p2s_numero ? String(f.p2s_numero) : `FR-${String(f.id).padStart(5, '0')}`,
        status: f.status,
        empresa_id: f.empresa_id,
        cliente: '',
        evento: f.evento_id ? `e:${f.evento_id}` : `f:${f.id}`,
        entrega, entrega_estimada: !saidaReal, montagem, desmontagem,
        inicio: f.data_inicio, fim: fimEv,
        retirada, retirada_estimada: !voltaReal,
        longa: diasInclusivos(f.data_inicio, fimEv) > LONGA_DIAS,
        corporativo: !!f.evento_corporativo,
        inauguracao: f.evento_corporativo ? inauguracaoCurta(normalizarChecklist(f.checklist_corporativo)) : '',
      });
    }
    if (!fichas.length) return { ok: true, dados: base };

    // Clientes
    const parceiroIds = [...new Set(brutas.map(f => f.parceiro_id).filter(Boolean))];
    const nomes = new Map<number, string>();
    for (let i = 0; i < parceiroIds.length; i += 300) {
      const { data } = await db.from('parceiros').select('id, nome_exibicao, nome_completo').in('id', parceiroIds.slice(i, i + 300));
      for (const p of (data || []) as any[]) nomes.set(p.id, String(p.nome_exibicao || p.nome_completo || '').trim());
    }
    const porId = new Map(brutas.map(f => [f.id, f]));
    for (const f of fichas) f.cliente = nomes.get(porId.get(f.id)?.parceiro_id) || '—';

    // Eventos + checklists da Expedição ligados ao evento
    const eventoIds = [...new Set(brutas.map(f => f.evento_id).filter(Boolean))];
    const eventosBanco = new Map<string, any>();
    const colsEv = 'id, nome, local, colaborador_responsavel, p2s_oid';
    for (let i = 0; i < eventoIds.length; i += 200) {
      const lote = eventoIds.slice(i, i + 200);
      let r: any = await db.from('eventos_feiras').select(`${colsEv}, data_inicial, hora_inauguracao, data_desmontagem, hora_desmontagem`).in('id', lote);
      if (r.error) r = await db.from('eventos_feiras').select(colsEv).in('id', lote); // antes do SQL eventos_feiras_validacao
      for (const e of (r.data || []) as any[]) eventosBanco.set(e.id, e);
    }
    // Desmontagem do evento para a OS que não informou a dela
    for (const f of fichas) {
      const b = porId.get(f.id);
      const ev = b?.evento_id ? eventosBanco.get(b.evento_id) : null;
      if (!ev || !dataValida(ev.data_desmontagem) || dataValida(b.data_desmontagem)) continue;
      f.desmontagem = ev.data_desmontagem;
      if (!dataValida(b.data_retorno)) f.retirada = ev.data_desmontagem;
    }
    const oids = [...eventosBanco.values()].map(e => e.p2s_oid).filter(Boolean);
    const checklistsPorOid = new Map<string, { numero: number; status: string }[]>();
    for (let i = 0; i < oids.length; i += 200) {
      const { data } = await db.from('checklists').select('numero, status, evento_p2s_oid').in('evento_p2s_oid', oids.slice(i, i + 200));
      for (const c of (data || []) as any[]) {
        const l = checklistsPorOid.get(c.evento_p2s_oid) || [];
        l.push({ numero: c.numero, status: c.status });
        checklistsPorOid.set(c.evento_p2s_oid, l);
      }
    }

    const eventos: Record<string, EventoAgenda> = {};
    for (const f of fichas) {
      if (eventos[f.evento]) continue;
      const b = porId.get(f.id);
      const ev = b?.evento_id ? eventosBanco.get(b.evento_id) : null;
      eventos[f.evento] = ev
        ? { chave: f.evento, nome: String(ev.nome || '').trim() || f.cliente, local: (ev.local || '').trim() || b.local_entrega || null, responsavel: ev.colaborador_responsavel || null,
            inauguracao: ev.hora_inauguracao && dataValida(ev.data_inicial) ? `${ev.data_inicial.slice(8, 10)}/${ev.data_inicial.slice(5, 7)} ${String(ev.hora_inauguracao).slice(0, 5)}` : undefined,
            desmontagem: ev.hora_desmontagem && dataValida(ev.data_desmontagem) ? `${ev.data_desmontagem.slice(8, 10)}/${ev.data_desmontagem.slice(5, 7)} ${String(ev.hora_desmontagem).slice(0, 5)}` : undefined,
            checklists: (ev.p2s_oid ? checklistsPorOid.get(ev.p2s_oid) || [] : []).sort((a, c) => a.numero - c.numero) }
        : { chave: f.evento, nome: f.cliente, local: b?.local_entrega || null, responsavel: null, checklists: [] };
    }
    // Evento sem nome cadastrado: o local de entrega mais comum ajuda a achar
    for (const f of fichas) if (!eventos[f.evento].local && porId.get(f.id)?.local_entrega) eventos[f.evento].local = porId.get(f.id).local_entrega;

    return { ok: true, dados: { ...base, fichas, eventos } };
  } catch (e: any) {
    console.error('[agenda] erro:', e);
    return { ok: false, erro: 'Não foi possível carregar a agenda. Tente de novo em instantes.' };
  }
}
