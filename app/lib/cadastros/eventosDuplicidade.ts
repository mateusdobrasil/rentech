// app/lib/cadastros/eventosDuplicidade.ts
// Eventos SEMELHANTES já cadastrados (2026-12-16): antes de criar ou alterar um
// evento, procura possível duplicidade por nome parecido, mesmo local, período
// sobreposto ou próximo, promotor e montadora. As datas são comparadas como
// período (menor → maior), então um cadastro com datas invertidas ou deslocadas
// alguns dias também aparece. Só servidor, sem checagem de acesso.
import type { supabaseAdmin } from '../supabase';
import { somarDias } from '../locacao/datas';

type Db = ReturnType<typeof supabaseAdmin>;

export interface EventoSemelhante {
  id: string;
  nome: string;
  data_inicial: string | null;
  data_final: string | null;
  local: string | null;
  promotor: string | null;
  montadora: string | null;
  motivos: string[];
  pontos: number;
}

export interface BaseComparacao {
  id?: string | null;
  nome: string;
  data_inicial: string;
  data_final?: string | null;
  local_id?: string | null;
  local?: string | null;
  promotor?: string | null;
  montadora?: string | null;
}

/** Folga para "período próximo" (datas divergentes de alguns dias). */
const FOLGA_PROXIMO = 7;
/** Janela de busca em volta do período digitado. */
const JANELA_BUSCA = 60;

const STOP = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'EM', 'NO', 'NA', 'NOS', 'NAS', 'A', 'O', 'AS', 'OS', 'THE', 'OF', 'AND', 'EDICAO']);
const normalizar = (s: unknown) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Palavras do nome sem artigos, anos (2027) e números de edição (12ª). */
function tokens(nome: unknown): string[] {
  return normalizar(nome).split(' ').filter(t => t && !STOP.has(t) && !/^(19|20)\d{2}$/.test(t) && !/^\d{1,3}[AO]?$/.test(t));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let ant = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    ant = cur;
  }
  return ant[b.length];
}

/** 0 a 1: quão parecidos são dois nomes de evento. */
export function semelhancaNome(a: unknown, b: unknown): number {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return normalizar(a) === normalizar(b) && normalizar(a) ? 1 : 0;
  const sa = new Set(ta), sb = new Set(tb);
  const inter = [...sa].filter(t => sb.has(t)).length;
  const uniao = new Set([...sa, ...sb]).size;
  const jaccard = inter / uniao;
  const contido = inter / Math.min(sa.size, sb.size); // "FEICON" dentro de "FEICON BATIMAT"
  const ja = ta.join(' '), jb = tb.join(' ');
  const lev = 1 - levenshtein(ja, jb) / Math.max(ja.length, jb.length);
  return Math.max(jaccard, contido * 0.9, lev);
}

const periodo = (i?: string | null, f?: string | null): [string, string] | null => {
  const a = i || f, b = f || i;
  if (!a || !b) return null;
  return a <= b ? [a, b] : [b, a];
};
const sobrepoe = (p: [string, string], q: [string, string], folga = 0) => p[0] <= somarDias(q[1], folga) && q[0] <= somarDias(p[1], folga);
const ddmm = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');

export async function eventosSemelhantes(db: Db, d: BaseComparacao, limite = 5): Promise<EventoSemelhante[]> {
  const p = periodo(d.data_inicial, d.data_final);
  if (!p || !normalizar(d.nome)) return [];
  const de = somarDias(p[0], -JANELA_BUSCA), ate = somarDias(p[1], JANELA_BUSCA);
  let q = db.from('eventos_feiras')
    .select('id, nome, data_inicial, data_final, local, local_id, promotor, montadora')
    .or(`and(data_inicial.gte.${de},data_inicial.lte.${ate}),and(data_final.gte.${de},data_final.lte.${ate})`)
    .limit(3000);
  if (d.id) q = q.neq('id', d.id);
  const { data, error } = await q;
  if (error) throw new Error(error.message);

  const localNorm = normalizar(d.local);
  const promotor = normalizar(d.promotor), montadora = normalizar(d.montadora);
  const invertidaDigitada = !!d.data_final && d.data_final < d.data_inicial;
  const out: EventoSemelhante[] = [];
  for (const e of (data || []) as any[]) {
    const pe = periodo(e.data_inicial, e.data_final);
    if (!pe) continue;
    const sim = semelhancaNome(d.nome, e.nome);
    const mesmoNome = normalizar(d.nome) === normalizar(e.nome);
    const mesmoLocal = (!!d.local_id && d.local_id === e.local_id) || (!!localNorm && localNorm === normalizar(e.local));
    const sobre = sobrepoe(p, pe);
    const proximo = !sobre && sobrepoe(p, pe, FOLGA_PROXIMO);
    const mesmoPromotor = !!promotor && promotor === normalizar(e.promotor);
    const mesmaMontadora = !!montadora && montadora === normalizar(e.montadora);
    const invertidaCadastro = !!e.data_final && !!e.data_inicial && e.data_final < e.data_inicial;

    const nomeParecido = sim >= 0.75;
    const candidato =
      (nomeParecido && (sobre || proximo)) ||
      (mesmoNome && Math.abs(Date.parse(pe[0]) - Date.parse(p[0])) <= JANELA_BUSCA * 86_400_000) ||
      (mesmoLocal && sobre && (sim >= 0.4 || mesmoPromotor || mesmaMontadora));
    if (!candidato) continue;

    const motivos: string[] = [];
    let pontos = 0;
    if (mesmoNome) { motivos.push('mesmo nome'); pontos += 4; }
    else if (nomeParecido) { motivos.push(`nome parecido (${Math.round(sim * 100)}%)`); pontos += 3; }
    else if (sim >= 0.4) { motivos.push(`nome semelhante (${Math.round(sim * 100)}%)`); pontos += 1; }
    if (mesmoLocal) { motivos.push('mesmo local'); pontos += 2; }
    if (sobre) {
      const igual = p[0] === pe[0] && p[1] === pe[1];
      motivos.push(igual ? 'mesmo período' : `período sobreposto (${ddmm(pe[0])} a ${ddmm(pe[1])})`); pontos += igual ? 3 : 2;
    } else if (proximo) { motivos.push(`datas próximas (${ddmm(pe[0])} a ${ddmm(pe[1])})`); pontos += 1; }
    if (invertidaCadastro) motivos.push('datas invertidas no cadastro existente');
    if (invertidaDigitada) motivos.push('datas digitadas invertidas');
    if (mesmoPromotor) { motivos.push('mesmo promotor'); pontos += 1; }
    if (mesmaMontadora) { motivos.push('mesma montadora'); pontos += 1; }
    out.push({ id: e.id, nome: e.nome, data_inicial: e.data_inicial, data_final: e.data_final, local: e.local, promotor: e.promotor, montadora: e.montadora, motivos, pontos });
  }
  return out.sort((a, b) => b.pontos - a.pontos).slice(0, limite);
}
