"use client";

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Analytics } from "@vercel/analytics/next";
import { registrarLogAuditoria } from '../../actions';
import { usePageAccess } from '../../components/hooks/usePageAccess';
import { HubErro } from '../../components/ui/HubStates';
import { useToast, useConfirm } from '../../components/ui/NotificationProvider';
import { CATEGORIAS, NIVEIS, PUBLICOS, type Artigo, type CategoriaId, type Secao } from '../../academy/categorias';
import { getYoutubeEmbedUrl } from '../../academy/youtube';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../components/ui/erp';
import { Icone } from '../../components/ui/Icone';

interface SecaoForm {
  titulo: string;
  texto: string;
  listaTexto: string; // um item por linha
}

interface ArtigoForm {
  id: number | null;
  categoria: CategoriaId;
  titulo: string;
  slug: string;
  resumo: string;
  nivel: (typeof NIVEIS)[number];
  publico: (typeof PUBLICOS)[number];
  tempoLeitura: string;
  videoUrl: string;
  ativo: boolean;
  secoes: SecaoForm[];
  checklistTexto: string; // um item por linha
}

const slugify = (s: string) =>
  s
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // remove acentos
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

const formVazio: ArtigoForm = {
  id: null,
  categoria: 'tv',
  titulo: '',
  slug: '',
  resumo: '',
  nivel: 'Básico',
  publico: 'Técnico e Comercial',
  tempoLeitura: '5 min',
  videoUrl: '',
  ativo: true,
  secoes: [{ titulo: '', texto: '', listaTexto: '' }],
  checklistTexto: '',
};

export default function GestaoAcademy() {
  const { usuarioAtual: usuarioNome, authLoading, acessoNegado, erro, tentarNovamente } = usePageAccess({ nomeFallback: 'Usuário' });
  const toast = useToast();
  const confirmar = useConfirm();

  const [artigos, setArtigos] = useState<Artigo[]>([]);
  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [busca, setBusca] = useState('');
  const [filtroCategoria, setFiltroCategoria] = useState<CategoriaId | 'todos'>('todos');

  const [view, setView] = useState<'lista' | 'form'>('lista');
  const [form, setForm] = useState<ArtigoForm>(formVazio);
  const [slugTocado, setSlugTocado] = useState(false);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    carregarDados();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado]);

  const carregarDados = async () => {
    setLoading(true);
    const { data } = await supabase
      .from('academy_artigos')
      .select('*')
      .order('categoria', { ascending: true })
      .order('ordem', { ascending: true });
    if (data) setArtigos(data);
    setLoading(false);
  };

  const artigosFiltrados = useMemo(() => {
    const termo = busca.toLowerCase();
    return artigos.filter((a) =>
      (filtroCategoria === 'todos' || a.categoria === filtroCategoria) &&
      (a.titulo.toLowerCase().includes(termo) || a.resumo.toLowerCase().includes(termo))
    );
  }, [artigos, busca, filtroCategoria]);

  const abrirNovo = () => {
    setForm(formVazio);
    setSlugTocado(false);
    setView('form');
  };

  const abrirEdicao = (artigo: Artigo) => {
    setForm({
      id: artigo.id,
      categoria: artigo.categoria,
      titulo: artigo.titulo,
      slug: artigo.slug,
      resumo: artigo.resumo,
      nivel: artigo.nivel,
      publico: artigo.publico,
      tempoLeitura: artigo.tempo_leitura,
      videoUrl: artigo.video_url || '',
      ativo: artigo.ativo,
      secoes: artigo.secoes.length > 0
        ? artigo.secoes.map((s) => ({ titulo: s.titulo, texto: s.texto || '', listaTexto: (s.lista || []).join('\n') }))
        : [{ titulo: '', texto: '', listaTexto: '' }],
      checklistTexto: (artigo.checklist || []).join('\n'),
    });
    setSlugTocado(true);
    setView('form');
  };

  const handleTituloChange = (titulo: string) => {
    setForm((f) => ({ ...f, titulo, slug: slugTocado ? f.slug : slugify(titulo) }));
  };

  const addSecao = () => {
    setForm((f) => ({ ...f, secoes: [...f.secoes, { titulo: '', texto: '', listaTexto: '' }] }));
  };

  const removeSecao = (i: number) => {
    setForm((f) => ({ ...f, secoes: f.secoes.filter((_, idx) => idx !== i) }));
  };

  const updateSecao = (i: number, campo: keyof SecaoForm, valor: string) => {
    setForm((f) => ({ ...f, secoes: f.secoes.map((s, idx) => (idx === i ? { ...s, [campo]: valor } : s)) }));
  };

  const handleSalvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.titulo.trim()) return toast('Informe o título do artigo.', 'error');
    if (!form.slug.trim()) return toast('Informe o slug (endereço) do artigo.', 'error');
    if (!form.resumo.trim()) return toast('Informe o resumo do artigo.', 'error');

    const secoes: Secao[] = form.secoes
      .filter((s) => s.titulo.trim())
      .map((s) => {
        const lista = s.listaTexto.split('\n').map((l) => l.trim()).filter(Boolean);
        const secao: Secao = { titulo: s.titulo.trim() };
        if (s.texto.trim()) secao.texto = s.texto.trim();
        if (lista.length > 0) secao.lista = lista;
        return secao;
      });

    if (secoes.length === 0) return toast('Adicione ao menos uma seção com título.', 'error');

    const videoUrl = form.videoUrl.trim();
    if (videoUrl && !getYoutubeEmbedUrl(videoUrl)) {
      return toast('Link de vídeo não reconhecido. Use um link do YouTube (youtube.com/watch?v=... ou youtu.be/...).', 'error');
    }

    const checklist = form.checklistTexto.split('\n').map((l) => l.trim()).filter(Boolean);

    const payload = {
      categoria: form.categoria,
      titulo: form.titulo.trim(),
      slug: slugify(form.slug),
      resumo: form.resumo.trim(),
      nivel: form.nivel,
      publico: form.publico,
      tempo_leitura: form.tempoLeitura.trim() || '5 min',
      video_url: videoUrl || null,
      ativo: form.ativo,
      secoes,
      checklist: checklist.length > 0 ? checklist : null,
    };

    setSalvando(true);
    try {
      if (form.id) {
        const { error } = await supabase.from('academy_artigos').update(payload).eq('id', form.id);
        if (error) throw error;
        await registrarLogAuditoria({
          usuario_nome: usuarioNome,
          acao: `EDIÇÃO DE ARTIGO: ${payload.titulo}`,
          setor: 'RENTECH ACADEMY',
        });
        toast('Artigo atualizado com sucesso!', 'success');
      } else {
        const { error } = await supabase.from('academy_artigos').insert([payload]);
        if (error) throw error;
        await registrarLogAuditoria({
          usuario_nome: usuarioNome,
          acao: `CADASTRO DE ARTIGO: ${payload.titulo}`,
          setor: 'RENTECH ACADEMY',
        });
        toast('Artigo publicado com sucesso!', 'success');
      }
      setView('lista');
      carregarDados();
    } catch (error: any) {
      if (error.code === '23505') {
        toast('Já existe um artigo com esse slug. Escolha outro.', 'error');
      } else {
        toast(`Erro ao salvar: ${error.message}`, 'error');
      }
    } finally {
      setSalvando(false);
    }
  };

  const handleToggleAtivo = async (artigo: Artigo) => {
    const { error } = await supabase.from('academy_artigos').update({ ativo: !artigo.ativo }).eq('id', artigo.id);
    if (error) return toast(`Erro ao atualizar: ${error.message}`, 'error');
    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `${!artigo.ativo ? 'PUBLICAÇÃO' : 'DESPUBLICAÇÃO'} DE ARTIGO: ${artigo.titulo}`,
      setor: 'RENTECH ACADEMY',
    });
    carregarDados();
  };

  const handleDeletar = async (artigo: Artigo) => {
    if (!(await confirmar({ message: `Tem certeza que deseja excluir "${artigo.titulo}"? Esta ação não pode ser desfeita.`, danger: true, confirmLabel: 'Excluir' }))) return;
    const { error } = await supabase.from('academy_artigos').delete().eq('id', artigo.id);
    if (error) return toast(`Erro ao excluir: ${error.message}`, 'error');
    await registrarLogAuditoria({
      usuario_nome: usuarioNome,
      acao: `EXCLUSÃO DE ARTIGO: ${artigo.titulo}`,
      setor: 'RENTECH ACADEMY',
    });
    toast('Artigo excluído.', 'success');
    carregarDados();
  };

  // ============================================================================
  // BARREIRAS DE ACESSO VISUAIS
  // ============================================================================
  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para gerenciar o conteúdo da Rentech Academy." voltarPara="/admin" />;

  // ============================================================================
  // FORMULÁRIO (novo / edição)
  // ============================================================================
  if (view === 'form') {
    return (
      <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
        <Analytics />

        <div className="px-4 md:px-8 pt-2">
          <div className="max-w-4xl mx-auto"><CabecalhoPagina titulo={form.id ? 'Editar artigo' : 'Novo artigo'} descricao="Rentech Academy"
            acoes={<button type="button" onClick={() => setView('lista')} className={botaoCls('secundario')}>← Voltar à lista</button>} /></div>
        </div>

        <form onSubmit={handleSalvar} className="p-4 md:p-8 max-w-4xl mx-auto w-full space-y-6">

          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line space-y-4">
            <h3 className="font-bold text-title border-b border-line pb-2 mb-2">Dados Gerais</h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Categoria</label>
                <select value={form.categoria} onChange={(e) => setForm((f) => ({ ...f, categoria: e.target.value as CategoriaId }))} className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  {CATEGORIAS.map((c) => <option key={c.id} value={c.id}>{c.icone} {c.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Nível</label>
                <select value={form.nivel} onChange={(e) => setForm((f) => ({ ...f, nivel: e.target.value as ArtigoForm['nivel'] }))} className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  {NIVEIS.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Público</label>
                <select value={form.publico} onChange={(e) => setForm((f) => ({ ...f, publico: e.target.value as ArtigoForm['publico'] }))} className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  {PUBLICOS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Título</label>
              <input type="text" required value={form.titulo} onChange={(e) => handleTituloChange(e.target.value)} placeholder="Ex: Instalação de TVs em Eventos" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Slug (endereço em /academy/...)</label>
              <input type="text" required value={form.slug} onChange={(e) => { setSlugTocado(true); setForm((f) => ({ ...f, slug: e.target.value })); }} onBlur={(e) => setForm((f) => ({ ...f, slug: slugify(e.target.value) }))} placeholder="instalacao-tvs-eventos" className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Resumo (aparece no card)</label>
                <textarea required value={form.resumo} onChange={(e) => setForm((f) => ({ ...f, resumo: e.target.value }))} className="w-full text-sm h-20 resize-none py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Tempo de leitura</label>
                <input type="text" value={form.tempoLeitura} onChange={(e) => setForm((f) => ({ ...f, tempoLeitura: e.target.value }))} placeholder="5 min" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />

                <label className="flex items-center gap-2 mt-4 cursor-pointer w-fit">
                  <input type="checkbox" checked={form.ativo} onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))} className="w-4 h-4 accent-accent" />
                  <span className="text-xs font-semibold text-muted">Publicado (visível em /academy)</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Vídeo do YouTube (opcional)</label>
              <input
                type="url"
                value={form.videoUrl}
                onChange={(e) => setForm((f) => ({ ...f, videoUrl: e.target.value }))}
                placeholder="https://www.youtube.com/watch?v=..."
                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
              {form.videoUrl.trim() && (
                getYoutubeEmbedUrl(form.videoUrl.trim()) ? (
                  <div className="mt-3 rounded-lg overflow-hidden border border-line-strong bg-black aspect-video max-w-sm">
                    <iframe src={getYoutubeEmbedUrl(form.videoUrl.trim())!} title="Pré-visualização" allowFullScreen className="w-full h-full" />
                  </div>
                ) : (
                  <p className="text-[11px] text-red-500 font-semibold mt-1.5">Link não reconhecido como vídeo do YouTube.</p>
                )
              )}
            </div>
          </div>

          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line space-y-5">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h3 className="font-bold text-title">Seções do Artigo</h3>
              <button type="button" onClick={addSecao} className="text-[11px] font-bold bg-blue-50 text-accent hover:bg-blue-100 px-3 py-1.5 rounded-lg transition-colors">
                + Adicionar Seção
              </button>
            </div>

            {form.secoes.map((secao, i) => (
              <div key={i} className="border border-line rounded-lg p-4 space-y-3 bg-surface-alt">
                <div className="flex items-center justify-between gap-3">
                  <input
                    type="text"
                    placeholder={`Título da seção ${i + 1}`}
                    value={secao.titulo}
                    onChange={(e) => updateSecao(i, 'titulo', e.target.value)}
                    className="flex-1 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  />
                  {form.secoes.length > 1 && (
                    <button type="button" onClick={() => removeSecao(i)} className="text-[11px] font-bold text-red-500 hover:text-red-700 px-2">
                      Remover
                    </button>
                  )}
                </div>
                <textarea
                  placeholder="Texto explicativo (opcional)"
                  value={secao.texto}
                  onChange={(e) => updateSecao(i, 'texto', e.target.value)}
                  className="w-full text-[13px] h-16 resize-none py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
                <textarea
                  placeholder={'Lista de tópicos — um por linha (opcional)'}
                  value={secao.listaTexto}
                  onChange={(e) => updateSecao(i, 'listaTexto', e.target.value)}
                  className="w-full text-[13px] h-20 resize-none py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                />
              </div>
            ))}
          </div>

          <div className="bg-surface p-6 rounded-xl shadow-sm border border-line space-y-3">
            <h3 className="font-bold text-title border-b border-line pb-2 mb-2">Checklist Rápido (opcional)</h3>
            <label className="block text-[12px] font-medium text-muted mb-1">Um item por linha</label>
            <textarea
              value={form.checklistTexto}
              onChange={(e) => setForm((f) => ({ ...f, checklistTexto: e.target.value }))}
              className="w-full text-sm h-28 resize-none py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            />
          </div>

          <div className="flex gap-3">
            <button type="button" onClick={() => setView('lista')} className={botaoCls('secundario', 'sm')}>
              Cancelar
            </button>
            <button type="submit" disabled={salvando} className={`${botaoCls('primario', 'sm')} flex-1`}>
              {salvando ? 'A Salvar...' : <><Icone emoji="💾" /> Salvar Artigo</>}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ============================================================================
  // LISTAGEM
  // ============================================================================
  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 md:px-8 pt-2">
        <div className="max-w-6xl mx-auto"><CabecalhoPagina titulo="Rentech Academy" descricao="Publique dicas técnicas de TV, LED, som e luz." /></div>
      </div>

      <div className="p-4 md:p-8 max-w-6xl mx-auto w-full">

        <div className="flex flex-col md:flex-row gap-4 mb-6 items-stretch md:items-center justify-between">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setFiltroCategoria('todos')}
              className={`px-4 py-2 rounded-lg text-xs font-bold border transition-colors ${filtroCategoria === 'todos' ? 'bg-navy text-white border-navy' : 'bg-surface text-muted border-line-strong hover:border-accent'}`}
            >
              Todos ({artigos.length})
            </button>
            {CATEGORIAS.map((c) => (
              <button
                key={c.id}
                onClick={() => setFiltroCategoria(c.id)}
                className={`px-4 py-2 rounded-lg text-xs font-bold border transition-colors ${filtroCategoria === c.id ? 'bg-navy text-white border-navy' : 'bg-surface text-muted border-line-strong hover:border-accent'}`}
              >
                <Icone emoji={c?.icone} /> {c.label}
              </button>
            ))}
          </div>
          <div className="flex gap-3">
            <input
              type="text"
              placeholder="Buscar artigo..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="text-sm w-full md:w-64 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            />
            <button onClick={abrirNovo} className={`${botaoCls('primario', 'sm')} whitespace-nowrap`}>
              + Novo Artigo
            </button>
          </div>
        </div>

        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-subtle font-semibold text-sm flex flex-col items-center gap-3">
              <div className="w-6 h-6 border-4 border-line border-t-accent rounded-full animate-spin"></div>
              A carregar artigos...
            </div>
          ) : artigosFiltrados.length === 0 ? (
            <div className="p-10 text-center text-subtle font-semibold text-sm">Nenhum artigo encontrado.</div>
          ) : (
            <div className="divide-y divide-line">
              {artigosFiltrados.map((artigo) => {
                const cat = CATEGORIAS.find((c) => c.id === artigo.categoria);
                return (
                  <div key={artigo.id} className="p-4 flex items-center justify-between hover:bg-surface-alt transition-colors gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="bg-blue-100 text-accent text-[11px] font-semibold px-2 py-0.5 rounded"><Icone emoji={cat?.icone} /> {cat?.label}</span>
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${artigo.ativo ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-surface-alt text-muted ring-line'}`}>
                          {artigo.ativo ? 'Publicado' : 'Rascunho'}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-surface-muted text-muted">{artigo.nivel}</span>
                        {artigo.video_url && <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-indigo-100 text-indigo-700"><Icone emoji="🎥" /> Vídeo</span>}
                      </div>
                      <strong className="text-sm text-title block truncate" title={artigo.titulo}>{artigo.titulo}</strong>
                      <p className="text-xs text-muted mt-0.5 line-clamp-1">{artigo.resumo}</p>
                      <span className="text-[11px] text-subtle font-semibold mt-1 block font-mono">/academy/{artigo.slug}</span>
                    </div>
                    <div className="flex gap-2 flex-shrink-0">
                      <button onClick={() => handleToggleAtivo(artigo)} className="bg-surface-muted text-muted hover:bg-line px-3 py-2 rounded-lg text-xs font-bold transition-colors">
                        {artigo.ativo ? 'Despublicar' : 'Publicar'}
                      </button>
                      <button onClick={() => abrirEdicao(artigo)} className="bg-sky-100 text-sky-700 hover:bg-sky-200 px-3 py-2 rounded-lg text-xs font-bold transition-colors">
                        Editar
                      </button>
                      <button onClick={() => handleDeletar(artigo)} className="bg-red-50 text-red-600 hover:bg-red-100 px-3 py-2 rounded-lg text-xs font-bold transition-colors">
                        Excluir
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
