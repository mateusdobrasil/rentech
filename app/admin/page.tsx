"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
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
    <div className="min-h-screen bg-[#F0F4F8] font-sans text-[#0A2A4A] flex flex-col pt-24 pb-12">
      <Analytics />
      
      <div className="container mx-auto px-4 mt-6 mb-10 max-w-6xl">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6 border-b border-[#E2E8F0] pb-8">
          <div>
            <h1 className="text-3xl md:text-4xl font-black text-[#0C1D4D] tracking-tight mb-2">
              Bem-vindo ao Ecossistema, <span className="text-[#336699]">{perfil.nome.split(' ')[0]}</span>.
            </h1>
            <p className="text-[#64748B] font-medium text-sm md:text-base">
              Selecione abaixo o módulo que deseja acessar. Suas ferramentas foram liberadas conforme o seu nível de acesso.
            </p>
          </div>
          
          <div className="bg-white px-5 py-3 rounded-xl shadow-sm border border-[#E2E8F0] text-left md:text-right min-w-[200px]">
            <span className="block text-[10px] text-[#94A3B8] font-bold tracking-widest uppercase mb-1">Seu Nível de Acesso</span>
            <strong className="block text-sm text-[#336699] font-black uppercase tracking-wider" title={`Cargo Registado: ${perfil.permissao}`}>
              {perfil.permissaoNormalizada}
            </strong>
            <Link href="/admin/conta" className="inline-block mt-2 text-[10px] font-black text-[#64748B] hover:text-[#336699] uppercase tracking-widest transition-colors">
              ⚙️ Minha Conta
            </Link>
            <span title="Versão do sistema" className="block mt-1 text-[9px] text-[#CBD5E1] font-bold tracking-widest">
              v{VERSAO_APP}
            </span>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 max-w-6xl">
        <ModuleGrid
          modulos={modulosComBadge}
          variant="link-icon"
          emptyWrapsGrid={false}
          emptyState={
            <div className="bg-white p-10 rounded-2xl border border-dashed border-[#CBD5E1] text-center">
              <span className="text-4xl mb-4 block">🚫</span>
              <h3 className="text-lg font-black text-[#0C1D4D] uppercase tracking-wider mb-2">Acesso Restrito</h3>
              <p className="text-[#64748B] text-sm">Você não possui permissão para visualizar nenhum módulo ativo neste momento.</p>
            </div>
          }
        />
      </div>

    </div>
  );
}