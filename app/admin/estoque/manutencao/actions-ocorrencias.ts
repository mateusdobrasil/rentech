'use server';

// app/admin/estoque/manutencao/actions-ocorrencias.ts
// Ocorrências de avaria/extravio (2026-12-16): responsabilidade, cobrança do
// cliente, pedido de suspensão/cancelamento (aprovação da gestão), apuração do
// RH, termo de autorização de desconto (Autentique) e desconto em folha.
// Regras em app/lib/locacao/ocorrencias.ts; aqui só acesso e papéis:
//   gestão     = Administrador / Diretoria (aprova pedidos, retoma)
//   RH         = Administrador / Diretoria / RH (apuração, termo, desconto)
//   cobrança   = Administrador / Diretoria / Gerência / Financeiro / Comercial
//                ou usuário ligado a um vendedor (condições e pedidos)
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida, possuiAcessoRota, type PerfilValidado } from '../../../lib/serverAuth';
import { acessoLocacao } from '../../../lib/locacao/acessoFichas';
import {
  carregarCaso, definirResponsabilidade, encerrarSemResponsavel, definirCondicoesCliente, pedirSuspensaoCancelamento,
  decidirPedido, retomarCobranca, salvarApuracao, enviarTermo, cancelarTermo, pdfTermoResponsavel, lancarDescontoResponsavel,
  processarEventoTermoOcorrencia, type CondicoesCliente, type LinhaApuracao,
} from '../../../lib/locacao/ocorrencias';

type Resultado = { ok: boolean; erro?: string; info?: any };
const ROTA = '/admin/estoque/manutencao';
const BUCKET_TERMOS = 'documentos-funcionarios';
const GESTAO = ['ADMINISTRADOR', 'DIRETORIA'];
const RH = ['ADMINISTRADOR', 'DIRETORIA', 'RH'];
const COBRANCA = ['ADMINISTRADOR', 'DIRETORIA', 'GERENCIA', 'FINANCEIRO', 'COMERCIAL'];
const ESTOQUE = ['ADMINISTRADOR', 'DIRETORIA', 'GERENCIA', 'ESTOQUE', 'OPERACIONAL'];

export interface PapeisOcorrencia { gestao: boolean; rh: boolean; cobranca: boolean; financeiro: boolean; estoque: boolean }

async function papeisDe(perfil: PerfilValidado): Promise<PapeisOcorrencia> {
  const p = perfil.permissaoNormalizada;
  let vendedor = false;
  if (!COBRANCA.includes(p)) {
    try { vendedor = !!(await acessoLocacao(supabaseAdmin(), perfil)).vendedorId; } catch { vendedor = false; }
  }
  return {
    gestao: GESTAO.includes(p), rh: RH.includes(p), cobranca: COBRANCA.includes(p) || vendedor,
    financeiro: ['ADMINISTRADOR', 'DIRETORIA', 'FINANCEIRO'].includes(p),
    estoque: ESTOQUE.includes(p) || await possuiAcessoRota(p, '/admin/estoque/expedicao').catch(() => false),
  };
}

async function ctxCaso(accessToken: string, avariaId: number) {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { erro: acesso.message } as const;
  const permitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  const { data } = await supabaseAdmin().from('locacao_avarias').select('id, empresa_id').eq('id', avariaId).maybeSingle();
  if (!data || !empresaPermitida(permitidas, data.empresa_id)) return { erro: 'Ocorrência não encontrada.' } as const;
  return { perfil: acesso.perfil, papeis: await papeisDe(acesso.perfil) } as const;
}
async function ctxResp(accessToken: string, respId: number) {
  const { data } = await supabaseAdmin().from('locacao_avaria_responsaveis').select('id, avaria_id').eq('id', respId).maybeSingle();
  if (!data) return { erro: 'Responsável não encontrado.' } as const;
  const c = await ctxCaso(accessToken, data.avaria_id);
  if ('erro' in c) return c;
  return { ...c, avariaId: data.avaria_id as number } as const;
}
const falha = (e: any): Resultado => ({ ok: false, erro: e?.message || String(e) });

/** Papéis do usuário logado (a tela mostra/esconde as ações). */
export async function papeisOcorrenciaAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  return { ok: true, info: await papeisDe(acesso.perfil) };
}

/** Caso completo: dados, responsáveis, títulos e histórico. */
export async function detalheOcorrenciaAction(id: number, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  const db = supabaseAdmin();
  try {
    // termos ainda "enviados": confere na Autentique (o webhook pode ter falhado)
    const { data: pend } = await db.from('locacao_avaria_responsaveis').select('autentique_doc_id').eq('avaria_id', id).in('termo_status', ['ENVIADO', 'VISUALIZADO']).not('autentique_doc_id', 'is', null);
    for (const p of (pend || []) as any[]) { try { await processarEventoTermoOcorrencia(db, p.autentique_doc_id); } catch { /* segue */ } }
    const [caso, rResp, rEv, rTit] = await Promise.all([
      carregarCaso(db, id),
      db.from('locacao_avaria_responsaveis').select('*').eq('avaria_id', id).order('id'),
      db.from('locacao_avaria_eventos').select('*').eq('avaria_id', id).order('criado_em', { ascending: true }),
      db.from('financeiro_titulos_receber').select('id, descricao, valor, vencimento, status, parcela, total_parcelas, boleto_status, data_pagamento').eq('avaria_id', id).order('parcela', { ascending: true }),
    ]);
    if (!caso) return { ok: false, erro: 'Ocorrência não encontrada.' };
    return {
      ok: true,
      info: {
        caso: {
          ...caso, produto: undefined, patrimonio: undefined, cliente: undefined, ficha: undefined,
          produto_nome: caso.produto?.nome_item || null, valor_indenizacao: caso.produto?.valor_indenizacao ?? null, custo_reposicao: caso.produto?.custo_reposicao ?? null,
          patrimonio_numero: caso.patrimonio?.numero_patrimonio || null,
          cliente_nome: caso.cliente ? caso.cliente.nome_exibicao || caso.cliente.nome_completo : null,
          vendedor_nome: caso.ficha?.vendedor_nome || null,
        },
        responsaveis: rResp.data || [], eventos: rEv.data || [], titulos: rTit.data || [], papeis: c.papeis,
      },
    };
  } catch (e) { return falha(e); }
}

/** Funcionários ativos (Ficha do RH) para indicar como responsáveis. */
export async function buscarFuncionariosOcorrenciaAction(texto: string, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const t = (texto || '').replace(/[%_,()]/g, ' ').trim();
  if (t.length < 2) return { ok: true, info: [] };
  const permitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  let q = supabaseAdmin().from('folha_funcionarios').select('id, nome_completo, cargo, departamento, empresa_id').eq('ativo', true).ilike('nome_completo', `%${t}%`).order('nome_completo').limit(15);
  if (permitidas !== null) q = q.in('empresa_id', permitidas.length ? permitidas : [0]);
  const { data, error } = await q;
  if (error) return { ok: false, erro: error.message };
  return { ok: true, info: (data || []).map((f: any) => ({ id: f.id, nome: f.nome_completo, cargo: f.cargo || f.departamento || null })) };
}

export async function definirResponsabilidadeAction(id: number, d: { responsabilidade: 'A_DEFINIR' | 'CLIENTE' | 'OPERACIONAL'; funcionarios?: { id: string; nome: string }[]; ficha_id?: number | null }, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  const db = supabaseAdmin();
  try {
    const a = await carregarCaso(db, id);
    // tirar do cliente = deixar de cobrar → só a gestão; o RH reclassifica o que está em apuração
    if (a?.responsabilidade === 'CLIENTE' && d.responsabilidade !== 'CLIENTE' && !c.papeis.gestao) return { ok: false, erro: 'Tirar a responsabilidade do cliente é deixar de cobrar: peça o cancelamento da cobrança (aprovação da gestão).' };
    if (a?.situacao === 'EM_APURACAO' && !c.papeis.rh && !c.papeis.gestao && !(c.papeis.estoque && d.responsabilidade === 'OPERACIONAL')) return { ok: false, erro: 'A ocorrência está em apuração do RH.' };
    await definirResponsabilidade(db, id, d, c.perfil.nome);
    return { ok: true };
  } catch (e) { return falha(e); }
}

export async function encerrarSemResponsavelAction(id: number, justificativa: string, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  const db = supabaseAdmin();
  try {
    const a = await carregarCaso(db, id);
    if (a?.responsabilidade === 'CLIENTE' ? !c.papeis.gestao : !(c.papeis.rh || c.papeis.gestao)) {
      return { ok: false, erro: a?.responsabilidade === 'CLIENTE' ? 'Deixar de cobrar o cliente só com aprovação da gestão (peça o cancelamento).' : 'Quem encerra a apuração sem responsável é o RH.' };
    }
    await encerrarSemResponsavel(db, id, justificativa, c.perfil.nome);
    return { ok: true };
  } catch (e) { return falha(e); }
}

export async function definirCondicoesClienteAction(id: number, d: CondicoesCliente, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.cobranca) return { ok: false, erro: 'As condições da cobrança são definidas pelo Comercial ou Financeiro.' };
  try { await definirCondicoesCliente(supabaseAdmin(), id, d, c.perfil.nome); return { ok: true }; } catch (e) { return falha(e); }
}

export async function pedirSuspensaoCancelamentoAction(id: number, tipo: 'SUSPENDER' | 'CANCELAR', justificativa: string, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.cobranca) return { ok: false, erro: 'O pedido é feito pelo Comercial (vendedor) ou Financeiro.' };
  try { await pedirSuspensaoCancelamento(supabaseAdmin(), id, tipo, justificativa, c.perfil.nome); return { ok: true }; } catch (e) { return falha(e); }
}

export async function decidirPedidoAction(id: number, aprovar: boolean, obs: string, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.gestao) return { ok: false, erro: 'Só Administrador ou Diretoria aprovam o pedido.' };
  try { return { ok: true, info: await decidirPedido(supabaseAdmin(), id, aprovar, obs, c.perfil.nome) }; } catch (e) { return falha(e); }
}

export async function retomarCobrancaAction(id: number, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.gestao) return { ok: false, erro: 'Só Administrador ou Diretoria retomam a cobrança suspensa.' };
  try { await retomarCobranca(supabaseAdmin(), id, c.perfil.nome); return { ok: true }; } catch (e) { return falha(e); }
}

export async function salvarApuracaoAction(id: number, d: { valor_total: number; conclusao: string; responsaveis: LinhaApuracao[] }, accessToken: string): Promise<Resultado> {
  const c = await ctxCaso(accessToken, id);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.rh) return { ok: false, erro: 'A apuração é feita pelo RH.' };
  try { await salvarApuracao(supabaseAdmin(), id, d, c.perfil.nome); return { ok: true }; } catch (e) { return falha(e); }
}

export async function pdfTermoOcorrenciaAction(respId: number, accessToken: string): Promise<Resultado> {
  const c = await ctxResp(accessToken, respId);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.rh) return { ok: false, erro: 'O termo é do RH.' };
  try {
    const t = await pdfTermoResponsavel(supabaseAdmin(), respId, c.perfil.nome);
    return { ok: true, info: { base64: Buffer.from(t.pdf).toString('base64'), nome: t.nomeArquivo } };
  } catch (e) { return falha(e); }
}

export async function enviarTermoOcorrenciaAction(respId: number, teste: boolean, accessToken: string): Promise<Resultado> {
  const c = await ctxResp(accessToken, respId);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.rh) return { ok: false, erro: 'O termo é enviado pelo RH.' };
  try { return { ok: true, info: await enviarTermo(supabaseAdmin(), respId, teste, c.perfil.nome) }; } catch (e) { return falha(e); }
}

export async function cancelarTermoOcorrenciaAction(respId: number, accessToken: string): Promise<Resultado> {
  const c = await ctxResp(accessToken, respId);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.rh) return { ok: false, erro: 'O termo é do RH.' };
  try { await cancelarTermo(supabaseAdmin(), respId, c.perfil.nome); return { ok: true }; } catch (e) { return falha(e); }
}

export async function lancarDescontoOcorrenciaAction(respId: number, accessToken: string): Promise<Resultado> {
  const c = await ctxResp(accessToken, respId);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.rh) return { ok: false, erro: 'O desconto em folha é lançado pelo RH.' };
  try { await lancarDescontoResponsavel(supabaseAdmin(), respId, c.perfil.nome); return { ok: true }; } catch (e) { return falha(e); }
}

export async function urlTermoAssinadoAction(respId: number, accessToken: string): Promise<Resultado> {
  const c = await ctxResp(accessToken, respId);
  if ('erro' in c) return { ok: false, erro: c.erro };
  if (!c.papeis.rh) return { ok: false, erro: 'O termo é do RH.' };
  const { data: r } = await supabaseAdmin().from('locacao_avaria_responsaveis').select('pdf_assinado_path').eq('id', respId).maybeSingle();
  if (!r?.pdf_assinado_path) return { ok: false, erro: 'O PDF assinado ainda não foi arquivado.' };
  const { data, error } = await supabaseAdmin().storage.from(BUCKET_TERMOS).createSignedUrl(r.pdf_assinado_path, 60 * 10);
  if (error) return { ok: false, erro: error.message };
  return { ok: true, info: { url: data.signedUrl } };
}
