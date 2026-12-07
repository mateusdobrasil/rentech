'use server';

// app/admin/rh/actions/actions-pensao.ts
// Pensão alimentícia (pedido do usuário, 2026-12-05): cadastro na aba
// "Bônus e Descontos" de /admin/rh/holerite. Dados sensíveis (CPF e conta do
// beneficiário): a tabela não tem leitura pelo browser, só por aqui.
// Regras do cálculo em app/lib/pensaoAlimenticia.ts; OP em app/lib/opPensao.ts.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { resolverFicha, filtrarPorFuncionario, camposVinculo } from '../../../lib/funcionarioRef';
import { registrarLogAuditoria } from '../../../actions';
import { pensoesDoFuncionario } from '../../../lib/opPensao';
import { conferirPensaoContabil, gerarOpPensaoPelaContabilidade, anexarValoresContabil, MSG_SQL_PENSAO_OCR, type TipoDocPensao } from '../../../lib/pensaoContabil';

type Resultado = { ok: boolean; erro?: string; info?: any };

// Holerite cadastra; Relatórios RH lê (o cálculo do holerite usa).
const ROTAS_CADASTRO = ['/admin/rh/holerite'];
const ROTAS_LEITURA = ['/admin/rh/holerite', '/admin/rh/relatorios'];
const SETOR = 'RECURSOS HUMANOS / HOLERITES';

const MSG_SQL = 'Rode o SQL .sql/Pendentes/folha_pensao_alimenticia.sql antes de cadastrar pensão alimentícia.';
const MSG_SQL_OPCAO = 'Rode o SQL .sql/Pendentes/folha_pensao_usar_valor_contabilidade.sql (opção "Usar o valor descontado pela contabilidade").';
const erroTabela = (msg: string) => /usar_valor_contabilidade/.test(msg) ? MSG_SQL_OPCAO : /folha_pensao_alimenticia|pensao_/.test(msg) ? MSG_SQL : msg;

// Campos do cálculo (sem CPF/conta) — servem à tela do holerite em lote e aos relatórios.
const CAMPOS_CALCULO = 'id, funcionario_id, funcionario_nome, descricao, beneficiario_nome, tipo_valor, valor, percentual, base_percentual, incide_13, incide_ferias, mes_inicio, mes_fim';
// usar_valor_contabilidade só existe depois do SQL folha_pensao_usar_valor_contabilidade.sql.
const CAMPOS_CALCULO_OPCAO = CAMPOS_CALCULO + ', usar_valor_contabilidade';

// Pensões de um colaborador (cadastro completo + OPs geradas).
export async function listarPensoesFuncionarioAction(payload: { funcionarioId?: string | null; funcionarioNome: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_LEITURA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  const { ref, ficha } = await resolverFicha(db, payload);
  const empresas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!ficha || !empresaPermitida(empresas, ficha.empresa_id)) return { ok: false, erro: 'Funcionário não encontrado.' };

  const { data, error } = await filtrarPorFuncionario(db.from('folha_pensao_alimenticia').select('*'), ref).order('id');
  if (error) return { ok: true, info: { pensoes: [], ops: [], semTabela: true } };
  const ids = (data || []).map(p => p.id);
  let ops: any[] = [];
  if (ids.length) {
    const { data: o } = await db.from('op_ordens_pagamento')
      .select('id, numero_op, status, pago_em, total_geral, data_vencimento, pensao_id, pensao_referencia')
      .in('pensao_id', ids).order('data_vencimento', { ascending: false }).limit(60);
    ops = o || [];
  }
  return { ok: true, info: { pensoes: await anexarValoresContabil(db, data || []), ops } };
}

// Conferência com a contabilidade (quadro ⚖️): lê a pensão nos holerites,
// 13º e recibos de férias importados que ainda não foram lidos (`reler` força
// um documento) e confronta com o nosso pagamento / a OP.
export async function conferirPensaoContabilAction(payload: {
  funcionarioId?: string | null; funcionarioNome: string; reler?: { tipo: string; mesReferencia: string } | null;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_LEITURA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  const { ref, ficha } = await resolverFicha(db, payload);
  const empresas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!ficha || !empresaPermitida(empresas, ficha.empresa_id)) return { ok: false, erro: 'Funcionário não encontrado.' };
  try {
    const { data: pensoes, error } = await filtrarPorFuncionario(db.from('folha_pensao_alimenticia').select('id, mes_inicio, mes_fim'), ref);
    if (error || !pensoes?.length) return { ok: true, info: { linhas: [], semColuna: false } };
    const r = await conferirPensaoContabil(db, { ref, pensoes, lerPendentes: true, forcar: payload.reler || null });
    return { ok: true, info: { ...r, msgSql: r.semColuna ? MSG_SQL_PENSAO_OCR : null } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// Pagamento feito pela contabilidade (contrato só documental; 13º ou férias
// Via Contabilidade): gera a OP do beneficiário com o valor lido. Cria OP real
// (e-mail, WhatsApp, push, PrimeStart) — só por clique do usuário.
export async function gerarOpPensaoContabilAction(payload: {
  funcionarioId?: string | null; funcionarioNome: string; tipo: TipoDocPensao; mesReferencia: string; usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_CADASTRO);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  if (!['HOLERITE_MENSAL', 'DECIMO_TERCEIRO', 'FERIAS'].includes(payload.tipo)) return { ok: false, erro: 'Tipo de documento inválido.' };
  const db = supabaseAdmin();
  const { ref, ficha } = await resolverFicha(db, payload);
  const empresas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!ficha || !empresaPermitida(empresas, ficha.empresa_id)) return { ok: false, erro: 'Você não tem permissão para alterar dados deste funcionário.' };
  try {
    const r = await gerarOpPensaoPelaContabilidade(db, {
      ref, tipo: payload.tipo, mesReferencia: payload.mesReferencia,
      solicitante: { nome: payload.usuarioNome || acesso.perfil.nome, email: acesso.perfil.email },
    });
    if (r.criadas.length || r.atualizadas.length) {
      await registrarLogAuditoria({
        usuario_nome: payload.usuarioNome || acesso.perfil.nome,
        acao: `OP DA PENSÃO PELO VALOR DA CONTABILIDADE (${payload.tipo} ${payload.mesReferencia}): ${ref.funcionarioNome} — OP ${[...r.criadas, ...r.atualizadas].map(n => '#' + n).join(', ')}`,
        setor: SETOR,
      });
    }
    return { ok: true, info: r };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// Pensões (só campos do cálculo) de todos os funcionários das empresas do
// usuário — holerite em lote e Relatórios RH.
export async function pensoesParaCalculoAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_LEITURA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  let { data, error }: { data: any[] | null; error: any } = await db.from('folha_pensao_alimenticia').select(CAMPOS_CALCULO_OPCAO);
  if (error && /usar_valor_contabilidade/.test(error.message)) ({ data, error } = await db.from('folha_pensao_alimenticia').select(CAMPOS_CALCULO));
  if (error) return { ok: true, info: { pensoes: [] } };
  data = await anexarValoresContabil(db, (data || []) as any[]);
  const empresas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (empresas === null) return { ok: true, info: { pensoes: data || [] } };
  const nomes = Array.from(new Set((data || []).map(p => p.funcionario_nome)));
  if (!nomes.length) return { ok: true, info: { pensoes: [] } };
  const { data: fichas } = await db.from('folha_funcionarios').select('id, nome_completo, empresa_id').in('nome_completo', nomes);
  const empresaPorId = new Map((fichas || []).map(f => [f.id, f.empresa_id]));
  const empresaPorNome = new Map((fichas || []).map(f => [f.nome_completo, f.empresa_id]));
  return {
    ok: true,
    info: { pensoes: (data || []).filter(p => empresaPermitida(empresas, (p.funcionario_id && empresaPorId.get(p.funcionario_id)) ?? empresaPorNome.get(p.funcionario_nome))) }
  };
}

const MES = /^\d{4}-\d{2}$/;
const digitos = (s: any) => String(s || '').replace(/\D/g, '');
const PIX_TIPOS = ['CELULAR', 'EMAIL', 'CPF/CNPJ', 'ALEATÓRIO'];

function validarPensao(p: any, i: number): { erro?: string; registro?: Record<string, any> } {
  const quem = `Pensão ${i + 1}${p.beneficiario_nome ? ` (${p.beneficiario_nome})` : ''}`;
  const beneficiario = String(p.beneficiario_nome || '').trim().toUpperCase();
  if (!beneficiario) return { erro: `${quem}: informe o nome do beneficiário.` };
  if (digitos(p.beneficiario_cpf).length !== 11) return { erro: `${quem}: CPF do beneficiário inválido (a OP exige CPF).` };
  if (digitos(p.beneficiario_celular).length < 10) return { erro: `${quem}: celular do beneficiário inválido (a OP exige celular).` };
  if (!MES.test(p.mes_inicio || '')) return { erro: `${quem}: informe a competência de início.` };
  const mesFim = p.mes_fim && MES.test(p.mes_fim) ? p.mes_fim : null;
  if (mesFim && mesFim < p.mes_inicio) return { erro: `${quem}: o fim é antes do início.` };

  const tipo = p.tipo_valor === 'VALOR' ? 'VALOR' : 'PERCENTUAL';
  const valor = Number(p.valor) || 0;
  const percentual = Number(p.percentual) || 0;
  const base = ['SALARIO', 'SALARIO_FOLHA', 'BRUTO'].includes(p.base_percentual) ? p.base_percentual : 'SALARIO';
  if (tipo === 'VALOR' && !(valor > 0)) return { erro: `${quem}: informe o valor da pensão.` };
  if (tipo === 'PERCENTUAL' && !(percentual > 0 && percentual <= 100)) return { erro: `${quem}: o percentual deve ser maior que 0 e até 100.` };

  const pix = p.tipo_pagamento !== 'TRANSFERÊNCIA';
  if (pix) {
    if (!PIX_TIPOS.includes(p.pix_tipo)) return { erro: `${quem}: escolha o tipo da chave Pix.` };
    if (!String(p.pix_chave || '').trim()) return { erro: `${quem}: informe a chave Pix do beneficiário.` };
  } else if (!(digitos(p.banco_codigo) && digitos(p.banco_agencia) && String(p.banco_conta || '').trim())) {
    return { erro: `${quem}: informe banco, agência e conta do beneficiário.` };
  }

  return {
    registro: {
      descricao: String(p.descricao || '').trim().toUpperCase() || null,
      tipo_valor: tipo,
      valor: tipo === 'VALOR' ? valor : null,
      percentual: tipo === 'PERCENTUAL' ? percentual : null,
      base_percentual: tipo === 'PERCENTUAL' ? base : null,
      // 13º e férias: só em percentual (pensão em valor fixo é só mensal)
      // 13º e férias: em percentual, ou com o valor da contabilidade.
      incide_13: (tipo === 'PERCENTUAL' || !!p.usar_valor_contabilidade) && p.incide_13 !== false,
      incide_ferias: (tipo === 'PERCENTUAL' || !!p.usar_valor_contabilidade) && p.incide_ferias !== false,
      usar_valor_contabilidade: !!p.usar_valor_contabilidade,
      mes_inicio: p.mes_inicio, mes_fim: mesFim,
      beneficiario_nome: beneficiario,
      beneficiario_cpf: digitos(p.beneficiario_cpf),
      beneficiario_celular: digitos(p.beneficiario_celular),
      tipo_pagamento: pix ? 'PIX' : 'TRANSFERÊNCIA',
      pix_tipo: pix ? p.pix_tipo : null,
      pix_chave: pix ? String(p.pix_chave).trim() : null,
      banco_codigo: pix ? null : digitos(p.banco_codigo),
      banco_agencia: pix ? null : digitos(p.banco_agencia),
      banco_conta: pix ? null : String(p.banco_conta).trim(),
      banco_tipo: pix ? null : (p.banco_tipo === 'POUPANCA' ? 'POUPANCA' : 'CORRENTE'),
      observacao: String(p.observacao || '').trim() || null,
    }
  };
}

// Grava a lista de pensões do colaborador (a tela manda todas). Pensão que já
// gerou OP não pode ser excluída — encerre (competência final).
export async function salvarPensoesAction(payload: {
  funcionarioId?: string | null; funcionarioNome: string; pensoes: any[]; usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_CADASTRO);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  const { ref, ficha } = await resolverFicha(db, payload);
  const empresas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!ficha || !empresaPermitida(empresas, ficha.empresa_id)) return { ok: false, erro: 'Você não tem permissão para alterar dados deste funcionário.' };

  const registros: { id?: number; registro: Record<string, any> }[] = [];
  for (const [i, p] of (payload.pensoes || []).entries()) {
    const v = validarPensao(p, i);
    if (v.erro) return { ok: false, erro: v.erro };
    registros.push({ id: p.id ? Number(p.id) : undefined, registro: v.registro! });
  }

  try {
    const atuais = await pensoesDoFuncionario(db, ref.funcionarioId, ref.funcionarioNome);
    const { error: errTabela } = await db.from('folha_pensao_alimenticia').select('id').limit(1);
    if (errTabela) return { ok: false, erro: erroTabela(errTabela.message) };

    const idsMantidos = new Set(registros.filter(r => r.id).map(r => r.id));
    const removidas = atuais.filter(a => !idsMantidos.has(a.id));
    if (removidas.length) {
      const { data: comOp } = await db.from('op_ordens_pagamento').select('pensao_id, numero_op').in('pensao_id', removidas.map(r => r.id)).limit(1);
      if (comOp && comOp.length) {
        const p = removidas.find(r => r.id === comOp[0].pensao_id);
        return { ok: false, erro: `A pensão de ${p?.beneficiario_nome || 'beneficiário'} já gerou a OP #${comOp[0].numero_op} e não pode ser excluída. Use ⏹ Encerrar (competência final).` };
      }
      const { error } = await db.from('folha_pensao_alimenticia').delete().in('id', removidas.map(r => r.id));
      if (error) throw new Error(error.message);
    }

    const idsAtuais = new Set(atuais.map(a => a.id));
    const agora = new Date().toISOString();
    for (const r of registros) {
      if (r.id && idsAtuais.has(r.id)) {
        const { error } = await db.from('folha_pensao_alimenticia').update({ ...r.registro, ...camposVinculo(ref), atualizado_em: agora }).eq('id', r.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await db.from('folha_pensao_alimenticia').insert({ ...r.registro, ...camposVinculo(ref), criado_por: payload.usuarioNome || null });
        if (error) throw new Error(error.message);
      }
    }

    if (removidas.length || registros.length) {
      await registrarLogAuditoria({
        usuario_nome: payload.usuarioNome,
        acao: `ATUALIZAÇÃO DE PENSÃO ALIMENTÍCIA: ${ref.funcionarioNome} (${registros.length} cadastrada(s)${removidas.length ? `, ${removidas.length} excluída(s)` : ''})`,
        setor: SETOR
      });
    }
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: erroTabela(e.message) };
  }
}
