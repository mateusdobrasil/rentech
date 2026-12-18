"use client";

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import { formatarMoeda, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { hojeISO } from '../../../lib/locacao/datas';
import {
  painelFiscalAction, buscarClientesAction, dadosClienteAction, buscarProdutosAction, itemProdutoAction, buscarFichasLocacaoAction,
  prepararRemessaAction, prepararRetornoAction, prepararNfseFaturaAction, emitirNfseAction, emitirNfeAction, consultarNotaAction,
  cancelarNotaAction, cartaCorrecaoAction, arquivoNotaAction,
} from '../actions';
import { btn, mini, inp, lbl, num, numBR, baixar, CabecalhoFiscal, AcessoNegadoFiscal, Carregando } from '../ui';
import { botaoCls, tab } from '../../../components/ui/erp';

// Fiscal › Notas Fiscais — NF-e / NFS-e pela Focus NFe (2026-11-21; hub Fiscal 2026-12-15).
// MDF-e e Parâmetros têm páginas próprias no hub (/admin/fiscal/mdfe, /admin/fiscal/parametros).
// Enquanto o P2S for oficial, o ambiente fica em HOMOLOGAÇÃO (sem valor fiscal).
const STATUS: Record<string, { rot: string; cls: string }> = {
  PROCESSANDO: { rot: 'processando', cls: 'bg-blue-100 text-blue-700' }, AUTORIZADA: { rot: 'autorizada', cls: 'bg-emerald-100 text-emerald-700' },
  ERRO: { rot: 'erro', cls: 'bg-red-100 text-red-700' }, CANCELADA: { rot: 'cancelada', cls: 'bg-gray-200 text-gray-500' }, RASCUNHO: { rot: 'rascunho', cls: 'bg-gray-100 text-gray-500' },
};
const OPERACAO: Record<string, string> = {
  SERVICO: 'NFS-e · serviço', LOCACAO: 'NFS-e · locação', REMESSA_LOCACAO: 'NF-e · remessa', RETORNO_LOCACAO: 'NF-e · retorno', VENDA_ATIVO: 'NF-e · venda de ativo', VENDA_MERCADORIA: 'NF-e · venda',
};
type Modo = 'SERVICO' | 'LOCACAO' | 'REMESSA_LOCACAO' | 'RETORNO_LOCACAO' | 'VENDA_ATIVO' | 'VENDA_MERCADORIA';
const MODOS: { m: Modo; rot: string; dica: string }[] = [
  { m: 'SERVICO', rot: 'NFS-e de serviço', dica: 'Técnico, montagem, operação (ISS)' },
  { m: 'LOCACAO', rot: 'NFS-e de locação', dica: 'Quando o cliente exige nota da locação' },
  { m: 'REMESSA_LOCACAO', rot: 'NF-e de remessa', dica: 'Acompanha o equipamento (a partir da Ficha de Locação)' },
  { m: 'RETORNO_LOCACAO', rot: 'NF-e de retorno', dica: 'Entrada própria, referenciando a remessa' },
  { m: 'VENDA_ATIVO', rot: 'NF-e venda de ativo', dica: 'Equipamento do imobilizado' },
  { m: 'VENDA_MERCADORIA', rot: 'NF-e venda de mercadoria', dica: 'Item comprado para revenda' },
];
const FORMAS: [string, string][] = [['15', 'Boleto'], ['17', 'PIX'], ['18', 'Transferência'], ['16', 'Depósito'], ['03', 'Cartão de crédito'], ['01', 'Dinheiro'], ['99', 'Outros']];
const FRETES: [number, string][] = [[0, 'Por conta do emitente'], [1, 'Por conta do destinatário'], [2, 'Terceiros'], [9, 'Sem frete']];
interface Item { produto_id?: number | null; codigo: string; descricao: string; ncm: string; unidade: string; quantidade: string; valor_unitario: string; origem?: string | null }
const paraItem = (i: any): Item => ({ produto_id: i.produto_id ?? null, codigo: String(i.codigo || ''), descricao: String(i.descricao || ''), ncm: String(i.ncm || ''), unidade: String(i.unidade || 'UN'), quantidade: numBR(Number(i.quantidade), 4), valor_unitario: numeroParaMoedaBR(Number(i.valor_unitario)), origem: i.origem ?? '0' });

function Conteudo() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const confirmar = useConfirm();
  const pedir = usePrompt();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [aba, setAba] = useState<'notas' | 'emitir'>('notas');
  const [de, setDe] = useState(`${hojeISO().slice(0, 8)}01`);
  const [ate, setAte] = useState(hojeISO());
  const [busca, setBusca] = useState('');
  const [info, setInfo] = useState<any>(null);
  const [carregando, setCarregando] = useState(true);
  const [recarregar, setRecarregar] = useState(0);
  const [ocupado, setOcupado] = useState(false);

  // formulário de emissão
  const [modo, setModo] = useState<Modo>('SERVICO');
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [cliente, setCliente] = useState<any>(null);
  const [buscaCli, setBuscaCli] = useState('');
  const [achadosCli, setAchadosCli] = useState<any[]>([]);
  const [valor, setValor] = useState('');
  const [disc, setDisc] = useState('');
  const [issRetido, setIssRetido] = useState(false);
  const [vinculo, setVinculo] = useState<{ faturaId?: number | null; fichaReservaId?: number | null; fichaLocacaoId?: number | null; notaReferenciadaId?: number | null; rotulo?: string }>({});
  const [itens, setItens] = useState<Item[]>([]);
  const [buscaProd, setBuscaProd] = useState('');
  const [achadosProd, setAchadosProd] = useState<any[]>([]);
  const [buscaFl, setBuscaFl] = useState('');
  const [achadosFl, setAchadosFl] = useState<any[]>([]);
  const [aviso, setAviso] = useState('');
  const [vol, setVol] = useState({ quantidade: '', especie: 'VOLUMES', peso_bruto: '', peso_liquido: '' });
  const [frete, setFrete] = useState(0);
  const [forma, setForma] = useState('15');
  const [infoAd, setInfoAd] = useState('');
  const [prefaturas, setPrefaturas] = useState<any>(null);

  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    let vivo = true;
    (async () => {
      setCarregando(true);
      const r = await painelFiscalAction({ de, ate }, accessToken);
      if (!vivo) return;
      if (r.ok) { setInfo(r.info); if (!empresaId && r.info.emissoras[0]) setEmpresaId(r.info.emissoras[0].id); } else toast(r.erro || 'Erro ao carregar.', 'error');
      setCarregando(false);
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, de, ate, recarregar]);

  // atalhos vindos de outras telas: ?fatura=ID (NFS-e da Nota de Débito) · ?remessa=FL_ID
  const pFatura = params.get('fatura');
  const pRemessa = params.get('remessa');
  useEffect(() => {
    if (!accessToken || authLoading || acessoNegado) return;
    if (pFatura) abrirDeFatura(Number(pFatura));
    else if (pRemessa) abrirRemessa(Number(pRemessa));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pFatura, pRemessa, accessToken, authLoading, acessoNegado]);

  if (authLoading) return <Carregando />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegadoFiscal />;

  const tok = accessToken as string;
  const atualizar = () => setRecarregar(v => v + 1);
  const emissoras: any[] = info?.emissoras || [];
  const emissora = emissoras.find(e => e.id === empresaId) || emissoras[0];
  const homolog = emissora?.ambiente !== 'PRODUCAO';
  const t = busca.trim().toLowerCase();
  const notas: any[] = (info?.notas || []).filter((x: any) => !t || [x.numero, x.cliente, x.os, x.fl, x.fatura, x.chave].some((y: string | null) => String(y || '').toLowerCase().includes(t)));
  const ehNfe = !['SERVICO', 'LOCACAO'].includes(modo);
  const totalItens = itens.reduce((a, i) => a + Math.round(num(i.quantidade) * num(i.valor_unitario) * 100) / 100, 0);

  function limparForm() {
    setCliente(null); setBuscaCli(''); setAchadosCli([]); setValor(''); setDisc(''); setIssRetido(false); setVinculo({}); setItens([]);
    setBuscaProd(''); setAchadosProd([]); setBuscaFl(''); setAchadosFl([]); setAviso(''); setVol({ quantidade: '', especie: 'VOLUMES', peso_bruto: '', peso_liquido: '' });
    setFrete(0); setForma('15'); setInfoAd(''); setPrefaturas(null);
  }
  function trocarModo(m: Modo) { setModo(m); limparForm(); if (m === 'RETORNO_LOCACAO') setFrete(1); }
  async function escolherCliente(id: number) {
    const r = await dadosClienteAction(id, tok);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    setCliente(r.info); setAchadosCli([]); setBuscaCli('');
  }
  async function procurarCliente(v: string) {
    setBuscaCli(v);
    if (v.trim().length < 2) { setAchadosCli([]); return; }
    const r = await buscarClientesAction(v, tok); if (r.ok) setAchadosCli(r.info);
  }
  async function procurarProduto(v: string) {
    setBuscaProd(v);
    if (v.trim().length < 2) { setAchadosProd([]); return; }
    const r = await buscarProdutosAction(v, tok); if (r.ok) setAchadosProd(r.info);
  }
  async function addProduto(id: number) {
    const r = await itemProdutoAction(id, tok);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    setItens(p => [...p, paraItem(r.info)]); setAchadosProd([]); setBuscaProd('');
  }
  async function procurarFl(v: string) {
    setBuscaFl(v);
    if (v.trim().length < 2) { setAchadosFl([]); return; }
    const r = await buscarFichasLocacaoAction(v, tok); if (r.ok) setAchadosFl(r.info);
  }
  async function carregarRemessa(flId: number) {
    setOcupado(true);
    const r = await prepararRemessaAction(flId, tok);
    setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    const x = r.info;
    setAchadosFl([]); setBuscaFl('');
    setEmpresaId(x.ficha.empresa_id);
    setVinculo({ fichaLocacaoId: x.ficha.id, fichaReservaId: x.ficha.ficha_reserva_id, rotulo: `Ficha de Locação ${x.ficha.numero}` });
    setItens(x.itens.map(paraItem));
    const peso = x.itens.reduce((a: number, i: any) => a + (Number(i.peso) || 0), 0);
    if (peso > 0) setVol(v => ({ ...v, peso_bruto: numBR(peso, 3), peso_liquido: numBR(peso, 3) }));
    const avisos = [x.base === 'PREVISTO' ? 'Nada saiu ainda nesta ficha — itens pelo PREVISTO.' : 'Itens que estão com o cliente agora.'];
    const semV = x.itens.filter((i: any) => !(Number(i.valor_unitario) > 0)).length; if (semV) avisos.push(`${semV} item(ns) sem valor do bem (indenização/custo de reposição) — preencha.`);
    const semN = x.itens.filter((i: any) => String(i.ncm || '').length !== 8).length; if (semN) avisos.push(`${semN} item(ns) sem NCM — preencha.`);
    if (x.remessasExistentes.length) avisos.push(`Já existe remessa ${x.remessasExistentes.map((n: any) => n.numero || 'em processamento').join(', ')} para esta ficha.`);
    setAviso(avisos.join(' '));
    if (x.ficha.parceiro_id) await escolherCliente(x.ficha.parceiro_id);
  }
  async function abrirRemessa(flId: number) {
    setAba('emitir'); trocarModo('REMESSA_LOCACAO');
    await carregarRemessa(flId);
  }
  async function abrirRetorno(nota: any) {
    setAba('emitir'); trocarModo('RETORNO_LOCACAO');
    setOcupado(true);
    const r = await prepararRetornoAction(nota.id, tok);
    setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    const x = r.info;
    setEmpresaId(x.remessa.empresa_id);
    setVinculo({ notaReferenciadaId: x.remessa.id, fichaLocacaoId: x.remessa.ficha_locacao_id, fichaReservaId: x.remessa.ficha_reserva_id, rotulo: `Retorno da remessa nº ${x.remessa.numero}` });
    setItens(x.itens.map(paraItem));
    if (!x.itens.length) setAviso('Tudo desta remessa já retornou.');
    await escolherCliente(x.remessa.parceiro_id);
  }
  async function abrirDeFatura(faturaId: number) {
    setAba('emitir'); trocarModo('SERVICO');
    const r = await prepararNfseFaturaAction(faturaId, tok);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    const x = r.info;
    setPrefaturas(x); setEmpresaId(x.empresaId);
    setVinculo({ faturaId: x.faturaId, fichaReservaId: x.fichaReservaId, rotulo: `Nota de Débito ${x.numero}` });
    setValor(numeroParaMoedaBR(x.valorServicos || x.total)); setDisc(x.discServicos);
    await escolherCliente(x.parceiroId);
  }

  async function emitir() {
    if (!emissora) return;
    if (!cliente) { toast('Escolha o cliente.', 'error'); return; }
    const amb = homolog ? 'HOMOLOGAÇÃO (sem valor fiscal)' : 'PRODUÇÃO — nota com valor fiscal';
    const resumo = ehNfe ? `${itens.length} item(ns) · ${formatarMoeda(totalItens)}` : formatarMoeda(num(valor));
    if (!(await confirmar({ title: `Emitir ${MODOS.find(m => m.m === modo)?.rot}`, message: `${cliente.nome} · ${resumo}\nAmbiente: ${amb}.`, confirmLabel: 'Emitir' }))) return;
    setOcupado(true);
    const r = ehNfe
      ? await emitirNfeAction({
          empresaId: emissora.id, operacao: modo, parceiroId: cliente.id, informacoes: infoAd || null, modalidadeFrete: frete, formaPagamento: forma,
          volumes: { quantidade: num(vol.quantidade), especie: vol.especie, peso_bruto: num(vol.peso_bruto), peso_liquido: num(vol.peso_liquido) },
          itens: itens.map(i => ({ produto_id: i.produto_id, codigo: i.codigo, descricao: i.descricao, ncm: i.ncm.replace(/\D/g, ''), unidade: i.unidade, quantidade: num(i.quantidade), valor_unitario: num(i.valor_unitario), origem: i.origem })),
          fichaReservaId: vinculo.fichaReservaId || null, fichaLocacaoId: vinculo.fichaLocacaoId || null, notaReferenciadaId: vinculo.notaReferenciadaId || null,
        }, tok)
      : await emitirNfseAction({ empresaId: emissora.id, operacao: modo as 'SERVICO' | 'LOCACAO', parceiroId: cliente.id, valor: num(valor), discriminacao: disc, issRetido, faturaId: vinculo.faturaId || null, fichaReservaId: vinculo.fichaReservaId || null }, tok);
    setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha ao emitir.', 'error'); return; }
    const st = r.info.status;
    toast(st === 'AUTORIZADA' ? 'Nota autorizada.' : st === 'ERRO' ? `Recusada: ${r.info.mensagem}` : 'Enviada — aguardando autorização (atualize em instantes).', st === 'ERRO' ? 'error' : st === 'AUTORIZADA' ? 'success' : 'info');
    if (st !== 'ERRO') { limparForm(); setAba('notas'); if (pFatura || pRemessa) router.replace('/admin/fiscal/notas'); }
    atualizar();
  }

  const consultar = async (n: any) => { setOcupado(true); const r = await consultarNotaAction(n.id, tok); setOcupado(false); if (!r.ok) toast(r.erro || 'Falha.', 'error'); else if (r.info.mensagem) toast(r.info.mensagem, r.info.status === 'ERRO' ? 'error' : 'info'); atualizar(); };
  const arquivo = async (n: any, qual: 'pdf' | 'xml' | 'cce') => { setOcupado(true); const r = await arquivoNotaAction(n.id, qual, tok); setOcupado(false); if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; } baixar(r.info.base64, r.info.nome, r.info.tipo); };
  const cancelar = async (n: any) => {
    // NF-e em MDF-e: a SEFAZ recusa o cancelamento (mesmo com o MDF-e encerrado) — avisa antes de pedir a justificativa
    if (n.tipo === 'NFE' && n.mdfe_status) {
      const mdfe = `MDF-e nº ${n.mdfe_numero}`;
      if (n.mdfe_status !== 'ENCERRADO') {
        if (await confirmar({ title: `NF-e nº ${n.numero} está no ${mdfe}`, message: `A SEFAZ não cancela NF-e que está em MDF-e.\n\n1. Cancele primeiro o ${mdfe} (Fiscal › MDF-e — até 24h da autorização e antes de encerrar).\n2. Depois cancele esta NF-e.`, confirmLabel: 'Ir para o MDF-e', cancelLabel: 'Fechar' })) router.push('/admin/fiscal/mdfe');
      } else if (await confirmar({ title: `NF-e nº ${n.numero} não pode ser cancelada`, message: `Ela está no ${mdfe}, já encerrado. A SEFAZ não cancela NF-e que está em MDF-e e não cancela MDF-e encerrado.\n\nPara corrigir, use a carta de correção (não vale para valores, impostos, emitente/destinatário e datas) ou fale com o contador.`, confirmLabel: 'Carta de correção', cancelLabel: 'Fechar' })) cce(n);
      return;
    }
    const j = await pedir({ title: `Cancelar ${n.tipo === 'NFE' ? 'NF-e' : 'NFS-e'} nº ${n.numero || ''}`, message: 'Justificativa (15 a 255 caracteres). A NF-e só pode ser cancelada em até 24h da autorização.', defaultValue: '', confirmLabel: 'Cancelar nota' });
    if (!j) return;
    setOcupado(true); const r = await cancelarNotaAction(n.id, j, tok); setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast('Nota cancelada.', 'success'); atualizar();
  };
  const cce = async (n: any) => {
    const c = await pedir({ title: `Carta de correção — NF-e nº ${n.numero}`, message: 'Texto da correção (15 a 1000 caracteres). Não corrige valores, impostos, emitente/destinatário nem datas; a última carta substitui as anteriores.', defaultValue: '', confirmLabel: 'Enviar' });
    if (!c) return;
    setOcupado(true); const r = await cartaCorrecaoAction(n.id, c, tok); setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast('Carta de correção registrada.', 'success'); atualizar();
  };

  const setItem = (k: number, campo: keyof Item, v: string) => setItens(p => p.map((x, i) => (i === k ? { ...x, [campo]: v } : x)));

  return (
    <div className="min-h-screen bg-canvas text-ink pt-6 pb-16 px-3 md:px-8">
      <div className="max-w-7xl mx-auto space-y-4">
        <CabecalhoFiscal titulo="Notas Fiscais" subtitulo="NF-e e NFS-e pela Focus NFe. A locação segue na Nota de Débito; aqui saem as notas fiscais." emissoras={emissoras} ativaId={emissora?.id ?? null} onEscolher={setEmpresaId} travaMotivo={vinculo.rotulo ? `A nota em preparo é da ${emissora?.nome} (${vinculo.rotulo})` : null} />
        {!carregando && !emissoras.length && <div className="bg-white border border-line rounded-lg p-6 text-sm text-gray-600">Nenhuma empresa sua emite nota fiscal pelo sistema (rode o SQL <code>fiscal_notas.sql</code>; só a Rentech emite).</div>}

        <div className="flex gap-1 border-b border-line">
          {([['notas', 'Notas emitidas'], ['emitir', 'Emitir']] as [typeof aba, string][]).map(([k, r]) => (
            <button key={k} onClick={() => setAba(k)} className={`px-4 py-2 text-xs font-bold rounded-t-lg ${aba === k ? 'bg-white border border-b-white border-line text-navy -mb-px' : 'text-gray-500 hover:text-navy'}`}>{r}</button>
          ))}
        </div>

        {/* ============================== NOTAS ============================== */}
        {aba === 'notas' && (
          <div className="bg-white rounded-xl border border-line shadow-sm p-4 space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs"><span className={lbl}>De</span><input type="date" value={de} onChange={e => setDe(e.target.value)} className={inp} /></label>
              <label className="text-xs"><span className={lbl}>Até</span><input type="date" value={ate} onChange={e => setAte(e.target.value)} className={inp} /></label>
              <label className="text-xs flex-1 min-w-[200px]"><span className={lbl}>Buscar</span><input value={busca} onChange={e => setBusca(e.target.value)} placeholder="nº, cliente, OS, ficha, chave…" className={inp} /></label>
              <button onClick={atualizar} disabled={carregando} className={botaoCls('primario')}>Atualizar</button>
            </div>
            {carregando ? <p className="text-sm text-gray-500 p-4">Carregando…</p> : !notas.length ? <p className="text-sm text-gray-500 p-4">Nenhuma nota no período.</p> : (
              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead><tr className={tab.cabecalho}><th className={tab.th}>Nº</th><th className={tab.th}>Tipo</th><th className={tab.th}>Cliente</th><th className={tab.th}>Vínculo</th><th className={`${tab.th} text-right`}>Valor</th><th className={tab.th}>Situação</th><th className={tab.th}></th></tr></thead>
                  <tbody>
                    {notas.map(x => (
                      <tr key={x.id} className={`${tab.linha} align-top`}>
                        <td className="px-3 py-2 font-semibold whitespace-nowrap">{x.numero || '—'}{x.serie ? <span className="text-gray-400 font-normal"> s{x.serie}</span> : null}<div className="text-[11px] text-gray-400 font-normal">{new Date(x.criado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}</div></td>
                        <td className="px-3 py-2 whitespace-nowrap">{OPERACAO[x.operacao] || x.operacao}{x.ambiente !== 'PRODUCAO' && <div className="text-[11px] font-medium text-amber-700">homologação</div>}</td>
                        <td className="px-3 py-2">{x.cliente}</td>
                        <td className="px-3 py-2 text-xs text-gray-600">{[x.os, x.fl && `FL ${x.fl}`, x.fatura && `ND ${x.fatura}`].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{formatarMoeda(Number(x.valor_total))}</td>
                        <td className="px-3 py-2 max-w-[280px]">
                          <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${STATUS[x.status]?.cls || ''}`}>{STATUS[x.status]?.rot || x.status}</span>
                          {x.cce > 0 && <span className="ml-1 text-[11px] font-medium text-violet-700">CC-e</span>}
                          {x.mensagem && x.status !== 'AUTORIZADA' && <div className={`text-[11px] mt-1 ${x.status === 'ERRO' ? 'text-red-700' : 'text-gray-500'}`}>{x.mensagem}</div>}
                          {x.motivo_cancelamento && <div className="text-[11px] mt-1 text-gray-500">{x.motivo_cancelamento}</div>}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1 justify-end">
                            {x.status === 'PROCESSANDO' && <button disabled={ocupado} onClick={() => consultar(x)} className={mini}>Consultar</button>}
                            {x.tem_pdf && <button disabled={ocupado} onClick={() => arquivo(x, 'pdf')} className={mini}>{x.tipo === 'NFE' ? 'DANFE' : 'PDF'}</button>}
                            {x.tem_xml && <button disabled={ocupado} onClick={() => arquivo(x, 'xml')} className={mini}>XML</button>}
                            {x.cce > 0 && <button disabled={ocupado} onClick={() => arquivo(x, 'cce')} className={mini}>CC-e</button>}
                            {x.status === 'AUTORIZADA' && x.operacao === 'REMESSA_LOCACAO' && <button disabled={ocupado} onClick={() => abrirRetorno(x)} className={`${mini} text-accent`}>Retorno</button>}
                            {x.status === 'AUTORIZADA' && ['REMESSA_LOCACAO', 'RETORNO_LOCACAO', 'VENDA_ATIVO', 'VENDA_MERCADORIA'].includes(x.operacao) && (
                              x.mdfe_status ? <span className="text-[11px] font-medium px-2 py-1 rounded-md bg-emerald-50 text-emerald-700" title={`MDF-e ${x.mdfe_status.toLowerCase()}`}>✓ MDF-e</span>
                              : x.mdfe_pendente ? <button disabled={ocupado} onClick={() => router.push(`/admin/fiscal/mdfe?nota=${x.id}`)} className={`${mini} bg-amber-50 border-amber-300 text-amber-800`} title={`Viagem para ${x.uf_destino}: MDF-e obrigatório`}>MDF-e obrigatório</button>
                              : <button disabled={ocupado} onClick={() => router.push(`/admin/fiscal/mdfe?nota=${x.id}`)} className={mini} title="Dentro de SP o MDF-e é opcional">MDF-e</button>
                            )}
                            {x.status === 'AUTORIZADA' && x.tipo === 'NFE' && <button disabled={ocupado} onClick={() => cce(x)} className={mini}>Corrigir</button>}
                            {x.status === 'AUTORIZADA' && <button disabled={ocupado} onClick={() => cancelar(x)} className={`${mini} text-red-700`}>Cancelar</button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ============================== EMITIR ============================== */}
        {aba === 'emitir' && emissora && (
          <div className="bg-white rounded-xl border border-line shadow-sm p-4 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              {MODOS.map(m => (
                <button key={m.m} onClick={() => trocarModo(m.m)} className={`text-left rounded-lg border p-3 transition-colors ${modo === m.m ? 'border-accent bg-[#EFF6FF]' : 'border-line hover:bg-surface-alt'}`}>
                  <div className="text-xs font-medium text-navy">{m.rot}</div>
                  <div className="text-[11px] text-gray-500">{m.dica}</div>
                </button>
              ))}
            </div>

            {vinculo.rotulo && <div className="text-xs bg-surface-muted rounded-lg px-3 py-2">Vinculada a <strong>{vinculo.rotulo}</strong> <button onClick={limparForm} className="ml-2 text-accent font-semibold hover:underline">limpar</button></div>}
            {aviso && <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2">{aviso}</div>}

            {modo === 'REMESSA_LOCACAO' && !vinculo.fichaLocacaoId && (
              <div className="relative max-w-lg">
                <label className="text-xs"><span className={lbl}>Ficha de Locação</span><input value={buscaFl} onChange={e => procurarFl(e.target.value)} placeholder="nº da ficha (ex.: 07050/A)" className={inp} /></label>
                {achadosFl.length > 0 && <div className="absolute z-20 mt-1 w-full bg-white border border-line rounded-lg shadow-lg max-h-64 overflow-y-auto">{achadosFl.map(f => <button key={f.id} onClick={() => carregarRemessa(f.id)} className="block w-full text-left px-3 py-2 text-sm hover:bg-surface-muted"><strong>{f.numero}</strong> · {f.cliente}{f.origem === 'P2S' ? <span className="text-[11px] text-gray-400"> (P2S)</span> : null}</button>)}</div>}
              </div>
            )}
            {modo === 'RETORNO_LOCACAO' && !vinculo.notaReferenciadaId && <p className="text-sm text-gray-600">O retorno sai a partir de uma remessa autorizada: em <strong>Notas emitidas</strong>, use o botão <strong>Retorno</strong> na remessa.</p>}

            {(modo !== 'RETORNO_LOCACAO' || vinculo.notaReferenciadaId) && (
              <>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="relative">
                    <span className={lbl}>Cliente{modo === 'RETORNO_LOCACAO' ? ' (quem devolve)' : ''}</span>
                    {cliente ? (
                      <div className="mt-1 border border-line rounded-lg px-3 py-2 text-sm">
                        <div className="flex justify-between gap-2"><strong>{cliente.nome}</strong>{!['REMESSA_LOCACAO', 'RETORNO_LOCACAO'].includes(modo) || !vinculo.rotulo ? <button onClick={() => setCliente(null)} className="text-xs text-accent font-semibold">trocar</button> : null}</div>
                        <div className="text-xs text-gray-500">{cliente.doc || 'sem documento'}{cliente.ie ? ` · IE ${cliente.ie}` : ''} · {[cliente.cidade, cliente.uf].filter(Boolean).join('/') || 'sem cidade'}</div>
                        {cliente.faltas?.length > 0 && <div className="text-xs text-red-700 mt-1">Cadastro incompleto{ehNfe ? ' (a NF-e exige)' : ''}: falta {cliente.faltas.join(', ')} — corrija em Comercial › Parceiros.</div>}
                      </div>
                    ) : (
                      <>
                        <input value={buscaCli} onChange={e => procurarCliente(e.target.value)} placeholder="nome ou CNPJ/CPF" className={inp} />
                        {achadosCli.length > 0 && <div className="absolute z-20 mt-1 w-full bg-white border border-line rounded-lg shadow-lg max-h-64 overflow-y-auto">{achadosCli.map(c => <button key={c.id} onClick={() => escolherCliente(c.id)} className="block w-full text-left px-3 py-2 text-sm hover:bg-surface-muted"><strong>{c.nome}</strong> <span className="text-xs text-gray-500">{c.doc} {c.cidade}</span></button>)}</div>}
                      </>
                    )}
                  </div>
                  {!ehNfe && (
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs"><span className={lbl}>Valor (R$)</span><input placeholder="0,00" value={valor} onChange={e => setValor(mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`${inp} text-right tabular-nums`} /></label>
                      {modo === 'SERVICO' && <label className="text-xs flex items-end gap-2 pb-2"><input type="checkbox" checked={issRetido} onChange={e => setIssRetido(e.target.checked)} /> ISS retido pelo tomador</label>}
                      {prefaturas && (
                        <div className="col-span-2 flex flex-wrap gap-2 text-xs">
                          <button onClick={() => { setModo('SERVICO'); setValor(numeroParaMoedaBR(prefaturas.valorServicos)); setDisc(prefaturas.discServicos); }} className={mini}>Só os serviços ({formatarMoeda(prefaturas.valorServicos)})</button>
                          <button onClick={() => { setModo('LOCACAO'); setValor(numeroParaMoedaBR(prefaturas.total - prefaturas.valorServicos)); setDisc(prefaturas.discLocacao); }} className={mini}>Locação ({formatarMoeda(prefaturas.total - prefaturas.valorServicos)})</button>
                          <button onClick={() => { setValor(numeroParaMoedaBR(prefaturas.total)); }} className={mini}>Nota inteira ({formatarMoeda(prefaturas.total)})</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {!ehNfe && (
                  <label className="text-xs block"><span className={lbl}>Discriminação</span>
                    <textarea value={disc} onChange={e => setDisc(e.target.value)} rows={4} className={inp} placeholder={modo === 'LOCACAO' ? ((info?.parametros || []).find((x: any) => x.empresa_id === emissora?.id)?.nfse_locacao_discriminacao_padrao || '') : 'Descreva o serviço prestado'} />
                  </label>
                )}

                {ehNfe && (
                  <>
                    {['VENDA_ATIVO', 'VENDA_MERCADORIA'].includes(modo) && (
                      <div className="relative max-w-lg">
                        <label className="text-xs"><span className={lbl}>Adicionar produto</span><input value={buscaProd} onChange={e => procurarProduto(e.target.value)} placeholder="nome ou código" className={inp} /></label>
                        {achadosProd.length > 0 && <div className="absolute z-20 mt-1 w-full bg-white border border-line rounded-lg shadow-lg max-h-64 overflow-y-auto">{achadosProd.map(p => <button key={p.id} onClick={() => addProduto(p.id)} className="block w-full text-left px-3 py-2 text-sm hover:bg-surface-muted">{p.nome} <span className="text-xs text-gray-400">{p.codigo}</span></button>)}</div>}
                      </div>
                    )}
                    <div className="overflow-x-auto border border-line rounded-lg">
                      <table className={tab.tabela}>
                        <thead><tr className={tab.cabecalho}><th className={tab.th}>Item</th><th className={`${tab.th} w-28`}>NCM</th><th className={`${tab.th} w-16`}>Un</th><th className={`${tab.th} w-24 text-right`}>Qtd</th><th className={`${tab.th} w-28 text-right`}>{modo.startsWith('VENDA') ? 'Valor unit.' : 'Valor do bem'}</th><th className={`${tab.th} w-28 text-right`}>Total</th><th className={`${tab.th} w-8`}></th></tr></thead>
                        <tbody>
                          {itens.map((i, k) => (
                            <tr key={k} className={tab.linha}>
                              <td className="px-3 py-2">{i.descricao}<div className="text-[11px] text-gray-400">{i.codigo}</div></td>
                              <td className="p-1"><input value={i.ncm} onChange={e => setItem(k, 'ncm', e.target.value)} className={`w-full border rounded px-2 py-1 ${i.ncm.replace(/\D/g, '').length === 8 ? 'border-line' : 'border-red-400 bg-red-50'}`} /></td>
                              <td className="p-1"><input value={i.unidade} onChange={e => setItem(k, 'unidade', e.target.value)} className="w-full border border-line rounded px-2 py-1" /></td>
                              <td className="p-1"><input value={i.quantidade} onChange={e => setItem(k, 'quantidade', e.target.value)} inputMode="decimal" className="w-full border border-line rounded px-2 py-1 text-right" /></td>
                              <td className="p-1"><input placeholder="0,00" value={i.valor_unitario} onChange={e => setItem(k, 'valor_unitario', mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`w-full border rounded px-2 py-1 text-right ${num(i.valor_unitario) > 0 ? 'border-line' : 'border-red-400 bg-red-50'}`} /></td>
                              <td className="px-3 py-2 text-right font-semibold">{formatarMoeda(Math.round(num(i.quantidade) * num(i.valor_unitario) * 100) / 100)}</td>
                              <td className="p-1 text-center"><button onClick={() => setItens(p => p.filter((_, j) => j !== k))} className="text-red-600 font-bold" title="Remover">×</button></td>
                            </tr>
                          ))}
                          {!itens.length && <tr><td colSpan={7} className="p-3 text-gray-400">Sem itens.</td></tr>}
                          {itens.length > 0 && <tr className="font-bold"><td colSpan={5} className="p-2 text-right">Total da nota</td><td className="px-3 py-2 text-right">{formatarMoeda(totalItens)}</td><td /></tr>}
                        </tbody>
                      </table>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                      <label className="text-xs"><span className={lbl}>Volumes</span><input value={vol.quantidade} onChange={e => setVol(v => ({ ...v, quantidade: e.target.value }))} inputMode="numeric" className={inp} /></label>
                      <label className="text-xs"><span className={lbl}>Espécie</span><input value={vol.especie} onChange={e => setVol(v => ({ ...v, especie: e.target.value }))} className={inp} /></label>
                      <label className="text-xs"><span className={lbl}>Peso bruto (kg)</span><input value={vol.peso_bruto} onChange={e => setVol(v => ({ ...v, peso_bruto: e.target.value }))} inputMode="decimal" className={inp} /></label>
                      <label className="text-xs"><span className={lbl}>Peso líquido (kg)</span><input value={vol.peso_liquido} onChange={e => setVol(v => ({ ...v, peso_liquido: e.target.value }))} inputMode="decimal" className={inp} /></label>
                      <label className="text-xs"><span className={lbl}>Frete</span><select value={frete} onChange={e => setFrete(Number(e.target.value))} className={inp}>{FRETES.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></label>
                      {modo.startsWith('VENDA') && <label className="text-xs"><span className={lbl}>Pagamento</span><select value={forma} onChange={e => setForma(e.target.value)} className={inp}>{FORMAS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></label>}
                    </div>
                    <label className="text-xs block"><span className={lbl}>Informações complementares</span>
                      <textarea value={infoAd} onChange={e => setInfoAd(e.target.value)} rows={2} className={inp} placeholder="Ex.: evento, local de montagem, nº da OS. O texto padrão da operação é acrescentado automaticamente." />
                    </label>
                  </>
                )}

                <div className="flex flex-wrap items-center justify-end gap-3">
                  <span className="text-xs text-gray-500">{homolog ? 'Homologação — sem valor fiscal' : 'PRODUÇÃO — nota com valor fiscal'}</span>
                  <button onClick={emitir} disabled={ocupado || !cliente || (ehNfe ? !itens.length : num(valor) <= 0)} className={`${btn} ${homolog ? 'bg-navy hover:bg-navy-hover' : 'bg-red-700 hover:bg-red-800'} text-white`}>{ocupado ? 'Enviando…' : 'Emitir nota'}</button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ============================== MDF-e ============================== */}

        {/* ============================== PARÂMETROS ============================== */}
      </div>
    </div>
  );
}

export default function NotasFiscaisPage() {
  return (
    <Suspense fallback={null}>
      <Conteudo />
      <Analytics />
    </Suspense>
  );
}
