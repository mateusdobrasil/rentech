// app/lib/itauCobranca.ts
// Webhook de Cobrança do Itaú — o banco avisa quando um boleto / BoleCode é
// pago, e o sistema baixa o título a receber (financeiro_titulos_receber).
// Fonte: kit "Webhook de Cobrança" da Implantação Cash do Itaú (recebido em
// 2026-11-28 e de novo em 2026-12-01) — API Boletos v3, recurso
// notificacoes_boletos.
//
// Como funciona:
//   1) Cadastro (uma vez por empresa, Integrações → Itaú → Webhook de
//      cobrança): POST /boletos/v3/notificacoes_boletos com o id_beneficiario
//      (agência 4 + "00" + conta 5 + DAC), a URL do aviso, a URL de token e um
//      client_id/secret GERADOS AQUI (guardados no cofre da empresa).
//   2) Quando há pagamento, o Itaú pede um token em
//      /api/webhooks/itau-cobranca/token (OAuth2 client_credentials, client_id
//      e secret em Basic) e chama /api/webhooks/itau-cobranca com
//      { boletos: [...] } (numeroNossoNumero, idBoleto, valorPagoTotalCobranca,
//      dataCredito, txid, endToEndId...).
//   3) Cada boleto do aviso é ligado ao título pelo id do boleto, pelo txid
//      (PIX do BoleCode) ou pelo nosso número, e baixado — uma vez só, mesmo
//      que BAIXA_OPERACIONAL e BAIXA_EFETIVA cheguem as duas. Todo aviso fica
//      em financeiro_itau_notificacoes.
//
// Token do webhook: sem estado (serverless) — base64url(JSON) + HMAC-SHA256
// com o client_secret da empresa; vale 10 minutos. A empresa vai no próprio
// client_id ("rt<empresa>-<uuid>"), porque o Itaú só manda o client_id.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from './supabase';
import { segredo, gravarNoCofre } from './cofre/segredos';
import { chamarApiItauUrl, type AmbienteItau } from './itauSispag';
import { registrarBaixaTituloReceber } from './financeiro/baixaTituloReceber';
import { registrarLogAuditoria } from '../actions';
import { formatarMoeda } from './formatadores';

export const URL_NOTIFICACOES_BOLETOS = 'https://boletos.cloud.itau.com.br/boletos/v3/notificacoes_boletos';
export const CAMPO_WEBHOOK_CLIENT_ID = 'ITAU_WEBHOOK_COBRANCA_CLIENT_ID';
export const CAMPO_WEBHOOK_CLIENT_SECRET = 'ITAU_WEBHOOK_COBRANCA_CLIENT_SECRET';
export const TIPOS_NOTIFICACAO = ['BAIXA_EFETIVA', 'BAIXA_OPERACIONAL'] as const;
const VALIDADE_TOKEN_S = 600;
const USUARIO_WEBHOOK = 'ITAÚ (AVISO DE PAGAMENTO)';

type Db = ReturnType<typeof supabaseAdmin>;
const soDigitos = (s: unknown) => String(s ?? '').replace(/\D/g, '');

// ---------------------------------------------------------------------------
// Endereços do sistema que o Itaú chama
// ---------------------------------------------------------------------------
export function urlsWebhook(): { aviso: string; token: string } | { erro: string } {
  const base = String(process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(base) || /localhost|127\.0\.0\.1/.test(base)) {
    return { erro: 'NEXT_PUBLIC_SITE_URL precisa ser o endereço HTTPS público do sistema (ex.: https://rentech.tech) — o Itaú não alcança localhost.' };
  }
  return { aviso: `${base}/api/webhooks/itau-cobranca`, token: `${base}/api/webhooks/itau-cobranca/token` };
}

// ---------------------------------------------------------------------------
// Conta de cobrança da empresa (mesma agência/conta configurada no Itaú)
// ---------------------------------------------------------------------------
// id_beneficiario = agência (4) + "00" + conta (5) + DAC (1). Ex.: agência
// 7480, conta 09312-4 → 748000093124. A conta vem de
// parametros_integracoes.config.conta_debito ("0009312-4": o DAC é o último
// dígito, a conta são os 5 anteriores).
export function idBeneficiarioItau(agencia: unknown, contaComDac: unknown): string | null {
  const ag = soDigitos(agencia);
  const conta = soDigitos(contaComDac);
  if (!ag || ag.length > 4 || conta.length < 2) return null;
  const dac = conta.slice(-1);
  const numero = conta.slice(0, -1).replace(/^0+/, '');
  if (!numero || numero.length > 5) return null;
  return ag.padStart(4, '0') + '00' + numero.padStart(5, '0') + dac;
}

export async function contaCobrancaEmpresa(db: Db, empresaId: number):
  Promise<{ ambiente: AmbienteItau; idBeneficiario: string } | { erro: string }> {
  const { data } = await db.from('parametros_integracoes').select('ambiente, config').eq('parceiro', 'ITAU').eq('empresa_id', empresaId).maybeSingle();
  if (!data) return { erro: 'Esta empresa não tem a integração do Itaú configurada (Integrações → Itaú).' };
  const cfg = (data.config || {}) as Record<string, unknown>;
  const idBeneficiario = idBeneficiarioItau(cfg.agencia_debito, cfg.conta_debito);
  if (!idBeneficiario) return { erro: 'Agência/conta do Itaú incompletas em Integrações → ⚙ Configurar Itaú.' };
  return { ambiente: data.ambiente === 'SANDBOX' ? 'SANDBOX' : 'PRODUCAO', idBeneficiario };
}

// ---------------------------------------------------------------------------
// Credenciais do webhook (geradas aqui, guardadas no cofre da empresa)
// ---------------------------------------------------------------------------
const empresaDoClientId = (clientId: string): number | null => {
  const m = /^rt(\d+)-[0-9a-f-]{36}$/.exec(clientId);
  return m ? Number(m[1]) : null;
};

async function credenciaisWebhook(empresaId: number): Promise<{ clientId: string; clientSecret: string } | null> {
  const clientId = await segredo(CAMPO_WEBHOOK_CLIENT_ID, empresaId);
  const clientSecret = await segredo(CAMPO_WEBHOOK_CLIENT_SECRET, empresaId);
  // só vale a credencial desta empresa (o client_id carrega o número dela)
  if (!clientId || !clientSecret || empresaDoClientId(clientId) !== empresaId) return null;
  return { clientId, clientSecret };
}

/** Só diz se já existem (nunca devolve os valores). */
export async function webhookTemCredenciais(empresaId: number): Promise<boolean> {
  return !!(await credenciaisWebhook(empresaId));
}

async function garantirCredenciaisWebhook(db: Db, empresaId: number, usuario: string) {
  const existentes = await credenciaisWebhook(empresaId);
  if (existentes) return existentes;
  const nova = { clientId: `rt${empresaId}-${randomUUID()}`, clientSecret: randomBytes(32).toString('base64url') };
  await gravarNoCofre(db, { empresaId, nome: CAMPO_WEBHOOK_CLIENT_ID, valor: nova.clientId, dica: 'gerado pelo sistema', usuario });
  await gravarNoCofre(db, { empresaId, nome: CAMPO_WEBHOOK_CLIENT_SECRET, valor: nova.clientSecret, dica: 'gerado pelo sistema', usuario });
  return nova;
}

const igual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const assinar = (secret: string, corpo: string) => createHmac('sha256', secret).update(corpo).digest('base64url');

/** Endpoint de token: confere client_id/secret e devolve um token de 10 min. */
export async function emitirTokenWebhook(clientId: string, clientSecret: string): Promise<{ token: string; expiraEm: number } | null> {
  const empresaId = empresaDoClientId(clientId);
  if (empresaId == null) return null;
  const cred = await credenciaisWebhook(empresaId);
  if (!cred || !igual(cred.clientId, clientId) || !igual(cred.clientSecret, clientSecret)) return null;
  const corpo = Buffer.from(JSON.stringify({ e: empresaId, x: Math.floor(Date.now() / 1000) + VALIDADE_TOKEN_S, n: randomBytes(8).toString('hex') })).toString('base64url');
  return { token: `${corpo}.${assinar(cred.clientSecret, corpo)}`, expiraEm: VALIDADE_TOKEN_S };
}

/** Endpoint de aviso: devolve a empresa do token, ou null se inválido/vencido. */
export async function validarTokenWebhook(token: string): Promise<number | null> {
  const [corpo, assinatura] = String(token || '').split('.');
  if (!corpo || !assinatura) return null;
  let dados: { e?: number; x?: number };
  try { dados = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8')); } catch { return null; }
  if (typeof dados.e !== 'number' || typeof dados.x !== 'number' || dados.x < Date.now() / 1000) return null;
  const cred = await credenciaisWebhook(dados.e);
  if (!cred || !igual(assinar(cred.clientSecret, corpo), assinatura)) return null;
  return dados.e;
}

// ---------------------------------------------------------------------------
// Cadastro / consulta / remoção do webhook no Itaú
// ---------------------------------------------------------------------------
export async function cadastrarWebhookCobranca(empresaId: number, usuario: string) {
  const db = supabaseAdmin();
  const conta = await contaCobrancaEmpresa(db, empresaId);
  if ('erro' in conta) return { ok: false as const, erro: conta.erro };
  const urls = urlsWebhook();
  if ('erro' in urls) return { ok: false as const, erro: urls.erro };
  const cred = await garantirCredenciaisWebhook(db, empresaId, usuario);
  // Formato CONFIRMADO em produção (2026-12-01, HTTP 201): "data" é OBJETO e
  // id_beneficiario é TEXTO. O exemplo do kit do Itaú (data como lista e id
  // numérico) devolve 400 "Não foi possível efetuar o parse do body".
  const corpo = {
    data: {
      id_beneficiario: conta.idBeneficiario,
      webhook_url: urls.aviso,
      webhook_client_id: cred.clientId,
      webhook_client_secret: cred.clientSecret,
      webhook_oauth_url: urls.token,
      valor_minimo: 0.01,
      tipos_notificacoes: [...TIPOS_NOTIFICACAO],
    },
  };
  const r = await chamarApiItauUrl(conta.ambiente, URL_NOTIFICACOES_BOLETOS, { method: 'POST', body: JSON.stringify(corpo) });
  registrarLogAuditoria({
    usuario_nome: usuario, acao: `CADASTROU WEBHOOK DE COBRANÇA NO ITAÚ (BENEFICIÁRIO ${conta.idBeneficiario}) — HTTP ${r.status}`, setor: 'FINANCEIRO',
  });
  return { ok: r.ok, status: r.status, resposta: r.data, idBeneficiario: conta.idBeneficiario, urls };
}

export async function consultarWebhooksCobranca(empresaId: number) {
  const db = supabaseAdmin();
  const conta = await contaCobrancaEmpresa(db, empresaId);
  if ('erro' in conta) return { ok: false as const, erro: conta.erro };
  const r = await chamarApiItauUrl(conta.ambiente, URL_NOTIFICACOES_BOLETOS, { query: { id_beneficiario: conta.idBeneficiario } });
  // 404 = nenhum webhook cadastrado para o beneficiário (testado em 2026-11-29)
  const lista = r.status === 404 ? [] : (Array.isArray(r.data?.data) ? r.data.data : []);
  return { ok: r.ok || r.status === 404, status: r.status, cadastros: lista as Record<string, unknown>[], resposta: r.data, idBeneficiario: conta.idBeneficiario };
}

export async function removerWebhookCobranca(empresaId: number, idNotificacao: string, usuario: string) {
  const db = supabaseAdmin();
  const conta = await contaCobrancaEmpresa(db, empresaId);
  if ('erro' in conta) return { ok: false as const, erro: conta.erro };
  // o Itaú devolve ids como "74800009312401" (não UUID como no kit)
  if (!/^[0-9A-Za-z-]{1,64}$/.test(idNotificacao)) return { ok: false as const, erro: 'Identificador do cadastro inválido.' };
  const r = await chamarApiItauUrl(conta.ambiente, `${URL_NOTIFICACOES_BOLETOS}/${idNotificacao}`, { method: 'DELETE' });
  registrarLogAuditoria({ usuario_nome: usuario, acao: `REMOVEU WEBHOOK DE COBRANÇA DO ITAÚ (${idNotificacao}) — HTTP ${r.status}`, setor: 'FINANCEIRO' });
  return { ok: r.ok, status: r.status, resposta: r.data };
}

// ---------------------------------------------------------------------------
// Processamento do aviso de pagamento
// ---------------------------------------------------------------------------
type ResultadoAviso = 'BAIXADO' | 'JA_BAIXADO' | 'NAO_ENCONTRADO' | 'IGNORADO' | 'ERRO';

const dataIso = (v: unknown): string | null => {
  const s = String(v ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};
const valor = (v: unknown): number => {
  const x = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0;
};
const texto = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return s && s !== 'null' ? s : null;
};

// Variações do nosso número para casar com o que foi gravado na emissão
// (o aviso manda com zeros à esquerda: "00007965").
function variacoesNossoNumero(nn: string): string[] {
  const d = soDigitos(nn);
  if (!d) return [];
  const semZeros = d.replace(/^0+/, '') || '0';
  return [...new Set([d, semZeros, semZeros.padStart(8, '0'), nn.trim()])];
}

async function acharTitulo(db: Db, empresaId: number, b: { idBoleto: string | null; txid: string | null; nossoNumero: string | null }) {
  const colunas = 'id, empresa_id, parceiro_id, descricao, valor, status, observacoes, avaria_id, boleto_nosso_numero';
  const base = () => db.from('financeiro_titulos_receber').select(colunas).eq('empresa_id', empresaId);
  if (b.idBoleto) {
    const { data } = await base().eq('boleto_id_boleto', b.idBoleto).limit(2);
    if (data && data.length === 1) return data[0];
  }
  if (b.txid) {
    const { data } = await base().eq('boleto_txid', b.txid).limit(2);
    if (data && data.length === 1) return data[0];
  }
  if (b.nossoNumero) {
    const { data } = await base().in('boleto_nosso_numero', variacoesNossoNumero(b.nossoNumero)).limit(2);
    if (data && data.length === 1) return data[0];
    if (data && data.length > 1) return 'AMBIGUO' as const;
  }
  return null;
}

// Baixa do título por pagamento confirmado pelo Itaú — usada pelo aviso (webhook)
// e pela conferência ativa (financeiro/bolecodeConferencia.ts). Uma vez só: a
// reserva ABERTO → PAGO em registrarBaixaTituloReceber barra a segunda.
export type PagamentoItau = { valorPago: number; dataPagamento: string; pix: boolean; nossoNumero: string | null };
export async function baixarTituloPagoNoItau(
  db: Db, t: { id: number; empresa_id: number; parceiro_id: number | null; descricao: string; valor: number; observacoes: string | null; avaria_id?: number | null },
  pg: PagamentoItau, usuario: string, origem: string,
): Promise<{ resultado: 'BAIXADO' | 'JA_BAIXADO' | 'ERRO'; mensagem: string }> {
  const valorTitulo = Number(t.valor) || 0;
  const r = await registrarBaixaTituloReceber(db, t as any, {
    data_pagamento: pg.dataPagamento,
    valor_pago: pg.valorPago,
    forma_pagamento: pg.pix ? 'PIX' : 'BOLETO',
    juros_multa: Math.max(0, pg.valorPago - valorTitulo),
    desconto: Math.max(0, valorTitulo - pg.valorPago),
    observacoes: [t.observacoes, `Baixa automática ${origem} (${pg.pix ? 'PIX do BoleCode' : 'boleto'}, nosso número ${pg.nossoNumero ?? '—'}).`].filter(Boolean).join('\n'),
    bancoPreferido: '341',
  }, usuario);
  if (r.ok) {
    await db.from('financeiro_titulos_receber').update({ boleto_status: 'BAIXADO', atualizado_em: new Date().toISOString() }).eq('id', t.id);
    registrarLogAuditoria({
      usuario_nome: usuario, acao: `BAIXOU TÍTULO A RECEBER (${origem.toUpperCase()})`, setor: 'FINANCEIRO',
      equipamento_nome: `#${t.id} ${t.descricao}: ${formatarMoeda(pg.valorPago)} em ${pg.dataPagamento} — nosso número ${pg.nossoNumero ?? '—'}`,
    });
    return { resultado: 'BAIXADO', mensagem: '' };
  }
  if (r.jaBaixado) return { resultado: 'JA_BAIXADO', mensagem: 'Título já estava pago.' };
  return { resultado: 'ERRO', mensagem: r.erro };
}

export async function processarAvisoCobranca(empresaId: number, corpo: unknown): Promise<{ recebidos: number; baixados: number }> {
  const db = supabaseAdmin();
  const c = corpo as Record<string, unknown> | unknown[];
  const lista: Record<string, unknown>[] = Array.isArray(c) ? c as Record<string, unknown>[]
    : Array.isArray((c as Record<string, unknown>)?.boletos) ? (c as { boletos: Record<string, unknown>[] }).boletos
    : Array.isArray((c as Record<string, unknown>)?.data) ? (c as { data: Record<string, unknown>[] }).data
    : c ? [c as Record<string, unknown>] : [];

  const conta = await contaCobrancaEmpresa(db, empresaId);
  const beneficiarioEsperado = 'erro' in conta ? null : conta.idBeneficiario;
  const hoje = new Date().toISOString().slice(0, 10);
  let baixados = 0;

  for (const b of lista) {
    const aviso = {
      idBeneficiario: texto(b.idBeneficiario ?? b.id_beneficiario),
      nossoNumero: texto(b.numeroNossoNumero ?? b.nosso_numero),
      idBoleto: texto(b.idBoleto ?? b.id_boleto),
      txid: texto(b.txid),
      endToEndId: texto(b.endToEndId ?? b.end_to_end_id),
      valorPago: valor(b.valorPagoTotalCobranca ?? b.valorTitulo),
      dataPagamento: dataIso(b.dataCredito) || dataIso(b.dataInclusaoPagamento) || dataIso(b.dataNotificacao) || hoje,
    };
    let resultado: ResultadoAviso = 'ERRO';
    let mensagem = '';
    let tituloId: number | null = null;
    try {
      if (beneficiarioEsperado && aviso.idBeneficiario && soDigitos(aviso.idBeneficiario) !== beneficiarioEsperado) {
        resultado = 'IGNORADO';
        mensagem = `Beneficiário ${aviso.idBeneficiario} diferente do da empresa (${beneficiarioEsperado}).`;
      } else {
        const t = await acharTitulo(db, empresaId, aviso);
        if (t === 'AMBIGUO') {
          resultado = 'NAO_ENCONTRADO';
          mensagem = `Mais de um título com o nosso número ${aviso.nossoNumero} — baixe manualmente.`;
        } else if (!t) {
          resultado = 'NAO_ENCONTRADO';
          mensagem = 'Nenhum título com este boleto (nosso número / id do boleto / txid).';
        } else {
          tituloId = t.id as number;
          if (t.status === 'PAGO') { resultado = 'JA_BAIXADO'; mensagem = 'Título já estava pago.'; }
          else if (t.status === 'CANCELADO') { resultado = 'IGNORADO'; mensagem = 'Título CANCELADO, mas o banco avisou pagamento — conferir.'; }
          else if (!(aviso.valorPago > 0)) { resultado = 'ERRO'; mensagem = 'Aviso sem valor pago.'; }
          else {
            const b2 = await baixarTituloPagoNoItau(db, t as any, {
              valorPago: aviso.valorPago, dataPagamento: aviso.dataPagamento, pix: !!(aviso.txid || aviso.endToEndId), nossoNumero: aviso.nossoNumero,
            }, USUARIO_WEBHOOK, 'pelo aviso do Itaú');
            resultado = b2.resultado;
            mensagem = b2.resultado === 'JA_BAIXADO' ? 'Título já estava pago (outro aviso chegou primeiro).' : b2.mensagem;
            if (b2.resultado === 'BAIXADO') baixados++;
          }
        }
      }
    } catch (e) {
      resultado = 'ERRO';
      mensagem = e instanceof Error ? e.message : String(e);
    }

    await db.from('financeiro_itau_notificacoes').insert({
      empresa_id: empresaId, origem: 'BOLETO', id_beneficiario: aviso.idBeneficiario, nosso_numero: aviso.nossoNumero, id_boleto: aviso.idBoleto,
      txid: aviso.txid, end_to_end_id: aviso.endToEndId, valor_pago: aviso.valorPago || null, data_pagamento: aviso.dataPagamento,
      titulo_id: tituloId, resultado, mensagem: mensagem || null, payload: b,
    });
  }
  return { recebidos: lista.length, baixados };
}
