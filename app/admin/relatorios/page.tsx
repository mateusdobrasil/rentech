"use client";

import { Analytics } from "@vercel/analytics/next";
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosRelatorios } from '../hubsCatalogo';


export default function RelatoriosHub() {
  const { perfil, loading, modulosAutorizados, erro, tentarNovamente } = useModuleAccess(modulosRelatorios);
  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;
  return (
    <div className="min-h-screen bg-[#F0F4F8] font-sans pt-12 px-4">
      <Analytics />
      <div className="max-w-6xl mx-auto">
        <div className="mb-10">
          <h1 className="text-3xl font-black text-[#0C1D4D] uppercase tracking-tight">Relatórios</h1>
          <p className="text-[#64748B] font-medium">Vendas, clientes, eventos, comissão, faturamento, financeiro, equipamentos, ocupação, sublocação, avarias e notas fiscais — com filtros por período e empresa, Excel e PDF. O histórico do P2S completa os anos anteriores conforme a carga avança.</p>
        </div>
        <ModuleGrid modulos={modulosAutorizados} variant="button-plain" />
        <HubBackButton />
      </div>
    </div>
  );
}
