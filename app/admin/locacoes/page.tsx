"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { painelLocacoesAction } from './actions-dashboard';
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosLocacoes } from '../hubsCatalogo';
import { CabecalhoPagina, Indicador, Indicadores, PaginaErp } from '../../components/ui/erp';

interface PainelLocacoes {
  fichasEmAndamento: number;
  fichasProximos7Dias: number;
  orcamentosAbertos: number;
  valorOrcamentosAbertos: number;
  reservasProximos7Dias: number;
}


export default function LocacoesHub() {
  const router = useRouter();
  const { perfil, loading, modulosAutorizados, accessToken, erro, tentarNovamente } = useModuleAccess(modulosLocacoes);
  const [painel, setPainel] = useState<PainelLocacoes | null>(null);
  const [painelLoading, setPainelLoading] = useState(true);

  useEffect(() => {
    if (!perfil) return;
    setPainelLoading(true);
    painelLocacoesAction(accessToken).then(res => {
      if (res.ok) setPainel(res.info);
      setPainelLoading(false);
    });
  }, [perfil, accessToken]);

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  return (
    <PaginaErp>
      <Analytics />
        <CabecalhoPagina titulo="Locações" descricao="Fichas de reserva e de locação, orçamentos, disponibilidade e tabelas de preço." />

        {/* PAINEL — cada cartão só aparece se o usuário tem acesso ao módulo
            correspondente, e leva direto pra lá ao clicar. */}
        {(() => {
          const linksAutorizados = new Set(modulosAutorizados.map(m => m.link));
          const cartoes: { chave: string; titulo: string; icone: string; valor: string; destaque: boolean; link: string; sub?: string }[] = [];

          if (linksAutorizados.has('/admin/locacoes/reservas')) {
            cartoes.push({
              chave: 'orcamentos', titulo: 'Orçamentos em Aberto', icone: '📝',
              valor: painelLoading ? '—' : `${painel?.orcamentosAbertos ?? 0}`,
              sub: painelLoading ? '' : (painel?.valorOrcamentosAbertos ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
              destaque: false, link: '/admin/locacoes/reservas'
            });
            cartoes.push({
              chave: 'reservas7', titulo: 'Reservas em 7 Dias', icone: '📦',
              valor: painelLoading ? '—' : `${painel?.reservasProximos7Dias ?? 0}`,
              sub: 'reservadas com início na próxima semana',
              destaque: (painel?.reservasProximos7Dias ?? 0) > 0, link: '/admin/locacoes/reservas'
            });
          }

          if (linksAutorizados.has('/admin/locacoes/reservas')) {
            cartoes.push({
              chave: 'andamento', titulo: 'Em Andamento', icone: '🎬',
              valor: painelLoading ? '—' : `${painel?.fichasEmAndamento ?? 0}`,
              sub: 'fichas com evento acontecendo hoje',
              destaque: false, link: '/admin/locacoes/reservas'
            });
            cartoes.push({
              chave: 'proximas', titulo: 'Começam em 7 Dias', icone: '📅',
              valor: painelLoading ? '—' : `${painel?.fichasProximos7Dias ?? 0}`,
              sub: 'fichas com início na próxima semana',
              destaque: (painel?.fichasProximos7Dias ?? 0) > 0, link: '/admin/locacoes/reservas'
            });
          }

          if (cartoes.length === 0) return null;

          return (
            <Indicadores colunas={4}>
              {cartoes.map(c => (
                <Indicador
                  key={c.chave}
                  rotulo={c.titulo}
                  icone={c.icone}
                  valor={c.valor}
                  sub={c.sub}
                  tom={c.destaque ? 'alerta' : 'padrao'}
                  onClick={() => router.push(c.link)}
                />
              ))}
            </Indicadores>
          );
        })()}

        <ModuleGrid modulos={modulosAutorizados} variant="button-plain" />

        <HubBackButton />
    </PaginaErp>
  );
}
