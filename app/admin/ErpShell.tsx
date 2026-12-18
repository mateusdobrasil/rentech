"use client";

// app/admin/ErpShell.tsx
// Layout do ERP no /admin (padrão visual de 2026-12-15): menu lateral com as
// áreas do sistema e as telas de cada hub + barra do topo com a trilha de
// navegação, o usuário e o Sair. Os hubs continuam existindo (o nome da área
// no menu leva até eles); o menu só encurta o caminho.
//
// O que aparece no menu segue as MESMAS regras dos hubs: os cartões de
// app/admin/hubsCatalogo.ts, filtrados por parametros_paginas_permissoes e
// ordenados por parametros_hub_ordem (Parâmetros → Permissões).
//
// Tamanho do menu (aberto/recolhido) fica no navegador (rentech_menu_recolhido)
// e vira a classe html.menu-recolhido antes da pintura (script de app/layout.tsx).
// No app mobile (WebView) o menu e a barra somem — ver html.app-mobile no
// app/globals.css.

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { normalizarPermissao } from '../lib/permissoes';
import { ordenarModulos } from '../lib/ordemHubs';
import { HUBS, MODULOS_SISTEMA } from './hubsCatalogo';
import type { ModuloCard } from '../components/ui/ModuleGrid';
import { contadoresSuporteAction } from './suporte/actions';
import { Icone } from '../components/ui/Icone';
import logoPB from '../imgs/logo_pb.png';

const CHAVE_MENU_RECOLHIDO = 'rentech_menu_recolhido';

// Menu recolhido = classe html.menu-recolhido (marcada antes da pintura pelo
// script de app/layout.tsx). Lido como "loja externa" para o React acompanhar.
const ouvintesMenu = new Set<() => void>();
const lerRecolhido = () => document.documentElement.classList.contains('menu-recolhido');
function assinarRecolhido(fn: () => void) {
  ouvintesMenu.add(fn);
  return () => { ouvintesMenu.delete(fn); };
}

interface ItemMenu {
  titulo: string;
  icone: string;
  link: string;
  filhos: ModuloCard[];
}

interface Perfil {
  nome: string;
  permissao: string;
}

// Rota mais específica do catálogo que contém o caminho atual.
function casaRota(pathname: string, link: string) {
  return pathname === link || pathname.startsWith(link + '/');
}

export default function ErpShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [permissoes, setPermissoes] = useState<Record<string, string[]>>({});
  const [ordem, setOrdem] = useState<Record<string, Record<string, number>>>({});
  const [badgeSuporte, setBadgeSuporte] = useState(0);
  // Área expandida no menu: o que o usuário abriu/fechou; sem escolha, fica
  // aberta só a área da tela atual.
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const [menuMobile, setMenuMobile] = useState(false);
  const recolhido = useSyncExternalStore(assinarRecolhido, lerRecolhido, () => false);

  useEffect(() => {
    let ativo = true;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || !ativo) return;
      const links = Array.from(new Set([
        ...MODULOS_SISTEMA.map(m => m.link),
        ...HUBS.flatMap(h => h.modulos.map(m => m.link)),
      ]));
      const [perfilRes, permRes, ordemRes] = await Promise.all([
        supabase.from('perfis_usuarios').select('nome, permissao').eq('id', session.user.id).single(),
        supabase.from('parametros_paginas_permissoes').select('endereco_route, permissoes_permitidas').in('endereco_route', links),
        supabase.from('parametros_hub_ordem').select('hub, endereco_route, ordem'),
      ]);
      if (!ativo) return;
      if (perfilRes.data) setPerfil(perfilRes.data);
      const mapa: Record<string, string[]> = {};
      (permRes.data || []).forEach(r => { mapa[r.endereco_route] = r.permissoes_permitidas || []; });
      setPermissoes(mapa);
      // sem a tabela de ordem, fica a ordem do catálogo
      const ord: Record<string, Record<string, number>> = {};
      if (!ordemRes.error) (ordemRes.data || []).forEach(r => { (ord[r.hub] ||= {})[r.endereco_route] = r.ordem; });
      setOrdem(ord);

      const podeSuporte = (mapa['/admin/suporte'] || []).includes(normalizarPermissao(perfilRes.data?.permissao || ''));
      if (podeSuporte) {
        contadoresSuporteAction(session.access_token)
          .then(r => { if (ativo) setBadgeSuporte(r.info?.total || 0); })
          .catch(() => {});
      }
    })();
    return () => { ativo = false; };
  }, []);

  const nivel = perfil ? normalizarPermissao(perfil.permissao) : '';
  const pode = (link: string) => !!nivel && (permissoes[link] || []).includes(nivel);

  const itens: ItemMenu[] = useMemo(() => {
    if (!perfil) return [];
    return ordenarModulos(MODULOS_SISTEMA, ordem['/admin'] || {})
      .filter(m => pode(m.link))
      .map(m => {
        const hub = HUBS.find(h => h.rota === m.link);
        const filhos = hub ? ordenarModulos(hub.modulos, ordem[hub.rota] || {}).filter(f => pode(f.link)) : [];
        return { titulo: m.titulo, icone: m.icone, link: m.link, filhos };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perfil, permissoes, ordem]);

  // Área e tela atuais (pelo catálogo inteiro, para a trilha valer mesmo em
  // telas que o menu não lista, como /admin/op/nova).
  const { areaAtual, telaAtual } = useMemo(() => {
    const area = MODULOS_SISTEMA
      .filter(m => casaRota(pathname, m.link))
      .sort((a, b) => b.link.length - a.link.length)[0];
    let tela: ModuloCard | undefined;
    for (const h of HUBS) {
      if (h.rota === '/admin') continue;
      for (const f of h.modulos) {
        if (f.link !== h.rota && casaRota(pathname, f.link) && (!tela || f.link.length > tela.link.length)) tela = f;
      }
    }
    return { areaAtual: area, telaAtual: tela };
  }, [pathname]);

  const alternarRecolhido = () => {
    const novo = !recolhido;
    document.documentElement.classList.toggle('menu-recolhido', novo);
    ouvintesMenu.forEach(fn => fn());
    try { localStorage.setItem(CHAVE_MENU_RECOLHIDO, novo ? '1' : '0'); } catch { /* navegador sem storage */ }
  };

  // Mesmo efeito do "Sair" da Navbar (components/Navbar.tsx).
  const sair = async () => {
    await supabase.auth.signOut();
    document.cookie = 'sb-access-token=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT;';
    router.push('/');
  };

  const iniciais = (perfil?.nome || '?').split(' ').filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Fundo escuro do menu no celular */}
      {menuMobile && (
        <div data-erp-nav className="fixed inset-0 z-40 bg-black/40 lg:hidden print:hidden" onClick={() => setMenuMobile(false)} />
      )}

      <aside
        data-erp-nav
        data-tema-original
        data-aberto={menuMobile ? '1' : '0'}
        className="erp-sidebar fixed inset-y-0 left-0 z-50 flex flex-col bg-navy text-white/75 transition-[width,transform] duration-200 print:hidden"
      >
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-4">
          <Link href="/admin" className="erp-logo-rentech flex min-w-0 items-center" title="Início">
            <Image src={logoPB} alt="Rentech" className="h-7 w-auto object-contain" priority />
          </Link>
          <Link href="/admin" className="erp-logo-alfalight min-w-0 items-center rounded-md bg-surface px-2 py-1" title="Início">
            <Image src="/logo-alfalight.png" alt="Alfalight" width={96} height={35} className="h-6 w-auto" />
          </Link>
        </div>

        {/* no celular, escolher uma tela fecha o menu */}
        <nav
          className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-3 text-[13px]"
          onClick={e => { if ((e.target as HTMLElement).closest('a')) setMenuMobile(false); }}
        >
          <Link
            href="/admin"
            title="Início"
            className={`mb-1 flex items-center gap-3 rounded-md px-2.5 py-2 transition-colors ${pathname === '/admin' ? 'bg-white/12 text-white' : 'hover:bg-white/6 hover:text-white'}`}
          >
            <span className="w-5 shrink-0 text-center text-base leading-none"><Icone emoji="🏠" /></span>
            <span className="erp-so-aberto truncate font-medium">Início</span>
          </Link>

          {!perfil && (
            <div className="erp-so-aberto space-y-2 px-2.5 py-2">
              {[0, 1, 2, 3, 4].map(i => <div key={i} className="h-4 animate-pulse rounded bg-white/8" />)}
            </div>
          )}

          {itens.map(item => {
            const ativoArea = areaAtual?.link === item.link;
            const aberto = abertos[item.link] ?? ativoArea;
            const badge = item.link === '/admin/suporte' ? badgeSuporte : 0;
            return (
              <div key={item.link} className="mb-0.5">
                <div className={`group flex items-center rounded-md transition-colors ${ativoArea ? 'bg-white/12 text-white' : 'hover:bg-white/6 hover:text-white'}`}>
                  <Link
                    href={item.link}
                    title={item.titulo}
                    className="flex min-w-0 flex-1 items-center gap-3 px-2.5 py-2"
                    onClick={() => setAbertos(a => ({ ...a, [item.link]: true }))}
                  >
                    <span className="relative flex w-5 shrink-0 justify-center">
                      <Icone emoji={item.icone} className="h-[18px] w-[18px]" />
                      {badge > 0 && recolhido && <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-red-500" />}
                    </span>
                    <span className="erp-so-aberto truncate font-medium">{item.titulo}</span>
                    {badge > 0 && (
                      <span className="erp-so-aberto ml-auto rounded-full bg-red-500 px-1.5 text-[11px] font-semibold leading-[18px] text-white">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </Link>
                  {item.filhos.length > 0 && (
                    <button
                      type="button"
                      aria-label={aberto ? `Recolher ${item.titulo}` : `Expandir ${item.titulo}`}
                      aria-expanded={aberto}
                      onClick={() => setAbertos(a => ({ ...a, [item.link]: !aberto }))}
                      className="erp-so-aberto mr-1 rounded p-1.5 text-white/50 hover:bg-white/10 hover:text-white"
                    >
                      <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 transition-transform ${aberto ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M6 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  )}
                </div>

                {aberto && item.filhos.length > 0 && (
                  <div className="erp-so-aberto mb-1 ml-[21px] mt-0.5 border-l border-white/10 pl-2">
                    {item.filhos.map(f => {
                      const ativoTela = telaAtual?.link === f.link;
                      return (
                        <Link
                          key={f.link}
                          href={f.link}
                          className={`block truncate rounded-md px-2.5 py-1.5 text-[12.5px] transition-colors ${ativoTela ? 'bg-white/12 font-medium text-white' : 'text-white/65 hover:bg-white/6 hover:text-white'}`}
                          title={f.titulo}
                        >
                          {f.titulo}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="hidden shrink-0 border-t border-white/10 p-2 lg:block">
          <button
            type="button"
            onClick={alternarRecolhido}
            className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-[12.5px] text-white/60 transition-colors hover:bg-white/6 hover:text-white"
            title={recolhido ? 'Abrir menu' : 'Recolher menu'}
          >
            <svg viewBox="0 0 16 16" className={`h-4 w-5 shrink-0 transition-transform ${recolhido ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M10 4L6 8l4 4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="erp-so-aberto">Recolher menu</span>
          </button>
        </div>
      </aside>

      <div className="erp-main transition-[padding] duration-200">
        <header data-erp-nav className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur print:hidden lg:px-6">
          <button
            type="button"
            onClick={() => setMenuMobile(true)}
            className="-ml-1 rounded-md p-2 text-muted hover:bg-surface-muted hover:text-ink lg:hidden"
            aria-label="Abrir menu"
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 5h14M3 10h14M3 15h14" strokeLinecap="round" />
            </svg>
          </button>

          <nav aria-label="Trilha" className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
            <Link href="/admin" className={`shrink-0 ${areaAtual || pathname !== '/admin' ? 'text-muted hover:text-ink' : 'font-semibold text-ink'}`}>Início</Link>
            {areaAtual && (
              <>
                <span className="text-subtle">/</span>
                <Link href={areaAtual.link} className={`truncate ${telaAtual ? 'text-muted hover:text-ink' : 'font-semibold text-ink'}`}>{areaAtual.titulo}</Link>
              </>
            )}
            {telaAtual && (
              <>
                <span className="text-subtle">/</span>
                <Link href={telaAtual.link} className="truncate font-semibold text-ink">{telaAtual.titulo}</Link>
              </>
            )}
          </nav>

          <div className="flex shrink-0 items-center gap-3">
            <Link href="/admin/conta" className="flex items-center gap-2.5 rounded-md py-1 pl-1 pr-2 hover:bg-surface-muted" title="Minha conta">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy text-[12px] font-semibold text-white" data-tema-original>
                {iniciais}
              </span>
              <span className="hidden text-left leading-tight sm:block">
                <span className="block max-w-[160px] truncate text-[13px] font-medium text-ink">{perfil?.nome?.split(' ')[0] || '…'}</span>
                <span className="block text-[11px] text-muted">{nivel || ' '}</span>
              </span>
            </Link>
            <button
              type="button"
              onClick={sair}
              className="rounded-md border border-line px-3 py-1.5 text-[13px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              Sair
            </button>
          </div>
        </header>

        {children}
      </div>
    </div>
  );
}
