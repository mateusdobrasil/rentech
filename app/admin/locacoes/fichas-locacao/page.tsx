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
import { AcessoNegado, Aviso, BarraFiltros, Botao, CabecalhoPagina, Card, Carregando, CarregandoPagina, ChipFiltro, cls, Indicador, Indicadores, PaginaErp, Selo, tab, Vazio } from '../../../components/ui/erp';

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
    if (f.status === 'F') return <Selo>Finalizada</Selo>;
    // C = cancelada na limpeza do ensaio da Virada da Chave (2026-11-22)
    if (f.status === 'C') return <Selo className="line-through">Cancelada (ensaio)</Selo>;
    if (f.atrasada) return <Selo tom="perigo">Atrasada</Selo>;
    if (f.origem === 'SISTEMA' && !f.saida) return <Selo tom="info">Aguardando saída</Selo>;
    return <Selo tom="roxo">Em locação</Selo>;
  };

  return (
    <PaginaErp>
      <Analytics />
      <CabecalhoPagina titulo="Fichas de Locação" descricao="Saídas e devoluções das OSs, trocas, extravios, prorrogação e complemento — com a OS assinada pelo cliente na tela. Inclui o histórico do P2S." />

      <Indicadores>
        <Indicador rotulo="Abertas (sistema)" valor={dados ? dados.indicadores.abertasProprias : '—'} icone="📋" />
        <Indicador rotulo="Abertas no P2S" valor={dados ? dados.indicadores.abertasP2s : '—'} icone="🗂️" />
        <div className="col-span-2 md:col-span-1 lg:col-span-2">
          <Aviso tom="neutro" className="h-full">
            A ficha de locação nasce da OS reservada (FR-…) na primeira saída — pela conferência da Expedição ou pelo botão na ficha de reserva. As do P2S aparecem só para consulta.
          </Aviso>
        </div>
      </Indicadores>

      <Card semPadding>
        <div className="border-b border-line p-4">
          <BarraFiltros>
            {([['SISTEMA', 'Do sistema'], ['P2S', 'Histórico P2S'], ['TODAS', 'Todas']] as const).map(([v, r]) => (
              <ChipFiltro key={v} ativo={origem === v} onClick={() => { setOrigem(v); setPagina(0); }}>{r}</ChipFiltro>
            ))}
            <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
            {([['', 'Todas'], ['A', 'Abertas'], ['F', 'Finalizadas']] as const).map(([v, r]) => (
              <ChipFiltro key={v || 'todas'} ativo={status === v} onClick={() => { setStatus(v); setPagina(0); }}>{r}</ChipFiltro>
            ))}
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Número ou cliente…" className={`${cls.filtro} w-full sm:ml-auto sm:w-72`} />
          </BarraFiltros>
        </div>

        {carregando && !fichas.length ? <Carregando /> : !fichas.length ? (
          <Vazio icone="📭">
            {origem === 'SISTEMA' ? 'Nenhuma ficha de locação do sistema ainda — ela nasce na primeira saída de uma OS reservada.' : 'Nenhuma ficha encontrada.'}
          </Vazio>
        ) : (
          <div className={`${tab.rolagem} ${carregando ? 'opacity-60' : ''}`}>
            <table className={tab.tabela}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={tab.th}>Ficha</th><th className={tab.th}>OS</th><th className={tab.th}>Cliente / evento</th><th className={tab.th}>Período</th>
                  <th className={tab.th}>Saída</th><th className={tab.th}>Devolução</th><th className={`${tab.th} text-right`}>Com o cliente</th><th className={tab.th}>Situação</th>
                </tr>
              </thead>
              <tbody>
                {fichas.map(f => (
                  <tr key={f.id} onClick={() => router.push(`/admin/locacoes/fichas-locacao/${f.id}`)} className={`${tab.linha} cursor-pointer`}>
                    <td className={`${tab.td} whitespace-nowrap`}>
                      <span className="font-semibold text-title">{f.numero}</span>
                      <span className={`ml-2 rounded px-1.5 py-0.5 text-[11px] font-medium ${corSeloEmpresa(f.empresa_id)}`}>{f.origem === 'P2S' ? 'P2S' : 'SIS'}</span>
                    </td>
                    <td className={`${tab.td} whitespace-nowrap text-muted`}>{f.os || '—'}</td>
                    <td className={`${tab.td} min-w-[220px]`}><p className="font-medium text-ink">{f.cliente}</p>{f.evento && <p className="text-[12px] text-muted">{f.evento}</p>}</td>
                    <td className={`${tab.td} whitespace-nowrap`}>{f.inicio ? `${formatarDataBR(f.inicio)} a ${formatarDataBR(f.fim)}` : '—'}</td>
                    <td className={`${tab.td} whitespace-nowrap`}>{formatarDataBR(f.saida)}</td>
                    <td className={`${tab.td} whitespace-nowrap`}>{formatarDataBR(f.devolucao)}</td>
                    <td className={`${tab.td} ${tab.num} font-semibold`}>{f.com_cliente == null ? '—' : fmtQtd(f.com_cliente)}</td>
                    <td className={tab.td}>{selo(f)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {dados && dados.total > dados.porPagina && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
            <span className="text-[12px] font-medium text-muted">{dados.total.toLocaleString('pt-BR')} ficha(s) · página {pagina + 1} de {paginas}</span>
            <div className="flex gap-2">
              <Botao tamanho="sm" disabled={pagina === 0} onClick={() => setPagina(p => p - 1)}>‹ Anterior</Botao>
              <Botao tamanho="sm" disabled={pagina + 1 >= paginas} onClick={() => setPagina(p => p + 1)}>Próxima ›</Botao>
            </div>
          </div>
        )}
      </Card>
    </PaginaErp>
  );
}
