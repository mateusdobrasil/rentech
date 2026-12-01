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
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-wrap items-center gap-3">
        <select value={empresaId ?? ''} onChange={e => onEmpresa(Number(e.target.value))} disabled={empresas.length <= 1 || !!editor}
          className="p-2 border border-gray-300 rounded-lg text-[11px] font-black uppercase text-gray-600 bg-[#F8FAFC] disabled:opacity-70">
          {empresas.map(e => <option key={e.id} value={e.id}>🏭 {e.nome}</option>)}
        </select>
        <p className="text-xs text-gray-500 font-medium flex-1 min-w-[220px]">
          Quem está no recesso não recebe o benefício dos dias úteis entre as suas datas. Férias agendadas já são descontadas sozinhas e não contam duas vezes.
        </p>
        {!editor && (
          <button onClick={novoRecesso} disabled={carregando || !!erro}
            className="text-[10px] font-black bg-[#0C1D4D] hover:bg-[#284B8C] text-white px-4 py-2.5 rounded-lg uppercase tracking-wider disabled:opacity-50">
            ➕ Novo recesso
          </button>
        )}
      </div>

      {erro && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700 font-medium">
          {erro.includes('folha_recessos') ? 'As tabelas de recesso ainda não existem: rode o SQL .sql/Pendentes/folha_recessos.sql.' : `Erro ao carregar: ${erro}`}
        </div>
      )}

      {editor ? (
        <div className="bg-white rounded-2xl shadow-sm border-2 border-[#0C1D4D] p-5 space-y-4">
          <h2 className="text-sm font-black text-[#0C1D4D] uppercase tracking-wider">{editor.id ? '✏️ Editar recesso' : '🎄 Novo recesso'}</h2>

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-3">
            <label className="block">
              <span className="text-[10px] font-black text-gray-500 uppercase tracking-wider">Descrição</span>
              <input value={editor.descricao} onChange={e => setEditor({ ...editor, descricao: e.target.value })}
                className="w-full mt-1 p-2.5 border border-gray-300 rounded-lg text-sm font-bold bg-[#F8FAFC]" />
            </label>
            <label className="block">
              <span className="text-[10px] font-black text-gray-500 uppercase tracking-wider">De (padrão)</span>
              <input type="date" value={editor.dataInicio} onChange={e => e.target.value && mudarDatasPadrao('dataInicio', e.target.value)}
                className="w-full mt-1 p-2.5 border border-gray-300 rounded-lg text-sm font-bold bg-[#F8FAFC]" />
            </label>
            <label className="block">
              <span className="text-[10px] font-black text-gray-500 uppercase tracking-wider">Até (padrão)</span>
              <input type="date" value={editor.dataFim} onChange={e => e.target.value && mudarDatasPadrao('dataFim', e.target.value)}
                className="w-full mt-1 p-2.5 border border-gray-300 rounded-lg text-sm font-bold bg-[#F8FAFC]" />
            </label>
          </div>
          <p className="text-[11px] text-gray-500">
            Cada colaborador marcado começa com as datas padrão. Quem sai ou volta em outra data: mude só a linha dele. As datas são inclusivas (o primeiro e o último dia são de recesso).
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="🔍 Buscar colaborador..."
              className="p-2 border border-gray-300 rounded-lg text-sm font-bold bg-[#F8FAFC] w-full sm:w-64" />
            <button onClick={() => marcarVisiveis(true)} className="text-[10px] font-black text-[#0C1D4D] uppercase px-3 py-2 rounded-lg border border-gray-300 hover:bg-gray-50">☑ Marcar {busca ? 'os filtrados' : 'todos'}</button>
            <button onClick={() => marcarVisiveis(false)} className="text-[10px] font-black text-gray-500 uppercase px-3 py-2 rounded-lg border border-gray-300 hover:bg-gray-50">☐ Desmarcar {busca ? 'os filtrados' : 'todos'}</button>
            <button onClick={aplicarDatasPadraoNosMarcados} title="Volta as datas de todos os marcados para as datas padrão"
              className="text-[10px] font-black text-amber-700 uppercase px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100">↺ Datas padrão nos marcados</button>
            <span className="ml-auto text-[11px] font-black text-[#0C1D4D] uppercase">{marcados} marcado(s)</span>
          </div>

          <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
            <table className="w-full text-sm text-left border-collapse">
              <thead className="bg-[#F8FAFC] border-b-2 border-[#E2E8F0]">
                <tr className="text-[10px] uppercase font-black tracking-widest text-[#64748B]">
                  <th className="p-3 w-10"></th>
                  <th className="p-3">Colaborador</th>
                  <th className="p-3">Sai em</th>
                  <th className="p-3">Volta / último dia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {nomesVisiveis.map(nome => {
                  const l = editor.linhas[nome];
                  const f = infoFunc(nome);
                  const ferias = l.marcado ? feriasQueEncostam(nome, l.dataInicio, l.dataFim) : [];
                  const datasErradas = l.marcado && l.dataFim < l.dataInicio;
                  const diferente = l.dataInicio !== editor.dataInicio || l.dataFim !== editor.dataFim;
                  return (
                    <tr key={nome} className={l.marcado ? 'bg-emerald-50/40' : ''}>
                      <td className="p-3 text-center">
                        <input type="checkbox" checked={l.marcado} onChange={e => mudarLinha(nome, { marcado: e.target.checked })} className="w-4 h-4 accent-[#0C1D4D] cursor-pointer" />
                      </td>
                      <td className="p-3">
                        <span className="font-black text-[#0C1D4D] block">{nome}</span>
                        <span className="text-[10px] text-gray-400 font-bold uppercase">{f ? [f.cargo, f.departamento].filter(Boolean).join(' · ') || '—' : 'Fora da lista de ativos'}</span>
                        {ferias.length > 0 && (
                          <span className="block text-[10px] font-bold text-sky-700 mt-0.5">
                            🏖 Férias agendadas: {ferias.map(g => periodo(g.ini, g.fim)).join('; ')} — esses dias já são descontados como férias.
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <input type="date" value={l.dataInicio} disabled={!l.marcado} onChange={e => e.target.value && mudarLinha(nome, { dataInicio: e.target.value })}
                          className={`p-2 border rounded-lg text-xs font-bold bg-white disabled:opacity-40 ${datasErradas ? 'border-red-400' : diferente && l.marcado ? 'border-amber-400' : 'border-gray-300'}`} />
                      </td>
                      <td className="p-3">
                        <input type="date" value={l.dataFim} disabled={!l.marcado} onChange={e => e.target.value && mudarLinha(nome, { dataFim: e.target.value })}
                          className={`p-2 border rounded-lg text-xs font-bold bg-white disabled:opacity-40 ${datasErradas ? 'border-red-400' : diferente && l.marcado ? 'border-amber-400' : 'border-gray-300'}`} />
                        {datasErradas && <span className="block text-[10px] font-bold text-red-600 mt-0.5">Volta antes da saída</span>}
                      </td>
                    </tr>
                  );
                })}
                {nomesVisiveis.length === 0 && (
                  <tr><td colSpan={4} className="p-8 text-center text-gray-400 font-bold uppercase text-xs">Nenhum colaborador encontrado.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <button onClick={() => setEditor(null)} disabled={salvando} className="text-[10px] font-black text-gray-500 uppercase px-4 py-2.5 rounded-lg border border-gray-300 hover:bg-gray-50">Cancelar</button>
            <button onClick={salvar} disabled={salvando || marcados === 0}
              className="text-[10px] font-black bg-[#16A34A] hover:bg-[#15803D] text-white px-5 py-2.5 rounded-lg uppercase tracking-wider disabled:opacity-50">
              {salvando ? '⏳ Salvando...' : `💾 Salvar recesso (${marcados})`}
            </button>
          </div>
        </div>
      ) : carregando ? (
        <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-16 text-center text-gray-400 font-bold uppercase tracking-wider flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-4 border-[#0C1D4D] border-t-transparent rounded-full animate-spin"></div>
          Carregando...
        </div>
      ) : !erro && recessos.length === 0 ? (
        <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-16 text-center text-gray-400 font-bold uppercase tracking-wider">
          Nenhum recesso cadastrado para esta empresa.
        </div>
      ) : (
        <div className="space-y-3">
          {recessos.map(r => {
            const aberto = abertos.has(r.id);
            const fora = r.colaboradores.filter(c => c.dataInicio !== r.dataInicio || c.dataFim !== r.dataFim).length;
            return (
              <div key={r.id} className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden">
                <div className="p-4 flex flex-wrap items-center gap-3">
                  <button onClick={() => alternarAberto(r.id)} className="flex-1 min-w-[220px] text-left">
                    <span className="font-black text-[#0C1D4D] block">🎄 {r.descricao}</span>
                    <span className="text-xs text-gray-500 font-bold">
                      {periodo(r.dataInicio, r.dataFim)} · {r.colaboradores.length} colaborador(es)
                      {fora > 0 && <> · {fora} com datas próprias</>}
                    </span>
                  </button>
                  <button onClick={() => alternarAberto(r.id)} className="text-[10px] font-black text-gray-500 uppercase px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50">{aberto ? '▲ Fechar' : '▼ Ver'}</button>
                  <button onClick={() => editarRecesso(r)} className="text-[10px] font-black text-[#336699] uppercase px-3 py-1.5 rounded-lg border border-blue-200 hover:bg-blue-50">✏️ Editar</button>
                  <button onClick={() => excluir(r)} disabled={excluindo !== null} className="text-[10px] font-black text-red-600 uppercase px-3 py-1.5 rounded-lg border border-red-200 hover:bg-red-50 disabled:opacity-50">
                    {excluindo === r.id ? '...' : '🗑 Excluir'}
                  </button>
                </div>
                {aberto && (
                  <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1">
                      {r.colaboradores.map(c => {
                        const proprio = c.dataInicio !== r.dataInicio || c.dataFim !== r.dataFim;
                        return (
                          <div key={c.nome} className="flex justify-between gap-3 text-xs py-1 border-b border-gray-100">
                            <span className="font-bold text-[#0C1D4D] truncate">{c.nome}</span>
                            <span className={`font-bold whitespace-nowrap ${proprio ? 'text-amber-700' : 'text-gray-500'}`}>{periodo(c.dataInicio, c.dataFim)}</span>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-gray-400 font-bold mt-2 uppercase">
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
