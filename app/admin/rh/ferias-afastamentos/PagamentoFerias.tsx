"use client";

// Aba "Pagamento" de /admin/rh/ferias-afastamentos (pedido do usuário,
// 2026-11-29 — mesmo modelo do 13º): três listas do ano, de UMA empresa.
// - Via Empresa: valor cheio na base do Modelo de Contrato (Contrato =
//   salário ÷ 30 × dias; Contrato + 1/3; ou Holerite = recibo da
//   contabilidade — 2026-12-03), sem descontos, ou total digitado; Prévia, Fechar, Assinatura, Marcar paga
//   e Reabrir. O pagamento sai pelo lote do Financeiro RH, fonte "Férias
//   (empresa)".
// - Via Contabilidade: aviso + recibo de férias do ano da contabilidade,
//   importados em lote pelo "📥 Importar Aviso + Recibo" (ImportarArquivosFerias),
//   com leitura do valor
//   (OCR), "Ver" e assinatura (os dois num PDF só).
// - Sem férias pagas aqui: conferência, com o motivo.
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  painelPagamentoFeriasAction, fecharPagamentoFeriasAction, reabrirPagamentoFeriasAction,
  marcarFeriasPagaAction, previaHoleriteFeriasAction, enviarFeriasAssinaturaAction, enviarFeriasContabAssinaturaAction
} from '../actions/actions-ferias-pagamento';
import { urlDocumentoContabilAction } from '../actions/actions-documentos';
import { listarPdfsContabilidadeAction, processarOcrAwsAction } from '../actions/actions-financeiro';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import ImportarArquivosFerias from './ImportarArquivosFerias';
import { formatarDataBR } from '../../../lib/formatadores';
import { rotuloBaseFerias, type BaseFerias } from '../../../lib/calculoFerias';
import { pensoesSobrePagamento, totalPensoes, chaveContabilFerias, type PensaoCalculo } from '../../../lib/pensaoAlimenticia';

const BRL = (v: number) => 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtData = (d: string | null) => formatarDataBR(d);

interface Valores { base: BaseFerias; valorGozo: number; valorTerco: number; valorAbono: number; valorTercoAbono: number; holeriteContab: number; valorTotal: number; manual: boolean; diasGozo: number; diasAbono: number }
interface LinhaEmpresa {
  id: number;
  // Só contrato ou holerite + contrato (o holerite da contabilidade aparece só
  // como informação; o valor vem da baseFerias).
  modo: 'CONTRATO' | 'HOLERITE_MAIS_CONTRATO';
  baseFerias: BaseFerias; // escolhida no Modelo de Contrato (/admin/rh/parametros)
  holeriteContab: { importado: boolean; valor: number | null; aviso: boolean } | null;
  func: { nome_completo: string; cargo: string | null; salario_contrato: number | null; data_admissao: string | null };
  periodo: { aquisitivoInicio: string; aquisitivoFim: string; gozoInicio: string; gozoFim: string; diasGozo: number; diasAbono: number };
  valores: Valores;
  fechamento: { fechadoEm: string; fechadoPor: string | null; pagoEm: string | null; pagoLoteId: number | null } | null;
  statusAssinatura: string | null;
  // Pensão alimentícia: fechado = gravada; aberto = pensões em % para recalcular
  pensaoValor?: number | null;
  pensoesPercentuais?: PensaoCalculo[];
}
interface LinhaContab {
  func: { nome_completo: string; cargo: string | null };
  periodo: { gozoInicio: string; gozoFim: string; diasGozo: number; diasAbono: number } | null;
  documento: { valorOcr: number | null } | null; // recibo de férias
  aviso: boolean;                                // aviso de férias importado
  statusAssinatura: string | null;
}
const porNome = (a: string, b: string) => (a || '').localeCompare(b || '', 'pt-BR', { sensitivity: 'base' });

interface LinhaSem { func: { nome_completo: string; cargo: string | null; tipo_contrato: string | null }; motivo: string }

const SELO_ASSINATURA: Record<string, string> = {
  ENVIADO: '📤 Enviado p/ assinar', VISUALIZADO: '👁 Visualizado', ASSINADO: '✅ Assinado', REJEITADO: '✖ Rejeitado', CANCELADO: '🚫 Assinatura cancelada',
};

// Aceita "1.500,50", "1500,50" e "1500.50" (com vírgula, o ponto é milhar).
const numeroDigitado = (s?: string) => {
  const t = (s || '').trim();
  return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0;
};

export default function PagamentoFerias({ accessToken, usuarioAtual, empresas }: {
  accessToken: string; usuarioAtual: string; empresas: { id: number; nome: string }[];
}) {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();
  const perguntar = usePrompt();

  const [ano, setAno] = useState(() => new Date().getFullYear());
  // Uma empresa por vez, nunca as duas — Rentech como padrão (mesmo do 13º).
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [linhasEmpresa, setLinhasEmpresa] = useState<LinhaEmpresa[]>([]);
  const [linhasContab, setLinhasContab] = useState<LinhaContab[]>([]);
  const [linhasSem, setLinhasSem] = useState<LinhaSem[]>([]);
  const [semRegraConfigurada, setSemRegraConfigurada] = useState(false);
  const [valorDigitado, setValorDigitado] = useState<Record<number, string>>({});
  const [processando, setProcessando] = useState<string | null>(null); // "{id}::{acao}"
  const [sandbox, setSandbox] = useState(true);
  const [lendoOcr, setLendoOcr] = useState(false);
  const [ocrFalhas, setOcrFalhas] = useState<string[]>([]);
  const [importando, setImportando] = useState(false);
  const [enviandoTodas, setEnviandoTodas] = useState<string | null>(null);
  const [envioFalhas, setEnvioFalhas] = useState<string[]>([]);
  const [fechandoTodos, setFechandoTodos] = useState<string | null>(null);
  const [fechamentoFalhas, setFechamentoFalhas] = useState<string[]>([]);

  useEffect(() => {
    if (empresaId !== null || empresas.length === 0) return;
    const rentech = empresas.find(e => e.nome.toUpperCase().includes('RENTECH'));
    setEmpresaId(rentech ? rentech.id : empresas[0].id);
  }, [empresas, empresaId]);

  const carregar = async () => {
    if (!empresaId) return;
    setLoading(true);
    try {
      const res = await painelPagamentoFeriasAction({ ano, empresaId }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setLinhasEmpresa([...(res.info.linhasEmpresa || [])].sort((a: LinhaEmpresa, b: LinhaEmpresa) => porNome(a.func.nome_completo, b.func.nome_completo)));
      setLinhasContab([...(res.info.linhasContab || [])].sort((a: LinhaContab, b: LinhaContab) => porNome(a.func.nome_completo, b.func.nome_completo)));
      setLinhasSem([...(res.info.linhasSem || [])].sort((a: LinhaSem, b: LinhaSem) => porNome(a.func.nome_completo, b.func.nome_completo)));
      setSemRegraConfigurada(!!res.info.semRegraConfigurada);
    } catch (e: any) {
      toast('Erro ao carregar o pagamento de férias: ' + e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (accessToken && empresaId) carregar(); }, [accessToken, empresaId, ano]);

  // Valor exibido: congelado se fechado; com digitação, o digitado; senão, o sugerido.
  const totalExibido = (l: LinhaEmpresa) => {
    if (l.fechamento) return l.valores.valorTotal;
    const d = numeroDigitado(valorDigitado[l.id]);
    return d > 0 ? d : l.valores.valorTotal;
  };
  // Pensão alimentícia descontada das férias (o lote paga total − pensão).
  const pensaoDe = (l: LinhaEmpresa) => l.fechamento
    ? Number(l.pensaoValor || 0)
    : totalPensoes(pensoesSobrePagamento(l.pensoesPercentuais || [], l.periodo.gozoInicio.slice(0, 7), totalExibido(l), 'incide_ferias', '', chaveContabilFerias(l.periodo.gozoInicio)));
  const avisarOpsPensao = (info: any) => {
    const ops = info?.opsPensao;
    if (ops && (ops.criadas.length || ops.atualizadas.length)) toast(`Pensão alimentícia: ${[...ops.criadas, ...ops.atualizadas].map((n: number) => 'OP #' + n).join(', ')} gerada(s) para o beneficiário.`, 'success');
    if (ops?.avisos?.length) toast(ops.avisos.join('\n'), 'error');
  };
  const digitadoDe = (l: LinhaEmpresa) => { const d = numeroDigitado(valorDigitado[l.id]); return d > 0 ? d : null; };

  const abrirPdf = (base64: string) => {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const executar = async (chave: string, acao: () => Promise<{ ok: boolean; erro?: string; info?: any }>, sucesso?: (info: any) => void) => {
    setProcessando(chave);
    try {
      const res = await acao();
      if (!res.ok) throw new Error(res.erro);
      sucesso?.(res.info);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setProcessando(null);
    }
  };

  const previa = (l: LinhaEmpresa) => executar(`${l.id}::previa`,
    () => previaHoleriteFeriasAction({ id: l.id, valorDigitado: l.fechamento ? null : digitadoDe(l) }, accessToken),
    info => abrirPdf(info.pdfBase64));

  // Holerite + contrato sem o valor do holerite de férias lido: não dá pra
  // calcular a diferença (a não ser digitando o total).
  const faltaHoleriteContab = (l: LinhaEmpresa) => l.baseFerias === 'HOLERITE' && !l.fechamento && l.holeriteContab?.valor == null && digitadoDe(l) === null;

  const fechar = async (l: LinhaEmpresa) => {
    if (!l.func.data_admissao) { toast(`Preencha a data de admissão na ficha de ${l.func.nome_completo} antes de fechar.`, 'error'); return; }
    if (faltaHoleriteContab(l)) { toast(`A base de ${l.func.nome_completo} é "Holerite": importe e leia o recibo de férias da contabilidade antes de fechar, ou digite o total.`, 'error'); return; }
    const total = totalExibido(l);
    if (!(total > 0)) { toast('Valor zerado — digite o valor antes de fechar.', 'error'); return; }
    if (!(await confirmar(`Fechar o pagamento das férias de ${l.func.nome_completo} (${fmtData(l.periodo.gozoInicio)} a ${fmtData(l.periodo.gozoFim)})?\n\nValor: ${BRL(total)}\n\nDepois de fechado, o valor fica congelado até reabrir.`))) return;
    executar(`${l.id}::fechar`,
      () => fecharPagamentoFeriasAction({ id: l.id, valorDigitado: digitadoDe(l), usuarioNome: usuarioAtual }, accessToken),
      (info) => { avisarOpsPensao(info); setValorDigitado(prev => { const n = { ...prev }; delete n[l.id]; return n; }); carregar(); });
  };

  const reabrir = async (l: LinhaEmpresa) => {
    const descricao = await perguntar({ message: `Motivo para reabrir o pagamento das férias de ${l.func.nome_completo}?` });
    if (descricao === null || !descricao.trim()) return;
    executar(`${l.id}::reabrir`, () => reabrirPagamentoFeriasAction({ id: l.id, usuarioNome: usuarioAtual, descricao: descricao.trim() }, accessToken), () => carregar());
  };

  const marcarPaga = async (l: LinhaEmpresa, pago: boolean) => {
    if (pago && !(await confirmar(`Marcar as férias de ${l.func.nome_completo} como PAGAS à mão?`))) return;
    executar(`${l.id}::pagar`, () => marcarFeriasPagaAction({ id: l.id, pago, usuarioNome: usuarioAtual }, accessToken), () => carregar());
  };

  const assinatura = async (l: LinhaEmpresa) => {
    if (!(await confirmar(
      `Enviar o holerite de férias de ${l.func.nome_completo} para assinatura?\n\nValor: ${BRL(l.valores.valorTotal)}\n\n` +
      (sandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : '⚠ MODO REAL: consome um documento do plano Autentique.')
    ))) return;
    executar(`${l.id}::assinar`, () => enviarFeriasAssinaturaAction({ id: l.id, usuarioNome: usuarioAtual, sandbox }, accessToken),
      info => { toast(`Enviado para assinatura!${info?.link ? `\n\nLink: ${info.link}` : ''}`, 'success'); carregar(); });
  };

  // Só holerite (CLT): assina o holerite de férias da contabilidade do ano.
  const assinaturaContab = async (l: LinhaContab) => {
    if (!(await confirmar(
      `Enviar o holerite de férias ${ano} da contabilidade de ${l.func.nome_completo} para assinatura?\n\n` +
      (sandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : '⚠ MODO REAL: consome um documento do plano Autentique.')
    ))) return;
    executar(`${l.func.nome_completo}::assinar`, () => enviarFeriasContabAssinaturaAction({ funcionarioNome: l.func.nome_completo, ano, usuarioNome: usuarioAtual, sandbox }, accessToken),
      info => { toast(`Enviado para assinatura!${info?.link ? `\n\nLink: ${info.link}` : ''}`, 'success'); carregar(); });
  };

  const verDocumento = (nome: string, tipo: 'FERIAS' | 'AVISO_FERIAS' = 'FERIAS') => executar(`${nome}::ver${tipo}`,
    () => urlDocumentoContabilAction({ funcionarioNome: nome, mesReferencia: String(ano), tipo }, accessToken),
    info => window.open(info.url, '_blank'));

  // Fechar todos (pedido de 2026-12-03): os períodos em aberto prontos para
  // fechar — com data de admissão, valor > 0 e, na base Holerite, com o recibo
  // lido. Vale o total digitado na linha, se houver. Um por vez, pela mesma
  // action do botão da linha (as travas do servidor continuam valendo).
  const emAberto = linhasEmpresa.filter(l => !l.fechamento);
  const prontasParaFechar = emAberto.filter(l => !!l.func.data_admissao && !faltaHoleriteContab(l) && totalExibido(l) > 0);
  const fecharTodos = async () => {
    if (!prontasParaFechar.length) return;
    const fora = emAberto.length - prontasParaFechar.length;
    const soma = prontasParaFechar.reduce((t, l) => t + totalExibido(l), 0);
    const digitados = prontasParaFechar.filter(l => digitadoDe(l) !== null).length;
    if (!(await confirmar(
      `Fechar o pagamento de ${prontasParaFechar.length} férias em aberto?\n\nTotal: ${BRL(soma)}` +
      (digitados ? `\n${digitados} com o total digitado na linha.` : '') +
      (fora ? `\n\n⚠ ${fora} ficam de fora (sem data de admissão, sem recibo na base Holerite ou valor zerado).` : '') +
      '\n\nDepois de fechado, o valor fica congelado até reabrir.'
    ))) return;
    const falhas: string[] = [];
    const fechados: number[] = [];
    setFechamentoFalhas([]);
    let n = 0;
    for (const l of prontasParaFechar) {
      setFechandoTodos(`${++n} de ${prontasParaFechar.length}`);
      try {
        const r = await fecharPagamentoFeriasAction({ id: l.id, valorDigitado: digitadoDe(l), usuarioNome: usuarioAtual }, accessToken);
        if (r.ok) { fechados.push(l.id); avisarOpsPensao(r.info); } else falhas.push(`${l.func.nome_completo}: ${r.erro}`);
      } catch { falhas.push(`${l.func.nome_completo}: falha de conexão.`); }
    }
    setFechandoTodos(null);
    setFechamentoFalhas(falhas);
    setValorDigitado(prev => { const novo = { ...prev }; fechados.forEach(id => delete novo[id]); return novo; });
    toast(`${fechados.length} de ${prontasParaFechar.length} férias fechada(s).${falhas.length ? ` ${falhas.length} falha(s) — veja a lista.` : ''}`, falhas.length ? 'error' : 'success');
    carregar();
  };

  // Envio em massa (mesmo modelo do 13º): Via Empresa fechadas e Via
  // Contabilidade com recibo, que ainda não foram enviadas (ou voltaram
  // rejeitadas/canceladas). Uma por vez.
  const semEnvio = (status: string | null) => !status || status === 'REJEITADO' || status === 'CANCELADO';
  const paraEnviarEmpresa = linhasEmpresa.filter(l => l.fechamento && !l.fechamento.pagoEm && l.valores.valorTotal > 0 && semEnvio(l.statusAssinatura));
  const paraEnviarContab = linhasContab.filter(l => l.documento && semEnvio(l.statusAssinatura));
  const totalParaEnviar = paraEnviarEmpresa.length + paraEnviarContab.length;
  const contabSemAviso = paraEnviarContab.filter(l => !l.aviso).length;
  const enviarTodasAssinaturas = async () => {
    if (!totalParaEnviar) return;
    if (!(await confirmar(
      `Enviar ${totalParaEnviar} férias para assinatura?\n\nVia Empresa (fechadas): ${paraEnviarEmpresa.length}\nVia Contabilidade (aviso + recibo): ${paraEnviarContab.length}` +
      (contabSemAviso ? `\n\n⚠ ${contabSemAviso} da contabilidade sem aviso importado — vai só o recibo.` : '') + '\n\n' +
      (sandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : `⚠ MODO REAL: consome ${totalParaEnviar} documento(s) do plano Autentique.`)
    ))) return;
    const falhas: string[] = [];
    setEnvioFalhas([]);
    let enviados = 0, n = 0;
    for (const l of paraEnviarEmpresa) {
      setEnviandoTodas(`${++n} de ${totalParaEnviar}`);
      try {
        const r = await enviarFeriasAssinaturaAction({ id: l.id, usuarioNome: usuarioAtual, sandbox }, accessToken);
        if (r.ok) enviados++; else falhas.push(`${l.func.nome_completo}: ${r.erro}`);
      } catch { falhas.push(`${l.func.nome_completo}: falha de conexão.`); }
    }
    for (const l of paraEnviarContab) {
      setEnviandoTodas(`${++n} de ${totalParaEnviar}`);
      try {
        const r = await enviarFeriasContabAssinaturaAction({ funcionarioNome: l.func.nome_completo, ano, usuarioNome: usuarioAtual, sandbox }, accessToken);
        if (r.ok) enviados++; else falhas.push(`${l.func.nome_completo}: ${r.erro}`);
      } catch { falhas.push(`${l.func.nome_completo}: falha de conexão.`); }
    }
    setEnviandoTodas(null);
    setEnvioFalhas(falhas);
    toast(`${enviados} de ${totalParaEnviar} enviada(s) para assinatura.${falhas.length ? ` ${falhas.length} falha(s) — veja a lista.` : ''}`, falhas.length ? 'error' : 'success');
    carregar();
  };

  const lerValoresContabilidade = async (forcar: boolean) => {
    setLendoOcr(true);
    setOcrFalhas([]);
    try {
      const mesReferencia = String(ano); // Férias da contabilidade: mes_referencia = ano
      const res = await listarPdfsContabilidadeAction({ mesReferencia, tipo: 'FERIAS', forcar }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const pdfs: { funcionario_nome: string; pdfBase64: string }[] = res.info?.pdfs || [];
      const emCache = (res.info?.cache || []).length;
      if (pdfs.length === 0 && emCache === 0) { toast('Nenhum holerite de férias (contabilidade) importado para este ano.', 'info'); return; }
      const falhas: string[] = [];
      let lidos = 0;
      for (const { funcionario_nome, pdfBase64 } of pdfs) {
        try {
          const r = await processarOcrAwsAction(pdfBase64, 'FERIAS', mesReferencia, funcionario_nome, accessToken);
          if (r.ok && r.valor) lidos++;
          else falhas.push(`${funcionario_nome}: ${r.erro || 'valor não encontrado no PDF.'}`);
        } catch {
          falhas.push(`${funcionario_nome}: falha de conexão.`);
        }
      }
      setOcrFalhas(falhas);
      toast(pdfs.length === 0 ? `${emCache} valor(es) já lido(s) anteriormente.` : `${lidos} de ${pdfs.length} valor(es) lido(s).${falhas.length ? ` ${falhas.length} falha(s) — confira manualmente.` : ''}`, falhas.length ? 'error' : 'success');
      carregar();
    } catch (e: any) {
      toast('Erro ao ler os valores: ' + e.message, 'error');
    } finally {
      setLendoOcr(false);
    }
  };

  // A leitura (OCR) serve à Via Contabilidade e ao holerite + contrato da Via
  // Empresa (informação; na base Holerite é o próprio valor das férias).
  const temHoleriteParaLer = linhasContab.length > 0 || linhasEmpresa.some(l => l.modo === 'HOLERITE_MAIS_CONTRATO');

  // Teste/Real só aparece quando há holerite fechado esperando assinatura.
  const temAssinaturaDisponivel = linhasEmpresa.some(l => l.fechamento && !l.fechamento.pagoEm && l.statusAssinatura !== 'ASSINADO')
    || linhasContab.some(l => l.documento && l.statusAssinatura !== 'ASSINADO');

  const carregando = (
    <div className="p-12 text-center text-gray-400 font-bold uppercase tracking-wider flex flex-col items-center gap-3">
      <div className="w-8 h-8 border-4 border-[#0C1D4D] border-t-transparent rounded-full animate-spin"></div>
      Carregando...
    </div>
  );

  return (
    <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full space-y-6">
      <div className="bg-white p-5 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <h2 className="text-lg font-black text-[#0C1D4D] uppercase tracking-wider">Pagamento de Férias — {ano}</h2>
          <p className="text-sm text-[#64748B] font-medium mt-1">
            Empresa: {linhasEmpresa.length} período(s) · Contabilidade: {linhasContab.length} · Sem férias pagas aqui: {linhasSem.length}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <select value={empresaId ?? ''} onChange={e => setEmpresaId(Number(e.target.value))} disabled={empresas.length <= 1}
            className="p-2.5 border border-[#CBD5E1] rounded-xl text-sm font-bold bg-[#F8FAFC] outline-none disabled:opacity-70">
            {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </select>
          <input type="number" value={ano} onChange={e => setAno(Number(e.target.value) || ano)} className="w-24 p-2.5 border border-[#CBD5E1] rounded-xl text-sm font-bold bg-[#F8FAFC] outline-none" />
          {temAssinaturaDisponivel && (
            <label className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider cursor-pointer bg-gray-50 px-3 h-[42px] rounded-xl border border-gray-200 select-none">
              <input type="checkbox" checked={sandbox} onChange={e => setSandbox(e.target.checked)} className="accent-amber-600" />
              <span className={sandbox ? 'text-amber-600' : 'text-red-600'}>{sandbox ? '🧪 Teste' : '⚠ Real'}</span>
            </label>
          )}
          {prontasParaFechar.length > 0 && (
            <button onClick={fecharTodos} disabled={!!fechandoTodos || !!enviandoTodas || processando !== null}
              title="Fecha todas as férias em aberto prontas para fechar (com data de admissão e valor; na base Holerite, com o recibo lido)"
              className="bg-[#16A34A] hover:bg-[#15803D] text-white font-black uppercase tracking-widest text-xs px-5 py-3.5 rounded-xl disabled:opacity-50">
              {fechandoTodos ? `⏳ Fechando ${fechandoTodos}` : `🔒 Fechar todos (${prontasParaFechar.length})`}
            </button>
          )}
          {totalParaEnviar > 0 && (
            <button onClick={enviarTodasAssinaturas} disabled={!!enviandoTodas || !!fechandoTodos || processando !== null} className="bg-indigo-600 hover:bg-indigo-700 text-white font-black uppercase tracking-widest text-xs px-5 py-3.5 rounded-xl disabled:opacity-50">
              {enviandoTodas ? `⏳ Enviando ${enviandoTodas}` : `📤 Enviar assinaturas (${totalParaEnviar})`}
            </button>
          )}
          <button onClick={() => setImportando(v => !v)} className={`font-black uppercase tracking-widest text-xs px-5 py-3.5 rounded-xl border-2 ${importando ? 'bg-indigo-50 border-indigo-400 text-indigo-700' : 'bg-white border-indigo-200 text-indigo-700 hover:bg-indigo-50'}`}>
            📥 Importar Aviso + Recibo
          </button>
          <button onClick={() => router.push('/admin/financeiro/rh')} className="bg-[#0C1D4D] text-white font-black uppercase tracking-widest text-xs px-5 py-3.5 rounded-xl hover:bg-[#284B8C]">
            Ir para Financeiro RH
          </button>
        </div>
      </div>

      {fechamentoFalhas.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-700 font-medium space-y-1">
          <strong className="block uppercase text-[10px] font-black mb-1">⚠ Não fechadas:</strong>
          {fechamentoFalhas.map((f, i) => <div key={i}>{f}</div>)}
        </div>
      )}

      {envioFalhas.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-700 font-medium space-y-1">
          <strong className="block uppercase text-[10px] font-black mb-1">⚠ Não enviadas para assinatura:</strong>
          {envioFalhas.map((f, i) => <div key={i}>{f}</div>)}
        </div>
      )}

      {importando && (
        <ImportarArquivosFerias accessToken={accessToken} usuarioAtual={usuarioAtual} empresas={empresas}
          onSalvo={() => carregar()} onFechar={() => setImportando(false)} />
      )}

      {semRegraConfigurada && (
        <div className="bg-amber-50 border-2 border-amber-200 rounded-2xl p-5 text-sm text-amber-800 font-medium">
          ⚠ Nenhum Modelo de Contrato está marcado com "Recebe Férias pela empresa?" ainda. Configure em{' '}
          <button onClick={() => router.push('/admin/rh/parametros')} className="underline font-bold">/admin/rh/parametros</button>.
        </div>
      )}

      {/* ============ VIA EMPRESA ============ */}
      <h3 className="text-xs font-black text-[#64748B] uppercase tracking-widest pl-1">💰 Via Empresa</h3>
      <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden">
        {loading ? carregando : linhasEmpresa.length === 0 ? (
          <div className="p-12 text-center text-gray-400 font-bold uppercase tracking-wider">Nenhuma férias agendada neste ano para quem recebe pela empresa.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead className="bg-[#F8FAFC] border-b-2 border-[#E2E8F0]">
                <tr className="text-[10px] uppercase font-black tracking-widest text-[#64748B]">
                  <th className="p-4">Colaborador</th>
                  <th className="p-4">Gozo</th>
                  <th className="p-4 text-right">Férias</th>
                  <th className="p-4 text-right">Abono</th>
                  <th className="p-4 text-right">Holerite contab.</th>
                  <th className="p-4 text-right">Total</th>
                  <th className="p-4 text-center">Status</th>
                  <th className="p-4 w-56">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] font-medium">
                {linhasEmpresa.map(l => {
                  const v = l.valores;
                  const digitado = !l.fechamento && digitadoDe(l) !== null;
                  const manual = l.fechamento ? v.manual : digitado;
                  const ocupado = processando !== null;
                  return (
                    <tr key={l.id} className="hover:bg-[#F8FAFC] align-top">
                      <td className="p-4">
                        <span className="font-black text-[#0C1D4D] text-sm block">{l.func.nome_completo}</span>
                        <span className="text-[10px] text-gray-400 font-bold block uppercase mt-0.5">{l.func.cargo || '—'}</span>
                        <span className="text-[10px] text-[#0C1D4D] font-bold block mt-1">📄 Salário contrato: <span className="tabular-nums">{l.func.salario_contrato ? BRL(Number(l.func.salario_contrato)) : '—'}</span></span>
                        <span className={`text-[9px] font-black px-2 py-0.5 rounded uppercase inline-block mt-1 ${l.modo === 'HOLERITE_MAIS_CONTRATO' ? 'bg-indigo-100 text-indigo-700' : 'bg-teal-100 text-teal-700'}`}>
                          {l.modo === 'HOLERITE_MAIS_CONTRATO' ? 'Holerite + contrato' : 'Só contrato'}
                        </span>
                        <span className="text-[9px] font-black px-2 py-0.5 rounded uppercase inline-block mt-1 ml-1 bg-gray-100 text-gray-600" title="Base do valor das férias — muda em /admin/rh/parametros, no Modelo de Contrato">
                          Base: {rotuloBaseFerias(l.fechamento ? v.base : l.baseFerias)}
                        </span>
                      </td>
                      <td className="p-4 text-[11px] font-bold text-gray-600 whitespace-nowrap">
                        {fmtData(l.periodo.gozoInicio)} — {fmtData(l.periodo.gozoFim)}
                        <span className="text-[9px] text-gray-400 font-bold block">{l.periodo.diasGozo}d gozo{l.periodo.diasAbono ? ` + ${l.periodo.diasAbono}d vendidos` : ''}</span>
                      </td>
                      <td className="p-4 text-right tabular-nums">
                        {manual ? '—' : BRL(v.valorGozo + v.valorTerco)}
                        {!manual && v.valorTerco > 0 && <span className="text-[9px] text-gray-400 font-bold block">com 1/3</span>}
                      </td>
                      <td className="p-4 text-right tabular-nums">{manual ? '—' : BRL(v.valorAbono + v.valorTercoAbono)}</td>
                      <td className="p-4 text-right tabular-nums">
                        {l.modo !== 'HOLERITE_MAIS_CONTRATO' || manual ? '—'
                          : l.holeriteContab?.valor != null ? <span className="text-gray-500" title="Só informação — não é descontado do valor das férias">{BRL(l.holeriteContab.valor)}</span>
                          : <span className="text-[9px] font-black text-amber-600 uppercase" title="Importe o aviso e o recibo de férias em 📥 Importar Aviso + Recibo (o líquido do recibo já entra lido)">⚠ {l.holeriteContab?.importado ? 'aguardando leitura' : 'recibo não importado'}</span>}
                        {l.modo === 'HOLERITE_MAIS_CONTRATO' && l.holeriteContab?.importado && !l.holeriteContab.aviso && (
                          <span className="text-[9px] font-black text-amber-600 uppercase block mt-1" title="O aviso de férias da contabilidade vai junto na assinatura — importe em 📥 Importar Aviso + Recibo">⚠ sem aviso</span>
                        )}
                      </td>
                      <td className="p-4 text-right tabular-nums font-bold">
                        {!l.fechamento ? (
                          <input type="text" inputMode="decimal" value={valorDigitado[l.id] ?? ''}
                            onChange={e => setValorDigitado(prev => ({ ...prev, [l.id]: e.target.value }))}
                            placeholder={BRL(v.valorTotal)} title="Digite o total a pagar. Vazio = valor sugerido (sem descontos)."
                            className="w-32 p-1.5 border border-[#CBD5E1] rounded-lg text-right text-sm font-bold bg-[#F8FAFC] outline-none focus:border-[#336699]" />
                        ) : BRL(v.valorTotal)}
                        {pensaoDe(l) > 0 && (
                          <span className="block text-[9px] font-black text-purple-700 mt-1 whitespace-nowrap" title={`Pensão alimentícia: o lote paga ${BRL(totalExibido(l) - pensaoDe(l))} e a OP do beneficiário ${BRL(pensaoDe(l))}`}>⚖️ − {BRL(pensaoDe(l))} pensão</span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        {!l.fechamento ? (
                          !l.func.data_admissao
                            ? <span className="text-[9px] font-black px-2 py-1 rounded-full uppercase bg-red-100 text-red-700">⛔ Sem data de admissão</span>
                            : faltaHoleriteContab(l)
                              ? <span className="text-[9px] font-black px-2 py-1 rounded-full uppercase bg-red-100 text-red-700">⛔ Falta recibo de férias</span>
                            : totalExibido(l) > 0
                              ? <span className="text-[9px] font-black px-2 py-1 rounded-full uppercase bg-amber-100 text-amber-700">⚠ Em aberto</span>
                              : <span className="text-[9px] font-black px-2 py-1 rounded-full uppercase bg-red-100 text-red-700">⛔ Valor zerado</span>
                        ) : (
                          <div className="flex flex-col gap-1 items-center">
                            <span className="text-[9px] font-black px-2 py-1 rounded-full uppercase bg-emerald-100 text-emerald-700">🔒 Fechado</span>
                            <span className="text-[9px] font-bold text-gray-500">{l.fechamento.pagoEm ? '✅ Paga' : (SELO_ASSINATURA[l.statusAssinatura || ''] || '— Pendente')}</span>
                          </div>
                        )}
                      </td>
                      <td className="p-4">
                        <div className="flex flex-wrap gap-1.5">
                          <button onClick={() => previa(l)} disabled={ocupado} className="text-[10px] font-black text-gray-500 uppercase hover:bg-gray-100 px-3 py-1 rounded disabled:opacity-50 border border-gray-200">
                            {processando === `${l.id}::previa` ? '⏳' : '👁 Prévia'}
                          </button>
                          {!l.fechamento ? (
                            <button onClick={() => fechar(l)} disabled={ocupado} className="text-[10px] font-black text-white bg-[#16A34A] hover:bg-[#15803D] uppercase px-3 py-1 rounded disabled:opacity-50">
                              {processando === `${l.id}::fechar` ? '⏳' : '🔒 Fechar'}
                            </button>
                          ) : (
                            <>
                              {!l.fechamento.pagoEm && l.statusAssinatura !== 'ASSINADO' && (
                                <button onClick={() => assinatura(l)} disabled={ocupado} className="text-[10px] font-black text-indigo-600 uppercase hover:bg-indigo-50 px-3 py-1 rounded border border-indigo-200 disabled:opacity-50">
                                  {processando === `${l.id}::assinar` ? '⏳' : '📤 Assinatura'}
                                </button>
                              )}
                              {!l.fechamento.pagoEm ? (
                                <button onClick={() => marcarPaga(l, true)} disabled={ocupado} className="text-[10px] font-black text-green-700 uppercase hover:bg-green-50 px-3 py-1 rounded border border-green-200 disabled:opacity-50">✓ Marcar paga</button>
                              ) : (
                                <button onClick={() => marcarPaga(l, false)} disabled={ocupado || !!l.fechamento.pagoLoteId} title={l.fechamento.pagoLoteId ? 'Paga pelo lote bancário — não dá para desmarcar por aqui' : ''} className="text-[10px] font-black text-gray-500 uppercase hover:bg-gray-100 px-3 py-1 rounded border border-gray-200 disabled:opacity-50">✓ Paga — desfazer</button>
                              )}
                              {!l.fechamento.pagoEm && (
                                <button onClick={() => reabrir(l)} disabled={ocupado} className="text-[10px] font-black text-red-600 uppercase hover:bg-red-50 px-3 py-1 rounded border border-red-200 disabled:opacity-50">↺ Reabrir</button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[10px] text-gray-400 font-bold tracking-wide text-center uppercase">
        Sem INSS/IRRF: o total é o que a empresa paga. Base no Modelo de Contrato (/admin/rh/parametros): Contrato = salário do contrato ÷ 30 × dias de gozo (+ dias vendidos); Contrato + 1/3 = o mesmo + 1/3; Holerite = o valor do recibo de férias da contabilidade. O valor é cheio: o holerite da contabilidade aparece só como informação, não é descontado. Total digitado substitui o sugerido. Agende o gozo na aba Férias; sem data de admissão na ficha, não fecha.
      </p>

      {/* ============ VIA CONTABILIDADE ============ */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <h3 className="text-xs font-black text-[#64748B] uppercase tracking-widest pl-1">🏢 Via Contabilidade</h3>
        <div className="flex items-center gap-2">
          <button onClick={() => lerValoresContabilidade(false)} disabled={lendoOcr || !temHoleriteParaLer} className="text-[10px] font-black bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 rounded-lg uppercase tracking-wider disabled:opacity-50">
            {lendoOcr ? '⏳ Lendo...' : '🔍 Ler valores (OCR)'}
          </button>
          <button onClick={() => lerValoresContabilidade(true)} disabled={lendoOcr || !temHoleriteParaLer} title="Ignora o valor já salvo e lê os holerites de novo" className="text-[10px] font-black bg-white border border-amber-300 text-amber-700 hover:bg-amber-50 px-3 py-2 rounded-lg uppercase tracking-wider disabled:opacity-50">
            🔄 Reler tudo
          </button>
        </div>
      </div>
      {ocrFalhas.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-700 font-medium space-y-1">
          <strong className="block uppercase text-[10px] font-black mb-1">⚠ Falhas na leitura — confira o PDF e digite o valor no lote do Financeiro RH:</strong>
          {ocrFalhas.map((f, i) => <div key={i}>{f}</div>)}
        </div>
      )}
      <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden">
        {loading ? carregando : linhasContab.length === 0 ? (
          <div className="p-12 text-center text-gray-400 font-bold uppercase tracking-wider">Ninguém com férias pela contabilidade neste ano.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead className="bg-[#F8FAFC] border-b-2 border-[#E2E8F0]">
                <tr className="text-[10px] uppercase font-black tracking-widest text-[#64748B]">
                  <th className="p-4">Colaborador</th>
                  <th className="p-4">Gozo agendado</th>
                  <th className="p-4">Aviso + recibo de férias {ano}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] font-medium">
                {linhasContab.map(l => (
                  <tr key={l.func.nome_completo} className="hover:bg-[#F8FAFC] align-top">
                    <td className="p-4">
                      <span className="font-black text-[#0C1D4D] text-sm block">{l.func.nome_completo}</span>
                      <span className="text-[10px] text-gray-400 font-bold block uppercase mt-0.5">{l.func.cargo || '—'}</span>
                    </td>
                    <td className="p-4 text-[11px] font-bold text-gray-600">
                      {l.periodo ? <>{fmtData(l.periodo.gozoInicio)} — {fmtData(l.periodo.gozoFim)}<span className="text-[9px] text-gray-400 block">{l.periodo.diasGozo}d gozo{l.periodo.diasAbono ? ` + ${l.periodo.diasAbono}d vendidos` : ''}</span></> : <span className="text-[10px] font-black text-amber-600 uppercase">⚠ Sem agendamento no sistema</span>}
                    </td>
                    <td className="p-4">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        {l.aviso ? (
                          <button onClick={() => verDocumento(l.func.nome_completo, 'AVISO_FERIAS')} disabled={processando !== null} className="text-[9px] font-black text-emerald-700 uppercase hover:bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 disabled:opacity-50">
                            {processando === `${l.func.nome_completo}::verAVISO_FERIAS` ? '...' : '✓ Aviso 👁'}
                          </button>
                        ) : <span className="text-[9px] font-black text-amber-600 uppercase">⚠ Aviso não importado</span>}
                      </div>
                      {!l.documento ? (
                        <span className="text-[10px] font-black text-amber-600 uppercase">⚠ Recibo não importado</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[9px] font-black text-emerald-700 uppercase">✓ Recibo</span>
                          {l.documento.valorOcr != null
                            ? <span className="text-xs font-bold text-[#0C1D4D] tabular-nums">{BRL(l.documento.valorOcr)}</span>
                            : <span className="text-[10px] font-black text-amber-600 uppercase">⏳ aguardando leitura</span>}
                          <button onClick={() => verDocumento(l.func.nome_completo)} disabled={processando !== null} className="text-[9px] font-black text-gray-500 uppercase hover:bg-gray-100 px-2 py-0.5 rounded border border-gray-200 disabled:opacity-50">
                            {processando === `${l.func.nome_completo}::verFERIAS` ? '...' : '👁 Recibo'}
                          </button>
                          {l.statusAssinatura !== 'ASSINADO' && (
                            <button onClick={() => assinaturaContab(l)} disabled={processando !== null} className="text-[9px] font-black text-indigo-600 uppercase hover:bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200 disabled:opacity-50">
                              {processando === `${l.func.nome_completo}::assinar` ? '...' : '📤 Assinatura'}
                            </button>
                          )}
                          {l.statusAssinatura && <span className="text-[9px] font-bold text-gray-500">{SELO_ASSINATURA[l.statusAssinatura] || l.statusAssinatura}</span>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[10px] text-gray-400 font-bold tracking-wide text-center uppercase">
        Via Contabilidade: valor = líquido do recibo de férias (📥 Importar Aviso + Recibo), por ano do início do gozo. A assinatura leva o aviso e o recibo num PDF só. O pagamento roda pela fonte "Férias (contabilidade)" do lote de /admin/financeiro/rh.
      </p>

      {/* ============ SEM FÉRIAS PAGAS AQUI ============ */}
      <h3 className="text-xs font-black text-[#64748B] uppercase tracking-widest pl-1 pt-2">🚫 Sem férias pela empresa nem pela contabilidade</h3>
      <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden">
        {loading ? carregando : linhasSem.length === 0 ? (
          <div className="p-10 text-center text-emerald-600 font-bold uppercase tracking-wider text-sm">✓ Todos os colaboradores ativos desta empresa estão em Via Empresa ou Via Contabilidade.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead className="bg-[#F8FAFC] border-b-2 border-[#E2E8F0]">
                <tr className="text-[10px] uppercase font-black tracking-widest text-[#64748B]">
                  <th className="p-4">Colaborador</th>
                  <th className="p-4">Modelo de Contrato</th>
                  <th className="p-4">Por que não aparece</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] font-medium">
                {linhasSem.map(l => (
                  <tr key={l.func.nome_completo} className="hover:bg-[#F8FAFC] align-top">
                    <td className="p-4">
                      <span className="font-black text-[#0C1D4D] text-sm block">{l.func.nome_completo}</span>
                      <span className="text-[10px] text-gray-400 font-bold block uppercase mt-0.5">{l.func.cargo || '—'}</span>
                    </td>
                    <td className="p-4 text-xs font-bold text-[#0C1D4D] uppercase">{l.func.tipo_contrato || '—'}</td>
                    <td className="p-4 text-xs text-gray-600">{l.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
