"use client";

import { useRouter } from 'next/navigation';
import { botaoCls } from '../../components/ui/erp';
import { Icone } from '../../components/ui/Icone';

// Modal de feedback (loading/success/error/confirm) usado pelos painéis
// "Minhas OPs" e "Financeiro" — antes era o mesmo bloco de JSX duplicado
// (com pequenas divergências de estilo) em ambas as páginas.
export interface DialogOPState {
  open: boolean;
  type: 'loading' | 'confirm' | 'success' | 'error';
  title: string;
  msg: string;
  onConfirm?: () => void;
}

interface DialogOPProps {
  dialog: DialogOPState;
  onClose: () => void;
}

export function DialogOP({ dialog, onClose }: DialogOPProps) {
  if (!dialog.open) return null;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-surface p-8 rounded-xl shadow-2xl text-center max-w-sm w-full mx-4 transform transition-all">
        <div className="text-5xl mb-4">
          {dialog.type === 'loading' ? <><Icone emoji="⏳" /></> : dialog.type === 'success' ? <><Icone emoji="✅" /></> : dialog.type === 'error' ? <><Icone emoji="❌" /></> : <><Icone emoji="❓" /></>}
        </div>
        <h3 className={`text-xl font-bold mb-2 ${dialog.type === 'error' ? 'text-red-600' : 'text-title'}`}>
          {dialog.title}
        </h3>
        <p className="text-sm text-muted mb-8 font-medium">{dialog.msg}</p>
        <div className="flex gap-3 justify-center">
          {dialog.type === 'confirm' ? (
            <>
              <button onClick={onClose} className="flex-1 py-3 bg-canvas text-muted font-semibold text-xs rounded-lg hover:bg-line">Voltar</button>
              <button onClick={dialog.onConfirm} className={`${botaoCls('primario', 'sm')} flex-1`}>Sim, Confirmar</button>
            </>
          ) : dialog.type !== 'loading' ? (
            <button onClick={onClose} className={`w-full py-3 text-white font-semibold text-xs rounded-lg ${dialog.type === 'error' ? 'bg-red-600' : 'bg-navy'}`}>OK, Entendido</button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// Botão "Assinatura" das tabelas de OP — antes copiava um link para o
// clipboard (assinatura manuscrita via canvas); agora leva para o painel
// dedicado de assinaturas via Autentique, onde o envio/consulta acontece.
export function BotaoLinkAssinatura({ opId, disabled }: { opId: string; disabled?: boolean }) {
  const router = useRouter();
  return (
    <button
      onClick={() => !disabled && router.push('/admin/op/assinaturas')}
      disabled={disabled}
      title={disabled ? 'OP reprovada — sem ações disponíveis' : 'Assinatura Digital (Autentique)'}
      className="w-8 h-8 flex items-center justify-center bg-sky-100 hover:bg-sky-200 border border-[#7DD3FC] text-sky-700 rounded transition-colors shadow-sm shrink-0 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-sky-100"
    >
      <Icone emoji="✍️" />
    </button>
  );
}
