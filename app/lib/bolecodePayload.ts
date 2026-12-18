// app/lib/bolecodePayload.ts
// Corpo do POST de emissão/simulação do BoleCode do Itaú
// (POST https://secure.api.itau/pix_recebimentos_conciliacoes/v2/boletos_pix).
// Sem dependências — roda no servidor e em scripts de teste.
//
// Fonte do formato: "Manual API BoleCode powered by pix — emissão via API"
// (Itaú), enquanto o DevPortal estava fora do ar (dez/2026); endpoint e regra
// do nosso número confirmados por e-mail pela Implantação Cash do Itaú.
//   - Valores: texto com 17 dígitos (15 inteiros + 2 decimais), sem vírgula.
//   - Percentuais: texto com 12 dígitos (7 inteiros + 5 decimais).
//   - Nosso número (carteira 109): 8 dígitos, gerado por nós, crescente, nunca
//     repetido enquanto o boleto estiver ativo ou nos 45 dias após a baixa.
//   - etapa_processo_boleto: "simulacao" valida tudo sem registrar;
//     "efetivacao" registra de verdade.
// Regras de cobrança escolhidas pela Rentech (2026-12-02): espécie 01 (DM),
// multa 2%, juros 1% ao mês, sem protesto e sem negativação.

export const REGRAS_BOLECODE = {
  carteira: '109',
  especie: '01',          // DM — Duplicata Mercantil
  multaPercentual: 2,     // % sobre o valor, após o vencimento
  jurosPercentualMes: 1,  // % ao mês
} as const;

export type PagadorBolecode = {
  nome: string;
  nomeFantasia?: string | null;
  documento: string;      // CPF (11) ou CNPJ (14), com ou sem máscara
  logradouro: string;     // rua + número + complemento (o Itaú aceita até 45)
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
};

export type DadosBolecode = {
  etapa: 'simulacao' | 'efetivacao';
  idBeneficiario: string; // agência 4 + conta 7 + DAC (ex.: 748000093124)
  chavePix: string;       // chave PIX da conta (CNPJ da empresa, só dígitos)
  nossoNumero: number;
  valor: number;          // em reais
  vencimento: string;     // yyyy-mm-dd
  dataEmissao: string;    // yyyy-mm-dd
  seuNumero: string;      // nossa referência (id do título)
  mensagem?: string | null;
  pagador: PagadorBolecode;
};

const soDigitos = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const valor17 = (v: number) => String(Math.round(v * 100)).padStart(17, '0');
const percentual12 = (p: number) => String(Math.round(p * 100000)).padStart(12, '0');
// Sem acento e sem caractere especial (o Itaú processa em mainframe), cortado no limite.
export const textoItau = (s: unknown, max: number) => String(s ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9 .,\-/&]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Problemas no cadastro do pagador que impedem a emissão (lista vazia = ok). */
export function conferirPagador(p: PagadorBolecode): string[] {
  const faltas: string[] = [];
  const doc = soDigitos(p.documento);
  if (!textoItau(p.nome, 50)) faltas.push('nome');
  if (doc.length !== 11 && doc.length !== 14) faltas.push('CPF/CNPJ');
  if (!textoItau(p.logradouro, 45)) faltas.push('endereço');
  if (!textoItau(p.bairro, 40)) faltas.push('bairro');
  if (!textoItau(p.cidade, 40)) faltas.push('cidade');
  if (!/^[A-Za-z]{2}$/.test(String(p.uf || '').trim())) faltas.push('UF');
  if (soDigitos(p.cep).length !== 8) faltas.push('CEP');
  return faltas;
}

export function montarCorpoBolecode(d: DadosBolecode) {
  const doc = soDigitos(d.pagador.documento);
  const pj = doc.length === 14;
  const mensagem = textoItau(d.mensagem, 80);
  return {
    etapa_processo_boleto: d.etapa,
    beneficiario: { id_beneficiario: soDigitos(d.idBeneficiario) },
    dado_boleto: {
      tipo_boleto: 'a vista',
      codigo_carteira: REGRAS_BOLECODE.carteira,
      valor_total_titulo: valor17(d.valor),
      codigo_especie: REGRAS_BOLECODE.especie,
      data_emissao: d.dataEmissao,
      codigo_tipo_vencimento: 3, // data de vencimento informada por nós
      pagador: {
        pessoa: {
          nome_pessoa: textoItau(d.pagador.nome, 50),
          ...(pj ? { nome_fantasia: textoItau(d.pagador.nomeFantasia || d.pagador.nome, 50) } : {}),
          tipo_pessoa: pj
            ? { codigo_tipo_pessoa: 'J', numero_cadastro_nacional_pessoa_juridica: doc }
            : { codigo_tipo_pessoa: 'F', numero_cadastro_pessoa_fisica: doc },
        },
        endereco: {
          nome_logradouro: textoItau(d.pagador.logradouro, 45),
          nome_bairro: textoItau(d.pagador.bairro, 40),
          nome_cidade: textoItau(d.pagador.cidade, 40),
          sigla_UF: String(d.pagador.uf || '').trim().toUpperCase(),
          numero_CEP: soDigitos(d.pagador.cep),
        },
      },
      dados_individuais_boleto: [{
        numero_nosso_numero: String(d.nossoNumero).padStart(8, '0'),
        data_vencimento: d.vencimento,
        valor_titulo: valor17(d.valor),
        texto_seu_numero: textoItau(d.seuNumero, 10),
      }],
      multa: { codigo_tipo_multa: '02', percentual_multa: percentual12(REGRAS_BOLECODE.multaPercentual) },
      juros: { codigo_tipo_juros: '90', percentual_juros: percentual12(REGRAS_BOLECODE.jurosPercentualMes) },
      recebimento_divergente: { codigo_tipo_autorizacao: '03' }, // não aceita valor diferente do calculado
      // Sem protesto e sem negativação = NÃO mandar os blocos. Testado em 18/12/2026: `protesto: { protesto: 4 }`
      // ("não protestar" do manual) dá 400 "quantidade_dias_protesto deve ser maior que zero"; sem o bloco a
      // simulação passa e o Itaú não protesta nem negativa (só com instrução).
      ...(mensagem ? { lista_mensagem_cobranca: [{ mensagem }] } : {}),
    },
    dados_qrcode: { chave: soDigitos(d.chavePix) || d.chavePix },
  };
}

/** O que interessa da resposta (vem em `data`). */
export function lerRespostaBolecode(resposta: unknown) {
  type Obj = Record<string, unknown>;
  const obj = (v: unknown): Obj => (v && typeof v === 'object' ? v as Obj : {});
  const txt = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const r = obj(obj(resposta).data ?? resposta);
  const dado = obj(r.dado_boleto);
  const ind = obj(Array.isArray(dado.dados_individuais_boleto) ? dado.dados_individuais_boleto[0] : null);
  const qr = obj(r.dados_qrcode);
  return {
    etapa: txt(r.etapa_processo_boleto),
    idBoleto: txt(ind.id_boleto_individual),
    nossoNumero: txt(ind.numero_nosso_numero),
    dac: txt(ind.dac_titulo),
    codigoBarras: txt(ind.codigo_barras),
    linhaDigitavel: txt(ind.numero_linha_digitavel),
    txid: txt(qr.txid),
    pixCopiaECola: txt(qr.emv),
    qrCodeBase64: txt(qr.base64),
    nomeBeneficiario: txt(obj(r.beneficiario).nome_cobranca),
  };
}
