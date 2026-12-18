"use client";

// Aba "Categorias" de Estoque → Produtos (2026-12-17): cadastro próprio de
// categorias e subcategorias, sem o P2S. O número forma o código do produto
// (CC.SS.NNNN) e não muda depois de criado; o nome muda e vai para os produtos.
// Regras em app/lib/cadastros/categorias.ts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from '../../../components/ui/Modal';
import { useConfirm, useToast } from '../../../components/ui/NotificationProvider';
import { Aviso, botaoCls, cls, Selo, tab, Vazio } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import {
  listarCategoriasAction, proximoNumeroCategoriaAction, criarCategoriaAction,
  editarCategoriaAction, ativarCategoriaAction, excluirCategoriaAction,
} from './actions-categorias';

interface Item { id: number; pai_id: number | null; numero: number; nome: string; rotulo: string; empresa_id: number | null; ativo: boolean; origem: 'SISTEMA' | 'P2S'; qtdProdutos: number }
interface Categoria extends Item { subcategorias: Item[] }
interface Empresa { id: number; nome: string }

/** Janela de nova/edição: categoria (paiId null) ou subcategoria. */
interface FormCat { id: number | null; paiId: number | null; paiRotulo: string | null; numero: string; nome: string; empresaId: string; qtdProdutos: number }

const doisDig = (n: number) => String(n).padStart(2, '0');

export default function AbaCategorias({ accessToken, onMudou }: { accessToken: string; onMudou: () => void }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [busca, setBusca] = useState('');
  const [mostrarInativas, setMostrarInativas] = useState(false);
  const [abertas, setAbertas] = useState<Set<number>>(new Set());
  const [form, setForm] = useState<FormCat | null>(null);
  const [salvando, setSalvando] = useState(false);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- retorno padrão das actions
  const aplicar = (r: { ok: boolean; erro?: string; info?: any }) => {
    setCarregando(false);
    if (!r.ok) { setErro(r.erro || 'Falha ao carregar.'); return; }
    setErro(''); setCategorias(r.info.categorias); setEmpresas(r.info.empresas);
  };
  const carregar = useCallback(async () => aplicar(await listarCategoriasAction(accessToken)), [accessToken]);

  useEffect(() => {
    let vivo = true;
    listarCategoriasAction(accessToken).then(r => { if (vivo) aplicar(r); });
    return () => { vivo = false; };
  }, [accessToken]);

  const nomeEmpresa = (id: number | null) => empresas.find(e => e.id === id)?.nome || null;

  const visiveis = useMemo(() => {
    const t = busca.trim().toUpperCase();
    return categorias
      .filter(c => mostrarInativas || c.ativo)
      .map(c => ({ ...c, subcategorias: c.subcategorias.filter(s => mostrarInativas || s.ativo) }))
      .filter(c => !t || c.rotulo.includes(t) || c.subcategorias.some(s => s.rotulo.includes(t)));
  }, [categorias, busca, mostrarInativas]);
  const buscando = busca.trim().length > 0;

  const alternar = (id: number) => setAbertas(a => { const n = new Set(a); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const sugerirNumero = async (paiId: number | null, empresaId: string) => {
    const r = await proximoNumeroCategoriaAction(paiId, empresaId ? Number(empresaId) : null, accessToken);
    if (r.ok) setForm(f => (f && f.id === null && f.paiId === paiId ? { ...f, numero: String(r.info) } : f));
  };

  const novaCategoria = () => {
    const empresaId = empresas.length === 1 ? String(empresas[0].id) : '';
    setForm({ id: null, paiId: null, paiRotulo: null, numero: '', nome: '', empresaId, qtdProdutos: 0 });
    sugerirNumero(null, empresaId);
  };
  const novaSub = (c: Categoria) => {
    setForm({ id: null, paiId: c.id, paiRotulo: c.rotulo, numero: '', nome: '', empresaId: '', qtdProdutos: 0 });
    setAbertas(a => new Set(a).add(c.id));
    sugerirNumero(c.id, '');
  };
  const editar = (x: Item, pai: Categoria | null) =>
    setForm({ id: x.id, paiId: x.pai_id, paiRotulo: pai?.rotulo || null, numero: String(x.numero), nome: x.nome, empresaId: x.empresa_id ? String(x.empresa_id) : '', qtdProdutos: x.qtdProdutos });

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    const ehCat = form.paiId === null;
    const r = form.id === null
      ? await criarCategoriaAction({ paiId: form.paiId, numero: Number(form.numero), nome: form.nome, empresaId: ehCat && form.empresaId ? Number(form.empresaId) : null }, accessToken)
      : await editarCategoriaAction(form.id, { nome: form.nome, ...(ehCat ? { empresaId: form.empresaId ? Number(form.empresaId) : null } : {}) }, accessToken);
    setSalvando(false);
    if (!r.ok) { toast(r.erro || 'Falha ao salvar.', 'error'); return; }
    if (form.id === null) toast(`${ehCat ? 'Categoria' : 'Subcategoria'} ${r.info.rotulo} cadastrada.`, 'success');
    else toast(r.info.produtosAtualizados ? `Salvo. Nome novo aplicado em ${r.info.produtosAtualizados} produto(s).` : 'Salvo.', 'success');
    setForm(null); carregar(); onMudou();
  };

  const ativar = async (x: Item, ativo: boolean) => {
    if (!ativo && !(await confirmar({
      title: `Inativar ${x.rotulo}`, confirmLabel: 'Inativar',
      message: `Some da lista do cadastro de produto${x.pai_id === null ? ' (com as subcategorias)' : ''}. Os ${x.qtdProdutos} produto(s) dela não mudam.`,
    }))) return;
    const r = await ativarCategoriaAction(x.id, ativo, accessToken);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast(ativo ? 'Reativada.' : 'Inativada.', 'success'); carregar(); onMudou();
  };

  const excluir = async (x: Item) => {
    if (!(await confirmar({ title: `Excluir ${x.rotulo}`, confirmLabel: 'Excluir', message: 'Não tem nenhum produto. A exclusão não tem volta.' }))) return;
    const r = await excluirCategoriaAction(x.id, accessToken);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast('Excluída.', 'success'); carregar(); onMudou();
  };

  const acoes = (x: Item, pai: Categoria | null, podeExcluir: boolean) => (
    <div className="flex flex-wrap justify-end gap-1" onClick={e => e.stopPropagation()}>
      {!pai && x.ativo && <button onClick={() => novaSub(x as Categoria)} className={botaoCls('secundario', 'sm')}>+ Subcategoria</button>}
      <button onClick={() => editar(x, pai)} className={botaoCls('secundario', 'sm')}><Icone emoji="✏" /> Editar</button>
      <button onClick={() => ativar(x, !x.ativo)} className={botaoCls('secundario', 'sm')}>{x.ativo ? 'Inativar' : 'Reativar'}</button>
      {podeExcluir && <button onClick={() => excluir(x)} title="Sem produtos: pode excluir" className={botaoCls('secundario', 'sm')}><Icone emoji="🗑" /></button>}
    </div>
  );

  const selos = (x: Item) => (
    <>
      <Selo tom={x.origem === 'SISTEMA' ? 'info' : 'neutro'} title={x.origem === 'SISTEMA' ? 'Cadastrada no sistema' : 'Veio da carga inicial do P2S'}>{x.origem === 'SISTEMA' ? 'SISTEMA' : 'P2S'}</Selo>
      {!x.ativo && <Selo tom="alerta">inativa</Selo>}
    </>
  );

  const totalSubs = categorias.reduce((s, c) => s + c.subcategorias.length, 0);
  const ehCatForm = form?.paiId === null;

  return (
    <div className="space-y-4">
      <Aviso tom="neutro">
        O <strong>número</strong> forma o código do produto (<span className="font-mono">categoria.subcategoria.sequência</span>, ex.: 13.02.0004) e <strong>não muda</strong> depois de criado.
        O nome pode mudar: o nome novo é gravado em todos os produtos da categoria. Faixa das categorias: <strong>01–49 Rentech</strong>, <strong>50–90 Alfa Light</strong>.
      </Aviso>

      <div className="flex flex-wrap items-center gap-2">
        <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar categoria ou subcategoria..." className={`${cls.filtro} w-72`} />
        <label className="flex items-center gap-2 text-[13px] text-muted"><input type="checkbox" checked={mostrarInativas} onChange={e => setMostrarInativas(e.target.checked)} /> mostrar inativas</label>
        <span className="text-[12px] text-muted">{categorias.length} categorias · {totalSubs} subcategorias</span>
        <button onClick={novaCategoria} className={`${botaoCls('primario', 'sm')} ml-auto`}>+ Nova categoria</button>
      </div>

      {erro && <Aviso tom="perigo">{erro}</Aviso>}

      <div className="border border-line rounded-lg overflow-hidden">
        <table className={tab.tabela}>
          <thead>
            <tr className={tab.cabecalho}>
              <th className={tab.th}>Nº</th>
              <th className={tab.th}>Categoria</th>
              <th className={tab.th}>Empresa</th>
              <th className={`${tab.th} text-right`}>Subcat.</th>
              <th className={`${tab.th} text-right`}>Produtos</th>
              <th className={tab.th}></th>
            </tr>
          </thead>
          <tbody>
            {carregando ? (
              <tr><td colSpan={6} className="p-6 text-center text-xs text-muted">Carregando…</td></tr>
            ) : !visiveis.length ? (
              <tr><td colSpan={6}><Vazio icone="📂">Nenhuma categoria encontrada.</Vazio></td></tr>
            ) : visiveis.map(c => {
              const aberta = buscando || abertas.has(c.id);
              const emp = nomeEmpresa(c.empresa_id);
              return [
                <tr key={c.id} className={`${tab.linha} cursor-pointer ${!c.ativo ? 'opacity-60' : ''}`} onClick={() => alternar(c.id)}>
                  <td className={`${tab.td} font-mono font-semibold`}><Icone emoji={aberta ? '▾' : '▸'} /> {doisDig(c.numero)}</td>
                  <td className={tab.td}><span className="font-semibold text-title">{c.nome}</span> <span className="ml-1 inline-flex gap-1">{selos(c)}</span></td>
                  <td className={tab.td}>{emp ? <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${corSeloEmpresa(c.empresa_id)}`}>{emp}</span> : <span className="text-[12px] text-subtle">—</span>}</td>
                  <td className={`${tab.td} ${tab.num}`}>{c.subcategorias.length}</td>
                  <td className={`${tab.td} ${tab.num}`}>{c.qtdProdutos}</td>
                  <td className={tab.td}>{acoes(c, null, !c.qtdProdutos && !c.subcategorias.length)}</td>
                </tr>,
                ...(aberta ? [
                  ...c.subcategorias.map(s => (
                    <tr key={`s${s.id}`} className={`${tab.linha} bg-surface-alt/40 ${!s.ativo ? 'opacity-60' : ''}`}>
                      <td className={`${tab.td} pl-8 font-mono text-muted`}>{doisDig(c.numero)}.{doisDig(s.numero)}</td>
                      <td className={tab.td} colSpan={3}><span className="font-medium">{s.nome}</span> <span className="ml-1 inline-flex gap-1">{selos(s)}</span></td>
                      <td className={`${tab.td} ${tab.num}`}>{s.qtdProdutos}</td>
                      <td className={tab.td}>{acoes(s, c, !s.qtdProdutos)}</td>
                    </tr>
                  )),
                  ...(!c.subcategorias.length ? [<tr key={`v${c.id}`}><td colSpan={6} className="px-3 py-2 pl-8 text-[12px] text-muted">Sem subcategoria. Use + Subcategoria: o produto precisa de uma.</td></tr>] : []),
                ] : []),
              ];
            })}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal open onClose={() => setForm(null)} maxWidthClassName="max-w-lg"
          title={form.id === null ? (ehCatForm ? 'Nova categoria' : `Nova subcategoria em ${form.paiRotulo}`) : `Editar ${ehCatForm ? 'categoria' : 'subcategoria'}`}
          footer={<div className="flex justify-end gap-2">
            <button onClick={() => setForm(null)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
            <button onClick={salvar} disabled={salvando || !form.nome.trim() || !form.numero} className={botaoCls('primario', 'sm')}>{salvando ? 'Salvando…' : 'Salvar'}</button>
          </div>}>
          <div className="space-y-4">
            {ehCatForm && (
              <div>
                <label className={cls.rotulo}>Empresa</label>
                <select value={form.empresaId} onChange={e => { const v = e.target.value; setForm(f => f && { ...f, empresaId: v }); if (form.id === null) sugerirNumero(null, v); }} className={cls.input}>
                  <option value="">Sem empresa (ex.: 99 - DIVERSOS)</option>
                  {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              </div>
            )}
            <div className="grid grid-cols-4 gap-3">
              <div>
                <label className={cls.rotulo}>Número</label>
                <input value={form.numero} disabled={form.id !== null} inputMode="numeric" onChange={e => { const v = e.target.value.replace(/\D/g, ''); setForm(f => f && { ...f, numero: v }); }} className={`${cls.input} font-mono`} />
              </div>
              <div className="col-span-3">
                <label className={cls.rotulo}>Nome</label>
                <input value={form.nome} autoFocus onChange={e => { const v = e.target.value; setForm(f => f && { ...f, nome: v }); }} placeholder={ehCatForm ? 'Ex.: DRONE' : 'Ex.: DRONE DE FILMAGEM'} className={cls.input} />
              </div>
            </div>
            {form.id === null ? (
              <p className="text-[12px] text-muted">Número sugerido: o próximo livre {ehCatForm ? 'da empresa' : 'da categoria'}. Depois de salvo, o número não muda. Fica como <span className="font-mono">{doisDig(Number(form.numero) || 0)} - {form.nome.trim().toUpperCase() || 'NOME'}</span>.</p>
            ) : form.qtdProdutos > 0 && (
              <p className="text-[12px] text-amber-800">Mudar o nome grava o nome novo nos {form.qtdProdutos} produto(s) {ehCatForm ? 'desta categoria' : 'desta subcategoria'}.</p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
