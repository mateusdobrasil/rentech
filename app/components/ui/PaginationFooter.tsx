"use client";

import { Icone } from './Icone';

interface PaginationFooterProps {
  pagina: number;
  totalRegistros: number;
  tamanhoPagina: number;
  loading?: boolean;
  onAnterior: () => void;
  onProxima: () => void;
}

export default function PaginationFooter({ pagina, totalRegistros, tamanhoPagina, loading = false, onAnterior, onProxima }: PaginationFooterProps) {
  return (
    <div className="flex flex-wrap justify-between items-center gap-2 mt-4">
      <button
        onClick={onAnterior}
        disabled={pagina === 0 || loading}
        className="text-xs font-bold bg-canvas text-title px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
      >
        <Icone emoji="⬅" /> Anterior
      </button>
      <span className="text-xs font-semibold text-muted">
        Página {totalRegistros === 0 ? 0 : pagina + 1} de {Math.max(1, Math.ceil(totalRegistros / tamanhoPagina))}
      </span>
      <button
        onClick={onProxima}
        disabled={(pagina + 1) * tamanhoPagina >= totalRegistros || loading}
        className="text-xs font-bold bg-canvas text-title px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors"
      >
        Próxima <Icone emoji="➡" />
      </button>
    </div>
  );
}
