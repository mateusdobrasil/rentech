'use server';

// app/admin/financeiro/parametros/actions.ts
// Parâmetros do Financeiro (2026-12-16) — onde se concentram os parâmetros do
// financeiro. Primeira aba: Condições de Pagamento (regras em
// app/lib/financeiro/condicoesPagamento.ts).
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { carregarCondicoes } from '../../../lib/financeiro/condicoesPagamentoDb';
import { normalizarParcelas, validarParcelas, resumoCondicao } from '../../../lib/financeiro/condicoesPagamento';

type Resultado = { ok: boolean; erro?: string; info?: any };
const ROTA = '/admin/financeiro/parametros';

async function contexto(accessToken: string) {
  const v = await validarAcesso(accessToken, ROTA);
  if (!v.ok) return { erro: v.message } as const;
  const permitidas = await obterEmpresasPermitidas(v.perfil.id, v.perfil.permissaoNormalizada);
  return { perfil: v.perfil, permitidas, db: supabaseAdmin() } as const;
}
const txt = (v: unknown, max = 500) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };

export async function condicoesPagamentoAction(accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const { error: semTabela } = await ctx.db.from('financeiro_condicoes_pagamento').select('id').limit(1);
    if (semTabela) return { ok: false, erro: 'Falta rodar o SQL financeiro_condicoes_pagamento.sql.' };
    const { data: emps } = await ctx.db.from('empresas').select('id, nome, nome_curto').eq('ativo', true).order('id');
    const empresas = ((emps || []) as any[]).filter(e => empresaPermitida(ctx.permitidas, e.id)).map(e => ({ id: e.id as number, nome: String(e.nome_curto || e.nome).trim() }));
    const todas = await carregarCondicoes(ctx.db);
    // uso de cada condição nas fichas (para avisar antes de desativar)
    const { data: usos } = await ctx.db.from('locacao_fichas_reserva').select('condicao_pagamento_id').not('condicao_pagamento_id', 'is', null).limit(20000);
    const uso = new Map<number, number>();
    for (const u of (usos || []) as any[]) uso.set(u.condicao_pagamento_id, (uso.get(u.condicao_pagamento_id) || 0) + 1);
    const condicoes = todas.filter(c => c.empresa_id == null || empresaPermitida(ctx.permitidas, c.empresa_id))
      .map(c => ({ ...c, resumo: resumoCondicao(c.parcelas), fichas: uso.get(c.id) || 0 }));
    return { ok: true, info: { empresas, condicoes, todasEmpresas: ctx.permitidas === null } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export interface DadosCondicao { nome: string; empresa_id: number | null; parcelas: unknown; observacoes?: string | null; ativo: boolean; ordem?: number | null }

export async function salvarCondicaoPagamentoAction(id: number | null, dados: DadosCondicao, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const nome = txt(dados.nome, 120);
    if (!nome) return { ok: false, erro: 'Informe o nome da condição.' };
    const empresaId = dados.empresa_id ? Number(dados.empresa_id) : null;
    // "todas as empresas" só para quem vê todas
    if (empresaId == null ? ctx.permitidas !== null : !empresaPermitida(ctx.permitidas, empresaId)) return { ok: false, erro: 'Você não tem acesso a esta empresa.' };
    const parcelas = normalizarParcelas(dados.parcelas);
    const erro = validarParcelas(parcelas);
    if (erro) return { ok: false, erro };
    if (id) {
      const { data: atual } = await ctx.db.from('financeiro_condicoes_pagamento').select('id, empresa_id').eq('id', id).maybeSingle();
      if (!atual) return { ok: false, erro: 'Condição não encontrada.' };
      if (atual.empresa_id == null ? ctx.permitidas !== null : !empresaPermitida(ctx.permitidas, atual.empresa_id)) return { ok: false, erro: 'Você não tem acesso a esta condição.' };
    }
    const linha = {
      nome, empresa_id: empresaId, parcelas, observacoes: txt(dados.observacoes, 1000), ativo: !!dados.ativo,
      ordem: Number.isFinite(Number(dados.ordem)) ? Math.trunc(Number(dados.ordem)) : 0,
      atualizado_por: ctx.perfil.nome, atualizado_em: new Date().toISOString(),
    };
    const r = id
      ? await ctx.db.from('financeiro_condicoes_pagamento').update(linha).eq('id', id).select('id').single()
      : await ctx.db.from('financeiro_condicoes_pagamento').insert({ ...linha, criado_por: ctx.perfil.nome }).select('id').single();
    if (r.error) {
      if (/duplicate|unique/i.test(r.error.message)) return { ok: false, erro: 'Já existe uma condição com esse nome para essa empresa.' };
      throw r.error;
    }
    registrarLogAuditoria({ usuario_nome: ctx.perfil.nome, acao: id ? 'EDITOU CONDIÇÃO DE PAGAMENTO' : 'CRIOU CONDIÇÃO DE PAGAMENTO', setor: 'FINANCEIRO', equipamento_nome: `${nome} · ${resumoCondicao(parcelas)}${linha.ativo ? '' : ' (inativa)'}` });
    return { ok: true, info: { id: r.data.id } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

/** Exclui só condição nunca usada em ficha; usada, o caminho é desativar. */
export async function excluirCondicaoPagamentoAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const { data: atual } = await ctx.db.from('financeiro_condicoes_pagamento').select('id, nome, empresa_id').eq('id', id).maybeSingle();
    if (!atual) return { ok: false, erro: 'Condição não encontrada.' };
    if (atual.empresa_id == null ? ctx.permitidas !== null : !empresaPermitida(ctx.permitidas, atual.empresa_id)) return { ok: false, erro: 'Você não tem acesso a esta condição.' };
    const { count } = await ctx.db.from('locacao_fichas_reserva').select('id', { count: 'exact', head: true }).eq('condicao_pagamento_id', id);
    if (count) return { ok: false, erro: `Usada em ${count} ficha(s): desative em vez de excluir.` };
    const { error } = await ctx.db.from('financeiro_condicoes_pagamento').delete().eq('id', id);
    if (error) throw error;
    registrarLogAuditoria({ usuario_nome: ctx.perfil.nome, acao: 'EXCLUIU CONDIÇÃO DE PAGAMENTO', setor: 'FINANCEIRO', equipamento_nome: atual.nome });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// SUBLOCAÇÃO (2026-12-16): margem de segurança entre o recebimento previsto da
// OS e o vencimento do fornecedor (vencimento antes disso → só avisa).
// ============================================================================
export async function parametrosSublocacaoAction(accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const { data, error } = await ctx.db.from('financeiro_parametros_gerais').select('sublocacao_margem_dias, atualizado_por, atualizado_em').eq('id', 1).maybeSingle();
  if (error) return { ok: false, erro: 'Falta rodar o SQL locacao_sublocacao_financeiro.sql.' };
  return { ok: true, info: { margem: data?.sublocacao_margem_dias ?? 10, atualizado_por: data?.atualizado_por || null, atualizado_em: data?.atualizado_em || null } };
}

export async function salvarMargemSublocacaoAction(dias: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const d = Math.trunc(Number(dias));
  if (!Number.isFinite(d) || d < 0 || d > 180) return { ok: false, erro: 'A margem vai de 0 a 180 dias.' };
  const { error } = await ctx.db.from('financeiro_parametros_gerais').upsert({ id: 1, sublocacao_margem_dias: d, atualizado_por: ctx.perfil.nome, atualizado_em: new Date().toISOString() });
  if (error) return { ok: false, erro: error.message };
  registrarLogAuditoria({ usuario_nome: ctx.perfil.nome, acao: `ALTEROU A MARGEM DA SUBLOCAÇÃO PARA ${d} DIAS`, setor: 'FINANCEIRO', equipamento_nome: 'Parâmetros do Financeiro' });
  return { ok: true };
}
