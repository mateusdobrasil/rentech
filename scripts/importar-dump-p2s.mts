// scripts/importar-dump-p2s.mts — `npm run importar-dump-p2s -- <arquivo.sql> [--seco] [--substituir]`
// (2026-12-02) Carrega o dump MySQL do banco do PrimeStart (enviado pela P2S)
// num ESPELHO no Postgres do Supabase: schema "p2s", uma tabela para cada
// tabela do dump que tem dados, mesmas colunas (nomes em minúsculas), mesmos
// valores. É a cópia fiel do histórico antes de cancelar o P2S.
//
// Decisões do usuário (2026-12-02):
// - Espelho das tabelas (não JSON), num schema separado, fora das tabelas do sistema.
// - Senhas e tokens ficam DE FORA (coluna vazia; o texto do _objectdescriptor
//   também perde essas tags). Continuam só no arquivo original do dump.
// - Anexos e binários (longblob: arquivorepositorio.ConteudoArquivo, fotos,
//   logos, planilhas) ficam só no computador: a linha entra, o conteúdo não.
//   _project (o "programa" da P2S, só binário) não entra.
//
// Como o dump é organizado: cada classe tem sua tabela (oid, classname,
// persistentstate, lastupdatedate/time + campos); referências entre objetos
// ficam em tabelas de 2 colunas (ex.: tfichalocacao_tparceiro = oid da ficha →
// oid do parceiro); _objectindex = todos os oids e suas classes. Datas são o
// double do P2S (dias desde 30/12/1899), mantidas como vieram.
//
// --seco       lê o dump inteiro e mostra o que faria, sem conectar no banco.
// --substituir apaga o schema p2s antes (para carregar um dump mais novo, ex.: o final).
// Precisa de SUPABASE_DB_URL no .env.local (connection string do Postgres).
// No fim confere a contagem de cada tabela contra o dump e grava em p2s._importacao.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arquivo = args.find(a => !a.startsWith('--'));
const SECO = args.includes('--seco');
const SUBSTITUIR = args.includes('--substituir');
if (!arquivo || !fs.existsSync(arquivo)) { console.error('Uso: npm run importar-dump-p2s -- <arquivo.sql> [--seco] [--substituir]'); process.exit(1); }

const arquivoEnv = path.join(process.cwd(), '.env.local');
if (fs.existsSync(arquivoEnv)) {
  for (const linha of fs.readFileSync(arquivoEnv, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// ---------------------------------------------------------------- regras
const TABELAS_FORA = new Set(['_project']);
const ehSegredo = (col: string, tipo: string) => /senha|password|token/i.test(col) && /^(varchar|text)/i.test(tipo);
const ehBinario = (tipo: string) => /blob/i.test(tipo);
// tags com senha/token dentro do XML do _objectdescriptor
const TAG_SEGREDO = /<(\w*(?:Senha|Password|Token)\w*)>[\s\S]*?<\/\1>/gi;

function tipoPg(tipo: string): string {
  const t = tipo.toLowerCase();
  if (t.startsWith('int') || t.startsWith('bigint') || t.startsWith('smallint') || t.startsWith('tinyint') || t.startsWith('mediumint')) return t.startsWith('bigint') && t.includes('unsigned') ? 'numeric(20)' : 'bigint';
  if (t.startsWith('double') || t.startsWith('float') || t.startsWith('real')) return 'double precision';
  if (t.startsWith('decimal') || t.startsWith('numeric')) return t.replace(/ unsigned/, '').replace('decimal', 'numeric');
  if (ehBinario(t)) return 'bytea';
  return 'text';
}

// ---------------------------------------------------------------- leitor do dump
type Coluna = { nome: string; tipo: string };
type Evento = { tipo: 'create'; tabela: string; colunas: Coluna[] } | { tipo: 'linha'; tabela: string; valores: unknown[] };
const BS = String.fromCharCode(92);
const ESC: Record<string, string> = { n: '\n', r: '\r', t: '\t', '0': '\0', Z: '\x1a' };

function* tuplas(s: string, i: number): Generator<unknown[]> {
  const n = s.length;
  while (i < n) {
    while (i < n && s[i] !== '(') i++;
    if (i >= n) return;
    i++;
    const vals: unknown[] = [];
    for (;;) {
      if (s[i] === "'") {
        i++; let out = ''; let ini = i;
        for (;;) {
          const ch = s[i];
          if (ch === BS) { out += s.slice(ini, i); const e = s[i + 1]; out += ESC[e] ?? e; i += 2; ini = i; }
          else if (ch === "'") { if (s[i + 1] === "'") { out += s.slice(ini, i) + "'"; i += 2; ini = i; } else { out += s.slice(ini, i); i++; break; } }
          else if (i >= n) throw new Error('texto sem fim no INSERT');
          else i++;
        }
        vals.push(out);
      } else {
        let j = i; while (s[j] !== ',' && s[j] !== ')') j++;
        const t = s.slice(i, j); vals.push(t === 'NULL' ? null : t.startsWith('0x') ? t : Number(t)); i = j;
      }
      if (s[i] === ',') { i++; continue; }
      if (s[i] === ')') { i++; break; }
      throw new Error(`tupla malformada (posição ${i})`);
    }
    yield vals;
  }
}

async function* lerDump(caminho: string): AsyncGenerator<Evento> {
  const st = fs.createReadStream(caminho, { encoding: 'utf8', highWaterMark: 1 << 22 });
  let buf = '';
  let create: { tabela: string; colunas: Coluna[] } | null = null;
  for await (const pedaco of st) {
    buf += pedaco;
    let ini = 0, nl: number;
    while ((nl = buf.indexOf('\n', ini)) >= 0) {
      let linha = buf.slice(ini, nl); ini = nl + 1;
      if (linha.endsWith('\r')) linha = linha.slice(0, -1);
      if (create) {
        if (linha.startsWith(')')) { yield { tipo: 'create', ...create }; create = null; }
        else { const m = linha.match(/^\s*`([^`]+)`\s+([a-z]+(?:\([^)]*\))?(?: unsigned)?)/i); if (m) create.colunas.push({ nome: m[1], tipo: m[2] }); }
        continue;
      }
      const c = linha.match(/^CREATE TABLE `([^`]+)`/);
      if (c) { create = { tabela: c[1], colunas: [] }; continue; }
      if (linha.startsWith('INSERT INTO `')) {
        const fim = linha.indexOf('`', 13);
        const tabela = linha.slice(13, fim);
        for (const valores of tuplas(linha, linha.indexOf(' VALUES ', fim) + 8)) yield { tipo: 'linha', tabela, valores };
      }
    }
    buf = buf.slice(ini);
  }
}

// ---------------------------------------------------------------- banco
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;
type Tab = { colunas: Coluna[]; linhasDump: number; omitidas: string[]; criada: boolean; buffer: unknown[][] };
const tabelas = new Map<string, Tab>();

let db: any = null;
if (!SECO) {
  if (!process.env.SUPABASE_DB_URL) { console.error('Falta SUPABASE_DB_URL no .env.local (Supabase → Project Settings → Database → connection string).'); process.exit(1); }
  const pg = (await import('pg')).default;
  db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
  await db.connect();
  const { rows } = await db.query(`select 1 from information_schema.schemata where schema_name = 'p2s'`);
  if (rows.length && !SUBSTITUIR) { console.error('O schema p2s já existe. Use --substituir para apagar e carregar de novo.'); process.exit(1); }
  if (SUBSTITUIR) await db.query('drop schema if exists p2s cascade');
  await db.query(`
    create schema p2s;
    revoke all on schema p2s from public, anon, authenticated;
    grant usage on schema p2s to service_role;
    create table p2s._importacao (
      tabela text primary key, linhas_dump bigint not null, linhas_importadas bigint, colunas_omitidas text[],
      dump_arquivo text not null, importado_em timestamptz not null default now()
    );`);
}

async function criar(nome: string, t: Tab) {
  t.criada = true;
  if (SECO) return;
  const cols = t.colunas.map(c => `${q(c.nome.toLowerCase())} ${tipoPg(c.tipo)}`).join(', ');
  // tabelas de classe começam por oid (único); as de ligação (ex.: FichaLocacao/Parceiro) não têm chave
  const pk = t.colunas[0]?.nome === 'oid' ? `, primary key ("oid")` : '';
  await db.query(`create table p2s.${q(nome)} (${cols}${pk})`);
}

const LIMITE_PARAMS = 60_000;
async function descarregar(nome: string, t: Tab) {
  if (!t.buffer.length) return;
  const linhas = t.buffer; t.buffer = [];
  if (SECO) return;
  const nc = t.colunas.length;
  const porLote = Math.max(1, Math.min(1000, Math.floor(LIMITE_PARAMS / nc)));
  const colsSql = t.colunas.map(c => q(c.nome.toLowerCase())).join(', ');
  for (let i = 0; i < linhas.length; i += porLote) {
    const lote = linhas.slice(i, i + porLote);
    const params: unknown[] = [];
    const vals = lote.map(l => `(${l.map(v => { params.push(v); return `$${params.length}`; }).join(',')})`).join(',');
    await db.query(`insert into p2s.${q(nome)} (${colsSql}) values ${vals}`, params);
  }
}

// ---------------------------------------------------------------- carga
const t0 = Date.now();
let total = 0, ultimoLog = 0, atual = '';
const amostras: string[] = [];
const oidsVistos = new Map<string, Set<unknown>>(); // só no --seco: oid repetido derrubaria a chave primária
const repetidos: string[] = [];
for await (const ev of lerDump(arquivo)) {
  if (ev.tipo === 'create') {
    const omitidas = ev.colunas.filter(c => ehSegredo(c.nome, c.tipo) || ehBinario(c.tipo)).map(c => c.nome);
    tabelas.set(ev.tabela, { colunas: ev.colunas, linhasDump: 0, omitidas, criada: false, buffer: [] });
    continue;
  }
  const t = tabelas.get(ev.tabela);
  if (!t) throw new Error(`INSERT antes do CREATE: ${ev.tabela}`);
  t.linhasDump++;
  if (TABELAS_FORA.has(ev.tabela)) continue;
  if (ev.tabela !== atual) { if (atual) await descarregar(atual, tabelas.get(atual)!); atual = ev.tabela; }
  if (!t.criada) await criar(ev.tabela, t);
  const linha = ev.valores.map((v, i) => {
    const c = t.colunas[i];
    if (v === null || v === undefined) return null;
    if (ehSegredo(c.nome, c.tipo) || ehBinario(c.tipo)) return null;
    if (typeof v === 'string') {
      let s = v.includes('\0') ? v.replace(/\0/g, '') : v;
      if (ev.tabela === '_objectdescriptor') s = s.replace(TAG_SEGREDO, '');
      return s;
    }
    return v;
  });
  if (linha.length !== t.colunas.length) throw new Error(`${ev.tabela}: linha com ${linha.length} valores, tabela tem ${t.colunas.length} colunas`);
  if (SECO && t.colunas[0]?.nome === 'oid') {
    const vistos = oidsVistos.get(ev.tabela) ?? new Set<unknown>(); oidsVistos.set(ev.tabela, vistos);
    if (vistos.has(linha[0])) repetidos.push(`${ev.tabela}:${linha[0]}`); else vistos.add(linha[0]);
  }
  t.buffer.push(linha);
  if (t.buffer.length >= 20_000) await descarregar(ev.tabela, t);
  if (ev.tabela === 'fichareservalocacao' && amostras.length < 1) amostras.push(JSON.stringify(Object.fromEntries(t.colunas.slice(0, 12).map((c, i) => [c.nome, linha[i]]))));
  total++;
  if (Date.now() - ultimoLog > 15_000) { ultimoLog = Date.now(); console.log(`${((Date.now() - t0) / 60_000).toFixed(1)} min · ${total.toLocaleString('pt-BR')} linhas · ${ev.tabela}`); }
}
if (atual) await descarregar(atual, tabelas.get(atual)!);

// ---------------------------------------------------------------- conferência
const comDados = [...tabelas].filter(([, t]) => t.linhasDump > 0);
const vazias = [...tabelas].filter(([, t]) => t.linhasDump === 0).length;
const omitidasTodas = comDados.flatMap(([n, t]) => t.omitidas.map(c => `${n}.${c}`));
console.log(`\nDump lido em ${((Date.now() - t0) / 60_000).toFixed(1)} min: ${tabelas.size} tabelas (${comDados.length} com dados, ${vazias} vazias), ${total.toLocaleString('pt-BR')} linhas carregadas.`);
console.log(`Fora: ${[...TABELAS_FORA].join(', ')} · colunas vazias de propósito (${omitidasTodas.length}): ${omitidasTodas.join(', ')}`);
if (amostras.length) console.log('Amostra fichareservalocacao:', amostras[0]);
if (SECO) console.log(repetidos.length ? `⚠ oid repetido (${repetidos.length}): ${repetidos.slice(0, 20).join(', ')}` : '✔ Nenhum oid repetido nas tabelas de classe.');

if (!SECO) {
  let divergentes = 0;
  for (const [nome, t] of comDados) {
    let importadas: number | null = null;
    if (!TABELAS_FORA.has(nome)) {
      importadas = Number((await db.query(`select count(*)::bigint as n from p2s.${q(nome)}`)).rows[0].n);
      if (importadas !== t.linhasDump) { divergentes++; console.log(`⚠ ${nome}: dump ${t.linhasDump} × importadas ${importadas}`); }
    }
    await db.query(`insert into p2s._importacao (tabela, linhas_dump, linhas_importadas, colunas_omitidas, dump_arquivo) values ($1,$2,$3,$4,$5)`,
      [nome, t.linhasDump, importadas, t.omitidas, path.basename(arquivo)]);
  }
  // Espelho só para leitura do servidor; RLS ligado (sem políticas) como nas demais tabelas.
  await db.query(`
    do $$ declare r record; begin
      for r in select tablename from pg_tables where schemaname = 'p2s' loop
        execute format('alter table p2s.%I enable row level security', r.tablename);
        execute format('revoke all on p2s.%I from public, anon, authenticated', r.tablename);
        execute format('grant select on p2s.%I to service_role', r.tablename);
      end loop;
    end $$;`);
  await db.end();
  console.log(divergentes ? `\n${divergentes} tabela(s) com contagem diferente — ver acima.` : `\n✔ Conferido: todas as ${comDados.length - TABELAS_FORA.size} tabelas com a mesma contagem do dump. Resumo em p2s._importacao.`);
}
