"use client";

// Modal "🚦 Rodízio" de Gerenciar Frota: períodos em que o rodízio de SP está
// suspenso (o aviso do checklist de saída não aparece nesses dias).
import { useEffect, useState } from 'react';
import { useConfirm } from '../../../../components/ui/NotificationProvider';
import { botaoCls } from '../../../../components/ui/erp';
import { Icone } from '../../../../components/ui/Icone';
import {
  listarSuspensoesRodizioAction, salvarSuspensaoRodizioAction, excluirSuspensaoRodizioAction, type SuspensaoRodizio,
} from '../../actions/actions-rodizio';

const fmtData = (d: string) => d.split('-').reverse().join('/');

export default function SuspensoesRodizio({ accessToken, onFechar }: { accessToken: string; onFechar: () => void }) {
  const confirm = useConfirm();
  const [lista, setLista] = useState<SuspensaoRodizio[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [form, setForm] = useState({ dataInicio: '', dataFim: '', incluiCaminhoes: false, descricao: '' });

  const carregar = async () => {
    const r = await listarSuspensoesRodizioAction(accessToken);
    if (r.ok) setLista(r.info); else setErro(r.erro);
    setCarregando(false);
  };
  useEffect(() => {
    let ativo = true;
    listarSuspensoesRodizioAction(accessToken).then(r => {
      if (!ativo) return;
      if (r.ok) setLista(r.info); else setErro(r.erro);
      setCarregando(false);
    });
    return () => { ativo = false; };
  }, [accessToken]);

  const salvar = async () => {
    setSalvando(true); setErro('');
    const r = await salvarSuspensaoRodizioAction(accessToken, form);
    setSalvando(false);
    if (!r.ok) { setErro(r.erro); return; }
    setForm({ dataInicio: '', dataFim: '', incluiCaminhoes: false, descricao: '' });
    await carregar();
  };

  const excluir = async (s: SuspensaoRodizio) => {
    if (!(await confirm({ message: `Excluir a suspensão de ${fmtData(s.data_inicio)} a ${fmtData(s.data_fim)}? Nesses dias o aviso de rodízio volta a aparecer no checklist.`, confirmLabel: 'Excluir' }))) return;
    const r = await excluirSuspensaoRodizioAction(accessToken, s.id);
    if (!r.ok) { setErro(r.erro); return; }
    await carregar();
  };

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-surface rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
          <div>
            <h3 className="text-base font-semibold text-title"><Icone emoji="🚦" /> Rodízio de São Paulo — suspensões</h3>
            <p className="text-[11px] text-muted mt-0.5">Nos dias suspensos o checklist de saída não pede ciência do rodízio.</p>
          </div>
          <button onClick={onFechar} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
        </div>
        <div className="p-6 overflow-y-auto space-y-5">
          <p className="text-[12px] text-muted">
            Regra usada no checklist: segunda a sexta, das 7h às 10h e das 17h às 20h, pelo final da placa
            (seg 1-2 · ter 3-4 · qua 5-6 · qui 7-8 · sex 9-0). Não vale em feriado (Parâmetros RH → Feriados). Moto não entra.
          </p>
          {erro && <div className="text-xs font-semibold px-3 py-2 rounded-lg border bg-red-50 border-red-200 text-red-700">{erro}</div>}

          <div className="rounded-lg border border-line p-4 space-y-3">
            <h4 className="text-[11px] font-semibold text-ink">Nova suspensão</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">De</label>
                <input type="date" value={form.dataInicio} onChange={e => setForm({ ...form, dataInicio: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Até</label>
                <input type="date" value={form.dataFim} onChange={e => setForm({ ...form, dataFim: e.target.value })} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[12px] font-medium text-muted mb-1">Descrição</label>
                <input type="text" value={form.descricao} onChange={e => setForm({ ...form, descricao: e.target.value })} placeholder="Ex.: Fim de ano (Portaria SMT)" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-title">
              <input type="checkbox" checked={form.incluiCaminhoes} onChange={e => setForm({ ...form, incluiCaminhoes: e.target.checked })} />
              Também suspende o rodízio de <b>caminhões</b> (no fim de ano normalmente NÃO suspende)
            </label>
            <button onClick={salvar} disabled={salvando} className={botaoCls('primario')}>{salvando ? 'Salvando...' : <><Icone emoji="💾" /> Adicionar</>}</button>
          </div>

          <div>
            <h4 className="mb-2 text-[12px] font-semibold text-title">Cadastradas</h4>
            {carregando ? <p className="text-xs text-subtle">Carregando...</p> : lista.length === 0 ? (
              <p className="text-xs text-subtle">Nenhuma suspensão cadastrada.</p>
            ) : (
              <ul className="space-y-1.5">
                {lista.map(s => (
                  <li key={s.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface-alt px-3 py-2">
                    <div className="text-[12px] text-title">
                      <b>{fmtData(s.data_inicio)} a {fmtData(s.data_fim)}</b>
                      {s.descricao ? ` · ${s.descricao}` : ''}
                      <span className={`ml-2 text-[11px] font-semibold px-1.5 py-0.5 rounded border ${s.inclui_caminhoes ? 'bg-surface-muted border-line text-muted' : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
                        {s.inclui_caminhoes ? 'todos os veículos' : 'só carros — caminhões seguem no rodízio'}
                      </span>
                    </div>
                    <button onClick={() => excluir(s)} className="text-red-600 text-[11px] font-semibold">Excluir</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
