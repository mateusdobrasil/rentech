"use client";

import { Analytics } from "@vercel/analytics/next";
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosOp } from '../hubsCatalogo';
import { CabecalhoPagina, PaginaErp } from '../../components/ui/erp';


export default function OpHub() {
  const { perfil, loading, modulosAutorizados, erro, tentarNovamente } = useModuleAccess(modulosOp);

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  return (
    <PaginaErp>
      <Analytics />
        <CabecalhoPagina titulo="Ordens de Pagamento" descricao="Solicitação, acompanhamento, assinatura e classificação das Ordens de Pagamento." />

        <ModuleGrid modulos={modulosAutorizados} variant="button-plain" />

        <HubBackButton />
    </PaginaErp>
  );
}
