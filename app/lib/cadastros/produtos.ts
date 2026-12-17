// app/lib/cadastros/produtos.ts
// Cadastro PRÓPRIO de produtos e equipamentos (2026-11-23). Só servidor, SEM
// checagem de acesso (quem chama valida rota).
// Desvinculado do P2S em 2026-12-17: sem sincronização, todo produto (inclusive
// os que vieram da carga do P2S, origem P2S) é editado aqui. Categorias e
// subcategorias vêm do cadastro próprio (./categorias.ts, aba Categorias).
// O que é de locação (saldos, patrimônios, kits) fica em Estoque →
// Equipamentos de Locação.
// Código: categoria.subcategoria.sequência (11.02.0003), a sequência contando
// dentro da subcategoria.
import type { supabaseAdmin } from '../supabase';
import { buscarTodasPaginas } from '../paginacao';
import { nomesMarcasAtivas, garantirMarca } from './marcas';
import { arvoreCategorias, resolverCategoriaProduto } from './categorias';

type Db = ReturnType<typeof supabaseAdmin>;

export const UNIDADES = ['UN', 'PÇ', 'CJT', 'KIT', 'M', 'M²', 'KG', 'CX'];
export const ORIGENS_NFE: Record<string, string> = {
  '0': '0 — Nacional',
  '1': '1 — Estrangeira, importação direta',
  '2': '2 — Estrangeira, adquirida no mercado interno',
  '3': '3 — Nacional, mais de 40% de conteúdo importado',
  '4': '4 — Nacional, processos produtivos básicos',
  '5': '5 — Nacional, até 40% de conteúdo importado',
  '6': '6 — Estrangeira, importação direta, sem similar',
  '7': '7 — Estrangeira, mercado interno, sem similar',
  '8': '8 — Nacional, mais de 70% de conteúdo importado',
};

const txt = (v: unknown, max = 300) => { const s = String(v ?? '').trim().replace(/\s+/g, ' '); return s ? s.slice(0, max) : null; };
const dig = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const normalizar = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
/** "13 - PERIFERICO SOM" → "13" */
const prefixo = (nome: string | null | undefined) => (String(nome || '').match(/^\s*(\d{1,3})\s*-/)?.[1] || '').padStart(2, '0').replace(/^0+(?=\d{2})/, '');

// ============================================================================
// CATEGORIAS (as do catálogo; nova categoria/subcategoria = só o nome)
// ============================================================================
export interface ArvoreCategorias { categoria: string; subcategorias: string[] }

export async function categoriasDoCatalogo(db: Db): Promise<{ categorias: ArvoreCategorias[]; marcas: string[] }> {
  const ordem = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true });
  // categorias: cadastro próprio (produtos_categorias, 2026-12-17), só as ativas
  const arvore = await arvoreCategorias(db);
  if (arvore) {
    const cadastradas = await nomesMarcasAtivas(db);
    return {
      categorias: arvore.filter(c => c.ativo).map(c => ({ categoria: c.rotulo, subcategorias: c.subcategorias.filter(x => x.ativo).map(x => x.rotulo) })),
      marcas: cadastradas ?? [],
    };
  }
  // sem a tabela ainda: o que está nos produtos
  const { data: linhas, error } = await buscarTodasPaginas<{ categoria_nome: string | null; sub_categoria_nome: string | null; marca_nome: string | null }>(
    (de, ate) => db.from('produtos').select('categoria_nome, sub_categoria_nome, marca_nome').order('id').range(de, ate), 1000, 20000);
  if (error) throw new Error(error.message);
  const mapa = new Map<string, Set<string>>();
  const marcas = new Set<string>();
  for (const l of linhas) {
    const c = txt(l.categoria_nome);
    if (c) { if (!mapa.has(c)) mapa.set(c, new Set()); const s = txt(l.sub_categoria_nome); if (s) mapa.get(c)!.add(s); }
    const m = txt(l.marca_nome); if (m) marcas.add(m);
  }
  // marcas: cadastro próprio (produtos_marcas, 2026-12-17); sem a tabela, as dos produtos
  const cadastradas = await nomesMarcasAtivas(db);
  return {
    categorias: [...mapa.entries()].map(([categoria, subs]) => ({ categoria, subcategorias: [...subs].sort(ordem) })).sort((a, b) => ordem(a.categoria, b.categoria)),
    marcas: cadastradas ?? [...marcas].sort(ordem),
  };
}

/** Próximo código na subcategoria: { codigo: sequência, codigo_formatado: "CC.SS.NNNN" }. */
export async function proximoCodigo(db: Db, categoria: string, subcategoria: string): Promise<{ codigo: number; codigo_formatado: string | null }> {
  const c = prefixo(categoria), s = prefixo(subcategoria);
  if (!c || !s) return { codigo: 1, codigo_formatado: null };
  // pelo prefixo do código (há nomes de categoria com espaço sobrando no P2S)
  const { data, error } = await db.from('produtos').select('codigo_formatado').like('codigo_formatado', `${c}.${s}.%`);
  if (error) throw new Error(error.message);
  const seqs = ((data || []) as { codigo_formatado: string | null }[]).map(p => Number(String(p.codigo_formatado || '').split('.')[2]) || 0);
  const codigo = (seqs.length ? Math.max(...seqs) : 0) + 1;
  return { codigo, codigo_formatado: `${c}.${s}.${String(codigo).padStart(4, '0')}` };
}

// ============================================================================
// CADASTRO
// ============================================================================
export interface DadosProduto {
  id?: number | null;
  nome_item: string;
  categoria_nome: string;
  sub_categoria_nome: string;
  codigo_formatado?: string | null; // vazio = gera pela categoria/subcategoria
  unidade: string;
  marca_nome?: string | null;
  modelo?: string | null;
  descricao_detalhada?: string | null;
  habilitado_para_locacao: boolean;
  habilitado_para_venda: boolean;
  flag_em_desuso: boolean;
  custo_reposicao?: number | null;
  valor_indenizacao?: number | null;
  classificacao_fiscal?: string | null; // NCM
  origem_nfe?: number | null;
  peso_unitario?: number | null;
  controle_locacao: 'QUANTIDADE' | 'INDIVIDUAL';
  dias_preparo: number;
  dias_retorno: number;
  observacoes?: string | null;
}


const numOuNull = (v: unknown) => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : NaN; };

export async function salvarProduto(db: Db, d: DadosProduto, usuario: string): Promise<{ id: number; codigo_formatado: string | null; novo: boolean }> {
  const nome = txt(d.nome_item, 200);
  if (!nome) throw new Error('Informe o nome do produto.');
  let categoria = txt(d.categoria_nome, 120), sub = txt(d.sub_categoria_nome, 120);
  if (!categoria || !sub) throw new Error('Escolha a categoria e a subcategoria.');
  for (const [rot, v] of [['Categoria', categoria], ['Subcategoria', sub]] as const) if (!/^\d{1,3}\s*-\s*\S/.test(v)) throw new Error(`${rot} no formato "NN - NOME" (ex.: 13 - PERIFERICO SOM).`);
  const unidade = txt(d.unidade, 6)?.toUpperCase();
  if (!unidade) throw new Error('Informe a unidade.');
  const ncm = dig(d.classificacao_fiscal);
  if (ncm && ncm.length !== 8) throw new Error('NCM com 8 dígitos.');
  const origemNfe = d.origem_nfe === null || d.origem_nfe === undefined || (d.origem_nfe as unknown) === '' ? 0 : Number(d.origem_nfe);
  if (!(String(origemNfe) in ORIGENS_NFE)) throw new Error('Origem da mercadoria inválida.');
  const custo = numOuNull(d.custo_reposicao), indeniza = numOuNull(d.valor_indenizacao), peso = numOuNull(d.peso_unitario);
  for (const [rot, v] of [['Custo de reposição', custo], ['Valor de indenização', indeniza], ['Peso', peso]] as const) if (Number.isNaN(v) || (v !== null && v < 0)) throw new Error(`${rot} inválido.`);
  if (!['QUANTIDADE', 'INDIVIDUAL'].includes(d.controle_locacao)) throw new Error('Controle inválido.');
  const preparo = Math.floor(Number(d.dias_preparo)), retorno = Math.floor(Number(d.dias_retorno));
  if (!(preparo >= 0 && preparo <= 30) || !(retorno >= 0 && retorno <= 30)) throw new Error('Dias de preparo e de retorno entre 0 e 30.');

  let atual: { id: number; origem: string | null; p2s_oid: string | null; codigo_formatado: string | null; categoria_nome: string | null; sub_categoria_nome: string | null } | null = null;
  if (d.id) {
    const { data, error } = await db.from('produtos').select('id, origem, p2s_oid, codigo_formatado, categoria_nome, sub_categoria_nome').eq('id', d.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('Produto não encontrado.'); // sem P2S (2026-12-17): todo produto é editável
    atual = data;
  }

  // categoria/subcategoria do cadastro próprio (rótulo oficial; inativa só se já era dela)
  const oficial = await resolverCategoriaProduto(db, categoria, sub, atual);
  if (oficial) { categoria = oficial.categoria; sub = oficial.subcategoria; }

  // Código: o informado, o atual (se a subcategoria não mudou) ou o próximo da subcategoria.
  let codigoFmt = txt(d.codigo_formatado, 20);
  let codigoSeq: number | null = null;
  const mudouSub = !atual || normalizar(atual.categoria_nome) !== normalizar(categoria) || normalizar(atual.sub_categoria_nome) !== normalizar(sub);
  if (!codigoFmt && atual && !mudouSub && atual.codigo_formatado) codigoFmt = atual.codigo_formatado; // edição sem trocar de subcategoria: mantém
  if (!codigoFmt || (atual && mudouSub && codigoFmt === atual.codigo_formatado)) {
    const p = await proximoCodigo(db, categoria, sub);
    codigoFmt = p.codigo_formatado; codigoSeq = p.codigo;
  } else {
    codigoSeq = Number(codigoFmt.split('.')[2]) || null;
  }
  if (!codigoFmt) throw new Error('Não deu para gerar o código: informe-o (ex.: 13.09.0002).');
  let qDup = db.from('produtos').select('id, nome_item').eq('codigo_formatado', codigoFmt).limit(1);
  if (atual) qDup = qDup.neq('id', atual.id);
  const { data: dup } = await qDup;
  if (dup?.length) throw new Error(`O código ${codigoFmt} já é do produto ${dup[0].nome_item}.`);
  let qNome = db.from('produtos').select('id, codigo_formatado').ilike('nome_item', nome).limit(1);
  if (atual) qNome = qNome.neq('id', atual.id);
  const { data: dupNome } = await qNome;
  if (dupNome?.length) throw new Error(`Já existe um produto com este nome (código ${dupNome[0].codigo_formatado || dupNome[0].id}).`);

  const agora = new Date().toISOString();
  const linha: Record<string, unknown> = {
    nome_item: nome.toUpperCase(),
    categoria_nome: categoria.toUpperCase(), sub_categoria_nome: sub.toUpperCase(),
    codigo: codigoSeq, codigo_formatado: codigoFmt,
    unidade, marca_nome: txt(d.marca_nome, 80)?.toUpperCase() || null, modelo: txt(d.modelo, 80),
    descricao_detalhada: txt(d.descricao_detalhada, 2000),
    habilitado_para_locacao: !!d.habilitado_para_locacao, habilitado_para_venda: !!d.habilitado_para_venda, flag_em_desuso: !!d.flag_em_desuso,
    custo_reposicao: custo, valor_indenizacao: indeniza, peso_unitario: peso,
    classificacao_fiscal: ncm || null, origem_nfe: origemNfe,
    controle_locacao: d.controle_locacao, dias_preparo: preparo, dias_retorno: retorno,
    num_dias_indisponivel_apos_ret_loc: retorno,
    observacoes: txt(d.observacoes, 2000),
    data_ultima_alteracao_cadastro: agora.slice(0, 10), login_ultima_alteracao_cadastro: usuario,
    atualizado_por: usuario, updated_at: agora,
  };
  // marca digitada que não está no cadastro de marcas entra nele
  if (linha.marca_nome) await garantirMarca(db, linha.marca_nome as string, usuario).catch(() => undefined);

  if (atual) {
    const { error } = await db.from('produtos').update(linha).eq('id', atual.id);
    if (error) throw new Error(error.message);
    return { id: atual.id, codigo_formatado: codigoFmt, novo: false };
  }
  const { data: novo, error } = await db.from('produtos').insert({
    ...linha, origem: 'SISTEMA', p2s_oid: null,
    data_cadastro: agora.slice(0, 10), login_cadastro: usuario, criado_por: usuario,
  }).select('id').single();
  if (error) throw new Error(/null value in column "p2s_oid"|origem/i.test(error.message) ? 'Falta rodar o SQL do cadastro de produtos (.sql/Pendentes/produtos_cadastro_proprio.sql).' : error.message);
  return { id: novo.id as number, codigo_formatado: codigoFmt, novo: true };
}
