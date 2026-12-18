// app/lib/locacao/buscas.ts
// Buscas usadas pelas telas do hub Locações (cliente, evento, produto).
// SEM checagem de acesso — quem chama (server action) valida a rota antes.
// Devolve só o necessário para escolher; dado sensível de parceiro fica na
// tela de Parceiros.
import type { supabaseAdmin } from '../supabase';

type Db = ReturnType<typeof supabaseAdmin>;
const limpar = (s: string) => (s || '').replace(/[%_,()]/g, ' ').trim();

export interface OpcaoBusca { id: number | string; nome: string; detalhe?: string; extra?: Record<string, unknown> }

export async function buscarClientes(db: Db, texto: string): Promise<OpcaoBusca[]> {
  const t = limpar(texto);
  if (t.length < 2) return [];
  // cada palavra precisa aparecer em algum campo (em qualquer ordem): nome, razão social, código,
  // CPF/CNPJ (com ou sem pontuação), e-mail, telefone ou cidade (2026-12-18)
  const palavras = t.split(/\s+/).filter(Boolean).slice(0, 5);
  let q = db.from('parceiros')
    .select('id, codigo_parceiro, nome_exibicao, nome_completo, cnpj, cpf, cidade1, estado1, telefone1, email1')
    .eq('flag_cliente', true);
  for (const p of palavras) {
    const campos = ['nome_exibicao', 'nome_completo', 'email1', 'email2', 'telefone1', 'telefone2', 'cidade1'].map(c => `${c}.ilike.%${p}%`);
    const digitos = p.replace(/\D/g, '');
    if (/^\d{1,9}$/.test(p)) campos.push(`codigo_parceiro.eq.${Number(p)}`); // código do cliente: número exato
    if (digitos.length >= 3) campos.push(`cnpj_digitos.ilike.%${digitos}%`, `cpf_digitos.ilike.%${digitos}%`);
    q = q.or(campos.join(','));
  }
  const { data, error } = await q.order('nome_exibicao').limit(30);
  if (error) throw error;
  return (data || []).map((p: any) => ({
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
