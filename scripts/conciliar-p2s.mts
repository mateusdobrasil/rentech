// scripts/conciliar-p2s.mts — `npm run conciliar-p2s` (2026-12-02)
// Concilia o banco do P2S que está aqui: o dump de 21/11/2026 01:04 (schema
// `p2s`, scripts/importar-dump-p2s.mts) × a cópia via API que segue até a
// virada (p2s_arquivo, app/lib/arquivoP2s.ts). Não haverá outro dump: o que o
// P2S criou/alterou/excluiu depois de 21/11 só aparece pela API.
//
// Por classe: quantos objetos no dump, na API, criados e alterados depois do
// dump, os que não estão na API (excluídos no P2S depois do dump — ou partes
// que a API traz embutidas no objeto-pai, como endereço e itens de NF-e) e os
// não relidos na última passada (sumiram do P2S depois de lidos).
//
// Só lê. Usa SUPABASE_DB_URL do .env.local (conexão direta).
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const arquivoEnv = path.join(process.cwd(), '.env.local');
if (fs.existsSync(arquivoEnv)) {
  for (const linha of fs.readFileSync(arquivoEnv, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
if (!process.env.SUPABASE_DB_URL) { console.error('Falta SUPABASE_DB_URL no .env.local'); process.exit(1); }

// Hora local do P2S gravada como UTC (igual a p2sParaData) — ver DUMP_P2S_EM em app/lib/arquivoP2s.ts.
const DUMP_EM = '2026-11-21 01:04:00+00';

const db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
await db.query("set statement_timeout = '20min'");

// Tabelas de classe do dump (têm oid e classname; as de ligação de 2 colunas não).
const { rows: tabelas } = await db.query<{ t: string }>(`
  select c.table_name t from information_schema.columns c
   where c.table_schema = 'p2s' and left(c.table_name, 1) <> '_' and c.column_name in ('oid', 'classname')
   group by 1 having count(*) = 2 order by 1`);
await db.query(`create temp table d as ${tabelas.map(({ t }) => `select oid::bigint oid, classname::text classe from p2s."${t}"`).join(' union all ')}`);
await db.query(`create temp table a as select split_part(oid, ',', 2)::bigint oid, classe, passada, p2s_alterado_em from public.p2s_arquivo`);
await db.query('create index on d (oid); create index on a (oid); analyze d; analyze a');

const { rows } = await db.query(`
  with ult as (select coalesce(max(passada), 1) p from public.p2s_arquivo_classes),
  api as (select distinct classe from a)
  select coalesce(a.classe, d.classe) classe,
         count(d.oid)::int dump,
         count(a.oid)::int api,
         count(*) filter (where d.oid is null)::int novos,
         count(*) filter (where d.oid is not null and a.p2s_alterado_em >= $1::timestamptz)::int alterados,
         count(*) filter (where a.oid is null)::int fora_da_api,
         count(*) filter (where a.oid is not null and a.passada < (select p from ult))::int nao_relidos
    from d full join a on a.oid = d.oid
   where coalesce(a.classe, d.classe) in (select classe from api)
   group by 1
   order by count(d.oid) + count(a.oid) desc`, [DUMP_EM]);

const { rows: [p] } = await db.query(`select max(passada)::int passada, count(*)::int classes, count(*) filter (where concluido)::int concluidas,
  max(concluido_em) fim from public.p2s_arquivo_classes`);
const { rows: [so] } = await db.query(`select count(distinct classe)::int classes, count(*)::int objetos from d where classe not in (select distinct classe from a)`);
await db.end();

const n = (v: number) => v.toLocaleString('pt-BR');
const cab = ['classe', 'dump', 'api', 'novos', 'alterados', 'fora_da_api', 'nao_relidos'] as const;
const larg = [48, 10, 10, 8, 10, 12, 12];
const linha = (vals: string[]) => vals.map((v, i) => (i ? v.padStart(larg[i]) : v.padEnd(larg[i]))).join(' ');
console.log(`\nConciliação P2S — dump de 21/11/2026 01:04 × cópia via API (passada ${p.passada}: ${p.concluidas}/${p.classes} classes concluídas${p.fim ? `, última em ${new Date(p.fim).toLocaleString('pt-BR')}` : ''})\n`);
console.log(linha([...cab]));
const tot = { dump: 0, api: 0, novos: 0, alterados: 0, fora_da_api: 0, nao_relidos: 0 };
for (const r of rows) {
  for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += r[k];
  console.log(linha([r.classe, n(r.dump), n(r.api), n(r.novos), n(r.alterados), n(r.fora_da_api), n(r.nao_relidos)]));
}
console.log(linha(['TOTAL', n(tot.dump), n(tot.api), n(tot.novos), n(tot.alterados), n(tot.fora_da_api), n(tot.nao_relidos)]));
console.log(`\nSó no dump (a API não relê — logs, configurações, usuários, partes embutidas): ${n(so.classes)} classes, ${n(so.objetos)} objetos, congelados em 21/11.`);
console.log('novos/alterados = mudanças depois do dump que só existem pela API · fora_da_api = excluído no P2S depois do dump OU parte embutida no objeto-pai.');
