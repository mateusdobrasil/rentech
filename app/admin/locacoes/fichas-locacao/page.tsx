"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarDataBR } from '../../../lib/formatadores';
import { listarFichasLocacaoAction } from './actions';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';

// Fichas de Locação (2026-11-20): as próprias (saída/devolução feitas aqui) e
// o histórico do P2S (importado, só leitura).
interface Linha {
  id: number; numero: string; origem: 'SISTEMA' | 'P2S'; status: string; empresa_id: number; cliente: string; evento: string | null;
  os: string | null; reserva_id: number | null; saida: string | null; devolucao: string | null; inicio: string | null; fim: string | null;
  com_cliente: number | null; atrasada: boolean;
}

const fmtQtd = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

export default function FichasLocacaoPage() {
  const router = useRouter();
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [origem, setOrigem] = useState<'SISTEMA' | 'P2S' | 'TODAS'>('SISTEMA');
  const [status, setStatus] = useState<'' | 'A' | 'F'>('');
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [pagina, setPagina] = useState(0);
  const [dados, setDados] = useState<{ total: number; porPagina: number; fichas: Linha[]; indicadores: { abertasProprias: number; abertasP2s: number } } | null>(null);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => { setBuscaAplicada(busca); setPagina(0); }, 400);
    return () => clearTimeout(t);
  }, [busca]);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    let vivo = true;
    (async () => {
      setCarregando(true);
      const r = await listarFichasLocacaoAction({ origem, status, busca: buscaAplicada, pagina }, accessToken);
      if (!vivo) return;
      if (r.ok) setDados(r.info); else toast(r.erro || 'Erro ao carregar.', 'error');
      setCarregando(false);
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, origem, status, buscaAplicada, pagina]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar as Fichas de Locação." voltarPara="/admin/locacoes" />;

  const fichas = dados?.fichas || [];
  const paginas = dados ? Math.max(1, Math.ceil(dados.total / dados.porPagina)) : 1;
  const selo = (f: Linha) => {
    if (f.status === 'F') return <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-line text-muted">Finalizada</span>;
    // C = cancelada na limpeza do ensaio da Virada da Chave (2026-11-22)
    if (f.status === 'C') return <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-surface-muted text-subtle line-through">Cancelada (ensaio)</span>;
    if (f.atrasada) return <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-100 text-red-700">Atrasada</span>;
    if (f.origem === 'SISTEMA' && !f.saida) return <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-cyan-100 text-cyan-700">Aguardando saída</span>;
    return <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-violet-100 text-violet-700">Em locação</span>;
  };

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Fichas de Locação" descricao="Saídas e devoluções das OSs, trocas, extravios, prorrogação e complemento — com a OS assinada pelo cliente na tela. Inclui o histórico do P2S." /></div>
      </div>

      <div className="flex-1 p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-surface p-4 rounded-xl border border-line shadow-sm">
              <p className="text-2xl font-bold text-title">{dados ? dados.indicadores.abertasProprias : '—'}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Abertas (sistema)</p>
            </div>
            <div className="bg-surface p-4 rounded-xl border border-line shadow-sm">
              <p className="text-2xl font-bold text-title">{dados ? dados.indicadores.abertasP2s : '—'}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Abertas no P2S</p>
            </div>
            <div className="col-span-2 bg-surface p-4 rounded-xl border border-line shadow-sm text-xs text-muted leading-relaxed">
              A ficha de locação nasce da OS reservada (FR-…) na primeira saída — pela conferência da Expedição ou pelo botão na ficha de reserva. As do P2S aparecem só para consulta.
            </div>
          </div>

          <div className="bg-surface rounded-xl border border-line shadow-sm p-4 flex flex-col md:flex-row gap-3 md:items-center">
            <div className="flex rounded-lg border border-line overflow-hidden text-[11px] font-semibold">
              {([['SISTEMA', 'Do sistema'], ['P2S', 'Histórico P2S'], ['TODAS', 'Todas']] as const).map(([v, r]) => (
                <button key={v} onClick={() => { setOrigem(v); setPagina(0); }} className={`px-3 py-2 ${origem === v ? 'bg-navy text-white' : 'bg-surface text-muted hover:bg-surface-alt'}`}>{r}</button>
              ))}
            </div>
            <div className="flex rounded-lg border border-line overflow-hidden text-[11px] font-semibold">
              {([['', 'Todas'], ['A', 'Abertas'], ['F', 'Finalizadas']] as const).map(([v, r]) => (
                <button key={v || 'todas'} onClick={() => { setStatus(v); setPagina(0); }} className={`px-3 py-2 ${status === v ? 'bg-accent text-white' : 'bg-surface text-muted hover:bg-surface-alt'}`}>{r}</button>
              ))}
            </div>
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por número ou cliente..."
              className="flex-1 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
          </div>

          <div className="bg-surface rounded-xl border border-line shadow-sm overflow-hidden">
            <div className="overflow-x-auto relative min-h-[120px]">
              {carregando && <div className="absolute inset-0 bg-surface/70 flex items-center justify-center z-10"><div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin" /></div>}
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Ficha</th><th className={tab.th}>OS</th><th className={tab.th}>Cliente / evento</th><th className={tab.th}>Período</th>
                    <th className={tab.th}>Saída</th><th className={tab.th}>Devolução</th><th className={`${tab.th} text-right`}>Com o cliente</th><th className={tab.th}>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {!carregando && !fichas.length && (
                    <tr><td colSpan={8} className="p-8 text-center text-subtle font-semibold text-xs ">
                      {origem === 'SISTEMA' ? 'Nenhuma ficha de locação do sistema ainda — ela nasce na primeira saída de uma OS reservada.' : 'Nenhuma ficha encontrada.'}
                    </td></tr>
                  )}
                  {fichas.map(f => (
                    <tr key={f.id} onClick={() => router.push(`/admin/locacoes/fichas-locacao/${f.id}`)} className="border-t border-line hover:bg-surface-alt cursor-pointer">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="font-bold text-title">{f.numero}</span>
                        <span className={`ml-2 text-[11px] font-bold px-1.5 py-0.5 rounded ${corSeloEmpresa(f.empresa_id)}`}>{f.origem === 'P2S' ? 'P2S' : 'SIS'}</span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-muted">{f.os || '—'}</td>
                      <td className="px-3 py-2.5 min-w-[220px]"><p className="font-semibold">{f.cliente}</p>{f.evento && <p className="text-[11px] text-muted">{f.evento}</p>}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{f.inicio ? `${formatarDataBR(f.inicio)} a ${formatarDataBR(f.fim)}` : '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{formatarDataBR(f.saida)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{formatarDataBR(f.devolucao)}</td>
                      <td className="px-3 py-2.5 text-right font-bold">{f.com_cliente == null ? '—' : fmtQtd(f.com_cliente)}</td>
                      <td className="px-3 py-2.5">{selo(f)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {dados && dados.total > dados.porPagina && (
              <div className="flex items-center justify-between p-3 border-t border-line text-xs">
                <span className="text-muted">{dados.total.toLocaleString('pt-BR')} ficha(s) · página {pagina + 1} de {paginas}</span>
                <div className="flex gap-2">
                  <button disabled={pagina === 0} onClick={() => setPagina(p => p - 1)} className={botaoCls('secundario', 'sm')}>‹ Anterior</button>
                  <button disabled={pagina + 1 >= paginas} onClick={() => setPagina(p => p + 1)} className={botaoCls('secundario', 'sm')}>Próxima ›</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
