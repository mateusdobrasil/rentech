"use client";

import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../../lib/supabase';
import { criarUsuarioAcesso, listarAcessosPortalAction, vincularEmpresasUsuarioAction } from '../../../actions';
import { formatarCpf } from '../../../portal/lib/cpf';
import { Analytics } from "@vercel/analytics/next"; // <-- CORRIGIDO: Barra adicionada
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { Abas, AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// (11) 9••••-1234 — mostra só o fim do celular da ficha
const mascararCelular = (cel: string | null | undefined) => {
  const d = String(cel || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (d.length < 8) return cel || '';
  return `(${d.slice(0, 2)}) ${d.length === 11 ? '9' : ''}••••-${d.slice(-4)}`;
};
import { resetarMfaUsuarioAction } from '../../actions-mfa';
import {
  atualizarAcessoUsuarioAction, salvarPaginaPermissaoAction, removerPaginaPermissaoAction,
  alternar2faPaginaAction, adicionarSetorPermissaoAction, removerSetorPermissaoAction,
  carregarAcessoLocacaoAction, salvarAcessoLocacaoAction, type AcessoLocacaoForm,
} from './actions';
import OrdemHubs from './OrdemHubs';
import { HUBS } from '../../hubsCatalogo';

// Hubs a que uma rota pertence: pelo endereço (rota dentro de /admin/financeiro
// = Financeiro) ou por ser cartão do hub (ex.: /admin/manuais no Parâmetros).
// O Painel principal fica com os cartões dele e com as rotas sem outro hub.
const dentroDe = (rota: string, base: string) => rota === base || rota.startsWith(base + '/');
function hubsDaRota(rota: string): string[] {
  const r = (rota || '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  const achados = HUBS.filter(h => h.rota !== '/admin' && (
    dentroDe(r, h.rota) || h.modulos.some(m => dentroDe(r, m.link))
  )).map(h => h.rota);
  const painel = HUBS.find(h => h.rota === '/admin');
  if (r === '/admin' || painel?.modulos.some(m => m.link === r) || achados.length === 0) achados.push('/admin');
  return achados;
}

// Setores de permissão: antes era uma lista fixa aqui no código, agora vem
// do banco (tabela parametros_setores_permissao) e pode ser gerida na aba "Setores".
type NivelPermissao = string;

interface Setor {
  id: number;
  nome: string;
}

interface Empresa {
  id: number;
  nome: string;
}

interface UsuarioAuth {
  id: string;
  nome: string;
  email: string;
  permissao: NivelPermissao;
  ativo: boolean;
  ultimo_acesso?: string;
  // Colaborador (ficha do RH) a que o usuário pertence — celular da ficha
  // recebe o código do "Esqueci minha senha" por WhatsApp
  funcionario_id?: string | null;
}

interface FichaColaborador { id: string; nome_completo: string; celular: string | null; ativo: boolean; eh_vendedor?: boolean | null; }

interface PaginaPermissao {
  id?: number;
  nome_pagina: string;
  endereco_route: string;
  permissoes_permitidas: NivelPermissao[];
  requer_2fa?: boolean;
}

interface AcessoPortal {
  id: number;
  funcionario_nome: string;
  cpf: string;
  criado_em: string | null;
  ultimo_acesso: string | null;
  cargo: string | null;
  celular: string | null;
  funcionario_ativo: boolean | null;
}

export default function GestaoPermissoes() {
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Usuário' });
  const [resetandoMfa, setResetandoMfa] = useState(false);

  // Reset da autenticação em duas etapas (perdeu/trocou de celular) — só o
  // Administrador vê o botão; o servidor confere de novo (actions-mfa.ts).
  const resetarMfa = async (user: { id: string; nome: string }) => {
    if (!(await confirmar(`Resetar a autenticação em duas etapas de ${user.nome}?\n\nO aplicativo autenticador atual deixa de valer. No próximo acesso a uma página protegida, a pessoa cadastra o celular novo em Minha Conta.`))) return;
    setResetandoMfa(true);
    const res = await resetarMfaUsuarioAction({ perfilId: user.id, usuarioNome: usuarioAtual }, accessToken);
    setResetandoMfa(false);
    if (res.ok) toast(`Autenticação em duas etapas de ${user.nome} resetada. Ela recebeu um aviso por e-mail.`, 'success');
    else toast(res.erro || 'Não foi possível resetar.', 'error');
  };
  const usuarioNome = usuarioAtual;
  const toast = useToast();
  const confirmar = useConfirm();

  const [abaAtiva, setAbaAtiva] = useState<'usuarios' | 'paginas' | 'hubs' | 'setores' | 'portal' | 'seguranca'>('usuarios');
  const [loading, setLoading] = useState(true);
  const [busca, setBusca] = useState('');
  const [buscaPagina, setBuscaPagina] = useState('');
  const [buscaSeguranca, setBuscaSeguranca] = useState('');

  // Estados da aba de Usuários
  const [usuarios, setUsuarios] = useState<UsuarioAuth[]>([]);
  const [modalEdicao, setModalEdicao] = useState<{ open: boolean; user: UsuarioAuth | null }>({ open: false, user: null });
  // Fichas do RH pra vincular usuário ↔ colaborador
  const [fichas, setFichas] = useState<FichaColaborador[]>([]);
  const fichaPorId = useMemo(() => Object.fromEntries(fichas.map(fc => [fc.id, fc])), [fichas]);

  // Estados do modal de registro de novo usuário
  const [modalNovoUsuario, setModalNovoUsuario] = useState(false);
  const [novoUsuario, setNovoUsuario] = useState({ nome: '', email: '', senha: '', permissao: '' });
  const [criandoUsuario, setCriandoUsuario] = useState(false);

  // Vínculo usuário ↔ empresas (multi-empresa): quais empresas cada colaborador
  // enxerga nas telas restritas (ver /admin/rh/funcionario). ADMINISTRADOR
  // enxerga todas independente de vínculo, então não precisa selecionar.
  const [empresasPerm, setEmpresasPerm] = useState<Empresa[]>([]);
  const [vinculosPorUsuario, setVinculosPorUsuario] = useState<Record<string, number[]>>({});
  const [empresasSelecionadasNovo, setEmpresasSelecionadasNovo] = useState<number[]>([]);
  const [empresasSelecionadasEdicao, setEmpresasSelecionadasEdicao] = useState<number[]>([]);
  // Locação: acesso às fichas (locacao_acesso_usuarios)
  const [acessoLoc, setAcessoLoc] = useState<AcessoLocacaoForm | null>(null);
  const [acessoLocConfigurado, setAcessoLocConfigurado] = useState(true);
  const [acessoLocErro, setAcessoLocErro] = useState('');

  // Estados da aba de Páginas
  const [paginas, setPaginas] = useState<PaginaPermissao[]>([]);
  const formPaginaPadrao: PaginaPermissao = { nome_pagina: '', endereco_route: '', permissoes_permitidas: [] };
  const [formPagina, setFormPagina] = useState<PaginaPermissao>(formPaginaPadrao);
  const [editandoPaginaId, setEditandoPaginaId] = useState<number | null>(null);
  const [filtroSetorPagina, setFiltroSetorPagina] = useState('');
  const [filtroHubPagina, setFiltroHubPagina] = useState('');

  // Estados da aba de Setores
  const [setores, setSetores] = useState<Setor[]>([]);
  const [novoSetor, setNovoSetor] = useState('');
  const [salvandoSetor, setSalvandoSetor] = useState(false);

  // Estados da aba de Acessos ao Portal do Funcionário
  const [acessosPortal, setAcessosPortal] = useState<AcessoPortal[]>([]);
  const [loadingPortal, setLoadingPortal] = useState(true);
  const [buscaPortal, setBuscaPortal] = useState('');

  const [feedback, setFeedback] = useState<{ show: boolean; msg: string; type: 'success' | 'error' }>({ show: false, msg: '', type: 'success' });

  useEffect(() => {
    if (!authLoading && !acessoNegado) {
      carregarUsuarios();
      carregarPaginas();
      carregarSetores();
      carregarAcessosPortal();
      carregarEmpresasEVinculos();
      supabase.from('folha_funcionarios').select('id, nome_completo, celular, ativo, eh_vendedor').order('nome_completo')
        .then(({ data }) => setFichas((data || []) as FichaColaborador[]));
    }
  }, [authLoading, acessoNegado]);

  // ============================================================================
  // OPERAÇÕES: COLABORADORES
  // ============================================================================
  const carregarUsuarios = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.from('perfis_usuarios').select('*').order('nome');
      if (error) throw error;
      if (data) setUsuarios(data as UsuarioAuth[]);
    } catch (error) {
      console.error(error);
      mostrarFeedback('Erro ao carregar lista de usuários.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const carregarEmpresasEVinculos = async () => {
    try {
      const [empresasRes, vinculosRes] = await Promise.all([
        supabase.from('empresas').select('id, nome').order('nome'),
        supabase.from('perfis_usuarios_empresas').select('perfil_id, empresa_id'),
      ]);
      if (empresasRes.error) throw empresasRes.error;
      setEmpresasPerm((empresasRes.data || []) as Empresa[]);

      const mapa: Record<string, number[]> = {};
      (vinculosRes.data || []).forEach((v: { perfil_id: string; empresa_id: number }) => {
        mapa[v.perfil_id] = [...(mapa[v.perfil_id] || []), v.empresa_id];
      });
      setVinculosPorUsuario(mapa);
    } catch (error) {
      console.error(error);
      mostrarFeedback('Erro ao carregar empresas e vínculos.', 'error');
    }
  };

  const alternarEmpresaSelecionada = (lista: number[], id: number): number[] =>
    lista.includes(id) ? lista.filter(x => x !== id) : [...lista, id];

  const abrirModalEdicao = (user: UsuarioAuth) => {
    setEmpresasSelecionadasEdicao(vinculosPorUsuario[user.id] || []);
    setModalEdicao({ open: true, user: { ...user } });
    setAcessoLoc(null); setAcessoLocErro('');
    carregarAcessoLocacaoAction(user.id, accessToken).then(r => {
      if (!r.ok || !r.info) { setAcessoLocErro(r.erro || 'Não carregou o acesso de locação.'); return; }
      setAcessoLoc(r.info.acesso); setAcessoLocConfigurado(r.info.configurado);
    });
  };

  const sincronizarVinculoEmpresas = async (perfilId: string, empresaIds: number[]) => {
    const resultado = await vincularEmpresasUsuarioAction({ perfilId, empresaIds, usuarioNome: usuarioAtual }, accessToken);
    if (!resultado.success) throw new Error(resultado.message || 'Falha ao vincular empresas.');
    setVinculosPorUsuario(prev => ({ ...prev, [perfilId]: empresaIds }));
  };

  const salvarPermissao = async () => {
    if (!modalEdicao.user) return;
    setLoading(true);
    try {
      // Gravação e log de auditoria no servidor (./actions.ts)
      const res = await atualizarAcessoUsuarioAction({
        perfilId: modalEdicao.user.id, permissao: modalEdicao.user.permissao, ativo: modalEdicao.user.ativo, usuarioNome: usuarioAtual,
        funcionarioId: modalEdicao.user.funcionario_id ?? null,
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      await sincronizarVinculoEmpresas(modalEdicao.user.id, empresasSelecionadasEdicao);

      if (acessoLoc && !ehAdministradorGlobal(modalEdicao.user.permissao)) {
        const rl = await salvarAcessoLocacaoAction({ perfilId: modalEdicao.user.id, usuarioNome: usuarioAtual, acesso: acessoLoc }, accessToken);
        if (!rl.ok) throw new Error(`Acesso salvo, mas o de Locação não: ${rl.erro}`);
      }

      setUsuarios(usuarios.map(u => u.id === modalEdicao.user?.id ? modalEdicao.user : u));
      mostrarFeedback('Permissões atualizadas com sucesso!', 'success');
      setModalEdicao({ open: false, user: null });
    } catch (error: any) {
      console.error(error);
      mostrarFeedback(error.message || 'Erro ao atualizar permissões no banco.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const gerarSenhaAleatoria = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
    let senha = '';
    for (let i = 0; i < 12; i++) senha += chars[Math.floor(Math.random() * chars.length)];
    return senha;
  };

  const abrirModalNovoUsuario = () => {
    setNovoUsuario({ nome: '', email: '', senha: gerarSenhaAleatoria(), permissao: setores[0]?.nome || '' });
    setEmpresasSelecionadasNovo([]);
    setModalNovoUsuario(true);
  };

  const criarNovoUsuario = async () => {
    if (!novoUsuario.nome.trim() || !novoUsuario.email.trim() || !novoUsuario.permissao) {
      return mostrarFeedback('Preencha nome, e-mail e setor de permissão.', 'error');
    }
    if (novoUsuario.senha.length < 8) {
      return mostrarFeedback('A senha precisa ter pelo menos 8 caracteres.', 'error');
    }

    setCriandoUsuario(true);
    try {
      const resultado = await criarUsuarioAcesso({
        nome: novoUsuario.nome,
        email: novoUsuario.email,
        senha: novoUsuario.senha,
        permissao: novoUsuario.permissao,
        usuarioNome: usuarioAtual,
        empresaIds: empresasSelecionadasNovo,
      }, accessToken);

      if (!resultado.success) throw new Error(resultado.message);

      mostrarFeedback('Usuário registrado com sucesso!', 'success');
      setModalNovoUsuario(false);
      carregarUsuarios();
    } catch (error: any) {
      mostrarFeedback(error.message || 'Erro ao registrar usuário.', 'error');
    } finally {
      setCriandoUsuario(false);
    }
  };

  // ============================================================================
  // OPERAÇÕES: PÁGINAS E ROTAS DO SISTEMA
  // ============================================================================
  const carregarPaginas = async () => {
    try {
      const { data, error } = await supabase.from('parametros_paginas_permissoes').select('*').order('nome_pagina');
      if (error) throw error;
      if (data) setPaginas(data as PaginaPermissao[]);
    } catch (error) {
      console.error(error);
    }
  };

  const handleCheckboxPage = (perm: NivelPermissao, checked: boolean) => {
    if (checked) {
      setFormPagina(prev => ({ ...prev, permissoes_permitidas: [...prev.permissoes_permitidas, perm] }));
    } else {
      setFormPagina(prev => ({ ...prev, permissoes_permitidas: prev.permissoes_permitidas.filter(p => p !== perm) }));
    }
  };

  const salvarConfigPagina = async () => {
    if (!formPagina.nome_pagina.trim() || !formPagina.endereco_route.trim()) {
      return toast('Nome da página e Endereço (URL) são obrigatórios.', 'error');
    }

    setLoading(true);
    try {
      const res = await salvarPaginaPermissaoAction({
        id: editandoPaginaId, nome_pagina: formPagina.nome_pagina, endereco_route: formPagina.endereco_route,
        permissoes_permitidas: formPagina.permissoes_permitidas, usuarioNome: usuarioAtual,
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      mostrarFeedback(editandoPaginaId ? 'Rota atualizada com sucesso!' : 'Nova rota mapeada com sucesso!', 'success');
      setFormPagina(formPaginaPadrao);
      setEditandoPaginaId(null);
      carregarPaginas();
    } catch (error: any) {
      toast(error.message || 'Erro ao salvar parametrização da página.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const prepararEdicaoPagina = (p: PaginaPermissao) => {
    setFormPagina(p);
    setEditandoPaginaId(p.id || null);
  };

  const deletarMapeamentoPagina = async (id: number, nome: string) => {
    if (!(await confirmar({ message: `Remover as regras de acesso da página "${nome}"? Colaboradores comuns poderão acessar a rota diretamente se ela não estiver no banco.`, danger: true, confirmLabel: 'Remover' }))) return;
    
    setLoading(true);
    try {
      const res = await removerPaginaPermissaoAction({ id, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      mostrarFeedback('Mapeamento de rota removido.', 'success');
      if (editandoPaginaId === id) { setFormPagina(formPaginaPadrao); setEditandoPaginaId(null); }
      carregarPaginas();
    } catch (error: any) {
      console.error(error);
      mostrarFeedback(error.message || 'Erro ao remover rota.', 'error');
    } finally {
      setLoading(false);
    }
  };

  // ============================================================================
  // OPERAÇÕES: PERMISSÃO 2FA
  // ============================================================================
  const alternar2FA = async (p: PaginaPermissao) => {
    const novoValor = !p.requer_2fa;
    try {
      const res = await alternar2faPaginaAction({ id: p.id!, requer2fa: novoValor, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      setPaginas(paginas.map(x => x.id === p.id ? { ...x, requer_2fa: novoValor } : x));
      mostrarFeedback(`2FA ${novoValor ? 'ativado' : 'desativado'} para "${p.nome_pagina}".`, 'success');
    } catch (error) {
      console.error(error);
      mostrarFeedback('Erro ao atualizar exigência de 2FA.', 'error');
    }
  };

  // ============================================================================
  // OPERAÇÕES: SETORES DE PERMISSÃO
  // ============================================================================
  const carregarSetores = async () => {
    try {
      const { data, error } = await supabase.from('parametros_setores_permissao').select('*').order('nome');
      if (error) throw error;
      if (data) setSetores(data as Setor[]);
    } catch (error) {
      console.error(error);
      mostrarFeedback('Erro ao carregar setores de permissão.', 'error');
    }
  };

  const adicionarSetor = async () => {
    const nome = novoSetor.toUpperCase().trim();
    if (!nome) return;

    setSalvandoSetor(true);
    try {
      const res = await adicionarSetorPermissaoAction({ nome, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      setNovoSetor('');
      mostrarFeedback('Setor cadastrado com sucesso!', 'success');
      carregarSetores();
    } catch (error: any) {
      mostrarFeedback(error.message || 'Erro ao cadastrar setor.', 'error');
    } finally {
      setSalvandoSetor(false);
    }
  };

  const removerSetor = async (setor: Setor) => {
    const paginasComUso = paginas.filter(p => p.permissoes_permitidas.includes(setor.nome)).length;
    const usuariosComUso = usuarios.filter(u => u.permissao === setor.nome).length;

    const aviso = (paginasComUso > 0 || usuariosComUso > 0)
      ? ` Atenção: este setor está em uso em ${paginasComUso} página(s) e ${usuariosComUso} colaborador(es) — eles não serão alterados, mas o setor deixará de aparecer nas opções.`
      : '';

    if (!(await confirmar({ message: `Remover o setor "${setor.nome}"?${aviso}`, danger: true, confirmLabel: 'Remover' }))) return;

    try {
      const res = await removerSetorPermissaoAction({ id: setor.id, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      mostrarFeedback('Setor removido.', 'success');
      carregarSetores();
    } catch (error: any) {
      console.error(error);
      mostrarFeedback(error.message || 'Erro ao remover setor.', 'error');
    }
  };

  // ============================================================================
  // OPERAÇÕES: ACESSOS AO PORTAL DO FUNCIONÁRIO (somente leitura)
  // ============================================================================
  const carregarAcessosPortal = async () => {
    setLoadingPortal(true);
    try {
      const resultado = await listarAcessosPortalAction(accessToken);
      if (!resultado.success) throw new Error(resultado.message);
      setAcessosPortal(resultado.data as AcessoPortal[]);
    } catch (error: any) {
      console.error(error);
      mostrarFeedback(error.message || 'Erro ao carregar acessos do Portal do Funcionário.', 'error');
    } finally {
      setLoadingPortal(false);
    }
  };

  // ============================================================================
  // FILTROS E AUXILIARES
  // ============================================================================
  const mostrarFeedback = (msg: string, type: 'success' | 'error') => {
    setFeedback({ show: true, msg, type });
    setTimeout(() => setFeedback({ show: false, msg: '', type: 'success' }), 3000);
  };

  const usuariosFiltrados = useMemo(() => {
    return usuarios
      .filter(u =>
        u.nome.toLowerCase().includes(busca.toLowerCase()) ||
        u.email.toLowerCase().includes(busca.toLowerCase()) ||
        u.permissao.toLowerCase().includes(busca.toLowerCase())
      )
      .sort((a, b) => Number(b.ativo) - Number(a.ativo));
  }, [usuarios, busca]);

  const paginasFiltradas = useMemo(() => {
    return paginas
      .filter(p =>
        p.nome_pagina.toLowerCase().includes(buscaPagina.toLowerCase()) ||
        p.endereco_route.toLowerCase().includes(buscaPagina.toLowerCase())
      )
      .filter(p => {
        if (!filtroSetorPagina) return true;
        if (filtroSetorPagina === '__SEM_ACESSO__') return p.permissoes_permitidas.length === 0;
        return p.permissoes_permitidas.includes(filtroSetorPagina);
      })
      .filter(p => !filtroHubPagina || hubsDaRota(p.endereco_route).includes(filtroHubPagina));
  }, [paginas, buscaPagina, filtroSetorPagina, filtroHubPagina]);

  const paginasFiltradasSeguranca = useMemo(() => {
    return paginas.filter(p =>
      p.nome_pagina.toLowerCase().includes(buscaSeguranca.toLowerCase()) ||
      p.endereco_route.toLowerCase().includes(buscaSeguranca.toLowerCase())
    );
  }, [paginas, buscaSeguranca]);

  const acessosPortalFiltrados = useMemo(() => {
    const termo = buscaPortal.toLowerCase();
    return acessosPortal.filter(a =>
      a.funcionario_nome.toLowerCase().includes(termo) ||
      (a.cargo || '').toLowerCase().includes(termo) ||
      a.cpf.includes(termo.replace(/\D/g, ''))
    );
  }, [acessosPortal, buscaPortal]);

  const getBadgeColor = (permissao: NivelPermissao) => {
    switch(permissao) {
      case 'ADMINISTRADOR': return 'bg-purple-100 text-purple-700 border-purple-300';
      case 'FINANCEIRO': return 'bg-green-100 text-green-700 border-green-300';
      case 'ESTOQUE': return 'bg-amber-100 text-amber-700 border-amber-300';
      case 'ADMINISTRATIVO': return 'bg-blue-100 text-blue-700 border-blue-300';
      case 'OPERACIONAL': return 'bg-surface-muted text-ink border-line-strong';
      default: return 'bg-surface-muted text-ink border-line-strong';
    }
  };

  // Só quem é literalmente "Administrador" enxerga todas as empresas por
  // padrão (ver app/lib/permissoes.ts: ehAdministradorGlobal) — Diretoria e
  // Gerência, mesmo caindo no balde ADMINISTRADOR de acesso de rota, ficam
  // com vínculo explícito igual a qualquer outro usuário.
  const descricaoEmpresasDe = (user: UsuarioAuth): string => {
    if (ehAdministradorGlobal(user.permissao)) return 'Todas (Administrador)';
    const ids = vinculosPorUsuario[user.id] || [];
    if (ids.length === 0) return 'Nenhuma empresa vinculada';
    return ids.map(id => empresasPerm.find(e => e.id === id)?.nome || '?').join(', ');
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar a Gestão de Acessos e Diretórios." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics/>

      <div className="px-4 md:px-8 pt-2 pb-4 flex-shrink-0">
        <CabecalhoPagina titulo="Gestão de Acessos e Diretórios" descricao="Controle contas de usuários e regras de segurança de páginas dinamicamente." />
        <div className="mt-4">
          <Abas
            abas={[
              { id: 'usuarios', rotulo: '👤 Usuários' },
              { id: 'paginas', rotulo: '🖥️ Páginas' },
              { id: 'hubs', rotulo: '↕️ Ordem dos Hubs' },
              { id: 'setores', rotulo: '🏷️ Setores' },
              { id: 'portal', rotulo: '📱 Portal' },
              { id: 'seguranca', rotulo: '🔐 Permissão 2FA' },
            ]}
            ativa={abaAtiva}
            onChange={setAbaAtiva}
          />
        </div>
      </div>

      {/* FEEDBACK POPUP */}
      {feedback.show && (
        <div className={`fixed top-6 right-8 px-6 py-3 rounded-lg shadow-xl z-50 font-semibold text-xs ${feedback.type === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>
          {feedback.type === 'success' ? <><Icone emoji="✅" /> </> : <><Icone emoji="❌" /> </>}{feedback.msg}
        </div>
      )}

      {/* ==================================================================== */}
      {/* MÓDULO 1: GERENCIAMENTO DE COLABORADORES */}
      {/* ==================================================================== */}
      {abaAtiva === 'hubs' && <OrdemHubs accessToken={accessToken} />}

      {abaAtiva === 'usuarios' && (
        <>
          <div className="px-4 md:px-8 pb-4 flex flex-col md:flex-row justify-between items-center gap-4 flex-shrink-0">
            <div className="w-full md:w-1/2">
              <input 
                type="text" 
                placeholder="Buscar colaborador por nome, e-mail ou setor..." 
                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
              />
            </div>
            <button
              onClick={abrirModalNovoUsuario}
              className={`${botaoCls('primario', 'sm')} w-full md:w-auto`}
            >
              <Icone emoji="➕" /> Registrar Novo Usuário
            </button>
          </div>

          <div className="px-4 md:px-8 pb-8 flex-grow overflow-hidden flex flex-col">
            {loading ? (
              <div className="bg-surface rounded-lg shadow-sm border border-line text-center py-12 text-subtle font-semibold">Carregando lista de segurança...</div>
            ) : usuariosFiltrados.length === 0 ? (
              <div className="bg-surface rounded-lg shadow-sm border border-line text-center py-12 text-subtle font-semibold">Nenhum registro localizado.</div>
            ) : (
              <>
                {/* Mobile: cartões empilhados — a tabela de 4 colunas fica
                    apertada demais numa tela de celular. */}
                <div className="md:hidden space-y-3 overflow-auto">
                  {usuariosFiltrados.map(user => (
                    <div key={user.id} className={`bg-surface rounded-lg shadow-sm border border-line p-4 ${!user.ativo ? 'opacity-40 bg-surface-alt' : ''}`}>
                      <div className="flex items-start justify-between gap-2 mb-3">
                        <div className="flex items-start gap-2 min-w-0">
                          <div className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${user.ativo ? 'bg-green-500 shadow-sm' : 'bg-red-500 shadow-sm'}`}></div>
                          <div className="min-w-0">
                            <strong className="block text-title font-semibold leading-tight">{user.nome}</strong>
                            <span className="text-xs text-muted font-semibold break-all">{user.email}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className={`px-3 py-1 border rounded-full text-[11px] font-bold tracking-widest ${getBadgeColor(user.permissao)}`}>
                          {user.permissao}
                        </span>
                        <button onClick={() => abrirModalEdicao(user)} className={`${botaoCls('secundario', 'sm')} shrink-0`}>
                          <Icone emoji="⚙️" /> Gerenciar
                        </button>
                      </div>
                      <p className="text-[12px] text-muted font-medium mb-1"><Icone emoji="🏢" /> {descricaoEmpresasDe(user)}</p>
                      <p className="text-[12px] text-subtle font-medium">
                        {user.ultimo_acesso
                          ? `Último acesso: ${new Date(user.ultimo_acesso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                          : 'Nunca acessou'}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Desktop: tabela completa */}
                <div className="hidden md:block bg-surface rounded-lg shadow-sm border border-line flex-grow overflow-auto">
                  <table className={`${tab.tabela} min-w-[900px]`}>
                    <thead className="sticky top-0 z-10">
                      <tr className={tab.cabecalho}>
                        <th className={`${tab.th} w-20 text-center`}>Status</th>
                        <th className={tab.th}>Colaborador / E-mail</th>
                        <th className={tab.th}>Nível de Permissão Atribuído</th>
                        <th className={`${tab.th} w-44`}>Último Acesso</th>
                        <th className={`${tab.th} text-center w-40`}>Configuração</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line text-sm">
                      {usuariosFiltrados.map((user) => (
                        <tr key={user.id} className={`hover:bg-surface-alt transition-colors ${!user.ativo ? 'opacity-40 bg-surface-alt' : ''}`}>
                          <td className="p-4 text-center">
                            <div className={`w-3 h-3 rounded-full mx-auto ${user.ativo ? 'bg-green-500 shadow-sm' : 'bg-red-500 shadow-sm'}`}></div>
                          </td>
                          <td className="p-4">
                            <strong className="block text-title font-semibold">{user.nome}</strong>
                            <span className="text-xs text-muted font-semibold">{user.email}</span>
                            {user.funcionario_id && fichaPorId[user.funcionario_id] ? (
                              <span className="block text-[11px] font-semibold text-emerald-700 mt-1">
                                <Icone emoji="🔗" /> {fichaPorId[user.funcionario_id].nome_completo}{fichaPorId[user.funcionario_id].celular ? ` · 💬 ${mascararCelular(fichaPorId[user.funcionario_id].celular)}` : ' · sem celular na ficha'}{fichaPorId[user.funcionario_id].eh_vendedor && fichaPorId[user.funcionario_id].ativo ? ' · 🧑‍💼 vendedor' : ''}
                              </span>
                            ) : (
                              <span className="block text-[12px] font-medium text-subtle mt-1">Sem colaborador vinculado</span>
                            )}
                          </td>
                          <td className="p-4">
                            <span className={`px-3 py-1 border rounded-full text-[11px] font-bold tracking-widest ${getBadgeColor(user.permissao)}`}>
                              {user.permissao}
                            </span>
                            <span className="block text-[12px] text-muted font-medium mt-1"><Icone emoji="🏢" /> {descricaoEmpresasDe(user)}</span>
                          </td>
                          <td className="p-4 text-xs text-muted font-semibold">
                            {user.ultimo_acesso
                              ? new Date(user.ultimo_acesso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                              : <span className="text-subtle">Nunca acessou</span>}
                          </td>
                          <td className="p-4 text-center">
                            <button onClick={() => abrirModalEdicao(user)} className={botaoCls('secundario', 'sm')}>
                              <Icone emoji="⚙️" /> Gerenciar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* ==================================================================== */}
      {/* MÓDULO 2: DIRETÓRIO DE PÁGINAS E ROTAS PROTEGIDAS */}
      {/* ==================================================================== */}
      {abaAtiva === 'paginas' && (
        <div className="px-4 md:px-8 pb-8 flex-grow flex flex-col lg:flex-row gap-6 overflow-hidden">
          
          {/* Form lateral de inserção/edição */}
          <div className="w-full lg:w-[400px] bg-surface p-5 rounded-xl shadow-sm border border-line h-fit space-y-4">
            <div className="border-b border-line pb-2">
              <h2 className="text-base font-semibold text-title">
                {editandoPaginaId ? 'Editar Página Protegida' : 'Mapear Nova Rota'}
              </h2>
              <p className="text-[12px] text-subtle font-medium mt-0.5">Defina as diretrizes do motor de proteção</p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Nome Identificador da Página</label>
                <input type="text" placeholder="Ex: CONTROLE DE ESTOQUE" value={formPagina.nome_pagina} onChange={e => setFormPagina({...formPagina, nome_pagina: e.target.value})} className="w-full text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Caminho da Rota / Endereço (URL)</label>
                <input type="text" placeholder="Ex: /admin/estoque" value={formPagina.endereco_route} onChange={e => setFormPagina({...formPagina, endereco_route: e.target.value})} className="w-full text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-2">Setores com Acesso Permitido</label>
                <div className="bg-surface-alt border border-line rounded-lg p-3 space-y-2 max-h-[220px] overflow-y-auto shadow-inner">
                  {setores.length === 0 && (
                    <p className="text-[12px] text-subtle font-medium">Nenhum setor cadastrado. Crie um na aba "Setores de Permissão".</p>
                  )}
                  {setores.map(s => {
                    const incluso = formPagina.permissoes_permitidas.includes(s.nome);
                    return (
                      <label key={s.id} className="flex items-center gap-3 font-semibold text-xs text-title cursor-pointer hover:bg-line/50 p-1 rounded transition-colors select-none">
                        <input
                          type="checkbox"
                          checked={incluso}
                          onChange={e => handleCheckboxPage(s.nome, e.target.checked)}
                          className="w-4 h-4 accent-accent"
                        />
                        {s.nome}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 flex gap-2">
                {editandoPaginaId && (
                  <button onClick={() => { setFormPagina(formPaginaPadrao); setEditandoPaginaId(null); }} className="bg-surface-muted text-muted font-bold text-[11px] px-4 py-3 rounded-lg hover:bg-line transition-colors">
                    Limpar
                  </button>
                )}
                {/* <-- CORRIGIDO AQUI --> */}
                <button onClick={salvarConfigPagina} disabled={loading} className={`${botaoCls('primario', 'sm')} w-full`}>
                  {loading ? '...' : editandoPaginaId ? <><Icone emoji="💾" /> Gravar Alterações</> : <><Icone emoji="➕" /> Ativar Proteção de Rota</>}
                </button>
              </div>
            </div>
          </div>

          {/* Grid/Tabela de visualização das rotas protegidas */}
          <div className="flex-grow bg-surface rounded-xl shadow-sm border border-line overflow-hidden flex flex-col h-full">
            <div className="p-4 border-b border-line bg-surface-alt flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                placeholder="Filtrar rotas por endereço ou nome da página..."
                value={buscaPagina} onChange={e => setBuscaPagina(e.target.value)}
                className="w-full max-w-md text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
              <select
                value={filtroHubPagina}
                onChange={e => setFiltroHubPagina(e.target.value)}
                className="w-full sm:w-56 text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              >
                <option value="">Todos os hubs</option>
                {[...HUBS].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map(h => (
                  <option key={h.rota} value={h.rota}>{h.nome}</option>
                ))}
              </select>
              <select
                value={filtroSetorPagina}
                onChange={e => setFiltroSetorPagina(e.target.value)}
                className="w-full sm:w-56 text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              >
                <option value="">Todos os setores</option>
                {setores.map(s => (
                  <option key={s.id} value={s.nome}>{s.nome}</option>
                ))}
                <option value="__SEM_ACESSO__">Sem acesso configurado</option>
              </select>
            </div>
            
            <div className="overflow-auto flex-grow">
              {paginasFiltradas.length === 0 ? (
                <p className="text-center py-12 text-subtle font-semibold text-xs">Nenhuma rota configurada nesta visualização.</p>
              ) : (
                <>
                  {/* Mobile: cartões empilhados */}
                  <div className="md:hidden space-y-3 p-4">
                    {paginasFiltradas.map(p => (
                      <div key={p.id} className="bg-surface-alt rounded-lg border border-line p-3">
                        <strong className="block text-title font-semibold">{p.nome_pagina}</strong>
                        <code className="text-xs text-accent font-mono bg-blue-50/70 border border-blue-100 rounded px-1.5 py-0.5 mt-1 inline-block">{p.endereco_route}</code>
                        <div className="flex flex-wrap gap-1 mt-2">
                          {p.permissoes_permitidas.map(perm => (
                            <span key={perm} className={`px-2 py-0.5 border rounded-full text-[11px] font-bold tracking-wider ${getBadgeColor(perm)}`}>
                              {perm}
                            </span>
                          ))}
                          {p.permissoes_permitidas.length === 0 && (
                            <span className="text-red-600 bg-red-50 border border-red-200 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset tracking-wider"><Icone emoji="⛔" /> BLOQUEIO TOTAL (Sem acessos)</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-3">
                          <button onClick={() => prepararEdicaoPagina(p)} className="flex-1 bg-blue-50 border border-blue-200 text-sky-700 font-semibold text-[11px] px-3 py-2 rounded-md hover:bg-blue-100 transition-colors">
                            Editar
                          </button>
                          <button onClick={() => deletarMapeamentoPagina(p.id!, p.nome_pagina)} className="flex-1 bg-red-50 border border-red-200 text-red-600 font-semibold text-[11px] px-3 py-2 rounded-md hover:bg-red-100 transition-colors">
                            Excluir
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop: tabela completa */}
                  <table className="hidden md:table w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr className={tab.cabecalho}>
                        <th className={tab.th}>Página Mapeada / Rota de Endereço</th>
                        <th className={tab.th}>Setores com Permissão Concedida</th>
                        <th className={`${tab.th} text-center w-48`}>Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line text-sm font-medium">
                      {paginasFiltradas.map(p => (
                        <tr key={p.id} className="hover:bg-surface-alt transition-colors">
                          <td className="p-4">
                            <strong className="block text-title font-semibold">{p.nome_pagina}</strong>
                            <code className="text-xs text-accent font-mono bg-blue-50/70 border border-blue-100 rounded px-1.5 py-0.5 mt-1 inline-block">{p.endereco_route}</code>
                          </td>
                          <td className="p-4">
                            <div className="flex flex-wrap gap-1 max-w-[400px]">
                              {p.permissoes_permitidas.map(perm => (
                                <span key={perm} className={`px-2 py-0.5 border rounded-full text-[11px] font-bold tracking-wider ${getBadgeColor(perm)}`}>
                                  {perm}
                                </span>
                              ))}
                              {p.permissoes_permitidas.length === 0 && (
                                <span className="text-red-600 bg-red-50 border border-red-200 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset tracking-wider"><Icone emoji="⛔" /> BLOQUEIO TOTAL (Sem acessos)</span>
                              )}
                            </div>
                          </td>
                          <td className="p-4 text-center">
                            <div className="flex justify-center items-center gap-2">
                              <button onClick={() => prepararEdicaoPagina(p)} className="bg-blue-50 border border-blue-200 text-sky-700 font-semibold text-[11px] px-3 py-1.5 rounded-md hover:bg-blue-100 transition-colors">
                                Editar
                              </button>
                              <button onClick={() => deletarMapeamentoPagina(p.id!, p.nome_pagina)} className="bg-red-50 border border-red-200 text-red-600 font-semibold text-[11px] px-3 py-1.5 rounded-md hover:bg-red-100 transition-colors">
                                Excluir
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>

        </div>
      )}

      {/* ==================================================================== */}
      {/* MÓDULO 3: SETORES DE PERMISSÃO */}
      {/* ==================================================================== */}
      {abaAtiva === 'setores' && (
        <div className="px-4 md:px-8 pb-8 flex-grow flex flex-col lg:flex-row gap-6 overflow-hidden">

          {/* Form de cadastro de novo setor */}
          <div className="w-full lg:w-[400px] bg-surface p-5 rounded-xl shadow-sm border border-line h-fit space-y-4">
            <div className="border-b border-line pb-2">
              <h2 className="text-base font-semibold text-title">Novo Setor de Permissão</h2>
              <p className="text-[12px] text-subtle font-medium mt-0.5">Setores aparecem como opção ao configurar colaboradores e páginas</p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Nome do Setor</label>
                <input
                  type="text"
                  placeholder="Ex: LOGÍSTICA"
                  value={novoSetor}
                  onChange={e => setNovoSetor(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && adicionarSetor()}
                  className="w-full text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
              </div>
              <button
                onClick={adicionarSetor}
                disabled={salvandoSetor || !novoSetor.trim()}
                className={`${botaoCls('alerta', 'sm')} w-full`}
              >
                {salvandoSetor ? '...' : <><Icone emoji="➕" /> Cadastrar Setor</>}
              </button>
            </div>
          </div>

          {/* Lista de setores cadastrados */}
          <div className="flex-grow bg-surface rounded-xl shadow-sm border border-line overflow-hidden flex flex-col h-full">
            <div className="overflow-auto flex-grow">
              {setores.length === 0 ? (
                <p className="text-center py-12 text-subtle font-semibold text-xs">Nenhum setor cadastrado.</p>
              ) : (
                <>
                  {/* Mobile: cartões empilhados */}
                  <div className="md:hidden space-y-2 p-4">
                    {setores.map(s => {
                      const paginasComUso = paginas.filter(p => p.permissoes_permitidas.includes(s.nome)).length;
                      const usuariosComUso = usuarios.filter(u => u.permissao === s.nome).length;
                      return (
                        <div key={s.id} className="bg-surface-alt rounded-lg border border-line p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className={`inline-block px-3 py-1 border rounded-full text-[11px] font-bold tracking-widest ${getBadgeColor(s.nome)}`}>
                              {s.nome}
                            </span>
                            <p className="text-[11px] text-muted font-semibold mt-1.5">
                              {paginasComUso} página(s) · {usuariosComUso} colaborador(es)
                            </p>
                          </div>
                          <button onClick={() => removerSetor(s)} className="shrink-0 bg-red-50 border border-red-200 text-red-600 font-semibold text-[11px] px-3 py-1.5 rounded-md hover:bg-red-100 transition-colors">
                            Excluir
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop: tabela completa */}
                  <table className="hidden md:table w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr className={tab.cabecalho}>
                        <th className={tab.th}>Setor</th>
                        <th className={tab.th}>Em uso</th>
                        <th className={`${tab.th} text-center w-32`}>Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line text-sm font-medium">
                      {setores.map(s => {
                        const paginasComUso = paginas.filter(p => p.permissoes_permitidas.includes(s.nome)).length;
                        const usuariosComUso = usuarios.filter(u => u.permissao === s.nome).length;
                        return (
                          <tr key={s.id} className="hover:bg-surface-alt transition-colors">
                            <td className="p-4">
                              <span className={`px-3 py-1 border rounded-full text-[11px] font-bold tracking-widest ${getBadgeColor(s.nome)}`}>
                                {s.nome}
                              </span>
                            </td>
                            <td className="p-4 text-xs text-muted font-semibold">
                              {paginasComUso} página(s) · {usuariosComUso} colaborador(es)
                            </td>
                            <td className="p-4 text-center">
                              <button onClick={() => removerSetor(s)} className="bg-red-50 border border-red-200 text-red-600 font-semibold text-[11px] px-3 py-1.5 rounded-md hover:bg-red-100 transition-colors">
                                Excluir
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>

        </div>
      )}

      {/* ==================================================================== */}
      {/* MÓDULO 4: ACESSOS AO PORTAL DO FUNCIONÁRIO (somente leitura) */}
      {/* ==================================================================== */}
      {abaAtiva === 'portal' && (
        <>
          <div className="px-4 md:px-8 pb-4 flex flex-col md:flex-row justify-between items-center gap-4 flex-shrink-0">
            <div className="w-full md:w-1/2">
              <input
                type="text"
                placeholder="Buscar colaborador por nome, cargo ou CPF..."
                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={buscaPortal}
                onChange={(e) => setBuscaPortal(e.target.value)}
              />
            </div>
            <span className="text-xs font-medium text-muted bg-surface border border-line px-4 py-3 rounded-lg shadow-sm">
              {acessosPortal.length} colaborador(es) com acesso criado
            </span>
          </div>

          <div className="px-4 md:px-8 pb-8 flex-grow overflow-hidden flex flex-col">
            {loadingPortal ? (
              <div className="bg-surface rounded-lg shadow-sm border border-line text-center py-12 text-subtle font-semibold">Carregando colaboradores...</div>
            ) : acessosPortalFiltrados.length === 0 ? (
              <div className="bg-surface rounded-lg shadow-sm border border-line text-center py-12 text-subtle font-semibold">Nenhum colaborador com cadastro de acesso encontrado.</div>
            ) : (
              <>
                {/* Mobile: cartões empilhados — 6 colunas não cabem numa
                    tela de celular sem espremer ou cortar texto. */}
                <div className="md:hidden space-y-3 overflow-auto">
                  {acessosPortalFiltrados.map(a => (
                    <div key={a.id} className={`bg-surface rounded-lg shadow-sm border border-line p-4 ${a.funcionario_ativo === false ? 'opacity-40 bg-surface-alt' : ''}`}>
                      <div className="mb-2">
                        <strong className="block text-title font-semibold leading-tight">{a.funcionario_nome}</strong>
                        <span className="text-[11px] text-subtle font-medium">{a.cargo || 'Sem cargo'}</span>
                        {a.funcionario_ativo === false && (
                          <span className="block text-[11px] text-red-600 font-medium">Funcionário inativo</span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px] mb-2">
                        <div className="bg-surface-alt rounded-lg px-2.5 py-1.5">
                          <span className="block text-subtle font-medium text-[12px]">CPF</span>
                          <span className="font-mono font-semibold text-title">{formatarCpf(a.cpf)}</span>
                        </div>
                        <div className="bg-surface-alt rounded-lg px-2.5 py-1.5">
                          <span className="block text-subtle font-medium text-[12px]">Celular</span>
                          <span className="font-semibold text-title">{a.celular || '—'}</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted font-semibold">
                        <span>Cadastro: {a.criado_em ? new Date(a.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'}</span>
                        <span>{a.ultimo_acesso
                          ? `Acesso: ${new Date(a.ultimo_acesso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })}`
                          : <span className="text-subtle">Nunca acessou</span>}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop: tabela completa */}
                <div className="hidden md:block bg-surface rounded-lg shadow-sm border border-line flex-grow overflow-auto">
                  <table className={`${tab.tabela} min-w-[800px]`}>
                    <thead className="sticky top-0 z-10">
                      <tr className={tab.cabecalho}>
                        <th className={tab.th}>Colaborador</th>
                        <th className={tab.th}>Cargo</th>
                        <th className={tab.th}>CPF</th>
                        <th className={tab.th}>Celular</th>
                        <th className={tab.th}>Cadastro do Acesso</th>
                        <th className={tab.th}>Último Acesso</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line text-sm">
                      {acessosPortalFiltrados.map((a) => (
                        <tr key={a.id} className={`hover:bg-surface-alt transition-colors ${a.funcionario_ativo === false ? 'opacity-40 bg-surface-alt' : ''}`}>
                          <td className="p-4">
                            <strong className="block text-title font-semibold">{a.funcionario_nome}</strong>
                            {a.funcionario_ativo === false && (
                              <span className="text-[11px] text-red-600 font-medium">Funcionário inativo</span>
                            )}
                          </td>
                          <td className="p-4 text-xs text-muted font-semibold">{a.cargo || '—'}</td>
                          <td className="p-4 text-xs text-muted font-mono font-semibold">{formatarCpf(a.cpf)}</td>
                          <td className="p-4 text-xs text-muted font-semibold">{a.celular || '—'}</td>
                          <td className="p-4 text-xs text-muted font-semibold">
                            {a.criado_em ? new Date(a.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'}
                          </td>
                          <td className="p-4 text-xs text-muted font-semibold">
                            {a.ultimo_acesso
                              ? new Date(a.ultimo_acesso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                              : <span className="text-subtle">Nunca acessou</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* ==================================================================== */}
      {/* MÓDULO 5: PERMISSÃO 2FA POR PÁGINA/ROTA */}
      {/* ==================================================================== */}
      {abaAtiva === 'seguranca' && (
        <>
          <div className="px-4 md:px-8 pb-4 flex flex-col md:flex-row justify-between items-center gap-4 flex-shrink-0">
            <div className="w-full md:w-1/2">
              <input
                type="text"
                placeholder="Buscar página por nome ou endereço da rota..."
                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={buscaSeguranca}
                onChange={(e) => setBuscaSeguranca(e.target.value)}
              />
            </div>
            <span className="text-xs text-muted font-medium max-w-md text-center md:text-right">
              Páginas com 2FA ativo exigem um código do autenticador a cada nova sessão, além do login normal.
            </span>
          </div>

          <div className="px-4 md:px-8 pb-8 flex-grow overflow-hidden flex flex-col">
            {paginasFiltradasSeguranca.length === 0 ? (
              <div className="bg-surface rounded-lg shadow-sm border border-line text-center py-12 text-subtle font-semibold">Nenhuma página mapeada. Cadastre rotas na aba "Páginas".</div>
            ) : (
              <>
                {/* Mobile: cartões empilhados */}
                <div className="md:hidden space-y-3 overflow-auto">
                  {paginasFiltradasSeguranca.map(p => (
                    <div key={p.id} className="bg-surface rounded-lg shadow-sm border border-line p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <strong className="block text-title font-semibold leading-tight">{p.nome_pagina}</strong>
                        <code className="text-xs text-accent font-mono bg-blue-50/70 border border-blue-100 rounded px-1.5 py-0.5 mt-1 inline-block">{p.endereco_route}</code>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer select-none shrink-0">
                        <input type="checkbox" className="sr-only peer" checked={!!p.requer_2fa} onChange={() => alternar2FA(p)} />
                        <div className="w-11 h-6 bg-line-strong peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-surface after:border-line-strong after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-red-600 shadow-inner"></div>
                      </label>
                    </div>
                  ))}
                </div>

                {/* Desktop: tabela completa */}
                <div className="hidden md:block bg-surface rounded-lg shadow-sm border border-line flex-grow overflow-auto">
                  <table className={tab.tabela}>
                    <thead className="sticky top-0 z-10">
                      <tr className={tab.cabecalho}>
                        <th className={tab.th}>Página Mapeada / Rota de Endereço</th>
                        <th className={`${tab.th} text-center w-56`}>Exigir 2FA</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line text-sm">
                      {paginasFiltradasSeguranca.map(p => (
                        <tr key={p.id} className="hover:bg-surface-alt transition-colors">
                          <td className="p-4">
                            <strong className="block text-title font-semibold">{p.nome_pagina}</strong>
                            <code className="text-xs text-accent font-mono bg-blue-50/70 border border-blue-100 rounded px-1.5 py-0.5 mt-1 inline-block">{p.endereco_route}</code>
                          </td>
                          <td className="p-4 text-center">
                            <label className="relative inline-flex items-center cursor-pointer select-none">
                              <input type="checkbox" className="sr-only peer" checked={!!p.requer_2fa} onChange={() => alternar2FA(p)} />
                              <div className="w-11 h-6 bg-line-strong peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-surface after:border-line-strong after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-red-600 shadow-inner"></div>
                            </label>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* MODAL DE REGISTRO DE NOVO USUÁRIO */}
      {modalNovoUsuario && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)]">
            <div className="bg-navy p-5 flex justify-between items-center text-white shrink-0">
              <h3 className="font-bold text-sm">Registrar Novo Usuário</h3>
              <button onClick={() => setModalNovoUsuario(false)} className="text-white hover:text-red-400 text-2xl leading-none">&times;</button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Nome Completo</label>
                <input
                  type="text"
                  placeholder="Ex: João da Silva"
                  value={novoUsuario.nome}
                  onChange={e => setNovoUsuario({ ...novoUsuario, nome: e.target.value })}
                  className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">E-mail de Acesso</label>
                <input
                  type="email"
                  placeholder="Ex: joao@rentech.com.br"
                  value={novoUsuario.email}
                  onChange={e => setNovoUsuario({ ...novoUsuario, email: e.target.value })}
                  className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Senha Provisória</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={novoUsuario.senha}
                    onChange={e => setNovoUsuario({ ...novoUsuario, senha: e.target.value })}
                    className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  />
                  <button
                    type="button"
                    onClick={() => setNovoUsuario({ ...novoUsuario, senha: gerarSenhaAleatoria() })}
                    className="shrink-0 bg-surface-muted hover:bg-line text-muted font-bold text-[11px] px-3 rounded-lg transition-colors"
                  >
                    <Icone emoji="🎲" /> Gerar
                  </button>
                </div>
                <p className="text-[12px] text-subtle font-medium mt-1 leading-tight">Compartilhe esta senha com o colaborador — ele poderá alterá-la depois do primeiro acesso.</p>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Setor de Permissão</label>
                <select
                  className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={novoUsuario.permissao}
                  onChange={e => setNovoUsuario({ ...novoUsuario, permissao: e.target.value })}
                >
                  <option value="" disabled>Selecione um setor...</option>
                  {setores.map(s => <option key={s.id} value={s.nome}>{s.nome}</option>)}
                </select>
              </div>

              {!ehAdministradorGlobal(novoUsuario.permissao) && (
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-2">Empresas com Acesso Permitido</label>
                  <div className="bg-surface-alt border border-line rounded-lg p-3 space-y-2 max-h-[160px] overflow-y-auto shadow-inner">
                    {empresasPerm.length === 0 && (
                      <p className="text-[12px] text-subtle font-medium">Nenhuma empresa cadastrada. Crie uma em Parâmetros → Cadastro de Empresas.</p>
                    )}
                    {empresasPerm.map(e => (
                      <label key={e.id} className="flex items-center gap-3 font-semibold text-xs text-title cursor-pointer hover:bg-line/50 p-1 rounded transition-colors select-none">
                        <input
                          type="checkbox"
                          checked={empresasSelecionadasNovo.includes(e.id)}
                          onChange={() => setEmpresasSelecionadasNovo(alternarEmpresaSelecionada(empresasSelecionadasNovo, e.id))}
                          className="w-4 h-4 accent-accent"
                        />
                        {e.nome}
                      </label>
                    ))}
                  </div>
                  <p className="text-[12px] text-subtle font-medium mt-1 leading-tight">Sem nenhuma marcada, o usuário não verá funcionários de nenhuma empresa nas telas restritas.</p>
                </div>
              )}

            </div>
            {/* Botões fora da área que rola: sempre visíveis, mesmo em tela baixa */}
            <div className="shrink-0 px-6 pb-6 pt-4 border-t border-line bg-surface flex gap-3">
              <button onClick={() => setModalNovoUsuario(false)} className="flex-1 py-3.5 bg-surface-muted text-muted font-bold text-[11px] rounded-lg hover:bg-line transition-colors">Cancelar</button>
              <button onClick={criarNovoUsuario} disabled={criandoUsuario} className={`${botaoCls('primario', 'sm')} flex-1`}>{criandoUsuario ? '...' : 'Registrar Usuário'}</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL EXISTENTE DE EDIÇÃO DE ACESSO DO COLABORADOR */}
      {modalEdicao.open && modalEdicao.user && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)]">
            <div className="bg-navy p-5 flex justify-between items-center text-white shrink-0">
              <h3 className="font-bold text-sm">Privilégios de Acesso</h3>
              <button onClick={() => setModalEdicao({ open: false, user: null })} className="text-white hover:text-red-400 text-2xl leading-none">&times;</button>
            </div>
            
            <div className="p-6 space-y-6 overflow-y-auto">
              <div className="bg-surface-alt border border-line p-4 rounded-lg text-center shadow-inner">
                <div className="w-14 h-16 bg-accent text-white rounded-full flex items-center justify-center text-xl font-bold mx-auto mb-2">
                  {modalEdicao.user.nome.charAt(0)}
                </div>
                <strong className="block text-base text-title font-semibold">{modalEdicao.user.nome}</strong>
                <span className="text-xs text-muted font-semibold">{modalEdicao.user.email}</span>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-2">Papel no Ecossistema (Setor)</label>
                <select 
                  className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={modalEdicao.user.permissao}
                  onChange={(e) => setModalEdicao({ ...modalEdicao, user: { ...modalEdicao.user!, permissao: e.target.value as NivelPermissao } })}
                >
                  {setores.map(s => <option key={s.id} value={s.nome}>{s.nome}</option>)}
                </select>
                <p className="text-[12px] text-subtle font-medium mt-2 leading-tight">Este papel definirá quais painéis, simuladores e botões o usuário poderá visualizar.</p>
              </div>

              {!ehAdministradorGlobal(modalEdicao.user.permissao) && (
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-2">Empresas com Acesso Permitido</label>
                  <div className="bg-surface-alt border border-line rounded-lg p-3 space-y-2 max-h-[160px] overflow-y-auto shadow-inner">
                    {empresasPerm.length === 0 && (
                      <p className="text-[12px] text-subtle font-medium">Nenhuma empresa cadastrada. Crie uma em Parâmetros → Cadastro de Empresas.</p>
                    )}
                    {empresasPerm.map(e => (
                      <label key={e.id} className="flex items-center gap-3 font-semibold text-xs text-title cursor-pointer hover:bg-line/50 p-1 rounded transition-colors select-none">
                        <input
                          type="checkbox"
                          checked={empresasSelecionadasEdicao.includes(e.id)}
                          onChange={() => setEmpresasSelecionadasEdicao(alternarEmpresaSelecionada(empresasSelecionadasEdicao, e.id))}
                          className="w-4 h-4 accent-accent"
                        />
                        {e.nome}
                      </label>
                    ))}
                  </div>
                  <p className="text-[12px] text-subtle font-medium mt-1 leading-tight">Sem nenhuma marcada, o usuário não verá funcionários de nenhuma empresa nas telas restritas.</p>
                </div>
              )}

              <div>
                <label className="block text-[12px] font-medium text-muted mb-2">Colaborador vinculado (ficha do RH)</label>
                <select
                  className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={modalEdicao.user.funcionario_id || ''}
                  onChange={(e) => setModalEdicao({ ...modalEdicao, user: { ...modalEdicao.user!, funcionario_id: e.target.value || null } })}
                >
                  <option value="">— Nenhum —</option>
                  {fichas
                    .filter(fc => fc.ativo || fc.id === modalEdicao.user!.funcionario_id)
                    .filter(fc => fc.id === modalEdicao.user!.funcionario_id || !usuarios.some(u => u.id !== modalEdicao.user!.id && u.funcionario_id === fc.id))
                    .map(fc => <option key={fc.id} value={fc.id}>{fc.nome_completo}{fc.celular ? '' : ' (sem celular)'}</option>)}
                </select>
                {(() => {
                  const fc = modalEdicao.user.funcionario_id ? fichaPorId[modalEdicao.user.funcionario_id] : null;
                  if (!fc) return <p className="text-[12px] text-subtle font-medium mt-2 leading-tight">Sem vínculo, o "Esqueci minha senha" deste usuário só funciona por e-mail.</p>;
                  return fc.celular
                    ? <p className="text-[11px] text-emerald-700 font-semibold mt-2 leading-tight"><Icone emoji="💬" /> O código do "Esqueci minha senha" por WhatsApp vai para {mascararCelular(fc.celular)} (celular da ficha).</p>
                    : <p className="text-[11px] text-amber-600 font-semibold mt-2 leading-tight"><Icone emoji="⚠" /> A ficha deste colaborador não tem celular — cadastre na Ficha do Funcionário pra liberar o WhatsApp.</p>;
                })()}
              </div>


              {/* LOCAÇÃO: acesso às fichas de reserva/locação */}
              <div className="border border-violet-200 rounded-lg p-4 space-y-3 bg-violet-50/40">
                <label className="block text-[11px] font-medium text-violet-800">Locação — fichas dos clientes</label>
                {ehAdministradorGlobal(modalEdicao.user.permissao) ? (
                  <p className="text-[12px] text-muted font-medium leading-tight">Administrador: vê todas as fichas e pode tudo (criar, editar, excluir e aprovar qualquer desconto).</p>
                ) : acessoLocErro ? (
                  <p className="text-[11px] text-red-600 font-semibold">{acessoLocErro}</p>
                ) : !acessoLoc ? (
                  <p className="text-[12px] text-subtle font-medium">Carregando...</p>
                ) : (
                  <>
                    {!acessoLocConfigurado && <p className="text-[11px] text-amber-700 font-semibold leading-tight">Ainda não configurado — valendo o padrão de vendedor (só a carteira; sem vendedor ligado não vê fichas).</p>}
                    {(() => {
                      // vendedor = ficha do RH ligada acima, se ativa e marcada Vendedor (2026-12-17)
                      const fc = modalEdicao.user.funcionario_id ? fichaPorId[modalEdicao.user.funcionario_id] : null;
                      return (
                        <div>
                          <span className="block text-[12px] font-medium text-muted mb-1">Vendedor deste usuário</span>
                          {fc && fc.ativo && fc.eh_vendedor ? (
                            <p className="text-sm font-semibold text-ink"><Icone emoji="🧑‍💼" /> {fc.nome_completo}</p>
                          ) : (
                            <p className="text-sm font-semibold text-muted">Não é vendedor</p>
                          )}
                          <p className="text-[12px] text-subtle font-medium mt-1 leading-tight">
                            {fc && fc.ativo && fc.eh_vendedor
                              ? 'Vem da ficha do RH ligada acima. Define a carteira e a comissão; fichas novas saem com este vendedor.'
                              : fc
                                ? 'A ficha do RH ligada acima não está marcada como Vendedor. Para ser vendedor, marque "Vendedor" na Ficha do Funcionário (RH).'
                                : 'O vendedor vem da ficha do RH ligada a este usuário. Ligue a ficha acima e marque "Vendedor" na Ficha do Funcionário (RH).'}
                          </p>
                        </div>
                      );
                    })()}
                    <div>
                      <span className="block text-[12px] font-medium text-muted mb-1">Quais fichas vê</span>
                      <div className="grid grid-cols-2 gap-2">
                        {([['CARTEIRA', 'Só a carteira', 'Vendedor padrão: só os clientes dele'], ['TODAS', 'Todas', 'Gestão: todos os clientes e vendedores']] as const).map(([v, rot, desc]) => (
                          <button key={v} type="button" onClick={() => setAcessoLoc({ ...acessoLoc, escopo_fichas: v })}
                            className={`text-left p-2.5 rounded-lg border-2 ${acessoLoc.escopo_fichas === v ? 'border-violet-600 bg-surface' : 'border-line bg-surface/60'}`}>
                            <span className="block text-xs font-medium text-title">{rot}</span>
                            <span className="block text-[11px] text-muted font-semibold leading-tight">{desc}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {([['pode_criar', 'Inserir'], ['pode_editar', 'Editar'], ['pode_excluir', 'Excluir']] as const).map(([k, rot]) => (
                        <label key={k} className="flex items-center gap-2 bg-surface border border-line rounded-lg p-2 text-xs font-medium text-title cursor-pointer select-none">
                          <input type="checkbox" className="w-4 h-4 accent-violet-600" checked={acessoLoc[k]} onChange={e => setAcessoLoc({ ...acessoLoc, [k]: e.target.checked })} />{rot}
                        </label>
                      ))}
                    </div>
                    <p className="text-[12px] text-subtle font-medium leading-tight -mt-1">Inserir: novo orçamento e duplicar · Editar: alterar, enviar proposta, reservar · Excluir: cancelar, marcar perdido e apagar orçamento.</p>
                    <div className="grid grid-cols-2 gap-2 items-end">
                      <div>
                        <span className="block text-[12px] font-medium text-muted mb-1">Desconto máximo (%)</span>
                        <input type="number" min={0} max={100} step={0.5} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                          value={acessoLoc.desconto_max_pct} onChange={e => setAcessoLoc({ ...acessoLoc, desconto_max_pct: Number(e.target.value) })} />
                      </div>
                      <label className="flex items-center gap-2 bg-surface border border-line rounded-lg p-2.5 text-[11px] font-medium text-title cursor-pointer select-none">
                        <input type="checkbox" className="w-4 h-4 accent-violet-600" checked={acessoLoc.pode_aprovar_desconto} onChange={e => setAcessoLoc({ ...acessoLoc, pode_aprovar_desconto: e.target.checked })} />Aprova desconto acima do limite
                      </label>
                    </div>
                    <p className="text-[12px] text-subtle font-medium leading-tight -mt-1">Desconto contado sobre o preço da tabela. Acima do limite, a ficha fica aguardando aprovação (não envia proposta nem reserva).</p>
                  </>
                )}
              </div>

              <div className="flex items-center justify-between bg-surface-alt p-4 border border-line rounded-lg">
                <div>
                  <strong className="block text-sm text-ink font-semibold tracking-tight">Status da Conta</strong>
                  <span className="text-[12px] text-muted font-medium">Bloquear ou liberar acesso</span>
                </div>
                <label className="relative inline-flex items-center cursor-pointer select-none">
                  <input 
                    type="checkbox" 
                    className="sr-only peer" 
                    checked={modalEdicao.user.ativo}
                    onChange={(e) => setModalEdicao({ ...modalEdicao, user: { ...modalEdicao.user!, ativo: e.target.checked } })}
                  />
                  <div className="w-11 h-6 bg-line-strong peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-surface after:border-line-strong after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-green-500 shadow-inner"></div>
                </label>
              </div>

              {ehAdministradorGlobal(permissaoBruta) && (
                <div className="flex items-center justify-between gap-3 bg-surface-alt p-4 border border-line rounded-lg">
                  <div>
                    <strong className="block text-sm text-ink font-semibold tracking-tight">Autenticação em duas etapas</strong>
                    <span className="text-[12px] text-muted font-medium">Perdeu ou trocou de celular? Reseta e cadastra de novo</span>
                  </div>
                  <button onClick={() => resetarMfa(modalEdicao.user!)} disabled={resetandoMfa}
                    className={`${botaoCls('secundario', 'sm')} shrink-0`}>
                    {resetandoMfa ? '...' : <><Icone emoji="🔄" /> Resetar 2FA</>}
                  </button>
                </div>
              )}

            </div>
            {/* Botões fora da área que rola: sempre visíveis, mesmo em tela baixa */}
            <div className="shrink-0 px-6 pb-6 pt-4 border-t border-line bg-surface flex gap-3">
              <button onClick={() => setModalEdicao({ open: false, user: null })} className="flex-1 py-3.5 bg-surface-muted text-muted font-bold text-[11px] rounded-lg hover:bg-line transition-colors">Cancelar</button>
              <button onClick={salvarPermissao} disabled={loading} className={`${botaoCls('primario', 'sm')} flex-1`}>{loading ? '...' : 'Salvar Regras'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}