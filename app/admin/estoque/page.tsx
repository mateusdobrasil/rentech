"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { painelEstoqueAction } from './actions/actions-dashboard';
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosEstoque } from '../hubsCatalogo';
import { CabecalhoPagina, Indicador, Indicadores, PaginaErp } from '../../components/ui/erp';

interface PainelEstoque {
  expedicoesAbertas: number;
}


export default function EstoqueHub() {
  const router = useRouter();
  const { perfil, loading, modulosAutorizados, accessToken, erro, tentarNovamente } = useModuleAccess(modulosEstoque);
  const [painel, setPainel] = useState<PainelEstoque | null>(null);
  const [painelLoading, setPainelLoading] = useState(true);

  // Painel de pendências: carrega só depois do perfil liberado, em paralelo
  // com a renderização dos módulos (não bloqueia o hub).
  useEffect(() => {
    if (!perfil) return;
    setPainelLoading(true);
    painelEstoqueAction(accessToken).then(res => {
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
        <CabecalhoPagina titulo="Estoque" descricao="Controle de estoque, expedição, produtos e marcas." />

        {/* PAINEL DE PENDÊNCIAS — cada cartão só aparece se o usuário tem acesso
            ao módulo correspondente, e leva direto pra lá ao clicar. */}
        {(() => {
          const linksAutorizados = new Set(modulosAutorizados.map(m => m.link));
          const cartoes: { chave: string; titulo: string; icone: string; valor: string; destaque: boolean; link: string; sub?: string }[] = [];

          if (linksAutorizados.has('/admin/estoque/expedicao')) {
            cartoes.push({
              chave: 'expedicoes', titulo: 'Expedições em Aberto', icone: '✅',
              valor: painelLoading ? '—' : `${painel?.expedicoesAbertas ?? 0}`,
              sub: 'aguardando devolução/finalização',
              destaque: (painel?.expedicoesAbertas ?? 0) > 0, link: '/admin/estoque/expedicao'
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
