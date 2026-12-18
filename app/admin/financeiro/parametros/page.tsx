"use client";

// Parâmetros do Financeiro (2026-12-16): onde ficam os parâmetros ligados ao
// financeiro. Primeira aba: Condições de Pagamento — a ficha de locação escolhe
// uma delas (obrigatória para aprovar) e o faturamento sugere as parcelas por ela.
// Aba Sublocação (2026-12-16): margem de segurança entre o recebimento previsto
// da OS e o vencimento do fornecedor.
import { useState, useEffect, useCallback } from 'react';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { AcessoNegado, Abas, CabecalhoPagina, CarregandoPagina, botaoCls, cls } from '../../../components/ui/erp';
import { condicoesPagamentoAction, salvarCondicaoPagamentoAction, excluirCondicaoPagamentoAction, parametrosSublocacaoAction, salvarMargemSublocacaoAction } from './actions';
import {
  BASES_PARCELA, calcularParcelasCondicao, resumoCondicao, validarParcelas,
  type BaseParcela, type ParcelaCondicao,
} from '../../../lib/financeiro/condicoesPagamento';
import { hojeISO, somarDias } from '../../../lib/locacao/datas';

type Aba = 'condicoes' | 'sublocacao';
interface Form { id: number | null; nome: string; empresa_id: number | null; parcelas: { pct: string; dias: string; base: BaseParcela }[]; observacoes: string; ativo: boolean; ordem: string }

const num = (s: string) => Number(String(s || '').replace(',', '.'));
const dataBR = (iso: string) => iso.split('-').reverse().join('/');

export default function ParametrosFinanceiroPage() {
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const toast = useToast();
  const confirmar = useConfirm();
  const [aba, setAba] = useState<Aba>('condicoes');
  const [info, setInfo] = useState<any>(null);
  const [erroDados, setErroDados] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [mostrarInativas, setMostrarInativas] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [sub, setSub] = useState<{ margem: number; atualizado_por: string | null; atualizado_em: string | null } | null>(null);
  const [margem, setMargem] = useState('');
  const [erroSub, setErroSub] = useState('');

  const carregar = useCallback(async () => {
    if (!accessToken) return;
    const r = await condicoesPagamentoAction(accessToken);
    if (r.ok) { setInfo(r.info); setErroDados(''); } else setErroDados(r.erro || 'Erro ao carregar.');
  }, [accessToken]);
  useEffect(() => { if (!authLoading && !acessoNegado && !erro) carregar(); }, [authLoading, acessoNegado, erro, carregar]);
  const carregarSub = useCallback(async () => {
    if (!accessToken) return;
    const r = await parametrosSublocacaoAction(accessToken);
    if (r.ok) { setSub(r.info); setMargem(String(r.info.margem)); setErroSub(''); } else setErroSub(r.erro || 'Erro ao carregar.');
  }, [accessToken]);
  useEffect(() => { if (!authLoading && !acessoNegado && !erro) carregarSub(); }, [authLoading, acessoNegado, erro, carregarSub]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado voltarPara="/admin/financeiro" />;

  const empresas: { id: number; nome: string }[] = info?.empresas || [];
  const condicoes: any[] = (info?.condicoes || []).filter((c: any) => mostrarInativas || c.ativo);
  const nomeEmpresa = (id: number) => empresas.find(e => e.id === id)?.nome || `Empresa ${id}`;

  const abrir = (c?: any) => setForm(c ? {
    id: c.id, nome: c.nome, empresa_id: c.empresa_id, observacoes: c.observacoes || '', ativo: c.ativo, ordem: String(c.ordem ?? 0),
    parcelas: c.parcelas.map((p: ParcelaCondicao) => ({ pct: String(p.pct).replace('.', ','), dias: String(p.dias), base: p.base })),
  } : { id: null, nome: '', empresa_id: info?.todasEmpresas ? null : empresas[0]?.id ?? null, observacoes: '', ativo: true, ordem: '0', parcelas: [{ pct: '100', dias: '0', base: 'FATURA' }] });

  const parcelasForm = (f: Form): ParcelaCondicao[] => f.parcelas.map(p => ({ pct: num(p.pct), dias: Math.trunc(num(p.dias)), base: p.base }));
  const dividirIgual = (n: number) => setForm(f => {
    if (!f) return f;
    const base = Math.floor((100 / n) * 100) / 100;
    return { ...f, parcelas: Array.from({ length: n }, (_, i) => ({
      pct: String(i === n - 1 ? Math.round((100 - base * (n - 1)) * 100) / 100 : base).replace('.', ','),
      dias: f.parcelas[i]?.dias ?? String(30 * (i + 1)), base: f.parcelas[i]?.base ?? 'FATURA',
    })) };
  });

  const salvarMargem = async () => {
    if (!accessToken) return;
    setOcupado(true);
    const r = await salvarMargemSublocacaoAction(Number(margem), accessToken);
    setOcupado(false);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar.', 'error');
    toast('Margem salva.', 'success');
    carregarSub();
  };

  const salvar = async () => {
    if (!form || !accessToken) return;
    const ps = parcelasForm(form);
    const e = validarParcelas(ps);
    if (e) return toast(e, 'error');
    setOcupado(true);
    const r = await salvarCondicaoPagamentoAction(form.id, { nome: form.nome, empresa_id: form.empresa_id, parcelas: ps, observacoes: form.observacoes, ativo: form.ativo, ordem: Number(form.ordem) || 0 }, accessToken);
    setOcupado(false);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar.', 'error');
    toast('Condição salva.', 'success');
    setForm(null);
    carregar();
  };

  const excluir = async (c: any) => {
    if (!accessToken) return;
    if (!(await confirmar({ title: 'Excluir condição', danger: true, confirmLabel: 'Excluir', message: `Excluir "${c.nome}"? Só é possível se nenhuma ficha usa a condição; usada, desative.` }))) return;
    const r = await excluirCondicaoPagamentoAction(c.id, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro ao excluir.', 'error');
    toast('Condição excluída.', 'success');
    carregar();
  };

  // prévia: R$ 10.000 numa locação de exemplo (fatura hoje, evento em 10 dias por 3 dias, retorno no dia seguinte)
  const hoje = hojeISO();
  const exemplo = { fatura: hoje, inicio: somarDias(hoje, 10), fim: somarDias(hoje, 12), retorno: somarDias(hoje, 13) };
  const previa = form && !validarParcelas(parcelasForm(form)) ? calcularParcelasCondicao(10000, parcelasForm(form), exemplo) : [];
  const somaPct = form ? Math.round(form.parcelas.reduce((a, p) => a + (num(p.pct) || 0), 0) * 100) / 100 : 0;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl">
          <CabecalhoPagina titulo="Parâmetros do Financeiro" descricao="Os parâmetros ligados ao financeiro, num lugar só. Condições de pagamento: a ficha de locação escolhe uma delas para aprovar, e o faturamento sugere as parcelas por ela.">
            <Abas<Aba> abas={[{ id: 'condicoes', rotulo: '📅 Condições de Pagamento', contador: (info?.condicoes || []).filter((c: any) => c.ativo).length }, { id: 'sublocacao', rotulo: '🤝 Sublocação' }]} ativa={aba} onChange={setAba} />
          </CabecalhoPagina>
        </div>
      </div>

      <div className="flex-1 p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-4">
          {erroDados && <div className="rounded-lg border border-danger bg-danger-soft px-4 py-3 text-sm text-danger">{erroDados}</div>}
          {aba === 'sublocacao' && (
            <div className="max-w-2xl space-y-4 rounded-xl border border-line bg-surface p-5 shadow-sm">
              {erroSub && <div className="rounded-lg border border-danger bg-danger-soft px-4 py-3 text-sm text-danger">{erroSub}</div>}
              <div>
                <p className="text-sm font-semibold text-title">Margem de segurança da sublocação</p>
                <p className="mt-1 text-xs text-muted">O vencimento combinado com o fornecedor deve ficar depois do recebimento previsto da OS (1ª parcela do cliente) mais esta margem, para cobrir atraso do cliente. Se ficar antes, o sistema só avisa: alerta na sublocação e na OP.</p>
              </div>
              <div className="flex items-end gap-3">
                <div><label className={cls.rotulo}>Margem (dias)</label><input value={margem} inputMode="numeric" onChange={e => setMargem(e.target.value.replace(/\D/g, '').slice(0, 3))} className={`${cls.input} w-28`} /></div>
                <button disabled={ocupado || !sub || margem === String(sub.margem) || margem === ''} onClick={salvarMargem} className={botaoCls('primario')}>{ocupado ? 'Salvando…' : 'Salvar'}</button>
              </div>
              {sub?.atualizado_por && <p className="text-xs text-muted">Última alteração por {sub.atualizado_por}{sub.atualizado_em ? ` em ${new Date(sub.atualizado_em).toLocaleString('pt-BR')}` : ''}.</p>}
              <p className="text-xs text-muted">Recebimento previsto da OS: o 1º título dela; sem título, a 1ª parcela pela condição de pagamento da OS (contando a fatura na devolução); sem condição, o fim do evento.</p>
            </div>
          )}
          {aba === 'condicoes' && info && (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <button onClick={() => abrir()} className={botaoCls('primario')}>+ Nova condição</button>
                <label className="flex items-center gap-2 text-sm text-muted">
                  <input type="checkbox" checked={mostrarInativas} onChange={e => setMostrarInativas(e.target.checked)} /> Mostrar inativas
                </label>
              </div>
              <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-sm">
                <table className="w-full text-sm">
                  <thead className="bg-surface-alt text-left text-[12px] font-medium text-muted">
                    <tr><th className="px-4 py-2.5">Condição</th><th className="px-4 py-2.5">Parcelas</th><th className="px-4 py-2.5">Empresa</th><th className="px-4 py-2.5 text-right">Fichas</th><th className="px-4 py-2.5">Situação</th><th className="px-4 py-2.5" /></tr>
                  </thead>
                  <tbody>
                    {condicoes.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-muted">Nenhuma condição cadastrada.</td></tr>}
                    {condicoes.map(c => (
                      <tr key={c.id} className="border-t border-line">
                        <td className="px-4 py-2.5 font-medium text-title">{c.nome}{c.observacoes && <p className="text-xs font-normal text-muted">{c.observacoes}</p>}</td>
                        <td className="px-4 py-2.5 text-ink">{c.resumo}</td>
                        <td className="px-4 py-2.5">{c.empresa_id == null ? <span className="text-muted">Todas</span> : <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${corSeloEmpresa(c.empresa_id)}`}>{nomeEmpresa(c.empresa_id)}</span>}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{c.fichas}</td>
                        <td className="px-4 py-2.5">{c.ativo ? <span className="rounded bg-success-soft px-1.5 py-0.5 text-xs font-semibold text-success">Ativa</span> : <span className="rounded bg-surface-muted px-1.5 py-0.5 text-xs font-semibold text-muted">Inativa</span>}</td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button onClick={() => abrir(c)} className={botaoCls('link')}>Editar</button>
                          {c.fichas === 0 && <button onClick={() => excluir(c)} className={`${botaoCls('link')} ml-3 !text-danger`}>Excluir</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted">Condição desativada some da escolha nas fichas novas; as fichas que já a usam continuam com ela. Condição usada em ficha não pode ser excluída.</p>
            </>
          )}
        </div>
      </div>

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Editar condição de pagamento' : 'Nova condição de pagamento'} maxWidthClassName="max-w-3xl"
        footer={<div className="flex justify-end gap-2"><button onClick={() => setForm(null)} className={botaoCls('secundario')}>Cancelar</button><button disabled={ocupado} onClick={salvar} className={botaoCls('primario')}>{ocupado ? 'Salvando…' : 'Salvar'}</button></div>}>
        {form && (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-[1fr_12rem_6rem]">
              <div><label className={cls.rotulo}>Nome *</label><input value={form.nome} onChange={e => setForm({ ...form, nome: e.target.value })} maxLength={120} className={cls.input} placeholder="Ex.: 50% na aprovação + 50% no fim do evento" /></div>
              <div>
                <label className={cls.rotulo}>Empresa</label>
                <select value={form.empresa_id ?? ''} onChange={e => setForm({ ...form, empresa_id: e.target.value ? Number(e.target.value) : null })} className={cls.input}>
                  {info?.todasEmpresas && <option value="">Todas as empresas</option>}
                  {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              </div>
              <div><label className={cls.rotulo}>Ordem</label><input value={form.ordem} inputMode="numeric" onChange={e => setForm({ ...form, ordem: e.target.value.replace(/[^\d-]/g, '') })} className={cls.input} /></div>
            </div>

            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-title">Parcelas</p>
                <div className="flex items-center gap-2 text-xs text-muted">
                  Dividir em partes iguais:
                  {[1, 2, 3, 4, 6].map(n => <button key={n} onClick={() => dividirIgual(n)} className={botaoCls('secundario', 'sm')}>{n}×</button>)}
                </div>
              </div>
              <div className="space-y-2">
                {form.parcelas.map((p, i) => (
                  <div key={i} className="grid grid-cols-[2.5rem_6rem_6rem_1fr_2rem] items-end gap-2">
                    <span className="pb-2 text-sm font-semibold text-muted">{i + 1}ª</span>
                    <div><label className={cls.rotulo}>% do valor</label><input value={p.pct} inputMode="decimal" onChange={e => setForm({ ...form, parcelas: form.parcelas.map((x, j) => j === i ? { ...x, pct: e.target.value.replace(/[^\d,.]/g, '') } : x) })} className={cls.input} /></div>
                    <div><label className={cls.rotulo}>Prazo (dias)</label><input value={p.dias} inputMode="numeric" onChange={e => setForm({ ...form, parcelas: form.parcelas.map((x, j) => j === i ? { ...x, dias: e.target.value.replace(/\D/g, '') } : x) })} className={cls.input} /></div>
                    <div>
                      <label className={cls.rotulo}>Contados a partir de</label>
                      <select value={p.base} onChange={e => setForm({ ...form, parcelas: form.parcelas.map((x, j) => j === i ? { ...x, base: e.target.value as BaseParcela } : x) })} className={cls.input}>
                        {BASES_PARCELA.map(b => <option key={b.v} value={b.v}>{b.rotulo}</option>)}
                      </select>
                    </div>
                    <button title="Remover parcela" disabled={form.parcelas.length === 1} onClick={() => setForm({ ...form, parcelas: form.parcelas.filter((_, j) => j !== i) })} className="pb-2 text-lg text-muted hover:text-danger disabled:opacity-30">×</button>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <button disabled={form.parcelas.length >= 24} onClick={() => setForm({ ...form, parcelas: [...form.parcelas, { pct: '', dias: '30', base: 'FATURA' }] })} className={botaoCls('secundario', 'sm')}>+ Parcela</button>
                <span className={`text-sm font-semibold ${Math.abs(somaPct - 100) > 0.011 ? 'text-danger' : 'text-success'}`}>Soma: {String(somaPct).replace('.', ',')}%</span>
              </div>
            </div>

            <div className="rounded-lg bg-surface-alt px-3 py-2 text-sm">
              <p className="font-medium text-title">{resumoCondicao(parcelasForm(form).filter(p => p.pct > 0))}</p>
              {previa.length > 0 && (
                <p className="mt-1 text-xs text-muted">
                  Exemplo — R$ 10.000,00 faturados hoje, evento de {dataBR(exemplo.inicio)} a {dataBR(exemplo.fim)}, retorno em {dataBR(exemplo.retorno)}:{' '}
                  {previa.map(x => `${dataBR(x.vencimento)} R$ ${x.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(' · ')}
                </p>
              )}
            </div>

            <div><label className={cls.rotulo}>Observações</label><textarea value={form.observacoes} onChange={e => setForm({ ...form, observacoes: e.target.value })} rows={2} maxLength={1000} className={cls.textarea} /></div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.ativo} onChange={e => setForm({ ...form, ativo: e.target.checked })} /> Ativa (aparece para escolher nas fichas)</label>
          </div>
        )}
      </Modal>
    </div>
  );
}
