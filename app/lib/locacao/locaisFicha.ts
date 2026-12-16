// app/lib/locacao/locaisFicha.ts
// Locais da ficha (salas, estandes, ambientes) — 2026-12-16. Um orçamento/OS
// com vários locais agrupa os itens por local na proposta, no contrato, na OS,
// na Expedição e no faturamento. Item sem local = "Geral".
// Tolerante ao SQL ainda não rodado (locacao_locais_ficha.sql): sem a tabela,
// a ficha simplesmente não tem locais.
import type { supabaseAdmin } from '../supabase';

type Db = ReturnType<typeof supabaseAdmin>;

export const LOCAL_GERAL = 'Geral';

export interface LocalFicha { id: number; ordem: number; nome: string; responsavel: string | null; observacoes: string | null }

/** Locais de uma ficha de reserva, na ordem da tela. */
export async function locaisDaFichaReserva(db: Db, fichaId: number): Promise<LocalFicha[]> {
  const { data, error } = await db.from('locacao_fichas_reserva_locais').select('id, ordem, nome, responsavel, observacoes').eq('ficha_id', fichaId).order('ordem').order('id');
  if (error) return [];
  return (data || []) as LocalFicha[];
}

/**
 * Local de cada item da ficha de reserva (por id do item). Itens sem local
 * não entram no mapa. Usado pela OS/ficha de locação, que guarda o
 * ficha_item_id de origem.
 */
export async function localDosItensReserva(db: Db, fichaId: number): Promise<{ locais: LocalFicha[]; porItem: Map<number, LocalFicha> }> {
  const locais = await locaisDaFichaReserva(db, fichaId);
  const porItem = new Map<number, LocalFicha>();
  if (!locais.length) return { locais, porItem };
  const { data } = await db.from('locacao_fichas_reserva_itens').select('id, local_id').eq('ficha_id', fichaId).not('local_id', 'is', null);
  const porId = new Map(locais.map(l => [l.id, l]));
  for (const i of (data || []) as any[]) { const l = porId.get(i.local_id); if (l) porItem.set(i.id, l); }
  return { locais, porItem };
}

/**
 * Agrupa uma lista pelo local, na ordem dos locais e com "Geral" no fim.
 * Sem nenhum local na ficha devolve um único grupo sem nome.
 */
export function agruparPorLocal<T>(lista: T[], localDe: (x: T) => LocalFicha | null | undefined, locais: LocalFicha[]): { local: LocalFicha | null; nome: string | null; itens: T[] }[] {
  if (!locais.length) return [{ local: null, nome: null, itens: lista }];
  const grupos = new Map<number | 0, T[]>();
  for (const x of lista) { const k = localDe(x)?.id ?? 0; grupos.set(k, [...(grupos.get(k) || []), x]); }
  const out: { local: LocalFicha | null; nome: string | null; itens: T[] }[] = [];
  for (const l of locais) if (grupos.get(l.id)?.length) out.push({ local: l, nome: l.nome, itens: grupos.get(l.id)! });
  if (grupos.get(0)?.length) out.push({ local: null, nome: LOCAL_GERAL, itens: grupos.get(0)! });
  return out;
}
