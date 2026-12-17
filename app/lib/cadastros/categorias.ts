// app/lib/cadastros/categorias.ts
// Cadastro próprio de categorias e subcategorias de produto (2026-12-17):
// tabela produtos_categorias, sem o P2S. Aba "Categorias" em Estoque → Produtos.
//   * categoria = pai_id null; subcategoria = pai_id da categoria.
//   * O número forma o código do produto (CC.SS.NNNN) e NÃO muda depois de
//     criado. O nome pode mudar: o rótulo novo ("13 - PERIFERICO SOM") é
//     gravado em todos os produtos da categoria/subcategoria.
//   * produtos.categoria_nome / sub_categoria_nome seguem guardando o rótulo —
//     relatórios, agenda, inventário e tabelas de preço leem dele.
//   * empresa_id só na categoria (regra do usuário: 01–49 Rentech, 50–90 Alfa Light).
// Só servidor, SEM checagem de acesso — as actions validam a rota.
import type { supabaseAdmin } from '../supabase';
import { buscarTodasPaginas } from '../paginacao';

type Db = ReturnType<typeof supabaseAdmin>;

export interface ItemCategoria {
  id: number; pai_id: number | null; numero: number; nome: string; rotulo: string;
  empresa_id: number | null; ativo: boolean; origem: 'SISTEMA' | 'P2S'; qtdProdutos: number;
}
export interface CategoriaComSubs extends ItemCategoria { subcategorias: ItemCategoria[] }

/** "13 - PERIFERICO SOM" (o número com 2 dígitos no mínimo, igual ao P2S). */
export const rotuloCategoria = (numero: number, nome: string) => `${String(numero).padStart(2, '0')} - ${nome}`;
/** Número do rótulo: "13 - PERIFERICO SOM" → 13. */
export const numeroDoRotulo = (v: unknown): number | null => { const m = String(v ?? '').match(/^\s*(\d+)\s*-/); return m ? Number(m[1]) : null; };
export const nomeCategoria = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 80);
const chave = (v: unknown) => nomeCategoria(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');

type Linha = Omit<ItemCategoria, 'rotulo' | 'qtdProdutos'>;

async function linhas(db: Db): Promise<Linha[]> {
  const { data, error } = await db.from('produtos_categorias').select('id, pai_id, numero, nome, empresa_id, ativo, origem').order('numero');
  if (error) throw new Error(/produtos_categorias/.test(error.message) ? 'Falta rodar o SQL das categorias (.sql/Pendentes/produtos_categorias.sql).' : error.message);
  return (data || []) as Linha[];
}

/** Produtos por "categoria" e por "categoria.subcategoria" (pelo número do rótulo). */
async function produtosPorNumero(db: Db) {
  const { data, error } = await buscarTodasPaginas<{ id: number; categoria_nome: string | null; sub_categoria_nome: string | null }>(
    (de, ate) => db.from('produtos').select('id, categoria_nome, sub_categoria_nome').order('id').range(de, ate), 1000, 20000);
  if (error) throw new Error(error.message);
  const porCat = new Map<number, number[]>(), porSub = new Map<string, number[]>();
  for (const p of data) {
    const c = numeroDoRotulo(p.categoria_nome), s = numeroDoRotulo(p.sub_categoria_nome);
    if (c === null) continue;
    porCat.set(c, [...(porCat.get(c) || []), p.id]);
    if (s !== null) porSub.set(`${c}.${s}`, [...(porSub.get(`${c}.${s}`) || []), p.id]);
  }
  return { porCat, porSub };
}

function montarArvore(ls: Linha[], cont?: { porCat: Map<number, number[]>; porSub: Map<string, number[]> }): CategoriaComSubs[] {
  const cats = ls.filter(l => l.pai_id === null);
  return cats.map(c => ({
    ...c, rotulo: rotuloCategoria(c.numero, c.nome), qtdProdutos: cont?.porCat.get(c.numero)?.length || 0,
    subcategorias: ls.filter(s => s.pai_id === c.id).map(s => ({
      ...s, rotulo: rotuloCategoria(s.numero, s.nome), qtdProdutos: cont?.porSub.get(`${c.numero}.${s.numero}`)?.length || 0,
    })),
  }));
}

/** Árvore completa com o nº de produtos (aba Categorias). */
export async function listarCategorias(db: Db): Promise<CategoriaComSubs[]> {
  const [ls, cont] = await Promise.all([linhas(db), produtosPorNumero(db)]);
  return montarArvore(ls, cont);
}

/** Árvore sem contagem (formulário e validação do produto). null = tabela ainda não existe. */
export async function arvoreCategorias(db: Db): Promise<CategoriaComSubs[] | null> {
  try { return montarArvore(await linhas(db)); } catch { return null; }
}

/** Próximo número livre: categoria → depois da maior da empresa; subcategoria → depois da maior da categoria. */
export async function proximoNumeroCategoria(db: Db, paiId: number | null, empresaId: number | null): Promise<number> {
  const ls = await linhas(db);
  const irmas = ls.filter(l => l.pai_id === paiId);
  const usados = new Set(irmas.map(l => l.numero));
  const base = paiId === null && empresaId !== null ? irmas.filter(l => l.empresa_id === empresaId) : irmas;
  let n = base.length ? Math.max(...base.map(l => l.numero)) + 1 : 1;
  while (usados.has(n)) n++;
  return n;
}

function validarNome(nomeBruto: unknown) {
  const nome = nomeCategoria(nomeBruto);
  if (nome.length < 2) throw new Error('Informe o nome.');
  if (/^\d+\s*-/.test(nome)) throw new Error('Informe só o nome, sem o número (o número vai no campo ao lado).');
  return nome;
}

function validarNumero(v: unknown) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 99999) throw new Error('Número inválido (inteiro a partir de 1).');
  return n;
}

/** Cria categoria (paiId null) ou subcategoria. */
export async function criarCategoria(db: Db, d: { paiId: number | null; numero: number; nome: string; empresaId?: number | null }, usuario: string): Promise<ItemCategoria> {
  const nome = validarNome(d.nome), numero = validarNumero(d.numero);
  const ls = await linhas(db);
  if (d.paiId !== null && !ls.some(l => l.id === d.paiId && l.pai_id === null)) throw new Error('Categoria não encontrada.');
  const irmas = ls.filter(l => l.pai_id === d.paiId);
  const tipo = d.paiId === null ? 'categoria' : 'subcategoria';
  const mesmoNumero = irmas.find(l => l.numero === numero);
  if (mesmoNumero) throw new Error(`O número ${String(numero).padStart(2, '0')} já é da ${tipo} ${rotuloCategoria(mesmoNumero.numero, mesmoNumero.nome)}.`);
  const mesmoNome = irmas.find(l => chave(l.nome) === chave(nome));
  if (mesmoNome) throw new Error(`Já existe a ${tipo} ${rotuloCategoria(mesmoNome.numero, mesmoNome.nome)}.`);
  const { data, error } = await db.from('produtos_categorias').insert({
    pai_id: d.paiId, numero, nome, empresa_id: d.paiId === null ? (d.empresaId ?? null) : null, origem: 'SISTEMA', criado_por: usuario,
  }).select('id, pai_id, numero, nome, empresa_id, ativo, origem').single();
  if (error) throw new Error(error.code === '23505' ? `O número ${numero} já está em uso.` : error.message);
  return { ...(data as Linha), rotulo: rotuloCategoria(numero, nome), qtdProdutos: 0 };
}

/** Muda nome (e empresa, na categoria). O rótulo novo vai para todos os produtos dela. Devolve quantos produtos mudaram. */
export async function editarCategoria(db: Db, id: number, d: { nome: string; empresaId?: number | null }, usuario: string): Promise<{ produtosAtualizados: number }> {
  const nome = validarNome(d.nome);
  const ls = await linhas(db);
  const item = ls.find(l => l.id === id);
  if (!item) throw new Error('Categoria não encontrada.');
  const outra = ls.find(l => l.pai_id === item.pai_id && l.id !== id && chave(l.nome) === chave(nome));
  if (outra) throw new Error(`Já existe ${rotuloCategoria(outra.numero, outra.nome)}.`);
  const upd: Record<string, unknown> = { nome, atualizado_por: usuario, atualizado_em: new Date().toISOString() };
  if (item.pai_id === null && d.empresaId !== undefined) upd.empresa_id = d.empresaId;
  const { error } = await db.from('produtos_categorias').update(upd).eq('id', id);
  if (error) throw new Error(error.message);
  if (nome === item.nome) return { produtosAtualizados: 0 };

  // rótulo novo em todos os produtos (pelo número do rótulo atual)
  const { porCat, porSub } = await produtosPorNumero(db);
  const pai = item.pai_id === null ? null : ls.find(l => l.id === item.pai_id)!;
  const ids = pai ? porSub.get(`${pai.numero}.${item.numero}`) || [] : porCat.get(item.numero) || [];
  const campo = pai ? 'sub_categoria_nome' : 'categoria_nome';
  const rotulo = rotuloCategoria(item.numero, nome);
  for (let i = 0; i < ids.length; i += 300) {
    const { error: e } = await db.from('produtos').update({ [campo]: rotulo, atualizado_por: usuario, updated_at: new Date().toISOString() }).in('id', ids.slice(i, i + 300));
    if (e) throw new Error(e.message);
  }
  return { produtosAtualizados: ids.length };
}

/** Ativa/inativa. Inativa some do formulário de produto; os produtos não mudam. */
export async function ativarCategoria(db: Db, id: number, ativo: boolean, usuario: string) {
  const { error } = await db.from('produtos_categorias').update({ ativo, atualizado_por: usuario, atualizado_em: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message);
}

/** Exclui só se não tem produto (nem subcategoria, na categoria) — para corrigir cadastro errado. */
export async function excluirCategoria(db: Db, id: number) {
  const arvore = await listarCategorias(db);
  const cat = arvore.find(c => c.id === id);
  const sub = cat ? null : arvore.flatMap(c => c.subcategorias).find(s => s.id === id);
  const item = cat || sub;
  if (!item) throw new Error('Categoria não encontrada.');
  if (item.qtdProdutos) throw new Error(`Tem ${item.qtdProdutos} produto(s): inative em vez de excluir.`);
  if (cat && cat.subcategorias.length) throw new Error('Exclua (ou inative) as subcategorias antes.');
  const { error } = await db.from('produtos_categorias').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/**
 * Confere a categoria/subcategoria do produto contra o cadastro e devolve os
 * rótulos oficiais. Inativa só passa se o produto já estava nela.
 * null = tabela ainda não existe (aceita o texto como veio).
 */
export async function resolverCategoriaProduto(db: Db, categoria: string, sub: string, atual?: { categoria_nome: string | null; sub_categoria_nome: string | null } | null) {
  const arvore = await arvoreCategorias(db);
  if (!arvore) return null;
  const nc = numeroDoRotulo(categoria), ns = numeroDoRotulo(sub);
  const cat = arvore.find(c => c.numero === nc);
  if (!cat) throw new Error(`Categoria "${categoria}" não está cadastrada: cadastre na aba Categorias.`);
  const s = cat.subcategorias.find(x => x.numero === ns);
  if (!s) throw new Error(`Subcategoria "${sub}" não está cadastrada em ${cat.rotulo}: cadastre na aba Categorias.`);
  const mesma = atual && numeroDoRotulo(atual.categoria_nome) === cat.numero && numeroDoRotulo(atual.sub_categoria_nome) === s.numero;
  if (!mesma && (!cat.ativo || !s.ativo)) throw new Error(`${!cat.ativo ? cat.rotulo : s.rotulo} está inativa.`);
  return { categoria: cat.rotulo, subcategoria: s.rotulo };
}
