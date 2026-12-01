"use client";

import { Analytics } from "@vercel/analytics/next";
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosParametros } from '../hubsCatalogo';


export default function ParametrosHub() {
  const { perfil, loading, modulosAutorizados, erro, tentarNovamente } = useModuleAccess(modulosParametros);

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  return (
    <div className="min-h-screen bg-[#F0F4F8] font-sans pt-12 px-4">
      <Analytics />
      <div className="max-w-6xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl font-black text-[#0C1D4D] uppercase tracking-tight">Parâmetros do Sistema</h1>
          <p className="text-[#64748B] font-medium">Configurações centrais: acessos, integrações, conteúdo do site, agendamentos, empresas do grupo e auditoria.</p>
        </div>

        <ModuleGrid modulos={modulosAutorizados} variant="button-icon" />

        <HubBackButton />
      </div>
    </div>
  );
}
