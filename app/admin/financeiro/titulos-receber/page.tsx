"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import * as XLSX from 'xlsx';
import {
  listarTitulosAction, buscarClientesTituloAction, criarTituloAvulsoAction, baixarTituloAction, estornarBaixaAction, cancelarTituloAction,
  previaBoletoAction, simularBoletoAction, emitirBoletoAction, pdfBoletoAction, baixarBoletoItauAction, conferirPagamentoBoletoAction,
} from './actions';
import { formatarLinhaDigitavel } from '../../../lib/boletoMulta';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import Modal from '../../../components/ui/Modal';
import CampoBusca, { type OpcaoBusca } from '../../../components/ui/CampoBusca';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR, lerMoedaBR, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { somarDias, hojeISO } from '../../../lib/locacao/datas';
import { AcessoNegado, Aviso, BarraFiltros, Botao, CabecalhoPagina, Card, Carregando, CarregandoPagina, ChipFiltro, Indicador, Indicadores, PaginaErp, Selo, Vazio, botaoCls, cls, tab } from '../../../components/ui/erp';
import type { TomSelo } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';
import PainelOcorrencias from './PainelOcorrencias';

// Títulos a Receber de locação (2026-11-17, Fase 3a). Regras em ./actions.ts.

interface Titulo {
  id: number; empresa_id: number; parceiro_id: number; origem: 'FICHA' | 'AVARIA' | 'AVULSO' | 'REPOSICAO'; ficha_id: number | null; avaria_id: number | null;
  descricao: string; parcela: number; total_parcelas: number; valor: number; data_emissao: string; vencimento: string;
  status: 'ABERTO' | 'PAGO' | 'CANCELADO'; forma_pagamento: string | null; data_pagamento: string | null; valor_pago: number | null;
  juros_multa: number; desconto: number; observacoes: string | null; motivo_cancelamento: string | null;
  boleto_status: 'NAO_EMITIDO' | 'EMITIDO' | 'ERRO' | 'BAIXADO'; boleto_nosso_numero: string | null; boleto_linha_digitavel: string | null;
  boleto_pix_copia_cola: string | null; boleto_emitido_em: string | null; boleto_emitido_por: string | null; boleto_erro: string | null;
  boleto_baixa_pendente: string | null;
  boleto_pago_apos_cancelar?: string | null;
  cliente_nome: string; ficha_numero: string | null; criado_por: string; baixado_por: string | null;
}
type Situacao = 'abertos' | 'vencidos' | 'a_vencer' | 'pagos' | 'cancelados' | 'todos';
const FORMAS = ['PIX', 'BOLETO', 'TRANSFERÊNCIA', 'CARTÃO', 'DINHEIRO', 'OUTRO'];
interface PreviaBoleto {
  pagador: { nome: string; nomeFantasia: string | null; documento: string; logradouro: string; bairro: string; cidade: string; uf: string; cep: string };
  faltas: string[]; erroConta: string | null; idBeneficiario: string | null; chavePix: string; proximoNossoNumero: string;
  pendenteConfirmacao: boolean; vencimentoSugerido: string; podeEmitir: boolean; ultimoErro: string | null;
}
interface DadosBoleto { nossoNumero: string; recuperado?: boolean; avisoPix?: string; dados: { linhaDigitavel: string | null; pixCopiaECola: string | null; idBoleto: string | null; txid: string | null } }
type ResultadoLote = { id: number; ok: boolean; msg: string };
const temBoleto = (t: { boleto_status: string }) => t.boleto_status === 'EMITIDO' || t.boleto_status === 'BAIXADO';
// BAIXADO = saiu do banco: pago (aviso do Itaú) ou baixado por nós no cancelamento
function situacaoBoleto(t: { status: string; boleto_status: string; boleto_pago_apos_cancelar?: string | null }): { rotulo: string; tom: TomSelo } {
  if (t.boleto_pago_apos_cancelar) return { rotulo: '⚠ Pago depois de cancelado', tom: 'perigo' };
  if (t.boleto_status === 'EMITIDO') return t.status === 'CANCELADO'
    ? { rotulo: '⚠ Boleto ativo — baixar no Itaú', tom: 'alerta' }
    : { rotulo: '🧾 Boleto emitido', tom: 'roxo' };
  return t.status === 'PAGO'
    ? { rotulo: '🧾 Boleto pago', tom: 'sucesso' }
    : { rotulo: '🧾 Boleto baixado', tom: 'neutro' };
}
const docFormatado = (d: string) => d.length === 14
  ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  : d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
function baixarPdf(base64: string, nome: string) {
  const bin = atob(base64); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); const a = document.createElement('a'); a.href = url; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export default function TitulosReceberPage() {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();
  const pedir = usePrompt();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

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
  const [processandoBoleto, setProcessandoBoleto] = useState<'' | 'previa' | 'simular' | 'emitir' | 'pdf' | 'baixa' | 'conferir'>('');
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
    setFormBaixa({ data: hoje, valor: numeroParaMoedaBR(t.valor), forma: 'PIX', juros: '', desconto: '', obs: '' });
    setBaixa(t);
  };
  const confirmarBaixa = async () => {
    if (!baixa) return;
    const v = lerMoedaBR(formBaixa.valor), j = lerMoedaBR(formBaixa.juros), d = lerMoedaBR(formBaixa.desconto);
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
  const conferirNoItau = async (t: Titulo) => {
    setProcessandoBoleto('conferir');
    const r = await conferirPagamentoBoletoAction(t.id, accessToken);
    setProcessandoBoleto('');
    if (!r.ok) { toast(r.erro || 'Erro.', 'error'); return; }
    const s = r.info.situacao as string;
    toast(r.info.mensagem, s === 'BAIXADO' || s === 'JA_PAGO' ? 'success' : s === 'PAGO_APOS_CANCELAR' ? 'error' : 'info');
    if (s !== 'EM_ABERTO') { setBoleto(null); carregar(); }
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
    const v = lerMoedaBR(novo.valor);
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

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar os Títulos a Receber." voltarPara="/admin/financeiro" />;

  const labelCls = cls.rotulo;
  const inputCls = cls.input;
  const cartao = (titulo: string, lista: Titulo[], sit: Situacao, tom?: 'perigo' | 'sucesso', campo: 'valor' | 'valor_pago' = 'valor', sub?: string) => (
    <Indicador
      rotulo={titulo}
      valor={carregando ? '—' : formatarMoeda(soma(lista, campo))}
      sub={carregando ? '' : sub || `${lista.length} título(s)`}
      tom={tom}
      ativo={situacao === sit}
      onClick={() => setSituacao(sit)}
    />
  );

  return (
    <PaginaErp>
      <Analytics />
      <CabecalhoPagina
        titulo="Títulos a Receber"
        descricao="Títulos de locação, avarias, reposições e avulsos — com boleto BoleCode Itaú (boleto + PIX)."
        acoes={<>
          <Botao onClick={exportar} disabled={!visiveis.length}><Icone emoji="⬇" /> Excel</Botao>
          <Botao variante="primario" onClick={() => { setNovo({ empresa_id: filtroEmpresa || empresas[0]?.id || 0, descricao: '', valor: '', vencimento: somarDias(hoje, 7), obs: '' }); setClienteNovo(null); setModalNovo(true); }}>+ Título avulso</Botao>
        </>}
      />
          <Aviso tom="alerta">
            <strong>Fase paralela:</strong> enquanto o P2S for oficial, a cobrança real é feita lá — estes títulos são o ensaio do faturamento do sistema. <strong>Boleto (BoleCode Itaú: boleto + PIX):</strong> todos podem <em>simular</em> (o Itaú valida e nada é registrado); <em>emitir</em> de verdade é só do Administrador. O pagamento dá baixa sozinho pelo aviso do Itaú.
          </Aviso>
          <Indicadores>
            {cartao('A vencer', aVencer, 'a_vencer', undefined, 'valor', `${aVencer.length} título(s) · ${formatarMoeda(soma(prox7))} em 7 dias`)}
            {cartao('Vencidos', vencidos, 'vencidos', vencidos.length ? 'perigo' : undefined)}
            {cartao('Em aberto (total)', abertos, 'abertos')}
            {cartao('Recebido no mês', recebidoMes, 'pagos', 'sucesso', 'valor_pago')}
          </Indicadores>

          <PainelOcorrencias accessToken={accessToken} nomeEmpresa={id => empresas.find(e => e.id === id)?.nome || ''} onMudou={carregar} />

          <Card semPadding>
            <div className="space-y-3 border-b border-line p-4">
            <BarraFiltros>
              <select value={situacao} onChange={e => setSituacao(e.target.value as Situacao)} className={cls.filtro}>
                <option value="abertos">Em aberto</option><option value="vencidos">Vencidos</option><option value="a_vencer">A vencer</option>
                <option value="pagos">Pagos</option><option value="cancelados">Cancelados</option><option value="todos">Todos</option>
              </select>
              <select value={origem} onChange={e => setOrigem(e.target.value)} className={cls.filtro}>
                <option value="">Todas as origens</option><option value="FICHA">Fichas</option><option value="AVARIA">Avarias</option><option value="REPOSICAO">Reposição (não devolvido)</option><option value="AVULSO">Avulsos</option>
              </select>
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Cliente, descrição, ficha, nº..." className={`${cls.filtro} w-64`} />
              {empresas.length > 1 && (
                <>
                  <ChipFiltro ativo={filtroEmpresa === null} corAtivo={corSeloEmpresa(null)} onClick={() => setFiltroEmpresa(null)}>Todas</ChipFiltro>
                  {empresas.map(e => <ChipFiltro key={e.id} ativo={filtroEmpresa === e.id} corAtivo={corSeloEmpresa(e.id)} onClick={() => setFiltroEmpresa(e.id)}>{e.nome}</ChipFiltro>)}
                </>
              )}
            </BarraFiltros>

            {selecionados.size > 0 && (
              <div className="bg-info-soft border border-blue-200 rounded-lg px-3 py-2 flex flex-wrap items-center gap-2 text-[13px]">
                <span className="font-semibold text-navy">{selecionados.size} selecionado(s) · {formatarMoeda(soma(titulos.filter(t => selecionados.has(t.id))))}</span>
                <button onClick={() => rodarLote('simulacao')} disabled={!!lote?.rodando} className={botaoCls('secundario', 'sm')}><Icone emoji="🧪" /> Simular boletos</button>
                {podeEmitirBoleto && <button onClick={() => rodarLote('efetivacao')} disabled={!!lote?.rodando} className={botaoCls('primario', 'sm')}><Icone emoji="🧾" /> Emitir boletos</button>}
                <button onClick={() => setSelecionados(new Set())} disabled={!!lote?.rodando} className="text-[12px] font-medium text-gray-500 hover:underline disabled:opacity-40">Limpar</button>
              </div>
            )}
            {lote && (
              <div className="border border-line rounded-lg p-3 text-[13px]">
                <div className="flex items-center justify-between mb-2">
                  <p className="font-semibold text-navy">
                    {lote.etapa === 'simulacao' ? 'Simulação' : 'Emissão'} de boletos: {lote.feitos}/{lote.total}
                    {lote.rodando ? '…' : ` · ${lote.resultados.filter(r => r.ok).length} ok, ${lote.resultados.filter(r => !r.ok).length} com problema`}
                  </p>
                  {!lote.rodando && <button onClick={() => setLote(null)} className="text-[12px] font-medium text-gray-500 hover:underline">Fechar</button>}
                </div>
                <ul className="space-y-1 max-h-48 overflow-y-auto">
                  {lote.resultados.map(r => (
                    <li key={r.id} className={r.ok ? 'text-emerald-700' : 'text-red-600'}>{r.ok ? <><Icone emoji="✔" /></> : <><Icone emoji="✖" /></>} #{r.id} {titulos.find(x => x.id === r.id)?.cliente_nome} — {r.msg}</li>
                  ))}
                </ul>
              </div>
            )}
            </div>

            {carregando ? <Carregando /> : visiveis.length === 0 ? (
              <Vazio>Nenhum título. Gere a partir de uma ficha de reserva aprovada (Locações → Orçamentos e Reservas) ou de uma avaria a cobrar.</Vazio>
            ) : (
              <div className={tab.rolagem}>
                <table className={tab.tabela}>
                  <thead><tr className={tab.cabecalho}>
                    <th className={`${tab.th} w-6`}>
                      {selecionaveis.length > 0 && (
                        <input type="checkbox" title="Selecionar os títulos em aberto sem boleto (simular/emitir em lote)"
                          checked={selecionaveis.every(t => selecionados.has(t.id))}
                          onChange={e => setSelecionados(e.target.checked ? new Set(selecionaveis.map(t => t.id)) : new Set())} />
                      )}
                    </th>
                    <th className={tab.th}>Vencimento</th><th className={tab.th}>Cliente</th><th className={tab.th}>Descrição</th><th className={`${tab.th} text-right`}>Valor</th><th className={tab.th}>Situação</th><th className={tab.th}></th>
                  </tr></thead>
                  <tbody>
                    {visiveis.map(t => {
                      const vencido = t.status === 'ABERTO' && t.vencimento < hoje;
                      return (
                        <tr key={t.id} className={`${tab.linha} align-top`}>
                          <td className="px-3 py-2">{t.status === 'ABERTO' && !temBoleto(t) && <input type="checkbox" checked={selecionados.has(t.id)} onChange={() => alternarSelecao(t.id)} />}</td>
                          <td className={`${tab.td} whitespace-nowrap font-medium ${vencido ? 'text-danger' : ''}`}>{formatarDataBR(t.vencimento)}<span className="block text-[11px] text-subtle font-normal">#{t.id}</span></td>
                          <td className="px-3 py-2 min-w-[160px]"><p className="font-medium text-navy">{t.cliente_nome}</p><span className={`text-[11px] font-medium px-1.5 rounded ${corSeloEmpresa(t.empresa_id)}`}>{empresas.find(e => e.id === t.empresa_id)?.nome}</span></td>
                          <td className="px-3 py-2 min-w-[220px]">
                            <p>{t.descricao}</p>
                            <p className="text-[11px] text-gray-400">
                              {(t.origem === 'FICHA' || t.origem === 'REPOSICAO') && t.ficha_id ? <button onClick={() => router.push(`/admin/locacoes/reservas/${t.ficha_id}`)} className="text-accent font-semibold hover:underline">{t.origem === 'REPOSICAO' ? `reposição · ${t.ficha_numero}` : t.ficha_numero}</button> : t.origem.toLowerCase()}
                              {t.status === 'CANCELADO' && t.motivo_cancelamento ? ` · cancelado: ${t.motivo_cancelamento}` : ''}
                            </p>
                          </td>
                          <td className={`${tab.td} ${tab.num} font-semibold`}>{formatarMoeda(Number(t.valor))}
                            {t.status === 'PAGO' && Number(t.valor_pago) !== Number(t.valor) && <span className="block text-[11px] text-emerald-700 font-semibold">pago {formatarMoeda(Number(t.valor_pago))}</span>}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <Selo tom={t.status === 'PAGO' ? 'sucesso' : t.status === 'CANCELADO' ? 'neutro' : vencido ? 'perigo' : 'info'}>
                              {t.status === 'PAGO' ? 'Pago' : t.status === 'CANCELADO' ? 'Cancelado' : vencido ? 'Vencido' : 'Em aberto'}
                            </Selo>
                            {t.status === 'PAGO' && <span className="block text-[11px] text-gray-400">{formatarDataBR(t.data_pagamento)} · {t.forma_pagamento}</span>}
                            {temBoleto(t) && (() => {
                              const s = situacaoBoleto(t);
                              return <Selo tom={s.tom} className="mt-1 flex" title={`Nosso número ${t.boleto_nosso_numero}${t.boleto_baixa_pendente ? ` — ${t.boleto_baixa_pendente}` : ''}`}>{comIcones(s.rotulo)}</Selo>;
                            })()}
                            {t.boleto_status === 'ERRO' && <Selo tom="alerta" className="mt-1 flex" title={t.boleto_erro || ''}><Icone emoji="⚠" /> Boleto com erro</Selo>}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                            {temBoleto(t) && <button onClick={() => abrirBoleto(t)} className="text-[12px] font-medium text-indigo-700 hover:underline"><Icone emoji="🧾" /> Boleto</button>}
                            {t.status === 'ABERTO' && !temBoleto(t) && <button onClick={() => abrirBoleto(t)} className="text-[12px] font-medium text-accent hover:underline">Boleto</button>}
                            {t.status === 'ABERTO' && <button onClick={() => abrirBaixa(t)} className="text-[12px] font-medium text-emerald-700 hover:underline">Receber</button>}
                            {t.status === 'ABERTO' && <button onClick={() => cancelar(t)} className="text-[12px] font-medium text-red-500 hover:underline">Cancelar</button>}
                            {t.status === 'PAGO' && <button onClick={() => estornar(t)} className="text-[12px] font-medium text-gray-500 hover:underline">Estornar</button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="border-t border-line px-4 py-2.5 text-[12px] text-muted">{visiveis.length} título(s) · {formatarMoeda(soma(visiveis))}</p>
              </div>
            )}
          </Card>

      <Modal open={!!baixa} onClose={() => setBaixa(null)} title={`Registrar recebimento — título #${baixa?.id}`}
        footer={<div className="flex justify-end gap-2">
          <Botao onClick={() => setBaixa(null)}>Cancelar</Botao>
          <Botao variante="sucesso" onClick={confirmarBaixa} carregando={salvando}>Confirmar recebimento</Botao>
        </div>}>
        {baixa && <p className="text-sm"><strong>{baixa.cliente_nome}</strong> — {baixa.descricao} · {formatarMoeda(Number(baixa.valor))} venc. {formatarDataBR(baixa.vencimento)}</p>}
        <div className="grid grid-cols-2 gap-3">
          <div><label className={labelCls}>Data do pagamento</label><input type="date" value={formBaixa.data} onChange={e => setFormBaixa({ ...formBaixa, data: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Valor recebido</label><input placeholder="0,00" value={formBaixa.valor} onChange={e => setFormBaixa({ ...formBaixa, valor: mascaraMoedaBR(e.target.value) })} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
          <div><label className={labelCls}>Forma</label><select value={formBaixa.forma} onChange={e => setFormBaixa({ ...formBaixa, forma: e.target.value })} className={inputCls}>{FORMAS.map(f => <option key={f}>{f}</option>)}</select></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className={labelCls}>Juros/multa</label><input placeholder="0,00" value={formBaixa.juros} onChange={e => setFormBaixa({ ...formBaixa, juros: mascaraMoedaBR(e.target.value) })} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
            <div><label className={labelCls}>Desconto</label><input placeholder="0,00" value={formBaixa.desconto} onChange={e => setFormBaixa({ ...formBaixa, desconto: mascaraMoedaBR(e.target.value) })} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
          </div>
        </div>
        <div><label className={labelCls}>Observação</label><input value={formBaixa.obs} onChange={e => setFormBaixa({ ...formBaixa, obs: e.target.value })} className={inputCls} /></div>
      </Modal>

      <Modal open={!!boleto} onClose={() => { if (!processandoBoleto) setBoleto(null); }} title={`Boleto (BoleCode Itaú) — título #${boleto?.id}`}
        footer={<div className="flex flex-wrap justify-end gap-2">
          <Botao onClick={() => setBoleto(null)} disabled={!!processandoBoleto}>Fechar</Botao>
          {boleto && boleto.boleto_status === 'EMITIDO' && (
            <button onClick={() => conferirNoItau(boleto)} disabled={!!processandoBoleto} className={botaoCls('secundario', 'sm')}
              title="Consulta o boleto no Itaú agora e dá a baixa se já foi pago (boleto ou PIX). O sistema também confere sozinho de hora em hora.">
              {processandoBoleto === 'conferir' ? 'Conferindo...' : <><Icone emoji="🔄" /> Conferir pagamento no Itaú</>}</button>
          )}
          {boleto && boleto.status === 'CANCELADO' && boleto.boleto_status === 'EMITIDO' && (
            <button onClick={() => baixarNoItau(boleto)} disabled={!!processandoBoleto} className={botaoCls('alerta', 'sm')}>{processandoBoleto === 'baixa' ? 'Baixando...' : 'Baixar no Itaú'}</button>
          )}
          {boleto && (temBoleto(boleto) || (resultadoBoleto && 'etapa' in resultadoBoleto && resultadoBoleto.etapa === 'efetivacao')) ? (
            <button onClick={() => pdfBoleto(boleto)} disabled={!!processandoBoleto} className={botaoCls('primario', 'sm')}>{processandoBoleto === 'pdf' ? 'Gerando...' : <><Icone emoji="⬇" /> PDF do boleto</>}</button>
          ) : boleto && previa && (<>
            <button onClick={simularBoleto} disabled={!!processandoBoleto || previa.faltas.length > 0 || !!previa.erroConta}
              className={botaoCls('secundario', 'sm')}>{processandoBoleto === 'simular' ? 'Simulando...' : <><Icone emoji="🧪" /> Simular</>}</button>
            {previa.podeEmitir && <button onClick={emitirBoleto} disabled={!!processandoBoleto || previa.faltas.length > 0 || !!previa.erroConta}
              className={botaoCls('primario', 'sm')}>{processandoBoleto === 'emitir' ? 'Emitindo...' : <><Icone emoji="🧾" /> Emitir boleto</>}</button>}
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
            {boleto.boleto_pago_apos_cancelar && (
              <Aviso tom="perigo">
                O título foi cancelado, mas o cliente <strong>pagou o boleto</strong>: {boleto.boleto_pago_apos_cancelar}. Confira com o Financeiro se reativa a cobrança ou devolve o valor.
              </Aviso>
            )}
            {boleto.status === 'CANCELADO' && boleto.boleto_status === 'EMITIDO' && (
              <Aviso tom="alerta">
                O título foi cancelado, mas o boleto <strong>continua ativo no Itaú</strong> — o cliente ainda consegue pagar.
                {boleto.boleto_baixa_pendente ? <> Última tentativa: {boleto.boleto_baixa_pendente}</> : null} Use <strong>Baixar no Itaú</strong> ou dê baixa no Itaú Empresas.
              </Aviso>
            )}
            {boleto.boleto_linha_digitavel && (
              <div><label className={labelCls}>Linha digitável</label>
                <div className="flex gap-2"><input readOnly value={formatarLinhaDigitavel(boleto.boleto_linha_digitavel)} className={`${inputCls} font-mono text-xs`} />
                  <button onClick={() => copiar(boleto.boleto_linha_digitavel || '', 'Linha digitável')} className={botaoCls('secundario', 'sm')}>Copiar</button></div>
              </div>
            )}
            {boleto.boleto_pix_copia_cola && (
              <div><label className={labelCls}>PIX copia e cola</label>
                <div className="flex gap-2"><input readOnly value={boleto.boleto_pix_copia_cola} className={`${inputCls} font-mono text-xs`} />
                  <button onClick={() => copiar(boleto.boleto_pix_copia_cola || '', 'PIX copia e cola')} className={botaoCls('secundario', 'sm')}>Copiar</button></div>
              </div>
            )}
          </div>
        )}

        {boleto && !temBoleto(boleto) && (!previa ? <p className="text-sm text-gray-400">Carregando...</p> : (
          <div className="space-y-3 text-sm">
            <div className="bg-surface-alt border border-line rounded-lg p-3 text-xs space-y-0.5">
              <p className={labelCls}>Pagador (como vai para o banco)</p>
              <p className="font-semibold">{previa.pagador.nome || '—'}{previa.pagador.documento && <span className="font-normal text-gray-500"> · {docFormatado(previa.pagador.documento)}</span>}</p>
              <p>{previa.pagador.logradouro || '—'}{previa.pagador.bairro ? ` — ${previa.pagador.bairro}` : ''}</p>
              <p>{[previa.pagador.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2'), [previa.pagador.cidade, previa.pagador.uf].filter(Boolean).join('/')].filter(Boolean).join(' — ') || '—'}</p>
            </div>
            {previa.faltas.length > 0 && (
              <Aviso tom="perigo">
                Cadastro do cliente incompleto para boleto — falta: <strong>{previa.faltas.join(', ')}</strong>. Corrija em Comercial → Parceiros e abra este boleto de novo.
                <button onClick={() => window.open('/admin/comercial/parceiros', '_blank')} className={`${botaoCls('link')} mt-2`}>Abrir Parceiros <Icone emoji="↗" /></button>
              </Aviso>
            )}
            {previa.erroConta && <Aviso tom="perigo">{previa.erroConta}</Aviso>}
            {previa.pendenteConfirmacao && (
              <Aviso tom="alerta">
                A última emissão ficou sem resposta do Itaú (nosso número {previa.proximoNossoNumero}). Ao emitir de novo, o sistema primeiro confere no Itaú se esse boleto já foi registrado — não há risco de duplicar.
              </Aviso>
            )}
            {previa.ultimoErro && !previa.pendenteConfirmacao && <Aviso tom="alerta"><strong>Última tentativa:</strong> {previa.ultimoErro}</Aviso>}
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

        {resultadoBoleto && 'erro' in resultadoBoleto && <Aviso tom="perigo" className="whitespace-pre-wrap">{resultadoBoleto.erro}</Aviso>}
        {resultadoBoleto && 'etapa' in resultadoBoleto && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-4 py-3 text-[13px] leading-relaxed space-y-1">
            <p className="font-semibold">
              {resultadoBoleto.etapa === 'simulacao' ? <><Icone emoji="✔" /> Simulação aprovada pelo Itaú — nada foi registrado.</>
                : resultadoBoleto.info.recuperado ? <><Icone emoji="✔" /> O boleto já estava registrado no Itaú — dados recuperados.</> : <><Icone emoji="✔" /> Boleto registrado no Itaú.</>}
            </p>
            <p>Nosso número {resultadoBoleto.info.nossoNumero}</p>
            {resultadoBoleto.info.dados.linhaDigitavel && <p className="font-mono break-all">{formatarLinhaDigitavel(resultadoBoleto.info.dados.linhaDigitavel)}</p>}
            {resultadoBoleto.etapa === 'simulacao'
              ? <p className="text-[12px] text-emerald-800">O PIX não aparece na simulação: o Itaú devolve um QR de exemplo do ambiente de teste. O PIX de verdade sai na emissão.</p>
              : resultadoBoleto.info.dados.pixCopiaECola && <p className="font-mono break-all text-[11px] text-emerald-800">{resultadoBoleto.info.dados.pixCopiaECola}</p>}
          </div>
        )}
        {resultadoBoleto && 'etapa' in resultadoBoleto && resultadoBoleto.info.avisoPix && <Aviso tom="perigo">{resultadoBoleto.info.avisoPix}</Aviso>}
      </Modal>

      <Modal open={modalNovo} onClose={() => setModalNovo(false)} title="Título a receber avulso"
        footer={<div className="flex justify-end gap-2">
          <Botao onClick={() => setModalNovo(false)}>Cancelar</Botao>
          <Botao variante="primario" onClick={criarAvulso} carregando={salvando}>Criar</Botao>
        </div>}>
        {empresas.length > 1 && <div><label className={labelCls}>Empresa</label><select value={novo.empresa_id} onChange={e => setNovo({ ...novo, empresa_id: Number(e.target.value) })} className={inputCls}>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></div>}
        <div><label className={labelCls}>Cliente</label><CampoBusca placeholder="Buscar cliente..." buscar={buscarCli} valor={clienteNovo} onEscolher={setClienteNovo} onLimpar={() => setClienteNovo(null)} /></div>
        <div><label className={labelCls}>Descrição</label><input value={novo.descricao} onChange={e => setNovo({ ...novo, descricao: e.target.value })} className={inputCls} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={labelCls}>Valor</label><input value={novo.valor} onChange={e => setNovo({ ...novo, valor: mascaraMoedaBR(e.target.value) })} inputMode="numeric" placeholder="0,00" className={`${inputCls} text-right tabular-nums`} /></div>
          <div><label className={labelCls}>Vencimento</label><input type="date" value={novo.vencimento} onChange={e => setNovo({ ...novo, vencimento: e.target.value })} className={inputCls} /></div>
        </div>
        <div><label className={labelCls}>Observação</label><input value={novo.obs} onChange={e => setNovo({ ...novo, obs: e.target.value })} className={inputCls} /></div>
      </Modal>
    </PaginaErp>
  );
}
