"use client";

import { useState, useEffect, Fragment } from 'react';
import PlanoContasProprio from './PlanoContasProprio';
import { Analytics } from "@vercel/analytics/next";
import { useAcessoRota } from '../useAcessoRota';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import {
  listarNaturezasPagamentoAction, criarNaturezaPagamentoAction, excluirNaturezaPagamentoAction,
  salvarClassificacaoNaturezaAction, listarCentrosFinanceirosP2sAction, listarSubCentrosFinanceirosP2sAction, importarPlanoContasP2sAction,
  type NaturezaPagamento
} from '../actions-naturezas';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface CentroFinanceiro { oid: string; nome: string; }

const TIPOS_CLASSIFICACAO: { value: 'CUSTO' | 'RECEITA'; label: string }[] = [
  { value: 'CUSTO', label: 'Centro de Custo' },
  { value: 'RECEITA', label: 'Centro de Receita' },
];

interface EdicaoClassificacao {
  id: number;
  tipoClassificacao: 'CUSTO' | 'RECEITA';
  centroOid: string;
  centroNome: string;
  subcentroOid: string;
  subcentroNome: string;
  subcentros: CentroFinanceiro[];
  carregandoSubcentros: boolean;
}

export default function NaturezasPagamentoPage() {
  const { authLoading, acessoNegado, perfil } = useAcessoRota('/admin/op/naturezas');
  const toast = useToast();
  const confirmar = useConfirm();

  const [naturezas, setNaturezas] = useState<NaturezaPagamento[]>([]);
  const [loading, setLoading] = useState(true);
  const [centros, setCentros] = useState<CentroFinanceiro[]>([]);
  const [carregandoCentros, setCarregandoCentros] = useState(false);

  const [novaNatureza, setNovaNatureza] = useState('');
  const [busca, setBusca] = useState('');
  const [importando, setImportando] = useState(false);
  const [criando, setCriando] = useState(false);
  const [excluindoId, setExcluindoId] = useState<number | null>(null);

  const [edicao, setEdicao] = useState<EdicaoClassificacao | null>(null);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);

  const carregar = async () => {
    if (!perfil) return;
    setLoading(true);
    const res = await listarNaturezasPagamentoAction(perfil.accessToken);
    if (res.ok) setNaturezas(res.info.naturezas);
    else toast('Erro ao carregar naturezas: ' + res.erro, 'error');
    setLoading(false);
  };

  useEffect(() => { if (!authLoading && perfil) carregar(); }, [authLoading, perfil]);

  // Plano de contas do P2S → nosso banco; cada sub-centro vira natureza (2026-11-20)
  const importarDoP2s = async () => {
    if (!perfil) return;
    if (!(await confirmar({ title: 'Importar do P2S', confirmLabel: 'Importar', message: 'Importa os Centros e Sub-Centros do PrimeStart para o nosso banco e cria uma natureza para cada sub-centro (ex.: "SUBLOCAÇÃO — 6.4 TELEVISORES"), já classificada. As naturezas atuais continuam; sub-centro que já tem natureza não ganha outra. Pode rodar de novo: atualiza nomes e cria o que for novo.' }))) return;
    setImportando(true);
    const r = await importarPlanoContasP2sAction(perfil.accessToken);
    setImportando(false);
    if (!r.ok) { toast('Falha ao importar: ' + r.erro, 'error'); return; }
    toast(`${r.info.centros} centros e ${r.info.subcentros} sub-centros importados · ${r.info.naturezasCriadas} naturezas novas${r.info.naturezasAtualizadas ? `, ${r.info.naturezasAtualizadas} atualizadas` : ''}${r.info.puladas ? ` · ${r.info.puladas} sub-centro(s) já tinham natureza` : ''}.`, 'success');
    carregar();
  };

  // Catálogo de Centro Financeiro carregado uma vez só, direto do PrimeStart
  // — reaproveitado por qualquer linha que entrar em edição.
  const carregarCentros = async () => {
    if (!perfil || centros.length > 0) return;
    setCarregandoCentros(true);
    const res = await listarCentrosFinanceirosP2sAction(perfil.accessToken);
    if (res.ok) setCentros(res.info.centros);
    else toast('Erro ao carregar Centros Financeiros do PrimeStart: ' + res.erro, 'error');
    setCarregandoCentros(false);
  };

  const criar = async () => {
    if (!perfil || !novaNatureza.trim()) return;
    setCriando(true);
    const res = await criarNaturezaPagamentoAction({ natureza: novaNatureza }, perfil.accessToken);
    if (res.ok) { setNovaNatureza(''); await carregar(); }
    else toast('Erro ao criar natureza: ' + res.erro, 'error');
    setCriando(false);
  };

  const excluir = async (n: NaturezaPagamento) => {
    if (!perfil) return;
    if (!(await confirmar({ message: `Excluir a natureza "${n.natureza}"? OPs já criadas com ela não são afetadas — só deixa de aparecer como opção em novas OPs.`, danger: true, confirmLabel: 'Excluir' }))) return;
    setExcluindoId(n.id);
    const res = await excluirNaturezaPagamentoAction({ id: n.id }, perfil.accessToken);
    if (res.ok) await carregar();
    else toast('Erro ao excluir natureza: ' + res.erro, 'error');
    setExcluindoId(null);
  };

  const abrirEdicao = async (n: NaturezaPagamento) => {
    await carregarCentros();
    setEdicao({
      id: n.id,
      tipoClassificacao: n.tipo_classificacao,
      centroOid: n.centro_financeiro_oid || '',
      centroNome: n.centro_financeiro_nome || '',
      subcentroOid: n.subcentro_financeiro_oid || '',
      subcentroNome: n.subcentro_financeiro_nome || '',
      subcentros: [],
      carregandoSubcentros: false,
    });
    if (n.centro_financeiro_oid) await carregarSubcentros(n.centro_financeiro_oid);
  };

  const carregarSubcentros = async (centroOid: string) => {
    if (!perfil || !centroOid) return;
    setEdicao(prev => prev ? { ...prev, carregandoSubcentros: true } : prev);
    const res = await listarSubCentrosFinanceirosP2sAction({ centroOid }, perfil.accessToken);
    if (res.ok) setEdicao(prev => prev ? { ...prev, subcentros: res.info.subcentros, carregandoSubcentros: false } : prev);
    else {
      toast('Erro ao carregar Sub-Centros do PrimeStart: ' + res.erro, 'error');
      setEdicao(prev => prev ? { ...prev, carregandoSubcentros: false } : prev);
    }
  };

  const mudarCentro = async (oid: string) => {
    const centro = centros.find(c => c.oid === oid);
    setEdicao(prev => prev ? { ...prev, centroOid: oid, centroNome: centro?.nome || '', subcentroOid: '', subcentroNome: '', subcentros: [] } : prev);
    if (oid) await carregarSubcentros(oid);
  };

  const mudarSubcentro = (oid: string) => {
    setEdicao(prev => {
      if (!prev) return prev;
      const sub = prev.subcentros.find(s => s.oid === oid);
      return { ...prev, subcentroOid: oid, subcentroNome: sub?.nome || '' };
    });
  };

  const salvarEdicao = async () => {
    if (!perfil || !edicao) return;
    setSalvandoEdicao(true);
    const res = await salvarClassificacaoNaturezaAction({
      id: edicao.id,
      tipoClassificacao: edicao.tipoClassificacao,
      centroFinanceiroOid: edicao.centroOid || null,
      centroFinanceiroNome: edicao.centroNome || null,
      subcentroFinanceiroOid: edicao.subcentroOid || null,
      subcentroFinanceiroNome: edicao.subcentroNome || null,
    }, perfil.accessToken);
    if (res.ok) { setEdicao(null); await carregar(); toast('Classificação salva.', 'success'); }
    else toast('Erro ao salvar classificação: ' + res.erro, 'error');
    setSalvandoEdicao(false);
  };

  if (authLoading) return <CarregandoPagina />;

  if (acessoNegado || !perfil) return <AcessoNegado mensagem="Você não possui permissão para acessar Natureza & Classificação Financeira." voltarPara="/admin/op" />;

  return (
    <div className="min-h-screen bg-canvas font-sans pt-6 px-4 pb-12">
      <Analytics />
      <div className="max-w-4xl mx-auto">
        <CabecalhoPagina titulo="Natureza & Classificação Financeira" descricao="Naturezas de pagamento disponíveis na Nova OP, com a Classificação Financeira (Centro/Sub-Centro) enviada ao PrimeStart ao lançar a Conta a Pagar." />

        <div className="bg-surface rounded-lg shadow-sm border border-line p-4 mb-4 flex flex-wrap gap-2">
          <input
            type="text" value={novaNatureza} onChange={e => setNovaNatureza(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') criar(); }}
            placeholder="Nova natureza (ex.: MANUTENÇÃO)"
            className="flex-1 min-w-[12rem] text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          />
          <button onClick={criar} disabled={criando || !novaNatureza.trim()} className={`${botaoCls('sucesso', 'sm')} shrink-0`}>
            {criando ? 'Criando...' : '+ Nova Natureza'}
          </button>
          <button onClick={importarDoP2s} disabled={importando} className={`${botaoCls('secundario', 'sm')} shrink-0`}>
            {importando ? 'Importando...' : <><Icone emoji="⬇" /> Importar do P2S</>}
          </button>
        </div>

        {perfil && <PlanoContasProprio accessToken={perfil.accessToken} onMudou={carregar} />}

        <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Filtrar por natureza, centro ou sub-centro…"
          className="w-full mb-3 text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />

        <div className="bg-surface rounded-lg shadow-sm border border-line overflow-hidden">
          <table className={tab.tabela}>
            <thead>
              <tr className={tab.cabecalho}>
                <th className={`${tab.th} border-b-2 border-line`}>Natureza</th>
                <th className={`${tab.th} border-b-2 border-line`}>Classificar como</th>
                <th className={`${tab.th} border-b-2 border-line`}>Centro Financeiro</th>
                <th className={`${tab.th} border-b-2 border-line`}>Sub-Centro Financeiro</th>
                <th className={`${tab.th} border-b-2 border-line text-center`}>Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-xs">
              {loading ? (
                <tr><td colSpan={5} className="text-center py-10 text-subtle font-semibold text-sm">Carregando...</td></tr>
              ) : naturezas.length === 0 ? (
                <tr><td colSpan={5} className="text-center py-10 text-subtle font-semibold text-sm">Nenhuma natureza cadastrada.</td></tr>
              ) : (
                naturezas.filter(n => !busca.trim() || [n.natureza, n.centro_financeiro_nome, n.subcentro_financeiro_nome].some(x => (x || '').toLowerCase().includes(busca.trim().toLowerCase()))).map(n => (
                  <Fragment key={n.id}>
                    <tr className="hover:bg-surface-alt transition-colors">
                      <td className="px-3 py-2.5 font-bold text-title">{n.natureza}</td>
                      <td className="px-3 py-2.5 font-semibold text-ink">{TIPOS_CLASSIFICACAO.find(t => t.value === n.tipo_classificacao)?.label}</td>
                      <td className="px-3 py-2.5 font-semibold text-ink">{n.centro_financeiro_nome || <span className="text-amber-600 font-semibold">Não configurado</span>}</td>
                      <td className="px-3 py-2.5 font-semibold text-ink">{n.subcentro_financeiro_nome || '—'}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <button onClick={() => abrirEdicao(n)} className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg mr-2">
                          <Icone emoji="✏️" /> Classificar
                        </button>
                        <button onClick={() => excluir(n)} disabled={excluindoId === n.id} className="text-[11px] font-bold text-red-600 bg-red-50 hover:bg-red-100 px-3 py-1.5 rounded-lg disabled:opacity-50">
                          {excluindoId === n.id ? '...' : <><Icone emoji="🗑" /></>}
                        </button>
                      </td>
                    </tr>
                    {edicao?.id === n.id && (
                      <tr className="bg-surface-alt">
                        <td colSpan={5} className="p-4">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] font-medium text-ink mb-1">Classificar como</label>
                              <select
                                value={edicao.tipoClassificacao}
                                onChange={e => setEdicao(prev => prev ? { ...prev, tipoClassificacao: e.target.value as 'CUSTO' | 'RECEITA' } : prev)}
                                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                              >
                                {TIPOS_CLASSIFICACAO.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-ink mb-1">Centro Financeiro</label>
                              <select
                                value={edicao.centroOid} onChange={e => mudarCentro(e.target.value)} disabled={carregandoCentros}
                                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                              >
                                <option value="">{carregandoCentros ? 'Carregando...' : 'Selecione...'}</option>
                                {centros.map(c => <option key={c.oid} value={c.oid}>{c.nome}</option>)}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-ink mb-1">Sub-Centro Financeiro</label>
                              <select
                                value={edicao.subcentroOid} onChange={e => mudarSubcentro(e.target.value)}
                                disabled={!edicao.centroOid || edicao.carregandoSubcentros}
                                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                              >
                                <option value="">{edicao.carregandoSubcentros ? 'Carregando...' : '(Nenhum)'}</option>
                                {edicao.subcentros.map(s => <option key={s.oid} value={s.oid}>{s.nome}</option>)}
                              </select>
                            </div>
                          </div>
                          <div className="flex justify-end gap-2 mt-3">
                            <button onClick={() => setEdicao(null)} className="text-[11px] font-bold text-muted bg-surface-muted hover:bg-line px-4 py-2 rounded-lg">
                              Cancelar
                            </button>
                            <button onClick={salvarEdicao} disabled={salvandoEdicao || !edicao.centroOid} className={botaoCls('primario', 'sm')}>
                              {salvandoEdicao ? 'Salvando...' : 'Salvar Classificação'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
