"use client";

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { supabase } from '../../lib/supabase';
import { formatarCpf, somenteDigitos, emailSinteticoPortal } from '../lib/cpf';
import { botaoCls } from '../../components/ui/erp';
import { Icone } from '../../components/ui/Icone';

export default function PortalLoginPage() {
  return (
    <Suspense fallback={null}>
      <PortalLoginForm />
    </Suspense>
  );
}

function PortalLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Redirecionado aqui pela checagem de inatividade de app/portal/page.tsx
  // após 30min sem interação.
  const motivoInatividade = searchParams.get('motivo') === 'inatividade';
  const [cpf, setCpf] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);

  const entrar = async () => {
    setErro(''); setCarregando(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: emailSinteticoPortal(cpf),
      password: senha,
    });
    setCarregando(false);
    if (error) { setErro('CPF ou senha incorretos.'); return; }
    router.push('/portal');
  };

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex items-center justify-center p-4">
      <Analytics />
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-8 border border-line">
        <div className="text-center mb-8">
          <div className="text-4xl mb-2"><Icone emoji="👤" /></div>
          <h1 className="text-xl font-semibold text-navy">Portal do Funcionário</h1>
          <p className="text-xs text-muted font-medium mt-1">Entrar</p>
        </div>

        {motivoInatividade && (
          <div className="mb-4 bg-amber-50 border border-amber-200 text-amber-700 text-xs font-semibold px-4 py-3 rounded-lg">
            Sessão encerrada por inatividade. Faça login novamente.
          </div>
        )}

        {erro && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-3 rounded-lg">{erro}</div>
        )}

        <div className="space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-muted mb-1">CPF</label>
            <input
              type="text"
              placeholder="000.000.000-00"
              className="h-11 w-full text-[15px] px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={formatarCpf(cpf)}
              onChange={(e) => setCpf(somenteDigitos(e.target.value).slice(0, 11))}
              maxLength={14}
              onKeyDown={(e) => { if (e.key === 'Enter') entrar(); }}
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-muted mb-1">Senha</label>
            <input
              type="password"
              className="h-11 w-full text-[15px] px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') entrar(); }}
            />
          </div>
          <button
            onClick={entrar}
            disabled={carregando || somenteDigitos(cpf).length !== 11 || !senha}
            className={`${botaoCls('primario', 'lg')} w-full`}
          >
            {carregando ? 'Entrando...' : 'Entrar'}
          </button>
          <button onClick={() => router.push('/portal/acesso?modo=senha')} className="w-full text-muted hover:text-accent font-semibold text-xs py-1">
            Esqueci minha senha
          </button>
          <button onClick={() => router.push('/portal/acesso')} className="w-full text-accent font-semibold text-xs py-2">
            Ainda não tenho acesso — solicitar
          </button>
        </div>
      </div>
    </div>
  );
}
