'use server';

// app/admin/rh/actions-folha.ts
// Server actions para as GRAVAÇÕES sensíveis do módulo de folha.
// Rodam no servidor com service role — a lógica de escrita sai do browser.
import { supabaseAdmin } from '../../../lib/supabase';
import { resolverFicha, filtrarPorFuncionario, filtrarFicha, camposVinculo } from '../../../lib/funcionarioRef';
import { validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { alinharPapeisDaFicha } from '../../../lib/cadastros/papeisRh';
import { indexarFeriados, feriadosDaEmpresa } from '../../../lib/feriados';
import { quintoDiaUtilAposCompetencia, referenciaPensaoFolha } from '../../../lib/pensaoAlimenticia';
import { gerarOpsPensao, resultadoOpsVazio, juntarResultadosOps } from '../../../lib/opPensao';
import { gerarOpPensaoPelaContabilidade, avisoConferenciaPensao } from '../../../lib/pensaoContabil';
import { formatarMoeda } from '../../../lib/formatadores';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTAS_PERMITIDAS = ['/admin/rh/funcionario', '/admin/rh/holerite'];

async function validarAcessoQualquerRota(accessToken: string) {
  return validarAcessoAlgumaRota(accessToken, ROTAS_PERMITIDAS);
}

// ============================================================================
// SALVAR FICHA DO COLABORADOR (funcionário + dependentes + movimentações)
// ============================================================================
export async function salvarColaboradorAction(payload: {
  form: any;
  dependentes: any[];
  movimentacoes: any[];
  usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoQualquerRota(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { form, dependentes, movimentacoes, usuarioNome } = payload;

  if (!form?.nome_completo) return { ok: false, erro: 'O Nome Completo é obrigatório.' };
  if (!form?.empresa_id) return { ok: false, erro: 'Selecione a Empresa do colaborador.' };

  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, form.empresa_id)) {
    return { ok: false, erro: 'Você não tem permissão para gravar funcionários dessa empresa.' };
  }
  // Nome sempre em MAIÚSCULO e sem espaço sobrando no banco
  form.nome_completo = String(form.nome_completo).trim().replace(/\s+/g, ' ').toUpperCase();

  // Modelo de Contrato tem que existir em Parâmetros, com a mesma grafia: o
  // RH, o 13º, as férias e os benefícios casam pelo nome exato. Diferença só
  // de maiúscula/espaço é corrigida; nome inexistente é recusado (caso
  // "CLT + Contrato" × "CLT + CONTRATO", 2026-12-03).
  if (form.tipo_contrato) {
    const chave = (s: string) => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase();
    const { data: regras } = await db.from('folha_parametros').select('nome_regra');
    const regra = (regras || []).find(r => chave(r.nome_regra) === chave(form.tipo_contrato));
    if (!regra) return { ok: false, erro: `O Modelo de Contrato "${form.tipo_contrato}" não existe em RH → Parâmetros. Escolha um da lista.` };
    form.tipo_contrato = regra.nome_regra;
  }

  // Ficha existente é localizada pelo ID (não pelo nome): assim corrigir o nome
  // RENOMEIA a ficha em vez de criar outra. Os registros ligados (documentos,
  // benefícios, holerites, ponto...) acompanham pelo gatilho do banco —
  // .sql/Pendentes/funcionario_id_fase1.sql. Caso Ramon, 11/2026.
  const fichaId: string | null = form.id || null;
  let nomeAnterior: string | null = null;
  // Religamento: ficha DESLIGADA (inativa + data de desligamento) voltando a
  // ativa. O vínculo anterior vai para folha_historico_vinculos (pedido do
  // usuário, 2026-11-29). "Suspender" sem data de desligamento não conta.
  let vinculoAnterior: any = null;
  if (fichaId) {
    const { data: atual } = await db.from('folha_funcionarios')
      .select('nome_completo, empresa_id, ativo, data_admissao, data_desligamento, cargo, departamento, tipo_contrato, salario_folha, salario_contrato')
      .eq('id', fichaId).maybeSingle();
    if (!atual) return { ok: false, erro: 'Ficha não encontrada. Recarregue a página.' };
    if (atual.ativo === false && atual.data_desligamento && form.ativo === true) {
      if (!form.data_admissao || form.data_admissao <= atual.data_desligamento) {
        const deslig = String(atual.data_desligamento).split('-').reverse().join('/');
        return { ok: false, erro: `Para religar, informe a nova data de admissão (depois do desligamento em ${deslig}).` };
      }
      form.data_desligamento = null;
      vinculoAnterior = atual;
    }
    if (!empresaPermitida(empresasPermitidas, atual.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para editar este funcionário.' };
    }
    if (atual.nome_completo !== form.nome_completo) {
      const { data: outro } = await db.from('folha_funcionarios').select('id').eq('nome_completo', form.nome_completo).neq('id', fichaId).maybeSingle();
      if (outro) return { ok: false, erro: `Já existe outro colaborador chamado ${form.nome_completo}.` };
      nomeAnterior = atual.nome_completo;
    }
  } else {
    const { data: existenteFunc } = await db.from('folha_funcionarios').select('empresa_id').eq('nome_completo', form.nome_completo).maybeSingle();
    if (existenteFunc && !empresaPermitida(empresasPermitidas, existenteFunc.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para editar este funcionário.' };
    }
  }

  // CPF/Celular chegam mascarados da tela (000.000.000-00 / (00) 00000-0000)
  // — o banco guarda só dígitos. Limpa aqui (não só no client) pra garantir
  // isso independente de qualquer formatação que a tela venha a aplicar.
  if (form.cpf) form.cpf = String(form.cpf).replace(/\D/g, '') || null;
  if (form.celular) form.celular = String(form.celular).replace(/\D/g, '') || null;
  // Vendedor / parceiro são gravados pelo painel "Papéis comerciais" (grava na
  // hora) — o formulário pode estar desatualizado e não pode desfazer a marcação.
  delete form.eh_vendedor;
  delete form.parceiro_id;

  try {
    if (fichaId) {
      // Grava o histórico ANTES de atualizar a ficha: se a ficha falhar, o
      // histórico é desfeito; se o histórico falhar, a ficha nem muda.
      let historicoId: number | null = null;
      if (vinculoAnterior) {
        const { data: hist, error: histError } = await db.from('folha_historico_vinculos').insert({
          funcionario_id: fichaId, funcionario_nome: vinculoAnterior.nome_completo, empresa_id: vinculoAnterior.empresa_id,
          data_admissao: vinculoAnterior.data_admissao, data_desligamento: vinculoAnterior.data_desligamento,
          cargo: vinculoAnterior.cargo, departamento: vinculoAnterior.departamento, tipo_contrato: vinculoAnterior.tipo_contrato,
          salario_folha: vinculoAnterior.salario_folha, salario_contrato: vinculoAnterior.salario_contrato,
          nova_data_admissao: form.data_admissao, religado_por: usuarioNome || null
        }).select('id').single();
        if (histError) throw new Error(`Falha ao gravar o histórico do vínculo anterior: ${histError.message}`);
        historicoId = hist.id;
      }

      const { id: _id, ...campos } = form;
      const { error: updError } = await db.from('folha_funcionarios').update(campos).eq('id', fichaId);
      if (updError) {
        if (historicoId) await db.from('folha_historico_vinculos').delete().eq('id', historicoId);
        if (updError.code === '23505') throw new Error(`Já existe outro colaborador chamado ${form.nome_completo}.`);
        throw new Error(`Falha ao gravar a ficha: ${updError.message}`);
      }
      if (vinculoAnterior) {
        const br = (d: string | null) => d ? d.split('-').reverse().join('/') : '—';
        await registrarLogAuditoria({
          usuario_nome: usuarioNome,
          acao: `RELIGOU COLABORADOR: ${form.nome_completo} — vínculo anterior ${br(vinculoAnterior.data_admissao)} a ${br(vinculoAnterior.data_desligamento)}, nova admissão ${br(form.data_admissao)}`,
          setor: 'RECURSOS HUMANOS'
        });
      }
    } else {
      const { error: upsertError } = await db
        .from('folha_funcionarios')
        .upsert(form, { onConflict: 'nome_completo' });
      if (upsertError) throw new Error(`Falha ao gravar a ficha: ${upsertError.message}`);
    }

    // ID da ficha (nova: acabou de ser criada pelo upsert) — dependentes e
    // movimentações passam a ser regravados por ele (vínculo por ID).
    const refFicha = fichaId
      ? { funcionarioId: fichaId, funcionarioNome: form.nome_completo }
      : (await resolverFicha(db, { funcionarioNome: form.nome_completo }, '')).ref;
    // desligado = vendedor inativo; CPF mudou = parceiro segue o CPF novo
    if (refFicha?.funcionarioId) await alinharPapeisDaFicha(db, refFicha.funcionarioId);

    const { error: delDep } = await filtrarPorFuncionario(db.from('folha_dependentes').delete(), refFicha);
    if (delDep) throw new Error(`Falha ao limpar dependentes antigos: ${delDep.message}`);

    if (dependentes.length > 0) {
      const limpaDependentes = dependentes.map((d: any) => ({
        ...camposVinculo(refFicha),
        tipo_dependente: d.tipo_dependente || null,
        nome_completo: d.nome_completo || null,
        cpf: d.cpf || null,
        data_nascimento: d.data_nascimento || null
      }));
      const { error: insDep } = await db.from('folha_dependentes').insert(limpaDependentes);
      if (insDep) throw new Error(`Falha ao gravar dependentes: ${insDep.message}`);
    }

    const { error: delMov } = await filtrarPorFuncionario(db.from('folha_movimentacoes').delete(), refFicha);
    if (delMov) throw new Error(`Falha ao limpar movimentações antigas: ${delMov.message}`);

    if (movimentacoes.length > 0) {
      const limpaMovimentacoes = movimentacoes.map((m: any) => ({
        ...camposVinculo(refFicha),
        motivo: m.motivo || null,
        cargo: m.cargo || null,
        data_movimentacao: m.data_movimentacao || null
      }));
      const { error: insMov } = await db.from('folha_movimentacoes').insert(limpaMovimentacoes);
      if (insMov) throw new Error(`Falha ao gravar movimentações: ${insMov.message}`);
    }

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `ATUALIZAÇÃO FINANCEIRA INTEGRADA: ${form.nome_completo}`,
      setor: 'RECURSOS HUMANOS / HOLERITES'
    });
    if (nomeAnterior) {
      await registrarLogAuditoria({
        usuario_nome: usuarioNome,
        acao: `RENOMEOU COLABORADOR: ${nomeAnterior} → ${form.nome_completo}`,
        setor: 'RECURSOS HUMANOS'
      });
    }

    return { ok: true, info: { nome: form.nome_completo, renomeado: !!nomeAnterior, religado: !!vinculoAnterior } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// HISTÓRICO DE VÍNCULOS — vínculos anteriores de quem foi desligado e religado
// (gravados por salvarColaboradorAction). Só leitura.
// ============================================================================
export async function listarHistoricoVinculosAction(payload: { funcionarioId: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoQualquerRota(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const { data: ficha } = await db.from('folha_funcionarios').select('empresa_id').eq('id', payload.funcionarioId).maybeSingle();
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!ficha || !empresaPermitida(empresasPermitidas, ficha.empresa_id)) return { ok: false, erro: 'Ficha não encontrada.' };
    const { data, error } = await db.from('folha_historico_vinculos').select('*')
      .eq('funcionario_id', payload.funcionarioId).order('data_admissao', { ascending: false });
    if (error) throw new Error(error.message);
    return { ok: true, info: { vinculos: data || [] } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// ATRIBUIR EMPRESA EM MASSA (transição multi-empresa: preenche funcionários
// já cadastrados que ficaram com empresa_id nulo após a migração)
// ============================================================================
export async function atribuirEmpresaEmMassaAction(payload: {
  nomesFuncionarios: string[];
  empresaId: number;
  usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoQualquerRota(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { nomesFuncionarios, empresaId, usuarioNome } = payload;

  if (!nomesFuncionarios?.length) return { ok: false, erro: 'Selecione ao menos um funcionário.' };
  if (!empresaId) return { ok: false, erro: 'Selecione a empresa.' };

  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, empresaId)) {
    return { ok: false, erro: 'Você não tem permissão para atribuir funcionários a essa empresa.' };
  }

  try {
    const { error } = await db.from('folha_funcionarios')
      .update({ empresa_id: empresaId })
      .in('nome_completo', nomesFuncionarios);
    if (error) throw new Error(error.message);

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `ATRIBUIÇÃO DE EMPRESA EM MASSA (${nomesFuncionarios.length} funcionário(s))`,
      setor: 'RECURSOS HUMANOS / FUNCIONÁRIOS'
    });

    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// SALVAR BÔNUS E DESCONTOS DE UM FUNCIONÁRIO (usado pela página de Holerite)
// ============================================================================
export async function salvarBonusDescontosAction(payload: {
  // ID da ficha (preferido) — sem ele, localiza pelo nome como antes
  funcionarioId?: string | null;
  funcionarioNome: string;
  descontos: any[];
  bonus: any[];
  usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoQualquerRota(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { funcionarioNome, descontos, bonus, usuarioNome } = payload;

  if (!funcionarioNome) return { ok: false, erro: 'Funcionário não informado.' };

  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  const { ref, ficha: func } = await resolverFicha(db, { funcionarioId: payload.funcionarioId, funcionarioNome });
  if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
    return { ok: false, erro: 'Você não tem permissão para alterar dados deste funcionário.' };
  }

  try {
    const { error: delDesc } = await filtrarPorFuncionario(db.from('folha_descontos').delete(), ref);
    if (delDesc) throw new Error(`Falha ao limpar descontos antigos: ${delDesc.message}`);

    if (descontos.length > 0) {
      const limpaDescontos = descontos.map((d: any) => ({
        ...camposVinculo(ref),
        descricao: d.descricao || 'DESCONTO', tipo: d.tipo,
        parcelas: d.tipo === 'FIXO' ? 1 : (Number(d.parcelas) || 1),
        mes_inicio: d.mes_inicio,
        // Um desconto FIXO só ganha mes_fim quando é "encerrado" pela tela de
        // Holerite (fica com uma data real em vez de '2099-12', o padrão de
        // "sem fim definido") — sem isso, o mês encerrado se perde ao salvar.
        mes_fim: d.tipo === 'FIXO' ? (d.mes_fim || '2099-12') : d.mes_fim,
        valor_parcela: Number(d.valor_parcela) || 0
      }));
      const { error: insDesc } = await db.from('folha_descontos').insert(limpaDescontos);
      if (insDesc) throw new Error(`Falha ao gravar descontos: ${insDesc.message}`);
    }

    const { error: delBonus } = await filtrarPorFuncionario(db.from('folha_bonus').delete(), ref);
    if (delBonus) throw new Error(`Falha ao limpar bônus antigos: ${delBonus.message}`);

    if (bonus.length > 0) {
      const limpaBonus = bonus.map((b: any) => ({
        ...camposVinculo(ref),
        descricao: b.descricao || 'PRÊMIO', recorrencia: b.recorrencia,
        mes_referencia: b.mes_referencia, valor: Number(b.valor) || 0,
        mes_fim: b.recorrencia === 'MENSAL' ? (b.mes_fim || null) : null
      }));
      const { error: insBonus } = await db.from('folha_bonus').insert(limpaBonus);
      if (insBonus) throw new Error(`Falha ao gravar bônus: ${insBonus.message}`);
    }

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `ATUALIZAÇÃO DE BÔNUS/DESCONTOS: ${funcionarioNome}`,
      setor: 'RECURSOS HUMANOS / HOLERITES'
    });

    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// SALVAR DADOS SALARIAIS DE UM FUNCIONÁRIO (usado pela página de Holerite)
// ============================================================================
export async function salvarDadosSalariaisAction(payload: {
  // ID da ficha (preferido) — sem ele, localiza pelo nome como antes
  funcionarioId?: string | null;
  funcionarioNome: string;
  salario_folha: number;
  salario_contrato: number;
  // VR/VT saíram daqui: o valor é cadastrado só em RH → Benefícios
  // (folha_beneficios) e o holerite lê de lá. As colunas valor_refeicao /
  // valor_transporte continuam na tabela apenas como histórico.
  valor_adiantamento: number;
  valor_premio_diaria_viagem: number;
  // Diária paga por dia trabalhado acima da base do contrato (regra
  // paga_dias_excedentes em folha_parametros).
  diaria_extra: number;
  // Redução sazonal (meio salário em dois meses do ano). Só vem quando o
  // contrato do funcionário permite (folha_parametros.permite_reducao_sazonal);
  // ausente = não mexe nas colunas.
  reducao_sazonal_ativa?: boolean;
  reducao_sazonal_mes1?: number | null;
  reducao_sazonal_mes2?: number | null;
  usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoQualquerRota(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { funcionarioNome, salario_folha, salario_contrato, valor_adiantamento, valor_premio_diaria_viagem, diaria_extra, usuarioNome } = payload;

  if (!funcionarioNome) return { ok: false, erro: 'Funcionário não informado.' };

  const mesValido = (m: unknown) => (Number.isInteger(m) && (m as number) >= 1 && (m as number) <= 12) ? (m as number) : null;
  const reducao: Record<string, any> = {};
  if (payload.reducao_sazonal_ativa !== undefined) {
    const ativa = !!payload.reducao_sazonal_ativa;
    const m1 = mesValido(payload.reducao_sazonal_mes1), m2 = mesValido(payload.reducao_sazonal_mes2);
    if (ativa && (!m1 || !m2 || m1 === m2)) return { ok: false, erro: 'Redução sazonal: escolha dois meses diferentes.' };
    Object.assign(reducao, { reducao_sazonal_ativa: ativa, reducao_sazonal_mes1: m1, reducao_sazonal_mes2: m2 });
  }

  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  const { ref, ficha: func } = await resolverFicha(db, { funcionarioId: payload.funcionarioId, funcionarioNome });
  if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
    return { ok: false, erro: 'Você não tem permissão para alterar dados deste funcionário.' };
  }

  try {
    const { error } = await filtrarFicha(db
      .from('folha_funcionarios')
      .update({
        salario_folha: Number(salario_folha) || 0,
        salario_contrato: Number(salario_contrato) || 0,
        valor_adiantamento: Number(valor_adiantamento) || 0,
        valor_premio_diaria_viagem: Number(valor_premio_diaria_viagem) || 0,
        diaria_extra: Number(diaria_extra) || 0,
        ...reducao
      }), ref);
    if (error) throw new Error(`Falha ao gravar os dados salariais: ${error.message}`);

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `ATUALIZAÇÃO DE DADOS SALARIAIS: ${funcionarioNome}`,
      setor: 'RECURSOS HUMANOS / HOLERITES'
    });

    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// FECHAR FOLHA EM LOTE
// ============================================================================
export async function fecharFolhaLoteAction(payload: {
  mesReferencia: string;
  linhas: { funcionario_nome: string; dados: any }[];
  usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoQualquerRota(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { mesReferencia, linhas, usuarioNome } = payload;

  if (!linhas.length) return { ok: false, erro: 'Nenhum funcionário para fechar.' };

  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const nomes = linhas.map(l => l.funcionario_nome);
    const { data: funcs } = await db.from('folha_funcionarios').select('nome_completo, empresa_id').in('nome_completo', nomes);
    const empresaPorNome: Record<string, number | null> = {};
    const foraDoEscopo: string[] = [];
    (funcs || []).forEach(f => {
      empresaPorNome[f.nome_completo] = f.empresa_id;
      if (!empresaPermitida(empresasPermitidas, f.empresa_id)) foraDoEscopo.push(f.nome_completo);
    });
    if (foraDoEscopo.length > 0) {
      return { ok: false, erro: `Você não tem permissão para fechar a folha de: ${foraDoEscopo.join(', ')}.` };
    }

    const agora = new Date().toISOString();
    const registros = linhas.map(l => ({
      funcionario_nome: l.funcionario_nome,
      empresa_id: empresaPorNome[l.funcionario_nome] ?? null,
      mes_referencia: mesReferencia,
      dados: l.dados,
      total_creditos: Number((l.dados.totalCreditos || 0).toFixed(2)),
      total_debitos: Number((l.dados.totalDebitos || 0).toFixed(2)),
      valor_liquido: Number((l.dados.valorLiquidoReceber || 0).toFixed(2)),
      fechado_por: usuarioNome || null,
      fechado_em: agora
    }));

    const { error } = await db.from('folha_holerites')
      .upsert(registros, { onConflict: 'funcionario_nome,mes_referencia' });
    if (error) throw new Error(error.message);

    const totalLiquido = registros.reduce((s, r) => s + r.valor_liquido, 0);
    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `FECHAMENTO DE FOLHA EM LOTE (${mesReferencia}): ${registros.length} funcionário(s), líquido total ${formatarMoeda(totalLiquido)}`,
      setor: 'RECURSOS HUMANOS / HOLERITES'
    });

    // PENSÃO ALIMENTÍCIA — o desconto já está no holerite (dados.pensoes);
    // aqui nasce (ou é atualizada) a OP do beneficiário, com vencimento no 5º
    // dia útil, a mesma data do pagamento do colaborador. Só pensões que são
    // mesmo deste funcionário. Antes do SQL a tabela não existe: nada muda.
    let opsPensao = resultadoOpsVazio();
    const { data: pensoesFolha, error: errPensao } = await db.from('folha_pensao_alimenticia').select('id, funcionario_nome').in('funcionario_nome', nomes);
    if (!errPensao && pensoesFolha && pensoesFolha.length > 0) {
      const { data: fers } = await db.from('folha_feriados').select('*');
      const indice = indexarFeriados(fers);
      const idsPorNome: Record<string, number[]> = {};
      pensoesFolha.forEach(p => { (idsPorNome[p.funcionario_nome] ||= []).push(p.id); });
      const [ano, mes] = mesReferencia.split('-');
      // Contrato só documental: quem desconta é a contabilidade; a OP sai com
      // o valor lido no holerite dela (app/lib/pensaoContabil.ts).
      const { data: regrasDoc } = await db.from('folha_parametros').select('nome_regra, so_documental');
      const documentais = new Set((regrasDoc || []).filter(r => r.so_documental === true).map(r => r.nome_regra));
      const solicitante = { nome: usuarioNome || acesso.perfil.nome, email: acesso.perfil.email };
      for (const l of linhas) {
        const ids = idsPorNome[l.funcionario_nome];
        if (!ids) continue;
        const empresaId = empresaPorNome[l.funcionario_nome] ?? null;
        const refFunc = { funcionarioId: null, funcionarioNome: l.funcionario_nome };
        if (documentais.has(l.dados?.tipoContrato)) {
          const r = await gerarOpPensaoPelaContabilidade(db, { ref: refFunc, tipo: 'HOLERITE_MENSAL', mesReferencia, solicitante });
          opsPensao = juntarResultadosOps(opsPensao, r);
          continue;
        }
        const descontado = (l.dados?.pensoes || []).reduce((s: number, x: any) => s + (Number(x.valor) || 0), 0);
        const aviso = await avisoConferenciaPensao(db, refFunc, 'HOLERITE_MENSAL', mesReferencia, descontado, `holerite de ${mes}/${ano}`);
        if (aviso) opsPensao.avisos.push(aviso);
        const r = await gerarOpsPensao(db, {
          referencia: referenciaPensaoFolha(mesReferencia),
          rotuloPagamento: `Folha ${mes}/${ano}`,
          vencimento: quintoDiaUtilAposCompetencia(mesReferencia, feriadosDaEmpresa(indice, empresaId)),
          funcionario: { nome: l.funcionario_nome, empresaId },
          linhas: (l.dados?.pensoes || []).filter((x: any) => ids.includes(Number(x.pensaoId))),
          pensaoIdsDoFuncionario: ids,
          solicitante,
        });
        opsPensao = juntarResultadosOps(opsPensao, r);
      }
    }

    return { ok: true, info: { fechados: registros.length, opsPensao } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// REABRIR FOLHA (um ou vários ids)
// ============================================================================
export async function reabrirFolhaAction(payload: {
  ids: number[];
  mesReferencia: string;
  usuarioNome: string;
  descricao: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoQualquerRota(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { ids, mesReferencia, usuarioNome, descricao } = payload;

  if (!ids.length) return { ok: false, erro: 'Nenhuma folha para reabrir.' };

  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (empresasPermitidas) {
      const { data: linhasAlvo } = await db.from('folha_holerites').select('id, empresa_id').in('id', ids);
      const foraDoEscopo = (linhasAlvo || []).filter(l => !empresaPermitida(empresasPermitidas, l.empresa_id));
      if (foraDoEscopo.length > 0) {
        return { ok: false, erro: 'Você não tem permissão para reabrir uma ou mais dessas folhas.' };
      }
    }

    // OP da pensão já gerada para estes holerites continua aberta: ao fechar
    // de novo ela é atualizada (não duplica). Só avisa.
    const { data: alvo } = await db.from('folha_holerites').select('funcionario_nome').in('id', ids);
    const avisosPensao: string[] = [];
    const nomesAlvo = (alvo || []).map(a => a.funcionario_nome);
    if (nomesAlvo.length) {
      const { data: pensoes } = await db.from('folha_pensao_alimenticia').select('id').in('funcionario_nome', nomesAlvo);
      if (pensoes && pensoes.length) {
        const { data: ops } = await db.from('op_ordens_pagamento').select('numero_op, status, pago_em')
          .in('pensao_id', pensoes.map(p => p.id)).eq('pensao_referencia', mesReferencia).neq('status', 'REPROVADA');
        (ops || []).forEach(o => avisosPensao.push(o.status === 'PENDENTE' && !o.pago_em
          ? `OP #${o.numero_op} da pensão alimentícia continua aberta — ao fechar de novo ela é atualizada.`
          : `OP #${o.numero_op} da pensão alimentícia já foi paga — se o valor mudar, acerte a diferença à parte.`));
      }
    }

    const { error } = await db.from('folha_holerites').delete().in('id', ids);
    if (error) throw new Error(error.message);

    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `REABERTURA DE FOLHA (${mesReferencia}): ${descricao}`,
      setor: 'RECURSOS HUMANOS / HOLERITES'
    });

    return { ok: true, info: { reabertos: ids.length, avisosPensao } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}