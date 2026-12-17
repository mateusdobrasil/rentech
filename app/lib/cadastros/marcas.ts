// app/lib/cadastros/marcas.ts
// Cadastro próprio de marcas (2026-12-17): tabela produtos_marcas, sem depender
// do P2S. A lista de /admin/estoque/marcas e o formulário de produto usam esta
// tabela; produtos.marca_nome continua guardando o nome da marca no produto.
// Só servidor, SEM checagem de acesso — as actions validam a rota.
import type { supabaseAdmin } from '../supabase';
import { buscarTodasPaginas } from '../paginacao';

type Db = ReturnType<typeof supabaseAdmin>;
export interface MarcaCadastro { id: number; nome: string; ativo: boolean; origem: 'SISTEMA' | 'P2S'; criado_por: string | null; criado_em: string; qtdProdutos: number }

/** Mesma regra do índice único: maiúsculas, espaços simples. */
export const nomeMarca = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 80);
/** Para achar parecidas: sem acento e só letras/números. */
const chave = (v: unknown) => nomeMarca(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');

async function contagemPorMarca(db: Db): Promise<Map<string, number>> {
  const { data, error } = await buscarTodasPaginas<{ marca_nome: string | null }>(
    (de, ate) => db.from('produtos').select('marca_nome').not('marca_nome', 'is', null).order('id').range(de, ate), 1000, 20000);
  if (error) throw new Error(error.message);
  const m = new Map<string, number>();
  for (const p of data) { const n = nomeMarca(p.marca_nome); if (n) m.set(n, (m.get(n) || 0) + 1); }
  return m;
}

/** Marcas cadastradas (com nº de produtos) e as que aparecem em produtos sem cadastro. */
export async function listarMarcas(db: Db): Promise<{ marcas: MarcaCadastro[]; semCadastro: { nome: string; qtdProdutos: number }[] }> {
  const [{ data, error }, cont] = await Promise.all([
    db.from('produtos_marcas').select('id, nome, ativo, origem, criado_por, criado_em').order('nome'),
    contagemPorMarca(db),
  ]);
  if (error) throw new Error(error.message);
  const marcas = ((data || []) as Omit<MarcaCadastro, 'qtdProdutos'>[]).map(x => ({ ...x, qtdProdutos: cont.get(nomeMarca(x.nome)) || 0 }));
  const cadastradas = new Set(marcas.map(x => nomeMarca(x.nome)));
  const semCadastro = [...cont.entries()].filter(([n]) => !cadastradas.has(n)).map(([nome, qtdProdutos]) => ({ nome, qtdProdutos })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return { marcas, semCadastro };
}

/** Cadastra uma marca nova. Recusa repetida (inclusive sem acento/pontuação). */
export async function criarMarca(db: Db, nomeBruto: string, usuario: string): Promise<{ id: number; nome: string }> {
  const nome = nomeMarca(nomeBruto);
  if (nome.length < 2) throw new Error('Informe o nome da marca.');
  const { data, error } = await db.from('produtos_marcas').select('id, nome');
  if (error) throw new Error(error.message);
  const igual = ((data || []) as { id: number; nome: string }[]).find(x => chave(x.nome) === chave(nome));
  if (igual) throw new Error(`A marca "${igual.nome}" já está cadastrada.`);
  const { data: nova, error: eIns } = await db.from('produtos_marcas').insert({ nome, origem: 'SISTEMA', criado_por: usuario }).select('id, nome').single();
  if (eIns) throw new Error(eIns.code === '23505' ? `A marca "${nome}" já está cadastrada.` : eIns.message);
  return nova as { id: number; nome: string };
}

/** Ativa/inativa (inativa some da lista do formulário de produto; produtos não mudam). */
export async function ativarMarca(db: Db, id: number, ativo: boolean) {
  const { error } = await db.from('produtos_marcas').update({ ativo }).eq('id', id);
  if (error) throw new Error(error.message);
}

/** Cadastra de uma vez as marcas usadas em produtos que ainda não estão na tabela. */
export async function cadastrarMarcasDosProdutos(db: Db, usuario: string): Promise<number> {
  const { semCadastro } = await listarMarcas(db);
  if (!semCadastro.length) return 0;
  // o índice único é por expressão (upsert não serve): uma a uma, repetida é pulada
  let n = 0;
  for (const m of semCadastro) { const r = await db.from('produtos_marcas').insert({ nome: m.nome, origem: 'SISTEMA', criado_por: usuario }); if (!r.error) n++; }
  return n;
}

/** Produto salvo com marca que não está cadastrada: entra no cadastro (origem SISTEMA). */
export async function garantirMarca(db: Db, nomeBruto: string | null | undefined, usuario: string) {
  const nome = nomeMarca(nomeBruto);
  if (!nome) return;
  const { data } = await db.from('produtos_marcas').select('id').ilike('nome', nome).limit(1);
  if (data?.length) return;
  await db.from('produtos_marcas').insert({ nome, origem: 'SISTEMA', criado_por: usuario }); // repetida por corrida: o índice único barra
}

/** Nomes das marcas ativas (formulário de produto). null = tabela ainda não existe. */
export async function nomesMarcasAtivas(db: Db): Promise<string[] | null> {
  const { data, error } = await db.from('produtos_marcas').select('nome').eq('ativo', true).order('nome');
  if (error) return null;
  return ((data || []) as { nome: string }[]).map(x => x.nome);
}
