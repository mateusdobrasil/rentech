// app/lib/financeiro/bolecodeConferencia.ts
// Conferência ATIVA dos boletos (BoleCode) no Itaú — não depende do aviso.
//
// Por quê: em 18/12/2026 o 1º BoleCode real foi pago pelo QR do PIX, o Itaú
// liquidou o boleto ("Baixada — liquidado") e o aviso de boletos (webhook
// notificacoes_boletos) NÃO chegou. A consulta boletoscash/v2/boletos mostra
// o pagamento (pagamentos_cobranca, forma "QR Code Pix") e o motivo da baixa.
//
// Para cada título com boleto EMITIDO:
//   - pago no Itaú + título ABERTO    → baixa o título (mesma baixa do aviso)
//   - pago no Itaú + título PAGO      → só marca o boleto como baixado
//   - pago no Itaú + título CANCELADO → marca "pago depois de cancelado" (conferir/devolver)
//   - baixado sem pagamento + CANCELADO → resolve a pendência "boleto ativo"
//   - baixado sem pagamento + ABERTO  → só informa (boleto saiu do banco, o título não)
//   - em aberto no Itaú               → nada
// Roda no botão "Conferir pagamento no Itaú" (modal 🧾 Boleto) e no cron
// /api/cron/conferir-boletos (de hora em hora, horário comercial).
import { supabaseAdmin } from '../supabase';
import { chamarApiItauUrl, type AmbienteItau } from '../itauSispag';
import { contaCobrancaEmpresa, baixarTituloPagoNoItau } from '../itauCobranca';
import { URL_CONSULTA_BOLETOS, mensagemErroItau } from './bolecodeEmissao';
import { formatarMoeda } from '../formatadores';

type Db = ReturnType<typeof supabaseAdmin>;

export const USUARIO_CONFERENCIA = 'ITAÚ (CONFERÊNCIA AUTOMÁTICA)';

export type SituacaoConferencia =
  | 'BAIXADO'              // título baixado agora
  | 'JA_PAGO'              // título já estava pago; boleto marcado como baixado
  | 'EM_ABERTO'            // sem pagamento no Itaú
  | 'PAGO_APOS_CANCELAR'   // cliente pagou um título cancelado
  | 'BAIXADO_SEM_PAGAMENTO'
  | 'NAO_ENCONTRADO'
  | 'ERRO';

export type ResultadoConferencia = { id: number; nossoNumero: string | null; situacao: SituacaoConferencia; mensagem: string };

const COLUNAS = 'id, empresa_id, parceiro_id, descricao, valor, status, observacoes, avaria_id, boleto_status, boleto_ambiente, boleto_nosso_numero, boleto_id_boleto, boleto_txid, boleto_resposta';

const num = (v: unknown) => {
  const x = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
};
const dataBR = (iso: string) => iso.split('-').reverse().join('/');

/** O que o Itaú diz do boleto: situação, pagamentos e baixa. null = não achou. */
export async function situacaoNoItau(ambiente: AmbienteItau, idBeneficiario: string, nossoNumero: string) {
  const r = await chamarApiItauUrl(ambiente, URL_CONSULTA_BOLETOS, {
    query: { id_beneficiario: idBeneficiario, codigo_carteira: '109', nosso_numero: nossoNumero.padStart(8, '0') },
  });
  if (!r.ok) throw new Error(mensagemErroItau(r.status, r.data, 'a consulta de boletos'));
  const b: any = Array.isArray(r.data?.data) ? r.data.data[0] : null;
  if (!b) return null;
  const db = b.dado_boleto || {};
  const ind = Array.isArray(db.dados_individuais_boleto) ? db.dados_individuais_boleto[0] || {} : {};
  const pagamentos: any[] = Array.isArray(db.pagamentos_cobranca) ? db.pagamentos_cobranca : [];
  const valorPago = Math.round(pagamentos.reduce((s, p) => s + num(p.valor_pago_total_cobranca), 0) * 100) / 100;
  const ultimo = pagamentos.map(p => String(p.data_inclusao_pagamento || '')).filter(Boolean).sort().pop() || '';
  return {
    situacao: String(ind.situacao_geral_boleto || '') || null,
    valorPago,
    dataPagamento: /^\d{4}-\d{2}-\d{2}/.test(ultimo) ? ultimo.slice(0, 10) : null,
    pix: pagamentos.some(p => /pix/i.test(String(p.forma_pagamento || ''))),
    formas: [...new Set(pagamentos.map(p => String(p.forma_pagamento || '')).filter(Boolean))].join(', '),
    motivoBaixa: String(db.baixa?.motivo_baixa || '') || null,
    pagamentos,
  };
}

async function registrarNotificacao(db: Db, t: any, idBeneficiario: string, s: Awaited<ReturnType<typeof situacaoNoItau>>, resultado: string, mensagem: string, origem: string) {
  await db.from('financeiro_itau_notificacoes').insert({
    empresa_id: t.empresa_id, origem, id_beneficiario: idBeneficiario, nosso_numero: t.boleto_nosso_numero,
    id_boleto: t.boleto_id_boleto, txid: t.boleto_txid, end_to_end_id: null,
    valor_pago: s?.valorPago || null, data_pagamento: s?.dataPagamento || null,
    titulo_id: t.id, resultado, mensagem: mensagem || null,
    payload: s ? { situacao: s.situacao, pagamentos: s.pagamentos, motivo_baixa: s.motivoBaixa } : null,
  });
}

async function conferirUm(db: Db, t: any, idBeneficiario: string, usuario: string, origem = 'CONFERENCIA'): Promise<ResultadoConferencia> {
  const nn = t.boleto_nosso_numero ? String(t.boleto_nosso_numero) : null;
  const fim = (situacao: SituacaoConferencia, mensagem: string): ResultadoConferencia => ({ id: t.id, nossoNumero: nn, situacao, mensagem });
  if (!nn || !t.boleto_ambiente) return fim('ERRO', 'Título sem nosso número/ambiente do boleto.');

  let s: Awaited<ReturnType<typeof situacaoNoItau>>;
  try {
    s = await situacaoNoItau(t.boleto_ambiente, idBeneficiario, nn);
  } catch (e: any) {
    return fim('ERRO', e?.message || String(e));
  }
  if (!s) return fim('NAO_ENCONTRADO', `O Itaú não encontrou o boleto ${nn}.`);

  const agora = new Date().toISOString();
  const resposta = (t.boleto_resposta && typeof t.boleto_resposta === 'object') ? t.boleto_resposta : {};

  if (s.valorPago > 0) {
    const quando = s.dataPagamento ? ` em ${dataBR(s.dataPagamento)}` : '';
    const como = s.formas ? ` (${s.formas})` : '';
    if (t.status === 'ABERTO') {
      const b = await baixarTituloPagoNoItau(db, t, {
        valorPago: s.valorPago, dataPagamento: s.dataPagamento || agora.slice(0, 10), pix: s.pix, nossoNumero: nn,
      }, usuario, origem === 'PIX' ? 'pelo aviso de PIX do Itaú' : 'pela conferência no Itaú');
      await registrarNotificacao(db, t, idBeneficiario, s, b.resultado, b.mensagem, origem);
      if (b.resultado === 'BAIXADO') return fim('BAIXADO', `Pago${quando}${como}: ${formatarMoeda(s.valorPago)}. Título baixado.`);
      if (b.resultado === 'JA_BAIXADO') return fim('JA_PAGO', 'O título já estava pago.');
      return fim('ERRO', `Pago no Itaú${quando}, mas a baixa falhou: ${b.mensagem}`);
    }
    if (t.status === 'PAGO') {
      await db.from('financeiro_titulos_receber').update({ boleto_status: 'BAIXADO', atualizado_em: agora }).eq('id', t.id).eq('boleto_status', 'EMITIDO');
      return fim('JA_PAGO', `Pago${quando}${como}; o título já estava baixado.`);
    }
    // CANCELADO e pago: dinheiro entrou de um título que não devia ser cobrado
    const msg = `Título CANCELADO, mas o cliente pagou ${formatarMoeda(s.valorPago)}${quando}${como}. Conferir: reativar a cobrança ou devolver o valor.`;
    await db.from('financeiro_titulos_receber').update({
      boleto_status: 'BAIXADO', atualizado_em: agora,
      boleto_resposta: { ...resposta, pago_apos_cancelar: { valor: s.valorPago, data: s.dataPagamento, formas: s.formas, conferido_em: agora } },
    }).eq('id', t.id).eq('boleto_status', 'EMITIDO');
    await registrarNotificacao(db, t, idBeneficiario, s, 'IGNORADO', msg, origem);
    return fim('PAGO_APOS_CANCELAR', msg);
  }

  if (s.situacao && /baixad/i.test(s.situacao)) {
    const motivo = s.motivoBaixa ? ` (${s.motivoBaixa})` : '';
    if (t.status === 'CANCELADO') {
      const semPendencia: any = { ...resposta };
      delete semPendencia.baixa_pendente;
      await db.from('financeiro_titulos_receber').update({
        boleto_status: 'BAIXADO', atualizado_em: agora,
        boleto_resposta: { ...semPendencia, baixa: { ...(resposta as any).baixa, em: agora, por: usuario, via: 'conferência no Itaú' } },
      }).eq('id', t.id).eq('boleto_status', 'EMITIDO');
      return fim('BAIXADO_SEM_PAGAMENTO', `Boleto já baixado no Itaú${motivo}. Pendência resolvida.`);
    }
    return fim('BAIXADO_SEM_PAGAMENTO', `O boleto foi baixado no Itaú sem pagamento${motivo}, mas o título segue em aberto.`);
  }

  return fim('EM_ABERTO', `Sem pagamento no Itaú até agora (situação: ${s.situacao || '—'}).`);
}

/** Botão do modal: confere um título. */
export async function conferirPagamentoTitulo(db: Db, tituloId: number, usuario: string, origem = 'CONFERENCIA'): Promise<ResultadoConferencia | { erro: string }> {
  const { data: t, error } = await db.from('financeiro_titulos_receber').select(COLUNAS).eq('id', tituloId).maybeSingle();
  if (error) return { erro: error.message };
  if (!t) return { erro: 'Título não encontrado.' };
  if (!t.boleto_nosso_numero || !['EMITIDO', 'BAIXADO'].includes(String(t.boleto_status))) return { erro: 'Este título não tem boleto emitido.' };
  const conta = await contaCobrancaEmpresa(db, t.empresa_id);
  if ('erro' in conta) return { erro: conta.erro };
  return conferirUm(db, t, conta.idBeneficiario, usuario, origem);
}

/** Cron: confere todos os boletos emitidos ainda não resolvidos, dentro do tempo dado. */
export async function conferirBoletosEmitidos(db: Db, orcamentoMs: number) {
  const inicio = Date.now();
  const { data, error } = await db.from('financeiro_titulos_receber').select(COLUNAS)
    .eq('boleto_status', 'EMITIDO').not('boleto_nosso_numero', 'is', null)
    .order('vencimento', { ascending: true }).limit(1000);
  if (error) throw new Error(error.message);
  const contas = new Map<number, { idBeneficiario: string } | { erro: string }>();
  const resultados: ResultadoConferencia[] = [];
  let pulados = 0;
  for (const t of data || []) {
    if (Date.now() - inicio > orcamentoMs) { pulados++; continue; }
    if (!contas.has(t.empresa_id)) contas.set(t.empresa_id, await contaCobrancaEmpresa(db, t.empresa_id));
    const c = contas.get(t.empresa_id)!;
    if ('erro' in c) { resultados.push({ id: t.id, nossoNumero: t.boleto_nosso_numero, situacao: 'ERRO', mensagem: c.erro }); continue; }
    resultados.push(await conferirUm(db, t, c.idBeneficiario, USUARIO_CONFERENCIA));
  }
  const conta = (s: SituacaoConferencia) => resultados.filter(r => r.situacao === s).length;
  return {
    conferidos: resultados.length, pulados,
    baixados: conta('BAIXADO'), emAberto: conta('EM_ABERTO'), pagosAposCancelar: conta('PAGO_APOS_CANCELAR'),
    erros: conta('ERRO') + conta('NAO_ENCONTRADO'),
    detalhes: resultados.filter(r => r.situacao !== 'EM_ABERTO'),
  };
}
