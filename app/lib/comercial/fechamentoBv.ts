// app/lib/comercial/fechamentoBv.ts
// Fechamento do BV (comissão de vendas) → assinatura → OP (2026-12-15).
// Decisões do usuário:
//   * o vendedor assina o DEMONSTRATIVO do BV na Autentique (CPF travado,
//     link por WhatsApp/e-mail — contato SEMPRE da Ficha do RH, nunca do P2S);
//   * a OP (natureza "RH — 3.20 BV") só é gerada depois de ASSINADO;
//   * OP paga → fechamento PAGO sozinho (sincronizado ao abrir o painel).
// SEM "use server" e SEM checagem de acesso: usado pelas actions de
// /admin/comercial/comissoes, pelo pré-preenchimento de /admin/op/nova e pelo
// webhook da Autentique (app/api/webhooks/autentique).
import type { supabaseAdmin } from '../supabase';
import { registrarLogAuditoria } from '../../actions';
import { autentiqueConsultarDocumento, tokenAutentique } from '../autentique';
import { gerarDemonstrativoComissaoPdf, nomeCompetencia } from './demonstrativoComissaoPdf';

type Db = ReturnType<typeof supabaseAdmin>;
export const NATUREZA_BV = 'RH — 3.20 BV';
export const BUCKET_BV = 'documentos-funcionarios';
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

export function celularE164(celular?: string | null): string | null {
  const d = (celular || '').replace(/\D/g, '');
  if (d.length < 10) return null;
  return `+${d.startsWith('55') ? d : `55${d}`}`;
}

export interface FuncionarioVendedor {
  id: string; nome: string; cpf: string; celular: string | null; email: string | null; empresa_id: number | null; endereco: string | null;
  pix_tipo: string | null; pix_chave: string | null; banco_codigo: string | null; banco_agencia: string | null; banco_conta: string | null; banco_tipo: string | null;
}

/** Vendedor (colaboradores) → Ficha do RH (colaboradores.funcionario_id). */
export async function funcionarioDoVendedor(db: Db, vendedorId: number): Promise<{ ok: true; func: FuncionarioVendedor } | { ok: false; erro: string }> {
  const { data: c, error } = await db.from('colaboradores')
    .select('id, nome_exibicao, nome_completo, funcionario_id, func:folha_funcionarios(id, nome_completo, cpf, celular, email, empresa_id, endereco, pix_tipo, pix_chave, banco_codigo, banco_agencia, banco_conta, banco_tipo)')
    .eq('id', vendedorId).maybeSingle();
  if (error) return { ok: false, erro: error.message };
  const nomeVend = String(c?.nome_exibicao || c?.nome_completo || `#${vendedorId}`).trim();
  const f: any = (c as any)?.func;
  if (!f) return { ok: false, erro: `${nomeVend} não está ligado(a) a uma Ficha do RH. Marque "Vendedor" na Ficha do Funcionário (RH) para ligar o cadastro.` };
  const cpf = String(f.cpf || '').replace(/\D/g, '');
  if (cpf.length !== 11) return { ok: false, erro: `CPF de ${f.nome_completo} ausente ou inválido na Ficha do RH.` };
  return { ok: true, func: { ...f, nome: String(f.nome_completo).trim(), cpf } };
}

async function carregarFechamento(db: Db, id: number) {
  const { data: f, error } = await db.from('comercial_comissao_fechamentos')
    .select('*, lancamentos:comercial_comissao_lancamentos(*)').eq('id', id).maybeSingle();
  if (error) throw error;
  return f as any;
}

/** PDF do demonstrativo do fechamento (para prévia e para a assinatura). */
export async function pdfDemonstrativo(db: Db, id: number): Promise<{ pdf: Uint8Array; nomeArquivo: string; titulo: string; fechamento: any; func: FuncionarioVendedor | null }> {
  const f = await carregarFechamento(db, id);
  if (!f) throw new Error('Fechamento não encontrado.');
  const fv = await funcionarioDoVendedor(db, f.vendedor_id);
  const func = fv.ok ? fv.func : null;
  const { data: colab } = await db.from('colaboradores').select('nome_exibicao, nome_completo').eq('id', f.vendedor_id).maybeSingle();
  const vendedor = func?.nome || String(colab?.nome_completo || colab?.nome_exibicao || `#${f.vendedor_id}`).trim();
  const { data: emp } = func?.empresa_id ? await db.from('empresas').select('nome, razao_social, nome_curto, cnpj').eq('id', func.empresa_id).maybeSingle() : { data: null as any };
  const empresaNome = String(emp?.razao_social || emp?.nome || 'RENTECH').toUpperCase();
  const cnpj = String(emp?.cnpj || '').replace(/\D/g, '');
  const linhas = ((f.lancamentos || []) as any[]).sort((a, b) => String(a.recebido_em).localeCompare(String(b.recebido_em)) || String(a.ficha_numero).localeCompare(String(b.ficha_numero)));
  const pdf = await gerarDemonstrativoComissaoPdf({
    logo: /ALFA/i.test(`${emp?.nome_curto || ''} ${emp?.nome || ''}`) ? 'ALFALIGHT' : 'RENTECH',
    empresa: empresaNome, empresaCnpj: cnpj.length === 14 ? cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : null,
    competencia: f.competencia, vendedor, cpf: func?.cpf || null, fechadoPor: f.fechado_por, fechadoEm: f.fechado_em,
    linhas: linhas.map(l => ({ ...l, valor_recebido: n(l.valor_recebido), pct_efetivo: n(l.pct_efetivo), valor_comissao: n(l.valor_comissao) })),
    valorRecebido: n(f.valor_recebido), valorComissao: n(f.valor_comissao),
  });
  const comp = String(f.competencia).slice(0, 7);
  const slug = vendedor.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  return { pdf, nomeArquivo: `bv-${comp}-${slug}.pdf`, titulo: `Demonstrativo de BV ${nomeCompetencia(f.competencia)} — ${vendedor}`, fechamento: f, func };
}

async function arquivarAssinado(db: Db, fechamentoId: number, url: string | null | undefined): Promise<string | null> {
  const token = await tokenAutentique();
  if (!url || !token) return null;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) return null;
  const caminho = `comissoes-bv/fechamento-${fechamentoId}-assinado.pdf`;
  const { error } = await db.storage.from(BUCKET_BV).upload(caminho, new Uint8Array(await resp.arrayBuffer()), { contentType: 'application/pdf', upsert: true });
  return error ? null : caminho;
}

/**
 * Aplica o estado do documento na Autentique ao fechamento.
 * false = o docId não é de um demonstrativo de BV (o webhook tenta outro fluxo).
 */
export async function processarEventoComissao(db: Db, docId: string): Promise<boolean> {
  const { data: f } = await db.from('comercial_comissao_fechamentos')
    .select('id, competencia, vendedor_id, assinatura_status, assinatura_sandbox, pdf_assinado_path').eq('autentique_doc_id', docId).maybeSingle();
  if (!f) return false;
  if (f.assinatura_status === 'CANCELADO') return true;
  if (f.assinatura_status === 'ASSINADO' && f.pdf_assinado_path) return true;
  const doc = await autentiqueConsultarDocumento(docId);
  const sig = ((doc?.signatures || []) as any[]).find(x => x?.action?.name === 'SIGN');
  const assinadoEm = sig?.signed?.created_at || null;
  const status = sig?.rejected?.created_at ? 'REJEITADO' : assinadoEm ? 'ASSINADO' : sig?.viewed?.created_at ? 'VISUALIZADO' : 'ENVIADO';
  const upd: Record<string, unknown> = { assinatura_status: status };
  if (status === 'ASSINADO') {
    upd.assinado_em = assinadoEm;
    const caminho = await arquivarAssinado(db, f.id, doc?.files?.signed || doc?.files?.pades).catch(() => null);
    if (caminho) upd.pdf_assinado_path = caminho;
  }
  await db.from('comercial_comissao_fechamentos').update(upd).eq('id', f.id);
  if (status !== f.assinatura_status && (status === 'ASSINADO' || status === 'REJEITADO')) {
    registrarLogAuditoria({
      usuario_nome: 'AUTENTIQUE', acao: status === 'ASSINADO' ? 'DEMONSTRATIVO DE BV ASSINADO' : 'DEMONSTRATIVO DE BV RECUSADO', setor: 'COMERCIAL',
      equipamento_nome: `${String(f.competencia).slice(0, 7)} · vendedor #${f.vendedor_id}${f.assinatura_sandbox ? ' (TESTE)' : ''}`,
    });
  }
  return true;
}

/** OP do BV paga → fechamento PAGO (mesmo esquema das multas/títulos: lê o status da OP). */
export async function sincronizarPagosPorOp(db: Db, fechamentoIds: number[]): Promise<void> {
  if (!fechamentoIds.length) return;
  const { data: ops } = await db.from('op_ordens_pagamento').select('comissao_fechamento_id, numero_op, status, pago_em')
    .in('comissao_fechamento_id', fechamentoIds).eq('status', 'PAGO');
  for (const o of (ops || []) as any[]) {
    await db.from('comercial_comissao_fechamentos')
      .update({ status: 'PAGO', pago_por: `OP #${o.numero_op}`, pago_em: o.pago_em || new Date().toISOString() })
      .eq('id', o.comissao_fechamento_id).eq('status', 'FECHADO');
  }
}

/** OP não reprovada do fechamento (uma por vez, como na rescisão). */
export async function opDoFechamento(db: Db, id: number): Promise<{ id: string; numero_op: number; status: string } | null> {
  const { data } = await db.from('op_ordens_pagamento').select('id, numero_op, status').eq('comissao_fechamento_id', id).neq('status', 'REPROVADA')
    .order('data_criacao', { ascending: false }).limit(1).maybeSingle();
  return (data as any) || null;
}

/** Pré-preenchimento de /admin/op/nova?comissaoFechamentoId= — só depois de assinado. */
export async function dadosOpComissao(db: Db, id: number) {
  const f = await carregarFechamento(db, id);
  if (!f) throw new Error('Fechamento não encontrado.');
  if (f.status === 'PAGO') throw new Error('Este BV já está pago.');
  if (f.assinatura_status !== 'ASSINADO') throw new Error('O demonstrativo do BV ainda não foi assinado pelo vendedor — a OP só é gerada depois da assinatura.');
  const op = await opDoFechamento(db, id);
  if (op) throw new Error(`Já existe a OP #${op.numero_op} (${op.status}) para este BV. Reprove-a antes de criar uma nova.`);
  if (!(n(f.valor_comissao) > 0)) throw new Error('O BV deste fechamento está zerado.');
  const fv = await funcionarioDoVendedor(db, f.vendedor_id);
  if (!fv.ok) throw new Error(fv.erro);
  const func = fv.func;
  const comp = nomeCompetencia(f.competencia);
  return {
    empresaId: func.empresa_id, natureza: NATUREZA_BV,
    favorecido: func.nome.toUpperCase(), cpf: func.cpf, endereco: func.endereco || '', celular: func.celular || '',
    pixChave: func.pix_chave || '', pixTipo: func.pix_tipo || '',
    bancoCodigo: func.banco_codigo || '', bancoAgencia: func.banco_agencia || '', bancoConta: func.banco_conta || '', bancoTipo: func.banco_tipo || '',
    itens: [{ descricao: `BV COLABORADORA — ${comp}`, qtd: 1, valor: n(f.valor_comissao) }],
    observacao: `REFERENTE AO BV (COMISSÃO DE VENDAS) DE ${comp} — ${f.qtd_lancamentos} RECEBIMENTO(S), DEMONSTRATIVO ASSINADO${f.assinatura_sandbox ? ' (TESTE)' : ''} — FECHAMENTO #${f.id}`,
  };
}
