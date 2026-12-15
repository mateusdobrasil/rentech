"use client";

// app/admin/fiscal/page.tsx — Hub Fiscal (2026-12-15).
// Antes era Financeiro › Fiscal, uma página só com abas. Agora cada parte tem
// a sua rota em Permissões: Notas Fiscais, MDF-e (viagens), Parâmetros Fiscais
// e o Relatório de Notas Fiscais (o mesmo de Relatórios).
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from '@vercel/analytics/next';
import { painelHubFiscalAction } from './actions';
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { modulosFiscal } from '../hubsCatalogo';

interface PainelFiscal {
  homologacao: boolean;
  autorizadasMes: number;
  comErro: number;
  processando: number;
  mdfeAbertos: number;
  mdfePendentes: number;
}

export default function FiscalHub() {
  const router = useRouter();
  const { perfil, loading, modulosAutorizados, accessToken, erro, tentarNovamente } = useModuleAccess(modulosFiscal);
  const [painel, setPainel] = useState<PainelFiscal | null>(null);
  const [painelLoading, setPainelLoading] = useState(true);

  // Pendências: carregam depois do perfil liberado, sem bloquear os cartões.
  useEffect(() => {
    if (!perfil) return;
    setPainelLoading(true);
    painelHubFiscalAction(accessToken).then(res => {
      if (res.ok) setPainel(res.info);
      setPainelLoading(false);
    });
  }, [perfil, accessToken]);

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  const v = (n?: number) => (painelLoading ? '—' : `${n ?? 0}`);
  return (
    <div className="min-h-screen bg-[#F0F4F8] font-sans pt-12 px-4">
      <Analytics />
      <div className="max-w-6xl mx-auto">
        <div className="mb-10">
          <h1 className="text-3xl font-black text-[#0C1D4D] uppercase tracking-tight">Fiscal</h1>
          <p className="text-[#64748B] font-medium">NF-e, NFS-e e MDF-e pela Focus NFe: emissão, viagens e parâmetros fiscais.</p>
        </div>

        {painel?.homologacao && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-xl px-4 py-3 mb-6">
            <strong>Homologação:</strong> os documentos emitidos não têm valor fiscal (o P2S continua oficial). A troca para produção fica em Parâmetros Fiscais.
          </div>
        )}

        {/* PENDÊNCIAS — cada cartão só aparece para quem tem acesso à página de destino. */}
        {(() => {
          const links = new Set(modulosAutorizados.map(m => m.link));
          const cartoes: { chave: string; titulo: string; icone: string; valor: string; destaque: boolean; link: string; sub?: string }[] = [];
          if (links.has('/admin/fiscal/notas')) {
            cartoes.push({ chave: 'aut', titulo: 'Autorizadas no mês', icone: '✅', valor: v(painel?.autorizadasMes), sub: 'NF-e e NFS-e', destaque: false, link: '/admin/fiscal/notas' });
            cartoes.push({ chave: 'erro', titulo: 'Com erro no mês', icone: '⚠️', valor: v(painel?.comErro), sub: 'recusadas pela SEFAZ/prefeitura', destaque: (painel?.comErro ?? 0) > 0, link: '/admin/fiscal/notas' });
            if ((painel?.processando ?? 0) > 0) cartoes.push({ chave: 'proc', titulo: 'Processando', icone: '⏳', valor: v(painel?.processando), sub: 'aguardando autorização', destaque: true, link: '/admin/fiscal/notas' });
          }
          if (links.has('/admin/fiscal/mdfe')) {
            cartoes.push({ chave: 'mdfe', titulo: 'MDF-e em aberto', icone: '🚚', valor: v(painel?.mdfeAbertos), sub: 'encerrar ao fim da viagem', destaque: (painel?.mdfeAbertos ?? 0) > 0, link: '/admin/fiscal/mdfe' });
            cartoes.push({ chave: 'pend', titulo: 'NF-e sem MDF-e', icone: '📍', valor: v(painel?.mdfePendentes), sub: 'fora de SP, últimos 30 dias', destaque: (painel?.mdfePendentes ?? 0) > 0, link: '/admin/fiscal/mdfe' });
          }
          if (!cartoes.length) return null;
          return (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-10">
              {cartoes.map(c => (
                <button key={c.chave} onClick={() => router.push(c.link)}
                  className={`text-left bg-white p-4 rounded-2xl border shadow-sm hover:shadow-md transition-all ${c.destaque ? 'border-red-200 hover:border-red-400' : 'border-[#E2E8F0] hover:border-[#336699]'}`}>
                  <div className="text-lg mb-1">{c.icone}</div>
                  <p className={`text-2xl font-black leading-tight ${c.destaque ? 'text-red-600' : 'text-[#0C1D4D]'}`}>{c.valor}</p>
                  <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider leading-tight mt-1">{c.titulo}</p>
                  {c.sub && <p className="text-[9px] text-gray-400 font-medium mt-1 truncate">{c.sub}</p>}
                </button>
              ))}
            </div>
          );
        })()}

        <ModuleGrid modulos={modulosAutorizados} variant="button-plain" />

        <HubBackButton />
      </div>
    </div>
  );
}
