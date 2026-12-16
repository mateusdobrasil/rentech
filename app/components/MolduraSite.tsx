"use client";

// Moldura do site em volta das páginas (usada no app/layout.tsx). No painel
// (/admin) o layout do ERP (app/admin/ErpShell.tsx) tem menu lateral e barra
// própria: lá não entra o header da AlfaLight nem a folga da Navbar do site.
// Decidido pela rota no React (e não por classe no <html>) para valer já no
// HTML do servidor e não depender de classe que o React pode reescrever.

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

function ehPainel(pathname: string | null) {
  return pathname === '/admin' || !!pathname?.startsWith('/admin/');
}

/** Header da AlfaLight (a visibilidade fora do painel continua no CSS: white-label-alfalight-header). */
export function CabecalhoAlfalight({ children }: { children: ReactNode }) {
  if (ehPainel(usePathname())) return null;
  return <div data-alfalight-header>{children}</div>;
}

/** Área das páginas: pt-20 compensa a Navbar fixa do site (fora do painel). */
export function ConteudoSite({ children }: { children: ReactNode }) {
  const painel = ehPainel(usePathname());
  return <div data-site-content className={painel ? undefined : 'pt-20'}>{children}</div>;
}
