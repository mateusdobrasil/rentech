"use client";

// Janela "OP completa" (2026-12-07): mostra tudo de uma Ordem de Pagamento —
// situação, favorecido, como pagar, OS/evento, itens, anexos, assinatura,
// PrimeStart, lote de pagamento no banco, vínculos (rescisão, multa,
// sublocação, pensão) e o histórico. Os dados da OP vêm da própria lista da
// tela; histórico e lote por detalhesCompletosOPAction. Botão 🖨 imprime.
import { useEffect, useState } from 'react';
import { detalhesCompletosOPAction } from './actions-visualizar';
import { normalizarItensOP } from './utils';
import { corSeloEmpresa } from '../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR } from '../../lib/formatadores';
import { Icone, comIcones } from '../../components/ui/Icone';

const dig = (v: any) => String(v ?? '').replace(/\D/g, '');
const fmtDoc = (v: any) => {
  const d = dig(v);
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return v ? String(v) : '';
};
const dataHora = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
const corStatus = (s: string) =>
  s?.includes('ASSINADO') ? 'bg-purple-100 text-purple-700 border-purple-200'
    : s === 'PAGO' ? 'bg-green-100 text-green-700 border-green-200'
      : s === 'REPROVADA' ? 'bg-red-100 text-red-700 border-red-200'
        : 'bg-orange-100 text-orange-700 border-orange-200';

function Campo({ rotulo, valor, largo }: { rotulo: string; valor: React.ReactNode; largo?: boolean }) {
  if (valor === null || valor === undefined || valor === '') return null;
  return (
    <div className={largo ? 'sm:col-span-2' : ''}>
      <p className="text-[9px] font-bold uppercase tracking-wider text-gray-400">{rotulo}</p>
      <div className="text-sm font-semibold text-ink break-words">{valor}</div>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="border border-line rounded-lg p-4 print:break-inside-avoid">
      <h4 className="text-[11px] font-bold text-accent mb-3">{comIcones(titulo)}</h4>
      {children}
    </section>
  );
}

export default function VisualizarOP({ op, accessToken, onFechar }: { op: any; accessToken: string; onFechar: () => void }) {
  const [extra, setExtra] = useState<{ historico: { dataHora: string; usuario: string; acao: string }[]; lote: any; empresaNome: string | null } | null>(null);
  const [erroExtra, setErroExtra] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    detalhesCompletosOPAction(op.id, accessToken).then(r => {
      if (!vivo) return;
      if (r.ok) setExtra(r.info); else setErroExtra(r.erro || 'Não foi possível carregar o histórico.');
    });
    return () => { vivo = false; };
  }, [op.id, accessToken]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onFechar]);

  const itens = normalizarItensOP(op.itens || []);
  const anexos: string[] = (op.file_urls && op.file_urls.length > 0) ? op.file_urls : (op.file_url ? [op.file_url] : []);
  const tipoPag = String(op.tipo_pagamento || '').toUpperCase();
  const ehPix = tipoPag.includes('PIX');
  const ehTransf = tipoPag.includes('TRANSF');
  const multas: string[] = Array.isArray(op.multa_debito_ids) ? op.multa_debito_ids : [];

  return (
    <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-start justify-center p-3 overflow-y-auto overscroll-contain print:static print:bg-surface print:p-0 print:block" onClick={onFechar}>
      <style jsx global>{`
        @media print {
          body * { visibility: hidden; }
          .op-completa, .op-completa * { visibility: visible; }
          .op-completa { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; }
          .op-sem-impressao { display: none !important; }
        }
      `}</style>
      <div className="op-completa bg-surface rounded-xl shadow-2xl w-full max-w-4xl my-auto overflow-hidden text-ink" onClick={e => e.stopPropagation()}>
        {/* cabeçalho */}
        <div className="bg-navy text-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-blue-200">Ordem de Pagamento</p>
            <h3 className="text-2xl font-bold">#{op.numero_op}</h3>
            <p className="text-xs text-blue-100 mt-0.5">Criada {dataHora(op.data_criacao)} por {op.responsavel_nome || '—'}{op.responsavel_email ? ` (${op.responsavel_email})` : ''}</p>
          </div>
          <div className="flex flex-col sm:items-end gap-1.5">
            <span className={`px-3 py-1 rounded-full text-[10px] font-bold tracking-wider border w-fit ${corStatus(op.status)}`}>{op.status}</span>
            <span className="text-2xl font-bold">{formatarMoeda(op.total_geral)}</span>
            <div className="flex gap-2 op-sem-impressao">
              <button onClick={() => window.print()} className="text-[10px] font-bold bg-white/10 hover:bg-white/20 px-3 py-1.5 rounded-lg"><Icone emoji="🖨" /> Imprimir</button>
              <button onClick={onFechar} className="text-[10px] font-bold bg-white/10 hover:bg-white/20 px-3 py-1.5 rounded-lg">✕ Fechar</button>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Campo rotulo="Vencimento" valor={formatarDataBR(op.data_vencimento, '')} />
            <Campo rotulo="Natureza do pagamento" valor={op.natureza_pagamento} />
            <Campo rotulo="Empresa" valor={op.empresa_id ? <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${corSeloEmpresa(op.empresa_id)}`}>{extra?.empresaNome || op.empresa_pagadora || `Empresa ${op.empresa_id}`}</span> : op.empresa_pagadora} />
            <Campo rotulo="Última alteração" valor={dataHora(op.updated_at)} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Secao titulo="👤 Favorecido">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Campo rotulo="Nome / razão social" valor={op.empresa_recebedora} largo />
                <Campo rotulo="CPF / CNPJ" valor={fmtDoc(op.cnpj_cpf_recebedora)} />
                <Campo rotulo="Telefone" valor={op.telefone_recebedora} />
                <Campo rotulo="Endereço" valor={op.endereco_recebedora} largo />
                <Campo rotulo="CPF de quem assina" valor={fmtDoc(op.cpf_signatario)} />
              </div>
            </Secao>

            <Secao titulo="💳 Como pagar">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Campo rotulo="Forma" valor={op.tipo_pagamento} />
                {ehPix && <Campo rotulo="Tipo da chave PIX" valor={String(op.chave_pix || '').toUpperCase() === 'QRCODE' ? 'QR Code / copia e cola' : op.chave_pix} />}
                <Campo rotulo={ehPix ? (String(op.chave_pix || '').toUpperCase() === 'QRCODE' ? 'PIX copia e cola' : 'Chave PIX') : ehTransf ? 'Observação bancária' : 'Dados do pagamento'}
                  valor={ehPix && String(op.chave_pix || '').toUpperCase() === 'QRCODE' ? <span className="font-mono text-[11px] font-normal break-all">{op.dados_pagamento}</span> : op.dados_pagamento} largo />
                {ehTransf && <>
                  <Campo rotulo="Banco" valor={op.banco_codigo} />
                  <Campo rotulo="Agência" valor={op.banco_agencia} />
                  <Campo rotulo="Conta" valor={op.banco_conta} />
                  <Campo rotulo="Tipo de conta" valor={op.banco_tipo} />
                </>}
              </div>
            </Secao>

            <Secao titulo="🎪 OS / evento">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Campo rotulo="OS" valor={op.os_numero || 'S/N'} />
                <Campo rotulo="Cliente" valor={op.os_cliente} />
                <Campo rotulo="Evento" valor={op.os_evento} largo />
                <Campo rotulo="Período" valor={op.os_periodo} largo />
              </div>
            </Secao>

            <Secao titulo="🏢 Empresa pagadora">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Campo rotulo="Empresa" valor={op.empresa_pagadora} largo />
                <Campo rotulo="Endereço" valor={[op.endereco_pagadora, op.cep_pagadora ? `CEP ${op.cep_pagadora}` : null].filter(Boolean).join(' — ')} largo />
                <Campo rotulo="Telefone" valor={op.telefone_pagadora} />
                <Campo rotulo="E-mail" valor={op.email_pagadora} />
              </div>
            </Secao>
          </div>

          <Secao titulo={`🧾 Itens (${itens.length})`}>
            {itens.length === 0 ? <p className="text-xs text-gray-400">Sem itens.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[9px] font-bold uppercase tracking-wider text-gray-400 border-b border-line">
                      <th className="text-left py-1.5">Descrição</th><th className="text-right py-1.5">Qtd</th><th className="text-right py-1.5">Valor unit.</th><th className="text-right py-1.5">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itens.map((it, i) => (
                      <tr key={i} className="border-b border-dashed border-surface-muted">
                        <td className="py-1.5 font-semibold uppercase text-slate-700">{it.descricao}</td>
                        <td className="py-1.5 text-right">{it.qtd}</td>
                        <td className="py-1.5 text-right">{formatarMoeda(it.valor_unitario)}</td>
                        <td className="py-1.5 text-right font-bold text-title">{formatarMoeda(it.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr><td colSpan={3} className="pt-2 text-right font-bold uppercase text-[10px] text-gray-500">Total</td><td className="pt-2 text-right text-base font-bold text-accent">{formatarMoeda(op.total_geral)}</td></tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Secao>

          {op.observacao && (
            <Secao titulo="📝 Observação">
              <p className="text-sm whitespace-pre-wrap">{op.observacao}</p>
            </Secao>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Secao titulo={`📎 Anexos (${anexos.length})`}>
              {anexos.length === 0 ? <p className="text-xs text-gray-400">Nenhum anexo.</p> : (
                <ul className="space-y-1">
                  {anexos.map((u, i) => (
                    <li key={i}><a href={u} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-accent underline break-all">Anexo {i + 1}{anexos.length === 1 ? '' : ` de ${anexos.length}`}</a></li>
                  ))}
                </ul>
              )}
            </Secao>

            <Secao titulo="✍️ Assinatura do recibo">
              {op.recibo_url ? (
                <div className="space-y-1">
                  <Campo rotulo="Assinado em" valor={dataHora(op.data_assinatura)} />
                  <a href={op.recibo_url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-purple-700 underline">Ver recibo assinado</a>
                </div>
              ) : <p className="text-xs text-gray-400">Recibo ainda não assinado.</p>}
            </Secao>

            <Secao titulo="🔌 PrimeStart (contas a pagar)">
              {op.p2s_conta_pagar_oid ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Campo rotulo="Conta a pagar" valor={op.p2s_conta_pagar_oid} />
                  <Campo rotulo="Enviada em" valor={dataHora(op.p2s_conta_pagar_enviado_em)} />
                  <Campo rotulo="Enviada por" valor={op.p2s_conta_pagar_enviado_por} />
                </div>
              ) : <p className="text-xs text-gray-400">Ainda não enviada ao PrimeStart.</p>}
            </Secao>

            <Secao titulo="🏦 Pagamento no banco">
              {op.pago_em || op.pago_lote_id ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Campo rotulo="Pago em" valor={op.pago_em ? formatarDataBR(String(op.pago_em).slice(0, 10), '') : 'Ainda não'} />
                  <Campo rotulo="Lote" valor={extra?.lote ? `#${extra.lote.id}${extra.lote.nome ? ` — ${extra.lote.nome}` : ''}` : (op.pago_lote_id ? `#${op.pago_lote_id}` : '')} />
                  <Campo rotulo="Situação do lote" valor={extra?.lote?.status} />
                  <Campo rotulo="Resultado no banco" valor={extra?.lote?.apiStatus ? `${extra.lote.apiStatus}${extra.lote.metodo ? ` (${extra.lote.metodo})` : ''}` : ''} />
                </div>
              ) : <p className="text-xs text-gray-400">Ainda não entrou em lote de pagamento.</p>}
            </Secao>
          </div>

          {(op.rescisao_id || multas.length > 0 || op.sublocacao_id || op.pensao_id) && (
            <Secao titulo="🔗 Origem da OP">
              <div className="flex flex-wrap gap-2 text-xs font-semibold">
                {op.rescisao_id && <a href={`/admin/rh/rescisao/${op.rescisao_id}`} className="px-3 py-1.5 rounded-lg border border-line-strong text-accent hover:bg-blue-50">Rescisão #{op.rescisao_id} →</a>}
                {multas.length > 0 && <a href="/admin/operacional/multas" className="px-3 py-1.5 rounded-lg border border-line-strong text-accent hover:bg-blue-50">{multas.length} multa(s)/débito(s) →</a>}
                {op.sublocacao_id && <span className="px-3 py-1.5 rounded-lg border border-line-strong text-slate-700">Sublocação #{op.sublocacao_id}</span>}
                {op.pensao_id && <span className="px-3 py-1.5 rounded-lg border border-line-strong text-slate-700">Pensão alimentícia{op.pensao_referencia ? ` — ${op.pensao_referencia}` : ''}</span>}
              </div>
            </Secao>
          )}

          <Secao titulo="🕒 Histórico">
            {erroExtra && <p className="text-xs text-red-600">{erroExtra}</p>}
            {!extra && !erroExtra && <p className="text-xs text-gray-400">Carregando…</p>}
            {extra && extra.historico.length === 0 && <p className="text-xs text-gray-400">Nenhum registro de histórico para esta OP.</p>}
            {extra && extra.historico.length > 0 && (
              <ol className="relative border-l-2 border-line ml-2 space-y-3">
                {extra.historico.map((h, i) => (
                  <li key={i} className="pl-4 relative">
                    <span className="absolute -left-[7px] top-1.5 w-3 h-3 rounded-full bg-accent border-2 border-white" />
                    <p className="text-[10px] font-semibold text-gray-400">{dataHora(h.dataHora)} — {h.usuario}</p>
                    <p className="text-xs font-semibold text-slate-700">{h.acao}</p>
                  </li>
                ))}
              </ol>
            )}
          </Secao>
        </div>
      </div>
    </div>
  );
}
