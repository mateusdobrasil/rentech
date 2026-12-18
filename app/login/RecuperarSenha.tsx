"use client";

// "Esqueci minha senha" do /login — código no e-mail + senha nova
// (app/login/actions.ts). Aparece no lugar do formulário de login, no mesmo
// cartão.
import { useState } from 'react';
import { solicitarCodigoSenhaAction, redefinirSenhaComCodigoAction } from './actions';

type Etapa = 'email' | 'codigo' | 'concluido';

// Mesmo visual do /login (claro, padrão do ERP desde 2026-12-16).
export const CAMPO = 'h-11 w-full text-[15px] px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt';
export const ROTULO = 'block text-[13px] font-medium text-ink mb-1.5';
export const BOTAO = 'h-11 w-full inline-flex items-center justify-center rounded-lg bg-navy text-white text-[15px] font-medium hover:bg-navy-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
export const LINK = 'w-full text-[13px] font-medium text-accent hover:text-navy hover:underline underline-offset-2 py-1.5 transition-colors';

export default function RecuperarSenha({ emailInicial, aoVoltar }: { emailInicial: string; aoVoltar: (email: string) => void }) {
  const [etapa, setEtapa] = useState<Etapa>('email');
  const [email, setEmail] = useState(emailInicial);
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [carregando, setCarregando] = useState(false);
  // Canal do código: e-mail do login, ou WhatsApp do colaborador vinculado ao usuário
  const [canal, setCanal] = useState<'EMAIL' | 'WHATSAPP'>('EMAIL');

  const pedirCodigo = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErro(''); setCarregando(true);
    const res = await solicitarCodigoSenhaAction({ email, canal });
    setCarregando(false);
    if (!res.ok) { setErro(res.erro || 'Não foi possível enviar o código.'); return; }
    setAviso(res.info.mensagem);
    setCodigo('');
    setEtapa('codigo');
  };

  const redefinir = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro('');
    if (senha !== confirmar) { setErro('As duas senhas não são iguais.'); return; }
    setCarregando(true);
    const res = await redefinirSenhaComCodigoAction({ email, codigo, novaSenha: senha });
    setCarregando(false);
    if (!res.ok) { setErro(res.erro || 'Não foi possível redefinir a senha.'); return; }
    setEtapa('concluido');
  };

  const caixaErro = erro && (
    <div className="bg-danger-soft border border-red-200 px-3 py-2.5 rounded-lg">
      <p className="text-[13px] text-danger">{erro}</p>
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-navy">Esqueci minha senha</h2>
      </div>

      {etapa === 'email' && (
        <form onSubmit={pedirCodigo} className="space-y-5">
          <p className="text-sm text-muted">Digite o e-mail do seu login e escolha onde receber o código de 6 números.</p>
          <div>
            <label className={ROTULO}>E-mail corporativo</label>
            <input type="email" required autoFocus className={CAMPO} placeholder="seu.nome@rentech.com.br" value={email} onChange={e => setEmail(e.target.value)} />
          </div>
          <div>
            <label className={ROTULO}>Receber o código por</label>
            <div className="grid grid-cols-2 gap-2">
              {([['EMAIL', '📧 E-mail'], ['WHATSAPP', '💬 WhatsApp']] as const).map(([valor, rotulo]) => (
                <button key={valor} type="button" onClick={() => setCanal(valor)}
                  className={`h-11 rounded-lg text-sm font-medium border transition-colors ${canal === valor ? 'bg-navy border-navy text-white' : 'bg-white border-line-strong text-muted hover:text-ink hover:border-subtle'}`}>
                  {rotulo}
                </button>
              ))}
            </div>
            {canal === 'WHATSAPP' && <p className="text-[12px] text-muted mt-2">Vai para o celular cadastrado na sua ficha de colaborador.</p>}
          </div>
          {caixaErro}
          <button type="submit" disabled={carregando || !email.includes('@')} className={BOTAO}>
            {carregando ? 'Enviando…' : 'Enviar código'}
          </button>
          <button type="button" onClick={() => aoVoltar(email)} className={LINK}>← Voltar para o login</button>
        </form>
      )}

      {etapa === 'codigo' && (
        <form onSubmit={redefinir} className="space-y-5">
          {aviso && (
            <div className="bg-success-soft border border-emerald-200 px-3 py-2.5 rounded-lg">
              <p className="text-[13px] text-success">{aviso}</p>
            </div>
          )}
          <div>
            <label className={ROTULO}>Código recebido {canal === 'WHATSAPP' ? 'no WhatsApp' : 'no e-mail'}</label>
            <input
              type="text" inputMode="numeric" autoComplete="one-time-code" required autoFocus maxLength={6}
              className={`${CAMPO} text-center text-xl font-semibold tracking-[0.5em]`} placeholder="000000"
              value={codigo} onChange={e => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </div>
          <div>
            <label className={ROTULO}>Senha nova (mín. 8 caracteres)</label>
            <input type="password" autoComplete="new-password" required className={CAMPO} placeholder="••••••••" value={senha} onChange={e => setSenha(e.target.value)} />
          </div>
          <div>
            <label className={ROTULO}>Repita a senha nova</label>
            <input type="password" autoComplete="new-password" required className={CAMPO} placeholder="••••••••" value={confirmar} onChange={e => setConfirmar(e.target.value)} />
          </div>
          {caixaErro}
          <button type="submit" disabled={carregando || codigo.length !== 6 || senha.length < 8 || !confirmar} className={BOTAO}>
            {carregando ? 'Salvando…' : 'Salvar senha nova'}
          </button>
          <button type="button" onClick={() => pedirCodigo()} disabled={carregando} className={LINK}>Não chegou? Reenviar código</button>
          <button type="button" onClick={() => aoVoltar(email)} className={LINK}>← Voltar para o login</button>
        </form>
      )}

      {etapa === 'concluido' && (
        <div className="space-y-5 text-center">
          <div className="text-4xl">✅</div>
          <p className="text-base text-navy font-semibold">Senha alterada!</p>
          <p className="text-sm text-muted">Entre com a senha nova. Se a área pedir a verificação em duas etapas, use o aplicativo autenticador do celular.</p>
          <button type="button" onClick={() => aoVoltar(email)} className={BOTAO}>Ir para o login</button>
        </div>
      )}
    </div>
  );
}
