'use server';

// app/admin/rh/actions/actions-ferias-folha.ts
// Férias no holerite mensal (pedido do usuário, 2026-12-03): as férias são
// pagas antes do gozo, então o motor da folha (app/lib/motorFolha.ts) tira os
// dias de gozo do salário/complemento e do adiantamento, e não conta esses
// dias como falta. Aqui só se busca, por colaborador, os gozos AGENDADOS que
// tocam o mês — usado por /admin/rh/holerite, /admin/rh/relatorios e as faltas
// de /admin/rh/ponto (o lote do
// Financeiro RH busca direto no servidor, em actions-financeiro.ts).
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { periodosFeriasDoMes } from '../../../lib/feriasDoMes';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTAS = ['/admin/rh/holerite', '/admin/rh/relatorios', '/admin/rh/ponto'];

export async function feriasDoMesAction(payload: { mesAno: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoAlgumaRota(accessToken, ROTAS);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  if (!/^\d{4}-\d{2}$/.test(payload.mesAno || '')) return { ok: false, erro: 'Mês inválido.' };
  const db = supabaseAdmin();
  try {
    const porNome = await periodosFeriasDoMes(db, payload.mesAno);
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    if (empresasPermitidas) {
      const nomes = Object.keys(porNome);
      const { data: fichas } = nomes.length
        ? await db.from('folha_funcionarios').select('nome_completo, empresa_id').in('nome_completo', nomes)
        : { data: [] as any[] };
      const empresaPorNome: Record<string, number | null> = {};
      (fichas || []).forEach(f => { empresaPorNome[f.nome_completo] = f.empresa_id; });
      nomes.forEach(n => { if (!empresaPermitida(empresasPermitidas, empresaPorNome[n])) delete porNome[n]; });
    }
    return { ok: true, info: { porNome } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
