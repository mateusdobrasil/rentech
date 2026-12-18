"use client";

// Eventos/Feiras — cadastro próprio. Desde 2026-12-16 os eventos são criados
// só aqui: a sincronização com o P2S (botão, planilha e rotina) foi desligada,
// com o histórico já importado. O local do evento vem de Locais de Eventos
// (/admin/comercial/locais-eventos).
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { supabase } from '../../../lib/supabase';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import FormEvento from './FormEvento';
import { AcessoNegado, BarraFiltros, botaoCls, CabecalhoPagina, Card, CarregandoPagina, cls, PaginaErp, tab, Vazio } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface EventoGrid {
  id: string;
  data_inicial: string | null;
  data_final: string | null;
  nome: string;
  local: string | null;
  local_id: string | null;
  status: string | null;
  colaborador_responsavel: string | null;
}

const STATUS_DISPONIVEIS = ['Futuro', 'Em Execução', 'Finalizado'];
const TAMANHO_PAGINA = 50;

const formatarDataBR = (iso: string | null): string => {
  if (!iso) return '—';
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
};

export default function EventosFeirasPage() {
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [eventosGrid, setEventosGrid] = useState<EventoGrid[]>([]);
  const [gridLoading, setGridLoading] = useState(false);
  const [gridErro, setGridErro] = useState('');
  const [filtroTexto, setFiltroTexto] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [pagina, setPagina] = useState(0);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [refreshGrid, setRefreshGrid] = useState(0);
  const [formEventoAberto, setFormEventoAberto] = useState(false);
  const [eventoForm, setEventoForm] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    const handle = setTimeout(async () => {
      setGridLoading(true);
      setGridErro('');
      let query = supabase
        .from('eventos_feiras')
        .select('id, data_inicial, data_final, nome, local, local_id, status, colaborador_responsavel', { count: 'exact' })
        .order('data_inicial', { ascending: false, nullsFirst: false })
        .range(pagina * TAMANHO_PAGINA, pagina * TAMANHO_PAGINA + TAMANHO_PAGINA - 1);
      if (filtroStatus) query = query.eq('status', filtroStatus);
      if (filtroTexto.trim()) {
        const termo = `%${filtroTexto.trim().replace(/[%,()]/g, ' ')}%`;
        query = query.or(`nome.ilike.${termo},local.ilike.${termo}`);
      }
      const { data, error, count } = await query;
      if (error) { setGridErro(error.message); setEventosGrid([]); }
      else { setEventosGrid((data || []) as EventoGrid[]); setTotalRegistros(count || 0); }
      setGridLoading(false);
    }, 300);
    return () => clearTimeout(handle);
  }, [authLoading, acessoNegado, pagina, filtroStatus, filtroTexto, refreshGrid]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Eventos/Feiras." voltarPara="/admin/comercial" />;

  const paginas = Math.max(1, Math.ceil(totalRegistros / TAMANHO_PAGINA));
  return (
    <PaginaErp>
      <Analytics />
      <CabecalhoPagina titulo="Eventos/Feiras"
        descricao="Cadastro de eventos e feiras. O local vem de Locais de Eventos; o status (Futuro, Em Execução, Finalizado) segue as datas sozinho."
        acoes={<>
          <Link href="/admin/comercial/locais-eventos" className={botaoCls('secundario', 'sm')}><Icone emoji="📍" /> Locais de Eventos</Link>
          <button onClick={() => { setEventoForm(null); setFormEventoAberto(true); }} className={botaoCls('primario', 'sm')}>+ Novo evento</button>
        </>} />

      <Card semPadding>
        <div className="border-b border-line p-4">
          <BarraFiltros acoes={<span className="text-xs text-muted">{totalRegistros} registro(s)</span>}>
            <input type="text" value={filtroTexto} onChange={(e) => { setFiltroTexto(e.target.value); setPagina(0); }}
              placeholder="Buscar por nome do evento ou local..." className={`${cls.filtro} w-80 max-w-full`} />
            <select value={filtroStatus} onChange={(e) => { setFiltroStatus(e.target.value); setPagina(0); }} className={cls.filtro}>
              <option value="">Todos os status</option>
              {STATUS_DISPONIVEIS.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </BarraFiltros>
        </div>
        {gridErro && <p className="px-4 pt-3 text-sm font-medium text-red-600"><Icone emoji="⚠" /> {gridErro}</p>}
        <div className={`${tab.rolagem} relative min-h-[120px]`}>
          {gridLoading && <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface/60"><div className="h-7 w-7 animate-spin rounded-full border-4 border-line border-t-accent" /></div>}
          <table className={tab.tabela}>
            <thead><tr className={tab.cabecalho}>
              <th className={tab.th}>Nome</th><th className={tab.th}>Data Inicial</th><th className={tab.th}>Data Final</th>
              <th className={tab.th}>Local</th><th className={tab.th}>Status</th><th className={tab.th}>Responsável</th>
            </tr></thead>
            <tbody>
              {eventosGrid.map((ev) => (
                <tr key={ev.id} className={`${tab.linha} cursor-pointer`} onClick={() => { setEventoForm(ev.id); setFormEventoAberto(true); }}>
                  <td className={`${tab.td} font-medium text-ink`}>{ev.nome}</td>
                  <td className={`${tab.td} whitespace-nowrap`}>{formatarDataBR(ev.data_inicial)}</td>
                  <td className={`${tab.td} whitespace-nowrap`}>{formatarDataBR(ev.data_final)}</td>
                  <td className={tab.td}>{ev.local ? <span title={ev.local_id ? 'Local cadastrado' : 'Local sem cadastro (texto antigo): abra o evento e escolha o local'}>{ev.local}{!ev.local_id && <span className="text-amber-600"> *</span>}</span> : '—'}</td>
                  <td className={tab.td}>{ev.status || '—'}</td>
                  <td className={tab.td}>{ev.colaborador_responsavel || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!gridLoading && !eventosGrid.length && <Vazio>Nenhum evento encontrado.</Vazio>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
          <button onClick={() => setPagina(p => Math.max(0, p - 1))} disabled={pagina === 0 || gridLoading} className={botaoCls('secundario', 'sm')}>Anterior</button>
          <span className="text-xs text-muted">Página {totalRegistros === 0 ? 0 : pagina + 1} de {paginas} · <span className="text-amber-600">*</span> local sem cadastro</span>
          <button onClick={() => setPagina(p => p + 1)} disabled={(pagina + 1) * TAMANHO_PAGINA >= totalRegistros || gridLoading} className={botaoCls('secundario', 'sm')}>Próxima</button>
        </div>
      </Card>

      {formEventoAberto && (
        <FormEvento
          key={eventoForm ?? "novo"}
          eventoId={eventoForm}
          accessToken={accessToken}
          onClose={() => setFormEventoAberto(false)}
          onSalvo={() => { setFormEventoAberto(false); setRefreshGrid(v => v + 1); }}
          onAbrirEvento={(id) => setEventoForm(id)}
        />
      )}
    </PaginaErp>
  );
}
