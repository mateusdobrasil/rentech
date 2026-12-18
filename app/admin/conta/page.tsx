"use client";

import { useState, useEffect } from 'react';
import { useConfirm } from '../../components/ui/NotificationProvider';
import { useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabase';
import { registrarLogAuditoria } from '../../actions';
import { Analytics } from "@vercel/analytics/next";
import { lerTemaTela, salvarTemaTela, type TemaTela } from '../../lib/temaTela';
import { salvarTemaTelaAction } from './actions';
import { botaoCls, CabecalhoPagina, CarregandoPagina } from '../../components/ui/erp';
import { Icone, comIcones } from '../../components/ui/Icone';

// Página aberta a QUALQUER usuário autenticado — de propósito não checa
// parametros_paginas_permissoes (diferente das demais páginas do /admin). Um
// usuário recém-criado, ainda sem nenhum módulo liberado, precisa conseguir
// trocar a senha provisória mesmo assim.
export default function MinhaConta() {
  const router = useRouter();
  const confirmar = useConfirm();

  const [authLoading, setAuthLoading] = useState(true);
  const [perfil, setPerfil] = useState<{ nome: string; email: string; permissao: string } | null>(null);

  const [novaSenha, setNovaSenha] = useState('');
  const [confirmarSenha, setConfirmarSenha] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [feedback, setFeedback] = useState<{ show: boolean; msg: string; type: 'success' | 'error' }>({ show: false, msg: '', type: 'success' });

  // Tema da tela do painel — gravado no perfil do usuário (vale em qualquer
  // aparelho); o navegador guarda uma cópia pra abrir sem piscar (app/lib/temaTela.ts)
  const [tema, setTema] = useState<TemaTela>('claro');
  useEffect(() => { setTema(lerTemaTela()); }, []);
  const escolherTema = async (novo: TemaTela) => {
    const anterior = tema;
    setTema(novo);
    salvarTemaTela(novo);
    const { data: { session } } = await supabase.auth.getSession();
    const r = await salvarTemaTelaAction(novo, session?.access_token || '');
    if (!r.ok) {
      // sem o SQL o tema ainda vale neste navegador; outro erro desfaz a troca
      if (!/falta rodar o SQL/.test(r.erro || '')) { setTema(anterior); salvarTemaTela(anterior); }
      mostrarFeedback(r.erro || 'Não foi possível salvar o tema.', 'error');
    }
  };

  // Autenticação em duas etapas (2FA/TOTP) — exigida em páginas marcadas com
  // "requer 2FA" em /admin/parametros/permissoes (ver app/admin/ExigirMFA.tsx
  // e app/admin/layout.tsx), ativada aqui.
  const [fatorMfa, setFatorMfa] = useState<{ id: string; status: string } | null>(null);
  const [carregandoMfa, setCarregandoMfa] = useState(true);
  const [ativacaoMfa, setAtivacaoMfa] = useState<{ factorId: string; qrCode: string; segredo: string } | null>(null);
  const [codigoMfa, setCodigoMfa] = useState('');
  const [processandoMfa, setProcessandoMfa] = useState(false);
  const [erroMfa, setErroMfa] = useState('');

  useEffect(() => {
    async function carregar() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.push('/login');
        return;
      }

      const { data } = await supabase
        .from('perfis_usuarios')
        .select('nome, permissao')
        .eq('id', session.user.id)
        .single();

      setPerfil({
        nome: data?.nome || session.user.email || 'Usuário',
        email: session.user.email || '',
        permissao: data?.permissao || '',
      });
      setAuthLoading(false);
      carregarFatorMfa();
    }

    carregar();
  }, [router]);

  const carregarFatorMfa = async () => {
    setCarregandoMfa(true);
    const { data } = await supabase.auth.mfa.listFactors();
    const fator = data?.totp?.[0];
    setFatorMfa(fator ? { id: fator.id, status: fator.status } : null);
    setCarregandoMfa(false);
  };

  // Inicia o cadastro: gera o QR code + segredo (fallback caso não dê pra
  // escanear) e deixa pronto pra receber o código de confirmação.
  const iniciarAtivacaoMfa = async () => {
    setErroMfa('');

    // Uma tentativa anterior abandonada (fechou a aba, removeu do app
    // autenticador sem clicar em "Cancelar" aqui, deu erro de rede entre o
    // enroll e o verify) deixa um fator TOTP "unverified" pendurado no
    // Supabase. Como o friendly_name vazio ("") é o mesmo em toda tentativa,
    // o próximo enroll esbarra nesse fator órfão com "A factor with the
    // friendly name... already exists" — limpa qualquer fator TOTP não
    // verificado antes de tentar de novo.
    // `data.totp` vem tipado como sempre 'verified' (imprecisão da lib), então
    // usamos `data.all` — que carrega o status real — pra achar os órfãos.
    const { data: fatoresAtuais } = await supabase.auth.mfa.listFactors();
    const orfaos = (fatoresAtuais?.all || []).filter(f => f.factor_type === 'totp' && f.status === 'unverified');
    for (const orfao of orfaos) {
      await supabase.auth.mfa.unenroll({ factorId: orfao.id });
    }

    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', issuer: 'Rentech' });
    if (error) { mostrarFeedback(error.message, 'error'); return; }
    setAtivacaoMfa({ factorId: data.id, qrCode: data.totp.qr_code, segredo: data.totp.secret });
  };

  // Cancela um cadastro em andamento (fator ainda não verificado) — não
  // exige aal2, diferente de desativar um fator já ativo.
  const cancelarAtivacaoMfa = async () => {
    if (ativacaoMfa) await supabase.auth.mfa.unenroll({ factorId: ativacaoMfa.factorId });
    setAtivacaoMfa(null);
    setCodigoMfa('');
    setErroMfa('');
  };

  const confirmarAtivacaoMfa = async () => {
    if (!ativacaoMfa || codigoMfa.length !== 6) return;
    setProcessandoMfa(true); setErroMfa('');
    try {
      const { data: desafio, error: desafioErro } = await supabase.auth.mfa.challenge({ factorId: ativacaoMfa.factorId });
      if (desafioErro) throw desafioErro;
      const { error: verifyErro } = await supabase.auth.mfa.verify({ factorId: ativacaoMfa.factorId, challengeId: desafio.id, code: codigoMfa });
      if (verifyErro) throw verifyErro;

      registrarLogAuditoria({ usuario_nome: perfil?.nome || 'Usuário', acao: 'ATIVOU AUTENTICAÇÃO EM DUAS ETAPAS (2FA)', setor: 'ACESSO' });
      mostrarFeedback('2FA ativado com sucesso!', 'success');
      setAtivacaoMfa(null);
      setCodigoMfa('');
      carregarFatorMfa();
    } catch (e: any) {
      setErroMfa('Código inválido ou expirado. Tente novamente.');
      setCodigoMfa('');
    } finally {
      setProcessandoMfa(false);
    }
  };

  const desativarMfa = async () => {
    if (!fatorMfa) return;
    if (!(await confirmar('Desativar a autenticação em duas etapas? Você perderá a camada extra de proteção da área Financeira até ativar de novo.'))) return;
    setProcessandoMfa(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: fatorMfa.id });
      if (error) throw error;
      registrarLogAuditoria({ usuario_nome: perfil?.nome || 'Usuário', acao: 'DESATIVOU AUTENTICAÇÃO EM DUAS ETAPAS (2FA)', setor: 'ACESSO' });
      mostrarFeedback('2FA desativado.', 'success');
      setFatorMfa(null);
    } catch (e: any) {
      mostrarFeedback('Não foi possível desativar: confirme seu código atual primeiro (abra qualquer página do Financeiro) e tente de novo.', 'error');
    } finally {
      setProcessandoMfa(false);
    }
  };

  const mostrarFeedback = (msg: string, type: 'success' | 'error') => {
    setFeedback({ show: true, msg, type });
    setTimeout(() => setFeedback({ show: false, msg: '', type: 'success' }), 3000);
  };

  const alterarSenha = async () => {
    if (novaSenha.length < 8) {
      return mostrarFeedback('A nova senha precisa ter pelo menos 8 caracteres.', 'error');
    }
    if (novaSenha !== confirmarSenha) {
      return mostrarFeedback('As senhas digitadas não coincidem.', 'error');
    }

    setSalvando(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: novaSenha });
      if (error) throw error;

      registrarLogAuditoria({
        usuario_nome: perfil?.nome || 'Usuário',
        acao: 'ALTEROU A PRÓPRIA SENHA',
        setor: 'ACESSO',
      });

      mostrarFeedback('Senha alterada com sucesso!', 'success');
      setNovaSenha('');
      setConfirmarSenha('');
    } catch (error: any) {
      mostrarFeedback(error.message || 'Erro ao alterar senha.', 'error');
    } finally {
      setSalvando(false);
    }
  };

  if (authLoading) return <CarregandoPagina />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 md:px-8 pt-2 pb-4 flex-shrink-0">
        <CabecalhoPagina titulo="Minha Conta" descricao="Gerencie seus dados de acesso ao sistema." />
      </div>

      {feedback.show && (
        <div className={`fixed top-6 right-8 px-6 py-3 rounded-lg shadow-xl z-50 font-semibold text-xs ${feedback.type === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>
          {feedback.type === 'success' ? <><Icone emoji="✅" /> </> : <><Icone emoji="❌" /> </>}{feedback.msg}
        </div>
      )}

      <div className="px-4 md:px-8 pb-8 flex-grow flex justify-center">
        <div className="w-full max-w-lg space-y-6">

          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line">
            <div className="w-14 h-14 bg-accent text-white rounded-full flex items-center justify-center text-xl font-semibold mx-auto mb-3">
              {perfil?.nome.charAt(0)}
            </div>
            <div className="text-center">
              <strong className="block text-base text-title font-semibold">{perfil?.nome}</strong>
              <span className="text-xs text-muted font-semibold block">{perfil?.email}</span>
              {perfil?.permissao && (
                <span className="inline-block mt-2 px-3 py-1 border rounded-full text-[11px] font-semibold tracking-widest bg-blue-100 text-blue-700 border-blue-300">
                  {perfil.permissao}
                </span>
              )}
            </div>
          </div>

          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line space-y-4">
            <div className="border-b border-line pb-2">
              <h2 className="text-base font-semibold text-title">Tema da Tela</h2>
              <p className="text-[12px] text-subtle font-medium mt-0.5">Fica salvo no seu usuário e vale em qualquer aparelho</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {([
                { valor: 'claro', titulo: '☀️ Claro', fundo: 'bg-canvas', cartao: 'bg-surface', linha: 'bg-line-strong' },
                { valor: 'escuro', titulo: '🌙 Escuro', fundo: 'bg-[#0B1120]', cartao: 'bg-[#121A2B]', linha: 'bg-[#36445E]' },
              ] as const).map(op => {
                const ativo = tema === op.valor;
                return (
                  <button
                    key={op.valor}
                    type="button"
                    onClick={() => escolherTema(op.valor)}
                    aria-pressed={ativo}
                    className={`rounded-lg border-2 p-3 text-left transition-all ${ativo ? 'border-accent ring-2 ring-accent/30' : 'border-line hover:border-subtle'}`}
                  >
                    {/* miniatura com as cores de cada tema (data-tema-original: não muda com o tema em uso) */}
                    <div data-tema-original className={`${op.fundo} rounded-lg p-2 mb-2 h-16 flex flex-col gap-1.5`}>
                      <div className="h-2 w-10 rounded bg-navy" />
                      <div className={`${op.cartao} rounded flex-grow p-1.5 flex flex-col gap-1`}>
                        <div className={`h-1.5 w-3/4 rounded ${op.linha}`} />
                        <div className={`h-1.5 w-1/2 rounded ${op.linha}`} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-title">{comIcones(op.titulo)}</span>
                      {ativo && <span className="text-[11px] font-semibold text-accent ">✓ Em uso</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line space-y-4">
            <div className="border-b border-line pb-2">
              <h2 className="text-base font-semibold text-title">Alterar Senha</h2>
              <p className="text-[12px] text-subtle font-medium mt-0.5">Defina uma nova senha para o seu acesso</p>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Nova Senha</label>
              <input
                type="password"
                placeholder="Mínimo 8 caracteres"
                value={novaSenha}
                onChange={e => setNovaSenha(e.target.value)}
                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Confirmar Nova Senha</label>
              <input
                type="password"
                placeholder="Repita a nova senha"
                value={confirmarSenha}
                onChange={e => setConfirmarSenha(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && alterarSenha()}
                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
            </div>

            <button
              onClick={alterarSenha}
              disabled={salvando}
              className={`${botaoCls('primario', 'sm')} w-full`}
            >
              {salvando ? '...' : <><Icone emoji="🔒" /> Salvar Nova Senha</>}
            </button>
          </div>

          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line space-y-4">
            <div className="border-b border-line pb-2 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-title"><Icone emoji="🔐" /> Autenticação em Duas Etapas</h2>
                <p className="text-[12px] text-subtle font-medium mt-0.5">Obrigatória para acessar a área Financeira</p>
              </div>
              {!carregandoMfa && fatorMfa && !ativacaoMfa && (
                <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200 shrink-0">✓ Ativado</span>
              )}
            </div>

            {carregandoMfa && <p className="text-xs text-subtle text-center py-2">Carregando...</p>}

            {!carregandoMfa && !ativacaoMfa && !fatorMfa && (
              <div className="text-center py-2">
                <p className="text-xs text-muted mb-4">Ative um aplicativo autenticador (Google Authenticator, Authy, etc.) para proteger seu acesso ao Financeiro com um código extra.</p>
                <button onClick={iniciarAtivacaoMfa} className={`${botaoCls('primario', 'sm')} w-full`}>
                  <Icone emoji="🔐" /> Ativar 2FA
                </button>
              </div>
            )}

            {!carregandoMfa && !ativacaoMfa && fatorMfa && (
              <div className="text-center py-2">
                <p className="text-xs text-muted mb-4">Seu acesso à área Financeira está protegido por um código de verificação adicional.</p>
                <button onClick={desativarMfa} disabled={processandoMfa} className={`${botaoCls('secundario', 'sm')} w-full`}>
                  {processandoMfa ? '...' : 'Desativar 2FA'}
                </button>
              </div>
            )}

            {ativacaoMfa && (
              <div className="space-y-3">
                <p className="text-xs text-muted text-center">Escaneie o QR code com seu aplicativo autenticador, ou digite o código manualmente.</p>
                <div className="flex justify-center">
                  <img src={ativacaoMfa.qrCode} alt="QR code para ativar 2FA" className="w-40 h-40 border border-line rounded-lg" />
                </div>
                <div className="bg-surface-alt rounded-lg p-2 text-center">
                  <p className="text-[12px] font-medium text-subtle mb-1">Código manual</p>
                  <p className="text-xs font-mono font-semibold text-title break-all">{ativacaoMfa.segredo}</p>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Código de 6 dígitos do app</label>
                  <input
                    type="text" inputMode="numeric" maxLength={6} value={codigoMfa} autoFocus
                    onChange={e => setCodigoMfa(e.target.value.replace(/\D/g, ''))}
                    onKeyDown={e => e.key === 'Enter' && confirmarAtivacaoMfa()}
                    placeholder="000000"
                    className="w-full text-center text-xl tracking-[0.4em] py-3 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  />
                </div>
                {erroMfa && <p className="text-xs text-red-600 font-semibold text-center">{erroMfa}</p>}
                <div className="flex gap-2">
                  <button onClick={cancelarAtivacaoMfa} className={`${botaoCls('secundario', 'sm')} flex-1`}>
                    Cancelar
                  </button>
                  <button onClick={confirmarAtivacaoMfa} disabled={processandoMfa || codigoMfa.length !== 6} className={`${botaoCls('primario', 'sm')} flex-1`}>
                    {processandoMfa ? '...' : 'Confirmar'}
                  </button>
                </div>
              </div>
            )}
          </div>

        </div>
      </div>
    </div>
  );
}
