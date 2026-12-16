"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { painelRhAction } from './actions/actions-dashboard';
import { useModuleAccess } from '../../components/hooks/useModuleAccess';
import ModuleGrid from '../../components/ui/ModuleGrid';
import { HubLoading, HubPerfilNaoLocalizado, HubErro } from '../../components/ui/HubStates';
import HubBackButton from '../../components/ui/HubBackButton';
import { useToast } from '../../components/ui/NotificationProvider';
import { modulosRh } from '../hubsCatalogo';
import Modal from '../../components/ui/Modal';
import { Botao, CabecalhoPagina, cls, Indicador, Indicadores, PaginaErp, Vazio } from '../../components/ui/erp';
import { Icone } from '../../components/ui/Icone';

interface PainelRh {
  mesAno: string;
  documentosVencidos: number;
  documentosVencendo: number;
  holeritesAbertos: number;
  assinaturasPendentes: number;
  solicitacoesPontoPendentes: number;
  pontosImpares: number;
  aniversariantes: { nome: string; dia: number; mes: number; departamento: string | null }[];
  feriasVencidas: number;
  feriasVencendo: number;
  afastamentosAtivos: number;
  rescisoesEmAndamento: number;
}


export default function RhHub() {
  const router = useRouter();
  const { perfil, loading, modulosAutorizados, erro, tentarNovamente, accessToken } = useModuleAccess(modulosRh);
  const toast = useToast();
  const [painel, setPainel] = useState<PainelRh | null>(null);
  const [painelLoading, setPainelLoading] = useState(true);
  const [mostrarAniversariantes, setMostrarAniversariantes] = useState(false);
  const [copiado, setCopiado] = useState(false);

  // Painel de pendências: carrega só depois do perfil liberado, em paralelo
  // com a renderização dos módulos (não bloqueia o hub).
  useEffect(() => {
    if (!perfil) return;
    setPainelLoading(true);
    painelRhAction(accessToken).then(res => {
      if (res.ok) setPainel(res.info);
      setPainelLoading(false);
    });
  }, [perfil, accessToken]);

  const textoAniversariantes = (painel?.aniversariantes || [])
    .map(a => `${String(a.dia).padStart(2, '0')}/${String(a.mes).padStart(2, '0')} — ${a.nome}${a.departamento ? ` (${a.departamento})` : ''}`)
    .join('\n');

  const copiarAniversariantes = async () => {
    try {
      await navigator.clipboard.writeText(textoAniversariantes);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      toast('Não foi possível copiar automaticamente. Selecione o texto manualmente.', 'error');
    }
  };

  if (loading) return <HubLoading />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (!perfil) return <HubPerfilNaoLocalizado />;

  return (
    <PaginaErp>
      <Analytics />
        <CabecalhoPagina titulo="RH" descricao="Funcionários, holerites, ponto, benefícios, documentos, férias, rescisões e relatórios de RH." />

        {/* PAINEL DE PENDÊNCIAS — cada cartão só aparece se o usuário tem acesso
            ao módulo correspondente, e leva direto pra lá ao clicar. */}
        {(() => {
          const linksAutorizados = new Set(modulosAutorizados.map(m => m.link));
          const cartoes: { chave: string; titulo: string; icone: string; valor: string; destaque: boolean; link: string; sub?: string; aoClicar?: () => void }[] = [];

          if (linksAutorizados.has('/admin/rh/documentos')) {
            const vencidos = painel?.documentosVencidos ?? 0;
            const vencendo = painel?.documentosVencendo ?? 0;
            cartoes.push({
              chave: 'documentos', titulo: 'Documentos', icone: '📁',
              valor: painelLoading ? '—' : `${vencidos}`,
              sub: painelLoading ? 'carregando...' : `${vencidos} vencido(s) · ${vencendo} a vencer (30d)`,
              destaque: vencidos > 0, link: '/admin/rh/documentos'
            });
          }
          if (linksAutorizados.has('/admin/rh/holerite')) {
            cartoes.push({
              chave: 'holerites', titulo: 'Holerites em Aberto', icone: '💰',
              valor: painelLoading ? '—' : `${painel?.holeritesAbertos ?? 0}`,
              sub: painel ? `competência ${painel.mesAno.split('-').reverse().join('/')}` : undefined,
              destaque: (painel?.holeritesAbertos ?? 0) > 0, link: '/admin/rh/holerite'
            });
          }
          if (linksAutorizados.has('/admin/rh/assinaturas')) {
            cartoes.push({
              chave: 'assinaturas', titulo: 'Assinaturas Pendentes', icone: '📃',
              valor: painelLoading ? '—' : `${painel?.assinaturasPendentes ?? 0}`,
              destaque: (painel?.assinaturasPendentes ?? 0) > 0, link: '/admin/rh/assinaturas'
            });
          }
          if (linksAutorizados.has('/admin/rh/ponto')) {
            cartoes.push({
              chave: 'solicitacoes', titulo: 'Solicitações de Ponto', icone: '📲',
              valor: painelLoading ? '—' : `${painel?.solicitacoesPontoPendentes ?? 0}`,
              sub: 'pendentes via WhatsApp',
              destaque: (painel?.solicitacoesPontoPendentes ?? 0) > 0, link: '/admin/rh/ponto'
            });
            cartoes.push({
              chave: 'inconsistencias', titulo: 'Pontos Ímpares', icone: '⚠️',
              valor: painelLoading ? '—' : `${painel?.pontosImpares ?? 0}`,
              sub: painel ? `competência ${painel.mesAno.split('-').reverse().join('/')}` : undefined,
              destaque: (painel?.pontosImpares ?? 0) > 0, link: '/admin/rh/ponto'
            });
          }
          if (linksAutorizados.has('/admin/rh/ferias-afastamentos')) {
            const feriasVencidas = painel?.feriasVencidas ?? 0;
            const feriasVencendo = painel?.feriasVencendo ?? 0;
            cartoes.push({
              chave: 'ferias', titulo: 'Férias Vencidas', icone: '🏖️',
              valor: painelLoading ? '—' : `${feriasVencidas}`,
              sub: painelLoading ? 'carregando...' : `${feriasVencendo} vencendo em 60d`,
              destaque: feriasVencidas > 0, link: '/admin/rh/ferias-afastamentos'
            });
            cartoes.push({
              chave: 'afastamentos', titulo: 'Afastamentos Ativos', icone: '🩺',
              valor: painelLoading ? '—' : `${painel?.afastamentosAtivos ?? 0}`,
              destaque: (painel?.afastamentosAtivos ?? 0) > 0, link: '/admin/rh/ferias-afastamentos'
            });
          }
          if (linksAutorizados.has('/admin/rh/rescisao')) {
            cartoes.push({
              chave: 'rescisoes', titulo: 'Rescisões em Andamento', icone: '📤',
              valor: painelLoading ? '—' : `${painel?.rescisoesEmAndamento ?? 0}`,
              destaque: (painel?.rescisoesEmAndamento ?? 0) > 0, link: '/admin/rh/rescisao'
            });
          }
          if (linksAutorizados.has('/admin/rh/funcionario')) {
            const aniversariantes = painel?.aniversariantes || [];
            cartoes.push({
              chave: 'aniversariantes', titulo: 'Aniversariantes do Mês', icone: '🎂',
              valor: painelLoading ? '—' : `${aniversariantes.length}`,
              sub: aniversariantes.length > 0 ? aniversariantes.slice(0, 3).map(a => `${a.nome.split(' ')[0]} (${a.dia})`).join(', ') + (aniversariantes.length > 3 ? '...' : '') : undefined,
              destaque: false, link: '/admin/rh/funcionario',
              aoClicar: () => { setCopiado(false); setMostrarAniversariantes(true); }
            });
          }

          if (cartoes.length === 0) return null;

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
                  onClick={c.aoClicar || (() => router.push(c.link))}
                />
              ))}
            </Indicadores>
          );
        })()}

        <ModuleGrid modulos={modulosAutorizados} variant="button-plain" />

        <HubBackButton />

      {/* POPUP — Aniversariantes do mês, pra copiar e colar */}
      <Modal
        open={mostrarAniversariantes}
        onClose={() => setMostrarAniversariantes(false)}
        title="🎂 Aniversariantes do mês"
        maxWidthClassName="max-w-md"
        footer={(painel?.aniversariantes || []).length > 0 ? (
          <div className="flex justify-end">
            <Botao variante={copiado ? 'sucesso' : 'primario'} onClick={copiarAniversariantes}>{copiado ? '✓ Copiado!' : <><Icone emoji="📋" /> Copiar lista</>}</Botao>
          </div>
        ) : undefined}
      >
              {(painel?.aniversariantes || []).length === 0 ? (
                <Vazio>Nenhum aniversariante este mês.</Vazio>
              ) : (
                <textarea
                  readOnly
                  value={textoAniversariantes}
                  onFocus={e => e.target.select()}
                  rows={Math.min(12, (painel?.aniversariantes.length || 1) + 1)}
                  className={`${cls.textarea} resize-none bg-surface-alt`}
                />
              )}
      </Modal>
    </PaginaErp>
  );
}