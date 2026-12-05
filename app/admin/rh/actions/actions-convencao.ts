'use server';

// app/admin/rh/actions/actions-convencao.ts
// Convenção Coletiva (pedido do usuário, 2026-12-05): cadastro por vigência na
// aba "📜 Convenção Coletiva" de /admin/rh/parametros. A leitura também serve
// às telas que mostram avisos/travas da convenção (Férias, Benefícios, Ficha
// do Funcionário e Rescisão) — por isso aceita a rota de qualquer uma delas.
// Regras puras em app/lib/convencaoColetiva.ts.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso, validarAcessoAlgumaRota } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { listarConvencoes } from '../../../lib/convencaoColetiva';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/parametros';
const ROTAS_LEITURA = [ROTA, '/admin/rh/ferias-afastamentos', '/admin/rh/beneficios', '/admin/rh/funcionario', '/admin/rh/holerite', '/admin/rh/rescisao'];

export async function listarConvencoesAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS_LEITURA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  try {
    return { ok: true, info: { convencoes: await listarConvencoes(supabaseAdmin()) } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

const CAMPOS_NUM = [
  'reajuste_pct', 'extra_semana_pct', 'extra_sabado_pct', 'extra_dom_fer_pct', 'piso_salarial', 'piso_horas_mes',
  'vr_minimo_dia', 'adiantamento_min_pct', 'vt_desconto_max_pct', 'aviso_dias_base', 'aviso_dias_por_ano', 'aviso_dias_max',
  'aviso_especial_dias', 'aviso_especial_idade', 'aviso_especial_anos_casa'
] as const;
const OBRIGATORIOS_NUM = ['extra_semana_pct', 'extra_sabado_pct', 'extra_dom_fer_pct', 'aviso_dias_base', 'aviso_dias_por_ano', 'aviso_dias_max'];

export async function salvarConvencaoAction(payload: { convencao: any; usuarioNome: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const c = payload.convencao || {};
  const nome = String(c.nome || '').trim();
  if (!nome) return { ok: false, erro: 'Dê um nome à convenção (ex.: Convenção Coletiva 2026/2027).' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.vigencia_inicio || '') || !/^\d{4}-\d{2}-\d{2}$/.test(c.vigencia_fim || '')) return { ok: false, erro: 'Informe o início e o fim da vigência.' };
  if (c.vigencia_fim < c.vigencia_inicio) return { ok: false, erro: 'O fim da vigência é antes do início.' };

  const registro: any = {
    nome, sindicato: String(c.sindicato || '').trim() || null,
    vigencia_inicio: c.vigencia_inicio, vigencia_fim: c.vigencia_fim,
    ferias_inicio_restrito: c.ferias_inicio_restrito !== false,
    observacoes: String(c.observacoes || '').trim() || null,
    atualizado_em: new Date().toISOString()
  };
  for (const campo of CAMPOS_NUM) {
    const v = c[campo];
    if (v === null || v === undefined || v === '') {
      if (OBRIGATORIOS_NUM.includes(campo)) return { ok: false, erro: `Preencha o campo "${campo.replace(/_/g, ' ')}".` };
      registro[campo] = null;
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return { ok: false, erro: `Valor inválido em "${campo.replace(/_/g, ' ')}".` };
    registro[campo] = n;
  }
  if (registro.aviso_dias_max < registro.aviso_dias_base) return { ok: false, erro: 'O teto do aviso prévio é menor que os dias base.' };
  const especial = [registro.aviso_especial_dias, registro.aviso_especial_idade, registro.aviso_especial_anos_casa];
  if (especial.some(v => v != null) && especial.some(v => v == null)) return { ok: false, erro: 'Aviso prévio especial: preencha os três campos (dias, idade e anos de casa) ou deixe os três vazios.' };

  const db = supabaseAdmin();
  try {
    // Vigências não podem se sobrepor: o sistema escolhe UMA convenção por data.
    const { data: outras, error: errLista } = await db.from('folha_convencao_coletiva').select('id, nome, vigencia_inicio, vigencia_fim');
    if (errLista) throw new Error(errLista.message.includes('folha_convencao_coletiva') ? 'Rode o SQL .sql/Pendentes/folha_convencao_coletiva.sql antes.' : errLista.message);
    const conflito = (outras || []).find(o => o.id !== c.id && o.vigencia_inicio <= registro.vigencia_fim && registro.vigencia_inicio <= o.vigencia_fim);
    if (conflito) return { ok: false, erro: `A vigência se sobrepõe à de "${conflito.nome}" (${conflito.vigencia_inicio} a ${conflito.vigencia_fim}).` };

    if (c.id) {
      const { error } = await db.from('folha_convencao_coletiva').update(registro).eq('id', c.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from('folha_convencao_coletiva').insert({ ...registro, criado_por: payload.usuarioNome });
      if (error) throw new Error(error.message);
    }
    await registrarLogAuditoria({ usuario_nome: payload.usuarioNome, acao: `${c.id ? 'EDITOU' : 'CADASTROU'} CONVENÇÃO COLETIVA: ${nome}`, setor: 'RECURSOS HUMANOS / PARÂMETROS' });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

export async function excluirConvencaoAction(payload: { id: number; usuarioNome: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const { data: atual } = await db.from('folha_convencao_coletiva').select('nome').eq('id', payload.id).maybeSingle();
    if (!atual) return { ok: false, erro: 'Convenção não encontrada.' };
    const { error } = await db.from('folha_convencao_coletiva').delete().eq('id', payload.id);
    if (error) throw new Error(error.message);
    await registrarLogAuditoria({ usuario_nome: payload.usuarioNome, acao: `EXCLUIU CONVENÇÃO COLETIVA: ${atual.nome}`, setor: 'RECURSOS HUMANOS / PARÂMETROS' });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
