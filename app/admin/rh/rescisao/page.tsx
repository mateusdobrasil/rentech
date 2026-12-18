"use client";

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import {
  painelRescisoesAction, listarFuncionariosElegiveisRescisaoAction, criarRescisaoAction,
  type BaseSalarialRescisao
} from '../actions/actions-rescisao';
import { listarElegiveisRescisaoContabilidadeAction } from '../actions/actions-financeiro';
import SepararHolerites from '../holerite/SepararHolerites';
import type { MotivoRescisao, TipoAvisoPrevio } from '../../../lib/calculoRescisao';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { supabase } from '../../../lib/supabase';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { formatarDataBR } from '../../../lib/formatadores';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const fmtData = (d: string | null) => formatarDataBR(d);
const fmtMoeda = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

const MOTIVOS: { value: MotivoRescisao; label: string }[] = [
  { value: 'SEM_JUSTA_CAUSA', label: 'Sem justa causa (dispensa)' },
  { value: 'PEDIDO_DEMISSAO', label: 'Pedido de demissão' },
  { value: 'JUSTA_CAUSA', label: 'Justa causa' },
  { value: 'ACORDO_MUTUO', label: 'Acordo mútuo (CLT 484-A)' },
  { value: 'TERMINO_CONTRATO_EXPERIENCIA', label: 'Término de contrato de experiência' },
  { value: 'APOSENTADORIA', label: 'Aposentadoria' }
];
const motivoLabel = (m: string) => MOTIVOS.find(x => x.value === m)?.label || m;

const AVISO_LABEL: Record<TipoAvisoPrevio, string> = {
  INDENIZADO: 'Indenizado', TRABALHADO: 'Trabalhado', ISENTO: 'Não se aplica'
};
const opcoesAvisoPrevio = (motivo: MotivoRescisao): TipoAvisoPrevio[] => {
  if (motivo === 'JUSTA_CAUSA' || motivo === 'TERMINO_CONTRATO_EXPERIENCIA') return ['ISENTO'];
  if (motivo === 'SEM_JUSTA_CAUSA' || motivo === 'ACORDO_MUTUO') return ['INDENIZADO', 'TRABALHADO'];
  return ['TRABALHADO', 'ISENTO'];
};

const STATUS_INFO: Record<string, { label: string; cor: string }> = {
  RASCUNHO: { label: 'Rascunho', cor: 'bg-surface-alt text-muted ring-line' },
  EM_CALCULO: { label: 'Em cálculo', cor: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  AGUARDANDO_DOCUMENTO: { label: 'Aguard. documento', cor: 'bg-amber-50 text-amber-700 ring-amber-200' },
  AGUARDANDO_HOMOLOGACAO: { label: 'Aguard. homologação', cor: 'bg-amber-50 text-amber-700 ring-amber-200' },
  HOMOLOGADA: { label: 'Homologada', cor: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  CANCELADA: { label: 'Cancelada', cor: 'bg-surface-alt text-subtle ring-line' }
};

interface Rescisao {
  id: number; funcionario_nome: string; motivo: string; data_desligamento: string;
  tipo_folha: 'PROPRIO' | 'CONTABILIDADE'; status: string; valor_total_liquido: number | null;
  pago_em: string | null;
  // A action já restringe as linhas por empresa no servidor; este campo é
  // só para o selo visual.
  empresa_id?: number | null;
}
interface FuncionarioElegivel {
  nome: string; cargo: string | null; dataDesligamento: string | null; tipoFolha: 'PROPRIO' | 'CONTABILIDADE';
  salarioFolha: number; salarioContrato: number;
}

const BASES_SALARIAIS: { value: BaseSalarialRescisao; label: string }[] = [
  { value: 'FOLHA', label: 'Salário Folha' },
  { value: 'CONTRATO', label: 'Salário Contrato Total' },
  { value: 'DIFERENCA', label: 'Diferença (Contrato − Folha)' }
];
const valorBaseSalarial = (base: BaseSalarialRescisao, folha: number, contrato: number): number => {
  if (base === 'CONTRATO') return contrato;
  if (base === 'DIFERENCA') return Math.max(0, contrato - folha);
  return folha > 0 ? folha : contrato;
};

export default function RescisaoPage() {
  const router = useRouter();
  const toast = useToast();
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });

  // A listagem (painelRescisoesAction) já vem restrita do servidor;
  // empresasPermitidas aqui é só pra restringir o CATÁLOGO do seletor visual
  // (não oferecer no dropdown uma empresa que o usuário não enxerga) e pro
  // selo nas linhas — nome de empresa não é dado sensível.
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [filtroEmpresa, setFiltroEmpresa] = useState('TODAS');

  useEffect(() => {
    async function carregarEmpresas() {
      const { data } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(data || []);

      if (ehAdministradorGlobal(permissaoBruta)) { setEmpresasPermitidas(null); return; }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [permissaoBruta]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  const nomeEmpresa = (id: number | null | undefined) =>
    id == null ? '—' : (empresasCatalogo.find(e => e.id === id)?.nome || 'Empresa removida');

  const [loading, setLoading] = useState(true);
  const [linhas, setLinhas] = useState<Rescisao[]>([]);
  const [totais, setTotais] = useState({ emAndamento: 0, homologadasNoMes: 0, proprio: 0, contabilidade: 0 });
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'TODOS' | 'EM_ANDAMENTO' | 'HOMOLOGADAS' | 'CANCELADAS'>('TODOS');
  // "📄 Separar Recibos da Contabilidade" (desde 2026-12-03; antes era o tipo
  // "Rescisão" do Separar Holerites de /admin/rh/holerite e do Financeiro RH):
  // quem pode receber a página = rescisões homologadas ainda não pagas.
  // null = fechado.
  const [elegiveisSeparar, setElegiveisSeparar] = useState<{ nome_completo: string; tipo_contrato: string }[] | null>(null);
  const abrirSepararRecibos = async () => {
    if (elegiveisSeparar) { setElegiveisSeparar(null); return; }
    const res = await listarElegiveisRescisaoContabilidadeAction(accessToken);
    if (!res.ok) { toast('Erro ao listar as rescisões: ' + res.erro, 'error'); return; }
    setElegiveisSeparar(res.info.elegiveis || []);
  };
  const mesAtual = new Date().toISOString().slice(0, 7);

  const carregar = async () => {
    setLoading(true);
    try {
      const res = await painelRescisoesAction(accessToken);
      if (res.ok) { setLinhas(res.info.linhas); setTotais(res.info.totais); }
      else toast('Erro ao carregar rescisões: ' + res.erro, 'error');
    } catch (e: any) { toast('Erro ao carregar rescisões: ' + e.message, 'error'); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (!authLoading && !acessoNegado) carregar(); }, [authLoading, acessoNegado]);

  const statusCombina = (r: Rescisao) => {
    if (filtro === 'TODOS') return true;
    if (filtro === 'EM_ANDAMENTO') return !['HOMOLOGADA', 'CANCELADA'].includes(r.status);
    if (filtro === 'HOMOLOGADAS') return r.status === 'HOMOLOGADA';
    return r.status === 'CANCELADA';
  };

  const linhasFiltradas = useMemo(() => linhas
    .filter(r => filtroEmpresa === 'TODAS' || String(r.empresa_id) === filtroEmpresa)
    .filter(r => r.funcionario_nome.toLowerCase().includes(busca.toLowerCase()))
    .filter(statusCombina),
    [linhas, busca, filtro, filtroEmpresa]);

  // ==========================================================================
  // MODAL: NOVA RESCISÃO
  // ==========================================================================
  const [modalAberto, setModalAberto] = useState(false);
  const [funcionarios, setFuncionarios] = useState<FuncionarioElegivel[]>([]);
  const [carregandoFuncionarios, setCarregandoFuncionarios] = useState(false);
  const [nFunc, setNFunc] = useState('');
  const [nData, setNData] = useState('');
  const [nMotivo, setNMotivo] = useState<MotivoRescisao>('SEM_JUSTA_CAUSA');
  const [nAviso, setNAviso] = useState<TipoAvisoPrevio>('INDENIZADO');
  const [nBase, setNBase] = useState<BaseSalarialRescisao>('FOLHA');
  const [salvando, setSalvando] = useState(false);

  const abrirModal = async () => {
    setModalAberto(true);
    setNFunc(''); setNData(''); setNMotivo('SEM_JUSTA_CAUSA'); setNAviso('INDENIZADO'); setNBase('FOLHA');
    setCarregandoFuncionarios(true);
    try {
      const res = await listarFuncionariosElegiveisRescisaoAction(accessToken);
      if (res.ok) setFuncionarios(res.info.linhas);
      else toast('Erro ao carregar funcionários: ' + res.erro, 'error');
    } catch (e: any) { toast('Erro ao carregar funcionários: ' + e.message, 'error'); }
    finally { setCarregandoFuncionarios(false); }
  };

  const mudarMotivo = (m: MotivoRescisao) => {
    setNMotivo(m);
    setNAviso(opcoesAvisoPrevio(m)[0]);
  };

  // Se o funcionário já tem data de desligamento na ficha (lançada antes
  // dessa feature existir, ou deixada de uma rescisão anterior), pré-preenche
  // pra não ficarmos com duas datas divergentes entre ficha e rescisão.
  const mudarFuncionario = (nome: string) => {
    setNFunc(nome);
    const f = funcionarios.find(x => x.nome === nome);
    if (f?.dataDesligamento) setNData(f.dataDesligamento);
  };

  const funcionarioSelecionado = funcionarios.find(f => f.nome === nFunc) || null;

  const salvarNovaRescisao = async () => {
    if (!nFunc || !nData || !nMotivo) { toast('Selecione o funcionário, a data e o motivo.', 'error'); return; }
    setSalvando(true);
    try {
      const res = await criarRescisaoAction({
        funcionarioNome: nFunc, dataDesligamento: nData, motivo: nMotivo, tipoAvisoPrevio: nAviso,
        baseSalarialCalculo: nBase, usuarioNome: usuarioAtual
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      router.push(`/admin/rh/rescisao/${res.info.id}`);
    } catch (e: any) { toast('Erro ao criar rescisão: ' + e.message, 'error'); }
    finally { setSalvando(false); }
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar a Rescisão de Funcionário." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Rescisão de Funcionário" descricao="Registro e cálculo de rescisões CLT, termo, homologação e assinatura." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Em andamento</p>
            <p className={`text-2xl font-bold ${totais.emAndamento > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{totais.emAndamento}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Homologadas no mês</p>
            <p className="text-2xl font-bold text-title">{totais.homologadasNoMes}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Folha própria</p>
            <p className="text-2xl font-bold text-indigo-600">{totais.proprio}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Folha contabilidade</p>
            <p className="text-2xl font-bold text-muted">{totais.contabilidade}</p>
          </div>
        </div>

        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-col sm:flex-row justify-between items-center gap-3 mb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <input type="text" placeholder="Buscar funcionário..." value={busca} onChange={e => setBusca(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            <div className="flex bg-surface-muted p-1 rounded-lg flex-wrap">
              {(['TODOS', 'EM_ANDAMENTO', 'HOMOLOGADAS', 'CANCELADAS'] as const).map(f => (
                <button key={f} onClick={() => setFiltro(f)} className={`px-3 py-1.5 text-[11px] font-bold rounded-lg transition-all ${filtro === f ? 'bg-navy text-white' : 'text-muted'}`}>
                  {f === 'TODOS' ? 'Todos' : f === 'EM_ANDAMENTO' ? 'Em andamento' : f === 'HOMOLOGADAS' ? 'Homologadas' : f === 'CANCELADAS' ? 'Canceladas' : ''}
                </button>
              ))}
            </div>
            {empresasCatalogoVisivel.length > 1 && (
              <select
                value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
                className="text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              >
                <option value="TODAS">Todas as empresas</option>
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={abrirSepararRecibos} className={`text-[11px] font-bold px-4 py-2.5 rounded-lg border-2 ${elegiveisSeparar ? 'bg-navy border-navy text-white' : 'bg-surface border-navy text-title hover:bg-surface-alt'}`}>
              <Icone emoji="📄" /> Separar Recibos da Contabilidade
            </button>
            <button onClick={abrirModal} className={botaoCls('primario', 'sm')}>
              + Nova Rescisão
            </button>
          </div>
        </div>

        {elegiveisSeparar && (
          <div className="mb-4">
            <SepararHolerites
              mesReferencia={mesAtual}
              usuarioAtual={usuarioAtual}
              accessToken={accessToken}
              elegiveis={elegiveisSeparar}
              tipos={['RESCISAO_CONTABILIDADE']}
              onFechar={() => setElegiveisSeparar(null)}
              onSalvo={() => carregar()}
            />
          </div>
        )}

        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold">Carregando rescisões...</div>
          ) : linhasFiltradas.length === 0 ? (
            <div className="p-16 text-center text-subtle font-semibold">Nenhuma rescisão neste filtro.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={`${tab.th} text-left`}>Funcionário</th>
                    <th className={`${tab.th} text-left`}>Motivo</th>
                    <th className={`${tab.th} text-left`}>Desligamento</th>
                    <th className={`${tab.th} text-center`}>Tipo</th>
                    <th className={`${tab.th} text-center`}>Status</th>
                    <th className={`${tab.th} text-right`}>Valor líquido</th>
                    <th className={`${tab.th} text-center w-24`}>Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {linhasFiltradas.map((r, idx) => (
                    <tr key={r.id} className={`${idx % 2 === 1 ? 'bg-surface-alt' : 'bg-surface'} border-b border-line`}>
                      <td className="px-3 py-2.5">
                        <span className="font-bold text-title block">{r.funcionario_nome}</span>
                        {empresasCatalogoVisivel.length > 1 && (
                          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded inline-block mt-0.5 ${corSeloEmpresa(r.empresa_id)}`}>
                            <Icone emoji="🏭" /> {nomeEmpresa(r.empresa_id)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] font-semibold text-muted">{motivoLabel(r.motivo)}</td>
                      <td className="px-3 py-2.5 text-[11px] font-semibold text-muted whitespace-nowrap">{fmtData(r.data_desligamento)}</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${r.tipo_folha === 'PROPRIO' ? 'bg-indigo-50 text-indigo-700 ring-indigo-200' : 'bg-surface-alt text-muted ring-line'}`}>
                          {r.tipo_folha === 'PROPRIO' ? 'Própria' : 'Contabilidade'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS_INFO[r.status]?.cor || 'bg-surface-alt text-muted ring-line'}`}>
                          {STATUS_INFO[r.status]?.label || r.status}
                        </span>
                        {r.status === 'HOMOLOGADA' && r.pago_em && (
                          <span className="block mt-1 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-100 text-emerald-700"><Icone emoji="💰" /> Paga</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-bold text-title">{r.tipo_folha === 'PROPRIO' ? fmtMoeda(r.valor_total_liquido) : '—'}</td>
                      <td className="px-3 py-2.5 text-center">
                        <button onClick={() => router.push(`/admin/rh/rescisao/${r.id}`)} className={botaoCls('primario', 'sm')}>Abrir →</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Modal: Nova Rescisão */}
      {modalAberto && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setModalAberto(false)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-md w-full p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-title mb-4">Nova Rescisão</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Funcionário</label>
                <select value={nFunc} onChange={e => mudarFuncionario(e.target.value)} disabled={carregandoFuncionarios} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">{carregandoFuncionarios ? 'Carregando...' : '— Selecione —'}</option>
                  {funcionarios.map(f => <option key={f.nome} value={f.nome}>{f.nome}{f.cargo ? ` (${f.cargo})` : ''}</option>)}
                </select>
                {funcionarioSelecionado && (
                  <p className={`text-[11px] font-semibold mt-1 ${funcionarioSelecionado.tipoFolha === 'PROPRIO' ? 'text-indigo-600' : 'text-muted'}`}>
                    {funcionarioSelecionado.tipoFolha === 'PROPRIO' ? '✓ Folha própria — cálculo automático' : <><Icone emoji="📎" /> Só holerite da contabilidade — sem cálculo, só anexo do TRCT</>}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Data de desligamento</label>
                {funcionarioSelecionado?.dataDesligamento && (
                  <p className="text-[11px] font-semibold text-amber-600 mb-1"><Icone emoji="⚠" /> Preenchida a partir da ficha do funcionário — ajuste se necessário.</p>
                )}
                <input type="date" value={nData} onChange={e => setNData(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Motivo</label>
                <select value={nMotivo} onChange={e => mudarMotivo(e.target.value as MotivoRescisao)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  {MOTIVOS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Aviso prévio</label>
                <select value={nAviso} onChange={e => setNAviso(e.target.value as TipoAvisoPrevio)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  {opcoesAvisoPrevio(nMotivo).map(a => <option key={a} value={a}>{AVISO_LABEL[a]}</option>)}
                </select>
              </div>
              {funcionarioSelecionado?.tipoFolha === 'PROPRIO' && (
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Base salarial do cálculo</label>
                  <select value={nBase} onChange={e => setNBase(e.target.value as BaseSalarialRescisao)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                    {BASES_SALARIAIS.map(b => <option key={b.value} value={b.value}>{b.label}</option>)}
                  </select>
                  <p className="text-[11px] font-semibold text-muted mt-1">
                    Folha: {fmtMoeda(funcionarioSelecionado.salarioFolha)} • Contrato: {fmtMoeda(funcionarioSelecionado.salarioContrato)} • Base escolhida: <strong className="text-title">{fmtMoeda(valorBaseSalarial(nBase, funcionarioSelecionado.salarioFolha, funcionarioSelecionado.salarioContrato))}</strong>
                  </p>
                </div>
              )}
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setModalAberto(false)} className="flex-1 bg-surface-muted hover:bg-line text-muted font-bold text-xs py-3 rounded-lg">Cancelar</button>
              <button onClick={salvarNovaRescisao} disabled={salvando} className={`${botaoCls('perigo', 'sm')} flex-1`}>
                {salvando ? 'Salvando...' : 'Criar e abrir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
