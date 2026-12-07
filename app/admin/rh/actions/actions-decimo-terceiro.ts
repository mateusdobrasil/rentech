'use server';

// app/admin/rh/actions/actions-decimo-terceiro.ts
// Tela única do 13º Salário — pedido do usuário (28/11/2026): tudo sobre o
// 13º fica aqui, integral ou não.
// - "Via Empresa" (decimo_terceiro_integral=true no Modelo de Contrato):
//   fechar/assinatura Autentique/lote PIX — mesmo padrão de folha_rescisoes:
//   uma linha por (funcionário, ano), parcelas rastreadas (pago_em/
//   pago_lote_id próprios), reabrir só antes de qualquer parcela paga,
//   assinatura reaproveitando folha_holerite_assinaturas com marcador
//   sintético "13-{ano}-P{parcela}". A 1ª e a 2ª parcela podem ser DIGITADAS
//   antes de fechar (valoresParcelasDigitadas) — o digitado é o que se paga;
//   sem digitação, vale o sugerido (salário ÷ 12 × avos, metade em cada
//   parcela). Nenhum dos dois tem INSS/IRRF. Sem data de admissão na ficha,
//   não fecha.
// - "Via Contabilidade" (recebe_holerite_contabilidade=true e não integral):
//   só leitura — o valor é exatamente o do holerite importado em
//   /admin/rh/decimo-terceiro → 📄 Separar Holerites do 13º (folha_documentos_contabeis.
//   valor_ocr, tipo DECIMO_TERCEIRO), um documento por parcela
//   (mes_referencia "AAAA-P1"/"AAAA-P2"). Sem cálculo nosso, sem assinatura
//   por aqui; o pagamento roda pela fonte "DECIMO_TERCEIRO" do lote de
//   Financeiro RH, escolhendo a parcela.
import { supabaseAdmin } from '../../../lib/supabase';
import { filtrarFicha } from '../../../lib/funcionarioRef';
import { validarAcesso, validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { consultarAssinaturaAction, baixarAssinadoAction } from './actions-assinatura';
import { autentiqueCriarDocumento } from '../../../lib/autentique';
import { gerarRecibo13Pdf } from '../../../lib/gerarDemonstrativoPdf';
import { mergePdfs } from '../../../lib/mergePdf';
import { contextoEnvioItau, consultarPagamentoSispag, semAcento, STATUS_ITAU_EFETUADO } from '../../../lib/itauSispag';
import { gravarStatusItauItemLote, motivoRejeicaoItau } from '../../../lib/loteStatusItau';
import { calcular13Integral, calcular13ComParcelasDigitadas, itensCalculo13, type ResultadoCalculo13 } from '../../../lib/calculo13Salario';
import { pensoesSobrePagamento, totalPensoes, vencimento13, referenciaPensao13, chaveContabil13, type PensaoNoHolerite } from '../../../lib/pensaoAlimenticia';
import { gerarOpsPensao, resultadoOpsVazio, juntarResultadosOps } from '../../../lib/opPensao';
import { avisoConferenciaPensao, anexarValoresContabil, pensoesComValorContabil } from '../../../lib/pensaoContabil';
import { indexarFeriados, feriadosDaEmpresa } from '../../../lib/feriados';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/decimo-terceiro';
const ROTAS_PERMITIDAS = [ROTA, '/admin/rh/assinaturas'];

async function validarAcessoDecimo13(accessToken: string) {
  return validarAcessoAlgumaRota(accessToken, ROTAS_PERMITIDAS);
}

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();

const normalizarCelularBR = (celular?: string | null): string | null => {
  if (!celular) return null;
  const digits = celular.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const comPais = digits.startsWith('55') ? digits : `55${digits}`;
  return `+${comPais}`;
};

async function nomeEmpresaDoFuncionario(db: ReturnType<typeof supabaseAdmin>, empresaId: number | null | undefined): Promise<string> {
  if (!empresaId) return 'RENTECH';
  const { data } = await db.from('empresas').select('nome').eq('id', empresaId).maybeSingle();
  return data?.nome || 'RENTECH';
}

// PENSÃO ALIMENTÍCIA no 13º (pedido do usuário, 2026-12-05): só pensões em
// percentual com "Desconta no 13º", ativas no mês da parcela (1ª = novembro,
// 2ª = dezembro), sobre o valor da parcela. A parcela gravada continua cheia;
// o lote paga parcela − pensão e a OP do beneficiário nasce no fechamento.
export interface Pensao13 { p1: PensaoNoHolerite[]; p2: PensaoNoHolerite[] }
function calcularPensao13(pensoes: any[], ano: number, parcela1: number, parcela2: number): Pensao13 {
  return {
    p1: pensoesSobrePagamento(pensoes, `${ano}-11`, parcela1, 'incide_13', '1ª parcela do 13º', chaveContabil13(ano, 1)),
    p2: pensoesSobrePagamento(pensoes, `${ano}-12`, parcela2, 'incide_13', '2ª parcela do 13º', chaveContabil13(ano, 2)),
  };
}
// Antes do SQL as colunas pensao_* não existem: o fechamento não as envia.
async function tabelaPensaoExiste(db: ReturnType<typeof supabaseAdmin>) {
  const { error } = await db.from('folha_pensao_alimenticia').select('id').limit(1);
  return !error;
}

// Marcador sintético usado como "mes_referencia" em folha_holerite_assinaturas
// (mesmo mecanismo de RESCISAO-{id}/AVULSO-{mes}-... já usado nesta tabela).
const marcadorAssinatura13 = (ano: number, parcela: 1 | 2) => `13-${ano}-P${parcela}`;

// ============================================================================
// PAINEL — duas listas no mesmo ano:
// 1) "linhas" — contrato com decimo_terceiro_integral=true: cálculo nosso
//    (ao vivo ou snapshot congelado), fechar/assinatura/lote PIX, como antes.
// 2) "linhasContabilidade" — contrato com recebe_holerite_contabilidade=true
//    (e NÃO integral): só leitura, valor = exatamente o valor_ocr do
//    documento DECIMO_TERCEIRO importado em /admin/rh/decimo-terceiro → Separar
//    Holerites para o ano. Sem cálculo, sem assinatura por aqui — o
//    pagamento já roda pela fonte "DECIMO_TERCEIRO" do lote de Financeiro RH.
// ============================================================================
export async function painelDecimoTerceiroAction(payload: { ano: number; empresaId: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { ano, empresaId } = payload;

  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    // Tela exige escolher UMA empresa (Rentech ou AlfaLight) — pedido do
    // usuário 2026-11-28, "não pode ser ambas". Revalidado aqui, nunca só
    // filtro de exibição.
    if (!empresaPermitida(empresasPermitidas, empresaId)) return { ok: false, erro: 'Você não tem permissão para ver o 13º desta empresa.' };

    const { data: regras } = await db.from('folha_parametros').select('nome_regra, decimo_terceiro_integral, recebe_holerite_contabilidade, recebe_holerite');
    // Via Empresa só com "Recebe holerite (contabilidade)?" desmarcado (null
    // conta como marcado, igual à tela de Parâmetros) — contrato antigo com
    // as duas marcadas cai na contabilidade, nunca paga o 13º duas vezes.
    const regrasIntegral = new Set((regras || []).filter(r => r.decimo_terceiro_integral === true && r.recebe_holerite === false).map(r => r.nome_regra));
    const regrasContabilidade = new Set((regras || []).filter(r => r.recebe_holerite_contabilidade === true && !regrasIntegral.has(r.nome_regra)).map(r => r.nome_regra));
    const semRegraConfigurada = regrasIntegral.size === 0;

    const { data: funcsTodos, error: erroFuncs } = await db.from('folha_funcionarios')
      .select('id, nome_completo, cargo, tipo_contrato, salario_folha, salario_contrato, data_admissao, data_desligamento, cpf, celular, email, empresa_id')
      .eq('ativo', true).eq('empresa_id', empresaId).order('nome_completo');
    if (erroFuncs) throw new Error(erroFuncs.message);

    const elegiveis = (funcsTodos || []).filter(f => regrasIntegral.has(f.tipo_contrato));
    const elegiveisContabilidade = (funcsTodos || []).filter(f => regrasContabilidade.has(f.tipo_contrato));

    // "Sem 13º Salário" — ativos que não caem em nenhuma das duas listas, com
    // o motivo, pro RH conferir que ninguém ficou de fora por engano (pedido
    // do usuário 2026-11-28).
    const regraPorNome: Record<string, any> = {};
    (regras || []).forEach(r => { regraPorNome[r.nome_regra] = r; });
    const linhasSem13 = (funcsTodos || [])
      .filter(f => !regrasIntegral.has(f.tipo_contrato) && !regrasContabilidade.has(f.tipo_contrato))
      .map(f => {
        const regra = f.tipo_contrato ? regraPorNome[f.tipo_contrato] : null;
        const motivo = !f.tipo_contrato
          ? 'Sem Modelo de Contrato na ficha'
          : !regra
            ? `Modelo de Contrato "${f.tipo_contrato}" não existe em Parâmetros`
            : regra.decimo_terceiro_integral === true
              ? 'Marcado "Recebe 13º pela empresa", mas o contrato também recebe holerite da contabilidade — a opção fica sem efeito'
              : 'Contrato não recebe 13º pela empresa nem entra na separação dos PDFs da contabilidade';
        return { func: { nome_completo: f.nome_completo, cargo: f.cargo, empresa_id: f.empresa_id, tipo_contrato: f.tipo_contrato }, motivo };
      });

    const linhasContabilidade: any[] = [];
    if (elegiveisContabilidade.length > 0) {
      const nomesContab = elegiveisContabilidade.map(f => f.nome_completo);
      // A contabilidade manda 2 holerites do 13º (1ª e 2ª parcela): Separar
      // Holerites grava mes_referencia "AAAA-P1"/"AAAA-P2" (ver
      // referenciaDocumento em actions-financeiro.ts).
      const { data: docs } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, mes_referencia, valor_ocr, storage_path, enviado_em, enviado_lote_id, pago_em, pago_lote_id')
        .eq('tipo', 'DECIMO_TERCEIRO').in('mes_referencia', [`${ano}-P1`, `${ano}-P2`]).in('funcionario_nome', nomesContab);
      const docsPorNome: Record<string, { mesReferencia: string; valorOcr: number | null; enviadoLoteId: number | null; pagoEm: string | null; pagoLoteId: number | null }[]> = {};
      (docs || []).forEach(d => {
        (docsPorNome[d.funcionario_nome] ||= []).push({
          mesReferencia: d.mes_referencia, valorOcr: d.valor_ocr != null ? Number(d.valor_ocr) : null,
          // Pagamento pelo lote PIX: no banco (API aceitou) → pago (Itaú "Efetuado").
          enviadoLoteId: d.enviado_em ? (d.enviado_lote_id ?? null) : null, pagoEm: d.pago_em || null, pagoLoteId: d.pago_lote_id ?? null,
        });
      });
      // Assinatura do holerite da contabilidade: mesmo marcador da Via Empresa
      // (13-{ano}-P{parcela}) — a pessoa é de uma via OU da outra.
      const { data: assinContab } = await db.from('folha_holerite_assinaturas').select('funcionario_nome, status, mes_referencia')
        .in('mes_referencia', [marcadorAssinatura13(ano, 1), marcadorAssinatura13(ano, 2)]).in('funcionario_nome', nomesContab);
      const assinContabPorChave: Record<string, string> = {};
      (assinContab || []).forEach(a => { assinContabPorChave[`${a.funcionario_nome}::${a.mes_referencia.endsWith('-P1') ? 1 : 2}`] = a.status; });
      elegiveisContabilidade.forEach(f => {
        const documentos = (docsPorNome[f.nome_completo] || []).sort((a, b) => a.mesReferencia.localeCompare(b.mesReferencia));
        linhasContabilidade.push({
          func: f, documentos,
          totalValor: documentos.reduce((s, d) => s + (d.valorOcr || 0), 0),
          statusAssinaturaP1: assinContabPorChave[`${f.nome_completo}::1`] || null,
          statusAssinaturaP2: assinContabPorChave[`${f.nome_completo}::2`] || null,
        });
      });
    }

    if (elegiveis.length === 0) return { ok: true, info: { linhas: [], linhasContabilidade, linhasSem13, semRegraConfigurada } };

    const nomes = elegiveis.map(f => f.nome_completo);

    const [{ data: fechados }, { data: assinaturas }] = await Promise.all([
      db.from('folha_decimo_terceiro').select('*').eq('ano', ano).in('funcionario_nome', nomes),
      db.from('folha_holerite_assinaturas').select('funcionario_nome, status, mes_referencia')
        .in('mes_referencia', [marcadorAssinatura13(ano, 1), marcadorAssinatura13(ano, 2)])
        .in('funcionario_nome', nomes)
    ]);

    const fechadoPorNome: Record<string, any> = {};
    (fechados || []).forEach(f => { fechadoPorNome[f.funcionario_nome] = f; });

    // Pensão alimentícia: congelada no fechamento; em aberto, ao vivo.
    const pensoesPorNome: Record<string, any[]> = {};
    {
      const { data: pens, error: ePens } = await db.from('folha_pensao_alimenticia').select('*').in('funcionario_nome', nomes);
      if (!ePens) (await anexarValoresContabil(db, pens || [])).forEach(p => { (pensoesPorNome[p.funcionario_nome] ||= []).push(p); });
    }

    const assinaturaPorChave: Record<string, string> = {};
    (assinaturas || []).forEach(a => {
      const parcela = a.mes_referencia.endsWith('-P1') ? 1 : 2;
      assinaturaPorChave[`${a.funcionario_nome}::${parcela}`] = a.status;
    });

    const linhas = elegiveis.map(f => {
      const fechamento = fechadoPorNome[f.nome_completo] || null;
      let dados: ResultadoCalculo13;
      if (fechamento) {
        dados = {
          ano: fechamento.ano, mesesAvos: fechamento.meses_avos, salarioBase: Number(fechamento.salario_base),
          valorBruto: Number(fechamento.valor_bruto), parcela1Valor: Number(fechamento.parcela1_valor),
          inssValor: Number(fechamento.inss_valor), irrfValor: Number(fechamento.irrf_valor),
          parcela2Valor: Number(fechamento.parcela2_valor), calculadoEm: fechamento.fechado_em
        };
      } else {
        const salarioBase = f.salario_folha > 0 ? f.salario_folha : f.salario_contrato;
        dados = calcular13Integral({ salarioBase, dataAdmissao: f.data_admissao, dataDesligamento: f.data_desligamento, ano });
      }
      const pensao: Pensao13 = fechamento
        ? (fechamento.pensao_detalhe || { p1: [], p2: [] })
        : calcularPensao13(pensoesPorNome[f.nome_completo] || [], ano, dados.parcela1Valor, dados.parcela2Valor);
      return {
        func: f, dados,
        // Pensões em % ativas (a tela recalcula sobre parcelas digitadas)
        pensoesPercentuais: fechamento ? [] : (pensoesPorNome[f.nome_completo] || []).filter(p => (p.tipo_valor === 'PERCENTUAL' || p.usar_valor_contabilidade) && p.incide_13)
          .map(p => ({ id: p.id, descricao: p.descricao, beneficiario_nome: p.beneficiario_nome, tipo_valor: p.tipo_valor, percentual: p.percentual, valor: null, base_percentual: p.base_percentual, incide_13: true, incide_ferias: p.incide_ferias, mes_inicio: p.mes_inicio, mes_fim: p.mes_fim, usar_valor_contabilidade: !!p.usar_valor_contabilidade, contabil: p.contabil || null })),
        pensao, pensaoParcela1: totalPensoes(pensao.p1), pensaoParcela2: totalPensoes(pensao.p2),
        fechamento: fechamento ? {
          id: fechamento.id, fechadoEm: fechamento.fechado_em, fechadoPor: fechamento.fechado_por,
          parcela1PagoEm: fechamento.parcela1_pago_em, parcela1PagoLoteId: fechamento.parcela1_pago_lote_id,
          parcela2PagoEm: fechamento.parcela2_pago_em, parcela2PagoLoteId: fechamento.parcela2_pago_lote_id,
          // No banco: a API PIX aceitou e falta o Itaú confirmar "Efetuado".
          parcela1EnviadoLoteId: fechamento.parcela1_enviado_em ? (fechamento.parcela1_enviado_lote_id ?? null) : null,
          parcela2EnviadoLoteId: fechamento.parcela2_enviado_em ? (fechamento.parcela2_enviado_lote_id ?? null) : null,
        } : null,
        statusAssinaturaP1: assinaturaPorChave[`${f.nome_completo}::1`] || null,
        statusAssinaturaP2: assinaturaPorChave[`${f.nome_completo}::2`] || null,
      };
    });

    return { ok: true, info: { linhas, linhasContabilidade, linhasSem13, semRegraConfigurada } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// FECHAR — congela o cálculo de um ou mais funcionários pro ano. Não
// sobrescreve quem já tem alguma parcela paga (proteção, embora a tela só
// deva oferecer "fechar" pra quem ainda está aberto).
// ============================================================================
export async function fecharDecimoTerceiroLoteAction(payload: {
  ano: number; nomes: string[]; usuarioNome: string;
  // 1ª/2ª parcela digitadas na tela (Via Empresa), por nome. Quando presentes
  // substituem o cálculo sugerido: o digitado é o que se paga, sem INSS/IRRF.
  valoresParcelasDigitadas?: Record<string, { parcela1: number; parcela2: number }>;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { ano, nomes, usuarioNome, valoresParcelasDigitadas } = payload;
  if (!nomes.length) return { ok: false, erro: 'Nenhum funcionário selecionado.' };

  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);

    const { data: funcs } = await db.from('folha_funcionarios')
      .select('id, nome_completo, salario_folha, salario_contrato, data_admissao, data_desligamento, empresa_id')
      .in('nome_completo', nomes);
    const foraDoEscopo = (funcs || []).filter(f => !empresaPermitida(empresasPermitidas, f.empresa_id));
    if (foraDoEscopo.length > 0) return { ok: false, erro: 'Você não tem permissão para fechar o 13º de um ou mais desses funcionários.' };

    const { data: existentes } = await db.from('folha_decimo_terceiro').select('funcionario_nome, parcela1_pago_em, parcela2_pago_em, parcela1_enviado_em, parcela2_enviado_em').eq('ano', ano).in('funcionario_nome', nomes);
    const bloqueadosPagos = new Set((existentes || []).filter(e => e.parcela1_pago_em || e.parcela2_pago_em || e.parcela1_enviado_em || e.parcela2_enviado_em).map(e => e.funcionario_nome));

    const comPensao = await tabelaPensaoExiste(db);
    const indiceFeriados = comPensao ? indexarFeriados((await db.from('folha_feriados').select('*')).data) : null;
    let opsPensao = resultadoOpsVazio();
    let fechados = 0;
    const ignorados: string[] = [];
    const zerados: string[] = [];
    const semAdmissao: string[] = [];
    for (const f of funcs || []) {
      if (bloqueadosPagos.has(f.nome_completo)) { ignorados.push(f.nome_completo); continue; }
      // Sem data de admissão não fecha (pedido do usuário, 2026-11-28): sem ela
      // os avos contariam o ano inteiro, e o RH precisa completar a ficha.
      if (!f.data_admissao) { semAdmissao.push(f.nome_completo); continue; }
      const salarioBase = f.salario_folha > 0 ? f.salario_folha : f.salario_contrato;
      const digitadas = valoresParcelasDigitadas?.[f.nome_completo];
      const dados = digitadas
        ? calcular13ComParcelasDigitadas({
            parcela1Valor: Number(digitadas.parcela1) || 0, parcela2Valor: Number(digitadas.parcela2) || 0,
            salarioBase, dataAdmissao: f.data_admissao, dataDesligamento: f.data_desligamento, ano
          })
        : calcular13Integral({ salarioBase, dataAdmissao: f.data_admissao, dataDesligamento: f.data_desligamento, ano });
      // Parcela zerada (sem salário cadastrado, 0 avos ou nada digitado) nunca
      // é fechada — senão viraria recibo/assinatura/lote de R$ 0,00.
      if (!(dados.parcela1Valor > 0) || !(dados.parcela2Valor > 0)) { zerados.push(f.nome_completo); continue; }
      const pensoesFunc = comPensao ? await pensoesComValorContabil(db, f.id, f.nome_completo) : [];
      const pensao = calcularPensao13(pensoesFunc, ano, dados.parcela1Valor, dados.parcela2Valor);
      const colunasPensao = comPensao ? { pensao_parcela1: totalPensoes(pensao.p1), pensao_parcela2: totalPensoes(pensao.p2), pensao_detalhe: pensao } : {};
      const { error } = await db.from('folha_decimo_terceiro').upsert({
        ...colunasPensao,
        funcionario_id: f.id, funcionario_nome: f.nome_completo, empresa_id: f.empresa_id, ano,
        meses_avos: dados.mesesAvos, salario_base: dados.salarioBase, valor_bruto: dados.valorBruto,
        parcela1_valor: dados.parcela1Valor, inss_valor: dados.inssValor, irrf_valor: dados.irrfValor,
        parcela2_valor: dados.parcela2Valor, dados: itensCalculo13(dados),
        fechado_em: new Date().toISOString(), fechado_por: usuarioNome, atualizado_em: new Date().toISOString()
      }, { onConflict: 'funcionario_nome,ano' });
      if (error) throw new Error(`${f.nome_completo}: ${error.message}`);
      fechados++;

      // OP do beneficiário para cada parcela, vencendo no prazo da parcela
      // (30/11 e 20/12, antecipado para o dia útil anterior).
      if (pensoesFunc.length > 0) {
        const feriados = feriadosDaEmpresa(indiceFeriados!, f.empresa_id ?? null);
        for (const parcela of [1, 2] as const) {
          const r = await gerarOpsPensao(db, {
            referencia: referenciaPensao13(ano, parcela),
            rotuloPagamento: `13º ${ano} — ${parcela}ª parcela`,
            vencimento: vencimento13(ano, parcela, feriados),
            funcionario: { nome: f.nome_completo, empresaId: f.empresa_id ?? null },
            linhas: parcela === 1 ? pensao.p1 : pensao.p2,
            pensaoIdsDoFuncionario: pensoesFunc.map(p => p.id),
            solicitante: { nome: usuarioNome || acesso.perfil.nome, email: acesso.perfil.email },
          });
          opsPensao = juntarResultadosOps(opsPensao, r);
          // Confronto com o holerite do 13º da contabilidade, se já importado.
          const aviso = await avisoConferenciaPensao(db, { funcionarioId: f.id, funcionarioNome: f.nome_completo }, 'DECIMO_TERCEIRO', `${ano}-P${parcela}`,
            totalPensoes(parcela === 1 ? pensao.p1 : pensao.p2), `13º ${ano} (${parcela}ª parcela)`);
          if (aviso) opsPensao.avisos.push(aviso);
        }
      }
    }

    await registrarLogAuditoria({
      usuario_nome: usuarioNome, acao: `FECHOU 13º SALÁRIO INTEGRAL ${ano}: ${fechados} funcionário(s)`,
      setor: 'RECURSOS HUMANOS / 13º SALÁRIO'
    });

    return { ok: true, info: { fechados, ignorados, zerados, semAdmissao, opsPensao } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// REABRIR — só permitido se NENHUMA parcela foi paga ainda (nem manual, nem
// via lote bancário). Mesmo raciocínio de reabrirFolhaAction: apaga o
// snapshot, a tela recalcula ao vivo de novo.
// ============================================================================
export async function reabrirDecimoTerceiroAction(payload: {
  id: number; usuarioNome: string; descricao: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const { data: r } = await db.from('folha_decimo_terceiro').select('*').eq('id', payload.id).maybeSingle();
    if (!r) return { ok: false, erro: '13º não encontrado.' };
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!empresaPermitida(empresasPermitidas, r.empresa_id)) return { ok: false, erro: '13º não encontrado.' };
    if (r.parcela1_pago_em || r.parcela2_pago_em) {
      return { ok: false, erro: 'Não é possível reabrir: uma ou as duas parcelas já foram pagas. Desfaça a marcação de pago antes (se foi manual) ou isso não pode ser revertido.' };
    }
    if (r.parcela1_enviado_em || r.parcela2_enviado_em) {
      return { ok: false, erro: 'Não é possível reabrir: uma parcela já foi enviada ao banco pelo lote PIX. Se o Itaú recusou, reabra o item no lote do Financeiro RH primeiro.' };
    }

    const { error } = await db.from('folha_decimo_terceiro').delete().eq('id', payload.id);
    if (error) throw new Error(error.message);

    await registrarLogAuditoria({
      usuario_nome: payload.usuarioNome, acao: `REABRIU 13º SALÁRIO INTEGRAL ${r.ano}: ${r.funcionario_nome} — ${payload.descricao}`,
      setor: 'RECURSOS HUMANOS / 13º SALÁRIO'
    });

    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// MARCAR/DESMARCAR PARCELA PAGA MANUALMENTE — mesmo campo pago_em que o lote
// PIX do Financeiro grava automaticamente (ver actions-financeiro.ts). Serve
// pra pagamento feito por fora do lote (TED manual, etc.). Desmarcar só é
// permitido se foi marcada manualmente (pago_lote_id nulo).
// ============================================================================
export async function marcarParcela13PagaAction(payload: {
  id: number; parcela: 1 | 2; pago: boolean; usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const campoPago = payload.parcela === 1 ? 'parcela1_pago_em' : 'parcela2_pago_em';
  const campoLote = payload.parcela === 1 ? 'parcela1_pago_lote_id' : 'parcela2_pago_lote_id';

  try {
    const campoEnviado = payload.parcela === 1 ? 'parcela1_enviado_lote_id' : 'parcela2_enviado_lote_id';
    const { data: r } = await db.from('folha_decimo_terceiro').select(`funcionario_nome, empresa_id, ano, ${campoPago}, ${campoLote}, ${campoEnviado}`).eq('id', payload.id).maybeSingle();
    if (!r) return { ok: false, erro: '13º não encontrado.' };
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!empresaPermitida(empresasPermitidas, (r as any).empresa_id)) return { ok: false, erro: '13º não encontrado.' };

    if (payload.pago) {
      if ((r as any)[campoPago]) return { ok: true }; // idempotente
      // No banco pelo lote PIX: a baixa vem da confirmação do Itaú, não daqui.
      if ((r as any)[campoEnviado]) return { ok: false, erro: `Esta parcela está no banco (lote #${(r as any)[campoEnviado]}). A baixa vem quando o Itaú confirmar o pagamento — use 🏦 Conferir pagamentos no banco.` };
      const { error } = await db.from('folha_decimo_terceiro')
        .update({ [campoPago]: new Date().toISOString(), atualizado_em: new Date().toISOString() }).eq('id', payload.id);
      if (error) throw new Error(error.message);
      await registrarLogAuditoria({
        usuario_nome: payload.usuarioNome, acao: `MARCOU ${payload.parcela}ª PARCELA DO 13º (${(r as any).ano}) COMO PAGA MANUALMENTE: ${(r as any).funcionario_nome}`,
        setor: 'RECURSOS HUMANOS / 13º SALÁRIO'
      });
    } else {
      if ((r as any)[campoLote]) return { ok: false, erro: 'Esta parcela foi paga via lote bancário do Financeiro — não é possível desmarcar por aqui.' };
      if (!(r as any)[campoPago]) return { ok: true }; // idempotente
      const { error } = await db.from('folha_decimo_terceiro')
        .update({ [campoPago]: null, atualizado_em: new Date().toISOString() }).eq('id', payload.id);
      if (error) throw new Error(error.message);
      await registrarLogAuditoria({
        usuario_nome: payload.usuarioNome, acao: `DESFEZ MARCAÇÃO DE PAGA DA ${payload.parcela}ª PARCELA DO 13º (${(r as any).ano}): ${(r as any).funcionario_nome}`,
        setor: 'RECURSOS HUMANOS / 13º SALÁRIO'
      });
    }
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// Holerite de uma parcela (mesmo modelo do holerite de salário), a partir dos
// valores do 13º — gravados (fechado) ou ao vivo (prévia antes de fechar).
interface Valores13 { ano: number; valor_bruto: number; parcela1_valor: number; parcela2_valor: number; inss_valor: number; irrf_valor: number; fechado_em: string | null; pensao_detalhe?: Pensao13 | null }
function pdfParcela13(
  v: Valores13, parcela: 1 | 2,
  ficha: { nome: string; cpf: string | null; cargo: string | null; tipoContrato: string | null },
  empresaNome: string
): Promise<Uint8Array> {
  const pensoesParcela = (parcela === 1 ? v.pensao_detalhe?.p1 : v.pensao_detalhe?.p2) || [];
  const valorLiquido = (parcela === 1 ? Number(v.parcela1_valor) : Number(v.parcela2_valor)) - totalPensoes(pensoesParcela);
  // Parcelas digitadas (Via Empresa) têm INSS e IRRF zerados — no cálculo
  // sugerido o INSS nunca é zero com bruto > 0, então isso basta.
  const manual = Number(v.inss_valor) === 0 && Number(v.irrf_valor) === 0;
  // Crédito = a parcela; no cálculo sugerido, a 2ª leva INSS/IRRF como débito
  // (crédito = bruto − 1ª, e o líquido fecha na 2ª parcela).
  const creditos = [{
    descricao: `13º Salário - ${parcela}ª parcela`,
    valor: (!manual && parcela === 2) ? Number(v.valor_bruto) - Number(v.parcela1_valor) : valorLiquido + totalPensoes(pensoesParcela)
  }];
  const debitos = (!manual && parcela === 2)
    ? [
        { descricao: 'INSS sobre o 13º', valor: Number(v.inss_valor) },
        { descricao: 'IRRF sobre o 13º', valor: Number(v.irrf_valor) },
      ].filter(d => d.valor > 0)
    : [];
  pensoesParcela.forEach(pn => debitos.push({ descricao: pn.descricao, valor: Number(pn.valor) }));
  return gerarRecibo13Pdf({
    ...ficha, ano: v.ano, parcela, valorLiquido, creditos, debitos, manual,
    calculadoEm: v.fechado_em, empresaNome
  });
}

// ============================================================================
// PRÉVIA — o holerite das 2 parcelas num PDF só, sem gravar nem enviar nada.
// Linha fechada usa os valores congelados; em aberto, os da tela (digitados
// ou o cálculo sugerido), mesma regra do fechamento.
// ============================================================================
export async function previaHolerite13Action(payload: {
  ano: number; funcionarioNome: string;
  parcelasDigitadas?: { parcela1: number; parcela2: number } | null;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { ano, funcionarioNome, parcelasDigitadas } = payload;
  try {
    const { data: f } = await db.from('folha_funcionarios')
      .select('id, nome_completo, cpf, cargo, tipo_contrato, empresa_id, salario_folha, salario_contrato, data_admissao, data_desligamento')
      .eq('nome_completo', funcionarioNome).eq('ativo', true).limit(1).maybeSingle();
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!f || !empresaPermitida(empresasPermitidas, f.empresa_id)) return { ok: false, erro: 'Funcionário não encontrado.' };

    const { data: fechado } = await db.from('folha_decimo_terceiro').select('*').eq('funcionario_nome', f.nome_completo).eq('ano', ano).maybeSingle();
    let v: Valores13;
    if (fechado) {
      v = fechado;
    } else {
      const salarioBase = f.salario_folha > 0 ? f.salario_folha : f.salario_contrato;
      const d = parcelasDigitadas
        ? calcular13ComParcelasDigitadas({
            parcela1Valor: Number(parcelasDigitadas.parcela1) || 0, parcela2Valor: Number(parcelasDigitadas.parcela2) || 0,
            salarioBase, dataAdmissao: f.data_admissao, dataDesligamento: f.data_desligamento, ano
          })
        : calcular13Integral({ salarioBase, dataAdmissao: f.data_admissao, dataDesligamento: f.data_desligamento, ano });
      const pensoesFunc = await pensoesComValorContabil(db, f.id, f.nome_completo);
      v = { ano, valor_bruto: d.valorBruto, parcela1_valor: d.parcela1Valor, parcela2_valor: d.parcela2Valor, inss_valor: d.inssValor, irrf_valor: d.irrfValor, fechado_em: null,
        pensao_detalhe: calcularPensao13(pensoesFunc, ano, d.parcela1Valor, d.parcela2Valor) };
    }

    const ficha = { nome: f.nome_completo, cpf: f.cpf || null, cargo: f.cargo || null, tipoContrato: f.tipo_contrato || null };
    const empresaNome = await nomeEmpresaDoFuncionario(db, f.empresa_id);
    const paginas: Uint8Array[] = [];
    for (const parcela of [1, 2] as const) {
      const valor = parcela === 1 ? Number(v.parcela1_valor) : Number(v.parcela2_valor);
      if (valor > 0) paginas.push(await pdfParcela13(v, parcela, ficha, empresaNome));
    }
    if (paginas.length === 0) return { ok: false, erro: 'As duas parcelas estão zeradas — não há holerite para mostrar.' };
    const pdf = paginas.length > 1 ? await mergePdfs(paginas) : paginas[0];
    return { ok: true, info: { pdfBase64: Buffer.from(pdf).toString('base64') } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// ENVIAR PARA ASSINATURA (Autentique) — uma parcela por vez. Reaproveita a
// MESMA tabela/integração usada pelos holerites e pela rescisão
// (folha_holerite_assinaturas), com marcador próprio (13-{ano}-P{parcela}).
// ============================================================================
export async function enviarDecimoTerceiroAssinaturaAction(payload: {
  id: number; parcela: 1 | 2; usuarioNome: string; sandbox: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { id, parcela, usuarioNome, sandbox } = payload;

  try {
    const { data: r } = await db.from('folha_decimo_terceiro').select('*').eq('id', id).maybeSingle();
    if (!r) return { ok: false, erro: '13º não encontrado.' };
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!empresaPermitida(empresasPermitidas, r.empresa_id)) return { ok: false, erro: '13º não encontrado.' };

    const marcador = marcadorAssinatura13(r.ano, parcela);
    const { data: existente } = await db.from('folha_holerite_assinaturas').select('status').eq('funcionario_nome', r.funcionario_nome).eq('mes_referencia', marcador).maybeSingle();
    if (existente?.status === 'ASSINADO') return { ok: false, erro: 'Esta parcela já foi assinada. Não é possível reenviar.' };

    const { data: func } = await filtrarFicha(db.from('folha_funcionarios').select('cpf, celular, email, cargo, tipo_contrato, empresa_id'), { funcionarioId: r.funcionario_id, funcionarioNome: r.funcionario_nome }).maybeSingle();
    const cpfLimpo = (func?.cpf || '').replace(/\D/g, '');
    if (cpfLimpo.length !== 11) return { ok: false, erro: `CPF de ${r.funcionario_nome} ausente ou inválido. Preencha o CPF na ficha antes de enviar.` };
    const celularE164 = normalizarCelularBR(func?.celular);
    if (!celularE164 && !func?.email) return { ok: false, erro: `Informe celular ou e-mail de ${r.funcionario_nome} na ficha para enviar o link de assinatura.` };

    const nomeEmpresa = await nomeEmpresaDoFuncionario(db, func?.empresa_id ?? r.empresa_id);
    const valorPago = parcela === 1 ? Number(r.parcela1_valor) : Number(r.parcela2_valor);
    if (!(valorPago > 0)) return { ok: false, erro: `A ${parcela}ª parcela de ${r.funcionario_nome} está zerada — reabra, corrija o valor e feche de novo antes de enviar.` };

    const pdfBytes = await pdfParcela13(r, parcela, {
      nome: r.funcionario_nome, cpf: func?.cpf || null, cargo: func?.cargo || null, tipoContrato: func?.tipo_contrato || null
    }, nomeEmpresa);

    const doc = await autentiqueCriarDocumento({
      nomeDocumento: `13º Salário ${parcela}ª Parcela ${r.ano} — ${r.funcionario_nome}`,
      signatarioNome: r.funcionario_nome,
      signatarioCpf: cpfLimpo,
      signatarioCelular: celularE164 || undefined,
      signatarioEmail: func?.email || undefined,
      pdfBuffer: pdfBytes,
      pdfNomeArquivo: `13o-salario-${parcela}a-parcela-${r.ano}-${slug(r.funcionario_nome)}.pdf`,
      sandbox
    });

    const { error } = await db.from('folha_holerite_assinaturas').upsert({
      funcionario_nome: r.funcionario_nome, empresa_id: r.empresa_id, mes_referencia: marcador,
      cpf: cpfLimpo, autentique_doc_id: doc.docId, public_id: doc.publicId, link_assinatura: doc.linkAssinatura,
      status: 'ENVIADO', sandbox, enviado_por: usuarioNome || null, enviado_em: new Date().toISOString(), atualizado_em: new Date().toISOString()
    }, { onConflict: 'funcionario_nome,mes_referencia' });
    if (error) throw new Error(`Documento criado na Autentique (${doc.docId}), mas falha ao gravar o controle: ${error.message}`);

    await registrarLogAuditoria({
      usuario_nome: usuarioNome || 'Sistema', acao: `ENVIOU ${parcela}ª PARCELA DO 13º (${r.ano}) PARA ASSINATURA (AUTENTIQUE)`,
      setor: 'RECURSOS HUMANOS / 13º SALÁRIO', equipamento_nome: r.funcionario_nome,
    });

    return { ok: true, info: { docId: doc.docId, link: doc.linkAssinatura, sandbox } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// VIA CONTABILIDADE — envia para assinatura o holerite do 13º da
// contabilidade de uma parcela (Separar Holerites, "AAAA-P1"/"AAAA-P2").
// Pedido do usuário, 2026-11-29. Mesmo marcador da Via Empresa.
// ============================================================================
export async function enviarDecimoTerceiroContabAssinaturaAction(payload: {
  funcionarioNome: string; ano: number; parcela: 1 | 2; usuarioNome: string; sandbox: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { ano, parcela, usuarioNome, sandbox } = payload;
  try {
    const { data: f } = await db.from('folha_funcionarios')
      .select('id, nome_completo, cpf, celular, email, empresa_id')
      .eq('nome_completo', payload.funcionarioNome).eq('ativo', true).limit(1).maybeSingle();
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!f || !empresaPermitida(empresasPermitidas, f.empresa_id)) return { ok: false, erro: 'Funcionário não encontrado.' };

    const marcador = marcadorAssinatura13(ano, parcela);
    const { data: existente } = await db.from('folha_holerite_assinaturas').select('status').eq('funcionario_nome', f.nome_completo).eq('mes_referencia', marcador).maybeSingle();
    if (existente?.status === 'ASSINADO') return { ok: false, erro: 'Esta parcela já foi assinada. Não é possível reenviar.' };

    const cpfLimpo = (f.cpf || '').replace(/\D/g, '');
    if (cpfLimpo.length !== 11) return { ok: false, erro: `CPF de ${f.nome_completo} ausente ou inválido. Preencha o CPF na ficha antes de enviar.` };
    const celularE164 = normalizarCelularBR(f.celular);
    if (!celularE164 && !f.email) return { ok: false, erro: `Informe celular ou e-mail de ${f.nome_completo} na ficha para enviar o link de assinatura.` };

    const { data: doc } = await db.from('folha_documentos_contabeis').select('storage_path')
      .eq('tipo', 'DECIMO_TERCEIRO').eq('funcionario_nome', f.nome_completo).eq('mes_referencia', `${ano}-P${parcela}`).maybeSingle();
    if (!doc?.storage_path) return { ok: false, erro: `Holerite do 13º (${parcela}ª parcela ${ano}) não importado para ${f.nome_completo}.` };
    const { data: blob } = await db.storage.from('documentos-folha').download(doc.storage_path);
    if (!blob) return { ok: false, erro: 'Não foi possível abrir o PDF do holerite da contabilidade.' };

    const autentique = await autentiqueCriarDocumento({
      nomeDocumento: `13º Salário ${parcela}ª Parcela ${ano} (contabilidade) — ${f.nome_completo}`,
      signatarioNome: f.nome_completo, signatarioCpf: cpfLimpo,
      signatarioCelular: celularE164 || undefined, signatarioEmail: f.email || undefined,
      pdfBuffer: new Uint8Array(await blob.arrayBuffer()),
      pdfNomeArquivo: `13o-salario-${parcela}a-parcela-${ano}-contabilidade-${slug(f.nome_completo)}.pdf`,
      sandbox
    });

    const { error } = await db.from('folha_holerite_assinaturas').upsert({
      funcionario_nome: f.nome_completo, empresa_id: f.empresa_id, mes_referencia: marcador,
      cpf: cpfLimpo, autentique_doc_id: autentique.docId, public_id: autentique.publicId, link_assinatura: autentique.linkAssinatura,
      status: 'ENVIADO', sandbox, enviado_por: usuarioNome || null, enviado_em: new Date().toISOString(), atualizado_em: new Date().toISOString()
    }, { onConflict: 'funcionario_nome,mes_referencia' });
    if (error) throw new Error(`Documento criado na Autentique (${autentique.docId}), mas falha ao gravar o controle: ${error.message}`);

    await registrarLogAuditoria({
      usuario_nome: usuarioNome || 'Sistema', acao: `ENVIOU ${parcela}ª PARCELA DO 13º (${ano}, CONTABILIDADE) PARA ASSINATURA (AUTENTIQUE)`,
      setor: 'RECURSOS HUMANOS / 13º SALÁRIO', equipamento_nome: f.nome_completo,
    });
    return { ok: true, info: { link: autentique.linkAssinatura } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// CONFERIR PAGAMENTOS NO BANCO — parcelas do 13º (Via Empresa e
// Contabilidade) que estão "no banco" (a API PIX aceitou) e ainda não têm a
// confirmação do Itaú: consulta cada pagamento no SISPAG e grava o status no
// item do lote. "Efetuado" dá a baixa (gravarStatusItauItemLote →
// confirmarItem13Pago). Pedido do usuário, 2026-11-29.
// ============================================================================
export async function conferirPagamentos13NoBancoAction(payload: { ano: number; empresaId: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, payload.empresaId)) return { ok: false, erro: 'Empresa fora do seu acesso.' };

  const db = supabaseAdmin();
  const { ano, empresaId } = payload;
  try {
    // O que está no banco sem baixa: { loteId, casa(item) } por parcela.
    const pendentes: { nome: string; parcela: 1 | 2; loteId: number; casa: (i: any) => boolean }[] = [];

    const { data: linhas13 } = await db.from('folha_decimo_terceiro')
      .select('id, funcionario_nome, parcela1_enviado_lote_id, parcela1_pago_em, parcela2_enviado_lote_id, parcela2_pago_em')
      .eq('ano', ano).eq('empresa_id', empresaId);
    (linhas13 || []).forEach(l => {
      ([1, 2] as const).forEach(p => {
        const loteId = (l as any)[`parcela${p}_enviado_lote_id`];
        if (loteId && !(l as any)[`parcela${p}_pago_em`]) {
          pendentes.push({ nome: l.funcionario_nome, parcela: p, loteId, casa: i => i.fonte === `DECIMO_TERCEIRO_P${p}` && i.decimoTerceiroId === l.id });
        }
      });
    });

    const { data: funcsEmpresa } = await db.from('folha_funcionarios').select('nome_completo').eq('empresa_id', empresaId);
    const nomesEmpresa = (funcsEmpresa || []).map(f => f.nome_completo);
    if (nomesEmpresa.length > 0) {
      const { data: docs } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, mes_referencia, enviado_lote_id')
        .eq('tipo', 'DECIMO_TERCEIRO').in('mes_referencia', [`${ano}-P1`, `${ano}-P2`]).in('funcionario_nome', nomesEmpresa)
        .not('enviado_em', 'is', null).is('pago_em', null);
      (docs || []).forEach(d => {
        if (!d.enviado_lote_id) return;
        pendentes.push({
          nome: d.funcionario_nome, parcela: d.mes_referencia.endsWith('-P1') ? 1 : 2, loteId: d.enviado_lote_id,
          casa: i => i.fonte === 'DECIMO_TERCEIRO' && i.funcionario_nome === d.funcionario_nome && i.documentoContabilRef === d.mes_referencia,
        });
      });
    }
    if (pendentes.length === 0) return { ok: true, info: { consultados: 0, pagos: 0, aguardando: [], falhas: [] } };

    const ctx = await contextoEnvioItau();
    if (!ctx.ok) return { ok: false, erro: ctx.erro };

    const loteIds = [...new Set(pendentes.map(p => p.loteId))];
    const { data: lotes } = await db.from('financeiro_lotes_pagamento').select('id, itens').in('id', loteIds);
    const itensPorLote = new Map((lotes || []).map(l => [l.id, Array.isArray(l.itens) ? l.itens : []]));

    let pagos = 0;
    const aguardando: string[] = [];
    const falhas: string[] = [];
    for (const p of pendentes.slice(0, 60)) {
      const rotulo = `${p.nome} (${p.parcela}ª)`;
      const item = (itensPorLote.get(p.loteId) || []).find(p.casa);
      if (!item?.api_cod_pagamento) { falhas.push(`${rotulo}: pagamento não encontrado no lote #${p.loteId}`); continue; }
      const { ok, data } = await consultarPagamentoSispag(ctx.ambiente, item.api_cod_pagamento);
      if (!ok) { falhas.push(`${rotulo}: o Itaú não respondeu à consulta`); continue; }
      const statusBruto = String((data?.data ?? data)?.dados_pagamento?.status || '');
      await gravarStatusItauItemLote(db, p.loteId, item.api_cod_pagamento, statusBruto, motivoRejeicaoItau((data?.data ?? data)?.dados_pagamento));
      if (semAcento(statusBruto) === STATUS_ITAU_EFETUADO) pagos++;
      else aguardando.push(`${rotulo}: ${statusBruto || 'sem status'}`);
    }

    await registrarLogAuditoria({
      usuario_nome: acesso.perfil.nome, acao: `CONFERIU NO ITAÚ OS PAGAMENTOS DO 13º (${ano}) — ${pagos} BAIXA(S)`,
      setor: 'RECURSOS HUMANOS / 13º SALÁRIO',
    });
    return { ok: true, info: { consultados: Math.min(pendentes.length, 60), restantes: Math.max(0, pendentes.length - 60), pagos, aguardando, falhas } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export async function consultarAssinatura13Action(payload: { id: number; parcela: 1 | 2 }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDecimo13(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  const { data: r } = await db.from('folha_decimo_terceiro').select('funcionario_id, funcionario_nome, empresa_id, ano').eq('id', payload.id).maybeSingle();
  if (!r) return { ok: false, erro: '13º não encontrado.' };
  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, r.empresa_id)) return { ok: false, erro: '13º não encontrado.' };
  return consultarAssinaturaAction({ funcionarioId: r.funcionario_id, funcionarioNome: r.funcionario_nome, mesReferencia: marcadorAssinatura13(r.ano, payload.parcela) }, accessToken);
}

export async function baixarAssinado13Action(payload: { id: number; parcela: 1 | 2 }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDecimo13(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  const { data: r } = await db.from('folha_decimo_terceiro').select('funcionario_id, funcionario_nome, empresa_id, ano').eq('id', payload.id).maybeSingle();
  if (!r) return { ok: false, erro: '13º não encontrado.' };
  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, r.empresa_id)) return { ok: false, erro: '13º não encontrado.' };
  return baixarAssinadoAction({ funcionarioId: r.funcionario_id, funcionarioNome: r.funcionario_nome, mesReferencia: marcadorAssinatura13(r.ano, payload.parcela) }, accessToken);
}

// ============================================================================
// LISTAGEM PARA A ABA "13º SALÁRIO" DE /admin/rh/assinaturas
// ============================================================================
export async function listarAssinaturas13Action(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDecimo13(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    let q = db.from('folha_holerite_assinaturas').select('*').like('mes_referencia', '13-%').order('enviado_em', { ascending: false });
    if (empresasPermitidas) q = q.or(`empresa_id.is.null,empresa_id.in.(${empresasPermitidas.join(',') || '0'})`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);

    const linhas = (data || []).map(a => {
      const m = String(a.mes_referencia).match(/^13-(\d+)-P([12])$/);
      return { ...a, ano13: m ? Number(m[1]) : null, parcela13: m ? Number(m[2]) : null };
    });

    const pares = linhas.filter(l => l.ano13 != null).map(l => ({ nome: l.funcionario_nome, ano: l.ano13 as number }));
    const idsPorChave: Record<string, number> = {};
    if (pares.length > 0) {
      const anos = Array.from(new Set(pares.map(p => p.ano)));
      const nomes = Array.from(new Set(pares.map(p => p.nome)));
      const { data: linhas13 } = await db.from('folha_decimo_terceiro').select('id, funcionario_nome, ano').in('ano', anos).in('funcionario_nome', nomes);
      (linhas13 || []).forEach(l => { idsPorChave[`${l.funcionario_nome}::${l.ano}`] = l.id; });
    }

    const resultado = linhas.map(l => ({
      ...l,
      decimoTerceiroId: l.ano13 != null ? (idsPorChave[`${l.funcionario_nome}::${l.ano13}`] ?? null) : null
    }));

    return { ok: true, info: { assinaturas: resultado } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
