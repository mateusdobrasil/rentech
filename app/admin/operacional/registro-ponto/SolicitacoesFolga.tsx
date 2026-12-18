"use client";

// Aba "Solicitação Folga": lista única (pendentes + já decididas, com coluna
// Status) das solicitações de folga feitas pelo funcionário via WhatsApp.
// Componente compartilhado — usado tanto em /admin/rh/ponto quanto em
// /admin/operacional/registro-ponto, já que os dois grupos podem aprovar.
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  listarSolicitacoesFolgaAction, aprovarSolicitacaoAction, rejeitarSolicitacaoAction,
  type SolicitacaoHistorico
} from '../../rh/actions/actions-ponto-whatsapp';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import { botaoCls, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const DIAS_SEMANA_ABREV = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatarPeriodo(s: SolicitacaoHistorico): string {
  const inicio = s.data_referencia.split('-').reverse().join('/');
  if (!s.data_referencia_fim || s.data_referencia_fim === s.data_referencia) return inicio;
  return `${inicio} a ${s.data_referencia_fim.split('-').reverse().join('/')}`;
}

function diaSeguinte(dataIso: string): string {
  const [ano, mes, dia] = dataIso.split('-').map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().split('T')[0];
}

// Grade de semanas (domingo a sábado) do mês, com null nas células vazias
// antes do dia 1 / depois do último dia.
function semanasDoMes(mesAno: string): (string | null)[][] {
  const [ano, mes] = mesAno.split('-').map(Number);
  const offset = new Date(ano, mes - 1, 1).getDay();
  const numDias = new Date(ano, mes, 0).getDate();

  const celulas: (string | null)[] = Array(offset).fill(null);
  for (let dia = 1; dia <= numDias; dia++) {
    celulas.push(`${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`);
  }
  while (celulas.length % 7 !== 0) celulas.push(null);

  const semanas: (string | null)[][] = [];
  for (let i = 0; i < celulas.length; i += 7) semanas.push(celulas.slice(i, i + 7));
  return semanas;
}

function CalendarioFolgas({ solicitacoes }: { solicitacoes: SolicitacaoHistorico[] }) {
  const [mesAno, setMesAno] = useState(() => new Date().toLocaleDateString('en-CA').slice(0, 7));

  // Só folgas já APROVADAS viram dia marcado no calendário — pendente ainda
  // não é folga de verdade, e rejeitada nunca foi.
  const diasComFolga = useMemo(() => {
    const mapa: Record<string, string[]> = {};
    solicitacoes.filter(s => s.status === 'APROVADA').forEach(s => {
      const fim = s.data_referencia_fim || s.data_referencia;
      let cursor = s.data_referencia;
      while (cursor <= fim) {
        (mapa[cursor] ||= []).push(s.funcionario_nome);
        cursor = diaSeguinte(cursor);
      }
    });
    return mapa;
  }, [solicitacoes]);

  const semanas = useMemo(() => semanasDoMes(mesAno), [mesAno]);
  const hojeIso = new Date().toLocaleDateString('en-CA');

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
      <div className="p-4 border-b border-line bg-surface-alt flex flex-col sm:flex-row justify-between sm:items-center gap-2">
        <h2 className="text-sm font-semibold text-title"><Icone emoji="📅" /> Calendário de Folgas Aprovadas</h2>
        <input
          type="month"
          value={mesAno}
          onChange={(e) => setMesAno(e.target.value)}
          className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
        />
      </div>

      <div className="grid grid-cols-7 bg-navy text-white">
        {DIAS_SEMANA_ABREV.map(dia => (
          <div key={dia} className="p-2 text-center text-[11px] font-medium">{dia}</div>
        ))}
      </div>

      {semanas.map((semana, wi) => (
        <div key={wi} className="grid grid-cols-7 border-t border-line">
          {semana.map((iso, di) => {
            const nomes = iso ? (diasComFolga[iso] || []) : [];
            const ehHoje = iso === hojeIso;
            return (
              <div key={di} className={`min-h-[64px] p-1.5 border-r border-line last:border-r-0 ${!iso ? 'bg-surface-alt' : ehHoje ? 'bg-cyan-50' : ''}`}>
                {iso && (
                  <>
                    <span className={`block text-[11px] font-bold mb-1 ${ehHoje ? 'text-cyan-700' : 'text-subtle'}`}>{iso.split('-')[2]}</span>
                    <div className="space-y-0.5">
                      {nomes.map((nome, ni) => (
                        <span key={ni} className="block text-[11px] font-semibold text-cyan-800 bg-cyan-50 border border-cyan-200 rounded px-1 py-0.5 truncate" title={nome}>
                          {nome.split(' ')[0]}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export default function SolicitacoesFolga({ usuarioAtual, accessToken, onCountChange, mostrarCalendario, filtroEmpresaId = null }: { usuarioAtual: string; accessToken: string; onCountChange?: (pendentes: number) => void; mostrarCalendario?: boolean; filtroEmpresaId?: number | null }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const perguntar = usePrompt();
  const [solicitacoes, setSolicitacoes] = useState<SolicitacaoHistorico[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [processandoId, setProcessandoId] = useState<number | null>(null);
  const [respostaAberta, setRespostaAberta] = useState<SolicitacaoHistorico | null>(null);

  // onCountChange fica numa ref (não numa dependência do useCallback abaixo)
  // de propósito: se o chamador passar uma função nova a cada render (como
  // acontecia em /admin/rh/ponto), isso recriaria `carregar` e o useEffect
  // de busca reiniciaria em loop infinito — carregando sem nunca parar.
  const onCountChangeRef = useRef(onCountChange);
  useEffect(() => { onCountChangeRef.current = onCountChange; }, [onCountChange]);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const res = await listarSolicitacoesFolgaAction(accessToken);
    setSolicitacoes(res.ok ? (res.info || []) : []);
    setCarregando(false);
  }, [accessToken]);

  useEffect(() => { carregar(); }, [carregar]);

  // Empresa (Rentech × AlfaLight) escolhida na tela — mesma regra usada em
  // RegistroPontoConsulta: solicitação sem empresa definida sempre aparece.
  const solicitacoesFiltradas = useMemo(
    () => !filtroEmpresaId ? solicitacoes : solicitacoes.filter(s => s.empresa_id == null || s.empresa_id === filtroEmpresaId),
    [solicitacoes, filtroEmpresaId]
  );

  useEffect(() => {
    onCountChangeRef.current?.(solicitacoesFiltradas.filter(s => s.status === 'PENDENTE').length);
  }, [solicitacoesFiltradas]);

  // processandoId trava todos os botões (não só os da linha clicada) até o
  // carregar() terminar — antes o botão de outra linha reabilitava assim que
  // a action respondia, deixando disparar uma segunda aprovação enquanto o
  // recarregamento da primeira ainda estava em voo; com várias solicitações
  // na fila, respostas fora de ordem sobrescreviam a lista com dados velhos
  // e a tela parecia travada sem atualizar.
  const aprovar = async (id: number) => {
    if (!(await confirmar('Aprovar esta folga? Isso abona os dias úteis do período em folha_ponto_abono e avisa o funcionário pelo WhatsApp.'))) return;
    setProcessandoId(id);
    try {
      const res = await aprovarSolicitacaoAction({ id, aprovadorNome: usuarioAtual }, accessToken);
      if (!res.ok) { toast(res.erro || 'Erro ao aprovar a solicitação.', 'error'); return; }
      await carregar();
    } finally {
      setProcessandoId(null);
    }
  };

  const rejeitar = async (id: number) => {
    const motivo = (await perguntar('Motivo da rejeição (o funcionário verá esta mensagem):'));
    if (!motivo?.trim()) return;
    setProcessandoId(id);
    try {
      const res = await rejeitarSolicitacaoAction({ id, aprovadorNome: usuarioAtual, motivoRejeicao: motivo.trim() }, accessToken);
      if (!res.ok) { toast(res.erro || 'Erro ao rejeitar a solicitação.', 'error'); return; }
      await carregar();
    } finally {
      setProcessandoId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {mostrarCalendario && <CalendarioFolgas solicitacoes={solicitacoesFiltradas} />}

      <main className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden flex flex-col">
        <div className="p-6 border-b border-line bg-surface-alt">
          <h2 className="text-base font-semibold text-title">Solicitação Folga</h2>
          <p className="text-sm text-muted">Pedidos de folga feitos pelo funcionário via WhatsApp. Aprovar abona os dias úteis do período; rejeitar só registra o status, sem mexer no ponto.</p>
        </div>

        <div className="overflow-x-auto">
          <table className={tab.tabela}>
            <thead>
              <tr className={tab.cabecalho}>
                <th className={tab.th}>Colaborador</th>
                <th className={tab.th}>Período</th>
                <th className={tab.th}>Motivo</th>
                <th className={tab.th}>Status</th>
                <th className={tab.th}>Analisado por</th>
                <th className={`${tab.th} text-right`}>Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {carregando ? (
                <tr><td colSpan={6} className="p-8 text-center text-subtle font-semibold">Carregando solicitações...</td></tr>
              ) : solicitacoesFiltradas.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-subtle font-semibold">Nenhuma solicitação de folga registrada ainda.</td></tr>
              ) : (
                solicitacoesFiltradas.map((s) => (
                  <tr key={s.id} className="hover:bg-surface-alt transition-colors">
                    <td className="p-4 font-bold text-title">{s.funcionario_nome}</td>
                    <td className="p-4 font-semibold">{formatarPeriodo(s)}</td>
                    <td className="p-4 text-xs text-muted">{s.motivo}</td>
                    <td className="p-4">
                      {s.status === 'PENDENTE' && <span className="text-[11px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded font-medium">Pendente</span>}
                      {s.status === 'APROVADA' && <span className="text-[11px] bg-green-100 text-green-700 px-2 py-0.5 rounded font-medium">Aprovada</span>}
                      {s.status === 'REJEITADA' && (
                        <span className="text-[11px] bg-red-100 text-red-600 px-2 py-0.5 rounded font-medium" title={s.motivo_rejeicao || ''}>Rejeitada</span>
                      )}
                    </td>
                    <td className="p-4 text-xs text-muted">{s.resolvido_por || '—'}</td>
                    <td className="p-4 text-right">
                      {s.status === 'PENDENTE' ? (
                        <div className="flex gap-2 justify-end">
                          <button disabled={processandoId !== null} onClick={() => aprovar(s.id)} className={botaoCls('sucesso', 'sm')}>{processandoId === s.id ? '...' : '✓ Aprovar'}</button>
                          <button disabled={processandoId !== null} onClick={() => rejeitar(s.id)} className="bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 px-3 py-2 rounded-lg text-[11px] font-bold transition-colors">{processandoId === s.id ? '...' : '✕ Rejeitar'}</button>
                        </div>
                      ) : s.status === 'REJEITADA' ? (
                        <button onClick={() => setRespostaAberta(s)} className="text-accent hover:underline font-semibold text-[11px]"><Icone emoji="👁" /> Ver resposta</button>
                      ) : <span className="text-subtle text-xs">—</span>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </main>

      {respostaAberta && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setRespostaAberta(null)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-md w-full p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-title mb-1">Resposta do RH</h2>
            <p className="text-sm text-muted mb-4">{respostaAberta.funcionario_nome} — {formatarPeriodo(respostaAberta)}</p>
            <p className="text-sm text-ink bg-surface-alt border border-line rounded-lg p-3 whitespace-pre-wrap">
              {respostaAberta.motivo_rejeicao || 'Nenhum motivo foi registrado.'}
            </p>
            <div className="flex justify-end mt-4">
              <button onClick={() => setRespostaAberta(null)} className={botaoCls('primario', 'sm')}>Fechar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
