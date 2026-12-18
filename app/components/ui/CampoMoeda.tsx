"use client";

// app/components/ui/CampoMoeda.tsx
// Campo de valor em reais no padrão BR (2026-12-18): o usuário digita só os
// números, que entram pela direita — os dois últimos são os centavos
// ("150000" aparece "1.500,00"). Guarda número (ou null quando vazio), então
// a tela não precisa converter texto. Para telas que guardam o valor como
// texto, use mascaraMoedaBR / lerMoedaBR de app/lib/formatadores.
import type { InputHTMLAttributes } from 'react';
import { mascaraMoedaBR, lerMoedaBR, numeroParaMoedaBR } from '../../lib/formatadores';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode'> & {
  valor: number | null | undefined;
  onChange: (valor: number | null) => void;
  /** Aceita valor negativo (digitar "-" antes dos números). */
  permiteNegativo?: boolean;
};

export function CampoMoeda({ valor, onChange, permiteNegativo = false, className = '', placeholder = '0,00', ...resto }: Props) {
  const texto = valor === null || valor === undefined || Number.isNaN(valor) ? '' : numeroParaMoedaBR(valor);
  return (
    <input
      {...resto}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder={placeholder}
      value={texto}
      onChange={e => {
        const bruto = permiteNegativo ? e.target.value : e.target.value.replace(/-/g, '');
        const m = mascaraMoedaBR(bruto);
        onChange(m === '' || m === '-' ? null : lerMoedaBR(m));
      }}
      className={`${className} text-right tabular-nums`}
    />
  );
}
