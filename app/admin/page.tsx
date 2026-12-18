"use client";

import { useEffect, useState } from 'react';
import { contadoresSuporteAction } from './suporte/actions';
import { Analytics } from "@vercel/analytics/next";
import { useModuleAccess } from '../components/hooks/useModuleAccess';
import ModuleGrid from '../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../components/ui/HubStates';
import { VERSAO_APP } from '../lib/versaoApp';
import { MODULOS_SISTEMA } from './hubsCatalogo';


export default function HubAdministrativo() {
  const { perfil, loading, modulosAutorizados, accessToken, erro, tentarNovamente } = useModuleAccess(MODULOS_SISTEMA);
  const [badgeSuporte, setBadgeSuporte] = useState(0);
  const temSuporte = modulosAutorizados.some(m => m.link === '/admin/suporte');

  // Selo no card de Suporte: chamados com novidade + fila sem responsável.
  useEffect(() => {
    if (!temSuporte || !accessToken) return;
    contadoresSuporteAction(accessToken).then(r => setBadgeSuporte(r.info?.total || 0)).catch(() => {});
  }, [temSuporte, accessToken]);

  const modulosComBadge = modulosAutorizados.map(m => (m.link === '/admin/suporte' ? { ...m, badge: badgeSuporte } : m));

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  return (
    <div className="min-h-screen bg-canvas text-ink pt-6 pb-12">
      <Analytics />

      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <div className="mb-6 flex flex-col justify-between gap-4 border-b border-line pb-6 md:flex-row md:items-end">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-title">
              Olá, {perfil.nome.split(' ')[0]}
            </h1>
            <p className="mt-1 text-sm text-muted">
              Escolha um módulo abaixo ou use o menu lateral. Os módulos seguem o seu nível de acesso.
            </p>
          </div>

          <div className="flex items-center gap-3 text-[13px] text-muted">
            <span className="rounded-md border border-line bg-surface px-2.5 py-1" title={`Cargo registrado: ${perfil.permissao}`}>
              Nível: <strong className="font-semibold text-title">{perfil.permissaoNormalizada}</strong>
            </span>
            <span title="Versão do sistema" className="text-subtle">v{VERSAO_APP}</span>
          </div>
        </div>

        <ModuleGrid
          modulos={modulosComBadge}
          variant="link-icon"
          emptyWrapsGrid={false}
          emptyState={
            <div className="rounded-xl border border-dashed border-line-strong bg-surface p-10 text-center">
              <h3 className="mb-1 text-base font-semibold text-title">Acesso restrito</h3>
              <p className="text-sm text-muted">Você não possui permissão para visualizar nenhum módulo ativo neste momento.</p>
            </div>
          }
        />
      </div>
    </div>
  );
}
