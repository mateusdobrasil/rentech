'use server';

// app/admin/comercial/locais-eventos/actions.ts
// Locais de Eventos (2026-12-16) — regras em app/lib/cadastros/locaisEventos.ts.
// A busca e o "cadastrar local" também são usados de dentro do evento
// (Eventos/Feiras), então aceitam as duas rotas.
import { validarAcesso, validarAcessoAlgumaRota } from '../../../lib/serverAuth';
import { supabaseAdmin } from '../../../lib/supabase';
import { registrarLogAuditoria } from '../../../actions';
import { consultarCep } from '../../../lib/cadastros/parceiros';
import { COLUNAS_LOCAL, excluirLocal, listarLocais, salvarLocal, type DadosLocal } from '../../../lib/cadastros/locaisEventos';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/comercial/locais-eventos';
const ROTAS_USO = [ROTA, '/admin/comercial/eventos-feiras'];
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Erro.');

export async function listarLocaisAction(o: { busca?: string; incluirInativos?: boolean; pagina?: number; tamanho?: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_USO);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try { return { ok: true, info: await listarLocais(supabaseAdmin(), o) }; } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function carregarLocalAction(id: string, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_USO);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try {
    const db = supabaseAdmin();
    const { data, error } = await db.from('comercial_locais_eventos').select(COLUNAS_LOCAL).eq('id', String(id)).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { ok: false, erro: 'Local não encontrado.' };
    const { count } = await db.from('eventos_feiras').select('id', { count: 'exact', head: true }).eq('local_id', String(id));
    return { ok: true, info: { local: data, eventos: count || 0 } };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function salvarLocalAction(dados: DadosLocal, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_USO);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try {
    const r = await salvarLocal(supabaseAdmin(), dados, acesso.perfil.nome);
    registrarLogAuditoria({ usuario_nome: acesso.perfil.nome, acao: r.novo ? 'CADASTROU LOCAL DE EVENTO' : 'ALTEROU LOCAL DE EVENTO', setor: 'COMERCIAL', equipamento_nome: String(dados.nome || '').toUpperCase() + (r.eventosAtualizados ? ` (${r.eventosAtualizados} evento(s) renomeados)` : '') });
    return { ok: true, info: r };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function excluirLocalAction(id: string, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try {
    const nome = await excluirLocal(supabaseAdmin(), String(id));
    registrarLogAuditoria({ usuario_nome: acesso.perfil.nome, acao: 'EXCLUIU LOCAL DE EVENTO', setor: 'COMERCIAL', equipamento_nome: nome });
    return { ok: true };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function consultarCepLocalAction(cep: string, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_USO);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try { return { ok: true, info: await consultarCep(cep) }; } catch (e) { return { ok: false, erro: msg(e) }; }
}
