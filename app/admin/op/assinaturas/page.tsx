"use client";

import { useState, useEffect, useMemo } from 'react';
import { Analytics } from "@vercel/analytics/next";
import { useAcessoRota } from '../useAcessoRota';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import {
  listarAssinaturasOPAction, enviarAssinaturaOPAction, consultarAssinaturaOPAction,
  atualizarTodasAssinaturasOPAction, baixarAssinadoOPAction,
} from '../actions-assinatura';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { formatarMoeda } from '../../../lib/formatadores';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

interface ControleAssinatura {
  status: string;
  link_assinatura: string | null;
  sandbox: boolean;
  enviado_em: string | null;
  visualizado_em: string | null;
  assinado_em: string | null;
}

interface OPComAssinatura {
  id: string;
  numero_op: number;
  os_numero: string;
  os_cliente: string;
  empresa_id: number | null;
  empresa_recebedora: string;
  cpf_signatario: string | null;
  telefone_recebedora: string | null;
  total_geral: number;
  data_vencimento: string;
  recibo_url: string | null;
  assinatura: ControleAssinatura | null;
}

const dataHora = (iso: string | null) => iso ? new Date(iso).toLocaleString('pt-BR') : '—';


type StatusAssinatura = 'NAO_ENVIADO' | 'ENVIADO' | 'VISUALIZADO' | 'ASSINADO' | 'REJEITADO';

const STATUS_INFO: Record<StatusAssinatura, { label: string; cor: string; bg: string; icone: string }> = {
  NAO_ENVIADO: { label: 'Não enviado', cor: '#64748B', bg: '#F8FAFC', icone: '—' },
  ENVIADO:     { label: 'Enviado',     cor: '#4F46E5', bg: '#EEF2FF', icone: '📤' },
  VISUALIZADO: { label: 'Visualizado', cor: '#2563EB', bg: '#EFF6FF', icone: '👁' },
  ASSINADO:    { label: 'Assinado',    cor: '#16A34A', bg: '#F0FDF4', icone: '✅' },
  REJEITADO:   { label: 'Rejeitado',   cor: '#DC2626', bg: '#FEF2F2', icone: '✖' },
};

const statusDe = (op: OPComAssinatura): StatusAssinatura => (op.assinatura?.status as StatusAssinatura) || 'NAO_ENVIADO';
const dadosCompletos = (op: OPComAssinatura) =>
  (op.cpf_signatario || '').replace(/\D/g, '').length === 11 && (op.telefone_recebedora || '').replace(/\D/g, '').length >= 10;

export default function AssinaturasOPPage() {
  const { authLoading, acessoNegado, perfil } = useAcessoRota('/admin/op/assinaturas');
  const toast = useToast();
  const confirmar = useConfirm();

  const [loading, setLoading] = useState(true);
  const [ops, setOps] = useState<OPComAssinatura[]>([]);
  const [filtro, setFiltro] = useState<'TODOS' | StatusAssinatura>('TODOS');
  const [busca, setBusca] = useState('');
  const [sandbox, setSandbox] = useState(true);
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight): só quem é
  // literalmente "Administrador" (ehAdministradorGlobal) vê todas — Diretoria/
  // Gerência/demais ficam restritos ao vínculo em perfis_usuarios_empresas,
  // igual ao resto do sistema (mesmo padrão de /admin/op/responsavel).
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  const [enviando, setEnviando] = useState<string | null>(null);
  const [consultando, setConsultando] = useState<string | null>(null);
  const [atualizandoTodas, setAtualizandoTodas] = useState(false);
  const [baixando, setBaixando] = useState<string | null>(null);

  const carregar = async () => {
    if (!perfil) return;
    setLoading(true);
    try {
      const res = await listarAssinaturasOPAction({ accessToken: perfil.accessToken });
      if (!res.ok) throw new Error(res.erro);
      setOps(res.info.ops);
    } catch (e: any) {
      toast('Erro ao carregar OPs: ' + e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (!authLoading && perfil) carregar(); }, [authLoading, perfil]);

  useEffect(() => {
    if (!perfil) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(perfil!.permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', perfil!.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [perfil]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  // Se só existe uma empresa visível, trava o filtro nela.
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) {
      setFiltroEmpresa(empresasCatalogoVisivel[0].id);
    }
  }, [empresasCatalogoVisivel]);

  const enviar = async (op: OPComAssinatura) => {
    if (!perfil) return;
    if (!dadosCompletos(op)) {
      toast(`A OP #${op.numero_op} não tem CPF e/ou celular válidos do signatário. Edite a OP em "Minhas OPs" antes de enviar para assinatura.`, 'error');
      return;
    }
    if (!(await confirmar(`Enviar recibo da OP #${op.numero_op} para ${op.empresa_recebedora} assinar?\n\n` +
      (sandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : '⚠ MODO REAL: consome um documento do plano Autentique.')))) return;

    setEnviando(op.id);
    try {
      const res = await enviarAssinaturaOPAction({ opId: op.id, sandbox, accessToken: perfil.accessToken });
      if (!res.ok) throw new Error(res.erro);
      toast(`Recibo enviado para assinatura!${res.info?.link ? `\n\nLink: ${res.info.link}` : ''}`, 'success');
      carregar();
    } catch (e: any) {
      toast('Erro ao enviar: ' + e.message, 'error');
    } finally {
      setEnviando(null);
    }
  };

  const consultar = async (op: OPComAssinatura) => {
    if (!perfil) return;
    setConsultando(op.id);
    try {
      const res = await consultarAssinaturaOPAction({ opId: op.id, accessToken: perfil.accessToken });
      if (!res.ok) throw new Error(res.erro);
      carregar();
    } catch (e: any) {
      toast('Erro ao consultar status: ' + e.message, 'error');
    } finally {
      setConsultando(null);
    }
  };

  const atualizarTodas = async () => {
    if (!perfil) return;
    setAtualizandoTodas(true);
    try {
      const res = await atualizarTodasAssinaturasOPAction({ accessToken: perfil.accessToken });
      if (!res.ok) throw new Error(res.erro);
      const mudancasMsg = res.info?.mudancas?.length
        ? `\n\nMudanças:\n${res.info.mudancas.join('\n')}`
        : '\n\nNenhuma mudança de status desde a última consulta.';
      toast(`${res.info?.atualizados || 0} de ${res.info?.total || 0} envio(s) consultado(s).${mudancasMsg}`, 'success');
      carregar();
    } catch (e: any) {
      toast('Erro ao atualizar as assinaturas: ' + e.message, 'error');
    } finally {
      setAtualizandoTodas(false);
    }
  };

  const abrirAssinado = async (op: OPComAssinatura) => {
    if (!perfil) return;
    if (op.recibo_url) { window.open(op.recibo_url, '_blank', 'noopener,noreferrer'); return; }
    setBaixando(op.id);
    try {
      const res = await baixarAssinadoOPAction({ opId: op.id, accessToken: perfil.accessToken });
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) {
      toast('Erro ao abrir o documento assinado: ' + e.message, 'error');
    } finally {
      setBaixando(null);
    }
  };

  // OPs antigas (anteriores à coluna empresa_id) ficam com empresa_id nulo —
  // tratadas como visíveis independente do filtro, mesmo critério já usado
  // no resto do sistema (empresaPermitida em app/lib/serverAuth.ts).
  const opsDaEmpresa = useMemo(() =>
    !filtroEmpresa ? ops : ops.filter(op => op.empresa_id == null || op.empresa_id === filtroEmpresa),
    [ops, filtroEmpresa]);

  const filtradas = useMemo(() => {
    const porStatus = filtro === 'TODOS' ? opsDaEmpresa : opsDaEmpresa.filter(op => statusDe(op) === filtro);
    const termo = busca.toLowerCase().trim();
    if (!termo) return porStatus;
    return porStatus.filter(op => [
      String(op.numero_op), op.os_numero, op.os_cliente, op.empresa_recebedora,
    ].some(campo => (campo || '').toLowerCase().includes(termo)));
  }, [opsDaEmpresa, filtro, busca]);

  // Os cartões de contagem seguem a mesma empresa selecionada — senão o
  // "Total de OPs" mostraria um número maior que as linhas da tabela abaixo.
  const contagem = useMemo(() => {
    const c = { total: opsDaEmpresa.length, NAO_ENVIADO: 0, ENVIADO: 0, VISUALIZADO: 0, ASSINADO: 0, REJEITADO: 0 };
    opsDaEmpresa.forEach(op => { c[statusDe(op)]++; });
    return c;
  }, [opsDaEmpresa]);

  const pctAssinado = contagem.total > 0 ? Math.round((contagem.ASSINADO / contagem.total) * 100) : 0;

  if (authLoading) return <CarregandoPagina />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não tem permissão para acessar esta página." />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8 print:hidden">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Assinaturas de OP" descricao="Envio das OPs para assinatura e acompanhamento de quem já assinou." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full space-y-6">

        {/* Painel Superior de Ações */}
        <div className="bg-surface p-6 rounded-xl shadow-sm border border-line flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <p className="text-sm text-ink font-medium">{contagem.total} OP(s) • {pctAssinado}% assinada(s)</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
            <label className="flex items-center justify-center gap-2 text-[11px] font-medium cursor-pointer bg-surface-alt px-3 h-[42px] rounded-lg border border-line select-none min-w-[100px]">
              <input type="checkbox" checked={sandbox} onChange={e => setSandbox(e.target.checked)} className="accent-amber-600" />
              <span className={sandbox ? 'text-amber-600' : 'text-red-600'}>{sandbox ? <><Icone emoji="🧪" /> Teste</> : <><Icone emoji="⚠" /> Real</>}</span>
            </label>
            <button onClick={atualizarTodas} disabled={atualizandoTodas} className={botaoCls('primario', 'sm')}>
              {atualizandoTodas ? <><Icone emoji="⏳" /> Atualizando...</> : '↻ Atualizar Todas'}
            </button>
          </div>
        </div>

        {/* Grelha de Indicadores Operacionais */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          {[
            { k: 'total', lbl: 'Total de OPs', val: contagem.total, bg: 'border-t-navy' },
            { k: 'NAO_ENVIADO', lbl: 'Não Enviadas', val: contagem.NAO_ENVIADO, bg: 'border-t-muted' },
            { k: 'ENVIADO', lbl: 'Aguardando', val: contagem.ENVIADO + contagem.VISUALIZADO, bg: 'border-t-[#4F46E5]' },
            { k: 'ASSINADO', lbl: 'Assinadas', val: contagem.ASSINADO, bg: 'border-t-green-600' },
            { k: 'REJEITADO', lbl: 'Rejeitadas', val: contagem.REJEITADO, bg: 'border-t-red-600' },
          ].map(c => (
            <div key={c.k} className={`bg-surface rounded-xl shadow-sm border border-line border-t-4 ${c.bg} p-4 text-center`}>
              <p className="text-[12px] font-medium text-subtle mb-1">{c.lbl}</p>
              <p className="text-3xl font-bold text-title">{c.val}</p>
            </div>
          ))}
        </div>

        {/* Busca + Barra de Seleção de Filtros */}
        <div className="flex flex-col md:flex-row gap-3 md:items-center">
          <input
            type="text"
            placeholder="Busca livre (Nº OP, OS, Cliente, Favorecido)..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="w-full md:w-80 p-2.5 border border-line-strong rounded-lg text-sm font-semibold text-ink bg-surface focus:border-accent outline-none transition-all shadow-sm"
          />
          <select
            value={filtroEmpresa ?? ''}
            onChange={(e) => setFiltroEmpresa(e.target.value ? Number(e.target.value) : null)}
            disabled={empresasCatalogoVisivel.length <= 1}
            className="p-2.5 border border-line-strong rounded-lg text-sm font-semibold text-ink bg-surface focus:border-accent outline-none transition-all shadow-sm md:w-52 shrink-0 disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
            {empresasCatalogoVisivel.map((e) => (
              <option key={e.id} value={e.id}>{e.nome}</option>
            ))}
          </select>
          <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm gap-1 flex-wrap">
            {(['TODOS', 'NAO_ENVIADO', 'ENVIADO', 'VISUALIZADO', 'ASSINADO', 'REJEITADO'] as const).map(f => (
              <button key={f} onClick={() => setFiltro(f)} className={`px-4 py-2 text-[11px] font-bold rounded-lg transition-all ${filtro === f ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title hover:bg-surface-alt'}`}>
                {f === 'TODOS' ? 'Todos' : STATUS_INFO[f].label}
              </button>
            ))}
          </div>
        </div>

        {/* Tabela de Dados */}
        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
              Buscando registros...
            </div>
          ) : filtradas.length === 0 ? (
            <div className="p-16 text-center text-subtle font-semibold">
              {ops.length === 0 ? 'Nenhuma OP encontrada.' : busca ? 'Nenhuma OP encontrada para esta busca.' : 'Nenhuma OP com este status.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>OP / Favorecido</th>
                    <th className={`${tab.th} text-center w-36`}>Status</th>
                    <th className={tab.th}>Enviado em</th>
                    <th className={tab.th}>Assinado em</th>
                    <th className={`${tab.th} text-right`}>Valor</th>
                    <th className={`${tab.th} text-center w-48`}>Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-medium">
                  {filtradas.map(op => {
                    const status = statusDe(op);
                    const info = STATUS_INFO[status];
                    const completos = dadosCompletos(op);
                    return (
                      <tr key={op.id} className="hover:bg-surface-alt transition-colors">
                        <td className="p-4">
                          <span className="font-bold text-title text-sm block">OP #{op.numero_op} — {op.empresa_recebedora}</span>
                          <span className="text-[12px] text-subtle font-medium block mt-0.5">OS {op.os_numero || 'S/N'} — {op.os_cliente}</span>
                          {!completos && (
                            <span className="text-[11px] text-amber-600 font-bold block mt-0.5"><Icone emoji="⚠" /> CPF/celular do signatário incompletos — edite a OP</span>
                          )}
                          {op.assinatura?.sandbox && status !== 'NAO_ENVIADO' && (
                            <span className="mt-0.5 inline-block text-amber-600 font-bold bg-amber-50 px-1.5 py-0.5 rounded text-[11px]">Amb. teste</span>
                          )}
                        </td>
                        <td className="p-4 text-center">
                          <span className="text-[11px] font-medium px-3 py-1 rounded-full inline-flex items-center gap-1" style={{ color: info.cor, background: info.bg }}>
                            <Icone emoji={info?.icone} /> {info.label}
                          </span>
                        </td>
                        <td className="p-4 text-[11px] text-muted">{dataHora(op.assinatura?.enviado_em || null)}</td>
                        <td className="p-4 text-[11px] text-muted">{dataHora(op.assinatura?.assinado_em || null)}</td>
                        <td className="p-4 text-right text-[12px] font-bold text-title">{formatarMoeda(op.total_geral)}</td>
                        <td className="p-4 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {(status === 'NAO_ENVIADO' || status === 'REJEITADO') && (
                              <button onClick={() => enviar(op)} disabled={enviando !== null} title={!completos ? 'CPF/celular do signatário incompletos' : ''} className={botaoCls('secundario', 'sm')}>
                                {enviando === op.id ? '...' : <><Icone emoji="📤" /> Enviar</>}
                              </button>
                            )}
                            {status !== 'NAO_ENVIADO' && status !== 'ASSINADO' && status !== 'REJEITADO' && (
                              <button onClick={() => consultar(op)} disabled={consultando !== null} className={botaoCls('secundario', 'sm')}>
                                {consultando === op.id ? '...' : '↻ Consultar'}
                              </button>
                            )}
                            {op.assinatura?.link_assinatura && status !== 'ASSINADO' && (
                              <a href={op.assinatura.link_assinatura} target="_blank" rel="noopener noreferrer" className="text-[11px] font-medium text-indigo-600 hover:bg-indigo-50 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-surface transition-colors inline-block">
                                <Icone emoji="🔗" /> Link
                              </a>
                            )}
                            {status === 'ASSINADO' && (
                              <button onClick={() => abrirAssinado(op)} disabled={baixando !== null} className={botaoCls('secundario', 'sm')}>
                                {baixando === op.id ? '...' : <><Icone emoji="⬇" /> Obter PDF</>}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-[12px] text-subtle font-medium mt-2 text-center">
          A atualização sincroniza nativamente através dos webhooks da infraestrutura da Autentique. Use "↻ Consultar" ou "↻ Atualizar Todas" se precisar forçar uma varredura manual.
        </p>
      </div>
    </div>
  );
}
