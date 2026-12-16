"use client";

import { Suspense, useEffect, useState } from 'react';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { registrarLogAuditoria } from '../actions';
import logoPB from '../imgs/logo_pb.png';
import logoColorido from '../imgs/logo.png';
import { Analytics } from "@vercel/analytics/next"
import RecuperarSenha, { BOTAO, CAMPO, ROTULO } from './RecuperarSenha';

export default function Login() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const empresa = searchParams.get('empresa');
  // Redirecionado aqui pelo ExigirMFA (app/admin/ExigirMFA.tsx) após 1h sem
  // interação em nenhuma página do admin.
  const motivoInatividade = searchParams.get('motivo') === 'inatividade';

  // /login é estático/cacheado na CDN, então o servidor não sabe o host — o
  // domínio da AlfaLight é reconhecido pelo hostname real do navegador (ou
  // pelo ?empresa=alfalight). Calculado só
  // depois do mount (não durante o render) pra não conflitar com o HTML que
  // o servidor gerou sem saber o host (evita mismatch de hidratação).
  const [isAlfaLight, setIsAlfaLight] = useState(false);
  useEffect(() => {
    setIsAlfaLight(empresa === 'alfalight' || window.location.hostname === 'portal.alfalight.com.br');
  }, [empresa]);

  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [loading, setLoading] = useState(false);
  const [recuperando, setRecuperando] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErro('');

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email,
        password: senha,
      });

      if (error) {
        throw error;
      }

      if (data.session) {
        const { data: perfil } = await supabase
          .from('perfis_usuarios')
          .select('nome')
          .eq('id', data.user.id)
          .single();

        registrarLogAuditoria({
          usuario_nome: perfil?.nome || email,
          acao: 'LOGIN NO SISTEMA',
          setor: 'ACESSO',
          equipamento_nome: email,
        });
      }

      router.push('/admin');

    } catch (error: any) {
      console.error("Erro no login:", error);

      registrarLogAuditoria({
        usuario_nome: email,
        acao: 'TENTATIVA DE LOGIN FALHA',
        setor: 'ACESSO',
        equipamento_nome: error.message,
      });

      if (error.message.includes('Invalid login credentials')) {
        setErro('E-mail ou senha incorretos.');
      } else {
        setErro('Ocorreu um erro ao tentar acessar. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    // Padrão do ERP (2026-12-16): painel navy com a marca à esquerda (desktop) e
    // o formulário em fundo claro. No celular, só o formulário com o logo colorido.
    <div className="min-h-[calc(100dvh-5rem)] bg-canvas flex items-stretch">
      <Analytics />

      <aside className="hidden lg:flex lg:w-[44%] xl:w-1/2 bg-navy text-white flex-col justify-between p-12">
        <div>
          {isAlfaLight ? (
            <div className="inline-block rounded-xl bg-white px-5 py-4">
              <Image src="/logo-alfalight.png" alt="AlfaLight" width={170} height={62} priority />
            </div>
          ) : (
            <Image src={logoPB} alt="Rentech Locadora" width={180} height={98} priority />
          )}
        </div>
        <div className="max-w-md">
          <h2 className="text-3xl font-semibold tracking-tight leading-tight">Sistema de gestão</h2>
          <p className="mt-3 text-[15px] text-white/70 leading-relaxed">
            Locação, estoque, financeiro, RH e operação em um só lugar.
          </p>
        </div>
        <p className="text-[12px] text-white/50">© {new Date().getFullYear()} {isAlfaLight ? 'AlfaLight' : 'Rentech Locadora'}</p>
      </aside>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="lg:hidden mb-8 flex justify-center">
            <Image src={isAlfaLight ? '/logo-alfalight.png' : logoColorido} alt={isAlfaLight ? 'AlfaLight' : 'Rentech Locadora'} width={160} height={isAlfaLight ? 58 : 95} priority />
          </div>

          {motivoInatividade && (
            <div className="bg-warning-soft border border-amber-200 px-3 py-2.5 rounded-lg mb-5">
              <p className="text-[13px] text-amber-800">Sessão encerrada por inatividade. Faça login novamente.</p>
            </div>
          )}

          {recuperando ? (
            <RecuperarSenha emailInicial={email} aoVoltar={(e) => { setEmail(e); setSenha(''); setErro(''); setRecuperando(false); }} />
          ) : (
            <form onSubmit={handleLogin} className="space-y-5">
              <div>
                <h1 className="text-2xl font-semibold text-navy tracking-tight">Entrar</h1>
                <p className="mt-1 text-sm text-muted">Acesso restrito aos colaboradores.</p>
              </div>

              <div>
                <label htmlFor="login-email" className={ROTULO}>E-mail corporativo</label>
                <input id="login-email" type="email" autoComplete="email" className={CAMPO} placeholder="seu.nome@rentech.com.br"
                  value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-senha" className="text-[13px] font-medium text-ink">Senha</label>
                  <button type="button" onClick={() => { setErro(''); setRecuperando(true); }} className="text-[13px] font-medium text-accent hover:text-navy hover:underline underline-offset-2">
                    Esqueci minha senha
                  </button>
                </div>
                <input id="login-senha" type="password" autoComplete="current-password" className={CAMPO} placeholder="••••••••"
                  value={senha} onChange={(e) => setSenha(e.target.value)} required />
              </div>

              {erro && (
                <div className="bg-danger-soft border border-red-200 px-3 py-2.5 rounded-lg">
                  <p className="text-[13px] text-danger">{erro}</p>
                </div>
              )}

              <button type="submit" disabled={loading} className={BOTAO}>
                {loading ? 'Entrando…' : 'Entrar'}
              </button>
            </form>
          )}

          <p className="lg:hidden mt-10 text-center text-[12px] text-subtle">© {new Date().getFullYear()} {isAlfaLight ? 'AlfaLight' : 'Rentech Locadora'}</p>
        </div>
      </main>
    </div>
  );
}
