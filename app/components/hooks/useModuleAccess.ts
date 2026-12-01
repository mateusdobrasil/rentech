"use client";

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { supabase } from '../../lib/supabase';
import { normalizarPermissao } from '../../lib/permissoes';
import type { ModuloCard } from '../ui/ModuleGrid';
import { ordenarModulos } from '../../lib/ordemHubs';

export interface PerfilUsuario {
  nome: string;
  email: string;
  permissao: string;
  permissaoNormalizada?: string;
}

export function useModuleAccess(modulos: ModuloCard[]) {
  const router = useRouter();
  // Ordem dos cartões salva para este hub (Parâmetros → Permissões → Ordem dos
  // Hubs, tabela parametros_hub_ordem). Sem ordem salva — ou sem a tabela —
  // vale a ordem da lista do hub (app/admin/hubsCatalogo.ts).
  const hub = usePathname();
  const [ordemHub, setOrdemHub] = useState<Record<string, number>>({});
  const [perfil, setPerfil] = useState<PerfilUsuario | null>(null);
  const [mapaPermissoes, setMapaPermissoes] = useState<Record<string, string[]>>({});
  const [accessToken, setAccessToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    const carregarAcesso = async () => {
      setLoading(true);
      setErro(null);

      const { data: { session } } = await supabase.auth.getSession();

      if (!session) {
        router.push('/login');
        return;
      }

      setAccessToken(session.access_token);

      const [perfilRes, permissoesRes, ordemRes] = await Promise.all([
        supabase.from('perfis_usuarios').select('nome, email, permissao').eq('id', session.user.id).single(),
        supabase.from('parametros_paginas_permissoes').select('endereco_route, permissoes_permitidas')
          .in('endereco_route', modulos.map(m => m.link)),
        supabase.from('parametros_hub_ordem').select('endereco_route, ordem').eq('hub', hub),
      ]);
      // erro aqui (tabela ainda não criada) só mantém a ordem padrão
      const ordem: Record<string, number> = {};
      if (!ordemRes.error) (ordemRes.data || []).forEach(r => { ordem[r.endereco_route] = r.ordem; });
      setOrdemHub(ordem);

      if (permissoesRes.error) {
        console.error("Erro ao buscar permissões das rotas:", permissoesRes.error);
        setErro('Não foi possível carregar suas permissões. Verifique sua conexão e tente novamente.');
        setLoading(false);
        return;
      }
      const mapa: Record<string, string[]> = {};
      (permissoesRes.data || []).forEach(r => { mapa[r.endereco_route] = r.permissoes_permitidas || []; });
      setMapaPermissoes(mapa);

      if (perfilRes.error) {
        console.error("Erro ao buscar perfil do usuário:", perfilRes.error);
        setErro('Não foi possível carregar seu perfil. Verifique sua conexão e tente novamente.');
        setLoading(false);
        return;
      }

      if (perfilRes.data) {
        setPerfil({
          ...perfilRes.data,
          permissaoNormalizada: normalizarPermissao(perfilRes.data.permissao)
        });
      } else {
        console.error("Perfil não encontrado no banco de dados.");
      }
      setLoading(false);
    };

    carregarAcesso();
    // `modulos` é uma constante de módulo em cada página-hub (referência estável
    // entre renders) — não entra nas deps pra não recriar o efeito à toa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, tentativa]);

  const modulosAutorizados = perfil
    ? ordenarModulos(modulos, ordemHub).filter(m => (mapaPermissoes[m.link] || []).includes(perfil.permissaoNormalizada!))
    : [];

  const tentarNovamente = () => setTentativa(t => t + 1);

  return { perfil, loading, modulosAutorizados, accessToken, erro, tentarNovamente };
}
