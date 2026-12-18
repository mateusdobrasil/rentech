'use server';

// app/admin/financeiro/titulos-receber/actions.ts
// Contas a Receber de LOCAÇÃO (2026-11-17, Fase 3a). Títulos das fichas
// próprias (parcelas), das avarias e avulsos; baixa manual por enquanto —
// boleto (BoleCode Itaú) pelas actions de BOLETO no fim do arquivo (2026-12-15):
// simular = todos com acesso à tela; emitir de verdade = só Administrador.
// Fase paralela: ENSAIO — a cobrança oficial segue no P2S.
import { supabaseAdmin } from '../../../lib/supabase';
import { registrarBaixaTituloReceber } from '../../../lib/financeiro/baixaTituloReceber';
import { validarAcesso, validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { buscarTodasPaginas } from '../../../lib/paginacao';
import { registrarLogAuditoria } from '../../../actions';
import { buscarClientes } from '../../../lib/locacao/buscas';
import { sugerirParcelas } from '../../../lib/financeiro/parcelas';
import { condicaoPorId } from '../../../lib/financeiro/condicoesPagamentoDb';
import { calcularParcelasCondicao } from '../../../lib/financeiro/condicoesPagamento';
import { dataValida, hojeISO } from '../../../lib/locacao/datas';
import { numeroFicha } from '../../../lib/locacao/fichaNumero';
import { acessoLocacao, podeVerCliente, MSG_FICHA_FORA_CARTEIRA } from '../../../lib/locacao/acessoFichas';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { prepararBolecode, simularBolecode, emitirBolecode, espiarProximoNossoNumero, baixarBoletoNoItau, marcarBaixaPendente } from '../../../lib/financeiro/bolecodeEmissao';
import { gerarBoletoPdf } from '../../../lib/financeiro/gerarBoletoPdf';
import { conferirPagamentoTitulo } from '../../../lib/financeiro/bolecodeConferencia';
import { aoCancelarTituloDaOcorrencia, aoMudarPagamentoDaOcorrencia, formalizarCobrancaCliente } from '../../../lib/locacao/ocorrencias';
import { formatarMoeda } from '../../../lib/formatadores';

type Resultado = { ok: boolean; erro?: string; info?: any };
const ROTA = '/admin/financeiro/titulos-receber';
const ROTA_FICHAS = '/admin/locacoes/reservas';
const ROTA_AVARIAS = '/admin/estoque/manutencao';
const FATURAVEIS = ['APROVADO', 'RESERVADA', 'EM_LOCACAO', 'FINALIZADA'];
const arred = (v: number) => Math.round(v * 100) / 100;
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

async function contexto(accessToken: string, rotas: string[] = [ROTA]) {
  const acesso = rotas.length === 1 ? await validarAcesso(accessToken, rotas[0]) : await validarAcessoAlgumaRota(accessToken, rotas);
  if (!acesso.ok) return { erro: acesso.message } as const;
  const permitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  return { perfil: acesso.perfil, permitidas } as const;
}
function log(nome: string, acao: string, detalhe: string) {
  registrarLogAuditoria({ usuario_nome: nome, acao, setor: 'FINANCEIRO', equipamento_nome: detalhe });
}
async function tituloDoUsuario(id: number, permitidas: number[] | null) {
  const { data } = await supabaseAdmin().from('financeiro_titulos_receber').select('*').eq('id', id).maybeSingle();
  if (!data) return { erro: 'Título não encontrado.' } as const;
  if (!empresaPermitida(permitidas, data.empresa_id)) return { erro: 'Você não tem acesso a esta empresa.' } as const;
  return { t: data } as const;
}

// ============================================================================
// LISTA
// ============================================================================
export async function listarTitulosAction(accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const db = supabaseAdmin();
  try {
    const { data: emps } = await db.from('empresas').select('id, nome, nome_curto').eq('ativo', true).order('id');
    const empresas = (emps || []).filter((e: any) => ctx.permitidas === null || ctx.permitidas.includes(e.id))
      .map((e: any) => ({ id: e.id as number, nome: ((e.nome_curto || e.nome) as string).trim() }));
    const { data, error } = await buscarTodasPaginas<any>((de, ate) => db.from('financeiro_titulos_receber')
      .select('*, cliente:parceiros(nome_exibicao, nome_completo), ficha:locacao_fichas_reserva(id, origem, p2s_numero)')
      .in('empresa_id', empresas.length ? empresas.map(e => e.id) : [0]).order('vencimento').order('id').range(de, ate), 1000, 10000);
    if (error) throw error;
    return {
      ok: true,
      info: {
        empresas,
        podeEmitirBoleto: ehAdministradorGlobal(ctx.perfil.permissaoBruta),
        titulos: data.map(t => ({
          ...t, cliente: undefined, ficha: undefined, boleto_resposta: undefined,
          boleto_erro: t.boleto_status === 'ERRO' ? (t.boleto_resposta?.erro || null) : null,
          boleto_baixa_pendente: t.boleto_status === 'EMITIDO' ? (t.boleto_resposta?.baixa_pendente?.erro || null) : null,
          boleto_pago_apos_cancelar: t.boleto_resposta?.pago_apos_cancelar
            ? `Pago ${formatarMoeda(Number(t.boleto_resposta.pago_apos_cancelar.valor) || 0)}${t.boleto_resposta.pago_apos_cancelar.data ? ` em ${String(t.boleto_resposta.pago_apos_cancelar.data).split('-').reverse().join('/')}` : ''}${t.boleto_resposta.pago_apos_cancelar.formas ? ` (${t.boleto_resposta.pago_apos_cancelar.formas})` : ''}`
            : null,
          cliente_nome: t.cliente?.nome_exibicao || t.cliente?.nome_completo || '—', ficha_numero: t.ficha ? numeroFicha(t.ficha) : null,
        })),
      },
    };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export async function buscarClientesTituloAction(texto: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  try { return { ok: true, info: await buscarClientes(supabaseAdmin(), texto) }; } catch (e: any) { return { ok: false, erro: e.message }; }
}

// ============================================================================
// FICHA → PARCELAS
// ============================================================================
/** Títulos já gerados da ficha + sugestão de parcelas do saldo (leitura — também para quem só vê a ficha). */
export async function titulosDaFichaAction(fichaId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, [ROTA, ROTA_FICHAS]);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const db = supabaseAdmin();
  try {
    const { data: f } = await db.from('locacao_fichas_reserva').select('*').eq('id', fichaId).maybeSingle();
    if (!f || !empresaPermitida(ctx.permitidas, f.empresa_id)) return { ok: false, erro: 'Ficha não encontrada.' };
    // vendedor padrão só vê os títulos das fichas da carteira dele
    if (!(await podeVerCliente(db, await acessoLocacao(db, ctx.perfil), f.parceiro_id))) return { ok: false, erro: MSG_FICHA_FORA_CARTEIRA };
    const { data: titulos } = await db.from('financeiro_titulos_receber').select('id, origem, parcela, total_parcelas, descricao, valor, vencimento, status, data_pagamento, valor_pago, boleto_status')
      .eq('ficha_id', fichaId).order('vencimento');
    // saldo da locação: só os títulos da própria locação (avaria/reposição são à parte)
    const gerado = (titulos || []).filter((t: any) => t.status !== 'CANCELADO' && t.origem === 'FICHA').reduce((s: number, t: any) => s + n(t.valor), 0);
    const saldo = arred(n(f.valor_total) - gerado);
    const podeGerar = (await validarAcesso(accessToken, ROTA)).ok;
    return {
      ok: true,
      info: {
        titulos: titulos || [], gerado: arred(gerado), saldo, podeGerar,
        faturavel: f.origem === 'SISTEMA' && FATURAVEIS.includes(f.status),
        sugestao: saldo > 0.009 ? await sugestaoDaFicha(db, f, saldo) : [],
      },
    };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

/**
 * Parcelas sugeridas para o saldo da ficha (2026-12-17): pela condição
 * cadastrada em Parâmetros do Financeiro (a mesma do Faturamento: base = hoje,
 * a emissão). Ficha antiga, sem condição escolhida, cai na leitura do texto.
 */
async function sugestaoDaFicha(db: ReturnType<typeof supabaseAdmin>, f: any, saldo: number) {
  const cond = await condicaoPorId(db, f.condicao_pagamento_id ?? null);
  if (cond?.parcelas?.length) return calcularParcelasCondicao(saldo, cond.parcelas, { fatura: hojeISO(), inicio: f.data_inicio, fim: f.data_fim, retorno: f.data_retorno || f.data_desmontagem || f.data_fim });
  return sugerirParcelas(saldo, f.condicao_pagamento, hojeISO(), f.data_fim);
}

export async function gerarTitulosFichaAction(fichaId: number, parcelas: { valor: number; vencimento: string; descricao?: string }[], accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: `${ctx.erro} (gerar título exige acesso a Títulos a Receber no Financeiro)` };
  const db = supabaseAdmin();
  try {
    const { data: f } = await db.from('locacao_fichas_reserva').select('id, empresa_id, parceiro_id, status, origem, valor_total, evento:eventos_feiras(nome)').eq('id', fichaId).maybeSingle();
    if (!f || !empresaPermitida(ctx.permitidas, f.empresa_id)) return { ok: false, erro: 'Ficha não encontrada.' };
    if (f.origem !== 'SISTEMA') return { ok: false, erro: 'Ficha do P2S — o faturamento é feito no P2S.' };
    if (!FATURAVEIS.includes(f.status)) return { ok: false, erro: 'Só fichas aprovadas/reservadas/em locação/finalizadas geram títulos.' };
    if (!parcelas.length) return { ok: false, erro: 'Nenhuma parcela.' };
    for (const p of parcelas) {
      if (!(n(p.valor) > 0)) return { ok: false, erro: 'Há parcela sem valor.' };
      if (!dataValida(p.vencimento)) return { ok: false, erro: 'Há parcela sem vencimento.' };
    }
    const { data: existentes } = await db.from('financeiro_titulos_receber').select('valor, status, origem').eq('ficha_id', fichaId);
    const gerado = (existentes || []).filter((t: any) => t.status !== 'CANCELADO' && t.origem === 'FICHA').reduce((s: number, t: any) => s + n(t.valor), 0);
    const novo = parcelas.reduce((s, p) => s + n(p.valor), 0);
    if (gerado + novo > n(f.valor_total) + 0.01) {
      return { ok: false, erro: `As parcelas (${formatarMoeda(novo)}) passam do saldo da ficha (${formatarMoeda((n(f.valor_total) - gerado))}).` };
    }
    const numero = `FR-${String(f.id).padStart(5, '0')}`;
    const evento = (f as any).evento?.nome;
    const linhas = parcelas.map((p, i) => ({
      empresa_id: f.empresa_id, parceiro_id: f.parceiro_id, origem: 'FICHA', ficha_id: f.id,
      descricao: `Locação ${numero}${evento ? ` — ${evento}` : ''}${parcelas.length > 1 ? ` (${i + 1}/${parcelas.length}${p.descricao ? ` · ${p.descricao}` : ''})` : ''}`,
      parcela: i + 1, total_parcelas: parcelas.length, valor: arred(n(p.valor)), vencimento: p.vencimento, criado_por: ctx.perfil.nome,
    }));
    const { error } = await db.from('financeiro_titulos_receber').insert(linhas);
    if (error) throw error;
    await db.from('locacao_fichas_reserva_historico').insert({
      ficha_id: f.id, usuario: ctx.perfil.nome, acao: 'TITULOS_GERADOS',
      detalhe: `${linhas.length} título(s) a receber gerado(s): ${linhas.map(l => `${formatarMoeda(l.valor)} venc. ${l.vencimento.split('-').reverse().join('/')}`).join('; ')}`,
    });
    log(ctx.perfil.nome, 'GEROU TÍTULOS A RECEBER', `${numero}: ${linhas.length} parcela(s), ${formatarMoeda(novo)}`);
    return { ok: true, info: { gerados: linhas.length } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// OCORRÊNCIAS (avaria/extravio) → TÍTULOS — o Financeiro formaliza (2026-12-16)
// ============================================================================
const PAPEIS_FORMALIZAR = ['ADMINISTRADOR', 'DIRETORIA', 'FINANCEIRO'];

/** Ocorrências do cliente com condições definidas, esperando a formalização. */
export async function ocorrenciasAFormalizarAction(accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  let q = supabaseAdmin().from('locacao_avarias')
    .select('id, empresa_id, tipo, valor_cobranca, parcelas, primeiro_vencimento, intervalo_dias, condicao_pagamento, definida_por, definida_em, pedido_status, produto:produtos(nome_item), patrimonio:locacao_patrimonios(numero_patrimonio), cliente:parceiros(nome_exibicao, nome_completo), ficha:locacao_fichas_reserva(id, origem, p2s_numero)')
    .eq('responsabilidade', 'CLIENTE').eq('situacao', 'DEFINIDA').order('definida_em', { ascending: true }).limit(300);
  if (ctx.permitidas !== null) q = q.in('empresa_id', ctx.permitidas.length ? ctx.permitidas : [0]);
  const { data, error } = await q;
  if (error) return { ok: false, erro: error.message };
  return {
    ok: true,
    info: {
      podeFormalizar: PAPEIS_FORMALIZAR.includes(ctx.perfil.permissaoNormalizada),
      itens: ((data || []) as any[]).map(a => ({
        id: a.id, empresa_id: a.empresa_id, tipo: a.tipo, valor: n(a.valor_cobranca), parcelas: a.parcelas || 1, primeiro_vencimento: a.primeiro_vencimento,
        intervalo_dias: a.intervalo_dias, condicao: a.condicao_pagamento, definida_por: a.definida_por, definida_em: a.definida_em, pedido_pendente: a.pedido_status === 'PENDENTE',
        equipamento: `${a.patrimonio?.numero_patrimonio ? `${a.patrimonio.numero_patrimonio} · ` : ''}${a.produto?.nome_item || ''}`,
        cliente: a.cliente ? a.cliente.nome_exibicao || a.cliente.nome_completo : null, os: a.ficha ? numeroFicha(a.ficha) : null,
      })),
    },
  };
}

/** Gera os títulos (parcelas) da ocorrência — Financeiro, Diretoria ou Administrador. */
export async function formalizarOcorrenciaAction(avariaId: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken, [ROTA, ROTA_AVARIAS]);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!PAPEIS_FORMALIZAR.includes(ctx.perfil.permissaoNormalizada)) return { ok: false, erro: 'Quem formaliza a cobrança é o Financeiro.' };
  const db = supabaseAdmin();
  try {
    const { data: a } = await db.from('locacao_avarias').select('empresa_id').eq('id', avariaId).maybeSingle();
    if (!a || !empresaPermitida(ctx.permitidas, a.empresa_id)) return { ok: false, erro: 'Ocorrência não encontrada.' };
    const r = await formalizarCobrancaCliente(db, avariaId, ctx.perfil.nome);
    log(ctx.perfil.nome, 'FORMALIZOU COBRANÇA DE OCORRÊNCIA', `ocorrência #${avariaId}: ${r.titulos} título(s)`);
    return { ok: true, info: r };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// AVULSO / BAIXA / ESTORNO / CANCELAMENTO
// ============================================================================
export async function criarTituloAvulsoAction(d: { empresa_id: number; parceiro_id: number; descricao: string; valor: number; vencimento: string; observacoes?: string | null }, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!empresaPermitida(ctx.permitidas, d.empresa_id)) return { ok: false, erro: 'Você não tem acesso a esta empresa.' };
  if (!d.parceiro_id) return { ok: false, erro: 'Escolha o cliente.' };
  if (!d.descricao?.trim()) return { ok: false, erro: 'Descreva o título.' };
  if (!(n(d.valor) > 0)) return { ok: false, erro: 'Valor inválido.' };
  if (!dataValida(d.vencimento)) return { ok: false, erro: 'Vencimento inválido.' };
  const { error } = await supabaseAdmin().from('financeiro_titulos_receber').insert({
    empresa_id: d.empresa_id, parceiro_id: d.parceiro_id, origem: 'AVULSO', descricao: d.descricao.trim(), valor: arred(n(d.valor)),
    vencimento: d.vencimento, observacoes: d.observacoes?.trim() || null, criado_por: ctx.perfil.nome,
  });
  if (error) return { ok: false, erro: error.message };
  log(ctx.perfil.nome, 'CRIOU TÍTULO A RECEBER AVULSO', `${d.descricao.trim()} ${formatarMoeda(n(d.valor))}`);
  return { ok: true };
}

export async function baixarTituloAction(id: number, d: { data_pagamento: string; valor_pago: number; forma_pagamento: string; juros_multa?: number; desconto?: number; observacoes?: string | null; conta_id?: number | null }, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!dataValida(d.data_pagamento)) return { ok: false, erro: 'Data do pagamento inválida.' };
  if (!(n(d.valor_pago) > 0)) return { ok: false, erro: 'Valor pago inválido.' };
  const db = supabaseAdmin();
  try {
    const a = await tituloDoUsuario(id, ctx.permitidas);
    if ('erro' in a) return { ok: false, erro: a.erro };
    if (a.t.status !== 'ABERTO') return { ok: false, erro: 'Título não está em aberto.' };
    // Caixa (fonte SISTEMA), reserva contra baixa em dobro e avaria: ver
    // app/lib/financeiro/baixaTituloReceber.ts (também usado pelo webhook do Itaú).
    const r = await registrarBaixaTituloReceber(db, a.t, d, ctx.perfil.nome);
    if (!r.ok) return { ok: false, erro: r.erro };
    log(ctx.perfil.nome, 'BAIXOU TÍTULO A RECEBER', `#${id} ${a.t.descricao}: ${formatarMoeda(n(d.valor_pago))} em ${d.data_pagamento}`);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export async function estornarBaixaAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const db = supabaseAdmin();
  const a = await tituloDoUsuario(id, ctx.permitidas);
  if ('erro' in a) return { ok: false, erro: a.erro };
  if (a.t.status !== 'PAGO') return { ok: false, erro: 'Título não está pago.' };
  await db.from('financeiro_titulos_receber').update({
    status: 'ABERTO', data_pagamento: null, valor_pago: null, forma_pagamento: null, juros_multa: 0, desconto: 0, baixado_por: null, atualizado_em: new Date().toISOString(),
    conta_id: null, movimento_id: null,
  }).eq('id', id);
  if (a.t.movimento_id) {
    await db.from('financeiro_extrato_linhas').update({ status: 'PENDENTE', movimento_id: null, conciliado_por: null, conciliado_em: null }).eq('movimento_id', a.t.movimento_id);
    await db.from('financeiro_movimentos').delete().eq('id', a.t.movimento_id);
  }
  if (a.t.avaria_id) await aoMudarPagamentoDaOcorrencia(db, a.t.avaria_id, ctx.perfil.nome);
  log(ctx.perfil.nome, 'ESTORNOU BAIXA DE TÍTULO', `#${id} ${a.t.descricao}`);
  return { ok: true };
}

/**
 * Título com boleto EMITIDO: primeiro dá baixa no Itaú (o cliente não consegue
 * mais pagar). Se a baixa falhar, NÃO cancela e devolve info.baixaFalhou — a
 * tela pergunta; `cancelarSemBaixa` cancela assim mesmo e marca a baixa como
 * pendente no título (selo na lista + botão para tentar de novo).
 */
export async function cancelarTituloAction(id: number, motivo: string, accessToken: string, cancelarSemBaixa = false): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!motivo?.trim()) return { ok: false, erro: 'Informe o motivo.' };
  const db = supabaseAdmin();
  const a = await tituloDoUsuario(id, ctx.permitidas);
  if ('erro' in a) return { ok: false, erro: a.erro };
  if (a.t.status !== 'ABERTO') return { ok: false, erro: 'Só título em aberto pode ser cancelado (estorne a baixa antes).' };
  let notaBoleto = '';
  if (a.t.boleto_status === 'EMITIDO') {
    const b = await baixarBoletoNoItau(db, id, ctx.perfil.nome);
    if (b.ok) notaBoleto = ` · boleto ${a.t.boleto_nosso_numero} baixado no Itaú`;
    else if (!cancelarSemBaixa) return { ok: false, erro: b.erro, info: { baixaFalhou: true } };
    else {
      await marcarBaixaPendente(db, id, b.erro, ctx.perfil.nome);
      notaBoleto = ` · SEM baixa do boleto ${a.t.boleto_nosso_numero} no Itaú (${b.erro})`;
    }
  }
  await db.from('financeiro_titulos_receber').update({ status: 'CANCELADO', motivo_cancelamento: motivo.trim(), atualizado_em: new Date().toISOString() }).eq('id', id);
  // título de ocorrência (avaria/extravio): sem títulos ativos o caso volta para
  // "a formalizar" — deixar de cobrar só com pedido aprovado pela gestão (2026-12-16)
  if (a.t.avaria_id) await aoCancelarTituloDaOcorrencia(db, a.t.avaria_id, id, motivo.trim(), ctx.perfil.nome);
  log(ctx.perfil.nome, 'CANCELOU TÍTULO A RECEBER', `#${id} ${a.t.descricao}: ${motivo.trim()}${notaBoleto}`);
  return { ok: true, info: { boletoBaixado: a.t.boleto_status === 'EMITIDO' && !cancelarSemBaixa } };
}

/** Consulta o boleto no Itaú agora e dá a baixa se já foi pago (boleto ou PIX). Também roda de hora em hora (cron conferir-boletos). */
export async function conferirPagamentoBoletoAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const a = await tituloDoUsuario(id, ctx.permitidas);
  if ('erro' in a) return { ok: false, erro: a.erro };
  const r = await conferirPagamentoTitulo(supabaseAdmin(), id, ctx.perfil.nome);
  if ('erro' in r) return { ok: false, erro: r.erro };
  if (r.situacao === 'ERRO' || r.situacao === 'NAO_ENCONTRADO') return { ok: false, erro: r.mensagem };
  if (r.situacao === 'BAIXADO') log(ctx.perfil.nome, 'CONFERIU PAGAMENTO NO ITAÚ', `#${id} nosso número ${r.nossoNumero}: ${r.mensagem}`);
  return { ok: true, info: r };
}

/** Tenta de novo a baixa no Itaú de um título CANCELADO cujo boleto ficou ativo. */
export async function baixarBoletoItauAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const db = supabaseAdmin();
  const a = await tituloDoUsuario(id, ctx.permitidas);
  if ('erro' in a) return { ok: false, erro: a.erro };
  if (a.t.status !== 'CANCELADO') return { ok: false, erro: 'A baixa avulsa do boleto é para título cancelado. Para os demais, cancele o título (a baixa vai junto).' };
  const b = await baixarBoletoNoItau(db, id, ctx.perfil.nome);
  if (!b.ok) {
    await marcarBaixaPendente(db, id, b.erro, ctx.perfil.nome);
    return { ok: false, erro: b.erro };
  }
  if (b.baixou) log(ctx.perfil.nome, 'BAIXOU BOLETO NO ITAÚ (TÍTULO CANCELADO)', `#${id} nosso número ${a.t.boleto_nosso_numero}`);
  return { ok: true, info: { baixou: b.baixou } };
}

// ============================================================================
// BOLETO (BoleCode Itaú) — regras em app/lib/financeiro/bolecodeEmissao.ts
// ============================================================================
const MSG_SO_ADMIN = 'Emitir boleto de verdade é só do Administrador enquanto o P2S for oficial (a simulação está liberada).';

/** Prévia do modal: pagador como vai para o banco, o que falta no cadastro e o próximo nosso número. */
export async function previaBoletoAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const db = supabaseAdmin();
  try {
    const a = await tituloDoUsuario(id, ctx.permitidas);
    if ('erro' in a) return { ok: false, erro: a.erro };
    const prep = await prepararBolecode(db, id);
    if ('erro' in prep) return { ok: false, erro: prep.erro };
    const hoje = hojeISO();
    return {
      ok: true,
      info: {
        pagador: prep.pagador,
        faltas: prep.faltas,
        parceiroId: prep.t.parceiro_id,
        erroConta: 'erro' in prep.conta ? prep.conta.erro : null,
        idBeneficiario: 'erro' in prep.conta ? null : prep.conta.idBeneficiario,
        chavePix: prep.chavePix,
        proximoNossoNumero: prep.t.boleto_nosso_numero || String(await espiarProximoNossoNumero(db, prep.t.empresa_id)),
        pendenteConfirmacao: !!(prep.t.boleto_nosso_numero && prep.t.boleto_status === 'ERRO'),
        vencimentoSugerido: prep.t.vencimento >= hoje ? prep.t.vencimento : hoje,
        podeEmitir: ehAdministradorGlobal(ctx.perfil.permissaoBruta),
        ultimoErro: prep.t.boleto_status === 'ERRO' ? prep.t.boleto_resposta?.erro || null : null,
      },
    };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

/** Valida no Itaú (etapa "simulacao") — nada é registrado nem gravado. */
export async function simularBoletoAction(id: number, vencimento: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const a = await tituloDoUsuario(id, ctx.permitidas);
  if ('erro' in a) return { ok: false, erro: a.erro };
  try {
    const r = await simularBolecode(supabaseAdmin(), id, vencimento);
    log(ctx.perfil.nome, 'SIMULOU BOLETO (BOLECODE)', `#${id} venc. ${vencimento}: ${r.ok ? 'aprovado pelo Itaú' : r.erro}`);
    return r.ok ? { ok: true, info: r } : { ok: false, erro: r.erro };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

/** Registra o boleto no Itaú (de verdade). Só Administrador. */
export async function emitirBoletoAction(id: number, vencimento: string, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  if (!ehAdministradorGlobal(ctx.perfil.permissaoBruta)) return { ok: false, erro: MSG_SO_ADMIN };
  const a = await tituloDoUsuario(id, ctx.permitidas);
  if ('erro' in a) return { ok: false, erro: a.erro };
  try {
    const r = await emitirBolecode(supabaseAdmin(), id, vencimento, ctx.perfil.nome);
    log(ctx.perfil.nome, r.ok ? 'EMITIU BOLETO (BOLECODE)' : 'ERRO AO EMITIR BOLETO (BOLECODE)',
      `#${id} ${a.t.descricao} ${formatarMoeda(n(a.t.valor))} venc. ${vencimento}: ${r.ok ? `nosso número ${r.nossoNumero}${r.recuperado ? ' (confirmado na consulta)' : ''}` : r.erro}`);
    return r.ok ? { ok: true, info: r } : { ok: false, erro: r.erro };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

/** PDF do boleto emitido (recibo do pagador + ficha de compensação + QR do PIX). */
export async function pdfBoletoAction(id: number, accessToken: string): Promise<Resultado> {
  const ctx = await contexto(accessToken);
  if ('erro' in ctx) return { ok: false, erro: ctx.erro };
  const db = supabaseAdmin();
  try {
    const a = await tituloDoUsuario(id, ctx.permitidas);
    if ('erro' in a) return { ok: false, erro: a.erro };
    if (!['EMITIDO', 'BAIXADO'].includes(a.t.boleto_status) || !a.t.boleto_linha_digitavel) return { ok: false, erro: 'Este título não tem boleto emitido.' };
    const prep = await prepararBolecode(db, id);
    if ('erro' in prep) return { ok: false, erro: prep.erro };
    const bytes = await gerarBoletoPdf({
      titulo: prep.t, empresa: prep.empresa, parceiro: prep.parceiro,
      idBeneficiario: 'erro' in prep.conta ? '' : prep.conta.idBeneficiario,
    });
    return { ok: true, info: { base64: Buffer.from(bytes).toString('base64'), nome: `boleto-${a.t.boleto_nosso_numero || id}.pdf` } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
