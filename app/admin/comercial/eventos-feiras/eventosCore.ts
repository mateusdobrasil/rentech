// app/admin/comercial/eventos-feiras/eventosCore.ts
// Conversão de eventos do P2S (TCustomEvento) em linhas de eventos_feiras, SEM
// "use server". A sincronização diária de eventos foi DESLIGADA em 2026-12-16
// (os eventos passaram a ser criados só no sistema); o que sobrou é usado por
// app/lib/locacao/eventosP2s.ts, quando a importação de fichas do P2S precisa
// de um evento que ainda não está aqui.
//
// Mapeamento validado empiricamente contra o servidor de produção em
// 2026-08-10 (375 eventos reais inspecionados, passados e futuros):
// - "Status" da API SEMPRE vem "U" (nenhuma variação encontrada) — não é o
//   Futuro/Em Execução/Finalizado que a tela usa. Por isso o status aqui é
//   CALCULADO a partir de DataInicial/DataFinal vs. hoje, reproduzindo a
//   mesma classificação que STATUS_DISPONIVEIS (page.tsx) já espera.
// - "Local" (campo texto direto) veio sempre vazio nos registros reais — o
//   nome do local mora em LocalEventoPadrao (ref a TCustomLocalEventoPadrao),
//   por isso é essa referência que é resolvida para preencher a coluna
//   "local" (com o texto direto como fallback, se um dia vier preenchido).
// - Promotor e Montadora NÃO estão no dicionário de classes que a P2S
//   mandou (documento é um "recorte"), mas EXISTEM de verdade como
//   atributos (int ref) na classe real — confirmados por teste direto.
import { buscarObjeto, p2sParaData, type AmbienteP2s, type ObjetoP2s } from '../../../lib/p2s';
import { supabaseAdmin } from '../../../lib/supabase';

function nomeExibicao(obj: ObjetoP2s | null): string | null {
  if (!obj) return null;
  const nome = (obj.NomeExibicao || obj.NomeCompleto || obj.Nome || '') as string;
  return nome || null;
}

async function resolverNomes(ambiente: AmbienteP2s, oids: (string | undefined)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(oids.filter((oid): oid is string => !!oid && oid !== 'null'))];
  const mapa = new Map<string, string>();
  const TAMANHO_LOTE = 8;
  for (let i = 0; i < unicos.length; i += TAMANHO_LOTE) {
    const lote = unicos.slice(i, i + TAMANHO_LOTE);
    const objetos = await Promise.all(lote.map(oid => buscarObjeto(ambiente, oid).catch(() => null)));
    objetos.forEach((obj, idx) => {
      const nome = nomeExibicao(obj);
      if (nome) mapa.set(lote[idx], nome);
    });
  }
  return mapa;
}

function paraDataISO(serial: unknown): string | null {
  const n = Number(serial);
  if (!n) return null;
  const data = p2sParaData(n);
  return data ? data.toISOString().slice(0, 10) : null;
}

function refOuNull(v: unknown): string | undefined {
  const s = v ? String(v) : '';
  return s && s !== 'null' ? s : undefined;
}

// Reproduz a classificação Futuro / Em Execução / Finalizado (STATUS_DISPONIVEIS
// em page.tsx) a partir das datas, já que o Status cru da API não carrega essa
// informação (ver nota no topo do arquivo).
function statusPorData(dataInicial: number, dataFinal: number, hojeSerial: number): string {
  const fim = dataFinal || dataInicial;
  if (fim && fim < hojeSerial) return 'Finalizado';
  if (dataInicial && dataInicial <= hojeSerial && (!fim || fim >= hojeSerial)) return 'Em Execução';
  return 'Futuro';
}

// Converte objetos TCustomEvento do P2S em linhas de eventos_feiras (sync diário,
// carga do histórico e busca sob demanda na importação de fichas — 2026-11-22).
export async function converterEventosP2s(ambiente: AmbienteP2s, objetos: ObjetoP2s[], hojeSerial = Math.floor((Date.now() - Date.UTC(1899, 11, 30)) / 86_400_000)) {
  const mapaNomes = await resolverNomes(ambiente, objetos.flatMap(o => [
    refOuNull(o.LocalEventoPadrao), refOuNull(o.TipoEvento), refOuNull(o.ColaboradorResponsavel),
    refOuNull(o.Promotor), refOuNull(o.Montadora),
  ]));

  // Local já cadastrado aqui (carga dos locais padrões do P2S, 2026-12-16): liga pelo oid.
  const localIds = new Map<string, { id: string; nome: string }>();
  const oidsLocal = [...new Set(objetos.map(o => refOuNull(o.LocalEventoPadrao)).filter(Boolean))] as string[];
  if (oidsLocal.length) {
    const { data } = await supabaseAdmin().from('comercial_locais_eventos').select('id, nome, p2s_oid').in('p2s_oid', oidsLocal);
    for (const l of (data || []) as any[]) localIds.set(l.p2s_oid, { id: l.id, nome: l.nome });
  }

  return objetos.map(o => {
    const localOid = refOuNull(o.LocalEventoPadrao);
    const tipoOid = refOuNull(o.TipoEvento);
    const colaboradorOid = refOuNull(o.ColaboradorResponsavel);
    const promotorOid = refOuNull(o.Promotor);
    const montadoraOid = refOuNull(o.Montadora);
    const dataInicialNum = Number(o.DataInicial) || 0;
    const dataFinalNum = Number(o.DataFinal) || 0;
    return {
      nome: String(o.Nome || '').trim(),
      p2s_oid: o.oid,
      data_inicial: paraDataISO(dataInicialNum),
      data_final: paraDataISO(dataFinalNum),
      tipo_evento: tipoOid ? (mapaNomes.get(tipoOid) || null) : null,
      local: (localOid ? (localIds.get(localOid)?.nome || mapaNomes.get(localOid)) : null) || (String(o.Local || '').trim() || null),
      local_id: (localOid && localIds.get(localOid)?.id) || null,
      status: statusPorData(dataInicialNum, dataFinalNum, hojeSerial),
      colaborador_responsavel: colaboradorOid ? (mapaNomes.get(colaboradorOid) || null) : null,
      promotor: promotorOid ? (mapaNomes.get(promotorOid) || null) : null,
      montadora: montadoraOid ? (mapaNomes.get(montadoraOid) || null) : null,
      observacoes: String(o.Observacoes || '').trim() || null,
      updated_at: new Date().toISOString(),
    };
  }).filter(r => r.nome);
}
