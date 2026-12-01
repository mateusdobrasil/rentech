'use server';

// app/admin/rh/actions/actions-recessos.ts
// Recessos para o gerador de benefícios (pedido do usuário, 2026-12-01).
// Ex.: recesso de fim de ano — quem não tem férias mas fica em casa não recebe
// o benefício desses dias. Cada recesso é de uma empresa, tem datas padrão e
// uma lista de colaboradores, cada um com as próprias datas (uns saem numa
// data, outros em outra). O desconto em si fica em calcularBeneficiosMes
// (actions-beneficios.ts). SQL: .sql/Pendentes/folha_recessos.sql.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { formatarDataBR } from '../../../lib/formatadores';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/beneficios';
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

const hojeIso = () => {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
};

// ============================================================================
// PAINEL — recessos da empresa (mais recentes primeiro), colaboradores ativos
// dela (para escolher quem entra) e as férias agendadas de cada um (aviso na
// tela: dias de férias já não contam, não precisa pôr no recesso).
// ============================================================================
export async function painelRecessosAction(payload: { empresaId: number }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, payload.empresaId)) return { ok: false, erro: 'Empresa fora do seu acesso.' };

  const db = supabaseAdmin();
  try {
    const { data: recessos, error } = await db.from('folha_recessos')
      .select('id, descricao, data_inicio, data_fim, criado_por, criado_em, atualizado_por, atualizado_em')
      .eq('empresa_id', payload.empresaId).order('data_inicio', { ascending: false });
    if (error) throw new Error(error.message);

    const ids = (recessos || []).map(r => r.id);
    const { data: colabs } = ids.length
      ? await db.from('folha_recessos_colaboradores').select('recesso_id, funcionario_nome, data_inicio, data_fim').in('recesso_id', ids).order('funcionario_nome')
      : { data: [] as any[] };

    const hoje = hojeIso();
    const { data: funcs } = await db.from('folha_funcionarios')
      .select('nome_completo, cargo, departamento, data_desligamento')
      .eq('empresa_id', payload.empresaId).eq('ativo', true).order('nome_completo');
    const funcionarios = (funcs || [])
      .filter(f => !f.data_desligamento || f.data_desligamento >= hoje)
      .map(f => ({ nome: f.nome_completo, cargo: f.cargo, departamento: f.departamento }));

    const nomes = funcionarios.map(f => f.nome);
    const { data: ferias } = nomes.length
      ? await db.from('folha_ferias').select('funcionario_nome, data_inicio_gozo, data_fim_gozo')
        .eq('status', 'AGENDADA').in('funcionario_nome', nomes).gte('data_fim_gozo', hoje.slice(0, 4) + '-01-01')
      : { data: [] as any[] };
    const feriasPorNome: Record<string, { ini: string; fim: string }[]> = {};
    (ferias || []).forEach(f => {
      if (f.data_inicio_gozo && f.data_fim_gozo) (feriasPorNome[f.funcionario_nome] ||= []).push({ ini: f.data_inicio_gozo, fim: f.data_fim_gozo });
    });

    return {
      ok: true,
      info: {
        recessos: (recessos || []).map(r => ({
          id: r.id, descricao: r.descricao, dataInicio: r.data_inicio, dataFim: r.data_fim,
          criadoPor: r.criado_por, atualizadoPor: r.atualizado_por, atualizadoEm: r.atualizado_em,
          colaboradores: (colabs || []).filter(c => c.recesso_id === r.id)
            .map(c => ({ nome: c.funcionario_nome, dataInicio: c.data_inicio, dataFim: c.data_fim })),
        })),
        funcionarios, feriasPorNome,
      },
    };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// SALVAR (criar ou editar) — grava o recesso e substitui a lista de
// colaboradores pela que veio da tela.
// ============================================================================
export async function salvarRecessoAction(payload: {
  id?: number | null; empresaId: number; descricao: string; dataInicio: string; dataFim: string;
  colaboradores: { nome: string; dataInicio: string; dataFim: string }[];
  usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, payload.empresaId)) return { ok: false, erro: 'Empresa fora do seu acesso.' };

  const descricao = String(payload.descricao || '').trim();
  if (!descricao) return { ok: false, erro: 'Dê um nome ao recesso (ex.: Recesso de fim de ano).' };
  if (!DATA_ISO.test(payload.dataInicio) || !DATA_ISO.test(payload.dataFim)) return { ok: false, erro: 'Informe as datas de início e fim do recesso.' };
  if (payload.dataFim < payload.dataInicio) return { ok: false, erro: 'A data final do recesso é antes da inicial.' };
  const colaboradores = payload.colaboradores || [];
  if (colaboradores.length === 0) return { ok: false, erro: 'Marque pelo menos um colaborador no recesso.' };
  const datasErradas = colaboradores.filter(c => !DATA_ISO.test(c.dataInicio) || !DATA_ISO.test(c.dataFim) || c.dataFim < c.dataInicio);
  if (datasErradas.length) return { ok: false, erro: `Confira as datas de: ${datasErradas.map(c => c.nome).join(', ')}.` };

  const db = supabaseAdmin();
  try {
    // Só colaboradores da empresa do recesso.
    const nomes = [...new Set(colaboradores.map(c => c.nome))];
    const { data: funcs } = await db.from('folha_funcionarios').select('nome_completo, empresa_id').in('nome_completo', nomes);
    const daEmpresa = new Set((funcs || []).filter(f => f.empresa_id === payload.empresaId).map(f => f.nome_completo));
    const fora = nomes.filter(n => !daEmpresa.has(n));
    if (fora.length) return { ok: false, erro: `Não são desta empresa: ${fora.join(', ')}.` };

    const agora = new Date().toISOString();
    let recessoId = payload.id || null;
    if (recessoId) {
      const { data: atual } = await db.from('folha_recessos').select('empresa_id').eq('id', recessoId).maybeSingle();
      if (!atual || atual.empresa_id !== payload.empresaId) return { ok: false, erro: 'Recesso não encontrado.' };
      const { error } = await db.from('folha_recessos').update({
        descricao, data_inicio: payload.dataInicio, data_fim: payload.dataFim, atualizado_por: payload.usuarioNome || null, atualizado_em: agora,
      }).eq('id', recessoId);
      if (error) throw new Error(error.message);
      const { error: errDel } = await db.from('folha_recessos_colaboradores').delete().eq('recesso_id', recessoId);
      if (errDel) throw new Error(errDel.message);
    } else {
      const { data: novo, error } = await db.from('folha_recessos').insert({
        empresa_id: payload.empresaId, descricao, data_inicio: payload.dataInicio, data_fim: payload.dataFim,
        criado_por: payload.usuarioNome || null, atualizado_por: payload.usuarioNome || null,
      }).select('id').single();
      if (error) throw new Error(error.message);
      recessoId = novo.id;
    }

    const linhas = nomes.map(n => {
      const c = colaboradores.find(x => x.nome === n)!;
      return { recesso_id: recessoId, funcionario_nome: n, data_inicio: c.dataInicio, data_fim: c.dataFim };
    });
    const { error: errIns } = await db.from('folha_recessos_colaboradores').insert(linhas);
    if (errIns) throw new Error(errIns.message);

    await registrarLogAuditoria({
      usuario_nome: payload.usuarioNome || 'Sistema',
      acao: `${payload.id ? 'EDITOU' : 'CRIOU'} RECESSO "${descricao}" (${formatarDataBR(payload.dataInicio)} A ${formatarDataBR(payload.dataFim)}) — ${linhas.length} COLABORADOR(ES)`,
      setor: 'RECURSOS HUMANOS / BENEFÍCIOS',
    });
    return { ok: true, info: { id: recessoId } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export async function excluirRecessoAction(payload: { id: number; usuarioNome: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const { data: r } = await db.from('folha_recessos').select('empresa_id, descricao, data_inicio, data_fim').eq('id', payload.id).maybeSingle();
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (!r || !empresaPermitida(empresasPermitidas, r.empresa_id)) return { ok: false, erro: 'Recesso não encontrado.' };
    const { error } = await db.from('folha_recessos').delete().eq('id', payload.id);
    if (error) throw new Error(error.message);
    await registrarLogAuditoria({
      usuario_nome: payload.usuarioNome || 'Sistema',
      acao: `EXCLUIU RECESSO "${r.descricao}" (${formatarDataBR(r.data_inicio)} A ${formatarDataBR(r.data_fim)})`,
      setor: 'RECURSOS HUMANOS / BENEFÍCIOS',
    });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
