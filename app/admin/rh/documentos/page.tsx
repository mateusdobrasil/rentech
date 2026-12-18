"use client";

import { useState, useEffect, useMemo, useRef } from 'react';
import { Analytics } from "@vercel/analytics/next";
import { supabase } from '../../../lib/supabase';
import {
  listarCategoriasDocAction, criarCategoriaDocAction, uploadDocumentoAction, storagePathDocumentoAction,
  listarDocumentosAction, urlDocumentoAction, excluirDocumentoAction, painelDocumentosAction,
  alternarVisivelPortalAction
} from '../actions/actions-documentos-func';
import {
  listarCategoriasDocEmpresaAction, criarCategoriaDocEmpresaAction, uploadDocumentoEmpresaAction, storagePathDocumentoEmpresaAction,
  listarDocumentosEmpresaAction, urlDocumentoEmpresaAction, excluirDocumentoEmpresaAction
} from '../actions/actions-documentos-empresa';
import ExportarDocumentos from './ExportarDocumentos';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { formatarDataBR } from '../../../lib/formatadores';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const fmtTamanho = (b: number | null) => {
  if (!b) return '—';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
};
const fmtData = (d: string | null) => formatarDataBR(d);

interface Categoria { id: number; nome: string; exige_validade: boolean; }
interface Documento {
  id: number; funcionario_nome: string; categoria_id: number; categoria: string;
  titulo: string | null; nome_arquivo: string; tipo_mime: string | null;
  tamanho_bytes: number | null; data_validade: string | null; observacao: string | null;
  criado_em: string; statusValidade: 'SEM' | 'OK' | 'VENCENDO' | 'VENCIDO';
  visivel_portal: boolean;
}
interface LinhaPainel {
  nome: string; cargo: string; totalDocs: number; vencidos: number; vencendo: number; semDocumentos: boolean;
  empresaId?: number | null;
}

interface CategoriaEmpresa { id: number; nome: string; exige_validade: boolean; }
interface DocumentoEmpresa {
  id: number; categoria_id: number; categoria: string; empresa_id: number | null;
  titulo: string | null; nome_arquivo: string; tipo_mime: string | null;
  tamanho_bytes: number | null; data_validade: string | null; observacao: string | null;
  criado_em: string; statusValidade: 'SEM' | 'OK' | 'VENCENDO' | 'VENCIDO';
}
interface EmpresaCatalogo { id: number; nome: string; }

export default function DocumentosPage() {
  const [aba, setAba] = useState<'funcionarios' | 'empresa'>('funcionarios');
  const [loading, setLoading] = useState(true);
  const [linhas, setLinhas] = useState<LinhaPainel[]>([]);
  const [totais, setTotais] = useState({ funcionarios: 0, semDocumentos: 0, totalDocs: 0, vencidos: 0, vencendo: 0 });
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'TODOS' | 'SEM' | 'PENDENCIAS'>('TODOS');

  // Funcionário selecionado (drawer de documentos)
  const [funcSel, setFuncSel] = useState<string | null>(null);
  const [docsFunc, setDocsFunc] = useState<Documento[]>([]);
  const [carregandoDocs, setCarregandoDocs] = useState(false);

  // Upload
  const [mostrarUpload, setMostrarUpload] = useState(false);
  const [upCategoria, setUpCategoria] = useState('');
  const [upTitulo, setUpTitulo] = useState('');
  const [upArquivo, setUpArquivo] = useState<File | null>(null);
  const [upValidade, setUpValidade] = useState('');
  const [upObs, setUpObs] = useState('');
  const [upVisivelPortal, setUpVisivelPortal] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const upRef = useRef<HTMLInputElement>(null);

  const { usuarioAtual, emailUsuario, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });
  const toast = useToast();
  const confirmar = useConfirm();

  // Restrição por empresa (multi-empresa): resolvida no servidor a partir de
  // perfis_usuarios_empresas em cada Server Action chamada abaixo (ver
  // obterEmpresasPermitidas em app/lib/serverAuth.ts) — o filtro em si não
  // depende de nada calculado aqui no client.
  const [empresasCatalogo, setEmpresasCatalogo] = useState<EmpresaCatalogo[]>([]);

  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function inicializar() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      // Cosmético: as actions já restringem os DADOS no servidor, isto é só
      // pra não oferecer no dropdown uma empresa que o usuário não enxerga.
      if (!ehAdministradorGlobal(permissaoBruta)) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
          const { data: vinculos } = await supabase
            .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
          setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
        }
      }

      carregar(accessToken);
      carregarEmpresa(accessToken);
    }
    inicializar();
  }, [authLoading, acessoNegado, accessToken, permissaoBruta]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  const nomeEmpresa = (id: number | null | undefined) =>
    id == null ? '—' : (empresasCatalogo.find(e => e.id === id)?.nome || 'Empresa removida');

  // Filtro visual da aba "Funcionários" — as linhas já vêm restritas ao que o
  // usuário pode ver (painelDocumentosAction filtra no servidor); isto é só a
  // escolha ADICIONAL de qual empresa ver, útil pro Administrador global.
  const [filtroEmpresaFunc, setFiltroEmpresaFunc] = useState('TODAS');

  // Preview
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<Documento | null>(null);

  // Nova categoria
  const [mostrarCats, setMostrarCats] = useState(false);
  const [novaCat, setNovaCat] = useState('');
  const [novaCatValidade, setNovaCatValidade] = useState(false);

  // ============================================================================
  // ABA "EMPRESA" — documentos da Rentech (certidões, cartão CNPJ, etc.)
  // ============================================================================
  const [categoriasEmpresa, setCategoriasEmpresa] = useState<CategoriaEmpresa[]>([]);
  const [docsEmpresa, setDocsEmpresa] = useState<DocumentoEmpresa[]>([]);
  const [carregandoEmpresa, setCarregandoEmpresa] = useState(true);
  const [buscaEmpresa, setBuscaEmpresa] = useState('');
  const [filtroEmpresa, setFiltroEmpresa] = useState<'TODOS' | 'PENDENCIAS'>('TODOS');
  const [filtroEmpresaId, setFiltroEmpresaId] = useState('TODAS');

  const [mostrarUploadEmpresa, setMostrarUploadEmpresa] = useState(false);
  const [upEmpresaEmpresa, setUpEmpresaEmpresa] = useState('');
  const [upCategoriaEmpresa, setUpCategoriaEmpresa] = useState('');
  const [upTituloEmpresa, setUpTituloEmpresa] = useState('');
  const [upArquivoEmpresa, setUpArquivoEmpresa] = useState<File | null>(null);
  const [upValidadeEmpresa, setUpValidadeEmpresa] = useState('');
  const [upObsEmpresa, setUpObsEmpresa] = useState('');
  const [enviandoEmpresa, setEnviandoEmpresa] = useState(false);
  const upRefEmpresa = useRef<HTMLInputElement>(null);

  const [mostrarCatsEmpresa, setMostrarCatsEmpresa] = useState(false);
  const [novaCatEmpresa, setNovaCatEmpresa] = useState('');
  const [novaCatValidadeEmpresa, setNovaCatValidadeEmpresa] = useState(false);

  const [previewUrlEmpresa, setPreviewUrlEmpresa] = useState<string | null>(null);
  const [previewDocEmpresa, setPreviewDocEmpresa] = useState<DocumentoEmpresa | null>(null);

  const carregarEmpresa = async (token: string = accessToken) => {
    setCarregandoEmpresa(true);
    try {
      const [docs, cats] = await Promise.all([listarDocumentosEmpresaAction(undefined, token), listarCategoriasDocEmpresaAction(token)]);
      if (docs.ok) setDocsEmpresa(docs.info.documentos);
      if (cats.ok) setCategoriasEmpresa(cats.info.categorias);
    } catch (e: any) { toast('Erro ao carregar documentos da empresa: ' + e.message, 'error'); }
    finally { setCarregandoEmpresa(false); }
  };

  const catSelecionadaEmpresa = categoriasEmpresa.find(c => String(c.id) === upCategoriaEmpresa);

  const enviarUploadEmpresa = async () => {
    if (!upEmpresaEmpresa) { toast('Escolha a empresa (CNPJ).', 'error'); return; }
    if (!upCategoriaEmpresa) { toast('Escolha a categoria.', 'error'); return; }
    if (!upArquivoEmpresa) { toast('Selecione o arquivo.', 'error'); return; }
    if (catSelecionadaEmpresa?.exige_validade && !upValidadeEmpresa) {
      if (!(await confirmar('Esta categoria costuma ter validade e você não preencheu a data. Enviar mesmo assim?'))) return;
    }
    setEnviandoEmpresa(true);
    try {
      // Upload direto do navegador pro Storage — mandar o arquivo (mesmo em
      // base64) dentro da Server Action estourava o limite de corpo de
      // requisição da Vercel (~4,5MB) pra documentos um pouco maiores,
      // travando com "An unexpected response was received from the server".
      const caminho = await storagePathDocumentoEmpresaAction({
        categoriaId: Number(upCategoriaEmpresa), nomeArquivo: upArquivoEmpresa.name
      }, accessToken);
      if (!caminho.ok) throw new Error(caminho.erro);
      const { error: upErr } = await supabase.storage.from(caminho.info.bucket)
        .upload(caminho.info.path, upArquivoEmpresa, { contentType: upArquivoEmpresa.type || 'application/octet-stream', upsert: false });
      if (upErr) throw new Error(`Falha no upload: ${upErr.message}`);

      const res = await uploadDocumentoEmpresaAction({
        categoriaId: Number(upCategoriaEmpresa), empresaId: Number(upEmpresaEmpresa), titulo: upTituloEmpresa || null,
        storagePath: caminho.info.path, nomeArquivo: upArquivoEmpresa.name, tipoMime: upArquivoEmpresa.type,
        tamanhoBytes: upArquivoEmpresa.size,
        dataValidade: upValidadeEmpresa || null, observacao: upObsEmpresa || null, enviadoPor: usuarioAtual
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setUpEmpresaEmpresa(''); setUpCategoriaEmpresa(''); setUpTituloEmpresa(''); setUpArquivoEmpresa(null); setUpValidadeEmpresa(''); setUpObsEmpresa('');
      if (upRefEmpresa.current) upRefEmpresa.current.value = '';
      setMostrarUploadEmpresa(false);
      carregarEmpresa();
    } catch (e: any) { toast('Erro ao enviar: ' + e.message, 'error'); }
    finally { setEnviandoEmpresa(false); }
  };

  const abrirPreviewEmpresa = async (doc: DocumentoEmpresa) => {
    try {
      const res = await urlDocumentoEmpresaAction({ id: doc.id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setPreviewUrlEmpresa(res.info.url); setPreviewDocEmpresa(doc);
    } catch (e: any) { toast('Erro ao abrir: ' + e.message, 'error'); }
  };

  const baixarEmpresa = async (doc: DocumentoEmpresa) => {
    try {
      const res = await urlDocumentoEmpresaAction({ id: doc.id, download: true }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) { toast('Erro ao baixar: ' + e.message, 'error'); }
  };

  const excluirEmpresa = async (doc: DocumentoEmpresa) => {
    if (!(await confirmar({ message: `Excluir "${doc.categoria}${doc.titulo ? ' — ' + doc.titulo : ''}"?\n\nEsta ação é permanente.`, danger: true, confirmLabel: 'Excluir' }))) return;
    try {
      const res = await excluirDocumentoEmpresaAction({ id: doc.id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregarEmpresa();
    } catch (e: any) { toast('Erro ao excluir: ' + e.message, 'error'); }
  };

  const adicionarCategoriaEmpresa = async () => {
    if (!novaCatEmpresa.trim()) return;
    const res = await criarCategoriaDocEmpresaAction({ nome: novaCatEmpresa, exigeValidade: novaCatValidadeEmpresa }, accessToken);
    if (!res.ok) { toast(res.erro || 'Não foi possível criar a categoria.', 'error'); return; }
    setNovaCatEmpresa(''); setNovaCatValidadeEmpresa(false);
    const cats = await listarCategoriasDocEmpresaAction(accessToken);
    if (cats.ok) setCategoriasEmpresa(cats.info.categorias);
  };

  const docsEmpresaFiltrados = useMemo(() => docsEmpresa
    .filter(d => `${d.categoria} ${d.titulo || ''} ${d.nome_arquivo}`.toLowerCase().includes(buscaEmpresa.toLowerCase()))
    .filter(d => filtroEmpresa === 'TODOS' || d.statusValidade === 'VENCENDO' || d.statusValidade === 'VENCIDO')
    .filter(d => filtroEmpresaId === 'TODAS' || String(d.empresa_id) === filtroEmpresaId),
    [docsEmpresa, buscaEmpresa, filtroEmpresa, filtroEmpresaId]);

  const totaisEmpresa = useMemo(() => ({
    total: docsEmpresa.length,
    vencendo: docsEmpresa.filter(d => d.statusValidade === 'VENCENDO').length,
    vencidos: docsEmpresa.filter(d => d.statusValidade === 'VENCIDO').length,
  }), [docsEmpresa]);

  const carregar = async (token: string = accessToken) => {
    setLoading(true);
    try {
      const [painel, cats] = await Promise.all([painelDocumentosAction(token), listarCategoriasDocAction(token)]);
      if (painel.ok) { setLinhas(painel.info.linhas); setTotais(painel.info.totais); }
      if (cats.ok) setCategorias(cats.info.categorias);
    } catch (e: any) { toast('Erro ao carregar: ' + e.message, 'error'); }
    finally { setLoading(false); }
  };

  const abrirFuncionario = async (nome: string) => {
    setFuncSel(nome); setDocsFunc([]); setCarregandoDocs(true); setMostrarUpload(false);
    try {
      const res = await listarDocumentosAction({ funcionarioNome: nome }, accessToken);
      if (res.ok) setDocsFunc(res.info.documentos);
    } finally { setCarregandoDocs(false); }
  };

  // Abre o drawer já com o formulário de upload aberto
  const abrirParaEnviar = async (nome: string) => {
    await abrirFuncionario(nome);
    setMostrarUpload(true);
  };

  const catSelecionada = categorias.find(c => String(c.id) === upCategoria);

  const enviarUpload = async () => {
    if (!upCategoria) { toast('Escolha a categoria.', 'error'); return; }
    if (!upArquivo) { toast('Selecione o arquivo.', 'error'); return; }
    if (catSelecionada?.exige_validade && !upValidade) {
      if (!(await confirmar('Esta categoria costuma ter validade e você não preencheu a data. Enviar mesmo assim?'))) return;
    }
    setEnviando(true);
    try {
      // Upload direto do navegador pro Storage — mesmo motivo do tab Empresas
      // (ver enviarUploadEmpresa): evita estourar o limite de corpo de
      // requisição da Vercel numa Server Action com o arquivo inteiro.
      const caminho = await storagePathDocumentoAction({
        funcionarioNome: funcSel!, categoriaId: Number(upCategoria), nomeArquivo: upArquivo.name
      }, accessToken);
      if (!caminho.ok) throw new Error(caminho.erro);
      const { error: upErr } = await supabase.storage.from(caminho.info.bucket)
        .upload(caminho.info.path, upArquivo, { contentType: upArquivo.type || 'application/octet-stream', upsert: false });
      if (upErr) throw new Error(`Falha no upload: ${upErr.message}`);

      const res = await uploadDocumentoAction({
        funcionarioNome: funcSel!, categoriaId: Number(upCategoria), titulo: upTitulo || null,
        storagePath: caminho.info.path, nomeArquivo: upArquivo.name, tipoMime: upArquivo.type,
        tamanhoBytes: upArquivo.size,
        dataValidade: upValidade || null, observacao: upObs || null, enviadoPor: usuarioAtual,
        visivelPortal: upVisivelPortal
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setUpCategoria(''); setUpTitulo(''); setUpArquivo(null); setUpValidade(''); setUpObs(''); setUpVisivelPortal(false);
      if (upRef.current) upRef.current.value = '';
      setMostrarUpload(false);
      abrirFuncionario(funcSel!); carregar();
    } catch (e: any) { toast('Erro ao enviar: ' + e.message, 'error'); }
    finally { setEnviando(false); }
  };

  const abrirPreview = async (doc: Documento) => {
    try {
      const res = await urlDocumentoAction({ id: doc.id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setPreviewUrl(res.info.url); setPreviewDoc(doc);
    } catch (e: any) { toast('Erro ao abrir: ' + e.message, 'error'); }
  };

  const baixar = async (doc: Documento) => {
    try {
      const res = await urlDocumentoAction({ id: doc.id, download: true }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) { toast('Erro ao baixar: ' + e.message, 'error'); }
  };

  const alternarVisivelPortal = async (doc: Documento) => {
    const novoValor = !doc.visivel_portal;
    setDocsFunc(prev => prev.map(d => d.id === doc.id ? { ...d, visivel_portal: novoValor } : d));
    const res = await alternarVisivelPortalAction({ id: doc.id, visivel: novoValor }, accessToken);
    if (!res.ok) {
      setDocsFunc(prev => prev.map(d => d.id === doc.id ? { ...d, visivel_portal: !novoValor } : d));
      toast('Erro ao atualizar: ' + res.erro, 'error');
    }
  };

  const excluir = async (doc: Documento) => {
    if (!(await confirmar({ message: `Excluir "${doc.categoria}${doc.titulo ? ' — ' + doc.titulo : ''}" de ${doc.funcionario_nome}?\n\nEsta ação é permanente.`, danger: true, confirmLabel: 'Excluir' }))) return;
    try {
      const res = await excluirDocumentoAction({ id: doc.id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      abrirFuncionario(funcSel!); carregar();
    } catch (e: any) { toast('Erro ao excluir: ' + e.message, 'error'); }
  };

  const adicionarCategoria = async () => {
    if (!novaCat.trim()) return;
    const res = await criarCategoriaDocAction({ nome: novaCat, exigeValidade: novaCatValidade }, accessToken);
    if (!res.ok) { toast(res.erro || 'Não foi possível criar a categoria.', 'error'); return; }
    setNovaCat(''); setNovaCatValidade(false);
    const cats = await listarCategoriasDocAction(accessToken);
    if (cats.ok) setCategorias(cats.info.categorias);
  };

  const linhasEscopo = useMemo(() =>
    filtroEmpresaFunc === 'TODAS' ? linhas : linhas.filter(l => String(l.empresaId) === filtroEmpresaFunc),
    [linhas, filtroEmpresaFunc]);

  const totaisEscopo = useMemo(() => ({
    funcionarios: linhasEscopo.length,
    semDocumentos: linhasEscopo.filter(l => l.semDocumentos).length,
    totalDocs: linhasEscopo.reduce((s, l) => s + l.totalDocs, 0),
    vencidos: linhasEscopo.reduce((s, l) => s + l.vencidos, 0),
    vencendo: linhasEscopo.reduce((s, l) => s + l.vencendo, 0)
  }), [linhasEscopo]);

  const filtradas = useMemo(() => linhasEscopo
    .filter(l => l.nome.toLowerCase().includes(busca.toLowerCase()))
    .filter(l => filtro === 'TODOS' || (filtro === 'SEM' ? l.semDocumentos : (l.vencidos > 0 || l.vencendo > 0))),
    [linhasEscopo, busca, filtro]);

  const isImagem = (mime: string | null) => mime?.startsWith('image/');
  const isPdf = (mime: string | null) => mime === 'application/pdf';

  const badgeValidade = (s: Documento['statusValidade']) => {
    if (s === 'VENCIDO') return <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-50 text-red-700 ring-red-200"><Icone emoji="⚠" /> Vencido</span>;
    if (s === 'VENCENDO') return <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200"><Icone emoji="⏳" /> Vencendo</span>;
    if (s === 'OK') return <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">✓ Válido</span>;
    return null;
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar esta página." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Gestão de Documentos" descricao="Gestão de RG, CPF, CTPS, comprovante de residência, contrato, ASO admissional/periódico, CNH, certificados, advertência e outros" /></div>
      </div>

      {/* ABAS */}
      <div className="px-4 md:px-8 pt-4 flex-shrink-0 flex gap-2 border-b border-line bg-surface">
        <button
          onClick={() => setAba('funcionarios')}
          className={`px-5 py-3 text-xs font-semibold rounded-t-lg transition-colors ${aba === 'funcionarios' ? 'bg-accent text-white' : 'text-muted hover:bg-canvas'}`}
        >
          <Icone emoji="👤" /> Funcionários
        </button>
        <button
          onClick={() => setAba('empresa')}
          className={`px-5 py-3 text-xs font-semibold rounded-t-lg transition-colors ${aba === 'empresa' ? 'bg-accent text-white' : 'text-muted hover:bg-canvas'}`}
        >
          <Icone emoji="🏢" /> Empresa {(totaisEmpresa.vencidos + totaisEmpresa.vencendo) > 0 && <span className="ml-1 bg-red-500 text-white rounded-full px-1.5 py-0.5 text-[11px]">{totaisEmpresa.vencidos + totaisEmpresa.vencendo}</span>}
        </button>
      </div>

      {/* ============================================================================ */}
      {/* ABA: FUNCIONÁRIOS */}
      {/* ============================================================================ */}
      {aba === 'funcionarios' && (
      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Funcionários</p>
            <p className="text-2xl font-semibold text-title">{totaisEscopo.funcionarios}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Total de documentos</p>
            <p className="text-2xl font-semibold text-accent">{totaisEscopo.totalDocs}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Sem documentos</p>
            <p className={`text-2xl font-semibold ${totaisEscopo.semDocumentos > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{totaisEscopo.semDocumentos}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Vencendo (30d)</p>
            <p className={`text-2xl font-semibold ${totaisEscopo.vencendo > 0 ? 'text-amber-600' : 'text-subtle'}`}>{totaisEscopo.vencendo}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Vencidos</p>
            <p className={`text-2xl font-semibold ${totaisEscopo.vencidos > 0 ? 'text-red-600' : 'text-subtle'}`}>{totaisEscopo.vencidos}</p>
          </div>
        </div>

        {/* Controles */}
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-col sm:flex-row justify-between items-center gap-3 mb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <input type="text" placeholder="Buscar funcionário..." value={busca} onChange={e => setBusca(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            <div className="flex bg-surface-muted p-1 rounded-lg">
              {(['TODOS', 'SEM', 'PENDENCIAS'] as const).map(f => (
                <button key={f} onClick={() => setFiltro(f)} className={`px-3 py-1.5 text-[11px] font-semibold rounded-lg transition-all ${filtro === f ? 'bg-navy text-white' : 'text-muted'}`}>
                  {f === 'TODOS' ? 'Todos' : f === 'SEM' ? 'Sem docs' : 'Vencimentos'}
                </button>
              ))}
            </div>
            {empresasCatalogoVisivel.length > 1 && (
              <select value={filtroEmpresaFunc} onChange={e => setFiltroEmpresaFunc(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="TODAS">Todas as empresas</option>
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            )}
          </div>
          <div className="flex items-center gap-2">
            <ExportarDocumentos accessToken={accessToken} nomesLista={filtradas.map(l => l.nome)} categorias={categorias} />
            <button onClick={() => setMostrarCats(!mostrarCats)} className={botaoCls('secundario', 'sm')}><Icone emoji="⚙" /> Categorias</button>
          </div>
        </div>

        {/* Painel de categorias */}
        {mostrarCats && (
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-blue-200 mb-6">
            <h3 className="text-xs font-semibold text-title mb-3">Categorias de documento</h3>
            <div className="flex flex-wrap gap-2 items-end mb-4">
              <input type="text" value={novaCat} onChange={e => setNovaCat(e.target.value)} placeholder="Nova categoria..." className="text-sm uppercase h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              <label className="flex items-center gap-2 text-[12px] font-medium text-muted cursor-pointer">
                <input type="checkbox" checked={novaCatValidade} onChange={e => setNovaCatValidade(e.target.checked)} /> Tem validade
              </label>
              <button onClick={adicionarCategoria} className={botaoCls('primario', 'sm')}>Add</button>
            </div>
            <div className="flex flex-wrap gap-2">
              {categorias.map(c => (
                <span key={c.id} className="text-[11px] font-semibold bg-blue-50 text-blue-700 px-2 py-1 rounded ">
                  {c.nome}{c.exige_validade && <span className="text-amber-500 ml-1"><Icone emoji="⏳" /></span>}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Lista de funcionários */}
        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold">Carregando...</div>
          ) : filtradas.length === 0 ? (
            <div className="p-16 text-center text-subtle font-semibold">Nenhum funcionário neste filtro.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={`${tab.th} text-left`}>Funcionário</th>
                    <th className={`${tab.th} text-center`}>Docs</th>
                    <th className={`${tab.th} text-center`}>Situação</th>
                    <th className={`${tab.th} text-right`}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filtradas.map((l, idx) => (
                    <tr key={l.nome} className={`${idx % 2 === 1 ? 'bg-surface-alt' : 'bg-surface'} border-b border-line hover:bg-blue-50/40 cursor-pointer`} onClick={() => abrirFuncionario(l.nome)}>
                      <td className="px-3 py-2.5">
                        <span className="font-semibold text-title block">{l.nome}</span>
                        <span className="text-[12px] text-subtle font-medium">{l.cargo || '—'}</span>
                        {empresasCatalogoVisivel.length > 1 && (
                          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded inline-block mt-0.5 ${corSeloEmpresa(l.empresaId)}`}>
                            <Icone emoji="🏭" /> {nomeEmpresa(l.empresaId)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center font-semibold text-accent">{l.totalDocs}</td>
                      <td className="px-3 py-2.5 text-center">
                        {l.semDocumentos ? <span className="text-[11px] font-semibold text-amber-500 "><Icone emoji="⚠" /> Sem documentos</span>
                          : l.vencidos > 0 ? <span className="text-[11px] font-semibold text-red-600 ">{l.vencidos} vencido(s)</span>
                          : l.vencendo > 0 ? <span className="text-[11px] font-semibold text-amber-600 ">{l.vencendo} vencendo</span>
                          : <span className="text-[11px] font-semibold text-emerald-600 ">✓ Em dia</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => abrirFuncionario(l.nome)} className={botaoCls('secundario', 'sm')}><Icone emoji="👁" /> Ver</button>
                          <button onClick={() => abrirParaEnviar(l.nome)} className={botaoCls('sucesso', 'sm')}>＋ Enviar</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      )}

      {/* ============================================================================ */}
      {/* ABA: EMPRESA (certidões, cartão CNPJ, contrato social, etc.) */}
      {/* ============================================================================ */}
      {aba === 'empresa' && (
      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Total de documentos</p>
            <p className="text-2xl font-semibold text-accent">{totaisEmpresa.total}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Vencendo (30d)</p>
            <p className={`text-2xl font-semibold ${totaisEmpresa.vencendo > 0 ? 'text-amber-600' : 'text-subtle'}`}>{totaisEmpresa.vencendo}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Vencidos</p>
            <p className={`text-2xl font-semibold ${totaisEmpresa.vencidos > 0 ? 'text-red-600' : 'text-subtle'}`}>{totaisEmpresa.vencidos}</p>
          </div>
        </div>

        {/* Controles */}
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-col sm:flex-row justify-between items-center gap-3 mb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <input type="text" placeholder="Buscar documento..." value={buscaEmpresa} onChange={e => setBuscaEmpresa(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            <select value={filtroEmpresaId} onChange={e => setFiltroEmpresaId(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              <option value="TODAS">Todas as empresas</option>
              {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
            <div className="flex bg-surface-muted p-1 rounded-lg">
              {(['TODOS', 'PENDENCIAS'] as const).map(f => (
                <button key={f} onClick={() => setFiltroEmpresa(f)} className={`px-3 py-1.5 text-[11px] font-semibold rounded-lg transition-all ${filtroEmpresa === f ? 'bg-navy text-white' : 'text-muted'}`}>
                  {f === 'TODOS' ? 'Todos' : 'Vencimentos'}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setMostrarCatsEmpresa(!mostrarCatsEmpresa)} className={botaoCls('secundario', 'sm')}><Icone emoji="⚙" /> Categorias</button>
            <button onClick={() => setMostrarUploadEmpresa(!mostrarUploadEmpresa)} className={`text-[11px] font-semibold px-4 py-2.5 rounded-lg transition-colors ${mostrarUploadEmpresa ? 'bg-line text-ink' : 'bg-green-600 text-white hover:bg-green-700'}`}>
              {mostrarUploadEmpresa ? '✕ Fechar envio' : '＋ Enviar documento'}
            </button>
          </div>
        </div>

        {/* Painel de categorias */}
        {mostrarCatsEmpresa && (
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-blue-200 mb-6">
            <h3 className="text-xs font-semibold text-title mb-3">Categorias de documento da empresa</h3>
            <div className="flex flex-wrap gap-2 items-end mb-4">
              <input type="text" value={novaCatEmpresa} onChange={e => setNovaCatEmpresa(e.target.value)} placeholder="Nova categoria..." className="text-sm uppercase h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              <label className="flex items-center gap-2 text-[12px] font-medium text-muted cursor-pointer">
                <input type="checkbox" checked={novaCatValidadeEmpresa} onChange={e => setNovaCatValidadeEmpresa(e.target.checked)} /> Tem validade
              </label>
              <button onClick={adicionarCategoriaEmpresa} className={botaoCls('primario', 'sm')}>Add</button>
            </div>
            <div className="flex flex-wrap gap-2">
              {categoriasEmpresa.map(c => (
                <span key={c.id} className="text-[11px] font-semibold bg-blue-50 text-blue-700 px-2 py-1 rounded ">
                  {c.nome}{c.exige_validade && <span className="text-amber-500 ml-1"><Icone emoji="⏳" /></span>}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Formulário de upload */}
        {mostrarUploadEmpresa && (
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-line mb-6 space-y-3">
            <h3 className="text-xs font-semibold text-title mb-1">Enviar documento da empresa</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Empresa (CNPJ)</label>
                <select value={upEmpresaEmpresa} onChange={e => setUpEmpresaEmpresa(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">— Selecione —</option>
                  {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Categoria</label>
                <select value={upCategoriaEmpresa} onChange={e => setUpCategoriaEmpresa(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">— Selecione —</option>
                  {categoriasEmpresa.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">
                  Validade {catSelecionadaEmpresa?.exige_validade && <span className="text-amber-500">(recomendada)</span>}
                </label>
                <input type="date" value={upValidadeEmpresa} onChange={e => setUpValidadeEmpresa(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Título / descrição (opcional)</label>
              <input type="text" value={upTituloEmpresa} onChange={e => setUpTituloEmpresa(e.target.value)} placeholder="Ex: Cartão CNPJ atualizado 2026" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Arquivo (PDF ou imagem)</label>
              <input ref={upRefEmpresa} type="file" accept="application/pdf,image/*" onChange={e => setUpArquivoEmpresa(e.target.files?.[0] || null)} className="w-full text-sm file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-navy file:text-white file:font-semibold file:text-xs file:uppercase" />
            </div>
            <button onClick={enviarUploadEmpresa} disabled={enviandoEmpresa} className={`${botaoCls('sucesso', 'sm')} w-full`}>
              {enviandoEmpresa ? <><Icone emoji="⏳" /> Enviando...</> : <><Icone emoji="📤" /> Enviar Documento</>}
            </button>
          </div>
        )}

        {/* Lista de documentos da empresa */}
        <div className="bg-surface rounded-xl shadow-sm border border-line p-3 md:p-4 space-y-2">
          {carregandoEmpresa ? (
            <p className="text-center py-12 text-subtle font-semibold">Carregando...</p>
          ) : docsEmpresaFiltrados.length === 0 ? (
            <p className="text-center py-12 text-subtle font-semibold">Nenhum documento da empresa encontrado.</p>
          ) : docsEmpresaFiltrados.map(doc => (
            <div key={doc.id} className="bg-surface-alt rounded-lg border border-line p-3 flex items-center gap-3">
              <div className="text-2xl">{isImagem(doc.tipo_mime) ? <><Icone emoji="🖼️" /></> : isPdf(doc.tipo_mime) ? <><Icone emoji="📄" /></> : <><Icone emoji="📎" /></>}</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-title text-[13px] ">{doc.categoria}</span>
                  {badgeValidade(doc.statusValidade)}
                  <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${corSeloEmpresa(doc.empresa_id)}`}>
                    {doc.empresa_id ? <><Icone emoji="🏢" />{` ${empresasCatalogo.find(e => e.id === doc.empresa_id)?.nome || '?'}`}</> : <><Icone emoji="🌐" /> Todas as empresas</>}
                  </span>
                </div>
                {doc.titulo && <p className="text-[11px] text-muted">{doc.titulo}</p>}
                <p className="text-[11px] text-subtle">
                  {doc.nome_arquivo} · {fmtTamanho(doc.tamanho_bytes)}
                  {doc.data_validade && <> · vence {fmtData(doc.data_validade)}</>}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => abrirPreviewEmpresa(doc)} title="Visualizar" className="text-subtle hover:text-title p-1.5"><Icone emoji="👁" /></button>
                <button onClick={() => baixarEmpresa(doc)} title="Baixar" className="text-subtle hover:text-emerald-600 p-1.5"><Icone emoji="⬇" /></button>
                <button onClick={() => excluirEmpresa(doc)} title="Excluir" className="text-subtle hover:text-red-600 p-1.5"><Icone emoji="🗑" /></button>
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {/* Drawer de documentos do funcionário */}
      {funcSel && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-end z-40" onClick={() => setFuncSel(null)}>
          <div className="bg-canvas h-full w-full max-w-2xl shadow-2xl flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-title">{funcSel}</h2>
                <p className="text-[12px] text-muted">{docsFunc.length} documento(s)</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setMostrarUpload(!mostrarUpload)} className={botaoCls(mostrarUpload ? 'secundario' : 'sucesso', 'sm')}>
                  {mostrarUpload ? '✕ Fechar envio' : '＋ Enviar documento'}
                </button>
                <button onClick={() => setFuncSel(null)} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
              </div>
            </div>

            {/* Formulário de upload */}
            {mostrarUpload && (
              <div className="bg-surface border-b border-line p-5 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Categoria</label>
                    <select value={upCategoria} onChange={e => setUpCategoria(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                      <option value="">— Selecione —</option>
                      {categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">
                      Validade {catSelecionada?.exige_validade && <span className="text-amber-500">(recomendada)</span>}
                    </label>
                    <input type="date" value={upValidade} onChange={e => setUpValidade(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Título / descrição (opcional)</label>
                  <input type="text" value={upTitulo} onChange={e => setUpTitulo(e.target.value)} placeholder="Ex: RG frente e verso" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Arquivo (PDF ou imagem)</label>
                  <input ref={upRef} type="file" accept="application/pdf,image/*" onChange={e => setUpArquivo(e.target.files?.[0] || null)} className="w-full text-sm file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-navy file:text-white file:font-semibold file:text-xs file:uppercase" />
                </div>
                <label className="flex items-center gap-2 text-[11px] font-semibold text-muted cursor-pointer bg-blue-50 border border-blue-100 rounded-lg px-3 py-2 w-fit">
                  <input type="checkbox" checked={upVisivelPortal} onChange={e => setUpVisivelPortal(e.target.checked)} />
                  <Icone emoji="👤" /> Visível no Portal do Funcionário
                </label>
                <button onClick={enviarUpload} disabled={enviando} className={`${botaoCls('sucesso', 'sm')} w-full`}>
                  {enviando ? <><Icone emoji="⏳" /> Enviando...</> : <><Icone emoji="📤" /> Enviar Documento</>}
                </button>
              </div>
            )}

            {/* Lista de documentos */}
            <div className="flex-1 overflow-y-auto p-5 space-y-2">
              {carregandoDocs ? (
                <p className="text-center py-12 text-subtle font-semibold ">Carregando...</p>
              ) : docsFunc.length === 0 ? (
                <p className="text-center py-12 text-subtle font-semibold ">Nenhum documento. Clique em "Enviar" para adicionar.</p>
              ) : docsFunc.map(doc => (
                <div key={doc.id} className="bg-surface rounded-lg border border-line p-3 flex items-center gap-3">
                  <div className="text-2xl">{isImagem(doc.tipo_mime) ? <><Icone emoji="🖼️" /></> : isPdf(doc.tipo_mime) ? <><Icone emoji="📄" /></> : <><Icone emoji="📎" /></>}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-title text-[13px] ">{doc.categoria}</span>
                      {badgeValidade(doc.statusValidade)}
                    </div>
                    {doc.titulo && <p className="text-[11px] text-muted">{doc.titulo}</p>}
                    <p className="text-[11px] text-subtle">
                      {doc.nome_arquivo} · {fmtTamanho(doc.tamanho_bytes)}
                      {doc.data_validade && <> · vence {fmtData(doc.data_validade)}</>}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <label
                      title="Visível no Portal do Funcionário"
                      className={`flex items-center gap-1 text-[11px] font-semibold px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${doc.visivel_portal ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-surface-alt text-subtle ring-line'}`}
                    >
                      <input type="checkbox" className="hidden" checked={doc.visivel_portal} onChange={() => alternarVisivelPortal(doc)} />
                      <Icone emoji="👤" /> Portal
                    </label>
                    <button onClick={() => abrirPreview(doc)} title="Visualizar" className="text-subtle hover:text-title p-1.5"><Icone emoji="👁" /></button>
                    <button onClick={() => baixar(doc)} title="Baixar" className="text-subtle hover:text-emerald-600 p-1.5"><Icone emoji="⬇" /></button>
                    <button onClick={() => excluir(doc)} title="Excluir" className="text-subtle hover:text-red-600 p-1.5"><Icone emoji="🗑" /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Preview inline */}
      {previewUrl && previewDoc && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50" onClick={() => { setPreviewUrl(null); setPreviewDoc(null); }}>
          <div className="bg-surface rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center p-4 border-b border-line">
              <div>
                <h3 className="font-semibold text-title text-sm">{previewDoc.categoria}</h3>
                <p className="text-[11px] text-muted">{previewDoc.nome_arquivo}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => baixar(previewDoc)} className={botaoCls('sucesso', 'sm')}><Icone emoji="⬇" /> Baixar</button>
                <button onClick={() => { setPreviewUrl(null); setPreviewDoc(null); }} className={botaoCls('secundario', 'sm')}>Fechar</button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-surface-muted flex items-center justify-center">
              {isImagem(previewDoc.tipo_mime) ? (
                <img src={previewUrl} alt={previewDoc.nome_arquivo} className="max-w-full max-h-full object-contain" />
              ) : isPdf(previewDoc.tipo_mime) ? (
                <iframe src={previewUrl} className="w-full h-[75vh]" title={previewDoc.nome_arquivo} />
              ) : (
                <div className="p-12 text-center">
                  <p className="text-muted mb-3">Este tipo de arquivo não tem pré-visualização.</p>
                  <button onClick={() => baixar(previewDoc)} className={botaoCls('primario', 'sm')}><Icone emoji="⬇" /> Baixar arquivo</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Preview inline — documentos da empresa */}
      {previewUrlEmpresa && previewDocEmpresa && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50" onClick={() => { setPreviewUrlEmpresa(null); setPreviewDocEmpresa(null); }}>
          <div className="bg-surface rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center p-4 border-b border-line">
              <div>
                <h3 className="font-semibold text-title text-sm">{previewDocEmpresa.categoria}</h3>
                <p className="text-[11px] text-muted">{previewDocEmpresa.nome_arquivo}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => baixarEmpresa(previewDocEmpresa)} className={botaoCls('sucesso', 'sm')}><Icone emoji="⬇" /> Baixar</button>
                <button onClick={() => { setPreviewUrlEmpresa(null); setPreviewDocEmpresa(null); }} className={botaoCls('secundario', 'sm')}>Fechar</button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-surface-muted flex items-center justify-center">
              {isImagem(previewDocEmpresa.tipo_mime) ? (
                <img src={previewUrlEmpresa} alt={previewDocEmpresa.nome_arquivo} className="max-w-full max-h-full object-contain" />
              ) : isPdf(previewDocEmpresa.tipo_mime) ? (
                <iframe src={previewUrlEmpresa} className="w-full h-[75vh]" title={previewDocEmpresa.nome_arquivo} />
              ) : (
                <div className="p-12 text-center">
                  <p className="text-muted mb-3">Este tipo de arquivo não tem pré-visualização.</p>
                  <button onClick={() => baixarEmpresa(previewDocEmpresa)} className={botaoCls('primario', 'sm')}><Icone emoji="⬇" /> Baixar arquivo</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}