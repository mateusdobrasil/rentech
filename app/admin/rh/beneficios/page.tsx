"use client";

import { Fragment, useState, useEffect, useMemo } from 'react';
import { Analytics } from "@vercel/analytics/next";
import {
  listarCatalogosBeneficioAction, criarTipoBeneficioAction, criarMeioBeneficioAction,
  salvarBeneficioAction, alternarBeneficioAction, historicoBeneficioAction, painelBeneficiosAction,
  gridBeneficiosAction, gerarBeneficioAction, listarPedidosFlashAction, confirmarPagamentoFlashAction, cancelarPedidoFlashAction
} from '../actions/actions-beneficios';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import BeneficiosPorMes from './BeneficiosPorMes';
import Recessos from './Recessos';
import { formatarMoeda, lerMoedaBR, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { listarConvencoesAction } from '../actions/actions-convencao';
import { convencaoNaData, avisoVrAbaixoDoMinimo, type ConvencaoColetiva } from '../../../lib/convencaoColetiva';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

const BRL = formatarMoeda;

interface LinhaFunc {
  nome: string; cargo: string; contrato: string; empresaId?: number | null;
  beneficiosFixos: { id: number; tipoId: number; meioId: number; tipo: string; meio: string; valor: number; modalidade: string; qtdDias: number | null; observacao: string | null; removidoEm?: string | null }[];
  removidos: LinhaFunc['beneficiosFixos'];   // ativo=false — só aparecem com "Mostrar removidos"
  totalFixos: number;
  temVariavel: boolean;
  semNenhum: boolean;
}

export default function BeneficiosPage() {
  const [loading, setLoading] = useState(true);
  const [linhas, setLinhas] = useState<LinhaFunc[]>([]);
  const [tipos, setTipos] = useState<{ id: number; nome: string }[]>([]);
  const [meios, setMeios] = useState<{ id: number; nome: string }[]>([]);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'TODOS' | 'COM' | 'SEM'>('TODOS');
  const [filtroMeio, setFiltroMeio] = useState('TODOS');       // filtro da aba
  const [mostrarRemovidos, setMostrarRemovidos] = useState(false);

  // Modal de concessão/edição
  const [modalFunc, setModalFunc] = useState<string | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [formTipo, setFormTipo] = useState('');
  const [formMeio, setFormMeio] = useState('');
  const [formValor, setFormValor] = useState('');
  const [formModalidade, setFormModalidade] = useState<'VALOR_UNICO' | 'POR_DIARIA' | 'DIAS_FIXOS'>('VALOR_UNICO');
  const [formQtdDias, setFormQtdDias] = useState('');
  const [formObs, setFormObs] = useState('');
  const [salvando, setSalvando] = useState(false);
  // Convenção Coletiva vigente hoje: ⚠ quando o VR/VA por dia fica abaixo do mínimo.
  const [convencoes, setConvencoes] = useState<ConvencaoColetiva[]>([]);
  const convencaoAtual = convencaoNaData(convencoes, new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }));

  const { usuarioAtual, emailUsuario, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });

  // O painel já vem restrito à(s) empresa(s) do usuário (query filtrada no
  // servidor); este seletor é só a escolha ADICIONAL de qual empresa ver,
  // útil pro Administrador global, que enxerga as duas.
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  // Uma empresa por vez, nunca "todas" — Rentech como padrão (pedido do
  // usuário, 2026-11-29). Vale pra lista, Grid, Gerar Benefício e a aba por mês;
  // o servidor recebe e revalida a empresa.
  const [empresaSelecionada, setEmpresaSelecionada] = useState<number | null>(null);
  const [abaPrincipal, setAbaPrincipal] = useState<'CADASTRO' | 'MES' | 'RECESSOS'>('CADASTRO');

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(data || []);

      if (ehAdministradorGlobal(permissaoBruta)) { setEmpresasPermitidas(null); return; }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  useEffect(() => {
    if (empresaSelecionada !== null || empresasCatalogoVisivel.length === 0) return;
    const rentech = empresasCatalogoVisivel.find(e => e.nome.toUpperCase().includes('RENTECH'));
    setEmpresaSelecionada(rentech ? rentech.id : empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel, empresaSelecionada]);

  const nomeEmpresa = (id: number | null | undefined) =>
    id == null ? '—' : (empresasCatalogo.find(e => e.id === id)?.nome || 'Empresa removida');
  const toast = useToast();
  const confirmar = useConfirm();

  // Grid consolidado (mês)
  const [mostrarGrid, setMostrarGrid] = useState(false);
  const [gridMes, setGridMes] = useState(() => {
    const h = new Date(); const c = new Date(h.getFullYear(), h.getMonth() - 1, 1);
    return `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, '0')}`;
  });
  const [grid, setGrid] = useState<{
    diasUteis: number; colunas: string[]; funcionarios: any[]; totaisColuna: Record<string, number>; totalGeral: number;
    jaGerados: Record<string, { em: string; geracaoId: number; pagoEm: string | null }>;
  } | null>(null);
  const [carregandoGrid, setCarregandoGrid] = useState(false);
  const [gerandoBeneficio, setGerandoBeneficio] = useState(false);
  // Mês do Grid que está na tela — o "Gerar Benefício" usa este, não o seletor
  const [gridMesExibido, setGridMesExibido] = useState('');
  // Base dos valores: benefício é pago adiantado, então competência atual ou
  // passada usa o cadastro da virada do mês (o que mudou depois já é do mês
  // seguinte); competência futura usa o cadastro de hoje. O RH pode trocar.
  const baseSugerida = (mes: string): 'INICIO_MES' | 'ATUAL' => {
    const h = new Date();
    const mesAtual = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
    return mes <= mesAtual ? 'INICIO_MES' : 'ATUAL';
  };
  const [gridBase, setGridBase] = useState<'INICIO_MES' | 'ATUAL'>('ATUAL');
  const [gridBaseExibida, setGridBaseExibida] = useState<'INICIO_MES' | 'ATUAL'>('ATUAL');
  const [gridEmpresaExibida, setGridEmpresaExibida] = useState<number | null>(null);
  // ("Já foi pago — só registrar" saiu daqui em 2026-11-09: agora é
  // "Registrar mês pago por fora", na aba Benefícios por Mês.)
  useEffect(() => { setGridBase(baseSugerida(gridMes)); }, [gridMes]);
  // Trocar mês, base ou EMPRESA trava o Gerar Benefício até gerar o grid de novo.
  const gridDesatualizado = gridMes !== gridMesExibido || gridBase !== gridBaseExibida || empresaSelecionada !== gridEmpresaExibida;
  // Quem entra no "Gerar Benefício" (chave = funcionario_nome); nasce tudo
  // marcado a cada Grid, menos quem já teve benefício gerado no mês
  const [gridSelecionados, setGridSelecionados] = useState<Set<string>>(new Set());

  const alternarSelecaoGrid = (nome: string) => {
    setGridSelecionados(prev => {
      const novo = new Set(prev);
      if (novo.has(nome)) novo.delete(nome); else novo.add(nome);
      return novo;
    });
  };

  const alternarTodosGrid = (marcar: boolean) => {
    setGridSelecionados(marcar && grid ? new Set(grid.funcionarios.map((f: any) => f.funcionario_nome)) : new Set());
  };

  // Totais do rodapé recalculados só com os marcados
  const gridTotaisSelecionados = useMemo(() => {
    const totaisColuna: Record<string, number> = {};
    let totalGeral = 0;
    let totalFlash = 0, totalLote = 0;
    if (!grid) return { totaisColuna, totalGeral, totalFlash, totalLote };
    grid.funcionarios.filter((f: any) => gridSelecionados.has(f.funcionario_nome)).forEach((f: any) => {
      grid.colunas.forEach(c => { totaisColuna[c] = (totaisColuna[c] || 0) + (f.valores[c] || 0); });
      totalGeral += f.total;
      totalFlash += f.totalFlash || 0;
      totalLote += f.totalLote || 0;
    });
    return { totaisColuna, totalGeral, totalFlash, totalLote };
  }, [grid, gridSelecionados]);

  // Pedidos Flash do mês — rastreio interno: o "Gerar Benefício" grava o pedido e,
  // depois de pago na plataforma da Flash, o RH confirma aqui. É o que o
  // Resumo de Recebimentos do holerite usa pra dizer se o benefício foi pago.
  const [modalPedidosAberto, setModalPedidosAberto] = useState(false);
  const [pedidosFlash, setPedidosFlash] = useState<any[]>([]);
  const [carregandoPedidos, setCarregandoPedidos] = useState(false);
  const [pedidoExpandido, setPedidoExpandido] = useState<number | null>(null);
  const [dataPagtoPedido, setDataPagtoPedido] = useState<Record<number, string>>({});
  const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  const carregarPedidosFlash = async () => {
    setCarregandoPedidos(true);
    try {
      const res = await listarPedidosFlashAction({ mesReferencia: gridMes }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setPedidosFlash(res.info.pedidos);
    } catch (e: any) {
      toast('Erro ao carregar pedidos Flash: ' + e.message, 'error');
    } finally {
      setCarregandoPedidos(false);
    }
  };

  const abrirPedidosFlash = () => { setModalPedidosAberto(true); setPedidoExpandido(null); carregarPedidosFlash(); };

  const confirmarPedidoFlash = async (pedido: any) => {
    const data = dataPagtoPedido[pedido.id] || hojeIso();
    if (!(await confirmar(`Confirmar que o pedido Flash #${pedido.id} (${pedido.qtd_funcionarios} funcionário(s), ${BRL(Number(pedido.valor_total))}) foi PAGO em ${data.split('-').reverse().join('/')}?`))) return;
    const res = await confirmarPagamentoFlashAction({ pedidoId: pedido.id, dataPagamento: data, usuarioNome: usuarioAtual }, accessToken);
    if (!res.ok) { toast(res.erro || 'Erro ao confirmar pagamento.', 'error'); return; }
    toast('Pagamento do pedido Flash confirmado.', 'success');
    carregarPedidosFlash();
  };

  const cancelarPedidoFlash = async (pedido: any) => {
    if (!(await confirmar({ message: `Cancelar o pedido Flash #${pedido.id}? Use quando o arquivo foi gerado mas NÃO vai ser pago.`, danger: true, confirmLabel: 'Cancelar', cancelLabel: 'Voltar' }))) return;
    const res = await cancelarPedidoFlashAction({ pedidoId: pedido.id, usuarioNome: usuarioAtual }, accessToken);
    if (!res.ok) { toast(res.erro || 'Erro ao cancelar pedido.', 'error'); return; }
    carregarPedidosFlash();
  };

  // Arquivo Flash (colunas idênticas à planilha modelo) com as linhas que o
  // servidor gravou no pedido — só é chamado depois do "Gerar Benefício" gravar.
  const baixarArquivoFlash = (selecionadas: any[], pedidoId: number, mes: string) => {
    const cab = ['CNPJ', 'NOME COMPLETO', 'CPF', 'MOBILIDADE (R$)', 'REFEICAO (R$)', 'ALIMENTACAO (R$)', 'PREMIACAO NO CARTAO (R$)', 'REFEICAO E ALIMENTACAO (R$)', 'PREMIACAO VIRTUAL (R$)'];
    const num = (v: number) => v.toFixed(2).replace('.', ',');
    const linhasCsv = selecionadas.map(l => [
      l.cnpj, l.nome, l.cpf,
      num(l.mobilidade), num(l.refeicao), num(l.alimentacao),
      num(l.premiacaoCartao), num(l.refeicaoEAlimentacao), num(l.premiacaoVirtual)
    ].join(';'));

    const csv = '﻿' + [cab.join(';'), ...linhasCsv].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `pedido-flash-${mes}-${pedidoId}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  // Gerar Benefício: grava no banco (pedido Flash + parte do lote) e só
  // depois baixa o arquivo Flash. A parte fora do Flash fica disponível em
  // Financeiro RH → fonte Benefícios, na mesma competência.
  const gerarBeneficio = async () => {
    if (!grid || !gridMesExibido) return;
    const mes = gridMesExibido;
    const nomes = grid.funcionarios.filter((f: any) => gridSelecionados.has(f.funcionario_nome)).map((f: any) => f.funcionario_nome);
    if (nomes.length === 0) { toast('Selecione ao menos um funcionário.', 'error'); return; }
    const repetidos = nomes.filter(n => grid.jaGerados?.[n]);
    const t = gridTotaisSelecionados;
    const mesBR = mes.split('-').reverse().join('/');
    const msg = `Gerar os benefícios de ${mesBR} para ${nomes.length} funcionário(s)?\n\n` +
      `⚡ Cartão Flash: ${BRL(t.totalFlash)} — o arquivo será baixado e o pedido registrado\n` +
      `🏦 Lote de pagamento: ${BRL(t.totalLote)} — fica disponível em Financeiro RH (fonte Benefícios)` +
      (repetidos.length ? `\n\n⚠ ${repetidos.length} já tiveram benefício gerado neste mês: ${repetidos.join(', ')}` : '');
    if (!(await confirmar(msg))) return;

    setGerandoBeneficio(true);
    try {
      const res = await gerarBeneficioAction({ mesReferencia: mes, nomes, base: gridBaseExibida, empresaId: gridEmpresaExibida, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const { pedidoId, linhasFlash, qtdFlash, valorFlash, qtdLote, valorLote } = res.info;
      if (pedidoId && linhasFlash?.length) baixarArquivoFlash(linhasFlash, pedidoId, mes);
      toast(
        [
          qtdFlash ? `Pedido Flash #${pedidoId}: ${qtdFlash} func., ${BRL(valorFlash)} (confirme o pagamento em "🧾 Pedidos Flash")` : null,
          qtdLote ? `Lote: ${qtdLote} func., ${BRL(valorLote)} disponível em Financeiro RH` : null,
        ].filter(Boolean).join(' · ') || 'Benefícios gerados.',
        'success'
      );
      gerarGrid(); // atualiza os "já gerado"
    } catch (e: any) {
      toast('Benefícios NÃO gerados: ' + e.message, 'error');
    } finally {
      setGerandoBeneficio(false);
    }
  };

  // Histórico
  const [histAberto, setHistAberto] = useState<number | null>(null);
  const [historico, setHistorico] = useState<any[]>([]);

  // Novos catálogos
  const [novoTipo, setNovoTipo] = useState('');
  const [novoMeio, setNovoMeio] = useState('');
  const [mostrarCatalogos, setMostrarCatalogos] = useState(false);

  useEffect(() => {
    if (accessToken) carregar();
    if (accessToken) listarConvencoesAction(accessToken).then(res => { if (res.ok) setConvencoes(res.info?.convencoes || []); });
  }, [accessToken]);

  const carregar = async () => {
    setLoading(true);
    try {
      const [painel, cats] = await Promise.all([painelBeneficiosAction(accessToken), listarCatalogosBeneficioAction(accessToken)]);
      if (painel.ok) setLinhas(painel.info.linhas);
      if (cats.ok) { setTipos(cats.info.tipos); setMeios(cats.info.meios); }
    } catch (e: any) {
      toast('Erro ao carregar: ' + e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  // linhas já vem restrita à(s) empresa(s) do usuário (query filtrada no
  // servidor); linhasEscopo aplica por cima a empresa ESCOLHIDA no filtro.
  const linhasEscopo = useMemo(() =>
    empresaSelecionada === null ? [] : linhas.filter(l => l.empresaId === empresaSelecionada),
    [linhas, empresaSelecionada]);

  const filtradas = useMemo(() => linhasEscopo
    .map(l => {
      // Quando um meio é selecionado, mostra só os benefícios daquele meio
      if (filtroMeio === 'TODOS') return l;
      const fixos = l.beneficiosFixos.filter(b => String(b.meioId) === filtroMeio);
      const removidos = (l.removidos || []).filter(b => String(b.meioId) === filtroMeio);
      return { ...l, beneficiosFixos: fixos, removidos, semNenhum: fixos.length === 0 };
    })
    .filter(l => l.nome.toLowerCase().includes(busca.toLowerCase()))
    .filter(l => {
      // Com filtro de meio ativo, esconde quem ficou sem benefício naquele meio
      if (filtroMeio !== 'TODOS') return l.beneficiosFixos.length > 0 || (mostrarRemovidos && l.removidos.length > 0);
      return filtro === 'TODOS' || (filtro === 'SEM' ? l.semNenhum : !l.semNenhum);
    }),
    [linhasEscopo, busca, filtro, filtroMeio, mostrarRemovidos]);

  const qtdRemovidos = useMemo(() => linhasEscopo.reduce((s, l) => s + (l.removidos?.length || 0), 0), [linhasEscopo]);

  const totais = useMemo(() => ({
    total: linhasEscopo.length,
    sem: linhasEscopo.filter(l => l.semNenhum).length,
    com: linhasEscopo.length - linhasEscopo.filter(l => l.semNenhum).length,
    somaFixos: linhasEscopo.reduce((s, l) => s + l.totalFixos, 0)
  }), [linhasEscopo]);

  const abrirNovo = (nome: string) => {
    setModalFunc(nome); setEditId(null);
    setFormTipo(''); setFormMeio(''); setFormValor(''); setFormModalidade('VALOR_UNICO'); setFormQtdDias(''); setFormObs('');
  };

  // Item 4: editar um benefício já lançado — abre o modal preenchido
  const abrirEdicao = (nome: string, b: LinhaFunc['beneficiosFixos'][0]) => {
    setModalFunc(nome); setEditId(b.id);
    setFormTipo(String(b.tipoId)); setFormMeio(String(b.meioId));
    setFormValor(numeroParaMoedaBR(b.valor)); setFormModalidade(b.modalidade as any);
    setFormQtdDias(b.qtdDias ? String(b.qtdDias) : ''); setFormObs(b.observacao || '');
  };

  const salvarBeneficio = async () => {
    if (!formTipo || !formMeio) { toast('Escolha o tipo e o meio de pagamento.', 'error'); return; }
    if (formModalidade === 'DIAS_FIXOS' && (!Number(formQtdDias) || Number(formQtdDias) <= 0)) {
      toast('Informe a quantidade de dias.', 'error'); return;
    }
    setSalvando(true);
    try {
      const res = await salvarBeneficioAction({
        id: editId || undefined,
        funcionarioNome: modalFunc!, tipoId: Number(formTipo), meioId: Number(formMeio),
        valorMensal: (lerMoedaBR(formValor) || 0) || 0, modalidade: formModalidade,
        qtdDias: formModalidade === 'DIAS_FIXOS' ? Number(formQtdDias) : null,
        observacao: formObs || null, usuarioNome: usuarioAtual
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setModalFunc(null); setEditId(null);
      carregar();
      if (mostrarGrid) gerarGrid();
    } catch (e: any) {
      toast('Erro ao salvar: ' + e.message, 'error');
    } finally {
      setSalvando(false);
    }
  };

  // Grid do mês (todos os meios — o "Gerar Benefício" separa Flash e lote)
  const gerarGrid = async () => {
    if (empresaSelecionada === null) { toast('Escolha a empresa antes de gerar o grid.', 'error'); return; }
    setMostrarGrid(true); setCarregandoGrid(true);
    try {
      const mes = gridMes, base = gridBase, empresaId = empresaSelecionada;
      const res = await gridBeneficiosAction({ mesReferencia: mes, base, empresaId }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setGrid(res.info);
      setGridMesExibido(mes);
      setGridBaseExibida(base);
      setGridEmpresaExibida(empresaId);
      // Já gerado no mês nasce desmarcado (dá pra marcar de novo se precisar)
      const jaGerados = res.info.jaGerados || {};
      setGridSelecionados(new Set(res.info.funcionarios.map((f: any) => f.funcionario_nome).filter((n: string) => !jaGerados[n])));
    } catch (e: any) {
      toast('Erro ao gerar grid: ' + e.message, 'error');
    } finally {
      setCarregandoGrid(false);
    }
  };

  // CSV de conferência (matriz, abre no Excel) — não grava nada
  const exportarCSV = () => {
    if (!grid) return;
    const selecionados = grid.funcionarios.filter((f: any) => gridSelecionados.has(f.funcionario_nome));
    if (selecionados.length === 0) { toast('Selecione ao menos um funcionário.', 'error'); return; }
    const sep = ';';
    const num = (v: number) => (v || 0).toFixed(2).replace('.', ',');
    const cabecalho = ['Funcionário', ...grid.colunas, 'Flash', 'Lote', 'Total'].map(c => `"${c}"`).join(sep);
    const linhas: string[] = [cabecalho];
    selecionados.forEach((f: any) => {
      const cels = [`"${f.funcionario_nome}"`];
      grid.colunas.forEach(c => cels.push(num(f.valores[c])));
      cels.push(num(f.totalFlash), num(f.totalLote), num(f.total));
      linhas.push(cels.join(sep));
    });
    // Rodapé de totais (só dos marcados)
    const rodape = ['"TOTAL"'];
    grid.colunas.forEach(c => rodape.push(num(gridTotaisSelecionados.totaisColuna[c])));
    rodape.push(num(gridTotaisSelecionados.totalFlash), num(gridTotaisSelecionados.totalLote), num(gridTotaisSelecionados.totalGeral));
    linhas.push(rodape.join(sep));

    const csv = '﻿' + linhas.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `conferencia-beneficios-${gridMes}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const removerBeneficio = async (id: number, tipo: string, nome: string) => {
    if (!(await confirmar({ message: `Remover o benefício "${tipo}" de ${nome}?\n\nO histórico é preservado.`, danger: true, confirmLabel: 'Remover' }))) return;
    try {
      const res = await alternarBeneficioAction({ id, ativo: false, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      carregar();
    } catch (e: any) {
      toast('Erro ao remover: ' + e.message, 'error');
    }
  };

  // Reativa com os mesmos valores de quando foi removido (editar depois, se mudou)
  const reativarBeneficio = async (b: LinhaFunc['beneficiosFixos'][0], nome: string) => {
    const valorTxt = `${BRL(b.valor)}${b.modalidade === 'POR_DIARIA' ? '/dia' : b.modalidade === 'DIAS_FIXOS' ? `/dia ×${b.qtdDias}` : '/mês'}`;
    if (!(await confirmar(`Reativar o benefício "${b.tipo}" de ${nome}?\n\nVolta com os valores de antes: ${valorTxt} via ${b.meio}. Se mudou, edite depois.`))) return;
    try {
      const res = await alternarBeneficioAction({ id: b.id, ativo: true, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast(`"${b.tipo}" reativado para ${nome}.`, 'success');
      carregar();
      if (mostrarGrid) gerarGrid();
    } catch (e: any) {
      toast('Erro ao reativar: ' + e.message, 'error');
    }
  };

  const verHistorico = async (id: number) => {
    setHistAberto(id); setHistorico([]);
    const res = await historicoBeneficioAction({ beneficioId: id }, accessToken);
    if (res.ok) setHistorico(res.info.historico);
  };

  const adicionarTipo = async () => {
    if (!novoTipo.trim()) return;
    const res = await criarTipoBeneficioAction({ nome: novoTipo }, accessToken);
    if (!res.ok) { toast(res.erro || 'Erro ao criar o tipo de benefício.', 'error'); return; }
    setNovoTipo('');
    const cats = await listarCatalogosBeneficioAction(accessToken);
    if (cats.ok) setTipos(cats.info.tipos);
  };

  const adicionarMeio = async () => {
    if (!novoMeio.trim()) return;
    const res = await criarMeioBeneficioAction({ nome: novoMeio }, accessToken);
    if (!res.ok) { toast(res.erro || 'Erro ao criar o meio de pagamento.', 'error'); return; }
    setNovoMeio('');
    const cats = await listarCatalogosBeneficioAction(accessToken);
    if (cats.ok) setMeios(cats.info.meios);
  };

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar esta página." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Gestão de Benefícios" descricao="Transporte, refeição, alimentação e outros benefícios." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">

        {/* Abas: cadastro dos benefícios × o que cada um recebeu no mês */}
        <div className="bg-surface p-1.5 rounded-lg shadow-sm border border-line mb-6 inline-flex gap-1">
          {([['CADASTRO', '🎁 Cadastro de Benefícios'], ['MES', '📅 Benefícios por Mês'], ['RECESSOS', '🗓️ Recesso / Ausência']] as const).map(([valor, rotulo]) => (
            <button key={valor} onClick={() => setAbaPrincipal(valor)}
              className={`px-4 py-2 text-[11px] font-bold rounded-lg transition-colors ${abaPrincipal === valor ? 'bg-navy text-white' : 'text-muted hover:text-title'}`}>
              {comIcones(rotulo)}
            </button>
          ))}
        </div>

        {abaPrincipal === 'MES' ? (
          <BeneficiosPorMes accessToken={accessToken} usuarioAtual={usuarioAtual} empresas={empresasCatalogoVisivel}
            empresaId={empresaSelecionada} onEmpresa={setEmpresaSelecionada} nomeEmpresa={nomeEmpresa} />
        ) : abaPrincipal === 'RECESSOS' ? (
          <Recessos accessToken={accessToken} usuarioAtual={usuarioAtual} empresas={empresasCatalogoVisivel}
            empresaId={empresaSelecionada} onEmpresa={setEmpresaSelecionada} />
        ) : (<>

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Funcionários</p>
            <p className="text-2xl font-bold text-title">{totais.total}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Sem nenhum benefício</p>
            <p className={`text-2xl font-bold ${totais.sem > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{totais.sem}</p>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-line p-4 text-center">
            <p className="text-[12px] font-medium text-subtle mb-1">Com benefício</p>
            <p className={`text-2xl font-bold ${totais.com > 0 ? 'text-emerald-600' : 'text-amber-600'}`}>{totais.com}</p>
          </div>
        </div>

        {/* Barra de controles */}
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-col sm:flex-row justify-between items-center gap-3 mb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <input type="text" placeholder="Buscar funcionário..." value={busca} onChange={e => setBusca(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            <div className="flex bg-surface-muted p-1 rounded-lg">
              {(['TODOS', 'COM', 'SEM'] as const).map(f => (
                <button key={f} onClick={() => setFiltro(f)} className={`px-3 py-1.5 text-[11px] font-bold rounded-lg transition-all ${filtro === f ? 'bg-navy text-white' : 'text-muted'}`}>
                  {f === 'TODOS' ? 'Todos' : f === 'COM' ? 'Com benefício' : 'Sem benefício'}
                </button>
              ))}
            </div>
            <select value={filtroMeio} onChange={e => setFiltroMeio(e.target.value)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              <option value="TODOS">Todos os meios</option>
              {meios.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
            <button onClick={() => setMostrarRemovidos(v => !v)} title="Benefícios removidos (desativados) — com histórico e opção de reativar"
              className={`px-3 py-2.5 text-[11px] font-bold rounded-lg border transition-all ${mostrarRemovidos ? 'bg-gray-700 text-white border-gray-700' : 'bg-surface-alt text-muted border-line-strong hover:bg-surface-muted'}`}>
              {mostrarRemovidos ? <><Icone emoji="🙈" /> Ocultar removidos</> : <><Icone emoji="👁" /> Mostrar removidos</>} ({qtdRemovidos})
            </button>
            <select value={empresaSelecionada ?? ''} onChange={e => setEmpresaSelecionada(Number(e.target.value))} disabled={empresasCatalogoVisivel.length <= 1}
              className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </div>
          <button onClick={() => setMostrarCatalogos(!mostrarCatalogos)} className="text-[11px] font-bold bg-surface-muted hover:bg-line text-muted px-4 py-2.5 rounded-lg">
            <Icone emoji="⚙" /> Tipos e Meios
          </button>
          <input type="month" value={gridMes} onChange={e => setGridMes(e.target.value)} title="Competência dos benefícios" className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
          <button onClick={gerarGrid} className={botaoCls('primario', 'sm')}>
            <Icone emoji="📊" /> Gerar Grid
          </button>
          <button onClick={abrirPedidosFlash} title="Pedidos Flash do mês e confirmação de pagamento" className="text-[11px] font-bold bg-orange-50 hover:bg-orange-100 text-[#E85A28] border border-orange-200 px-4 py-2.5 rounded-lg">
            <Icone emoji="🧾" /> Pedidos Flash
          </button>
        </div>

        {/* Painel de catálogos (colapsável) */}
        {mostrarCatalogos && (
          <div className="bg-surface p-5 rounded-xl shadow-sm border border-amber-200 mb-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3 className="text-xs font-bold text-title mb-3">Tipos de benefício</h3>
              <div className="flex gap-2 mb-3">
                <input type="text" value={novoTipo} onChange={e => setNovoTipo(e.target.value)} placeholder="Ex: Auxílio home office" className="flex-1 text-sm uppercase h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                <button onClick={adicionarTipo} className={botaoCls('primario', 'sm')}>Add</button>
              </div>
              <div className="flex flex-wrap gap-2">
                {tipos.map(t => <span key={t.id} className="text-[11px] font-semibold bg-blue-50 text-blue-700 px-2 py-1 rounded ">{t.nome}</span>)}
              </div>
            </div>
            <div>
              <h3 className="text-xs font-bold text-title mb-3">Meios de pagamento</h3>
              <div className="flex gap-2 mb-3">
                <input type="text" value={novoMeio} onChange={e => setNovoMeio(e.target.value)} placeholder="Ex: Cartão VR" className="flex-1 text-sm uppercase h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                <button onClick={adicionarMeio} className={botaoCls('primario', 'sm')}>Add</button>
              </div>
              <div className="flex flex-wrap gap-2">
                {meios.map(m => <span key={m.id} className="text-[11px] font-semibold bg-green-50 text-green-700 px-2 py-1 rounded ">{m.nome}</span>)}
              </div>
            </div>
          </div>
        )}

        {/* Tabela principal */}
        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {loading ? (
            <div className="p-16 text-center text-subtle font-semibold">Carregando benefícios...</div>
          ) : filtradas.length === 0 ? (
            <div className="p-16 text-center text-subtle font-semibold">Nenhum funcionário neste filtro.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={`${tab.th} text-left`}>Funcionário</th>
                    <th className={`${tab.th} text-left`}>Benefício</th>
                    <th className={`${tab.th} text-left`}>Meio</th>
                    <th className={`${tab.th} text-right`}>Valor</th>
                    <th className={`${tab.th} text-center w-28`}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filtradas.map((l, idx) => {
                    const zebra = idx % 2 === 1 ? 'bg-surface-alt' : 'bg-surface';
                    // Linhas do funcionário: ativos (ou o aviso "sem benefícios")
                    // seguidos dos removidos, quando "Mostrar removidos" está ligado.
                    const removidosVisiveis = mostrarRemovidos ? l.removidos : [];
                    const qtdLinhas = (l.beneficiosFixos.length || 1) + removidosVisiveis.length;
                    const celulaNome = (
                      <td className="px-3 py-2.5 align-top" rowSpan={qtdLinhas}>
                        <span className="font-bold text-title block">{l.nome}</span>
                        <span className="text-[12px] text-subtle font-medium">{l.cargo || '—'}</span>
                        {empresasCatalogoVisivel.length > 1 && (
                          <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded inline-block mt-0.5 ${corSeloEmpresa(l.empresaId)}`}>
                            <Icone emoji="🏭" /> {nomeEmpresa(l.empresaId)}
                          </span>
                        )}
                      </td>
                    );
                    const sufixo = (b: LinhaFunc['beneficiosFixos'][0]) =>
                      b.modalidade === 'POR_DIARIA' ? '/dia (úteis)' : b.modalidade === 'DIAS_FIXOS' ? `/dia ×${b.qtdDias}` : '/mês';
                    const bordaFinal = (i: number) => i === qtdLinhas - 1 ? 'border-b border-line' : '';

                    return (
                      <Fragment key={l.nome}>
                        {l.beneficiosFixos.length === 0 ? (
                          <tr className={`${zebra} ${bordaFinal(0)}`}>
                            {celulaNome}
                            <td className="px-3 py-2.5 text-[11px] font-semibold text-amber-500 " colSpan={3}><Icone emoji="⚠" /> Sem benefícios</td>
                            <td className="px-3 py-2.5 text-center">
                              <button onClick={() => abrirNovo(l.nome)} className={botaoCls('primario', 'sm')}>+ Add</button>
                            </td>
                          </tr>
                        ) : (
                          l.beneficiosFixos.map((b, bi) => (
                            <tr key={b.id} className={`${zebra} ${bordaFinal(bi)}`}>
                              {bi === 0 && celulaNome}
                              <td className="px-3 py-2.5 text-[11px] font-semibold text-indigo-700 whitespace-nowrap">{b.tipo}</td>
                              <td className="px-3 py-2.5 text-[12px] font-medium text-muted whitespace-nowrap">{b.meio}</td>
                              <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                                <span className="font-bold text-title">{BRL(b.valor)}</span>
                                <span className="text-[11px] text-subtle font-semibold ml-1">{sufixo(b)}</span>
                                {avisoVrAbaixoDoMinimo(b.tipo, b.valor, b.modalidade, convencaoAtual) && (
                                  <span title={avisoVrAbaixoDoMinimo(b.tipo, b.valor, b.modalidade, convencaoAtual)!} className="block text-[11px] font-bold text-amber-700"><Icone emoji="⚠" /> abaixo do mínimo da convenção</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                <button onClick={() => abrirEdicao(l.nome, b)} title="Editar" className="text-subtle hover:text-indigo-600 px-1"><Icone emoji="✏️" /></button>
                                <button onClick={() => verHistorico(b.id)} title="Histórico" className="text-subtle hover:text-indigo-600 px-1"><Icone emoji="🕐" /></button>
                                <button onClick={() => removerBeneficio(b.id, b.tipo, l.nome)} title="Remover" className="text-subtle hover:text-red-600 px-1">✕</button>
                                {bi === 0 && <button onClick={() => abrirNovo(l.nome)} title="Adicionar" className="text-subtle hover:text-emerald-600 px-1 font-bold">+</button>}
                              </td>
                            </tr>
                          ))
                        )}
                        {removidosVisiveis.map((b, ri) => (
                          <tr key={`rem-${b.id}`} className={`${zebra} ${bordaFinal((l.beneficiosFixos.length || 1) + ri)} opacity-60`}>
                            <td className="px-3 py-2.5 text-[12px] font-medium text-subtle whitespace-nowrap">
                              <span className="line-through">{b.tipo}</span>
                              <span className="ml-2 text-[11px] font-bold bg-line text-muted px-1.5 py-0.5 rounded no-underline">
                                REMOVIDO{b.removidoEm ? ` ${new Date(b.removidoEm).toLocaleDateString('pt-BR')}` : ''}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-[12px] font-medium text-subtle whitespace-nowrap">{b.meio}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap text-subtle">
                              <span className="font-bold line-through">{BRL(b.valor)}</span>
                              <span className="text-[11px] font-semibold ml-1">{sufixo(b)}</span>
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              <button onClick={() => verHistorico(b.id)} title="Histórico" className="text-subtle hover:text-indigo-600 px-1"><Icone emoji="🕐" /></button>
                              <button onClick={() => reativarBeneficio(b, l.nome)} title="Reativar com os valores de antes" className="text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-1 rounded ml-1">↺ Reativar</button>
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-[11px] text-subtle font-medium mt-4 text-center">
          VR e VT vêm da configuração de contrato e da ficha (calculados por dia no holerite). Os demais benefícios são fixos mensais, gerenciados aqui.
        </p>
        </>)}
      </div>

      {/* Modal do GRID consolidado */}
      {mostrarGrid && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setMostrarGrid(false)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-6xl w-full max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex flex-wrap justify-between items-center gap-3 p-5 border-b border-line">
              <div>
                <h2 className="text-base font-semibold text-title"><Icone emoji="📊" /> Grid de Benefícios — {gridMesExibido.split('-').reverse().join('/')} · {nomeEmpresa(gridEmpresaExibida)}</h2>
                <p className="text-sm text-muted">
                  {grid ? `${grid.diasUteis} dias úteis no mês · ${gridSelecionados.size} de ${grid.funcionarios.length} selecionado(s). Desmarque quem não deve receber.` : 'Carregando...'}
                </p>
                {grid && (
                  <p className="text-[11px] font-semibold text-indigo-600">
                    Valores: {gridBaseExibida === 'INICIO_MES'
                      ? `cadastro como estava em 01/${gridMesExibido.slice(5)}/${gridMesExibido.slice(0, 4)} (alterações feitas depois não entram)`
                      : 'cadastro atual (todas as alterações até agora)'}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input type="month" value={gridMes} onChange={e => setGridMes(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                <select value={gridBase} onChange={e => setGridBase(e.target.value as 'INICIO_MES' | 'ATUAL')}
                  title="Benefício é pago adiantado: para a competência atual/passada, o padrão é o cadastro da virada do mês"
                  className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="INICIO_MES">Cadastro em 01/{gridMes.slice(5)}</option>
                  <option value="ATUAL">Cadastro atual</option>
                </select>
                <button onClick={gerarGrid} className={`text-[11px] font-bold text-white px-3 py-2 rounded-lg ${gridDesatualizado ? 'bg-amber-500 animate-pulse' : 'bg-accent'}`}>Atualizar</button>
                <button onClick={exportarCSV} disabled={!grid || gridSelecionados.size === 0} title="Planilha só para conferência — não grava nada" className="text-[11px] font-bold bg-surface-muted hover:bg-line text-muted px-3 py-2 rounded-lg disabled:opacity-50"><Icone emoji="⬇" /> Conferência</button>
                <button onClick={gerarBeneficio} disabled={!grid || gridSelecionados.size === 0 || gerandoBeneficio || carregandoGrid || gridDesatualizado}
                  title={gridDesatualizado ? 'Mês, base ou empresa alterados — clique em Atualizar antes de gerar' : 'Grava no banco, baixa o arquivo Flash e deixa o restante para o lote do Financeiro RH'}
                  className={botaoCls('sucesso', 'sm')}>
                  {gerandoBeneficio ? <><Icone emoji="⏳" /> Gerando...</> : `✓ Gerar Benefício (${gridSelecionados.size})`}
                </button>
                <button onClick={() => setMostrarGrid(false)} className="text-[11px] font-bold bg-surface-muted px-3 py-2 rounded-lg">Fechar</button>
              </div>
            </div>

            <div className="overflow-auto p-5">
              {carregandoGrid ? (
                <p className="text-center py-12 text-subtle font-semibold ">Calculando...</p>
              ) : !grid || grid.funcionarios.length === 0 ? (
                <p className="text-center py-12 text-subtle font-semibold ">Nenhum benefício cadastrado.</p>
              ) : (
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={`${tab.th} text-left sticky left-0 bg-navy z-10`}>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" checked={gridSelecionados.size === grid.funcionarios.length}
                            onChange={e => alternarTodosGrid(e.target.checked)} title="Marcar / desmarcar todos" className="w-4 h-4" />
                          Funcionário
                        </label>
                      </th>
                      {grid.colunas.map(c => (
                        <th key={c} className="p-2.5 text-right font-semibold text-[11px] whitespace-nowrap">{c}</th>
                      ))}
                      <th  title="Vai no arquivo Flash" className={`${tab.th} text-right whitespace-nowrap bg-[#E85A28]`}><Icone emoji="⚡" /> Flash</th>
                      <th  title="Fica para o lote do Financeiro RH (fonte Benefícios)" className={`${tab.th} text-right whitespace-nowrap bg-emerald-700`}><Icone emoji="🏦" /> Lote</th>
                      <th className={`${tab.th} text-right bg-indigo-700`}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grid.funcionarios.map((f: any, idx: number) => {
                      const marcado = gridSelecionados.has(f.funcionario_nome);
                      return (
                      <tr key={f.funcionario_nome} className={`group ${idx % 2 === 0 ? 'bg-surface' : 'bg-surface-alt'} ${!marcado ? 'opacity-40' : ''}`}>
                        <td className={`p-2.5 font-bold text-title whitespace-nowrap sticky left-0 z-10 ${idx % 2 === 0 ? 'bg-surface' : 'bg-surface-alt'}`}>
                          <div className="flex items-center gap-2">
                            <input type="checkbox" checked={marcado} onChange={() => alternarSelecaoGrid(f.funcionario_nome)} className="w-4 h-4 cursor-pointer" />
                            <span className="cursor-pointer" onClick={() => alternarSelecaoGrid(f.funcionario_nome)}>{f.funcionario_nome}</span>
                            {grid.jaGerados?.[f.funcionario_nome] && (
                              <span title="Já teve benefício gerado nesta competência — marque de novo só se for gerar outra vez"
                                className="text-[11px] font-semibold bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded ">
                                {grid.jaGerados[f.funcionario_nome].pagoEm
                                  ? `✓ registrado pago ${String(grid.jaGerados[f.funcionario_nome].pagoEm).split('-').reverse().join('/')}`
                                  : <><Icone emoji="⚠" />{` já gerado ${new Date(grid.jaGerados[f.funcionario_nome].em).toLocaleDateString('pt-BR')}`}</>}
                              </span>
                            )}
                            <button onClick={() => setGridSelecionados(new Set([f.funcionario_nome]))} title="Deixar só este funcionário selecionado"
                              className="opacity-0 group-hover:opacity-100 text-[11px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-1.5 py-0.5 rounded">
                              só este
                            </button>
                          </div>
                        </td>
                        {grid.colunas.map(c => (
                          <td key={c} className="p-2.5 text-right tabular-nums text-ink whitespace-nowrap">
                            {f.valores[c] ? (
                              <>
                                {f.detalhes?.[c] && <span className="text-[11px] text-subtle font-medium mr-1.5">{f.detalhes[c]}</span>}
                                {BRL(f.valores[c])}
                              </>
                            ) : <span className="text-subtle">—</span>}
                          </td>
                        ))}
                        <td className="px-3 py-2.5 text-right font-semibold text-[#E85A28] tabular-nums whitespace-nowrap bg-orange-50/50">{f.totalFlash ? BRL(f.totalFlash) : <span className="text-subtle">—</span>}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-emerald-700 tabular-nums whitespace-nowrap bg-emerald-50/50">{f.totalLote ? BRL(f.totalLote) : <span className="text-subtle">—</span>}</td>
                        <td className="px-3 py-2.5 text-right font-bold text-indigo-700 tabular-nums whitespace-nowrap bg-indigo-50/50">{BRL(f.total)}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-surface-alt border-t-2 border-navy">
                      <td className="px-3 py-2.5 font-semibold text-title text-[11px] sticky left-0 bg-surface-alt z-10">Total</td>
                      {grid.colunas.map(c => (
                        <td key={c} className="p-2.5 text-right font-bold text-title tabular-nums whitespace-nowrap">{BRL(gridTotaisSelecionados.totaisColuna[c] || 0)}</td>
                      ))}
                      <td className="px-3 py-2.5 text-right font-bold text-[#E85A28] tabular-nums whitespace-nowrap bg-orange-100">{BRL(gridTotaisSelecionados.totalFlash)}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-emerald-700 tabular-nums whitespace-nowrap bg-emerald-100">{BRL(gridTotaisSelecionados.totalLote)}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-indigo-700 text-base tabular-nums whitespace-nowrap bg-indigo-100">{BRL(gridTotaisSelecionados.totalGeral)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal dos pedidos Flash (confirmação de pagamento) */}
      {modalPedidosAberto && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setModalPedidosAberto(false)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-3xl w-full max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center p-5 border-b border-line">
              <div>
                <h2 className="text-base font-semibold text-title"><Icone emoji="🧾" /> Pedidos Flash — {gridMes}</h2>
                <p className="text-sm text-muted">Cada &quot;Gerar Benefício&quot; com Cartão Flash gera um pedido. Depois de pagar na plataforma da Flash, confirme aqui. Cancelar libera a pessoa para gerar de novo.</p>
              </div>
              <div className="flex items-center gap-2">
                <input type="month" value={gridMes} onChange={e => setGridMes(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                <button onClick={carregarPedidosFlash} className={botaoCls('primario', 'sm')}>Atualizar</button>
                <button onClick={() => setModalPedidosAberto(false)} className="text-[11px] font-bold bg-surface-muted px-3 py-2 rounded-lg">Fechar</button>
              </div>
            </div>

            <div className="overflow-auto p-5 flex-1 space-y-3">
              {carregandoPedidos ? (
                <p className="text-center py-12 text-subtle font-semibold ">Carregando...</p>
              ) : pedidosFlash.length === 0 ? (
                <p className="text-center py-12 text-subtle font-semibold ">Nenhum pedido Flash gerado neste mês.</p>
              ) : pedidosFlash.map(pd => {
                const itensPedido: any[] = Array.isArray(pd.itens) ? pd.itens : [];
                const corStatus = pd.status === 'PAGO' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : pd.status === 'CANCELADO' ? 'bg-surface-alt text-subtle ring-line' : 'bg-amber-50 text-amber-700 ring-amber-200';
                return (
                  <div key={pd.id} className={`border border-line rounded-lg ${pd.status === 'CANCELADO' ? 'opacity-50' : ''}`}>
                    <div className="flex flex-wrap items-center gap-3 p-3">
                      <span className={`text-[11px] font-semibold px-2 py-1 rounded ${corStatus}`}>
                        {pd.status === 'PAGO' ? `✓ Pago em ${String(pd.pago_em).split('-').reverse().join('/')}` : pd.status === 'CANCELADO' ? 'Cancelado' : 'Aguardando pagamento'}
                      </span>
                      <div className="flex-1 min-w-[180px]">
                        <span className="font-bold text-title text-sm">Pedido #{pd.id}</span>
                        <span className="text-[11px] text-muted ml-2">
                          {pd.qtd_funcionarios} funcionário(s) · {BRL(Number(pd.valor_total))} · gerado {new Date(pd.gerado_em).toLocaleString('pt-BR')}{pd.gerado_por ? ` por ${pd.gerado_por}` : ''}
                        </span>
                        {pd.status === 'PAGO' && pd.confirmado_por && <span className="block text-[11px] text-subtle">Confirmado por {pd.confirmado_por}</span>}
                      </div>
                      <button onClick={() => setPedidoExpandido(pedidoExpandido === pd.id ? null : pd.id)} className="text-[11px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1.5 rounded-lg">
                        {pedidoExpandido === pd.id ? 'Ocultar' : 'Ver nomes'}
                      </button>
                      {pd.status === 'GERADO' && (
                        <>
                          <input type="date" value={dataPagtoPedido[pd.id] || hojeIso()} onChange={e => setDataPagtoPedido(prev => ({ ...prev, [pd.id]: e.target.value }))}
                            title="Data em que o pedido foi pago na Flash" className="p-1.5 border border-line-strong rounded-lg text-[11px] font-semibold bg-surface-alt" />
                          <button onClick={() => confirmarPedidoFlash(pd)} className={botaoCls('sucesso', 'sm')}>✓ Confirmar pagamento</button>
                          <button onClick={() => cancelarPedidoFlash(pd)} title="Arquivo gerado mas não vai ser pago" className="text-[11px] font-bold text-muted hover:text-red-600 px-2 py-1.5">Cancelar</button>
                        </>
                      )}
                    </div>
                    {pedidoExpandido === pd.id && (
                      <table className={tab.tabela}>
                        <tbody>
                          {itensPedido.map((l, idx) => (
                            <tr key={l.cpf || l.nome} className={idx % 2 === 0 ? 'bg-surface' : 'bg-surface-alt'}>
                              <td className="px-3 py-2 pl-4 font-bold text-title whitespace-nowrap">{l.nome}</td>
                              <td className="px-3 py-2 text-muted whitespace-nowrap">{l.cpf}</td>
                              <td className="px-3 py-2 pr-4 text-right font-bold text-indigo-700 tabular-nums whitespace-nowrap">{BRL(Number(l.total))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Modal de concessão */}
      {modalFunc && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setModalFunc(null)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-md w-full p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-title mb-1">{editId ? 'Editar benefício' : 'Conceder benefício'}</h2>
            <p className="text-sm text-muted mb-4">{modalFunc}</p>
            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Tipo</label>
                <select value={formTipo} onChange={e => setFormTipo(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">— Selecione —</option>
                  {tipos.map(t => <option key={t.id} value={t.id}>{t.nome}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Meio de pagamento</label>
                <select value={formMeio} onChange={e => setFormMeio(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">— Selecione —</option>
                  {meios.map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Modalidade</label>
                <div className="grid grid-cols-3 gap-2">
                  {([['VALOR_UNICO', 'Valor único'], ['POR_DIARIA', 'Dias úteis'], ['DIAS_FIXOS', 'Dias fixos']] as const).map(([val, lbl]) => (
                    <button key={val} type="button" onClick={() => setFormModalidade(val)} className={`p-2 rounded-lg text-[11px] font-bold border-2 transition-all ${formModalidade === val ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-line text-subtle'}`}>
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">
                    {formModalidade === 'VALOR_UNICO' ? 'Valor mensal (R$)' : 'Valor da diária (R$)'}
                  </label>
                  <input type="text" inputMode="numeric" placeholder="0,00" value={formValor} onChange={e => setFormValor(mascaraMoedaBR(e.target.value))} className="w-full text-sm text-right tabular-nums h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                {formModalidade === 'DIAS_FIXOS' && (
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Qtd. de dias</label>
                    <input type="number" step="1" value={formQtdDias} onChange={e => setFormQtdDias(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                  </div>
                )}
              </div>
              {avisoVrAbaixoDoMinimo(tipos.find(t => String(t.id) === formTipo)?.nome, (lerMoedaBR(formValor) || 0), formModalidade, convencaoAtual) && (
                <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 "><Icone emoji="⚠" /> {avisoVrAbaixoDoMinimo(tipos.find(t => String(t.id) === formTipo)?.nome, (lerMoedaBR(formValor) || 0), formModalidade, convencaoAtual)}</p>
              )}
              {formModalidade === 'POR_DIARIA' && <p className="text-[11px] font-semibold text-indigo-500 ">Total do mês = diária × dias úteis (calculado por mês no grid/relatório).</p>}
              {formModalidade === 'VALOR_UNICO' && <p className="text-[11px] font-semibold text-indigo-500 ">Mês inteiro trabalhado = valor cheio. Mês incompleto (admissão, desligamento, férias ou recesso) = valor ÷ 22 × dias úteis trabalhados, até o valor cheio.</p>}
              {formModalidade === 'DIAS_FIXOS' && (lerMoedaBR(formValor) || 0) > 0 && Number(formQtdDias) > 0 && (
                <p className="text-[11px] font-semibold text-indigo-600 ">Total: {BRL((lerMoedaBR(formValor) || 0) * Number(formQtdDias))} ({BRL((lerMoedaBR(formValor) || 0))}/dia × {formQtdDias} dias)</p>
              )}
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Observação (opcional)</label>
                <input type="text" value={formObs} onChange={e => setFormObs(e.target.value)} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => { setModalFunc(null); setEditId(null); }} className="flex-1 bg-surface-muted hover:bg-line text-muted font-bold text-xs py-3 rounded-lg">Cancelar</button>
              <button onClick={salvarBeneficio} disabled={salvando} className={`${botaoCls('primario', 'sm')} flex-1`}>
                {salvando ? 'Salvando...' : editId ? 'Salvar' : 'Conceder'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de histórico */}
      {histAberto && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setHistAberto(null)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-lg w-full p-6" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-base font-semibold text-title">Histórico do benefício</h2>
              <button onClick={() => setHistAberto(null)} className="text-[11px] font-bold bg-surface-muted px-3 py-1.5 rounded-lg">Fechar</button>
            </div>
            {historico.length === 0 ? (
              <p className="text-sm text-subtle text-center py-8">Sem registros.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {historico.map(h => (
                  <div key={h.id} className="border border-line rounded-lg p-3 text-sm">
                    <div className="flex justify-between items-center">
                      <span className="font-semibold text-title text-[11px]">{h.acao.replace(/_/g, ' ')}</span>
                      <span className="text-[11px] text-subtle font-semibold">{new Date(h.alterado_em).toLocaleString('pt-BR')}</span>
                    </div>
                    {h.acao === 'VALOR_ALTERADO' && <p className="text-[11px] text-muted mt-1">{BRL(Number(h.valor_anterior))} → <strong>{BRL(Number(h.valor_novo))}</strong></p>}
                    {h.acao === 'MEIO_ALTERADO' && <p className="text-[11px] text-muted mt-1">{h.meio_anterior} → <strong>{h.meio_novo}</strong></p>}
                    {h.acao === 'MODALIDADE_ALTERADA' && (() => {
                      const rotulo = (m: string | null, d: number | null) => m === 'POR_DIARIA' ? 'por diária' : m === 'DIAS_FIXOS' ? `dias fixos ×${d ?? '?'}` : 'valor único (mês)';
                      return <p className="text-[11px] text-muted mt-1">{rotulo(h.modalidade_anterior, h.qtd_dias_anterior)} → <strong>{rotulo(h.modalidade_nova, h.qtd_dias_novo)}</strong></p>;
                    })()}
                    {h.acao === 'CRIADO' && <p className="text-[11px] text-muted mt-1">Criado com {BRL(Number(h.valor_novo))} via {h.meio_novo}</p>}
                    {h.alterado_por && <p className="text-[11px] text-subtle mt-1">por {h.alterado_por}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
