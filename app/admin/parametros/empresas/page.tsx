"use client";

// app/admin/parametros/empresas/page.tsx
// Cadastro de Empresas (2026-11-24): lista → ficha em abas (FichaEmpresa).
// Tudo grava pelo servidor (./actions.ts). No topo, para o Administrador, a
// ficha "Sistema (todas as empresas)" com o cofre dos serviços comuns
// (WhatsApp, e-mail, P2S, Autentique, Claude).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Analytics } from '@vercel/analytics/next';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useConfirm, useToast } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { dadosEmpresasAction, excluirEmpresaAction, type DadosTelaEmpresas, type EmpresaCadastro } from './actions';
import FichaEmpresa from './FichaEmpresa';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const so = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const fmtCnpj = (v: unknown) => { const d = so(v); return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : '—'; };
const REGIME: Record<string, string> = { MEI: 'MEI', SIMPLES: 'Simples', PRESUMIDO: 'Presumido', REAL: 'Real' };

type Aberta = { tipo: 'empresa'; id: number } | { tipo: 'nova' } | { tipo: 'sistema' } | null;

export default function EmpresasPage() {
  const toast = useToast();
  const confirmar = useConfirm();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess({ nomeFallback: 'Usuário' });
  const [dados, setDados] = useState<DadosTelaEmpresas | null>(null);
  const [erroCarga, setErroCarga] = useState('');
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<Aberta>(null);

  const carregar = useCallback(async () => {
    if (!accessToken) return;
    const r = await dadosEmpresasAction(accessToken);
    if (!r.ok || !r.info) { setErroCarga(r.erro || 'Erro ao carregar as empresas.'); return; }
    setErroCarga(''); setDados(r.info);
  }, [accessToken]);

  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;
    let vivo = true;
    dadosEmpresasAction(accessToken).then(r => {
      if (!vivo) return;
      if (!r.ok || !r.info) { setErroCarga(r.erro || 'Erro ao carregar as empresas.'); return; }
      setDados(r.info);
    });
    return () => { vivo = false; };
  }, [authLoading, acessoNegado, accessToken]);

  const filtradas = useMemo(() => {
    const t = busca.toLowerCase().trim();
    return (dados?.empresas || []).filter(e => !t
      || String(e.nome).toLowerCase().includes(t)
      || String(e.razao_social || '').toLowerCase().includes(t)
      || (so(t) && so(e.cnpj).includes(so(t))));
  }, [dados, busca]);

  const excluir = async (e: EmpresaCadastro) => {
    const emUso = dados?.funcionarios[e.id] || 0;
    const aviso = emUso ? ` ${emUso} funcionário(s) ficarão sem empresa.` : '';
    if (!(await confirmar({ title: 'Excluir empresa', message: `Excluir "${e.nome}"?${aviso} Se ela já tiver movimento, prefira desativar.`, danger: true, confirmLabel: 'Excluir' }))) return;
    const r = await excluirEmpresaAction(e.id, accessToken);
    if (!r.ok) { toast(r.erro || 'Erro ao excluir.', 'error'); return; }
    toast('Empresa excluída.', 'success');
    carregar();
  };

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar o Cadastro de Empresas." voltarPara="/admin" />;

  const empresaAberta = aberta?.tipo === 'empresa' ? dados?.empresas.find(e => e.id === aberta.id) || null : null;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />
      <div className="px-4 md:px-8 pt-2 pb-4">
        <CabecalhoPagina titulo="Cadastro de Empresas" descricao={`Dados de cada CNPJ do grupo${dados?.podeCredenciais ? ' e as credenciais dos serviços' : ''}.`} />
      </div>

      <div className="px-4 md:px-8 pb-8">
        {erroCarga && <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-3 rounded-lg">{erroCarga}</div>}

        {aberta && dados ? (
          <FichaEmpresa
            key={aberta.tipo === 'empresa' ? aberta.id : aberta.tipo}
            empresa={empresaAberta}
            sistema={aberta.tipo === 'sistema'}
            accessToken={accessToken}
            podeCredenciais={dados.podeCredenciais}
            sqlCadastro={dados.sqlCadastro}
            onFechar={() => setAberta(null)}
            onSalvou={async id => { await carregar(); setAberta({ tipo: 'empresa', id }); }}
          />
        ) : (
          <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
            <div className="p-4 border-b border-line bg-surface-alt flex flex-wrap gap-3 justify-between">
              <input type="text" placeholder="Buscar por nome, razão social ou CNPJ..." value={busca} onChange={e => setBusca(e.target.value)}
                className="w-full max-w-md text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              <button onClick={() => setAberta({ tipo: 'nova' })} className={botaoCls('primario', 'sm')}>+ Nova empresa</button>
            </div>

            {!dados ? (
              <p className="text-center py-12 text-subtle font-semibold text-xs">Carregando...</p>
            ) : (
              <div className="divide-y divide-line">
                {dados.podeCredenciais && (
                  <button onClick={() => setAberta({ tipo: 'sistema' })} className="w-full flex flex-wrap items-center justify-between gap-3 p-4 text-left hover:bg-surface-alt">
                    <div>
                      <p className="text-sm font-semibold text-title"><Icone emoji="⚙️" /> Sistema (todas as empresas)</p>
                      <p className="text-[11px] text-muted">Credenciais comuns: WhatsApp, e-mail, PrimeStart, Autentique e Claude.</p>
                    </div>
                    <span className="text-[11px] font-medium text-accent"><Icone emoji="🔐" /> Credenciais ›</span>
                  </button>
                )}
                {filtradas.length === 0 && <p className="text-center py-12 text-subtle font-semibold text-xs">Nenhuma empresa encontrada.</p>}
                {filtradas.map(e => (
                  <div key={e.id} className={`flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-surface-alt ${e.ativo === false ? 'opacity-50' : ''}`}>
                    <button onClick={() => setAberta({ tipo: 'empresa', id: e.id })} className="flex-1 min-w-0 text-left">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${corSeloEmpresa(e.id)}`}>{String(e.nome_curto || e.nome)}</span>
                        <strong className="text-title font-semibold tracking-tight text-sm">{e.nome}</strong>
                        {e.ativo === false && <span className="text-[11px] font-medium text-red-600">Inativa</span>}
                        {e.fonte_recebimentos === 'EXTERNA' && <span className="text-[11px] font-medium text-amber-700">Recebimentos: outra fonte</span>}
                      </div>
                      <p className="text-xs text-muted font-semibold mt-1 truncate">
                        {String(e.razao_social || '—')} · <span className="font-mono">{fmtCnpj(e.cnpj)}</span>
                        {e.regime_tributario ? ` · ${REGIME[String(e.regime_tributario)] || ''}` : ''}
                        {e.cidade ? ` · ${String(e.cidade)}/${String(e.uf || '')}` : ''}
                      </p>
                    </button>
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] font-semibold text-muted whitespace-nowrap">{dados.funcionarios[e.id] || 0} funcionário(s)</span>
                      <button onClick={() => setAberta({ tipo: 'empresa', id: e.id })} className="bg-blue-50 border border-blue-200 text-sky-700 font-semibold text-[11px] px-3 py-1.5 rounded-md hover:bg-blue-100">Abrir</button>
                      <button onClick={() => excluir(e)} className="bg-red-50 border border-red-200 text-red-600 font-semibold text-[11px] px-3 py-1.5 rounded-md hover:bg-red-100">Excluir</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
