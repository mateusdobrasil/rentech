// app/lib/locacao/sublocacaoPendencia.ts
// Pendência de sublocação por OS — trava o BV (pedido do Comercial +
// Financeiro, 2026-12-16): enquanto a sublocação da OS não estiver
// regularizada e validada pelo Financeiro, o BV daquela OS não é liberado.
// Pendente quando alguma sublocação não cancelada (com custo) está:
//   * solicitada (o parceiro ainda não confirmou);
//   * devolvida para correção (OP reprovada pelo Financeiro);
//   * com custo fora de OP (ex.: avaria cobrada depois, sem OP);
//   * com OP aguardando a cobrança do fornecedor (não conferida).
// OP paga conta como conferida. Liberada em = a última conferência/pagamento.
// Arquivo leve de propósito (comissoes.ts importa daqui; sublocacao.ts puxa
// disponibilidade/PDF). SEM checagem de acesso — quem chama valida.
import type { supabaseAdmin } from '../supabase';

type Db = ReturnType<typeof supabaseAdmin>;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const numeroSub = (id: number) => `SL-${String(id).padStart(5, '0')}`;
const brl = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface PendenciaSublocacaoFicha {
  pendente: boolean;
  /** Texto curto do que falta ("SL-00003: OP #812 aguardando a cobrança do fornecedor"). */
  motivo: string;
  /** Data (AAAA-MM-DD) da última conferência/pagamento das OPs — quando o BV foi liberado. */
  liberadaEm: string | null;
}

const ehFaltaColuna = (e: any) => /aguardando_cobranca|cobranca_conferida|correcao_pendente|column/i.test(String(e?.message || ''));

export async function pendenciasSublocacaoFichas(db: Db, fichaIds: number[]): Promise<Map<number, PendenciaSublocacaoFicha>> {
  const out = new Map<number, PendenciaSublocacaoFicha>();
  const ids = [...new Set(fichaIds.filter(Boolean))];
  for (let i = 0; i < ids.length; i += 300) {
    const lote = ids.slice(i, i + 300);
    let rS: any = await db.from('locacao_sublocacoes').select('id, ficha_reserva_id, status, valor_frete, correcao_pendente, itens:locacao_sublocacao_itens(valor_total)')
      .in('ficha_reserva_id', lote).neq('status', 'CANCELADO');
    if (rS.error && ehFaltaColuna(rS.error)) {
      rS = await db.from('locacao_sublocacoes').select('id, ficha_reserva_id, status, valor_frete, itens:locacao_sublocacao_itens(valor_total)')
        .in('ficha_reserva_id', lote).neq('status', 'CANCELADO');
    }
    if (rS.error) throw rS.error;
    const subs = (rS.data || []) as any[];
    if (!subs.length) continue;
    const subIds = subs.map(s => s.id);
    let rO: any = await db.from('op_ordens_pagamento').select('sublocacao_id, numero_op, status, total_geral, pago_em, aguardando_cobranca, cobranca_conferida_em').in('sublocacao_id', subIds);
    if (rO.error && ehFaltaColuna(rO.error)) rO = await db.from('op_ordens_pagamento').select('sublocacao_id, numero_op, status, total_geral, pago_em').in('sublocacao_id', subIds);
    if (rO.error) throw rO.error;
    const { data: avs, error: eA } = await db.from('locacao_avarias').select('sublocacao_id, valor_parceiro').in('sublocacao_id', subIds);
    if (eA) throw eA;
    const ops = (rO.data || []) as any[];

    for (const s of subs) {
      const custo = ((s.itens || []) as any[]).reduce((a, it) => a + n(it.valor_total), 0) + n(s.valor_frete)
        + ((avs || []) as any[]).filter(a => a.sublocacao_id === s.id).reduce((a, x) => a + n(x.valor_parceiro), 0);
      if (custo <= 0.009) continue;
      const num = numeroSub(s.id);
      const validas = ops.filter(o => o.sublocacao_id === s.id && o.status !== 'REPROVADA');
      const motivos: string[] = [];
      if (s.status === 'SOLICITADO') motivos.push(`${num} aguardando o parceiro confirmar`);
      if (s.correcao_pendente) motivos.push(`${num} devolvida pelo Financeiro para correção`);
      const emOp = validas.reduce((a, o) => a + n(o.total_geral), 0);
      if (s.status !== 'SOLICITADO' && !s.correcao_pendente && emOp + 0.01 < custo) motivos.push(`${num}: R$ ${brl(custo - emOp)} sem OP`);
      const naoConferidas = validas.filter(o => o.status !== 'PAGO' && (o.aguardando_cobranca === undefined ? true : !!o.aguardando_cobranca));
      if (naoConferidas.length) motivos.push(`${num}: OP ${naoConferidas.map(o => `#${o.numero_op}`).join(', ')} aguardando a cobrança do fornecedor`);
      const datas = validas.map(o => String(o.cobranca_conferida_em || o.pago_em || '').slice(0, 10)).filter(Boolean).sort();
      const x = out.get(s.ficha_reserva_id) || { pendente: false, motivo: '', liberadaEm: null };
      if (motivos.length) { x.pendente = true; x.motivo = [x.motivo, ...motivos].filter(Boolean).join(' · '); }
      const ultima = datas.pop() || null;
      if (ultima && (!x.liberadaEm || ultima > x.liberadaEm)) x.liberadaEm = ultima;
      out.set(s.ficha_reserva_id, x);
    }
  }
  return out;
}
