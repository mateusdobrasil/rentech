'use server';

// app/admin/parametros/integracao/actionsWebhookItau.ts
// Painel "🔔 Aviso de pagamento (webhook de cobrança)" no cartão do Itaú em
// Integrações: cadastra, consulta e remove o webhook no Itaú e mostra os
// últimos avisos recebidos. Regras e chamadas em app/lib/itauCobranca.ts.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import {
  cadastrarWebhookCobranca, consultarWebhooksCobranca, removerWebhookCobranca,
  webhookTemCredenciais, urlsWebhook,
} from '../../../lib/itauCobranca';

type Resultado = { ok: boolean; erro?: string; info?: unknown };
const ROTA = '/admin/parametros/integracao';

async function contexto(accessToken: string, empresaId: number) {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { erro: acesso.message } as const;
  const permitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(permitidas, empresaId)) return { erro: 'Você não tem acesso a esta empresa.' } as const;
  return { perfil: acesso.perfil } as const;
}

const erroTexto = (e: unknown) => e instanceof Error ? e.message : String(e);

export async function situacaoWebhookItauAction(empresaId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, empresaId);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const db = supabaseAdmin();
    const [itau, temCredenciais, avisos] = await Promise.all([
      consultarWebhooksCobranca(empresaId).catch(e => ({ ok: false as const, erro: erroTexto(e) })),
      webhookTemCredenciais(empresaId),
      db.from('financeiro_itau_notificacoes')
        .select('id, recebido_em, nosso_numero, valor_pago, data_pagamento, titulo_id, resultado, mensagem')
        .eq('empresa_id', empresaId).order('recebido_em', { ascending: false }).limit(15),
    ]);
    const urls = urlsWebhook();
    return {
      ok: true,
      info: {
        itau,
        temCredenciais,
        urls: 'erro' in urls ? null : urls,
        erroUrls: 'erro' in urls ? urls.erro : null,
        avisos: avisos.error ? [] : avisos.data,
        faltaSql: !!avisos.error && /financeiro_itau_notificacoes/.test(avisos.error.message || ''),
      },
    };
  } catch (e) {
    return { ok: false, erro: erroTexto(e) };
  }
}

export async function cadastrarWebhookItauAction(empresaId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, empresaId);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const r = await cadastrarWebhookCobranca(empresaId, ctx.perfil.nome);
    if (!r.ok) {
      const detalhe = 'erro' in r ? r.erro : `O Itaú recusou o cadastro (HTTP ${r.status}): ${JSON.stringify(r.resposta ?? '').slice(0, 400)}`;
      return { ok: false, erro: detalhe };
    }
    return { ok: true, info: r };
  } catch (e) {
    return { ok: false, erro: erroTexto(e) };
  }
}

export async function removerWebhookItauAction(empresaId: number, idNotificacao: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, empresaId);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const r = await removerWebhookCobranca(empresaId, idNotificacao, ctx.perfil.nome);
    if (!r.ok) return { ok: false, erro: 'erro' in r ? r.erro : `O Itaú recusou a remoção (HTTP ${r.status}): ${JSON.stringify(r.resposta ?? '').slice(0, 300)}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, erro: erroTexto(e) };
  }
}
