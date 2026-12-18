'use server';

// app/admin/fiscal/actions.ts — hub Fiscal (2026-12-15): Notas Fiscais, MDF-e e Parâmetros Fiscais são
// páginas separadas, cada uma com a sua rota em Permissões; cada action confere a rota da página que a usa.
// Fiscal — NF-e / NFS-e pela Focus NFe (2026-11-21). Regras em app/lib/fiscal/notas.ts.
import { supabaseAdmin } from '../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../lib/serverAuth';
import { registrarLogAuditoria } from '../../actions';
import { buscarTodasPaginas } from '../../lib/paginacao';
import { dataValida } from '../../lib/locacao/datas';
import { numeroFicha } from '../../lib/locacao/fichaNumero';
import { numeroExibicao } from '../../lib/financeiro/faturamento';
import { formatarMoeda } from '../../lib/formatadores';
import {
  emitirNfse, emitirNfe, consultarNota, cancelarNota, cartaCorrecao, arquivoNota, atualizarProcessando, operacoesNfe,
  itensRemessaDaFicha, itensRetornoDaRemessa, itemDoProduto, dadosParceiro, type ItemNfe, type VolumeNfe,
} from '../../lib/fiscal/notas';
import {
  notasParaMdfe, emitirMdfe, consultarMdfe, atualizarMdfeProcessando, encerrarMdfe, cancelarMdfe, incluirCondutorMdfe, arquivoMdfe, percursoSugerido,
  UFS, TIPOS_RODADO, TIPOS_CARROCERIA, TIPOS_CARGA, type SentidoMdfe, type VeiculoMdfe, type CondutorMdfe,
} from '../../lib/fiscal/mdfe';

type Resultado = { ok: boolean; erro?: string; info?: any };
export type PaginaFiscal = 'NOTAS' | 'MDFE' | 'PARAMETROS';
const ROTAS: Record<PaginaFiscal, string> = { NOTAS: '/admin/fiscal/notas', MDFE: '/admin/fiscal/mdfe', PARAMETROS: '/admin/fiscal/parametros' };
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const limpo = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

async function contexto(accessToken: string, pagina: PaginaFiscal) {
  const v = await validarAcesso(accessToken, ROTAS[pagina]);
  if (!v.ok) return { erro: v.message } as const;
  const permitidas = await obterEmpresasPermitidas(v.perfil.id, v.perfil.permissaoNormalizada);
  const db = supabaseAdmin();
  const { data } = await db.from('fiscal_parametros').select('*, empresa:empresas(nome, nome_curto)').eq('ativo', true).order('empresa_id');
  const emissoras = ((data || []) as any[]).filter(p => empresaPermitida(permitidas, p.empresa_id))
    .map(p => ({ id: p.empresa_id as number, nome: limpo(p.empresa?.nome_curto || p.empresa?.nome), ambiente: p.ambiente as string, parametros: p }));
  return { perfil: v.perfil, permitidas, emissoras, db } as const;
}
type Ctx = Exclude<Awaited<ReturnType<typeof contexto>>, { erro: string }>;
const podeEmpresa = (ctx: Ctx, id: number) => ctx.emissoras.some(e => e.id === id);
async function notaVisivel(ctx: Ctx, id: number) {
  const { data } = await ctx.db.from('fiscal_notas').select('id, empresa_id, tipo, numero, operacao, ambiente').eq('id', id).maybeSingle();
  return data && empresaPermitida(ctx.permitidas, data.empresa_id) ? data : null;
}
function log(usuario: string, acao: string, detalhe: string) {
  registrarLogAuditoria({ usuario_nome: usuario, acao, setor: 'FINANCEIRO', equipamento_nome: detalhe });
}
const falha = (e: any): Resultado => ({ ok: false, erro: e?.message || String(e) });

// NF-e que vai num caminhão (remessa, venda, retorno): MDF-e ativo e se ele é obrigatório (outra UF).
const OPS_TRANSPORTE = ['REMESSA_LOCACAO', 'RETORNO_LOCACAO', 'VENDA_ATIVO', 'VENDA_MERCADORIA'];
function situacaoMdfe(x: any) {
  const m = ((x.mdfes || []) as any[]).map(l => l.mdfe).find(y => ['PROCESSANDO', 'AUTORIZADO', 'ENCERRADO'].includes(y?.status)) || null;
  const ativo = m?.status || null;
  const uf = String(x.uf_destino || '').toUpperCase();
  const transporte = x.tipo === 'NFE' && x.status === 'AUTORIZADA' && OPS_TRANSPORTE.includes(x.operacao);
  return { mdfe_status: ativo, mdfe_numero: m ? m.numero || `#${m.id}` : null, mdfe_obrigatorio: transporte && !!uf && uf !== 'SP', mdfe_pendente: transporte && !!uf && uf !== 'SP' && !ativo };
}

// ============================================================================
// PAINEL
// ============================================================================
export async function painelFiscalAction(f: { de: string; ate: string }, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!dataValida(f.de) || !dataValida(f.ate)) return { ok: false, erro: 'Período inválido.' };
  try {
    await atualizarProcessando(ctx.db, 20).catch(() => 0);
    const ids = ctx.emissoras.map(e => e.id);
    const { data: notas, error } = await buscarTodasPaginas<any>((d, a) => ctx.db.from('fiscal_notas')
      .select('id, empresa_id, tipo, operacao, ambiente, status, numero, serie, chave, valor_total, mensagem, criado_em, criado_por, data_emissao, ficha_reserva_id, ficha_locacao_id, fatura_id, nota_referenciada_id, caminho_pdf, caminho_xml, url_consulta, cartas_correcao, motivo_cancelamento, parceiro:parceiros(nome_exibicao, nome_completo), os:locacao_fichas_reserva(id, origem, p2s_numero), fl:locacao_fichas_locacao(numero), fatura:financeiro_faturas(serie, numero), uf_destino:payload->>uf_destinatario, mdfes:fiscal_mdfe_notas(mdfe:fiscal_mdfe(id, numero, status))')
      .in('empresa_id', ids.length ? ids : [0]).gte('criado_em', `${f.de}T00:00:00-03:00`).lte('criado_em', `${f.ate}T23:59:59-03:00`)
      .order('id', { ascending: false }).range(d, a), 1000, 20000);
    if (error) throw error;
    return {
      ok: true, info: {
        emissoras: ctx.emissoras.map(e => ({ id: e.id, nome: e.nome, ambiente: e.ambiente })),
        // a emissão só precisa do texto padrão da NFS-e de locação (o resto dos parâmetros fica na página deles)
        parametros: ctx.emissoras.map(e => ({ empresa_id: e.id, nfse_locacao_discriminacao_padrao: e.parametros?.nfse_locacao_discriminacao_padrao || null })),
        notas: (notas || []).map((x: any) => ({
          ...x, cliente: x.parceiro ? limpo(x.parceiro.nome_exibicao || x.parceiro.nome_completo) : '—', parceiro: undefined,
          os: x.os ? numeroFicha(x.os) : null, fl: x.fl?.numero || null, fatura: x.fatura ? numeroExibicao(x.fatura) : null,
          tem_pdf: !!x.caminho_pdf, tem_xml: !!x.caminho_xml, caminho_pdf: undefined, caminho_xml: undefined,
          // MDF-e é obrigatório só quando a carga sai/entra de outra UF (regra confirmada pelo usuário 2026-11-22)
          ...situacaoMdfe(x), mdfes: undefined,
          cce:((x.cartas_correcao || []) as any[]).length, cartas_correcao: undefined,
        })),
      },
    };
  } catch (e) { return falha(e); }
}

// ============================================================================
// BUSCAS (cliente, produto, ficha de locação, fatura)
// ============================================================================
export async function buscarClientesAction(termo: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const t = limpo(termo).replace(/[%,()]/g, ' ').trim();
  if (t.length < 2) return { ok: true, info: [] };
  const d = t.replace(/\D/g, '');
  let q = ctx.db.from('parceiros').select('id, nome_exibicao, nome_completo, cnpj, cpf, cidade1, estado1').limit(20);
  q = d.length >= 5 ? q.or(`cnpj_digitos.ilike.%${d}%,cpf_digitos.ilike.%${d}%`) : q.or(`nome_exibicao.ilike.%${t}%,nome_completo.ilike.%${t}%`);
  const { data, error } = await q;
  if (error) return { ok: false, erro: error.message };
  return { ok: true, info: ((data || []) as any[]).map(p => ({ id: p.id, nome: limpo(p.nome_exibicao || p.nome_completo), doc: p.cnpj || p.cpf || '', cidade: [p.cidade1, p.estado1].filter(Boolean).join('/') })) };
}

export async function dadosClienteAction(parceiroId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const d = await dadosParceiro(ctx.db, parceiroId);
    return { ok: true, info: { id: d.id, nome: d.nome, doc: d.cnpj || d.cpf, ie: d.ie, cidade: d.cidade, uf: d.uf, email: d.email, faltas: d.faltas } };
  } catch (e) { return falha(e); }
}

export async function buscarProdutosAction(termo: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const t = limpo(termo).replace(/[%,()]/g, ' ').trim();
  if (t.length < 2) return { ok: true, info: [] };
  const { data, error } = await ctx.db.from('produtos').select('id, nome_item, codigo_formatado').or(`nome_item.ilike.%${t}%,codigo_formatado.ilike.%${t}%`).limit(20);
  if (error) return { ok: false, erro: error.message };
  return { ok: true, info: ((data || []) as any[]).map(p => ({ id: p.id, nome: limpo(p.nome_item), codigo: p.codigo_formatado })) };
}

export async function itemProdutoAction(produtoId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try { return { ok: true, info: await itemDoProduto(ctx.db, produtoId) }; } catch (e) { return falha(e); }
}

export async function buscarFichasLocacaoAction(termo: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const t = limpo(termo).replace(/[%,()]/g, '');
  if (t.length < 2) return { ok: true, info: [] };
  const ids = ctx.emissoras.map(e => e.id);
  const { data, error } = await ctx.db.from('locacao_fichas_locacao').select('id, numero, origem, data_saida, parceiro:parceiros(nome_exibicao, nome_completo)')
    .in('empresa_id', ids.length ? ids : [0]).ilike('numero', `%${t}%`).order('id', { ascending: false }).limit(15);
  if (error) return { ok: false, erro: error.message };
  return { ok: true, info: ((data || []) as any[]).map(f => ({ id: f.id, numero: f.numero, origem: f.origem, saida: f.data_saida, cliente: f.parceiro ? limpo(f.parceiro.nome_exibicao || f.parceiro.nome_completo) : '—' })) };
}

/** Remessa: itens (com o cliente ou previstos) + cliente + avisos. */
export async function prepararRemessaAction(fichaLocacaoId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    const r = await itensRemessaDaFicha(ctx.db, fichaLocacaoId);
    if (!podeEmpresa(ctx, r.ficha.empresa_id)) return { ok: false, erro: 'Esta empresa não emite nota fiscal pelo sistema (só a Rentech).' };
    const { data: ja } = await ctx.db.from('fiscal_notas').select('id, numero, status').eq('ficha_locacao_id', fichaLocacaoId).eq('operacao', 'REMESSA_LOCACAO').in('status', ['AUTORIZADA', 'PROCESSANDO']);
    return { ok: true, info: { ...r, remessasExistentes: ja || [] } };
  } catch (e) { return falha(e); }
}

export async function prepararRetornoAction(remessaId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const v = await notaVisivel(ctx, remessaId);
  if (!v) return { ok: false, erro: 'Nota não encontrada.' };
  try { return { ok: true, info: await itensRetornoDaRemessa(ctx.db, remessaId) }; } catch (e) { return falha(e); }
}

/** NFS-e a partir de uma Nota de Débito: cliente, valores de serviço/locação e texto. */
export async function prepararNfseFaturaAction(faturaId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const { data: f } = await ctx.db.from('financeiro_faturas').select('id, empresa_id, serie, numero, parceiro_id, ficha_reserva_id, itens, valor_total, status, evento:locacao_fichas_reserva(evento:eventos_feiras(nome))').eq('id', faturaId).maybeSingle();
  if (!f || !empresaPermitida(ctx.permitidas, f.empresa_id)) return { ok: false, erro: 'Fatura não encontrada.' };
  if (!podeEmpresa(ctx, f.empresa_id)) return { ok: false, erro: 'Esta empresa não emite nota fiscal pelo sistema (só a Rentech).' };
  const itens = (f.itens || []) as any[];
  const servicos = itens.filter(i => i.tipo === 'SERVICO' && n(i.valor_total) > 0);
  const valorServ = Math.round(servicos.reduce((a, i) => a + n(i.valor_total), 0) * 100) / 100;
  const nd = numeroExibicao(f as any);
  const evento = (f as any).evento?.evento?.nome;
  return {
    ok: true, info: {
      faturaId: f.id, empresaId: f.empresa_id, parceiroId: f.parceiro_id, fichaReservaId: f.ficha_reserva_id, numero: nd, total: n(f.valor_total), valorServicos: valorServ,
      discServicos: `Serviços referentes à Nota de Débito ${nd}${evento ? ` — ${evento}` : ''}: ${servicos.map(i => limpo(i.descricao)).join('; ')}.`,
      discLocacao: `Locação de bens móveis referente à Nota de Débito ${nd}${evento ? ` — ${evento}` : ''}.`,
    },
  };
}

// ============================================================================
// EMISSÃO
// ============================================================================
export async function emitirNfseAction(a: { empresaId: number; operacao: 'SERVICO' | 'LOCACAO'; parceiroId: number; valor: number; discriminacao: string; issRetido?: boolean; fichaReservaId?: number | null; faturaId?: number | null }, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!podeEmpresa(ctx, a.empresaId)) return { ok: false, erro: 'Esta empresa não emite nota fiscal pelo sistema.' };
  if (!['SERVICO', 'LOCACAO'].includes(a.operacao)) return { ok: false, erro: 'Operação inválida.' };
  try {
    const r = await emitirNfse(ctx.db, a, ctx.perfil.nome);
    log(ctx.perfil.nome, 'EMITIU NFS-e', `nota #${r.id} · ${a.operacao} · ${formatarMoeda(n(a.valor))} → ${r.status}`);
    return { ok: true, info: r };
  } catch (e) { return falha(e); }
}

export async function emitirNfeAction(a: {
  empresaId: number; operacao: string; parceiroId: number; itens: ItemNfe[]; informacoes?: string | null; volumes?: VolumeNfe | null; modalidadeFrete?: number; formaPagamento?: string | null;
  fichaReservaId?: number | null; fichaLocacaoId?: number | null; notaReferenciadaId?: number | null;
}, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!podeEmpresa(ctx, a.empresaId)) return { ok: false, erro: 'Esta empresa não emite nota fiscal pelo sistema.' };
  try {
    if (a.fichaLocacaoId && !a.fichaReservaId) {
      const { data } = await ctx.db.from('locacao_fichas_locacao').select('ficha_reserva_id').eq('id', a.fichaLocacaoId).maybeSingle();
      a.fichaReservaId = data?.ficha_reserva_id || null;
    }
    const r = await emitirNfe(ctx.db, a, ctx.perfil.nome);
    log(ctx.perfil.nome, 'EMITIU NF-e', `nota #${r.id} · ${a.operacao} · ${a.itens.length} item(ns) → ${r.status}`);
    return { ok: true, info: r };
  } catch (e) { return falha(e); }
}

// ============================================================================
// AÇÕES SOBRE A NOTA
// ============================================================================
export async function consultarNotaAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!(await notaVisivel(ctx, id))) return { ok: false, erro: 'Nota não encontrada.' };
  try { return { ok: true, info: await consultarNota(ctx.db, id) }; } catch (e) { return falha(e); }
}

export async function cancelarNotaAction(id: number, justificativa: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const v = await notaVisivel(ctx, id);
  if (!v) return { ok: false, erro: 'Nota não encontrada.' };
  try {
    await cancelarNota(ctx.db, id, justificativa, ctx.perfil.nome);
    log(ctx.perfil.nome, `CANCELOU ${v.tipo === 'NFE' ? 'NF-e' : 'NFS-e'}`, `nº ${v.numero || '#' + id}: ${limpo(justificativa)}`);
    return { ok: true };
  } catch (e) { return falha(e); }
}

export async function cartaCorrecaoAction(id: number, correcao: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const v = await notaVisivel(ctx, id);
  if (!v) return { ok: false, erro: 'Nota não encontrada.' };
  try {
    await cartaCorrecao(ctx.db, id, correcao, ctx.perfil.nome);
    log(ctx.perfil.nome, 'CARTA DE CORREÇÃO NF-e', `nº ${v.numero || '#' + id}`);
    return { ok: true };
  } catch (e) { return falha(e); }
}

export async function arquivoNotaAction(id: number, qual: 'pdf' | 'xml' | 'cce', accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'NOTAS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!(await notaVisivel(ctx, id))) return { ok: false, erro: 'Nota não encontrada.' };
  try {
    const a = await arquivoNota(ctx.db, id, qual);
    return { ok: true, info: { base64: a.bytes.toString('base64'), nome: a.nome, tipo: a.tipo } };
  } catch (e) { return falha(e); }
}

// ============================================================================
// PARÂMETROS (página Parâmetros Fiscais — quem tem a rota edita tudo, inclusive o ambiente; decisão 2026-12-15)
// ============================================================================
// ============================================================================
// EMPRESAS (selos do topo de cada página) · PARÂMETROS · HUB
// ============================================================================
/** Empresas que emitem nota e que o usuário enxerga — para os selos de empresa de cada página. */
export async function emissorasFiscaisAction(pagina: PaginaFiscal, accessToken: string): Promise<Resultado> {
  if (!(pagina in ROTAS)) return { ok: false, erro: 'Página inválida.' };
  const ctx = await contexto(accessToken, pagina);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  return { ok: true, info: ctx.emissoras.map(e => ({ id: e.id, nome: e.nome, ambiente: e.ambiente })) };
}

/** Parâmetros Fiscais: tudo da empresa (ambiente, regime, códigos da NFS-e, MDF-e) + operações da NF-e. */
export async function painelParametrosFiscaisAction(accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'PARAMETROS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try {
    return { ok: true, info: { emissoras: ctx.emissoras.map(e => ({ id: e.id, nome: e.nome, ambiente: e.ambiente })), parametros: ctx.emissoras.map(e => e.parametros), operacoes: await operacoesNfe(ctx.db) } };
  } catch (e) { return falha(e); }
}

/** Pendências do hub Fiscal: notas com erro/processando no mês, MDF-e abertos e NF-e interestaduais sem MDF-e. */
export async function painelHubFiscalAction(accessToken: string): Promise<Resultado> {
  const v = await validarAcesso(accessToken, '/admin/fiscal');
  if (!v.ok) return { ok: false, erro: v.message };
  try {
    const permitidas = await obterEmpresasPermitidas(v.perfil.id, v.perfil.permissaoNormalizada);
    const db = supabaseAdmin();
    const { data: pars } = await db.from('fiscal_parametros').select('empresa_id, ambiente').eq('ativo', true);
    const emis = ((pars || []) as any[]).filter(p => empresaPermitida(permitidas, p.empresa_id));
    const ids = emis.length ? emis.map(p => p.empresa_id) : [0];
    const inicioMes = `${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 8)}01T00:00:00-03:00`;
    const [mes, abertos, interest] = await Promise.all([
      db.from('fiscal_notas').select('status').in('empresa_id', ids).gte('criado_em', inicioMes),
      db.from('fiscal_mdfe').select('id', { count: 'exact', head: true }).in('empresa_id', ids).eq('status', 'AUTORIZADO'),
      db.from('fiscal_notas').select('id, mdfes:fiscal_mdfe_notas(mdfe:fiscal_mdfe(status)), uf:payload->>uf_destinatario').in('empresa_id', ids).eq('tipo', 'NFE').eq('status', 'AUTORIZADA')
        .in('operacao', OPS_TRANSPORTE).gte('criado_em', new Date(Date.now() - 30 * 86_400_000).toISOString()),
    ]);
    const st = ((mes.data || []) as any[]).map(x => x.status);
    const semMdfe = ((interest.data || []) as any[]).filter(x => x.uf && String(x.uf).toUpperCase() !== 'SP'
      && !((x.mdfes || []) as any[]).some((l: any) => ['PROCESSANDO', 'AUTORIZADO', 'ENCERRADO'].includes(l.mdfe?.status))).length;
    return {
      ok: true, info: {
        homologacao: emis.some(p => p.ambiente !== 'PRODUCAO'), autorizadasMes: st.filter(s => s === 'AUTORIZADA').length,
        comErro: st.filter(s => s === 'ERRO').length, processando: st.filter(s => s === 'PROCESSANDO').length,
        mdfeAbertos: abertos.count || 0, mdfePendentes: semMdfe,
      },
    };
  } catch (e) { return falha(e); }
}

const CAMPOS_PARAM = ['ambiente', 'regime', 'lucro_presumido_desde', 'nfse_codigo_nbs', 'nfse_codigo_indicador_operacao', 'nfse_ibs_cbs_situacao_tributaria', 'nfse_ibs_cbs_classificacao_tributaria', 'nfse_item_lista_servico', 'nfse_codigo_tributario_municipio', 'nfse_codigo_cnae', 'nfse_aliquota', 'nfse_natureza_operacao', 'nfse_discriminacao_padrao',
  'nfse_locacao_item_lista_servico', 'nfse_locacao_aliquota', 'nfse_locacao_discriminacao_padrao', 'enviar_ibs_cbs',
  'nfse_rota', 'nfse_codigo_tributacao_nacional', 'nfse_tributacao_iss', 'nfse_percentual_tributos_simples', 'nfse_locacao_codigo_tributacao_nacional', 'nfse_locacao_tributacao_iss',
  'nfse_locacao_codigo_nbs', 'nfse_locacao_codigo_indicador_operacao', 'nfse_locacao_ibs_cbs_situacao_tributaria', 'nfse_locacao_ibs_cbs_classificacao_tributaria',
  'mdfe_cep_carregamento', 'mdfe_tipo_carga', 'mdfe_produto_predominante', 'mdfe_ncm', 'mdfe_seguradora_nome', 'mdfe_seguradora_cnpj', 'mdfe_apolice', 'mdfe_averbacao'] as const;
export async function salvarParametrosFiscaisAction(empresaId: number, p: Record<string, any>, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'PARAMETROS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!podeEmpresa(ctx, empresaId)) return { ok: false, erro: 'Empresa sem emissão fiscal.' };
  if (p.ambiente && !['HOMOLOGACAO', 'PRODUCAO'].includes(p.ambiente)) return { ok: false, erro: 'Ambiente inválido.' };
  if (p.regime && !['SIMPLES_NACIONAL', 'LUCRO_PRESUMIDO'].includes(p.regime)) return { ok: false, erro: 'Regime inválido.' };
  if (p.nfse_rota && !['NACIONAL', 'MUNICIPAL'].includes(p.nfse_rota)) return { ok: false, erro: 'Rota da NFS-e inválida.' };
  for (const k of ['nfse_tributacao_iss', 'nfse_locacao_tributacao_iss']) if (k in p && ![1, 2, 3, 4].includes(Number(p[k]))) return { ok: false, erro: 'Tipo de tributação do ISS inválido.' };
  if (p.lucro_presumido_desde && !dataValida(String(p.lucro_presumido_desde))) return { ok: false, erro: 'Data do Lucro Presumido inválida.' };
  const upd: any = { atualizado_em: new Date().toISOString(), atualizado_por: ctx.perfil.nome };
  for (const k of CAMPOS_PARAM) if (k in p) {
    const v = p[k];
    upd[k] = k === 'enviar_ibs_cbs' ? !!v : /aliquota|percentual|tributacao_iss$/.test(k) ? (v === '' || v === null ? null : n(String(v).replace(',', '.'))) : (limpo(v) || null);
  }
  if (upd.nfse_natureza_operacao === null) delete upd.nfse_natureza_operacao;
  if (upd.ambiente === null) delete upd.ambiente;
  if (upd.regime === null) delete upd.regime;
  for (const k of ['nfse_rota', 'nfse_tributacao_iss', 'nfse_locacao_tributacao_iss']) if (upd[k] === null) delete upd[k];
  if (upd.mdfe_tipo_carga === null) delete upd.mdfe_tipo_carga;
  for (const k of ['mdfe_cep_carregamento', 'mdfe_seguradora_cnpj', 'mdfe_ncm'] as const) if (upd[k]) upd[k] = String(upd[k]).replace(/\D/g, '');
  if (upd.mdfe_cep_carregamento && upd.mdfe_cep_carregamento.length !== 8) return { ok: false, erro: 'O CEP de carregamento do MDF-e tem 8 dígitos.' };
  const { error } = await ctx.db.from('fiscal_parametros').update(upd).eq('empresa_id', empresaId);
  if (error) return { ok: false, erro: /nfse_(rota|codigo_tributacao_nacional|tributacao_iss|percentual|locacao_(codigo|ibs|tributacao))/.test(error.message) ? 'Falta rodar o SQL da NFS-e Nacional (.sql/Pendentes/fiscal_nfse_nacional.sql).' : error.message };
  log(ctx.perfil.nome, 'PARÂMETROS FISCAIS', `empresa ${empresaId}${p.ambiente ? ` · ambiente ${p.ambiente}` : ''}${p.regime ? ` · regime ${p.regime}` : ''}`);
  return { ok: true };
}

const CAMPOS_OP = ['nome', 'natureza_operacao', 'cfop_interno', 'cfop_interestadual', 'icms_situacao_tributaria', 'icms_aliquota_interna', 'icms_aliquota_interestadual',
  'pis_situacao_tributaria', 'pis_aliquota', 'cofins_situacao_tributaria', 'cofins_aliquota', 'ibs_cbs_situacao_tributaria', 'ibs_cbs_classificacao_tributaria', 'informacoes_padrao', 'icms_csosn', 'pis_cst_simples', 'cofins_cst_simples'] as const;
export async function salvarOperacaoFiscalAction(codigo: string, p: Record<string, any>, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'PARAMETROS');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const upd: any = { atualizado_em: new Date().toISOString(), atualizado_por: ctx.perfil.nome };
  for (const k of CAMPOS_OP) if (k in p) {
    const v = p[k];
    upd[k] = /aliquota/.test(k) ? (v === '' || v === null ? null : n(String(v).replace(',', '.'))) : (limpo(v) || null);
  }
  for (const k of ['nome', 'natureza_operacao', 'cfop_interno', 'cfop_interestadual', 'icms_situacao_tributaria', 'pis_situacao_tributaria', 'cofins_situacao_tributaria'])
    if (k in upd && !upd[k]) return { ok: false, erro: `Campo obrigatório: ${k}.` };
  for (const k of ['cfop_interno', 'cfop_interestadual']) if (upd[k] && !/^\d{4}$/.test(upd[k])) return { ok: false, erro: 'CFOP tem 4 dígitos.' };
  const { error } = await ctx.db.from('fiscal_operacoes').update(upd).eq('codigo', codigo);
  if (error) return { ok: false, erro: error.message };
  log(ctx.perfil.nome, 'OPERAÇÃO FISCAL', codigo);
  return { ok: true };
}

// ============================================================================
// MDF-e (manifesto da viagem) — regras em app/lib/fiscal/mdfe.ts
// ============================================================================
async function mdfeVisivel(ctx: Ctx, id: number) {
  const { data } = await ctx.db.from('fiscal_mdfe').select('id, empresa_id, numero, placa').eq('id', id).maybeSingle();
  return data && empresaPermitida(ctx.permitidas, data.empresa_id) ? data : null;
}

export async function painelMdfeAction(empresaId: number | null, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const emissora = ctx.emissoras.find(e => e.id === empresaId) || ctx.emissoras[0];
  if (!emissora) return { ok: true, info: { mdfes: [], notas: [], veiculos: [], condutores: [] } };
  try {
    await atualizarMdfeProcessando(ctx.db).catch(() => null);
    const desde = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const [mdfes, notas, veiculos, condutores] = await Promise.all([
      ctx.db.from('fiscal_mdfe').select('id, ambiente, status, numero, serie, chave, placa, condutores, uf_inicio, uf_fim, percurso, municipio_carregamento, municipios_descarregamento, valor_carga, peso_kg, interestadual, mensagem, criado_em, criado_por, encerrado_em, encerramento_municipio, motivo_cancelamento, caminho_pdf, caminho_xml, notas:fiscal_mdfe_notas(nota:fiscal_notas(numero))')
        .eq('empresa_id', emissora.id).gte('criado_em', desde).order('id', { ascending: false }).limit(300),
      notasParaMdfe(ctx.db, emissora.id, emissora.ambiente as any),
      ctx.db.from('frota_veiculos').select('id, apelido, placa, tipo, modelo, renavam, propriedade, status, tara_kg, capacidade_kg, capacidade_m3, tipo_rodado, tipo_carroceria, uf_licenciamento').eq('empresa_id', emissora.id).eq('exibir_na_frota', true).neq('status', 'VENDIDO').order('apelido'),
      ctx.db.from('folha_funcionarios').select('id, nome_completo, cpf, cargo').eq('empresa_id', emissora.id).eq('ativo', true).eq('pode_dirigir', true).order('nome_completo'),
    ]);
    if (mdfes.error) throw mdfes.error;
    const cargoMotorista = (c: unknown) => /MOTORISTA/i.test(String(c || ''));
    return {
      ok: true, info: {
        empresaId: emissora.id, ambiente: emissora.ambiente,
        mdfes: ((mdfes.data || []) as any[]).map(m => ({
          ...m, notas: ((m.notas || []) as any[]).map((x: any) => x.nota?.numero).filter(Boolean), tem_pdf: !!m.caminho_pdf, tem_xml: !!m.caminho_xml, caminho_pdf: undefined, caminho_xml: undefined,
          condutores: ((m.condutores || []) as any[]).map((c: any) => c.nome),
          aberto_horas: m.status === 'AUTORIZADO' ? Math.floor((Date.now() - new Date(m.criado_em).getTime()) / 3_600_000) : null,
        })),
        notas, veiculos: veiculos.data || [],
        // documento do colaborador vem da Ficha do Funcionário (RH); motoristas primeiro
        condutores: ((condutores.data || []) as any[]).filter(c => String(c.cpf || '').replace(/\D/g, '').length === 11)
          .map(c => ({ id: c.id, nome: limpo(c.nome_completo), cargo: limpo(c.cargo), motorista: cargoMotorista(c.cargo) }))
          .sort((a, b) => Number(b.motorista) - Number(a.motorista) || a.nome.localeCompare(b.nome, 'pt-BR')),
        ufs: UFS, rodados: TIPOS_RODADO, carrocerias: TIPOS_CARROCERIA, tiposCarga: TIPOS_CARGA,
      },
    };
  } catch (e) { return falha(e); }
}

export async function percursoMdfeAction(inicio: string, fim: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  return { ok: true, info: percursoSugerido(inicio, fim) };
}

export async function emitirMdfeAction(a: {
  empresaId: number; sentido: SentidoMdfe; notaIds: number[]; veiculoId: string; veiculo?: VeiculoMdfe | null; funcionarioIds: string[];
  percurso?: string[] | null; pesoKg?: number | null; dataViagem?: string | null; informacoes?: string | null;
}, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!podeEmpresa(ctx, a.empresaId)) return { ok: false, erro: 'Esta empresa não emite documento fiscal pelo sistema.' };
  try {
    // nome e CPF do motorista saem da Ficha do Funcionário (nunca do que vem da tela)
    const ids = [...new Set((a.funcionarioIds || []).map(String).filter(Boolean))];
    const { data } = ids.length ? await ctx.db.from('folha_funcionarios').select('id, nome_completo, cpf, empresa_id').in('id', ids) : { data: [] as any[] };
    const f = new Map(((data || []) as any[]).filter(x => x.empresa_id === a.empresaId).map(x => [x.id, x]));
    if (ids.some(id => !f.has(id))) return { ok: false, erro: 'Motorista não encontrado entre os funcionários da empresa.' };
    const condutores: CondutorMdfe[] = ids.map(id => ({ nome: f.get(id).nome_completo, cpf: f.get(id).cpf, funcionario_id: id }));
    const r = await emitirMdfe(ctx.db, { ...a, condutores }, ctx.perfil.nome);
    log(ctx.perfil.nome, 'EMITIU MDF-e', `MDF-e #${r.id} · ${a.notaIds.length} NF-e · ${a.sentido} → ${r.status}`);
    return { ok: true, info: r };
  } catch (e) { return falha(e); }
}

export async function consultarMdfeAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!(await mdfeVisivel(ctx, id))) return { ok: false, erro: 'MDF-e não encontrado.' };
  try { return { ok: true, info: await consultarMdfe(ctx.db, id) }; } catch (e) { return falha(e); }
}

export async function encerrarMdfeAction(id: number, e: { data?: string | null; uf?: string | null; municipio?: string | null }, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const v = await mdfeVisivel(ctx, id);
  if (!v) return { ok: false, erro: 'MDF-e não encontrado.' };
  if (e.data && !dataValida(e.data)) return { ok: false, erro: 'Data do encerramento inválida.' };
  try {
    await encerrarMdfe(ctx.db, id, e, ctx.perfil.nome);
    log(ctx.perfil.nome, 'ENCERROU MDF-e', `nº ${v.numero || '#' + id} · ${v.placa}`);
    return { ok: true };
  } catch (err) { return falha(err); }
}

export async function cancelarMdfeAction(id: number, justificativa: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const v = await mdfeVisivel(ctx, id);
  if (!v) return { ok: false, erro: 'MDF-e não encontrado.' };
  try {
    await cancelarMdfe(ctx.db, id, justificativa, ctx.perfil.nome);
    log(ctx.perfil.nome, 'CANCELOU MDF-e', `nº ${v.numero || '#' + id}: ${limpo(justificativa)}`);
    return { ok: true };
  } catch (e) { return falha(e); }
}

export async function incluirCondutorMdfeAction(id: number, funcionarioId: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const v = await mdfeVisivel(ctx, id);
  if (!v) return { ok: false, erro: 'MDF-e não encontrado.' };
  try {
    const { data: f } = await ctx.db.from('folha_funcionarios').select('id, nome_completo, cpf, empresa_id').eq('id', funcionarioId).maybeSingle();
    if (!f || f.empresa_id !== v.empresa_id) return { ok: false, erro: 'Funcionário não encontrado.' };
    await incluirCondutorMdfe(ctx.db, id, { nome: f.nome_completo, cpf: f.cpf, funcionario_id: f.id }, ctx.perfil.nome);
    log(ctx.perfil.nome, 'MDF-e: INCLUIU MOTORISTA', `nº ${v.numero || '#' + id} · ${limpo(f.nome_completo)}`);
    return { ok: true };
  } catch (e) { return falha(e); }
}

export async function arquivoMdfeAction(id: number, qual: 'pdf' | 'xml', accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, 'MDFE');
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!(await mdfeVisivel(ctx, id))) return { ok: false, erro: 'MDF-e não encontrado.' };
  try {
    const a = await arquivoMdfe(ctx.db, id, qual);
    return { ok: true, info: { base64: a.bytes.toString('base64'), nome: a.nome, tipo: a.tipo } };
  } catch (e) { return falha(e); }
}
