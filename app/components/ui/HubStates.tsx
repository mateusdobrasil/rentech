"use client";

import { useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabase';
import { Icone } from './Icone';

export function HubLoading() {
  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center pt-6">
      <div className="text-center">
        <div className="w-12 h-12 border-4 border-navy border-t-accent rounded-full animate-spin mx-auto mb-4"></div>
        <h2 className="text-title font-bold text-sm">Carregando módulos...</h2>
      </div>
    </div>
  );
}

export function HubErro({ mensagem, onTentarNovamente }: { mensagem: string; onTentarNovamente: () => void }) {
  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4 pt-6">
      <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full border border-red-200">
        <div className="text-5xl mb-4"><Icone emoji="⚠️" /></div>
        <h2 className="text-xl font-bold text-red-600 mb-2">Erro ao Carregar</h2>
        <p className="text-muted text-sm mb-6">{mensagem}</p>
        <button onClick={onTentarNovamente} className="bg-navy text-white px-6 py-3 rounded-lg font-semibold text-xs hover:bg-navy-hover transition-colors w-full">
          Tentar Novamente
        </button>
      </div>
    </div>
  );
}

export function HubPerfilNaoLocalizado() {
  const router = useRouter();

  const handleSair = async () => {
    await supabase.auth.signOut();
    document.cookie = 'sb-access-token=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT;';
    router.push('/login');
  };

  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4 pt-6">
      <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full border border-[#BAE6FD]">
        <div className="text-5xl mb-4"><Icone emoji="⚠️" /></div>
        <h2 className="text-xl font-bold text-title mb-2">Perfil não localizado</h2>
        <p className="text-muted text-sm mb-6">Sua conta de autenticação existe, mas seu perfil de permissões não foi encontrado no banco de dados. Contate o Administrador.</p>
        <button onClick={handleSair} className="bg-navy text-white px-6 py-3 rounded-lg font-semibold text-xs hover:bg-navy-hover transition-colors w-full">
          Voltar para Login
        </button>
      </div>
    </div>
  );
}
