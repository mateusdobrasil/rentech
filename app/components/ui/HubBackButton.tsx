"use client";

import Link from 'next/link';

// Rodapé dos hubs. Com o menu lateral e a trilha no topo (app/admin/ErpShell.tsx)
// ele virou um atalho discreto de volta ao início do painel.
export default function HubBackButton() {
  return (
    <div className="mt-10 pb-10 text-center">
      <Link href="/admin" className="text-[13px] font-medium text-muted transition-colors hover:text-title">
        ← Voltar ao início
      </Link>
    </div>
  );
}
