'use server';

// app/admin/comercial/eventos-feiras/actions.ts
// Cadastro de eventos/feiras (regras em app/lib/cadastros/eventos.ts).
// Desde 2026-12-16 os eventos são criados só aqui: a sincronização com o P2S
// (botão, planilha e rotina das 11h/17h) foi desligada. O local do evento vem
// do cadastro de Locais de Eventos (/admin/comercial/locais-eventos).
import { validarAcesso } from '../../../lib/serverAuth';
import { supabaseAdmin } from '../../../lib/supabase';
import { registrarLogAuditoria } from '../../../actions';
import { eventoEditavel, historicoEvento, salvarEvento, type DadosEvento } from '../../../lib/cadastros/eventos';
import { COLUNAS_LOCAL } from '../../../lib/cadastros/locaisEventos';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/comercial/eventos-feiras';

export async function carregarEventoAction(id: string, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try {
    const db = supabaseAdmin();
    const { data, error } = await db.from('eventos_feiras').select('*').eq('id', String(id)).maybeSingle();
    if (error) throw error;
    if (!data) return { ok: false, erro: 'Evento não encontrado.' };
    const e = await eventoEditavel(db, data);
    let local = null;
    if (data.local_id) {
      const { data: l } = await db.from('comercial_locais_eventos').select(COLUNAS_LOCAL).eq('id', data.local_id).maybeSingle();
      local = l || null;
    }
    return { ok: true, info: { evento: data, local, editavel: e.editavel, motivo: e.motivo } };
  } catch (e) { return { ok: false, erro: e instanceof Error ? e.message : 'Erro.' }; }
}

export async function salvarEventoAction(dados: DadosEvento, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try {
    // Devolve a pendência (evento semelhante / confirmar datas) para a tela perguntar e reenviar.
    const r = await salvarEvento(supabaseAdmin(), dados, acesso.perfil.nome);
    if (r.salvo) registrarLogAuditoria({ usuario_nome: acesso.perfil.nome, acao: r.novo ? 'CADASTROU EVENTO' : 'ALTEROU EVENTO', setor: 'COMERCIAL', equipamento_nome: `${String(dados.nome).toUpperCase()} (${dados.data_inicial})${dados.justificativa_duplicidade ? ' — havia evento semelhante' : ''}` });
    return { ok: true, info: r };
  } catch (e) { return { ok: false, erro: e instanceof Error ? e.message : 'Erro.' }; }
}

export async function historicoEventoAction(id: string, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try { return { ok: true, info: await historicoEvento(supabaseAdmin(), String(id)) }; } catch (e) { return { ok: false, erro: e instanceof Error ? e.message : 'Erro.' }; }
}
