// scripts/importar-titulos-faltantes-p2s.mts — `npm run importar-titulos-faltantes-p2s` (2026-12-02)
// Traz para o financeiro do sistema o que o P2S tinha e a sincronização nunca
// trouxe (achado ao conferir o dump × tabelas do sistema):
//   - tarifas/juros bancários (TCustomPagamentoTarifaBancaria) e pagamentos a
//     colaborador (TCustomPagamentoColaborador), de todos os anos, em
//     financeiro_contas_pagar (marcados em p2s_classe);
//   - 8 títulos com vencimento corrompido no P2S (4 a pagar, 4 a receber), que
//     a carga mês a mês pulava — entram com a data de competência e um aviso.
// Os 10 "títulos" que também faltavam eram registros vazios nunca gravados no
// P2S (persistentstate N, sem valor nem data) — ficam de fora.
//
// Lê do P2S de produção (só leitura) e grava por upsert no p2s_oid: rodar de
// novo só atualiza. Daqui pra frente o sync diário mantém as tarifas.
//
//   npm run importar-titulos-faltantes-p2s            → importa
//   npm run importar-titulos-faltantes-p2s -- --seco  → só mostra o que viria
import fs from 'node:fs';
import path from 'node:path';

const arquivoEnv = path.join(process.cwd(), '.env.local');
if (fs.existsSync(arquivoEnv)) {
  for (const linha of fs.readFileSync(arquivoEnv, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const { consultarObjetos, buscarObjeto, criterio } = await import('../app/lib/p2s');
const { gravarContasPagarP2s } = await import('../app/admin/financeiro/contas-pagar/contasPagarCore');
const { gravarContasReceberP2s } = await import('../app/admin/financeiro/contas-receber/contasReceberCore');

const seco = process.argv.includes('--seco');
const VENCIMENTO_CORROMPIDO = {
  pagar: ['P,616280', 'P,1403931', 'P,1406890', 'P,1407603'],
  receber: ['P,732066', 'P,1821790', 'P,2292275', 'P,2743221'],
};
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

for (const classe of ['TCustomPagamentoTarifaBancaria', 'TCustomPagamentoColaborador']) {
  // Todas as datas válidas (as corrompidas são negativas; nenhuma nestas classes em 2026-12-02).
  const r = await consultarObjetos('PRODUCAO', classe, [criterio('DataVencimento', 'ge', 'dbl', 1)], { order: 'DataVencimento', proxy: true });
  const total = r.objectlist.reduce((s, o) => s + (Number(o.Valor) || 0), 0);
  const gravados = seco ? 0 : await gravarContasPagarP2s('PRODUCAO', r.objectlist);
  console.log(`${classe}: ${r.objectlist.length} do P2S (${brl(total)})${seco ? '' : ` → ${gravados} gravados`}`);
}

for (const [tipo, oids] of Object.entries(VENCIMENTO_CORROMPIDO)) {
  const objetos = (await Promise.all(oids.map(oid => buscarObjeto('PRODUCAO', oid)))).filter((o): o is NonNullable<typeof o> => !!o?.oid);
  const gravados = seco ? 0 : tipo === 'pagar' ? await gravarContasPagarP2s('PRODUCAO', objetos) : await gravarContasReceberP2s('PRODUCAO', objetos);
  console.log(`Vencimento corrompido (a ${tipo}): ${objetos.length} do P2S${seco ? '' : ` → ${gravados} gravados`}`);
}
