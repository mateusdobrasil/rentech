"use client";

import { Analytics } from "@vercel/analytics/next";
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosParametros } from '../hubsCatalogo';
import { CabecalhoPagina, PaginaErp } from '../../components/ui/erp';


export default function ParametrosHub() {
  const { perfil, loading, modulosAutorizados, erro, tentarNovamente } = useModuleAccess(modulosParametros);

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  return (
    <PaginaErp>
      <Analytics />
        <CabecalhoPagina titulo="Parâmetros do Sistema" descricao="Configurações centrais: acessos, integrações, conteúdo do site, agendamentos, empresas do grupo, histórico do P2S, virada da chave e auditoria." />

        <ModuleGrid modulos={modulosAutorizados} variant="button-icon" />

        <HubBackButton />
    </PaginaErp>
  );
}
