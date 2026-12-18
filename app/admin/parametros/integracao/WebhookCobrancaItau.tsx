"use client";

// Painel do webhook de cobrança do Itaú, dentro do cartão do Itaú em
// Integrações. Fechado por padrão: só consulta o Itaú quando aberto.
import { useState } from 'react';
import { situacaoWebhookItauAction, cadastrarWebhookItauAction, removerWebhookItauAction } from './actionsWebhookItau';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { botaoCls } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

type Aviso = { id: number; recebido_em: string; nosso_numero: string | null; valor_pago: number | null; data_pagamento: string | null; titulo_id: number | null; resultado: string; mensagem: string | null };
type Situacao = {
  itau: { ok: boolean; erro?: string; status?: number; cadastros?: Record<string, unknown>[]; idBeneficiario?: string };
  temCredenciais: boolean;
  urls: { aviso: string; token: string } | null;
  erroUrls: string | null;
  avisos: Aviso[];
  faltaSql: boolean;
};

const COR_RESULTADO: Record<string, string> = {
  BAIXADO: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  JA_BAIXADO: 'bg-gray-50 text-gray-600 ring-gray-200',
  NAO_ENCONTRADO: 'bg-amber-50 text-amber-800 ring-amber-200',
  IGNORADO: 'bg-amber-50 text-amber-800 ring-amber-200',
  ERRO: 'bg-red-50 text-red-700 ring-red-200',
};
const BRL = (v: number | null) => v == null ? '—' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function WebhookCobrancaItau({ empresaId, accessToken }: { empresaId: number; accessToken: string }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [aberto, setAberto] = useState(false);
  const [sit, setSit] = useState<Situacao | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = async () => {
    setCarregando(true);
    const r = await situacaoWebhookItauAction(empresaId, accessToken);
    setCarregando(false);
    if (!r.ok) { toast(r.erro || 'Falha ao consultar.', 'error'); return; }
    setSit(r.info as Situacao);
  };

  const alternar = () => {
    const abrir = !aberto;
    setAberto(abrir);
    if (abrir && !sit) carregar();
  };

  const cadastrar = async () => {
    const ok = await confirmar({
      title: 'Cadastrar o aviso de pagamento no Itaú',
      message: `O Itaú vai passar a avisar o sistema quando um boleto/BoleCode desta conta for pago (baixa operacional e efetiva), em:\n${sit?.urls?.aviso || ''}\n\nCom o aviso, o título a receber é baixado sozinho pelo nosso número.`,
      confirmLabel: 'Cadastrar',
    });
    if (!ok) return;
    setCarregando(true);
    const r = await cadastrarWebhookItauAction(empresaId, accessToken);
    setCarregando(false);
    if (!r.ok) { toast(r.erro || 'Falha ao cadastrar.', 'error'); return; }
    toast('Cadastro enviado ao Itaú.', 'success');
    carregar();
  };

  const remover = async (id: string) => {
    if (!(await confirmar({ title: 'Remover cadastro', message: 'O Itaú deixa de avisar os pagamentos neste endereço. Os títulos voltam a ser baixados só manualmente.', confirmLabel: 'Remover', danger: true }))) return;
    setCarregando(true);
    const r = await removerWebhookItauAction(empresaId, id, accessToken);
    setCarregando(false);
    if (!r.ok) { toast(r.erro || 'Falha ao remover.', 'error'); return; }
    toast('Cadastro removido.', 'success');
    carregar();
  };

  const cadastros = sit?.itau.cadastros || [];

  return (
    <div className="pt-2">
      <button type="button" onClick={alternar} className="text-[12px] font-medium text-navy hover:underline">
        {aberto ? '▾' : '▸'} <Icone emoji="🔔" /> Aviso de pagamento (webhook de cobrança)
      </button>
      {aberto && (
        <div className="mt-2 space-y-2 text-[11px]">
          {carregando && !sit && <p className="text-gray-400 font-semibold">Consultando o Itaú…</p>}
          {sit && (
            <>
              {sit.faltaSql && <p className="text-amber-700 font-semibold">Falta rodar o SQL .sql/Pendentes/financeiro_webhook_itau_cobranca.sql.</p>}
              {sit.erroUrls && <p className="text-red-600 font-semibold">{sit.erroUrls}</p>}
              {!sit.itau.ok && <p className="text-red-600 font-semibold">Itaú: {sit.itau.erro || `HTTP ${sit.itau.status}`}</p>}
              <div className="flex items-center justify-between">
                <span className="text-gray-500 font-semibold">Beneficiário</span>
                <span className="font-mono font-semibold text-navy">{sit.itau.idBeneficiario || '—'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 font-semibold">Credenciais do aviso</span>
                <span className={`font-semibold px-2 py-0.5 rounded-full text-[11px] ${sit.temCredenciais ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-gray-50 text-gray-500 ring-gray-200'}`}>
                  {sit.temCredenciais ? '✓ Geradas (cofre)' : 'Geradas ao cadastrar'}
                </span>
              </div>

              <div>
                <span className="text-gray-500 font-semibold">Cadastros no Itaú</span>
                {cadastros.length === 0 ? (
                  <p className="text-gray-400 font-semibold mt-0.5">Nenhum — o Itaú ainda não avisa os pagamentos.</p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {cadastros.map((c, i) => {
                      // o Itaú devolve "id_notificacao_boleto" (o kit fala em "..._boletos")
                      const idCadastro = String(c.id_notificacao_boleto || c.id_notificacao_boletos || '');
                      return (
                        <li key={idCadastro || i} className="flex items-center justify-between gap-2 bg-gray-50 rounded px-2 py-1">
                          <span>
                            <strong>{String(c.tipo_notificacao || '—')}</strong>
                            <span className="block text-gray-500 break-all">{String(c.webhook_url || '')}</span>
                            {c.data_criacao ? <span className="block text-gray-400">desde {String(c.data_criacao)}</span> : null}
                          </span>
                          {idCadastro ? (
                            <button type="button" onClick={() => remover(idCadastro)} disabled={carregando} className="text-red-600 font-bold hover:underline shrink-0">Remover</button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="flex gap-2">
                <button type="button" onClick={cadastrar} disabled={carregando || !sit.urls}
                  className={botaoCls('primario', 'sm')}>
                  {cadastros.length ? 'Cadastrar de novo' : 'Cadastrar no Itaú'}
                </button>
                <button type="button" onClick={carregar} disabled={carregando} className={botaoCls('secundario', 'sm')}>
                  {carregando ? '…' : 'Atualizar'}
                </button>
              </div>

              <div>
                <span className="text-gray-500 font-semibold">Últimos avisos recebidos</span>
                {sit.avisos.length === 0 ? (
                  <p className="text-gray-400 font-semibold mt-0.5">Nenhum aviso ainda.</p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {sit.avisos.map(a => (
                      <li key={a.id} className="bg-gray-50 rounded px-2 py-1">
                        <span className={`font-semibold px-1.5 py-0.5 rounded-full text-[11px] ${COR_RESULTADO[a.resultado] || 'bg-gray-100'}`}>{a.resultado.replace('_', ' ')}</span>
                        <span className="ml-1.5 font-semibold">{new Date(a.recebido_em).toLocaleString('pt-BR')}</span>
                        <span className="ml-1.5">nº {a.nosso_numero || '—'} · {BRL(a.valor_pago)}{a.titulo_id ? ` · título #${a.titulo_id}` : ''}</span>
                        {a.mensagem && <span className="block text-gray-500">{a.mensagem}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
