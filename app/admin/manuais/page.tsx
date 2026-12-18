"use client";

// Hub Manuais (2026-11-23): todos os manuais do sistema num lugar só, lidos
// dentro do Rentech WEB (os documentos originais ficam no Claude, privados).
// Catálogo em ./catalogo.ts; manual restrito só aparece para quem pode abrir.
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from '@vercel/analytics/next';
import { usePageAccess } from '../../components/hooks/usePageAccess';
import { HubErro } from '../../components/ui/HubStates';
import { formatarDataBR } from '../../lib/formatadores';
import { GRUPOS, MANUAIS, podeVerManual } from './catalogo';
import { AcessoNegado, CabecalhoPagina, CarregandoPagina, botaoCls } from '../../components/ui/erp';
import { Icone } from '../../components/ui/Icone';

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export default function ManuaisHub() {
  const router = useRouter();
  const { permissaoNormalizada, authLoading, acessoNegado, erro, tentarNovamente } = usePageAccess({ rota: '/admin/manuais' });
  const [busca, setBusca] = useState('');

  // O card fica no fim do Painel: sem isso a lista abria com a rolagem da
  // página anterior (mostrando o fim). Sobe para o topo quando a lista aparece.
  useEffect(() => { if (!authLoading) window.scrollTo(0, 0); }, [authLoading]);

  const visiveis = useMemo(() => {
    const q = normalizar(busca.trim());
    return MANUAIS.filter(m => podeVerManual(m, permissaoNormalizada))
      .filter(m => !q || normalizar(`${m.titulo} ${m.descricao}`).includes(q));
  }, [busca, permissaoNormalizada]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar os Manuais." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="w-full max-w-6xl mx-auto px-4 md:px-8 pt-2 pb-8 space-y-8">
        <CabecalhoPagina titulo="Manuais" descricao="Como usar o sistema, passo a passo, com as telas reais."
          acoes={<input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar manual…" className="w-full md:w-80 h-9 text-sm px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />} />

        {GRUPOS.map(g => {
          const itens = visiveis.filter(m => m.grupo === g.grupo);
          if (!itens.length) return null;
          return (
            <section key={g.grupo}>
              <h2 className="text-xs font-semibold text-title">{g.titulo}</h2>
              <p className="text-xs text-muted mb-3">{g.descricao}</p>
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {itens.map(m => (
                  <button key={m.slug} onClick={() => router.push(`/admin/manuais/${m.slug}`)}
                    className="text-left bg-surface border border-line hover:border-accent rounded-lg p-5 shadow-sm hover:shadow-md transition-all flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-accent text-[22px]"><Icone emoji={m?.icone} /></span>
                      <span className="flex flex-wrap justify-end gap-1">
                        {!m.fonte && m.pdf && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-surface-muted text-muted">PDF</span>}
                        {m.restrito && <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200">Diretoria</span>}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-title">{m.titulo}</h3>
                    <p className="text-xs text-muted leading-relaxed flex-1">{m.descricao}</p>
                    <p className="text-[11px] font-semibold text-subtle">Atualizado em {formatarDataBR(m.atualizadoEm)}</p>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
        {!visiveis.length && <p className="text-sm text-muted">Nenhum manual encontrado para “{busca}”.</p>}
      </div>
    </div>
  );
}
