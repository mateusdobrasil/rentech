"use client";

import { useState, useEffect, useCallback } from 'react';
import { Analytics } from "@vercel/analytics/next";
import {
  painelManutencaoAction, abrirOSAction, atualizarOSAction,
  buscarItemEstoqueAction, buscarFornecedoresAction, urlsFotosAction,
} from './actions';
import FormAvaria, { enviarFotos, lerValorBR, type ItemAvaria } from './FormAvaria';
import ModalOcorrencia, { SITUACAO, RESP, rotuloSituacao } from './ModalOcorrencia';
import type { PapeisOcorrencia } from './actions-ocorrencias';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import CampoBusca, { type OpcaoBusca } from '../../../components/ui/CampoBusca';
import { useToast } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { hojeISO } from '../../../lib/locacao/datas';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, cls, Selo, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Avarias e Manutenção (2026-11-17). Regras em app/lib/locacao/manutencao.ts.
// Ocorrências (avaria/extravio) com responsabilidade, cobrança, apuração e
// histórico desde 2026-12-16 — app/lib/locacao/ocorrencias.ts.

type StatusOS = 'ABERTA' | 'EM_EXECUCAO' | 'AGUARDANDO_PECA' | 'CONCLUIDA' | 'SEM_CONSERTO' | 'CANCELADA';
const STATUS_OS: Record<StatusOS, { r: string; cls: string }> = {
  ABERTA: { r: 'Aberta', cls: 'bg-blue-50 text-blue-700 ring-blue-200' },
  EM_EXECUCAO: { r: 'Em execução', cls: 'bg-cyan-50 text-cyan-700 ring-cyan-200' },
  AGUARDANDO_PECA: { r: 'Aguardando peça', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  CONCLUIDA: { r: 'Concluída', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  SEM_CONSERTO: { r: 'Sem conserto', cls: 'bg-red-50 text-red-600 ring-red-200' },
  CANCELADA: { r: 'Cancelada', cls: 'bg-surface-alt text-muted ring-line' },
};
const ABERTOS: StatusOS[] = ['ABERTA', 'EM_EXECUCAO', 'AGUARDANDO_PECA'];
type FiltroOc = 'abertas' | 'triagem' | 'cobranca' | 'apuracao' | 'formalizar' | 'aprovacao' | 'suspensas' | 'encerradas' | 'todas';
const FILTROS_OC: { v: FiltroOc; r: string; f: (a: any) => boolean }[] = [
  { v: 'abertas', r: 'Em aberto (todas as pendências)', f: a => !['RESOLVIDA', 'CANCELADA'].includes(a.situacao) },
  { v: 'triagem', r: 'Sem responsável definido (triagem)', f: a => a.responsabilidade === 'A_DEFINIR' && a.situacao === 'ABERTA' },
  { v: 'cobranca', r: 'Cliente — cobrança a definir', f: a => a.responsabilidade === 'CLIENTE' && a.situacao === 'ABERTA' },
  { v: 'formalizar', r: 'Financeiro — a formalizar', f: a => a.responsabilidade === 'CLIENTE' && a.situacao === 'DEFINIDA' },
  { v: 'apuracao', r: 'RH — apuração / termos', f: a => a.situacao === 'EM_APURACAO' || (a.responsabilidade === 'OPERACIONAL' && a.situacao === 'DEFINIDA') },
  { v: 'aprovacao', r: 'Gestão — aguardando aprovação', f: a => a.pedido_status === 'PENDENTE' },
  { v: 'suspensas', r: 'Cobrança suspensa', f: a => a.situacao === 'SUSPENSA' },
  { v: 'encerradas', r: 'Encerradas (resolvidas / canceladas)', f: a => ['RESOLVIDA', 'CANCELADA'].includes(a.situacao) },
  { v: 'todas', r: 'Todas', f: () => true },
];
const GRAV: Record<string, string> = { LEVE: 'Leve', MEDIA: 'Média', GRAVE: 'Grave', PERDA_TOTAL: 'Perda total' };
const qtd = (v: number) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

function Fotos({ caminhos, accessToken }: { caminhos: string[]; accessToken: string }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!caminhos?.length) return;
    urlsFotosAction(caminhos, accessToken).then(r => { if (r.ok) setUrls(r.info); });
  }, [caminhos, accessToken]);
  if (!caminhos?.length) return <p className="text-xs text-subtle">Sem fotos.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {caminhos.map(c => urls[c]
        ? <a key={c} href={urls[c]} target="_blank" rel="noreferrer"><img src={urls[c]} alt="foto" className="w-24 h-24 object-cover rounded-lg border border-line" /></a>
        : <div key={c} className="w-24 h-24 rounded-lg bg-surface-muted animate-pulse" />)}
    </div>
  );
}

export default function ManutencaoPage() {
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [empresas, setEmpresas] = useState<{ id: number; nome: string }[]>([]);
  const [empresaNovo, setEmpresaNovo] = useState<number>(0);
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  const [oss, setOss] = useState<any[]>([]);
  const [avarias, setAvarias] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [aba, setAba] = useState<'os' | 'avarias'>('os');
  const [filtroOS, setFiltroOS] = useState<'abertas' | 'encerradas' | 'todas'>('abertas');
  const [filtroOc, setFiltroOc] = useState<FiltroOc>('abertas');
  const [papeis, setPapeis] = useState<PapeisOcorrencia | null>(null);
  const [busca, setBusca] = useState('');

  const [novaAvaria, setNovaAvaria] = useState(false);
  const [novaOS, setNovaOS] = useState(false);
  const [osEdit, setOsEdit] = useState<any | null>(null);
  const [ocAberta, setOcAberta] = useState<number | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const r = await painelManutencaoAction(accessToken);
    if (r.ok) {
      setEmpresas(r.info.empresas); setOss(r.info.manutencoes); setAvarias(r.info.avarias); setPapeis(r.info.papeis || null);
      setEmpresaNovo(e => e || r.info.empresas[0]?.id || 0);
    } else toast(r.erro || 'Erro.', 'error');
    setCarregando(false);
  }, [accessToken, toast]);

  useEffect(() => { if (!authLoading && !acessoNegado && !erro && accessToken) carregar(); }, [authLoading, acessoNegado, erro, accessToken, carregar]);
  // link dos avisos (WhatsApp/e-mail): ?ocorrencia=ID abre a ocorrência
  useEffect(() => {
    const idOc = Number(new URLSearchParams(window.location.search).get('ocorrencia'));
    if (idOc > 0) { setAba('avarias'); setOcAberta(idOc); }
  }, []);
  // papel de fora do Estoque (RH/Financeiro/Comercial) entra direto nas ocorrências
  // e já no filtro da sua pendência
  useEffect(() => {
    if (!papeis || papeis.estoque) return;
    setAba('avarias');
    setFiltroOc(papeis.rh ? 'apuracao' : papeis.financeiro ? 'formalizar' : papeis.cobranca ? 'cobranca' : 'abertas');
  }, [papeis]);

  const nomeEmpresa = (id: number) => empresas.find(e => e.id === id)?.nome || '';
  const hoje = hojeISO();
  const mesAtual = hoje.slice(0, 7);
  const daEmpresa = <T extends { empresa_id: number }>(l: T[]) => l.filter(x => filtroEmpresa === null || x.empresa_id === filtroEmpresa);
  const osE = daEmpresa(oss), avE = daEmpresa(avarias);
  const abertas = osE.filter(o => ABERTOS.includes(o.status));
  const emFornecedor = abertas.filter(o => o.tipo === 'TERCEIRO');
  const atrasadas = abertas.filter(o => o.previsao && o.previsao < hoje);
  const custoMes = osE.filter(o => (o.concluida_em || '').slice(0, 7) === mesAtual).reduce((s, o) => s + Number(o.custo_pecas || 0) + Number(o.custo_mao_obra || 0), 0);
  const ocAbertas = avE.filter(a => !['RESOLVIDA', 'CANCELADA'].includes(a.situacao));
  const aReceber = ocAbertas.filter(a => a.responsabilidade === 'CLIENTE' && ['DEFINIDA', 'FORMALIZADA'].includes(a.situacao));
  const aguardando = avE.filter(a => a.situacao === 'EM_APURACAO' || a.pedido_status === 'PENDENTE' || a.situacao === 'ABERTA');

  const t = busca.trim().toLowerCase();
  const casa = (...xs: (string | null | undefined)[]) => !t || xs.some(x => (x || '').toLowerCase().includes(t));
  const osVis = osE.filter(o => (filtroOS === 'todas' || (filtroOS === 'abertas') === ABERTOS.includes(o.status)) && casa(o.produto_nome, o.patrimonio_numero, o.problema, o.fornecedor_nome, String(o.id)));
  const fOc = FILTROS_OC.find(x => x.v === filtroOc)!.f;
  const avVis = avE.filter(a => fOc(a) && casa(a.produto_nome, a.patrimonio_numero, a.descricao, a.cliente_nome, a.ficha_numero, String(a.id), a.vendedor_nome));

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Avarias e Manutenção." voltarPara="/admin/estoque" />;

  const cartao = (titulo: string, valor: string, sub: string, cor?: string, onClick?: () => void) => (
    <button onClick={onClick} className={`text-left bg-surface p-4 rounded-xl border shadow-sm min-w-0 ${onClick ? 'hover:shadow-md' : 'cursor-default'} border-line`}>
      <p className={`text-xl font-semibold truncate ${cor || 'text-title'}`}>{carregando ? '—' : valor}</p>
      <p className="text-[12px] font-medium text-muted mt-1">{titulo}</p>
      <p className="text-[11px] text-subtle mt-1 truncate">{carregando ? '' : sub}</p>
    </button>
  );

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Avarias e Manutenção" descricao="OS de manutenção (interna ou fornecedor) com custo e prazo, avarias com fotos e cobrança do cliente." /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 md:p-8">
        <div className="max-w-7xl mx-auto space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {cartao('OS abertas', String(abertas.length), `${emFornecedor.length} em fornecedor`, undefined, () => { setAba('os'); setFiltroOS('abertas'); })}
            {cartao('Atrasadas', String(atrasadas.length), 'previsão vencida', atrasadas.length ? 'text-red-600' : undefined, () => { setAba('os'); setFiltroOS('abertas'); })}
            {cartao('Custo no mês', formatarMoeda(custoMes), 'OS concluídas este mês')}
            {cartao('Ocorrências em aberto', String(ocAbertas.length), `${formatarMoeda(aReceber.reduce((s, a) => s + Number(a.valor_cobranca || 0), 0))} definidos a receber`, ocAbertas.length ? 'text-red-600' : undefined, () => { setAba('avarias'); setFiltroOc('abertas'); })}
            {cartao('Aguardando decisão', String(aguardando.length), 'triagem, cobrança a definir, RH ou gestão', aguardando.length ? 'text-amber-600' : undefined, () => { setAba('avarias'); setFiltroOc('abertas'); })}
          </div>

          <div className="bg-surface rounded-xl border border-line shadow-sm p-3 md:p-5">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 mb-4">
              <div className="flex rounded-lg border border-line-strong overflow-hidden">
                <button onClick={() => setAba('os')} className={`px-4 py-2 text-xs font-semibold ${aba === 'os' ? 'bg-navy text-white' : 'text-muted'}`}><Icone emoji="🔧" /> OS de manutenção</button>
                <button onClick={() => setAba('avarias')} className={`px-4 py-2 text-xs font-semibold ${aba === 'avarias' ? 'bg-navy text-white' : 'text-muted'}`}><Icone emoji="⚠" /> Ocorrências</button>
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                {empresas.length > 1 && (
                  <select value={empresaNovo} onChange={e => setEmpresaNovo(Number(e.target.value))} title="Empresa dos novos registros" className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                    {empresas.map(e => <option key={e.id} value={e.id}>Novo em: {e.nome}</option>)}
                  </select>
                )}
                <button onClick={() => setNovaAvaria(true)} disabled={!empresaNovo} className={botaoCls('perigo', 'sm')}><Icone emoji="⚠" /> Registrar avaria / extravio</button>
                {papeis?.estoque !== false && <button onClick={() => setNovaOS(true)} disabled={!empresaNovo} className={botaoCls('primario', 'sm')}>+ Abrir OS</button>}
              </div>
            </div>
            <div className="flex flex-wrap gap-2 items-center mb-3">
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar equipamento, patrimônio, cliente, nº..." className="text-[13px] w-72 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              {aba === 'os' ? (
                <select value={filtroOS} onChange={e => setFiltroOS(e.target.value as any)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="abertas">Abertas</option><option value="encerradas">Encerradas</option><option value="todas">Todas</option>
                </select>
              ) : (
                <select value={filtroOc} onChange={e => setFiltroOc(e.target.value as FiltroOc)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  {FILTROS_OC.map(x => <option key={x.v} value={x.v}>{x.r} ({avE.filter(x.f).length})</option>)}
                </select>
              )}
              {empresas.length > 1 && (
                <>
                  <button onClick={() => setFiltroEmpresa(null)} className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border-2 ${filtroEmpresa === null ? `${corSeloEmpresa(null)} border-current` : 'bg-surface text-muted border-line'}`}>Todas</button>
                  {empresas.map(e => <button key={e.id} onClick={() => setFiltroEmpresa(e.id)} className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border-2 ${filtroEmpresa === e.id ? `${corSeloEmpresa(e.id)} border-current` : 'bg-surface text-muted border-line'}`}>{e.nome}</button>)}
                </>
              )}
            </div>

            {carregando ? <p className="text-sm text-subtle py-8 text-center">Carregando...</p> : aba === 'os' ? (
              osVis.length === 0 ? <p className="text-sm text-subtle py-8 text-center">Nenhuma OS.</p> : (
                <div className="overflow-x-auto">
                  <table className={tab.tabela}>
                    <thead><tr className={tab.cabecalho}>
                      <th className={tab.th}>OS</th><th className={tab.th}>Equipamento</th><th className={tab.th}>Problema</th><th className={tab.th}>Onde</th><th className={tab.th}>Previsão</th><th className={tab.th}>Status</th><th className={`${tab.th} text-right`}>Custo</th>
                    </tr></thead>
                    <tbody>
                      {osVis.map(o => (
                        <tr key={o.id} onClick={() => setOsEdit(o)} className="border-b border-surface-muted hover:bg-surface-alt cursor-pointer align-top">
                          <td className="px-3 py-2 font-semibold text-title whitespace-nowrap">#{o.id}<span className="block text-[11px] text-subtle font-semibold">{formatarDataBR(o.aberta_em?.slice(0, 10))}</span></td>
                          <td className="px-3 py-2 min-w-[200px]"><p className="font-semibold">{o.patrimonio_numero ? `${o.patrimonio_numero} · ` : `${qtd(o.quantidade)}× `}{o.produto_nome}{o.sem_movimento_estoque && <SeloSemMovimento />}</p>
                            <p className="text-[11px] text-subtle">{o.origem === 'AVARIA' ? 'avaria' : o.origem.toLowerCase()} · <span className={`px-1 rounded ${corSeloEmpresa(o.empresa_id)}`}>{nomeEmpresa(o.empresa_id)}</span></p></td>
                          <td className="px-3 py-2 max-w-[260px]"><p className="line-clamp-2">{o.problema}</p></td>
                          <td className="px-3 py-2 whitespace-nowrap">{o.tipo === 'TERCEIRO' ? (o.fornecedor_nome || 'Fornecedor') : 'Interna'}{o.responsavel && <span className="block text-[11px] text-subtle">{o.responsavel}</span>}</td>
                          <td className={`p-2 whitespace-nowrap ${ABERTOS.includes(o.status) && o.previsao && o.previsao < hoje ? 'text-red-600 font-semibold' : ''}`}>{o.previsao ? formatarDataBR(o.previsao) : '—'}</td>
                          <td className="px-3 py-2"><span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap ${STATUS_OS[o.status as StatusOS]?.cls}`}>{STATUS_OS[o.status as StatusOS]?.r}</span></td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">{Number(o.custo_pecas) + Number(o.custo_mao_obra) > 0 ? formatarMoeda(Number(o.custo_pecas) + Number(o.custo_mao_obra)) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              avVis.length === 0 ? <p className="text-sm text-subtle py-8 text-center">Nenhuma ocorrência.</p> : (
                <div className="overflow-x-auto">
                  <table className={tab.tabela}>
                    <thead><tr className={tab.cabecalho}>
                      <th className={tab.th}>Nº / data</th><th className={tab.th}>Equipamento</th><th className={tab.th}>Ocorrência</th><th className={tab.th}>Responsabilidade</th><th className={tab.th}>Manutenção</th><th className={tab.th}>Situação</th><th className={`${tab.th} text-right`}>Valor</th>
                    </tr></thead>
                    <tbody>
                      {avVis.map(a => (
                        <tr key={a.id} onClick={() => setOcAberta(a.id)} className="border-b border-surface-muted hover:bg-surface-alt cursor-pointer align-top">
                          <td className="px-3 py-2 whitespace-nowrap"><span className="font-semibold text-title">#{a.id}</span> {formatarDataBR(a.registrada_em?.slice(0, 10))}<span className="block text-[11px] text-subtle">{a.registrada_por}</span></td>
                          <td className="px-3 py-2 min-w-[200px] font-semibold">{a.patrimonio_numero ? `${a.patrimonio_numero} · ` : `${qtd(a.quantidade)}× `}{a.produto_nome}{a.sem_movimento_estoque && <SeloSemMovimento />}</td>
                          <td className="px-3 py-2 max-w-[260px]"><span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded mr-1 ${a.tipo === 'EXTRAVIO' || a.gravidade === 'PERDA_TOTAL' || a.gravidade === 'GRAVE' ? 'bg-red-50 text-red-600 ring-red-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>{a.tipo === 'EXTRAVIO' ? 'Extravio' : GRAV[a.gravidade]}</span><span className="line-clamp-2">{a.descricao}</span></td>
                          <td className="px-3 py-2"><span className="font-semibold">{RESP[a.responsabilidade] || a.responsabilidade}</span>{a.responsabilidade === 'CLIENTE' && <span className="block text-[11px] text-muted">{a.cliente_nome || 'sem cliente'}{a.ficha_numero ? ` · ${a.ficha_numero}` : ''}</span>}</td>
                          <td className="px-3 py-2">{a.manutencao_id ? <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS_OS[a.manutencao_status as StatusOS]?.cls}`}>#{a.manutencao_id} {STATUS_OS[a.manutencao_status as StatusOS]?.r}</span> : '—'}</td>
                          <td className="px-3 py-2"><div className="flex flex-col gap-1"><Selo tom={SITUACAO[a.situacao]?.tom}>{rotuloSituacao(a)}</Selo>{a.pedido_status === 'PENDENTE' && <Selo tom="alerta">pedido p/ gestão</Selo>}</div></td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-semibold">{a.valor_cobranca ? formatarMoeda(Number(a.valor_cobranca)) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>
        </div>
      </div>

      {novaAvaria && (
        <FormAvaria empresaId={empresaNovo} accessToken={accessToken} permitirSemMovimento podeEstoque={papeis?.estoque !== false} onFechar={() => setNovaAvaria(false)}
          onSalvo={r => { setNovaAvaria(false); toast(`Ocorrência #${r.avariaId} registrada${r.manutencaoId ? ` — OS #${r.manutencaoId} aberta` : ''}.`, 'success'); carregar(); }} />
      )}
      {novaOS && <ModalNovaOS empresaId={empresaNovo} accessToken={accessToken} onFechar={() => setNovaOS(false)} onSalvo={id => { setNovaOS(false); toast(`OS #${id} aberta.`, 'success'); carregar(); }} />}
      {osEdit && <ModalOS os={osEdit} accessToken={accessToken} onFechar={() => setOsEdit(null)} onSalvo={() => { setOsEdit(null); carregar(); }} />}
      {ocAberta && <ModalOcorrencia id={ocAberta} accessToken={accessToken} onFechar={() => setOcAberta(null)} onMudou={carregar} />}
    </div>
  );
}

// ============================================================================
function SeloSemMovimento() {
  return (
    <span title="Registrado com “Não movimentar estoque”: não mexeu na situação do patrimônio nem no saldo"
      className="ml-1 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 whitespace-nowrap">sem mov. estoque</span>
  );
}

const labelCls = cls.rotulo;
const inputCls = cls.input;
function ModalNovaOS({ empresaId, accessToken, onFechar, onSalvo }: { empresaId: number; accessToken: string; onFechar: () => void; onSalvo: (id: number) => void }) {
  const toast = useToast();
  const [item, setItem] = useState<ItemAvaria | null>(null);
  const [quantidade, setQuantidade] = useState('1');
  const [origem, setOrigem] = useState<'CORRETIVA' | 'PREVENTIVA' | 'OUTRA'>('CORRETIVA');
  const [tipo, setTipo] = useState<'INTERNA' | 'TERCEIRO'>('INTERNA');
  const [fornecedor, setFornecedor] = useState<OpcaoBusca | null>(null);
  const [problema, setProblema] = useState('');
  const [previsao, setPrevisao] = useState('');
  const [responsavel, setResponsavel] = useState('');
  const [fotos, setFotos] = useState<File[]>([]);
  const [salvando, setSalvando] = useState(false);
  const buscarItem = useCallback(async (t: string) => { const r = await buscarItemEstoqueAction(t, empresaId, accessToken); return r.ok ? r.info : []; }, [empresaId, accessToken]);
  const buscarFornec = useCallback(async (t: string) => { const r = await buscarFornecedoresAction(t, accessToken); return r.ok ? r.info : []; }, [accessToken]);

  const salvar = async () => {
    if (!item) return toast('Escolha o equipamento.', 'error');
    if (item.controle === 'INDIVIDUAL' && !item.patrimonio_id) return toast('Produto por patrimônio — escolha a peça (busque pelo nº).', 'error');
    const q = item.patrimonio_id ? 1 : lerValorBR(quantidade);
    if (q === null || Number.isNaN(q) || q <= 0) return toast('Quantidade inválida.', 'error');
    setSalvando(true);
    try {
      const caminhos = fotos.length ? await enviarFotos(fotos, accessToken) : [];
      const r = await abrirOSAction({
        empresa_id: empresaId, produto_id: item.produto_id, patrimonio_id: item.patrimonio_id, quantidade: q, origem, tipo,
        fornecedor_id: fornecedor ? Number(fornecedor.id) : null, problema, previsao: previsao || null, responsavel, fotos: caminhos,
      }, accessToken);
      if (!r.ok) throw new Error(r.erro);
      onSalvo(r.info.id);
    } catch (e: any) { toast(e.message || 'Erro.', 'error'); } finally { setSalvando(false); }
  };

  return (
    <Modal open onClose={onFechar} title="Abrir OS de manutenção" maxWidthClassName="max-w-2xl"
      footer={<div className="flex justify-end gap-2">
        <button onClick={onFechar} className={botaoCls('secundario', 'sm')}>Cancelar</button>
        <button onClick={salvar} disabled={salvando} className={botaoCls('primario', 'sm')}>{salvando ? 'Abrindo...' : 'Abrir OS'}</button>
      </div>}>
      <div><label className={labelCls}>Equipamento</label>
        <CampoBusca placeholder="Buscar produto, ou nº do patrimônio..." buscar={buscarItem} valor={item ? { id: item.produto_id, nome: item.nome } : null} onLimpar={() => setItem(null)}
          onEscolher={o => { const x = o.extra as any; setItem({ patrimonio_id: x.patrimonio_id, produto_id: x.produto_id, nome: o.nome, controle: x.controle, valor_indenizacao: x.valor_indenizacao }); }} />
      </div>
      {item && !item.patrimonio_id && <div className="w-40"><label className={labelCls}>Quantidade</label><input value={quantidade} onChange={e => setQuantidade(e.target.value)} inputMode="decimal" className={inputCls} /></div>}
      <div className="grid md:grid-cols-2 gap-3">
        <div><label className={labelCls}>Tipo</label>
          <select value={origem} onChange={e => setOrigem(e.target.value as any)} className={inputCls}><option value="CORRETIVA">Corretiva (defeito)</option><option value="PREVENTIVA">Preventiva</option><option value="OUTRA">Outra</option></select>
        </div>
        <div><label className={labelCls}>Onde</label>
          <select value={tipo} onChange={e => setTipo(e.target.value as any)} className={inputCls}><option value="INTERNA">Manutenção interna</option><option value="TERCEIRO">Fornecedor / assistência</option></select>
        </div>
      </div>
      {tipo === 'TERCEIRO' && <div><label className={labelCls}>Fornecedor</label><CampoBusca placeholder="Buscar fornecedor..." buscar={buscarFornec} valor={fornecedor} onEscolher={setFornecedor} onLimpar={() => setFornecedor(null)} /></div>}
      <div><label className={labelCls}>Problema</label><textarea value={problema} onChange={e => setProblema(e.target.value)} rows={3} className={inputCls} /></div>
      <div className="grid md:grid-cols-2 gap-3">
        <div><label className={labelCls}>Previsão de retorno</label><input type="date" value={previsao} onChange={e => setPrevisao(e.target.value)} className={inputCls} /></div>
        <div><label className={labelCls}>Responsável</label><input value={responsavel} onChange={e => setResponsavel(e.target.value)} className={inputCls} /></div>
      </div>
      <div><label className={labelCls}>Fotos</label><input type="file" accept="image/*" capture="environment" multiple onChange={e => setFotos(Array.from(e.target.files || []).slice(0, 8))} className="text-xs" /></div>
      <p className="text-[11px] text-muted">Ao abrir, a peça (ou a quantidade) sai da disponibilidade até a OS ser concluída.</p>
    </Modal>
  );
}

function ModalOS({ os, accessToken, onFechar, onSalvo }: { os: any; accessToken: string; onFechar: () => void; onSalvo: () => void }) {
  const toast = useToast();
  const aberta = ABERTOS.includes(os.status);
  const [status, setStatus] = useState<StatusOS>(os.status);
  const [servico, setServico] = useState(os.servico_executado || '');
  const [pecas, setPecas] = useState(os.custo_pecas ? numeroParaMoedaBR(os.custo_pecas) : '');
  const [mao, setMao] = useState(os.custo_mao_obra ? numeroParaMoedaBR(os.custo_mao_obra) : '');
  const [nf, setNf] = useState(os.nota_fiscal || '');
  const [previsao, setPrevisao] = useState(os.previsao || '');
  const [responsavel, setResponsavel] = useState(os.responsavel || '');
  const [obs, setObs] = useState(os.observacoes || '');
  const [novasFotos, setNovasFotos] = useState<File[]>([]);
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    const cp = lerValorBR(pecas), cm = lerValorBR(mao);
    if (Number.isNaN(cp) || Number.isNaN(cm)) return toast('Custo inválido.', 'error');
    setSalvando(true);
    try {
      const caminhos = novasFotos.length ? await enviarFotos(novasFotos, accessToken) : [];
      const r = await atualizarOSAction(os.id, status, {
        servico_executado: servico, custo_pecas: cp ?? 0, custo_mao_obra: cm ?? 0, nota_fiscal: nf, previsao: previsao || null,
        responsavel, observacoes: obs, ...(caminhos.length ? { fotos: [...(os.fotos || []), ...caminhos] } : {}),
      }, accessToken);
      if (!r.ok) throw new Error(r.erro);
      toast('OS atualizada.', 'success');
      onSalvo();
    } catch (e: any) { toast(e.message || 'Erro.', 'error'); } finally { setSalvando(false); }
  };

  return (
    <Modal open onClose={onFechar} title={`OS de manutenção #${os.id}`} maxWidthClassName="max-w-2xl"
      footer={<div className="flex justify-end gap-2">
        <button onClick={onFechar} className={botaoCls('secundario', 'sm')}>Fechar</button>
        <button onClick={salvar} disabled={salvando} className={botaoCls('primario', 'sm')}>{salvando ? 'Salvando...' : 'Salvar'}</button>
      </div>}>
      <div className="text-sm">
        <p className="font-semibold text-title">{os.patrimonio_numero ? `${os.patrimonio_numero} · ` : `${qtd(os.quantidade)}× `}{os.produto_nome}</p>
        <p className="text-xs text-muted">Aberta em {new Date(os.aberta_em).toLocaleString('pt-BR')} por {os.aberta_por} · {os.tipo === 'TERCEIRO' ? `em ${os.fornecedor_nome || 'fornecedor'}` : 'interna'} · origem {os.origem.toLowerCase()}</p>
        <p className="mt-2"><strong>Problema:</strong> {os.problema}</p>
        {!aberta && <p className="text-xs text-muted mt-1">Encerrada em {new Date(os.concluida_em).toLocaleString('pt-BR')} por {os.concluida_por} — ainda dá para completar serviço, custos e NF.</p>}
      </div>
      <div><label className={labelCls}>Status</label>
        <select value={status} onChange={e => setStatus(e.target.value as StatusOS)} disabled={!aberta} className={inputCls}>
          {(aberta ? Object.keys(STATUS_OS) : [os.status]).map(s => <option key={s} value={s}>{STATUS_OS[s as StatusOS].r}</option>)}
        </select>
        {os.sem_movimento_estoque && <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">OS só de registro (“Não movimentar estoque”): encerrar não devolve nem baixa nada no estoque.</p>}
        {aberta && !os.sem_movimento_estoque && status === 'CONCLUIDA' && <p className="text-[11px] text-emerald-700 mt-1">Ao salvar, volta para a disponibilidade.</p>}
        {aberta && !os.sem_movimento_estoque && status === 'SEM_CONSERTO' && <p className="text-[11px] text-red-600 mt-1">Ao salvar, {os.patrimonio_id ? 'o patrimônio é BAIXADO' : 'a quantidade sai do saldo'}.</p>}
      </div>
      <div><label className={labelCls}>Serviço executado</label><textarea value={servico} onChange={e => setServico(e.target.value)} rows={3} className={inputCls} /></div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div><label className={labelCls}>Peças (R$)</label><input placeholder="0,00" value={pecas} onChange={e => setPecas(mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
        <div><label className={labelCls}>Mão de obra (R$)</label><input placeholder="0,00" value={mao} onChange={e => setMao(mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
        <div><label className={labelCls}>Nota fiscal</label><input value={nf} onChange={e => setNf(e.target.value)} className={inputCls} /></div>
        <div><label className={labelCls}>Previsão</label><input type="date" value={previsao} onChange={e => setPrevisao(e.target.value)} className={inputCls} /></div>
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        <div><label className={labelCls}>Responsável</label><input value={responsavel} onChange={e => setResponsavel(e.target.value)} className={inputCls} /></div>
        <div><label className={labelCls}>Observações</label><input value={obs} onChange={e => setObs(e.target.value)} className={inputCls} /></div>
      </div>
      <div><label className={labelCls}>Fotos</label><Fotos caminhos={os.fotos || []} accessToken={accessToken} />
        <input type="file" accept="image/*" multiple onChange={e => setNovasFotos(Array.from(e.target.files || []).slice(0, 8))} className="text-xs mt-2" /></div>
    </Modal>
  );
}
