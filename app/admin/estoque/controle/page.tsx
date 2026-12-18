"use client";

import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../../lib/supabase';
import { registrarLogAuditoria, criarVinculoAcessorio, removerVinculoAcessorio } from '../../../actions';
import ConferenciaCatalogo from './ConferenciaCatalogo';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Interfaces do Banco de Dados
interface Categoria {
  id: string;
  nome: string;
}

interface Equipamento {
  id: string;
  categoria_id: string;
  empresa_id: number | null;
  nome: string;
  peso: number;
  consumo_watts: number;
  largura: number;
  altura: number;
  profundidade: number;
  resolucao?: string;
  dmx?: string;
  detalhes?: string;
  ativo: boolean;
  visivel_simulador: boolean;
}

interface Gatilho {
  id: string;
  acessorio_id: string | null;
  acessorio_categoria_id: string | null;
  equipamento_alvo_id: string | null;
  categoria_alvo_id: string | null;
  acessorio_nome?: string;
  categoria_nome?: string;
}

export default function PainelEstoque() {
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Usuário' });
  const toast = useToast();

  // Estados de Dados
  const [equipamentos, setEquipamentos] = useState<Equipamento[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [loading, setLoading] = useState(true);

  // Estado de Navegação por Abas
  const [abaAtiva, setAbaAtiva] = useState<'equipamentos' | 'catalogo'>('equipamentos');

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — cada uma
  // tem o próprio patrimônio de equipamentos. A proteção de verdade é a RLS
  // no banco (esta tela lê/grava direto pelo cliente anon, sem Server
  // Action); isso aqui só alimenta os seletores da tela.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  // Estados de Filtro
  const [busca, setBusca] = useState('');
  const [filtroCategoria, setFiltroCategoria] = useState('TODOS');
  const [filtroEmpresaId, setFiltroEmpresaId] = useState<number | null>(null);
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresaId(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  // Estados de UI (Modais)
  const [dialog, setDialog] = useState<{ open: boolean; type: 'loading' | 'success' | 'error'; title: string; msg: string }>({ open: false, type: 'loading', title: '', msg: '' });
  const [modalEdit, setModalEdit] = useState<{ open: boolean; isNew: boolean; eq: Partial<Equipamento> | null }>({ open: false, isNew: false, eq: null });
  const [modalAcessorios, setModalAcessorios] = useState<{ open: boolean; eq: Equipamento | null; gatilhos: Gatilho[] }>({ open: false, eq: null, gatilhos: [] });
  const [novoAcessorioId, setNovoAcessorioId] = useState('');
  const [filtroCategoriaVinculo, setFiltroCategoriaVinculo] = useState('TODOS');
  const [modalAcessoriosCategoria, setModalAcessoriosCategoria] = useState<{ open: boolean; gatilhos: Gatilho[] }>({ open: false, gatilhos: [] });
  const [categoriaAlvoSelecionada, setCategoriaAlvoSelecionada] = useState('');
  const [acessorioCategoriaId, setAcessorioCategoriaId] = useState('');
  const [modoAcessorioCategoria, setModoAcessorioCategoria] = useState<'item' | 'categoria'>('item');
  const [acessorioCategoriaAlvoId, setAcessorioCategoriaAlvoId] = useState('');

  // Estados Modal Trocar Categoria
  const [modalTrocarCategoria, setModalTrocarCategoria] = useState(false);
  const [categoriaOrigemTroca, setCategoriaOrigemTroca] = useState('');
  const [categoriaDestinoTroca, setCategoriaDestinoTroca] = useState('');
  const [itensSelecionadosTroca, setItensSelecionadosTroca] = useState<string[]>([]);

  // Estados Modal Categorias
  const [modalCategorias, setModalCategorias] = useState(false);
  const [novaCategoria, setNovaCategoria] = useState({ id: '', nome: '' });
  const [editandoCategoriaId, setEditandoCategoriaId] = useState<string | null>(null);
  const [editandoCategoriaNome, setEditandoCategoriaNome] = useState('');

  // 2. Carregar Dados Principais (Equipamentos e Categorias)
  useEffect(() => {
    if (!authLoading && !acessoNegado) carregarDados();
  }, [authLoading, acessoNegado]);

  const carregarDados = async () => {
    setLoading(true);
    
    // As quantidades antigas (tabela estoque) saíram desta tela em 2026-11-26: a
    // contagem que vale é a de Estoque → Equipamentos de Locação. Aqui fica a
    // ficha técnica (simulador, acessórios) e a ligação com Produtos.
    const [resEq, resCat] = await Promise.all([
      supabase.from('equipamentos').select('*').order('nome', { ascending: true }),
      supabase.from('categorias').select('*').order('nome', { ascending: true }),
    ]);

    if (resCat.data) setCategorias(resCat.data);
    if (resEq.data) setEquipamentos(resEq.data);

    setLoading(false);
  };

  // Filtro Dinâmico
  const equipamentosFiltrados = useMemo(() => {
    return equipamentos.filter(eq => {
      const matchBusca = eq.nome.toLowerCase().includes(busca.toLowerCase()) || (eq.detalhes || '').toLowerCase().includes(busca.toLowerCase());
      const matchCat = filtroCategoria === 'TODOS' || eq.categoria_id === filtroCategoria;
      const matchEmpresa = !filtroEmpresaId || eq.empresa_id == null || eq.empresa_id === filtroEmpresaId;
      return matchBusca && matchCat && matchEmpresa;
    });
  }, [equipamentos, busca, filtroCategoria, filtroEmpresaId]);

  const listaAcessorios = useMemo(() => {
    return equipamentos.filter(eq =>
      eq.ativo &&
      eq.id !== modalAcessorios.eq?.id &&
      (filtroCategoriaVinculo === 'TODOS' || eq.categoria_id === filtroCategoriaVinculo)
    );
  }, [equipamentos, filtroCategoriaVinculo, modalAcessorios.eq]);

  const itensOrigemTroca = useMemo(() => {
    if (!categoriaOrigemTroca) return [];
    return equipamentos.filter(eq => eq.categoria_id === categoriaOrigemTroca);
  }, [equipamentos, categoriaOrigemTroca]);

  // Função Auxiliar para pegar o nome da Categoria
  const getNomeCategoria = (catId: string) => {
    const cat = categorias.find(c => c.id === catId);
    return cat ? cat.nome : catId.toUpperCase();
  };

  // ============================================================================
  // AÇÕES DE CRUD - EQUIPAMENTOS
  // ============================================================================

  const toggleAtivo = async (eq: Equipamento) => {
    const novoStatus = !eq.ativo;
    setEquipamentos(prev => prev.map(item => item.id === eq.id ? { ...item, ativo: novoStatus } : item));
    await supabase.from('equipamentos').update({ ativo: novoStatus }).eq('id', eq.id);
    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: novoStatus ? 'ATIVOU EQUIPAMENTO' : 'DESATIVOU EQUIPAMENTO',
      setor: 'ESTOQUE',
      equipamento_id: eq.id,
      equipamento_nome: eq.nome,
    });
  };

  const toggleVisivelSimulador = async (eq: Equipamento) => {
    const novoStatus = !eq.visivel_simulador;
    setEquipamentos(prev => prev.map(item => item.id === eq.id ? { ...item, visivel_simulador: novoStatus } : item));
    await supabase.from('equipamentos').update({ visivel_simulador: novoStatus }).eq('id', eq.id);
    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: novoStatus ? 'EXIBIU EQUIPAMENTO NO SIMULADOR' : 'OCULTOU EQUIPAMENTO DO SIMULADOR',
      setor: 'ESTOQUE',
      equipamento_id: eq.id,
      equipamento_nome: eq.nome,
    });
  };

  const abrirModalNovo = () => {
    setModalEdit({
      open: true,
      isNew: true,
      eq: {
        nome: '', categoria_id: '', peso: 0, consumo_watts: 0, largura: 0, altura: 0, profundidade: 0, resolucao: '', dmx: '', detalhes: '', ativo: true, visivel_simulador: false,
        empresa_id: empresasCatalogoVisivel.length === 1 ? empresasCatalogoVisivel[0].id : null,
      }
    });
  };

  const abrirModalEditar = (eq: Equipamento) => {
    setModalEdit({ open: true, isNew: false, eq: { ...eq } });
  };

  const salvarEquipamento = async () => {
    if (!modalEdit.eq?.nome || !modalEdit.eq?.categoria_id) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'O Nome e a Categoria são obrigatórios.' });
      return;
    }
    if (!modalEdit.eq?.empresa_id) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'Selecione a empresa (Rentech/AlfaLight) deste equipamento.' });
      return;
    }

    setDialog({ open: true, type: 'loading', title: 'Salvando...', msg: 'Atualizando catálogo.' });

    let res;
    if (modalEdit.isNew) {
      res = await supabase.from('equipamentos').insert([modalEdit.eq]);
    } else {
      res = await supabase.from('equipamentos').update(modalEdit.eq).eq('id', modalEdit.eq.id);
    }

    if (res.error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: res.error.message });
    } else {
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: modalEdit.isNew ? 'CADASTROU EQUIPAMENTO' : 'EDITOU EQUIPAMENTO',
        setor: 'ESTOQUE',
        equipamento_id: modalEdit.isNew ? null : (modalEdit.eq?.id ?? null),
        equipamento_nome: modalEdit.eq?.nome ?? null,
      });
      setDialog({ open: true, type: 'success', title: 'Concluído', msg: 'Equipamento salvo com sucesso.' });
      setModalEdit({ open: false, isNew: false, eq: null });
      carregarDados();
      setTimeout(() => setDialog(prev => ({ ...prev, open: false })), 2000);
    }
  };

  // ============================================================================
  // AÇÕES DE CRUD - CATEGORIAS
  // ============================================================================

  const salvarNovaCategoria = async () => {
    if (!novaCategoria.id || !novaCategoria.nome) return;
    
    // Normaliza ID: minúsculo e sem espaços (ex: "painel led" -> "painel_led")
    const idNormalizado = novaCategoria.id.trim().toLowerCase().replace(/\s+/g, '_');
    // Nome sempre em maiúsculo, pra padronizar a escrita no banco.
    const nomeNormalizado = novaCategoria.nome.trim().toUpperCase();

    const { error } = await supabase.from('categorias').insert([{ id: idNormalizado, nome: nomeNormalizado }]);
    if (error) {
      toast(`Erro: ${error.message}`, 'error');
    } else {
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'CRIOU CATEGORIA',
        setor: 'ESTOQUE',
        equipamento_nome: nomeNormalizado,
      });
      setNovaCategoria({ id: '', nome: '' });
      carregarDados();
    }
  };

  const iniciarEdicaoCategoria = (cat: Categoria) => {
    setEditandoCategoriaId(cat.id);
    setEditandoCategoriaNome(cat.nome);
  };

  const confirmarEdicaoCategoria = async () => {
    if (!editandoCategoriaId || !editandoCategoriaNome) return;

    // Nome sempre em maiúsculo, pra padronizar a escrita no banco.
    const nomeNormalizado = editandoCategoriaNome.trim().toUpperCase();

    const { error } = await supabase.from('categorias').update({ nome: nomeNormalizado }).eq('id', editandoCategoriaId);
    if (!error) {
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'EDITOU CATEGORIA',
        setor: 'ESTOQUE',
        equipamento_nome: nomeNormalizado,
      });
      setEditandoCategoriaId(null);
      carregarDados();
    } else {
      toast(`Erro: ${error.message}`, 'error');
    }
  };

  // ============================================================================
  // AÇÃO - TROCAR CATEGORIA EM MASSA
  // ============================================================================

  const abrirModalTrocarCategoria = () => {
    setCategoriaOrigemTroca('');
    setCategoriaDestinoTroca('');
    setItensSelecionadosTroca([]);
    setModalTrocarCategoria(true);
  };

  const toggleItemSelecionadoTroca = (id: string) => {
    setItensSelecionadosTroca(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  const toggleSelecionarTodosTroca = () => {
    setItensSelecionadosTroca(prev =>
      prev.length === itensOrigemTroca.length ? [] : itensOrigemTroca.map(eq => eq.id)
    );
  };

  const confirmarTrocarCategoria = async () => {
    if (!categoriaDestinoTroca || itensSelecionadosTroca.length === 0) return;

    setDialog({ open: true, type: 'loading', title: 'Aguarde', msg: 'Transferindo itens de categoria...' });

    const { error } = await supabase.from('equipamentos').update({ categoria_id: categoriaDestinoTroca }).in('id', itensSelecionadosTroca);

    if (!error) {
      setEquipamentos(prev => prev.map(eq => itensSelecionadosTroca.includes(eq.id) ? { ...eq, categoria_id: categoriaDestinoTroca } : eq));
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'TROCOU CATEGORIA EM MASSA',
        setor: 'ESTOQUE',
        equipamento_nome: `${itensSelecionadosTroca.length} item(ns): ${getNomeCategoria(categoriaOrigemTroca)} → ${getNomeCategoria(categoriaDestinoTroca)}`,
      });
      setModalTrocarCategoria(false);
      setDialog({ open: true, type: 'success', title: 'Concluído', msg: `${itensSelecionadosTroca.length} item(ns) transferido(s) para ${getNomeCategoria(categoriaDestinoTroca)}.` });
      setTimeout(() => setDialog(prev => ({ ...prev, open: false })), 2000);
    } else {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: error.message });
    }
  };

  // ============================================================================
  // AÇÕES DE VÍNCULO - ACESSÓRIOS (GATILHOS)
  // ============================================================================

  const abrirModalAcessorios = async (eq: Equipamento) => {
    setDialog({ open: true, type: 'loading', title: 'Aguarde', msg: 'Buscando vínculos...' });
    
    const { data, error } = await supabase.from('gatilhos_acessorios').select('*').eq('equipamento_alvo_id', eq.id);
    
    if (!error && data) {
      const gatilhosComNome = data.map(g => {
        const accInfo = equipamentos.find(e => e.id === g.acessorio_id);
        return { ...g, acessorio_nome: accInfo ? accInfo.nome : 'Acessório Desconhecido' };
      });
      
      setModalAcessorios({ open: true, eq, gatilhos: gatilhosComNome });
      setNovoAcessorioId('');
      setFiltroCategoriaVinculo('TODOS');
      setDialog({ ...dialog, open: false });
    } else {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: 'Falha ao buscar acessórios vinculados.' });
    }
  };

  const vincularAcessorio = async () => {
    if (!novoAcessorioId || !modalAcessorios.eq) return;

    if (modalAcessorios.gatilhos.some(g => g.acessorio_id === novoAcessorioId)) {
      toast("Este acessório já está vinculado a este equipamento.", 'error');
      return;
    }

    const payload = {
      equipamento_alvo_id: modalAcessorios.eq.id,
      acessorio_id: novoAcessorioId
    };

    const resultado = await criarVinculoAcessorio(payload, accessToken);

    if (resultado.success && resultado.data) {
      const accInfo = equipamentos.find(e => e.id === resultado.data.acessorio_id);
      const novoGatilho = { ...resultado.data, acessorio_nome: accInfo?.nome };
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'VINCULOU ACESSÓRIO',
        setor: 'ESTOQUE',
        equipamento_id: modalAcessorios.eq.id,
        equipamento_nome: `${modalAcessorios.eq.nome} ← ${accInfo?.nome ?? novoAcessorioId}`,
      });
      setModalAcessorios(prev => ({ ...prev, gatilhos: [...prev.gatilhos, novoGatilho] }));
      setNovoAcessorioId('');
    } else {
      toast(`Erro: ${resultado.message}`, 'error');
    }
  };

  const desvincularAcessorio = async (gatilhoId: string) => {
    const gatilho = modalAcessorios.gatilhos.find(g => g.id === gatilhoId);
    const resultado = await removerVinculoAcessorio(gatilhoId, accessToken);
    if (resultado.success) {
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'DESVINCULOU ACESSÓRIO',
        setor: 'ESTOQUE',
        equipamento_id: modalAcessorios.eq?.id ?? null,
        equipamento_nome: `${modalAcessorios.eq?.nome} ← ${gatilho?.acessorio_nome ?? gatilhoId}`,
      });
      setModalAcessorios(prev => ({ ...prev, gatilhos: prev.gatilhos.filter(g => g.id !== gatilhoId) }));
    } else {
      toast(`Erro: ${resultado.message}`, 'error');
    }
  };

  // ============================================================================
  // AÇÕES DE VÍNCULO - ACESSÓRIOS POR CATEGORIA (GATILHOS EM MASSA)
  // ============================================================================

  const abrirModalAcessoriosCategoria = async () => {
    setDialog({ open: true, type: 'loading', title: 'Aguarde', msg: 'Buscando vínculos por categoria...' });

    const { data, error } = await supabase.from('gatilhos_acessorios').select('*').not('categoria_alvo_id', 'is', null);

    if (!error && data) {
      const gatilhosComNome = data.map(g => {
        const accInfo = equipamentos.find(e => e.id === g.acessorio_id);
        return {
          ...g,
          acessorio_nome: g.acessorio_categoria_id
            ? `Toda a categoria: ${getNomeCategoria(g.acessorio_categoria_id)}`
            : (accInfo ? accInfo.nome : 'Acessório Desconhecido'),
          categoria_nome: getNomeCategoria(g.categoria_alvo_id || ''),
        };
      });

      setModalAcessoriosCategoria({ open: true, gatilhos: gatilhosComNome });
      setCategoriaAlvoSelecionada('');
      setAcessorioCategoriaId('');
      setAcessorioCategoriaAlvoId('');
      setModoAcessorioCategoria('item');
      setDialog({ ...dialog, open: false });
    } else {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: 'Falha ao buscar vínculos por categoria.' });
    }
  };

  const vincularAcessorioPorCategoria = async () => {
    if (!categoriaAlvoSelecionada) return;
    if (modoAcessorioCategoria === 'item' && !acessorioCategoriaId) return;
    if (modoAcessorioCategoria === 'categoria' && !acessorioCategoriaAlvoId) return;

    const duplicado = modoAcessorioCategoria === 'item'
      ? modalAcessoriosCategoria.gatilhos.some(g => g.categoria_alvo_id === categoriaAlvoSelecionada && g.acessorio_id === acessorioCategoriaId)
      : modalAcessoriosCategoria.gatilhos.some(g => g.categoria_alvo_id === categoriaAlvoSelecionada && g.acessorio_categoria_id === acessorioCategoriaAlvoId);

    if (duplicado) {
      toast("Este vínculo já existe.", 'error');
      return;
    }

    const payload = modoAcessorioCategoria === 'item'
      ? { categoria_alvo_id: categoriaAlvoSelecionada, equipamento_alvo_id: null, acessorio_id: acessorioCategoriaId, acessorio_categoria_id: null }
      : { categoria_alvo_id: categoriaAlvoSelecionada, equipamento_alvo_id: null, acessorio_id: null, acessorio_categoria_id: acessorioCategoriaAlvoId };

    const resultado = await criarVinculoAcessorio(payload, accessToken);

    if (resultado.success && resultado.data) {
      const catNome = getNomeCategoria(categoriaAlvoSelecionada);
      const nomeAcessorio = modoAcessorioCategoria === 'item'
        ? (equipamentos.find(e => e.id === acessorioCategoriaId)?.nome ?? acessorioCategoriaId)
        : `Toda a categoria: ${getNomeCategoria(acessorioCategoriaAlvoId)}`;
      const novoGatilho = { ...resultado.data, acessorio_nome: nomeAcessorio, categoria_nome: catNome };
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'VINCULOU ACESSÓRIO POR CATEGORIA',
        setor: 'ESTOQUE',
        equipamento_nome: `${catNome} ← ${nomeAcessorio}`,
      });
      setModalAcessoriosCategoria(prev => ({ ...prev, gatilhos: [...prev.gatilhos, novoGatilho] }));
      setCategoriaAlvoSelecionada('');
      setAcessorioCategoriaId('');
      setAcessorioCategoriaAlvoId('');
    } else {
      toast(`Erro: ${resultado.message}`, 'error');
    }
  };

  const desvincularAcessorioCategoria = async (gatilhoId: string) => {
    const gatilho = modalAcessoriosCategoria.gatilhos.find(g => g.id === gatilhoId);
    const resultado = await removerVinculoAcessorio(gatilhoId, accessToken);
    if (resultado.success) {
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'DESVINCULOU ACESSÓRIO POR CATEGORIA',
        setor: 'ESTOQUE',
        equipamento_nome: `${gatilho?.categoria_nome ?? ''} ← ${gatilho?.acessorio_nome ?? gatilhoId}`,
      });
      setModalAcessoriosCategoria(prev => ({ ...prev, gatilhos: prev.gatilhos.filter(g => g.id !== gatilhoId) }));
    } else {
      toast(`Erro: ${resultado.message}`, 'error');
    }
  };

  // ============================================================================
  // RENDERIZAÇÃO
  // ============================================================================

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar o Controle de Estoque." voltarPara="/admin/estoque" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics/>

      {/* IDENTIFICAÇÃO E NAVEGAÇÃO ALINHADOS À NAVBAR GLOBAL */}
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Controle de Estoque" descricao="Gestão de entrada, saída e manutenção de equipamentos cadastrados." /></div>
      </div>

      {/* NAVEGAÇÃO POR ABAS */}
      <div className="px-4 md:px-8 pt-6 flex-shrink-0">
        <div className="flex flex-wrap gap-2 border-b-2 border-line">
          <button
            onClick={() => setAbaAtiva('equipamentos')}
            className={`px-5 py-3 font-semibold text-xs transition-colors border-b-2 -mb-0.5 ${abaAtiva === 'equipamentos' ? 'border-accent text-accent' : 'border-transparent text-subtle hover:text-muted'}`}
          >
            <Icone emoji="🔧" /> Equipamentos/Periféricos
          </button>
          <button
            onClick={() => setAbaAtiva('catalogo')}
            className={`px-5 py-3 font-semibold text-xs transition-colors border-b-2 -mb-0.5 ${abaAtiva === 'catalogo' ? 'border-accent text-accent' : 'border-transparent text-subtle hover:text-muted'}`}
          >
            <Icone emoji="🔗" /> Ligar a Produtos
          </button>
        </div>
      </div>

      {/* BARRA DE CONTROLE (BUSCA E AÇÕES) — só na aba de equipamentos */}
      {abaAtiva === 'equipamentos' && (
      <div className="px-4 md:px-8 pt-6 flex-shrink-0">
        <div className="bg-surface p-4 rounded-lg shadow-sm border border-line flex flex-col md:flex-row gap-4 justify-between items-center">
          <div className="flex flex-col sm:flex-row w-full md:w-auto gap-4 flex-grow max-w-2xl">
            <input
              type="text"
              placeholder="Buscar equipamento..."
              className="flex-grow min-w-0 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            <select
              className="text-sm cursor-pointer w-full sm:w-48 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={filtroCategoria}
              onChange={(e) => setFiltroCategoria(e.target.value)}
            >
              <option value="TODOS">Todas categorias</option>
              {categorias.map(cat => <option key={cat.id} value={cat.id}>{cat.nome}</option>)}
            </select>
            <select
              className="text-sm cursor-pointer w-48 disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={filtroEmpresaId ?? ''}
              onChange={(e) => setFiltroEmpresaId(e.target.value ? Number(e.target.value) : null)}
              disabled={empresasCatalogoVisivel.length <= 1}
            >
              {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
              {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </div>

          {abaAtiva === 'equipamentos' && (
            <div className="flex flex-wrap w-full md:w-auto gap-2">
              <button onClick={() => setModalCategorias(true)} className="flex-1 md:flex-none bg-line hover:bg-line-strong text-title px-4 py-3 rounded-lg font-semibold text-xs transition-colors shadow-sm border border-line-strong">
                <Icone emoji="🏷️" /> Categorias
              </button>
              <button onClick={abrirModalAcessoriosCategoria} className="flex-1 md:flex-none bg-line hover:bg-line-strong text-title px-4 py-3 rounded-lg font-semibold text-xs transition-colors shadow-sm border border-line-strong">
                <Icone emoji="🔗" /> Acessórios/Categoria
              </button>
              <button onClick={abrirModalTrocarCategoria} className="flex-1 md:flex-none bg-line hover:bg-line-strong text-title px-4 py-3 rounded-lg font-semibold text-xs transition-colors shadow-sm border border-line-strong">
                <Icone emoji="🔄" /> Trocar Categoria
              </button>
              <button onClick={abrirModalNovo} className={`${botaoCls('primario', 'sm')} flex-1`}>
                <Icone emoji="➕" /> Adicionar Item
              </button>
            </div>
          )}
        </div>
      </div>

      )}

      {/* TABELA DE DADOS: EQUIPAMENTOS/PERIFÉRICOS (Scrollável) */}
      {abaAtiva === 'equipamentos' && (
      <div className="px-4 md:px-8 py-6 flex-grow overflow-hidden flex flex-col">
        <div className="bg-surface rounded-lg shadow-sm border border-line flex-grow overflow-auto">
          <table className={`${tab.tabela} min-w-[1000px]`}>
            <thead className="sticky top-0 z-10">
              <tr className={tab.cabecalho}>
                <th className={`${tab.th} border-b-2 border-line w-20 text-center`}>Status</th>
                <th className={`${tab.th} border-b-2 border-line w-24 text-center`}>Simulador</th>
                <th className={`${tab.th} border-b-2 border-line w-40`}>Categoria</th>
                <th className={`${tab.th} border-b-2 border-line`}>Equipamento / Modelo</th>
                <th className={`${tab.th} border-b-2 border-line w-32 text-center`}>Dimensões</th>
                <th className={`${tab.th} border-b-2 border-line w-24 text-center`}>Peso</th>
                <th className={`${tab.th} border-b-2 border-line w-24 text-center`}>Consumo</th>
                <th className={`${tab.th} border-b-2 border-line w-48 text-center`}>Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-xs">
              {loading ? (
                <tr><td colSpan={8} className="py-12 text-center text-sm text-muted">Carregando catálogo...</td></tr>
              ) : equipamentosFiltrados.length === 0 ? (
                <tr><td colSpan={8} className="py-12 text-center text-sm text-muted">Nenhum equipamento encontrado.</td></tr>
              ) : (
                equipamentosFiltrados.map((eq) => (
                  <tr key={eq.id} className={`transition-colors ${!eq.ativo ? 'bg-surface-alt opacity-60' : 'hover:bg-surface-alt'}`}>
                    <td className="p-4 text-center">
                      <button
                        onClick={() => toggleAtivo(eq)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${eq.ativo ? 'bg-green-600' : 'bg-line-strong'}`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${eq.ativo ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </td>
                    <td className="p-4 text-center">
                      <button
                        onClick={() => toggleVisivelSimulador(eq)}
                        title={eq.visivel_simulador ? 'Visível no Simulador (clique para ocultar)' : 'Oculto no Simulador (clique para exibir)'}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${eq.visivel_simulador ? 'bg-green-600' : 'bg-line-strong'}`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${eq.visivel_simulador ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </td>
                    <td className="p-4">
                      <span className="bg-line text-muted font-medium px-2 py-1 rounded text-[11px] block truncate mb-1" title={getNomeCategoria(eq.categoria_id)}>
                        {getNomeCategoria(eq.categoria_id)}
                      </span>
                      <span className="bg-blue-50 text-blue-700 font-medium px-2 py-0.5 rounded text-[11px] block truncate">
                        <Icone emoji="🏭" /> {eq.empresa_id ? (empresasCatalogo.find(e => e.id === eq.empresa_id)?.nome || '?') : 'Sem empresa'}
                      </span>
                    </td>
                    <td className="p-4">
                      <strong className="text-title text-sm block truncate max-w-[300px]">{eq.nome}</strong>
                      <span className="text-muted text-[11px] truncate max-w-[300px] block mt-0.5">{eq.detalhes || 'Sem especificações complementares'}</span>
                    </td>
                    <td className="p-4 text-center text-muted font-medium">
                      {(eq.largura && eq.altura) ? `${eq.largura}x${eq.altura}${eq.profundidade ? `x${eq.profundidade}` : ''}m` : 'N/A'}
                    </td>
                    <td className="p-4 text-center font-semibold text-ink">{eq.peso ? `${eq.peso} kg` : '-'}</td>
                    <td className="p-4 text-center font-semibold text-[#D97706]">{eq.consumo_watts ? `${eq.consumo_watts} W` : '-'}</td>
                    <td className="p-4 text-center space-x-2">
                      <button onClick={() => abrirModalEditar(eq)} className={botaoCls('secundario', 'sm')}>
                        <Icone emoji="✏️" /> Editar
                      </button>
                      <button onClick={() => abrirModalAcessorios(eq)} className={botaoCls('secundario', 'sm')}>
                        <Icone emoji="🔗" /> Acessórios
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* CONFERÊNCIA: LIGAR A PRODUTOS */}
      {abaAtiva === 'catalogo' && accessToken && <ConferenciaCatalogo accessToken={accessToken} />}

      {/* ============================================================================ */}
      {/* MODAL: CRIAR / EDITAR EQUIPAMENTO COMPLETADO */}
      {/* ============================================================================ */}
      {modalEdit.open && modalEdit.eq && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <h3 className="text-base font-semibold text-title">{modalEdit.isNew ? <><Icone emoji="➕" /> Novo Equipamento</> : <><Icone emoji="✏️" /> Editar Equipamento</>}</h3>
              <button onClick={() => setModalEdit({ open: false, isNew: false, eq: null })} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>
            
            <div className="p-6 overflow-y-auto space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-[12px] font-medium text-muted mb-1">Nome Comercial</label>
                  <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.nome || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, nome: e.target.value }})} />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Categoria</label>
                  <select 
                    className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" 
                    value={modalEdit.eq.categoria_id || ''} 
                    onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, categoria_id: e.target.value }})}
                  >
                    <option value="" disabled>-- Escolha --</option>
                    {categorias.map(cat => <option key={cat.id} value={cat.id}>{cat.nome}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Empresa</label>
                  <select
                    className="w-full text-sm cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={modalEdit.eq.empresa_id ?? ''}
                    onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, empresa_id: e.target.value ? Number(e.target.value) : null }})}
                    disabled={empresasCatalogoVisivel.length <= 1}
                  >
                    {empresasCatalogoVisivel.length !== 1 && <option value="">-- Escolha --</option>}
                    {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-surface-alt p-4 rounded-lg border border-line">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Peso Bruto (kg)</label>
                  <input type="number" step="0.1" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.peso || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, peso: parseFloat(e.target.value) || 0 }})} />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Consumo (Watts)</label>
                  <input type="number" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.consumo_watts || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, consumo_watts: parseFloat(e.target.value) || 0 }})} />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Largura (m)</label>
                  <input type="number" step="0.01" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.largura || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, largura: parseFloat(e.target.value) || 0 }})} />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Altura (m)</label>
                  <input type="number" step="0.01" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.altura || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, altura: parseFloat(e.target.value) || 0 }})} />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Profundidade (m) Opcional</label>
                  <input type="number" step="0.01" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.profundidade || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, profundidade: parseFloat(e.target.value) || 0 }})} />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Resolução (Para LED/Telas)</label>
                  <input type="text" placeholder="Ex: 128 (se for 128x128px)" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.resolucao || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, resolucao: e.target.value }})} />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">DMX / Canais (Para Luz)</label>
                  <input type="text" placeholder="Ex: 16CH" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.dmx || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, dmx: e.target.value }})} />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Detalhes Técnicos Descritivos</label>
                <textarea rows={3} className="w-full text-sm resize-none py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalEdit.eq.detalhes || ''} onChange={e => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, detalhes: e.target.value }})} />
              </div>

              <div className="flex justify-between items-center bg-surface-alt p-4 rounded-lg border border-line">
                <div>
                  <label className="block text-xs font-semibold text-title ">Exibir no Simulador</label>
                  <p className="text-[11px] text-muted mt-0.5">Se desligado, este item não aparecerá para seleção no Simulador de Videowall.</p>
                </div>
                <button
                  onClick={() => setModalEdit({ ...modalEdit, eq: { ...modalEdit.eq, visivel_simulador: !(modalEdit.eq?.visivel_simulador ?? true) }})}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${(modalEdit.eq?.visivel_simulador ?? true) ? 'bg-green-600' : 'bg-line-strong'}`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${(modalEdit.eq?.visivel_simulador ?? true) ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            </div>

            <div className="p-5 border-t border-line bg-surface flex-shrink-0">
              <button onClick={salvarEquipamento} className={`${botaoCls('sucesso', 'md')} w-full`}>
                <Icone emoji="💾" /> Confirmar e Salvar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: GERENCIAR CATEGORIAS */}
      {/* ============================================================================ */}
      {modalCategorias && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <h3 className="text-base font-semibold text-title"><Icone emoji="🏷️" /> Gerenciar Categorias</h3>
              <button onClick={() => setModalCategorias(false)} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>
            
            <div className="p-6 overflow-y-auto bg-surface-alt">
              {/* Add New Category */}
              <div className="bg-surface p-4 rounded-lg border border-line shadow-sm mb-6">
                <h4 className="mb-3 text-[12px] font-semibold text-muted">Adicionar Nova Categoria</h4>
                <div className="flex flex-col md:flex-row gap-3">
                  <input 
                    type="text" 
                    placeholder="ID Curto (ex: led)" 
                    className="w-full md:w-1/3 text-[13px] font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={novaCategoria.id}
                    onChange={(e) => setNovaCategoria({ ...novaCategoria, id: e.target.value })}
                  />
                  <input 
                    type="text" 
                    placeholder="Nome de Exibição (ex: Painéis de LED)" 
                    className="w-full flex-grow text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={novaCategoria.nome}
                    onChange={(e) => setNovaCategoria({ ...novaCategoria, nome: e.target.value.toUpperCase() })}
                  />
                  <button 
                    onClick={salvarNovaCategoria}
                    disabled={!novaCategoria.id || !novaCategoria.nome}
                    className={botaoCls('sucesso', 'sm')}
                  >
                    Salvar
                  </button>
                </div>
              </div>

              <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Categorias Existentes</h4>
              <div className="space-y-2">
                {categorias.map(cat => (
                  <div key={cat.id} className="flex justify-between items-center bg-surface p-3 border border-line rounded-lg shadow-sm">
                    {editandoCategoriaId === cat.id ? (
                      <div className="flex w-full gap-2">
                        <span className="p-2 bg-surface-muted rounded text-xs font-mono text-muted w-16 text-center select-none">{cat.id}</span>
                        <input 
                          type="text" 
                          className="flex-grow text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                          value={editandoCategoriaNome}
                          onChange={(e) => setEditandoCategoriaNome(e.target.value.toUpperCase())}
                          autoFocus
                        />
                        <button onClick={confirmarEdicaoCategoria} className={botaoCls('primario', 'sm')}>OK</button>
                        <button onClick={() => setEditandoCategoriaId(null)} className={botaoCls('secundario', 'sm')}>X</button>
                      </div>
                    ) : (
                      <div className="flex justify-between w-full items-center">
                        <div>
                          <span className="inline-block w-12 text-[11px] font-mono text-subtle">{cat.id}</span>
                          <span className="text-sm font-semibold text-title">{cat.nome}</span>
                        </div>
                        <button 
                          onClick={() => iniciarEdicaoCategoria(cat)}
                          className="text-amber-600 hover:bg-amber-50 px-2 py-1 rounded text-xs font-semibold transition-colors"
                        >
                          Editar Nome
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: GERENCIAR VÍNCULOS DE ACESSÓRIOS */}
      {/* ============================================================================ */}
      {modalAcessorios.open && modalAcessorios.eq && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-title"><Icone emoji="🔗" /> Gerenciar Gatilhos / Acessórios</h3>
                <p className="text-[11px] text-muted mt-0.5">Equipamento: {modalAcessorios.eq.nome}</p>
              </div>
              <button onClick={() => setModalAcessorios({ open: false, eq: null, gatilhos: [] })} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>
            
            <div className="p-6 overflow-y-auto bg-surface-alt">
              
              <div className="bg-surface p-4 rounded-lg border border-line shadow-sm mb-6">
                <label className="block text-[12px] font-medium text-muted mb-2">Vincular Novo Acessório</label>
                <select
                  className="w-full mb-2 text-[13px] cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={filtroCategoriaVinculo}
                  onChange={(e) => { setFiltroCategoriaVinculo(e.target.value); setNovoAcessorioId(''); }}
                >
                  <option value="TODOS">Todas as categorias</option>
                  {categorias.map(cat => <option key={cat.id} value={cat.id}>{cat.nome}</option>)}
                </select>
                <div className="flex gap-2">
                  <select
                    className="flex-grow text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={novoAcessorioId}
                    onChange={(e) => setNovoAcessorioId(e.target.value)}
                  >
                    <option value="">-- Selecione um acessório --</option>
                    {listaAcessorios.map(acc => (
                      <option key={acc.id} value={acc.id}>{acc.nome}</option>
                    ))}
                  </select>
                  <button
                    onClick={vincularAcessorio}
                    disabled={!novoAcessorioId}
                    className={botaoCls('primario', 'sm')}
                  >
                    Vincular
                  </button>
                </div>
              </div>

              <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Acessórios Vinculados Atualmente</h4>
              
              <div className="space-y-2">
                {modalAcessorios.gatilhos.length === 0 ? (
                  <p className="text-xs text-center text-subtle py-4 bg-surface border border-dashed border-line-strong rounded-lg">Nenhum acessório vinculado a este item.</p>
                ) : (
                  modalAcessorios.gatilhos.map(g => (
                    <div key={g.id} className="flex justify-between items-center bg-surface p-3 border border-line rounded-lg shadow-sm">
                      <span className="text-sm font-semibold text-title">{g.acessorio_nome}</span>
                      <button 
                        onClick={() => desvincularAcessorio(g.id)}
                        className="text-red-500 hover:bg-red-50 px-2 py-1 rounded text-xs font-semibold transition-colors"
                        title="Remover Vínculo"
                      >
                        Remover
                      </button>
                    </div>
                  ))
                )}
              </div>

            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: VÍNCULO DE ACESSÓRIO POR CATEGORIA (EM MASSA) */}
      {/* ============================================================================ */}
      {modalAcessoriosCategoria.open && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[80vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-title"><Icone emoji="🔗" /> Acessórios por Categoria</h3>
                <p className="text-[11px] text-muted mt-0.5">Vincula automaticamente o acessório a todos os itens de uma categoria</p>
              </div>
              <button onClick={() => setModalAcessoriosCategoria({ open: false, gatilhos: [] })} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto bg-surface-alt">

              <div className="bg-surface p-4 rounded-lg border border-line shadow-sm mb-6">
                <label className="block text-[12px] font-medium text-muted mb-2">Categoria</label>
                <select
                  className="w-full mb-3 text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={categoriaAlvoSelecionada}
                  onChange={(e) => setCategoriaAlvoSelecionada(e.target.value)}
                >
                  <option value="">-- Selecione uma categoria --</option>
                  {categorias.map(cat => <option key={cat.id} value={cat.id}>{cat.nome}</option>)}
                </select>

                <label className="block text-[12px] font-medium text-muted mb-2">Acessório a Vincular</label>
                <div className="flex gap-1 mb-2 bg-canvas p-1 rounded-lg w-fit">
                  <button
                    onClick={() => setModoAcessorioCategoria('item')}
                    className={`px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${modoAcessorioCategoria === 'item' ? 'bg-surface text-accent shadow-sm' : 'text-muted'}`}
                  >
                    Item Específico
                  </button>
                  <button
                    onClick={() => setModoAcessorioCategoria('categoria')}
                    className={`px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${modoAcessorioCategoria === 'categoria' ? 'bg-surface text-accent shadow-sm' : 'text-muted'}`}
                  >
                    Categoria Inteira
                  </button>
                </div>
                <div className="flex gap-2">
                  {modoAcessorioCategoria === 'item' ? (
                    <select
                      className="flex-grow text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                      value={acessorioCategoriaId}
                      onChange={(e) => setAcessorioCategoriaId(e.target.value)}
                    >
                      <option value="">-- Selecione um acessório --</option>
                      {equipamentos.filter(e => e.ativo).map(acc => (
                        <option key={acc.id} value={acc.id}>{acc.nome}</option>
                      ))}
                    </select>
                  ) : (
                    <select
                      className="flex-grow text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                      value={acessorioCategoriaAlvoId}
                      onChange={(e) => setAcessorioCategoriaAlvoId(e.target.value)}
                    >
                      <option value="">-- Selecione a categoria de acessórios --</option>
                      {categorias.filter(cat => cat.id !== categoriaAlvoSelecionada).map(cat => (
                        <option key={cat.id} value={cat.id}>{cat.nome}</option>
                      ))}
                    </select>
                  )}
                  <button
                    onClick={vincularAcessorioPorCategoria}
                    disabled={!categoriaAlvoSelecionada || (modoAcessorioCategoria === 'item' ? !acessorioCategoriaId : !acessorioCategoriaAlvoId)}
                    className={botaoCls('primario', 'sm')}
                  >
                    Vincular
                  </button>
                </div>
                {modoAcessorioCategoria === 'categoria' && (
                  <p className="text-[11px] text-subtle mt-2">Todos os itens da categoria de acessórios escolhida — atuais e futuros — serão sugeridos automaticamente.</p>
                )}
              </div>

              <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Vínculos por Categoria Ativos</h4>

              <div className="space-y-2">
                {modalAcessoriosCategoria.gatilhos.length === 0 ? (
                  <p className="text-xs text-center text-subtle py-4 bg-surface border border-dashed border-line-strong rounded-lg">Nenhum vínculo por categoria cadastrado.</p>
                ) : (
                  modalAcessoriosCategoria.gatilhos.map(g => (
                    <div key={g.id} className="flex justify-between items-center bg-surface p-3 border border-line rounded-lg shadow-sm">
                      <span className="text-sm font-semibold text-title">{g.categoria_nome} <span className="text-subtle font-normal">→</span> {g.acessorio_nome}</span>
                      <button
                        onClick={() => desvincularAcessorioCategoria(g.id)}
                        className="text-red-500 hover:bg-red-50 px-2 py-1 rounded text-xs font-semibold transition-colors"
                        title="Remover Vínculo"
                      >
                        Remover
                      </button>
                    </div>
                  ))
                )}
              </div>

            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: TROCAR CATEGORIA EM MASSA */}
      {/* ============================================================================ */}
      {modalTrocarCategoria && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-title"><Icone emoji="🔄" /> Trocar Categoria</h3>
                <p className="text-[11px] text-muted mt-0.5">Selecione itens de uma categoria e transfira para outra</p>
              </div>
              <button onClick={() => setModalTrocarCategoria(false)} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto bg-surface-alt flex-grow">

              <label className="block text-[12px] font-medium text-muted mb-2">1. Categoria de Origem</label>
              <select
                className="w-full mb-4 text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={categoriaOrigemTroca}
                onChange={(e) => { setCategoriaOrigemTroca(e.target.value); setItensSelecionadosTroca([]); }}
              >
                <option value="">-- Selecione uma categoria --</option>
                {categorias.map(cat => <option key={cat.id} value={cat.id}>{cat.nome}</option>)}
              </select>

              {categoriaOrigemTroca && (
                <>
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-[12px] font-medium text-muted">2. Itens ({itensSelecionadosTroca.length}/{itensOrigemTroca.length} selecionados)</label>
                    {itensOrigemTroca.length > 0 && (
                      <button onClick={toggleSelecionarTodosTroca} className="text-[12px] font-medium text-accent hover:underline">
                        {itensSelecionadosTroca.length === itensOrigemTroca.length ? 'Desmarcar Todos' : 'Selecionar Todos'}
                      </button>
                    )}
                  </div>
                  <div className="bg-surface border border-line rounded-lg shadow-sm mb-4 max-h-56 overflow-y-auto divide-y divide-line">
                    {itensOrigemTroca.length === 0 ? (
                      <p className="text-xs text-center text-subtle py-4">Nenhum item nesta categoria.</p>
                    ) : (
                      itensOrigemTroca.map(eq => (
                        <label key={eq.id} className="flex items-center gap-3 p-3 cursor-pointer hover:bg-surface-alt">
                          <input
                            type="checkbox"
                            className="w-4 h-4 accent-accent cursor-pointer"
                            checked={itensSelecionadosTroca.includes(eq.id)}
                            onChange={() => toggleItemSelecionadoTroca(eq.id)}
                          />
                          <span className="text-sm font-semibold text-title">{eq.nome}</span>
                        </label>
                      ))
                    )}
                  </div>

                  <label className="block text-[12px] font-medium text-muted mb-2">3. Transferir Para</label>
                  <select
                    className="w-full mb-4 text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    value={categoriaDestinoTroca}
                    onChange={(e) => setCategoriaDestinoTroca(e.target.value)}
                  >
                    <option value="">-- Selecione a categoria de destino --</option>
                    {categorias.filter(cat => cat.id !== categoriaOrigemTroca).map(cat => <option key={cat.id} value={cat.id}>{cat.nome}</option>)}
                  </select>

                  <button
                    onClick={confirmarTrocarCategoria}
                    disabled={!categoriaDestinoTroca || itensSelecionadosTroca.length === 0}
                    className={`${botaoCls('sucesso', 'md')} w-full`}
                  >
                    <Icone emoji="💾" /> Transferir {itensSelecionadosTroca.length > 0 ? `${itensSelecionadosTroca.length} item(ns)` : ''}
                  </button>
                </>
              )}

            </div>
          </div>
        </div>
      )}

      {/* DIALOG GERAL DE RESPOSTAS */}
      {dialog.open && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surface p-8 rounded-xl shadow-2xl text-center max-w-sm w-full mx-4">
            <div className="text-5xl mb-4">
              {dialog.type === 'loading' ? <><Icone emoji="⏳" /></> : dialog.type === 'success' ? <><Icone emoji="✅" /></> : <><Icone emoji="❌" /></>}
            </div>
            <h3 className={`text-xl font-semibold mb-2 ${dialog.type === 'error' ? 'text-red-600' : 'text-title'}`}>
              {dialog.title}
            </h3>
            <p className="text-sm text-muted font-medium mb-6">{dialog.msg}</p>
            {dialog.type !== 'loading' && (
               <button onClick={() => setDialog({ ...dialog, open: false })} className={`${botaoCls('primario', 'sm')} w-full`}>OK, Entendido</button>
            )}
          </div>
        </div>
      )}

    </div>
  );
}