'use server';

// Cadastro próprio de produtos e equipamentos (2026-11-23). Regras em
// app/lib/cadastros/produtos.ts. Sem P2S desde 2026-12-17: quem acessa
// Estoque → Produtos cadastra e edita qualquer produto.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { categoriasDoCatalogo, proximoCodigo, salvarProduto, type DadosProduto } from '../../../lib/cadastros/produtos';

const ROTA = '/admin/estoque/produtos';
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mesmo formato de retorno das outras actions
type Resultado = { ok: boolean; erro?: string; info?: any };
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado.');

async function contexto(accessToken: string) {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { erro: v.message } as const;
  return { perfil: v.perfil } as const;
}

/** Categorias/subcategorias (ativas) e marcas do catálogo. */
export async function contextoCadastroProdutoAction(accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    return { ok: true, info: await categoriasDoCatalogo(supabaseAdmin()) };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function carregarProdutoAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const db = supabaseAdmin();
    const { data: p, error } = await db.from('produtos').select('*').eq('id', Number(id)).maybeSingle();
    if (error) throw error;
    if (!p) return { ok: false, erro: 'Produto não encontrado.' };
    return { ok: true, info: { produto: p, editavel: true, motivo: null } }; // sem P2S: todo produto é editável
  } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function sugerirCodigoProdutoAction(categoria: string, subcategoria: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try { return { ok: true, info: await proximoCodigo(supabaseAdmin(), String(categoria || ''), String(subcategoria || '')) }; } catch (e) { return { ok: false, erro: msg(e) }; }
}

export async function salvarProdutoAction(dados: DadosProduto, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const r = await salvarProduto(supabaseAdmin(), dados, ctx.perfil.nome);
    registrarLogAuditoria({ usuario_nome: ctx.perfil.nome, acao: r.novo ? 'CADASTROU PRODUTO' : 'ALTEROU PRODUTO', setor: 'ESTOQUE', equipamento_nome: `${dados.nome_item} (${r.codigo_formatado || r.id})` });
    return { ok: true, info: r };
  } catch (e) { return { ok: false, erro: msg(e) }; }
}
