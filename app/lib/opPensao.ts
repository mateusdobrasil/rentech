// app/lib/opPensao.ts
// OP do beneficiário da pensão alimentícia (pedido do usuário, 2026-12-05).
// Chamada ao FECHAR a folha do mês, o 13º (por parcela) ou as férias (Via
// Empresa). Uma OP por pensão e pagamento, ligada por pensao_id +
// pensao_referencia (app/lib/pensaoAlimenticia.ts → referenciaPensao*):
// - não existe → cria (natureza PENSÃO ALIMENTÍCIA = 03 - RH / 3.4 SALARIO)
//   e dispara e-mail/WhatsApp/push/P2S como qualquer OP nova;
// - existe pendente e ainda não foi ao banco → atualiza valor e vencimento
//   (fechar de novo depois de reabrir não duplica);
// - já paga/no banco → não mexe; avisa se o valor mudou.
// Pensão que saiu do pagamento (reabriu, encerrou e fechou de novo) com OP
// ainda aberta → só avisa: quem reprova é o Financeiro, em OPs.
//
// SEM 'use server': só o servidor chama, depois de validar a sessão.
import type { SupabaseClient } from '@supabase/supabase-js';
import { validarNovaOP } from '../admin/op/utils';
import { dispararEfeitosNovaOP } from '../admin/op/efeitosNovaOp';
import { atualizarContaPagarParaOP } from '../admin/financeiro/ops/enviarOpP2sCore';
import type { PensaoNoHolerite } from './pensaoAlimenticia';
import { filtrarPorFuncionario } from './funcionarioRef';

export const NATUREZA_PENSAO = 'PENSÃO ALIMENTÍCIA';

export interface ResultadoOpsPensao { criadas: number[]; atualizadas: number[]; avisos: string[] }
export const resultadoOpsVazio = (): ResultadoOpsPensao => ({ criadas: [], atualizadas: [], avisos: [] });
export const juntarResultadosOps = (a: ResultadoOpsPensao, b: ResultadoOpsPensao): ResultadoOpsPensao =>
  ({ criadas: [...a.criadas, ...b.criadas], atualizadas: [...a.atualizadas, ...b.atualizadas], avisos: [...a.avisos, ...b.avisos] });

const digitos = (s: string | null | undefined) => String(s || '').replace(/\D/g, '');
const formatarCpf = (s: string) => { const d = digitos(s); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : s; };
const formatarCelular = (s: string) => {
  let d = digitos(s);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return s;
};
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const arred = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export async function gerarOpsPensao(db: SupabaseClient, p: {
  referencia: string;                       // '2026-11' | '13-2026-P1' | 'FERIAS-123'
  rotuloPagamento: string;                  // 'Folha 11/2026', '13º 2026 — 1ª parcela', 'Férias 05/01/2027'
  vencimento: string;                       // AAAA-MM-DD
  funcionario: { nome: string; empresaId: number | null };
  linhas: PensaoNoHolerite[];               // pensões descontadas neste pagamento
  pensaoIdsDoFuncionario: number[];         // todas as pensões dele (para achar OP órfã)
  solicitante: { nome: string; email: string };
}): Promise<ResultadoOpsPensao> {
  const r = resultadoOpsVazio();
  const linhas = p.linhas.filter(l => l.pensaoId && l.valor > 0);
  const idsComValor = new Set(linhas.map(l => l.pensaoId as number));

  let opPorPensao = new Map<number, any>();
  if (p.pensaoIdsDoFuncionario.length > 0) {
    const { data: existentes, error } = await db.from('op_ordens_pagamento')
      .select('id, numero_op, status, pago_em, total_geral, pensao_id')
      .in('pensao_id', p.pensaoIdsDoFuncionario).eq('pensao_referencia', p.referencia).neq('status', 'REPROVADA');
    if (error) {
      // Antes do SQL as colunas não existem: o fechamento segue, sem OP.
      r.avisos.push(/pensao_/.test(error.message) ? 'OP da pensão não gerada: rode o SQL .sql/Pendentes/folha_pensao_alimenticia.sql.' : `OP da pensão: ${error.message}`);
      return r;
    }
    (existentes || []).filter(o => !idsComValor.has(o.pensao_id)).forEach(o => {
      if (o.status === 'PENDENTE' && !o.pago_em) r.avisos.push(`${p.funcionario.nome}: a OP #${o.numero_op} da pensão (${p.rotuloPagamento}) continua aberta, mas a pensão não foi descontada agora. Reprove-a em OPs se não vale mais.`);
    });
    opPorPensao = new Map((existentes || []).map(o => [o.pensao_id as number, o]));
  }
  if (linhas.length === 0) return r;

  const { data: pensoes } = await db.from('folha_pensao_alimenticia').select('*').in('id', [...idsComValor]);
  const pensaoPorId = new Map((pensoes || []).map(x => [x.id as number, x]));

  for (const linha of linhas) {
    const pensao = pensaoPorId.get(linha.pensaoId as number);
    if (!pensao) { r.avisos.push(`${p.funcionario.nome}: pensão #${linha.pensaoId} não encontrada — OP não gerada.`); continue; }
    const valor = arred(linha.valor);
    const pix = pensao.tipo_pagamento === 'PIX';
    const descricaoItem = `PENSÃO ALIMENTÍCIA — ${p.rotuloPagamento.toUpperCase()} — DESCONTO DE ${p.funcionario.nome}`.slice(0, 200);
    const dadosOp: Record<string, any> = {
      natureza_pagamento: NATUREZA_PENSAO,
      os_numero: '', os_cliente: '', os_evento: '',
      os_periodo: p.rotuloPagamento.toUpperCase(),
      empresa_id: p.funcionario.empresaId,
      empresa_recebedora: String(pensao.beneficiario_nome || '').toUpperCase(),
      cnpj_cpf_recebedora: formatarCpf(pensao.beneficiario_cpf),
      endereco_recebedora: '',
      telefone_recebedora: formatarCelular(pensao.beneficiario_celular),
      cpf_signatario: formatarCpf(pensao.beneficiario_cpf),
      tipo_pagamento: pix ? 'PIX' : 'TRANSFERÊNCIA',
      chave_pix: pix ? (pensao.pix_tipo || '') : '',
      dados_pagamento: pix ? (pensao.pix_chave || '') : `AG ${pensao.banco_agencia} / CC ${pensao.banco_conta} / BANCO ${pensao.banco_codigo}`,
      banco_codigo: pix ? null : pensao.banco_codigo,
      banco_agencia: pix ? null : pensao.banco_agencia,
      banco_conta: pix ? null : pensao.banco_conta,
      banco_tipo: pix ? null : (pensao.banco_tipo || 'CORRENTE'),
      itens: [{ descricao: descricaoItem, qtd: 1, valor_unitario: valor, total: valor }],
      total_geral: valor,
      data_vencimento: p.vencimento,
      observacao: `PENSÃO ALIMENTÍCIA DESCONTADA DE ${p.funcionario.nome} — ${p.rotuloPagamento.toUpperCase()} — ${linha.formula}. GERADA AUTOMATICAMENTE NO FECHAMENTO.`.toUpperCase(),
    };

    const existente = opPorPensao.get(linha.pensaoId as number);
    if (existente) {
      const mudou = Math.abs(Number(existente.total_geral) - valor) >= 0.01;
      if (existente.status !== 'PENDENTE' || existente.pago_em) {
        if (mudou) r.avisos.push(`${p.funcionario.nome}: a OP #${existente.numero_op} da pensão (${p.rotuloPagamento}) já foi paga com ${moeda(Number(existente.total_geral))}; o desconto agora é ${moeda(valor)}. Acerte a diferença à parte.`);
        continue;
      }
      const { data: op, error } = await db.from('op_ordens_pagamento')
        .update({ ...dadosOp, updated_at: new Date().toISOString() }).eq('id', existente.id)
        .select('id, numero_op, os_numero, os_cliente, os_evento, natureza_pagamento, empresa_recebedora, cnpj_cpf_recebedora, total_geral, data_vencimento, observacao, itens, p2s_conta_pagar_oid')
        .single();
      if (error) { r.avisos.push(`${p.funcionario.nome}: não foi possível atualizar a OP #${existente.numero_op}: ${error.message}`); continue; }
      try { await atualizarContaPagarParaOP(op as any, p.solicitante.nome); } catch (e) { console.error('OP da pensão atualizada, mas o PrimeStart falhou:', e); }
      r.atualizadas.push(existente.numero_op);
      continue;
    }

    const payload = {
      ...dadosOp,
      responsavel_nome: p.solicitante.nome.toUpperCase(),
      responsavel_email: p.solicitante.email,
      file_url: '', file_urls: [],
      pensao_id: linha.pensaoId, pensao_referencia: p.referencia,
    };
    const erro = validarNovaOP(payload as any);
    if (erro) { r.avisos.push(`${p.funcionario.nome}: OP da pensão para ${pensao.beneficiario_nome} não gerada — ${erro} Confira o cadastro da pensão.`); continue; }
    const { data: nova, error } = await db.from('op_ordens_pagamento').insert([payload]).select('id, numero_op').single();
    if (error) { r.avisos.push(`${p.funcionario.nome}: OP da pensão não gerada: ${error.message}`); continue; }
    await dispararEfeitosNovaOP({ ...payload, id: nova.id, numero_op: nova.numero_op });
    r.criadas.push(nova.numero_op);
  }
  return r;
}

// Pensões cadastradas para o funcionário (tabela nova: sempre com funcionario_id).
// Antes do SQL a tabela não existe: devolve [] e nada muda no fechamento.
export async function pensoesDoFuncionario(db: SupabaseClient, funcionarioId: string | null | undefined, funcionarioNome: string): Promise<any[]> {
  const { data, error } = await filtrarPorFuncionario(db.from('folha_pensao_alimenticia').select('*'), { funcionarioId, funcionarioNome });
  if (error) return [];
  return data || [];
}
