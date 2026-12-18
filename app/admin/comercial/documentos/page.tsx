"use client";

import { useState, useEffect, useMemo } from 'react';
import { Analytics } from "@vercel/analytics/next";
import { listarDocumentosEmpresaAction, urlDocumentoEmpresaAction } from '../../rh/actions/actions-documentos-empresa';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarDataBR } from '../../../lib/formatadores';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const fmtTamanho = (b: number | null) => {
  if (!b) return '—';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
};
const fmtData = (d: string | null) => formatarDataBR(d);

interface DocumentoEmpresa {
  id: number; categoria_id: number; categoria: string; empresa_id: number | null;
  titulo: string | null; nome_arquivo: string; tipo_mime: string | null;
  tamanho_bytes: number | null; data_validade: string | null; observacao: string | null;
  criado_em: string; statusValidade: 'SEM' | 'OK' | 'VENCENDO' | 'VENCIDO';
}

export default function ComercialDocumentosPage() {
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [docs, setDocs] = useState<DocumentoEmpresa[]>([]);
  const [busca, setBusca] = useState('');
  const [filtroStatus, setFiltroStatus] = useState<'TODOS' | 'PENDENCIAS'>('TODOS');
  const [filtroCategoria, setFiltroCategoria] = useState('TODAS');

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — a listagem
  // já é filtrada no servidor (listarDocumentosEmpresaAction usa
  // obterEmpresasPermitidas); isso aqui é só pra alimentar o seletor da tela.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [filtroEmpresaId, setFiltroEmpresaId] = useState<number | null>(null);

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

  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresaId(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DocumentoEmpresa | null>(null);

  useEffect(() => {
    if (!authLoading && !acessoNegado) carregar();
  }, [authLoading, acessoNegado, accessToken]);

  const carregar = async () => {
    setLoading(true);
    try {
      const res = await listarDocumentosEmpresaAction(undefined, accessToken);
      if (res.ok) setDocs(res.info.documentos);
    } catch (e: any) { toast('Erro ao carregar documentos: ' + e.message, 'error'); }
    finally { setLoading(false); }
  };

  const abrirPreview = async (doc: DocumentoEmpresa) => {
    try {
      const res = await urlDocumentoEmpresaAction({ id: doc.id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setPreviewUrl(res.info.url); setPreviewDoc(doc);
    } catch (e: any) { toast('Erro ao abrir: ' + e.message, 'error'); }
  };

  const baixar = async (doc: DocumentoEmpresa) => {
    try {
      const res = await urlDocumentoEmpresaAction({ id: doc.id, download: true }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) { toast('Erro ao baixar: ' + e.message, 'error'); }
  };

  const categorias = useMemo(() => Array.from(new Set(docs.map(d => d.categoria))).sort((a, b) => a.localeCompare(b)), [docs]);

  const docsFiltrados = useMemo(() => docs
    .filter(d => `${d.categoria} ${d.titulo || ''} ${d.nome_arquivo}`.toLowerCase().includes(busca.toLowerCase()))
    .filter(d => filtroCategoria === 'TODAS' || d.categoria === filtroCategoria)
    .filter(d => filtroStatus === 'TODOS' || d.statusValidade === 'VENCENDO' || d.statusValidade === 'VENCIDO')
    .filter(d => !filtroEmpresaId || d.empresa_id == null || d.empresa_id === filtroEmpresaId),
    [docs, busca, filtroCategoria, filtroStatus, filtroEmpresaId]);

  const totais = useMemo(() => ({
    total: docs.length,
    vencendo: docs.filter(d => d.statusValidade === 'VENCENDO').length,
    vencidos: docs.filter(d => d.statusValidade === 'VENCIDO').length,
  }), [docs]);

  const isImagem = (mime: string | null) => mime?.startsWith('image/');
  const isPdf = (mime: string | null) => mime === 'application/pdf';

  const badgeValidade = (s: DocumentoEmpresa['statusValidade']) => {
    if (s === 'VENCIDO') return <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-50 text-red-700 ring-red-200"><Icone emoji="⚠" /> Vencido</span>;
    if (s === 'VENCENDO') return <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200"><Icone emoji="⏳" /> Vencendo</span>;
    if (s === 'OK') return <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">✓ Válido</span>;
    return null;
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar os Documentos da Empresa." voltarPara="/admin/comercial" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Documentos da Empresa" descricao="Consulte e baixe certidões, cartão CNPJ, contrato social e demais documentos da Rentech." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Total de documentos</p>
            <p className="text-2xl font-semibold text-accent">{totais.total}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Vencendo (30d)</p>
            <p className={`text-2xl font-semibold ${totais.vencendo > 0 ? 'text-amber-600' : 'text-subtle'}`}>{totais.vencendo}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Vencidos</p>
            <p className={`text-2xl font-semibold ${totais.vencidos > 0 ? 'text-red-600' : 'text-subtle'}`}>{totais.vencidos}</p>
          </div>
        </div>

        {/* Controles */}
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-col sm:flex-row justify-between items-center gap-3 mb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <input type="text" placeholder="Buscar documento..." value={busca} onChange={e => setBusca(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            <select
              value={filtroEmpresaId ?? ''}
              onChange={e => setFiltroEmpresaId(e.target.value ? Number(e.target.value) : null)}
              disabled={empresasCatalogoVisivel.length <= 1}
              className="text-sm cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            >
              {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
              {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
            <select value={filtroCategoria} onChange={e => setFiltroCategoria(e.target.value)} className="text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              <option value="TODAS">Todas as categorias</option>
              {categorias.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <div className="flex bg-surface-muted p-1 rounded-lg">
              {(['TODOS', 'PENDENCIAS'] as const).map(f => (
                <button key={f} onClick={() => setFiltroStatus(f)} className={`px-3 py-1.5 text-[11px] font-semibold rounded-lg transition-all ${filtroStatus === f ? 'bg-navy text-white' : 'text-muted'}`}>
                  {f === 'TODOS' ? 'Todos' : 'Vencimentos'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Lista de documentos */}
        <div className="bg-surface rounded-xl shadow-sm border border-line p-3 md:p-4 space-y-2">
          {loading ? (
            <p className="text-center py-12 text-subtle text-sm">Carregando...</p>
          ) : docsFiltrados.length === 0 ? (
            <p className="text-center py-12 text-subtle text-sm">Nenhum documento encontrado.</p>
          ) : docsFiltrados.map(doc => (
            <div key={doc.id} className="bg-surface-alt rounded-lg border border-line p-3 flex items-center gap-3">
              <div className="text-2xl">{isImagem(doc.tipo_mime) ? <><Icone emoji="🖼️" /></> : isPdf(doc.tipo_mime) ? <><Icone emoji="📄" /></> : <><Icone emoji="📎" /></>}</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-title text-[13px]">{doc.categoria}</span>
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
                <button onClick={() => abrirPreview(doc)} title="Visualizar" className="text-subtle hover:text-title p-1.5"><Icone emoji="👁" /></button>
                <button onClick={() => baixar(doc)} title="Baixar" className="text-subtle hover:text-emerald-600 p-1.5"><Icone emoji="⬇" /></button>
              </div>
            </div>
          ))}
        </div>
      </div>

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
    </div>
  );
}
