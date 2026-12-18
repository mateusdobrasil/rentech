'use server';

// app/admin/rh/actions/actions-financeiro.ts
// Montagem de lotes de pagamento a partir da folha (fechamento, adiantamento,
// pagamento e benefícios), leitura de comprovantes via OCR (AWS Textract) e
// histórico de lotes. Envio real ao banco (enviarLoteAoBancoAction) cobre só
// Itaú/PIX via API SISPAG hoje — ver app/lib/itauSispag.ts. Cadastro de
// parceiros/bancos vive em app/admin/integracao/actions.ts (tela Integrações).
import { supabaseAdmin } from '../../../lib/supabase';
import { resolverFicha, filtrarPorFuncionario } from '../../../lib/funcionarioRef';
import { validarAcesso, validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { resolverFontesPagamento } from './actions-fontes-pagamento';
import { extrairTextoPdf, extrairValorLiquido } from '../../../lib/textract';
import { registrarLogAuditoria } from '../../../actions';
import { lerQrPix, limparEmv, TIPO_CHAVE_QRCODE } from '../../../lib/pixQrCode';
import { enviarPixPorChave, enviarPixPorDadosBancarios, enviarPixPorQrCode, consultarPagamentoSispag, credenciaisItauConfiguradas, contextoEnvioItau, semAcento, STATUS_ITAU_EFETUADO, type PagadorSispag } from '../../../lib/itauSispag';
import { gravarStatusItauItemLote, motivoRejeicaoItau } from '../../../lib/loteStatusItau';
import { gravarGeracaoBeneficios, beneficiosGeradosParaLote } from '../../../lib/beneficiosGeracoes';
import { marcarContaPagarQuitada } from '../../../lib/p2s';
import { opEmEmpresaCongelada, contaPagarEmEmpresaCongelada } from '../../../lib/virada/estado';
import { ispbPorCompe } from '../../../lib/bancosCompeIspb';
import { formatarMoeda } from '../../../lib/formatadores';
import { extrairBoletos, validarBoletosItem, lerRetornoSispag, type RegistroRetornoSispag, type SituacaoRetorno } from '../../../lib/sispagBoletos';
import { FONTES_13, travarItem13NoBanco, liberarItem13 } from '../../../lib/baixa13Lote';
import { travarFeriasNoBanco, liberarFerias } from '../../../lib/baixaFeriasLote';
import { adiantamentoDoMes, avosDoMes } from '../../../lib/motorFolha';
import { periodosFeriasDoMes } from '../../../lib/feriasDoMes';

const ROTA = '/admin/financeiro/rh';
// As 3 actions de OCR de documento (ler PDF, salvar valor manual, listar
// pendentes) são reaproveitadas por /admin/rh/decimo-terceiro — pedido do
// usuário 2026-11-28, pra ler o valor do holerite do 13º sem precisar ir ao
// Financeiro RH. Acesso à página libera os botões dela: aceita a rota de
// quem chama, não só a do Financeiro.
const ROTAS_OCR_DOCUMENTOS = [ROTA, '/admin/rh/decimo-terceiro', '/admin/rh/ferias-afastamentos'];

type Resultado = {
  ok: boolean;
  erro?: string;
  info?: any;
  valor?: number;       // Adicionado para o retorno do OCR da AWS
  _textoLido?: string;  // Adicionado para diagnóstico do OCR
};

// ============================================================================
// NORMALIZAÇÃO E VALIDAÇÃO DE DADOS DE PAGAMENTO — compartilhadas entre
// montarLoteSalariosAction (decide se o item nasce "pronto" e mostra o aviso
// no grid) e enviarLoteAoBancoAction (trava de segurança antes de CADA
// chamada à API, mesmo que o item já estivesse marcado pronto — cobre o caso
// de alguém editar manualmente a chave/CPF na grade entre montar e enviar,
// ex.: a edição inline de Contas a Pagar). Movidas pro escopo do módulo
// (eram locais a enviarLoteAoBancoAction) justamente pra dar pra reusar nos
// dois lugares sem duplicar a lógica.
//
// Normaliza a chave Pix pro formato que o DICT/BACEN espera, ANTES de
// enviar — três fontes diferentes alimentam item.pix_tipo com vocabulários
// próprios pro mesmo conceito (funcionário: TELEFONE/CPF; OP: CELULAR/
// "CPF/CNPJ"; Contas a Pagar: TELEFONE/"CPF-CNPJ"), por isso a checagem é
// por substring (TEL/CEL, CPF/CNPJ), não igualdade exata.
// Dois problemas reais confirmados em produção (lote #41, 2026-09-17):
// - Telefone/celular sem "+55" na frente → "916 Chave não encontrada"
//   (chave existe no DICT, mas sem o formato E.164 o Itaú não acha).
// - CPF/CNPJ com máscara (ex.: "455.769.598-17", digitado à mão numa OP)
//   → "Chave PIX inválida" (DICT só aceita dígitos puros).
// E-mail/chave aleatória não têm esse problema — vão como cadastrados.
function chavePixParaEnvio(item: { pix_chave?: string | null; pix_tipo?: string | null }): string {
  const chave = String(item.pix_chave || '').trim();
  const tipo = String(item.pix_tipo || '').toUpperCase();
  if (chave.startsWith('+')) return chave;
  if (tipo.includes('TEL') || tipo.includes('CEL')) {
    const digitos = chave.replace(/\D/g, '');
    // Já vem com código do país (55 + DDD + número = 12/13 dígitos)?
    return digitos.length >= 12 ? `+${digitos}` : `+55${digitos}`;
  }
  if (tipo.includes('CPF') || tipo.includes('CNPJ')) {
    return chave.replace(/\D/g, '');
  }
  return chave;
}

// Valida o FORMATO dos dados que vão pro pagamento (não confirma se a chave
// existe de verdade no DICT — só se o valor tem cara do que o tipo declarado
// promete), pra pegar erro óbvio ANTES de gastar uma tentativa de API com
// algo que já dá pra saber que vai falhar (ex.: alguém deixou um texto de
// anotação — "DADOS JÁ CADASTRADOS" — no campo da chave, em vez do valor de
// verdade; confirmado em produção no lote #41, 6 OPs assim). Retorna null se
// parecer válido, ou uma mensagem de erro pronta pra mostrar ao usuário.
function validarDadosPagamentoItem(item: {
  funcionario_nome?: string; metodo?: string;
  pix_tipo?: string | null; pix_chave?: string | null; cpf?: string | null;
  banco_codigo?: string | null; banco_agencia?: string | null; banco_conta?: string | null;
}): string | null {
  if (!item.funcionario_nome || !item.funcionario_nome.trim()) {
    return 'Nome do favorecido está vazio.';
  }
  if (item.metodo === 'PIX') {
    const chave = chavePixParaEnvio(item);
    if (!chave) return 'Chave PIX está vazia.';
    const tipo = String(item.pix_tipo || '').toUpperCase();
    if (tipo === TIPO_CHAVE_QRCODE) {
      // PIX copia e cola (boleto híbrido / cobrança com QR): confere o código
      // inteiro (CRC). O valor já foi conferido ao salvar a OP.
      const qr = lerQrPix(chave);
      if (!qr.valido) return `PIX copia e cola inválido: ${qr.erro}`;
    } else if (tipo.includes('CPF') || tipo.includes('CNPJ')) {
      const digitos = chave.replace(/\D/g, '');
      if (digitos.length !== 11 && digitos.length !== 14) {
        return `Chave PIX tipo CPF/CNPJ com formato inválido ("${item.pix_chave}") — tem ${digitos.length} dígito(s), esperado 11 (CPF) ou 14 (CNPJ).`;
      }
    } else if (tipo.includes('TEL') || tipo.includes('CEL')) {
      const digitos = chave.replace(/\D/g, '');
      if (digitos.length < 12 || digitos.length > 13) {
        return `Chave PIX tipo celular com formato inválido ("${item.pix_chave}") — não parece um telefone com DDI+DDD.`;
      }
    } else if (tipo.includes('EMAIL')) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(chave)) {
        return `Chave PIX tipo e-mail com formato inválido: "${item.pix_chave}".`;
      }
    } else if (tipo.includes('ALEAT')) {
      if (!/^[0-9a-fA-F-]{20,36}$/.test(chave)) {
        return `Chave PIX tipo aleatória com formato inesperado: "${item.pix_chave}" — confira se não foi digitado outro texto no lugar da chave.`;
      }
    }
  } else if (item.metodo === 'TED') {
    if (!item.banco_codigo || !item.banco_agencia || !item.banco_conta) {
      return 'Dados bancários incompletos (banco/agência/conta).';
    }
    const cpfDigitos = String(item.cpf || '').replace(/\D/g, '');
    if (cpfDigitos.length !== 11 && cpfDigitos.length !== 14) {
      return `Documento do favorecido com formato inválido para pagamento por dados bancários ("${item.cpf}") — tem ${cpfDigitos.length} dígito(s), esperado 11 (CPF) ou 14 (CNPJ).`;
    }
  }
  return null;
}

// Chave de mes_referencia em folha_documentos_contabeis por tipo (pedidos do
// usuário de 2026-11-28):
// - FERIAS: só o ano ("AAAA") — uma por ano.
// - DECIMO_TERCEIRO: ano + parcela ("AAAA-P1"/"AAAA-P2") — a contabilidade
//   manda 2 holerites. Quem chama passa a chave já pronta, ou a competência
//   do lote ("AAAA-MM") + a parcela escolhida. Sem parcela, não adivinha:
//   devolve a competência como veio e a busca não acha nada.
// - Demais tipos: a competência ("AAAA-MM") normal.
function referenciaDocumento(mesReferencia: string, tipo: string, parcela13?: 1 | 2): string {
  if (tipo === 'FERIAS') return mesReferencia.slice(0, 4);
  if (tipo === 'DECIMO_TERCEIRO') {
    if (/^\d{4}-P[12]$/.test(mesReferencia)) return mesReferencia;
    return parcela13 ? `${mesReferencia.slice(0, 4)}-P${parcela13}` : mesReferencia;
  }
  return mesReferencia;
}

// ============================================================================
// MONTAR LOTE DE PAGAMENTO — 4 fontes selecionáveis por funcionário
// ============================================================================
const brlPensao = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export type FonteLote = 'FOLHA' | 'ADIANTAMENTO' | 'PAGAMENTO' | 'BENEFICIOS' | 'DECIMO_TERCEIRO' | 'DECIMO_TERCEIRO_P1' | 'DECIMO_TERCEIRO_P2' | 'FERIAS' | 'FERIAS_EMPRESA' | 'RESCISAO_CONTABILIDADE' | 'RESCISAO' | 'OP' | 'CONTAS_PAGAR';

export async function montarLoteSalariosAction(payload: {
  mesReferencia: string;
  fontes: FonteLote[];                              // fontes selecionadas
  empresaId?: number | null;                        // empresa escolhida na tela ANTES de montar
  valoresAdiantamento?: Record<string, number>;     // OCR do ADIANTAMENTO
  valoresPagamento?: Record<string, number>;        // OCR do HOLERITE_MENSAL
  valoresDecimoTerceiro?: Record<string, number>;   // OCR do DECIMO_TERCEIRO
  parcela13Contabilidade?: 1 | 2;                   // qual holerite do 13º (contabilidade) entra no lote
  valoresFerias?: Record<string, number>;           // OCR do FERIAS
  valoresRescisaoContabilidade?: Record<string, number>; // OCR do recibo de rescisão da contabilidade
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { mesReferencia, fontes } = payload;
  if (!fontes || fontes.length === 0) {
    return { ok: false, erro: 'Selecione ao menos uma fonte de pagamento.' };
  }
  // financeiro_contas_pagar não tem coluna de empresa (contas do PrimeStart
  // não são separadas por Rentech/AlfaLight hoje) — por decisão do usuário
  // (2026-09-17), toda conta trazida nessa fonte é debitada da empresa
  // escolhida na tela, então essa fonte não pode ser usada sem empresa
  // definida (as demais fontes toleram, pra não quebrar fluxo antigo).
  if (fontes.includes('CONTAS_PAGAR') && !payload.empresaId) {
    return { ok: false, erro: 'Selecione a empresa antes de montar um lote com Contas a Pagar (P2S) — essas contas não têm empresa própria, então usam a conta de débito da empresa escolhida.' };
  }

  try {
    // FOLHA — funcionários com folha fechada no mês
    const folhaPorNome: Record<string, number> = {};
    if (fontes.includes('FOLHA')) {
      const { data: fechados } = await db.from('folha_holerites')
        .select('funcionario_nome, dados').eq('mes_referencia', mesReferencia);
      (fechados || []).forEach(f => {
        folhaPorNome[f.funcionario_nome] = Number(f.dados?.valorLiquidoReceber || 0);
      });
    }

    // ADIANTAMENTO DA FICHA — com férias no mês, proporcional aos dias
    // trabalhados (opção B do usuário, 2026-12-03), igual ao débito do
    // holerite (adiantamentoDoMes, app/lib/motorFolha.ts).
    const adiantFichaPorNome: Record<string, number> = {};
    const notaAdiantFeriasPorNome: Record<string, string> = {};
    if (fontes.includes('ADIANTAMENTO')) {
      const [{ data: fichas }, feriasMes] = await Promise.all([
        db.from('folha_funcionarios').select('nome_completo, valor_adiantamento, data_admissao, data_desligamento').eq('ativo', true),
        periodosFeriasDoMes(db, mesReferencia)
      ]);
      (fichas || []).forEach(f => {
        const v = Number(f.valor_adiantamento || 0);
        if (!(v > 0)) return;
        const periodos = feriasMes[f.nome_completo] || [];
        const proporcional = adiantamentoDoMes(v, mesReferencia, f.data_admissao, f.data_desligamento, periodos);
        adiantFichaPorNome[f.nome_completo] = proporcional;
        if (proporcional !== v) {
          const { avos, diasFerias } = avosDoMes(mesReferencia, f.data_admissao, f.data_desligamento, periodos);
          notaAdiantFeriasPorNome[f.nome_completo] = `🏖️ ${diasFerias} dia(s) de férias no mês — ${avos}/30 da ficha (${v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})`;
        }
      });
    }

    // CONTABILIDADE — quem tem cada tipo cadastrado no mês. valor_ocr é o
    // resultado da leitura AWS Textract já persistido em leituras anteriores
    // (ver processarOcrAwsAction), usado como padrão para não precisar rodar
    // o OCR de novo toda vez que o lote é montado.
    const temAdiantamento = new Set<string>();
    const temPagamento = new Set<string>();
    const temDecimoTerceiro = new Set<string>();
    const temFerias = new Set<string>();
    const temRescisaoContabilidade = new Set<string>();
    const valorOcrAdiantPorNome: Record<string, number> = {};
    const valorOcrPagtoPorNome: Record<string, number> = {};
    const valorOcrDecimoTerceiroPorNome: Record<string, number> = {};
    const valorOcrFeriasPorNome: Record<string, number> = {};
    const valorOcrRescisaoContabPorNome: Record<string, number> = {};
    let ref13Contabilidade: string | null = null; // "AAAA-Pn" do holerite do 13º (contabilidade) no lote
    if (fontes.includes('ADIANTAMENTO') || fontes.includes('PAGAMENTO')) {
      const { data: docs } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, tipo, valor_ocr').eq('mes_referencia', mesReferencia).in('tipo', ['ADIANTAMENTO', 'HOLERITE_MENSAL']);
      (docs || []).forEach(d => {
        if (d.tipo === 'ADIANTAMENTO') {
          temAdiantamento.add(d.funcionario_nome);
          if (d.valor_ocr != null) valorOcrAdiantPorNome[d.funcionario_nome] = Number(d.valor_ocr);
        } else if (d.tipo === 'HOLERITE_MENSAL') {
          temPagamento.add(d.funcionario_nome);
          if (d.valor_ocr != null) valorOcrPagtoPorNome[d.funcionario_nome] = Number(d.valor_ocr);
        }
      });
    }
    // 13º/Férias da contabilidade não são por mês (ver referenciaDocumento):
    // Férias casa pelo ano da competência; o 13º pelo ano + a parcela
    // escolhida na tela (a contabilidade manda um holerite por parcela, e
    // cada uma entra num lote próprio — prazos 30/11 e 20/12).
    if (fontes.includes('DECIMO_TERCEIRO')) {
      const ref13 = referenciaDocumento(mesReferencia, 'DECIMO_TERCEIRO', payload.parcela13Contabilidade || 1);
      // Paga ou já no banco (enviada pela API, aguardando o Itaú): fica de fora.
      const { data: docs13 } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, valor_ocr').eq('mes_referencia', ref13).eq('tipo', 'DECIMO_TERCEIRO')
        .is('pago_em', null).is('enviado_em', null);
      ref13Contabilidade = ref13;
      (docs13 || []).forEach(d => {
        temDecimoTerceiro.add(d.funcionario_nome);
        if (d.valor_ocr != null) valorOcrDecimoTerceiroPorNome[d.funcionario_nome] = Number(d.valor_ocr);
      });
    }
    if (fontes.includes('FERIAS')) {
      const { data: docsFerias } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, valor_ocr').eq('mes_referencia', referenciaDocumento(mesReferencia, 'FERIAS')).eq('tipo', 'FERIAS');
      (docsFerias || []).forEach(d => {
        temFerias.add(d.funcionario_nome);
        if (d.valor_ocr != null) valorOcrFeriasPorNome[d.funcionario_nome] = Number(d.valor_ocr);
      });
    }
    // RESCISAO_CONTABILIDADE é uma consulta À PARTE, SEM filtro de mês/ano —
    // rescisão não é um evento do mês corrente: o recibo pode ter sido
    // importado num mês de competência qualquer (não existe "competência"
    // real pra rescisão, é só o campo do formulário de Separar Holerites).
    // Filtrar por mês fazia o item nunca aparecer se a competência escolhida
    // na montagem do lote não batesse com a usada na importação — bug
    // reportado pelo usuário 2026-09-18. Mesmo critério de "não escopado por
    // mês" já usado pela fonte RESCISAO (nossa) abaixo.
    if (fontes.includes('RESCISAO_CONTABILIDADE')) {
      const { data: docsRescisao } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, valor_ocr').eq('tipo', 'RESCISAO_CONTABILIDADE');
      (docsRescisao || []).forEach(d => {
        temRescisaoContabilidade.add(d.funcionario_nome);
        if (d.valor_ocr != null) valorOcrRescisaoContabPorNome[d.funcionario_nome] = Number(d.valor_ocr);
      });
    }

    // BENEFÍCIOS — só o que o RH gerou no "Gerar Benefício" (/admin/rh/beneficios)
    // pra competência, e só a parte que NÃO é Cartão Flash (o Flash sai em
    // arquivo próprio). Não recalcula pelo cadastro: o que vai pro banco é o
    // que foi conferido e gravado no Grid.
    const beneficiosPorNome: Record<string, number> = {};
    if (fontes.includes('BENEFICIOS')) {
      const gerados = await beneficiosGeradosParaLote(db, mesReferencia);
      Object.entries(gerados).forEach(([nome, g]) => { beneficiosPorNome[nome] = g.total; });
    }

    // RESCISÃO — só as homologadas com cálculo próprio e AINDA NÃO pagas
    // (pago_em is null). Diferente das outras fontes, não é escopada pelo
    // mês de competência selecionado — uma rescisão homologada em qualquer
    // data aparece até ser paga. Se por algum motivo (ex.: readmissão)
    // houver mais de uma rescisão homologada em aberto pro mesmo nome, fica
    // só a mais recente (ordenado por homologado_em desc).
    const rescisaoPorNome: Record<string, number> = {};
    const rescisaoIdPorNome: Record<string, number> = {};
    // Calculada também quando só RESCISAO_CONTABILIDADE está selecionada
    // (sem RESCISAO): é a mesma consulta usada por
    // listarElegiveisRescisaoContabilidadeAction pra decidir quem é
    // elegível a esse tipo de documento — reaproveitada aqui como o sinal
    // de "ainda em aberto" (rescisaoPorNome[nome] !== undefined), pra
    // RESCISAO_CONTABILIDADE parar de aparecer quando a rescisão for
    // marcada paga, já que folha_documentos_contabeis não tem pago_em
    // próprio pra isso.
    if (fontes.includes('RESCISAO') || fontes.includes('RESCISAO_CONTABILIDADE')) {
      const { data: rescisoes } = await db.from('folha_rescisoes')
        .select('id, funcionario_nome, valor_total_liquido')
        .eq('status', 'HOMOLOGADA').eq('tipo_folha', 'PROPRIO').is('pago_em', null)
        .order('homologado_em', { ascending: false });
      (rescisoes || []).forEach(r => {
        if (rescisaoPorNome[r.funcionario_nome] !== undefined) return; // já pegou a mais recente
        rescisaoPorNome[r.funcionario_nome] = Number(r.valor_total_liquido || 0);
        rescisaoIdPorNome[r.funcionario_nome] = r.id;
      });
    }

    // Rescisões que já têm uma OP não reprovada (ver rescisao_id em
    // op_ordens_pagamento, .sql/op_ordens_pagamento_rescisao_id.sql) — pedido
    // do usuário 2026-09-18: o item da fonte RESCISAO some pronto pra pagar
    // pelo lote se já foi (ou está sendo) paga por uma OP manual, evitando
    // pagar a mesma rescisão duas vezes por caminhos diferentes.
    const opPorRescisaoId: Record<number, { numero_op: number; status: string }> = {};
    if (fontes.includes('RESCISAO') && Object.keys(rescisaoIdPorNome).length > 0) {
      const { data: opsDeRescisao } = await db.from('op_ordens_pagamento')
        .select('rescisao_id, numero_op, status')
        .in('rescisao_id', Object.values(rescisaoIdPorNome))
        .neq('status', 'REPROVADA');
      (opsDeRescisao || []).forEach(o => {
        if (o.rescisao_id != null) opPorRescisaoId[o.rescisao_id] = { numero_op: o.numero_op, status: o.status };
      });
    }

    // 13º SALÁRIO INTEGRAL (calculado e pago por nós — ver
    // actions-decimo-terceiro.ts) — mesmo tratamento de RESCISAO: não
    // escopado por mês (o 13º é anual), cada parcela some sozinha do lote
    // depois de paga (parcelaX_pago_em not null), sem precisar de controle
    // de mês de competência. As duas parcelas são FONTES SEPARADAS porque
    // são pagas em datas diferentes (1ª até 30/11, 2ª até 20/12) e podem
    // entrar em lotes distintos.
    const decimo13P1PorNome: Record<string, number> = {};
    const decimo13P1IdPorNome: Record<string, number> = {};
    const decimo13P2PorNome: Record<string, number> = {};
    const decimo13P2IdPorNome: Record<string, number> = {};
    // Pensão alimentícia descontada (pensao_parcela1/2, desde 2026-12-05): o
    // lote paga parcela − pensão; o beneficiário recebe pela OP própria.
    const notaPensao13P1PorNome: Record<string, string> = {};
    const notaPensao13P2PorNome: Record<string, string> = {};
    if (fontes.includes('DECIMO_TERCEIRO_P1') || fontes.includes('DECIMO_TERCEIRO_P2')) {
      // select('*'): as colunas pensao_* só existem depois do SQL da pensão.
      const { data: linhas13 } = await db.from('folha_decimo_terceiro').select('*');
      (linhas13 || []).forEach(l => {
        const pensao1 = Number(l.pensao_parcela1 || 0), pensao2 = Number(l.pensao_parcela2 || 0);
        // Parcela zerada nunca entra no lote (fechamentos de antes da trava).
        // Paga ou já no banco (enviada pela API, aguardando o Itaú) também não.
        if (fontes.includes('DECIMO_TERCEIRO_P1') && !l.parcela1_pago_em && !l.parcela1_enviado_em && Number(l.parcela1_valor) > 0) {
          decimo13P1PorNome[l.funcionario_nome] = Math.round((Number(l.parcela1_valor || 0) - pensao1) * 100) / 100;
          if (pensao1 > 0) notaPensao13P1PorNome[l.funcionario_nome] = `⚖️ Pensão alimentícia descontada: ${brlPensao(pensao1)} (paga por OP ao beneficiário)`;
          decimo13P1IdPorNome[l.funcionario_nome] = l.id;
        }
        if (fontes.includes('DECIMO_TERCEIRO_P2') && !l.parcela2_pago_em && !l.parcela2_enviado_em && Number(l.parcela2_valor) > 0) {
          decimo13P2PorNome[l.funcionario_nome] = Math.round((Number(l.parcela2_valor || 0) - pensao2) * 100) / 100;
          if (pensao2 > 0) notaPensao13P2PorNome[l.funcionario_nome] = `⚖️ Pensão alimentícia descontada: ${brlPensao(pensao2)} (paga por OP ao beneficiário)`;
          decimo13P2IdPorNome[l.funcionario_nome] = l.id;
        }
      });
    }

    // FÉRIAS (EMPRESA) — pagamento fechado em /admin/rh/ferias-afastamentos
    // (folha_ferias.pag_*). Mesmo tratamento do 13º: não escopado por mês,
    // some do lote depois de pago (pago_em). Com mais de um período fechado e
    // em aberto pro mesmo funcionário, entra o de gozo mais antigo; o outro
    // vem no lote seguinte.
    // Lido também quando só "Férias (contabilidade)" está marcada: quem tem
    // férias pela empresa não recebe o recibo da contabilidade à parte (ver
    // feriasViaEmpresa mais abaixo).
    const feriasEmpresaPorNome: Record<string, number> = {};
    const feriasEmpresaIdPorNome: Record<string, number> = {};
    const notaPensaoFeriasPorNome: Record<string, string> = {};
    if (fontes.includes('FERIAS_EMPRESA') || fontes.includes('FERIAS')) {
      // select('*'): pag_valor_pensao só existe depois do SQL da pensão.
      const { data: periodosPagos } = await db.from('folha_ferias')
        .select('*')
        .not('pag_fechado_em', 'is', null).is('pago_em', null).gt('pag_valor_total', 0)
        .order('data_inicio_gozo');
      (periodosPagos || []).forEach(p => {
        // No banco (lote PIX aceito, aguardando o Itaú) também fica de fora.
        if (p.pag_enviado_em) return;
        if (feriasEmpresaIdPorNome[p.funcionario_nome] !== undefined) return;
        const pensao = Number(p.pag_valor_pensao || 0);
        feriasEmpresaPorNome[p.funcionario_nome] = Math.round((Number(p.pag_valor_total) - pensao) * 100) / 100;
        feriasEmpresaIdPorNome[p.funcionario_nome] = p.id;
        if (pensao > 0) notaPensaoFeriasPorNome[p.funcionario_nome] = `⚖️ Pensão alimentícia descontada: ${brlPensao(pensao)} (paga por OP ao beneficiário)`;
      });
    }

    // ORDEM DE PAGAMENTO — OPs pendentes de baixa (status='PENDENTE'), pra
    // entrarem no mesmo lote bancário das folhas. Diferente das demais
    // fontes, cada OP é um favorecido isolado (não um funcionário) e não
    // combina com as outras pelo nome — por isso é tratada fora do mecanismo
    // de "nomes" abaixo e vira item de lote diretamente mais adiante. Também
    // não é escopada pelo mês de competência selecionado, mesmo critério já
    // usado pra RESCISAO. pago_em is null: exclui quem já foi enviado com
    // sucesso pela API num lote anterior (ver enviarLoteAoBancoAction) —
    // mesmo sem status='PAGO' ainda (isso exige confirmação humana), não
    // pode reaparecer aqui e ser enviado de novo, senão paga em dobro.
    let opsPendentes: { id: string; numero_op: number; empresa_id: number | null; empresa_recebedora: string; cnpj_cpf_recebedora: string; tipo_pagamento: string; chave_pix: string; dados_pagamento: string; total_geral: number; data_vencimento: string | null; banco_codigo: string | null; banco_agencia: string | null; banco_conta: string | null; banco_tipo: string | null }[] = [];
    if (fontes.includes('OP')) {
      const { data: ops } = await db.from('op_ordens_pagamento')
        .select('id, numero_op, empresa_id, empresa_recebedora, cnpj_cpf_recebedora, tipo_pagamento, chave_pix, dados_pagamento, total_geral, data_vencimento, banco_codigo, banco_agencia, banco_conta, banco_tipo')
        .eq('status', 'PENDENTE').is('pago_em', null);
      // OP de sublocação aguardando a cobrança do fornecedor não entra no lote
      // até o Financeiro conferir (2026-12-16). Antes do SQL a coluna não existe.
      const { data: aguardando, error: eAg } = await db.from('op_ordens_pagamento').select('id').eq('status', 'PENDENTE').eq('aguardando_cobranca', true);
      const bloqueadas = new Set(eAg ? [] : (aguardando || []).map(o => o.id as string));
      opsPendentes = (ops || []).filter(o => !bloqueadas.has(o.id));
    }

    // CONTAS A PAGAR (P2S) — mesmo tratamento de item isolado da OP (não
    // combina por nome, não é escopada pelo mês de competência, pago_em is
    // null evita reenvio/pagamento em dobro). "Em aberto" aqui é só
    // quitado=false — o pedido do usuário era literalmente esse (excluir
    // quitadas), sem outro critério de situação. O corte por vencimento (só
    // trazer contas até a "Data de pagamento" escolhida) acontece no CLIENTE,
    // igual já é feito pra OP — ver dentroDoFiltroData em
    // app/admin/financeiro/rh/page.tsx.
    let contasPagarPendentes: { id: number; descricao: string | null; fornecedor: string | null; centro: string | null; valor: number | null; valor_pago: number | null; data_vencimento: string | null; documento_fornecedor: string | null; pix_tipo: string | null; pix_chave: string | null; banco_codigo: string | null; banco_agencia: string | null; banco_conta: string | null; banco_tipo: string | null; boleto_linha?: string | null }[] = [];
    if (fontes.includes('CONTAS_PAGAR')) {
      const COLUNAS_CP = 'id, descricao, fornecedor, centro, valor, valor_pago, data_vencimento, documento_fornecedor, pix_tipo, pix_chave, banco_codigo, banco_agencia, banco_conta, banco_tipo';
      // boleto_linha vem de .sql/Pendentes/contas_pagar_boleto_linha.sql —
      // enquanto o SQL não roda, a coluna não existe e a consulta cai pra
      // versão sem ela (as contas continuam aparecendo, só sem boleto).
      const consultarContas = (colunas: string) => db.from('financeiro_contas_pagar')
        .select(colunas).eq('quitado', false).is('pago_em', null) as unknown as Promise<{ data: typeof contasPagarPendentes | null; error: { message?: string } | null }>;
      const comBoleto = await consultarContas(COLUNAS_CP + ', boleto_linha');
      const contas = comBoleto.error && /boleto_linha/.test(comBoleto.error.message || '')
        ? (await consultarContas(COLUNAS_CP)).data
        : comBoleto.data;
      // Conta cuja Descricao cita "OP: <número>" (ou "#<número>") nasceu de
      // uma Ordem de Pagamento nossa (ver criarContaPagarParaOP) — já tem
      // caminho próprio de pagamento pela fonte 'OP' (ou pela conciliação
      // automática em conciliarOpsComContasPagarAction). Oferecer ela
      // TAMBÉM aqui deixa fácil pagar a mesma obrigação duas vezes por
      // fontes diferentes — foi exatamente o que causou um PIX de R$900
      // enviado por engano em produção (2026-09-22, ver
      // project_lote_contas_pagar_envio_bugs.md). Mesmo padrão de
      // reconhecimento usado em conciliarOpsComContasPagarAction (ops/actions.ts).
      const PADRAO_OP_DESCRICAO = /(?:OP\s*:\s*|#)\d+/i;
      contasPagarPendentes = (contas || []).filter(c => !PADRAO_OP_DESCRICAO.test(c.descricao || ''));
    }

    const valoresAdiant = payload.valoresAdiantamento || {};
    const valoresPagto = payload.valoresPagamento || {};
    const valoresDecimoTerceiro = payload.valoresDecimoTerceiro || {};
    const valoresFerias = payload.valoresFerias || {};
    const valoresRescisaoContab = payload.valoresRescisaoContabilidade || {};

    // União dos nomes de todas as fontes selecionadas
    const nomes = new Set<string>();
    if (fontes.includes('FOLHA')) Object.keys(folhaPorNome).forEach(n => nomes.add(n));
    if (fontes.includes('ADIANTAMENTO')) {
      temAdiantamento.forEach(n => nomes.add(n));
      Object.keys(adiantFichaPorNome).forEach(n => nomes.add(n));
    }
    if (fontes.includes('PAGAMENTO')) temPagamento.forEach(n => nomes.add(n));
    if (fontes.includes('BENEFICIOS')) Object.keys(beneficiosPorNome).forEach(n => nomes.add(n));
    if (fontes.includes('DECIMO_TERCEIRO')) temDecimoTerceiro.forEach(n => nomes.add(n));
    if (fontes.includes('DECIMO_TERCEIRO_P1')) Object.keys(decimo13P1PorNome).forEach(n => nomes.add(n));
    if (fontes.includes('DECIMO_TERCEIRO_P2')) Object.keys(decimo13P2PorNome).forEach(n => nomes.add(n));
    if (fontes.includes('FERIAS_EMPRESA')) Object.keys(feriasEmpresaPorNome).forEach(n => nomes.add(n));
    if (fontes.includes('FERIAS')) temFerias.forEach(n => nomes.add(n));
    if (fontes.includes('RESCISAO')) Object.keys(rescisaoPorNome).forEach(n => nomes.add(n));
    if (fontes.includes('RESCISAO_CONTABILIDADE')) temRescisaoContabilidade.forEach(n => nomes.add(n));

    // Dados bancários + valor de adiantamento da ficha
    const { data: funcs } = await db.from('folha_funcionarios')
      .select('nome_completo, cpf, empresa_id, valor_adiantamento, banco_codigo, banco_agencia, banco_conta, banco_tipo, pix_tipo, pix_chave, ativo, data_desligamento')
      .in('nome_completo', Array.from(nomes));
    const bancoPorNome: Record<string, any> = {};
    const empresaPorNomeFunc: Record<string, number | null> = {};
    const dadosElegibilidadePorNome: Record<string, { ativo: boolean; deslig: string | null }> = {};
    (funcs || []).forEach(f => {
      bancoPorNome[f.nome_completo] = f;
      empresaPorNomeFunc[f.nome_completo] = f.empresa_id;
      dadosElegibilidadePorNome[f.nome_completo] = { ativo: f.ativo !== false, deslig: f.data_desligamento };
    });
    // Elegível pra receber fontes ligadas ao mês corrente (fechamento, 13º,
    // férias, pagamento, adiantamento por documento): ativo, OU inativo mas
    // com desligamento dentro/depois do mês de referência (ex.: saiu no meio
    // do mês em que ainda tem pagamento pendente). Mesma régua já usada em
    // calcularBeneficiosMes (actions-beneficios.ts), pra não pagar de novo
    // quem já foi desligado antes do mês do lote. RESCISÃO é o oposto por
    // natureza (só existe pra quem JÁ foi desligado) e por isso não passa por
    // este filtro; OP/CONTAS_PAGAR não são funcionários, também não passam.
    const elegivelNoMes = (nome: string): boolean => {
      const d = dadosElegibilidadePorNome[nome];
      if (!d) return true; // sem ficha achada (não deveria ocorrer, já que veio de nomes ligados a funcs) — não bloqueia
      if (d.ativo) return true;
      return !!(d.deslig && d.deslig.slice(0, 7) >= mesReferencia);
    };

    // Filtro de empresa: um lote só pode incluir funcionários das empresas
    // que o usuário logado enxerga (senão um usuário só-Rentech poderia
    // montar/pagar um lote com funcionários da AlfaLight).
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (empresasPermitidas) {
      Array.from(nomes).forEach(nome => {
        if (!empresaPermitida(empresasPermitidas, empresaPorNomeFunc[nome])) nomes.delete(nome);
      });
      opsPendentes = opsPendentes.filter(op => empresaPermitida(empresasPermitidas, op.empresa_id));
    }

    // Empresa escolhida na tela ANTES de montar o lote — não é um filtro de
    // exibição, restringe de fato quem entra. Revalidada aqui contra o que o
    // usuário realmente pode ver, nunca confiando cegamente no valor do payload.
    if (payload.empresaId) {
      if (!empresaPermitida(empresasPermitidas, payload.empresaId)) {
        return { ok: false, erro: 'Você não tem permissão para montar um lote para esta empresa.' };
      }
      Array.from(nomes).forEach(nome => {
        if (empresaPorNomeFunc[nome] != null && empresaPorNomeFunc[nome] !== payload.empresaId) nomes.delete(nome);
      });
      opsPendentes = opsPendentes.filter(op => op.empresa_id == null || op.empresa_id === payload.empresaId);
    }

    let fontesResolvidas: Record<string, { recebeFechamento: boolean; recebeHolerite: boolean }> = {};
    try {
      fontesResolvidas = await resolverFontesPagamento(db, Array.from(nomes));
    } catch (e) {
      fontesResolvidas = {};
    }

    // FÉRIAS: contabilidade × empresa (pedido do usuário, 2026-12-03). O lote
    // segue a aba Pagamento de /admin/rh/ferias-afastamentos, que classifica
    // pelo Modelo de Contrato (mesma regra de painelPagamentoFeriasAction):
    // "Recebe Férias pela empresa" + "Recebe fechamento" = Via Empresa — só
    // empresa OU holerite + contrato, cujo valor é CHEIO —, então paga só
    // "Férias (empresa)"; o recibo da contabilidade nunca entra à parte, senão
    // paga em dobro. Só holerite = Via Contabilidade = "Férias (contabilidade)".
    const feriasViaEmpresa = new Set<string>();
    if (fontes.includes('FERIAS') && nomes.size > 0) {
      const [{ data: regrasFerias }, { data: contratosFerias }] = await Promise.all([
        db.from('folha_parametros').select('*'),
        db.from('folha_funcionarios').select('nome_completo, tipo_contrato').in('nome_completo', Array.from(nomes)),
      ]);
      const regrasEmpresa = new Set((regrasFerias || []).filter((r: any) => r.ferias_pela_empresa === true && r.recebe_fechamento !== false).map((r: any) => r.nome_regra));
      (contratosFerias || []).forEach((f: any) => { if (regrasEmpresa.has(f.tipo_contrato)) feriasViaEmpresa.add(f.nome_completo); });
    }

    const rotuloFonte: Record<FonteLote, string> = {
      FOLHA: 'Nossa folha', ADIANTAMENTO: 'Adiantamento',
      PAGAMENTO: 'Pagamento', BENEFICIOS: 'Benefícios',
      DECIMO_TERCEIRO: '13º Salário (contabilidade)', FERIAS: 'Férias (contabilidade)',
      DECIMO_TERCEIRO_P1: '13º Integral — 1ª Parcela', DECIMO_TERCEIRO_P2: '13º Integral — 2ª Parcela',
      FERIAS_EMPRESA: 'Férias (empresa)',
      RESCISAO_CONTABILIDADE: 'Rescisão (contabilidade)', RESCISAO: 'Rescisão',
      OP: 'Ordem de Pagamento', CONTAS_PAGAR: 'Contas a Pagar (P2S)'
    };

    // ==========================================================================
    // LOTES JÁ GERADOS NO MESMO PERÍODO — pedido do usuário (2026-09-21):
    // remontar o lote pro mesmo mês/fonte/funcionário NÃO é bloqueado (pode
    // ser uma correção legítima, ex.: um item ficou de fora por engano), mas
    // o item nasce com um AVISO e DESMARCADO por padrão — reduz o risco de
    // reenviar/pagar em dobro por distração, sem travar quem realmente
    // precisa gerar de novo. Só conta lote ATIVO (ativo !== false, igual ao
    // "ativo ?? true" já usado em listarLotesAction) — um lote marcado
    // "Inativo" na tela deixa de valer como "já gerado".
    // ==========================================================================
    const loteExistentePorChave = new Map<string, { loteId: number; nomeLote: string | null }>();
    {
      const { data: lotesDoMes } = await db.from('financeiro_lotes_pagamento')
        .select('id, nome_lote, itens')
        .eq('mes_referencia', mesReferencia)
        .or('ativo.is.null,ativo.eq.true');
      (lotesDoMes || []).forEach(l => {
        const itensLote = Array.isArray(l.itens) ? l.itens : [];
        itensLote.forEach((it: any) => {
          if (!it?.funcionario_nome || !it?.fonte) return;
          loteExistentePorChave.set(`${it.funcionario_nome}::${it.fonte}`, { loteId: l.id, nomeLote: l.nome_lote });
        });
      });
    }

    // ==========================================================================
    // BÔNUS/DESCONTOS INTERNOS DE QUEM NÃO TEM FECHAMENTO PRÓPRIO — quem não
    // recebe nossa folha (recebeFechamento=false, ex.: contrato "só
    // documental") é pago pelo valor lido do holerite da contabilidade; os
    // bônus/descontos lançados em /admin/rh/holerite nunca entram nesse valor.
    // Caso real (2026-10-26): multa da Katia (09/2026, R$ 140) paga cheia no
    // lote #62. Não muda o valor nem desmarca — só avisa no item de PAGAMENTO,
    // pra conferir se a contabilidade incluiu antes de pagar. Mesma regra de
    // "ativo no mês" de montarDadosHolerite (holerite/page.tsx).
    // ==========================================================================
    const avisoLancamentosPorNome: Record<string, string> = {};
    {
      const semFechamento = Array.from(nomes).filter(n => fontesResolvidas[n]?.recebeFechamento === false);
      if (fontes.includes('PAGAMENTO') && semFechamento.length > 0) {
        const mesFimParcelado = (inicio: string, parcelas: number) => {
          if (!inicio || parcelas < 1) return inicio;
          const [ano, mes] = inicio.split('-').map(Number);
          const fim = new Date(ano, (mes - 1) + (parcelas - 1), 1);
          return `${fim.getFullYear()}-${String(fim.getMonth() + 1).padStart(2, '0')}`;
        };
        const brl = formatarMoeda;
        const [{ data: descs }, { data: bonus }] = await Promise.all([
          db.from('folha_descontos').select('funcionario_nome, descricao, tipo, parcelas, mes_inicio, mes_fim, valor_parcela').in('funcionario_nome', semFechamento),
          db.from('folha_bonus').select('funcionario_nome, descricao, recorrencia, mes_referencia, mes_fim, valor').in('funcionario_nome', semFechamento),
        ]);
        const partesPorNome: Record<string, string[]> = {};
        (descs || []).forEach(d => {
          if (!d.mes_inicio || mesReferencia < d.mes_inicio) return;
          const ativo = d.tipo === 'FIXO'
            ? (!d.mes_fim || d.mes_fim === '2099-12' || mesReferencia <= d.mes_fim)
            : mesReferencia <= (d.parcelas > 0 ? mesFimParcelado(d.mes_inicio, d.parcelas) : d.mes_fim);
          if (ativo) (partesPorNome[d.funcionario_nome] ??= []).push(`desconto "${d.descricao}" −${brl(d.valor_parcela)}`);
        });
        (bonus || []).forEach(b => {
          const ativo = b.recorrencia === 'MENSAL' ? (!b.mes_fim || mesReferencia <= b.mes_fim) : b.mes_referencia === mesReferencia;
          if (ativo) (partesPorNome[b.funcionario_nome] ??= []).push(`bônus "${b.descricao}" +${brl(b.valor)}`);
        });
        Object.entries(partesPorNome).forEach(([nome, partes]) => {
          avisoLancamentosPorNome[nome] = `Lançado no sistema p/ este mês: ${partes.join('; ')} — NÃO é aplicado automaticamente (holerite vem da contabilidade). Confira se a contabilidade incluiu antes de pagar.`;
        });
      }
    }

    const itens: any[] = [];
    Array.from(nomes).sort((a, b) => a.localeCompare(b)).forEach(nome => {
      const b = bancoPorNome[nome] || {};
      const temPix = !!(b.pix_tipo && b.pix_chave);
      const temConta = !!(b.banco_codigo && b.banco_agencia && b.banco_conta);
      const metodo = temPix ? 'PIX' : temConta ? 'TED' : 'SEM_DADOS';
      const bancoInfo = {
        cpf: b.cpf || '', metodo,
        pix_tipo: b.pix_tipo || null, pix_chave: b.pix_chave || null,
        banco_codigo: b.banco_codigo || null, banco_agencia: b.banco_agencia || null,
        banco_conta: b.banco_conta || null, banco_tipo: b.banco_tipo || null
      };
      // Formato suspeito na ficha do funcionário (chave PIX mal digitada,
      // CPF com dígito errado etc.) já nasce sinalizado no grid, sem esperar
      // o usuário tentar enviar pra só então descobrir — ver
      // validarDadosPagamentoItem no topo do arquivo.
      const alertaDados = metodo === 'SEM_DADOS' ? null : validarDadosPagamentoItem({ funcionario_nome: nome, ...bancoInfo });

      const resolvido = fontesResolvidas[nome] || { recebeFechamento: true, recebeHolerite: true };
      const entradas: { fonte: FonteLote; valor: number; temDoc?: boolean; origem?: string; rescisaoId?: number; decimoTerceiroId?: number; feriasId?: number; alerta?: string | null; obs?: string | null }[] = [];

      if (fontes.includes('FOLHA') && resolvido.recebeFechamento && folhaPorNome[nome] !== undefined && elegivelNoMes(nome)) {
        entradas.push({ fonte: 'FOLHA', valor: folhaPorNome[nome] });
      }

      if (fontes.includes('ADIANTAMENTO')) {
        const daFicha = adiantFichaPorNome[nome];
        if (daFicha !== undefined && daFicha > 0) {
          // Já vem só de funcionário ativo (query filtra .eq('ativo', true)
          // na origem, ver acima) — não precisa checar elegivelNoMes de novo.
          entradas.push({ fonte: 'ADIANTAMENTO', valor: daFicha, temDoc: false, origem: 'FICHA', obs: notaAdiantFeriasPorNome[nome] || null });
        } else if (temAdiantamento.has(nome) && elegivelNoMes(nome)) {
          const valor = valoresAdiant[nome] ?? valorOcrAdiantPorNome[nome] ?? 0;
          entradas.push({ fonte: 'ADIANTAMENTO', valor, temDoc: true, origem: 'OCR' });
        }
      }

      if (fontes.includes('PAGAMENTO') && resolvido.recebeHolerite && temPagamento.has(nome) && elegivelNoMes(nome)) {
        const valor = valoresPagto[nome] ?? valorOcrPagtoPorNome[nome] ?? 0;
        entradas.push({ fonte: 'PAGAMENTO', valor, temDoc: true });
      }
      if (fontes.includes('BENEFICIOS') && beneficiosPorNome[nome] !== undefined) {
        entradas.push({ fonte: 'BENEFICIOS', valor: beneficiosPorNome[nome] });
      }
      if (fontes.includes('DECIMO_TERCEIRO') && resolvido.recebeHolerite && temDecimoTerceiro.has(nome) && elegivelNoMes(nome)) {
        const valor = valoresDecimoTerceiro[nome] ?? valorOcrDecimoTerceiroPorNome[nome] ?? 0;
        entradas.push({ fonte: 'DECIMO_TERCEIRO', valor, temDoc: true });
      }
      const pagaFeriasEmpresaAqui = fontes.includes('FERIAS_EMPRESA') && feriasEmpresaPorNome[nome] !== undefined;
      if (fontes.includes('FERIAS') && resolvido.recebeHolerite && temFerias.has(nome) && elegivelNoMes(nome)) {
        const valor = valoresFerias[nome] ?? valorOcrFeriasPorNome[nome] ?? 0;
        if (!feriasViaEmpresa.has(nome)) {
          entradas.push({ fonte: 'FERIAS', valor, temDoc: true });
        } else if (!pagaFeriasEmpresaAqui) {
          // Via Empresa sem o item da empresa neste lote: aparece bloqueado,
          // dizendo o que falta, para não passar despercebido nem ser pago.
          entradas.push({
            fonte: 'FERIAS', valor, temDoc: true,
            alerta: feriasEmpresaPorNome[nome] !== undefined
              ? 'Férias pela empresa: este recibo da contabilidade não é pago à parte. Marque a fonte "Férias (empresa)" para pagar o valor fechado na aba Pagamento.'
              : 'Férias pela empresa: este recibo da contabilidade não é pago à parte. Feche o pagamento em Férias e Afastamentos → Pagamento e pague pela fonte "Férias (empresa)".'
          });
        }
        // Via Empresa com "Férias (empresa)" no lote: só ela entra (ver obs abaixo).
      }
      // 13º Integral — não passa por recebeFechamento/recebeHolerite (é um
      // cálculo nosso, não um documento da contabilidade) nem por
      // elegivelNoMes (não é escopado por mês de competência).
      if (fontes.includes('DECIMO_TERCEIRO_P1') && decimo13P1PorNome[nome] !== undefined) {
        entradas.push({ fonte: 'DECIMO_TERCEIRO_P1', valor: decimo13P1PorNome[nome], decimoTerceiroId: decimo13P1IdPorNome[nome], obs: notaPensao13P1PorNome[nome] || null });
      }
      if (fontes.includes('DECIMO_TERCEIRO_P2') && decimo13P2PorNome[nome] !== undefined) {
        entradas.push({ fonte: 'DECIMO_TERCEIRO_P2', valor: decimo13P2PorNome[nome], decimoTerceiroId: decimo13P2IdPorNome[nome], obs: notaPensao13P2PorNome[nome] || null });
      }
      // Férias (empresa) — mesmo raciocínio do 13º Integral acima.
      if (pagaFeriasEmpresaAqui) {
        const reciboContabFora = fontes.includes('FERIAS') && feriasViaEmpresa.has(nome) && temFerias.has(nome);
        entradas.push({
          fonte: 'FERIAS_EMPRESA', valor: feriasEmpresaPorNome[nome], feriasId: feriasEmpresaIdPorNome[nome],
          obs: [reciboContabFora ? 'Férias pela empresa: o recibo da contabilidade não entra à parte (valor já cheio).' : null, notaPensaoFeriasPorNome[nome] || null].filter(Boolean).join(' ') || null
        });
      }
      // RESCISÃO não passa pela hierarquia recebeFechamento/recebeHolerite —
      // a elegibilidade já foi fixada em tipo_folha='PROPRIO' no momento em
      // que a rescisão foi criada (ver actions-rescisao.ts).
      if (fontes.includes('RESCISAO') && rescisaoPorNome[nome] !== undefined) {
        const idRescisao = rescisaoIdPorNome[nome];
        const opExistente = opPorRescisaoId[idRescisao];
        const alertaOp = opExistente ? `Já existe a OP #${opExistente.numero_op} (${opExistente.status}) para esta rescisão — reprove-a em /admin/financeiro/ops antes de pagar por aqui, senão paga em dobro.` : null;
        entradas.push({ fonte: 'RESCISAO', valor: rescisaoPorNome[nome], rescisaoId: idRescisao, alerta: alertaOp });
      }
      // RESCISÃO DA CONTABILIDADE (recibo próprio dela, lido por OCR) — mesmo
      // caso da RESCISAO acima: por natureza é sempre de alguém já desligado,
      // então também não passa por elegivelNoMes nem pela hierarquia de
      // recebeFechamento/recebeHolerite. Pedido do usuário 2026-09-18: quando
      // o funcionário tem NOSSA rescisão calculada (fonte RESCISAO) E também
      // um recibo separado vindo da contabilidade, os dois entram como itens
      // distintos no mesmo lote (não se combinam num valor só).
      // Só aparece enquanto a rescisão do funcionário ainda está em aberto
      // (rescisaoPorNome[nome] !== undefined — mesma consulta HOMOLOGADA/
      // pago_em null acima). folha_documentos_contabeis não tem seu próprio
      // pago_em pra marcar "este recibo já foi pago"; sem essa checagem o
      // item reapareceria pra sempre em qualquer lote futuro, mesmo depois
      // de pago, já que a consulta não é mais escopada por mês.
      if (fontes.includes('RESCISAO_CONTABILIDADE') && temRescisaoContabilidade.has(nome) && rescisaoPorNome[nome] !== undefined) {
        const valor = valoresRescisaoContab[nome] ?? valorOcrRescisaoContabPorNome[nome] ?? 0;
        entradas.push({ fonte: 'RESCISAO_CONTABILIDADE', valor, temDoc: true });
      }

      entradas.forEach(e => {
        // Alerta específico da entrada (ex.: RESCISAO com OP já existente)
        // prevalece sobre o alerta genérico de dados bancários — os dois
        // motivos nunca se combinam num item só, mas ambos bloqueiam "pronto".
        const alertaFinal = e.alerta ?? alertaDados;
        const loteExistente = loteExistentePorChave.get(`${nome}::${e.fonte}`);
        const avisoLoteExistente = loteExistente
          ? `Já existe um lote gerado para ${rotuloFonte[e.fonte]} neste período (${loteExistente.nomeLote ? `"${loteExistente.nomeLote}"` : `lote #${loteExistente.loteId}`}) — confira antes de marcar de novo, para não pagar em dobro.`
          : null;
        itens.push({
          funcionario_nome: nome,
          empresa_id: empresaPorNomeFunc[nome] ?? null,
          fonte: e.fonte,
          fonte_rotulo: rotuloFonte[e.fonte],
          temDoc: e.temDoc || false,
          origem: e.origem || null,
          // Observação só de leitura (ex.: adiantamento proporcional às férias).
          obs: e.obs || null,
          rescisaoId: e.rescisaoId || null,
          decimoTerceiroId: e.decimoTerceiroId || null,
          feriasId: e.feriasId || null,
          // Holerite do 13º (contabilidade) que este item paga — a baixa
          // depois do "Efetuado" do Itaú usa isto (app/lib/baixa13Lote.ts).
          documentoContabilRef: e.fonte === 'DECIMO_TERCEIRO' ? ref13Contabilidade : null,
          opId: null,
          contaPagarId: null,
          nota: null,
          alerta: alertaFinal,
          avisoLoteExistente,
          avisoLancamentosInternos: e.fonte === 'PAGAMENTO' ? (avisoLancamentosPorNome[nome] ?? null) : null,
          dataPagamento: null,
          valor: e.valor,
          ...bancoInfo,
          // Nasce desmarcado quando já existe lote (evita pagar em dobro por
          // distração), mas continua CLICÁVEL — diferente de `alerta`, que
          // desabilita o checkbox: aqui é só um aviso, não um bloqueio.
          pronto: (temPix || temConta) && e.valor > 0 && !alertaFinal && !loteExistente
        });
      });
    });

    // ORDEM DE PAGAMENTO — cada OP vira um item isolado (não passa pelo
    // mecanismo de "nomes" acima, que serve pra combinar FOLHA/ADIANTAMENTO/
    // etc. do MESMO funcionário). tipo_pagamento/chave_pix/dados_pagamento
    // seguem o modelo de op_ordens_pagamento (ver app/admin/op/nova/page.tsx):
    // chave_pix guarda o TIPO da chave (CELULAR/EMAIL/CPF-CNPJ/ALEATÓRIO) e
    // dados_pagamento guarda o VALOR de fato (chave Pix, boleto ou
    // agência/conta em texto livre) — nomes invertidos em relação ao
    // ItemLote de funcionário, onde pix_chave é o valor.
    opsPendentes.forEach(op => {
      const ehPix = String(op.tipo_pagamento || '').toUpperCase() === 'PIX' && !!String(op.dados_pagamento || '').trim();
      // TRANSFERÊNCIA com banco/agência/conta preenchidos (ver /admin/op/nova)
      // entra no lote pela mesma via de funcionário com TED (banco_codigo +
      // banco_agencia + banco_conta) — enviarLoteAoBancoAction e a exportação
      // CNAB já sabem lidar com isso, sem precisar saber que veio de uma OP.
      const ehTed = !ehPix && !!(op.banco_codigo && op.banco_agencia && op.banco_conta);
      // BOLETO com linha digitável legível nos dados de pagamento: não vai
      // pela API (que só aceita Pix), e sim pelo arquivo "SISPAG Itaú
      // (Boletos)" da tela do lote — ver app/lib/sispagBoletos.ts.
      const leituraBoleto = !ehPix && !ehTed && String(op.tipo_pagamento || '').toUpperCase() === 'BOLETO'
        ? extrairBoletos(op.dados_pagamento) : null;
      const ehBoleto = !!leituraBoleto && (leituraBoleto.boletos.length > 0 || leituraBoleto.trechosNaoLidos.length > 0);
      const metodo = ehPix ? 'PIX' : ehTed ? 'TED' : ehBoleto ? 'BOLETO' : 'SEM_DADOS';
      const valor = Number(op.total_geral || 0);
      const nomeOp = op.empresa_recebedora ? `${op.empresa_recebedora} — OP #${op.numero_op}` : `OP #${op.numero_op}`;
      const alertaDadosOp = metodo === 'SEM_DADOS' ? null : metodo === 'BOLETO' ? validarBoletosItem({
        ...leituraBoleto!, valorTotal: valor, documentoFavorecido: op.cnpj_cpf_recebedora,
      }) : validarDadosPagamentoItem({
        funcionario_nome: nomeOp, metodo,
        pix_tipo: ehPix ? (op.chave_pix || null) : null, pix_chave: ehPix ? (op.dados_pagamento || null) : null,
        cpf: String(op.cnpj_cpf_recebedora || '').replace(/\D/g, ''),
        banco_codigo: ehTed ? op.banco_codigo : null, banco_agencia: ehTed ? op.banco_agencia : null, banco_conta: ehTed ? op.banco_conta : null,
      });
      itens.push({
        funcionario_nome: nomeOp,
        empresa_id: op.empresa_id ?? null,
        fonte: 'OP',
        fonte_rotulo: rotuloFonte.OP,
        temDoc: false,
        origem: null,
        rescisaoId: null,
        opId: op.id,
        contaPagarId: null,
        valor,
        cpf: String(op.cnpj_cpf_recebedora || '').replace(/\D/g, ''),
        metodo,
        pix_tipo: ehPix ? (op.chave_pix || null) : null,
        pix_chave: ehPix ? (op.dados_pagamento || null) : null,
        // Vencimento da OP: decide se ela entra no lote (dentroDoFiltroData na
        // tela). O pagamento sai na data do LOTE, não aqui — ver
        // enviarLoteAoBancoAction e a exportação CNAB (2026-12-12).
        dataPagamento: op.data_vencimento || null,
        banco_codigo: ehTed ? op.banco_codigo : null,
        banco_agencia: ehTed ? op.banco_agencia : null,
        banco_conta: ehTed ? op.banco_conta : null,
        banco_tipo: ehTed ? op.banco_tipo : null,
        // Só usado pra exibição quando não dá pra pagar automaticamente
        // (BOLETO, DINHEIRO, ou TRANSFERÊNCIA sem conta cadastrada) — mostra
        // ao usuário o que foi digitado na OP em vez do aviso genérico de
        // "sem dados bancários".
        nota: (!ehPix && !ehTed && !ehBoleto) ? [op.tipo_pagamento, op.dados_pagamento].filter(Boolean).join(': ') : null,
        boletos: ehBoleto ? leituraBoleto!.boletos : null,
        favorecido: op.empresa_recebedora || null,
        numeroOp: op.numero_op,
        alerta: alertaDadosOp,
        pronto: (ehPix || ehTed || ehBoleto) && valor > 0 && !alertaDadosOp
      });
    });

    // CONTAS A PAGAR (P2S) — cada conta também é um item isolado, igual OP.
    // documento_fornecedor/pix_*/banco_* vêm de financeiro_contas_pagar (só
    // preenchidos manualmente na própria tela do lote — ver
    // salvarDadosPagamentoContaPagarAction — porque o PrimeStart não traz
    // esse dado, ver comentário no .sql da migração). Valor é o SALDO em
    // aberto (valor - valor_pago), não o valor original, pra contas pagas
    // parcialmente.
    contasPagarPendentes.forEach(c => {
      const temPix = !!c.pix_chave;
      const temConta = !!(c.banco_codigo && c.banco_agencia && c.banco_conta);
      const leituraBoleto = !temPix && !temConta && c.boleto_linha ? extrairBoletos(c.boleto_linha) : null;
      const temBoleto = !!leituraBoleto && (leituraBoleto.boletos.length > 0 || leituraBoleto.trechosNaoLidos.length > 0);
      const metodo = temPix ? 'PIX' : temConta ? 'TED' : temBoleto ? 'BOLETO' : 'SEM_DADOS';
      const saldo = Number(c.valor || 0) - Number(c.valor_pago || 0);
      // "(#id)" no fim garante nome único por linha (chaveEdit no front é
      // funcionario_nome+fonte) — sem isso, duas contas do mesmo fornecedor
      // com a mesma descrição (ex.: "VALE REFEIÇÃO" de dois meses em aberto
      // ao mesmo tempo) colidiriam e o toggle/edição de uma mexeria nas duas.
      const nomeContaPagar = c.fornecedor ? `${c.fornecedor} — ${c.descricao || 'Conta a pagar'} (#${c.id})` : `${c.descricao || 'Conta a pagar'} (#${c.id})`;
      const alertaDadosCp = metodo === 'SEM_DADOS' ? null : metodo === 'BOLETO' ? validarBoletosItem({
        ...leituraBoleto!, valorTotal: saldo, documentoFavorecido: c.documento_fornecedor,
      }) : validarDadosPagamentoItem({
        funcionario_nome: nomeContaPagar, metodo,
        pix_tipo: temPix ? c.pix_tipo : null, pix_chave: temPix ? c.pix_chave : null,
        cpf: String(c.documento_fornecedor || '').replace(/\D/g, ''),
        banco_codigo: temConta ? c.banco_codigo : null, banco_agencia: temConta ? c.banco_agencia : null, banco_conta: temConta ? c.banco_conta : null,
      });
      itens.push({
        funcionario_nome: nomeContaPagar,
        empresa_id: payload.empresaId ?? null,
        fonte: 'CONTAS_PAGAR',
        fonte_rotulo: rotuloFonte.CONTAS_PAGAR,
        temDoc: false,
        origem: null,
        rescisaoId: null,
        opId: null,
        contaPagarId: c.id,
        valor: saldo,
        cpf: String(c.documento_fornecedor || '').replace(/\D/g, ''),
        metodo,
        pix_tipo: temPix ? c.pix_tipo : null,
        pix_chave: temPix ? c.pix_chave : null,
        // Vencimento da própria conta — mesmo papel de item.dataPagamento na
        // OP: só decide se ela entra no lote (dentroDoFiltroData); o
        // pagamento sai na data do LOTE (2026-12-12).
        dataPagamento: c.data_vencimento || null,
        banco_codigo: temConta ? c.banco_codigo : null,
        banco_agencia: temConta ? c.banco_agencia : null,
        banco_conta: temConta ? c.banco_conta : null,
        banco_tipo: temConta ? c.banco_tipo : null,
        nota: c.centro || null,
        boletos: temBoleto ? leituraBoleto!.boletos : null,
        boleto_linha: c.boleto_linha || null,
        favorecido: c.fornecedor || null,
        alerta: alertaDadosCp,
        pronto: (temPix || temConta || temBoleto) && saldo > 0 && !alertaDadosCp
      });
    });

    const semDados = itens.filter(i => i.metodo === 'SEM_DADOS').length;
    const semOcr = itens.filter(i => i.temDoc && i.valor <= 0).length;
    const valorTotal = itens.filter(i => i.pronto).reduce((s, i) => s + i.valor, 0);

    return {
      ok: true,
      info: {
        itens, semDados, semOcr, valorTotal, totalItens: itens.length,
        _debug: {
          fontesSelecionadas: fontes,
          qtdComAdiantFicha: Object.keys(adiantFichaPorNome).length,
          qtdComAdiantOcr: temAdiantamento.size,
          qtdNomesTotal: nomes.size,
          exemplosAdiantFicha: Object.entries(adiantFichaPorNome).slice(0, 3)
        },
        totaisPorFonte: {
          FOLHA: itens.filter(i => i.fonte === 'FOLHA').reduce((s, i) => s + i.valor, 0),
          ADIANTAMENTO: itens.filter(i => i.fonte === 'ADIANTAMENTO').reduce((s, i) => s + i.valor, 0),
          PAGAMENTO: itens.filter(i => i.fonte === 'PAGAMENTO').reduce((s, i) => s + i.valor, 0),
          BENEFICIOS: itens.filter(i => i.fonte === 'BENEFICIOS').reduce((s, i) => s + i.valor, 0),
          DECIMO_TERCEIRO: itens.filter(i => i.fonte === 'DECIMO_TERCEIRO').reduce((s, i) => s + i.valor, 0),
          DECIMO_TERCEIRO_P1: itens.filter(i => i.fonte === 'DECIMO_TERCEIRO_P1').reduce((s, i) => s + i.valor, 0),
          DECIMO_TERCEIRO_P2: itens.filter(i => i.fonte === 'DECIMO_TERCEIRO_P2').reduce((s, i) => s + i.valor, 0),
          FERIAS_EMPRESA: itens.filter(i => i.fonte === 'FERIAS_EMPRESA').reduce((s, i) => s + i.valor, 0),
          FERIAS: itens.filter(i => i.fonte === 'FERIAS').reduce((s, i) => s + i.valor, 0),
          RESCISAO_CONTABILIDADE: itens.filter(i => i.fonte === 'RESCISAO_CONTABILIDADE').reduce((s, i) => s + i.valor, 0),
          RESCISAO: itens.filter(i => i.fonte === 'RESCISAO').reduce((s, i) => s + i.valor, 0),
          OP: itens.filter(i => i.fonte === 'OP').reduce((s, i) => s + i.valor, 0),
          CONTAS_PAGAR: itens.filter(i => i.fonte === 'CONTAS_PAGAR').reduce((s, i) => s + i.valor, 0)
        }
      }
    };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// ELEGÍVEIS PARA "RESCISÃO (CONTABILIDADE)" em Separar Holerites — diferente
// dos elegíveis normais (ativos com recebe_holerite_contabilidade), aqui é
// justamente quem JÁ FOI desligado e tem uma rescisão NOSSA (folha_rescisoes,
// tipo_folha='PROPRIO') homologada e ainda não paga — mesmo critério da fonte
// RESCISAO acima. É o cenário descrito pelo usuário (2026-09-18): funcionário
// com rescisão calculada por nós E um recibo à parte vindo da contabilidade.
// ============================================================================
// Usada pelo Separar Holerites de /admin/rh/rescisao (o recibo de rescisão
// da contabilidade é importado lá desde 2026-12-03).
export async function listarElegiveisRescisaoContabilidadeAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, [ROTA, '/admin/rh/rescisao']);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { data: rescisoes } = await db.from('folha_rescisoes')
      .select('funcionario_nome, empresa_id')
      .eq('status', 'HOMOLOGADA').eq('tipo_folha', 'PROPRIO').is('pago_em', null);
    const nomes = Array.from(new Set(
      (rescisoes || [])
        .filter(r => empresaPermitida(empresasPermitidas, r.empresa_id))
        .map(r => r.funcionario_nome)
    )).sort((a, b) => a.localeCompare(b));
    return { ok: true, info: { elegiveis: nomes.map(nome_completo => ({ nome_completo, tipo_contrato: 'RESCISÃO' })) } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// OCR AWS TEXTRACT (SERVER-SIDE)
// Envia o PDF digitalizado diretamente para a AWS para leitura limpa e precisa.
// A chamada ao Textract em si vive em app/lib/textract.ts (compartilhada com
// o reconhecimento de funcionário em actions-documentos.ts).
// ============================================================================
export async function processarOcrAwsAction(
  pdfBase64: string, tipo: string, mesReferencia: string | undefined, funcionarioNome: string | undefined, accessToken: string
): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_OCR_DOCUMENTOS);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  try {
    const linhas = await extrairTextoPdf(pdfBase64);

    if (!linhas) {
      return { ok: false, erro: 'Nenhum texto detectado pela AWS.' };
    }

    const valor = extrairValorLiquido(linhas);

    if (valor != null) {

      // Persiste o valor lido no documento de origem, para que a próxima
      // montagem do lote (ou clique em "OCR") não precise reler este PDF.
      if (mesReferencia && funcionarioNome) {
        const db = supabaseAdmin();
        const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
        const { ref, ficha: func } = await resolverFicha(db, { funcionarioNome });
        if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
          return { ok: false, erro: 'Você não tem permissão para processar OCR deste funcionário.' };
        }
        await filtrarPorFuncionario(db.from('folha_documentos_contabeis')
          .update({ valor_ocr: valor, ocr_processado_em: new Date().toISOString() }), ref)
          .eq('mes_referencia', referenciaDocumento(mesReferencia, tipo))
          .eq('tipo', tipo);
      }

      return {
        ok: true,
        valor,
        _textoLido: linhas.substring(0, 500)
      };
    }

    return {
      ok: false,
      erro: 'Texto legível, mas o rótulo "Valor Líquido" não foi encontrado.',
      _textoLido: linhas.substring(0, 500)
    };

  } catch (error: any) {
    console.error("Erro na API da AWS:", error);
    return { ok: false, erro: 'Falha na comunicação com a AWS: ' + error.message };
  }
}

// Digitação manual do valor (fallback de quando o OCR automático falha —
// ver ocrFalhas na tela) precisa gravar em folha_documentos_contabeis.valor_ocr,
// a MESMA coluna que processarOcrAwsAction grava. Sem isso, o valor digitado
// só existia no estado local desta tela (bom o bastante pra montar o lote de
// pagamento aqui), mas /admin/rh/holerite (Prévia PDF / envio pra assinatura)
// lê valor_ocr direto do banco e continuava vendo null — o RH digitava o
// valor, via ele entrar no lote certinho, e mesmo assim a prévia do holerite
// dizia "ainda não foi lido (OCR)", porque de fato nunca tinha sido gravado.
// Só atualiza se já existir uma linha do documento (nome+mês+tipo) — se não
// existir (ex.: fonte sem PDF de contabilidade nenhum), não faz nada.
export async function salvarValorOcrManualAction(payload: {
  funcionarioId?: string | null; // ID da ficha (preferido)
  funcionarioNome: string;
  mesReferencia: string;
  tipo: 'ADIANTAMENTO' | 'HOLERITE_MENSAL' | 'DECIMO_TERCEIRO' | 'FERIAS' | 'RESCISAO_CONTABILIDADE';
  valor: number;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_OCR_DOCUMENTOS);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { ref, ficha: func } = await resolverFicha(db, { funcionarioId: payload.funcionarioId, funcionarioNome: payload.funcionarioNome });
    if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para editar o valor deste funcionário.' };
    }

    const { error } = await filtrarPorFuncionario(db.from('folha_documentos_contabeis')
      .update({ valor_ocr: payload.valor, ocr_processado_em: new Date().toISOString() }), ref)
      .eq('mes_referencia', referenciaDocumento(payload.mesReferencia, payload.tipo))
      .eq('tipo', payload.tipo);
    if (error) throw new Error(error.message);

    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// PDFs DA CONTABILIDADE
// Devolve as páginas dos holerites em base64 para o backend despachar pra AWS.
// Documentos que já têm valor_ocr salvo (leitura anterior) voltam em `cache`
// e não são baixados do Storage nem reenviados à AWS — só `forcar: true`
// (releitura manual) ignora o cache e baixa tudo de novo.
// ============================================================================
export async function listarPdfsContabilidadeAction(payload: {
  mesReferencia: string;
  tipo: 'ADIANTAMENTO' | 'HOLERITE_MENSAL' | 'DECIMO_TERCEIRO' | 'FERIAS' | 'RESCISAO_CONTABILIDADE';
  forcar?: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_OCR_DOCUMENTOS);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    let q = db
      .from('folha_documentos_contabeis')
      .select('funcionario_nome, tipo, storage_path, valor_ocr')
      .eq('mes_referencia', referenciaDocumento(payload.mesReferencia, payload.tipo))
      .eq('tipo', payload.tipo);
    if (empresasPermitidas) q = q.or(`empresa_id.is.null,empresa_id.in.(${empresasPermitidas.join(',') || '0'})`);
    const { data: docs } = await q;
    if (!docs?.length) return { ok: true, info: { pdfs: [], cache: [] } };

    const cache: { funcionario_nome: string; valor: number }[] = [];
    const pendentes = docs.filter(d => {
      if (!payload.forcar && d.valor_ocr != null) {
        cache.push({ funcionario_nome: d.funcionario_nome, valor: Number(d.valor_ocr) });
        return false;
      }
      return true;
    });

    const pdfs: { funcionario_nome: string; pdfBase64: string }[] = [];
    for (const d of pendentes) {
      const { data: blob } = await db.storage.from('documentos-folha').download(d.storage_path);
      if (!blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      pdfs.push({
        funcionario_nome: d.funcionario_nome,
        pdfBase64: Buffer.from(bytes).toString('base64')
      });
    }
    return { ok: true, info: { pdfs, cache } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// Resolve a empresa "de verdade" (do banco, não do que o item possa trazer no
// payload) de cada item de um lote, pra revalidar a permissão de empresa antes
// de gravar/enviar. Itens de funcionário (FOLHA/ADIANTAMENTO/etc.) resolvem
// via folha_funcionarios pelo nome; itens de OP resolvem via
// op_ordens_pagamento pelo opId — nomes de favorecido de OP não existem
// nessa tabela, então cairiam sempre em "sem restrição" se reaproveitassem a
// mesma busca por nome.
// ============================================================================
async function construirResolvedorEmpresa(db: any, itens: any[]): Promise<(item: any) => number | null> {
  const nomesFunc = Array.from(new Set(itens.filter(i => i.fonte !== 'OP' && i.fonte !== 'CONTAS_PAGAR').map(i => i.funcionario_nome)));
  const opIds = Array.from(new Set(itens.filter(i => i.fonte === 'OP').map(i => i.opId).filter((v: any): v is string => v != null)));

  const [{ data: funcsLote }, { data: opsLote }] = await Promise.all([
    nomesFunc.length > 0
      ? db.from('folha_funcionarios').select('nome_completo, empresa_id').in('nome_completo', nomesFunc)
      : Promise.resolve({ data: [] }),
    opIds.length > 0
      ? db.from('op_ordens_pagamento').select('id, empresa_id').in('id', opIds)
      : Promise.resolve({ data: [] }),
  ]);

  const empresaPorNome: Record<string, number | null> = {};
  (funcsLote || []).forEach((f: any) => { empresaPorNome[f.nome_completo] = f.empresa_id; });
  const empresaPorOpId: Record<string, number | null> = {};
  (opsLote || []).forEach((o: any) => { empresaPorOpId[o.id] = o.empresa_id; });

  return (item: any): number | null => {
    if (item.fonte === 'OP') return item.opId != null ? (empresaPorOpId[item.opId] ?? null) : null;
    // CONTAS_PAGAR não tem coluna de empresa própria pra re-resolver contra o
    // banco (ver comentário em montarLoteSalariosAction) — diferente das
    // demais fontes, que sempre re-checam contra uma fonte independente do
    // payload do cliente, aqui não existe essa fonte independente, então
    // confiamos no item.empresa_id já validado uma vez na montagem
    // (payload.empresaId contra empresaPermitida).
    if (item.fonte === 'CONTAS_PAGAR') return item.empresa_id ?? null;
    return empresaPorNome[item.funcionario_nome] ?? null;
  };
}

// ============================================================================
// SALVAR LOTE (histórico). Guarda o snapshot dos pagamentos escolhidos.
// ============================================================================
export async function salvarLoteAction(payload: {
  parceiro: string; mesReferencia: string; tipoLote: string;
  nomeLote?: string;
  dataPagamento?: string | null;
  itens: any[]; criadoPor: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const prontos = payload.itens.filter(i => i.pronto);
    if (prontos.length === 0) return { ok: false, erro: 'Nenhum pagamento pronto (com dados bancários) para incluir no lote.' };

    // Revalida no servidor a empresa de cada item — nunca confia no
    // empresa_id que possa ter vindo embutido no payload do cliente.
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (empresasPermitidas) {
      const resolverEmpresa = await construirResolvedorEmpresa(db, prontos);
      const foraDoEscopo = prontos.filter(i => !empresaPermitida(empresasPermitidas, resolverEmpresa(i)));
      if (foraDoEscopo.length > 0) {
        return { ok: false, erro: `Você não tem permissão para incluir no lote: ${foraDoEscopo.map(i => i.funcionario_nome).join(', ')}.` };
      }
    }

    const valorTotal = prontos.reduce((s, i) => s + Number(i.valor || 0), 0);

    // empresa_id do lote é derivado aqui, dos itens já validados acima — nunca
    // de um valor vindo do cliente. Só grava quando os itens são de UMA única
    // empresa (o normal, já que a tela exige escolher a empresa antes de
    // montar); se misturar empresas (ex.: admin com acesso a mais de uma) ou
    // não tiver empresa_id em nenhum item, fica NULL — mesmo critério de
    // "sem empresa definida" já usado no resto do sistema.
    const empresasDoLote = new Set(prontos.map(i => i.empresa_id).filter((v): v is number => v != null));
    const empresaIdLote = empresasDoLote.size === 1 ? [...empresasDoLote][0] : null;

    const { data, error } = await db.from('financeiro_lotes_pagamento').insert({
      parceiro: payload.parceiro,
      mes_referencia: payload.mesReferencia,
      tipo_lote: payload.tipoLote,
      nome_lote: payload.nomeLote || null,
      data_pagamento: payload.dataPagamento || null,
      empresa_id: empresaIdLote,
      qtd_pagamentos: prontos.length,
      valor_total: valorTotal,
      status: 'GERADO',
      itens: prontos,
      criado_por: payload.criadoPor || null
    }).select('id').single();
    if (error) throw new Error(error.message);

    // Benefícios no lote: grava o detalhe por tipo (o mesmo da geração que o
    // alimentou) no histórico da competência — Resumo de Recebimentos.
    const nomesBenef = new Set(prontos.filter(i => i.fonte === 'BENEFICIOS').map(i => i.funcionario_nome));
    if (nomesBenef.size > 0) {
      try {
        const gerados = await beneficiosGeradosParaLote(db, payload.mesReferencia, { incluirJaEnviados: true });
        await gravarGeracaoBeneficios(db, {
          mesReferencia: payload.mesReferencia, origem: 'LOTE', referenciaId: data.id,
          funcionarios: [...nomesBenef],
          itens: [...nomesBenef].flatMap(n => gerados[n]?.itens || []),
          geradoPor: payload.criadoPor || null
        });
      } catch { /* lote já salvo; o resumo cai na geração BENEFICIO */ }
    }
    return { ok: true, info: { loteId: data.id, qtd: prontos.length, valorTotal } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export async function listarLotesAction(payload: { mesReferencia?: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    // Inclui "itens" só pra filtrar por empresa quando o lote não tem
    // empresa_id próprio (histórico anterior à coluna, ou lote misto) — nunca
    // vai pro cliente (removido no map final); a tela só usa as colunas de resumo.
    let q = db.from('financeiro_lotes_pagamento')
      .select('id, parceiro, mes_referencia, tipo_lote, nome_lote, data_pagamento, empresa_id, qtd_pagamentos, valor_total, status, ativo, criado_por, criado_em, itens')
      .order('criado_em', { ascending: false });
    if (payload.mesReferencia) q = q.eq('mes_referencia', payload.mesReferencia);
    const { data, error } = await q;
    if (error) throw new Error(error.message);

    // Caminho rápido: lote com empresa_id próprio (todo lote novo, desde que
    // a montagem passou a exigir escolher a empresa antes) usa direto essa
    // coluna. Lotes antigos sem ela (empresa_id NULL) caem no fallback:
    // legitimamente podem misturar empresas (ver buscarLoteAction), então só
    // ficam de fora se NENHUM item pertencer a uma empresa permitida —
    // itens sem empresa_id (histórico) contam como visíveis.
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const visiveis = empresasPermitidas === null
      ? (data || [])
      : (data || []).filter(l => {
          if (l.empresa_id != null) return empresaPermitida(empresasPermitidas, l.empresa_id);
          const itens = Array.isArray(l.itens) ? l.itens : [];
          if (itens.length === 0) return true;
          return itens.some((i: any) => empresaPermitida(empresasPermitidas, i?.empresa_id));
        });

    return { ok: true, info: { lotes: visiveis.map(l => ({ ...l, itens: undefined, ativo: l.ativo ?? true })) } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// BUSCAR LOTE (com os itens salvos) — usado pra reabrir um lote já gerado no
// histórico e exportar de novo (CSV/CNAB), sem precisar remontar do zero.
// ============================================================================
export async function buscarLoteAction(payload: { loteId: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const { data, error } = await db.from('financeiro_lotes_pagamento')
      .select('id, nome_lote, tipo_lote, mes_referencia, itens')
      .eq('id', payload.loteId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { ok: false, erro: 'Lote não encontrado.' };

    // Redige os itens de funcionários fora do escopo do usuário logado — um
    // lote pode legitimamente misturar empresas (quem o gerou pode ter
    // acesso a mais de uma), mas quem só enxerga Rentech não pode ver linhas
    // (nome + dados bancários) de funcionários da AlfaLight e vice-versa.
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    let itensVisiveis = Array.isArray(data.itens) ? data.itens : [];
    if (empresasPermitidas) {
      const nomesLote = Array.from(new Set(itensVisiveis.map((i: any) => i.funcionario_nome)));
      const { data: funcsLote } = await db.from('folha_funcionarios').select('nome_completo, empresa_id').in('nome_completo', nomesLote);
      const empresaPorNome: Record<string, number | null> = {};
      (funcsLote || []).forEach(f => { empresaPorNome[f.nome_completo] = f.empresa_id; });
      itensVisiveis = itensVisiveis.filter((i: any) =>
        empresaPermitida(empresasPermitidas, i.empresa_id !== undefined ? i.empresa_id : empresaPorNome[i.funcionario_nome])
      );
    }

    return { ok: true, info: { lote: { ...data, itens: itensVisiveis } } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// INATIVAR / REATIVAR LOTE — não apaga o registro (mantém auditoria/histórico
// do que já foi gerado), só marca como inativo pra sinalizar que esse lote
// não deve mais ser considerado (ex.: duplicado, gerado por engano).
// ============================================================================
export async function alternarAtivoLoteAction(payload: {
  loteId: number; ativo: boolean; usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const { data: lote, error: buscaErr } = await db.from('financeiro_lotes_pagamento')
      .select('nome_lote, tipo_lote, mes_referencia, itens').eq('id', payload.loteId).maybeSingle();
    if (buscaErr) throw new Error(buscaErr.message);
    if (!lote) return { ok: false, erro: 'Lote não encontrado.' };

    // Diferente de abrir/listar (que só redigem as linhas fora do escopo),
    // inativar/reativar afeta o lote inteiro — exige acesso a TODAS as
    // empresas presentes nele, mesmo critério usado ao criar (salvarLoteAction).
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (empresasPermitidas !== null) {
      const itens = Array.isArray(lote.itens) ? lote.itens : [];
      const foraDoEscopo = itens.some((i: any) => !empresaPermitida(empresasPermitidas, i?.empresa_id));
      if (foraDoEscopo) {
        return { ok: false, erro: 'Você não tem permissão para alterar este lote — ele inclui funcionário(s) de outra empresa.' };
      }
    }

    const { error } = await db.from('financeiro_lotes_pagamento').update({ ativo: payload.ativo }).eq('id', payload.loteId);
    if (error) throw new Error(error.message);

    await registrarLogAuditoria({
      usuario_nome: payload.usuarioNome,
      acao: `${payload.ativo ? 'REATIVAÇÃO' : 'INATIVAÇÃO'} DE LOTE DE PAGAMENTO: ${lote.nome_lote || lote.tipo_lote} (${lote.mes_referencia})`,
      setor: 'FINANCEIRO / RH'
    });

    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// ENVIAR LOTE AO BANCO — hoje cobre só Itaú, e só os itens em PIX: a API
// SISPAG (Cash Management) só aceita inclusão de pagamento via Pix por
// chave — TED e demais formas continuam exigindo o arquivo CNAB manual
// (exportarCnabContaCorrenteTed no front). Idempotente: itens já com
// api_status de sucesso são pulados numa nova tentativa, pra nunca pagar em
// dobro se o usuário clicar de novo após um envio parcial.
// ============================================================================
const STATUS_PIX_SUCESSO = ['Sucesso', 'Sucesso (pre-autorizado)'];

export async function enviarLoteAoBancoAction(payload: { loteId: number; dataPagamento: string; usuarioNome: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const { data: lote, error: loteErr } = await db.from('financeiro_lotes_pagamento')
      .select('id, parceiro, mes_referencia, tipo_lote, itens, status, data_pagamento').eq('id', payload.loteId).maybeSingle();
    if (loteErr) throw new Error(loteErr.message);
    if (!lote) return { ok: false, erro: 'Lote não encontrado.' };
    if (lote.status === 'ENVIANDO') {
      return { ok: false, erro: 'Este lote já está sendo enviado neste momento. Aguarde terminar e atualize a tela.' };
    }

    if (lote.parceiro !== 'ITAU') {
      return {
        ok: false,
        erro: `Envio direto à API ainda não implementado para ${lote.parceiro}. Use a exportação do lote.`
      };
    }

    const { data: integ } = await db.from('parametros_integracoes')
      .select('ativo, ambiente, config, empresa_id').eq('parceiro', 'ITAU').maybeSingle();
    if (!integ?.ativo) {
      return { ok: false, erro: 'A integração com o Itaú ainda não está ativa. Ative em Integrações → ⚙ Configurar antes de enviar. O lote está salvo e pode ser exportado.' };
    }
    const ambienteItau: 'SANDBOX' | 'PRODUCAO' = integ.ambiente === 'PRODUCAO' ? 'PRODUCAO' : 'SANDBOX';
    if (!(await credenciaisItauConfiguradas(ambienteItau))) {
      return { ok: false, erro: `Credenciais da API do Itaú não configuradas no servidor para o ambiente ${ambienteItau} (ver Integrações → ⚙ Configurar Itaú). O lote está salvo e pode ser exportado.` };
    }

    const cfg = integ.config || {};
    const camposFaltando = (['cnpj', 'agencia_debito', 'conta_debito'] as const).filter(c => !String(cfg[c] || '').trim());
    if (camposFaltando.length > 0) {
      return { ok: false, erro: `Configure primeiro (Integrações → ⚙ Configurar Itaú): ${camposFaltando.join(', ')}.` };
    }

    const limpaNum = (s: string) => String(s || '').replace(/\D/g, '');
    // pagador.conta é a conta + dígito verificador CONCATENADOS numa string
    // só (confirmado na Especificação Técnica) — não em campos separados.
    const [contaBase, dacBase] = String(cfg.conta_debito || '').split('-');
    // A Especificação Técnica só lista "Fornecedores"/"Diversos" como domínio
    // válido de ENTRADA para o POST /transferencias — ajustável via
    // config.modulo_sispag se o Itaú orientar diferente pro cadastro. Testes
    // empíricos (2026-08-27) mostraram que o Itaú reclassifica pra "CONTAS"
    // no eco da resposta independente do que mandamos aqui — mas mantemos
    // esse valor consistente entre pagador e recebedor pra não confundir um
    // teste com o outro.
    const moduloSispag: 'Fornecedores' | 'Diversos' = cfg.modulo_sispag === 'Diversos' ? 'Diversos' : 'Fornecedores';
    // CONFIRMADO EM PRODUÇÃO (2026-09-17): pagador.conta precisava do
    // prefixo "00" na frente de conta+dígito (ex.: "00093124") pra o
    // pagamento nascer vinculado a um operador e conseguir ser aprovado —
    // chamado de "código de beneficiário" pelo time técnico do Itaú, não
    // documentado em lugar nenhum do schema oficial. A causa raiz de toda a
    // investigação "pagamento não aparece pra aprovar" (desde 2026-08-10)
    // era exatamente isso.
    // POR DECISÃO DO USUÁRIO (2026-09-17): esse prefixo NÃO é mais aplicado
    // aqui no código — ele mesmo mantém `config.conta_debito` (tela
    // Integrações → ⚙ Configurar Itaú) já com o "00" incluso quando precisar
    // (ex.: "0009312-4"), pra ter controle direto sem precisar mexer em
    // código. Não reintroduzir a concatenação automática aqui, senão o
    // prefixo duplica.
    const pagador: PagadorSispag = {
      tipo_conta: 'CC',
      agencia: limpaNum(cfg.agencia_debito),
      conta: limpaNum(contaBase) + limpaNum(dacBase || ''),
      tipo_pessoa: 'J',
      documento: limpaNum(cfg.cnpj),
      modulo_sispag: moduloSispag,
    };

    const itens: any[] = Array.isArray(lote.itens) ? lote.itens : [];

    // Nunca envia dinheiro para um funcionário fora das empresas que o
    // usuário logado enxerga — mesma revalidação de buscarLoteAction, mas
    // aqui bloqueando o próprio envio, não só a leitura.
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const resolverEmpresaItem = await construirResolvedorEmpresa(db, itens);
    const empresaDoItem = (i: any) => (i.empresa_id !== undefined && i.empresa_id !== null ? i.empresa_id : resolverEmpresaItem(i));
    let itensElegiveis = itens;
    if (empresasPermitidas) {
      itensElegiveis = itens.filter((i: any) => empresaPermitida(empresasPermitidas, empresaDoItem(i)));
    }

    // A conta de débito (pagador) é a da integração ITAÚ, que pertence a UMA
    // empresa. Com multi-empresa, um lote misto poderia pagar funcionário de
    // outra empresa saindo do caixa desta — dinheiro certo, CNPJ errado.
    // Bloqueia só quando dá pra afirmar: item e integração com empresa_id
    // preenchidos e diferentes (item legado sem empresa_id continua passando,
    // pra não travar lote antigo).
    const itensDeOutraEmpresa = integ.empresa_id == null ? [] : itensElegiveis.filter((i: any) => {
      const empresaItem = empresaDoItem(i);
      return empresaItem != null && empresaItem !== integ.empresa_id;
    });
    if (itensDeOutraEmpresa.length > 0) {
      const nomes = [...new Set(itensDeOutraEmpresa.map((i: any) => i.funcionario_nome))].slice(0, 5).join(', ');
      return {
        ok: false,
        erro: `Este lote tem ${itensDeOutraEmpresa.length} pagamento(s) de funcionários de OUTRA empresa (${nomes}${itensDeOutraEmpresa.length > 5 ? '…' : ''}), mas a conta de débito configurada no Itaú pertence a uma empresa diferente. Monte um lote por empresa para não pagar pelo CNPJ errado.`
      };
    }

    // 'TED' aqui só indica "sem chave PIX cadastrada, mas tem conta" — desde
    // que passamos a suportar Pix por dados bancários (agência+conta+ISPB),
    // esses itens também vão via API, não só pelo CNAB manual.
    const pendentes = itensElegiveis.filter(i => i.pronto && (i.metodo === 'PIX' || i.metodo === 'TED') && !STATUS_PIX_SUCESSO.includes(i.api_status));
    if (pendentes.length === 0) {
      return { ok: false, erro: 'Nenhum pagamento pendente de envio neste lote (já enviados com sucesso, sem PIX/conta bancária cadastrados, ou fora das empresas que você tem permissão para pagar).' };
    }

    // TRAVA CONTRA ENVIO SIMULTÂNEO. O loop abaixo leva ~1s por item (um lote
    // de 19 levou 18s) e só grava os itens no fim — sem trava, dois cliques
    // concorrentes (duas abas, duas pessoas do financeiro) leriam o mesmo
    // estado inicial, os DOIS mandariam os pagamentos ao banco e o segundo
    // write sobrescreveria o primeiro: pagamento em dobro, de dinheiro real.
    // A idempotência por api_status só protege entre execuções sequenciais.
    // O update condicional abaixo é atômico no Postgres: só uma execução
    // consegue marcar ENVIANDO, a outra recebe 0 linhas e para aqui.
    const { data: travou, error: travaErr } = await db.from('financeiro_lotes_pagamento')
      .update({ status: 'ENVIANDO' })
      .eq('id', payload.loteId).neq('status', 'ENVIANDO')
      .select('id');
    if (travaErr) throw new Error(travaErr.message);
    if (!travou || travou.length === 0) {
      return { ok: false, erro: 'Este lote já está sendo enviado neste momento (por você em outra aba, ou por outra pessoa). Aguarde o envio terminar e atualize a tela antes de tentar de novo.' };
    }

    // CORRENTE/POUPANCA (domínio do cadastro do funcionário) -> CC/PP
    // (domínio do SISPAG: CC Conta Corrente, CP Conta Pagamento, PP Conta
    // Poupança — confirmado na Especificação Técnica). Funcionário nunca
    // cadastra "Conta Pagamento", por isso não há opção pra CP aqui.
    const tipoContaSispag = (bancoTipo: string | null): 'CC' | 'PP' => bancoTipo === 'POUPANCA' ? 'PP' : 'CC';

    // Texto livre que vai pro SISPAG (comprovante/mensagem ao recebedor) sem
    // acento nem caractere especial. O backend do SISPAG é mainframe — o
    // próprio Itaú devolve os nomes já sem acento ("RENTECH LOCACAO DE
    // EQUIPAME...") — e a exportação CNAB daqui já fazia essa limpeza
    // (formataTexto em /admin/financeiro/rh); só o caminho da API mandava o
    // texto cru. Hoje 2 funcionários têm acento no nome (ISMAEL DAMIÃO,
    // GILMASIO ELISBÃO), então isso já valia pra folha real.
    const textoSispag = (s: string, limite: number): string =>
      String(s || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9 .,\-/#]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, limite);

    // agencia_recebedor tem maxLength 4 no schema. Hoje nenhum funcionário
    // tem agência maior que isso, mas um cadastro novo com dígito verificador
    // junto (ex.: "1234-5") viraria 5 dígitos e estouraria o campo — corta nos
    // 4 primeiros, que é a agência de fato.
    const agenciaSispag = (v: string) => String(v || '').replace(/\D/g, '').slice(0, 4);

    // SISPAG exige conta com exatamente 8 dígitos (conta+dígito, preenchida
    // com zero à esquerda quando faltar) — confirmado em produção 2026-09-17
    // pro pagador (por isso o "00" na frente de "093124") e reconfirmado
    // 2026-09-17 pelo usuário que a mesma regra vale pro recebedor pago por
    // agência+conta (dados bancários, não chave Pix).
    const contaSispag = (v: string) => String(v || '').replace(/\D/g, '').padStart(8, '0');

    // TESTADO E DESCARTADO (2026-09-04): mandamos data_pagamento como
    // datetime completo ("yyyy-MM-ddT00:00:00.000Z"), sugestão do time
    // técnico do Itaú — a API devolveu HTTP 500 "Erro de Processamento
    // Interno". Confirma o schema oficial (format:"date", só "yyyy-MM-dd"),
    // que é o que dataPagamentoItem já vem formatado do front.
    let sucesso = 0, rejeitado = 0, comErro = 0;
    try {
    for (const item of pendentes) {
      // Trava de segurança ANTES de gastar uma tentativa de API: revalida o
      // formato dos dados mesmo que o item já estivesse "pronto" na
      // montagem — cobre edição manual depois de montar (ex.: chave PIX
      // digitada errado na edição inline de Contas a Pagar). Ver comentário
      // de validarDadosPagamentoItem no topo do arquivo.
      const erroValidacao = validarDadosPagamentoItem(item);
      if (erroValidacao) {
        item.api_status = 'Erro'; item.api_erro = erroValidacao; item.api_enviado_em = new Date().toISOString();
        comErro++;
        continue;
      }

      // referencia_empresa: maxLength 20 no schema oficial.
      // identificacao_comprovante: CONFIRMADO EM PRODUÇÃO (2026-09-22, lote
      // #52) — o schema "oficial" documentava 100, mas o Itaú rejeitou com
      // HTTP 400 "size must be between 0 and 60" pra TODOS os itens de um
      // lote Contas a Pagar (P2S), cujo funcionario_nome é bem mais longo
      // ("Fornecedor — Descrição (#id)") que nome de funcionário/OP — nunca
      // tinha estourado antes por coincidência. Limite real é 60, não 100.
      const referencia_empresa = textoSispag(`FOLHA ${lote.mes_referencia}`, 20);
      const identificacao_comprovante = textoSispag(`Pagamento - ${item.funcionario_nome}`, 60);
      const informacoes_entre_usuarios = textoSispag(`Pagamento de ${item.fonte_rotulo || 'folha'} - ${lote.mes_referencia}`, 100);
      // TODOS os itens vão com a data de pagamento do LOTE SALVO — inclusive
      // OP e Contas a Pagar (pedido do usuário 2026-12-12: o lote paga no dia
      // escolhido no campo "Data de pagamento"; o vencimento do item só serve
      // pra decidir se ele entra no lote, ver dentroDoFiltroData na tela).
      // Antes, OP/Contas a Pagar iam no próprio vencimento, e o lote 126 de
      // 18/12 chegou a ser agendado pela data do campo da tela (11/12). A data
      // da tela só vale para lote antigo sem data gravada.
      // CONFIRMADO EM PRODUÇÃO (2026-09-22): o Itaú recusa com código 580
      // "Data pagamento - repasse invalido" data no passado — lote reenviado
      // depois do dia vai para hoje. "Hoje" no fuso de Brasília: em UTC, depois
      // das 21h o dia já virou e o pagamento seria agendado para amanhã.
      const hojeIso = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
      const dataBasePagamento = String(lote.data_pagamento || payload.dataPagamento || '').slice(0, 10);
      const dataPagamentoItem = dataBasePagamento && dataBasePagamento >= hojeIso ? dataBasePagamento : hojeIso;

      let resultado;
      if (item.pix_chave && String(item.pix_tipo || '').toUpperCase() === TIPO_CHAVE_QRCODE) {
        // Boleto híbrido / cobrança com QR: Pix pelo copia e cola (mesmo
        // POST /transferencias, campo "emv" no lugar de "chave").
        resultado = await enviarPixPorQrCode({
          ambiente: ambienteItau,
          valor_pagamento: Number(item.valor || 0),
          data_pagamento: dataPagamentoItem,
          emv: limparEmv(item.pix_chave),
          referencia_empresa, identificacao_comprovante, informacoes_entre_usuarios,
          pagador,
        });
      } else if (item.pix_chave) {
        resultado = await enviarPixPorChave({
          ambiente: ambienteItau,
          valor_pagamento: Number(item.valor || 0),
          // Data pura "yyyy-MM-dd" — confirmado na Especificação Técnica
          // (format:"date") e por teste real (datetime completo deu 500).
          data_pagamento: dataPagamentoItem,
          chave: chavePixParaEnvio(item),
          referencia_empresa, identificacao_comprovante, informacoes_entre_usuarios,
          pagador,
        });
      } else if (item.banco_codigo && item.banco_agencia && item.banco_conta) {
        const ispb = ispbPorCompe(item.banco_codigo);
        if (!ispb) {
          item.api_status = 'Erro'; item.api_erro = `Código do banco "${item.banco_codigo}" não reconhecido para envio via Pix — use a exportação manual (CNAB) para este funcionário.`; item.api_enviado_em = new Date().toISOString();
          comErro++;
          continue;
        }
        resultado = await enviarPixPorDadosBancarios({
          ambiente: ambienteItau,
          valor_pagamento: Number(item.valor || 0),
          data_pagamento: dataPagamentoItem,
          ispb,
          tipo_identificacao_conta: tipoContaSispag(item.banco_tipo),
          agencia_recebedor: agenciaSispag(item.banco_agencia),
          // SISPAG espera conta com exatamente 8 dígitos (mesma regra
          // confirmada em produção pra pagador.conta — ver comentário acima
          // sobre o "código de beneficiário"), preenchidos com zero à
          // esquerda quando a conta do funcionário tiver menos dígitos.
          conta_recebedor: contaSispag(item.banco_conta),
          // Era fixo 'F' (pessoa física) — passava despercebido porque só
          // funcionário e OP usavam este caminho, quase sempre PF. Contas a
          // Pagar (P2S) muda isso: fornecedor pago por agência/conta é
          // tipicamente PJ (concessionária, prestador de serviço etc.) — CNPJ
          // (14 dígitos) com tipo 'F' teria boa chance de ser rejeitado pelo
          // Itaú. Deriva do tamanho do documento em vez de assumir.
          tipo_de_identificacao_do_recebedor: String(item.cpf || '').replace(/\D/g, '').length > 11 ? 'J' : 'F',
          identificacao_recebedor: String(item.cpf || '').replace(/\D/g, ''),
          referencia_empresa, identificacao_comprovante, informacoes_entre_usuarios,
          pagador,
        });
      } else {
        item.api_status = 'Erro'; item.api_erro = 'Sem chave PIX nem conta bancária cadastrada.'; item.api_enviado_em = new Date().toISOString();
        comErro++;
        continue;
      }

      item.api_enviado_em = new Date().toISOString();
      // Corpo bruto da resposta da API, sem seleção de campos — pedido
      // explicitamente pra investigar caso a API diga sucesso mas a
      // transação não apareça no app do Itaú (2026-08-10): campos que os
      // outros api_* abaixo não cobrem (dados_pix_transferencia, txid,
      // comprovante etc.) podem ter a pista que falta.
      item.api_resposta_bruta = resultado.respostaBruta ?? null;
      if (resultado.erro) {
        item.api_status = 'Erro'; item.api_erro = resultado.erro;
        comErro++;
      } else {
        // Reenvio de item que tinha dado erro: o erro antigo não vale mais
        // (caso Julia, OPs 693/694, lote 124 — chave corrigida, aceito no
        // reenvio, mas a aba Retorno seguia mostrando "chave não encontrada").
        item.api_erro = null;
        item.api_status = resultado.statusPagamento || null;
        item.api_cod_pagamento = resultado.codPagamento || null;
        item.api_numero_lote = resultado.numeroLote || null;
        item.api_motivo_recusa = resultado.motivoRecusa || null;
        if (STATUS_PIX_SUCESSO.includes(resultado.statusPagamento || '')) {
          sucesso++;
          // Rescisão não é escopada por mês — sem marcar como paga aqui, a
          // mesma rescisão voltaria a aparecer no próximo lote e pagaria em
          // dobro. Demais fontes seguem só com a proteção implícita do mês.
          if (item.fonte === 'RESCISAO' && item.rescisaoId) {
            await db.from('folha_rescisoes')
              .update({ pago_em: new Date().toISOString(), pago_lote_id: payload.loteId })
              .eq('id', item.rescisaoId);
          }
          // 13º (Via Empresa e Contabilidade) também não é escopado por mês:
          // aqui só TRAVA a parcela ("no banco", sai dos próximos lotes). A
          // baixa (pago) vem quando o Itaú confirmar "Efetuado" — ver
          // app/lib/baixa13Lote.ts e gravarStatusItauItemLote.
          if (FONTES_13.includes(item.fonte)) {
            await travarItem13NoBanco(db, item, payload.loteId);
          }
          // Férias (Via Empresa): igual ao 13º — só TRAVA o período ("no
          // banco"); a baixa vem com o "Efetuado" do Itaú (app/lib/baixaFeriasLote.ts).
          // Antes gravava pago_em aqui, e o lote #126 expirado seguia como "Paga".
          if (item.fonte === 'FERIAS_EMPRESA' && item.feriasId) {
            await travarFeriasNoBanco(db, item, payload.loteId);
          }
          // OP também não é escopada por mês, mas "Sucesso" aqui é só a API
          // aceitando o PEDIDO — pagamentos SISPAG ainda passam por aprovação
          // manual no Itaú Empresas antes de serem efetivados de verdade (ver
          // consultarStatusAtualItauAction). Por isso NÃO grava
          // status='PAGO' automaticamente — isso continua sendo confirmação
          // humana (botão "Baixar OP" em /admin/financeiro/ops, ou
          // conciliação com o PrimeStart). pago_em só evita que a mesma OP
          // reapareça num próximo lote e seja paga em dobro.
          if (item.fonte === 'OP' && item.opId) {
            await db.from('op_ordens_pagamento')
              .update({ pago_em: new Date().toISOString(), pago_lote_id: payload.loteId })
              .eq('id', item.opId);
          }
          // Mesmo raciocínio da OP: FlagQuitado no PrimeStart só muda quando
          // alguém baixa a conta manualmente lá (ou no próximo sync, se isso
          // já tiver acontecido) — pago_em aqui é só a nossa própria trava
          // contra reenvio, independente disso.
          if (item.fonte === 'CONTAS_PAGAR' && item.contaPagarId) {
            await db.from('financeiro_contas_pagar')
              .update({ pago_em: new Date().toISOString(), pago_lote_id: payload.loteId })
              .eq('id', item.contaPagarId);
          }
        } else {
          rejeitado++;
        }
      }
    }
    } catch (erroLoop: any) {
      // Se estourar no meio do loop, alguns itens já podem ter sido enviados
      // de verdade ao banco — grava o que já foi processado (senão o lote
      // ficaria dizendo "não enviado" com dinheiro já em trânsito) e libera a
      // trava, que senão deixaria o lote preso em ENVIANDO pra sempre.
      await db.from('financeiro_lotes_pagamento')
        .update({ itens, status: sucesso > 0 ? 'ENVIADO' : 'ERRO' }).eq('id', payload.loteId);
      throw erroLoop;
    }

    const novoStatus = sucesso > 0 ? 'ENVIADO' : 'ERRO';
    const { error: updErr } = await db.from('financeiro_lotes_pagamento')
      .update({ itens, status: novoStatus }).eq('id', payload.loteId);
    if (updErr) throw new Error(updErr.message);

    await registrarLogAuditoria({
      usuario_nome: payload.usuarioNome,
      acao: `ENVIO DE LOTE PIX AO ITAÚ (LOTE #${payload.loteId}, ${lote.mes_referencia}): ${sucesso} enviados, ${rejeitado} rejeitados, ${comErro} com erro`,
      setor: 'FINANCEIRO / RH'
    });

    return {
      ok: sucesso > 0,
      erro: sucesso === 0 ? 'Nenhum pagamento foi enviado com sucesso — veja os detalhes por funcionário.' : undefined,
      info: { sucesso, rejeitado, comErro, total: pendentes.length }
    };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// BAIXA DE OP / CONTA A PAGAR PAGA NO ITAÚ — usada quando o banco confirma o
// pagamento: pela API (consultarStatusAtualItauAction) ou pelo arquivo de
// retorno do SISPAG (importarRetornoSispagAction). OP vira PAGO e, se tiver
// conta no PrimeStart, quita lá também; se o PrimeStart recusar, a baixa
// local vale assim mesmo e o motivo volta como aviso. Retorna null quando não
// havia nada a baixar (já PAGO/REPROVADA, ou conta já quitada).
// ============================================================================
async function baixarOpComoPaga(db: any, opId: string, usuarioNome: string, origem: string, dataPagamento: Date):
  Promise<{ numeroOp: number; p2sQuitado: boolean; avisoP2s: string | null } | null> {
  const { data: op } = await db.from('op_ordens_pagamento')
    .update({ status: 'PAGO', updated_at: new Date().toISOString() })
    .eq('id', opId).neq('status', 'REPROVADA').neq('status', 'PAGO')
    .select('numero_op, p2s_conta_pagar_oid').maybeSingle();
  if (!op) return null;
  registrarLogAuditoria({
    usuario_nome: usuarioNome,
    acao: `BAIXOU OP #${op.numero_op} — STATUS: PAGO (${origem})`,
    setor: 'OP', equipamento_id: opId, equipamento_nome: `OP #${op.numero_op}`,
  });
  let p2sQuitado = false;
  let avisoP2s: string | null = null;
  if (op.p2s_conta_pagar_oid && !(await opEmEmpresaCongelada(db, opId))) {
    try {
      const baixa = await marcarContaPagarQuitada('PRODUCAO', op.p2s_conta_pagar_oid, dataPagamento);
      if (baixa.ok) {
        p2sQuitado = true;
        registrarLogAuditoria({
          usuario_nome: usuarioNome,
          acao: `DEU BAIXA NO PRIMESTART (${op.p2s_conta_pagar_oid}) — CONTA A PAGAR DA OP #${op.numero_op} QUITADA`,
          setor: 'OP', equipamento_id: opId, equipamento_nome: `OP #${op.numero_op}`,
        });
      } else {
        avisoP2s = `OP #${op.numero_op} baixada aqui, mas o PrimeStart recusou a quitação da conta: ${baixa.motivo}`;
      }
    } catch (e: any) {
      avisoP2s = `OP #${op.numero_op} baixada aqui, mas falhou ao dar baixa no PrimeStart: ${e.message}`;
    }
  }
  return { numeroOp: op.numero_op, p2sQuitado, avisoP2s };
}

async function baixarContaPagarComoPaga(db: any, contaId: number, usuarioNome: string, origem: string, dataPagamento: Date):
  Promise<{ descricao: string; p2sQuitado: boolean; avisoP2s: string | null } | null> {
  const { data: conta } = await db.from('financeiro_contas_pagar')
    .update({ quitado: true, data_quitacao: dataPagamento.toISOString().slice(0, 10) })
    .eq('id', contaId).eq('quitado', false)
    .select('descricao, p2s_oid').maybeSingle();
  if (!conta) return null;
  const descricao = conta.descricao || 'Conta a Pagar';
  let p2sQuitado = false;
  let avisoP2s: string | null = null;
  if (conta.p2s_oid && !(await contaPagarEmEmpresaCongelada(db, { id: contaId }))) {
    try {
      const baixa = await marcarContaPagarQuitada('PRODUCAO', conta.p2s_oid, dataPagamento);
      if (baixa.ok) {
        p2sQuitado = true;
        registrarLogAuditoria({
          usuario_nome: usuarioNome,
          acao: `DEU BAIXA NO PRIMESTART (${conta.p2s_oid}) — CONTA A PAGAR QUITADA (${origem})`,
          setor: 'FINANCEIRO / RH',
        });
      } else {
        avisoP2s = `Marcada como paga aqui, mas o PrimeStart recusou a quitação: ${baixa.motivo}`;
      }
    } catch (e: any) {
      avisoP2s = `Marcada como paga aqui, mas falhou ao dar baixa no PrimeStart: ${e.message}`;
    }
  }
  return { descricao, p2sQuitado, avisoP2s };
}

// ============================================================================
// IMPORTAR RETORNO DO SISPAG (arquivo) — boletos pagos por arquivo CNAB não
// têm consulta pela API, então a confirmação vem do arquivo de retorno que o
// Itaú devolve (Transmissão de Arquivo → Retorno). Cada pagamento é ligado à
// OP / conta a pagar pelo "Seu Número" gravado na remessa (OP622, OP622 1,
// CP45 — ver exportarCnabBoletos em financeiro/rh/page.tsx). Só ocorrência
// "00" (Pagamento efetuado) dá baixa; BD (agendado) e recusas só aparecem.
// OP com vários boletos só é baixada quando TODOS vierem "00" no arquivo.
// Duas etapas: `aplicar: false` só monta a prévia (não grava nada); `aplicar:
// true` relê o arquivo no servidor e dá as baixas.
// ============================================================================
export type LinhaRetornoSispag = {
  seuNumero: string;
  tipo: 'OP' | 'CP' | null;
  numero: number | null;
  favorecido: string;
  valorPago: number;
  valorEsperado: number | null;
  dataPagamento: string | null;
  nossoNumero: string;
  situacao: SituacaoRetorno | 'PARCIAL';
  descricao: string;
  acao: 'BAIXAR' | 'BAIXADA' | 'JA_BAIXADA' | 'SEM_ACAO' | 'NAO_ENCONTRADA' | 'SEM_PERMISSAO';
  aviso: string | null;
};

export async function importarRetornoSispagAction(payload: { conteudo: string; aplicar: boolean }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  if (String(payload.conteudo || '').length > 2_000_000) return { ok: false, erro: 'Arquivo grande demais para um retorno SISPAG.' };

  const leitura = lerRetornoSispag(payload.conteudo);
  if (!leitura.ok) return { ok: false, erro: leitura.erro };

  const db = supabaseAdmin();
  try {
    // O arquivo tem que ser da conta que paga por aqui — CNPJ do header
    // contra o configurado na integração do Itaú.
    const { data: integracoes } = await db.from('parametros_integracoes').select('config').eq('parceiro', 'ITAU');
    const cnpjs = (integracoes || []).map((i: any) => String(i.config?.cnpj || '').replace(/\D/g, '').padStart(14, '0'));
    if (!cnpjs.includes(leitura.cnpj)) {
      return { ok: false, erro: `O retorno é do CNPJ ${leitura.cnpj}, que não é o da conta Itaú configurada em Integrações.` };
    }

    // Agrupa as partes por OP / conta (uma OP com 3 boletos tem 3 registros).
    const grupos = new Map<string, RegistroRetornoSispag[]>();
    const semReferencia: RegistroRetornoSispag[] = [];
    for (const r of leitura.registros) {
      if (!r.referencia) { semReferencia.push(r); continue; }
      const chave = `${r.referencia.tipo}${r.referencia.numero}`;
      const partes = grupos.get(chave) || [];
      // Mesmo pagamento repetido no arquivo (ex.: BD e depois 00): vale o pago.
      const repetida = partes.findIndex(p => p.seuNumero === r.seuNumero);
      if (repetida < 0) partes.push(r);
      else if (r.situacao === 'PAGO') partes[repetida] = r;
      grupos.set(chave, partes);
    }

    const numerosOp = [...grupos.values()].map(g => g[0].referencia!).filter(r => r.tipo === 'OP').map(r => r.numero);
    const idsCp = [...grupos.values()].map(g => g[0].referencia!).filter(r => r.tipo === 'CP').map(r => r.numero);
    const { data: ops } = numerosOp.length
      ? await db.from('op_ordens_pagamento').select('id, numero_op, status, total_geral, empresa_id, dados_pagamento').in('numero_op', numerosOp)
      : { data: [] as any[] };
    const { data: contas } = idsCp.length
      ? await db.from('financeiro_contas_pagar').select('id, descricao, fornecedor, valor, valor_pago, quitado, boleto_linha').in('id', idsCp)
      : { data: [] as any[] };
    const opPorNumero = new Map((ops || []).map((o: any) => [o.numero_op, o]));
    const contaPorId = new Map((contas || []).map((c: any) => [c.id, c]));
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);

    const linhas: LinhaRetornoSispag[] = [];
    for (const r of semReferencia) {
      linhas.push({
        seuNumero: r.seuNumero, tipo: null, numero: null, favorecido: r.favorecido, valorPago: r.valorPago, valorEsperado: null,
        dataPagamento: r.dataPagamento, nossoNumero: r.nossoNumero, situacao: r.situacao, descricao: r.descricao,
        acao: 'NAO_ENCONTRADA', aviso: 'Seu número não é de OP nem de conta a pagar gerada por aqui — confira manualmente.',
      });
    }

    let baixadas = 0;
    const avisosP2s: string[] = [];
    for (const partes of grupos.values()) {
      const ref = partes[0].referencia!;
      const valorPago = Math.round(partes.reduce((s, p) => s + p.valorPago, 0) * 100) / 100;
      const nossoNumero = partes.map(p => p.nossoNumero).filter(Boolean).join(', ');
      const dataPagamento = partes.map(p => p.dataPagamento).filter(Boolean).sort().pop() || null;
      const descricao = partes.length > 1 ? partes.map(p => `${p.seuNumero}: ${p.descricao}`).join(' | ') : partes[0].descricao;
      const base = { seuNumero: partes.map(p => p.seuNumero).join(', '), tipo: ref.tipo, numero: ref.numero, favorecido: partes[0].favorecido, valorPago, dataPagamento, nossoNumero, descricao };

      // Quantos boletos a OP/conta tem — todos precisam vir "00" pra baixar.
      const registro: any = ref.tipo === 'OP' ? opPorNumero.get(ref.numero) : contaPorId.get(ref.numero);
      if (!registro) {
        linhas.push({ ...base, valorEsperado: null, situacao: partes[0].situacao, acao: 'NAO_ENCONTRADA', aviso: `${ref.tipo === 'OP' ? 'OP' : 'Conta a pagar'} #${ref.numero} não existe no sistema.` });
        continue;
      }
      if (ref.tipo === 'OP' && empresasPermitidas && !empresaPermitida(empresasPermitidas, registro.empresa_id)) {
        linhas.push({ ...base, valorEsperado: null, situacao: partes[0].situacao, acao: 'SEM_PERMISSAO', aviso: 'OP de uma empresa que você não tem permissão para pagar.' });
        continue;
      }
      const qtdBoletos = Math.max(1, extrairBoletos(ref.tipo === 'OP' ? registro.dados_pagamento : registro.boleto_linha).boletos.length);
      const valorEsperado = ref.tipo === 'OP' ? Number(registro.total_geral || 0) : Number(registro.valor || 0) - Number(registro.valor_pago || 0);
      const todasPagas = partes.length >= qtdBoletos && partes.every(p => p.situacao === 'PAGO');
      const situacao: LinhaRetornoSispag['situacao'] = todasPagas ? 'PAGO'
        : partes.some(p => p.situacao === 'PAGO') ? 'PARCIAL'
        : partes.some(p => p.situacao === 'RECUSADO') ? 'RECUSADO' : 'AGENDADO';
      const jaBaixada = ref.tipo === 'OP' ? registro.status === 'PAGO' : registro.quitado === true;
      const reprovada = ref.tipo === 'OP' && registro.status === 'REPROVADA';
      let aviso: string | null = null;
      if (situacao === 'PARCIAL') aviso = `Só ${partes.filter(p => p.situacao === 'PAGO').length} de ${qtdBoletos} boletos vieram pagos neste arquivo — dê baixa manual quando todos forem pagos.`;
      else if (reprovada) aviso = 'OP está REPROVADA no sistema — confira, o banco diz que pagou.';
      else if (todasPagas && Math.abs(valorPago - valorEsperado) > 0.009) aviso = `Valor pago (${formatarMoeda(valorPago)}) diferente do valor no sistema (${formatarMoeda(valorEsperado)}).`;

      let acao: LinhaRetornoSispag['acao'] = !todasPagas || reprovada ? 'SEM_ACAO' : jaBaixada ? 'JA_BAIXADA' : 'BAIXAR';
      if (acao === 'BAIXAR' && payload.aplicar) {
        const origem = `RETORNO SISPAG ARQUIVO, NOSSO NÚMERO ${nossoNumero}`;
        const data = dataPagamento ? new Date(`${dataPagamento}T12:00:00`) : new Date();
        const r = ref.tipo === 'OP'
          ? await baixarOpComoPaga(db, registro.id, acesso.perfil.nome, origem, data)
          : await baixarContaPagarComoPaga(db, registro.id, acesso.perfil.nome, origem, data);
        if (r) {
          acao = 'BAIXADA'; baixadas++;
          if (r.avisoP2s) { avisosP2s.push(r.avisoP2s); aviso = [aviso, r.avisoP2s].filter(Boolean).join(' '); }
        } else {
          acao = 'JA_BAIXADA';
        }
      }
      linhas.push({ ...base, valorEsperado, situacao, acao, aviso });
    }

    if (payload.aplicar) {
      registrarLogAuditoria({
        usuario_nome: acesso.perfil.nome,
        acao: `IMPORTOU RETORNO SISPAG (ARQUIVO) — ${leitura.registros.length} PAGAMENTO(S), ${baixadas} BAIXA(S)`,
        setor: 'FINANCEIRO / RH',
      });
    }
    return { ok: true, info: { linhas, ignorados: leitura.ignorados, baixadas, avisosP2s } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// CONSULTAR STATUS ATUAL NO ITAÚ — o api_status salvo em financeiro_lotes_pagamento
// fica congelado no momento do envio (ex.: "Sucesso" só significa "aceito
// pela API", não "pago de fato"). Pagamentos SISPAG passam por aprovação
// manual no Itaú Empresas antes de serem efetivados, então o status real só
// se sabe consultando de novo — GET /pagamentos_sispag/{id}, ver
// consultarPagamentoSispag em itauSispag.ts. Usado pela aba "🔌 Retorno API
// Itaú" (botão "Consultar status atual").
//
// DÁ BAIXA NA OP E NO PRIMESTART (pedido do usuário 2026-09-18, "finalizar a
// integração"): quando o Itaú confirma "Efetuado" (pagamento de fato
// liquidado, não só aceito), esta action agora fecha o ciclo dos dois lados:
//   1) OP local: status PENDENTE -> PAGO (já existia).
//   2) Conta a Pagar NO PRIMESTART (TCustomContaPagar.p2s_conta_pagar_oid ou
//      financeiro_contas_pagar.p2s_oid, conforme a fonte): FlagQuitado ->
//      true, via TCustomContaPagar.MarcarComoQuitado — método e parâmetro
//      (AData, obrigatório) confirmados com o suporte da P2S em 2026-09-18
//      (ver marcarContaPagarQuitada em app/lib/p2s.ts para o histórico
//      completo da descoberta). Testado ponta a ponta na OP #487 antes de
//      entrar no fluxo automático aqui.
// Se a Conta a Pagar não puder ser quitada por alguma regra de negócio do
// PrimeStart (ex.: "período bloqueado"), a OP/conta local AINDA assim vira
// PAGO — o motivo do bloqueio só é devolvido como aviso pra quem clicou,
// pra tentar a baixa manualmente lá dentro depois.
// ============================================================================
export async function consultarStatusAtualItauAction(payload: { idPagamentoSispag: string; loteId?: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  try {
    const ctx = await contextoEnvioItau();
    if (!ctx.ok) return { ok: false, erro: ctx.erro };

    const { status, ok, data } = await consultarPagamentoSispag(ctx.ambiente, payload.idPagamentoSispag);
    if (!ok) {
      return { ok: false, erro: `Consulta rejeitada pela API do Itaú (HTTP ${status}): ${data?.mensagem || 'sem detalhe.'}` };
    }
    // Mesmo embrulho extra "data" dos outros endpoints do SISPAG — ver nota
    // em app/admin/financeiro/integracao/actions.ts.
    const pagamento = data?.data ?? data;

    let opBaixada: { numeroOp: number } | null = null;
    let contaPagarBaixada: { descricao: string } | null = null;
    let avisoP2s: string | null = null;
    const statusItau = semAcento(pagamento?.dados_pagamento?.status || '');
    // Status real fica gravado no item do lote (vale pra qualquer fonte —
    // é o que o Resumo de Recebimentos do holerite lê pra BENEFÍCIOS).
    if (payload.loteId) {
      await gravarStatusItauItemLote(supabaseAdmin(), payload.loteId, payload.idPagamentoSispag, String(pagamento?.dados_pagamento?.status || ''), motivoRejeicaoItau(pagamento?.dados_pagamento))
        .catch(() => { /* não impede a consulta nem a baixa abaixo */ });
    }
    if (statusItau === STATUS_ITAU_EFETUADO && payload.loteId) {
      const db = supabaseAdmin();
      const { data: lote } = await db.from('financeiro_lotes_pagamento').select('itens').eq('id', payload.loteId).maybeSingle();
      const itens: any[] = Array.isArray(lote?.itens) ? lote!.itens : [];
      const item = itens.find(i => i.api_cod_pagamento === payload.idPagamentoSispag);

      if (item?.fonte === 'OP' && item.opId) {
        const r = await baixarOpComoPaga(db, item.opId, acesso.perfil.nome, `CONFIRMADO NO ITAÚ VIA API, PAGAMENTO ${payload.idPagamentoSispag}`, new Date());
        if (r) {
          opBaixada = { numeroOp: r.numeroOp };
          if (r.p2sQuitado) contaPagarBaixada = { descricao: `OP #${r.numeroOp}` };
          avisoP2s = r.avisoP2s;
        }
      } else if (item?.fonte === 'CONTAS_PAGAR' && item.contaPagarId) {
        const r = await baixarContaPagarComoPaga(db, item.contaPagarId, acesso.perfil.nome, `CONFIRMADO NO ITAÚ VIA API, PAGAMENTO ${payload.idPagamentoSispag}`, new Date());
        if (r) {
          if (r.p2sQuitado) contaPagarBaixada = { descricao: r.descricao };
          avisoP2s = r.avisoP2s;
        }
      }
    }

    registrarLogAuditoria({
      usuario_nome: acesso.perfil.nome,
      acao: `CONSULTOU STATUS ATUAL NO ITAÚ (SISPAG ${payload.idPagamentoSispag})`,
      setor: 'FINANCEIRO / RH',
    });

    return { ok: true, info: { ambiente: ctx.ambiente, pagamento, opBaixada, contaPagarBaixada, avisoP2s } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// REABRIR ITEM PARA REENVIO — conserta a armadilha do "Sucesso" que não é
// pagamento: `api_status: 'Sucesso'` só diz que a API aceitou a inclusão, mas
// o pagamento ainda pode ser recusado/expirar depois no Itaú (já aconteceu:
// lotes inteiros viraram "Não Efetuado / Pagamento expirado"). Quando isso
// acontecia, o item ficava preso pra sempre:
//   - enviarLoteAoBancoAction pula itens com api_status de sucesso;
//   - montarLoteSalariosAction exclui OP/rescisão com pago_em preenchido.
// Ou seja: ninguém recebia e o sistema mostrava "pago". Esta ação desfaz esse
// estado, mas SÓ depois de confirmar na API do Itaú que o pagamento realmente
// falhou — nunca com base no que está salvo no nosso banco, pra não haver
// risco de reabrir (e repagar) algo que na verdade foi efetivado.
// ============================================================================
// Só estes status contam como "falhou de vez" e liberam o reenvio. Qualquer
// outro (inclusive "Pendente de autorização" e "Efetuado") bloqueia.
const STATUS_ITAU_FALHA = ['nao efetuado', 'rejeitado', 'cancelado', 'estornado'];

export async function reabrirItemParaReenvioAction(
  payload: { loteId: number; idPagamentoSispag: string; usuarioNome: string },
  accessToken: string
): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const ctx = await contextoEnvioItau();
    if (!ctx.ok) return { ok: false, erro: ctx.erro };

    const { data: lote, error: loteErr } = await db.from('financeiro_lotes_pagamento')
      .select('id, mes_referencia, itens, status').eq('id', payload.loteId).maybeSingle();
    if (loteErr) throw new Error(loteErr.message);
    if (!lote) return { ok: false, erro: 'Lote não encontrado.' };

    const itens: any[] = Array.isArray(lote.itens) ? lote.itens : [];
    const item = itens.find(i => i.api_cod_pagamento === payload.idPagamentoSispag);
    if (!item) return { ok: false, erro: 'Pagamento não encontrado neste lote.' };

    // Confere o estado REAL no banco antes de liberar qualquer reenvio.
    const { ok, status, data } = await consultarPagamentoSispag(ctx.ambiente, payload.idPagamentoSispag);
    if (!ok) {
      return { ok: false, erro: `Não foi possível confirmar o status atual no Itaú (HTTP ${status}) — reabertura cancelada por segurança.` };
    }
    const dadosPagamento = (data?.data ?? data)?.dados_pagamento;
    const statusItau = String(dadosPagamento?.status || '');
    if (!STATUS_ITAU_FALHA.includes(semAcento(statusItau))) {
      return {
        ok: false,
        erro: `O Itaú informa que este pagamento está como "${statusItau || 'desconhecido'}" — só é possível reabrir pagamentos que falharam de vez (Não Efetuado, Rejeitado, Cancelado ou Estornado). Se ele ainda está pendente de autorização, aprove ou cancele no Itaú Empresas primeiro.`
      };
    }

    // Guarda a tentativa anterior antes de limpar, pra não perder o rastro do
    // que foi enviado (inclusive o motivo real da falha).
    item.api_tentativas_anteriores = [
      ...(Array.isArray(item.api_tentativas_anteriores) ? item.api_tentativas_anteriores : []),
      {
        api_status: item.api_status ?? null,
        api_cod_pagamento: item.api_cod_pagamento ?? null,
        api_numero_lote: item.api_numero_lote ?? null,
        api_enviado_em: item.api_enviado_em ?? null,
        api_erro: item.api_erro ?? null,
        status_final_itau: statusItau,
        motivo_final_itau: dadosPagamento?.motivo_rejeicao ?? null,
        reaberto_em: new Date().toISOString(),
        reaberto_por: payload.usuarioNome,
      },
    ];
    item.api_status = null;
    item.api_cod_pagamento = null;
    item.api_numero_lote = null;
    item.api_motivo_recusa = null;
    item.api_erro = null;
    item.api_enviado_em = null;
    item.api_resposta_bruta = null;

    // Devolve OP/rescisão/conta a pagar pro estado "a pagar" — sem isso elas
    // continuariam marcadas como pagas e nunca voltariam a aparecer num lote novo.
    if (item.fonte === 'RESCISAO' && item.rescisaoId) {
      await db.from('folha_rescisoes').update({ pago_em: null, pago_lote_id: null }).eq('id', item.rescisaoId);
    }
    if (FONTES_13.includes(item.fonte)) {
      await liberarItem13(db, item);
    }
    if (item.fonte === 'FERIAS_EMPRESA' && item.feriasId) {
      await liberarFerias(db, item);
    }
    if (item.fonte === 'OP' && item.opId) {
      await db.from('op_ordens_pagamento').update({ pago_em: null, pago_lote_id: null }).eq('id', item.opId);
    }
    if (item.fonte === 'CONTAS_PAGAR' && item.contaPagarId) {
      await db.from('financeiro_contas_pagar').update({ pago_em: null, pago_lote_id: null }).eq('id', item.contaPagarId);
    }

    const aindaTemSucesso = itens.some(i => STATUS_PIX_SUCESSO.includes(i.api_status));
    const { error: updErr } = await db.from('financeiro_lotes_pagamento')
      .update({ itens, status: aindaTemSucesso ? lote.status : 'GERADO' })
      .eq('id', payload.loteId);
    if (updErr) throw new Error(updErr.message);

    await registrarLogAuditoria({
      usuario_nome: payload.usuarioNome,
      acao: `REABERTURA DE PAGAMENTO PARA REENVIO (LOTE #${payload.loteId}, ${item.funcionario_nome}, ${payload.idPagamentoSispag}): status no Itaú era "${statusItau}"`,
      setor: 'FINANCEIRO / RH'
    });

    return { ok: true, info: { statusItau, funcionario: item.funcionario_nome } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// DETALHES DE UMA OP (popup "ver" na linha do lote, fonte 'OP') — gatilhada
// pela mesma permissão de /admin/financeiro/rh, não pela de
// /admin/op/responsavel ou /admin/financeiro/ops (buscarOP, em
// app/admin/op/actions.ts): quem já vê a linha da OP no lote (montada por
// montarLoteSalariosAction, sob esta mesma rota) precisa poder abrir o
// detalhe sem esbarrar numa permissão de outro módulo que talvez não tenha.
// ============================================================================
export async function buscarDetalhesOPAction(payload: { opId: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const { data: op, error } = await db.from('op_ordens_pagamento')
      .select('*').eq('id', payload.opId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!op) return { ok: false, erro: 'OP não encontrada.' };

    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!empresaPermitida(empresasPermitidas, op.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para ver esta OP.' };
    }

    return { ok: true, info: { op } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
