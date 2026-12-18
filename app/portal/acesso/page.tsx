"use client";

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { formatarCpf, somenteDigitos } from '../lib/cpf';
import { solicitarAcessoAction, solicitarRedefinicaoSenhaAction, verificarCodigoAction, criarContaAction, redefinirSenhaPortalAction } from '../actions/actions-acesso';
import { botaoCls } from '../../components/ui/erp';
import { Icone } from '../../components/ui/Icone';

type Etapa = 'cpf' | 'codigo' | 'senha' | 'concluido';

export default function SolicitarAcessoPage() {
  return (
    <Suspense fallback={null}>
      <SolicitarAcesso />
    </Suspense>
  );
}

// ?modo=senha → "Esqueci minha senha" (mesmo código no WhatsApp, só que pra
// quem já tem acesso; no fim troca a senha em vez de criar a conta).
function SolicitarAcesso() {
  const router = useRouter();
  const redefinindo = useSearchParams().get('modo') === 'senha';
  const [etapa, setEtapa] = useState<Etapa>('cpf');
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');

  const [cpf, setCpf] = useState('');
  const [codigo, setCodigo] = useState('');
  const [token, setToken] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [mensagem, setMensagem] = useState('');

  const enviarCpf = async () => {
    setErro(''); setCarregando(true);
    const res = await (redefinindo ? solicitarRedefinicaoSenhaAction : solicitarAcessoAction)({ cpf });
    setCarregando(false);
    if (!res.ok) { setErro(res.erro || 'Erro ao solicitar acesso.'); return; }
    setMensagem(res.info.mensagem);
    setEtapa('codigo');
  };

  const confirmarCodigo = async () => {
    setErro(''); setCarregando(true);
    const res = await verificarCodigoAction({ cpf, codigo });
    setCarregando(false);
    if (!res.ok) { setErro(res.erro || 'Código inválido.'); return; }
    setToken(res.info.token);
    setEtapa('senha');
  };

  const finalizar = async () => {
    setErro('');
    if (senha !== confirmarSenha) { setErro('As senhas não coincidem.'); return; }
    setCarregando(true);
    const res = await (redefinindo ? redefinirSenhaPortalAction : criarContaAction)({ cpf, token, senha });
    setCarregando(false);
    if (!res.ok) { setErro(res.erro || (redefinindo ? 'Erro ao trocar a senha.' : 'Erro ao criar acesso.')); return; }
    setEtapa('concluido');
  };

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex items-center justify-center p-4">
      <Analytics />
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-8 border border-line">
        <div className="text-center mb-8">
          <div className="text-4xl mb-2"><Icone emoji="🔐" /></div>
          <h1 className="text-xl font-semibold text-navy">Portal do Funcionário</h1>
          <p className="text-xs text-muted font-medium mt-1">{redefinindo ? 'Esqueci minha senha' : 'Solicitar acesso'}</p>
        </div>

        {erro && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-3 rounded-lg">{erro}</div>
        )}

        {etapa === 'cpf' && (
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
              />
            </div>
            <button
              onClick={enviarCpf}
              disabled={carregando || somenteDigitos(cpf).length !== 11}
              className={`${botaoCls('primario', 'lg')} w-full`}
            >
              {carregando ? 'Enviando...' : 'Receber código pelo WhatsApp'}
            </button>
            <button onClick={() => router.push('/portal/login')} className="w-full text-accent font-semibold text-xs py-2">
              {redefinindo ? <><Icone emoji="⬅" /> Voltar para o login</> : 'Já tenho acesso — fazer login'}
            </button>
          </div>
        )}

        {etapa === 'codigo' && (
          <div className="space-y-4">
            <p className="text-xs text-muted font-medium bg-blue-50 border border-blue-100 rounded-lg p-3">{mensagem}</p>
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Código recebido no WhatsApp</label>
              <input
                type="text"
                placeholder="000000"
                className="h-12 w-full text-lg tracking-[0.5em] text-center py-3 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={codigo}
                onChange={(e) => setCodigo(somenteDigitos(e.target.value).slice(0, 6))}
                maxLength={6}
              />
            </div>
            <button
              onClick={confirmarCodigo}
              disabled={carregando || codigo.length !== 6}
              className={`${botaoCls('primario', 'lg')} w-full`}
            >
              {carregando ? 'Verificando...' : 'Confirmar código'}
            </button>
            <button onClick={() => setEtapa('cpf')} className="w-full text-muted font-semibold text-xs py-2">
              <Icone emoji="⬅" /> Corrigir CPF / pedir novo código
            </button>
          </div>
        )}

        {etapa === 'senha' && (
          <div className="space-y-4">
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">{redefinindo ? 'Senha nova' : 'Crie uma senha'} (mín. 8 caracteres)</label>
              <input
                type="password"
                className="h-11 w-full text-[15px] px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Confirme a senha</label>
              <input
                type="password"
                className="h-11 w-full text-[15px] px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={confirmarSenha}
                onChange={(e) => setConfirmarSenha(e.target.value)}
              />
            </div>
            <button
              onClick={finalizar}
              disabled={carregando || senha.length < 8}
              className={`${botaoCls('sucesso', 'lg')} w-full`}
            >
              {carregando ? (redefinindo ? 'Salvando...' : 'Criando acesso...') : (redefinindo ? 'Salvar senha nova' : 'Criar meu acesso')}
            </button>
          </div>
        )}

        {etapa === 'concluido' && (
          <div className="text-center space-y-4">
            <div className="text-5xl"><Icone emoji="✅" /></div>
            <p className="text-sm text-navy font-semibold">{redefinindo ? 'Senha alterada! Entre com a senha nova.' : 'Acesso criado com sucesso!'}</p>
            <button
              onClick={() => router.push('/portal/login')}
              className={`${botaoCls('primario', 'lg')} w-full`}
            >
              Ir para o login
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
