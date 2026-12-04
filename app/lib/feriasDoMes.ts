// app/lib/feriasDoMes.ts
// Só servidor (recebe o client admin do Supabase). Usado por
// actions-ferias-folha.ts (Holerites/Relatórios) e pelo lote de adiantamento
// em actions-financeiro.ts — ver o motor em app/lib/motorFolha.ts.
import type { supabaseAdmin } from './supabase';
import type { PeriodoFerias } from './motorFolha';

// Gozos AGENDADOS que tocam o mês, por nome da ficha (o funcionario_id do
// período, quando houver, resolve o nome atual da ficha).
export async function periodosFeriasDoMes(db: ReturnType<typeof supabaseAdmin>, mesAno: string): Promise<Record<string, PeriodoFerias[]>> {
  const [ano, mes] = mesAno.split('-').map(Number);
  const primeiro = `${mesAno}-01`;
  const ultimo = `${mesAno}-${String(new Date(ano, mes, 0).getDate()).padStart(2, '0')}`;
  const { data, error } = await db.from('folha_ferias')
    .select('funcionario_id, funcionario_nome, data_inicio_gozo, data_fim_gozo')
    .eq('status', 'AGENDADA').lte('data_inicio_gozo', ultimo).gte('data_fim_gozo', primeiro);
  if (error) throw new Error(error.message);
  const ids = Array.from(new Set((data || []).map(p => p.funcionario_id).filter(Boolean)));
  const nomePorId: Record<string, string> = {};
  if (ids.length) {
    const { data: fichas } = await db.from('folha_funcionarios').select('id, nome_completo').in('id', ids);
    (fichas || []).forEach(f => { nomePorId[f.id] = f.nome_completo; });
  }
  const porNome: Record<string, PeriodoFerias[]> = {};
  (data || []).forEach(p => {
    if (!p.data_inicio_gozo || !p.data_fim_gozo) return;
    const nome = (p.funcionario_id && nomePorId[p.funcionario_id]) || p.funcionario_nome;
    (porNome[nome] ||= []).push({ inicio: p.data_inicio_gozo, fim: p.data_fim_gozo });
  });
  return porNome;
}
