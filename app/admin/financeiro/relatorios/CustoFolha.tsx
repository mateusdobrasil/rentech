"use client";

// Aba "Custo da Folha" de /admin/financeiro/relatorios (pedido do usuário,
// 2026-11-29): custo do ano mês a mês, realizado + projeção, duas visões
// (Competência × Caixa), encargos configuráveis e simulador de reajuste e
// contratações. Os números vêm de relatorioCustoFolhaAction; encargos e
// simulação são aplicados aqui, na hora.
import { useState, useEffect, useMemo } from 'react';
import { relatorioCustoFolhaAction } from '../actions-custo-folha';
import { formatarMoeda, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const BRL = formatarMoeda;
const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const FGTS = 0.08;

interface Cat { salarios: number; beneficios: number; decimo: number; ferias: number; rescisoes: number; baseEncargos: number }
interface LinhaMesApi { mes: string; realizado: boolean; competencia: Cat; caixa: Cat }
interface Pessoa {
  nome: string; cargo: string | null; departamento: string | null; tipoContrato: string | null; ativo: boolean;
  salarioMensal: number; registrado: number; tem13: boolean; temFerias: boolean; mesesNoAno: number; anual: Cat;
}
interface Dados { ano: number; meses: LinhaMesApi[]; pessoas: Pessoa[]; simulacaoBase: { headcount: number; salarioMedio: number; beneficioMedio: number } }

const numero = (s: string) => {
  const t = (s || '').trim();
  return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0;
};

export default function CustoFolha({ accessToken, empresaId, nomeEmpresa }: { accessToken: string; empresaId: number | null; nomeEmpresa: string }) {
  const [ano, setAno] = useState(() => new Date().getFullYear());
  const [dados, setDados] = useState<Dados | null>(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [visao, setVisao] = useState<'competencia' | 'caixa'>('competencia');
  const [patronal, setPatronal] = useState('0');
  // Simulador
  const [reajuste, setReajuste] = useState('0');
  const [reajusteMes, setReajusteMes] = useState(1);
  const [novas, setNovas] = useState('0');
  const [salarioNovas, setSalarioNovas] = useState('');
  const [mesNovas, setMesNovas] = useState(1);
  const [beneficioNovas, setBeneficioNovas] = useState(true);
  const [busca, setBusca] = useState('');

  useEffect(() => {
    if (!accessToken) return;
    setLoading(true); setErro(null);
    relatorioCustoFolhaAction({ ano, empresaId }, accessToken).then(res => {
      if (res.ok) {
        setDados(res.info);
        setSalarioNovas(prev => prev || numeroParaMoedaBR(res.info.simulacaoBase.salarioMedio || ''));
      } else { setErro(res.erro || 'Não foi possível montar o relatório.'); setDados(null); }
      setLoading(false);
    });
  }, [ano, empresaId, accessToken]);

  const taxaEncargos = FGTS + numero(patronal) / 100;
  const simulando = numero(reajuste) !== 0 || numero(novas) > 0;

  // Linhas do mês com simulação (só nos meses projetados) e encargos.
  const linhas = useMemo(() => {
    if (!dados) return [];
    const fator = 1 + numero(reajuste) / 100;
    const n = Math.max(0, Math.round(numero(novas)));
    const sal = numero(salarioNovas);
    const benef = beneficioNovas ? dados.simulacaoBase.beneficioMedio : 0;
    return dados.meses.map((m, i) => {
      const mm = i + 1;
      const c = { ...m[visao] };
      if (!m.realizado) {
        if (fator !== 1 && mm >= reajusteMes) {
          c.salarios *= fator; c.decimo *= fator; c.ferias *= fator; c.baseEncargos *= fator;
        }
        if (n > 0 && sal > 0 && mm >= mesNovas) {
          c.salarios += n * sal; c.beneficios += n * benef;
          if (visao === 'competencia') {
            c.decimo += n * sal / 12; c.ferias += n * sal / 12 * 4 / 3;
            c.baseEncargos += n * (sal + sal / 12 + sal / 12 * 4 / 3);
          } else {
            c.baseEncargos += n * sal;
          }
        }
        // Caixa: o 13º das novas contratações sai em nov/dez, proporcional aos avos.
        if (visao === 'caixa' && n > 0 && sal > 0 && (mm === 11 || mm === 12) && mesNovas <= 12) {
          const avos = 12 - mesNovas + 1;
          const metade = n * sal * avos / 12 / 2;
          c.decimo += metade; c.baseEncargos += metade;
        }
      }
      const encargos = c.baseEncargos * taxaEncargos;
      const total = c.salarios + c.beneficios + c.decimo + c.ferias + encargos + c.rescisoes;
      return { mes: m.mes, realizado: m.realizado, ...c, encargos, total };
    });
  }, [dados, visao, reajuste, reajusteMes, novas, salarioNovas, mesNovas, beneficioNovas, taxaEncargos]);

  const soma = (campo: keyof (typeof linhas)[number]) => linhas.reduce((s, l) => s + (Number(l[campo]) || 0), 0);
  const totalAno = soma('total');
  const realizado = linhas.filter(l => l.realizado).reduce((s, l) => s + l.total, 0);
  const headcount = (dados?.simulacaoBase.headcount || 0) + Math.max(0, Math.round(numero(novas)));

  // Custo anual por pessoa (cadastro de hoje, competência, sem simulação).
  const pessoas = useMemo(() => (dados?.pessoas || [])
    .map(p => {
      const encargos = p.anual.baseEncargos * taxaEncargos;
      return { ...p, encargos, total: p.anual.salarios + p.anual.beneficios + p.anual.decimo + p.anual.ferias + encargos };
    })
    .sort((a, b) => b.total - a.total), [dados, taxaEncargos]);
  const pessoasFiltradas = pessoas.filter(p => !busca || p.nome.toLowerCase().includes(busca.toLowerCase()));
  const porDepartamento = useMemo(() => {
    const g: Record<string, { qtd: number; total: number }> = {};
    pessoas.forEach(p => { const k = p.departamento || 'Sem departamento'; (g[k] ||= { qtd: 0, total: 0 }); g[k].qtd++; g[k].total += p.total; });
    return Object.entries(g).sort((a, b) => b[1].total - a[1].total);
  }, [pessoas]);

  const baixarCsv = (nome: string, cab: string[], corpo: (string | number)[][]) => {
    const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const num = (v: string | number) => typeof v === 'number' ? v.toFixed(2).replace('.', ',') : v;
    const csv = '﻿' + [cab.map(esc).join(';'), ...corpo.map(l => l.map(v => esc(num(v))).join(';'))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); URL.revokeObjectURL(url);
  };
  const exportarMeses = () => baixarCsv(`custo-folha-${ano}-${visao}.csv`,
    ['Mês', 'Situação', 'Salários', 'Benefícios', '13º', 'Férias', 'Encargos', 'Rescisões', 'Total'],
    [...linhas.map(l => [l.mes, l.realizado ? 'Realizado' : 'Projetado', l.salarios, l.beneficios, l.decimo, l.ferias, l.encargos, l.rescisoes, l.total]),
      ['TOTAL', '', soma('salarios'), soma('beneficios'), soma('decimo'), soma('ferias'), soma('encargos'), soma('rescisoes'), totalAno]]);
  const exportarPessoas = () => baixarCsv(`custo-folha-${ano}-por-colaborador.csv`,
    ['Colaborador', 'Cargo', 'Departamento', 'Contrato', 'Salário/mês', 'Meses no ano', 'Salários', 'Benefícios', '13º', 'Férias', 'Encargos', 'Total ano'],
    pessoas.map(p => [p.nome, p.cargo || '', p.departamento || '', p.tipoContrato || '', p.salarioMensal, p.mesesNoAno, p.anual.salarios, p.anual.beneficios, p.anual.decimo, p.anual.ferias, p.encargos, p.total]));

  const campo = 'p-2 border border-gray-300 rounded-lg text-sm font-semibold bg-surface-alt';
  const rotulo = 'text-[12px] font-medium text-gray-500';

  return (
    <div className="space-y-6">
      {/* Controles */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-line flex flex-wrap items-end gap-4">
        <div><label className={`${rotulo} block mb-1`}>Ano</label>
          <input type="number" value={ano} onChange={e => setAno(Number(e.target.value) || ano)} className={`${campo} w-24`} /></div>
        <div><label className={`${rotulo} block mb-1`}>Visão</label>
          <div className="flex bg-gray-100 p-1 rounded-lg">
            {([['competencia', 'Competência'], ['caixa', 'Caixa']] as const).map(([v, r]) => (
              <button key={v} onClick={() => setVisao(v)} className={`px-3 py-1.5 text-[11px] font-bold rounded-lg ${visao === v ? 'bg-navy text-white' : 'text-gray-500'}`}>{r}</button>
            ))}
          </div></div>
        <div><label className={`${rotulo} block mb-1`}>Encargos</label>
          <div className="flex items-center gap-2 text-xs font-semibold text-gray-600">
            FGTS 8% + INSS patronal
            <input type="text" inputMode="decimal" value={patronal} onChange={e => setPatronal(e.target.value)} className={`${campo} w-16 text-right`} />%
          </div></div>
        <p className="text-[11px] font-semibold text-gray-400 ml-auto max-w-md">
          {visao === 'competencia'
            ? 'Competência: custo do mês, com 13º e férias provisionados em 1/12 (custo real de manter a equipe).'
            : 'Caixa: quando o dinheiro sai — 13º em nov/dez, férias no mês do gozo agendado, lotes pela data de pagamento.'}
          {' '}Simples Nacional hoje: patronal 0%. Lucro Presumido: ~28% (20% INSS + RAT + terceiros).
        </p>
      </div>

      {/* Simulador */}
      <div className={`p-4 rounded-xl shadow-sm border flex flex-wrap items-end gap-4 ${simulando ? 'bg-amber-50 border-amber-300' : 'bg-white border-line'}`}>
        <span className="text-xs font-semibold text-navy w-full sm:w-auto"><Icone emoji="🧪" /> Simulador {simulando && <span className="text-amber-700">(ativo — só nos meses projetados)</span>}</span>
        <div><label className={`${rotulo} block mb-1`}>Reajuste %</label>
          <input type="text" inputMode="decimal" value={reajuste} onChange={e => setReajuste(e.target.value)} className={`${campo} w-20 text-right`} /></div>
        <div><label className={`${rotulo} block mb-1`}>A partir de</label>
          <select value={reajusteMes} onChange={e => setReajusteMes(Number(e.target.value))} className={campo}>
            {MESES_CURTOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select></div>
        <div className="w-px h-10 bg-gray-200 hidden sm:block" />
        <div><label className={`${rotulo} block mb-1`}>Contratações</label>
          <input type="number" min={0} value={novas} onChange={e => setNovas(e.target.value)} className={`${campo} w-20 text-right`} /></div>
        <div><label className={`${rotulo} block mb-1`}>Salário de cada</label>
          <input type="text" inputMode="numeric" placeholder="0,00" value={salarioNovas} onChange={e => setSalarioNovas(mascaraMoedaBR(e.target.value))} className={`${campo} w-28 text-right tabular-nums`} /></div>
        <div><label className={`${rotulo} block mb-1`}>A partir de</label>
          <select value={mesNovas} onChange={e => setMesNovas(Number(e.target.value))} className={campo}>
            {MESES_CURTOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select></div>
        <label className="flex items-center gap-2 text-[11px] font-semibold text-gray-600 pb-2">
          <input type="checkbox" checked={beneficioNovas} onChange={e => setBeneficioNovas(e.target.checked)} />
          Com benefícios (média {BRL(dados?.simulacaoBase.beneficioMedio || 0)}/mês)
        </label>
        {simulando && <button onClick={() => { setReajuste('0'); setNovas('0'); }} className="text-[11px] font-bold text-amber-700 underline pb-2">Limpar simulação</button>}
      </div>

      {loading ? (
        <div className="bg-white p-16 rounded-xl text-center text-gray-400 font-semibold">Calculando o custo da folha...</div>
      ) : erro ? (
        <div className="bg-red-50 border border-red-200 p-6 rounded-xl text-sm font-semibold text-red-700">{erro}</div>
      ) : dados && (<>
        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            ['Custo total do ano', BRL(totalAno), nomeEmpresa],
            ['Realizado', BRL(realizado), 'meses que já passaram'],
            ['Projetado', BRL(totalAno - realizado), 'mês atual em diante'],
            ['Média mensal', BRL(totalAno / 12), `${ano}`],
            ['Por colaborador/ano', BRL(headcount ? totalAno / headcount : 0), `${headcount} ativo(s)${numero(novas) > 0 ? ' com as contratações' : ''}`],
          ].map(([l, v, s]) => (
            <div key={l} className="bg-white rounded-xl shadow-sm border border-line p-4">
              <p className="text-[12px] font-medium text-gray-400 mb-1">{l}</p>
              <p className="text-xl font-bold text-navy tabular-nums">{v}</p>
              <p className="text-[11px] font-semibold text-gray-400 mt-0.5">{s}</p>
            </div>
          ))}
        </div>

        {/* Mês a mês */}
        <div className="bg-white rounded-xl shadow-sm border border-line overflow-hidden">
          <div className="flex items-center justify-between p-4 border-b border-line">
            <h3 className="text-sm font-semibold text-navy">Mês a mês — {visao === 'competencia' ? 'Competência' : 'Caixa'}</h3>
            <button onClick={exportarMeses} className="text-[11px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-600 px-3 py-2 rounded-lg"><Icone emoji="⬇" /> CSV</button>
          </div>
          <div className="overflow-x-auto">
            <table className={tab.tabela}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={`${tab.th} text-left`}>Mês</th>
                  {['Salários', 'Benefícios', '13º', 'Férias', 'Encargos', 'Rescisões', 'Total'].map(h => <th key={h} className="p-3 text-right">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {linhas.map((l, i) => (
                  <tr key={l.mes} className={l.realizado ? '' : 'bg-sky-50/40'}>
                    <td className="px-3 py-2.5 font-bold text-navy whitespace-nowrap">
                      {MESES_CURTOS[i]}
                      <span className={`ml-2 text-[11px] font-semibold px-1.5 py-0.5 rounded ${l.realizado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-sky-50 text-sky-700 ring-sky-200'}`}>{l.realizado ? 'Realizado' : 'Projetado'}</span>
                    </td>
                    {[l.salarios, l.beneficios, l.decimo, l.ferias, l.encargos, l.rescisoes].map((v, j) => <td key={j} className="p-3 text-right tabular-nums text-gray-700">{v ? BRL(v) : '—'}</td>)}
                    <td className="px-3 py-2.5 text-right tabular-nums font-bold text-navy">{BRL(l.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-surface-alt border-t-2 border-line font-bold">
                <tr>
                  <td className="px-3 py-2.5 text-navy text-xs">Total {ano}</td>
                  {(['salarios', 'beneficios', 'decimo', 'ferias', 'encargos', 'rescisoes'] as const).map(k => <td key={k} className="p-3 text-right tabular-nums">{BRL(soma(k))}</td>)}
                  <td className="px-3 py-2.5 text-right tabular-nums text-navy">{BRL(totalAno)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] font-semibold text-gray-400 p-4 border-t border-line">
            Realizado = o que saiu nos lotes de pagamento (sem os com erro e os desativados) e nos pedidos Flash. Projetado = cadastro de hoje: salário do contrato (nossa folha) ou registrado (só holerite), benefícios do mês (com férias e desligamento), 13º e férias dos contratos que têm direito.
            Encargos = (FGTS 8% + patronal) sobre o salário registrado, 13º e férias de quem recebe holerite da contabilidade — estimativa, não são as guias pagas.
            Hora extra, diárias e bônus variáveis não entram na projeção. Rescisões só aparecem no realizado.
          </p>
        </div>

        {/* Por departamento */}
        <div className="bg-white rounded-xl shadow-sm border border-line p-4">
          <h3 className="text-sm font-semibold text-navy mb-3">Por departamento — custo anual (cadastro de hoje)</h3>
          <div className="flex flex-wrap gap-2">
            {porDepartamento.map(([dep, g]) => (
              <div key={dep} className="bg-surface-alt border border-line rounded-lg px-3 py-2">
                <p className="text-[12px] font-medium text-gray-500">{dep} · {g.qtd}</p>
                <p className="text-sm font-bold text-navy tabular-nums">{BRL(g.total)}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Por colaborador */}
        <div className="bg-white rounded-xl shadow-sm border border-line overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-line">
            <h3 className="text-sm font-semibold text-navy">Por colaborador — custo anual (cadastro de hoje, competência)</h3>
            <div className="flex gap-2">
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar..." className={`${campo} w-48`} />
              <button onClick={exportarPessoas} className="text-[11px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-600 px-3 py-2 rounded-lg"><Icone emoji="⬇" /> CSV</button>
            </div>
          </div>
          <div className="overflow-x-auto max-h-[600px]">
            <table className={tab.tabela}>
              <thead className="sticky top-0 z-10">
                <tr className={tab.cabecalho}>
                  <th className={`${tab.th} text-left`}>Colaborador</th>
                  <th className={`${tab.th} text-right`}>Salário/mês</th>
                  {['Salários', 'Benefícios', '13º', 'Férias', 'Encargos', 'Total ano'].map(h => <th key={h} className="p-3 text-right">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pessoasFiltradas.map(p => (
                  <tr key={p.nome} className="hover:bg-surface-alt">
                    <td className="px-3 py-2.5">
                      <span className="font-semibold text-navy block text-xs">{p.nome}{!p.ativo && <span className="ml-1 text-[11px] font-semibold bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded ">desligado</span>}</span>
                      <span className="text-[12px] text-gray-400 font-medium">{p.cargo || '—'} · {p.tipoContrato || '—'} · {p.mesesNoAno} mês(es)</span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{BRL(p.salarioMensal)}</td>
                    {[p.anual.salarios, p.anual.beneficios, p.anual.decimo, p.anual.ferias, p.encargos].map((v, j) => <td key={j} className="p-3 text-right tabular-nums text-gray-700">{v ? BRL(v) : '—'}</td>)}
                    <td className="px-3 py-2.5 text-right tabular-nums font-bold text-navy">{BRL(p.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>)}
    </div>
  );
}
