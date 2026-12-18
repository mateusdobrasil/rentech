"use client";

// Aba "🗓️ Recesso / Ausência" de /admin/rh/beneficios (pedido do usuário, 2026-12-01).
// Cadastra um recesso (ex.: fim de ano) com datas padrão e os colaboradores
// que entram nele, cada um com as próprias datas — uns saem numa data, outros
// em outra. O gerador de benefícios (Gerar Grid / Gerar Benefício) desconta os
// dias úteis dentro das datas de cada colaborador; dia que já é férias conta
// como férias, nunca nos dois.
// Dados: actions-recessos.ts. SQL: .sql/Pendentes/folha_recessos.sql.
import { useEffect, useState } from 'react';
import { painelRecessosAction, salvarRecessoAction, excluirRecessoAction } from '../actions/actions-recessos';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { formatarDataBR } from '../../../lib/formatadores';
import { botaoCls, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface ColabRecesso { nome: string; dataInicio: string; dataFim: string }
interface Recesso {
  id: number; descricao: string; dataInicio: string; dataFim: string;
  criadoPor: string | null; atualizadoPor: string | null; atualizadoEm: string | null;
  colaboradores: ColabRecesso[];
}
interface Funcionario { nome: string; cargo: string | null; departamento: string | null }

// Linha do editor: marcada ou não, com as datas próprias.
interface LinhaEditor { marcado: boolean; dataInicio: string; dataFim: string }
interface Editor {
  id: number | null; descricao: string; dataInicio: string; dataFim: string;
  linhas: Record<string, LinhaEditor>;
}

const semAcento = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const periodo = (ini: string, fim: string) => `${formatarDataBR(ini)} a ${formatarDataBR(fim)}`;

export default function Recessos({ accessToken, usuarioAtual, empresas, empresaId, onEmpresa }: {
  accessToken: string;
  usuarioAtual: string;
  empresas: { id: number; nome: string }[];
  empresaId: number | null;
  onEmpresa: (id: number) => void;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [recessos, setRecessos] = useState<Recesso[]>([]);
  const [funcionarios, setFuncionarios] = useState<Funcionario[]>([]);
  const [feriasPorNome, setFeriasPorNome] = useState<Record<string, { ini: string; fim: string }[]>>({});
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [abertos, setAbertos] = useState<Set<number>>(new Set());
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busca, setBusca] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [excluindo, setExcluindo] = useState<number | null>(null);

  const carregar = async () => {
    if (!accessToken || !empresaId) return;
    setCarregando(true);
    setErro(null);
    try {
      const res = await painelRecessosAction({ empresaId }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setRecessos(res.info.recessos);
      setFuncionarios(res.info.funcionarios);
      setFeriasPorNome(res.info.feriasPorNome || {});
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => { setEditor(null); carregar(); }, [accessToken, empresaId]);

  // ---------------------------------------------------------------- editor
  const novoRecesso = () => {
    const ano = new Date().getFullYear();
    const ini = `${ano}-12-22`;
    const fim = `${ano + 1}-01-02`;
    setEditor({
      id: null, descricao: `Recesso de fim de ano ${ano}`, dataInicio: ini, dataFim: fim,
      linhas: Object.fromEntries(funcionarios.map(f => [f.nome, { marcado: false, dataInicio: ini, dataFim: fim }])),
    });
    setBusca('');
  };

  const editarRecesso = (r: Recesso) => {
    const linhas: Record<string, LinhaEditor> = Object.fromEntries(
      funcionarios.map(f => [f.nome, { marcado: false, dataInicio: r.dataInicio, dataFim: r.dataFim }]));
    // Quem está no recesso mas saiu da lista de ativos continua aparecendo.
    r.colaboradores.forEach(c => { linhas[c.nome] = { marcado: true, dataInicio: c.dataInicio, dataFim: c.dataFim }; });
    setEditor({ id: r.id, descricao: r.descricao, dataInicio: r.dataInicio, dataFim: r.dataFim, linhas });
    setBusca('');
  };

  // Mudar as datas padrão leva junto as linhas que ainda estavam nelas.
  const mudarDatasPadrao = (campo: 'dataInicio' | 'dataFim', valor: string) => {
    setEditor(ed => {
      if (!ed) return ed;
      const antigo = ed[campo];
      const linhas = Object.fromEntries(Object.entries(ed.linhas).map(([n, l]) =>
        [n, l[campo] === antigo ? { ...l, [campo]: valor } : l]));
      return { ...ed, [campo]: valor, linhas };
    });
  };

  const mudarLinha = (nome: string, mudanca: Partial<LinhaEditor>) =>
    setEditor(ed => ed ? { ...ed, linhas: { ...ed.linhas, [nome]: { ...ed.linhas[nome], ...mudanca } } } : ed);

  const nomesEditor = editor ? Object.keys(editor.linhas).sort((a, b) => a.localeCompare(b)) : [];
  const nomesVisiveis = nomesEditor.filter(n => !busca.trim() || semAcento(n).includes(semAcento(busca.trim())));
  const marcados = editor ? Object.values(editor.linhas).filter(l => l.marcado).length : 0;

  const marcarVisiveis = (marcado: boolean) =>
    setEditor(ed => ed ? { ...ed, linhas: { ...ed.linhas, ...Object.fromEntries(nomesVisiveis.map(n => [n, { ...ed.linhas[n], marcado }])) } } : ed);

  const aplicarDatasPadraoNosMarcados = () =>
    setEditor(ed => ed ? {
      ...ed,
      linhas: Object.fromEntries(Object.entries(ed.linhas).map(([n, l]) => [n, l.marcado ? { ...l, dataInicio: ed.dataInicio, dataFim: ed.dataFim } : l])),
    } : ed);

  const infoFunc = (nome: string) => funcionarios.find(f => f.nome === nome);
  const feriasQueEncostam = (nome: string, ini: string, fim: string) =>
    (feriasPorNome[nome] || []).filter(g => g.ini <= fim && g.fim >= ini);

  const salvar = async () => {
    if (!editor || !empresaId) return;
    const colaboradores = Object.entries(editor.linhas).filter(([, l]) => l.marcado)
      .map(([nome, l]) => ({ nome, dataInicio: l.dataInicio, dataFim: l.dataFim }));
    if (colaboradores.length === 0) { toast('Marque pelo menos um colaborador no recesso.', 'error'); return; }
    setSalvando(true);
    try {
      const res = await salvarRecessoAction({
        id: editor.id, empresaId, descricao: editor.descricao, dataInicio: editor.dataInicio, dataFim: editor.dataFim,
        colaboradores, usuarioNome: usuarioAtual,
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast(`Recesso salvo com ${colaboradores.length} colaborador(es). O Gerar Grid já desconta esses dias.`, 'success');
      setEditor(null);
      carregar();
    } catch (e: any) {
      toast('Erro ao salvar o recesso: ' + e.message, 'error');
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async (r: Recesso) => {
    if (!(await confirmar(`Excluir o recesso "${r.descricao}" (${periodo(r.dataInicio, r.dataFim)})?\n\n` +
      `Os ${r.colaboradores.length} colaborador(es) voltam a receber o benefício desses dias no próximo Gerar Grid. Benefício já gerado não muda.`))) return;
    setExcluindo(r.id);
    try {
      const res = await excluirRecessoAction({ id: r.id, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast('Recesso excluído.', 'success');
      carregar();
    } catch (e: any) {
      toast('Erro ao excluir: ' + e.message, 'error');
    } finally {
      setExcluindo(null);
    }
  };

  const alternarAberto = (id: number) => setAbertos(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // ---------------------------------------------------------------- render
  return (
    <div className="space-y-4">
      <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-wrap items-center gap-3">
        <select value={empresaId ?? ''} onChange={e => onEmpresa(Number(e.target.value))} disabled={empresas.length <= 1 || !!editor}
          className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
          {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
        </select>
        <p className="text-xs text-muted font-medium flex-1 min-w-[220px]">
          Quem está no recesso não recebe o benefício dos dias úteis entre as suas datas. Férias agendadas já são descontadas sozinhas e não contam duas vezes.
        </p>
        {!editor && (
          <button onClick={novoRecesso} disabled={carregando || !!erro}
            className={botaoCls('primario', 'sm')}>
            <Icone emoji="➕" /> Novo recesso
          </button>
        )}
      </div>

      {erro && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700 font-medium">
          {erro.includes('folha_recessos') ? 'As tabelas de recesso ainda não existem: rode o SQL .sql/Pendentes/folha_recessos.sql.' : `Erro ao carregar: ${erro}`}
        </div>
      )}

      {editor ? (
        <div className="bg-surface rounded-xl shadow-sm border border-navy p-5 space-y-4">
          <h2 className="text-sm font-semibold text-title">{editor.id ? <><Icone emoji="✏️" /> Editar recesso</> : <><Icone emoji="🎄" /> Novo recesso</>}</h2>

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-3">
            <label className="block">
              <span className="text-[12px] font-medium text-muted">Descrição</span>
              <input value={editor.descricao} onChange={e => setEditor({ ...editor, descricao: e.target.value })}
                className="w-full mt-1 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium text-muted">De (padrão)</span>
              <input type="date" value={editor.dataInicio} onChange={e => e.target.value && mudarDatasPadrao('dataInicio', e.target.value)}
                className="w-full mt-1 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium text-muted">Até (padrão)</span>
              <input type="date" value={editor.dataFim} onChange={e => e.target.value && mudarDatasPadrao('dataFim', e.target.value)}
                className="w-full mt-1 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </label>
          </div>
          <p className="text-[11px] text-muted">
            Cada colaborador marcado começa com as datas padrão. Quem sai ou volta em outra data: mude só a linha dele. As datas são inclusivas (o primeiro e o último dia são de recesso).
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar colaborador..."
              className="text-sm w-full sm:w-64 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            <button onClick={() => marcarVisiveis(true)} className={botaoCls('secundario', 'sm')}><Icone emoji="☑" /> Marcar {busca ? 'os filtrados' : 'todos'}</button>
            <button onClick={() => marcarVisiveis(false)} className={botaoCls('secundario', 'sm')}><Icone emoji="☐" /> Desmarcar {busca ? 'os filtrados' : 'todos'}</button>
            <button onClick={aplicarDatasPadraoNosMarcados} title="Volta as datas de todos os marcados para as datas padrão"
              className="text-[11px] font-bold text-amber-700 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100">↺ Datas padrão nos marcados</button>
            <span className="ml-auto text-[11px] font-semibold text-title ">{marcados} marcado(s)</span>
          </div>

          <div className="overflow-x-auto border border-line rounded-lg">
            <table className={tab.tabela}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={`${tab.th} w-10`}></th>
                  <th className={tab.th}>Colaborador</th>
                  <th className={tab.th}>Sai em</th>
                  <th className={tab.th}>Volta / último dia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {nomesVisiveis.map(nome => {
                  const l = editor.linhas[nome];
                  const f = infoFunc(nome);
                  const ferias = l.marcado ? feriasQueEncostam(nome, l.dataInicio, l.dataFim) : [];
                  const datasErradas = l.marcado && l.dataFim < l.dataInicio;
                  const diferente = l.dataInicio !== editor.dataInicio || l.dataFim !== editor.dataFim;
                  return (
                    <tr key={nome} className={l.marcado ? 'bg-emerald-50/40' : ''}>
                      <td className="px-3 py-2.5 text-center">
                        <input type="checkbox" checked={l.marcado} onChange={e => mudarLinha(nome, { marcado: e.target.checked })} className="w-4 h-4 accent-navy cursor-pointer" />
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-bold text-title block">{nome}</span>
                        <span className="text-[12px] text-subtle font-medium">{f ? [f.cargo, f.departamento].filter(Boolean).join(' · ') || '—' : 'Fora da lista de ativos'}</span>
                        {ferias.length > 0 && (
                          <span className="block text-[11px] font-semibold text-sky-700 mt-0.5">
                            <Icone emoji="🏖" /> Férias agendadas: {ferias.map(g => periodo(g.ini, g.fim)).join('; ')} — esses dias já são descontados como férias.
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <input type="date" value={l.dataInicio} disabled={!l.marcado} onChange={e => e.target.value && mudarLinha(nome, { dataInicio: e.target.value })}
                          className={`p-2 border rounded-lg text-xs font-semibold bg-surface disabled:opacity-40 ${datasErradas ? 'border-red-400' : diferente && l.marcado ? 'border-amber-400' : 'border-line-strong'}`} />
                      </td>
                      <td className="px-3 py-2.5">
                        <input type="date" value={l.dataFim} disabled={!l.marcado} onChange={e => e.target.value && mudarLinha(nome, { dataFim: e.target.value })}
                          className={`p-2 border rounded-lg text-xs font-semibold bg-surface disabled:opacity-40 ${datasErradas ? 'border-red-400' : diferente && l.marcado ? 'border-amber-400' : 'border-line-strong'}`} />
                        {datasErradas && <span className="block text-[11px] font-semibold text-red-600 mt-0.5">Volta antes da saída</span>}
                      </td>
                    </tr>
                  );
                })}
                {nomesVisiveis.length === 0 && (
                  <tr><td colSpan={4} className="p-8 text-center text-subtle font-semibold text-xs">Nenhum colaborador encontrado.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <button onClick={() => setEditor(null)} disabled={salvando} className={botaoCls('secundario', 'sm')}>Cancelar</button>
            <button onClick={salvar} disabled={salvando || marcados === 0}
              className={botaoCls('sucesso', 'sm')}>
              {salvando ? <><Icone emoji="⏳" /> Salvando...</> : <><Icone emoji="💾" />{` Salvar recesso (${marcados})`}</>}
            </button>
          </div>
        </div>
      ) : carregando ? (
        <div className="bg-surface rounded-xl shadow-sm border border-line p-16 text-center text-subtle font-semibold flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
          Carregando...
        </div>
      ) : !erro && recessos.length === 0 ? (
        <div className="bg-surface rounded-xl shadow-sm border border-line p-16 text-center text-subtle font-semibold">
          Nenhum recesso cadastrado para esta empresa.
        </div>
      ) : (
        <div className="space-y-3">
          {recessos.map(r => {
            const aberto = abertos.has(r.id);
            const fora = r.colaboradores.filter(c => c.dataInicio !== r.dataInicio || c.dataFim !== r.dataFim).length;
            return (
              <div key={r.id} className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
                <div className="p-4 flex flex-wrap items-center gap-3">
                  <button onClick={() => alternarAberto(r.id)} className="flex-1 min-w-[220px] text-left">
                    <span className="font-bold text-title block"><Icone emoji="🎄" /> {r.descricao}</span>
                    <span className="text-xs text-muted font-semibold">
                      {periodo(r.dataInicio, r.dataFim)} · {r.colaboradores.length} colaborador(es)
                      {fora > 0 && <> · {fora} com datas próprias</>}
                    </span>
                  </button>
                  <button onClick={() => alternarAberto(r.id)} className={botaoCls('secundario', 'sm')}>{aberto ? '▲ Fechar' : '▼ Ver'}</button>
                  <button onClick={() => editarRecesso(r)} className={botaoCls('secundario', 'sm')}><Icone emoji="✏️" /> Editar</button>
                  <button onClick={() => excluir(r)} disabled={excluindo !== null} className={botaoCls('secundario', 'sm')}>
                    {excluindo === r.id ? '...' : <><Icone emoji="🗑" /> Excluir</>}
                  </button>
                </div>
                {aberto && (
                  <div className="border-t border-line bg-surface-alt px-4 py-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1">
                      {r.colaboradores.map(c => {
                        const proprio = c.dataInicio !== r.dataInicio || c.dataFim !== r.dataFim;
                        return (
                          <div key={c.nome} className="flex justify-between gap-3 text-xs py-1 border-b border-line">
                            <span className="font-semibold text-title truncate">{c.nome}</span>
                            <span className={`font-semibold whitespace-nowrap ${proprio ? 'text-amber-700' : 'text-muted'}`}>{periodo(c.dataInicio, c.dataFim)}</span>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-[12px] text-subtle font-medium mt-2">
                      {r.atualizadoPor ? `Última alteração: ${r.atualizadoPor}` : r.criadoPor ? `Criado por ${r.criadoPor}` : ''}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
