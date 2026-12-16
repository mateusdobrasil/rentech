"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { painelOperacionalAction } from './actions/actions-dashboard';
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import { CabecalhoPagina, Indicador, Indicadores, PaginaErp } from '../../components/ui/erp';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosOperacional } from '../hubsCatalogo';

interface PainelOperacional {
  documentosVencidos: number;
  documentosVencendo: number;
  checklistsVeiculosAbertos: number;
  folgasPendentes: number;
  multasDebitosAbertos: number;
  multasDebitosValor: number;
  multasDebitosVencidos: number;
}


export default function OperacionalHub() {
  const router = useRouter();
  const { perfil, loading, modulosAutorizados, accessToken, erro, tentarNovamente } = useModuleAccess(modulosOperacional);
  const [painel, setPainel] = useState<PainelOperacional | null>(null);
  const [painelLoading, setPainelLoading] = useState(true);

  // Painel de pendências: carrega só depois do perfil liberado, em paralelo
  // com a renderização dos módulos (não bloqueia o hub).
  useEffect(() => {
    if (!perfil) return;
    setPainelLoading(true);
    painelOperacionalAction(accessToken).then(res => {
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
        <CabecalhoPagina titulo="Operacional" descricao="Frota, multas e débitos, escala de trabalho, registro de ponto e relatórios." />

        {/* PAINEL DE PENDÊNCIAS — cada cartão só aparece se o usuário tem acesso
            ao módulo correspondente, e leva direto pra lá ao clicar. */}
        {(() => {
          const linksAutorizados = new Set(modulosAutorizados.map(m => m.link));
          const cartoes: { chave: string; titulo: string; icone: string; valor: string; destaque: boolean; link: string; sub?: string }[] = [];

          if (linksAutorizados.has('/admin/operacional/frota')) {
            const vencidos = painel?.documentosVencidos ?? 0;
            const vencendo = painel?.documentosVencendo ?? 0;
            cartoes.push({
              chave: 'documentos', titulo: 'Documentos da Frota', icone: '📁',
              valor: painelLoading ? '—' : `${vencidos}`,
              sub: painelLoading ? 'carregando...' : `${vencidos} vencido(s) · ${vencendo} a vencer (30d)`,
              destaque: vencidos > 0, link: '/admin/operacional/frota'
            });
            cartoes.push({
              chave: 'checklist_veiculos', titulo: 'Checklist de Veículos', icone: '🚚',
              valor: painelLoading ? '—' : `${painel?.checklistsVeiculosAbertos ?? 0}`,
              sub: 'em rota (saída sem retorno)',
              destaque: false, link: '/admin/operacional/frota'
            });
          }
          if (linksAutorizados.has('/admin/operacional/multas')) {
            const vencidas = painel?.multasDebitosVencidos ?? 0;
            cartoes.push({
              chave: 'multas', titulo: 'Multas e Débitos', icone: '🚨',
              valor: painelLoading ? '—' : `${painel?.multasDebitosAbertos ?? 0}`,
              sub: painelLoading ? 'carregando...' : `${(painel?.multasDebitosValor ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} em aberto · ${vencidas} vencido(s)`,
              destaque: vencidas > 0, link: '/admin/operacional/multas'
            });
          }
          if (linksAutorizados.has('/admin/operacional/registro-ponto')) {
            cartoes.push({
              chave: 'folgas', titulo: 'Solicitações de Folga', icone: '🏖️',
              valor: painelLoading ? '—' : `${painel?.folgasPendentes ?? 0}`,
              sub: 'pendentes via WhatsApp',
              destaque: (painel?.folgasPendentes ?? 0) > 0, link: '/admin/operacional/registro-ponto'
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
                  tom={c.destaque ? 'perigo' : 'padrao'}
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
