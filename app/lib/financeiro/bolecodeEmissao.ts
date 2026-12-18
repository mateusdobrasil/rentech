// app/lib/financeiro/bolecodeEmissao.ts
// Emissão do BoleCode (boleto + PIX, Itaú carteira 109) a partir de um título
// a receber — 2026-12-15. SÓ SERVIDOR.
//
//   - Corpo do POST: ../bolecodePayload.ts (formato do manual de emissão).
//   - Pagador: cadastro do cliente (parceiros, endereço 1).
//   - Beneficiário: conta do Itaú da empresa (Integrações → Itaú), o mesmo
//     id_beneficiario do webhook de cobrança (../itauCobranca.ts).
//   - "simulacao": o Itaú valida tudo e NÃO registra; não consome nosso número
//     nem grava nada no título.
//   - "efetivacao": registra o boleto de verdade. Nosso número vem de
//     proximo_nosso_numero (crescente, nunca repete). Trava contra emissão em
//     dobro: o nosso número é reservado no título (update condicional) ANTES
//     de chamar o Itaú. Se o Itaú recusar (4xx) o número é descartado (pular
//     número é permitido; repetir não). Se a resposta se perder (rede/5xx), o
//     número fica no título com boleto ERRO e a próxima tentativa CONSULTA o
//     Itaú por ele antes de mandar de novo.
// Na emissão gravamos nosso número, id do boleto e txid — é por eles que o
// aviso de pagamento (webhook) acha o título.
import { supabaseAdmin } from '../supabase';
import { chamarApiItauUrl } from '../itauSispag';
import { contaCobrancaEmpresa } from '../itauCobranca';
import { montarCorpoBolecode, lerRespostaBolecode, conferirPagador, type PagadorBolecode } from '../bolecodePayload';
import { hojeISO, dataValida } from '../locacao/datas';

type Db = ReturnType<typeof supabaseAdmin>;
export type EtapaBolecode = 'simulacao' | 'efetivacao';

export const URL_BOLECODE = 'https://secure.api.itau/pix_recebimentos_conciliacoes/v2/boletos_pix';
export const URL_CONSULTA_BOLETOS = 'https://secure.api.cloud.itau.com.br/boletoscash/v2/boletos';
// Baixa (cancelamento) do boleto: API de Cobrança (cash_management v2). idBoleto =
// agência 4 + conta 7 + DAC 1 + carteira 3 + nosso número 8 = id_beneficiario + '109' + NN.
// Fonte: cópia pública da doc. do Itaú (PATCH, corpo vazio); em 15/12/2026 dava 403 (escopo).
export const urlBaixaBoleto = (idBoleto: string) => `https://api.itau.com.br/cash_management/v2/boletos/${idBoleto}/baixa`;
const NOSSO_NUMERO_INICIAL = 50000001; // mesmo início de proximo_nosso_numero (SQL)

const soDigitos = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const limpo = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Pagador do boleto a partir do cadastro do cliente. */
export function pagadorDoParceiro(p: any): PagadorBolecode {
  const pj = String(p?.natureza || '').toUpperCase() === 'J' || soDigitos(p?.cnpj).length === 14;
  const documento = pj ? soDigitos(p?.cnpj_digitos || p?.cnpj) : soDigitos(p?.cpf_digitos || p?.cpf);
  const rua = [limpo(p?.endereco1), limpo(p?.numero1)].filter(Boolean).join(', ');
  return {
    nome: limpo(p?.nome_completo || p?.nome_exibicao),
    nomeFantasia: limpo(p?.nome_exibicao) || null,
    documento,
    logradouro: [rua, limpo(p?.complemento1)].filter(Boolean).join(' '),
    bairro: limpo(p?.bairro1),
    cidade: limpo(p?.cidade1),
    uf: limpo(p?.estado1).toUpperCase(),
    cep: soDigitos(p?.cep1),
  };
}

/** Mensagem legível de uma recusa do Itaú. */
export function mensagemErroItau(status: number, data: any, oQue = 'a emissão do BoleCode'): string {
  if (status === 403) return 'O Itaú ainda não liberou ' + oQue + ' para a credencial da empresa (HTTP 403). Aguardando a Implantação do Itaú vincular o escopo.';
  if (status === 401) return 'O Itaú recusou a autenticação (HTTP 401) — confira a credencial do Itaú no cofre da empresa.';
  const partes: string[] = [];
  const msg = data?.mensagem || data?.message || data?.detail || data?.title;
  if (msg) partes.push(String(msg));
  const campos = data?.campos || data?.fields || data?.violacoes || data?.errors;
  if (Array.isArray(campos)) {
    for (const c of campos.slice(0, 8)) {
      if (typeof c === 'string') partes.push(c);
      else partes.push([c?.campo || c?.nome_campo || c?.field || c?.propriedade, c?.mensagem || c?.message || c?.razao, c?.valor ? `(valor: ${c.valor})` : ''].filter(Boolean).join(': '));
    }
  } else if (typeof campos === 'string') partes.push(`campos: ${campos}`);
  return `Itaú HTTP ${status}${partes.length ? ` — ${partes.join(' · ')}` : ''}`;
}

/** Próximo nosso número SEM consumir (para simulação e para a prévia na tela). */
export async function espiarProximoNossoNumero(db: Db, empresaId: number): Promise<number> {
  const { data } = await db.from('financeiro_bolecode_numeracao').select('ultimo_nosso_numero').eq('empresa_id', empresaId).maybeSingle();
  return data ? Number(data.ultimo_nosso_numero) + 1 : NOSSO_NUMERO_INICIAL;
}

/** Tudo que a emissão precisa saber do título (também é a prévia do modal). */
export async function prepararBolecode(db: Db, tituloId: number) {
  const { data: t } = await db.from('financeiro_titulos_receber').select('*').eq('id', tituloId).maybeSingle();
  if (!t) return { erro: 'Título não encontrado.' } as const;
  const [{ data: parceiro }, { data: empresa }, conta] = await Promise.all([
    db.from('parceiros').select('id, nome_completo, nome_exibicao, natureza, cpf, cnpj, cpf_digitos, cnpj_digitos, endereco1, numero1, complemento1, bairro1, cidade1, estado1, cep1, email1').eq('id', t.parceiro_id).maybeSingle(),
    db.from('empresas').select('id, nome, nome_curto, razao_social, cnpj, pix_chave, logradouro, numero, complemento, bairro, cidade, uf, cep').eq('id', t.empresa_id).maybeSingle(),
    contaCobrancaEmpresa(db, t.empresa_id),
  ]);
  const pagador = pagadorDoParceiro(parceiro);
  const faltas = parceiro ? conferirPagador(pagador) : ['cliente não encontrado'];
  // Chave PIX do QR: a chave da empresa (Parâmetros → Empresas); sem ela, o CNPJ.
  const chavePix = limpo(empresa?.pix_chave) || soDigitos(empresa?.cnpj);
  return { t, parceiro, empresa, pagador, faltas, chavePix, conta } as const;
}

// PIX de HOMOLOGAÇÃO do Itaú (spi-h.itau.com.br). A SIMULAÇÃO sempre devolve o mesmo
// QR de exemplo desse ambiente (mesmo location, sem valor, recebedor de outra pessoa —
// visto em 18/12/2026). Na emissão real isso nunca pode ir para o cliente.
export const ehPixDeTeste = (emv: unknown) => /spi-h\.itau\.com\.br/i.test(String(emv ?? ''));
export const AVISO_PIX_DE_TESTE = 'O Itaú devolveu o PIX do ambiente de TESTE (spi-h). O boleto foi registrado e vale pela linha digitável, mas o QR do PIX foi descartado — avise o suporte/Itaú.';

type ResultadoBolecode =
  | { ok: true; etapa: EtapaBolecode; nossoNumero: string; dados: ReturnType<typeof lerRespostaBolecode>; recuperado?: boolean; avisoPix?: string }
  | { ok: false; erro: string };

function corpoDoTitulo(prep: Extract<Awaited<ReturnType<typeof prepararBolecode>>, { t: any }>, etapa: EtapaBolecode, nossoNumero: number, vencimento: string, idBeneficiario: string) {
  const t = prep.t;
  return montarCorpoBolecode({
    etapa,
    idBeneficiario,
    chavePix: prep.chavePix,
    nossoNumero,
    valor: Number(t.valor),
    vencimento,
    dataEmissao: hojeISO(),
    seuNumero: String(t.id),
    mensagem: t.descricao,
    pagador: prep.pagador,
  });
}

function conferirAntes(prep: Awaited<ReturnType<typeof prepararBolecode>>, vencimento: string): string | null {
  if ('erro' in prep) return prep.erro || 'Erro.';
  if (prep.t.status !== 'ABERTO') return 'Só título em aberto recebe boleto.';
  if ('erro' in prep.conta) return prep.conta.erro;
  if (prep.faltas.length) return `Cadastro do cliente incompleto para boleto: falta ${prep.faltas.join(', ')} (Comercial → Parceiros).`;
  if (!prep.chavePix) return 'A empresa não tem chave PIX nem CNPJ cadastrados (Parâmetros → Empresas).';
  if (!dataValida(vencimento)) return 'Vencimento inválido.';
  if (vencimento < hojeISO()) return 'O vencimento do boleto não pode ser no passado — escolha uma data de hoje em diante.';
  if (!(Number(prep.t.valor) > 0)) return 'Título sem valor.';
  return null;
}

/** Valida no Itaú sem registrar nada. Não grava no título. */
export async function simularBolecode(db: Db, tituloId: number, vencimento: string): Promise<ResultadoBolecode> {
  const prep = await prepararBolecode(db, tituloId);
  const problema = conferirAntes(prep, vencimento);
  if (problema || 'erro' in prep || 'erro' in prep.conta) return { ok: false, erro: problema || 'Erro.' };
  const nn = await espiarProximoNossoNumero(db, prep.t.empresa_id);
  try {
    const r = await chamarApiItauUrl(prep.conta.ambiente, URL_BOLECODE, { method: 'POST', body: JSON.stringify(corpoDoTitulo(prep, 'simulacao', nn, vencimento, prep.conta.idBeneficiario)) });
    if (!r.ok) return { ok: false, erro: mensagemErroItau(r.status, r.data) };
    return { ok: true, etapa: 'simulacao', nossoNumero: String(nn), dados: lerRespostaBolecode(r.data) };
  } catch (e: any) {
    return { ok: false, erro: `Falha ao falar com o Itaú: ${e.message}` };
  }
}

/** Procura no Itaú um boleto já registrado com este nosso número (null = não existe). */
async function consultarNoItau(ambiente: 'SANDBOX' | 'PRODUCAO', idBeneficiario: string, nossoNumero: string) {
  const r = await chamarApiItauUrl(ambiente, URL_CONSULTA_BOLETOS, {
    query: { id_beneficiario: idBeneficiario, codigo_carteira: '109', nosso_numero: nossoNumero.padStart(8, '0') },
  });
  if (!r.ok) throw new Error(mensagemErroItau(r.status, r.data));
  const lista = Array.isArray(r.data?.data) ? r.data.data : [];
  return lista.length ? { bruto: lista[0], dados: lerRespostaBolecode(lista[0]) } : null;
}

/** Tira o PNG do QR (grande) antes de guardar a resposta — o QR é refeito a partir do copia e cola. */
function semImagens(v: any): any {
  if (Array.isArray(v)) return v.map(semImagens);
  if (v && typeof v === 'object') {
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = k === 'base64' ? '(omitido)' : semImagens(x);
    return o;
  }
  return v;
}

/** Registra o boleto no Itaú (de verdade). Quem chama confere a permissão. */
export async function emitirBolecode(db: Db, tituloId: number, vencimento: string, usuario: string): Promise<ResultadoBolecode> {
  const prep = await prepararBolecode(db, tituloId);
  const problema = conferirAntes(prep, vencimento);
  if (problema || 'erro' in prep || 'erro' in prep.conta) return { ok: false, erro: problema || 'Erro.' };
  const t = prep.t;
  const { ambiente, idBeneficiario } = prep.conta;
  if (t.boleto_status === 'EMITIDO' || t.boleto_status === 'BAIXADO') return { ok: false, erro: 'Este título já tem boleto emitido.' };

  const agora = () => new Date().toISOString();
  const gravarEmitido = async (nn: string, dados: ReturnType<typeof lerRespostaBolecode>, bruto: any) => {
    // QR do ambiente de teste nunca vai para o título (nem para o PDF)
    const pixDeTeste = ehPixDeTeste(dados.pixCopiaECola);
    if (pixDeTeste) { dados.pixCopiaECola = null; dados.qrCodeBase64 = null; }
    const resposta = semImagens(bruto);
    if (pixDeTeste && resposta && typeof resposta === 'object') resposta.pix_descartado = 'PIX de homologação (spi-h) devolvido na emissão real';
    const { error } = await db.from('financeiro_titulos_receber').update({
      boleto_status: 'EMITIDO', boleto_ambiente: ambiente, boleto_nosso_numero: nn,
      boleto_id_boleto: dados.idBoleto, boleto_txid: dados.txid,
      boleto_linha_digitavel: dados.linhaDigitavel, boleto_codigo_barras: dados.codigoBarras, boleto_pix_copia_cola: dados.pixCopiaECola,
      boleto_resposta: resposta, boleto_emitido_em: agora(), boleto_emitido_por: usuario,
      vencimento, atualizado_em: agora(),
    }).eq('id', t.id);
    if (error) throw new Error(`Boleto REGISTRADO no Itaú (nosso número ${nn}), mas não foi possível gravar no título: ${error.message}. Avise o suporte — não emita de novo.`);
    return pixDeTeste ? AVISO_PIX_DE_TESTE : undefined;
  };

  // 1) Tentativa anterior sem resposta: o nosso número já está no título. Consulta antes de reenviar.
  let nossoNumero: string | null = t.boleto_nosso_numero ? String(t.boleto_nosso_numero) : null;
  if (nossoNumero) {
    try {
      const achado = await consultarNoItau(ambiente, idBeneficiario, nossoNumero);
      if (achado) {
        const avisoPix = await gravarEmitido(nossoNumero, achado.dados, achado.bruto);
        return { ok: true, etapa: 'efetivacao', nossoNumero, dados: achado.dados, recuperado: true, avisoPix };
      }
    } catch (e: any) {
      return { ok: false, erro: `Não deu para confirmar no Itaú se o boleto do nosso número ${nossoNumero} já foi registrado: ${e.message}. Tente de novo em instantes.` };
    }
  } else {
    // 2) Reserva o nosso número no título (trava contra dois cliques/duas abas)
    const { data: nn, error: eNum } = await db.rpc('proximo_nosso_numero', { p_empresa: t.empresa_id });
    if (eNum || !nn) return { ok: false, erro: `Não foi possível gerar o nosso número: ${eNum?.message || 'sem retorno'}.` };
    nossoNumero = String(nn).padStart(8, '0');
    const { data: reservado, error: eRes } = await db.from('financeiro_titulos_receber')
      .update({ boleto_nosso_numero: nossoNumero, boleto_ambiente: ambiente, atualizado_em: agora() })
      .eq('id', t.id).eq('status', 'ABERTO').is('boleto_nosso_numero', null).in('boleto_status', ['NAO_EMITIDO', 'ERRO'])
      .select('id');
    if (eRes) return { ok: false, erro: eRes.message };
    if (!reservado?.length) return { ok: false, erro: 'Outra emissão deste título está em andamento (ou ele mudou). Recarregue a tela.' };
  }

  // 3) Registra no Itaú
  let r: { status: number; ok: boolean; data: any };
  try {
    r = await chamarApiItauUrl(ambiente, URL_BOLECODE, { method: 'POST', body: JSON.stringify(corpoDoTitulo(prep, 'efetivacao', Number(nossoNumero), vencimento, idBeneficiario)) });
  } catch (e: any) {
    // Sem resposta: pode ter registrado. Mantém o nosso número para a consulta da próxima tentativa.
    await db.from('financeiro_titulos_receber').update({ boleto_status: 'ERRO', boleto_resposta: { erro: e.message, pendente_confirmacao: true, em: agora() }, atualizado_em: agora() }).eq('id', t.id).neq('boleto_status', 'EMITIDO');
    return { ok: false, erro: `Sem resposta do Itaú (${e.message}). Tente de novo: antes de reenviar, o sistema confere se o boleto ${nossoNumero} chegou a ser registrado.` };
  }
  if (r.ok) {
    const dados = lerRespostaBolecode(r.data);
    const avisoPix = await gravarEmitido(nossoNumero, dados, r.data);
    return { ok: true, etapa: 'efetivacao', nossoNumero, dados, avisoPix };
  }
  const erro = mensagemErroItau(r.status, r.data);
  // 4xx = recusado, nada registrado: solta o nosso número (fica pulado). 5xx = incerto: mantém para consultar.
  const recusado = r.status >= 400 && r.status < 500;
  await db.from('financeiro_titulos_receber').update({
    boleto_status: 'ERRO',
    boleto_nosso_numero: recusado ? null : nossoNumero,
    boleto_resposta: { erro, http: r.status, resposta: semImagens(r.data), nosso_numero_tentado: nossoNumero, pendente_confirmacao: !recusado, em: agora() },
    atualizado_em: agora(),
  }).eq('id', t.id).neq('boleto_status', 'EMITIDO'); // outra tentativa pode ter registrado nesse meio-tempo
  return { ok: false, erro };
}

// ---------------------------------------------------------------------------
// BAIXA no Itaú (cancelar o boleto) — usada ao cancelar o título ou a Nota de
// Débito. Título sem boleto EMITIDO não tem o que baixar (ok direto). Deu certo:
// boleto_status BAIXADO (com o título CANCELADO = baixado por nós; com PAGO =
// pago). Falhou: boleto continua EMITIDO e quem chama decide (por padrão o
// cancelamento para; forçado, o título cancela com a baixa marcada pendente).
// ---------------------------------------------------------------------------
export async function baixarBoletoNoItau(db: Db, tituloId: number, usuario: string): Promise<{ ok: true; baixou: boolean } | { ok: false; erro: string }> {
  const { data: t } = await db.from('financeiro_titulos_receber')
    .select('id, empresa_id, boleto_status, boleto_nosso_numero, boleto_resposta').eq('id', tituloId).maybeSingle();
  if (!t) return { ok: false, erro: 'Título não encontrado.' };
  if (t.boleto_status !== 'EMITIDO' || !t.boleto_nosso_numero) return { ok: true, baixou: false };
  const conta = await contaCobrancaEmpresa(db, t.empresa_id);
  if ('erro' in conta) return { ok: false, erro: conta.erro };
  const idBoleto = soDigitos(conta.idBeneficiario) + '109' + String(t.boleto_nosso_numero).padStart(8, '0');
  const agora = new Date().toISOString();
  const anterior = (t.boleto_resposta && typeof t.boleto_resposta === 'object' && !Array.isArray(t.boleto_resposta)) ? t.boleto_resposta : {};
  let r: { status: number; ok: boolean; data: any };
  try {
    r = await chamarApiItauUrl(conta.ambiente, urlBaixaBoleto(idBoleto), { method: 'PATCH', body: '{}' });
  } catch (e: any) {
    return { ok: false, erro: `Sem resposta do Itaú na baixa do boleto ${t.boleto_nosso_numero} (${e.message}).` };
  }
  if (!r.ok) return { ok: false, erro: `Baixa do boleto ${t.boleto_nosso_numero} no Itaú: ${mensagemErroItau(r.status, r.data, 'a baixa de boletos (cash_management)')}` };
  await db.from('financeiro_titulos_receber').update({
    boleto_status: 'BAIXADO',
    // a resposta da emissão fica (o PDF usa); a baixa entra junto
    boleto_resposta: { ...anterior, baixa: { em: agora, por: usuario, http: r.status }, baixa_pendente: null },
    atualizado_em: agora,
  }).eq('id', t.id).eq('boleto_status', 'EMITIDO');
  return { ok: true, baixou: true };
}

/** Marca no título que o boleto ficou ativo no Itaú (cancelado sem baixa). */
export async function marcarBaixaPendente(db: Db, tituloId: number, erro: string, usuario: string) {
  const { data: t } = await db.from('financeiro_titulos_receber').select('boleto_resposta').eq('id', tituloId).maybeSingle();
  const anterior = (t?.boleto_resposta && typeof t.boleto_resposta === 'object' && !Array.isArray(t.boleto_resposta)) ? t.boleto_resposta : {};
  await db.from('financeiro_titulos_receber').update({
    boleto_resposta: { ...anterior, baixa_pendente: { erro, em: new Date().toISOString(), por: usuario } },
  }).eq('id', tituloId);
}
