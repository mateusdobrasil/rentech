"use client";

// Aba "Relatório de Lote" de /admin/financeiro/relatorios — escolhe um lote
// gerado (Financeiro RH → Lotes de Pagamento) e mostra todos os pagamentos
// dele, com a situação do envio ao banco. Dados vêm de
// listarLotesRelatorioAction / detalheLoteRelatorioAction (../actions.ts).
import { useEffect, useMemo, useState } from 'react';
import { listarLotesRelatorioAction, detalheLoteRelatorioAction, atualizarStatusItauLoteAction } from '../actions';
import { formatarMoeda } from '../../../lib/formatadores';
import { botaoCls, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const BRL = formatarMoeda;
const fmtMesBR = (m: string) => { const [a, mm] = (m || '').split('-'); return mm ? `${mm}/${a}` : '—'; };
const fmtDataBR = (d: string | null) => { if (!d) return '—'; const [a, m, dd] = d.slice(0, 10).split('-'); return `${dd}/${m}/${a}`; };
const fmtDataHora = (d: string | null) => d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const semAcento = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

interface LoteLista { id: number; nome: string; mes: string; dataPagamento: string | null; valor: number; qtd: number; status: string; ativo: boolean; criadoEm: string; }
interface ItemLote {
  seq: number; favorecido: string; fonte: string; referencia: string | null; metodo: string; destino: string; valor: number;
  envio: string | null; envioErro: string | null; enviadoEm: string | null; banco: string | null; bancoMotivo?: string | null; efetuadoEm: string | null; observacao: string | null;
  consultadoEm: string | null; codPagamento: string | null;
}

const ehEfetuado = (i: ItemLote) => !!i.banco && semAcento(i.banco) === 'EFETUADO';
// Pagamento aceito pela API e ainda sem "Efetuado" — dá pra consultar no Itaú
const aguardaConsulta = (i: ItemLote) => !!i.codPagamento && i.envio !== 'Erro' && !ehEfetuado(i);
interface DetalheLote {
  lote: { id: number; nome: string; tipo: string; parceiro: string; mes: string; dataPagamento: string | null; status: string; ativo: boolean; criadoPor: string | null; criadoEm: string; empresa: string | null; valor: number; qtd: number };
  itens: ItemLote[];
}

// Situação do envio (API do Itaú) e situação no banco (status consultado depois)
function ChipEnvio({ item }: { item: ItemLote }) {
  if (item.envio === 'Erro') return <span title={item.envioErro || ''} className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-100 text-red-700 cursor-help">Recusado</span>;
  if (item.envio) return <span title={item.enviadoEm ? `Enviado em ${fmtDataHora(item.enviadoEm)}` : ''} className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-100 text-blue-700">Enviado</span>;
  return <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-surface-muted text-muted">Não enviado</span>;
}
function ChipBanco({ item }: { item: ItemLote }) {
  if (!item.banco) return <span title="Situação ainda não consultada no Itaú — use Atualizar situação no Itaú" className="text-[11px] font-semibold text-subtle cursor-help">não consultado</span>;
  const falhou = ['NAO EFETUADO', 'REJEITADO', 'CANCELADO', 'ESTORNADO'].includes(semAcento(item.banco));
  return (
    <>
      <span title={item.consultadoEm ? `Consultado no Itaú em ${fmtDataHora(item.consultadoEm)}` : ''}
        className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset cursor-help ${ehEfetuado(item) ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : falhou ? 'bg-red-50 text-red-700 ring-red-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>
        {item.banco}
      </span>
      {item.bancoMotivo && <span className="block mt-0.5 text-[11px] font-semibold text-red-600">{item.bancoMotivo}</span>}
      {!item.bancoMotivo && falhou && <span className="block mt-0.5 text-[11px] text-subtle">sem motivo gravado — atualize a situação</span>}
    </>
  );
}

export default function RelatorioLote({ accessToken, empresaId, loteInicial }: { accessToken: string; empresaId: number | null; loteInicial: number | null }) {
  const [lotes, setLotes] = useState<LoteLista[]>([]);
  const [loteId, setLoteId] = useState<number | null>(loteInicial);
  const [detalhe, setDetalhe] = useState<DetalheLote | null>(null);
  const [carregandoLista, setCarregandoLista] = useState(true);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [filtroFonte, setFiltroFonte] = useState('TODAS');

  useEffect(() => { if (loteInicial) setLoteId(loteInicial); }, [loteInicial]);

  useEffect(() => {
    setCarregandoLista(true);
    listarLotesRelatorioAction({ empresaId }, accessToken).then(res => {
      if (res.ok) {
        setLotes(res.info.lotes);
        setLoteId(atual => (atual && res.info.lotes.some((l: LoteLista) => l.id === atual)) ? atual : (res.info.lotes[0]?.id ?? null));
      } else setErro(res.erro || 'Não foi possível listar os lotes.');
      setCarregandoLista(false);
    });
  }, [empresaId, accessToken]);

  const carregarDetalhe = async (id: number, silencioso = false) => {
    if (!silencioso) { setCarregando(true); setBusca(''); setFiltroFonte('TODAS'); }
    setErro(null);
    const res = await detalheLoteRelatorioAction({ loteId: id, empresaId }, accessToken);
    if (res.ok) setDetalhe(res.info); else { setDetalhe(null); setErro(res.erro || 'Não foi possível carregar o lote.'); }
    if (!silencioso) setCarregando(false);
  };

  useEffect(() => {
    if (!loteId) { setDetalhe(null); return; }
    carregarDetalhe(loteId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loteId, empresaId, accessToken]);

  // "Atualizar situação no Itaú": consulta, de 10 em 10, os pagamentos aceitos
  // pela API que ainda não estão como Efetuado, e grava no lote.
  const [atualizando, setAtualizando] = useState<{ feitos: number; total: number } | null>(null);
  const [avisoAtualizacao, setAvisoAtualizacao] = useState<string | null>(null);
  const atualizarSituacaoItau = async () => {
    if (!detalhe) return;
    const codigos = detalhe.itens.filter(aguardaConsulta).map(i => i.codPagamento!) ;
    if (codigos.length === 0) return;
    setAvisoAtualizacao(null);
    setAtualizando({ feitos: 0, total: codigos.length });
    const falhas: string[] = [];
    for (let i = 0; i < codigos.length; i += 10) {
      const res = await atualizarStatusItauLoteAction({ loteId: detalhe.lote.id, codigos: codigos.slice(i, i + 10), empresaId }, accessToken);
      if (!res.ok) { setAvisoAtualizacao(`Parou no meio: ${res.erro}`); break; }
      falhas.push(...(res.info.falhas || []));
      setAtualizando({ feitos: Math.min(i + 10, codigos.length), total: codigos.length });
    }
    await carregarDetalhe(detalhe.lote.id, true);
    setAtualizando(null);
    if (falhas.length) setAvisoAtualizacao(`O Itaú não respondeu para: ${falhas.join(', ')}. Tente de novo.`);
  };

  const fontes = useMemo(() => [...new Set((detalhe?.itens || []).map(i => i.fonte))].sort(), [detalhe]);
  const itensFiltrados = useMemo(() => (detalhe?.itens || []).filter(i =>
    (filtroFonte === 'TODAS' || i.fonte === filtroFonte) &&
    (!busca || semAcento(`${i.favorecido} ${i.referencia || ''}`).includes(semAcento(busca)))
  ), [detalhe, busca, filtroFonte]);

  // Resumos: por fonte e por situação (sempre do lote inteiro, não do filtro)
  const resumo = useMemo(() => {
    const porFonte: Record<string, { qtd: number; valor: number }> = {};
    const sit = { efetuado: { qtd: 0, valor: 0 }, enviado: { qtd: 0, valor: 0 }, recusado: { qtd: 0, valor: 0 }, naoEnviado: { qtd: 0, valor: 0 } };
    (detalhe?.itens || []).forEach(i => {
      (porFonte[i.fonte] ||= { qtd: 0, valor: 0 }); porFonte[i.fonte].qtd++; porFonte[i.fonte].valor += i.valor;
      const k = i.banco && semAcento(i.banco) === 'EFETUADO' ? 'efetuado' : i.envio === 'Erro' ? 'recusado' : i.envio ? 'enviado' : 'naoEnviado';
      sit[k].qtd++; sit[k].valor += i.valor;
    });
    return { porFonte: Object.entries(porFonte).sort((a, b) => b[1].valor - a[1].valor), sit };
  }, [detalhe]);

  const totalFiltrado = itensFiltrados.reduce((s, i) => s + i.valor, 0);

  const exportarCSV = () => {
    if (!detalhe) return;
    const esc = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const cab = ['#', 'Favorecido', 'Fonte', 'Referência', 'Método', 'Destino', 'Valor', 'Envio', 'Situação no banco', 'Observação'];
    const linhas = itensFiltrados.map(i => [
      i.seq, i.favorecido, i.fonte, i.referencia, i.metodo, i.destino, i.valor.toFixed(2).replace('.', ','),
      i.envio === 'Erro' ? `Recusado${i.envioErro ? ` (${i.envioErro})` : ''}` : i.envio ? 'Enviado' : 'Não enviado',
      i.banco ? `${i.banco}${i.bancoMotivo ? ` (${i.bancoMotivo})` : ''}` : '', i.observacao || ''
    ].map(esc).join(';'));
    linhas.push(['', 'TOTAL', '', '', '', '', totalFiltrado.toFixed(2).replace('.', ','), '', '', ''].map(esc).join(';'));
    const blob = new Blob(['﻿' + [cab.map(esc).join(';'), ...linhas].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `lote-${detalhe.lote.id}-${detalhe.lote.mes}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Escolha do lote */}
      <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="flex-1 min-w-0">
          <label className="block text-[12px] font-medium text-muted mb-1">Lote gerado</label>
          <select value={loteId ?? ''} onChange={e => setLoteId(e.target.value ? Number(e.target.value) : null)} disabled={carregandoLista || lotes.length === 0}
            className="w-full min-w-0 text-sm truncate h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
            {carregandoLista && <option>Carregando lotes...</option>}
            {!carregandoLista && lotes.length === 0 && <option value="">Nenhum lote gerado</option>}
            {lotes.map(l => (
              <option key={l.id} value={l.id}>
                #{l.id} · {l.dataPagamento ? `pagto ${fmtDataBR(l.dataPagamento)}` : `comp. ${fmtMesBR(l.mes)}`} · {l.nome} · {l.qtd} pgto(s) · {BRL(l.valor)}{l.ativo ? '' : ' · DESATIVADO'}
              </option>
            ))}
          </select>
        </div>
        <button onClick={exportarCSV} disabled={!detalhe || itensFiltrados.length === 0}
          className={`${botaoCls('sucesso', 'sm')} shrink-0`}>
          <Icone emoji="⬇" /> Exportar CSV
        </button>
      </div>

      {erro && <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-center text-red-600 font-semibold">{erro}</div>}
      {carregando && <div className="bg-surface rounded-xl shadow-sm border border-line p-16 text-center text-subtle font-semibold">Carregando lote...</div>}

      {!carregando && detalhe && (
        <>
          {/* Cabeçalho do lote */}
          <div className={`bg-surface rounded-xl shadow-sm border p-5 ${detalhe.lote.ativo ? 'border-line' : 'border-red-300'}`}>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-subtle">Lote #{detalhe.lote.id} · {detalhe.lote.parceiro}</p>
                <h3 className="text-base font-semibold text-title leading-tight">{detalhe.lote.nome}</h3>
              </div>
              <div className="flex gap-2">
                <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-50 text-blue-700 ring-blue-200">{detalhe.lote.status}</span>
                {!detalhe.lote.ativo && <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-50 text-red-700 ring-red-200">Desativado</span>}
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                ['Competência', fmtMesBR(detalhe.lote.mes)],
                ['Data de pagamento', fmtDataBR(detalhe.lote.dataPagamento)],
                ['Empresa', detalhe.lote.empresa || '—'],
                ['Gerado por', detalhe.lote.criadoPor || '—'],
                ['Gerado em', fmtDataHora(detalhe.lote.criadoEm)],
                ['Total', `${BRL(detalhe.lote.valor)} · ${detalhe.lote.qtd} pgto(s)`],
              ].map(([rotulo, valor]) => (
                <div key={rotulo} className="bg-surface-alt rounded-lg p-3 min-w-0">
                  <p className="text-[12px] font-medium text-subtle mb-0.5">{rotulo}</p>
                  <p className="text-sm font-semibold text-title truncate" title={valor}>{valor}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Resumos */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
              <h3 className="text-xs font-semibold text-title mb-3">Por fonte</h3>
              <div className="space-y-1.5">
                {resumo.porFonte.map(([fonte, v]) => (
                  <button key={fonte} onClick={() => setFiltroFonte(filtroFonte === fonte ? 'TODAS' : fonte)}
                    className={`w-full flex justify-between items-center text-left px-3 py-2 rounded-lg text-[11px] font-semibold transition-colors ${filtroFonte === fonte ? 'bg-navy text-white' : 'bg-surface-alt hover:bg-surface-muted text-title'}`}>
                    <span className="truncate pr-2">{fonte} <span className="opacity-60">({v.qtd})</span></span>
                    <span className="font-semibold tabular-nums shrink-0">{BRL(v.valor)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
              <h3 className="text-xs font-semibold text-title mb-3">Situação dos pagamentos</h3>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['Efetuado no banco', resumo.sit.efetuado, 'text-emerald-700 bg-emerald-50'],
                  ['Enviado (aguardando)', resumo.sit.enviado, 'text-blue-700 bg-blue-50'],
                  ['Recusado', resumo.sit.recusado, 'text-red-700 bg-red-50'],
                  ['Não enviado', resumo.sit.naoEnviado, 'text-muted bg-surface-alt'],
                ] as const).map(([rotulo, v, cor]) => (
                  <div key={rotulo} className={`rounded-lg p-3 ${cor}`}>
                    <p className="text-[11px] font-semibold opacity-80">{rotulo}</p>
                    <p className="text-lg font-semibold tabular-nums">{v.qtd}</p>
                    <p className="text-[11px] font-semibold tabular-nums">{BRL(v.valor)}</p>
                  </div>
                ))}
              </div>
              {(() => {
                const pendentes = detalhe.itens.filter(aguardaConsulta).length;
                return (
                  <div className="mt-3 flex flex-col gap-1.5">
                    <button onClick={atualizarSituacaoItau} disabled={!!atualizando || pendentes === 0}
                      className={`${botaoCls('primario', 'sm')} w-full`}>
                      {atualizando
                        ? <><Icone emoji="⏳" />{` Consultando no Itaú... ${atualizando.feitos}/${atualizando.total}`}</>
                        : pendentes === 0 ? '✓ Situação no Itaú em dia' : <><Icone emoji="🔄" />{` Atualizar situação no Itaú (${pendentes})`}</>}
                    </button>
                    {avisoAtualizacao && <p className="text-[11px] font-semibold text-red-600">{avisoAtualizacao}</p>}
                    <p className="text-[11px] font-semibold text-subtle">"Efetuado" só aparece depois de consultar o Itaú. A consulta grava a situação no lote — não dá baixa em OP/Conta a Pagar (isso continua em Lotes de Pagamento).</p>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Grid de pagamentos */}
          <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
              <h3 className="text-xs font-semibold text-title">
                Pagamentos do lote {filtroFonte !== 'TODAS' && <span className="text-accent">· {filtroFonte}</span>}
              </h3>
              <div className="flex gap-2 items-center">
                <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar favorecido ou OP..."
                  className="text-[13px] w-full sm:w-64 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                {(busca || filtroFonte !== 'TODAS') && (
                  <button onClick={() => { setBusca(''); setFiltroFonte('TODAS'); }} className="text-[11px] font-semibold text-red-500 shrink-0">✕ Limpar</button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className={`${tab.tabela} min-w-[900px]`}>
                <thead>
                  <tr className={tab.cabecalho}>
                    {['#', 'Favorecido', 'Fonte', 'Método / destino', 'Valor', 'Envio', 'No banco', 'Observação'].map((h, i) => (
                      <th key={h} className={`p-3 font-semibold text-title text-[11px] ${i === 4 ? 'text-right' : i >= 5 && i <= 6 ? 'text-center' : 'text-left'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {itensFiltrados.length === 0 ? (
                    <tr><td colSpan={8} className="p-10 text-center text-subtle font-semibold text-xs ">Nenhum pagamento neste filtro.</td></tr>
                  ) : itensFiltrados.map((i, idx) => (
                    <tr key={i.seq} className={`${idx % 2 === 1 ? 'bg-surface-alt' : 'bg-surface'} border-b border-line`}>
                      <td className="px-3 py-2.5 text-[11px] font-semibold text-subtle tabular-nums">{i.seq}</td>
                      <td className="px-3 py-2.5 font-semibold text-title">{i.favorecido}</td>
                      <td className="px-3 py-2.5 text-[12px] font-medium text-muted whitespace-nowrap">
                        {i.fonte}{i.referencia && <span className="block text-[11px] text-accent normal-case">{i.referencia}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-muted whitespace-nowrap"><span className="font-semibold">{i.metodo}</span><span className="block text-[11px] text-subtle">{i.destino}</span></td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">{BRL(i.valor)}</td>
                      <td className="px-3 py-2.5 text-center"><ChipEnvio item={i} /></td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap"><ChipBanco item={i} /></td>
                      <td className="px-3 py-2.5 text-[11px] text-muted max-w-[220px]">{i.envio === 'Erro' && i.envioErro ? <span className="text-red-600 font-semibold">{i.envioErro}</span> : (i.observacao || '')}</td>
                    </tr>
                  ))}
                </tbody>
                {itensFiltrados.length > 0 && (
                  <tfoot>
                    <tr className="bg-surface-alt border-t-2 border-navy">
                      <td colSpan={4} className="p-3 font-semibold text-title text-[11px]">
                        Total {itensFiltrados.length !== detalhe.itens.length ? `(${itensFiltrados.length} de ${detalhe.itens.length})` : `(${itensFiltrados.length})`}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-title tabular-nums whitespace-nowrap">{BRL(totalFiltrado)}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
