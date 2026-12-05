"use client";
// Input com máscara de moeda (R$) — digita os centavos da direita pra esquerda.
// Usado na aba Bônus e Descontos (page.tsx) e no quadro de Pensão Alimentícia.
import { formatarMoeda } from '../../../lib/formatadores';

export default function InputMoeda({ value, onChange, className, disabled, placeholder }: {
  value: number;
  onChange: (v: number) => void;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const digitos = e.target.value.replace(/\D/g, '');
    const centavos = digitos ? parseInt(digitos, 10) : 0;
    onChange(centavos / 100);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      value={formatarMoeda(value)}
      onChange={handleChange}
      disabled={disabled}
      placeholder={placeholder}
      className={className}
    />
  );
}
