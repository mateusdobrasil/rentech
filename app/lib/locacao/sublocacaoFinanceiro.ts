// app/lib/locacao/sublocacaoFinanceiro.ts
// Sublocação integrada ao Financeiro (pedido do Comercial + Financeiro,
// 2026-12-16). Decisões do usuário:
//   * a vendedora cadastra NA OS (OS obrigatória), com fornecedor, valores,
//     forma/dados de pagamento, condição combinada e as parcelas;
//   * cada vencimento tem de ficar DEPOIS da previsão de recebimento da OS
//     (1ª parcela do cliente) + a margem de Parâmetros do Financeiro — se não
//     ficar, o sistema SÓ AVISA (alerta na sublocação e na OP);
//   * confirmada a sublocação, gera uma OP por parcela, "aguardando cobrança
//     do fornecedor" — o Financeiro clica "Cobrança conferida" ao receber a
//     cobrança formal e conferir; ou reprova com motivo → a sublocação volta
//     para a vendedora corrigir; corrigida, gera OP nova;
//   * o BV da OS só libera com tudo conferido (sublocacaoPendencia.ts).
// SEM 'use server' e SEM checagem de acesso: quem chama já validou.
import type { supabaseAdmin } from '../supabase';
import { dataValida } from './datas';
import { numeroFichaPorId } from './fichaNumero';
import { validarNovaOP } from '../../admin/op/utils';
import { dispararEfeitosNovaOP } from '../../admin/op/efeitosNovaOp';
import { carregarSublocacao, dadosOpSublocacao, numeroSublocacao } from './sublocacao';
import { faltaSqlSublocacao, MSG_SQL_SUBLOCACAO, registrarHistoricoSublocacao, formatarCpf, formatarDoc, formatarCelular, previsaoRecebimentoOs, alertaParcela, type ParcelaSublocacao } from './sublocacaoPagamento';
export { faltaSqlSublocacao, MSG_SQL_SUBLOCACAO, registrarHistoricoSublocacao, previsaoRecebimentoOs, margemSublocacaoDias, alertaVencimentos } from './sublocacaoPagamento';

type Db = ReturnType<typeof supabaseAdmin>;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const arred = (v: number) => Math.round(v * 100) / 100;
const br = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : '—');
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// ============================================================================
// OPs AUTOMÁTICAS (uma por parcela), aguardando a cobrança do fornecedor
// ============================================================================
export interface ResultadoOpsSublocacao { criadas: number[]; aviso: string | null }

export async function gerarOpsSublocacao(db: Db, id: number, solicitante: { nome: string; email: string }, opcoes: { efeitos: boolean }): Promise<ResultadoOpsSublocacao> {
  const atual = await carregarSublocacao(db, id);
  if (!atual) throw new Error('Sublocação não encontrada.');
  const s = atual.sublocacao;
  if (!['CONFIRMADO', 'ENCERRADO'].includes(s.status)) return { criadas: [], aviso: null };
  if (atual.ops.some((o: any) => o.status !== 'REPROVADA')) return { criadas: [], aviso: null };   // já tem OP em aberto
  const parcelas = ((s.parcelas || []) as ParcelaSublocacao[]).filter(p => dataValida(p.vencimento) && n(p.valor) > 0);
  if (!s.forma_pagamento || !parcelas.length) return { criadas: [], aviso: `${atual.numero}: sem forma de pagamento/vencimentos — a OP não foi gerada. Edite a sublocação e informe o pagamento.` };

  const base = await dadosOpSublocacao(db, id);
  const prev = s.ficha_reserva_id ? await previsaoRecebimentoOs(db, s.ficha_reserva_id) : null;
  const pd = (s.pagamento_dados || {}) as any;
  const pix = s.forma_pagamento === 'PIX', ted = s.forma_pagamento === 'TRANSFERÊNCIA';
  const dadosPagamento = pix ? String(pd.pix_chave || '')
    : ted ? `AG ${pd.banco_agencia} / CC ${pd.banco_conta} / BANCO ${pd.banco_codigo}`
      : 'BOLETO — VEM COM A COBRANÇA DO FORNECEDOR';
  const total = arred(parcelas.reduce((a, p) => a + n(p.valor), 0));
  const unica = parcelas.length === 1 && Math.abs(total - base.total) < 0.01;

  const criadas: number[] = [];
  for (let i = 0; i < parcelas.length; i++) {
    const p = parcelas[i];
    const rotulo = parcelas.length > 1 ? ` — PARCELA ${i + 1}/${parcelas.length}` : '';
    const alerta = prev ? alertaParcela(p, prev) : null;
    const itens = unica
      ? base.itens.map(it => ({ descricao: it.descricao, qtd: it.qtd, valor_unitario: it.valor, total: arred(it.qtd * it.valor) }))
      : [{ descricao: `SUBLOCAÇÃO ${atual.numero}${rotulo}`.slice(0, 150), qtd: 1, valor_unitario: arred(n(p.valor)), total: arred(n(p.valor)) }];
    const payload: Record<string, any> = {
      natureza_pagamento: base.natureza || 'SUBLOCAÇÃO',
      os_numero: base.os?.numero || '', os_cliente: String(base.os?.cliente || '').toUpperCase(), os_evento: String(base.os?.evento || '').toUpperCase(), os_periodo: base.os?.periodo || '',
      empresa_id: s.empresa_id,
      empresa_recebedora: base.favorecido,
      cnpj_cpf_recebedora: formatarDoc(base.documento),
      endereco_recebedora: String(base.endereco || '').toUpperCase(),
      telefone_recebedora: formatarCelular(s.signatario_celular || ''),
      cpf_signatario: formatarCpf(s.signatario_cpf || ''),
      tipo_pagamento: s.forma_pagamento,
      chave_pix: pix ? (pd.pix_tipo || '') : '',
      dados_pagamento: dadosPagamento,
      banco_codigo: ted ? pd.banco_codigo : null, banco_agencia: ted ? pd.banco_agencia : null, banco_conta: ted ? pd.banco_conta : null, banco_tipo: ted ? (pd.banco_tipo || 'CORRENTE') : null,
      itens, total_geral: arred(n(p.valor)),
      data_vencimento: p.vencimento,
      observacao: `${base.observacao}${rotulo} — CONDIÇÃO: ${String(s.condicoes || '').toUpperCase()} — GERADA AUTOMATICAMENTE; AGUARDANDO A COBRANÇA DO FORNECEDOR.`.slice(0, 1200),
      responsavel_nome: solicitante.nome.toUpperCase(), responsavel_email: solicitante.email,
      file_url: '', file_urls: [],
      sublocacao_id: id,
      aguardando_cobranca: true,
      alerta_vencimento: alerta,
    };
    const erro = validarNovaOP(payload as any);
    if (erro) return { criadas, aviso: `${atual.numero}: OP não gerada — ${erro}` };
    const { data: nova, error } = await db.from('op_ordens_pagamento').insert([payload]).select('id, numero_op').single();
    if (error) {
      if (faltaSqlSublocacao(error)) throw new Error(MSG_SQL_SUBLOCACAO);
      throw error;
    }
    criadas.push(nova.numero_op);
    if (opcoes.efeitos) await dispararEfeitosNovaOP({ ...payload, id: nova.id, numero_op: nova.numero_op });
    await registrarHistoricoSublocacao(db, id, 'OP_GERADA', `OP #${nova.numero_op} gerada${rotulo.toLowerCase()} — ${brl(n(p.valor))}, vence ${br(p.vencimento)}; aguardando a cobrança do fornecedor.${alerta ? ' ⚠ Vencimento antes do recebimento previsto da OS.' : ''}`, solicitante.nome);
  }
  await db.from('locacao_sublocacoes').update({ correcao_pendente: false, atualizado_em: new Date().toISOString() }).eq('id', id);
  if (s.ficha_reserva_id) {
    await db.from('locacao_fichas_reserva_historico').insert({ ficha_id: s.ficha_reserva_id, usuario: solicitante.nome, acao: 'SUBLOCACAO', detalhe: `${atual.numero}: OP ${criadas.map(x => `#${x}`).join(', ')} gerada(s) para o Financeiro (aguardando a cobrança do fornecedor)` });
  }
  return { criadas, aviso: null };
}

// ============================================================================
// FINANCEIRO: CONFERIR A COBRANÇA / REPROVAR (devolve para a vendedora)
// ============================================================================
export async function conferirCobrancaOp(db: Db, opId: string, usuario: string, observacao?: string | null): Promise<{ numero_op: number; sublocacao_id: number | null }> {
  const { data: op, error } = await db.from('op_ordens_pagamento').select('id, numero_op, status, aguardando_cobranca, sublocacao_id, observacao').eq('id', opId).maybeSingle();
  if (error) { if (faltaSqlSublocacao(error)) throw new Error(MSG_SQL_SUBLOCACAO); throw error; }
  if (!op) throw new Error('OP não encontrada.');
  if (op.status !== 'PENDENTE') throw new Error(`Só OP pendente pode ser conferida (status: ${op.status}).`);
  if (!op.aguardando_cobranca) throw new Error('Esta OP não está aguardando cobrança.');
  const nota = `[COBRANÇA CONFERIDA em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} por ${usuario}]${observacao?.trim() ? `: ${observacao.trim()}` : ''}`;
  const { error: eU } = await db.from('op_ordens_pagamento').update({
    aguardando_cobranca: false, cobranca_conferida_em: new Date().toISOString(), cobranca_conferida_por: usuario,
    observacao: [op.observacao, nota].filter(Boolean).join(' '), updated_at: new Date().toISOString(),
  }).eq('id', opId).eq('status', 'PENDENTE');
  if (eU) throw eU;
  if (op.sublocacao_id) await registrarHistoricoSublocacao(db, op.sublocacao_id, 'COBRANCA_CONFERIDA', `Financeiro conferiu a cobrança do fornecedor da OP #${op.numero_op}${observacao?.trim() ? `: ${observacao.trim()}` : ''}.`, usuario);
  return { numero_op: op.numero_op, sublocacao_id: op.sublocacao_id };
}

export interface DevolucaoCorrecao { sublocacaoId: number; numero: string; osNumero: string | null; responsavelPerfilId: string | null; responsavelNome: string | null }

/** Chamada DEPOIS de reprovar a OP de uma sublocação: volta para a vendedora corrigir. */
export async function devolverSublocacaoParaCorrecao(db: Db, sublocacaoId: number, numeroOp: number, motivo: string, usuario: string): Promise<DevolucaoCorrecao | null> {
  const { data: s, error } = await db.from('locacao_sublocacoes').select('id, status, ficha_reserva_id, responsavel_perfil_id, responsavel_nome').eq('id', sublocacaoId).maybeSingle();
  if (error) { if (faltaSqlSublocacao(error)) return null; throw error; }
  if (!s || s.status === 'CANCELADO') return null;
  await db.from('locacao_sublocacoes').update({
    correcao_pendente: true, correcao_motivo: motivo.trim(), correcao_em: new Date().toISOString(), correcao_por: usuario, atualizado_em: new Date().toISOString(),
  }).eq('id', sublocacaoId);
  const numero = numeroSublocacao(sublocacaoId);
  await registrarHistoricoSublocacao(db, sublocacaoId, 'REPROVADA_FINANCEIRO', `Financeiro reprovou a OP #${numeroOp}: ${motivo.trim()}. Voltou para a vendedora corrigir.`, usuario);
  if (s.ficha_reserva_id) {
    await db.from('locacao_fichas_reserva_historico').insert({ ficha_id: s.ficha_reserva_id, usuario, acao: 'SUBLOCACAO', detalhe: `${numero}: OP #${numeroOp} reprovada pelo Financeiro — ${motivo.trim()} (voltou para correção)` });
  }
  return { sublocacaoId, numero, osNumero: s.ficha_reserva_id ? numeroFichaPorId(s.ficha_reserva_id) : null, responsavelPerfilId: s.responsavel_perfil_id, responsavelNome: s.responsavel_nome };
}

/** Situação financeira resumida da sublocação (lista, OS, tela). */
export function situacaoFinanceira(s: { status: string; correcao_pendente?: boolean | null }, ops: { status: string; total_geral: number | string; aguardando_cobranca?: boolean | null }[], custo: number): { codigo: string; rotulo: string } {
  if (s.status === 'CANCELADO') return { codigo: 'CANCELADA', rotulo: 'cancelada' };
  if (s.status === 'SOLICITADO') return { codigo: 'AGUARDANDO_PARCEIRO', rotulo: 'aguardando o parceiro' };
  if (s.correcao_pendente) return { codigo: 'CORRECAO', rotulo: 'devolvida para correção' };
  const validas = ops.filter(o => o.status !== 'REPROVADA');
  const emOp = validas.reduce((a, o) => a + n(o.total_geral), 0);
  if (custo > 0.009 && emOp + 0.01 < custo) return { codigo: 'SEM_OP', rotulo: validas.length ? 'parte sem OP' : 'sem OP' };
  if (validas.some(o => o.status !== 'PAGO' && o.aguardando_cobranca !== false)) return { codigo: 'AGUARDANDO_COBRANCA', rotulo: 'aguardando cobrança' };
  if (validas.length && validas.every(o => o.status === 'PAGO')) return { codigo: 'PAGA', rotulo: 'paga' };
  return { codigo: 'CONFERIDA', rotulo: 'conferida pelo Financeiro' };
}
