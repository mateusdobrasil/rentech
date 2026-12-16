"use client";

import { Analytics } from "@vercel/analytics/next";
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosRelatorios } from '../hubsCatalogo';
import { CabecalhoPagina, PaginaErp } from '../../components/ui/erp';


export default function RelatoriosHub() {
  const { perfil, loading, modulosAutorizados, erro, tentarNovamente } = useModuleAccess(modulosRelatorios);
  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;
  return (
    <PaginaErp>
      <Analytics />
        <CabecalhoPagina titulo="Relatórios" descricao={<>Vendas, clientes, eventos, comissão, faturamento, financeiro, equipamentos, ocupação, sublocação, avarias e notas fiscais — com filtros por período e empresa, Excel e PDF. O histórico do P2S completa os anos anteriores conforme a carga avança.</>} />
        <ModuleGrid modulos={modulosAutorizados} variant="button-plain" />
        <HubBackButton />
    </PaginaErp>
  );
}
