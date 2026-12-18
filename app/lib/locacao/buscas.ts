// app/lib/locacao/buscas.ts
// Buscas usadas pelas telas do hub Locações (cliente, evento, produto).
// SEM checagem de acesso — quem chama (server action) valida a rota antes.
// Devolve só o necessário para escolher; dado sensível de parceiro fica na
// tela de Parceiros.
import type { supabaseAdmin } from '../supabase';

type Db = ReturnType<typeof supabaseAdmin>;
const limpar = (s: string) => (s || '').replace(/[%_,()]/g, ' ').trim();

export interface OpcaoBusca { id: number | string; nome: string; detalhe?: string; extra?: Record<string, unknown> }

// Busca de cliente por relevância (2026-12-18): "informa" traz a INFORMA MARKETS no topo,
// e não todo "INFORMATICA" em ordem alfabética.
const semAcento = (v: string) => (v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const palavrasDe = (v: string) => semAcento(v).split(/[^A-Z0-9]+/).filter(Boolean);

/** Nota de uma palavra buscada num nome: palavra igual > começo de palavra > pedaço de palavra. */
function notaNoNome(nome: string, p: string): number {
  const ps = palavrasDe(nome);
  if (ps.includes(p)) return 3;
  if (ps.some(w => w.startsWith(p))) return 2;
  return semAcento(nome).includes(p) ? 1 : 0;
}

export async function buscarClientes(db: Db, texto: string): Promise<OpcaoBusca[]> {
  const t = limpar(texto);
  if (t.length < 2) return [];
  // cada palavra precisa aparecer no nome fantasia, na razão social, no CPF/CNPJ (com ou sem pontuação)
  // ou no código; e-mail só quando a palavra tem "@" ou ".", telefone só quando é número
  // telefone digitado com DDD e espaço/traço ("11 5067-1700"): vale o número sem o DDD
  const ehTelefone = /^[\d\s()+-]+$/.test(t) && /[\s()-]/.test(t) && t.replace(/\D/g, '').length >= 8;
  const palavras = ehTelefone ? [t.split(/[\s()]+/).filter(Boolean).pop() as string] : t.split(/\s+/).filter(Boolean).slice(0, 5);
  const filtroPalavra = (p: string) => {
    const campos = [`nome_exibicao.ilike.%${p}%`, `nome_completo.ilike.%${p}%`];
    const digitos = p.replace(/\D/g, '');
    if (/^\d{1,9}$/.test(p)) campos.push(`codigo_parceiro.eq.${Number(p)}`);
    if (digitos.length >= 3) campos.push(`cnpj_digitos.ilike.%${digitos}%`, `cpf_digitos.ilike.%${digitos}%`);
    if (/[@.]/.test(p)) campos.push(`email1.ilike.%${p}%`, `email2.ilike.%${p}%`);
    if (digitos.length >= 4 && digitos.length === p.replace(/[\s()+-]/g, '').length) campos.push(`telefone1.ilike.%${p}%`, `telefone2.ilike.%${p}%`);
    return campos.join(',');
  };
  const campos = 'id, codigo_parceiro, nome_exibicao, nome_completo, cnpj, cpf, cnpj_digitos, cpf_digitos, cidade1, estado1, telefone1, email1';
  const base = () => db.from('parceiros').select(campos).eq('flag_cliente', true);
  // 1) quem tem a 1ª palavra no começo de alguma palavra do nome fantasia (o que a pessoa costuma digitar)
  let qInicio = base().or(`nome_exibicao.ilike.${palavras[0]}%,nome_exibicao.ilike.% ${palavras[0]}%`);
  // 2) todos os que batem em qualquer campo
  let qGeral = base();
  for (const p of palavras) { qInicio = qInicio.or(filtroPalavra(p)); qGeral = qGeral.or(filtroPalavra(p)); }
  const [rI, rG] = await Promise.all([qInicio.order('nome_exibicao').limit(150), qGeral.order('nome_exibicao').limit(150)]);
  if (rI.error) throw rI.error;
  if (rG.error) throw rG.error;
  const unicos = new Map<number, any>();
  for (const p of [...(rI.data || []), ...(rG.data || [])] as any[]) unicos.set(p.id, p);

  const termo = semAcento(t).replace(/\s+/g, ' ');
  const termos = palavrasDe(t);
  const nota = (p: any) => {
    const fantasia = semAcento(p.nome_exibicao || ''), razao = semAcento(p.nome_completo || '');
    const dig = t.replace(/\D/g, '');
    let n = 0;
    if (fantasia === termo) n += 1000;                       // nome fantasia igual ao digitado
    else if (fantasia.startsWith(termo)) n += 500;           // nome fantasia começa com o digitado
    if (razao === termo || razao.startsWith(termo)) n += 200;
    if (dig.length >= 5 && (p.cnpj_digitos === dig || p.cpf_digitos === dig || String(p.codigo_parceiro) === dig)) n += 900;
    for (const w of termos) n += notaNoNome(p.nome_exibicao || '', w) * 40 + notaNoNome(p.nome_completo || '', w) * 15;
    return n;
  };
  return [...unicos.values()]
    .map(p => ({ p, n: nota(p) }))
    .sort((a, b) => b.n - a.n || String(a.p.nome_exibicao || '').localeCompare(String(b.p.nome_exibicao || ''), 'pt-BR'))
    .slice(0, 30)
    .map(({ p }) => ({
      id: p.id, nome: p.nome_exibicao || p.nome_completo,
      detalhe: [
        p.nome_completo !== p.nome_exibicao ? p.nome_completo : null,
        p.cnpj || p.cpf || null,
        [p.cidade1, p.estado1].filter(Boolean).join('/'),
        p.codigo_parceiro ? `cód. ${p.codigo_parceiro}` : null,
      ].filter(Boolean).join(' · '),
      extra: { telefone: p.telefone1 || null, email: p.email1 || null },
    }));
}

export async function buscarEventos(db: Db, texto: string): Promise<OpcaoBusca[]> {
  const t = limpar(texto);
  if (t.length < 2) return [];
  const { data, error } = await db.from('eventos_feiras')
    .select('id, nome, data_inicial, data_final, local')
    .ilike('nome', `%${t}%`)
    .order('data_inicial', { ascending: false }).limit(30);
  if (error) throw error;
  return (data || []).map((e: any) => ({
    id: e.id, nome: e.nome,
    detalhe: [e.data_inicial ? e.data_inicial.split('-').reverse().join('/') : null, e.local].filter(Boolean).join(' · '),
    extra: { data_inicial: e.data_inicial, data_final: e.data_final, local: e.local },
  }));
}

export async function buscarProdutosLocaveis(db: Db, texto: string) {
  const t = limpar(texto);
  if (t.length < 2) return [];
  const { data, error } = await db.from('produtos')
    .select('id, nome_item, codigo_formatado, unidade, categoria_nome, sub_categoria_nome, controle_locacao')
    .eq('habilitado_para_locacao', true).eq('flag_em_desuso', false)
    .or(`nome_item.ilike.%${t}%,codigo_formatado.ilike.%${t}%,categoria_nome.ilike.%${t}%`)
    .order('nome_item').limit(40);
  if (error) throw error;
  return data || [];
}
