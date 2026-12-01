"use client";

// Aba "Ordem dos Hubs" de Parâmetros → Permissões (2026-12-01): escolhe o hub
// e arrasta os cartões (ou usa ↑ ↓) para a ordem desejada. Vale para todos os
// usuários; cada um continua vendo só os cartões que a permissão libera.
// Cartões de cada hub: app/admin/hubsCatalogo.ts. Ordem salva: tabela
// parametros_hub_ordem (actions-ordem-hubs.ts).
import { useEffect, useMemo, useState } from 'react';
import { HUBS } from '../../hubsCatalogo';
import { ordenarModulos } from '../../../lib/ordemHubs';
import type { ModuloCard } from '../../../components/ui/ModuleGrid';
import { listarOrdemHubsAction, salvarOrdemHubAction, restaurarOrdemHubAction } from './actions-ordem-hubs';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';

const ordemPadrao = (rota: string) => (HUBS.find(h => h.rota === rota)?.modulos || []).map(m => m.link);

export default function OrdemHubs({ accessToken }: { accessToken: string }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [hubSel, setHubSel] = useState(HUBS[0].rota);
  const [salva, setSalva] = useState<Record<string, Record<string, number>>>({});
  const [ultimaMudanca, setUltimaMudanca] = useState<Record<string, { por: string | null; em: string }>>({});
  const [rascunho, setRascunho] = useState<Record<string, string[]>>({}); // hub → rotas na ordem editada
  const [carregando, setCarregando] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [arrastando, setArrastando] = useState<number | null>(null);
  const [sobre, setSobre] = useState<number | null>(null);

  const carregar = async () => {
    setCarregando(true);
    const r = await listarOrdemHubsAction(accessToken);
    setCarregando(false);
    if (!r.ok) { setAviso(r.erro || 'Não foi possível carregar a ordem dos hubs.'); return; }
    setAviso(null);
    setSalva(r.info.ordem || {});
    setUltimaMudanca(r.info.ultimaMudanca || {});
  };
  useEffect(() => { if (accessToken) carregar(); }, [accessToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const hub = HUBS.find(h => h.rota === hubSel)!;
  const ordemSalvaDoHub = (rota: string) => ordenarModulos(HUBS.find(h => h.rota === rota)!.modulos, salva[rota] || {}).map(m => m.link);
  const rotasAtuais = rascunho[hubSel] || ordemSalvaDoHub(hubSel);
  const porLink = useMemo(() => new Map(hub.modulos.map(m => [m.link, m])), [hub]);
  const cartoes = rotasAtuais.map(l => porLink.get(l)).filter(Boolean) as ModuloCard[];
  const mudou = (rota: string) => !!rascunho[rota] && rascunho[rota].join('|') !== ordemSalvaDoHub(rota).join('|');
  const personalizada = (rota: string) => Object.keys(salva[rota] || {}).length > 0;
  const igualPadrao = rotasAtuais.join('|') === ordemPadrao(hubSel).join('|');

  const mover = (de: number, para: number) => {
    if (para < 0 || para >= rotasAtuais.length || de === para) return;
    const nova = [...rotasAtuais];
    const [item] = nova.splice(de, 1);
    nova.splice(para, 0, item);
    setRascunho(r => ({ ...r, [hubSel]: nova }));
  };

  const salvar = async () => {
    setSalvando(true);
    const r = await salvarOrdemHubAction({ hub: hubSel, rotas: rotasAtuais }, accessToken);
    setSalvando(false);
    if (!r.ok) { toast(r.erro || 'Não foi possível salvar.', 'error'); return; }
    toast(`Ordem do hub ${hub.nome} salva. Vale para todos ao abrir o hub.`, 'success');
    setRascunho(r0 => { const n = { ...r0 }; delete n[hubSel]; return n; });
    await carregar();
  };

  const restaurar = async () => {
    if (!(await confirmar({ message: `Voltar o hub ${hub.nome} para a ordem padrão do sistema?`, confirmLabel: 'Restaurar' }))) return;
    setSalvando(true);
    const r = await restaurarOrdemHubAction({ hub: hubSel }, accessToken);
    setSalvando(false);
    if (!r.ok) { toast(r.erro || 'Não foi possível restaurar.', 'error'); return; }
    toast(`Hub ${hub.nome} voltou para a ordem padrão.`, 'success');
    setRascunho(r0 => { const n = { ...r0 }; delete n[hubSel]; return n; });
    await carregar();
  };

  const btn = 'text-[10px] font-black uppercase tracking-wider px-4 py-2.5 rounded-lg transition-colors disabled:opacity-40';

  return (
    <div className="p-4 md:px-8 pb-8 max-w-[1200px] mx-auto w-full space-y-4">
      <div className="bg-white p-5 rounded-2xl shadow-sm border border-[#E2E8F0]">
        <h2 className="text-lg font-black text-[#0C1D4D] uppercase tracking-wider">↕️ Ordem dos Hubs</h2>
        <p className="text-xs text-[#64748B] mt-1">
          Escolha o hub e arraste os cartões (ou use ↑ ↓) para a ordem que quiser. A ordem vale para <strong>todos os usuários</strong>; cada um continua vendo só os cartões que a aba Páginas libera para o perfil dele. Cartão novo que entrar no sistema depois aparece no fim, até você reordenar.
        </p>
        {aviso && <p className="mt-3 text-xs rounded-xl border border-amber-300 bg-amber-50 text-amber-800 px-4 py-3">{aviso}</p>}
      </div>

      {/* hubs */}
      <div className="flex flex-wrap gap-2">
        {HUBS.map(h => (
          <button key={h.rota} onClick={() => setHubSel(h.rota)}
            className={`px-3 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider border transition-colors ${hubSel === h.rota ? 'bg-[#0C1D4D] border-[#0C1D4D] text-white' : 'bg-white border-[#E2E8F0] text-[#334155] hover:border-[#336699]'}`}>
            {h.nome} <span className="opacity-60">({h.modulos.length})</span>
            {personalizada(h.rota) && <span title="Ordem personalizada" className="ml-1">✎</span>}
            {mudou(h.rota) && <span title="Alteração não salva" className="ml-1 text-amber-400">●</span>}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
        {/* lista para ordenar */}
        <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden">
          <div className="p-4 border-b border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-[#0C1D4D] uppercase tracking-wider">{hub.nome}</h3>
              <p className="text-[11px] text-gray-500">
                {personalizada(hubSel)
                  ? <>Ordem personalizada{ultimaMudanca[hubSel] ? ` — salva por ${ultimaMudanca[hubSel].por || '—'} em ${new Date(ultimaMudanca[hubSel].em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}</>
                  : 'Ordem padrão do sistema'}
              </p>
            </div>
            <a href={hubSel} target="_blank" rel="noopener noreferrer" className="text-[10px] font-black uppercase tracking-wider text-[#336699] hover:underline">Abrir o hub ↗</a>
          </div>
          {carregando ? (
            <p className="p-10 text-center text-xs font-bold text-gray-400 uppercase">Carregando…</p>
          ) : (
            <ol className="divide-y divide-[#F1F5F9]">
              {cartoes.map((m, i) => (
                <li key={m.link}
                  draggable
                  onDragStart={e => { setArrastando(i); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={e => { e.preventDefault(); setSobre(i); }}
                  onDragLeave={() => setSobre(s => (s === i ? null : s))}
                  onDrop={e => { e.preventDefault(); if (arrastando !== null) mover(arrastando, i); setArrastando(null); setSobre(null); }}
                  onDragEnd={() => { setArrastando(null); setSobre(null); }}
                  className={`flex items-center gap-3 px-4 py-3 bg-white cursor-grab active:cursor-grabbing select-none transition-colors ${arrastando === i ? 'opacity-40' : ''} ${sobre === i && arrastando !== i ? 'bg-blue-50 ring-2 ring-inset ring-[#336699]' : 'hover:bg-[#F8FAFC]'}`}>
                  <span className="text-gray-300 text-lg leading-none" aria-hidden>⋮⋮</span>
                  <span className="w-6 text-center text-xs font-black text-gray-400">{i + 1}</span>
                  <span className="text-xl w-7 text-center">{m.icone}</span>
                  <div className="min-w-0 flex-grow">
                    <strong className="block text-sm text-[#0C1D4D] truncate">{m.titulo}</strong>
                    <span className="block text-[10px] text-gray-400 truncate">{m.link}</span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <button type="button" onClick={() => mover(i, i - 1)} disabled={i === 0} aria-label={`Subir ${m.titulo}`} className="px-2 text-xs text-gray-500 hover:text-[#0C1D4D] disabled:opacity-20">▲</button>
                    <button type="button" onClick={() => mover(i, i + 1)} disabled={i === cartoes.length - 1} aria-label={`Descer ${m.titulo}`} className="px-2 text-xs text-gray-500 hover:text-[#0C1D4D] disabled:opacity-20">▼</button>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <div className="p-4 border-t border-[#F1F5F9] flex flex-wrap justify-end gap-2">
            <button onClick={restaurar} disabled={salvando || !personalizada(hubSel)} className={`${btn} border border-[#E2E8F0] text-gray-600 hover:bg-gray-50`}>Restaurar padrão</button>
            <button onClick={() => setRascunho(r => { const n = { ...r }; delete n[hubSel]; return n; })} disabled={salvando || !mudou(hubSel)} className={`${btn} border border-[#E2E8F0] text-gray-600 hover:bg-gray-50`}>Desfazer</button>
            <button onClick={salvar} disabled={salvando || !mudou(hubSel) || !!aviso} className={`${btn} bg-[#0C1D4D] text-white hover:bg-[#284B8C]`}>{salvando ? 'Salvando…' : 'Salvar ordem'}</button>
          </div>
          {!personalizada(hubSel) && igualPadrao && !mudou(hubSel) && <p className="px-4 pb-4 -mt-2 text-[10px] text-gray-400 text-right">Arraste um cartão para começar.</p>}
        </div>

        {/* prévia */}
        <div className="bg-[#F8FAFC] rounded-2xl border border-[#E2E8F0] p-4">
          <p className="text-[10px] font-black uppercase tracking-wider text-gray-500 mb-3">Prévia — como o hub fica para quem vê todos os cartões</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {cartoes.map((m, i) => (
              <div key={m.link} className={`rounded-xl border-2 p-2.5 bg-white ${m.cor || ''}`}>
                <div className="flex items-center gap-1.5">
                  <span className="text-[9px] font-black opacity-50">{i + 1}</span>
                  <span className="text-base">{m.icone}</span>
                </div>
                <p className="text-[10px] font-black uppercase leading-tight mt-1 line-clamp-2">{m.titulo}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
