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
import { Aviso, CabecalhoPagina, Indicador, Indicadores, PaginaErp } from '../../components/ui/erp';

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
    <PaginaErp>
      <Analytics />
        <CabecalhoPagina titulo="Fiscal" descricao="NF-e, NFS-e e MDF-e pela Focus NFe: emissão, viagens e parâmetros fiscais." />

        {painel?.homologacao && (
          <Aviso tom="alerta">
            <strong>Homologação:</strong> os documentos emitidos não têm valor fiscal (o P2S continua oficial). A troca para produção fica em Parâmetros Fiscais.
          </Aviso>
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
            <Indicadores colunas={5}>
              {cartoes.map(c => (
                <Indicador
                  key={c.chave}
                  rotulo={c.titulo}
                  icone={c.icone}
                  valor={c.valor}
                  sub={c.sub}
                  tom={c.destaque ? 'perigo' : 'padrao'}
                  onClick={() => router.push(c.link)}
                />
              ))}
            </Indicadores>
          );
        })()}

        <ModuleGrid modulos={modulosAutorizados} variant="button-plain" />

        <HubBackButton />
    </PaginaErp>
  );
}
