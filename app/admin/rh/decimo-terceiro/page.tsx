"use client";

// app/admin/rh/decimo-terceiro/page.tsx
// Tela única do 13º Salário (pedido do usuário, 28/11/2026): toda a parte do
// 13º fica aqui, integral ou não.
// - "Via Empresa": Modelo de Contrato com decimo_terceiro_integral=true. O
//   bruto pode ser DIGITADO manualmente (pedido do usuário) antes de fechar —
//   se não digitado, sugere o cálculo automático a partir do salário
//   cadastrado (sem INSS/IRRF). Fechar (congela avos/bruto/parcelas) → Enviar p/
//   assinatura cada parcela (Autentique) → marcar paga (manual ou pelo lote
//   PIX do Financeiro RH, fonte "13º Integral — 1ª/2ª Parcela").
// - "Via Contabilidade": Modelo de Contrato com recebe_holerite_contabilidade
//   =true (e não integral). Só leitura — o valor é exatamente o do holerite
//   importado aqui mesmo, em "📄 Separar Holerites do 13º" (desde 2026-12-03;
//   antes era em /admin/rh/holerite → Separar Holerites). O pagamento já roda
//   pela fonte "DECIMO_TERCEIRO" do lote de Financeiro RH.
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import {
  painelDecimoTerceiroAction, fecharDecimoTerceiroLoteAction, reabrirDecimoTerceiroAction,
  marcarParcela13PagaAction, enviarDecimoTerceiroAssinaturaAction, previaHolerite13Action,
  enviarDecimoTerceiroContabAssinaturaAction, conferirPagamentos13NoBancoAction
} from '../actions/actions-decimo-terceiro';
import { pensoesSobrePagamento, totalPensoes, chaveContabil13, type PensaoCalculo } from '../../../lib/pensaoAlimenticia';
import { urlDocumentoContabilAction, listarElegiveisHoleriteContabAction } from '../actions/actions-documentos';
import SepararHolerites from '../holerite/SepararHolerites';
import { listarPdfsContabilidadeAction, processarOcrAwsAction } from '../actions/actions-financeiro';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm, usePrompt } from '../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';
import { mascaraMoedaBR } from '../../../lib/formatadores';

const BRL = (v: number) => 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface Linha13 {
  func: { nome_completo: string; cargo: string | null; empresa_id: number | null; salario_folha: number | null; data_admissao: string | null };
  dados: {
    ano: number; mesesAvos: number; salarioBase: number; valorBruto: number;
    parcela1Valor: number; inssValor: number; irrfValor: number; parcela2Valor: number; calculadoEm: string;
  };
  fechamento: {
    id: number; fechadoEm: string; fechadoPor: string | null;
    parcela1PagoEm: string | null; parcela1PagoLoteId: number | null;
    parcela2PagoEm: string | null; parcela2PagoLoteId: number | null;
    parcela1EnviadoLoteId: number | null; parcela2EnviadoLoteId: number | null; // no banco (lote PIX), aguardando o Itaú
  } | null;
  statusAssinaturaP1: string | null;
  statusAssinaturaP2: string | null;
  // Pensão alimentícia (actions-decimo-terceiro.ts → calcularPensao13):
  // fechado = congelada; aberto = pensões em % para recalcular na tela.
  pensoesPercentuais?: PensaoCalculo[];
  pensaoParcela1?: number; pensaoParcela2?: number;
}

interface LinhaSem13 {
  func: { nome_completo: string; cargo: string | null; empresa_id: number | null; tipo_contrato: string | null };
  motivo: string;
}

interface LinhaContabilidade13 {
  func: { nome_completo: string; cargo: string | null; empresa_id: number | null };
  documentos: { mesReferencia: string; valorOcr: number | null; enviadoLoteId: number | null; pagoEm: string | null; pagoLoteId: number | null }[];
  totalValor: number;
  statusAssinaturaP1: string | null;
  statusAssinaturaP2: string | null;
}

// Já está com o colaborador (ou assinado): o envio em massa pula.
const JA_ENVIADO = ['ENVIADO', 'VISUALIZADO', 'ASSINADO'];

const SELO_ASSINATURA: Record<string, { label: string; cls: string }> = {
  ENVIADO: { label: '📤 Enviado', cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  VISUALIZADO: { label: '👁 Visualizado', cls: 'bg-blue-50 text-blue-700 ring-blue-200' },
  ASSINADO: { label: '✅ Assinado', cls: 'bg-green-50 text-green-700 ring-green-200' },
  REJEITADO: { label: '✖ Rejeitado', cls: 'bg-red-50 text-red-700 ring-red-200' },
  CANCELADO: { label: '🚫 Cancelado', cls: 'bg-surface-alt text-muted ring-line' },
};

export default function DecimoTerceiroPage() {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();
  const perguntar = usePrompt();
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });

  const [ano, setAno] = useState(() => new Date().getFullYear());
  const [linhas, setLinhas] = useState<Linha13[]>([]);
  const [linhasContabilidade, setLinhasContabilidade] = useState<LinhaContabilidade13[]>([]);
  const [linhasSem13, setLinhasSem13] = useState<LinhaSem13[]>([]);
  const [loading, setLoading] = useState(true);
  const [semRegraConfigurada, setSemRegraConfigurada] = useState(false);
  const [sandbox, setSandbox] = useState(true);
  const [processando, setProcessando] = useState<string | null>(null); // "{nome}::{acao}"
  const [abrindoDoc, setAbrindoDoc] = useState<string | null>(null); // "{nome}::{mesReferencia}"
  const [gerandoPrevia, setGerandoPrevia] = useState<string | null>(null); // nome
  const [parcelaLote, setParcelaLote] = useState<1 | 2>(() => (new Date().getMonth() === 11 ? 2 : 1)); // envio em massa
  const [progressoLote, setProgressoLote] = useState<string | null>(null);
  const [lendoOcr, setLendoOcr] = useState(false);
  const [ocrFalhas, setOcrFalhas] = useState<string[]>([]);
  // "📄 Separar Holerites do 13º" (Via Contabilidade): null = fechado.
  const [elegiveisSeparar, setElegiveisSeparar] = useState<{ nome_completo: string; tipo_contrato: string }[] | null>(null);
  // 1ª/2ª parcela digitadas (Via Empresa), por nome — só valem enquanto o 13º
  // está em aberto; somem ao fechar (o snapshot fica congelado).
  const [parcelasDigitadas, setParcelasDigitadas] = useState<Record<string, { p1: string; p2: string }>>({});

  // Empresa (Rentech × AlfaLight) — pedido do usuário (28/11/2026): nunca
  // "ambas", sempre uma escolhida, com Rentech como padrão. Mesmo padrão de
  // /admin/financeiro/rh (catálogo + vínculos do usuário via Supabase client),
  // revalidado no servidor em painelDecimoTerceiroAction.
  const [empresaSelecionada, setEmpresaSelecionada] = useState<number | null>(null);
  // Trocou empresa ou ano: a lista de colaboradores do separador muda — fecha.
  useEffect(() => { setElegiveisSeparar(null); }, [empresaSelecionada, ano]);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);
      if (ehAdministradorGlobal(permissaoBruta)) { setEmpresasPermitidas(null); return; }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase.from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  // Default Rentech (se visível); senão, trava na única empresa disponível.
  useEffect(() => {
    if (empresaSelecionada !== null || empresasCatalogoVisivel.length === 0) return;
    const rentech = empresasCatalogoVisivel.find(e => e.nome.toUpperCase().includes('RENTECH'));
    setEmpresaSelecionada(rentech ? rentech.id : empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel, empresaSelecionada]);

  const carregar = async (anoRef: number, empresaId: number) => {
    setLoading(true);
    try {
      const res = await painelDecimoTerceiroAction({ ano: anoRef, empresaId }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setLinhas(res.info.linhas || []);
      setLinhasContabilidade(res.info.linhasContabilidade || []);
      setLinhasSem13(res.info.linhasSem13 || []);
      setSemRegraConfigurada(!!res.info.semRegraConfigurada);
    } catch (e: any) {
      toast('Erro ao carregar o 13º: ' + e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const verDocumento = async (nome: string, mesReferencia: string) => {
    setAbrindoDoc(`${nome}::${mesReferencia}`);
    try {
      const res = await urlDocumentoContabilAction({ funcionarioNome: nome, mesReferencia, tipo: 'DECIMO_TERCEIRO' }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank');
    } catch (e: any) {
      toast('Erro ao abrir o documento: ' + e.message, 'error');
    } finally {
      setAbrindoDoc(null);
    }
  };

  // Lê o valor dos holerites do 13º (contabilidade) direto por aqui — pedido
  // do usuário 2026-11-28, pra não precisar ir ao Financeiro RH só pra isso.
  // Mesmo mecanismo (listarPdfsContabilidadeAction + processarOcrAwsAction,
  // AWS Textract) já usado lá; aqui só recarrega o painel no final, sem
  // montar lote.
  const abrirSepararHolerites = async () => {
    if (elegiveisSeparar) { setElegiveisSeparar(null); return; }
    const res = await listarElegiveisHoleriteContabAction({ empresaId: empresaSelecionada }, accessToken);
    if (!res.ok) { toast('Erro ao listar os colaboradores: ' + res.erro, 'error'); return; }
    setElegiveisSeparar(res.info.elegiveis || []);
  };

  const lerValoresContabilidade = async (forcar = false) => {
    setLendoOcr(true);
    setOcrFalhas([]);
    try {
      // Um holerite por parcela: "AAAA-P1" e "AAAA-P2" (ver Separar Holerites).
      const falhas: string[] = [];
      let lidos = 0, tentados = 0, emCache = 0;
      for (const parcela of [1, 2] as const) {
        const mesReferencia = `${ano}-P${parcela}`;
        const res = await listarPdfsContabilidadeAction({ mesReferencia, tipo: 'DECIMO_TERCEIRO', forcar }, accessToken);
        if (!res.ok) throw new Error(res.erro);
        const pdfs: { funcionario_nome: string; pdfBase64: string }[] = res.info?.pdfs || [];
        emCache += (res.info?.cache || []).length;
        for (const { funcionario_nome, pdfBase64 } of pdfs) {
          tentados++;
          try {
            const r = await processarOcrAwsAction(pdfBase64, 'DECIMO_TERCEIRO', mesReferencia, funcionario_nome, accessToken);
            if (r.ok && r.valor) lidos++;
            else falhas.push(`${funcionario_nome} (${parcela}ª parcela): ${r.erro || 'valor não encontrado no PDF.'}`);
          } catch {
            falhas.push(`${funcionario_nome} (${parcela}ª parcela): falha de conexão.`);
          }
        }
      }
      if (tentados === 0 && emCache === 0) {
        toast('Nenhum holerite do 13º (contabilidade) importado para este ano.', 'info');
        return;
      }
      setOcrFalhas(falhas);
      const msg = tentados === 0
        ? `${emCache} valor(es) já lido(s) anteriormente.`
        : `${lidos} de ${tentados} valor(es) lido(s).${falhas.length ? ` ${falhas.length} falha(s) — confira manualmente.` : ''}`;
      toast(msg, falhas.length ? 'error' : 'success');
      carregar(ano, empresaSelecionada!);
    } catch (e: any) {
      toast('Erro ao ler os valores: ' + e.message, 'error');
    } finally {
      setLendoOcr(false);
    }
  };

  useEffect(() => { if (!authLoading && accessToken && empresaSelecionada) carregar(ano, empresaSelecionada); }, [ano, authLoading, accessToken, empresaSelecionada]);

  const abertos = linhas.filter(l => !l.fechamento);
  const fechados = linhas.filter(l => l.fechamento);
  // Teste/Real só vale pro envio de assinatura: aparece junto com o botão
  // 📤 Assinatura (linha fechada com alguma parcela ainda não paga).
  // Via Contabilidade entra quando há holerite importado de alguma parcela.
  const temAssinaturaDisponivel = fechados.some(l => !l.fechamento!.parcela1PagoEm || !l.fechamento!.parcela2PagoEm)
    || linhasContabilidade.some(l => l.documentos.length > 0);

  // Envio em massa da parcela escolhida: Via Empresa fechados (parcela não
  // paga, valor > 0) + Via Contabilidade com o holerite da parcela importado.
  // Quem já está Enviado/Visualizado/Assinado fica de fora.
  const statusParcela = (l: { statusAssinaturaP1: string | null; statusAssinaturaP2: string | null }, p: 1 | 2) =>
    (p === 1 ? l.statusAssinaturaP1 : l.statusAssinaturaP2) || '';
  const loteEmpresa = fechados.filter(l => {
    const f = l.fechamento!;
    const paga = parcelaLote === 1 ? f.parcela1PagoEm : f.parcela2PagoEm;
    const valor = parcelaLote === 1 ? l.dados.parcela1Valor : l.dados.parcela2Valor;
    return !paga && valor > 0 && !JA_ENVIADO.includes(statusParcela(l, parcelaLote));
  });
  const loteContab = linhasContabilidade.filter(l =>
    l.documentos.some(d => d.mesReferencia === `${ano}-P${parcelaLote}`) && !JA_ENVIADO.includes(statusParcela(l, parcelaLote)));
  const totalLoteAssinatura = loteEmpresa.length + loteContab.length;

  // Aceita "1.500,50", "1500,50" e "1500.50" (com vírgula, o ponto é milhar).
  const numeroDigitado = (s?: string) => {
    const t = (s || '').trim();
    return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0;
  };
  // Parcelas digitadas de uma linha, ou null se nenhuma das duas foi digitada.
  const digitadasDe = (nome: string) => {
    const p = parcelasDigitadas[nome];
    if (!p || (!p.p1.trim() && !p.p2.trim())) return null;
    return { parcela1: numeroDigitado(p.p1), parcela2: numeroDigitado(p.p2) };
  };

  // Dados exibidos pra uma linha: congelados se já fechou; com parcelas
  // digitadas, o digitado é o que se paga (bruto = 1ª + 2ª);
  // senão, o cálculo sugerido.
  const dadosExibidos = (l: Linha13) => {
    if (l.fechamento) return l.dados;
    const dig = digitadasDe(l.func.nome_completo);
    if (!dig) return l.dados;
    return { ...l.dados, valorBruto: dig.parcela1 + dig.parcela2, parcela1Valor: dig.parcela1, parcela2Valor: dig.parcela2, inssValor: 0, irrfValor: 0 };
  };

  // Pensão alimentícia descontada da parcela (o lote paga parcela − pensão).
  const pensaoDaParcela = (l: Linha13, d: Linha13['dados'], parcela: 1 | 2) => {
    if (l.fechamento) return Number((parcela === 1 ? l.pensaoParcela1 : l.pensaoParcela2) || 0);
    const valor = parcela === 1 ? d.parcela1Valor : d.parcela2Valor;
    return totalPensoes(pensoesSobrePagamento(l.pensoesPercentuais || [], `${ano}-${parcela === 1 ? '11' : '12'}`, valor, 'incide_13', '', chaveContabil13(ano, parcela)));
  };
  const SeloPensao = ({ l, d, parcela }: { l: Linha13; d: Linha13['dados']; parcela: 1 | 2 }) => {
    const v = pensaoDaParcela(l, d, parcela);
    if (!(v > 0)) return null;
    const valor = parcela === 1 ? d.parcela1Valor : d.parcela2Valor;
    return <span className="block text-[11px] font-bold text-purple-700 mt-1 whitespace-nowrap" title={`Pensão alimentícia: o lote paga ${BRL(valor - v)} e a OP do beneficiário ${BRL(v)}`}><Icone emoji="⚖️" /> − {BRL(v)} pensão</span>;
  };

  // Prévia do holerite das 2 parcelas, sem gravar nem enviar: aberto usa os
  // valores da tela (digitados ou sugeridos); fechado, os congelados.
  const previaHolerite = async (l: Linha13) => {
    const nome = l.func.nome_completo;
    setGerandoPrevia(nome);
    try {
      const res = await previaHolerite13Action({
        ano, funcionarioNome: nome,
        parcelasDigitadas: l.fechamento ? null : digitadasDe(nome)
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const bin = atob(res.info.pdfBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) {
      toast('Erro ao gerar a prévia: ' + e.message, 'error');
    } finally {
      setGerandoPrevia(null);
    }
  };

  // Não entram no fechamento (o servidor também barra): parcela zerada e
  // ficha sem data de admissão.
  const temValor = (l: Linha13) => { const d = dadosExibidos(l); return d.parcela1Valor > 0 && d.parcela2Valor > 0; };
  const temAdmissao = (l: Linha13) => !!l.func.data_admissao;
  const fechaveis = abertos.filter(l => temValor(l) && temAdmissao(l));
  const semAdmissaoAbertos = abertos.filter(l => !temAdmissao(l)).length;
  const zeradosAbertos = abertos.filter(l => temAdmissao(l) && !temValor(l)).length;

  const fecharTodos = async () => {
    if (abertos.length === 0) { toast('Todos já estão fechados para este ano.', 'info'); return; }
    if (fechaveis.length === 0) { toast('Nenhum 13º em aberto pode ser fechado: confira a data de admissão na ficha e digite a 1ª e a 2ª parcela.', 'error'); return; }
    const totalBruto = fechaveis.reduce((s, l) => s + dadosExibidos(l).valorBruto, 0);
    const valoresParcelasDigitadas: Record<string, { parcela1: number; parcela2: number }> = {};
    fechaveis.forEach(l => {
      const dig = digitadasDe(l.func.nome_completo);
      if (dig) valoresParcelasDigitadas[l.func.nome_completo] = dig;
    });
    if (!(await confirmar(
      `Fechar o 13º Salário (Via Empresa) de ${ano} para ${fechaveis.length} funcionário(s)?\n\n` +
      `Total bruto: ${BRL(totalBruto)}\n\n` +
      (zeradosAbertos > 0 ? `${zeradosAbertos} funcionário(s) com parcela zerada ficam de fora.\n\n` : '') +
      (semAdmissaoAbertos > 0 ? `${semAdmissaoAbertos} funcionário(s) sem data de admissão na ficha ficam de fora.\n\n` : '') +
      `Depois de fechado, os valores ficam congelados (não acompanham mudança de salário) até reabrir.`
    ))) return;
    setProcessando('LOTE::fechar');
    try {
      const res = await fecharDecimoTerceiroLoteAction({ ano, nomes: fechaveis.map(l => l.func.nome_completo), usuarioNome: usuarioAtual, valoresParcelasDigitadas }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const ignoradosMsg = res.info?.ignorados?.length ? `\n\nIgnorados (já têm parcela paga): ${res.info.ignorados.join(', ')}` : '';
      const zeradosMsg = res.info?.zerados?.length ? `\n\nNão fechados (parcela zerada): ${res.info.zerados.join(', ')}` : '';
      const semAdmissaoMsg = res.info?.semAdmissao?.length ? `\n\nNão fechados (sem data de admissão): ${res.info.semAdmissao.join(', ')}` : '';
      const ops = res.info?.opsPensao;
      const opsMsg = ops && (ops.criadas.length || ops.atualizadas.length)
        ? `\n\nPensão alimentícia: ${[...ops.criadas, ...ops.atualizadas].map((n: number) => 'OP #' + n).join(', ')} (vencimento no prazo de cada parcela).` : '';
      toast(`${res.info?.fechados || 0} fechado(s).${ignoradosMsg}${zeradosMsg}${semAdmissaoMsg}${opsMsg}`, 'success');
      if (ops?.avisos?.length) toast(ops.avisos.join('\n'), 'error');
      setParcelasDigitadas({});
      carregar(ano, empresaSelecionada!);
    } catch (e: any) {
      toast('Erro ao fechar: ' + e.message, 'error');
    } finally {
      setProcessando(null);
    }
  };

  const reabrir = async (l: Linha13) => {
    if (!l.fechamento) return;
    const descricao = await perguntar({ message: `Motivo para reabrir o 13º de ${l.func.nome_completo} (${ano})?` });
    if (descricao === null || !descricao.trim()) return;
    setProcessando(`${l.func.nome_completo}::reabrir`);
    try {
      const res = await reabrirDecimoTerceiroAction({ id: l.fechamento.id, usuarioNome: usuarioAtual, descricao: descricao.trim() }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast('Reaberto — os valores voltam a ser calculados ao vivo.', 'success');
      carregar(ano, empresaSelecionada!);
    } catch (e: any) {
      toast('Erro ao reabrir: ' + e.message, 'error');
    } finally {
      setProcessando(null);
    }
  };

  const marcarPaga = async (l: Linha13, parcela: 1 | 2, pago: boolean) => {
    if (!l.fechamento) return;
    if (pago && !(await confirmar(`Marcar a ${parcela}ª parcela de ${l.func.nome_completo} como PAGA manualmente?`))) return;
    setProcessando(`${l.func.nome_completo}::pagar${parcela}`);
    try {
      const res = await marcarParcela13PagaAction({ id: l.fechamento.id, parcela, pago, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregar(ano, empresaSelecionada!);
    } catch (e: any) {
      toast('Erro: ' + e.message, 'error');
    } finally {
      setProcessando(null);
    }
  };

  const enviarAssinatura = async (l: Linha13, parcela: 1 | 2) => {
    if (!l.fechamento) return;
    const valor = parcela === 1 ? l.dados.parcela1Valor : l.dados.parcela2Valor;
    if (!(await confirmar(
      `Enviar a ${parcela}ª parcela do 13º de ${l.func.nome_completo} (${ano}) para assinatura?\n\n` +
      `Valor: ${BRL(valor)}\n\n` +
      (sandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : '⚠ MODO REAL: consome um documento do plano Autentique.')
    ))) return;
    setProcessando(`${l.func.nome_completo}::assinar${parcela}`);
    try {
      const res = await enviarDecimoTerceiroAssinaturaAction({ id: l.fechamento.id, parcela, usuarioNome: usuarioAtual, sandbox }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast(`Enviado para assinatura!${res.info?.link ? `\n\nLink: ${res.info.link}` : ''}`, 'success');
      carregar(ano, empresaSelecionada!);
    } catch (e: any) {
      toast('Erro ao enviar para assinatura: ' + e.message, 'error');
    } finally {
      setProcessando(null);
    }
  };

  // Via Contabilidade: envia o holerite importado da parcela.
  const enviarAssinaturaContab = async (l: LinhaContabilidade13, parcela: 1 | 2) => {
    const nome = l.func.nome_completo;
    if (!(await confirmar(
      `Enviar o holerite da contabilidade da ${parcela}ª parcela do 13º de ${nome} (${ano}) para assinatura?\n\n` +
      (sandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : '⚠ MODO REAL: consome um documento do plano Autentique.')
    ))) return;
    setProcessando(`${nome}::assinarContab${parcela}`);
    try {
      const res = await enviarDecimoTerceiroContabAssinaturaAction({ funcionarioNome: nome, ano, parcela, usuarioNome: usuarioAtual, sandbox }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast(`Enviado para assinatura!${res.info?.link ? `\n\nLink: ${res.info.link}` : ''}`, 'success');
      carregar(ano, empresaSelecionada!);
    } catch (e: any) {
      toast('Erro ao enviar para assinatura: ' + e.message, 'error');
    } finally {
      setProcessando(null);
    }
  };

  // Envio em massa da parcela escolhida (um por vez, pra não estourar a Autentique).
  const enviarAssinaturasLote = async () => {
    if (totalLoteAssinatura === 0) {
      toast(`Ninguém pendente de envio da ${parcelaLote}ª parcela: quem está fechado já foi enviado, assinado ou pago.`, 'info');
      return;
    }
    if (!(await confirmar(
      `Enviar a ${parcelaLote}ª parcela do 13º (${ano}) para assinatura de ${totalLoteAssinatura} colaborador(es)?\n\n` +
      `Via Empresa (nosso holerite): ${loteEmpresa.length}\n` +
      `Via Contabilidade (holerite importado): ${loteContab.length}\n\n` +
      `Quem já está Enviado, Visualizado, Assinado ou com a parcela paga fica de fora.\n\n` +
      (sandbox ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : `⚠ MODO REAL: consome ${totalLoteAssinatura} documento(s) do plano Autentique.`)
    ))) return;

    setProcessando('LOTE::assinar');
    const enviados: string[] = [];
    const falhas: string[] = [];
    const fila = [
      ...loteEmpresa.map(l => ({ nome: l.func.nome_completo, enviar: () => enviarDecimoTerceiroAssinaturaAction({ id: l.fechamento!.id, parcela: parcelaLote, usuarioNome: usuarioAtual, sandbox }, accessToken) })),
      ...loteContab.map(l => ({ nome: l.func.nome_completo, enviar: () => enviarDecimoTerceiroContabAssinaturaAction({ funcionarioNome: l.func.nome_completo, ano, parcela: parcelaLote, usuarioNome: usuarioAtual, sandbox }, accessToken) })),
    ];
    try {
      for (let i = 0; i < fila.length; i++) {
        setProgressoLote(`${i + 1}/${fila.length}`);
        try {
          const res = await fila[i].enviar();
          if (res.ok) enviados.push(fila[i].nome);
          else falhas.push(`${fila[i].nome}: ${res.erro}`);
        } catch (e: any) {
          falhas.push(`${fila[i].nome}: ${e.message}`);
        }
      }
      toast(
        `${enviados.length} enviado(s) para assinatura (${parcelaLote}ª parcela).` +
        (falhas.length ? `\n\nNão enviados (${falhas.length}):\n${falhas.join('\n')}` : ''),
        falhas.length ? (enviados.length ? 'info' : 'error') : 'success'
      );
      carregar(ano, empresaSelecionada!);
    } finally {
      setProcessando(null);
      setProgressoLote(null);
    }
  };

  // Parcelas no banco (lote PIX aceito pela API, sem o "Efetuado" do Itaú):
  // Via Empresa + Via Contabilidade.
  const noBancoEmpresa = fechados.reduce((s, l) =>
    s + (l.fechamento!.parcela1EnviadoLoteId && !l.fechamento!.parcela1PagoEm ? 1 : 0) + (l.fechamento!.parcela2EnviadoLoteId && !l.fechamento!.parcela2PagoEm ? 1 : 0), 0);
  const noBancoContab = linhasContabilidade.reduce((s, l) => s + l.documentos.filter(d => d.enviadoLoteId && !d.pagoEm).length, 0);
  const totalNoBanco = noBancoEmpresa + noBancoContab;

  const conferirNoBanco = async () => {
    setProcessando('LOTE::conferir');
    try {
      const res = await conferirPagamentos13NoBancoAction({ ano, empresaId: empresaSelecionada! }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const { pagos, aguardando, falhas, restantes } = res.info;
      toast(
        `${pagos} parcela(s) confirmada(s) pelo Itaú e baixada(s).` +
        (aguardando.length ? `\n\nAinda não efetuado (${aguardando.length}) — autorize no Itaú Empresas:\n${aguardando.join('\n')}` : '') +
        (falhas.length ? `\n\nNão consultado (${falhas.length}):\n${falhas.join('\n')}` : '') +
        (restantes ? `\n\nFaltam ${restantes}: clique de novo.` : ''),
        falhas.length ? 'error' : aguardando.length ? 'info' : 'success'
      );
      carregar(ano, empresaSelecionada!);
    } catch (e: any) {
      toast('Erro ao conferir no banco: ' + e.message, 'error');
    } finally {
      setProcessando(null);
    }
  };

  // Situação de pagamento de uma parcela, para os selos.
  const seloPagamento = (pagoEm: string | null, pagoLoteId: number | null, enviadoLoteId: number | null) =>
    pagoEm ? (pagoLoteId ? `✅ Paga (lote #${pagoLoteId})` : '✅ Paga')
      : enviadoLoteId ? `🏦 No banco (lote #${enviadoLoteId}) — aguardando o Itaú` : null;

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar esta página." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8 print:hidden">
        <div className="mx-auto max-w-[1500px]"><CabecalhoPagina titulo="13º Salário" descricao="Via Empresa (parcelas, assinatura e lote PIX), Via Contabilidade (valor dos holerites) e quem fica sem 13º." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1500px] mx-auto w-full space-y-6">
        <div className="bg-surface p-6 rounded-xl shadow-sm border border-line flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <h1 className="text-xl font-semibold text-title">13º Salário — {ano}</h1>
            <p className="text-sm text-muted font-medium mt-1">
              Direto: {linhas.length} elegível(is) • {fechados.length} fechado(s) • {abertos.length} em aberto
              {linhasContabilidade.length > 0 && <> · Contabilidade: {linhasContabilidade.length} funcionário(s)</>}
              {linhasSem13.length > 0 && <> · Sem 13º: {linhasSem13.length}</>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
            <select
              value={empresaSelecionada ?? ''}
              onChange={e => setEmpresaSelecionada(e.target.value ? Number(e.target.value) : null)}
              disabled={empresasCatalogoVisivel.length <= 1}
              className="p-2.5 border border-line-strong rounded-lg text-sm font-semibold bg-surface-alt outline-none focus:border-accent disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
            <input type="number" value={ano} onChange={e => setAno(Number(e.target.value) || ano)} className="w-24 p-2.5 border border-line-strong rounded-lg text-sm font-semibold bg-surface-alt outline-none focus:border-accent" />
            {temAssinaturaDisponivel && (
              <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer bg-surface-alt px-3 h-[42px] rounded-lg border border-line select-none">
                <input type="checkbox" checked={sandbox} onChange={e => setSandbox(e.target.checked)} className="accent-amber-600" />
                <span className={sandbox ? 'text-amber-600' : 'text-red-600'}>{sandbox ? <><Icone emoji="🧪" /> Teste</> : <><Icone emoji="⚠" /> Real</>}</span>
              </label>
            )}
            {temAssinaturaDisponivel && (
              <div className="flex items-stretch rounded-lg overflow-hidden border border-indigo-300 shadow-sm">
                <select
                  value={parcelaLote}
                  onChange={e => setParcelaLote(Number(e.target.value) as 1 | 2)}
                  disabled={processando !== null}
                  title="Parcela a enviar para todos"
                  className="px-2 text-xs font-bold bg-indigo-50 text-indigo-700 outline-none border-r border-indigo-300 disabled:opacity-60"
                >
                  <option value={1}>1ª parcela</option>
                  <option value={2}>2ª parcela</option>
                </select>
                <button
                  onClick={enviarAssinaturasLote}
                  disabled={processando !== null || totalLoteAssinatura === 0}
                  title="Envia para todos os fechados (Via Empresa) e todos com o holerite da parcela importado (Via Contabilidade)"
                  className={botaoCls('primario', 'sm')}
                >
                  {processando === 'LOTE::assinar' ? <><Icone emoji="⏳" />{` Enviando ${progressoLote || ''}`}</> : <><Icone emoji="📤" />{` Enviar assinaturas (${totalLoteAssinatura})`}</>}
                </button>
              </div>
            )}
            {totalNoBanco > 0 && (
              <button
                onClick={conferirNoBanco}
                disabled={processando !== null}
                title="Consulta no Itaú as parcelas enviadas pelo lote PIX; as que estiverem Efetuadas ficam pagas"
                className="bg-[#ec7000] text-white font-bold text-xs px-4 py-3.5 rounded-lg shadow-sm hover:bg-[#c95f00] transition-all disabled:opacity-50 text-center"
              >
                {processando === 'LOTE::conferir' ? <><Icone emoji="⏳" /> Conferindo...</> : <><Icone emoji="🏦" />{` Conferir pagamentos no banco (${totalNoBanco})`}</>}
              </button>
            )}
            <button onClick={fecharTodos} disabled={processando !== null || fechaveis.length === 0} className={botaoCls('sucesso', 'sm')}>
              {processando === 'LOTE::fechar' ? <><Icone emoji="⏳" /> Fechando...</> : <><Icone emoji="🔒" />{` Fechar Todos (${fechaveis.length})`}</>}
            </button>
            <button onClick={() => router.push('/admin/financeiro/rh')} className={botaoCls('primario', 'sm')}>
              Ir para Financeiro RH
            </button>
          </div>
        </div>

        {semRegraConfigurada && (
          <div className="bg-amber-50 border-2 border-amber-200 rounded-xl p-5 text-sm text-amber-800 font-medium">
            <Icone emoji="⚠" /> Nenhum Modelo de Contrato está marcado com "Recebe 13º Salário pela empresa?" ainda. Configure em{' '}
            <button onClick={() => router.push('/admin/rh/parametros')} className="underline font-semibold">/admin/rh/parametros</button>.
          </div>
        )}

        <h2 className="text-xs font-bold text-muted pl-1"><Icone emoji="💰" /> Via Empresa</h2>

        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
              Calculando...
            </div>
          ) : linhas.length === 0 ? (
            <div className="p-16 text-center text-subtle font-semibold">
              Nenhum funcionário elegível ao 13º Via Empresa.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Colaborador</th>
                    <th className={`${tab.th} text-right`}>Avos</th>
                    <th className={`${tab.th} text-right`}>Bruto</th>
                    <th className={`${tab.th} text-right`}>1ª Parcela</th>
                    <th className={`${tab.th} text-right`}>2ª Parcela</th>
                    <th className={`${tab.th} text-center`}>Status</th>
                    <th className={`${tab.th} text-center w-64`}>Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-medium">
                  {linhas.map(l => {
                    const key = l.func.nome_completo;
                    const d = dadosExibidos(l);
                    return (
                      <tr key={key} className="hover:bg-surface-alt transition-colors align-top">
                        <td className="p-4">
                          <span className="font-bold text-title text-sm block">{l.func.nome_completo}</span>
                          <span className="text-[12px] text-subtle font-medium block mt-0.5">{l.func.cargo || '—'}</span>
                          <span className="text-[11px] text-title font-semibold block mt-1"><Icone emoji="📄" /> Salário folha: <span className="tabular-nums">{l.func.salario_folha ? BRL(Number(l.func.salario_folha)) : '—'}</span></span>
                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded inline-block mt-1 ${corSeloEmpresa(l.func.empresa_id)}`}><Icone emoji="🏭" /> Empresa {l.func.empresa_id ?? '—'}</span>
                        </td>
                        <td className="p-4 text-right tabular-nums">{d.mesesAvos}/12</td>
                        <td className="p-4 text-right tabular-nums font-semibold">{BRL(d.valorBruto)}</td>
                        <td className="p-4 text-right tabular-nums">
                          {!l.fechamento ? (
                            <input
                              type="text"
                              inputMode="numeric" value={parcelasDigitadas[key]?.p1 ?? ''}
                              onChange={e => setParcelasDigitadas(prev => ({ ...prev, [key]: { p1: mascaraMoedaBR(e.target.value), p2: prev[key]?.p2 ?? '' } }))}
                              placeholder={BRL(l.dados.parcela1Valor)}
                              title="Digite o valor a pagar na 1ª parcela. Vazio = cálculo sugerido."
                              className="w-28 p-1.5 border border-line-strong rounded-lg text-right text-sm font-semibold bg-surface-alt outline-none focus:border-accent"
                            />
                          ) : BRL(d.parcela1Valor)}
                          <SeloPensao l={l} d={d} parcela={1} />
                        </td>
                        <td className="p-4 text-right tabular-nums font-semibold">
                          {!l.fechamento ? (
                            <input
                              type="text"
                              inputMode="numeric" value={parcelasDigitadas[key]?.p2 ?? ''}
                              onChange={e => setParcelasDigitadas(prev => ({ ...prev, [key]: { p1: prev[key]?.p1 ?? '', p2: mascaraMoedaBR(e.target.value) } }))}
                              placeholder={BRL(l.dados.parcela2Valor)}
                              title="Digite o valor a pagar na 2ª parcela. Vazio = cálculo sugerido."
                              className="w-28 p-1.5 border border-line-strong rounded-lg text-right text-sm font-semibold bg-surface-alt outline-none focus:border-accent"
                            />
                          ) : BRL(d.parcela2Valor)}
                          <SeloPensao l={l} d={d} parcela={2} />
                        </td>
                        <td className="p-4 text-center">
                          {!l.fechamento ? (
                            !temAdmissao(l)
                              ? <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-50 text-red-700 ring-red-200" title="Preencha a data de admissão na ficha do funcionário para poder fechar"><Icone emoji="⛔" /> Sem data de admissão</span>
                              : temValor(l)
                                ? <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-amber-50 text-amber-700 ring-amber-200"><Icone emoji="⚠" /> Em aberto</span>
                                : <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-50 text-red-700 ring-red-200" title="Não entra no fechamento enquanto a 1ª ou a 2ª parcela estiver zerada"><Icone emoji="⛔" /> Valor zerado</span>
                          ) : (
                            <div className="flex flex-col gap-1 items-center">
                              <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200"><Icone emoji="🔒" /> Fechado</span>
                              <span className="text-[11px] font-semibold text-muted">1ª: {[seloPagamento(l.fechamento.parcela1PagoEm, l.fechamento.parcela1PagoLoteId, l.fechamento.parcela1EnviadoLoteId), SELO_ASSINATURA[l.statusAssinaturaP1 || '']?.label].filter(Boolean).join(' · ') || '— Pendente'}</span>
                              <span className="text-[11px] font-semibold text-muted">2ª: {[seloPagamento(l.fechamento.parcela2PagoEm, l.fechamento.parcela2PagoLoteId, l.fechamento.parcela2EnviadoLoteId), SELO_ASSINATURA[l.statusAssinaturaP2 || '']?.label].filter(Boolean).join(' · ') || '— Pendente'}</span>
                            </div>
                          )}
                        </td>
                        <td className="p-4">
                          <button onClick={() => previaHolerite(l)} disabled={gerandoPrevia !== null} className={`${botaoCls('secundario', 'sm')} mb-1.5`}>
                            {gerandoPrevia === key ? <><Icone emoji="⏳" /></> : <><Icone emoji="👁" /> Prévia</>}
                          </button>
                          {!l.fechamento ? (
                            <span className="text-[12px] text-subtle font-medium block">Feche para liberar as ações</span>
                          ) : (
                            <div className="flex flex-col gap-1.5">
                              <div className="flex gap-1.5 items-center">
                                <span className="text-[12px] font-medium text-subtle w-6">1ª</span>
                                {!l.fechamento.parcela1PagoEm && (
                                  <button onClick={() => enviarAssinatura(l, 1)} disabled={processando !== null} className={botaoCls('secundario', 'sm')}>
                                    {processando === `${key}::assinar1` ? '...' : <><Icone emoji="📤" /> Assinatura</>}
                                  </button>
                                )}
                                {!l.fechamento.parcela1PagoEm && l.fechamento.parcela1EnviadoLoteId ? (
                                  <span className="text-[11px] font-semibold text-[#c95f00] px-2 py-1 rounded border border-orange-200 bg-orange-50" title="Enviada pelo lote PIX — a baixa vem quando o Itaú confirmar o pagamento"><Icone emoji="🏦" /> No banco #{l.fechamento.parcela1EnviadoLoteId}</span>
                                ) : !l.fechamento.parcela1PagoEm ? (
                                  <button onClick={() => marcarPaga(l, 1, true)} disabled={processando !== null} className={botaoCls('secundario', 'sm')}>
                                    {processando === `${key}::pagar1` ? '...' : '✓ Marcar paga'}
                                  </button>
                                ) : (
                                  <button onClick={() => marcarPaga(l, 1, false)} disabled={processando !== null || !!l.fechamento.parcela1PagoLoteId} title={l.fechamento.parcela1PagoLoteId ? 'Paga via lote bancário — não é possível desmarcar por aqui' : ''} className={botaoCls('secundario', 'sm')}>
                                    ✓ Paga — desfazer
                                  </button>
                                )}
                              </div>
                              <div className="flex gap-1.5 items-center">
                                <span className="text-[12px] font-medium text-subtle w-6">2ª</span>
                                {!l.fechamento.parcela2PagoEm && (
                                  <button onClick={() => enviarAssinatura(l, 2)} disabled={processando !== null} className={botaoCls('secundario', 'sm')}>
                                    {processando === `${key}::assinar2` ? '...' : <><Icone emoji="📤" /> Assinatura</>}
                                  </button>
                                )}
                                {!l.fechamento.parcela2PagoEm && l.fechamento.parcela2EnviadoLoteId ? (
                                  <span className="text-[11px] font-semibold text-[#c95f00] px-2 py-1 rounded border border-orange-200 bg-orange-50" title="Enviada pelo lote PIX — a baixa vem quando o Itaú confirmar o pagamento"><Icone emoji="🏦" /> No banco #{l.fechamento.parcela2EnviadoLoteId}</span>
                                ) : !l.fechamento.parcela2PagoEm ? (
                                  <button onClick={() => marcarPaga(l, 2, true)} disabled={processando !== null} className={botaoCls('secundario', 'sm')}>
                                    {processando === `${key}::pagar2` ? '...' : '✓ Marcar paga'}
                                  </button>
                                ) : (
                                  <button onClick={() => marcarPaga(l, 2, false)} disabled={processando !== null || !!l.fechamento.parcela2PagoLoteId} title={l.fechamento.parcela2PagoLoteId ? 'Paga via lote bancário — não é possível desmarcar por aqui' : ''} className={botaoCls('secundario', 'sm')}>
                                    ✓ Paga — desfazer
                                  </button>
                                )}
                              </div>
                              {!l.fechamento.parcela1PagoEm && !l.fechamento.parcela2PagoEm && !l.fechamento.parcela1EnviadoLoteId && !l.fechamento.parcela2EnviadoLoteId && (
                                <button onClick={() => reabrir(l)} disabled={processando !== null} className={`${botaoCls('secundario', 'sm')} self-start`}>
                                  {processando === `${key}::reabrir` ? '...' : '↺ Reabrir'}
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-[12px] text-subtle font-medium mt-2 text-center">
          Sem descontos: o valor da parcela é o que se paga. Parcelas digitadas: bruto = 1ª + 2ª. Campo vazio = cálculo sugerido: bruto = salário ÷ 12 × avos · 1ª parcela = 50% do bruto (prazo legal até 30/11) · 2ª parcela = bruto − 1ª (prazo legal até 20/12). Sem data de admissão na ficha, não fecha.
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-4">
          <h2 className="text-xs font-bold text-muted pl-1"><Icone emoji="🏢" /> Via Contabilidade</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={abrirSepararHolerites} className={`text-[11px] font-bold px-4 py-2 rounded-lg border-2 ${elegiveisSeparar ? 'bg-navy border-navy text-white' : 'bg-surface border-navy text-title hover:bg-surface-alt'}`}>
              <Icone emoji="📄" /> Separar Holerites do 13º
            </button>
            <button onClick={() => lerValoresContabilidade(false)} disabled={lendoOcr || linhasContabilidade.length === 0} className={botaoCls('alerta', 'sm')}>
              {lendoOcr ? <><Icone emoji="⏳" /> Lendo...</> : <><Icone emoji="🔍" /> Ler valores (OCR)</>}
            </button>
            <button onClick={() => lerValoresContabilidade(true)} disabled={lendoOcr || linhasContabilidade.length === 0} title="Ignora o valor já salvo e lê os comprovantes de novo" className={botaoCls('secundario', 'sm')}>
              <Icone emoji="🔄" /> Reler tudo
            </button>
          </div>
        </div>

        {elegiveisSeparar && (
          <SepararHolerites
            key={`${ano}-${empresaSelecionada}`}
            mesReferencia={String(ano)}
            usuarioAtual={usuarioAtual}
            accessToken={accessToken}
            elegiveis={elegiveisSeparar}
            tipos={['DECIMO_TERCEIRO']}
            onFechar={() => setElegiveisSeparar(null)}
            onSalvo={() => { if (empresaSelecionada) carregar(ano, empresaSelecionada); }}
          />
        )}

        {ocrFalhas.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-xs text-red-700 font-medium space-y-1">
            <strong className="block text-[11px] font-semibold mb-1"><Icone emoji="⚠" /> Falhas na leitura — confira manualmente ou digite o valor no documento:</strong>
            {ocrFalhas.map((f, i) => <div key={i}>{f}</div>)}
          </div>
        )}

        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
              Carregando...
            </div>
          ) : linhasContabilidade.length === 0 ? (
            <div className="p-16 text-center text-subtle font-semibold">
              Nenhum funcionário com 13º pela contabilidade neste ano.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Colaborador</th>
                    <th className={tab.th}>1ª Parcela</th>
                    <th className={tab.th}>2ª Parcela</th>
                    <th className={`${tab.th} text-right`}>Total (valor do holerite)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-medium">
                  {linhasContabilidade.map(l => {
                    const key = l.func.nome_completo;
                    return (
                      <tr key={key} className="hover:bg-surface-alt transition-colors align-top">
                        <td className="p-4">
                          <span className="font-bold text-title text-sm block">{l.func.nome_completo}</span>
                          <span className="text-[12px] text-subtle font-medium block mt-0.5">{l.func.cargo || '—'}</span>
                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded inline-block mt-1 ${corSeloEmpresa(l.func.empresa_id)}`}><Icone emoji="🏭" /> Empresa {l.func.empresa_id ?? '—'}</span>
                        </td>
                        {([1, 2] as const).map(parcela => {
                          const ref = `${ano}-P${parcela}`;
                          const doc = l.documentos.find(x => x.mesReferencia === ref);
                          return (
                            <td key={parcela} className="p-4">
                              {!doc ? (
                                <span className="text-[11px] font-semibold text-amber-600 "><Icone emoji="⚠" /> Não importado</span>
                              ) : (
                                <div className="flex items-center gap-2">
                                  {doc.valorOcr != null ? (
                                    <span className="text-xs font-semibold text-title tabular-nums">{BRL(doc.valorOcr)}</span>
                                  ) : (
                                    <span className="text-[11px] font-semibold text-amber-600 "><Icone emoji="⏳" /> aguardando leitura</span>
                                  )}
                                  <button onClick={() => verDocumento(key, ref)} disabled={abrindoDoc !== null} className={botaoCls('secundario', 'sm')}>
                                    {abrindoDoc === `${key}::${ref}` ? '...' : <><Icone emoji="👁" /> Ver</>}
                                  </button>
                                  {statusParcela(l, parcela) !== 'ASSINADO' && (
                                    <button onClick={() => enviarAssinaturaContab(l, parcela)} disabled={processando !== null} className={botaoCls('secundario', 'sm')}>
                                      {processando === `${key}::assinarContab${parcela}` ? '...' : <><Icone emoji="📤" /> Assinatura</>}
                                    </button>
                                  )}
                                </div>
                              )}
                              {doc && (
                                <span className="text-[11px] font-semibold text-muted block mt-1">
                                  {comIcones(SELO_ASSINATURA[statusParcela(l, parcela)]?.label || '— Assinatura pendente')}
                                </span>
                              )}
                              {doc && seloPagamento(doc.pagoEm, doc.pagoLoteId, doc.enviadoLoteId) && (
                                <span className={`text-[11px] font-bold block mt-0.5 ${doc.pagoEm ? 'text-green-700' : 'text-[#c95f00]'}`}>
                                  {seloPagamento(doc.pagoEm, doc.pagoLoteId, doc.enviadoLoteId)}
                                </span>
                              )}
                            </td>
                          );
                        })}
                        <td className="p-4 text-right tabular-nums font-semibold">{BRL(l.totalValor)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-[12px] text-subtle font-medium mt-2 text-center">
          Via Contabilidade: valor igual ao do holerite importado em <Icone emoji="📄" /> Separar Holerites do 13º (escolhendo a 1ª ou a 2ª parcela). Sem cálculo nosso; o pagamento roda pela fonte "13º Salário (contabilidade)" do lote de /admin/financeiro/rh, escolhendo a parcela.
        </p>

        <h2 className="text-xs font-bold text-muted pl-1 pt-4"><Icone emoji="🚫" /> Sem 13º Salário</h2>

        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 border-4 border-navy border-t-transparent rounded-full animate-spin"></div>
              Carregando...
            </div>
          ) : linhasSem13.length === 0 ? (
            <div className="p-10 text-center text-emerald-600 font-semibold text-sm">
              ✓ Todos os colaboradores ativos desta empresa estão em Via Empresa ou Via Contabilidade.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={tab.th}>Colaborador</th>
                    <th className={tab.th}>Modelo de Contrato</th>
                    <th className={tab.th}>Por que não recebe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-medium">
                  {linhasSem13.map(l => (
                    <tr key={l.func.nome_completo} className="hover:bg-surface-alt transition-colors align-top">
                      <td className="p-4">
                        <span className="font-bold text-title text-sm block">{l.func.nome_completo}</span>
                        <span className="text-[12px] text-subtle font-medium block mt-0.5">{l.func.cargo || '—'}</span>
                      </td>
                      <td className="p-4 text-xs font-semibold text-title ">{l.func.tipo_contrato || '—'}</td>
                      <td className="p-4 text-xs text-muted">{l.motivo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-[12px] text-subtle font-medium mt-2 text-center">
          Sem 13º: colaboradores ativos da empresa que não caem em nenhuma das listas acima. Se alguém aqui deveria receber, ajuste o Modelo de Contrato em{' '}
          <button onClick={() => router.push('/admin/rh/parametros')} className="underline">/admin/rh/parametros</button> ou na ficha do funcionário.
        </p>
      </div>
    </div>
  );
}
