"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import * as XLSX from 'xlsx';
import {
  listarTitulosAction, buscarClientesTituloAction, criarTituloAvulsoAction, baixarTituloAction, estornarBaixaAction, cancelarTituloAction,
  previaBoletoAction, simularBoletoAction, emitirBoletoAction, pdfBoletoAction, baixarBoletoItauAction,
} from './actions';
import { formatarLinhaDigitavel } from '../../../lib/boletoMulta';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import CampoBusca, { type OpcaoBusca } from '../../../components/ui/CampoBusca';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR } from '../../../lib/formatadores';
import { somarDias, hojeISO } from '../../../lib/locacao/datas';

// Títulos a Receber de locação (2026-11-17, Fase 3a). Regras em ./actions.ts.

interface Titulo {
  id: number; empresa_id: number; parceiro_id: number; origem: 'FICHA' | 'AVARIA' | 'AVULSO' | 'REPOSICAO'; ficha_id: number | null; avaria_id: number | null;
  descricao: string; parcela: number; total_parcelas: number; valor: number; data_emissao: string; vencimento: string;
  status: 'ABERTO' | 'PAGO' | 'CANCELADO'; forma_pagamento: string | null; data_pagamento: string | null; valor_pago: number | null;
  juros_multa: number; desconto: number; observacoes: string | null; motivo_cancelamento: string | null;
  boleto_status: 'NAO_EMITIDO' | 'EMITIDO' | 'ERRO' | 'BAIXADO'; boleto_nosso_numero: string | null; boleto_linha_digitavel: string | null;
  boleto_pix_copia_cola: string | null; boleto_emitido_em: string | null; boleto_emitido_por: string | null; boleto_erro: string | null;
  boleto_baixa_pendente: string | null;
  cliente_nome: string; ficha_numero: string | null; criado_por: string; baixado_por: string | null;
}
type Situacao = 'abertos' | 'vencidos' | 'a_vencer' | 'pagos' | 'cancelados' | 'todos';
const FORMAS = ['PIX', 'BOLETO', 'TRANSFERÊNCIA', 'CARTÃO', 'DINHEIRO', 'OUTRO'];
interface PreviaBoleto {
  pagador: { nome: string; nomeFantasia: string | null; documento: string; logradouro: string; bairro: string; cidade: string; uf: string; cep: string };
  faltas: string[]; erroConta: string | null; idBeneficiario: string | null; chavePix: string; proximoNossoNumero: string;
  pendenteConfirmacao: boolean; vencimentoSugerido: string; podeEmitir: boolean; ultimoErro: string | null;
}
interface DadosBoleto { nossoNumero: string; recuperado?: boolean; dados: { linhaDigitavel: string | null; pixCopiaECola: string | null; idBoleto: string | null; txid: string | null } }
type ResultadoLote = { id: number; ok: boolean; msg: string };
const temBoleto = (t: { boleto_status: string }) => t.boleto_status === 'EMITIDO' || t.boleto_status === 'BAIXADO';
// BAIXADO = saiu do banco: pago (aviso do Itaú) ou baixado por nós no cancelamento
function situacaoBoleto(t: { status: string; boleto_status: string }): { rotulo: string; cor: string } {
  if (t.boleto_status === 'EMITIDO') return t.status === 'CANCELADO'
    ? { rotulo: '⚠ Boleto ativo — baixar no Itaú', cor: 'bg-amber-100 text-amber-800' }
    : { rotulo: '🧾 Boleto emitido', cor: 'bg-indigo-100 text-indigo-700' };
  return t.status === 'PAGO'
    ? { rotulo: '🧾 Boleto pago', cor: 'bg-emerald-100 text-emerald-700' }
    : { rotulo: '🧾 Boleto baixado', cor: 'bg-gray-100 text-gray-600' };
}
const docFormatado = (d: string) => d.length === 14
  ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  : d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
function baixarPdf(base64: string, nome: string) {
  const bin = atob(base64); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function lerValor(s: string): number | null {
  const t = (s || '').replace(/\s|R\$/g, '');
  if (!t) return null;
  const v = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(v) ? v : NaN;
}

export default function TitulosReceberPage() {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();
  const pedir = usePrompt();
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [empresas, setEmpresas] = useState<{ id: number; nome: string }[]>([]);
  const [titulos, setTitulos] = useState<Titulo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [situacao, setSituacao] = useState<Situacao>('abertos');
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  const [origem, setOrigem] = useState('');
  const [busca, setBusca] = useState('');
  const [baixa, setBaixa] = useState<Titulo | null>(null);
  const [formBaixa, setFormBaixa] = useState({ data: '', valor: '', forma: 'PIX', juros: '', desconto: '', obs: '' });
  const [modalNovo, setModalNovo] = useState(false);
  const [novo, setNovo] = useState({ empresa_id: 0, descricao: '', valor: '', vencimento: '', obs: '' });
  const [clienteNovo, setClienteNovo] = useState<OpcaoBusca | null>(null);
  const [salvando, setSalvando] = useState(false);
  // boleto (BoleCode Itaú)
  const [podeEmitirBoleto, setPodeEmitirBoleto] = useState(false);
  const [boleto, setBoleto] = useState<Titulo | null>(null);
  const [previa, setPrevia] = useState<PreviaBoleto | null>(null);
  const [vencBoleto, setVencBoleto] = useState('');
  const [resultadoBoleto, setResultadoBoleto] = useState<{ etapa: 'simulacao' | 'efetivacao'; info: DadosBoleto } | { erro: string } | null>(null);
  const [processandoBoleto, setProcessandoBoleto] = useState<'' | 'previa' | 'simular' | 'emitir' | 'pdf' | 'baixa'>('');
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [lote, setLote] = useState<{ etapa: 'simulacao' | 'efetivacao'; feitos: number; total: number; resultados: ResultadoLote[]; rodando: boolean } | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const r = await listarTitulosAction(accessToken);
    if (r.ok) { setEmpresas(r.info.empresas); setTitulos(r.info.titulos); setPodeEmitirBoleto(!!r.info.podeEmitirBoleto); }
    else toast(r.erro || 'Erro.', 'error');
    setCarregando(false);
  }, [accessToken, toast]);
  useEffect(() => { if (!authLoading && !acessoNegado && !erro && accessToken) carregar(); }, [authLoading, acessoNegado, erro, accessToken, carregar]);
  const buscarCli = useCallback(async (t: string) => { const r = await buscarClientesTituloAction(t, accessToken); return r.ok ? r.info : []; }, [accessToken]);

  const hoje = hojeISO();
  const em7 = somarDias(hoje, 7);
  const daEmp = titulos.filter(t => filtroEmpresa === null || t.empresa_id === filtroEmpresa);
  const abertos = daEmp.filter(t => t.status === 'ABERTO');
  const vencidos = abertos.filter(t => t.vencimento < hoje);
  const aVencer = abertos.filter(t => t.vencimento >= hoje);
  const prox7 = aVencer.filter(t => t.vencimento <= em7);
  const recebidoMes = daEmp.filter(t => t.status === 'PAGO' && (t.data_pagamento || '').slice(0, 7) === hoje.slice(0, 7));
  const soma = (l: Titulo[], campo: 'valor' | 'valor_pago' = 'valor') => l.reduce((s, t) => s + Number(t[campo] || 0), 0);

  const visiveis = daEmp.filter(t => {
    if (situacao === 'abertos' && t.status !== 'ABERTO') return false;
    if (situacao === 'vencidos' && !(t.status === 'ABERTO' && t.vencimento < hoje)) return false;
    if (situacao === 'a_vencer' && !(t.status === 'ABERTO' && t.vencimento >= hoje)) return false;
    if (situacao === 'pagos' && t.status !== 'PAGO') return false;
    if (situacao === 'cancelados' && t.status !== 'CANCELADO') return false;
    if (origem && t.origem !== origem) return false;
    const b = busca.trim().toLowerCase();
    if (b && ![t.cliente_nome, t.descricao, t.ficha_numero, String(t.id)].some(x => (x || '').toLowerCase().includes(b))) return false;
    return true;
  });

  const selecionaveis = visiveis.filter(t => t.status === 'ABERTO' && !temBoleto(t));

  const abrirBaixa = (t: Titulo) => {
    setFormBaixa({ data: hoje, valor: String(t.valor).replace('.', ','), forma: 'PIX', juros: '', desconto: '', obs: '' });
    setBaixa(t);
  };
  const confirmarBaixa = async () => {
    if (!baixa) return;
    const v = lerValor(formBaixa.valor), j = lerValor(formBaixa.juros), d = lerValor(formBaixa.desconto);
    if (!v || Number.isNaN(v) || Number.isNaN(j) || Number.isNaN(d)) return toast('Valores inválidos.', 'error');
    setSalvando(true);
    const r = await baixarTituloAction(baixa.id, { data_pagamento: formBaixa.data, valor_pago: v, forma_pagamento: formBaixa.forma, juros_multa: j || 0, desconto: d || 0, observacoes: formBaixa.obs }, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast('Recebimento registrado.', 'success'); setBaixa(null); carregar();
  };
  const estornar = async (t: Titulo) => {
    if (!(await confirmar({ title: 'Estornar baixa', danger: true, confirmLabel: 'Estornar', message: `Voltar o título #${t.id} para "em aberto"?` }))) return;
    const r = await estornarBaixaAction(t.id, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    carregar();
  };
  const cancelar = async (t: Titulo) => {
    const comBoleto = t.boleto_status === 'EMITIDO';
    const m = await pedir({
      title: `Cancelar título #${t.id}`,
      message: comBoleto ? `Motivo do cancelamento (o boleto ${t.boleto_nosso_numero} é baixado no Itaú antes):` : 'Motivo do cancelamento:',
      placeholder: 'Ex.: renegociado, cliente desistiu',
    });
    if (m === null) return;
    let r = await cancelarTituloAction(t.id, m, accessToken);
    // o Itaú não baixou o boleto: o título NÃO foi cancelado; pergunta se cancela mesmo assim
    if (!r.ok && r.info?.baixaFalhou) {
      const mesmoAssim = await confirmar({
        title: 'Boleto não foi baixado no Itaú', danger: true, confirmLabel: 'Cancelar mesmo assim',
        message: `${r.erro} — Se cancelar mesmo assim, o boleto continua ativo no banco e o cliente ainda consegue pagar. O título fica marcado "baixar no Itaú" e o botão 🧾 Boleto tenta a baixa de novo; ou dê baixa no Itaú Empresas.`,
      });
      if (!mesmoAssim) return;
      r = await cancelarTituloAction(t.id, m, accessToken, true);
    }
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    if (r.info?.boletoBaixado) toast(`Título cancelado e boleto ${t.boleto_nosso_numero} baixado no Itaú.`, 'success');
    carregar();
  };
  const baixarNoItau = async (t: Titulo) => {
    setProcessandoBoleto('baixa');
    const r = await baixarBoletoItauAction(t.id, accessToken);
    setProcessandoBoleto('');
    if (!r.ok) { toast(r.erro || 'Erro.', 'error'); carregar(); return; }
    toast(`Boleto ${t.boleto_nosso_numero} baixado no Itaú.`, 'success');
    setBoleto(null); carregar();
  };
  // ---------------- boleto (BoleCode Itaú) ----------------
  const abrirBoleto = async (t: Titulo) => {
    setBoleto(t); setPrevia(null); setResultadoBoleto(null);
    if (temBoleto(t)) return;
    setProcessandoBoleto('previa');
    const r = await previaBoletoAction(t.id, accessToken);
    setProcessandoBoleto('');
    if (!r.ok) { toast(r.erro || 'Erro.', 'error'); setBoleto(null); return; }
    setPrevia(r.info); setVencBoleto(r.info.vencimentoSugerido);
  };
  const simularBoleto = async () => {
    if (!boleto) return;
    setProcessandoBoleto('simular'); setResultadoBoleto(null);
    const r = await simularBoletoAction(boleto.id, vencBoleto, accessToken);
    setProcessandoBoleto('');
    setResultadoBoleto(r.ok ? { etapa: 'simulacao', info: r.info } : { erro: r.erro || 'Erro.' });
  };
  const emitirBoleto = async () => {
    if (!boleto) return;
    if (!(await confirmar({
      title: 'Emitir boleto de verdade', danger: true, confirmLabel: 'Emitir boleto',
      message: `Registrar no Itaú o boleto de ${formatarMoeda(Number(boleto.valor))} para ${boleto.cliente_nome}, vencimento ${formatarDataBR(vencBoleto)}? É um boleto REAL: o cliente consegue pagar (boleto ou PIX) e o valor entra na conta. Enquanto o P2S for oficial, cuidado para não cobrar duas vezes.`,
    }))) return;
    setProcessandoBoleto('emitir'); setResultadoBoleto(null);
    const r = await emitirBoletoAction(boleto.id, vencBoleto, accessToken);
    setProcessandoBoleto('');
    setResultadoBoleto(r.ok ? { etapa: 'efetivacao', info: r.info } : { erro: r.erro || 'Erro.' });
    if (r.ok) toast(r.info.recuperado ? 'O boleto já estava registrado no Itaú — dados recuperados.' : 'Boleto emitido.', 'success');
    carregar();
  };
  const pdfBoleto = async (t: Titulo) => {
    setProcessandoBoleto('pdf');
    const r = await pdfBoletoAction(t.id, accessToken);
    setProcessandoBoleto('');
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    baixarPdf(r.info.base64, r.info.nome);
  };
  const copiar = async (texto: string, oque: string) => {
    try { await navigator.clipboard.writeText(texto); toast(`${oque} copiado.`, 'success'); } catch { toast('Não foi possível copiar.', 'error'); }
  };
  const alternarSelecao = (id: number) => setSelecionados(prev => {
    const novo = new Set(prev);
    if (novo.has(id)) novo.delete(id); else novo.add(id);
    return novo;
  });
  // Lote: um título por vez, com progresso (cada chamada é uma action curta)
  const rodarLote = async (etapa: 'simulacao' | 'efetivacao') => {
    const lista = titulos.filter(t => selecionados.has(t.id) && t.status === 'ABERTO' && !temBoleto(t));
    if (!lista.length) return;
    if (etapa === 'efetivacao' && !(await confirmar({
      title: `Emitir ${lista.length} boleto(s) de verdade`, danger: true, confirmLabel: 'Emitir boletos',
      message: `Registrar no Itaú ${lista.length} boleto(s), total ${formatarMoeda(soma(lista))}, cada um com o vencimento do próprio título? São boletos REAIS que os clientes conseguem pagar. Títulos com vencimento no passado ficam de fora (emita pela linha, escolhendo a nova data).`,
    }))) return;
    const resultados: ResultadoLote[] = [];
    setLote({ etapa, feitos: 0, total: lista.length, resultados, rodando: true });
    for (const t of lista) {
      const r = t.vencimento < hoje
        ? { ok: false, erro: 'vencimento no passado — emita pela linha escolhendo a nova data', info: null }
        : etapa === 'simulacao' ? await simularBoletoAction(t.id, t.vencimento, accessToken) : await emitirBoletoAction(t.id, t.vencimento, accessToken);
      resultados.push({ id: t.id, ok: r.ok, msg: r.ok ? (etapa === 'simulacao' ? 'aprovado pelo Itaú' : `emitido · nosso número ${r.info.nossoNumero}`) : (r.erro || 'Erro.') });
      setLote({ etapa, feitos: resultados.length, total: lista.length, resultados: [...resultados], rodando: true });
    }
    setLote({ etapa, feitos: resultados.length, total: lista.length, resultados: [...resultados], rodando: false });
    if (etapa === 'efetivacao') { setSelecionados(new Set()); carregar(); }
  };

  const criarAvulso = async () => {
    const v = lerValor(novo.valor);
    if (!clienteNovo) return toast('Escolha o cliente.', 'error');
    if (!v || Number.isNaN(v)) return toast('Valor inválido.', 'error');
    setSalvando(true);
    const r = await criarTituloAvulsoAction({ empresa_id: novo.empresa_id, parceiro_id: Number(clienteNovo.id), descricao: novo.descricao, valor: v, vencimento: novo.vencimento, observacoes: novo.obs }, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast('Título criado.', 'success'); setModalNovo(false); carregar();
  };
  const exportar = () => {
    const ws = XLSX.utils.json_to_sheet(visiveis.map(t => ({
      Título: t.id, Empresa: empresas.find(e => e.id === t.empresa_id)?.nome, Cliente: t.cliente_nome, Descrição: t.descricao, Origem: t.origem, Ficha: t.ficha_numero,
      Parcela: `${t.parcela}/${t.total_parcelas}`, Valor: Number(t.valor), Emissão: t.data_emissao, Vencimento: t.vencimento, Situação: t.status,
      'Pago em': t.data_pagamento, 'Valor pago': t.valor_pago, Forma: t.forma_pagamento,
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Títulos'); XLSX.writeFile(wb, `titulos-receber-${hoje}.xlsx`);
  };

  if (authLoading) return <div className="min-h-screen bg-[#F0F4F8] flex items-center justify-center pt-16"><div className="w-10 h-10 border-4 border-[#E2E8F0] border-t-[#336699] rounded-full animate-spin" /></div>;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) {
    return (
      <div className="min-h-screen bg-[#F0F4F8] flex items-center justify-center p-4">
        <div className="bg-white p-8 rounded-2xl shadow-xl text-center max-w-md w-full border border-red-200">
          <div className="text-5xl mb-4">⛔</div>
          <h2 className="text-xl font-black text-red-600 uppercase tracking-wider mb-2">Acesso Restrito</h2>
          <p className="text-sm text-gray-500 mb-6">Você não possui permissão para acessar os Títulos a Receber.</p>
          <button onClick={() => router.push('/admin/financeiro')} className="bg-[#0C1D4D] text-white px-6 py-3 rounded-lg font-bold uppercase text-xs w-full">Voltar ao Hub</button>
        </div>
      </div>
    );
  }

  const labelCls = 'block text-[10px] font-black text-gray-500 uppercase tracking-wider mb-1';
  const inputCls = 'w-full border border-[#CBD5E1] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#336699]';
  const cartao = (titulo: string, lista: Titulo[], sit: Situacao, cor?: string, campo: 'valor' | 'valor_pago' = 'valor', sub?: string) => (
    <button onClick={() => setSituacao(sit)} className={`text-left bg-white p-4 rounded-2xl border shadow-sm hover:shadow-md min-w-0 ${situacao === sit ? 'border-[#336699]' : 'border-[#E2E8F0]'}`}>
      <p className={`text-lg font-black truncate ${cor || 'text-[#0C1D4D]'}`}>{carregando ? '—' : formatarMoeda(soma(lista, campo))}</p>
      <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider mt-1">{titulo}</p>
      <p className="text-[10px] text-gray-400 mt-1">{carregando ? '' : sub || `${lista.length} título(s)`}</p>
    </button>
  );

  return (
    <div className="min-h-screen bg-[#F0F4F8] font-sans text-[#0A2A4A] flex flex-col pt-16">
      <Analytics />
      <div className="bg-[#E0F2FE] border-b border-[#BAE6FD] px-4 md:px-8 py-4 flex-shrink-0 flex flex-col md:flex-row justify-between items-start md:items-center gap-3 shadow-sm">
        <p className="text-[#0369A1] font-medium text-sm">💵 <strong>Olá, {usuarioAtual}</strong>. Títulos a receber de locação.</p>
        <button onClick={() => router.push('/admin/financeiro')} className="text-[10px] md:text-xs font-black bg-white hover:bg-blue-50 border border-[#BAE6FD] text-[#0369A1] px-4 py-2 rounded-lg shadow-sm uppercase">⬅ VOLTAR AO HUB</button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-4">
          <p className="text-xs bg-orange-50 border border-orange-200 text-orange-900 rounded-xl p-3">
            <strong>Fase paralela:</strong> enquanto o P2S for oficial, a cobrança real é feita lá — estes títulos são o ensaio do faturamento do sistema. <strong>Boleto (BoleCode Itaú: boleto + PIX):</strong> todos podem <em>simular</em> (o Itaú valida e nada é registrado); <em>emitir</em> de verdade é só do Administrador. O pagamento dá baixa sozinho pelo aviso do Itaú.
          </p>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {cartao('A vencer', aVencer, 'a_vencer', undefined, 'valor', `${aVencer.length} título(s) · ${formatarMoeda(soma(prox7))} em 7 dias`)}
            {cartao('Vencidos', vencidos, 'vencidos', vencidos.length ? 'text-red-600' : undefined)}
            {cartao('Em aberto (total)', abertos, 'abertos')}
            {cartao('Recebido no mês', recebidoMes, 'pagos', 'text-emerald-700', 'valor_pago')}
          </div>

          <div className="bg-white rounded-2xl border border-[#E2E8F0] shadow-sm p-4 md:p-6">
            <div className="flex flex-wrap items-center gap-2 mb-4">
              <select value={situacao} onChange={e => setSituacao(e.target.value as Situacao)} className="border border-[#CBD5E1] rounded-lg px-2 py-2 text-xs font-bold">
                <option value="abertos">Em aberto</option><option value="vencidos">Vencidos</option><option value="a_vencer">A vencer</option>
                <option value="pagos">Pagos</option><option value="cancelados">Cancelados</option><option value="todos">Todos</option>
              </select>
              <select value={origem} onChange={e => setOrigem(e.target.value)} className="border border-[#CBD5E1] rounded-lg px-2 py-2 text-xs font-bold">
                <option value="">Todas as origens</option><option value="FICHA">Fichas</option><option value="AVARIA">Avarias</option><option value="REPOSICAO">Reposição (não devolvido)</option><option value="AVULSO">Avulsos</option>
              </select>
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Cliente, descrição, ficha, nº..." className="border border-[#CBD5E1] rounded-lg px-3 py-2 text-xs w-60" />
              {empresas.length > 1 && (
                <>
                  <button onClick={() => setFiltroEmpresa(null)} className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase border-2 ${filtroEmpresa === null ? `${corSeloEmpresa(null)} border-current` : 'bg-white text-gray-500 border-[#E2E8F0]'}`}>Todas</button>
                  {empresas.map(e => <button key={e.id} onClick={() => setFiltroEmpresa(e.id)} className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase border-2 ${filtroEmpresa === e.id ? `${corSeloEmpresa(e.id)} border-current` : 'bg-white text-gray-500 border-[#E2E8F0]'}`}>{e.nome}</button>)}
                </>
              )}
              <div className="ml-auto flex gap-2">
                <button onClick={exportar} disabled={!visiveis.length} className="bg-white border border-[#CBD5E1] text-[#0C1D4D] px-3 py-2 rounded-lg text-[10px] font-black uppercase disabled:opacity-40">⬇ Excel</button>
                <button onClick={() => { setNovo({ empresa_id: filtroEmpresa || empresas[0]?.id || 0, descricao: '', valor: '', vencimento: somarDias(hoje, 7), obs: '' }); setClienteNovo(null); setModalNovo(true); }}
                  className="bg-[#0C1D4D] text-white px-4 py-2 rounded-lg text-[10px] font-black uppercase">+ Título avulso</button>
              </div>
            </div>

            {selecionados.size > 0 && (
              <div className="mb-3 bg-[#F0F9FF] border border-[#BAE6FD] rounded-xl p-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-[#0C1D4D]">{selecionados.size} selecionado(s) · {formatarMoeda(soma(titulos.filter(t => selecionados.has(t.id))))}</span>
                <button onClick={() => rodarLote('simulacao')} disabled={!!lote?.rodando} className="bg-white border border-[#336699] text-[#336699] px-3 py-1.5 rounded-lg text-[10px] font-black uppercase disabled:opacity-40">🧪 Simular boletos</button>
                {podeEmitirBoleto && <button onClick={() => rodarLote('efetivacao')} disabled={!!lote?.rodando} className="bg-[#0C1D4D] text-white px-3 py-1.5 rounded-lg text-[10px] font-black uppercase disabled:opacity-40">🧾 Emitir boletos</button>}
                <button onClick={() => setSelecionados(new Set())} disabled={!!lote?.rodando} className="text-[10px] font-black uppercase text-gray-500 hover:underline disabled:opacity-40">Limpar</button>
              </div>
            )}
            {lote && (
              <div className="mb-3 border border-[#E2E8F0] rounded-xl p-3 text-xs">
                <div className="flex items-center justify-between mb-2">
                  <p className="font-bold text-[#0C1D4D]">
                    {lote.etapa === 'simulacao' ? 'Simulação' : 'Emissão'} de boletos: {lote.feitos}/{lote.total}
                    {lote.rodando ? '…' : ` · ${lote.resultados.filter(r => r.ok).length} ok, ${lote.resultados.filter(r => !r.ok).length} com problema`}
                  </p>
                  {!lote.rodando && <button onClick={() => setLote(null)} className="text-[10px] font-black uppercase text-gray-500 hover:underline">Fechar</button>}
                </div>
                <ul className="space-y-1 max-h-48 overflow-y-auto">
                  {lote.resultados.map(r => (
                    <li key={r.id} className={r.ok ? 'text-emerald-700' : 'text-red-600'}>{r.ok ? '✔' : '✖'} #{r.id} {titulos.find(x => x.id === r.id)?.cliente_nome} — {r.msg}</li>
                  ))}
                </ul>
              </div>
            )}

            {carregando ? <p className="text-sm text-gray-400 py-8 text-center">Carregando...</p> : visiveis.length === 0 ? (
              <p className="text-sm text-gray-400 py-8 text-center">Nenhum título. Gere a partir de uma ficha de reserva aprovada (Locações → Orçamentos e Reservas) ou de uma avaria a cobrar.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr className="text-left text-[10px] font-black text-gray-500 uppercase border-b border-[#E2E8F0]">
                    <th className="p-2 w-6">
                      {selecionaveis.length > 0 && (
                        <input type="checkbox" title="Selecionar os títulos em aberto sem boleto (simular/emitir em lote)"
                          checked={selecionaveis.every(t => selecionados.has(t.id))}
                          onChange={e => setSelecionados(e.target.checked ? new Set(selecionaveis.map(t => t.id)) : new Set())} />
                      )}
                    </th>
                    <th className="p-2">Vencimento</th><th className="p-2">Cliente</th><th className="p-2">Descrição</th><th className="p-2 text-right">Valor</th><th className="p-2">Situação</th><th className="p-2"></th>
                  </tr></thead>
                  <tbody>
                    {visiveis.map(t => {
                      const vencido = t.status === 'ABERTO' && t.vencimento < hoje;
                      return (
                        <tr key={t.id} className="border-b border-[#F1F5F9] hover:bg-[#F8FAFC] align-top">
                          <td className="p-2">{t.status === 'ABERTO' && !temBoleto(t) && <input type="checkbox" checked={selecionados.has(t.id)} onChange={() => alternarSelecao(t.id)} />}</td>
                          <td className={`p-2 whitespace-nowrap font-bold ${vencido ? 'text-red-600' : ''}`}>{formatarDataBR(t.vencimento)}<span className="block text-[9px] text-gray-400 font-normal">#{t.id}</span></td>
                          <td className="p-2 min-w-[160px]"><p className="font-bold text-[#0C1D4D]">{t.cliente_nome}</p><span className={`text-[9px] font-black px-1.5 rounded ${corSeloEmpresa(t.empresa_id)}`}>{empresas.find(e => e.id === t.empresa_id)?.nome}</span></td>
                          <td className="p-2 min-w-[220px]">
                            <p>{t.descricao}</p>
                            <p className="text-[10px] text-gray-400">
                              {(t.origem === 'FICHA' || t.origem === 'REPOSICAO') && t.ficha_id ? <button onClick={() => router.push(`/admin/locacoes/reservas/${t.ficha_id}`)} className="text-[#336699] font-bold hover:underline">{t.origem === 'REPOSICAO' ? `reposição · ${t.ficha_numero}` : t.ficha_numero}</button> : t.origem.toLowerCase()}
                              {t.status === 'CANCELADO' && t.motivo_cancelamento ? ` · cancelado: ${t.motivo_cancelamento}` : ''}
                            </p>
                          </td>
                          <td className="p-2 text-right whitespace-nowrap font-black">{formatarMoeda(Number(t.valor))}
                            {t.status === 'PAGO' && Number(t.valor_pago) !== Number(t.valor) && <span className="block text-[10px] text-emerald-700 font-bold">pago {formatarMoeda(Number(t.valor_pago))}</span>}</td>
                          <td className="p-2 whitespace-nowrap">
                            <span className={`text-[9px] font-black px-2 py-0.5 rounded-full uppercase ${t.status === 'PAGO' ? 'bg-emerald-100 text-emerald-700' : t.status === 'CANCELADO' ? 'bg-gray-100 text-gray-500' : vencido ? 'bg-red-100 text-red-600' : 'bg-blue-100 text-blue-700'}`}>
                              {t.status === 'PAGO' ? 'Pago' : t.status === 'CANCELADO' ? 'Cancelado' : vencido ? 'Vencido' : 'Em aberto'}
                            </span>
                            {t.status === 'PAGO' && <span className="block text-[10px] text-gray-400">{formatarDataBR(t.data_pagamento)} · {t.forma_pagamento}</span>}
                            {temBoleto(t) && (() => {
                              const s = situacaoBoleto(t);
                              return <span className={`block mt-1 text-[9px] font-black px-2 py-0.5 rounded-full uppercase w-fit ${s.cor}`} title={`Nosso número ${t.boleto_nosso_numero}${t.boleto_baixa_pendente ? ` — ${t.boleto_baixa_pendente}` : ''}`}>{s.rotulo}</span>;
                            })()}
                            {t.boleto_status === 'ERRO' && <span className="block mt-1 text-[9px] font-black px-2 py-0.5 rounded-full uppercase bg-amber-100 text-amber-800 w-fit" title={t.boleto_erro || ''}>⚠ Boleto com erro</span>}
                          </td>
                          <td className="p-2 text-right whitespace-nowrap space-x-2">
                            {temBoleto(t) && <button onClick={() => abrirBoleto(t)} className="text-[10px] font-black uppercase text-indigo-700 hover:underline">🧾 Boleto</button>}
                            {t.status === 'ABERTO' && !temBoleto(t) && <button onClick={() => abrirBoleto(t)} className="text-[10px] font-black uppercase text-[#336699] hover:underline">Boleto</button>}
                            {t.status === 'ABERTO' && <button onClick={() => abrirBaixa(t)} className="text-[10px] font-black uppercase text-emerald-700 hover:underline">Receber</button>}
                            {t.status === 'ABERTO' && <button onClick={() => cancelar(t)} className="text-[10px] font-black uppercase text-red-500 hover:underline">Cancelar</button>}
                            {t.status === 'PAGO' && <button onClick={() => estornar(t)} className="text-[10px] font-black uppercase text-gray-500 hover:underline">Estornar</button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="text-[10px] text-gray-400 mt-3">{visiveis.length} título(s) · {formatarMoeda(soma(visiveis))}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <Modal open={!!baixa} onClose={() => setBaixa(null)} title={`Registrar recebimento — título #${baixa?.id}`}
        footer={<div className="flex justify-end gap-2">
          <button onClick={() => setBaixa(null)} className="px-4 py-2 rounded-lg text-xs font-bold uppercase text-gray-500 border border-[#E2E8F0]">Cancelar</button>
          <button onClick={confirmarBaixa} disabled={salvando} className="bg-emerald-600 disabled:opacity-50 text-white px-5 py-2 rounded-lg text-xs font-bold uppercase">{salvando ? 'Salvando...' : 'Confirmar recebimento'}</button>
        </div>}>
        {baixa && <p className="text-sm"><strong>{baixa.cliente_nome}</strong> — {baixa.descricao} · {formatarMoeda(Number(baixa.valor))} venc. {formatarDataBR(baixa.vencimento)}</p>}
        <div className="grid grid-cols-2 gap-3">
          <div><label className={labelCls}>Data do pagamento</label><input type="date" value={formBaixa.data} onChange={e => setFormBaixa({ ...formBaixa, data: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Valor recebido</label><input value={formBaixa.valor} onChange={e => setFormBaixa({ ...formBaixa, valor: e.target.value })} inputMode="decimal" className={inputCls} /></div>
          <div><label className={labelCls}>Forma</label><select value={formBaixa.forma} onChange={e => setFormBaixa({ ...formBaixa, forma: e.target.value })} className={inputCls}>{FORMAS.map(f => <option key={f}>{f}</option>)}</select></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className={labelCls}>Juros/multa</label><input value={formBaixa.juros} onChange={e => setFormBaixa({ ...formBaixa, juros: e.target.value })} inputMode="decimal" className={inputCls} /></div>
            <div><label className={labelCls}>Desconto</label><input value={formBaixa.desconto} onChange={e => setFormBaixa({ ...formBaixa, desconto: e.target.value })} inputMode="decimal" className={inputCls} /></div>
          </div>
        </div>
        <div><label className={labelCls}>Observação</label><input value={formBaixa.obs} onChange={e => setFormBaixa({ ...formBaixa, obs: e.target.value })} className={inputCls} /></div>
      </Modal>

      <Modal open={!!boleto} onClose={() => { if (!processandoBoleto) setBoleto(null); }} title={`Boleto (BoleCode Itaú) — título #${boleto?.id}`}
        footer={<div className="flex flex-wrap justify-end gap-2">
          <button onClick={() => setBoleto(null)} disabled={!!processandoBoleto} className="px-4 py-2 rounded-lg text-xs font-bold uppercase text-gray-500 border border-[#E2E8F0]">Fechar</button>
          {boleto && boleto.status === 'CANCELADO' && boleto.boleto_status === 'EMITIDO' && (
            <button onClick={() => baixarNoItau(boleto)} disabled={!!processandoBoleto} className="bg-amber-600 disabled:opacity-50 text-white px-4 py-2 rounded-lg text-xs font-bold uppercase">{processandoBoleto === 'baixa' ? 'Baixando...' : 'Baixar no Itaú'}</button>
          )}
          {boleto && (temBoleto(boleto) || (resultadoBoleto && 'etapa' in resultadoBoleto && resultadoBoleto.etapa === 'efetivacao')) ? (
            <button onClick={() => pdfBoleto(boleto)} disabled={!!processandoBoleto} className="bg-indigo-600 disabled:opacity-50 text-white px-5 py-2 rounded-lg text-xs font-bold uppercase">{processandoBoleto === 'pdf' ? 'Gerando...' : '⬇ PDF do boleto'}</button>
          ) : boleto && previa && (<>
            <button onClick={simularBoleto} disabled={!!processandoBoleto || previa.faltas.length > 0 || !!previa.erroConta}
              className="bg-white border border-[#336699] text-[#336699] disabled:opacity-40 px-4 py-2 rounded-lg text-xs font-bold uppercase">{processandoBoleto === 'simular' ? 'Simulando...' : '🧪 Simular'}</button>
            {previa.podeEmitir && <button onClick={emitirBoleto} disabled={!!processandoBoleto || previa.faltas.length > 0 || !!previa.erroConta}
              className="bg-[#0C1D4D] disabled:opacity-40 text-white px-5 py-2 rounded-lg text-xs font-bold uppercase">{processandoBoleto === 'emitir' ? 'Emitindo...' : '🧾 Emitir boleto'}</button>}
          </>)}
        </div>}>
        {boleto && <p className="text-sm"><strong>{boleto.cliente_nome}</strong> — {boleto.descricao} · <strong>{formatarMoeda(Number(boleto.valor))}</strong></p>}

        {boleto && temBoleto(boleto) && (
          <div className="space-y-3 text-sm">
            <p className="text-xs text-gray-500">
              Nosso número <strong>{boleto.boleto_nosso_numero}</strong> · vencimento <strong>{formatarDataBR(boleto.vencimento)}</strong>
              {boleto.boleto_emitido_em ? ` · emitido em ${formatarDataBR(boleto.boleto_emitido_em.slice(0, 10))} por ${boleto.boleto_emitido_por || '—'}` : ''}
              {' · '}<strong>{situacaoBoleto(boleto).rotulo.replace(/^\S+ /, '')}</strong>
            </p>
            {boleto.status === 'CANCELADO' && boleto.boleto_status === 'EMITIDO' && (
              <p className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 text-xs">
                O título foi cancelado, mas o boleto <strong>continua ativo no Itaú</strong> — o cliente ainda consegue pagar.
                {boleto.boleto_baixa_pendente ? <> Última tentativa: {boleto.boleto_baixa_pendente}</> : null} Use <strong>Baixar no Itaú</strong> ou dê baixa no Itaú Empresas.
              </p>
            )}
            {boleto.boleto_linha_digitavel && (
              <div><label className={labelCls}>Linha digitável</label>
                <div className="flex gap-2"><input readOnly value={formatarLinhaDigitavel(boleto.boleto_linha_digitavel)} className={`${inputCls} font-mono text-xs`} />
                  <button onClick={() => copiar(boleto.boleto_linha_digitavel || '', 'Linha digitável')} className="text-[10px] font-black uppercase text-[#336699] border border-[#CBD5E1] rounded-lg px-3">Copiar</button></div>
              </div>
            )}
            {boleto.boleto_pix_copia_cola && (
              <div><label className={labelCls}>PIX copia e cola</label>
                <div className="flex gap-2"><input readOnly value={boleto.boleto_pix_copia_cola} className={`${inputCls} font-mono text-xs`} />
                  <button onClick={() => copiar(boleto.boleto_pix_copia_cola || '', 'PIX copia e cola')} className="text-[10px] font-black uppercase text-[#336699] border border-[#CBD5E1] rounded-lg px-3">Copiar</button></div>
              </div>
            )}
          </div>
        )}

        {boleto && !temBoleto(boleto) && (!previa ? <p className="text-sm text-gray-400">Carregando...</p> : (
          <div className="space-y-3 text-sm">
            <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3 text-xs space-y-0.5">
              <p className={labelCls}>Pagador (como vai para o banco)</p>
              <p className="font-bold">{previa.pagador.nome || '—'}{previa.pagador.documento && <span className="font-normal text-gray-500"> · {docFormatado(previa.pagador.documento)}</span>}</p>
              <p>{previa.pagador.logradouro || '—'}{previa.pagador.bairro ? ` — ${previa.pagador.bairro}` : ''}</p>
              <p>{[previa.pagador.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2'), [previa.pagador.cidade, previa.pagador.uf].filter(Boolean).join('/')].filter(Boolean).join(' — ') || '—'}</p>
            </div>
            {previa.faltas.length > 0 && (
              <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-xs">
                Cadastro do cliente incompleto para boleto — falta: <strong>{previa.faltas.join(', ')}</strong>. Corrija em Comercial → Parceiros e abra este boleto de novo.
                <button onClick={() => window.open('/admin/comercial/parceiros', '_blank')} className="block mt-2 text-[10px] font-black uppercase underline">Abrir Parceiros ↗</button>
              </div>
            )}
            {previa.erroConta && <p className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-xs">{previa.erroConta}</p>}
            {previa.pendenteConfirmacao && (
              <p className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 text-xs">
                A última emissão ficou sem resposta do Itaú (nosso número {previa.proximoNossoNumero}). Ao emitir de novo, o sistema primeiro confere no Itaú se esse boleto já foi registrado — não há risco de duplicar.
              </p>
            )}
            {previa.ultimoErro && !previa.pendenteConfirmacao && <p className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 text-xs"><strong>Última tentativa:</strong> {previa.ultimoErro}</p>}
            <div className="grid grid-cols-2 gap-3">
              <div><label className={labelCls}>Vencimento do boleto</label>
                <input type="date" min={hoje} value={vencBoleto} onChange={e => { setVencBoleto(e.target.value); setResultadoBoleto(null); }} className={inputCls} /></div>
              <div><label className={labelCls}>{previa.pendenteConfirmacao ? 'Nosso número (reservado)' : 'Próximo nosso número'}</label>
                <input readOnly value={previa.proximoNossoNumero} className={`${inputCls} bg-gray-50`} /></div>
            </div>
            {vencBoleto !== boleto.vencimento && <p className="text-[11px] text-gray-500">Ao emitir, o vencimento do título passa de {formatarDataBR(boleto.vencimento)} para {formatarDataBR(vencBoleto)}.</p>}
            <p className="text-[11px] text-gray-500">
              Multa 2% e juros 1% ao mês após o vencimento · sem protesto e sem negativação · não aceita valor diferente.
              {!previa.podeEmitir && <strong> Emitir de verdade é só do Administrador — você pode simular.</strong>}
            </p>
          </div>
        ))}

        {resultadoBoleto && 'erro' in resultadoBoleto && <p className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-xs whitespace-pre-wrap">{resultadoBoleto.erro}</p>}
        {resultadoBoleto && 'etapa' in resultadoBoleto && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3 text-xs space-y-1">
            <p className="font-bold">
              {resultadoBoleto.etapa === 'simulacao' ? '✔ Simulação aprovada pelo Itaú — nada foi registrado.'
                : resultadoBoleto.info.recuperado ? '✔ O boleto já estava registrado no Itaú — dados recuperados.' : '✔ Boleto registrado no Itaú.'}
            </p>
            <p>Nosso número {resultadoBoleto.info.nossoNumero}</p>
            {resultadoBoleto.info.dados.linhaDigitavel && <p className="font-mono break-all">{formatarLinhaDigitavel(resultadoBoleto.info.dados.linhaDigitavel)}</p>}
            {resultadoBoleto.info.dados.pixCopiaECola && <p className="font-mono break-all text-[10px] text-emerald-800">{resultadoBoleto.info.dados.pixCopiaECola}</p>}
          </div>
        )}
      </Modal>

      <Modal open={modalNovo} onClose={() => setModalNovo(false)} title="Título a receber avulso"
        footer={<div className="flex justify-end gap-2">
          <button onClick={() => setModalNovo(false)} className="px-4 py-2 rounded-lg text-xs font-bold uppercase text-gray-500 border border-[#E2E8F0]">Cancelar</button>
          <button onClick={criarAvulso} disabled={salvando} className="bg-[#0C1D4D] disabled:opacity-50 text-white px-5 py-2 rounded-lg text-xs font-bold uppercase">{salvando ? 'Salvando...' : 'Criar'}</button>
        </div>}>
        {empresas.length > 1 && <div><label className={labelCls}>Empresa</label><select value={novo.empresa_id} onChange={e => setNovo({ ...novo, empresa_id: Number(e.target.value) })} className={inputCls}>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></div>}
        <div><label className={labelCls}>Cliente</label><CampoBusca placeholder="Buscar cliente..." buscar={buscarCli} valor={clienteNovo} onEscolher={setClienteNovo} onLimpar={() => setClienteNovo(null)} /></div>
        <div><label className={labelCls}>Descrição</label><input value={novo.descricao} onChange={e => setNovo({ ...novo, descricao: e.target.value })} className={inputCls} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={labelCls}>Valor</label><input value={novo.valor} onChange={e => setNovo({ ...novo, valor: e.target.value })} inputMode="decimal" className={inputCls} /></div>
          <div><label className={labelCls}>Vencimento</label><input type="date" value={novo.vencimento} onChange={e => setNovo({ ...novo, vencimento: e.target.value })} className={inputCls} /></div>
        </div>
        <div><label className={labelCls}>Observação</label><input value={novo.obs} onChange={e => setNovo({ ...novo, obs: e.target.value })} className={inputCls} /></div>
      </Modal>
    </div>
  );
}
