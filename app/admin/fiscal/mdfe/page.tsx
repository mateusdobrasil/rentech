"use client";

// app/admin/fiscal/mdfe/page.tsx — Fiscal › MDF-e (viagens) (hub Fiscal, 2026-12-15).
// Página própria para quem cuida da viagem (expedição/logística): emitir, incluir
// motorista, encerrar e baixar o DAMDFE. A lista de Notas Fiscais abre esta página
// com ?nota=ID para já marcar a NF-e no manifesto.
import { useState, useEffect, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Analytics } from '@vercel/analytics/next';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { emissorasFiscaisAction } from '../actions';
import { CabecalhoFiscal, AcessoNegadoFiscal, Carregando, type Emissora } from '../ui';
import MdfeAba from './MdfeAba';

function Conteudo() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [emissoras, setEmissoras] = useState<Emissora[] | null>(null);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const pNota = Number(params.get('nota')) || null;
  const [notaInicial, setNotaInicial] = useState<number | null>(pNota);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    let vivo = true;
    emissorasFiscaisAction('MDFE', accessToken).then(r => {
      if (!vivo) return;
      if (r.ok) { setEmissoras(r.info); setEmpresaId(id => id ?? r.info[0]?.id ?? null); } else toast(r.erro || 'Erro ao carregar.', 'error');
    });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken]);

  // nota vinda da lista de Notas Fiscais: marcada uma vez, depois some do endereço
  const notaUsada = useCallback(() => {
    setNotaInicial(null);
    if (pNota) router.replace('/admin/fiscal/mdfe');
  }, [pNota, router]);

  if (authLoading) return <Carregando />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegadoFiscal />;
  const lista = emissoras || [];
  const emissora = lista.find(e => e.id === empresaId) || lista[0];
  return (
    <div className="min-h-screen bg-[#F0F4F8] text-[#0A2A4A] pt-20 pb-16 px-3 md:px-8">
      <div className="max-w-7xl mx-auto space-y-4">
        <CabecalhoFiscal titulo="MDF-e (viagens)" subtitulo="Manifesto da carga: emitir, incluir motorista, encerrar a viagem e baixar o DAMDFE." emissoras={lista} ativaId={emissora?.id ?? null} onEscolher={setEmpresaId} />
        {!emissoras ? <p className="text-sm text-gray-500">Carregando…</p>
          : !emissora ? <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 text-sm text-gray-600">Nenhuma empresa sua emite documento fiscal pelo sistema (só a Rentech).</div>
          : <MdfeAba key={emissora.id} tok={accessToken as string} empresaId={emissora.id} homolog={emissora.ambiente !== 'PRODUCAO'} notaInicial={notaInicial} onNotaUsada={notaUsada} />}
      </div>
    </div>
  );
}

export default function MdfePage() {
  return (
    <Suspense fallback={null}>
      <Conteudo />
      <Analytics />
    </Suspense>
  );
}
