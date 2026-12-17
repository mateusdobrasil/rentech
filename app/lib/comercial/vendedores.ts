// app/lib/comercial/vendedores.ts
// Vendedores — fonte única (unificado em 2026-12-17, pedido do usuário):
//   * VENDEDOR ATIVO = ficha do RH (folha_funcionarios) ATIVA e marcada "Vendedor"
//     (eh_vendedor). Ela é ligada a um registro de `colaboradores`, cujo id é o que
//     fichas, carteira, comissões e relatórios guardam (vendedor_id).
//   * HISTÓRICO = vendedor que veio do P2S sem ficha no RH, ou com a ficha inativa
//     ou desmarcada. Continua com o nome nas fichas antigas, na carteira, nas
//     comissões e nos relatórios, mas não é escolhido em nada novo.
//   * VENDEDOR DE UM USUÁRIO = a ficha do RH ligada a ele em Parâmetros → Permissões
//     (perfis_usuarios.funcionario_id), se ela for vendedora ativa. Não existe mais
//     escolha separada de vendedor no acesso de Locação.
// `flag_vendedor_rep` passa a significar "foi vendedor algum dia" (desmarcar no RH
// não apaga: vira histórico). Só servidor, SEM checagem de acesso.
import type { supabaseAdmin } from '../supabase';

type Db = ReturnType<typeof supabaseAdmin>;

export interface Vendedor {
  id: number;
  nome: string;
  funcionarioId: string | null;
  /** ficha do RH ativa e marcada Vendedor */
  ativo: boolean;
}

interface LinhaColab {
  id: number;
  nome_exibicao: string | null;
  nome_completo: string | null;
  funcionario_id: string | null;
  funcionario: { eh_vendedor: boolean | null; ativo: boolean | null } | null;
}

const nomeDe = (c: { nome_exibicao: string | null; nome_completo: string | null }) => String(c.nome_exibicao || c.nome_completo || '').trim();
const ehAtivo = (c: LinhaColab) => !!c.funcionario_id && !!c.funcionario?.eh_vendedor && !!c.funcionario?.ativo;

/** Todos os vendedores (ativos e histórico), em ordem de nome. */
export async function listarVendedores(db: Db): Promise<Vendedor[]> {
  const { data, error } = await db.from('colaboradores')
    .select('id, nome_exibicao, nome_completo, funcionario_id, funcionario:folha_funcionarios(eh_vendedor, ativo)')
    .eq('flag_vendedor_rep', true).order('nome_exibicao');
  if (error) throw new Error(error.message);
  return ((data || []) as unknown as LinhaColab[]).map(c => ({ id: c.id, nome: nomeDe(c), funcionarioId: c.funcionario_id, ativo: ehAtivo(c) }));
}

/** Só os ativos (o que pode ser escolhido em ficha, carteira, cadastro). */
export async function vendedoresAtivos(db: Db): Promise<{ id: number; nome: string }[]> {
  return (await listarVendedores(db)).filter(v => v.ativo).map(({ id, nome }) => ({ id, nome }));
}

/** O vendedor de uma ficha do RH (null se ela não for vendedora ativa). */
export async function vendedorDoFuncionario(db: Db, funcionarioId: string | null | undefined): Promise<{ id: number; nome: string } | null> {
  if (!funcionarioId) return null;
  const { data, error } = await db.from('colaboradores')
    .select('id, nome_exibicao, nome_completo, funcionario_id, funcionario:folha_funcionarios(eh_vendedor, ativo)')
    .eq('funcionario_id', funcionarioId).eq('flag_vendedor_rep', true).order('id', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  const c = ((data || []) as unknown as LinhaColab[])[0];
  return c && ehAtivo(c) ? { id: c.id, nome: nomeDe(c) } : null;
}

/** O vendedor de um usuário: a ficha do RH ligada a ele em Permissões. */
export async function vendedorDoPerfil(db: Db, perfilId: string): Promise<{ id: number; nome: string } | null> {
  const { data } = await db.from('perfis_usuarios').select('funcionario_id').eq('id', perfilId).maybeSingle();
  return vendedorDoFuncionario(db, (data as { funcionario_id: string | null } | null)?.funcionario_id);
}

/** Usuários ativos ligados a um vendedor (pela ficha do RH do vendedor). */
export async function perfisDoVendedor(db: Db, vendedorId: number): Promise<string[]> {
  const { data: c } = await db.from('colaboradores').select('funcionario_id').eq('id', vendedorId).maybeSingle();
  const fid = (c as { funcionario_id: string | null } | null)?.funcionario_id;
  if (!fid) return [];
  const { data } = await db.from('perfis_usuarios').select('id, ativo').eq('funcionario_id', fid);
  return ((data || []) as { id: string; ativo: boolean | null }[]).filter(p => p.ativo !== false).map(p => p.id);
}

export const MSG_SEM_VENDEDOR = 'Seu usuário não é vendedor: o vendedor vem da Ficha do Funcionário ligada ao seu usuário (Parâmetros → Permissões) e marcada como Vendedor no RH.';
