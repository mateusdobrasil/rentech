"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { painelFinanceiroAction } from './actions';
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { formatarMoeda } from '../../lib/formatadores';
import { CabecalhoPagina, Indicador, Indicadores, PaginaErp } from '../../components/ui/erp';
import { modulosFinanceiro } from '../hubsCatalogo';


type ValorQtd = { valor: number; qtd: number };
interface PainelFinanceiro {
  hoje: string;
  ops: { pendentes: ValorQtd; vencidas: ValorQtd; vencendo7d: ValorQtd; aguardandoBanco: ValorQtd } | null;
  contasPagar: { vencidas: ValorQtd; vencendo7d: ValorQtd } | null;
  contasReceber?: { vencidas: ValorQtd; vencendo7d: ValorQtd } | null;
}

const BRL = formatarMoeda;

export default function FinanceiroHub() {
  const router = useRouter();
  const { perfil, loading, modulosAutorizados, erro, tentarNovamente, accessToken } = useModuleAccess(modulosFinanceiro);
  const [painel, setPainel] = useState<PainelFinanceiro | null>(null);
  const [painelLoading, setPainelLoading] = useState(true);

  // Indicadores: carregam depois do perfil liberado, sem bloquear o hub
  useEffect(() => {
    if (!perfil) return;
    setPainelLoading(true);
    painelFinanceiroAction(accessToken).then(res => {
      if (res.ok) setPainel(res.info);
      setPainelLoading(false);
    });
  }, [perfil, accessToken]);

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  return (
    <PaginaErp>
      <Analytics />
        <CabecalhoPagina titulo="Financeiro" descricao="Lotes de pagamento, Ordens de Pagamento, Consignado, contas a pagar e a receber, caixa e integração bancária." />

        {/* INDICADORES — mesmo formato do hub de RH: cada cartão só aparece se
            o usuário acessa o módulo de destino e leva direto pra lá. Os totais
            que ficavam no topo de /admin/financeiro/ops vieram pra cá. */}
        {(() => {
          const linksAutorizados = new Set(modulosAutorizados.map(m => m.link));
          const cartoes: { chave: string; titulo: string; icone: string; valor: string; sub?: string; destaque: boolean; link: string }[] = [];
          const qtdTxt = (v?: ValorQtd) => painelLoading ? 'carregando...' : `${v?.qtd ?? 0} ${v?.qtd === 1 ? 'registro' : 'registros'}`;
          const valorTxt = (v?: ValorQtd) => painelLoading ? '—' : BRL(v?.valor ?? 0);

          if (linksAutorizados.has('/admin/financeiro/ops') && (painelLoading || painel?.ops)) {
            const o = painel?.ops;
            cartoes.push(
              { chave: 'ops-pendentes', titulo: 'OPs Pendentes', icone: '📋', valor: valorTxt(o?.pendentes), sub: qtdTxt(o?.pendentes), destaque: false, link: '/admin/financeiro/ops' },
              { chave: 'ops-vencidas', titulo: 'OPs Vencidas', icone: '⏰', valor: valorTxt(o?.vencidas), sub: qtdTxt(o?.vencidas), destaque: (o?.vencidas.qtd ?? 0) > 0, link: '/admin/financeiro/ops' },
              { chave: 'ops-7d', titulo: 'OPs a Vencer (7 dias)', icone: '📅', valor: valorTxt(o?.vencendo7d), sub: qtdTxt(o?.vencendo7d), destaque: false, link: '/admin/financeiro/ops' },
              { chave: 'ops-banco', titulo: 'OPs Aguardando Banco', icone: '🏦', valor: valorTxt(o?.aguardandoBanco), sub: painelLoading ? 'carregando...' : `${o?.aguardandoBanco.qtd ?? 0} Pix enviado(s), sem baixa`, destaque: false, link: '/admin/financeiro/ops' },
            );
          }
          if (linksAutorizados.has('/admin/financeiro/contas-pagar') && (painelLoading || painel?.contasPagar)) {
            const c = painel?.contasPagar;
            cartoes.push(
              { chave: 'cp-vencidas', titulo: 'Contas a Pagar Vencidas', icone: '💳', valor: valorTxt(c?.vencidas), sub: qtdTxt(c?.vencidas), destaque: (c?.vencidas.qtd ?? 0) > 0, link: '/admin/financeiro/contas-pagar' },
              { chave: 'cp-7d', titulo: 'Contas a Vencer (7 dias)', icone: '🗓️', valor: valorTxt(c?.vencendo7d), sub: qtdTxt(c?.vencendo7d), destaque: false, link: '/admin/financeiro/contas-pagar' },
            );
          }
          if (linksAutorizados.has('/admin/financeiro/contas-receber') && (painelLoading || painel?.contasReceber)) {
            const r = painel?.contasReceber ?? undefined;
            cartoes.push(
              { chave: 'cr-vencidas', titulo: 'A Receber Vencido (até 1 ano)', icone: '🧾', valor: valorTxt(r?.vencidas), sub: qtdTxt(r?.vencidas), destaque: (r?.vencidas.qtd ?? 0) > 0, link: '/admin/financeiro/contas-receber' },
              { chave: 'cr-7d', titulo: 'A Receber (7 dias)', icone: '📥', valor: valorTxt(r?.vencendo7d), sub: qtdTxt(r?.vencendo7d), destaque: false, link: '/admin/financeiro/contas-receber' },
            );
          }

          if (cartoes.length === 0) return null;

          return (
            <Indicadores colunas={4}>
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
