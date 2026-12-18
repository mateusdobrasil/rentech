"use client";

import { useState, useEffect, useMemo, useRef } from 'react';
import { Analytics } from "@vercel/analytics/next";
import {
  listarEquipamentosAction, carregarEquipamentoAction, salvarConfigEquipamentoAction, salvarEspecLedAction, definirControleEmMassaAction,
  salvarSaldoAction, excluirSaldoAction, salvarPatrimonioAction, gerarPatrimoniosLoteAction, excluirPatrimonioAction,
  salvarKitAction, buscarProdutosAction,
  type ControleLocacao, type SituacaoPatrimonio, type DadosPatrimonio,
} from './actions';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { gerarEtiquetasPatrimonioPdf } from '../../../lib/locacao/etiquetasPatrimonio';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, cls, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Equipamentos de Locação (2026-11-16): como cada produto locável é
// controlado (INDIVIDUAL × QUANTIDADE), saldos, patrimônios, kit e etiquetas.

interface EmpresaOpcao { id: number; nome: string }
interface LinhaEquip {
  produto_id: number; nome: string; codigo: string | null; unidade: string | null; categoria: string | null;
  controle_locacao: ControleLocacao; dias_preparo: number; dias_retorno: number;
  valor_indenizacao: number | null; custo_reposicao: number | null;
  saldos: Record<number, { total: number; manutencao: number }>;
  patrimonios: Record<number, { ativos: number; manutencao: number }>;
  eh_kit: boolean;
}
interface Saldo { id: number; produto_id: number; empresa_id: number; local: string; quantidade_total: number; quantidade_manutencao: number; observacoes: string | null; updated_at: string }
interface Patrimonio {
  id: number; produto_id: number; empresa_id: number; numero_patrimonio: string; numero_serie: string | null; qr_code: string | null;
  situacao: SituacaoPatrimonio; local: string | null; custo_aquisicao: number | null; data_aquisicao: string | null;
  nota_fiscal_compra: string | null; observacoes: string | null; tag_identificacao: string | null; p2s_oid: string | null;
}
interface ItemKit { componente_produto_id: number; quantidade: number; opcional: boolean; nome: string; codigo: string | null; unidade: string | null }
interface Detalhe {
  empresas: EmpresaOpcao[];
  produto: any;
  saldos: Saldo[];
  patrimonios: Patrimonio[];
  kit: ItemKit[];
  usadoEmKits: { id: number; nome: string; codigo: string | null; quantidade: number }[];
}
type Aba = 'config' | 'saldos' | 'patrimonios' | 'kit';

const SITUACOES: { v: SituacaoPatrimonio; rot: string; cls: string }[] = [
  { v: 'ATIVO', rot: 'Ativo', cls: 'bg-green-50 text-green-700 ring-green-200' },
  { v: 'MANUTENCAO', rot: 'Manutenção', cls: 'bg-amber-50 text-amber-700 ring-amber-200' },
  { v: 'BAIXADO', rot: 'Baixado', cls: 'bg-surface-alt text-muted ring-line' },
  { v: 'EXTRAVIADO', rot: 'Extraviado', cls: 'bg-red-50 text-red-600 ring-red-200' },
];
const corSituacao = (s: SituacaoPatrimonio) => SITUACOES.find(x => x.v === s)?.cls || '';
const rotSituacao = (s: SituacaoPatrimonio) => SITUACOES.find(x => x.v === s)?.rot || s;

const fmtQtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
function lerNumero(s: string): number | null {
  const t = (s || '').replace(/\s|R\$/g, '');
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) ? n : NaN;
}

export default function EquipamentosLocacaoPage() {
  const toast = useToast();
  const confirmar = useConfirm();
  const pedir = usePrompt();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [empresas, setEmpresas] = useState<EmpresaOpcao[]>([]);
  const [linhas, setLinhas] = useState<LinhaEquip[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState('');
  const [filtroCategoria, setFiltroCategoria] = useState('');
  const [filtroControle, setFiltroControle] = useState<'' | ControleLocacao>('');
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  const [soComSaldo, setSoComSaldo] = useState(false);
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());

  const [aberto, setAberto] = useState<number | null>(null);

  const carregar = async () => {
    setCarregando(true);
    const r = await listarEquipamentosAction(accessToken);
    if (r.ok) {
      setEmpresas(r.info.empresas); setLinhas(r.info.linhas);
    } else toast(r.erro || 'Erro ao carregar.', 'error');
    setCarregando(false);
  };

  useEffect(() => {
    if (!authLoading && !acessoNegado && !erro && accessToken) carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken]);

  const categorias = useMemo(() => [...new Set(linhas.map(l => l.categoria).filter(Boolean) as string[])].sort(), [linhas]);
  // Uma empresa por vez (sem "Todas", 2026-12-17); padrão = Rentech.
  const empresaPadrao = empresas.find(e => /RENTECH/i.test(e.nome))?.id ?? empresas[0]?.id ?? null;
  const empresaSel = filtroEmpresa !== null && empresas.some(e => e.id === filtroEmpresa) ? filtroEmpresa : empresaPadrao;
  const empresasMostradas = empresas.filter(e => e.id === empresaSel);

  const qtdDisponivel = (l: LinhaEquip, empresaId: number) => {
    if (l.controle_locacao === 'INDIVIDUAL') return l.patrimonios[empresaId]?.ativos || 0;
    const s = l.saldos[empresaId];
    return s ? s.total - s.manutencao : 0;
  };
  const qtdManutencao = (l: LinhaEquip, empresaId: number) =>
    l.controle_locacao === 'INDIVIDUAL' ? (l.patrimonios[empresaId]?.manutencao || 0) : (l.saldos[empresaId]?.manutencao || 0);

  const visiveis = linhas.filter(l => {
    if (filtroCategoria && l.categoria !== filtroCategoria) return false;
    if (filtroControle && l.controle_locacao !== filtroControle) return false;
    if (soComSaldo && !empresasMostradas.some(e => qtdDisponivel(l, e.id) + qtdManutencao(l, e.id) > 0)) return false;
    const t = busca.trim().toLowerCase();
    if (t && ![l.nome, l.codigo, l.categoria].some(x => (x || '').toLowerCase().includes(t))) return false;
    return true;
  });

  const definirEmMassa = async (controle: ControleLocacao) => {
    const ids = [...selecionados];
    const ok = await confirmar({
      title: controle === 'INDIVIDUAL' ? 'Controlar por patrimônio' : 'Controlar por quantidade',
      confirmLabel: 'Confirmar',
      message: controle === 'INDIVIDUAL'
        ? `${ids.length} produto(s) passam a ser controlados peça a peça. A disponibilidade deles vai contar os PATRIMÔNIOS cadastrados (não mais o saldo). Cadastre ou importe as peças de cada um.`
        : `${ids.length} produto(s) passam a ser controlados por quantidade (saldo). Os patrimônios cadastrados continuam guardados, mas não contam na disponibilidade.`,
    });
    if (!ok) return;
    const r = await definirControleEmMassaAction(ids, controle, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast('Controle atualizado.', 'success');
    setSelecionados(new Set());
    carregar();
  };

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Equipamentos de Locação." voltarPara="/admin/estoque" />;

  const totalIndividual = linhas.filter(l => l.controle_locacao === 'INDIVIDUAL').length;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Equipamentos de Locação" descricao="Controle por patrimônio ou quantidade, saldos por empresa, patrimônios com etiqueta QR e kits." /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-6">

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-surface p-4 rounded-xl border border-line shadow-sm">
              <p className="text-2xl font-semibold text-title">{carregando ? '—' : linhas.length}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Produtos locáveis</p>
            </div>
            <div className="bg-surface p-4 rounded-xl border border-line shadow-sm">
              <p className="text-2xl font-semibold text-title">{carregando ? '—' : totalIndividual}</p>
              <p className="text-[12px] font-medium text-muted mt-1">Por patrimônio (individual)</p>
            </div>
            {empresasMostradas.map(e => {
              const un = linhas.reduce((s, l) => s + qtdDisponivel(l, e.id), 0);
              return (
                <div key={e.id} className="bg-surface p-4 rounded-xl border border-line shadow-sm">
                  <p className="text-2xl font-semibold text-title">{carregando ? '—' : fmtQtd(un)}</p>
                  <p className="text-[12px] font-medium text-muted mt-1">Unidades disponíveis · {e.nome}</p>
                </div>
              );
            })}
          </div>

          <div className="bg-surface rounded-xl border border-line shadow-sm p-4 md:p-6">
            <div className="flex flex-wrap items-center gap-2 mb-4">
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar produto, código ou categoria..."
                className="text-[13px] w-64 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              <select value={filtroCategoria} onChange={e => setFiltroCategoria(e.target.value)} className="text-[13px] max-w-[200px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="">Todas as categorias</option>
                {categorias.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={filtroControle} onChange={e => setFiltroControle(e.target.value as any)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="">Todo controle</option>
                <option value="INDIVIDUAL">Por patrimônio</option>
                <option value="QUANTIDADE">Por quantidade</option>
              </select>
              {empresas.length > 1 && (
                <>
                  {empresas.map(e => (
                    <button key={e.id} onClick={() => setFiltroEmpresa(e.id)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border-2 ${empresaSel === e.id ? `${corSeloEmpresa(e.id)} border-current` : 'bg-surface text-muted border-line'}`}>{e.nome}</button>
                  ))}
                </>
              )}
              <label className="flex items-center gap-2 text-xs font-semibold text-muted ml-1">
                <input type="checkbox" checked={soComSaldo} onChange={e => setSoComSaldo(e.target.checked)} />
                Só com estoque
              </label>
            </div>

            {selecionados.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 mb-3 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                <span className="text-xs font-semibold text-title">{selecionados.size} selecionado(s):</span>
                <button onClick={() => definirEmMassa('INDIVIDUAL')} className={botaoCls('secundario', 'sm')}>Controlar por patrimônio</button>
                <button onClick={() => definirEmMassa('QUANTIDADE')} className={botaoCls('secundario', 'sm')}>Controlar por quantidade</button>
                <button onClick={() => setSelecionados(new Set())} className="text-[11px] font-semibold text-muted ml-auto">Limpar</button>
              </div>
            )}

            {carregando ? (
              <p className="text-sm text-subtle py-6 text-center">Carregando...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={`${tab.th} w-6`}>
                        <input type="checkbox" checked={visiveis.length > 0 && visiveis.every(l => selecionados.has(l.produto_id))}
                          onChange={e => setSelecionados(e.target.checked ? new Set(visiveis.map(l => l.produto_id)) : new Set())} />
                      </th>
                      <th className={tab.th}>Produto</th>
                      <th className={tab.th}>Controle</th>
                      {empresasMostradas.map(e => (
                        <th key={e.id} className="p-2 text-right whitespace-nowrap">
                          <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${corSeloEmpresa(e.id)}`}>{e.nome}</span>
                          <span className="block text-[11px] text-subtle normal-case font-semibold mt-0.5">disp. / manut.</span>
                        </th>
                      ))}
                      <th className={`${tab.th} text-center whitespace-nowrap`}>Preparo / Retorno</th>
                      <th className={`${tab.th} text-right`}>Indenização</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visiveis.map(l => (
                      <tr key={l.produto_id} className={`${tab.linha} cursor-pointer`} onClick={() => setAberto(l.produto_id)}>
                        <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                          <input type="checkbox" checked={selecionados.has(l.produto_id)}
                            onChange={e => setSelecionados(prev => { const s = new Set(prev); if (e.target.checked) s.add(l.produto_id); else s.delete(l.produto_id); return s; })} />
                        </td>
                        <td className="px-3 py-2 min-w-[240px]">
                          <p className="font-semibold text-title">
                            {l.nome}
                            {l.eh_kit && <span className="ml-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-violet-100 text-violet-700 ">Kit</span>}
                          </p>
                          <p className="text-[11px] text-subtle">{[l.codigo, l.unidade, l.categoria].filter(Boolean).join(' · ')}</p>
                        </td>
                        <td className="px-3 py-2">
                          <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap ${l.controle_locacao === 'INDIVIDUAL' ? 'bg-blue-50 text-blue-700 ring-blue-200' : 'bg-surface-alt text-muted ring-line'}`}>
                            {l.controle_locacao === 'INDIVIDUAL' ? 'Patrimônio' : 'Quantidade'}
                          </span>
                        </td>
                        {empresasMostradas.map(e => {
                          const d = qtdDisponivel(l, e.id), m = qtdManutencao(l, e.id);
                          return (
                            <td key={e.id} className="p-2 text-right whitespace-nowrap">
                              <span className={`font-semibold ${d > 0 ? 'text-title' : 'text-subtle'}`}>{fmtQtd(d)}</span>
                              {m > 0 && <span className="text-amber-600 font-semibold"> / {fmtQtd(m)}</span>}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-center text-muted">{l.dias_preparo || l.dias_retorno ? `${l.dias_preparo}d / ${l.dias_retorno}d` : '—'}</td>
                        <td className="px-3 py-2 text-right text-muted whitespace-nowrap">{l.valor_indenizacao ? formatarMoeda(l.valor_indenizacao) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[11px] text-subtle mt-3">{visiveis.length} de {linhas.length} produto(s). Clique na linha para abrir saldos, patrimônios e kit.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {aberto !== null && (
        <DetalheEquipamento
          produtoId={aberto}
          accessToken={accessToken}
          onFechar={(mudou) => { setAberto(null); if (mudou) carregar(); }}
          toast={toast} confirmar={confirmar} pedir={pedir}
        />
      )}
    </div>
  );
}

// ============================================================================
// DETALHE (modal com abas)
// ============================================================================
function DetalheEquipamento({ produtoId, accessToken, onFechar, toast, confirmar, pedir }: {
  produtoId: number; accessToken: string; onFechar: (mudou: boolean) => void;
  toast: ReturnType<typeof useToast>; confirmar: ReturnType<typeof useConfirm>; pedir: ReturnType<typeof usePrompt>;
}) {
  const [det, setDet] = useState<Detalhe | null>(null);
  const [aba, setAba] = useState<Aba>('config');
  const [mudou, setMudou] = useState(false);
  const [salvando, setSalvando] = useState(false);

  // config
  const [controle, setControle] = useState<ControleLocacao>('QUANTIDADE');
  const [preparo, setPreparo] = useState('0');
  const [retorno, setRetorno] = useState('0');

  // saldo novo
  const [novoSaldo, setNovoSaldo] = useState({ empresa_id: 0, local: 'PRINCIPAL', total: '', manut: '0' });
  const [edicaoSaldo, setEdicaoSaldo] = useState<Record<number, { total: string; manut: string; obs: string }>>({});

  // patrimônio
  const [formPat, setFormPat] = useState<(DadosPatrimonio & { custoTxt: string }) | null>(null);
  const [lote, setLote] = useState<{ empresa_id: number; prefixo: string; inicio: string; quantidade: string; digitos: string; local: string; custo: string; data: string; nf: string } | null>(null);
  const [selPat, setSelPat] = useState<Set<number>>(new Set());
  const [filtroSituacao, setFiltroSituacao] = useState<'' | SituacaoPatrimonio>('');

  // ficha técnica de LED
  const [led, setLed] = useState<Record<string, string>>({});
  const [temLed, setTemLed] = useState(false);

  // kit
  const [kit, setKit] = useState<ItemKit[]>([]);
  const [kitAlterado, setKitAlterado] = useState(false);

  const carregar = async () => {
    const r = await carregarEquipamentoAction(produtoId, accessToken);
    if (!r.ok) { toast(r.erro || 'Erro ao carregar.', 'error'); onFechar(mudou); return; }
    const d: Detalhe = r.info;
    setDet(d);
    setControle(d.produto.controle_locacao || 'QUANTIDADE');
    setPreparo(String(d.produto.dias_preparo ?? 0));
    setRetorno(String(d.produto.dias_retorno ?? 0));
    setNovoSaldo(s => ({ ...s, empresa_id: s.empresa_id || d.empresas[0]?.id || 0 }));
    setEdicaoSaldo(Object.fromEntries(d.saldos.map(s => [s.id, { total: fmtQtd(Number(s.quantidade_total)), manut: fmtQtd(Number(s.quantidade_manutencao)), obs: s.observacoes || '' }])));
    setKit(d.kit); setKitAlterado(false);
    const l: any = (d as any).led;
    setTemLed(!!l);
    setLed({
      pitch_mm: l?.pitch_mm != null ? String(l.pitch_mm).replace('.', ',') : '', gl: l ? String(l.gabinete_largura_cm).replace('.', ',') : '50', ga: l ? String(l.gabinete_altura_cm).replace('.', ',') : '50',
      rl: l ? String(l.resolucao_largura_px) : '', ra: l ? String(l.resolucao_altura_px) : '',
      peso: l?.peso_kg_gabinete != null ? String(l.peso_kg_gabinete).replace('.', ',') : '', consumo: l?.consumo_w_gabinete != null ? String(l.consumo_w_gabinete).replace('.', ',') : '',
      desc: l?.descricao_tecnica || '',
    });
  };

  const salvarLed = async (remover = false) => {
    const n = (k: string) => Number(String(led[k] || '').replace(',', '.')) || 0;
    setSalvando(true);
    const r = await salvarEspecLedAction(produtoId, remover ? null : {
      pitch_mm: n('pitch_mm') || null, gabinete_largura_cm: n('gl'), gabinete_altura_cm: n('ga'), resolucao_largura_px: n('rl'), resolucao_altura_px: n('ra'),
      peso_kg_gabinete: n('peso') || null, consumo_w_gabinete: n('consumo') || null, descricao_tecnica: led.desc || null,
    }, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar.', 'error');
    toast(remover ? 'Ficha técnica removida.' : 'Ficha técnica de LED salva.', 'success'); setMudou(true); carregar();
  };

  useEffect(() => { carregar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [produtoId]);

  const nomeEmpresa = (id: number) => det?.empresas.find(e => e.id === id)?.nome || `Empresa ${id}`;

  const salvarConfig = async () => {
    setSalvando(true);
    const r = await salvarConfigEquipamentoAction(produtoId, { controle_locacao: controle, dias_preparo: Number(preparo) || 0, dias_retorno: Number(retorno) || 0 }, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar.', 'error');
    toast('Configuração salva.', 'success'); setMudou(true); carregar();
  };

  const salvarSaldoExistente = async (s: Saldo) => {
    const e = edicaoSaldo[s.id];
    const total = lerNumero(e.total), manut = lerNumero(e.manut);
    if (total === null || Number.isNaN(total) || manut === null || Number.isNaN(manut)) return toast('Quantidade inválida.', 'error');
    const r = await salvarSaldoAction({ id: s.id, produto_id: produtoId, empresa_id: s.empresa_id, local: s.local, quantidade_total: total, quantidade_manutencao: manut, observacoes: e.obs }, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar.', 'error');
    toast('Saldo salvo.', 'success'); setMudou(true); carregar();
  };

  const adicionarSaldo = async () => {
    const total = lerNumero(novoSaldo.total), manut = lerNumero(novoSaldo.manut) ?? 0;
    if (total === null || Number.isNaN(total) || Number.isNaN(manut)) return toast('Informe a quantidade total.', 'error');
    const r = await salvarSaldoAction({ produto_id: produtoId, empresa_id: novoSaldo.empresa_id, local: novoSaldo.local, quantidade_total: total, quantidade_manutencao: manut }, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar.', 'error');
    toast('Saldo adicionado.', 'success'); setMudou(true);
    setNovoSaldo(s => ({ ...s, local: 'PRINCIPAL', total: '', manut: '0' }));
    carregar();
  };

  const removerSaldo = async (s: Saldo) => {
    if (!(await confirmar({ title: 'Excluir saldo', danger: true, confirmLabel: 'Excluir', message: `Excluir o saldo de ${nomeEmpresa(s.empresa_id)} / ${s.local}?` }))) return;
    const r = await excluirSaldoAction(s.id, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro ao excluir.', 'error');
    setMudou(true); carregar();
  };

  const novoPatrimonio = () => {
    if (!det) return;
    setFormPat({ produto_id: produtoId, empresa_id: det.empresas[0]?.id || 0, numero_patrimonio: '', numero_serie: '', situacao: 'ATIVO', local: '', custo_aquisicao: null, custoTxt: '', data_aquisicao: '', nota_fiscal_compra: '', observacoes: '' });
  };
  const editarPatrimonio = (p: Patrimonio) => {
    setFormPat({
      id: p.id, produto_id: produtoId, empresa_id: p.empresa_id, numero_patrimonio: p.numero_patrimonio, numero_serie: p.numero_serie || '',
      situacao: p.situacao, local: p.local || '', custo_aquisicao: p.custo_aquisicao, custoTxt: p.custo_aquisicao ? numeroParaMoedaBR(p.custo_aquisicao) : '',
      data_aquisicao: p.data_aquisicao || '', nota_fiscal_compra: p.nota_fiscal_compra || '', observacoes: p.observacoes || '',
    });
  };
  const salvarPatrimonio = async () => {
    if (!formPat) return;
    const custo = lerNumero(formPat.custoTxt);
    if (Number.isNaN(custo)) return toast('Custo inválido.', 'error');
    setSalvando(true);
    const { custoTxt: _ignorado, ...dados } = formPat;
    void _ignorado;
    const r = await salvarPatrimonioAction({ ...dados, custo_aquisicao: custo }, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar.', 'error');
    toast('Patrimônio salvo.', 'success'); setFormPat(null); setMudou(true); carregar();
  };
  const removerPatrimonio = async (p: Patrimonio) => {
    if (!(await confirmar({ title: 'Excluir patrimônio', danger: true, confirmLabel: 'Excluir', message: `Excluir o patrimônio ${p.numero_patrimonio}? Se a peça saiu de uso, prefira mudar a situação para Baixado.` }))) return;
    const r = await excluirPatrimonioAction(p.id, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro ao excluir.', 'error');
    setMudou(true); carregar();
  };

  const abrirLote = () => {
    if (!det) return;
    const prefixo = det.produto.codigo_formatado ? `${det.produto.codigo_formatado}-` : '';
    const usados = det.patrimonios.map(p => p.numero_patrimonio).filter(n => n.startsWith(prefixo)).map(n => Number(n.slice(prefixo.length))).filter(Number.isFinite);
    setLote({ empresa_id: det.empresas[0]?.id || 0, prefixo, inicio: String((usados.length ? Math.max(...usados) : 0) + 1), quantidade: '1', digitos: '3', local: '', custo: '', data: '', nf: '' });
  };
  const confirmarLote = async () => {
    if (!lote) return;
    const custo = lerNumero(lote.custo);
    if (Number.isNaN(custo)) return toast('Custo inválido.', 'error');
    setSalvando(true);
    const r = await gerarPatrimoniosLoteAction({
      produto_id: produtoId, empresa_id: lote.empresa_id, prefixo: lote.prefixo, inicio: Number(lote.inicio), quantidade: Number(lote.quantidade),
      digitos: Number(lote.digitos), local: lote.local, custo_aquisicao: custo, data_aquisicao: lote.data || null, nota_fiscal_compra: lote.nf,
    }, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao gerar.', 'error');
    toast(`${r.info.gerados} patrimônio(s) gerados.`, 'success'); setLote(null); setMudou(true); carregar();
  };

  const imprimirEtiquetas = async () => {
    if (!det) return;
    const alvo = det.patrimonios.filter(p => (selPat.size ? selPat.has(p.id) : p.situacao === 'ATIVO' || p.situacao === 'MANUTENCAO'));
    if (!alvo.length) return toast('Nenhum patrimônio para imprimir.', 'info');
    const resp = await pedir({ title: 'Etiquetas (A4 3×8)', message: `Imprimir ${alvo.length} etiqueta(s). Em qual posição da folha começar? (1 a 24 — útil para aproveitar folha já usada)`, defaultValue: '1' });
    if (resp === null) return;
    const inicio = Math.min(24, Math.max(1, Number(resp) || 1)) - 1;
    try {
      const bytes = await gerarEtiquetasPatrimonioPdf(alvo.map(p => ({
        qr: p.qr_code || `PAT-${p.empresa_id}-${p.numero_patrimonio}`, numero: p.numero_patrimonio,
        produto: det.produto.nome_item || '', empresa: nomeEmpresa(p.empresa_id), serie: p.numero_serie,
      })), inicio);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e: any) {
      toast(`Erro ao gerar etiquetas: ${e.message}`, 'error');
    }
  };

  const salvarKit = async () => {
    setSalvando(true);
    const r = await salvarKitAction(produtoId, kit.map(k => ({ componente_produto_id: k.componente_produto_id, quantidade: k.quantidade, opcional: k.opcional })), accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao salvar o kit.', 'error');
    toast('Kit salvo.', 'success'); setMudou(true); carregar();
  };

  const fechar = async () => {
    if (kitAlterado && !(await confirmar({ title: 'Kit não salvo', message: 'A composição do kit foi alterada e não foi salva. Fechar mesmo assim?', confirmLabel: 'Fechar', danger: true }))) return;
    onFechar(mudou);
  };

  const inputCls = cls.input;
  const labelCls = cls.rotulo;
const p = det?.produto;
  const patsVisiveis = (det?.patrimonios || []).filter(x => !filtroSituacao || x.situacao === filtroSituacao);

  return (
    <Modal open onClose={fechar} maxWidthClassName="max-w-5xl" title={p ? `${p.codigo_formatado ? p.codigo_formatado + ' · ' : ''}${p.nome_item}` : 'Carregando...'}>
      {!det ? (
        <p className="text-sm text-subtle py-6 text-center">Carregando...</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1 border-b border-line -mt-2">
            {([['config', 'Configuração'], ['saldos', `Saldos${controle === 'QUANTIDADE' ? '' : ' (não usado)'}`], ['patrimonios', `Patrimônios (${det.patrimonios.length})`], ['kit', `Kit${det.kit.length ? ` (${det.kit.length})` : ''}`]] as [Aba, string][]).map(([k, rot]) => (
              <button key={k} onClick={() => setAba(k)}
                className={`px-4 py-2 text-[11px] font-semibold border-b-2 -mb-px ${aba === k ? 'border-accent text-title' : 'border-transparent text-subtle hover:text-muted'}`}>{rot}</button>
            ))}
          </div>

          {/* ---------------- CONFIGURAÇÃO ---------------- */}
          {aba === 'config' && (
            <div className="space-y-5">
              <p className="text-xs text-muted">{[p.categoria_nome, p.sub_categoria_nome, p.marca_nome, p.unidade].filter(Boolean).join(' · ')}
                {p.valor_indenizacao ? ` · Indenização ${formatarMoeda(p.valor_indenizacao)}` : ''}{p.custo_reposicao ? ` · Custo de reposição ${formatarMoeda(p.custo_reposicao)}` : ''}</p>
              <div>
                <label className={labelCls}>Como controlar este equipamento</label>
                <div className="grid md:grid-cols-2 gap-3">
                  {([
                    ['INDIVIDUAL', 'Por patrimônio (peça a peça)', 'Cada unidade tem número de patrimônio, série e etiqueta QR. A reserva escolhe peças específicas e o sistema impede a mesma peça em dois eventos ao mesmo tempo. Indicado para itens caros: processadoras, mesas, moving heads, notebooks, TVs.'],
                    ['QUANTIDADE', 'Por quantidade (saldo)', 'Só importa quantas unidades existem por empresa/local. Indicado para itens de volume: cabos, gabinetes de LED, estrutura, acessórios.'],
                  ] as [ControleLocacao, string, string][]).map(([v, t, d]) => (
                    <button key={v} type="button" onClick={() => setControle(v)}
                      className={`text-left p-4 rounded-lg border-2 ${controle === v ? 'border-accent bg-blue-50' : 'border-line'}`}>
                      <p className="text-sm font-semibold text-title">{t}</p>
                      <p className="text-[11px] text-muted mt-1">{d}</p>
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 max-w-md">
                <div>
                  <label className={labelCls}>Dias de preparo</label>
                  <input value={preparo} onChange={e => setPreparo(e.target.value.replace(/\D/g, ''))} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Dias de retorno</label>
                  <input value={retorno} onChange={e => setRetorno(e.target.value.replace(/\D/g, ''))} className={inputCls} />
                </div>
              </div>
              <p className="text-[11px] text-subtle -mt-3">Dias que o item fica preso na agenda antes da saída (teste, configuração) e depois do retorno (conferência, limpeza). Não entram no preço.</p>
              {(temLed || /LED/i.test(`${p.categoria_nome || ''} ${p.sub_categoria_nome || ''}`)) && (
                <div className="border border-blue-100 bg-blue-50/40 rounded-lg p-4 space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-title ">Ficha técnica do painel de LED</p>
                    <p className="text-[11px] text-muted">Com isto, a ficha de reserva pede largura × altura do painel, calcula m², gabinetes, pixel map, peso e consumo, e a proposta mostra a ficha técnica com o desenho do painel.</p>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    {([['pitch_mm', 'Pitch (mm)', 'ex.: 2,6'], ['gl', 'Gabinete largura (cm)', '50'], ['ga', 'Gabinete altura (cm)', '50'], ['rl', 'Resolução larg. (px)', '192'],
                      ['ra', 'Resolução alt. (px)', '192'], ['peso', 'Peso por gabinete (kg)', '9'], ['consumo', 'Consumo por gabinete (W)', '150']] as [string, string, string][]).map(([k, rot, ph]) => (
                      <div key={k}><label className={labelCls}>{rot}</label><input value={led[k] || ''} placeholder={ph} inputMode="decimal" onChange={e => setLed(x => ({ ...x, [k]: e.target.value }))} className={inputCls} /></div>
                    ))}
                  </div>
                  <div><label className={labelCls}>Descrição técnica (aparece na proposta)</label><input value={led.desc || ''} placeholder="Ex.: INDOOR SMD · gabinete slim · refresh 3840Hz · player para vídeo em looping incluso" onChange={e => setLed(x => ({ ...x, desc: e.target.value }))} className={inputCls} /></div>
                  <div className="flex justify-end gap-2">
                    {temLed && <button onClick={() => salvarLed(true)} disabled={salvando} className={botaoCls('secundario', 'sm')}>Remover</button>}
                    <button onClick={() => salvarLed()} disabled={salvando} className={botaoCls('primario', 'sm')}>Salvar ficha técnica</button>
                  </div>
                </div>
              )}
              <div className="flex justify-end">
                <button onClick={salvarConfig} disabled={salvando} className={botaoCls('primario', 'sm')}>
                  {salvando ? 'Salvando...' : 'Salvar configuração'}
                </button>
              </div>
            </div>
          )}

          {/* ---------------- SALDOS ---------------- */}
          {aba === 'saldos' && (
            <div className="space-y-4">
              {controle === 'INDIVIDUAL' && (
                <p className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-3">Este produto é controlado por patrimônio — a disponibilidade conta as peças da aba Patrimônios, não estes saldos.</p>
              )}
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Empresa</th><th className={tab.th}>Local</th><th className={`${tab.th} text-right`}>Total</th><th className={`${tab.th} text-right`}>Em manutenção</th><th className={tab.th}>Observação</th><th className={tab.th}></th>
                  </tr>
                </thead>
                <tbody>
                  {det.saldos.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-subtle">Sem saldo cadastrado.</td></tr>}
                  {det.saldos.map(s => {
                    const e = edicaoSaldo[s.id] || { total: '', manut: '', obs: '' };
                    return (
                      <tr key={s.id} className={tab.linha}>
                        <td className="px-3 py-2"><span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${corSeloEmpresa(s.empresa_id)}`}>{nomeEmpresa(s.empresa_id)}</span></td>
                        <td className="px-3 py-2 font-semibold">{s.local}</td>
                        <td className="p-1"><input value={e.total} onChange={ev => setEdicaoSaldo(m => ({ ...m, [s.id]: { ...e, total: ev.target.value } }))} className="w-24 border border-line rounded px-2 py-1 text-right" /></td>
                        <td className="p-1"><input value={e.manut} onChange={ev => setEdicaoSaldo(m => ({ ...m, [s.id]: { ...e, manut: ev.target.value } }))} className="w-24 border border-line rounded px-2 py-1 text-right" /></td>
                        <td className="p-1"><input value={e.obs} onChange={ev => setEdicaoSaldo(m => ({ ...m, [s.id]: { ...e, obs: ev.target.value } }))} className="w-full border border-line rounded px-2 py-1" /></td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button onClick={() => salvarSaldoExistente(s)} className="text-[12px] font-medium text-accent hover:underline mr-3">Salvar</button>
                          <button onClick={() => removerSaldo(s)} className="text-[12px] font-medium text-red-500 hover:underline">Excluir</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="bg-surface-alt border border-line rounded-lg p-4">
                <p className="text-[12px] font-medium text-muted mb-2">Adicionar saldo em outro local</p>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
                  {det.empresas.length > 1 ? (
                    <select value={novoSaldo.empresa_id} onChange={e => setNovoSaldo({ ...novoSaldo, empresa_id: Number(e.target.value) })} className={inputCls}>
                      {det.empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                    </select>
                  ) : <div className="text-xs font-semibold text-title py-2">{det.empresas[0]?.nome}</div>}
                  <input value={novoSaldo.local} onChange={e => setNovoSaldo({ ...novoSaldo, local: e.target.value })} placeholder="Local" className={inputCls} />
                  <input value={novoSaldo.total} onChange={e => setNovoSaldo({ ...novoSaldo, total: e.target.value })} placeholder="Total" className={inputCls} />
                  <input value={novoSaldo.manut} onChange={e => setNovoSaldo({ ...novoSaldo, manut: e.target.value })} placeholder="Manutenção" className={inputCls} />
                  <button onClick={adicionarSaldo} className={botaoCls('primario', 'sm')}>Adicionar</button>
                </div>
              </div>
            </div>
          )}

          {/* ---------------- PATRIMÔNIOS ---------------- */}
          {aba === 'patrimonios' && (
            <div className="space-y-4">
              {controle === 'QUANTIDADE' && (
                <p className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-3">Este produto é controlado por quantidade — os patrimônios ficam registrados, mas a disponibilidade usa o saldo. Mude na aba Configuração para controlar peça a peça.</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={novoPatrimonio} className={botaoCls('primario', 'sm')}>+ Patrimônio</button>
                <button onClick={abrirLote} className={botaoCls('secundario', 'sm')}>Gerar em lote</button>
                <button onClick={imprimirEtiquetas} className={botaoCls('secundario', 'sm')}><Icone emoji="🏷" /> Etiquetas{selPat.size ? ` (${selPat.size})` : ''}</button>
                <select value={filtroSituacao} onChange={e => setFiltroSituacao(e.target.value as any)} className="text-[13px] ml-auto h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">Todas as situações</option>
                  {SITUACOES.map(s => <option key={s.v} value={s.v}>{s.rot}</option>)}
                </select>
              </div>

              {formPat && (
                <div className="bg-surface-alt border border-accent/30 rounded-lg p-4 space-y-3">
                  <p className="text-[12px] font-medium text-muted">{formPat.id ? 'Editar patrimônio' : 'Novo patrimônio'}</p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {det.empresas.length > 1 && (
                      <div>
                        <label className={labelCls}>Empresa</label>
                        <select value={formPat.empresa_id} onChange={e => setFormPat({ ...formPat, empresa_id: Number(e.target.value) })} className={inputCls}>
                          {det.empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                        </select>
                      </div>
                    )}
                    <div><label className={labelCls}>Nº patrimônio</label><input value={formPat.numero_patrimonio} onChange={e => setFormPat({ ...formPat, numero_patrimonio: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>Nº de série</label><input value={formPat.numero_serie || ''} onChange={e => setFormPat({ ...formPat, numero_serie: e.target.value })} className={inputCls} /></div>
                    <div>
                      <label className={labelCls}>Situação</label>
                      <select value={formPat.situacao} onChange={e => setFormPat({ ...formPat, situacao: e.target.value as SituacaoPatrimonio })} className={inputCls}>
                        {SITUACOES.map(s => <option key={s.v} value={s.v}>{s.rot}</option>)}
                      </select>
                    </div>
                    <div><label className={labelCls}>Local</label><input value={formPat.local || ''} onChange={e => setFormPat({ ...formPat, local: e.target.value })} placeholder="PRINCIPAL" className={inputCls} /></div>
                    <div><label className={labelCls}>Custo de aquisição</label><input placeholder="0,00" value={formPat.custoTxt} onChange={e => setFormPat({ ...formPat, custoTxt: mascaraMoedaBR(e.target.value) })} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
                    <div><label className={labelCls}>Data de aquisição</label><input type="date" value={formPat.data_aquisicao || ''} onChange={e => setFormPat({ ...formPat, data_aquisicao: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>NF de compra</label><input value={formPat.nota_fiscal_compra || ''} onChange={e => setFormPat({ ...formPat, nota_fiscal_compra: e.target.value })} className={inputCls} /></div>
                  </div>
                  <div><label className={labelCls}>Observações</label><input value={formPat.observacoes || ''} onChange={e => setFormPat({ ...formPat, observacoes: e.target.value })} className={inputCls} /></div>
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setFormPat(null)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
                    <button onClick={salvarPatrimonio} disabled={salvando} className={botaoCls('primario', 'sm')}>{salvando ? 'Salvando...' : 'Salvar'}</button>
                  </div>
                </div>
              )}

              {lote && (
                <div className="bg-surface-alt border border-accent/30 rounded-lg p-4 space-y-3">
                  <p className="text-[12px] font-medium text-muted">Gerar patrimônios em sequência</p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {det.empresas.length > 1 && (
                      <div>
                        <label className={labelCls}>Empresa</label>
                        <select value={lote.empresa_id} onChange={e => setLote({ ...lote, empresa_id: Number(e.target.value) })} className={inputCls}>
                          {det.empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                        </select>
                      </div>
                    )}
                    <div><label className={labelCls}>Prefixo</label><input value={lote.prefixo} onChange={e => setLote({ ...lote, prefixo: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>Nº inicial</label><input value={lote.inicio} onChange={e => setLote({ ...lote, inicio: e.target.value.replace(/\D/g, '') })} className={inputCls} /></div>
                    <div><label className={labelCls}>Quantidade</label><input value={lote.quantidade} onChange={e => setLote({ ...lote, quantidade: e.target.value.replace(/\D/g, '') })} className={inputCls} /></div>
                    <div><label className={labelCls}>Dígitos</label><input value={lote.digitos} onChange={e => setLote({ ...lote, digitos: e.target.value.replace(/\D/g, '') })} className={inputCls} /></div>
                    <div><label className={labelCls}>Local</label><input value={lote.local} onChange={e => setLote({ ...lote, local: e.target.value })} placeholder="PRINCIPAL" className={inputCls} /></div>
                    <div><label className={labelCls}>Custo unitário</label><input placeholder="0,00" value={lote.custo} onChange={e => setLote({ ...lote, custo: mascaraMoedaBR(e.target.value) })} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
                    <div><label className={labelCls}>Data de aquisição</label><input type="date" value={lote.data} onChange={e => setLote({ ...lote, data: e.target.value })} className={inputCls} /></div>
                    <div><label className={labelCls}>NF de compra</label><input value={lote.nf} onChange={e => setLote({ ...lote, nf: e.target.value })} className={inputCls} /></div>
                  </div>
                  {(() => {
                    const q = Number(lote.quantidade) || 0, i = Number(lote.inicio) || 0, d = Math.min(8, Math.max(1, Number(lote.digitos) || 3));
                    const n = (k: number) => `${lote.prefixo.toUpperCase()}${String(k).padStart(d, '0')}`;
                    return q > 0 ? <p className="text-xs text-muted">Vai gerar <strong>{n(i)}</strong>{q > 1 && <> até <strong>{n(i + q - 1)}</strong></>} ({q} peça{q > 1 ? 's' : ''}).</p> : null;
                  })()}
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setLote(null)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
                    <button onClick={confirmarLote} disabled={salvando} className={botaoCls('primario', 'sm')}>{salvando ? 'Gerando...' : 'Gerar'}</button>
                  </div>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={`${tab.th} w-6`}>
                        <input type="checkbox" checked={patsVisiveis.length > 0 && patsVisiveis.every(x => selPat.has(x.id))}
                          onChange={e => setSelPat(e.target.checked ? new Set(patsVisiveis.map(x => x.id)) : new Set())} />
                      </th>
                      <th className={tab.th}>Patrimônio</th><th className={tab.th}>Série</th><th className={tab.th}>Empresa</th><th className={tab.th}>Situação</th>
                      <th className={tab.th}>Local</th><th className={`${tab.th} text-right`}>Custo</th><th className={tab.th}>Aquisição</th><th className={tab.th}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {patsVisiveis.length === 0 && <tr><td colSpan={9} className="p-4 text-center text-subtle">Nenhum patrimônio{filtroSituacao ? ' nesta situação' : ''}.</td></tr>}
                    {patsVisiveis.map(x => (
                      <tr key={x.id} className={tab.linha}>
                        <td className="px-3 py-2"><input type="checkbox" checked={selPat.has(x.id)} onChange={e => setSelPat(prev => { const s = new Set(prev); if (e.target.checked) s.add(x.id); else s.delete(x.id); return s; })} /></td>
                        <td className="px-3 py-2 font-semibold text-title">{x.numero_patrimonio}{x.p2s_oid && <span className="block text-[12px] text-subtle font-medium">do P2S</span>}</td>
                        <td className="px-3 py-2">{x.numero_serie || '—'}</td>
                        <td className="px-3 py-2"><span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${corSeloEmpresa(x.empresa_id)}`}>{nomeEmpresa(x.empresa_id)}</span></td>
                        <td className="px-3 py-2"><span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${corSituacao(x.situacao)}`}>{rotSituacao(x.situacao)}</span></td>
                        <td className="px-3 py-2">{x.local || '—'}</td>
                        <td className="px-3 py-2 text-right">{x.custo_aquisicao ? formatarMoeda(x.custo_aquisicao) : '—'}</td>
                        <td className="px-3 py-2">{x.data_aquisicao ? formatarDataBR(x.data_aquisicao) : '—'}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button onClick={() => editarPatrimonio(x)} className="text-[12px] font-medium text-accent hover:underline mr-3">Editar</button>
                          <button onClick={() => removerPatrimonio(x)} className="text-[12px] font-medium text-red-500 hover:underline">Excluir</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-subtle">Etiquetas: sem seleção, imprime todas as peças ativas e em manutenção. O QR leva o código da peça (ex.: PAT-12-0001) para a expedição dar saída e retorno peça a peça.</p>
            </div>
          )}

          {/* ---------------- KIT ---------------- */}
          {aba === 'kit' && (
            <div className="space-y-4">
              <p className="text-xs text-muted">Se este produto é um <strong>kit</strong>, liste os componentes. Reservar 1 kit reserva a quantidade de cada componente — a disponibilidade do kit é limitada pelo componente mais escasso.</p>
              {det.usadoEmKits.length > 0 && (
                <p className="text-xs bg-violet-50 border border-violet-200 text-violet-800 rounded-lg p-3">
                  Componente de: {det.usadoEmKits.map(k => `${k.nome} (${fmtQtd(k.quantidade)}×)`).join(' · ')}
                </p>
              )}
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Componente</th><th className={`${tab.th} text-right`}>Qtd por kit</th><th className={`${tab.th} text-center`}>Opcional</th><th className={tab.th}></th>
                  </tr>
                </thead>
                <tbody>
                  {kit.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-subtle">Sem componentes — este produto não é kit.</td></tr>}
                  {kit.map((k, idx) => (
                    <tr key={k.componente_produto_id} className={tab.linha}>
                      <td className="px-3 py-2"><p className="font-semibold text-title">{k.nome}</p><p className="text-[11px] text-subtle">{[k.codigo, k.unidade].filter(Boolean).join(' · ')}</p></td>
                      <td className="p-1 text-right">
                        <input value={String(k.quantidade).replace('.', ',')} onChange={e => { const v = lerNumero(e.target.value); setKit(prev => prev.map((x, i) => i === idx ? { ...x, quantidade: v && !Number.isNaN(v) ? v : 0 } : x)); setKitAlterado(true); }}
                          className="w-20 border border-line rounded px-2 py-1 text-right" />
                      </td>
                      <td className="px-3 py-2 text-center"><input type="checkbox" checked={k.opcional} onChange={e => { setKit(prev => prev.map((x, i) => i === idx ? { ...x, opcional: e.target.checked } : x)); setKitAlterado(true); }} /></td>
                      <td className="px-3 py-2 text-right"><button onClick={() => { setKit(prev => prev.filter((_, i) => i !== idx)); setKitAlterado(true); }} className="text-[12px] font-medium text-red-500 hover:underline">Remover</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <BuscaProdutoKit accessToken={accessToken} excluir={new Set([produtoId, ...kit.map(k => k.componente_produto_id)])}
                onEscolher={pr => { setKit(prev => [...prev, { componente_produto_id: pr.id, quantidade: 1, opcional: false, nome: pr.nome_item, codigo: pr.codigo_formatado, unidade: pr.unidade }]); setKitAlterado(true); }} />
              <div className="flex justify-end">
                <button onClick={salvarKit} disabled={!kitAlterado || salvando} className={botaoCls('primario', 'sm')}>
                  {salvando ? 'Salvando...' : 'Salvar kit'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

function BuscaProdutoKit({ accessToken, excluir, onEscolher }: { accessToken: string; excluir: Set<number>; onEscolher: (p: any) => void }) {
  const [texto, setTexto] = useState('');
  const [res, setRes] = useState<any[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    if (texto.trim().length < 2) { setRes([]); return; }
    const meu = ++seq.current;
    const t = setTimeout(async () => {
      const r = await buscarProdutosAction(texto.trim(), accessToken);
      if (meu === seq.current) setRes(r.ok ? r.info : []);
    }, 300);
    return () => clearTimeout(t);
  }, [texto, accessToken]);
  return (
    <div className="relative">
      <input value={texto} onChange={e => setTexto(e.target.value)} placeholder="+ Adicionar componente: buscar produto..."
        className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
      {res.length > 0 && (
        <div className="absolute z-10 left-0 right-0 mt-1 bg-surface border border-line rounded-lg shadow-lg max-h-56 overflow-y-auto">
          {res.filter(p => !excluir.has(p.id)).map(p => (
            <button key={p.id} type="button" onClick={() => { onEscolher(p); setTexto(''); setRes([]); }}
              className="w-full text-left px-3 py-2 hover:bg-canvas border-b border-line last:border-0">
              <p className="text-sm font-semibold text-title">{p.nome_item}</p>
              <p className="text-[11px] text-muted">{[p.codigo_formatado, p.unidade, p.categoria_nome].filter(Boolean).join(' · ')}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
