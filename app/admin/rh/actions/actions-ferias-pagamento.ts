'use server';

// app/admin/rh/actions/actions-ferias-pagamento.ts
// Pagamento de Férias em /admin/rh/ferias-afastamentos (pedido do usuário,
// 2026-11-29 — mesmo modelo do 13º):
// - "Via Empresa": contrato com ferias_pela_empresa=true (só vale com
//   "Recebe holerite (contabilidade)?" desmarcado). Valor por período
//   agendado: sugerido = salário ÷ 30 × dias de gozo + 1/3, + abono pecuniário
//   (dias vendidos) + 1/3, sem INSS/IRRF; ou um total digitado. Fechar congela
//   em folha_ferias (colunas pag_*); assinatura via Autentique reaproveitando
//   folha_holerite_assinaturas com marcador "FERIAS-{id}"; pagamento pelo lote
//   PIX do Financeiro RH (fonte FERIAS_EMPRESA) ou marcado à mão.
// - "Via Contabilidade": recebe_holerite_contabilidade=true (e não Via
//   Empresa) — só leitura do holerite de férias importado em Separar Holerites
//   (folha_documentos_contabeis, tipo FERIAS, mes_referencia = ano).
// - "Sem férias pagas aqui": os demais ativos, com o motivo.
import { supabaseAdmin } from '../../../lib/supabase';
import { filtrarFicha } from '../../../lib/funcionarioRef';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { autentiqueCriarDocumento } from '../../../lib/autentique';
import { gerarDemonstrativoPdf } from '../../../lib/gerarDemonstrativoPdf';
import { calcularFerias, feriasComValorDigitado, type ResultadoFerias } from '../../../lib/calculoFerias';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/ferias-afastamentos';
const SETOR = 'RECURSOS HUMANOS / FÉRIAS';

const marcadorAssinaturaFerias = (id: number) => `FERIAS-${id}`;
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

const salarioDe = (f: { salario_folha: number | null; salario_contrato: number | null }) =>
  Number(f.salario_folha) > 0 ? Number(f.salario_folha) : Number(f.salario_contrato || 0);

// Valores de um período: congelados se o pagamento já foi fechado; senão, o
// cálculo ao vivo (ou o total digitado na tela, na prévia).
function valoresDoPeriodo(p: any, salarioBase: number, valorDigitado?: number | null): ResultadoFerias {
  if (p.pag_fechado_em) {
    return {
      salarioBase: Number(p.pag_salario_base), diasGozo: p.dias_gozo || 0, diasAbono: p.dias_abono || 0,
      valorGozo: Number(p.pag_valor_gozo || 0), valorTerco: Number(p.pag_valor_terco || 0),
      valorAbono: Number(p.pag_valor_abono || 0), valorTercoAbono: Number(p.pag_valor_terco_abono || 0),
      valorTotal: Number(p.pag_valor_total || 0), manual: !!p.pag_manual
    };
  }
  if (valorDigitado != null && valorDigitado > 0) return feriasComValorDigitado(salarioBase, p.dias_gozo || 0, p.dias_abono || 0, valorDigitado);
  return calcularFerias(salarioBase, p.dias_gozo || 0, p.dias_abono || 0);
}

function pdfFerias(p: any, v: ResultadoFerias, ficha: { nome: string; cpf: string | null; cargo: string | null; tipoContrato: string | null }, empresaNome: string) {
  const creditos = v.manual
    ? [{ descricao: `Férias - ${v.diasGozo} dias${v.diasAbono ? ` + ${v.diasAbono} vendidos` : ''}`, valor: v.valorTotal }]
    : [
        { descricao: `Férias - ${v.diasGozo} dias`, valor: v.valorGozo },
        { descricao: '1/3 de férias', valor: v.valorTerco },
        { descricao: `Abono pecuniário - ${v.diasAbono} dias`, valor: v.valorAbono },
        { descricao: '1/3 sobre o abono', valor: v.valorTercoAbono },
      ].filter(c => c.valor > 0);
  return gerarDemonstrativoPdf({
    ...ficha, referente: 'Férias', subtitulo: `Férias - ${dataBR(p.data_inicio_gozo)} a ${dataBR(p.data_fim_gozo)}`,
    valorLiquido: v.valorTotal, creditos, debitos: [], manual: v.manual,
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

    const { data: regras } = await db.from('folha_parametros').select('nome_regra, ferias_pela_empresa, recebe_holerite_contabilidade, recebe_holerite');
    // Via Empresa só com "Recebe holerite (contabilidade)?" desmarcado (null
    // conta como marcado, igual à tela de Parâmetros) — nunca paga duas vezes.
    const regrasEmpresa = new Set((regras || []).filter(r => r.ferias_pela_empresa === true && r.recebe_holerite === false).map(r => r.nome_regra));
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
    const { data: assinaturas } = periodosEmpresa.length
      ? await db.from('folha_holerite_assinaturas').select('mes_referencia, status').in('mes_referencia', periodosEmpresa.map(p => marcadorAssinaturaFerias(p.id)))
      : { data: [] as any[] };
    const assinaturaPorMarcador: Record<string, string> = {};
    (assinaturas || []).forEach(a => { assinaturaPorMarcador[a.mes_referencia] = a.status; });

    const linhasEmpresa = periodosEmpresa.map(p => {
      const f = funcPorNome[p.funcionario_nome];
      return {
        id: p.id as number,
        func: { nome_completo: f.nome_completo, cargo: f.cargo, empresa_id: f.empresa_id, salario_folha: f.salario_folha, data_admissao: f.data_admissao },
        periodo: {
          aquisitivoInicio: p.periodo_aquisitivo_inicio, aquisitivoFim: p.periodo_aquisitivo_fim,
          gozoInicio: p.data_inicio_gozo, gozoFim: p.data_fim_gozo, diasGozo: p.dias_gozo || 0, diasAbono: p.dias_abono || 0
        },
        valores: valoresDoPeriodo(p, salarioDe(f)),
        fechamento: p.pag_fechado_em ? { fechadoEm: p.pag_fechado_em, fechadoPor: p.pag_fechado_por, pagoEm: p.pago_em, pagoLoteId: p.pago_lote_id } : null,
        statusAssinatura: assinaturaPorMarcador[marcadorAssinaturaFerias(p.id)] || null,
      };
    });

    // ---- Via Contabilidade (holerite de férias do ano, importado em Separar Holerites) ----
    const linhasContab: any[] = [];
    if (funcsContab.length) {
      const { data: docs } = await db.from('folha_documentos_contabeis')
        .select('funcionario_nome, valor_ocr').eq('tipo', 'FERIAS').eq('mes_referencia', String(ano))
        .in('funcionario_nome', funcsContab.map(f => f.nome_completo));
      const docPorNome: Record<string, { valorOcr: number | null }> = {};
      (docs || []).forEach(d => { docPorNome[d.funcionario_nome] = { valorOcr: d.valor_ocr != null ? Number(d.valor_ocr) : null }; });
      const periodoPorNome: Record<string, any> = {};
      (periodos || []).forEach(p => { if (!periodoPorNome[p.funcionario_nome]) periodoPorNome[p.funcionario_nome] = p; });
      funcsContab.forEach(f => {
        const p = periodoPorNome[f.nome_completo];
        const doc = docPorNome[f.nome_completo] || null;
        if (!p && !doc) return; // sem férias neste ano
        linhasContab.push({
          func: { nome_completo: f.nome_completo, cargo: f.cargo, empresa_id: f.empresa_id },
          periodo: p ? { gozoInicio: p.data_inicio_gozo, gozoFim: p.data_fim_gozo, diasGozo: p.dias_gozo || 0, diasAbono: p.dias_abono || 0 } : null,
          documento: doc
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
              ? 'Marcado "Recebe Férias pela empresa", mas o contrato também recebe holerite da contabilidade — a opção fica sem efeito'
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

    const v = valoresDoPeriodo(p, salarioDe(f), payload.valorDigitado ?? null);
    if (!(v.valorTotal > 0)) return { ok: false, erro: 'Valor zerado — digite o valor ou confira o salário na ficha antes de fechar.' };

    const { error } = await db.from('folha_ferias').update({
      pag_salario_base: v.salarioBase, pag_valor_gozo: v.valorGozo, pag_valor_terco: v.valorTerco,
      pag_valor_abono: v.valorAbono, pag_valor_terco_abono: v.valorTercoAbono, pag_valor_total: v.valorTotal,
      pag_manual: v.manual, pag_fechado_em: new Date().toISOString(), pag_fechado_por: payload.usuarioNome,
      atualizado_em: new Date().toISOString()
    }).eq('id', p.id);
    if (error) throw new Error(error.message);

    await registrarLogAuditoria({ usuario_nome: payload.usuarioNome, acao: `FECHOU PAGAMENTO DE FÉRIAS (${dataBR(p.data_inicio_gozo)}): ${p.funcionario_nome}`, setor: SETOR });
    return { ok: true };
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
    const { error } = await db.from('folha_ferias').update({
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

// PRÉVIA — holerite das férias sem gravar nem enviar (aberto: valor da tela).
export async function previaHoleriteFeriasAction(payload: { id: number; valorDigitado?: number | null }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const r = await carregarPeriodo(db, acesso, payload.id);
    if ('erro' in r) return { ok: false, erro: r.erro };
    const { p, f } = r;
    const v = valoresDoPeriodo(p, salarioDe(f), payload.valorDigitado ?? null);
    if (!(v.valorTotal > 0)) return { ok: false, erro: 'Valor zerado — não há holerite para mostrar.' };
    const pdf = await pdfFerias(p, v, { nome: f.nome_completo, cpf: f.cpf || null, cargo: f.cargo || null, tipoContrato: f.tipo_contrato || null }, await nomeEmpresa(db, f.empresa_id));
    return { ok: true, info: { pdfBase64: Buffer.from(pdf).toString('base64') } };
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
    const v = valoresDoPeriodo(p, salarioDe(f));
    if (!(v.valorTotal > 0)) return { ok: false, erro: 'Valor zerado — reabra, corrija e feche de novo antes de enviar.' };

    const marcador = marcadorAssinaturaFerias(p.id);
    const { data: existente } = await db.from('folha_holerite_assinaturas').select('status').eq('funcionario_nome', p.funcionario_nome).eq('mes_referencia', marcador).maybeSingle();
    if (existente?.status === 'ASSINADO') return { ok: false, erro: 'Este holerite de férias já foi assinado. Não é possível reenviar.' };

    const cpfLimpo = (f.cpf || '').replace(/\D/g, '');
    if (cpfLimpo.length !== 11) return { ok: false, erro: `CPF de ${f.nome_completo} ausente ou inválido. Preencha o CPF na ficha antes de enviar.` };
    const celular = normalizarCelularBR(f.celular);
    if (!celular && !f.email) return { ok: false, erro: `Informe celular ou e-mail de ${f.nome_completo} na ficha para enviar o link de assinatura.` };

    const pdf = await pdfFerias(p, v, { nome: f.nome_completo, cpf: f.cpf || null, cargo: f.cargo || null, tipoContrato: f.tipo_contrato || null }, await nomeEmpresa(db, f.empresa_id));
    const doc = await autentiqueCriarDocumento({
      nomeDocumento: `Férias ${dataBR(p.data_inicio_gozo)} a ${dataBR(p.data_fim_gozo)} — ${f.nome_completo}`,
      signatarioNome: f.nome_completo, signatarioCpf: cpfLimpo,
      signatarioCelular: celular || undefined, signatarioEmail: f.email || undefined,
      pdfBuffer: pdf, pdfNomeArquivo: `ferias-${p.data_inicio_gozo}-${slug(f.nome_completo)}.pdf`, sandbox: payload.sandbox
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
