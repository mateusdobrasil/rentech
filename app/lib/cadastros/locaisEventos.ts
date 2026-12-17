// app/lib/cadastros/locaisEventos.ts
// Cadastro de LOCAIS DE EVENTOS (2026-12-16). Só servidor, SEM checagem de
// acesso (quem chama confere). O evento (eventos_feiras) aponta para o local
// por local_id e guarda o nome na coluna texto "local", que as telas e os
// documentos já leem — por isso renomear o local regrava o nome nos eventos.
// Carga inicial: importarLocaisP2s lê os "Locais padrões de Eventos/Feiras"
// (TCustomLocalEventoPadrao) da cópia p2s_arquivo e liga cada evento ao seu
// local pelo LocalEventoPadrao do evento no P2S. Depois disso o cadastro é só
// daqui. SQL: .sql/Pendentes/comercial_locais_eventos.sql.
import type { supabaseAdmin } from '../supabase';

type Db = ReturnType<typeof supabaseAdmin>;

export const COLUNAS_LOCAL = 'id, nome, cep, logradouro, numero, complemento, bairro, cidade, uf, pais, contato_nome, telefone, email, site, orientacoes_acesso, observacoes, ativo, p2s_oid, updated_at';

export interface LocalEvento {
  id: string;
  nome: string;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  pais: string | null;
  contato_nome: string | null;
  telefone: string | null;
  email: string | null;
  site: string | null;
  orientacoes_acesso: string | null;
  observacoes: string | null;
  ativo: boolean;
  p2s_oid: string | null;
  updated_at?: string | null;
}

export type DadosLocal = Omit<LocalEvento, 'id' | 'p2s_oid' | 'updated_at' | 'ativo'> & { id?: string | null; ativo?: boolean };

const txt = (v: unknown, max = 300) => { const s = String(v ?? '').trim().replace(/\s+/g, ' '); return s ? s.slice(0, max) : null; };
const dig = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
export const chaveNomeLocal = (nome: unknown) => semAcento(String(nome || '')).toUpperCase().replace(/\s+/g, ' ').trim();

/** "Rua X, 200 - compl. - Bairro - Cidade/UF - CEP 00000-000" (só o que houver). */
export function enderecoDoLocal(l: Partial<LocalEvento> | null | undefined): string {
  if (!l) return '';
  const rua = [l.logradouro, l.numero].filter(Boolean).join(', ');
  const cidade = [l.cidade, l.uf].filter(Boolean).join('/');
  return [rua, l.complemento, l.bairro, cidade, l.cep ? `CEP ${l.cep}` : null].filter(Boolean).join(' - ');
}

export async function listarLocais(db: Db, o: { busca?: string; incluirInativos?: boolean; pagina?: number; tamanho?: number } = {}) {
  const tamanho = Math.min(Math.max(o.tamanho || 50, 1), 200);
  const pagina = Math.max(o.pagina || 0, 0);
  let q = db.from('comercial_locais_eventos').select(COLUNAS_LOCAL, { count: 'exact' })
    .order('nome').range(pagina * tamanho, pagina * tamanho + tamanho - 1);
  if (!o.incluirInativos) q = q.eq('ativo', true);
  const busca = txt(o.busca, 80)?.replace(/[%,()]/g, ' ').trim();
  if (busca) { const t = `%${busca}%`; q = q.or(`nome.ilike.${t},cidade.ilike.${t},bairro.ilike.${t},logradouro.ilike.${t}`); }
  const { data, error, count } = await q;
  if (error) throw new Error(error.message);
  const locais = (data || []) as LocalEvento[];
  // quantos eventos usam cada local (para a lista)
  const usos = new Map<string, number>();
  if (locais.length) {
    const { data: ev } = await db.from('eventos_feiras').select('local_id').in('local_id', locais.map(l => l.id));
    for (const r of (ev || []) as { local_id: string }[]) usos.set(r.local_id, (usos.get(r.local_id) || 0) + 1);
  }
  return { locais: locais.map(l => ({ ...l, eventos: usos.get(l.id) || 0 })), total: count || 0 };
}

export async function salvarLocal(db: Db, d: DadosLocal, usuario: string): Promise<{ id: string; novo: boolean; eventosAtualizados: number }> {
  const nome = txt(d.nome, 160)?.toUpperCase();
  if (!nome) throw new Error('Informe o nome do local.');
  const cep = dig(d.cep);
  if (cep && cep.length !== 8) throw new Error('CEP inválido (8 dígitos).');
  const uf = txt(d.uf, 2)?.toUpperCase() || null;
  if (uf && !/^[A-Z]{2}$/.test(uf)) throw new Error('UF inválida.');
  const email = txt(d.email, 160)?.toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('E-mail inválido.');
  const cidade = txt(d.cidade, 80)?.toUpperCase() || null;

  // mesmo nome na mesma cidade = duplicado
  let qDup = db.from('comercial_locais_eventos').select('id, nome, cidade').ilike('nome', nome.replace(/[%_\\]/g, '\\$&'));
  if (d.id) qDup = qDup.neq('id', d.id);
  const { data: dups } = await qDup;
  if ((dups || []).some((x: any) => chaveNomeLocal(x.cidade) === chaveNomeLocal(cidade))) throw new Error(`Já existe o local "${nome}"${cidade ? ` em ${cidade}` : ''}.`);

  const linha = {
    nome, cep: cep ? cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : null,
    logradouro: txt(d.logradouro, 200), numero: txt(d.numero, 20), complemento: txt(d.complemento, 120), bairro: txt(d.bairro, 120),
    cidade, uf, pais: txt(d.pais, 60) || 'Brasil',
    contato_nome: txt(d.contato_nome, 120), telefone: txt(d.telefone, 60), email, site: txt(d.site, 200),
    orientacoes_acesso: txt(d.orientacoes_acesso, 2000), observacoes: txt(d.observacoes, 2000),
    ativo: d.ativo !== false, atualizado_por: usuario, updated_at: new Date().toISOString(),
  };

  if (d.id) {
    const { data: atual, error: e0 } = await db.from('comercial_locais_eventos').select('id, nome').eq('id', d.id).maybeSingle();
    if (e0) throw new Error(e0.message);
    if (!atual) throw new Error('Local não encontrado.');
    const { error } = await db.from('comercial_locais_eventos').update(linha).eq('id', d.id);
    if (error) throw new Error(error.message);
    let eventosAtualizados = 0;
    if (atual.nome !== nome) {
      const { data: ev, error: e2 } = await db.from('eventos_feiras').update({ local: nome, updated_at: new Date().toISOString() }).eq('local_id', d.id).select('id');
      if (e2) throw new Error(e2.message);
      eventosAtualizados = (ev || []).length;
    }
    return { id: d.id, novo: false, eventosAtualizados };
  }
  const { data, error } = await db.from('comercial_locais_eventos').insert({ ...linha, criado_por: usuario }).select('id').single();
  if (error) throw new Error(error.message);
  return { id: data.id as string, novo: true, eventosAtualizados: 0 };
}

/** Exclui só local sem evento; com evento, a saída é inativar. */
export async function excluirLocal(db: Db, id: string): Promise<string> {
  const { data: l } = await db.from('comercial_locais_eventos').select('nome').eq('id', id).maybeSingle();
  if (!l) throw new Error('Local não encontrado.');
  const { count } = await db.from('eventos_feiras').select('id', { count: 'exact', head: true }).eq('local_id', id);
  if (count) throw new Error(`O local tem ${count} evento(s). Inative-o em vez de excluir.`);
  const { error } = await db.from('comercial_locais_eventos').delete().eq('id', id);
  if (error) throw new Error(error.message);
  return l.nome as string;
}

// ============================================================================
// CARGA INICIAL DO P2S (uma vez, a partir da cópia p2s_arquivo)
// ============================================================================
export interface ResultadoImportacaoLocais { lidos: number; gravados: number; eventosPorOid: number; eventosPorNome: number; eventosSemLocal: number }

async function lerGrupoArquivo(db: Db, grupo: string, colunas = 'oid, dados'): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from('p2s_arquivo').select(colunas).eq('grupo', grupo).order('oid').range(i, i + 999);
    if (error) throw new Error(`p2s_arquivo ${grupo}: ${error.message}`);
    out.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  return out;
}

const titulo = (v: unknown, max = 120) => { const s = txt(v, max); return s ? s.toUpperCase() : null; };

export async function importarLocaisP2s(db: Db, usuario = 'IMPORTAÇÃO P2S'): Promise<ResultadoImportacaoLocais> {
  const res: ResultadoImportacaoLocais = { lidos: 0, gravados: 0, eventosPorOid: 0, eventosPorNome: 0, eventosSemLocal: 0 };

  // 1) locais
  const brutos = await lerGrupoArquivo(db, 'TCustomLocalEventoPadrao');
  res.lidos = brutos.length;
  const linhas = brutos.map(b => {
    const o = b.dados || {};
    const e = (o.Endereco && typeof o.Endereco === 'object') ? o.Endereco : {};
    const cep = dig(e.CEP);
    return {
      p2s_oid: String(b.oid),
      nome: titulo(o.Nome, 160) || `LOCAL P2S ${b.oid}`,
      cep: cep.length === 8 ? cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : null,
      logradouro: titulo(e.Endereco, 200), numero: txt(e.Numero, 20), complemento: titulo(e.Complemento),
      bairro: titulo(e.Bairro), cidade: titulo(e.Cidade, 80), uf: txt(e.Estado, 2)?.toUpperCase() || null, pais: txt(e.Pais, 60) || 'Brasil',
      observacoes: txt(e.Observacoes, 2000),
      ativo: true, criado_por: usuario, atualizado_por: usuario, updated_at: new Date().toISOString(),
    };
  });
  for (let i = 0; i < linhas.length; i += 500) {
    const { error } = await db.from('comercial_locais_eventos').upsert(linhas.slice(i, i + 500), { onConflict: 'p2s_oid' });
    if (error) throw new Error(`gravar locais: ${error.message}`);
    res.gravados += Math.min(500, linhas.length - i);
  }

  // mapa oid do P2S → id daqui, e nome → id (só nomes únicos)
  const porOid = new Map<string, { id: string; nome: string }>();
  const porNome = new Map<string, { id: string; nome: string } | null>();
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from('comercial_locais_eventos').select('id, nome, p2s_oid').order('id').range(i, i + 999);
    if (error) throw new Error(error.message);
    for (const l of (data || []) as any[]) {
      if (l.p2s_oid) porOid.set(l.p2s_oid, { id: l.id, nome: l.nome });
      const k = chaveNomeLocal(l.nome);
      porNome.set(k, porNome.has(k) ? null : { id: l.id, nome: l.nome });
    }
    if ((data || []).length < 1000) break;
  }

  // 2) eventos sem local ligado
  const eventos: { id: string; local: string | null; p2s_oid: string | null }[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from('eventos_feiras').select('id, local, p2s_oid').is('local_id', null).order('id').range(i, i + 999);
    if (error) throw new Error(error.message);
    eventos.push(...((data || []) as any[]));
    if ((data || []).length < 1000) break;
  }
  // LocalEventoPadrao de cada evento do P2S
  const localDoEvento = new Map<string, string>();
  const oidsEv = eventos.map(e => e.p2s_oid).filter(Boolean) as string[];
  for (let i = 0; i < oidsEv.length; i += 200) {
    const { data, error } = await db.from('p2s_arquivo').select('oid, ref:dados->>LocalEventoPadrao').eq('grupo', 'TCustomEvento').in('oid', oidsEv.slice(i, i + 200));
    if (error) throw new Error(`p2s_arquivo TCustomEvento: ${error.message}`);
    for (const r of (data || []) as any[]) if (r.ref && r.ref !== 'null') localDoEvento.set(r.oid, String(r.ref));
  }

  const ligacoes = new Map<string, string[]>(); // local id → eventos
  const nomeDoLocal = new Map<string, string>();
  for (const e of eventos) {
    let alvo: { id: string; nome: string } | null | undefined = null;
    const ref = e.p2s_oid ? localDoEvento.get(e.p2s_oid) : undefined;
    if (ref) { alvo = porOid.get(ref); if (alvo) res.eventosPorOid++; }
    if (!alvo && e.local) { alvo = porNome.get(chaveNomeLocal(e.local)); if (alvo) res.eventosPorNome++; }
    if (!alvo) { res.eventosSemLocal++; continue; }
    nomeDoLocal.set(alvo.id, alvo.nome);
    ligacoes.set(alvo.id, [...(ligacoes.get(alvo.id) || []), e.id]);
  }
  for (const [localId, ids] of ligacoes) {
    for (let i = 0; i < ids.length; i += 300) {
      const { error } = await db.from('eventos_feiras').update({ local_id: localId, local: nomeDoLocal.get(localId) }).in('id', ids.slice(i, i + 300));
      if (error) throw new Error(`ligar eventos: ${error.message}`);
    }
  }
  return res;
}
