'use server';

// app/admin/rh/actions/actions-ferias-pagamento.ts
// Pagamento de Férias em /admin/rh/ferias-afastamentos (pedido do usuário,
// 2026-11-29 — mesmo modelo do 13º):
// - "Via Empresa": contrato com ferias_pela_empresa=true e "Recebe fechamento
//   (nossa folha)". Valor CHEIO por período agendado, na base escolhida no
//   Modelo de Contrato (ferias_base, app/lib/calculoFerias.ts — pedido de
//   2026-12-03): Contrato (padrão) = salário do contrato ÷ 30 × dias; Contrato
//   + 1/3; ou Holerite (o valor do recibo de férias da contabilidade). Abono
//   pecuniário na mesma base, sem INSS/IRRF; o holerite da contabilidade não é
//   descontado (só aparece como informação); ou um total digitado. Fechar congela
//   em folha_ferias (colunas pag_*); assinatura via Autentique reaproveitando
//   folha_holerite_assinaturas com marcador "FERIAS-{id}"; pagamento pelo lote
//   PIX do Financeiro RH (fonte FERIAS_EMPRESA) ou marcado à mão.
// - "Via Contabilidade": recebe_holerite_contabilidade=true (e não Via
//   Empresa) — só leitura do recibo de férias importado em "📥 Importar Aviso + Recibo"
//   (folha_documentos_contabeis, tipo FERIAS, mes_referencia = ano).
// - "Sem férias pagas aqui": os demais ativos, com o motivo.
import { supabaseAdmin } from '../../../lib/supabase';
import { filtrarFicha } from '../../../lib/funcionarioRef';
import { validarAcesso, validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { autentiqueCriarDocumento } from '../../../lib/autentique';
import { gerarDemonstrativoPdf } from '../../../lib/gerarDemonstrativoPdf';
import { calcularFerias, feriasComValorDigitado, normalizarBaseFerias, type BaseFerias, type ResultadoFerias } from '../../../lib/calculoFerias';
import { mergePdfs } from '../../../lib/mergePdf';
import { pensoesSobrePagamento, totalPensoes, vencimentoFerias, referenciaPensaoFerias, chaveContabilFerias, type PensaoNoHolerite } from '../../../lib/pensaoAlimenticia';
import { gerarOpsPensao } from '../../../lib/opPensao';
import { avisoConferenciaPensao, anexarValoresContabil, pensoesComValorContabil } from '../../../lib/pensaoContabil';
import { indexarFeriados, feriadosDaEmpresa } from '../../../lib/feriados';
import { contextoEnvioItau, consultarPagamentoSispag, semAcento, STATUS_ITAU_EFETUADO } from '../../../lib/itauSispag';
import { gravarStatusItauItemLote, motivoRejeicaoItau } from '../../../lib/loteStatusItau';

// PENSÃO ALIMENTÍCIA nas férias (pedido do usuário, 2026-12-05): só pensões em
// percentual com "Desconta nas férias", ativas no mês do início do gozo, sobre
// o total das férias. O total gravado continua cheio; o lote paga total −
// pensão e a OP do beneficiário nasce no fechamento, vencendo 2 dias antes do
// gozo (prazo do pagamento das férias).
const pensaoDasFerias = (pensoes: any[], p: any, valorTotal: number): PensaoNoHolerite[] =>
  pensoesSobrePagamento(pensoes, String(p.data_inicio_gozo || '').slice(0, 7), valorTotal, 'incide_ferias', 'férias', chaveContabilFerias(p.data_inicio_gozo));
async function tabelaPensaoExiste(db: ReturnType<typeof supabaseAdmin>) {
  const { error } = await db.from('folha_pensao_alimenticia').select('id').limit(1);
  return !error;
}

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/ferias-afastamentos';
const SETOR = 'RECURSOS HUMANOS / FÉRIAS';

// Marcadores em folha_holerite_assinaturas.mes_referencia (mesmo mecanismo do
// 13º): Via Empresa = um por período; Via Contabilidade (só holerite) = o
// holerite de férias do ano.
const marcadorAssinaturaFerias = (id: number) => `FERIAS-${id}`;
const marcadorAssinaturaFeriasContab = (ano: string | number) => `FERIAS-CONTAB-${ano}`;

// PDF das férias da contabilidade do ano (mes_referencia = ano): o AVISO
// (tipo AVISO_FERIAS, se importado) seguido do RECIBO (tipo FERIAS), num PDF
// só — os dois vão juntos para assinatura (pedido de 2026-12-03). Sem recibo
// devolve null (é ele que tem o valor). Importação em lote: aba Pagamento →
// "📥 Importar Aviso + Recibo" (Separar Holerites não tem mais o tipo Férias).
async function pdfHoleriteContabFerias(db: ReturnType<typeof supabaseAdmin>, funcionarioNome: string, ano: string | number): Promise<Uint8Array | null> {
  const { data: docs } = await db.from('folha_documentos_contabeis').select('tipo, storage_path')
    .in('tipo', ['AVISO_FERIAS', 'FERIAS']).eq('funcionario_nome', funcionarioNome).eq('mes_referencia', String(ano));
  const baixar = async (tipo: string) => {
    const doc = (docs || []).find(d => d.tipo === tipo);
    if (!doc?.storage_path) return null;
    const { data: blob } = await db.storage.from('documentos-folha').download(doc.storage_path);
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  };
  const recibo = await baixar('FERIAS');
  if (!recibo) return null;
  const aviso = await baixar('AVISO_FERIAS');
  return aviso ? await mergePdfs([aviso, recibo]) : recibo;
}
const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
const dataBR = (iso: string | null) => iso ? iso.split('-').reverse().join('/') : '—';

const normalizarCelularBR = (celular?: string | null): string | null => {
  if (!celular) return null;
  const digits = celular.replace(/\D/g, '');
  if (digits.length < 10) return null;
  return `+${digits.startsWith('55') ? digits : `55${digits}`}`;
};

async function nomeEmpresa(db: ReturnType<typeof supabaseAdmin>, empresaId: number | null | undefined): Promise<string> {
  if (!empresaId) return 'RENTECH';
  const { data } = await db.from('empresas').select('nome').eq('id', empresaId).maybeSingle();
  return data?.nome || 'RENTECH';
}

// Salário de referência das férias = o do CONTRATO (com ou sem 1/3), ou o
// holerite de férias da contabilidade, conforme ferias_base do Modelo de Contrato. Só contrato = férias
// sobre o contrato; holerite + contrato = contrato total menos o holerite de
// férias que a contabilidade paga; só holerite = Via Contabilidade.
const salarioDe = (f: { salario_folha: number | null; salario_contrato: number | null }) =>
  Number(f.salario_contrato) > 0 ? Number(f.salario_contrato) : Number(f.salario_folha || 0);

// Contrato com holerite da contabilidade E nossa folha (null conta como
// marcado, igual à tela de Parâmetros).
const ehHoleriteMaisContrato = (regra: any) => !!regra && regra.recebe_holerite !== false && regra.recebe_fechamento !== false;

// Contexto de um período da Via Empresa: se é holerite + contrato e, nesse
// caso, o valor lido do holerite de férias da contabilidade (ano do gozo).
async function contextoFerias(db: ReturnType<typeof supabaseAdmin>, f: { nome_completo: string; tipo_contrato: string | null }, p: any) {
  const { data: regra } = await db.from('folha_parametros').select('*').eq('nome_regra', f.tipo_contrato || '').maybeSingle();
  const holeriteMaisContrato = ehHoleriteMaisContrato(regra);
  const base = normalizarBaseFerias(regra?.ferias_base);
  let valorHoleriteContab: number | null = null;
  if (holeriteMaisContrato && p.data_inicio_gozo) {
    const { data: doc } = await db.from('folha_documentos_contabeis').select('valor_ocr')
      .eq('tipo', 'FERIAS').eq('funcionario_nome', f.nome_completo).eq('mes_referencia', String(p.data_inicio_gozo).slice(0, 4)).maybeSingle();
    valorHoleriteContab = doc?.valor_ocr != null ? Number(doc.valor_ocr) : null;
  }
  return { holeriteMaisContrato, valorHoleriteContab, base };
}

// Valores de um período: congelados se o pagamento já foi fechado; senão, o
// cálculo ao vivo (ou o total digitado na tela, na prévia).
function valoresDoPeriodo(p: any, salarioBase: number, valorDigitado: number | null | undefined, holeriteContab: number, base: BaseFerias): ResultadoFerias {
  if (p.pag_fechado_em) {
    return {
      salarioBase: Number(p.pag_salario_base), diasGozo: p.dias_gozo || 0, diasAbono: p.dias_abono || 0,
      // Base congelada: com 1/3 gravado foi "Contrato + 1/3"; sem 1/3, vale a
      // base atual do contrato (Contrato ou Holerite).
      base: Number(p.pag_valor_terco || 0) > 0 ? 'CONTRATO_TERCO' : (base === 'HOLERITE' ? 'HOLERITE' : 'CONTRATO'),
      valorGozo: Number(p.pag_valor_gozo || 0), valorTerco: Number(p.pag_valor_terco || 0),
      valorAbono: Number(p.pag_valor_abono || 0), valorTercoAbono: Number(p.pag_valor_terco_abono || 0),
      holeriteContab: Math.max(0, holeriteContab || 0),
      valorTotal: Number(p.pag_valor_total || 0), manual: !!p.pag_manual
    };
  }
  if (valorDigitado != null && valorDigitado > 0) return feriasComValorDigitado(salarioBase, p.dias_gozo || 0, p.dias_abono || 0, valorDigitado, base, holeriteContab);
  return calcularFerias(salarioBase, p.dias_gozo || 0, p.dias_abono || 0, holeriteContab, base);
}

function pdfFerias(p: any, v: ResultadoFerias, ficha: { nome: string; cpf: string | null; cargo: string | null; tipoContrato: string | null }, empresaNome: string, pensoes: PensaoNoHolerite[] = []) {
  const creditos = v.manual
    ? [{ descricao: `Férias - ${v.diasGozo} dias${v.diasAbono ? ` + ${v.diasAbono} vendidos` : ''}`, valor: v.valorTotal }]
    : [
        { descricao: v.base === 'HOLERITE' ? `Férias - ${v.diasGozo} dias (holerite da contabilidade)` : `Férias - ${v.diasGozo} dias`, valor: v.valorGozo },
        { descricao: '1/3 de férias', valor: v.valorTerco },
        { descricao: `Abono pecuniário - ${v.diasAbono} dias`, valor: v.valorAbono },
        { descricao: '1/3 sobre o abono', valor: v.valorTercoAbono },
      ].filter(c => c.valor > 0);
  // Valor cheio: o holerite da contabilidade não entra como débito (2026-12-03).
  const debitos: { descricao: string; valor: number }[] = pensoes.map(pn => ({ descricao: pn.descricao, valor: Number(pn.valor) }));
  return gerarDemonstrativoPdf({
    ...ficha, referente: 'Férias', subtitulo: `Férias - ${dataBR(p.data_inicio_gozo)} a ${dataBR(p.data_fim_gozo)}`,
    valorLiquido: v.valorTotal - totalPensoes(pensoes), creditos, debitos, manual: v.manual,
    calculadoEm: p.pag_fechado_em || null, empresaNome
  });
}

// ============================================================================
// PAINEL — três listas do ano (pelo início do gozo), de UMA empresa.
// ============================================================================
export async function painelPagamentoFeriasAction(payload: { ano: number; empresaId: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { ano, empresaId } = payload;
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!empresaPermitida(empresasPermitidas, empresaId)) return { ok: false, erro: 'Você não tem permissão para ver as férias desta empresa.' };

    // select('*'): ferias_base só existe depois do SQL folha_parametros_ferias_base.
    const { data: regras } = await db.from('folha_parametros').select('*');
    // Via Empresa: "Recebe Férias pela empresa?" com "Recebe fechamento (nossa
    // folha)" (null conta como marcado). Só holerite fica na Via Contabilidade;
    // holerite + contrato é Via Empresa pagando a diferença.
    const regrasEmpresa = new Set((regras || []).filter(r => r.ferias_pela_empresa === true && r.recebe_fechamento !== false).map(r => r.nome_regra));
    const regrasContab = new Set((regras || []).filter(r => r.recebe_holerite_contabilidade === true && !regrasEmpresa.has(r.nome_regra)).map(r => r.nome_regra));
    const regraPorNome: Record<string, any> = {};
    (regras || []).forEach(r => { regraPorNome[r.nome_regra] = r; });

    const { data: funcs, error: erroFuncs } = await db.from('folha_funcionarios')
      .select('id, nome_completo, cargo, tipo_contrato, salario_folha, salario_contrato, data_admissao, empresa_id')
      .eq('ativo', true).eq('empresa_id', empresaId).order('nome_completo');
    if (erroFuncs) throw new Error(erroFuncs.message);

    const funcsEmpresa = (funcs || []).filter(f => regrasEmpresa.has(f.tipo_contrato));
    const funcsContab = (funcs || []).filter(f => regrasContab.has(f.tipo_contrato));
    const funcPorNome: Record<string, any> = {};
    (funcs || []).forEach(f => { funcPorNome[f.nome_completo] = f; });

    const nomesComFerias = [...funcsEmpresa, ...funcsContab].map(f => f.nome_completo);
    const { data: periodos } = nomesComFerias.length
      ? await db.from('folha_ferias').select('*')
          .eq('status', 'AGENDADA').gte('data_inicio_gozo', `${ano}-01-01`).lte('data_inicio_gozo', `${ano}-12-31`)
          .in('funcionario_nome', nomesComFerias).order('data_inicio_gozo')
      : { data: [] as any[] };

    // ---- Via Empresa ----
    const periodosEmpresa = (periodos || []).filter(p => regrasEmpresa.has(funcPorNome[p.funcionario_nome]?.tipo_contrato));
    // Pensão alimentícia: congelada no fechamento; em aberto, ao vivo.
    const pensoesPorNome: Record<string, any[]> = {};
    if (periodosEmpresa.length) {
      const { data: pens, error: ePens } = await db.from('folha_pensao_alimenticia').select('*').in('funcionario_nome', Array.from(new Set(periodosEmpresa.map(p => p.funcionario_nome))));
      if (!ePens) (await anexarValoresContabil(db, pens || [])).forEach(x => { (pensoesPorNome[x.funcionario_nome] ||= []).push(x); });
    }
    const { data: assinaturas } = periodosEmpresa.length
      ? await db.from('folha_holerite_assinaturas').select('mes_referencia, status').in('mes_referencia', periodosEmpresa.map(p => marcadorAssinaturaFerias(p.id)))
      : { data: [] as any[] };
    const assinaturaPorMarcador: Record<string, string> = {};
    (assinaturas || []).forEach(a => { assinaturaPorMarcador[a.mes_referencia] = a.status; });

    // Holerite + contrato: holerite de férias da contabilidade do ano do gozo,
    // só informação (base Holerite: é o próprio valor das férias).
    const docFeriasPorChave: Record<string, number | null> = {};
    const avisoPorChave = new Set<string>();
    const nomesHc = periodosEmpresa.filter(p => ehHoleriteMaisContrato(regraPorNome[funcPorNome[p.funcionario_nome]?.tipo_contrato])).map(p => p.funcionario_nome);
    if (nomesHc.length) {
      const anos = Array.from(new Set(periodosEmpresa.map(p => String(p.data_inicio_gozo).slice(0, 4))));
      const { data: docsHc } = await db.from('folha_documentos_contabeis').select('funcionario_nome, mes_referencia, tipo, valor_ocr')
        .in('tipo', ['FERIAS', 'AVISO_FERIAS']).in('mes_referencia', anos).in('funcionario_nome', nomesHc);
      (docsHc || []).forEach(d => {
        const chave = `${d.funcionario_nome}|${d.mes_referencia}`;
        if (d.tipo === 'AVISO_FERIAS') avisoPorChave.add(chave);
        else docFeriasPorChave[chave] = d.valor_ocr != null ? Number(d.valor_ocr) : null;
      });
    }

    const linhasEmpresa = periodosEmpresa.map(p => {
      const f = funcPorNome[p.funcionario_nome];
      const hc = ehHoleriteMaisContrato(regraPorNome[f.tipo_contrato]);
      const chaveDoc = `${f.nome_completo}|${String(p.data_inicio_gozo).slice(0, 4)}`;
      const holeriteContab = hc ? { importado: chaveDoc in docFeriasPorChave, valor: docFeriasPorChave[chaveDoc] ?? null, aviso: avisoPorChave.has(chaveDoc) } : null;
      const base = normalizarBaseFerias(regraPorNome[f.tipo_contrato]?.ferias_base);
      return {
        id: p.id as number,
        modo: hc ? 'HOLERITE_MAIS_CONTRATO' : 'CONTRATO',
        baseFerias: base,
        holeriteContab,
        func: { nome_completo: f.nome_completo, cargo: f.cargo, empresa_id: f.empresa_id, salario_contrato: salarioDe(f), data_admissao: f.data_admissao },
        periodo: {
          aquisitivoInicio: p.periodo_aquisitivo_inicio, aquisitivoFim: p.periodo_aquisitivo_fim,
          gozoInicio: p.data_inicio_gozo, gozoFim: p.data_fim_gozo, diasGozo: p.dias_gozo || 0, diasAbono: p.dias_abono || 0
        },
        valores: valoresDoPeriodo(p, salarioDe(f), null, holeriteContab?.valor ?? 0, base),
        // Pensão: fechado = gravada; aberto = pensões em % para a tela recalcular
        // sobre o total (sugerido ou digitado).
        pensaoValor: p.pag_fechado_em ? Number(p.pag_valor_pensao || 0) : null,
        pensoesPercentuais: p.pag_fechado_em ? [] : (pensoesPorNome[f.nome_completo] || []).filter(x => (x.tipo_valor === 'PERCENTUAL' || x.usar_valor_contabilidade) && x.incide_ferias)
          .map(x => ({ id: x.id, descricao: x.descricao, beneficiario_nome: x.beneficiario_nome, tipo_valor: x.tipo_valor, percentual: x.percentual, valor: null, base_percentual: x.base_percentual, incide_13: x.incide_13, incide_ferias: true, mes_inicio: x.mes_inicio, mes_fim: x.mes_fim, usar_valor_contabilidade: !!x.usar_valor_contabilidade, contabil: x.contabil || null })),
        // enviadoLoteId: no banco (lote PIX aceito), aguardando o "Efetuado" do Itaú — igual ao 13º.
        fechamento: p.pag_fechado_em ? { fechadoEm: p.pag_fechado_em, fechadoPor: p.pag_fechado_por, pagoEm: p.pago_em, pagoLoteId: p.pago_lote_id, enviadoLoteId: p.pag_enviado_em ? (p.pag_enviado_lote_id ?? null) : null } : null,
        statusAssinatura: assinaturaPorMarcador[marcadorAssinaturaFerias(p.id)] || null,
      };
    });

    // ---- Via Contabilidade (aviso + recibo de férias do ano, importados na aba Pagamento) ----
    const linhasContab: any[] = [];
    if (funcsContab.length) {
      const { data: docs } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, tipo, valor_ocr').in('tipo', ['FERIAS', 'AVISO_FERIAS']).eq('mes_referencia', String(ano))
        .in('funcionario_nome', funcsContab.map(f => f.nome_completo));
      const docPorNome: Record<string, { valorOcr: number | null }> = {};
      const avisoPorNome = new Set<string>();
      (docs || []).forEach(d => {
        if (d.tipo === 'AVISO_FERIAS') avisoPorNome.add(d.funcionario_nome);
        else docPorNome[d.funcionario_nome] = { valorOcr: d.valor_ocr != null ? Number(d.valor_ocr) : null };
      });
      const periodoPorNome: Record<string, any> = {};
      (periodos || []).forEach(p => { if (!periodoPorNome[p.funcionario_nome]) periodoPorNome[p.funcionario_nome] = p; });
      const { data: assinContab } = await db.from('folha_holerite_assinaturas').select('funcionario_nome, status')
        .eq('mes_referencia', marcadorAssinaturaFeriasContab(ano)).in('funcionario_nome', funcsContab.map(f => f.nome_completo));
      const assinContabPorNome: Record<string, string> = {};
      (assinContab || []).forEach(a => { assinContabPorNome[a.funcionario_nome] = a.status; });
      funcsContab.forEach(f => {
        const p = periodoPorNome[f.nome_completo];
        const doc = docPorNome[f.nome_completo] || null;
        const aviso = avisoPorNome.has(f.nome_completo);
        if (!p && !doc && !aviso) return; // sem férias neste ano
        linhasContab.push({
          func: { nome_completo: f.nome_completo, cargo: f.cargo, empresa_id: f.empresa_id },
          periodo: p ? { gozoInicio: p.data_inicio_gozo, gozoFim: p.data_fim_gozo, diasGozo: p.dias_gozo || 0, diasAbono: p.dias_abono || 0 } : null,
          documento: doc,
          aviso,
          statusAssinatura: assinContabPorNome[f.nome_completo] || null
        });
      });
    }

    // ---- Sem férias pagas aqui ----
    const linhasSem = (funcs || [])
      .filter(f => !regrasEmpresa.has(f.tipo_contrato) && !regrasContab.has(f.tipo_contrato))
      .map(f => {
        const regra = f.tipo_contrato ? regraPorNome[f.tipo_contrato] : null;
        const motivo = !f.tipo_contrato
          ? 'Sem Modelo de Contrato na ficha'
          : !regra
            ? `Modelo de Contrato "${f.tipo_contrato}" não existe em Parâmetros`
            : regra.ferias_pela_empresa === true
              ? 'Marcado "Recebe Férias pela empresa", mas o contrato não recebe fechamento (nossa folha) — a opção fica sem efeito'
              : 'Contrato não recebe férias pela empresa nem entra na separação dos PDFs da contabilidade';
        return { func: { nome_completo: f.nome_completo, cargo: f.cargo, tipo_contrato: f.tipo_contrato }, motivo };
      });

    return { ok: true, info: { linhasEmpresa, linhasContab, linhasSem, semRegraConfigurada: regrasEmpresa.size === 0 } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// Carrega o período + a ficha, já checando empresa. Usado pelas ações abaixo.
async function carregarPeriodo(db: ReturnType<typeof supabaseAdmin>, acesso: any, id: number) {
  const { data: p } = await db.from('folha_ferias').select('*').eq('id', id).maybeSingle();
  if (!p) return { erro: 'Período de férias não encontrado.' };
  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, p.empresa_id)) return { erro: 'Período de férias não encontrado.' };
  const { data: f } = await filtrarFicha(
    db.from('folha_funcionarios').select('id, nome_completo, cpf, celular, email, cargo, tipo_contrato, salario_folha, salario_contrato, data_admissao, empresa_id'),
    { funcionarioId: p.funcionario_id, funcionarioNome: p.funcionario_nome }
  ).maybeSingle();
  if (!f) return { erro: `Ficha de ${p.funcionario_nome} não encontrada.` };
  return { p, f };
}

// ============================================================================
// FECHAR — congela o valor de um período agendado (sugerido ou digitado).
// ============================================================================
export async function fecharPagamentoFeriasAction(payload: { id: number; valorDigitado?: number | null; usuarioNome: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const r = await carregarPeriodo(db, acesso, payload.id);
    if ('erro' in r) return { ok: false, erro: r.erro };
    const { p, f } = r;
    if (p.pag_fechado_em) return { ok: false, erro: 'O pagamento destas férias já está fechado.' };
    if (p.status !== 'AGENDADA' || !p.data_inicio_gozo) return { ok: false, erro: 'Agende o gozo das férias antes de fechar o pagamento.' };
    // Sem data de admissão não fecha — mesma trava do 13º (pedido de 2026-11-28).
    if (!f.data_admissao) return { ok: false, erro: `Preencha a data de admissão na ficha de ${f.nome_completo} antes de fechar.` };

    const digitado = payload.valorDigitado != null && payload.valorDigitado > 0 ? payload.valorDigitado : null;
    // Base "Holerite": o valor É o do recibo de férias da contabilidade — sem
    // ele lido não fecha, a não ser que o RH digite o total.
    const ctx = await contextoFerias(db, f, p);
    if (ctx.base === 'HOLERITE' && !digitado && ctx.valorHoleriteContab == null) {
      return { ok: false, erro: `O Modelo de Contrato de ${f.nome_completo} usa a base "Holerite": importe e leia o recibo de férias da contabilidade de ${String(p.data_inicio_gozo).slice(0, 4)} antes de fechar, ou digite o total.` };
    }
    const v = valoresDoPeriodo(p, salarioDe(f), digitado, ctx.valorHoleriteContab ?? 0, ctx.base);
    if (!(v.valorTotal > 0)) return { ok: false, erro: 'Valor zerado — digite o valor ou confira o salário na ficha antes de fechar.' };

    const comPensao = await tabelaPensaoExiste(db);
    const pensoesFunc = comPensao ? await pensoesComValorContabil(db, f.id, f.nome_completo) : [];
    const pensao = pensaoDasFerias(pensoesFunc, p, v.valorTotal);

    const { error } = await db.from('folha_ferias').update({
      ...(comPensao ? { pag_valor_pensao: totalPensoes(pensao), pag_pensao_detalhe: pensao } : {}),
      pag_salario_base: v.salarioBase, pag_valor_gozo: v.valorGozo, pag_valor_terco: v.valorTerco,
      pag_valor_abono: v.valorAbono, pag_valor_terco_abono: v.valorTercoAbono, pag_valor_total: v.valorTotal,
      pag_manual: v.manual, pag_fechado_em: new Date().toISOString(), pag_fechado_por: payload.usuarioNome,
      atualizado_em: new Date().toISOString()
    }).eq('id', p.id);
    if (error) throw new Error(error.message);

    await registrarLogAuditoria({ usuario_nome: payload.usuarioNome, acao: `FECHOU PAGAMENTO DE FÉRIAS (${dataBR(p.data_inicio_gozo)}): ${p.funcionario_nome}`, setor: SETOR });

    // OP do beneficiário da pensão (vence no prazo do pagamento das férias).
    let opsPensao = null;
    if (pensoesFunc.length > 0) {
      const { data: fers } = await db.from('folha_feriados').select('*');
      const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
      opsPensao = await gerarOpsPensao(db, {
        referencia: referenciaPensaoFerias(p.id),
        rotuloPagamento: `Férias ${dataBR(p.data_inicio_gozo)}`,
        vencimento: vencimentoFerias(p.data_inicio_gozo, feriadosDaEmpresa(indexarFeriados(fers), f.empresa_id ?? null), hoje),
        funcionario: { nome: f.nome_completo, empresaId: f.empresa_id ?? null },
        linhas: pensao,
        pensaoIdsDoFuncionario: pensoesFunc.map(x => x.id),
        solicitante: { nome: payload.usuarioNome || acesso.perfil.nome, email: acesso.perfil.email },
      });
      // Confronto com o recibo de férias da contabilidade do ano, se já importado.
      const aviso = await avisoConferenciaPensao(db, { funcionarioId: f.id, funcionarioNome: f.nome_completo }, 'FERIAS',
        String(p.data_inicio_gozo).slice(0, 4), totalPensoes(pensao), `férias de ${dataBR(p.data_inicio_gozo)}`);
      if (aviso) opsPensao.avisos.push(aviso);
    }
    return { ok: true, info: { opsPensao } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// REABRIR — só antes de pago (manual ou pelo lote).
export async function reabrirPagamentoFeriasAction(payload: { id: number; usuarioNome: string; descricao: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const r = await carregarPeriodo(db, acesso, payload.id);
    if ('erro' in r) return { ok: false, erro: r.erro };
    const { p } = r;
    if (p.pago_em) return { ok: false, erro: 'Estas férias já foram pagas. Desfaça a marcação de pago antes (se foi manual).' };
    if (p.pag_enviado_em) return { ok: false, erro: `Estas férias já foram enviadas ao banco pelo lote PIX (lote #${p.pag_enviado_lote_id}). Se o Itaú recusou, reabra o item no lote do Financeiro RH primeiro.` };
    const { error } = await db.from('folha_ferias').update({
      ...(await tabelaPensaoExiste(db) ? { pag_valor_pensao: 0, pag_pensao_detalhe: null } : {}),
      pag_salario_base: null, pag_valor_gozo: null, pag_valor_terco: null, pag_valor_abono: null,
      pag_valor_terco_abono: null, pag_valor_total: null, pag_manual: false,
      pag_fechado_em: null, pag_fechado_por: null, atualizado_em: new Date().toISOString()
    }).eq('id', p.id);
    if (error) throw new Error(error.message);
    await registrarLogAuditoria({ usuario_nome: payload.usuarioNome, acao: `REABRIU PAGAMENTO DE FÉRIAS (${dataBR(p.data_inicio_gozo)}): ${p.funcionario_nome} — ${payload.descricao}`, setor: SETOR });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// MARCAR/DESMARCAR PAGA À MÃO — desmarcar só se não veio do lote.
export async function marcarFeriasPagaAction(payload: { id: number; pago: boolean; usuarioNome: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const r = await carregarPeriodo(db, acesso, payload.id);
    if ('erro' in r) return { ok: false, erro: r.erro };
    const { p } = r;
    if (!p.pag_fechado_em) return { ok: false, erro: 'Feche o pagamento antes de marcar como pago.' };
    if (payload.pago) {
      if (p.pago_em) return { ok: true };
      // No banco pelo lote PIX: a baixa vem da confirmação do Itaú, não daqui.
      if (p.pag_enviado_em) return { ok: false, erro: `Estas férias estão no banco (lote #${p.pag_enviado_lote_id}). A baixa vem quando o Itaú confirmar o pagamento — use 🏦 Conferir pagamentos no banco.` };
      const { error } = await db.from('folha_ferias').update({ pago_em: new Date().toISOString(), atualizado_em: new Date().toISOString() }).eq('id', p.id);
      if (error) throw new Error(error.message);
    } else {
      if (p.pago_lote_id) return { ok: false, erro: 'Pagas pelo lote bancário do Financeiro — não é possível desmarcar por aqui.' };
      if (!p.pago_em) return { ok: true };
      const { error } = await db.from('folha_ferias').update({ pago_em: null, atualizado_em: new Date().toISOString() }).eq('id', p.id);
      if (error) throw new Error(error.message);
    }
    await registrarLogAuditoria({
      usuario_nome: payload.usuarioNome,
      acao: `${payload.pago ? 'MARCOU' : 'DESFEZ MARCAÇÃO DE'} FÉRIAS PAGAS À MÃO (${dataBR(p.data_inicio_gozo)}): ${p.funcionario_nome}`, setor: SETOR
    });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// Pacote de férias da Via Empresa (prévia e assinatura, pedido de
// 2026-11-29): só contrato = o nosso holerite; holerite + contrato = o nosso
// holerite + o aviso e o recibo de férias da contabilidade, num PDF só.
async function pacoteFeriasEmpresa(db: ReturnType<typeof supabaseAdmin>, p: any, f: any, valorDigitado: number | null): Promise<{ pdf: Uint8Array } | { erro: string }> {
  const ctx = await contextoFerias(db, f, p);
  const v = valoresDoPeriodo(p, salarioDe(f), valorDigitado, ctx.valorHoleriteContab ?? 0, ctx.base);
  if (!(v.valorTotal > 0)) return { erro: 'Valor zerado — não há holerite para mostrar.' };
  const pensao: PensaoNoHolerite[] = p.pag_fechado_em
    ? (p.pag_pensao_detalhe || [])
    : pensaoDasFerias(await pensoesComValorContabil(db, f.id, f.nome_completo), p, v.valorTotal);
  const nosso = await pdfFerias(p, v, { nome: f.nome_completo, cpf: f.cpf || null, cargo: f.cargo || null, tipoContrato: f.tipo_contrato || null }, await nomeEmpresa(db, f.empresa_id), pensao);
  if (!ctx.holeriteMaisContrato) return { pdf: nosso };
  const contab = await pdfHoleriteContabFerias(db, f.nome_completo, String(p.data_inicio_gozo).slice(0, 4));
  if (!contab) return { erro: `${f.nome_completo} recebe holerite + contrato: importe o recibo de férias da contabilidade de ${String(p.data_inicio_gozo).slice(0, 4)} (📥 Importar Aviso + Recibo, na aba Pagamento).` };
  return { pdf: await mergePdfs([nosso, contab]) };
}

// PRÉVIA — holerite das férias sem gravar nem enviar (aberto: valor da tela).
export async function previaHoleriteFeriasAction(payload: { id: number; valorDigitado?: number | null }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const r = await carregarPeriodo(db, acesso, payload.id);
    if ('erro' in r) return { ok: false, erro: r.erro };
    const pacote = await pacoteFeriasEmpresa(db, r.p, r.f, payload.valorDigitado ?? null);
    if ('erro' in pacote) return { ok: false, erro: pacote.erro };
    return { ok: true, info: { pdfBase64: Buffer.from(pacote.pdf).toString('base64') } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ENVIAR PARA ASSINATURA (Autentique) — mesma tabela/integração dos holerites.
export async function enviarFeriasAssinaturaAction(payload: { id: number; usuarioNome: string; sandbox: boolean }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const r = await carregarPeriodo(db, acesso, payload.id);
    if ('erro' in r) return { ok: false, erro: r.erro };
    const { p, f } = r;
    if (!p.pag_fechado_em) return { ok: false, erro: 'Feche o pagamento antes de enviar para assinatura.' };
    if (!(Number(p.pag_valor_total) > 0)) return { ok: false, erro: 'Valor zerado — reabra, corrija e feche de novo antes de enviar.' };

    const marcador = marcadorAssinaturaFerias(p.id);
    const { data: existente } = await db.from('folha_holerite_assinaturas').select('status').eq('funcionario_nome', p.funcionario_nome).eq('mes_referencia', marcador).maybeSingle();
    if (existente?.status === 'ASSINADO') return { ok: false, erro: 'Este holerite de férias já foi assinado. Não é possível reenviar.' };

    const cpfLimpo = (f.cpf || '').replace(/\D/g, '');
    if (cpfLimpo.length !== 11) return { ok: false, erro: `CPF de ${f.nome_completo} ausente ou inválido. Preencha o CPF na ficha antes de enviar.` };
    const celular = normalizarCelularBR(f.celular);
    if (!celular && !f.email) return { ok: false, erro: `Informe celular ou e-mail de ${f.nome_completo} na ficha para enviar o link de assinatura.` };

    const pacote = await pacoteFeriasEmpresa(db, p, f, null);
    if ('erro' in pacote) return { ok: false, erro: pacote.erro };
    const doc = await autentiqueCriarDocumento({
      nomeDocumento: `Férias ${dataBR(p.data_inicio_gozo)} a ${dataBR(p.data_fim_gozo)} — ${f.nome_completo}`,
      signatarioNome: f.nome_completo, signatarioCpf: cpfLimpo,
      signatarioCelular: celular || undefined, signatarioEmail: f.email || undefined,
      pdfBuffer: pacote.pdf, pdfNomeArquivo: `ferias-${p.data_inicio_gozo}-${slug(f.nome_completo)}.pdf`, sandbox: payload.sandbox
    });

    const { error } = await db.from('folha_holerite_assinaturas').upsert({
      funcionario_nome: p.funcionario_nome, empresa_id: p.empresa_id, mes_referencia: marcador,
      cpf: cpfLimpo, autentique_doc_id: doc.docId, public_id: doc.publicId, link_assinatura: doc.linkAssinatura,
      status: 'ENVIADO', sandbox: payload.sandbox, enviado_por: payload.usuarioNome || null,
      enviado_em: new Date().toISOString(), atualizado_em: new Date().toISOString()
    }, { onConflict: 'funcionario_nome,mes_referencia' });
    if (error) throw new Error(`Documento criado na Autentique (${doc.docId}), mas falha ao gravar o controle: ${error.message}`);

    await registrarLogAuditoria({ usuario_nome: payload.usuarioNome || 'Sistema', acao: `ENVIOU HOLERITE DE FÉRIAS (${dataBR(p.data_inicio_gozo)}) PARA ASSINATURA (AUTENTIQUE)`, setor: SETOR, equipamento_nome: p.funcionario_nome });
    return { ok: true, info: { link: doc.linkAssinatura } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// VIA CONTABILIDADE (só holerite) — envia para assinatura o holerite de férias
// da contabilidade do ano (pedido do usuário, 2026-11-29). Mesma tabela e
// integração dos demais holerites, marcador "FERIAS-CONTAB-{ano}".
// ============================================================================
export async function enviarFeriasContabAssinaturaAction(payload: {
  funcionarioNome: string; ano: number; usuarioNome: string; sandbox: boolean;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const { data: f } = await db.from('folha_funcionarios')
      .select('id, nome_completo, cpf, celular, email, empresa_id')
      .eq('nome_completo', payload.funcionarioNome).eq('ativo', true).limit(1).maybeSingle();
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!f || !empresaPermitida(empresasPermitidas, f.empresa_id)) return { ok: false, erro: 'Funcionário não encontrado.' };

    const marcador = marcadorAssinaturaFeriasContab(payload.ano);
    const { data: existente } = await db.from('folha_holerite_assinaturas').select('status').eq('funcionario_nome', f.nome_completo).eq('mes_referencia', marcador).maybeSingle();
    if (existente?.status === 'ASSINADO') return { ok: false, erro: 'Este holerite de férias já foi assinado. Não é possível reenviar.' };

    const cpfLimpo = (f.cpf || '').replace(/\D/g, '');
    if (cpfLimpo.length !== 11) return { ok: false, erro: `CPF de ${f.nome_completo} ausente ou inválido. Preencha o CPF na ficha antes de enviar.` };
    const celular = normalizarCelularBR(f.celular);
    if (!celular && !f.email) return { ok: false, erro: `Informe celular ou e-mail de ${f.nome_completo} na ficha para enviar o link de assinatura.` };

    const pdf = await pdfHoleriteContabFerias(db, f.nome_completo, payload.ano);
    if (!pdf) return { ok: false, erro: `Recibo de férias de ${payload.ano} não importado para ${f.nome_completo}. Importe em 📥 Importar Aviso + Recibo (aba Pagamento).` };

    const doc = await autentiqueCriarDocumento({
      nomeDocumento: `Férias ${payload.ano} (aviso e recibo da contabilidade) — ${f.nome_completo}`,
      signatarioNome: f.nome_completo, signatarioCpf: cpfLimpo,
      signatarioCelular: celular || undefined, signatarioEmail: f.email || undefined,
      pdfBuffer: pdf, pdfNomeArquivo: `ferias-contabilidade-${payload.ano}-${slug(f.nome_completo)}.pdf`, sandbox: payload.sandbox
    });

    const { error } = await db.from('folha_holerite_assinaturas').upsert({
      funcionario_nome: f.nome_completo, empresa_id: f.empresa_id, mes_referencia: marcador,
      cpf: cpfLimpo, autentique_doc_id: doc.docId, public_id: doc.publicId, link_assinatura: doc.linkAssinatura,
      status: 'ENVIADO', sandbox: payload.sandbox, enviado_por: payload.usuarioNome || null,
      enviado_em: new Date().toISOString(), atualizado_em: new Date().toISOString()
    }, { onConflict: 'funcionario_nome,mes_referencia' });
    if (error) throw new Error(`Documento criado na Autentique (${doc.docId}), mas falha ao gravar o controle: ${error.message}`);

    await registrarLogAuditoria({ usuario_nome: payload.usuarioNome || 'Sistema', acao: `ENVIOU HOLERITE DE FÉRIAS ${payload.ano} (CONTABILIDADE) PARA ASSINATURA (AUTENTIQUE)`, setor: SETOR, equipamento_nome: f.nome_completo });
    return { ok: true, info: { link: doc.linkAssinatura } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// LISTAGEM PARA A ABA "FÉRIAS" DE /admin/rh/assinaturas (pedido de 2026-12-11,
// no modelo da aba 13º). Marcadores: "FERIAS-{id}" (Via Empresa, um por
// período) e "FERIAS-CONTAB-{ano}" (Via Contabilidade, aviso + recibo do ano).
// ============================================================================
export async function listarAssinaturasFeriasAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, [ROTA, '/admin/rh/assinaturas']);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    let q = db.from('folha_holerite_assinaturas').select('*').like('mes_referencia', 'FERIAS-%').order('enviado_em', { ascending: false });
    if (empresasPermitidas) q = q.or(`empresa_id.is.null,empresa_id.in.(${empresasPermitidas.join(',') || '0'})`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);

    const linhas = (data || []).map(a => {
      const marcador = String(a.mes_referencia);
      const contab = marcador.match(/^FERIAS-CONTAB-(\d{4})$/);
      const empresa = marcador.match(/^FERIAS-(\d+)$/);
      return {
        ...a,
        viaFerias: contab ? 'CONTABILIDADE' : empresa ? 'EMPRESA' : null,
        feriasId: empresa ? Number(empresa[1]) : null,
        anoFerias: contab ? Number(contab[1]) : null as number | null,
        gozoInicio: null as string | null, gozoFim: null as string | null
      };
    });

    const ids = Array.from(new Set(linhas.map(l => l.feriasId).filter((x): x is number => x != null)));
    if (ids.length) {
      const { data: periodos } = await db.from('folha_ferias').select('id, data_inicio_gozo, data_fim_gozo').in('id', ids);
      const porId: Record<number, any> = {};
      (periodos || []).forEach(p => { porId[p.id] = p; });
      linhas.forEach(l => {
        const p = l.feriasId != null ? porId[l.feriasId] : null;
        if (!p) return;
        l.gozoInicio = p.data_inicio_gozo; l.gozoFim = p.data_fim_gozo;
        l.anoFerias = p.data_inicio_gozo ? Number(String(p.data_inicio_gozo).slice(0, 4)) : null;
      });
    }

    return { ok: true, info: { assinaturas: linhas } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// CONFERIR PAGAMENTOS NO BANCO — férias Via Empresa "no banco" (a API PIX
// aceitou) sem a confirmação do Itaú: consulta cada pagamento no SISPAG e grava
// o status no item do lote. "Efetuado" dá a baixa (gravarStatusItauItemLote →
// confirmarFeriasPaga). Mesmo modelo do 13º (pedido de 2026-12-16).
// ============================================================================
export async function conferirPagamentosFeriasNoBancoAction(payload: { ano: number; empresaId: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, payload.empresaId)) return { ok: false, erro: 'Empresa fora do seu acesso.' };

  const db = supabaseAdmin();
  const { ano, empresaId } = payload;
  try {
    const { data: periodos, error } = await db.from('folha_ferias')
      .select('id, funcionario_nome, data_inicio_gozo, pag_enviado_lote_id')
      .eq('empresa_id', empresaId).gte('data_inicio_gozo', `${ano}-01-01`).lte('data_inicio_gozo', `${ano}-12-31`)
      .not('pag_enviado_em', 'is', null).is('pago_em', null);
    if (error) throw new Error(error.message.includes('pag_enviado') ? 'Rode antes o SQL ferias_baixa_banco.sql.' : error.message);
    const pendentes = (periodos || []).filter(p => p.pag_enviado_lote_id);
    if (pendentes.length === 0) return { ok: true, info: { consultados: 0, pagos: 0, aguardando: [], falhas: [] } };

    const ctx = await contextoEnvioItau();
    if (!ctx.ok) return { ok: false, erro: ctx.erro };

    const loteIds = [...new Set(pendentes.map(p => p.pag_enviado_lote_id as number))];
    const { data: lotes } = await db.from('financeiro_lotes_pagamento').select('id, itens').in('id', loteIds);
    const itensPorLote = new Map((lotes || []).map(l => [l.id, Array.isArray(l.itens) ? l.itens : []]));

    let pagos = 0;
    const aguardando: string[] = [];
    const falhas: string[] = [];
    for (const p of pendentes.slice(0, 60)) {
      const rotulo = `${p.funcionario_nome} (gozo ${dataBR(p.data_inicio_gozo)})`;
      const item = (itensPorLote.get(p.pag_enviado_lote_id as number) || []).find((i: any) => i.fonte === 'FERIAS_EMPRESA' && i.feriasId === p.id);
      if (!item?.api_cod_pagamento) { falhas.push(`${rotulo}: pagamento não encontrado no lote #${p.pag_enviado_lote_id}`); continue; }
      const { ok, data } = await consultarPagamentoSispag(ctx.ambiente, item.api_cod_pagamento);
      if (!ok) { falhas.push(`${rotulo}: o Itaú não respondeu à consulta`); continue; }
      const statusBruto = String((data?.data ?? data)?.dados_pagamento?.status || '');
      await gravarStatusItauItemLote(db, p.pag_enviado_lote_id as number, item.api_cod_pagamento, statusBruto, motivoRejeicaoItau((data?.data ?? data)?.dados_pagamento));
      if (semAcento(statusBruto) === STATUS_ITAU_EFETUADO) pagos++;
      else aguardando.push(`${rotulo}: ${statusBruto || 'sem status'} (lote #${p.pag_enviado_lote_id})`);
    }

    await registrarLogAuditoria({
      usuario_nome: acesso.perfil.nome, acao: `CONFERIU NO ITAÚ OS PAGAMENTOS DE FÉRIAS (${ano}) — ${pagos} BAIXA(S)`, setor: SETOR,
    });
    return { ok: true, info: { consultados: Math.min(pendentes.length, 60), restantes: Math.max(0, pendentes.length - 60), pagos, aguardando, falhas } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
