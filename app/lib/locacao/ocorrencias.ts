// app/lib/locacao/ocorrencias.ts
// Gestão de equipamentos danificados e extraviados (2026-12-16). Cada linha de
// locacao_avarias é um CASO, acompanhado até a resolução:
//
//   responsabilidade  A_DEFINIR (apurar) | CLIENTE | OPERACIONAL | SEM_RESPONSAVEL
//   situacao          ABERTA → EM_APURACAO → DEFINIDA → FORMALIZADA → RESOLVIDA
//                     SUSPENSA / CANCELADA só com aprovação da gestão
//
// Cliente: Comercial/Financeiro definem valor, parcelas, 1º vencimento e quem
//   conserta → o Financeiro formaliza (títulos a receber parcelados, origem
//   AVARIA ou REPOSICAO). Pagos todos os títulos → RESOLVIDA.
//   Suspender/cancelar: justificativa → aprovação de Administrador/Diretoria.
// Operacional: um ou mais funcionários (divisão, abatimento, parcelas). Sem
//   responsável identificado → apuração do RH (EM_APURACAO). Cada funcionário
//   assina o termo de autorização na Autentique; assinado → desconto em
//   folha_descontos (como as multas). Todos lançados → FORMALIZADA; última
//   parcela no passado → RESOLVIDA.
// Extravio da devolução final: nasce como ocorrência do cliente com o valor
//   de indenização sugerido (antes gerava o título na hora).
// Histórico de cada passo em locacao_avaria_eventos.
//
// Só servidor, SEM checagem de acesso — as actions validam rota e papel.
import type { supabaseAdmin } from '../supabase';
import { registrarLogAuditoria } from '../../actions';
import { dispararAutomacoesPorEventoWhatsApp, dispararAutomacoesPorEventoEmail } from '../automacoes';
import { autentiqueCriarDocumento, autentiqueConsultarDocumento, autentiqueCancelarDocumento, tokenAutentique } from '../autentique';
import { celularE164 } from '../comercial/fechamentoBv';
import { baixarBoletoNoItau } from '../financeiro/bolecodeEmissao';
import { numeroFicha } from './fichaNumero';
import { hojeISO, somarDias, dataValida } from './datas';
import { gerarTermoDescontoAvariaPdf } from './termoDescontoAvariaPdf';

type Db = ReturnType<typeof supabaseAdmin>;
export type Situacao = 'ABERTA' | 'EM_APURACAO' | 'DEFINIDA' | 'FORMALIZADA' | 'RESOLVIDA' | 'SUSPENSA' | 'CANCELADA';
export type Responsabilidade = 'A_DEFINIR' | 'CLIENTE' | 'OPERACIONAL' | 'SEM_RESPONSAVEL';
export const SITUACOES_ENCERRADAS: Situacao[] = ['RESOLVIDA', 'CANCELADA'];
const TERMO_ATIVO = ['ENVIADO', 'VISUALIZADO', 'ASSINADO'];
const BUCKET_TERMOS = 'documentos-funcionarios';

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const arred = (v: number) => Math.round(v * 100) / 100;
const brl = (v: number) => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
export const mesAtualSP = () => {
  const a = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return `${a.getFullYear()}-${String(a.getMonth() + 1).padStart(2, '0')}`;
};
export const somarMeses = (am: string, meses: number) => {
  const [a, m] = am.split('-').map(Number);
  const d = new Date(a, m - 1 + meses, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const baseUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
export const linkOcorrencia = (id: number) => `${baseUrl()}/admin/estoque/manutencao?ocorrencia=${id}`;

/** Divide o total em parcelas iguais; os centavos que sobram vão na última. */
export function dividirParcelas(total: number, parcelas: number): number[] {
  const p = Math.max(1, Math.floor(parcelas));
  const base = Math.floor((total / p) * 100) / 100;
  const vals = Array.from({ length: p }, () => base);
  vals[p - 1] = arred(total - base * (p - 1));
  return vals;
}

// ============================================================================
// LEITURA
// ============================================================================
const SELECT_CASO = '*, produto:produtos(nome_item, valor_indenizacao, custo_reposicao), patrimonio:locacao_patrimonios(numero_patrimonio), cliente:parceiros(nome_exibicao, nome_completo), ficha:locacao_fichas_reserva(id, origem, p2s_numero, vendedor_nome)';

export async function carregarCaso(db: Db, id: number): Promise<any | null> {
  const { data, error } = await db.from('locacao_avarias').select(SELECT_CASO).eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}
export const equipamentoDoCaso = (a: any) =>
  `${a.patrimonio?.numero_patrimonio ? `${a.patrimonio.numero_patrimonio} · ` : `${Number(a.quantidade || 1).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}x `}${a.produto?.nome_item || `Produto #${a.produto_id}`}`;
const clienteDoCaso = (a: any) => (a.cliente ? a.cliente.nome_exibicao || a.cliente.nome_completo : null);
const osDoCaso = (a: any) => (a.ficha ? numeroFicha(a.ficha) : null);

async function titulosAtivos(db: Db, avariaId: number) {
  const { data } = await db.from('financeiro_titulos_receber').select('id, status, valor, vencimento, boleto_status, parcela, total_parcelas').eq('avaria_id', avariaId).neq('status', 'CANCELADO');
  return (data || []) as any[];
}
async function responsaveisDoCaso(db: Db, avariaId: number) {
  const { data } = await db.from('locacao_avaria_responsaveis').select('*').eq('avaria_id', avariaId).order('id');
  return (data || []) as any[];
}

// ============================================================================
// HISTÓRICO E AVISOS
// ============================================================================
export async function registrarEvento(db: Db, avariaId: number, tipo: string, texto: string, usuario: string, dados?: Record<string, unknown>) {
  const { error } = await db.from('locacao_avaria_eventos').insert({ avaria_id: avariaId, tipo, texto: texto.slice(0, 2000), usuario, dados: dados ?? null });
  if (error) console.error(`Ocorrência #${avariaId}: falha ao gravar histórico (${tipo}):`, error.message);
  registrarLogAuditoria({ usuario_nome: usuario, acao: `OCORRÊNCIA: ${tipo.replace(/_/g, ' ')}`, setor: 'ESTOQUE', equipamento_nome: `#${avariaId} ${texto}`.slice(0, 250) });
}

/** Card(s) do evento em Agendamentos e Disparos, pelos dois canais; nunca derruba o fluxo. */
async function avisar(evento: string, contexto: Record<string, string | number>, assunto: string) {
  try { await dispararAutomacoesPorEventoWhatsApp(evento, contexto); } catch (e: any) { console.error(`Aviso ${evento} (WhatsApp):`, e.message); }
  try { await dispararAutomacoesPorEventoEmail(evento, contexto, assunto); } catch (e: any) { console.error(`Aviso ${evento} (e-mail):`, e.message); }
}

function contextoBase(a: any): Record<string, string | number> {
  return {
    numero: a.id, tipo: a.tipo === 'EXTRAVIO' ? 'extravio' : 'avaria', equipamento: equipamentoDoCaso(a),
    cliente: clienteDoCaso(a) || '—', os: osDoCaso(a) || '—', vendedor: a.ficha?.vendedor_nome || '—',
    valor: n(a.valor_cobranca) > 0 ? brl(n(a.valor_cobranca)) : 'a definir', descricao: String(a.descricao || '').slice(0, 300),
    registrada_por: a.registrada_por || '—', link: linkOcorrencia(a.id),
  };
}

async function avisarConformeResponsabilidade(db: Db, a: any) {
  if (a.responsabilidade === 'CLIENTE') {
    await avisar('OCORRENCIA_CLIENTE', contextoBase(a), `Ocorrência #${a.id} — cobrança do cliente ${clienteDoCaso(a) || ''}`.trim());
  } else if (a.situacao === 'EM_APURACAO') {
    const resp = await responsaveisDoCaso(db, a.id);
    await avisar('OCORRENCIA_APURACAO', {
      ...contextoBase(a),
      responsaveis: resp.length ? resp.map(r => r.funcionario_nome).join(', ') : 'sem responsável identificado',
    }, `Ocorrência #${a.id} — apuração do RH`);
  }
}

// ============================================================================
// INÍCIO DO CASO (depois de registrarAvaria)
// ============================================================================
/**
 * Põe a ocorrência recém-registrada no fluxo: responsabilidade do cliente avisa
 * Comercial/Financeiro; operacional ou "apurar" vai para a apuração do RH.
 */
export async function iniciarOcorrencia(db: Db, avariaId: number, usuario: string, funcionarios: { id: string; nome: string }[] = []) {
  const a0 = await carregarCaso(db, avariaId);
  if (!a0) return;
  const upd: Record<string, unknown> = {};
  if (a0.responsabilidade === 'OPERACIONAL' || a0.responsabilidade === 'A_DEFINIR') upd.situacao = 'EM_APURACAO';
  if (Object.keys(upd).length) await db.from('locacao_avarias').update(upd).eq('id', avariaId);
  if (a0.responsabilidade === 'OPERACIONAL' && funcionarios.length) {
    await db.from('locacao_avaria_responsaveis').insert(funcionarios.map(f => ({ avaria_id: avariaId, funcionario_id: f.id, funcionario_nome: f.nome, criado_por: usuario })));
  }
  const a = { ...a0, ...upd };
  const resp = a.responsabilidade === 'CLIENTE' ? `cliente${clienteDoCaso(a) ? ` ${clienteDoCaso(a)}` : ''}`
    : a.responsabilidade === 'OPERACIONAL' ? `operacional${funcionarios.length ? ` (${funcionarios.map(f => f.nome).join(', ')})` : ' — sem responsável identificado'}`
    : a.responsabilidade === 'SEM_RESPONSAVEL' ? 'sem responsável (não cobrar)' : 'a apurar';
  await registrarEvento(db, avariaId, 'REGISTRO', `${a.tipo === 'EXTRAVIO' ? 'Extravio' : 'Avaria'} registrada (${a.gravidade}) — responsabilidade: ${resp}. ${equipamentoDoCaso(a)}`, usuario);
  await avisarConformeResponsabilidade(db, a);
}

// ============================================================================
// RESPONSABILIDADE
// ============================================================================
export async function definirResponsabilidade(db: Db, id: number, d: { responsabilidade: Exclude<Responsabilidade, 'SEM_RESPONSAVEL'>; funcionarios?: { id: string; nome: string }[]; ficha_id?: number | null }, usuario: string) {
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (!['ABERTA', 'EM_APURACAO', 'DEFINIDA'].includes(a.situacao)) throw new Error('A responsabilidade só muda antes de formalizar a cobrança.');
  if ((await titulosAtivos(db, id)).length) throw new Error('Já há título a receber desta ocorrência.');
  const resp = await responsaveisDoCaso(db, id);
  if (resp.some(r => TERMO_ATIVO.includes(r.termo_status))) throw new Error('Há termo de desconto enviado/assinado — cancele o termo antes de mudar a responsabilidade.');
  // mesma responsabilidade: nada muda — exceto registro antigo "a definir" ainda aberto, que vai para o RH
  if (a.responsabilidade === d.responsabilidade && d.responsabilidade !== 'OPERACIONAL' && !(d.responsabilidade === 'A_DEFINIR' && a.situacao === 'ABERTA')) return;

  const upd: Record<string, unknown> = { responsabilidade: d.responsabilidade, atualizado_em: new Date().toISOString(), definida_por: null, definida_em: null };
  if (d.responsabilidade === 'CLIENTE') {
    upd.situacao = 'ABERTA';
    upd.status_cobranca = 'A_DEFINIR';
    if (d.ficha_id !== undefined && d.ficha_id !== null) {
      const { data: f } = await db.from('locacao_fichas_reserva').select('id, parceiro_id').eq('id', d.ficha_id).maybeSingle();
      if (!f) throw new Error('OS não encontrada.');
      upd.ficha_id = f.id; upd.parceiro_id = f.parceiro_id;
    }
  } else {
    upd.situacao = 'EM_APURACAO';
    // operacional: do cliente não se cobra (o ressarcimento é pela folha)
    upd.status_cobranca = d.responsabilidade === 'OPERACIONAL' ? 'NAO_COBRAR' : 'A_DEFINIR';
  }
  await db.from('locacao_avarias').update(upd).eq('id', id);
  // troca de responsabilidade: some quem não tem termo ativo
  await db.from('locacao_avaria_responsaveis').delete().eq('avaria_id', id).not('termo_status', 'in', `(${TERMO_ATIVO.join(',')})`);
  const funcs = d.responsabilidade === 'OPERACIONAL' ? (d.funcionarios || []) : [];
  if (funcs.length) await db.from('locacao_avaria_responsaveis').insert(funcs.map(f => ({ avaria_id: id, funcionario_id: f.id, funcionario_nome: f.nome, criado_por: usuario })));
  const atual = await carregarCaso(db, id);
  await registrarEvento(db, id, 'RESPONSABILIDADE',
    `Responsabilidade: ${d.responsabilidade === 'CLIENTE' ? `cliente${clienteDoCaso(atual) ? ` ${clienteDoCaso(atual)}` : ''}` : d.responsabilidade === 'OPERACIONAL' ? `operacional${funcs.length ? ` (${funcs.map(f => f.nome).join(', ')})` : ' — sem responsável identificado'}` : 'a apurar'}.`, usuario);
  await avisarConformeResponsabilidade(db, atual);
}

/** Encerra sem cobrar ninguém (desgaste, caso fortuito…) — só gestão/RH, com justificativa. */
export async function encerrarSemResponsavel(db: Db, id: number, justificativa: string, usuario: string) {
  if ((justificativa || '').trim().length < 10) throw new Error('Explique por que ninguém responde pela ocorrência (mín. 10 caracteres).');
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (SITUACOES_ENCERRADAS.includes(a.situacao)) throw new Error('Ocorrência já encerrada.');
  if ((await titulosAtivos(db, id)).length) throw new Error('Há título a receber — peça o cancelamento da cobrança (aprovação da gestão).');
  const resp = await responsaveisDoCaso(db, id);
  if (resp.some(r => TERMO_ATIVO.includes(r.termo_status))) throw new Error('Há termo de desconto enviado/assinado — cancele o termo antes.');
  const agora = new Date().toISOString();
  await db.from('locacao_avarias').update({
    responsabilidade: 'SEM_RESPONSAVEL', situacao: 'RESOLVIDA', status_cobranca: 'NAO_COBRAR', apuracao_conclusao: justificativa.trim(),
    apurado_por: usuario, apurado_em: agora, encerrada_em: agora, atualizado_em: agora,
  }).eq('id', id);
  await db.from('locacao_avaria_responsaveis').delete().eq('avaria_id', id).not('termo_status', 'in', `(${TERMO_ATIVO.join(',')})`);
  await registrarEvento(db, id, 'ENCERRADA_SEM_RESPONSAVEL', `Encerrada sem responsável: ${justificativa.trim()}`, usuario);
}

// ============================================================================
// CLIENTE — condições, formalização, suspensão/cancelamento
// ============================================================================
export interface CondicoesCliente {
  valor: number; parcelas: number; primeiro_vencimento: string; intervalo_dias: number;
  condicao?: string | null; conserto_por?: 'LOCADORA' | 'CLIENTE' | 'FORNECEDOR' | null; ficha_id?: number | null;
}

export async function definirCondicoesCliente(db: Db, id: number, c: CondicoesCliente, usuario: string) {
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (a.responsabilidade !== 'CLIENTE') throw new Error('Defina a responsabilidade como do cliente antes.');
  if (!['ABERTA', 'DEFINIDA'].includes(a.situacao)) throw new Error(a.situacao === 'FORMALIZADA' ? 'Cobrança já formalizada pelo Financeiro.' : 'Ocorrência fora da fase de definição.');
  if (a.pedido_status === 'PENDENTE') throw new Error('Há um pedido de suspensão/cancelamento aguardando a gestão.');
  const valor = arred(n(c.valor));
  const parcelas = Math.floor(n(c.parcelas));
  const intervalo = Math.floor(n(c.intervalo_dias) || 30);
  if (!(valor > 0)) throw new Error('Informe o valor a cobrar.');
  if (!(parcelas >= 1 && parcelas <= 24)) throw new Error('Parcelas: de 1 a 24.');
  if (!(intervalo >= 7 && intervalo <= 90)) throw new Error('Intervalo entre parcelas: de 7 a 90 dias.');
  if (!dataValida(c.primeiro_vencimento)) throw new Error('Informe o 1º vencimento.');
  if (c.primeiro_vencimento < hojeISO()) throw new Error('O 1º vencimento não pode ser no passado.');
  let fichaId = a.ficha_id, parceiroId = a.parceiro_id;
  if (c.ficha_id && c.ficha_id !== a.ficha_id) {
    const { data: f } = await db.from('locacao_fichas_reserva').select('id, parceiro_id, empresa_id').eq('id', c.ficha_id).maybeSingle();
    if (!f || f.empresa_id !== a.empresa_id) throw new Error('OS não encontrada nesta empresa.');
    fichaId = f.id; parceiroId = f.parceiro_id;
  }
  if (!parceiroId) throw new Error('Vincule a OS do cliente responsável.');
  await db.from('locacao_avarias').update({
    valor_cobranca: valor, parcelas, primeiro_vencimento: c.primeiro_vencimento, intervalo_dias: intervalo,
    condicao_pagamento: c.condicao?.trim() || null, conserto_por: c.conserto_por || null, ficha_id: fichaId, parceiro_id: parceiroId,
    status_cobranca: 'COBRAR', situacao: 'DEFINIDA', definida_por: usuario, definida_em: new Date().toISOString(), atualizado_em: new Date().toISOString(),
  }).eq('id', id);
  const vals = dividirParcelas(valor, parcelas);
  const quemConserta = c.conserto_por === 'CLIENTE' ? ' · conserto por conta do cliente' : c.conserto_por === 'FORNECEDOR' ? ' · conserto em fornecedor' : c.conserto_por === 'LOCADORA' ? ' · conserto pela locadora' : '';
  await registrarEvento(db, id, 'CONDICOES_DEFINIDAS',
    `Condições definidas: ${brl(valor)} em ${parcelas}x (${vals.length > 1 ? `${brl(vals[0])}…` : brl(vals[0])}), 1º vencimento ${dataBR(c.primeiro_vencimento)}${parcelas > 1 ? `, a cada ${intervalo} dias` : ''}${quemConserta}${c.condicao?.trim() ? ` · ${c.condicao.trim()}` : ''}.`,
    usuario, { valor, parcelas, primeiro_vencimento: c.primeiro_vencimento, intervalo_dias: intervalo, conserto_por: c.conserto_por || null });
  const atual = await carregarCaso(db, id);
  await avisar('OCORRENCIA_FORMALIZAR', { ...contextoBase(atual), parcelas, vencimento: dataBR(c.primeiro_vencimento) }, `Ocorrência #${id} — cobrança a formalizar`);
}

/** Financeiro: gera os títulos a receber das parcelas definidas. */
export async function formalizarCobrancaCliente(db: Db, id: number, usuario: string): Promise<{ titulos: number }> {
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (a.responsabilidade !== 'CLIENTE' || a.situacao !== 'DEFINIDA') throw new Error('Só ocorrência do cliente com as condições definidas pode ser formalizada.');
  if (a.pedido_status === 'PENDENTE') throw new Error('Há um pedido de suspensão/cancelamento aguardando a gestão.');
  if (!a.parceiro_id) throw new Error('Ocorrência sem cliente.');
  if (!(n(a.valor_cobranca) > 0) || !a.primeiro_vencimento) throw new Error('Condições incompletas — defina valor e 1º vencimento.');
  if ((await titulosAtivos(db, id)).length) throw new Error('Esta ocorrência já tem título a receber.');
  const vals = dividirParcelas(n(a.valor_cobranca), n(a.parcelas) || 1);
  const venc0 = a.primeiro_vencimento < hojeISO() ? hojeISO() : a.primeiro_vencimento;
  const desc = `${a.tipo === 'EXTRAVIO' ? 'Reposição' : 'Avaria'} #${a.id} — ${equipamentoDoCaso(a)}`;
  const linhas = vals.map((v, i) => ({
    empresa_id: a.empresa_id, parceiro_id: a.parceiro_id, origem: a.tipo === 'EXTRAVIO' ? 'REPOSICAO' : 'AVARIA', avaria_id: a.id, ficha_id: a.ficha_id,
    descricao: `${desc}${vals.length > 1 ? ` (${i + 1}/${vals.length})` : ''}`.slice(0, 200), valor: v,
    vencimento: somarDias(venc0, i * (n(a.intervalo_dias) || 30)), parcela: i + 1, total_parcelas: vals.length, criado_por: usuario,
    observacoes: `Ocorrência #${a.id}${a.condicao_pagamento ? ` · ${a.condicao_pagamento}` : ''}`,
  }));
  const { error } = await db.from('financeiro_titulos_receber').insert(linhas);
  if (error) throw error;
  await db.from('locacao_avarias').update({ status_cobranca: 'COBRADO', situacao: 'FORMALIZADA', atualizado_em: new Date().toISOString() }).eq('id', id);
  await registrarEvento(db, id, 'FORMALIZADA', `Cobrança formalizada pelo Financeiro: ${vals.length} título(s) a receber, total ${brl(n(a.valor_cobranca))}, 1º vencimento ${dataBR(venc0)}.`, usuario);
  return { titulos: vals.length };
}

/** Vendedora/Comercial: pede para suspender ou cancelar a cobrança do cliente. */
export async function pedirSuspensaoCancelamento(db: Db, id: number, tipo: 'SUSPENDER' | 'CANCELAR', justificativa: string, usuario: string) {
  if ((justificativa || '').trim().length < 10) throw new Error('Escreva a justificativa (mín. 10 caracteres).');
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (a.responsabilidade !== 'CLIENTE') throw new Error('Suspensão/cancelamento é da cobrança do cliente.');
  if (SITUACOES_ENCERRADAS.includes(a.situacao)) throw new Error('Ocorrência já encerrada.');
  if (tipo === 'SUSPENDER' && a.situacao === 'SUSPENSA') throw new Error('A cobrança já está suspensa.');
  if (a.pedido_status === 'PENDENTE') throw new Error('Já há um pedido aguardando a gestão.');
  await db.from('locacao_avarias').update({
    pedido_tipo: tipo, pedido_status: 'PENDENTE', pedido_justificativa: justificativa.trim(), pedido_por: usuario, pedido_em: new Date().toISOString(),
    decisao_por: null, decisao_em: null, decisao_obs: null, atualizado_em: new Date().toISOString(),
  }).eq('id', id);
  await registrarEvento(db, id, 'PEDIDO_' + tipo, `Pediu para ${tipo === 'SUSPENDER' ? 'suspender' : 'cancelar'} a cobrança: "${justificativa.trim()}"`, usuario);
  await avisar('OCORRENCIA_APROVACAO', {
    ...contextoBase(a), solicitante: usuario, pedido: tipo === 'SUSPENDER' ? 'suspender' : 'cancelar', justificativa: justificativa.trim().slice(0, 400),
  }, `Ocorrência #${id} — pedido para ${tipo === 'SUSPENDER' ? 'suspender' : 'cancelar'} a cobrança`);
}

/** Gestão (Administrador/Diretoria) aprova ou rejeita o pedido. */
export async function decidirPedido(db: Db, id: number, aprovar: boolean, obs: string, usuario: string): Promise<{ avisos: string[] }> {
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (a.pedido_status !== 'PENDENTE') throw new Error('Não há pedido aguardando decisão.');
  if (!aprovar && (obs || '').trim().length < 5) throw new Error('Explique por que o pedido foi rejeitado.');
  const agora = new Date().toISOString();
  const avisos: string[] = [];
  const upd: Record<string, unknown> = { pedido_status: aprovar ? 'APROVADO' : 'REJEITADO', decisao_por: usuario, decisao_em: agora, decisao_obs: obs?.trim() || null, atualizado_em: agora };
  if (aprovar && a.pedido_tipo === 'SUSPENDER') {
    upd.situacao_anterior = a.situacao; upd.situacao = 'SUSPENSA'; upd.status_cobranca = 'SUSPENSO';
  } else if (aprovar && a.pedido_tipo === 'CANCELAR') {
    const motivo = `Cobrança cancelada (ocorrência #${id}) com aprovação de ${usuario}: ${a.pedido_justificativa}`.slice(0, 500);
    for (const t of (await titulosAtivos(db, id)).filter(x => x.status === 'ABERTO')) {
      if (t.boleto_status === 'EMITIDO') {
        const b = await baixarBoletoNoItau(db, t.id, usuario);
        if (!b.ok) { avisos.push(`Título #${t.id}: a baixa do boleto no Itaú falhou (${b.erro}) — o Financeiro precisa cancelar este título em Títulos a Receber.`); continue; }
      }
      await db.from('financeiro_titulos_receber').update({ status: 'CANCELADO', motivo_cancelamento: motivo, atualizado_em: agora }).eq('id', t.id);
    }
    upd.situacao = 'CANCELADA'; upd.status_cobranca = 'NAO_COBRAR'; upd.encerrada_em = agora;
  }
  await db.from('locacao_avarias').update(upd).eq('id', id);
  await registrarEvento(db, id, aprovar ? 'PEDIDO_APROVADO' : 'PEDIDO_REJEITADO',
    `${aprovar ? 'Aprovou' : 'Rejeitou'} o pedido de ${a.pedido_tipo === 'SUSPENDER' ? 'suspensão' : 'cancelamento'} de ${a.pedido_por}${obs?.trim() ? `: ${obs.trim()}` : '.'}${avisos.length ? ` ${avisos.join(' ')}` : ''}`, usuario);
  return { avisos };
}

/** Gestão retoma a cobrança suspensa (volta para onde estava). */
export async function retomarCobranca(db: Db, id: number, usuario: string) {
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (a.situacao !== 'SUSPENSA') throw new Error('A cobrança não está suspensa.');
  const temTitulos = (await titulosAtivos(db, id)).length > 0;
  const volta: Situacao = temTitulos ? 'FORMALIZADA' : (a.situacao_anterior && !['SUSPENSA', 'CANCELADA', 'RESOLVIDA'].includes(a.situacao_anterior) ? a.situacao_anterior : 'ABERTA');
  await db.from('locacao_avarias').update({
    situacao: volta, situacao_anterior: null, status_cobranca: temTitulos ? 'COBRADO' : volta === 'DEFINIDA' ? 'COBRAR' : 'A_DEFINIR', atualizado_em: new Date().toISOString(),
  }).eq('id', id);
  await registrarEvento(db, id, 'COBRANCA_RETOMADA', 'Cobrança retomada.', usuario);
}

// ============================================================================
// OPERACIONAL — apuração, termo e desconto em folha
// ============================================================================
export interface LinhaApuracao {
  id?: number | null; funcionario_id: string; percentual?: number | null; valor: number; abatimento: number;
  parcelas: number; mes_inicio: string; observacao?: string | null;
}

export async function salvarApuracao(db: Db, id: number, d: { valor_total: number; conclusao: string; responsaveis: LinhaApuracao[] }, usuario: string) {
  const a = await carregarCaso(db, id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  if (a.responsabilidade !== 'OPERACIONAL') throw new Error('A apuração é da responsabilidade do operacional.');
  if (!['ABERTA', 'EM_APURACAO', 'DEFINIDA'].includes(a.situacao)) throw new Error('Ocorrência fora da fase de apuração.');
  if ((d.conclusao || '').trim().length < 10) throw new Error('Descreva a conclusão da apuração (mín. 10 caracteres).');
  const total = arred(n(d.valor_total));
  if (total < 0) throw new Error('Valor do prejuízo inválido.');
  if (!d.responsaveis.length) throw new Error('Inclua ao menos um funcionário responsável — ou encerre sem responsável.');
  const mesMin = mesAtualSP();
  const ids = [...new Set(d.responsaveis.map(r => r.funcionario_id))];
  if (ids.length !== d.responsaveis.length) throw new Error('Funcionário repetido na lista.');
  const { data: funcs } = await db.from('folha_funcionarios').select('id, nome_completo, ativo, empresa_id').in('id', ids);
  const porId = new Map(((funcs || []) as any[]).map(f => [f.id, f]));
  let soma = 0;
  for (const r of d.responsaveis) {
    const f = porId.get(r.funcionario_id);
    if (!f) throw new Error('Funcionário não encontrado na Ficha do RH.');
    if (!f.ativo) throw new Error(`${f.nome_completo} está desligado(a) — o desconto teria que entrar na rescisão.`);
    if (n(r.valor) < 0 || n(r.abatimento) < 0) throw new Error(`Valores inválidos para ${f.nome_completo}.`);
    if (n(r.abatimento) > n(r.valor)) throw new Error(`O abatimento de ${f.nome_completo} é maior que a parte dele.`);
    if (!(n(r.parcelas) >= 1 && n(r.parcelas) <= 24)) throw new Error(`Parcelas de ${f.nome_completo}: de 1 a 24.`);
    if (!/^\d{4}-\d{2}$/.test(r.mes_inicio || '')) throw new Error(`Informe o mês do 1º desconto de ${f.nome_completo}.`);
    if (r.mes_inicio < mesMin) throw new Error(`O 1º desconto de ${f.nome_completo} não pode ser em mês passado.`);
    soma += n(r.valor);
  }
  if (arred(soma) > total + 0.009) throw new Error(`A soma das partes (${brl(soma)}) passa do prejuízo (${brl(total)}).`);

  const atuais = await responsaveisDoCaso(db, id);
  const travados = atuais.filter(r => TERMO_ATIVO.includes(r.termo_status));
  for (const t of travados) {
    const novo = d.responsaveis.find(r => r.funcionario_id === t.funcionario_id);
    if (!novo) throw new Error(`${t.funcionario_nome} já tem termo ${t.termo_status === 'ASSINADO' ? 'assinado' : 'enviado'} — cancele o termo antes de tirar da lista.`);
    const mudou = arred(n(novo.valor)) !== arred(n(t.valor)) || arred(n(novo.abatimento)) !== arred(n(t.abatimento)) || n(novo.parcelas) !== n(t.parcelas) || novo.mes_inicio !== t.mes_inicio;
    if (mudou) throw new Error(`${t.funcionario_nome} já tem termo ${t.termo_status === 'ASSINADO' ? 'assinado' : 'enviado'} — cancele o termo antes de mudar os valores.`);
  }
  // livres: apaga e regrava (travados ficam como estão)
  await db.from('locacao_avaria_responsaveis').delete().eq('avaria_id', id).not('termo_status', 'in', `(${TERMO_ATIVO.join(',')})`);
  const novos = d.responsaveis.filter(r => !travados.some(t => t.funcionario_id === r.funcionario_id)).map(r => ({
    avaria_id: id, funcionario_id: r.funcionario_id, funcionario_nome: porId.get(r.funcionario_id)!.nome_completo,
    percentual: r.percentual != null && Number.isFinite(Number(r.percentual)) ? arred(n(r.percentual)) : (total > 0 ? arred((n(r.valor) / total) * 100) : null),
    valor: arred(n(r.valor)), abatimento: arred(n(r.abatimento)), parcelas: Math.floor(n(r.parcelas)), mes_inicio: r.mes_inicio,
    observacao: r.observacao?.trim() || null, criado_por: usuario,
  }));
  if (novos.length) {
    const { error } = await db.from('locacao_avaria_responsaveis').insert(novos);
    if (error) throw error;
  }
  const aDescontar = arred(d.responsaveis.reduce((s, r) => s + Math.max(0, n(r.valor) - n(r.abatimento)), 0));
  const agora = new Date().toISOString();
  const situacao: Situacao = aDescontar > 0 ? 'DEFINIDA' : 'RESOLVIDA';
  await db.from('locacao_avarias').update({
    valor_cobranca: total, apuracao_conclusao: d.conclusao.trim(), apurado_por: usuario, apurado_em: agora, situacao,
    status_cobranca: 'NAO_COBRAR', definida_por: usuario, definida_em: agora, atualizado_em: agora, ...(situacao === 'RESOLVIDA' ? { encerrada_em: agora } : {}),
  }).eq('id', id);
  const partes = d.responsaveis.map(r => {
    const nome = porId.get(r.funcionario_id)!.nome_completo;
    const liq = Math.max(0, n(r.valor) - n(r.abatimento));
    return `${nome}: ${brl(n(r.valor))}${n(r.abatimento) > 0 ? ` − abatimento ${brl(n(r.abatimento))}` : ''} = ${brl(liq)} em ${r.parcelas}x a partir de ${r.mes_inicio.split('-').reverse().join('/')}`;
  });
  await registrarEvento(db, id, 'APURACAO',
    `Apuração: prejuízo ${brl(total)}. ${partes.join('; ')}. ${aDescontar > 0 ? `A descontar em folha: ${brl(aDescontar)} — falta a assinatura dos termos.` : 'Nada a descontar (absorvido pela empresa) — ocorrência resolvida.'} Conclusão: ${d.conclusao.trim()}`, usuario);
}

const valorParcelaDe = (r: any) => {
  const liq = Math.max(0, n(r.valor) - n(r.abatimento));
  return dividirParcelas(liq, n(r.parcelas) || 1)[0];
};

export async function pdfTermoResponsavel(db: Db, respId: number, emitidoPor: string) {
  const { data: r } = await db.from('locacao_avaria_responsaveis').select('*').eq('id', respId).maybeSingle();
  if (!r) throw new Error('Responsável não encontrado.');
  const a = await carregarCaso(db, r.avaria_id);
  if (!a) throw new Error('Ocorrência não encontrada.');
  const { data: f } = r.funcionario_id
    ? await db.from('folha_funcionarios').select('id, nome_completo, cpf, celular, email, empresa_id, ativo').eq('id', r.funcionario_id).maybeSingle()
    : await db.from('folha_funcionarios').select('id, nome_completo, cpf, celular, email, empresa_id, ativo').eq('nome_completo', r.funcionario_nome).maybeSingle();
  const { data: emp } = await db.from('empresas').select('nome, razao_social, nome_curto, cnpj').eq('id', f?.empresa_id || a.empresa_id).maybeSingle();
  const cnpj = String(emp?.cnpj || '').replace(/\D/g, '');
  const pdf = await gerarTermoDescontoAvariaPdf({
    logo: /ALFA/i.test(`${emp?.nome_curto || ''} ${emp?.nome || ''}`) ? 'ALFALIGHT' : 'RENTECH',
    empresa: String(emp?.razao_social || emp?.nome || 'RENTECH').toUpperCase(),
    empresaCnpj: cnpj.length === 14 ? cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : null,
    ocorrencia: a.id, tipo: a.tipo, equipamento: equipamentoDoCaso(a), descricao: a.descricao, dataOcorrencia: a.registrada_em,
    os: osDoCaso(a), funcionario: f?.nome_completo || r.funcionario_nome, cpf: f?.cpf || null,
    valorTotal: n(a.valor_cobranca), valorParte: n(r.valor), percentual: r.percentual != null ? n(r.percentual) : null, abatimento: n(r.abatimento),
    parcelas: n(r.parcelas) || 1, valorParcela: valorParcelaDe(r), mesInicio: r.mes_inicio || mesAtualSP(), apuracao: a.apuracao_conclusao, emitidoPor,
  });
  const slug = String(r.funcionario_nome).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  return { pdf, nomeArquivo: `termo-desconto-ocorrencia-${a.id}-${slug}.pdf`, titulo: `Termo de autorização de desconto — ocorrência #${a.id} — ${r.funcionario_nome}`, resp: r, caso: a, func: f as any };
}

/**
 * Envia o termo para o funcionário assinar (Autentique, CPF travado, link pelo
 * WhatsApp ou e-mail da Ficha do RH). teste = sandbox, sem envio e sem trava
 * de CPF; assinado em teste NÃO lança desconto.
 */
export async function enviarTermo(db: Db, respId: number, teste: boolean, usuario: string): Promise<{ link: string | null; canal: string }> {
  const t = await pdfTermoResponsavel(db, respId, usuario);
  const { resp: r, caso: a, func: f } = t;
  if (a.situacao !== 'DEFINIDA') throw new Error('Salve a apuração (valores e parcelas) antes de enviar o termo.');
  if (TERMO_ATIVO.includes(r.termo_status)) throw new Error(r.termo_status === 'ASSINADO' ? 'O termo já foi assinado.' : 'O termo já está com o funcionário — cancele o envio antes de mandar de novo.');
  if (!(n(r.valor) - n(r.abatimento) > 0)) throw new Error('Nada a descontar deste funcionário.');
  if (!f) throw new Error(`${r.funcionario_nome} não foi encontrado(a) na Ficha do RH.`);
  if (!f.ativo) throw new Error(`${f.nome_completo} está desligado(a) — o desconto teria que entrar na rescisão.`);
  const cpf = String(f.cpf || '').replace(/\D/g, '');
  if (!teste && cpf.length !== 11) throw new Error(`CPF de ${f.nome_completo} ausente ou inválido na Ficha do RH.`);
  const cel = teste ? null : celularE164(f.celular);
  const email = teste ? null : (f.email || null);
  if (!teste && !cel && !email) throw new Error(`Informe celular ou e-mail de ${f.nome_completo} na Ficha do RH para enviar o link de assinatura.`);
  const doc = await autentiqueCriarDocumento({
    nomeDocumento: `${teste ? '[TESTE] ' : ''}${t.titulo}`, signatarioNome: f.nome_completo, signatarioCpf: teste ? undefined : cpf,
    signatarioCelular: cel || undefined, signatarioEmail: cel ? undefined : (email || undefined),
    pdfBuffer: t.pdf, pdfNomeArquivo: t.nomeArquivo, sandbox: teste,
  });
  const { error } = await db.from('locacao_avaria_responsaveis').update({
    termo_status: 'ENVIADO', autentique_doc_id: doc.docId, termo_link: doc.linkAssinatura, termo_sandbox: teste,
    termo_enviado_por: usuario, termo_enviado_em: new Date().toISOString(), assinado_em: null, pdf_assinado_path: null,
    desconto_valor_parcela: valorParcelaDe(r), funcionario_id: f.id,
  }).eq('id', respId);
  if (error) throw new Error(`Documento criado na Autentique (${doc.docId}), mas falhou ao gravar: ${error.message}`);
  const canal = teste ? 'link (teste)' : cel ? 'WhatsApp' : 'e-mail';
  await registrarEvento(db, a.id, 'TERMO_ENVIADO', `Termo de autorização de desconto enviado a ${f.nome_completo} por ${canal}${teste ? ' — TESTE, não lança desconto' : ''}.`, usuario);
  return { link: doc.linkAssinatura, canal };
}

export async function cancelarTermo(db: Db, respId: number, usuario: string) {
  const { data: r } = await db.from('locacao_avaria_responsaveis').select('*').eq('id', respId).maybeSingle();
  if (!r) throw new Error('Responsável não encontrado.');
  if (r.desconto_lancado_em) throw new Error('O desconto já entrou na folha — ajuste/exclua no Holerite do funcionário.');
  if (!['ENVIADO', 'VISUALIZADO', 'ASSINADO'].includes(r.termo_status)) throw new Error('Não há termo ativo para cancelar.');
  if (r.autentique_doc_id && r.termo_status !== 'ASSINADO') {
    try { await autentiqueCancelarDocumento(r.autentique_doc_id); } catch (e: any) { console.error('Cancelar termo na Autentique:', e.message); }
  }
  await db.from('locacao_avaria_responsaveis').update({ termo_status: 'CANCELADO' }).eq('id', respId);
  await registrarEvento(db, r.avaria_id, 'TERMO_CANCELADO', `Termo de ${r.funcionario_nome} cancelado.`, usuario);
}

async function arquivarTermoAssinado(db: Db, r: any, url: string | null | undefined): Promise<string | null> {
  const token = await tokenAutentique();
  if (!url || !token) return null;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) return null;
  const caminho = `ocorrencias/ocorrencia-${r.avaria_id}-termo-${r.id}-assinado.pdf`;
  const { error } = await db.storage.from(BUCKET_TERMOS).upload(caminho, new Uint8Array(await resp.arrayBuffer()), { contentType: 'application/pdf', upsert: true });
  return error ? null : caminho;
}

/** Termo assinado → desconto parcelado em folha_descontos (como as multas). */
export async function lancarDescontoResponsavel(db: Db, respId: number, usuario: string) {
  const { data: r } = await db.from('locacao_avaria_responsaveis').select('*').eq('id', respId).maybeSingle();
  if (!r) throw new Error('Responsável não encontrado.');
  if (r.desconto_lancado_em) return;
  if (r.termo_status !== 'ASSINADO') throw new Error('O desconto só entra na folha depois do termo assinado.');
  if (r.termo_sandbox) throw new Error('Termo assinado em TESTE — não lança desconto.');
  const { data: f } = await db.from('folha_funcionarios').select('id, nome_completo, ativo').eq('id', r.funcionario_id).maybeSingle();
  if (!f) throw new Error(`${r.funcionario_nome} não encontrado(a) na Ficha do RH.`);
  if (!f.ativo) throw new Error(`${f.nome_completo} está desligado(a) — o desconto teria que entrar na rescisão.`);
  const a = await carregarCaso(db, r.avaria_id);
  const parcelas = n(r.parcelas) || 1;
  const liq = Math.max(0, n(r.valor) - n(r.abatimento));
  if (!(liq > 0)) throw new Error('Nada a descontar.');
  const valorParcela = dividirParcelas(liq, parcelas)[0];
  // assinado depois do mês previsto: começa no mês corrente
  const mesInicio = (r.mes_inicio || '') < mesAtualSP() ? mesAtualSP() : r.mes_inicio;
  const descricao = `${a?.tipo === 'EXTRAVIO' ? 'EXTRAVIO' : 'AVARIA'} #${r.avaria_id} ${a ? equipamentoDoCaso(a) : ''}`.toUpperCase().slice(0, 120);
  const { error } = await db.from('folha_descontos').insert({
    funcionario_nome: f.nome_completo, funcionario_id: f.id, descricao, tipo: 'PARCELADO', parcelas,
    mes_inicio: mesInicio, mes_fim: somarMeses(mesInicio, parcelas - 1), valor_parcela: valorParcela,
  });
  if (error) throw new Error(`Falha ao gravar o desconto na folha: ${error.message}`);
  await db.from('locacao_avaria_responsaveis').update({
    desconto_lancado_em: new Date().toISOString(), desconto_lancado_por: usuario, desconto_valor_parcela: valorParcela, mes_inicio: mesInicio,
  }).eq('id', respId);
  await registrarEvento(db, r.avaria_id, 'DESCONTO_LANCADO', `Desconto em folha lançado para ${f.nome_completo}: ${parcelas}x de ${brl(valorParcela)} a partir de ${mesInicio.split('-').reverse().join('/')}.`, usuario);
  await atualizarSituacaoOperacional(db, r.avaria_id, usuario);
}

/** Todos os descontos lançados → FORMALIZADA. */
async function atualizarSituacaoOperacional(db: Db, avariaId: number, usuario: string) {
  const a = await carregarCaso(db, avariaId);
  if (!a || a.responsabilidade !== 'OPERACIONAL' || a.situacao !== 'DEFINIDA') return;
  const resp = await responsaveisDoCaso(db, avariaId);
  const comValor = resp.filter(r => n(r.valor) - n(r.abatimento) > 0);
  if (comValor.length && comValor.every(r => r.desconto_lancado_em)) {
    await db.from('locacao_avarias').update({ situacao: 'FORMALIZADA', atualizado_em: new Date().toISOString() }).eq('id', avariaId);
    await registrarEvento(db, avariaId, 'FORMALIZADA', 'Todos os descontos em folha lançados — acompanhe as parcelas no Holerite.', usuario);
  }
}

/**
 * Webhook da Autentique. false = o docId não é de um termo de ocorrência
 * (o webhook tenta outro fluxo).
 */
export async function processarEventoTermoOcorrencia(db: Db, docId: string): Promise<boolean> {
  const { data: r } = await db.from('locacao_avaria_responsaveis').select('*').eq('autentique_doc_id', docId).maybeSingle();
  if (!r) return false;
  if (r.termo_status === 'CANCELADO') return true;
  if (r.termo_status === 'ASSINADO' && r.pdf_assinado_path) {
    if (!r.desconto_lancado_em && !r.termo_sandbox) await lancarDescontoResponsavel(db, r.id, 'AUTENTIQUE').catch(e => console.error('Desconto da ocorrência:', e.message));
    return true;
  }
  const doc = await autentiqueConsultarDocumento(docId);
  const sig = ((doc?.signatures || []) as any[]).find(x => x?.action?.name === 'SIGN');
  const assinadoEm = sig?.signed?.created_at || null;
  const status = sig?.rejected?.created_at ? 'REJEITADO' : assinadoEm ? 'ASSINADO' : sig?.viewed?.created_at ? 'VISUALIZADO' : 'ENVIADO';
  const upd: Record<string, unknown> = { termo_status: status };
  if (status === 'ASSINADO') {
    upd.assinado_em = assinadoEm;
    const caminho = await arquivarTermoAssinado(db, r, doc?.files?.signed || doc?.files?.pades).catch(() => null);
    if (caminho) upd.pdf_assinado_path = caminho;
  }
  await db.from('locacao_avaria_responsaveis').update(upd).eq('id', r.id);
  if (status !== r.termo_status && (status === 'ASSINADO' || status === 'REJEITADO')) {
    await registrarEvento(db, r.avaria_id, status === 'ASSINADO' ? 'TERMO_ASSINADO' : 'TERMO_RECUSADO',
      `${r.funcionario_nome} ${status === 'ASSINADO' ? 'assinou' : 'RECUSOU'} o termo de autorização de desconto${r.termo_sandbox ? ' (TESTE)' : ''}.${status === 'REJEITADO' ? ' Nenhum desconto foi lançado — o RH deve tratar o caso.' : ''}`, 'AUTENTIQUE');
  }
  if (status === 'ASSINADO' && !r.termo_sandbox) {
    try { await lancarDescontoResponsavel(db, r.id, 'AUTENTIQUE'); } catch (e: any) {
      await registrarEvento(db, r.avaria_id, 'DESCONTO_FALHOU', `Termo assinado, mas o desconto de ${r.funcionario_nome} não entrou na folha: ${e.message} Use "Lançar desconto" na ocorrência.`, 'AUTENTIQUE');
    }
  }
  return true;
}

// ============================================================================
// SINCRONIZAÇÃO (ao abrir o painel): pago / parcelas encerradas → RESOLVIDA
// ============================================================================
export async function sincronizarResolvidas(db: Db, casos: { id: number; responsabilidade: string; situacao: string }[]) {
  const formalizadas = casos.filter(c => c.situacao === 'FORMALIZADA');
  if (!formalizadas.length) return 0;
  let mudou = 0;
  const cli = formalizadas.filter(c => c.responsabilidade === 'CLIENTE').map(c => c.id);
  for (let i = 0; i < cli.length; i += 200) {
    const lote = cli.slice(i, i + 200);
    const { data } = await db.from('financeiro_titulos_receber').select('avaria_id, status').in('avaria_id', lote).neq('status', 'CANCELADO');
    const por = new Map<number, string[]>();
    for (const t of (data || []) as any[]) por.set(t.avaria_id, [...(por.get(t.avaria_id) || []), t.status]);
    for (const id of lote) {
      const st = por.get(id);
      if (st?.length && st.every(s => s === 'PAGO')) {
        await db.from('locacao_avarias').update({ situacao: 'RESOLVIDA', status_cobranca: 'PAGO', encerrada_em: new Date().toISOString() }).eq('id', id).eq('situacao', 'FORMALIZADA');
        await registrarEvento(db, id, 'PAGA', 'Todos os títulos da cobrança foram pagos — ocorrência resolvida.', 'SISTEMA');
        mudou++;
      }
    }
  }
  const ope = formalizadas.filter(c => c.responsabilidade === 'OPERACIONAL').map(c => c.id);
  if (ope.length) {
    const mes = mesAtualSP();
    const { data } = await db.from('locacao_avaria_responsaveis').select('avaria_id, valor, abatimento, parcelas, mes_inicio, desconto_lancado_em').in('avaria_id', ope);
    const por = new Map<number, any[]>();
    for (const r of (data || []) as any[]) por.set(r.avaria_id, [...(por.get(r.avaria_id) || []), r]);
    for (const id of ope) {
      const rs = (por.get(id) || []).filter(r => n(r.valor) - n(r.abatimento) > 0);
      if (rs.length && rs.every(r => r.desconto_lancado_em && r.mes_inicio && somarMeses(r.mes_inicio, (n(r.parcelas) || 1) - 1) < mes)) {
        await db.from('locacao_avarias').update({ situacao: 'RESOLVIDA', encerrada_em: new Date().toISOString() }).eq('id', id).eq('situacao', 'FORMALIZADA');
        await registrarEvento(db, id, 'DESCONTADA', 'Última parcela do desconto em folha já passou — ocorrência resolvida.', 'SISTEMA');
        mudou++;
      }
    }
  }
  return mudou;
}

/**
 * Financeiro cancelou um título da ocorrência em Títulos a Receber (para
 * reemitir, corrigir parcela…). Sem títulos ativos, o caso volta para
 * "condições definidas" — deixar de cobrar continua exigindo o pedido com
 * aprovação da gestão.
 */
export async function aoCancelarTituloDaOcorrencia(db: Db, avariaId: number, tituloId: number, motivo: string, usuario: string) {
  const a = await carregarCaso(db, avariaId);
  if (!a) return;
  const restantes = await titulosAtivos(db, avariaId);
  if (!restantes.length && a.situacao === 'FORMALIZADA') {
    await db.from('locacao_avarias').update({ situacao: 'DEFINIDA', status_cobranca: 'COBRAR', atualizado_em: new Date().toISOString() }).eq('id', avariaId);
  }
  await registrarEvento(db, avariaId, 'TITULO_CANCELADO',
    `Financeiro cancelou o título #${tituloId}: ${motivo}.${!restantes.length && a.situacao === 'FORMALIZADA' ? ' Sem títulos ativos — a ocorrência voltou para "a formalizar".' : ''}`, usuario);
}

/**
 * Baixa ou estorno de um título da ocorrência: todos os títulos ativos pagos →
 * PAGO/RESOLVIDA; estorno de uma resolvida → volta a FORMALIZADA/COBRADO.
 */
export async function aoMudarPagamentoDaOcorrencia(db: Db, avariaId: number, usuario: string) {
  const a = await carregarCaso(db, avariaId);
  if (!a) return;
  const ativos = await titulosAtivos(db, avariaId);
  const todosPagos = ativos.length > 0 && ativos.every(t => t.status === 'PAGO');
  const agora = new Date().toISOString();
  if (todosPagos && a.situacao !== 'RESOLVIDA') {
    await db.from('locacao_avarias').update({ status_cobranca: 'PAGO', situacao: 'RESOLVIDA', encerrada_em: agora, atualizado_em: agora }).eq('id', avariaId);
    await registrarEvento(db, avariaId, 'PAGA', 'Todos os títulos da cobrança foram pagos — ocorrência resolvida.', usuario);
  } else if (!todosPagos && a.situacao === 'RESOLVIDA' && a.responsabilidade === 'CLIENTE' && ativos.length) {
    await db.from('locacao_avarias').update({ status_cobranca: 'COBRADO', situacao: 'FORMALIZADA', encerrada_em: null, atualizado_em: agora }).eq('id', avariaId);
    await registrarEvento(db, avariaId, 'PAGAMENTO_ESTORNADO', 'Baixa de título estornada — a cobrança voltou a ficar em aberto.', usuario);
  }
}
