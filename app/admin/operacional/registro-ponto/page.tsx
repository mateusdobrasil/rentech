"use client";

import { useState, useEffect } from 'react';
import { Analytics } from "@vercel/analytics/next";
import RegistroPontoConsulta from './RegistroPontoConsulta';
import SolicitacoesFolga from './SolicitacoesFolga';
import { listarSolicitacoesFolgaAction } from '../../rh/actions/actions-ponto-whatsapp';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { AcessoNegado, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

export default function RegistroDePontoOperacional() {
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Gestor' });
  const [aba, setAba] = useState<'consulta' | 'folga'>('consulta');
  const [folgasPendentes, setFolgasPendentes] = useState(0);

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — mesmo
  // padrão usado em /admin/operacional/relatorios. A proteção de verdade é
  // a RLS/server action; isto só afeta o que fica visível nesta tela.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [filtroEmpresaId, setFiltroEmpresaId] = useState<number | null>(null);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresaId(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  // Só pra alimentar o badge de pendentes no botão da aba antes de abri-la —
  // a própria aba (SolicitacoesFolga) faz sua própria leitura ao montar.
  useEffect(() => {
    if (authLoading || acessoNegado) return;
    listarSolicitacoesFolgaAction(accessToken).then(res => {
      if (res.ok) setFolgasPendentes((res.info || []).filter(s => s.status === 'PENDENTE').length);
    });
  }, [authLoading, acessoNegado]);

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar o Registro de Ponto." voltarPara="/admin/operacional" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Registro de Ponto" descricao="Consulta (somente leitura) se cada colaborador já registrou o ponto do dia." /></div>
      </div>

      <div className="px-4 md:px-8 pt-6 flex-shrink-0 flex flex-wrap items-center justify-between gap-3">
        <div className="flex bg-surface p-1 rounded-lg border border-line w-fit shadow-sm gap-1">
          <button onClick={() => setAba('consulta')} className={`px-5 py-2.5 text-xs font-semibold rounded-lg transition-all ${aba === 'consulta' ? 'bg-navy text-white shadow-sm' : 'text-muted hover:text-title'}`}>
            <Icone emoji="🕒" /> Consulta
          </button>
          <button onClick={() => setAba('folga')} className={`px-5 py-2.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${aba === 'folga' ? 'bg-cyan-600 text-white shadow-sm' : 'text-muted hover:text-cyan-700'}`}>
            <Icone emoji="🏖️" /> Solicitação Folga
            {folgasPendentes > 0 && <span className="bg-white/25 px-1.5 py-0.5 rounded-full text-[11px]">{folgasPendentes}</span>}
          </button>
        </div>

        <select
          value={filtroEmpresaId ?? ''}
          onChange={(e) => setFiltroEmpresaId(e.target.value ? Number(e.target.value) : null)}
          disabled={empresasCatalogoVisivel.length <= 1}
          className="text-sm cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
        >
          {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
          {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
        </select>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">
        {aba === 'consulta' && <RegistroPontoConsulta mostrarPainelDesabilitados={false} filtroEmpresaId={filtroEmpresaId} />}
        {aba === 'folga' && <SolicitacoesFolga usuarioAtual={usuarioAtual} accessToken={accessToken} onCountChange={setFolgasPendentes} mostrarCalendario filtroEmpresaId={filtroEmpresaId} />}
      </div>
    </div>
  );
}
