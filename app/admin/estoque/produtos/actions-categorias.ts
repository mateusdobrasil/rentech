'use server';

// app/admin/estoque/produtos/actions-categorias.ts
// Aba "Categorias" de Estoque → Produtos (2026-12-17): cadastro próprio de
// categorias e subcategorias, sem o P2S. Regras em app/lib/cadastros/categorias.ts.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { listarCategorias, criarCategoria, editarCategoria, ativarCategoria, excluirCategoria, proximoNumeroCategoria } from '../../../lib/cadastros/categorias';

const ROTA = '/admin/estoque/produtos';
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mesmo formato de retorno das outras actions
type Resultado = { ok: boolean; erro?: string; info?: any };
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado.');
const log = (usuario: string, acao: string, detalhe: string) => registrarLogAuditoria({ usuario_nome: usuario, acao, setor: 'ESTOQUE', equipamento_nome: detalhe });

export async function listarCategoriasAction(accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    const db = supabaseAdmin();
    const [categorias, { data: empresas }] = await Promise.all([
      listarCategorias(db),
      db.from('empresas').select('id, nome, nome_fantasia').eq('ativo', true).order('id'),
    ]);
    return { ok: true, info: { categorias, empresas: (empresas || []).map(e => ({ id: e.id, nome: e.nome_fantasia || e.nome })) } };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function proximoNumeroCategoriaAction(paiId: number | null, empresaId: number | null, accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try { return { ok: true, info: await proximoNumeroCategoria(supabaseAdmin(), paiId ? Number(paiId) : null, empresaId ? Number(empresaId) : null) }; } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function criarCategoriaAction(d: { paiId: number | null; numero: number; nome: string; empresaId?: number | null }, accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    const r = await criarCategoria(supabaseAdmin(), { paiId: d.paiId ? Number(d.paiId) : null, numero: Number(d.numero), nome: d.nome, empresaId: d.empresaId ? Number(d.empresaId) : null }, v.perfil.nome);
    log(v.perfil.nome, d.paiId ? 'CADASTROU SUBCATEGORIA' : 'CADASTROU CATEGORIA', r.rotulo);
    return { ok: true, info: r };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function editarCategoriaAction(id: number, d: { nome: string; empresaId?: number | null }, accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    const r = await editarCategoria(supabaseAdmin(), Number(id), { nome: d.nome, empresaId: d.empresaId === undefined ? undefined : (d.empresaId ? Number(d.empresaId) : null) }, v.perfil.nome);
    log(v.perfil.nome, 'ALTEROU CATEGORIA', `#${id} → ${d.nome} (${r.produtosAtualizados} produto(s))`);
    return { ok: true, info: r };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function ativarCategoriaAction(id: number, ativo: boolean, accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    await ativarCategoria(supabaseAdmin(), Number(id), !!ativo, v.perfil.nome);
    log(v.perfil.nome, ativo ? 'REATIVOU CATEGORIA' : 'INATIVOU CATEGORIA', `#${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function excluirCategoriaAction(id: number, accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    await excluirCategoria(supabaseAdmin(), Number(id));
    log(v.perfil.nome, 'EXCLUIU CATEGORIA', `#${id}`);
    return { ok: true };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}
