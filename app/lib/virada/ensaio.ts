// app/lib/virada/ensaio.ts
// "Limpar o ensaio" — passo da Virada da Chave (2026-11-22), feito ANTES de
// congelar o P2S.
//
// Durante a fase paralela a equipe testa as telas novas (roteiro de testes):
// fichas, reservas, fichas de locação, títulos, Notas de Débito de ensaio,
// avarias, OS de manutenção, sublocações e lançamentos de caixa ficam no banco.
// Depois da virada isso viraria dado real: reserva de teste ocupando a agenda,
// título de teste no DRE e no fluxo de caixa, avaria de teste a cobrar.
//
// REGRA DO USUÁRIO (2026-12-16): nada é cancelado ou apagado sem que ele mesmo
// identifique. A prévia lista ITEM A ITEM (com nº, cliente, valor, data e quem
// criou); a limpeza recebe os ids marcados um a um — nunca uma categoria
// inteira — e cada id é conferido de novo no servidor (empresa, ainda ativo,
// ainda nasceu no sistema). O que não for marcado fica como está.
//
// O que é marcado é CANCELADO pelas mesmas rotinas das telas (desfazem os
// efeitos: OS devolve o patrimônio/saldo, estorno apaga o movimento de caixa,
// reserva cancelada libera a agenda) e fica no histórico. Exceção: lançamentos
// de caixa feitos à mão não têm "cancelado" — esses são EXCLUÍDOS.
// Ficam fora sempre: OPs e seus títulos (reais desde antes da virada), checklists
// da Expedição (operação real) e notas fiscais (homologação já é teste).
import type { supabaseAdmin } from '../supabase';
import { buscarTodasPaginas } from '../paginacao';
import { numeroFichaPorId } from '../locacao/fichaNumero';
import { mudarStatusManutencao, STATUS_OS_ABERTOS } from '../locacao/manutencao';
import { cancelarSublocacao } from '../locacao/sublocacao';
import { estornarBaixa, cancelarTitulo } from '../financeiro/pagar';
import { cancelarFatura } from '../financeiro/faturamento';

type Db = ReturnType<typeof supabaseAdmin>;

const MOTIVO = 'Ensaio da fase paralela — limpeza da Virada da Chave';
const num = (v: unknown) => Number(v) || 0;
const arred = (n: number) => Math.round(n * 100) / 100;
const ORIGENS_CAIXA = ['MANUAL', 'AJUSTE', 'TRANSFERENCIA', 'EXTRATO'];

export type CategoriaEnsaio = 'fichas' | 'fichas_locacao' | 'titulos_receber' | 'faturas' | 'titulos_pagar' | 'recorrencias' | 'avarias' | 'manutencoes' | 'sublocacoes' | 'caixa';

export const CATEGORIAS_ENSAIO: { chave: CategoriaEnsaio; titulo: string; acao: string }[] = [
  { chave: 'fichas', titulo: 'Orçamentos e OS criados no sistema', acao: 'cancela e libera as reservas da agenda' },
  { chave: 'fichas_locacao', titulo: 'Fichas de locação abertas', acao: 'encerra como cancelada (sem extravio nem reposição)' },
  { chave: 'titulos_receber', titulo: 'Títulos a receber', acao: 'estorna o recebimento e cancela' },
  { chave: 'faturas', titulo: 'Notas de Débito de ensaio', acao: 'cancela' },
  { chave: 'titulos_pagar', titulo: 'Contas a pagar lançadas à mão ou por recorrência (sem OP)', acao: 'estorna o pagamento e cancela' },
  { chave: 'recorrencias', titulo: 'Recorrências ativas (contas a pagar fixas)', acao: 'desliga a recorrência' },
  { chave: 'avarias', titulo: 'Avarias com cobrança pendente', acao: 'marca como "não cobrar"' },
  { chave: 'manutencoes', titulo: 'OS de manutenção abertas', acao: 'cancela (patrimônio e saldo voltam)' },
  { chave: 'sublocacoes', titulo: 'Sublocações em andamento', acao: 'cancela' },
  { chave: 'caixa', titulo: 'Lançamentos de caixa feitos à mão (avulsos, ajustes, transferências, do extrato)', acao: 'EXCLUI (não há "cancelado")' },
];
const VALIDAS = new Set(CATEGORIAS_ENSAIO.map(c => c.chave));

export interface ItemEnsaio { id: number; rotulo: string; detalhe: string; valor: number | null; data: string | null; por: string | null }
export interface PreviaEnsaio { chave: CategoriaEnsaio; qtd: number; valor: number | null; itens: ItemEnsaio[] }
export type SelecaoEnsaio = Partial<Record<CategoriaEnsaio, number[]>>;

async function idsContasDaEmpresa(db: Db, E: number) {
  const { data } = await db.from('financeiro_contas').select('id').eq('empresa_id', E);
  return ((data || []) as any[]).map(c => c.id as number);
}

/** Lista as linhas elegíveis de uma categoria; com `ids`, só entre esses (conferência do servidor antes de agir). */
async function elegiveis(db: Db, E: number, cat: CategoriaEnsaio, ids?: number[]): Promise<any[]> {
  if (ids && !ids.length) return [];
  const so = (q: any) => (ids ? q.in('id', ids) : q);
  const todas = async (montar: (q: any) => any) => {
    const { data, error } = await buscarTodasPaginas<any>((d, a) => montar(null).order('id').range(d, a));
    if (error) throw error;
    return data;
  };
  switch (cat) {
    case 'fichas':
      return todas(() => so(db.from('locacao_fichas_reserva').select('id, status, valor_total, parceiro_id, data_inicio, data_fim, criado_por, created_at')
        .eq('empresa_id', E).eq('origem', 'SISTEMA').is('migrada_p2s_em', null).neq('status', 'CANCELADA')));
    case 'fichas_locacao':
      return todas(() => so(db.from('locacao_fichas_locacao').select('id, numero, parceiro_id, data_saida, criado_por, criado_em')
        .eq('empresa_id', E).eq('origem', 'SISTEMA').is('migrada_p2s_em', null).eq('status', 'A')));
    case 'titulos_receber':
      return todas(() => so(db.from('financeiro_titulos_receber').select('id, status, valor, descricao, parceiro_id, vencimento, movimento_id, criado_por, criado_em')
        .eq('empresa_id', E).neq('status', 'CANCELADO').neq('origem', 'MIGRADO')));
    case 'faturas':
      return todas(() => so(db.from('financeiro_faturas').select('id, serie, numero, valor_total, parceiro_id, data_emissao, criado_por, criado_em')
        .eq('empresa_id', E).eq('serie', 'ENSAIO').neq('status', 'CANCELADA')));
    case 'titulos_pagar':
      return todas(() => so(db.from('financeiro_titulos_pagar').select('id, status, valor, descricao, fornecedor_nome, vencimento, criado_por, criado_em')
        .eq('empresa_id', E).in('origem', ['MANUAL', 'RECORRENCIA']).is('op_id', null).neq('status', 'CANCELADO')));
    case 'recorrencias':
      return todas(() => so(db.from('financeiro_recorrencias').select('id, descricao, fornecedor_nome, valor, periodicidade, inicio, criado_por, criado_em')
        .eq('empresa_id', E).eq('ativa', true)));
    case 'avarias':
      return todas(() => so(db.from('locacao_avarias').select('id, descricao, valor_cobranca, status_cobranca, ficha_id, parceiro_id, produto_id, quantidade, registrada_por, registrada_em')
        .eq('empresa_id', E).neq('status_cobranca', 'NAO_COBRAR')));
    case 'manutencoes':
      return todas(() => so(db.from('locacao_manutencoes').select('id, status, problema, tipo, produto_id, quantidade, aberta_por, aberta_em')
        .eq('empresa_id', E).in('status', STATUS_OS_ABERTOS)));
    case 'sublocacoes':
      return todas(() => so(db.from('locacao_sublocacoes').select('id, status, fornecedor_id, ficha_reserva_id, data_retirada, data_devolucao, criado_por, criado_em')
        .eq('empresa_id', E).in('status', ['SOLICITADO', 'CONFIRMADO'])));
    case 'caixa': {
      const contas = await idsContasDaEmpresa(db, E);
      if (!contas.length) return [];
      return todas(() => so(db.from('financeiro_movimentos').select('id, tipo, valor, descricao, data, origem, criado_por, criado_em')
        .in('conta_id', contas).in('origem', ORIGENS_CAIXA)));
    }
  }
}

async function nomesParceiros(db: Db, ids: number[]) {
  const unicos = [...new Set(ids.filter(Boolean))];
  const nomes = new Map<number, string>();
  for (let i = 0; i < unicos.length; i += 300) {
    const { data } = await db.from('parceiros').select('id, nome_exibicao, nome_completo').in('id', unicos.slice(i, i + 300));
    for (const p of (data || []) as any[]) nomes.set(p.id, p.nome_exibicao || p.nome_completo || `#${p.id}`);
  }
  return nomes;
}

const dia = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/** O que pode ser limpo, item a item (só leitura). Nada vem marcado. */
export async function previaEnsaio(db: Db, E: number): Promise<PreviaEnsaio[]> {
  const linhas = await Promise.all(CATEGORIAS_ENSAIO.map(c => elegiveis(db, E, c.chave)));
  const nomes = await nomesParceiros(db, linhas.flat().flatMap((x: any) => [x.parceiro_id, x.fornecedor_id]).filter(Boolean));
  const cli = (id: number | null) => (id ? nomes.get(id) || `parceiro #${id}` : '');
  const idsProd = [...new Set(linhas.flat().map((x: any) => x.produto_id).filter(Boolean))] as number[];
  const prods = new Map<number, string>();
  for (let i = 0; i < idsProd.length; i += 300) {
    const { data } = await db.from('produtos').select('id, nome_item').in('id', idsProd.slice(i, i + 300));
    for (const p of (data || []) as any[]) prods.set(p.id, p.nome_item);
  }
  const prod = (x: any) => (x.produto_id ? `${prods.get(x.produto_id) || `produto #${x.produto_id}`}${num(x.quantidade) > 1 ? ` (${num(x.quantidade)})` : ''}` : '');
  return CATEGORIAS_ENSAIO.map((c, k) => {
    const itens: ItemEnsaio[] = linhas[k].map((x: any): ItemEnsaio => {
      switch (c.chave) {
        case 'fichas': return { id: x.id, rotulo: numeroFichaPorId(x.id), detalhe: [cli(x.parceiro_id), x.status, x.data_inicio && `${dia(x.data_inicio)} a ${dia(x.data_fim)}`].filter(Boolean).join(' · '), valor: num(x.valor_total), data: dia(x.created_at), por: x.criado_por || null };
        case 'fichas_locacao': return { id: x.id, rotulo: `FL ${x.numero}`, detalhe: [cli(x.parceiro_id), x.data_saida && `saída ${dia(x.data_saida)}`].filter(Boolean).join(' · '), valor: null, data: dia(x.criado_em), por: x.criado_por || null };
        case 'titulos_receber': return { id: x.id, rotulo: `Título #${x.id}`, detalhe: [x.descricao, cli(x.parceiro_id), x.status, x.vencimento && `vence ${dia(x.vencimento)}`].filter(Boolean).join(' · '), valor: num(x.valor), data: dia(x.criado_em), por: x.criado_por || null };
        case 'faturas': return { id: x.id, rotulo: `ND ENS-${String(x.numero).padStart(4, '0')}`, detalhe: cli(x.parceiro_id), valor: num(x.valor_total), data: dia(x.data_emissao || x.criado_em), por: x.criado_por || null };
        case 'titulos_pagar': return { id: x.id, rotulo: `Conta a pagar #${x.id}`, detalhe: [x.descricao, x.fornecedor_nome, x.status, x.vencimento && `vence ${dia(x.vencimento)}`].filter(Boolean).join(' · '), valor: num(x.valor), data: dia(x.criado_em), por: x.criado_por || null };
        case 'recorrencias': return { id: x.id, rotulo: `Recorrência #${x.id}`, detalhe: [x.descricao, x.fornecedor_nome, x.periodicidade, x.inicio && `desde ${dia(x.inicio)}`].filter(Boolean).join(' · '), valor: num(x.valor), data: dia(x.criado_em), por: x.criado_por || null };
        case 'avarias': return { id: x.id, rotulo: `Avaria #${x.id}`, detalhe: [prod(x), x.descricao, cli(x.parceiro_id), x.ficha_id && numeroFichaPorId(x.ficha_id), x.status_cobranca].filter(Boolean).join(' · '), valor: num(x.valor_cobranca), data: dia(x.registrada_em), por: x.registrada_por || null };
        case 'manutencoes': return { id: x.id, rotulo: `OS de manutenção #${x.id}`, detalhe: [prod(x), x.problema, x.tipo, x.status].filter(Boolean).join(' · '), valor: null, data: dia(x.aberta_em), por: x.aberta_por || null };
        case 'sublocacoes': return { id: x.id, rotulo: `Sublocação #${x.id}`, detalhe: [cli(x.fornecedor_id), x.ficha_reserva_id && numeroFichaPorId(x.ficha_reserva_id), x.status, `${dia(x.data_retirada)} a ${dia(x.data_devolucao)}`].filter(Boolean).join(' · '), valor: null, data: dia(x.criado_em), por: x.criado_por || null };
        case 'caixa': return { id: x.id, rotulo: `${x.tipo === 'ENTRADA' ? 'Entrada' : 'Saída'} #${x.id}`, detalhe: [x.descricao, x.origem].filter(Boolean).join(' · '), valor: num(x.valor), data: dia(x.data || x.criado_em), por: x.criado_por || null };
      }
    });
    const comValor = itens.filter(i => i.valor !== null);
    return { chave: c.chave, qtd: itens.length, valor: comValor.length ? arred(comValor.reduce((s, i) => s + num(i.valor), 0)) : null, itens };
  });
}

/**
 * Limpa SÓ os itens marcados um a um. Cada id é conferido de novo aqui (empresa,
 * ainda ativo, ainda nasceu no sistema); o que não confere não é tocado e vai
 * para `erros`. Só antes de congelar o P2S.
 */
export async function limparEnsaio(db: Db, E: number, selecao: SelecaoEnsaio, usuario: string) {
  const { data: v } = await db.from('parametros_virada').select('etapa').eq('empresa_id', E).maybeSingle();
  if (v && v.etapa !== 'PREPARACAO') throw new Error('A limpeza do ensaio é feita antes de congelar o P2S — depois disso, o que nasce no sistema já é real.');
  const pedidos = new Map<CategoriaEnsaio, number[]>();
  for (const [k, ids] of Object.entries(selecao || {})) {
    if (!VALIDAS.has(k as CategoriaEnsaio) || !Array.isArray(ids)) continue;
    const limpos = [...new Set(ids.map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (limpos.length) pedidos.set(k as CategoriaEnsaio, limpos);
  }
  if (!pedidos.size) throw new Error('Nenhum item marcado — marque um a um o que é teste.');

  const feito: Record<string, number> = {};
  const erros: string[] = [];
  const detalheLog: string[] = [];
  const tentar = async (rotulo: string, fn: () => Promise<unknown>) => { try { await fn(); return true; } catch (e: any) { erros.push(`${rotulo}: ${e?.message || e}`); return false; } };
  const agora = () => new Date().toISOString();
  // Conferência do servidor: só os ids pedidos que ainda são elegíveis.
  const conferir = async (cat: CategoriaEnsaio) => {
    const ids = pedidos.get(cat);
    if (!ids) return null;
    const ok = await elegiveis(db, E, cat, ids);
    const okIds = new Set(ok.map((x: any) => x.id));
    for (const id of ids) if (!okIds.has(id)) erros.push(`${cat} #${id}: não é mais item de ensaio ativo desta empresa — não foi tocado`);
    return ok;
  };
  const registrarFeito = (cat: CategoriaEnsaio, ids: number[]) => { feito[cat] = ids.length; if (ids.length) detalheLog.push(`${cat} #${ids.join(', #')}`); };

  // 1) Títulos a receber primeiro (a Nota de Débito só cancela sem parcela recebida).
  const tr = await conferir('titulos_receber');
  if (tr) {
    const ok: number[] = [];
    for (const t of tr) {
      if (await tentar(`título a receber #${t.id}`, async () => {
        if (t.movimento_id) {
          await db.from('financeiro_extrato_linhas').update({ status: 'PENDENTE', movimento_id: null, conciliado_por: null, conciliado_em: null }).eq('movimento_id', t.movimento_id);
          await db.from('financeiro_movimentos').delete().eq('id', t.movimento_id);
        }
        const { error } = await db.from('financeiro_titulos_receber').update({ status: 'CANCELADO', motivo_cancelamento: MOTIVO, movimento_id: null, atualizado_em: agora() }).eq('id', t.id);
        if (error) throw error;
      })) ok.push(t.id);
    }
    registrarFeito('titulos_receber', ok);
  }
  const fat = await conferir('faturas');
  if (fat) {
    const ok: number[] = [];
    for (const f of fat) if (await tentar(`Nota de Débito #${f.id}`, () => cancelarFatura(db, f.id, MOTIVO, usuario))) ok.push(f.id);
    registrarFeito('faturas', ok);
  }
  const tp = await conferir('titulos_pagar');
  if (tp) {
    const ok: number[] = [];
    for (const t of tp) if (await tentar(`conta a pagar #${t.id}`, async () => { if (t.status === 'PAGO') await estornarBaixa(db, t.id); await cancelarTitulo(db, t.id, MOTIVO); })) ok.push(t.id);
    registrarFeito('titulos_pagar', ok);
  }
  const rec = await conferir('recorrencias');
  if (rec) {
    const ids = rec.map((r: any) => r.id);
    const { data, error } = await db.from('financeiro_recorrencias').update({ ativa: false }).eq('empresa_id', E).in('id', ids).select('id');
    if (error) erros.push(`recorrências: ${error.message}`);
    registrarFeito('recorrencias', ((data || []) as any[]).map(x => x.id));
  }
  // 2) Operação de locação.
  const sub = await conferir('sublocacoes');
  if (sub) {
    const ok: number[] = [];
    for (const s of sub) if (await tentar(`sublocação #${s.id}`, () => cancelarSublocacao(db, s.id, MOTIVO, usuario))) ok.push(s.id);
    registrarFeito('sublocacoes', ok);
  }
  const man = await conferir('manutencoes');
  if (man) {
    const ok: number[] = [];
    for (const m of man) if (await tentar(`OS de manutenção #${m.id}`, () => mudarStatusManutencao(db, m.id, 'CANCELADA', { observacoes: MOTIVO }, usuario))) ok.push(m.id);
    registrarFeito('manutencoes', ok);
  }
  const av = await conferir('avarias');
  if (av) {
    const ids = av.map((a: any) => a.id);
    const { data, error } = await db.from('locacao_avarias').update({ status_cobranca: 'NAO_COBRAR', observacao_cobranca: MOTIVO, atualizado_em: agora() })
      .eq('empresa_id', E).in('id', ids).neq('status_cobranca', 'NAO_COBRAR').select('id');
    if (error) erros.push(`avarias: ${error.message}`);
    registrarFeito('avarias', ((data || []) as any[]).map(x => x.id));
  }
  const fls = await conferir('fichas_locacao');
  if (fls) {
    const ids = fls.map((f: any) => f.id);
    const { data, error } = await db.from('locacao_fichas_locacao').update({ status: 'C', finalizada_em: agora(), finalizada_por: usuario, observacoes: MOTIVO })
      .eq('empresa_id', E).in('id', ids).eq('origem', 'SISTEMA').is('migrada_p2s_em', null).eq('status', 'A').select('id');
    if (error) erros.push(`fichas de locação: ${error.message}`);
    registrarFeito('fichas_locacao', ((data || []) as any[]).map(x => x.id));
  }
  const fichas = await conferir('fichas');
  if (fichas) {
    const ok: number[] = [];
    for (const f of fichas) {
      if (await tentar(`ficha #${f.id}`, async () => {
        const { error: eA } = await db.from('locacao_alocacoes').update({ status: 'CANCELADO', updated_at: agora() }).eq('ficha_id', f.id).neq('status', 'CANCELADO');
        if (eA) throw eA;
        const { error } = await db.from('locacao_fichas_reserva').update({ status: 'CANCELADA', updated_at: agora() }).eq('id', f.id);
        if (error) throw error;
        await db.from('locacao_fichas_reserva_historico').insert({ ficha_id: f.id, usuario, acao: 'CANCELADA', detalhe: MOTIVO, status_de: f.status, status_para: 'CANCELADA' });
      })) ok.push(f.id);
    }
    registrarFeito('fichas', ok);
  }
  // 3) Caixa: lançamentos à mão não têm "cancelado" — os marcados são excluídos.
  const cx = await conferir('caixa');
  if (cx) {
    const ids = cx.map((m: any) => m.id);
    await db.from('financeiro_extrato_linhas').update({ status: 'PENDENTE', movimento_id: null, conciliado_por: null, conciliado_em: null }).in('movimento_id', ids);
    const { error } = await db.from('financeiro_movimentos').delete().in('id', ids);
    if (error) erros.push(`caixa: ${error.message}`);
    registrarFeito('caixa', error ? [] : ids);
  }

  const resumo = Object.entries(feito).map(([k, q]) => `${k} ${q}`).join(' · ');
  const atual = await db.from('parametros_virada').select('log').eq('empresa_id', E).maybeSingle();
  const log = [...(((atual.data?.log as any[]) || [])), { em: agora(), por: usuario, acao: 'LIMPOU O ENSAIO', detalhe: `${resumo || 'nada'}${erros.length ? ` · ${erros.length} erro(s)` : ''}${detalheLog.length ? ` — itens: ${detalheLog.join('; ')}` : ''}`.slice(0, 4000) }].slice(-300);
  await db.from('parametros_virada').update({ log, atualizado_em: agora() }).eq('empresa_id', E);
  return { feito, erros };
}
