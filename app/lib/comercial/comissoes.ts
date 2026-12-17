// app/lib/comercial/comissoes.ts
// Comissão de vendas (2026-11-17). Regras decididas com o usuário:
//   - % por vendedor (comercial_comissao_vendedores): locação nos
//     equipamentos/kits/outros, serviços nos serviços; FRETE fora;
//   - sobre o valor líquido (desconto da ficha rateado);
//   - liberada conforme o cliente paga: cada recebimento × % efetiva da ficha.
// % efetiva da ficha = (locação × %loc aplicada + serviços × %serv) ÷ valor bruto dos itens.
// %loc aplicada = regra do vendedor (regraComissao.ts): cheia na tabela/prazo
// padrão; faixa de desconto sobre a tabela; menos pontos por dias não cobrados.
//   desconto: ficha daqui = desconto_pct gravado ao salvar; ficha do P2S =
//             recalculado aqui contra a tabela (valoresTabelaLote);
//   prazo:    dias do evento − dias cobrados (ficha do P2S: 0, o P2S já cobra
//             pelos dias do item — prazo menor aparece como desconto).
// QUITAÇÃO (2026-12-15, fonte SISTEMA): o BV só é liberado com o faturamento
// da OS quitado pelo cliente — ver quitacaoFichas() no fim do arquivo.
// SUBLOCAÇÃO (2026-12-15, só fichas daqui — o P2S será descontinuado): a
// comissão é sobre (valor cobrado − custo da sublocação). Custo = itens +
// frete + avaria cobrada pelo parceiro das sublocações não canceladas da OS,
// mesmo com a OP ainda não paga. Abatido de forma proporcional em cada
// recebimento: sai da base de locação (o excedente, dos serviços) em valor
// líquido. A linha informa que consta sublocação na ficha.
// PENDÊNCIA DE SUBLOCAÇÃO (2026-12-16): o BV da OS também espera enquanto a
// sublocação não estiver regularizada e validada pelo Financeiro (parceiro
// confirmou, nada devolvido para correção, todo o custo em OP e as OPs com a
// cobrança conferida ou pagas) — ver locacao/sublocacaoPendencia.ts. Liberado,
// entra no mês da última conferência (ou da quitação, o que vier depois).
// Fontes de recebimento na fase paralela:
//   P2S     financeiro_contas_receber quitados; a ficha vem da descrição
//           ("Ficha Loc. 027666 /A", "Fichas 022556/A, 022803/A…"); título com
//           várias fichas é rateado pelo valor de cada ficha;
//   SISTEMA financeiro_titulos_receber PAGOS das fichas criadas aqui.
// O mês em aberto é calculado na hora; o fechamento grava os lançamentos
// (comercial_comissao_lancamentos) e eles não mudam mais.
// SEM checagem de acesso — quem chama (server action) valida.
import type { supabaseAdmin } from '../supabase';
import { buscarTodasPaginas } from '../paginacao';
import { numeroFicha } from '../locacao/fichaNumero';
import { diasInclusivos } from '../locacao/datas';
import { valoresTabelaLote, type Modalidade } from '../locacao/precificacao';
import { pctLocacaoAplicada, normalizarFaixasDesconto, normalizarFaixasPrazo, type RegraComissao } from './regraComissao';
import { pendenciasSublocacaoFichas } from '../locacao/sublocacaoPendencia';
// mesmo formato de numeroSublocacao (locacao/sublocacao.ts, que puxa disponibilidade/PDF)
const numeroSublocacao = (id: number) => `SL-${String(id).padStart(5, '0')}`;

type Db = ReturnType<typeof supabaseAdmin>;
const arred = (v: number) => Math.round(v * 100) / 100;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

export interface LinhaComissao {
  fonte: 'P2S' | 'SISTEMA';
  titulo_ref: string;
  ficha_chave: string;
  ficha_id: number | null;
  ficha_numero: string;
  cliente: string;
  descricao: string;
  recebido_em: string;
  valor_recebido: number;
  pct_efetivo: number;
  valor_comissao: number;
  vendedor_id: number;
  rateio: boolean;
  pct_locacao_aplicada: number;
  desconto_pct: number;
  dias_nao_cobrados: number;
  regra_motivo: string;
  /** Custo total das sublocações da ficha (0 = não consta sublocação). */
  valor_sublocacao: number;
  /** Números das sublocações da ficha (SL-00001, …), separados por vírgula. */
  sublocacoes: string | null;
  /** Fonte SISTEMA: data em que o faturamento da OS ficou quitado (BV liberado). */
  ficha_quitada_em: string | null;
}

export interface Pendencia { fonte: 'P2S' | 'SISTEMA'; titulo_ref: string; descricao: string; cliente: string; recebido_em: string; valor: number; motivo: string }

/** Números de ficha citados na descrição do título do P2S (6 dígitos, como p2s_numero). */
export function numerosFichaNaDescricao(descricao: string | null | undefined): string[] {
  const d = descricao || '';
  const pos = d.search(/ficha/i);
  if (pos < 0) return [];
  const nums = [...d.slice(pos).matchAll(/\b(\d{5,6})\b/g)].map(m => m[1].padStart(6, '0'));
  return [...new Set(nums)];
}

interface FichaComissao {
  id: number; chave: string; numero: string; vendedor_id: number | null; valor_total: number; cliente: string;
  baseLoc: number; baseServ: number; bruto: number;
  descontoPct: number; diasNaoCobrados: number;
  custoSub: number; sublocacoes: string[];
}

/** Custo das sublocações não canceladas por OS (itens + frete + avaria cobrada pelo parceiro). */
async function custoSublocacoes(db: Db, fichaIds: number[]): Promise<Map<number, { custo: number; numeros: string[] }>> {
  const out = new Map<number, { custo: number; numeros: string[] }>();
  if (!fichaIds.length) return out;
  const { data: subs, error } = await db.from('locacao_sublocacoes')
    .select('id, ficha_reserva_id, valor_frete, itens:locacao_sublocacao_itens(valor_total)')
    .in('ficha_reserva_id', fichaIds).neq('status', 'CANCELADO').order('id');
  if (error) throw error;
  if (!subs?.length) return out;
  const { data: avs, error: eA } = await db.from('locacao_avarias').select('sublocacao_id, valor_parceiro').in('sublocacao_id', (subs as any[]).map(s => s.id));
  if (eA) throw eA;
  const avPorSub = new Map<number, number>();
  for (const a of (avs || []) as any[]) avPorSub.set(a.sublocacao_id, (avPorSub.get(a.sublocacao_id) || 0) + n(a.valor_parceiro));
  for (const s of subs as any[]) {
    const custo = ((s.itens || []) as any[]).reduce((a, i) => a + n(i.valor_total), 0) + n(s.valor_frete) + (avPorSub.get(s.id) || 0);
    const x = out.get(s.ficha_reserva_id) || { custo: 0, numeros: [] };
    x.custo = arred(x.custo + custo); x.numeros.push(numeroSublocacao(s.id));
    out.set(s.ficha_reserva_id, x);
  }
  return out;
}

async function carregarFichas(db: Db, filtro: { coluna: 'p2s_numero' | 'id'; valores: (string | number)[] }): Promise<FichaComissao[]> {
  const out: FichaComissao[] = [];
  const valores = [...new Set(filtro.valores)];
  for (let i = 0; i < valores.length; i += 200) {
    const lote = valores.slice(i, i + 200);
    let q = db.from('locacao_fichas_reserva')
      .select('id, origem, p2s_numero, vendedor_id, valor_total, valor_equipamentos, valor_servicos, desconto_pct, dias_cobrados, data_inicio, data_fim, empresa_id, parceiro_id, evento_id, modalidade, parceiro:parceiros(nome_exibicao, nome_completo)')
      .in(filtro.coluna, lote);
    if (filtro.coluna === 'p2s_numero') q = q.eq('origem', 'P2S');
    const { data: fichas, error } = await q;
    if (error) throw error;
    const ids = (fichas || []).map((f: any) => f.id);
    const { data: itens, error: eI } = ids.length
      ? await db.from('locacao_fichas_reserva_itens').select('ficha_id, tipo, descricao, produto_id, quantidade, dias, valor_unitario, valor_total').in('ficha_id', ids)
      : { data: [], error: null };
    if (eI) throw eI;
    const porFicha = new Map<number, { loc: number; serv: number; bruto: number }>();
    for (const it of (itens || []) as any[]) {
      const x = porFicha.get(it.ficha_id) || { loc: 0, serv: 0, bruto: 0 };
      const v = n(it.valor_total);
      const ehFrete = it.tipo === 'FRETE' || (it.tipo === 'SERVICO' && /^\s*frete/i.test(it.descricao || ''));
      if (!ehFrete) {
        if (it.tipo === 'SERVICO') x.serv += v; else x.loc += v;
      }
      x.bruto += v;
      porFicha.set(it.ficha_id, x);
    }
    // desconto das fichas do P2S: contra a tabela, em lote
    const itensPorFicha = new Map<number, any[]>();
    for (const it of (itens || []) as any[]) itensPorFicha.set(it.ficha_id, [...(itensPorFicha.get(it.ficha_id) || []), it]);
    const doP2s = ((fichas || []) as any[]).filter(f => f.origem === 'P2S');
    const ehEquipComProduto = (it: any) => (it.tipo === 'EQUIPAMENTO' || it.tipo === 'KIT') && it.produto_id;
    const tabela = await valoresTabelaLote(db, doP2s.map(f => ({
      chave: String(f.id), empresaId: f.empresa_id, parceiroId: f.parceiro_id, eventoId: f.evento_id, dataRef: f.data_inicio,
      modalidade: (f.modalidade || 'DIARIA') as Modalidade,
      itens: (itensPorFicha.get(f.id) || []).filter(ehEquipComProduto).map(it => ({ produto_id: it.produto_id, dias: n(it.dias) || n(f.dias_cobrados) || 1 })),
    })));
    const descontoP2s = (f: any): number => {
      const its = itensPorFicha.get(f.id) || [];
      const valores = tabela.get(String(f.id)) || [];
      let k = 0;
      // No P2S é comum o pacote ir num item e os acessórios ficarem a R$ 0 —
      // item a R$ 0 fica fora da referência (senão vira "desconto" falso).
      const ref = its.reduce((s, it) => {
        const vt = ehEquipComProduto(it) ? valores[k++] : null;
        if (!(n(it.valor_unitario) > 0)) return s;
        return s + n(it.quantidade) * (vt !== null && vt !== undefined ? vt : n(it.valor_unitario));
      }, 0);
      return ref > 0.009 ? Math.max(0, Math.round(((ref - n(f.valor_total)) / ref) * 10000) / 100) : 0;
    };

    const subPorFicha = await custoSublocacoes(db, ((fichas || []) as any[]).filter(f => f.origem === 'SISTEMA').map(f => f.id));

    for (const f of (fichas || []) as any[]) {
      let b = porFicha.get(f.id);
      // sem itens gravados: usa o cabeçalho
      if (!b || b.bruto <= 0.009) b = { loc: n(f.valor_equipamentos), serv: n(f.valor_servicos), bruto: n(f.valor_equipamentos) + n(f.valor_servicos) };
      out.push({
        id: f.id, chave: f.origem === 'P2S' ? String(f.p2s_numero) : String(f.id), numero: numeroFicha(f),
        vendedor_id: f.vendedor_id, valor_total: n(f.valor_total),
        cliente: f.parceiro ? (f.parceiro.nome_exibicao || f.parceiro.nome_completo || '') : '',
        baseLoc: b.loc, baseServ: b.serv, bruto: b.bruto,
        descontoPct: f.origem === 'P2S' ? descontoP2s(f) : n(f.desconto_pct),
        diasNaoCobrados: f.origem === 'P2S' || !f.data_inicio || !f.data_fim || !f.dias_cobrados ? 0 : Math.max(0, diasInclusivos(f.data_inicio, f.data_fim) - n(f.dias_cobrados)),
        custoSub: subPorFicha.get(f.id)?.custo || 0, sublocacoes: subPorFicha.get(f.id)?.numeros || [],
      });
    }
  }
  return out;
}

export async function regrasVendedores(db: Db): Promise<Map<number, RegraComissao & { ativo: boolean }>> {
  const { data, error } = await db.from('comercial_comissao_vendedores').select('*');
  if (error) throw error;
  return new Map(((data || []) as any[]).map(r => [r.vendedor_id as number, {
    pct_locacao: n(r.pct_locacao), pct_servicos: n(r.pct_servicos), ativo: !!r.ativo,
    faixas_desconto: normalizarFaixasDesconto(r.faixas_desconto), faixas_prazo: normalizarFaixasPrazo(r.faixas_prazo),
  }]));
}

export async function inicioComissoes(db: Db): Promise<string> {
  const { data } = await db.from('comercial_comissao_config').select('inicio').eq('id', 1).maybeSingle();
  return (data?.inicio as string) || new Date().toISOString().slice(0, 8) + '01';
}


/**
 * Recebimentos ainda não fechados, de `inicio` até `ate` (inclusive).
 * vendedorId: só as linhas desse vendedor (visão do vendedor padrão).
 */
export async function calcularComissoesAbertas(db: Db, ate: string, vendedorId?: number | null): Promise<{ linhas: LinhaComissao[]; pendencias: Pendencia[]; aguardando: LinhaAguardando[]; inicio: string }> {
  const inicio = await inicioComissoes(db);
  const linhas: LinhaComissao[] = [];
  const pendencias: Pendencia[] = [];
  const aguardando: LinhaAguardando[] = [];
  if (ate < inicio) return { linhas, pendencias, aguardando, inicio };
  const regras = await regrasVendedores(db);

  // ---------------- P2S ----------------
  const { data: recP2s, error: e1 } = await buscarTodasPaginas<any>((de, a) => db.from('financeiro_contas_receber')
    .select('id, p2s_oid, descricao, cliente, valor_final, valor_pago, data_quitacao')
    .eq('quitado', true).gte('data_quitacao', inicio).lte('data_quitacao', ate).order('id').range(de, a), 1000, 50000);
  if (e1) throw e1;
  const numeros = recP2s.flatMap(r => numerosFichaNaDescricao(r.descricao));
  const fichasP2s = await carregarFichas(db, { coluna: 'p2s_numero', valores: numeros });
  const porNumero = new Map(fichasP2s.map(f => [f.chave, f]));

  // ---------------- SISTEMA ----------------
  const { data: recSis, error: e2 } = await buscarTodasPaginas<any>((de, a) => db.from('financeiro_titulos_receber')
    .select('id, ficha_id, descricao, valor, valor_pago, juros_multa, data_pagamento, cliente:parceiros(nome_exibicao, nome_completo)')
    .eq('status', 'PAGO').not('ficha_id', 'is', null).gte('data_pagamento', inicio).lte('data_pagamento', ate).order('id').range(de, a), 1000, 50000);
  if (e2) throw e2;
  const fichasSis = await carregarFichas(db, { coluna: 'id', valores: recSis.map(r => r.ficha_id) });
  const porId = new Map(fichasSis.map(f => [f.id, f]));
  const quitacao = await quitacaoFichas(db, fichasSis.map(f => f.id));
  const pendSub = await pendenciasSublocacaoFichas(db, fichasSis.filter(f => f.custoSub > 0.009).map(f => f.id));

  // já fechados
  const fechados = new Set<string>();
  const refs = [...recP2s.map(r => `P2S|${r.id}`), ...recSis.map(r => `SISTEMA|${r.id}`)];
  for (let i = 0; i < refs.length; i += 300) {
    const lote = refs.slice(i, i + 300).map(x => x.split('|')[1]);
    const { data, error } = await db.from('comercial_comissao_lancamentos').select('fonte, titulo_ref, ficha_chave').in('titulo_ref', lote);
    if (error) throw error;
    for (const l of (data || []) as any[]) fechados.add(`${l.fonte}|${l.titulo_ref}|${l.ficha_chave}`);
  }

  const empurrar = (fonte: 'P2S' | 'SISTEMA', ref: string, f: FichaComissao, valor: number, recebidoEm: string, descricao: string, clienteTitulo: string, rateio: boolean, espera?: QuitacaoFicha) => {
    if (fechados.has(`${fonte}|${ref}|${f.chave}`)) return;
    if (!f.vendedor_id) { pendencias.push({ fonte, titulo_ref: ref, descricao, cliente: clienteTitulo || f.cliente, recebido_em: recebidoEm, valor, motivo: `${f.numero} sem vendedor` }); return; }
    if (vendedorId && f.vendedor_id !== vendedorId) return;
    const r = regras.get(f.vendedor_id);
    if (r && !r.ativo) return;
    const regra = r || { pct_locacao: 0, pct_servicos: 0, faixas_desconto: [], faixas_prazo: [] };
    const loc = pctLocacaoAplicada(regra, f.descontoPct, f.diasNaoCobrados);
    // Sublocação: comissão sobre (cobrado − custo). Os recebimentos somam o
    // valor líquido da ficha, e a % é sobre o bruto dos itens → o custo entra
    // na base bruta escalado por bruto/líquido; sai da locação e, se passar
    // dela, dos serviços. Proporcional em cada recebimento.
    let baseLoc = f.baseLoc, baseServ = f.baseServ, motivo = loc.motivo;
    if (f.custoSub > 0.009) {
      const abater = f.valor_total > 0.009 ? f.custoSub * f.bruto / f.valor_total : f.bruto;
      const daLoc = Math.min(baseLoc, abater);
      baseLoc -= daLoc;
      baseServ = Math.max(0, baseServ - (abater - daLoc));
      motivo = `${motivo} · sublocação ${f.sublocacoes.join(', ')}: custo R$ ${f.custoSub.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} abatido`;
    }
    const pct = f.bruto > 0.009 ? (baseLoc * loc.pct + baseServ * regra.pct_servicos) / f.bruto : 0;
    const linha: LinhaComissao = {
      pct_locacao_aplicada: loc.pct, desconto_pct: f.descontoPct, dias_nao_cobrados: f.diasNaoCobrados, regra_motivo: motivo,
      valor_sublocacao: f.custoSub, sublocacoes: f.sublocacoes.length ? f.sublocacoes.join(', ') : null,
      fonte, titulo_ref: ref, ficha_chave: f.chave, ficha_id: f.id, ficha_numero: f.numero, cliente: f.cliente || clienteTitulo,
      descricao, recebido_em: recebidoEm, valor_recebido: arred(valor), pct_efetivo: Math.round(pct * 10000) / 10000,
      valor_comissao: arred(valor * pct / 100), vendedor_id: f.vendedor_id, rateio,
      ficha_quitada_em: fonte === 'SISTEMA' ? ([quitacao.get(f.id)?.quitadaEm, pendSub.get(f.id)?.liberadaEm].filter(Boolean).sort().pop() ?? null) : null,
    };
    if (espera) aguardando.push({ ...linha, os_total: espera.total, os_faturado: espera.faturado, os_pago: espera.pago, motivo_espera: espera.motivo });
    else linhas.push(linha);
  };

  for (const r of recP2s) {
    // recebido sem juros: o menor entre o pago e o valor do título
    const recebido = Math.min(n(r.valor_pago) || n(r.valor_final), n(r.valor_final) || n(r.valor_pago));
    if (recebido <= 0) continue;
    const nums = numerosFichaNaDescricao(r.descricao);
    const achadas = nums.map(x => porNumero.get(x)).filter((x): x is FichaComissao => !!x);
    if (!achadas.length) {
      if (!vendedorId) pendencias.push({ fonte: 'P2S', titulo_ref: String(r.id), descricao: r.descricao || '', cliente: r.cliente || '', recebido_em: r.data_quitacao, valor: recebido, motivo: nums.length ? `ficha ${nums.join(', ')} não importada` : 'título sem nº de ficha' });
      continue;
    }
    const pesoTotal = achadas.reduce((s, f) => s + Math.max(0, f.valor_total), 0);
    for (const f of achadas) {
      const parte = achadas.length === 1 ? recebido : pesoTotal > 0 ? recebido * Math.max(0, f.valor_total) / pesoTotal : recebido / achadas.length;
      empurrar('P2S', String(r.id), f, parte, r.data_quitacao, r.descricao || '', r.cliente || '', achadas.length > 1 || nums.length > achadas.length);
    }
  }
  for (const r of recSis) {
    const f = porId.get(r.ficha_id);
    if (!f) continue;
    const recebido = Math.max(0, (n(r.valor_pago) || n(r.valor)) - n(r.juros_multa));
    if (recebido <= 0) continue;
    const cli = r.cliente ? (r.cliente.nome_exibicao || r.cliente.nome_completo || '') : '';
    // BV só com o faturamento da OS quitado (e quitado até o fim do período)
    const q = quitacao.get(f.id);
    let espera = !q || !q.quitada || (q.quitadaEm && q.quitadaEm > ate) ? (q || { quitada: false, quitadaEm: null, total: f.valor_total, faturado: 0, pago: 0, motivo: 'OS sem faturamento' }) : undefined;
    // …e com a sublocação da OS regularizada e validada pelo Financeiro
    const ps = pendSub.get(f.id);
    if (ps && (ps.pendente || (ps.liberadaEm && ps.liberadaEm > ate))) {
      const base = espera || q || { quitada: false, quitadaEm: null, total: f.valor_total, faturado: 0, pago: 0, motivo: '' };
      const motivoSub = ps.pendente ? `sublocação pendente — ${ps.motivo}` : `sublocação conferida em ${ps.liberadaEm!.split('-').reverse().join('/')}`;
      espera = { ...base, motivo: [espera ? base.motivo : '', motivoSub].filter(Boolean).join(' · ') };
    }
    empurrar('SISTEMA', String(r.id), f, recebido, r.data_pagamento, r.descricao || '', cli, false, espera);
  }

  linhas.sort((a, b) => a.recebido_em.localeCompare(b.recebido_em) || a.ficha_numero.localeCompare(b.ficha_numero));
  aguardando.sort((a, b) => a.ficha_numero.localeCompare(b.ficha_numero) || a.recebido_em.localeCompare(b.recebido_em));
  return { linhas, pendencias, aguardando, inicio };
}

// ============================================================================
// QUITAÇÃO DA OS (2026-12-15): o vendedor só recebe o BV da OS com o
// faturamento quitado pelo cliente. Quitada = nada a faturar (total da OS +
// prorrogações − títulos FICHA não cancelados − descontos de faturas −
// faturado no P2S, como em financeiro/faturamento.ts) E todos os títulos FICHA
// não cancelados PAGOS. Data da quitação = último pagamento. Os recebimentos
// da OS esperam ("aguardando quitação") e entram juntos no mês da quitação.
// Só a fonte SISTEMA (títulos daqui); o P2S segue por recebimento até congelar.
// ============================================================================
export interface QuitacaoFicha { quitada: boolean; quitadaEm: string | null; total: number; faturado: number; pago: number; motivo: string }
export type LinhaAguardando = LinhaComissao & { os_total: number; os_faturado: number; os_pago: number; motivo_espera: string };

export async function quitacaoFichas(db: Db, fichaIds: number[]): Promise<Map<number, QuitacaoFicha>> {
  const out = new Map<number, QuitacaoFicha>();
  const ids = [...new Set(fichaIds)];
  const brl = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (let i = 0; i < ids.length; i += 300) {
    const lote = ids.slice(i, i + 300);
    const [rF, rT, rP, rD] = await Promise.all([
      db.from('locacao_fichas_reserva').select('id, valor_total, valor_faturado_p2s').in('id', lote),
      db.from('financeiro_titulos_receber').select('ficha_id, valor, valor_pago, status, data_pagamento').in('ficha_id', lote).eq('origem', 'FICHA').neq('status', 'CANCELADO'),
      db.from('locacao_prorrogacoes').select('ficha_reserva_id, valor_estimado').in('ficha_reserva_id', lote),
      db.from('financeiro_faturas').select('ficha_reserva_id, valor_desconto').in('ficha_reserva_id', lote).neq('status', 'CANCELADA'),
    ]);
    for (const r of [rF, rT, rP, rD]) if (r.error) throw r.error;
    for (const f of (rF.data || []) as any[]) {
      const tits = ((rT.data || []) as any[]).filter(t => t.ficha_id === f.id);
      const prorr = ((rP.data || []) as any[]).filter(p => p.ficha_reserva_id === f.id).reduce((a, p) => a + Math.max(0, n(p.valor_estimado)), 0);
      const descontos = ((rD.data || []) as any[]).filter(d => d.ficha_reserva_id === f.id).reduce((a, d) => a + n(d.valor_desconto), 0);
      const total = arred(n(f.valor_total) + prorr);
      const faturado = arred(tits.reduce((a, t) => a + n(t.valor), 0) + descontos + n(f.valor_faturado_p2s));
      const pagos = tits.filter(t => t.status === 'PAGO');
      const pago = arred(pagos.reduce((a, t) => a + (n(t.valor_pago) || n(t.valor)), 0));
      const abertos = tits.length - pagos.length;
      const saldoFaturar = arred(total - faturado);
      const quitada = tits.length > 0 && abertos === 0 && saldoFaturar <= 0.009;
      const quitadaEm = quitada ? pagos.map(t => String(t.data_pagamento || '').slice(0, 10)).sort().pop() || null : null;
      const motivo = quitada ? 'quitada'
        : !tits.length ? 'OS ainda não faturada'
          : [abertos ? `${abertos} título(s) em aberto` : '', saldoFaturar > 0.009 ? `R$ ${brl(saldoFaturar)} a faturar` : ''].filter(Boolean).join(' · ');
      out.set(f.id, { quitada, quitadaEm, total, faturado, pago, motivo });
    }
  }
  return out;
}

export const primeiroDiaMes = (iso: string) => `${iso.slice(0, 7)}-01`;
export function ultimoDiaMes(iso: string): string {
  const [a, m] = iso.slice(0, 7).split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}
