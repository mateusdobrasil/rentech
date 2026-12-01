'use server';

// app/admin/parametros/permissoes/actions-ordem-hubs.ts
// Aba "Ordem dos Hubs" de Parâmetros → Permissões (2026-12-01): grava a ordem
// dos cartões de cada hub em parametros_hub_ordem
// (.sql/Pendentes/parametros_hub_ordem.sql). Só páginas que existem no hub
// (app/admin/hubsCatalogo.ts) são aceitas.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { HUBS } from '../../hubsCatalogo';

type Resultado = { ok: boolean; erro?: string; info?: any };
const ROTA = '/admin/parametros/permissoes';
const AVISO_SQL = 'Falta rodar o SQL parametros_hub_ordem.sql para salvar a ordem dos hubs.';
const semTabela = (m: string) => /parametros_hub_ordem/.test(m);

/** Ordem salva de todos os hubs: { '/admin/rh': { '/admin/rh/funcionario': 1, ... } } */
export async function listarOrdemHubsAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const { data, error } = await supabaseAdmin().from('parametros_hub_ordem').select('hub, endereco_route, ordem, atualizado_por, atualizado_em');
  if (error) return { ok: false, erro: semTabela(error.message) ? AVISO_SQL : error.message, info: { semSql: semTabela(error.message) } };
  const ordem: Record<string, Record<string, number>> = {};
  const ultimaMudanca: Record<string, { por: string | null; em: string }> = {};
  (data || []).forEach((r: any) => {
    (ordem[r.hub] ||= {})[r.endereco_route] = r.ordem;
    if (!ultimaMudanca[r.hub] || r.atualizado_em > ultimaMudanca[r.hub].em) ultimaMudanca[r.hub] = { por: r.atualizado_por, em: r.atualizado_em };
  });
  return { ok: true, info: { ordem, ultimaMudanca } };
}

/** Salva a ordem de um hub (lista de rotas na ordem desejada). */
export async function salvarOrdemHubAction(payload: { hub: string; rotas: string[] }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const hub = HUBS.find(h => h.rota === payload.hub);
  if (!hub) return { ok: false, erro: 'Hub desconhecido.' };
  const doHub = new Set(hub.modulos.map(m => m.link));
  const rotas = [...new Set((payload.rotas || []).filter(r => doHub.has(r)))];
  // o que faltar na lista (não deveria) entra no fim, na ordem padrão
  hub.modulos.forEach(m => { if (!rotas.includes(m.link)) rotas.push(m.link); });

  const db = supabaseAdmin();
  const agora = new Date().toISOString();
  const linhas = rotas.map((endereco_route, i) => ({ hub: hub.rota, endereco_route, ordem: i + 1, atualizado_por: acesso.perfil.nome, atualizado_em: agora }));
  const { error: eDel } = await db.from('parametros_hub_ordem').delete().eq('hub', hub.rota);
  if (eDel) return { ok: false, erro: semTabela(eDel.message) ? AVISO_SQL : eDel.message };
  const { error } = await db.from('parametros_hub_ordem').insert(linhas);
  if (error) return { ok: false, erro: semTabela(error.message) ? AVISO_SQL : error.message };
  registrarLogAuditoria({ usuario_nome: acesso.perfil.nome, acao: `REORDENOU OS CARTÕES DO HUB ${hub.nome.toUpperCase()}`, setor: 'PARAMETROS' });
  return { ok: true };
}

/** Volta o hub para a ordem padrão (apaga a ordem salva). */
export async function restaurarOrdemHubAction(payload: { hub: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const hub = HUBS.find(h => h.rota === payload.hub);
  if (!hub) return { ok: false, erro: 'Hub desconhecido.' };
  const { error } = await supabaseAdmin().from('parametros_hub_ordem').delete().eq('hub', hub.rota);
  if (error) return { ok: false, erro: semTabela(error.message) ? AVISO_SQL : error.message };
  registrarLogAuditoria({ usuario_nome: acesso.perfil.nome, acao: `RESTAUROU A ORDEM PADRÃO DO HUB ${hub.nome.toUpperCase()}`, setor: 'PARAMETROS' });
  return { ok: true };
}
