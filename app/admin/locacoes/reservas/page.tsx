"use client";

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import type { AcessoTela } from '../../../lib/locacao/acessoFichas';
import { listarFichasAction, listarSolicitacoesPortalAction, atualizarSolicitacaoPortalAction, converterSolicitacaoPortalAction, type StatusFicha } from './actions';
import Modal from '../../../components/ui/Modal';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR } from '../../../lib/formatadores';
import { STATUS_FICHA, numeroFicha } from './statusFicha';
import { hojeISO } from '../../../lib/locacao/datas';
import { rotuloStatusP2s } from '../../../lib/locacao/statusP2s';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// Orçamentos e Reservas — lista das Fichas de Reserva próprias (2026-11-16).
// 2026-12-18: sem os cartões de contagem e sem o botão "Importar do P2S"; o
// servidor filtra (situação, empresa, datas, busca) e manda 300 por vez.
// 2026-12-18 (2): sem filtro de origem; uma empresa por vez (Rentech padrão);
// coluna Estande / endereço no lugar da Empresa.

interface FichaLista {
  id: number; empresa_id: number; status: StatusFicha; modalidade: string; data_inicio: string; data_fim: string; data_emissao: string | null;
  valor_total: number; vendedor_nome: string | null; desconto_pendente?: boolean; validade_orcamento: string | null; updated_at: string;
  endereco_estande: string | null; local_entrega: string | null;
  cliente: string; evento_nome: string | null; p2s_numero: string | null; p2s_status: string | null; origem: 'SISTEMA' | 'P2S'; motivo_perda: string | null;
}
interface EmpresaOpcao { id: number; nome: string }

// "Todas" é o padrão: a ficha não some da lista quando muda de status (pedido do usuário 2026-11-17).
const GRUPOS: { chave: string; rotulo: string; status: StatusFicha[] }[] = [
  { chave: 'todas', rotulo: 'Todas as fichas', status: ['ORCAMENTO', 'ENVIADO', 'APROVADO', 'RESERVADA', 'EM_LOCACAO', 'FINALIZADA', 'PERDIDO', 'CANCELADA'] },
  { chave: 'abertos', rotulo: 'Orçamentos abertos', status: ['ORCAMENTO', 'ENVIADO', 'APROVADO'] },
  { chave: 'reservadas', rotulo: 'Reservadas', status: ['RESERVADA'] },
  { chave: 'locacao', rotulo: 'Em locação', status: ['EM_LOCACAO'] },
  { chave: 'encerradas', rotulo: 'Finalizadas', status: ['FINALIZADA'] },
  { chave: 'perdidas', rotulo: 'Perdidas / canceladas', status: ['PERDIDO', 'CANCELADA'] },
];


export default function ReservasPage() {
  const router = useRouter();
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [empresas, setEmpresas] = useState<EmpresaOpcao[]>([]);
  const [fichas, setFichas] = useState<FichaLista[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [grupo, setGrupo] = useState('todas');
  const POR_VEZ = 300;
  const [mostrando, setMostrando] = useState(POR_VEZ);
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  // busca por cliente e por evento (2026-12-18)
  const [buscaCliente, setBuscaCliente] = useState('');
  const [buscaEvento, setBuscaEvento] = useState('');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  // a 1ª carga escolhe a empresa padrão no servidor; a troca do estado não recarrega de novo
  const pularCarga = useRef(false);
  const [buscaAplicada, setBuscaAplicada] = useState({ cliente: '', evento: '' });
  const [total, setTotal] = useState(0);
  const [recarregar, setRecarregar] = useState(0);
  const [acesso, setAcesso] = useState<AcessoTela | null>(null);
  const [clientesCarteira, setClientesCarteira] = useState<number | null>(null);
  // pedidos de orçamento vindos do Portal do Cliente (/cliente)
  const [pedidos, setPedidos] = useState<any[]>([]);
  const [modalPedidos, setModalPedidos] = useState(false);
  const [empresaConversao, setEmpresaConversao] = useState<number>(0);

  // busca: espera a pessoa parar de digitar
  useEffect(() => {
    const t = setTimeout(() => {
      const nova = { cliente: buscaCliente.trim(), evento: buscaEvento.trim() };
      setBuscaAplicada(a => a.cliente === nova.cliente && a.evento === nova.evento ? a : nova);
      setMostrando(POR_VEZ);
    }, 400);
    return () => clearTimeout(t);
  }, [buscaCliente, buscaEvento]);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    if (pularCarga.current) { pularCarga.current = false; return; }
    let vivo = true;
    (async () => {
      setCarregando(true);
      const r = await listarFichasAction(accessToken, {
        status: GRUPOS.find(g => g.chave === grupo)?.status || [], empresaId: filtroEmpresa, de, ate, cliente: buscaAplicada.cliente, evento: buscaAplicada.evento, limite: mostrando,
      });
      if (!vivo) return;
      if (r.ok) {
        if (filtroEmpresa === null && r.info.empresaId) { pularCarga.current = true; setFiltroEmpresa(r.info.empresaId); }
        setEmpresas(r.info.empresas); setFichas(r.info.fichas); setTotal(r.info.total ?? r.info.fichas.length); setEmpresaConversao(e => e || r.info.empresas[0]?.id || 0);
        setAcesso(r.info.acesso || null); setClientesCarteira(r.info.clientesCarteira ?? null);
      } else toast(r.erro || 'Erro ao carregar.', 'error');
      setCarregando(false);
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, recarregar, grupo, filtroEmpresa, de, ate, buscaAplicada, mostrando]);

  // pedidos do Portal do Cliente: só na abertura e depois de atender um
  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    listarSolicitacoesPortalAction(accessToken).then(rp => { if (rp.ok) setPedidos(rp.info); });
  }, [authLoading, acessoNegado, erro, accessToken, recarregar]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Orçamentos e Reservas." voltarPara="/admin/locacoes" />;

  const hoje = hojeISO();
  // com texto na busca, o servidor procura em TODAS as situações
  const buscando = !!(buscaAplicada.cliente || buscaAplicada.evento);
  const visiveis = fichas;
  const somaVisiveis = visiveis.reduce((s, f) => s + Number(f.valor_total || 0), 0);

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Orçamentos e Reservas" descricao="Fichas de reserva próprias: orçamento com preço pela tabela, checagem de disponibilidade e reserva dos equipamentos." /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          {acesso?.escopo === 'CARTEIRA' && (
            <div className="bg-violet-50 border border-violet-200 rounded-xl p-4 text-xs text-violet-900">
              {acesso.vendedorId
                ? <><Icone emoji="👤" /> Mostrando só as fichas dos clientes da <strong>sua carteira</strong>{acesso.vendedorNome ? <> ({acesso.vendedorNome})</> : null}{clientesCarteira !== null ? <> — {clientesCarteira} cliente(s)</> : null}. Cliente novo (sem carteira) entra na sua carteira na primeira ficha.</>
                : <><Icone emoji="⚠" /> Seu usuário não está ligado a um vendedor, por isso nenhuma ficha aparece. Peça ao Administrador: Parâmetros → Permissões → seu usuário → Locação.</>}
            </div>
          )}

          {pedidos.length > 0 && (
            <button onClick={() => setModalPedidos(true)} className="w-full text-left bg-emerald-50 border border-emerald-300 rounded-xl p-4 flex justify-between items-center gap-3 hover:bg-emerald-100">
              <span className="text-sm text-emerald-900"><Icone emoji="📨" /> <strong>{pedidos.length} pedido(s) de orçamento</strong> do Portal do Cliente aguardando atendimento{pedidos.filter(p => p.status === 'NOVA').length ? ` (${pedidos.filter(p => p.status === 'NOVA').length} novo(s))` : ''}.</span>
              <span className="text-[11px] font-semibold text-emerald-700">Ver pedidos →</span>
            </button>
          )}

          <div className="bg-surface rounded-xl border border-line shadow-sm p-4 md:p-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
              <h2 className="text-base font-semibold text-title">{buscando ? 'Busca em todas as situações' : GRUPOS.find(g => g.chave === grupo)?.rotulo}</h2>
              {acesso?.podeCriar && <button onClick={() => router.push('/admin/locacoes/reservas/nova')}
                className={botaoCls('primario', 'sm')}>+ Novo orçamento</button>}
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-4">
              <select value={grupo} onChange={e => { setGrupo(e.target.value); setMostrando(POR_VEZ); }} disabled={buscando} title={buscando ? 'Com busca, procura em todas as situações' : ''}
                className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                {GRUPOS.map(g => <option key={g.chave} value={g.chave}>{g.rotulo}</option>)}
              </select>
              <input value={buscaCliente} onChange={e => setBuscaCliente(e.target.value)} placeholder="🔍 Buscar cliente…"
                className="text-[13px] w-56 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15" />
              <input value={buscaEvento} onChange={e => setBuscaEvento(e.target.value)} placeholder="🔍 Buscar evento…"
                className="text-[13px] w-56 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15" />
              <label className="text-[12px] font-medium text-muted">Evento entre</label>
              <input type="date" value={de} onChange={e => { setDe(e.target.value); setMostrando(POR_VEZ); }} className="border border-line-strong rounded-lg px-2 py-1.5 text-xs" />
              <span className="text-xs text-subtle">e</span>
              <input type="date" value={ate} onChange={e => { setAte(e.target.value); setMostrando(POR_VEZ); }} className="border border-line-strong rounded-lg px-2 py-1.5 text-xs" />
              {empresas.length > 1 ? (
                <select value={filtroEmpresa ?? ''} onChange={e => { setFiltroEmpresa(Number(e.target.value)); setMostrando(POR_VEZ); }}
                  className={`border-2 border-current rounded-lg px-2 py-1.5 text-xs font-semibold ${corSeloEmpresa(filtroEmpresa)}`}>
                  {filtroEmpresa === null && <option value="">Carregando…</option>}
                  {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              ) : empresas[0] ? <span className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${corSeloEmpresa(empresas[0].id)}`}>{empresas[0].nome}</span> : null}
            </div>

            {carregando && !visiveis.length ? (
              <p className="text-sm text-subtle py-6 text-center">Carregando...</p>
            ) : visiveis.length === 0 ? (
              <div className="text-center py-10">
                <p className="text-sm text-muted font-medium">Nenhuma ficha aqui.</p>
                {!buscando && grupo === 'todas' && !de && !ate && <p className="text-xs text-subtle mt-1">Comece com <strong>+ Novo orçamento</strong>.</p>}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={tab.th}>Ficha</th><th className={tab.th}>Cliente / Evento</th><th className={tab.th}>Período</th>
                      <th className={tab.th}>Status</th><th className={tab.th}>Estande / endereço</th><th className={tab.th}>Vendedor</th><th className={`${tab.th} text-right`}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visiveis.map(f => {
                      const vencido = (f.status === 'ORCAMENTO' || f.status === 'ENVIADO') && f.validade_orcamento && f.validade_orcamento < hoje;
                      return (
                        <tr key={f.id} onClick={() => router.push(`/admin/locacoes/reservas/${f.id}`)} className="border-b border-surface-muted hover:bg-surface-alt cursor-pointer">
                          <td className="px-3 py-2 font-semibold text-title whitespace-nowrap">{f.origem === 'P2S' ? <><span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 mr-1">P2S</span>{f.p2s_numero}</> : numeroFicha(f.id)}{f.origem === 'P2S' && <span className="block text-[11px] text-subtle font-semibold">{numeroFicha(f.id)}</span>}{f.data_emissao && <span className="block text-[11px] font-normal text-subtle">emitida {formatarDataBR(f.data_emissao)}</span>}</td>
                          <td className="px-3 py-2 min-w-[220px]">
                            <p className="font-semibold text-title">{f.cliente}</p>
                            {f.evento_nome && <p className="text-[11px] text-muted">{f.evento_nome}</p>}
                            {f.motivo_perda && <p className="text-[11px] text-red-500">{f.motivo_perda}</p>}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">{formatarDataBR(f.data_inicio)} a {formatarDataBR(f.data_fim)}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS_FICHA[f.status]?.cls}`}>{STATUS_FICHA[f.status]?.rotulo || f.status}</span>
                            {f.origem === 'P2S' && f.p2s_status && ['DR', 'PR', 'SB'].includes(f.p2s_status) && <span className="block text-[11px] text-orange-700 font-semibold mt-0.5">P2S: {rotuloStatusP2s(f.p2s_status)}</span>}
                            {vencido && <span className="block text-[11px] text-amber-600 font-semibold mt-0.5">validade vencida</span>}
                            {f.desconto_pendente && <span className="block text-[11px] text-amber-700 font-semibold mt-0.5"><Icone emoji="⏳" /> desconto a aprovar</span>}
                          </td>
                          <td className="px-3 py-2 min-w-[160px]">
                            {f.endereco_estande ? <p className="font-semibold text-title">{f.endereco_estande}</p> : null}
                            {f.local_entrega ? <p className="text-[11px] text-muted">{f.local_entrega}</p> : null}
                            {!f.endereco_estande && !f.local_entrega ? <span className="text-subtle">—</span> : null}
                          </td>
                          <td className="px-3 py-2 text-muted">{f.vendedor_nome || '—'}</td>
                          <td className="px-3 py-2 text-right font-semibold text-title whitespace-nowrap">{formatarMoeda(Number(f.valor_total || 0))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {total > visiveis.length && (
                  <div className="text-center mt-3">
                    <button disabled={carregando} onClick={() => setMostrando(n => n + POR_VEZ)} className={botaoCls('secundario', 'sm')}>
                      {carregando ? 'Carregando...' : `Mostrar mais (${total - visiveis.length} restantes)`}
                    </button>
                  </div>
                )}
                <p className="text-[11px] text-subtle mt-3">{total} ficha(s){total > visiveis.length ? ` · mostrando ${visiveis.length}` : ''} · {formatarMoeda(somaVisiveis)}{total > visiveis.length ? ' nas exibidas' : ''} · selo P2S = ficha importada do P2S, só leitura</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <Modal open={modalPedidos} onClose={() => setModalPedidos(false)} title="Pedidos do Portal do Cliente" maxWidthClassName="max-w-3xl">
        {empresas.length > 1 && (
          <label className="flex items-center gap-2 text-xs font-semibold text-muted">Converter na empresa:
            <select value={empresaConversao} onChange={e => setEmpresaConversao(Number(e.target.value))} className="border border-line-strong rounded-lg px-2 py-1 text-xs">{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select>
          </label>
        )}
        {pedidos.length === 0 && <p className="text-sm text-subtle">Nenhum pedido pendente.</p>}
        <div className="space-y-3">
          {pedidos.map(p => (
            <div key={p.id} className="border border-line rounded-lg p-3 space-y-1">
              <div className="flex justify-between items-start gap-2">
                <div>
                  <p className="font-semibold text-title">{p.cliente_nome} <span className="text-[11px] text-subtle">#{p.id} · {new Date(p.criado_em).toLocaleString('pt-BR')}</span></p>
                  <p className="text-xs text-muted">{[p.contato_nome, p.email, p.contato_telefone].filter(Boolean).join(' · ')}</p>
                </div>
                <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${p.status === 'NOVA' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-blue-50 text-blue-700 ring-blue-200'}`}>{p.status === 'NOVA' ? 'Novo' : 'Em atendimento'}</span>
              </div>
              <p className="text-xs"><strong>{p.evento || 'Evento não informado'}</strong>{p.local ? ` · ${p.local}` : ''} · {p.data_inicio ? formatarDataBR(p.data_inicio) : '?'} a {p.data_fim ? formatarDataBR(p.data_fim) : '?'}</p>
              <p className="text-xs whitespace-pre-line bg-surface-alt rounded-lg p-2">{p.itens}</p>
              {p.observacoes && <p className="text-xs text-muted whitespace-pre-line">{p.observacoes}</p>}
              <div className="flex flex-wrap gap-2 pt-1">
                <button onClick={async () => { const r = await converterSolicitacaoPortalAction(p.id, empresaConversao, accessToken); if (!r.ok) return toast(r.erro || 'Erro.', 'error'); router.push(`/admin/locacoes/reservas/${r.info.id}`); }}
                  className={botaoCls('primario', 'sm')}>Converter em orçamento</button>
                {p.status === 'NOVA' && <button onClick={async () => { await atualizarSolicitacaoPortalAction(p.id, 'EM_ATENDIMENTO', accessToken); setRecarregar(x => x + 1); }} className={botaoCls('secundario', 'sm')}>Em atendimento</button>}
                <button onClick={async () => { await atualizarSolicitacaoPortalAction(p.id, 'DESCARTADA', accessToken); setRecarregar(x => x + 1); }} className={botaoCls('secundario', 'sm')}>Descartar</button>
              </div>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
