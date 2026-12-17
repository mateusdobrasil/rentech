'use server';

// app/admin/estoque/marcas/actions.ts
// Cadastro próprio de marcas (2026-12-17), sem o P2S. Regras em
// app/lib/cadastros/marcas.ts.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { listarMarcas, criarMarca, ativarMarca, cadastrarMarcasDosProdutos } from '../../../lib/cadastros/marcas';

const ROTA = '/admin/estoque/marcas';
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mesmo formato de retorno das outras actions
type Resultado = { ok: boolean; erro?: string; info?: any };
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado.');
const log = (usuario: string, acao: string, detalhe: string) => registrarLogAuditoria({ usuario_nome: usuario, acao, setor: 'ESTOQUE', equipamento_nome: detalhe });

export async function listarMarcasAction(accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try { return { ok: true, info: await listarMarcas(supabaseAdmin()) }; } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function criarMarcaAction(nome: string, accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    const r = await criarMarca(supabaseAdmin(), nome, v.perfil.nome);
    log(v.perfil.nome, 'CADASTROU MARCA', r.nome);
    return { ok: true, info: r };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function ativarMarcaAction(id: number, ativo: boolean, accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    await ativarMarca(supabaseAdmin(), Number(id), !!ativo);
    log(v.perfil.nome, ativo ? 'REATIVOU MARCA' : 'INATIVOU MARCA', `#${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function cadastrarMarcasDosProdutosAction(accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    const n = await cadastrarMarcasDosProdutos(supabaseAdmin(), v.perfil.nome);
    if (n) log(v.perfil.nome, 'CADASTROU MARCAS DOS PRODUTOS', `${n} marca(s)`);
    return { ok: true, info: { cadastradas: n } };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}
