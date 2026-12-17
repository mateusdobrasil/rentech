'use server';

// Suspensões do rodízio municipal de SP (frota_rodizio_suspensoes), usadas pelo
// aviso de rodízio do checklist de saída (app/lib/rodizioSP.ts). Ex.: a
// Prefeitura suspende o rodízio de CARROS no fim de ano (21/12/2026 a
// 08/01/2027), mas o de caminhões continua (inclui_caminhoes = false).
// Gerenciado em "Gerenciar Frota" (/admin/operacional/frota/controle).
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcessoAlgumaRota } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';

const ROTAS = ['/admin/operacional/frota/controle'];

export type SuspensaoRodizio = { id: string; data_inicio: string; data_fim: string; inclui_caminhoes: boolean; descricao: string | null; criado_por: string | null };
type Resultado<T = undefined> = { ok: true; info: T } | { ok: false; erro: string };

const dataValida = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

export async function listarSuspensoesRodizioAction(accessToken: string): Promise<Resultado<SuspensaoRodizio[]>> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const { data, error } = await supabaseAdmin().from('frota_rodizio_suspensoes')
    .select('id, data_inicio, data_fim, inclui_caminhoes, descricao, criado_por').order('data_inicio', { ascending: false }).limit(50);
  if (error) return { ok: false, erro: error.message };
  return { ok: true, info: (data || []) as SuspensaoRodizio[] };
}

export async function salvarSuspensaoRodizioAction(accessToken: string, p: { dataInicio: string; dataFim: string; incluiCaminhoes: boolean; descricao: string }): Promise<Resultado<null>> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  if (!dataValida(p.dataInicio) || !dataValida(p.dataFim)) return { ok: false, erro: 'Informe as datas de início e fim.' };
  if (p.dataFim < p.dataInicio) return { ok: false, erro: 'A data final é anterior à inicial.' };
  const usuario = acesso.perfil.nome.toUpperCase();
  const { error } = await supabaseAdmin().from('frota_rodizio_suspensoes').insert([{
    data_inicio: p.dataInicio, data_fim: p.dataFim, inclui_caminhoes: !!p.incluiCaminhoes,
    descricao: p.descricao.trim() || null, criado_por: usuario,
  }]);
  if (error) return { ok: false, erro: error.message };
  registrarLogAuditoria({ usuario_nome: usuario, acao: 'CADASTROU SUSPENSÃO DO RODÍZIO', setor: 'OPERACIONAL', equipamento_nome: `${p.dataInicio} a ${p.dataFim}${p.incluiCaminhoes ? ' (inclui caminhões)' : ''}` });
  return { ok: true, info: null };
}

export async function excluirSuspensaoRodizioAction(accessToken: string, id: string): Promise<Resultado<null>> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  const { data: s } = await db.from('frota_rodizio_suspensoes').select('data_inicio, data_fim').eq('id', id).maybeSingle();
  const { error } = await db.from('frota_rodizio_suspensoes').delete().eq('id', id);
  if (error) return { ok: false, erro: error.message };
  registrarLogAuditoria({ usuario_nome: acesso.perfil.nome.toUpperCase(), acao: 'EXCLUIU SUSPENSÃO DO RODÍZIO', setor: 'OPERACIONAL', equipamento_nome: s ? `${s.data_inicio} a ${s.data_fim}` : id });
  return { ok: true, info: null };
}
