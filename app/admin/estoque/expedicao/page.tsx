"use client";

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { registrarLogAuditoria, sincronizarEstoqueEmLocacao } from '../../../actions';
import { finalizarFichasLocacaoPorEventoAction } from './actions';
import { itensFichasDoEventoAction, sincronizarFichaLocacaoDoChecklistAction, dadosEventoParaChecklistAction, corporativoDoEventoAction, type CorporativoExpedicao } from './actions-fichas';
import ConferenciaQR from './ConferenciaQR';
import PainelOsSeparar, { type OsSeparar } from './PainelOsSeparar';
import PainelSublocacaoExpedicao from './PainelSublocacaoExpedicao';
import ModalConferenciaMontagem from './ModalConferenciaMontagem';
import { sincronizarFichasReservaP2sAction } from '../../locacoes/fichas-reserva/actions';
import { sincronizarEventosFeirasP2sAction } from '../../comercial/eventos-feiras/actions';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// ============================================================================
// TIPOS
// ============================================================================
type StatusChecklist = 'RASCUNHO' | 'SAIDA_CONFERIDA' | 'FINALIZADO';

const STATUS_CHECKLIST: StatusChecklist[] = ['RASCUNHO', 'SAIDA_CONFERIDA', 'FINALIZADO'];
const LABEL_STATUS: Record<StatusChecklist, string> = {
  RASCUNHO: 'Rascunho',
  SAIDA_CONFERIDA: 'Saída Conferida',
  FINALIZADO: 'Finalizado',
};
const COR_STATUS: Record<StatusChecklist, string> = {
  RASCUNHO: 'bg-gray-100 text-gray-600 border-gray-300',
  SAIDA_CONFERIDA: 'bg-blue-100 text-blue-700 border-blue-300',
  FINALIZADO: 'bg-green-100 text-green-700 border-green-300',
};

interface Categoria { id: string; nome: string; }
// produto_id: produto do catálogo de locação ligado a este equipamento técnico
// (Controle de Estoque → Ligar a Produtos) — é por ele que um item da OS acha
// o equipamento e os acessórios (gatilhos).
interface EquipamentoLeve { id: string; categoria_id: string; nome: string; ativo: boolean; produto_id?: number | null; }

// Vínculo equipamento/categoria → acessório sugerido (mesma tabela usada em
// Estoque > Gatilhos/Acessórios e no Simulador de Videowall).
interface GatilhoAcessorio {
  id: string;
  acessorio_id: string | null;
  acessorio_categoria_id: string | null;
  categoria_alvo_id: string | null;
  equipamento_alvo_id: string | null;
}

interface AcessorioSugerido {
  id: string;
  nome: string;
  categoriaId: string | null;
  selecionado: boolean;
  qtd: string;
}

interface EventoFeiraBusca {
  nome: string;
  local: string | null;
  data_inicial: string | null;
  data_final: string | null;
  p2s_oid: string | null;
}

interface ChecklistHeader {
  id: string;
  numero: number;
  evento_feira: string;
  cliente: string;
  local: string;
  periodo_inicio: string;
  periodo_fim: string;
  data_entrega: string;
  observacoes: string;
  responsavel_saida: string;
  responsavel_montagem: string;
  responsavel_retorno: string;
  status: StatusChecklist;
  // oid do Evento correspondente no PrimeStart (capturado ao vincular o
  // checklist a um evento já sincronizado) — usado só ao Finalizar, pra
  // localizar e marcar como concluídas as Fichas de Locação do evento lá.
  evento_p2s_oid: string | null;
}

interface ChecklistGridRow {
  id: string;
  numero: number;
  evento_feira: string | null;
  cliente: string | null;
  local: string | null;
  periodo_inicio: string | null;
  periodo_fim: string | null;
  status: StatusChecklist;
  created_at: string;
  // Fixado no topo da lista pra toda a equipe (NULL = não fixado). Ver
  // .sql/checklists_fixado.sql.
  fixado_em?: string | null;
}

interface ChecklistItem {
  id: string; // uuid real, ou "novo-..." enquanto não salvo
  ordem: number;
  secao: string;
  equipamento_id: string | null;
  descricao: string;
  qtd_prevista: string;
  saida_ok: boolean;
  saida_qtd: number | null;
  retorno_ok: boolean;
  retorno_qtd: number | null;
  // Unidades a mais do que o pedido original prevê (ex: pedido de 50 TVs, mas
  // enviando 53 — as 3 a mais entram como uma linha separada com extra=true).
  extra: boolean;
  // Nº da OS de origem, preenchido só quando o item veio do "Importar Itens
  // das OS's" (ver confirmarImportarOS) — no modo Consolidado, pode ser mais
  // de uma OS somada na mesma linha ("1234, 5678"). null para itens do
  // modelo padrão ou adicionados manualmente.
  os_numero: string | null;
  // Produto (catálogo P2S) — vem do "Importar das fichas" (locacao_fichas_reserva);
  // é por ele que a conferência por QR acha a linha da peça lida.
  produto_id?: number | null;
  // Sala/estande da OS (locais da ficha) — vem do "Importar das fichas"; o
  // checklist pode ser agrupado por ele para montar local por local.
  local?: string | null;
}

interface ModeloItem {
  id: string;
  ordem: number;
  secao: string;
  equipamento_id: string | null;
  descricao: string;
  qtd_padrao: string;
  ativo: boolean;
}

// Linha extraída da coluna livre "itens" de uma OS (fichas_reserva), para revisão
// antes de importar para o checklist — nunca é gravada como está, o usuário confere.
interface ItemImportadoOS {
  key: string;
  ficha_numero: string;
  ficha_cliente: string;
  descricao: string;
  qtd: string;
  categoriaId: string; // '' = sem categoria, cai em DIVERSOS
  selecionado: boolean;
  jaExiste: boolean;
  produto_id?: number | null;
  local?: string | null;
}

// Mesmo material somado entre várias OS's do evento (modo "Consolidado") —
// derivado de ItemImportadoOS, nunca editado diretamente: a quantidade é a soma
// das linhas com a mesma descrição.
interface ItemConsolidadoOS {
  descricao: string;
  qtdSomada: string;
  temQtdNaoNumerica: boolean;
  osNumeros: string[];
  categoriaId: string;
  selecionado: boolean;
  jaExiste: boolean;
}

type TipoDivergencia = 'SAIDA' | 'RETORNO';

interface DivergenciaRow {
  id: string;
  checklist_id: string;
  item_id: string | null;
  checklist_numero: number;
  tipo: TipoDivergencia;
  secao: string;
  descricao: string;
  qtd_esperada: number | null;
  qtd_real: number | null;
  usuario_nome: string;
  evento_feira: string | null;
  cliente: string | null;
  created_at: string;
}

const LABEL_TIPO_DIVERGENCIA: Record<TipoDivergencia, string> = { SAIDA: 'Saída', RETORNO: 'Retorno' };
const COR_TIPO_DIVERGENCIA: Record<TipoDivergencia, string> = {
  SAIDA: 'bg-blue-100 text-blue-700 border-blue-300',
  RETORNO: 'bg-orange-100 text-orange-700 border-orange-300',
};

const ITEM_NOVO_PREFIXO = 'novo-';
const ehItemNovo = (id: string) => id.startsWith(ITEM_NOVO_PREFIXO);
const gerarIdTemporario = () => `${ITEM_NOVO_PREFIXO}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const gerarNumeroExibicao = (n: number) => `CKL-${String(n).padStart(6, '0')}`;

// Seção usada para itens "livres" (sem vínculo com o catálogo de equipamentos) —
// evita que o usuário crie categorias/seções avulsas digitando texto livre.
const SECAO_DIVERSOS = 'DIVERSOS';
// OSs do sistema ("FR-07050") citadas em checklist_itens.os_numero — só elas
// viram movimento na ficha de locação (as do P2S seguem no PrimeStart).
const tokensOsSistema = (t: string | null | undefined) => String(t || '').toUpperCase().split(/[,;/\s]+/).filter(x => /^FR-\d+$/.test(x));

// Colunas do tipo "date" no Postgres rejeitam string vazia — normaliza para null
const dataOuNulo = (v?: string | null) => (v && v.trim() !== '' ? v : null);

// Padroniza todo texto digitado em maiúsculas (exceto campos de busca/filtro e
// campos de data/número, que não passam por aqui).
const up = (v: string) => v.toUpperCase();

// Casa o nome do evento/feira (texto livre) com o cadastro eventos_feiras, ignorando
// acentuação/maiúsculas — mesma normalização usada no Calendário Operacional (relatorios).
const normalizarNomeEvento = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

const formatarDataBR = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const [ano, mes, dia] = iso.split('-');
  if (!ano || !mes || !dia) return iso;
  return `${dia}/${mes}/${ano}`;
};

// A coluna "itens" de fichas_reserva é texto livre — não tem estrutura
// garantida. Quebra em linhas e, se não houver quebra de linha, tenta
// separar por ponto-e-vírgula (formato usado pelo sync via API, ver
// resumoItens() em app/admin/locacoes/fichas-reserva/fichasCore.ts, que sempre
// junta os itens com "; "). NÃO separa por vírgula: a observação de um item
// pode ter vírgula decimal (ex: "3,0 X 50 = 1,5" numa medida de painel de
// LED) — separar por vírgula também picava esse número em itens fantasmas
// (confirmado com a OS 027048 em produção, 2026-08-17).
const dividirItensTexto = (texto: string): string[] => {
  const porLinha = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (porLinha.length > 1) return porLinha;
  return texto.split(/;/).map(l => l.trim()).filter(Boolean);
};

// Formato da linha em fichas_reserva.itens: os dígitos até o primeiro espaço são
// a quantidade, o restante da linha é a descrição do item. Dois formatos
// convivem na mesma coluna: "2 Mesa Redonda" (upload manual antigo) e
// "10x METROS DE PAINEL..." (sync via API do PrimeStart, ver resumoItens()
// em app/admin/locacoes/fichas-reserva/fichasCore.ts, que sempre grava "Nx descricao")
// — o "x"/"X" opcional entre o número e a descrição cobre os dois. Sem número
// no início, a linha inteira vira descrição e a quantidade fica em branco
// para o usuário revisar.
const parseLinhaItemOS = (linhaBruta: string): { qtd: string; descricao: string } => {
  const linha = linhaBruta.trim();
  const m = linha.match(/^(\d+)\s*[xX]?\s+(.+)$/);
  if (m) return { qtd: String(parseInt(m[1], 10)), descricao: m[2].trim() };
  return { qtd: '', descricao: linha };
};

const formatarDataHoraBR = (iso: string): string =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const TAMANHO_PAGINA = 20;

const cabecalhoVazio: ChecklistHeader = {
  id: '', numero: 0,
  evento_feira: '', cliente: '', local: '',
  periodo_inicio: '', periodo_fim: '', data_entrega: '',
  observacoes: '', responsavel_saida: '', responsavel_montagem: '', responsavel_retorno: '',
  status: 'RASCUNHO',
  evento_p2s_oid: null,
};

// ============================================================================
// COMPONENTE
// ============================================================================
export default function ChecklistCargaRetorno() {
  const router = useRouter();
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Usuário' });
  const toast = useToast();
  const confirmar = useConfirm();

  const [dialog, setDialog] = useState<{ open: boolean; type: 'loading' | 'success' | 'error'; title: string; msg: string }>({ open: false, type: 'loading', title: '', msg: '' });

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — mesmo
  // padrão usado em /admin/operacional/relatorios e /admin/operacional/frota.
  // Filtra a Lista e Divergências; também define/trava a empresa de um
  // checklist novo quando o usuário só tem acesso a uma.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [filtroEmpresaId, setFiltroEmpresaId] = useState<number | null>(null);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresaId(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  const [view, setView] = useState<'lista' | 'editor' | 'divergencias'>('lista');
  const [abrindoAutomatico, setAbrindoAutomatico] = useState(false);
  const [sincronizandoP2s, setSincronizandoP2s] = useState(false);

  // Catálogo (equipamentos/categorias) — usado nos modais de item e no modelo padrão
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [equipamentos, setEquipamentos] = useState<EquipamentoLeve[]>([]);
  const [gatilhosAcessorios, setGatilhosAcessorios] = useState<GatilhoAcessorio[]>([]);
  // Mapa nome (normalizado) → local padrão, carregado de eventos_feiras — usado para
  // preencher "Local do Evento" automaticamente a partir do Evento/Feira informado.
  const [mapaLocaisEventos, setMapaLocaisEventos] = useState<Record<string, string>>({});

  // ------------------------------------------------------------------------
  // Estado: view Lista
  // ------------------------------------------------------------------------
  const [checklists, setChecklists] = useState<ChecklistGridRow[]>([]);
  const [listaLoading, setListaLoading] = useState(false);
  const [busca, setBusca] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [pagina, setPagina] = useState(0);
  const [totalRegistros, setTotalRegistros] = useState(0);
  const [refreshLista, setRefreshLista] = useState(0);

  // ------------------------------------------------------------------------
  // Estado: view Divergências
  // ------------------------------------------------------------------------
  const [divergencias, setDivergencias] = useState<DivergenciaRow[]>([]);
  const [divergenciasLoading, setDivergenciasLoading] = useState(false);
  const [filtroTipoDivergencia, setFiltroTipoDivergencia] = useState<'' | TipoDivergencia>('');
  const [paginaDivergencias, setPaginaDivergencias] = useState(0);
  const [totalDivergencias, setTotalDivergencias] = useState(0);
  // Contador exibido no botão "⚠️ Divergências" da lista — toda linha em
  // checklist_divergencias é uma divergência em aberto (as resolvidas são
  // removidas de lá ao salvar), então a contagem total já é a de "ativas".
  const [totalDivergenciasAbertas, setTotalDivergenciasAbertas] = useState(0);
  const [imprimindoDivergencias, setImprimindoDivergencias] = useState(false);
  const [divergenciasImpressao, setDivergenciasImpressao] = useState<DivergenciaRow[]>([]);

  const [modalNovo, setModalNovo] = useState(false);
  const [modalConferencia, setModalConferencia] = useState(false);
  const [camposManuais, setCamposManuais] = useState({ evento_feira: '', cliente: '', local: '', periodo_inicio: '', periodo_fim: '', data_entrega: '' });
  const [criando, setCriando] = useState(false);

  // Empresa do checklist sendo criado — derivada automaticamente da Ficha de
  // Reserva do evento vinculado (ver selecionarEvento), ou escolhida na mão
  // quando não há evento (sempre obrigatória, ver criarChecklist).
  const [checklistEmpresaId, setChecklistEmpresaId] = useState<number | null>(null);

  // Busca de evento/feira cadastrado (tabela eventos_feiras, única fonte de dados
  // usada para vincular um checklist a um evento — sem relação com fichas de locação).
  const [resultadosEvento, setResultadosEvento] = useState<EventoFeiraBusca[]>([]);
  const [buscandoEvento, setBuscandoEvento] = useState(false);
  const [eventoSelecionado, setEventoSelecionado] = useState<EventoFeiraBusca | null>(null);
  const [nonceEvento, setNonceEvento] = useState(0);

  // Modal: modelo padrão
  const [modalModelo, setModalModelo] = useState(false);
  const [modeloItens, setModeloItens] = useState<ModeloItem[]>([]);
  const [modeloLoading, setModeloLoading] = useState(false);
  const [novoModelo, setNovoModelo] = useState({ modo: 'livre' as 'catalogo' | 'livre', categoriaId: '', equipamentoId: '', descricaoLivre: '', observacaoCatalogo: '', qtdPadrao: '' });

  // ------------------------------------------------------------------------
  // Estado: view Editor
  // ------------------------------------------------------------------------
  const [checklistAtual, setChecklistAtual] = useState<ChecklistHeader>(cabecalhoVazio);
  // Evento corporativo (2026-12-16): técnicos, carregadores, descarga e inauguração das fichas do evento
  const [corpEvento, setCorpEvento] = useState<CorporativoExpedicao[]>([]);
  useEffect(() => {
    if (view !== 'editor' || !accessToken || !checklistAtual.evento_feira) { setCorpEvento([]); return; }
    let vivo = true;
    corporativoDoEventoAction({ evento_nome: checklistAtual.evento_feira, evento_p2s_oid: checklistAtual.evento_p2s_oid }, accessToken)
      .then(r => { if (vivo) setCorpEvento(r.ok ? (r.info || []) : []); });
    return () => { vivo = false; };
  }, [view, accessToken, checklistAtual.evento_feira, checklistAtual.evento_p2s_oid]);
  const [itens, setItens] = useState<ChecklistItem[]>([]);
  // Snapshot dos itens tal como estão gravados no banco (última leitura/gravação) —
  // usado para calcular, na hora de salvar, a variação de "Em Locação" no estoque
  // (o que mudou de saida_ok/retorno_ok desde a última vez), não o estado local editado.
  const [itensOriginais, setItensOriginais] = useState<ChecklistItem[]>([]);
  const [itensRemovidos, setItensRemovidos] = useState<string[]>([]);
  const [salvando, setSalvando] = useState(false);

  const [agruparPor, setAgruparPor] = useState<'CATEGORIA' | 'LOCAL'>('CATEGORIA');
  const [localNovoItem, setLocalNovoItem] = useState<string | null>(null);
  // OS escolhida para o item adicionado à mão (+ Item / acessórios): com ela o
  // item leva o produto do equipamento e, ao salvar a conferência, entra na
  // ficha de locação como extra — só controle de saída/retorno, sem valor.
  const [osNovoItem, setOsNovoItem] = useState('');
  const [modalAddItem, setModalAddItem] = useState<{ open: boolean; modo: 'catalogo' | 'livre'; categoriaId: string; equipamentoId: string; descricaoLivre: string; observacaoCatalogo: string; qtdPrevista: string; extra: boolean }>({
    open: false, modo: 'livre', categoriaId: '', equipamentoId: '', descricaoLivre: '', observacaoCatalogo: '', qtdPrevista: '', extra: false,
  });

  // Modal: sugestão de acessórios (gatilhos_acessorios) ao adicionar um item do catálogo
  const [modalSugestaoAcessorios, setModalSugestaoAcessorios] = useState<{
    open: boolean;
    itemPrincipal: { secao: string; equipamentoId: string; descricao: string; qtd: string; extra: boolean } | null;
    acessorios: AcessorioSugerido[];
    // true = sugestão depois de "Importar Itens das OS's": os itens já entraram,
    // a modal só oferece os acessórios dos que estão ligados a um equipamento.
    posImportacao?: boolean;
  }>({ open: false, itemPrincipal: null, acessorios: [] });

  // Modal: Importar Itens das OS's (fichas_reserva.itens do evento do checklist)
  const [modalImportarOS, setModalImportarOS] = useState(false);
  // Conferência peça a peça por QR (ConferenciaQR.tsx)
  const [modalQR, setModalQR] = useState(false);
  const [importandoOS, setImportandoOS] = useState(false);
  const [itensImportadosOS, setItensImportadosOS] = useState<ItemImportadoOS[]>([]);
  const [modoConsolidadoOS, setModoConsolidadoOS] = useState(false);
  // "Memória" de categoria por descrição de item (checklist_item_categoria_aprendida)
  // — aprendida a cada importação confirmada, usada pra pré-selecionar a
  // categoria certa da próxima vez que o mesmo texto de item aparecer.
  const [categoriaAprendidaPorDescricao, setCategoriaAprendidaPorDescricao] = useState<Record<string, string>>({});

  // 1. Carregar Catálogo (equipamentos/categorias/eventos/gatilhos) após o acesso ser liberado
  useEffect(() => {
    if (authLoading || acessoNegado) return;
    (async () => {
      const [resCat, resEq, resEventos, resGatilhos, resCategoriaAprendida] = await Promise.all([
        supabase.from('categorias').select('*').order('nome', { ascending: true }),
        supabase.from('equipamentos').select('*').order('nome', { ascending: true }),
        supabase.from('eventos_feiras').select('nome, local').not('local', 'is', null),
        supabase.from('gatilhos_acessorios').select('id, acessorio_id, acessorio_categoria_id, categoria_alvo_id, equipamento_alvo_id'),
        supabase.from('checklist_item_categoria_aprendida').select('descricao, categoria_id'),
      ]);
      if (resCat.data) setCategorias(resCat.data);
      if (resEq.data) setEquipamentos(resEq.data);
      if (resGatilhos.data) setGatilhosAcessorios(resGatilhos.data);
      if (resEventos.data) {
        const mapa: Record<string, string> = {};
        resEventos.data.forEach((ev: { nome: string; local: string | null }) => {
          const chave = normalizarNomeEvento(ev.nome);
          if (ev.local && !mapa[chave]) mapa[chave] = ev.local;
        });
        setMapaLocaisEventos(mapa);
      }
      if (resCategoriaAprendida.data) {
        const mapa: Record<string, string> = {};
        resCategoriaAprendida.data.forEach((r: { descricao: string; categoria_id: string | null }) => {
          if (r.categoria_id) mapa[r.descricao] = r.categoria_id;
        });
        setCategoriaAprendidaPorDescricao(mapa);
      }
    })();
  }, [authLoading, acessoNegado]);

  // 2. Carregar Lista de Checklists
  useEffect(() => {
    if (authLoading || acessoNegado || view !== 'lista') return;

    const handle = setTimeout(async () => {
      setListaLoading(true);

      // Fixados (fixado_em preenchido) sempre no topo, mais recentes primeiro.
      // Se a coluna ainda não existir no banco (SQL não rodado), refaz sem
      // ela — a lista continua funcionando, só sem a opção de fixar.
      const montarQuery = (comFixado: boolean) => {
        let q = supabase
          .from('checklists')
          .select(`id, numero, evento_feira, cliente, local, periodo_inicio, periodo_fim, status, created_at${comFixado ? ', fixado_em' : ''}`, { count: 'exact' });
        if (comFixado) q = q.order('fixado_em', { ascending: false, nullsFirst: false });
        q = q.order('created_at', { ascending: false });
        if (filtroStatus) q = q.eq('status', filtroStatus);
        if (filtroEmpresaId) q = q.eq('empresa_id', filtroEmpresaId);
        if (busca.trim()) {
          const termo = `%${busca.trim()}%`;
          q = q.or(`cliente.ilike.${termo},evento_feira.ilike.${termo},local.ilike.${termo}`);
        }
        // Filtro de status deixa todo mundo com o mesmo status — pagina direto no banco.
        if (filtroStatus) q = q.range(pagina * TAMANHO_PAGINA, pagina * TAMANHO_PAGINA + TAMANHO_PAGINA - 1);
        return q;
      };
      let resultado = await montarQuery(true);
      if (resultado.error && /fixado_em/.test(resultado.error.message)) resultado = await montarQuery(false);

      if (filtroStatus) {
        const { data, error, count } = resultado;
        if (!error) {
          setChecklists((data || []) as unknown as ChecklistGridRow[]);
          setTotalRegistros(count || 0);
        }
      } else {
        // Sem filtro de status: finalizados vão pro final da fila, então a
        // ordenação não dá pra fazer só com .order() do banco (misturaria
        // RASCUNHO e SAÍDA_CONFERIDA por status em vez de por recência).
        // Busca tudo que bate com a busca textual e pagina no cliente depois
        // de reordenar: fixados primeiro (mesmo se finalizados — foi uma
        // escolha explícita de alguém), depois ativos e por último
        // finalizados, cada grupo do mais recente pro mais antigo.
        const { data, error, count } = resultado;
        if (!error) {
          const ordenados = [...((data || []) as unknown as ChecklistGridRow[])].sort((a, b) => {
            const aFixado = a.fixado_em ? 0 : 1;
            const bFixado = b.fixado_em ? 0 : 1;
            if (aFixado !== bFixado) return aFixado - bFixado;
            if (a.fixado_em && b.fixado_em) return new Date(b.fixado_em).getTime() - new Date(a.fixado_em).getTime();
            const aFinalizado = a.status === 'FINALIZADO' ? 1 : 0;
            const bFinalizado = b.status === 'FINALIZADO' ? 1 : 0;
            if (aFinalizado !== bFinalizado) return aFinalizado - bFinalizado;
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
          });
          setTotalRegistros(count ?? ordenados.length);
          setChecklists(ordenados.slice(pagina * TAMANHO_PAGINA, pagina * TAMANHO_PAGINA + TAMANHO_PAGINA));
        }
      }
      setListaLoading(false);
    }, 300);

    return () => clearTimeout(handle);
  }, [authLoading, acessoNegado, view, pagina, filtroStatus, filtroEmpresaId, busca, refreshLista]);

  // checklist_divergencias não tem empresa_id própria — resolve os ids de
  // checklists da empresa escolhida e filtra por checklist_id (mesma ideia
  // usada pros checklists de veículo em /admin/operacional/frota).
  const idsChecklistsDaEmpresa = async (empresaId: number): Promise<string[]> => {
    const { data } = await supabase.from('checklists').select('id').eq('empresa_id', empresaId);
    return (data || []).map(c => c.id);
  };

  // 2b. Carregar Lista de Divergências
  useEffect(() => {
    if (authLoading || acessoNegado || view !== 'divergencias') return;

    (async () => {
      setDivergenciasLoading(true);

      let idsEscopo: string[] | null = null;
      if (filtroEmpresaId) {
        idsEscopo = await idsChecklistsDaEmpresa(filtroEmpresaId);
        if (idsEscopo.length === 0) {
          setDivergencias([]);
          setTotalDivergencias(0);
          setDivergenciasLoading(false);
          return;
        }
      }

      let query = supabase
        .from('checklist_divergencias')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(paginaDivergencias * TAMANHO_PAGINA, paginaDivergencias * TAMANHO_PAGINA + TAMANHO_PAGINA - 1);

      if (filtroTipoDivergencia) query = query.eq('tipo', filtroTipoDivergencia);
      if (idsEscopo) query = query.in('checklist_id', idsEscopo);

      const { data, error, count } = await query;
      if (!error) {
        setDivergencias(data || []);
        setTotalDivergencias(count || 0);
      }
      setDivergenciasLoading(false);
    })();
  }, [authLoading, acessoNegado, view, paginaDivergencias, filtroTipoDivergencia, filtroEmpresaId]);

  // 2c. Contagem de divergências para o badge do botão "⚠️ Divergências" na lista
  useEffect(() => {
    if (authLoading || acessoNegado || view !== 'lista') return;
    (async () => {
      let query = supabase.from('checklist_divergencias').select('id', { count: 'exact', head: true });
      if (filtroEmpresaId) {
        const ids = await idsChecklistsDaEmpresa(filtroEmpresaId);
        if (ids.length === 0) { setTotalDivergenciasAbertas(0); return; }
        query = query.in('checklist_id', ids);
      }
      const { count } = await query;
      setTotalDivergenciasAbertas(count || 0);
    })();
  }, [authLoading, acessoNegado, view, refreshLista, filtroEmpresaId]);

  // ------------------------------------------------------------------------
  // Catálogo agrupado por categoria (para os selects de "Do catálogo")
  // ------------------------------------------------------------------------
  const equipamentosAtivos = useMemo(() => equipamentos.filter(e => e.ativo), [equipamentos]);
  const osDoSistemaNoChecklist = useMemo(() => [...new Set(itens.flatMap(i => tokensOsSistema(i.os_numero)))].sort(), [itens]);
  const produtoDoEquipamento = (equipamentoId: string | null | undefined) => (equipamentoId ? equipamentos.find(e => e.id === equipamentoId)?.produto_id ?? null : null);
  // Vínculo do item adicionado à mão com a OS escolhida. Só vale com produto
  // (é por ele que a ficha de locação conta saída e retorno); sem produto o
  // item fica só no checklist.
  const vinculoOsNovoItem = (equipamentoId: string | null) => {
    const produtoId = osNovoItem ? produtoDoEquipamento(equipamentoId) : null;
    return produtoId ? { os_numero: osNovoItem, produto_id: produtoId } : { os_numero: null, produto_id: null };
  };
  // "Vincular à OS" das janelas de + Item e de acessórios. equipamentoIds = os
  // itens que vão entrar (para avisar quem não tem produto ligado); null = item livre.
  const seletorOsNovoItem = (equipamentoIds: (string | null)[] | null) => {
    if (!osDoSistemaNoChecklist.length) return null;
    const semProduto = (equipamentoIds || []).filter(id => id && !produtoDoEquipamento(id)).map(id => equipamentos.find(e => e.id === id)?.nome || '');
    return (
      <div className="border border-line rounded-lg p-3 bg-surface-alt space-y-1">
        <label className="block text-[10px] font-semibold text-muted uppercase">Vincular à OS (ficha de locação)</label>
        {equipamentoIds === null ? (
          <p className="text-[10px] text-subtle">Item livre não tem produto: fica só neste checklist. Para ir à ficha de locação e ao comprovante, use <strong>Do Catálogo</strong>.</p>
        ) : (
          <>
            <select className="w-full p-2 border border-line-strong rounded-lg outline-none focus:border-accent text-sm bg-white" value={osNovoItem} onChange={e => setOsNovoItem(e.target.value)}>
              <option value="">Nenhuma — só neste checklist</option>
              {osDoSistemaNoChecklist.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
            <p className="text-[10px] text-subtle">{osNovoItem
              ? <>Com a saída conferida e o checklist salvo, entra na ficha de locação da {osNovoItem} como <strong>extra</strong> — só controle de saída e retorno, <strong>sem valor</strong> — e sai no comprovante de entrega e de devolução.</>
              : <>Sem OS, aparece só neste checklist (não vai para a ficha de locação nem para o comprovante).</>}</p>
            {osNovoItem && semProduto.length > 0 && (
              <p className="text-[10px] text-amber-700 font-semibold">Sem produto ligado (Controle de Estoque → Ligar a Produtos), fica só no checklist: {semProduto.join(', ')}.</p>
            )}
          </>
        )}
      </div>
    );
  };

  // Local padrão cadastrado em eventos_feiras para um nome de evento/feira, se houver.
  const buscarLocalPadrao = (nomeEvento: string): string | undefined =>
    nomeEvento.trim() ? mapaLocaisEventos[normalizarNomeEvento(nomeEvento)] : undefined;

  // ------------------------------------------------------------------------
  // BUSCA DE EVENTO/FEIRA (tabela eventos_feiras — única fonte, sem relação
  // com fichas de locação) para vincular ao criar um novo checklist.
  // ------------------------------------------------------------------------
  useEffect(() => {
    if (!modalNovo) return;

    const handle = setTimeout(async () => {
      if (eventoSelecionado) {
        setResultadosEvento([]);
        return;
      }
      setBuscandoEvento(true);

      const hojeISO = new Date().toISOString().slice(0, 10);
      let query = supabase
        .from('eventos_feiras')
        .select('nome, local, data_inicial, data_final, p2s_oid')
        .gte('data_inicial', hojeISO)
        .order('data_inicial', { ascending: true, nullsFirst: false })
        .limit(20);

      const termoBusca = camposManuais.evento_feira.trim();
      if (termoBusca.length >= 2) query = query.ilike('nome', `%${termoBusca}%`);

      const { data, error } = await query;
      setResultadosEvento(error ? [] : (data || []));
      setBuscandoEvento(false);
    }, 300);
    return () => clearTimeout(handle);
  }, [camposManuais.evento_feira, modalNovo, eventoSelecionado, nonceEvento]);

  // Sincroniza Fichas de Reserva e Eventos/Feiras num clique só — são as duas
  // fontes que alimentam esta tela (evento do checklist e "Importar das
  // OS's"), reaproveita as mesmas Server Actions das telas de origem
  // (app/admin/locacoes/fichas-reserva e app/admin/comercial/eventos-feiras).
  // Sequencial, não em paralelo, pra não sobrecarregar o servidor
  // on-premise da P2S com duas sincronizações simultâneas.
  const sincronizarFichasEEventos = async () => {
    setSincronizandoP2s(true);
    setDialog({ open: true, type: 'loading', title: 'Sincronizando...', msg: 'Buscando Fichas de Reserva e Eventos/Feiras direto do PrimeStart.' });
    try {
      const resFichas = await sincronizarFichasReservaP2sAction({}, accessToken);
      if (!resFichas.ok) {
        setDialog({ open: true, type: 'error', title: 'Falha ao sincronizar Fichas de Reserva', msg: resFichas.erro || 'Erro desconhecido.' });
        return;
      }

      const resEventos = await sincronizarEventosFeirasP2sAction({}, accessToken);
      if (!resEventos.ok) {
        setDialog({ open: true, type: 'error', title: 'Falha ao sincronizar Eventos/Feiras', msg: resEventos.erro || 'Erro desconhecido.' });
        return;
      }

      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: 'SINCRONIZOU FICHAS DE RESERVA + EVENTOS/FEIRAS VIA API (P2S) — EXPEDIÇÃO',
        setor: 'OPERACIONAL',
        equipamento_nome: `${resFichas.info.processados} ficha(s), ${resEventos.info.processados} evento(s)`,
      });
      setDialog({
        open: true, type: 'success', title: 'Sincronizado',
        msg: `${resFichas.info.processados} ficha(s) de reserva e ${resEventos.info.processados} evento(s)/feira(s) sincronizados direto do PrimeStart.`,
      });
    } finally {
      setSincronizandoP2s(false);
    }
  };

  const abrirModalNovo = () => {
    setModalNovo(true);
    setEventoSelecionado(null);
    setResultadosEvento([]);
    setNonceEvento(v => v + 1);
    setCamposManuais({ evento_feira: '', cliente: '', local: '', periodo_inicio: '', periodo_fim: '', data_entrega: '' });
    // Só uma empresa disponível pro usuário: já nasce travado nela. Senão,
    // fica em branco até vincular um evento (deriva sozinho) ou o usuário
    // escolher na mão.
    setChecklistEmpresaId(empresasCatalogoVisivel.length === 1 ? empresasCatalogoVisivel[0].id : null);
  };

  // "OS para separar" → abre o Novo Checklist já com o evento (e a empresa) da ficha
  const criarChecklistDaOs = (os: OsSeparar) => {
    abrirModalNovo();
    setChecklistEmpresaId(os.empresa_id);
    if (os.evento) selecionarEvento(os.evento);
    else setCamposManuais(prev => ({ ...prev, evento_feira: os.cliente, local: os.local || '', periodo_inicio: os.inicio, periodo_fim: os.fim }));
  };

  const selecionarEvento = (ev: EventoFeiraBusca) => {
    setEventoSelecionado(ev);
    setResultadosEvento([]);
    setCamposManuais(prev => ({
      ...prev,
      evento_feira: ev.nome,
      cliente: ev.local || prev.cliente,
      periodo_inicio: ev.data_inicial || '',
      periodo_fim: ev.data_final || '',
    }));

    // Join só para completar Endereço e Data de Entrega: fichas de locação já têm
    // esses dois campos preenchidos por evento, mas o checklist não fica vinculado
    // a nenhuma ficha específica — é só uma leitura pontual dos dados mais comuns.
    // Um mesmo nome de evento pode se repetir com data corrigida/alterada na ficha
    // (diferente do que está em eventos_feiras) — por isso o mesmo corte de "ainda
    // não passou" (data_inicial >= hoje) é aplicado aqui, e o período do checklist
    // passa a considerar a data_inicial/data_final da própria ficha.
    (async () => {
      // 1) Fichas do sistema (P2S importadas + daqui) — o que vale depois da virada (2026-11-23)
      const doSistema = await dadosEventoParaChecklistAction({ evento_nome: ev.nome, evento_p2s_oid: ev.p2s_oid }, accessToken);
      if (doSistema.ok && doSistema.info) {
        const d = doSistema.info;
        setCamposManuais(prev => ({
          ...prev,
          local: d.endereco || prev.local,
          data_entrega: d.dataEntrega || prev.data_entrega,
          periodo_inicio: d.inicio || prev.periodo_inicio,
          periodo_fim: d.fim || prev.periodo_fim,
        }));
        if (d.empresaId != null) setChecklistEmpresaId(d.empresaId);
        return;
      }
      // 2) Reserva: espelho antigo do P2S (fichas_reserva), enquanto ele existir
      const hojeISO = new Date().toISOString().slice(0, 10);
      let query = supabase
        .from('fichas_reserva')
        .select('endereco_entrega, endereco_estande, data_entrega, data_inicial, data_final, empresa_id')
        .ilike('evento_feira', ev.nome)
        .gte('data_inicial', hojeISO);
      // eventos_feiras é catálogo compartilhado entre empresas (sem RLS) — um
      // mesmo nome de evento pode ter fichas de Rentech E AlfaLight. Restringe
      // às empresas que o usuário pode enxergar para não detectar/gravar uma
      // empresa fora do que ele tem permissão de escolher no select abaixo.
      if (empresasPermitidas !== null) query = query.in('empresa_id', empresasPermitidas);
      const { data } = await query
        .order('data_inicial', { ascending: true })
        .limit(10);

      if (!data || data.length === 0) return;

      const endereco = data.map(f => f.endereco_entrega || f.endereco_estande).find(v => v);
      const dataEntrega = data.map(f => f.data_entrega).find(v => v);
      const primeira = data[0];

      setCamposManuais(prev => ({
        ...prev,
        local: endereco || prev.local,
        data_entrega: dataEntrega || prev.data_entrega,
        periodo_inicio: primeira.data_inicial || prev.periodo_inicio,
        periodo_fim: primeira.data_final || prev.periodo_fim,
      }));

      // Empresa do checklist = empresa (centro) da Ficha de Reserva do evento —
      // mesma lógica do backfill em sql/checklists_expedicao_empresa_id.sql.
      const empresaDetectada = data.map(f => f.empresa_id).find(v => v != null);
      if (empresaDetectada != null) setChecklistEmpresaId(empresaDetectada);
    })();
  };

  // ------------------------------------------------------------------------
  // CRIAR CHECKLIST (header + cópia do modelo padrão de itens)
  // ------------------------------------------------------------------------
  const criarChecklist = async () => {
    if (!camposManuais.cliente.trim() && !camposManuais.evento_feira.trim()) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'Informe ao menos o Local do Evento ou o Evento/Feira.' });
      return;
    }
    if (!checklistEmpresaId) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'Selecione a empresa (Rentech/AlfaLight) deste checklist.' });
      return;
    }

    setCriando(true);

    const payloadHeader = {
      evento_feira: camposManuais.evento_feira || null,
      cliente: camposManuais.cliente || null,
      local: camposManuais.local || null,
      periodo_inicio: dataOuNulo(camposManuais.periodo_inicio),
      periodo_fim: dataOuNulo(camposManuais.periodo_fim),
      data_entrega: camposManuais.data_entrega || null,
      status: 'RASCUNHO',
      created_by: usuarioAtual,
      evento_p2s_oid: eventoSelecionado?.p2s_oid || null,
      empresa_id: checklistEmpresaId,
    };

    const { data: header, error: erroHeader } = await supabase.from('checklists').insert([payloadHeader]).select().single();
    if (erroHeader || !header) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: erroHeader?.message || 'Falha ao criar checklist.' });
      setCriando(false);
      return;
    }

    const { data: modelo } = await supabase.from('checklist_modelo_itens').select('*').eq('ativo', true).order('ordem', { ascending: true });

    let itensCriados: ChecklistItem[] = [];
    if (modelo && modelo.length > 0) {
      const payloadItens = modelo.map((m: ModeloItem) => ({
        checklist_id: header.id,
        ordem: m.ordem,
        secao: m.secao,
        equipamento_id: m.equipamento_id,
        descricao: m.descricao,
        qtd_prevista: m.qtd_padrao,
      }));
      const { data: itensInseridos, error: erroItens } = await supabase.from('checklist_itens').insert(payloadItens).select();
      if (erroItens) {
        setDialog({ open: true, type: 'error', title: 'Erro', msg: `Checklist criado, mas falhou ao copiar itens do modelo: ${erroItens.message}` });
      }
      itensCriados = itensInseridos || [];
    }

    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: 'CRIOU CHECKLIST DE CARGA',
      setor: 'OPERACIONAL',
      equipamento_nome: `${gerarNumeroExibicao(header.numero)} — ${header.evento_feira || header.cliente || ''}`,
    });

    setChecklistAtual({
      id: header.id, numero: header.numero,
      evento_feira: header.evento_feira || '', cliente: header.cliente || '', local: header.local || '',
      periodo_inicio: header.periodo_inicio || '', periodo_fim: header.periodo_fim || '', data_entrega: header.data_entrega || '',
      observacoes: header.observacoes || '', responsavel_saida: header.responsavel_saida || '',
      responsavel_montagem: header.responsavel_montagem || '', responsavel_retorno: header.responsavel_retorno || '',
      status: header.status,
      evento_p2s_oid: header.evento_p2s_oid || null,
    });
    const itensIniciais = itensCriados.map(i => ({ ...i, qtd_prevista: i.qtd_prevista || '', extra: i.extra ?? false }));
    setItens(itensIniciais);
    setItensOriginais(itensIniciais);
    setItensRemovidos([]);
    setModalNovo(false);
    setView('editor');
    setCriando(false);
    router.replace(`/admin/estoque/expedicao?id=${header.id}`);
  };

  // ------------------------------------------------------------------------
  // ABRIR CHECKLIST EXISTENTE
  // ------------------------------------------------------------------------
  const abrirChecklist = async (id: number | string) => {
    const checklistId = typeof id === 'string' ? id : String(id);

    const [{ data: header, error: erroHeader }, { data: itensData, error: erroItens }] = await Promise.all([
      supabase.from('checklists').select('*').eq('id', checklistId).single(),
      supabase.from('checklist_itens').select('*').eq('checklist_id', checklistId).order('ordem', { ascending: true }),
    ]);

    if (erroHeader || !header) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: erroHeader?.message || 'Checklist não encontrado.' });
      return;
    }
    if (erroItens) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: erroItens.message });
    }

    setChecklistAtual({
      id: header.id, numero: header.numero,
      evento_feira: header.evento_feira || '', cliente: header.cliente || '', local: header.local || '',
      periodo_inicio: header.periodo_inicio || '', periodo_fim: header.periodo_fim || '', data_entrega: header.data_entrega || '',
      observacoes: header.observacoes || '', responsavel_saida: header.responsavel_saida || '',
      responsavel_montagem: header.responsavel_montagem || '', responsavel_retorno: header.responsavel_retorno || '',
      status: header.status,
      evento_p2s_oid: header.evento_p2s_oid || null,
    });
    const itensCarregados = (itensData || []).map((i: ChecklistItem) => ({ ...i, qtd_prevista: i.qtd_prevista || '', extra: i.extra ?? false }));
    setItens(itensCarregados);
    setItensOriginais(itensCarregados);
    setItensRemovidos([]);
    setView('editor');
  };

  const voltarParaLista = () => {
    setView('lista');
    setRefreshLista(v => v + 1);
  };

  // Busca todas as divergências (sem paginação, respeitando o filtro de tipo em
  // tela) para gerar o relatório impresso/PDF — a tabela na tela mostra só a
  // página atual, mas a impressão precisa do total.
  const imprimirDivergencias = async () => {
    setImprimindoDivergencias(true);

    let idsEscopoImpressao: string[] | null = null;
    if (filtroEmpresaId) {
      idsEscopoImpressao = await idsChecklistsDaEmpresa(filtroEmpresaId);
      if (idsEscopoImpressao.length === 0) {
        setImprimindoDivergencias(false);
        setDialog({ open: true, type: 'error', title: 'Nada para imprimir', msg: 'Não há divergências para exportar.' });
        return;
      }
    }

    let query = supabase.from('checklist_divergencias').select('*').order('created_at', { ascending: false });
    if (filtroTipoDivergencia) query = query.eq('tipo', filtroTipoDivergencia);
    if (idsEscopoImpressao) query = query.in('checklist_id', idsEscopoImpressao);
    const { data, error } = await query;

    setImprimindoDivergencias(false);

    if (error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: error.message });
      return;
    }
    if (!data || data.length === 0) {
      setDialog({ open: true, type: 'error', title: 'Nada para imprimir', msg: 'Não há divergências para exportar.' });
      return;
    }

    setDivergenciasImpressao(data);
    setTimeout(() => window.print(), 150);
  };

  // ------------------------------------------------------------------------
  // EDIÇÃO DE ITENS (estado local)
  // ------------------------------------------------------------------------
  const atualizarItem = (id: string, patch: Partial<ChecklistItem>) => {
    setItens(prev => prev.map(i => i.id === id ? { ...i, ...patch } : i));
  };

  // Extrai o número da qtd. prevista (ex: "02" -> 2). Quando não é numérica
  // (ex: "Lote", "Pacote"), retorna null e o campo fica para preenchimento manual.
  const qtdNumericaPrevista = (qtdPrevista: string): number | null => {
    const n = parseInt(qtdPrevista, 10);
    return Number.isNaN(n) ? null : n;
  };

  // Marcar "Saída"/"Retorno" já preenche a quantidade com o previsto — agiliza o
  // caso comum (saiu/voltou tudo); se faltou algo, o usuário ajusta o número na mão.
  // Desmarcar limpa a quantidade, já que ela deixou de estar confirmada.
  const alternarConferencia = (item: ChecklistItem, campo: 'saida' | 'retorno', checked: boolean) => {
    atualizarItem(item.id, campo === 'saida'
      ? { saida_ok: checked, saida_qtd: checked ? qtdNumericaPrevista(item.qtd_prevista) : null }
      : { retorno_ok: checked, retorno_qtd: checked ? qtdNumericaPrevista(item.qtd_prevista) : null });
  };

  // Itens de saída cuja quantidade real não bate com a prevista (ignora itens sem
  // qtd. prevista numérica ou ainda sem saída conferida — nada para comparar).
  const itensDivergentesSaida = (lista: ChecklistItem[]): ChecklistItem[] =>
    lista.filter(i => {
      const previsto = qtdNumericaPrevista(i.qtd_prevista);
      return previsto !== null && i.saida_qtd !== null && i.saida_qtd !== previsto;
    });

  // Itens de retorno cuja quantidade real não bate com o que saiu.
  const itensDivergentesRetorno = (lista: ChecklistItem[]): ChecklistItem[] =>
    lista.filter(i => i.saida_qtd !== null && i.retorno_qtd !== null && i.retorno_qtd !== i.saida_qtd);

  // Quanto um item contribui para "Em Locação" no estoque agora: só conta enquanto
  // a Saída está conferida e o Retorno ainda não — depois do retorno, a peça volta
  // a ficar disponível. Sem quantidade real informada, assume 1 unidade.
  const contribuicaoEmLocacao = (item?: Pick<ChecklistItem, 'saida_ok' | 'retorno_ok' | 'saida_qtd'>): number => {
    if (!item || !item.saida_ok || item.retorno_ok) return 0;
    return item.saida_qtd && item.saida_qtd > 0 ? item.saida_qtd : 1;
  };

  const removerItem = (item: ChecklistItem) => {
    setItens(prev => prev.filter(i => i.id !== item.id));
    if (!ehItemNovo(item.id)) setItensRemovidos(prev => [...prev, item.id]);
  };

  // Agrupar por categoria (padrão) ou por local (sala/estande da OS)
  const temLocais = itens.some(i => i.local);
  const porLocal = agruparPor === 'LOCAL' && temLocais;
  const itensPorSecao = useMemo(() => {
    const mapa = new Map<string, ChecklistItem[]>();
    const ordenados = [...itens].sort((a, b) => a.ordem - b.ordem);
    if (porLocal) {
      // locais na ordem em que aparecem; GERAL/sem local no fim; dentro do local, por categoria
      const chave = (i: ChecklistItem) => (i.local ? `LOCAL: ${i.local}` : 'SEM LOCAL');
      ordenados.sort((a, b) => (a.local ? 0 : 1) - (b.local ? 0 : 1) || a.secao.localeCompare(b.secao, 'pt-BR'));
      [...itens].sort((a, b) => a.ordem - b.ordem).forEach(i => { if (i.local && !mapa.has(chave(i))) mapa.set(chave(i), []); });
      ordenados.forEach(i => { if (!mapa.has(chave(i))) mapa.set(chave(i), []); mapa.get(chave(i))!.push(i); });
      return Array.from(mapa.entries()).filter(([, l]) => l.length);
    }
    ordenados.forEach(i => {
      if (!mapa.has(i.secao)) mapa.set(i.secao, []);
      mapa.get(i.secao)!.push(i);
    });
    return Array.from(mapa.entries());
  }, [itens, porLocal]);

  // Some itens acabam duplicados (mesmo item adicionado mais de uma vez, ou
  // importado de várias OS's do evento) — "Unificar Duplicados" junta as linhas
  // iguais (mesma seção + mesmo equipamento do catálogo, ou mesma descrição para
  // itens livres) numa só, somando as quantidades.
  const unificarItensDuplicados = () => {
    // Inclui o flag "extra" na chave: uma linha normal e uma linha extra do mesmo
    // equipamento não devem se fundir (é exatamente a separação que o usuário quer manter).
    // ...e o local (sala/estande): o mesmo item em duas salas são duas montagens.
    const chaveGrupo = (i: ChecklistItem) => `${i.secao}::${i.equipamento_id || `LIVRE:${i.descricao.trim().toUpperCase()}`}::${i.extra ? 'EXTRA' : 'NORMAL'}::${i.local || ''}`;
    const grupos = new Map<string, ChecklistItem[]>();
    itens.forEach(i => {
      const chave = chaveGrupo(i);
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave)!.push(i);
    });

    let qtdUnificada = 0;
    const idsRemovidosNaUniao: string[] = [];
    const novaLista: ChecklistItem[] = [];

    grupos.forEach(grupo => {
      if (grupo.length === 1) {
        novaLista.push(grupo[0]);
        return;
      }
      qtdUnificada += grupo.length - 1;

      // Prefere manter um item já existente no banco (evita apagar+recriar à toa);
      // na ausência de um, mantém o primeiro da lista.
      const base = grupo.find(i => !ehItemNovo(i.id)) || grupo[0];

      const valoresPrevistos = grupo.map(i => qtdNumericaPrevista(i.qtd_prevista));
      const qtdPrevistaFinal = valoresPrevistos.every(v => v !== null)
        ? String(valoresPrevistos.reduce((soma: number, v) => soma + (v as number), 0))
        : base.qtd_prevista;

      const todosSaidaOk = grupo.every(i => i.saida_ok);
      const todosRetornoOk = grupo.every(i => i.retorno_ok);

      // Cada linha do grupo pode já trazer mais de uma OS (item importado no
      // modo Consolidado) — junta tudo numa lista sem repetir, senão unificar
      // duas linhas de OS's diferentes apagava o número de uma delas.
      const osNumerosUnificados = Array.from(new Set(
        grupo.flatMap(i => (i.os_numero || '').split(',').map(s => s.trim()).filter(Boolean))
      ));

      novaLista.push({
        ...base,
        qtd_prevista: qtdPrevistaFinal,
        saida_ok: todosSaidaOk,
        saida_qtd: todosSaidaOk ? grupo.reduce((soma, i) => soma + (i.saida_qtd || 0), 0) : null,
        retorno_ok: todosRetornoOk,
        retorno_qtd: todosRetornoOk ? grupo.reduce((soma, i) => soma + (i.retorno_qtd || 0), 0) : null,
        os_numero: osNumerosUnificados.length > 0 ? osNumerosUnificados.join(', ') : null,
      });

      grupo.forEach(i => {
        if (i.id !== base.id && !ehItemNovo(i.id)) idsRemovidosNaUniao.push(i.id);
      });
    });

    if (qtdUnificada === 0) {
      setDialog({ open: true, type: 'error', title: 'Nada para unificar', msg: 'Não há itens duplicados neste checklist.' });
      return;
    }

    setItens(novaLista.sort((a, b) => a.ordem - b.ordem));
    if (idsRemovidosNaUniao.length > 0) setItensRemovidos(prev => [...prev, ...idsRemovidosNaUniao]);

    setDialog({ open: true, type: 'success', title: 'Unificado', msg: `${qtdUnificada} item(ns) duplicado(s) unificado(s). Clique em "Salvar Checklist" para confirmar.` });
    setTimeout(() => setDialog(prev => ({ ...prev, open: false })), 2400);
  };

  // Ao clicar em "+ Item" numa seção já existente, tenta pré-selecionar a categoria
  // do catálogo com o mesmo nome, para o novo item continuar naquela seção.
  const abrirModalAddItem = (secaoPreSelecionada: string) => {
    // aberto de um grupo de local: o item novo vai para esse local
    const grupoLocal = porLocal && secaoPreSelecionada.startsWith('LOCAL: ') ? secaoPreSelecionada.slice(7) : null;
    setLocalNovoItem(grupoLocal);
    if (porLocal) secaoPreSelecionada = '';
    const categoriaCorrespondente = categorias.find(c => c.nome.toUpperCase() === secaoPreSelecionada.toUpperCase());
    // uma OS do sistema só no checklist: já vem escolhida
    setOsNovoItem(osDoSistemaNoChecklist.length === 1 ? osDoSistemaNoChecklist[0] : '');
    setModalAddItem({
      open: true,
      modo: categoriaCorrespondente ? 'catalogo' : 'livre',
      categoriaId: categoriaCorrespondente?.id || '',
      equipamentoId: '', descricaoLivre: '', observacaoCatalogo: '', qtdPrevista: '', extra: false,
    });
  };

  // Empilha novos itens no checklist, atribuindo ordem sequencial a partir do maior
  // valor atual — usado tanto para um item só quanto para item + acessórios juntos.
  const adicionarItensNaLista = (novosItens: Omit<ChecklistItem, 'id' | 'ordem'>[]) => {
    let ordemAtual = itens.length > 0 ? Math.max(...itens.map(i => i.ordem)) : 0;
    const itensCompletos: ChecklistItem[] = novosItens.map(i => {
      ordemAtual += 1;
      return { ...i, local: i.local ?? localNovoItem, id: gerarIdTemporario(), ordem: ordemAtual };
    });
    setItens(prev => [...prev, ...itensCompletos]);
  };

  // Acessórios cadastrados em Estoque > Gatilhos/Acessórios para o equipamento
  // escolhido — por vínculo direto (equipamento_alvo_id) ou por categoria inteira
  // (categoria_alvo_id), ex: toda TV sugere cabo HDMI, suporte e controle.
  const sugerirAcessorios = (equipamento: EquipamentoLeve): EquipamentoLeve[] => {
    // categoria_alvo_id vem do mesmo slug de categorias.id usado em equipamentos.categoria_id
    // (ver Estoque > Acessórios por Categoria) — normaliza como o Simulador de Videowall faz,
    // pra não perder o match por causa de maiúsculas/espaços.
    const limpar = (v: string | null) => (v || '').toLowerCase().trim();
    const categoriaAtual = limpar(equipamento.categoria_id);
    const idsSugeridos = new Set(
      gatilhosAcessorios
        .filter(g => g.equipamento_alvo_id === equipamento.id || (g.categoria_alvo_id && limpar(g.categoria_alvo_id) === categoriaAtual))
        .flatMap(g => {
          if (g.acessorio_categoria_id) {
            return equipamentosAtivos.filter(e => limpar(e.categoria_id) === limpar(g.acessorio_categoria_id)).map(e => e.id);
          }
          return g.acessorio_id ? [g.acessorio_id] : [];
        })
    );
    return equipamentosAtivos.filter(e => idsSugeridos.has(e.id) && e.id !== equipamento.id);
  };

  const modalAddItemFechado = { open: false, modo: 'livre' as const, categoriaId: '', equipamentoId: '', descricaoLivre: '', observacaoCatalogo: '', qtdPrevista: '', extra: false };

  // A seção do item nunca é digitada livremente: no modo "catálogo" ela vem da
  // categoria cadastrada do equipamento escolhido; no modo "livre" cai sempre em
  // DIVERSOS. Isso impede a criação de categorias/seções avulsas.
  const confirmarAddItem = () => {
    let descricao = '';
    let secao = SECAO_DIVERSOS;
    let equipamentoId: string | null = null;
    let equipamentoEscolhido: EquipamentoLeve | null = null;

    if (modalAddItem.modo === 'catalogo') {
      const equipamento = equipamentos.find(e => e.id === modalAddItem.equipamentoId);
      if (!equipamento) return;
      const categoria = categorias.find(c => c.id === equipamento.categoria_id);
      const observacao = modalAddItem.observacaoCatalogo.trim();
      descricao = observacao ? `${equipamento.nome} (${observacao})` : equipamento.nome;
      secao = categoria?.nome.toUpperCase() || SECAO_DIVERSOS;
      equipamentoId = equipamento.id;
      equipamentoEscolhido = equipamento;
    } else {
      descricao = modalAddItem.descricaoLivre.trim();
    }

    if (!descricao) return;

    // Se o equipamento escolhido tem acessórios sugeridos, pausa aqui e abre a
    // modal de confirmação em vez de inserir o item direto na lista.
    if (equipamentoEscolhido) {
      const sugestoes = sugerirAcessorios(equipamentoEscolhido);
      if (sugestoes.length > 0) {
        setModalSugestaoAcessorios({
          open: true,
          itemPrincipal: { secao, equipamentoId: equipamentoEscolhido.id, descricao, qtd: modalAddItem.qtdPrevista, extra: modalAddItem.extra },
          // Começa tudo desmarcado — evita inserir acessórios em massa por engano,
          // principalmente quando a sugestão vem de uma categoria inteira vinculada.
          acessorios: sugestoes.map(a => ({ id: a.id, nome: a.nome, categoriaId: a.categoria_id, selecionado: false, qtd: modalAddItem.qtdPrevista || '1' })),
        });
        setModalAddItem(modalAddItemFechado);
        return;
      }
    }

    adicionarItensNaLista([{
      secao, equipamento_id: equipamentoId, descricao, qtd_prevista: modalAddItem.qtdPrevista,
      saida_ok: false, saida_qtd: null, retorno_ok: false, retorno_qtd: null, extra: modalAddItem.extra,
      ...vinculoOsNovoItem(equipamentoId),
    }]);
    setModalAddItem(modalAddItemFechado);
  };

  const atualizarAcessorioSugerido = (id: string, patch: Partial<AcessorioSugerido>) => {
    setModalSugestaoAcessorios(prev => ({ ...prev, acessorios: prev.acessorios.map(a => a.id === id ? { ...a, ...patch } : a) }));
  };

  // Confirma o item principal (que já ficou pendente ao abrir esta modal) e, se
  // aceito, os acessórios marcados — cada um assumindo a categoria do próprio
  // acessório no catálogo (ou DIVERSOS, se ele não tiver uma).
  const confirmarSugestaoAcessorios = (incluirAcessorios: boolean) => {
    const principal = modalSugestaoAcessorios.itemPrincipal;
    // depois da importação da OS: os itens já estão na lista, entram só os acessórios marcados
    if (!principal && modalSugestaoAcessorios.posImportacao) {
      if (incluirAcessorios) {
        adicionarItensNaLista(modalSugestaoAcessorios.acessorios.filter(a => a.selecionado).map(a => ({
          secao: categorias.find(c => c.id === a.categoriaId)?.nome.toUpperCase() || SECAO_DIVERSOS,
          equipamento_id: a.id, descricao: a.nome, qtd_prevista: a.qtd,
          saida_ok: false, saida_qtd: null, retorno_ok: false, retorno_qtd: null, extra: false,
          ...vinculoOsNovoItem(a.id),
        })));
      }
      setModalSugestaoAcessorios({ open: false, itemPrincipal: null, acessorios: [] });
      return;
    }
    if (!principal) { setModalSugestaoAcessorios({ open: false, itemPrincipal: null, acessorios: [] }); return; }

    const novos: Omit<ChecklistItem, 'id' | 'ordem'>[] = [{
      secao: principal.secao, equipamento_id: principal.equipamentoId, descricao: principal.descricao,
      qtd_prevista: principal.qtd, saida_ok: false, saida_qtd: null, retorno_ok: false, retorno_qtd: null, extra: principal.extra,
      ...vinculoOsNovoItem(principal.equipamentoId),
    }];

    if (incluirAcessorios) {
      modalSugestaoAcessorios.acessorios.filter(a => a.selecionado).forEach(a => {
        const categoria = categorias.find(c => c.id === a.categoriaId);
        novos.push({
          secao: categoria?.nome.toUpperCase() || SECAO_DIVERSOS,
          equipamento_id: a.id,
          descricao: a.nome,
          qtd_prevista: a.qtd,
          // Acessório de um item extra também nasce marcado como extra (ex: cabo/suporte
          // das 3 TVs a mais também não fazem parte do pedido original).
          saida_ok: false, saida_qtd: null, retorno_ok: false, retorno_qtd: null, extra: principal.extra,
          ...vinculoOsNovoItem(a.id),
        });
      });
    }

    adicionarItensNaLista(novos);
    setModalSugestaoAcessorios({ open: false, itemPrincipal: null, acessorios: [] });
  };

  // ------------------------------------------------------------------------
  // IMPORTAR ITENS DAS OS's (fichas_reserva.itens, filtradas pelo evento do checklist)
  // ------------------------------------------------------------------------
  const abrirImportarOS = async () => {
    const evento = checklistAtual.evento_feira.trim();
    if (!evento) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'Preencha o Evento/Feira antes de importar itens das OS\'s.' });
      return;
    }

    setModalImportarOS(true);
    setImportandoOS(true);
    setItensImportadosOS([]);
    setModoConsolidadoOS(false);

    // 1) Fonte preferida (2026-11-17): fichas ESTRUTURADAS do evento
    // (locacao_fichas_reserva — importadas do P2S + criadas no sistema), só as
    // confirmadas, com produto e quantidade exatos. O texto livre de
    // fichas_reserva (abaixo) fica de reserva para fichas fora da janela.
    const estruturadas = await itensFichasDoEventoAction({ evento_nome: evento, evento_p2s_oid: checklistAtual.evento_p2s_oid }, accessToken);
    if (estruturadas.ok && estruturadas.info.linhas.length > 0) {
      const chavesExist = new Set<string>();
      itens.forEach(i => {
        const desc = i.descricao.trim().toUpperCase();
        (i.os_numero || '').split(',').map(s => s.trim()).filter(Boolean).forEach(os => chavesExist.add(`${desc}::${os}::${i.local || ''}`));
      });
      const linhasEstr: ItemImportadoOS[] = (estruturadas.info.linhas as any[]).map((l, idx) => {
        const descricaoUpper = up(l.descricao);
        const categoriaAprendida = categoriaAprendidaPorDescricao[descricaoUpper];
        const chave = `${descricaoUpper}::${l.ficha_numero}::${l.local || ''}`;
        return {
          key: `${l.ficha_numero}-${l.ordem ?? idx}`,
          ficha_numero: l.ficha_numero,
          ficha_cliente: l.ficha_cliente || '',
          descricao: descricaoUpper,
          qtd: String(l.qtd || ''),
          categoriaId: categoriaAprendida && categorias.some(c => c.id === categoriaAprendida) ? categoriaAprendida : '',
          selecionado: !chavesExist.has(chave),
          jaExiste: chavesExist.has(chave),
          produto_id: l.produto_id ?? null,
          local: l.local ?? null,
        };
      });
      setImportandoOS(false);
      setItensImportadosOS(linhasEstr);
      if (estruturadas.info.fichasNaoConfirmadas > 0) {
        setDialog({ open: true, type: 'error', title: 'Atenção — fichas não aprovadas', msg: `${estruturadas.info.fichasNaoConfirmadas} ficha(s) deste evento ainda estão em orçamento/enviadas e não entraram na lista.` });
      }
      return;
    }

    // 2) Reserva: texto livre do espelho antigo (fichas_reserva.itens)
    const { data, error } = await supabase
      .from('fichas_reserva')
      .select('numero, cliente, itens')
      .ilike('evento_feira', evento)
      .not('itens', 'is', null);

    setImportandoOS(false);

    if (error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: error.message });
      setModalImportarOS(false);
      return;
    }

    // Itens já presentes no checklist não vêm pré-marcados, pra evitar
    // reimportar a MESMA OS de novo — mas a checagem é por descrição + Nº da
    // OS (não só descrição): duas OS's diferentes do mesmo evento podem
    // pedir o mesmo material (ex.: "TV 55" em duas OS's distintas), e cada
    // uma é uma necessidade separada, não duplicata uma da outra. Um item
    // existente sem OS conhecida (adicionado manualmente, ou do modelo
    // padrão) nunca marca "já existe" pra um item importado — texto igual
    // por coincidência não é o mesmo pedido.
    const chavesAtuais = new Set<string>();
    itens.forEach(i => {
      const desc = i.descricao.trim().toUpperCase();
      (i.os_numero || '').split(',').map(s => s.trim()).filter(Boolean).forEach(os => chavesAtuais.add(`${desc}::${os}`));
    });
    const linhas: ItemImportadoOS[] = [];

    (data || []).forEach((ficha: { numero: string; cliente: string | null; itens: string | null }) => {
      if (!ficha.itens || !ficha.itens.trim()) return;
      dividirItensTexto(ficha.itens).forEach((linhaBruta, idx) => {
        const { qtd, descricao } = parseLinhaItemOS(linhaBruta);
        if (!descricao) return;
        const descricaoUpper = up(descricao);
        // Categoria já "aprendida" de uma importação anterior deste mesmo
        // texto de item — se existir, vem pré-selecionada em vez de cair em
        // DIVERSOS por padrão. Se a categoria aprendida foi excluída do
        // catálogo depois, o mapa não tem mais essa entrada e cai no padrão.
        const categoriaAprendida = categoriaAprendidaPorDescricao[descricaoUpper];
        const chave = `${descricaoUpper}::${ficha.numero}`;
        linhas.push({
          key: `${ficha.numero}-${idx}`,
          ficha_numero: ficha.numero,
          ficha_cliente: ficha.cliente || '',
          descricao: descricaoUpper,
          qtd,
          categoriaId: categoriaAprendida && categorias.some(c => c.id === categoriaAprendida) ? categoriaAprendida : '',
          selecionado: !chavesAtuais.has(chave),
          jaExiste: chavesAtuais.has(chave),
        });
      });
    });

    setItensImportadosOS(linhas);

    if (linhas.length === 0) {
      setDialog({ open: true, type: 'error', title: 'Nada encontrado', msg: `Nenhum item encontrado nas OS's do evento "${evento}".` });
      setModalImportarOS(false);
    }
  };

  const atualizarItemImportadoOS = (key: string, patch: Partial<ItemImportadoOS>) => {
    setItensImportadosOS(prev => prev.map(i => i.key === key ? { ...i, ...patch } : i));
  };

  const alternarTodosImportadosOS = (selecionar: boolean) => {
    setItensImportadosOS(prev => prev.map(i => ({ ...i, selecionado: selecionar })));
  };

  // Aplica a mesma categoria do catálogo a todas as linhas marcadas de uma vez —
  // evita ter que escolher item por item quando várias linhas são da mesma seção.
  const aplicarCategoriaSelecionadosOS = (categoriaId: string) => {
    setItensImportadosOS(prev => prev.map(i => i.selecionado ? { ...i, categoriaId } : i));
  };

  const itensImportadosPorOS = useMemo(() => {
    const mapa = new Map<string, ItemImportadoOS[]>();
    itensImportadosOS.forEach(i => {
      if (!mapa.has(i.ficha_numero)) mapa.set(i.ficha_numero, []);
      mapa.get(i.ficha_numero)!.push(i);
    });
    return Array.from(mapa.entries());
  }, [itensImportadosOS]);

  // Modo "Consolidado": agrupa linhas de OS's diferentes com a mesma descrição
  // num único item com a quantidade somada — facilita separar o material de uma
  // vez só, em vez de repetir a mesma peça uma vez por OS.
  const itensConsolidadosOS = useMemo(() => {
    const mapa = new Map<string, ItemConsolidadoOS & { qtdNumerica: number }>();
    itensImportadosOS.forEach(i => {
      const chave = i.descricao.trim().toUpperCase();
      if (!chave) return;
      const qtdNum = parseInt(i.qtd, 10);
      const existente = mapa.get(chave);
      if (!existente) {
        mapa.set(chave, {
          descricao: chave,
          qtdSomada: '',
          qtdNumerica: Number.isNaN(qtdNum) ? 0 : qtdNum,
          temQtdNaoNumerica: Number.isNaN(qtdNum),
          osNumeros: [i.ficha_numero],
          categoriaId: i.categoriaId,
          selecionado: i.selecionado,
          jaExiste: i.jaExiste,
        });
      } else {
        existente.qtdNumerica += Number.isNaN(qtdNum) ? 0 : qtdNum;
        if (Number.isNaN(qtdNum)) existente.temQtdNaoNumerica = true;
        if (!existente.osNumeros.includes(i.ficha_numero)) existente.osNumeros.push(i.ficha_numero);
        if (existente.categoriaId !== i.categoriaId) existente.categoriaId = '';
        existente.selecionado = existente.selecionado || i.selecionado;
        existente.jaExiste = existente.jaExiste && i.jaExiste;
      }
    });
    return Array.from(mapa.values()).map(v => ({
      descricao: v.descricao,
      qtdSomada: v.qtdNumerica > 0 ? String(v.qtdNumerica) : '',
      temQtdNaoNumerica: v.temQtdNaoNumerica,
      osNumeros: v.osNumeros,
      categoriaId: v.categoriaId,
      selecionado: v.selecionado,
      jaExiste: v.jaExiste,
    }));
  }, [itensImportadosOS]);

  // No modo Consolidado, marcar/trocar categoria de um grupo aplica em todas as
  // linhas originais com a mesma descrição — mantém tudo sincronizado se o usuário
  // voltar para o modo Individual.
  const alternarConsolidadoOS = (descricaoChave: string, checked: boolean) => {
    setItensImportadosOS(prev => prev.map(i => i.descricao.trim().toUpperCase() === descricaoChave ? { ...i, selecionado: checked } : i));
  };

  const aplicarCategoriaConsolidadoOS = (descricaoChave: string, categoriaId: string) => {
    setItensImportadosOS(prev => prev.map(i => i.descricao.trim().toUpperCase() === descricaoChave ? { ...i, categoriaId } : i));
  };

  // Itens importados não têm vínculo com um equipamento do catálogo (são texto
  // livre da OS), mas a seção pode ser uma categoria já cadastrada — escolhida na
  // revisão — ou, se nenhuma for escolhida, cai em DIVERSOS como um item livre.
  // No modo Consolidado, um item é criado por descrição (já com a soma das OS's);
  // no modo Individual, um item por linha de OS selecionada.
  const confirmarImportarOS = () => {
    const selecionados = modoConsolidadoOS
      ? itensConsolidadosOS.filter(c => c.selecionado).map(c => {
          // consolidado soma todos os locais; só mantém o local se for um só
          const locs = [...new Set(itensImportadosOS.filter(i => i.descricao.trim().toUpperCase() === c.descricao).map(i => i.local || ''))];
          return { descricao: c.descricao, qtd: c.qtdSomada, categoriaId: c.categoriaId, osNumero: c.osNumeros.join(', '), produtoId: itensImportadosOS.find(i => i.descricao.trim().toUpperCase() === c.descricao && i.produto_id)?.produto_id ?? null, local: locs.length === 1 && locs[0] ? locs[0] : null };
        })
      : itensImportadosOS.filter(i => i.selecionado && i.descricao.trim()).map(i => ({ descricao: i.descricao.trim(), qtd: i.qtd, categoriaId: i.categoriaId, osNumero: i.ficha_numero, produtoId: i.produto_id ?? null, local: i.local ?? null }));

    if (selecionados.length === 0) { setModalImportarOS(false); return; }

    let ordemAtual = itens.length > 0 ? Math.max(...itens.map(i => i.ordem)) : 0;
    // Produto da OS ligado a um equipamento do catálogo técnico: o item ganha o
    // vínculo (e a seção dele, se nenhuma foi escolhida) e os acessórios desse
    // equipamento são oferecidos logo depois.
    const equipamentoDoProduto = (produtoId: number | null | undefined) => (produtoId ? equipamentosAtivos.find(e => e.produto_id === produtoId) || null : null);
    const novos: ChecklistItem[] = selecionados.map(i => {
      ordemAtual += 1;
      const eqLigado = equipamentoDoProduto(i.produtoId);
      const categoria = categorias.find(c => c.id === (i.categoriaId || eqLigado?.categoria_id));
      return {
        id: gerarIdTemporario(),
        ordem: ordemAtual,
        secao: categoria?.nome.toUpperCase() || SECAO_DIVERSOS,
        equipamento_id: eqLigado?.id ?? null,
        descricao: i.descricao,
        qtd_prevista: i.qtd,
        saida_ok: false, saida_qtd: null, retorno_ok: false, retorno_qtd: null, extra: false,
        os_numero: i.osNumero || null,
        produto_id: i.produtoId,
        local: i.local,
      };
    });

    setItens(prev => [...prev, ...novos]);

    // Acessórios dos itens ligados (sem repetir o que já está na lista)
    const jaNaLista = new Set([...itens, ...novos].map(i => i.equipamento_id).filter(Boolean));
    const sugeridos = new Map<string, AcessorioSugerido>();
    for (const n of novos) {
      const eq = n.equipamento_id ? equipamentosAtivos.find(e => e.id === n.equipamento_id) : null;
      if (!eq) continue;
      for (const a of sugerirAcessorios(eq)) {
        if (jaNaLista.has(a.id) || sugeridos.has(a.id)) continue;
        sugeridos.set(a.id, { id: a.id, nome: a.nome, categoriaId: a.categoria_id, selecionado: false, qtd: n.qtd_prevista || '1' });
      }
    }
    if (sugeridos.size) {
      // acessórios da importação: a OS dos itens importados (se for uma só)
      const osImportadas = [...new Set(novos.flatMap(n => tokensOsSistema(n.os_numero)))];
      const osTodas = [...new Set([...itens, ...novos].flatMap(i => tokensOsSistema(i.os_numero)))];
      setOsNovoItem(osImportadas.length === 1 ? osImportadas[0] : osTodas.length === 1 ? osTodas[0] : '');
      setLocalNovoItem(null);
      setModalSugestaoAcessorios({ open: true, itemPrincipal: null, acessorios: [...sugeridos.values()], posImportacao: true });
    }

    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: `IMPORTOU ${novos.length} ITEM(NS) DAS OS'S${modoConsolidadoOS ? ' (CONSOLIDADO)' : ''}`,
      setor: 'OPERACIONAL',
      equipamento_nome: `${gerarNumeroExibicao(checklistAtual.numero)} — ${checklistAtual.evento_feira || checklistAtual.cliente || ''}`,
    });

    // "Ensina" o sistema: toda descrição que saiu desta importação com uma
    // categoria escolhida (pré-preenchida ou trocada manualmente) atualiza
    // checklist_item_categoria_aprendida, pra próxima importação com o mesmo
    // texto já vir com a categoria certa. Silencioso e não bloqueia a tela —
    // se falhar, a importação em si já está feita, só a "memória" não pega.
    // Dedup por descrição: no modo Individual, a mesma descrição pode
    // aparecer em mais de uma linha desta leva (mesmo item pedido em OS's
    // diferentes) — mandar duas linhas com a mesma chave no mesmo upsert
    // faz o Postgres recusar com "ON CONFLICT DO UPDATE command cannot
    // affect row a second time". Fica só a última escolha pra cada texto.
    const aprendizadosPorDescricao = new Map<string, string>();
    selecionados.filter(i => i.categoriaId).forEach(i => {
      aprendizadosPorDescricao.set(i.descricao.trim().toUpperCase(), i.categoriaId);
    });
    const aprendizados = Array.from(aprendizadosPorDescricao.entries()).map(([descricao, categoria_id]) => ({
      descricao, categoria_id, atualizado_em: new Date().toISOString(),
    }));
    if (aprendizados.length > 0) {
      supabase.from('checklist_item_categoria_aprendida').upsert(aprendizados, { onConflict: 'descricao' })
        .then(({ error }) => { if (error) console.error('Falha ao salvar categoria aprendida:', error.message); });
      setCategoriaAprendidaPorDescricao(prev => {
        const novo = { ...prev };
        aprendizados.forEach(a => { novo[a.descricao] = a.categoria_id; });
        return novo;
      });
    }

    setModalImportarOS(false);
    setItensImportadosOS([]);
  };

  // ------------------------------------------------------------------------
  // SALVAR CHECKLIST (header + itens)
  // ------------------------------------------------------------------------
  const salvarChecklist = async () => {
    // Resp. Conferência / Saída e / Retorno não são editáveis: são preenchidos
    // automaticamente com o usuário logado sempre que o checklist é salvo como
    // Saída Conferida / Finalizado, respectivamente. Se algum item estiver com
    // quantidade divergente, avisa antes de salvar; depois de salvo, a aba
    // Divergências é reconciliada com o estado atual dos itens (itens que
    // deixaram de divergir são removidos de lá automaticamente).
    let statusSalvo = checklistAtual.status;

    // Sugestão automática de avanço de status: se todos os itens já estão com a
    // Saída (ou o Retorno) conferidos, pergunta se quer avançar o status agora
    // em vez de exigir que o usuário troque manualmente no seletor.
    const todosSaidaConferida = itens.length > 0 && itens.every(i => i.saida_ok);
    const todosRetornoConferido = itens.length > 0 && itens.every(i => i.retorno_ok);

    if (statusSalvo === 'RASCUNHO' && todosSaidaConferida) {
      if ((await confirmar('Todos os itens de Saída (Separação) já estão conferidos.\n\nDeseja mudar o status para "Saída Conferida"?'))) {
        statusSalvo = 'SAIDA_CONFERIDA';
      }
    }

    if ((statusSalvo === 'RASCUNHO' || statusSalvo === 'SAIDA_CONFERIDA') && todosRetornoConferido) {
      if ((await confirmar('Todos os itens de Retorno (Desmontagem) já estão conferidos.\n\nDeseja mudar o status para "Finalizado"?'))) {
        statusSalvo = 'FINALIZADO';
      }
    }

    let responsavelSaida = checklistAtual.responsavel_saida;
    let responsavelRetorno = checklistAtual.responsavel_retorno;

    if (statusSalvo === 'SAIDA_CONFERIDA') {
      responsavelSaida = usuarioAtual;
      const divergentes = itensDivergentesSaida(itens);
      if (divergentes.length > 0) {
        const confirmado = (await confirmar(`⚠️ ${divergentes.length} item(ns) de saída com quantidade divergente da prevista.\n\nDeseja salvar mesmo assim?`));
        if (!confirmado) return;
      }
    }

    if (statusSalvo === 'FINALIZADO') {
      responsavelRetorno = usuarioAtual;
      const divergentes = itensDivergentesRetorno(itens);
      if (divergentes.length > 0) {
        const confirmado = (await confirmar(`⚠️ ${divergentes.length} item(ns) de retorno com quantidade divergente da saída.\n\nDeseja salvar mesmo assim?`));
        if (!confirmado) return;
      }
    }

    setSalvando(true);
    setChecklistAtual(prev => ({ ...prev, status: statusSalvo, responsavel_saida: responsavelSaida, responsavel_retorno: responsavelRetorno }));

    const payloadHeader = {
      evento_feira: checklistAtual.evento_feira || null,
      cliente: checklistAtual.cliente || null,
      local: checklistAtual.local || null,
      periodo_inicio: dataOuNulo(checklistAtual.periodo_inicio),
      periodo_fim: dataOuNulo(checklistAtual.periodo_fim),
      data_entrega: checklistAtual.data_entrega || null,
      observacoes: checklistAtual.observacoes || null,
      responsavel_saida: responsavelSaida || null,
      responsavel_montagem: checklistAtual.responsavel_montagem || null,
      responsavel_retorno: responsavelRetorno || null,
      status: statusSalvo,
      updated_at: new Date().toISOString(),
    };

    const { error: erroHeader } = await supabase.from('checklists').update(payloadHeader).eq('id', checklistAtual.id);
    if (erroHeader) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: erroHeader.message });
      setSalvando(false);
      return;
    }

    const itensExistentes = itens.filter(i => !ehItemNovo(i.id));
    const itensNovos = itens.filter(i => ehItemNovo(i.id));

    if (itensExistentes.length > 0) {
      const payload = itensExistentes.map(i => ({
        id: i.id, checklist_id: checklistAtual.id, ordem: i.ordem, secao: i.secao,
        equipamento_id: i.equipamento_id, descricao: i.descricao, qtd_prevista: i.qtd_prevista || null,
        saida_ok: i.saida_ok, saida_qtd: i.saida_qtd, retorno_ok: i.retorno_ok, retorno_qtd: i.retorno_qtd, extra: i.extra,
        os_numero: i.os_numero || null,
        produto_id: i.produto_id ?? null,
        ...(i.local ? { local: i.local } : {}),
      }));
      const { error } = await supabase.from('checklist_itens').upsert(payload, { onConflict: 'id' });
      if (error) {
        setDialog({ open: true, type: 'error', title: 'Erro', msg: `Falha ao salvar itens: ${error.message}` });
        setSalvando(false);
        return;
      }
    }

    if (itensNovos.length > 0) {
      const payload = itensNovos.map(i => ({
        checklist_id: checklistAtual.id, ordem: i.ordem, secao: i.secao,
        equipamento_id: i.equipamento_id, descricao: i.descricao, qtd_prevista: i.qtd_prevista || null,
        saida_ok: i.saida_ok, saida_qtd: i.saida_qtd, retorno_ok: i.retorno_ok, retorno_qtd: i.retorno_qtd, extra: i.extra,
        os_numero: i.os_numero || null,
        produto_id: i.produto_id ?? null,
        ...(i.local ? { local: i.local } : {}),
      }));
      const { error } = await supabase.from('checklist_itens').insert(payload);
      if (error) {
        setDialog({ open: true, type: 'error', title: 'Erro', msg: `Falha ao inserir novos itens: ${error.message}` });
        setSalvando(false);
        return;
      }
    }

    if (itensRemovidos.length > 0) {
      const { error } = await supabase.from('checklist_itens').delete().in('id', itensRemovidos);
      if (error) {
        setDialog({ open: true, type: 'error', title: 'Erro', msg: `Falha ao remover itens: ${error.message}` });
        setSalvando(false);
        return;
      }
    }

    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: 'SALVOU CHECKLIST DE CARGA',
      setor: 'OPERACIONAL',
      equipamento_nome: `${gerarNumeroExibicao(checklistAtual.numero)} — ${checklistAtual.evento_feira || checklistAtual.cliente || ''}`,
    });

    // ------------------------------------------------------------------------
    // SINCRONIZAR "EM LOCAÇÃO" NO ESTOQUE
    // Compara o que cada item contribuía para "Em Locação" antes (itensOriginais,
    // última leitura/gravação do banco) contra agora (itens, estado local recém
    // salvo) e aplica só a diferença por equipamento — assim funciona mesmo com
    // vários checklists mexendo no mesmo equipamento ao mesmo tempo. Item excluído
    // do checklist enquanto ainda estava "em locação" libera a peça de volta.
    const deltasPorEquipamento: Record<string, number> = {};
    const registrarDelta = (equipamentoId: string | null, delta: number) => {
      if (!equipamentoId || delta === 0) return;
      deltasPorEquipamento[equipamentoId] = (deltasPorEquipamento[equipamentoId] || 0) + delta;
    };

    itens.forEach(item => {
      const original = itensOriginais.find(o => o.id === item.id);
      registrarDelta(item.equipamento_id, contribuicaoEmLocacao(item) - contribuicaoEmLocacao(original));
    });
    itensRemovidos.forEach(id => {
      const original = itensOriginais.find(o => o.id === id);
      if (original) registrarDelta(original.equipamento_id, -contribuicaoEmLocacao(original));
    });

    let erroEstoque: string | null = null;
    const idsEquipamentosAfetados = Object.keys(deltasPorEquipamento);
    if (idsEquipamentosAfetados.length > 0) {
      // Roda como Server Action com a service role: a tabela `estoque` não libera
      // INSERT para o cliente autenticado via RLS, e aqui pode ser necessário criar
      // a linha na primeira vez que o equipamento sai (ver app/actions.ts).
      const resultado = await sincronizarEstoqueEmLocacao(
        idsEquipamentosAfetados.map(id => ({ equipamento_id: id, delta: deltasPorEquipamento[id] })),
        accessToken
      );

      if (!resultado.success) {
        erroEstoque = resultado.message || 'Falha desconhecida ao atualizar o estoque.';
      } else {
        registrarLogAuditoria({
          usuario_nome: usuarioAtual,
          acao: 'ATUALIZOU ESTOQUE (EM LOCAÇÃO) VIA CHECKLIST',
          setor: 'ESTOQUE',
          equipamento_nome: `${gerarNumeroExibicao(checklistAtual.numero)} — ${idsEquipamentosAfetados.length} equipamento(s)`,
        });
      }
    }

    // ------------------------------------------------------------------------
    // FINALIZAR FICHAS DE LOCAÇÃO NO PRIMESTART (P2S)
    // A tentativa original (Update genérico setando Status="F" direto) não
    // funcionava — o campo é recalculado pelo servidor, não é livre. A P2S
    // confirmou (2026-08-17) que o jeito certo é chamar o método de negócio
    // gExpedicao.EfetuaRetornoLocacao, e finalizarFichasLocacaoPorEventoAction
    // (./actions) foi reescrita pra usar ele — validado em Sandbox com round-
    // trip completo (Status virou "F", saldo de estoque voltou). Habilitada em
    // 2026-08-17 após validação completa em Sandbox.
    //
    // Baixa da OS (Ficha de Reserva): a P2S confirmou que é automática — o
    // próprio EfetuaRetornoLocacao já encerra a Ficha de Reserva vinculada
    // quando a Ficha de Locação é devolvida por completo, sem chamada extra
    // daqui. info.osEncerradas só reflete esse efeito colateral pra exibir na
    // mensagem, não dispara nada.
    const ESCRITA_P2S_FICHA_LOCACAO_HABILITADA = true;
    let erroP2s: string | null = null;
    let avisoP2s = '';
    if (ESCRITA_P2S_FICHA_LOCACAO_HABILITADA && statusSalvo === 'FINALIZADO' && checklistAtual.evento_p2s_oid) {
      const resultadoP2s = await finalizarFichasLocacaoPorEventoAction(checklistAtual.evento_p2s_oid, accessToken);
      if (!resultadoP2s.ok) {
        erroP2s = resultadoP2s.erro || 'Falha desconhecida ao atualizar fichas no PrimeStart.';
      } else {
        const info = resultadoP2s.info as import('./actions').FinalizarFichasLocacaoInfo;
        if (info.falhas.length > 0) {
          erroP2s = `${info.atualizadas} ficha(s) finalizada(s), mas ${info.falhas.length} falharam: ${info.falhas.map(f => f.numero).join(', ')}`;
        } else if (info.atualizadas > 0 || info.jaEstavamFinalizadas > 0) {
          avisoP2s = ` PrimeStart: ${info.atualizadas} ficha(s) de locação marcada(s) como finalizada(s)${info.jaEstavamFinalizadas > 0 ? ` (${info.jaEstavamFinalizadas} já estavam)` : ''}${info.osEncerradas > 0 ? `, ${info.osEncerradas} Ordem(ns) de Serviço encerrada(s) automaticamente` : ''}.`;
          registrarLogAuditoria({
            usuario_nome: usuarioAtual,
            acao: 'FINALIZOU FICHAS DE LOCAÇÃO NO PRIMESTART (P2S)',
            setor: 'OPERACIONAL',
            equipamento_nome: `${gerarNumeroExibicao(checklistAtual.numero)} — ${info.atualizadas} ficha(s), ${info.osEncerradas} OS`,
          });
        }
      }
    }

    // Recarrega do banco para normalizar ids dos itens recém-criados (necessário
    // antes de reconciliar divergências, que usam o id real do item como chave)
    const { data: itensAtualizados } = await supabase.from('checklist_itens').select('*').eq('checklist_id', checklistAtual.id).order('ordem', { ascending: true });
    const itensSalvos: ChecklistItem[] = (itensAtualizados || []).map((i: ChecklistItem) => ({ ...i, qtd_prevista: i.qtd_prevista || '', extra: i.extra ?? false }));
    setItens(itensSalvos);
    setItensOriginais(itensSalvos);
    setItensRemovidos([]);

    // Reconcilia a aba Divergências apenas para o tipo do status salvo agora:
    // itens ainda divergentes são gravados/atualizados, itens que deixaram de
    // divergir (corrigidos) são removidos da lista.
    let erroDivergencia: string | null = null;
    let qtdDivergenciasAtivas = 0;
    if (statusSalvo === 'SAIDA_CONFERIDA' || statusSalvo === 'FINALIZADO') {
      const tipo: TipoDivergencia = statusSalvo === 'SAIDA_CONFERIDA' ? 'SAIDA' : 'RETORNO';
      const divergentesAtuais = tipo === 'SAIDA' ? itensDivergentesSaida(itensSalvos) : itensDivergentesRetorno(itensSalvos);
      const idsDivergentes = divergentesAtuais.map(i => i.id);
      qtdDivergenciasAtivas = divergentesAtuais.length;

      const { data: existentes, error: erroConsulta } = await supabase
        .from('checklist_divergencias').select('id, item_id').eq('checklist_id', checklistAtual.id).eq('tipo', tipo);

      if (erroConsulta) {
        erroDivergencia = erroConsulta.message;
      } else {
        const idsResolvidos = (existentes || []).filter(d => d.item_id && !idsDivergentes.includes(d.item_id)).map(d => d.id);
        if (idsResolvidos.length > 0) {
          const { error } = await supabase.from('checklist_divergencias').delete().in('id', idsResolvidos);
          if (error) erroDivergencia = error.message;
        }

        if (!erroDivergencia && divergentesAtuais.length > 0) {
          const payload = divergentesAtuais.map(item => ({
            checklist_id: checklistAtual.id,
            item_id: item.id,
            checklist_numero: checklistAtual.numero,
            tipo,
            secao: item.secao,
            descricao: item.descricao,
            qtd_esperada: tipo === 'SAIDA' ? qtdNumericaPrevista(item.qtd_prevista) : item.saida_qtd,
            qtd_real: tipo === 'SAIDA' ? item.saida_qtd : item.retorno_qtd,
            usuario_nome: usuarioAtual,
            evento_feira: checklistAtual.evento_feira || null,
            cliente: checklistAtual.cliente || null,
            updated_at: new Date().toISOString(),
          }));
          const { error } = await supabase.from('checklist_divergencias').upsert(payload, { onConflict: 'item_id,tipo' });
          if (error) erroDivergencia = error.message;
        }

        if (!erroDivergencia && (qtdDivergenciasAtivas > 0 || idsResolvidos.length > 0)) {
          registrarLogAuditoria({
            usuario_nome: usuarioAtual,
            acao: `RECONCILIOU DIVERGÊNCIAS (${LABEL_TIPO_DIVERGENCIA[tipo].toUpperCase()}): ${qtdDivergenciasAtivas} ATIVA(S), ${idsResolvidos.length} RESOLVIDA(S)`,
            setor: 'OPERACIONAL',
            equipamento_nome: `${gerarNumeroExibicao(checklistAtual.numero)} — ${checklistAtual.evento_feira || checklistAtual.cliente || ''}`,
          });
        }
      }
    }

    // Ficha de Locação própria: saída/retorno conferidos das OSs do sistema (FR-…)
    let avisoFl = '';
    let erroFl: string | null = null;
    const temOsDoSistema = itensSalvos.some(i => /FR-d+/i.test(i.os_numero || '') && (i.saida_ok || i.retorno_ok));
    if (temOsDoSistema) {
      const rFl = await sincronizarFichaLocacaoDoChecklistAction(checklistAtual.id, accessToken);
      if (!rFl.ok) erroFl = rFl.erro || 'Falha ao registrar na ficha de locação.';
      else {
        const x = rFl.info as { fichas: string[]; saidas: number; devolucoes: number; extravios: number; avisos: string[] };
        if (x.saidas || x.devolucoes || x.extravios) avisoFl = ` Ficha de locação ${x.fichas.join(', ')}: ${x.saidas} saída(s), ${x.devolucoes} devolução(ões)${x.extravios ? `, ${x.extravios} sem entrada (extravio — ocorrência do cliente em Avarias e Manutenção)` : ''} — colha a assinatura do cliente na ficha.`;
        if (x.avisos.length) avisoFl += ` ⚠ ${x.avisos.join(' ')}`;
      }
    }

    setSalvando(false);

    const erroPosSalvamento = erroDivergencia || erroEstoque || erroP2s || erroFl;
    const avisoEstoque = idsEquipamentosAfetados.length > 0 && !erroEstoque
      ? ` Estoque atualizado (${idsEquipamentosAfetados.length} equipamento(s) em locação/liberado(s)).`
      : '';

    setDialog(erroPosSalvamento
      ? {
          open: true, type: 'error', title: 'Checklist salvo, mas...',
          msg: erroDivergencia ? `Falhou ao atualizar a aba Divergências: ${erroDivergencia}`
            : erroEstoque ? `Falhou ao atualizar o estoque: ${erroEstoque}`
            : erroFl ? `Falhou ao registrar na ficha de locação: ${erroFl}`
            : `Falhou ao atualizar fichas no PrimeStart: ${erroP2s}`,
        }
      : { open: true, type: 'success', title: 'Salvo', msg: `Checklist atualizado com sucesso.${qtdDivergenciasAtivas > 0 ? ` ${qtdDivergenciasAtivas} item(ns) divergente(s) em Divergências.` : ''}${avisoEstoque}${avisoP2s}${avisoFl}` });
    if (!erroPosSalvamento) {
      setTimeout(() => setDialog(prev => ({ ...prev, open: false })), avisoFl ? 6000 : qtdDivergenciasAtivas > 0 || avisoEstoque || avisoP2s ? 2400 : 1800);
      voltarParaLista();
    }
  };

  // Fixa/desafixa o evento no topo da lista — vale pra toda a equipe
  // (coluna checklists.fixado_em).
  const alternarFixado = async (c: ChecklistGridRow) => {
    const fixar = !c.fixado_em;
    const { error } = await supabase.from('checklists')
      .update({ fixado_em: fixar ? new Date().toISOString() : null })
      .eq('id', c.id);
    if (error) {
      const semColuna = /fixado_em/.test(error.message);
      setDialog({
        open: true, type: 'error', title: 'Não foi possível fixar',
        msg: semColuna ? 'A opção de fixar ainda não foi ativada no banco de dados (falta rodar .sql/checklists_fixado.sql).' : error.message,
      });
      return;
    }
    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: fixar ? 'FIXOU CHECKLIST DE CARGA NO TOPO' : 'DESAFIXOU CHECKLIST DE CARGA',
      setor: 'OPERACIONAL',
      equipamento_id: c.id,
      equipamento_nome: `${gerarNumeroExibicao(c.numero)} — ${c.evento_feira || c.cliente || 'sem evento'}`,
    });
    setRefreshLista(v => v + 1);
  };

  const excluirChecklist = async (c: ChecklistGridRow) => {
    if (!(await confirmar({ message: `Excluir o checklist ${gerarNumeroExibicao(c.numero)} (${c.evento_feira || c.cliente || 'sem evento'})? Essa ação não pode ser desfeita.`, danger: true, confirmLabel: 'Excluir' }))) return;

    const { error } = await supabase.from('checklists').delete().eq('id', c.id);
    if (error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: error.message });
      return;
    }

    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: 'EXCLUIU CHECKLIST DE CARGA',
      setor: 'OPERACIONAL',
      equipamento_nome: `${gerarNumeroExibicao(c.numero)} — ${c.evento_feira || c.cliente || ''}`,
    });

    setRefreshLista(v => v + 1);
  };

  // ------------------------------------------------------------------------
  // MODELO PADRÃO — CRUD sobre checklist_modelo_itens
  // ------------------------------------------------------------------------
  const carregarModelo = async () => {
    setModeloLoading(true);
    const { data } = await supabase.from('checklist_modelo_itens').select('*').order('ordem', { ascending: true });
    setModeloItens((data || []).map((m: ModeloItem) => ({ ...m, qtd_padrao: m.qtd_padrao || '' })));
    setModeloLoading(false);
  };

  const abrirModalModelo = () => {
    setModalModelo(true);
    setNovoModelo({ modo: 'livre', categoriaId: '', equipamentoId: '', descricaoLivre: '', observacaoCatalogo: '', qtdPadrao: '' });
    carregarModelo();
  };

  // Mesma regra do checklist: seção vem da categoria do equipamento (catálogo) ou
  // é DIVERSOS (item livre) — nunca digitada livremente.
  const adicionarItemModelo = async () => {
    let descricao = '';
    let secao = SECAO_DIVERSOS;
    let equipamentoId: string | null = null;

    if (novoModelo.modo === 'catalogo') {
      const equipamento = equipamentos.find(e => e.id === novoModelo.equipamentoId);
      if (!equipamento) return;
      const categoria = categorias.find(c => c.id === equipamento.categoria_id);
      const observacao = novoModelo.observacaoCatalogo.trim();
      descricao = observacao ? `${equipamento.nome} (${observacao})` : equipamento.nome;
      secao = categoria?.nome.toUpperCase() || SECAO_DIVERSOS;
      equipamentoId = equipamento.id;
    } else {
      descricao = novoModelo.descricaoLivre.trim();
    }

    if (!descricao) return;

    const maiorOrdem = modeloItens.length > 0 ? Math.max(...modeloItens.map(m => m.ordem)) : 0;
    const { error } = await supabase.from('checklist_modelo_itens').insert([{
      ordem: maiorOrdem + 1,
      secao,
      equipamento_id: equipamentoId,
      descricao,
      qtd_padrao: novoModelo.qtdPadrao || null,
      ativo: true,
    }]);

    if (error) {
      toast(`Erro: ${error.message}`, 'error');
      return;
    }

    registrarLogAuditoria({ usuario_nome: usuarioAtual, acao: 'ADICIONOU ITEM AO MODELO PADRÃO DE CHECKLIST', setor: 'OPERACIONAL', equipamento_nome: descricao });
    setNovoModelo({ modo: 'livre', categoriaId: '', equipamentoId: '', descricaoLivre: '', observacaoCatalogo: '', qtdPadrao: '' });
    carregarModelo();
  };

  const alternarAtivoModelo = async (item: ModeloItem) => {
    const novoValor = !item.ativo;
    setModeloItens(prev => prev.map(m => m.id === item.id ? { ...m, ativo: novoValor } : m));
    await supabase.from('checklist_modelo_itens').update({ ativo: novoValor }).eq('id', item.id);
  };

  const removerItemModelo = async (item: ModeloItem) => {
    if (!(await confirmar({ message: `Remover "${item.descricao}" do modelo padrão?`, danger: true, confirmLabel: 'Remover' }))) return;
    const { error } = await supabase.from('checklist_modelo_itens').delete().eq('id', item.id);
    if (error) { toast(`Erro: ${error.message}`, 'error'); return; }
    registrarLogAuditoria({ usuario_nome: usuarioAtual, acao: 'REMOVEU ITEM DO MODELO PADRÃO DE CHECKLIST', setor: 'OPERACIONAL', equipamento_nome: item.descricao });
    setModeloItens(prev => prev.filter(m => m.id !== item.id));
  };

  const modeloPorSecao = useMemo(() => {
    const mapa = new Map<string, ModeloItem[]>();
    [...modeloItens].sort((a, b) => a.ordem - b.ordem).forEach(m => {
      if (!mapa.has(m.secao)) mapa.set(m.secao, []);
      mapa.get(m.secao)!.push(m);
    });
    return Array.from(mapa.entries());
  }, [modeloItens]);

  // ------------------------------------------------------------------------
  // Abre automaticamente um checklist (?id=) ou o modal de modelo padrão
  // (?modelo=1) quando chega aqui a partir da aba "Checklists" em Relatórios.
  // ------------------------------------------------------------------------
  useEffect(() => {
    if (authLoading || acessoNegado) return;

    const handle = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const idParam = params.get('id');
      const modeloParam = params.get('modelo');

      if (idParam) {
        setAbrindoAutomatico(true);
        abrirChecklist(idParam).finally(() => setAbrindoAutomatico(false));
      } else if (modeloParam) {
        abrirModalModelo();
      }
    }, 0);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado]);

  // ============================================================================
  // RENDERIZAÇÃO
  // ============================================================================
  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar a Expedição." voltarPara="/admin/estoque" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />

      <style jsx global>{`
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          .no-print { display: none !important; }
        }
      `}</style>

      <div className="px-4 pt-2 md:px-8 no-print">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Expedição" descricao="Saída e retorno de equipamentos por evento, vinculado às fichas de reserva."
          acoes={view !== 'lista' ? <button onClick={voltarParaLista} className={botaoCls('secundario')}>← Voltar à lista</button> : undefined} /></div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-6">

          {/* ==================================================================== */}
          {/* VIEW: LISTA */}
          {/* ==================================================================== */}
          {view === 'lista' && accessToken && <PainelOsSeparar accessToken={accessToken} onCriarChecklist={criarChecklistDaOs} />}
          {view === 'lista' && accessToken && <PainelSublocacaoExpedicao accessToken={accessToken} />}

          {view === 'lista' && (
            <div className="bg-white rounded-xl border border-line shadow-sm p-6">
              <div className="mb-4">
                <div className="flex flex-wrap justify-end gap-2 w-full">
                  <button onClick={sincronizarFichasEEventos} disabled={sincronizandoP2s} className="bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-700 px-4 py-2.5 rounded-lg font-bold text-xs transition-colors shadow-sm border border-emerald-200">
                    {sincronizandoP2s ? <><Icone emoji="🔄" /> Sincronizando...</> : <><Icone emoji="🔄" /> Sincronizar Fichas/Eventos</>}
                  </button>
                  <button onClick={() => setView('divergencias')} className="bg-orange-50 hover:bg-orange-100 text-orange-700 px-4 py-2.5 rounded-lg font-bold text-xs transition-colors shadow-sm border border-orange-200">
                    <Icone emoji="⚠️" /> Divergências{totalDivergenciasAbertas > 0 ? ` (${totalDivergenciasAbertas})` : ''}
                  </button>
                  {/* "Modelo Padrão" saiu daqui (não era usado) — no lugar, o relatório de conferência */}
                  <button onClick={() => setModalConferencia(true)} className="bg-line hover:bg-line-strong text-navy px-4 py-2.5 rounded-lg font-bold text-xs transition-colors shadow-sm border border-line-strong">
                    <Icone emoji="📋" /> Conferência Montagem/Desmontagem
                  </button>
                  <button onClick={abrirModalNovo} className={botaoCls('primario', 'sm')}>
                    <Icone emoji="➕" /> Novo Checklist
                  </button>
                </div>
              </div>

              <div className="flex flex-col md:flex-row gap-3 mb-4">
                <input
                  type="text"
                  value={busca}
                  onChange={(e) => { setBusca(e.target.value); setPagina(0); }}
                  placeholder="Buscar por local do evento, evento/feira ou endereço..."
                  className="flex-1 border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <select
                  value={filtroStatus}
                  onChange={(e) => { setFiltroStatus(e.target.value); setPagina(0); }}
                  className="border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  <option value="">Todos os status</option>
                  {STATUS_CHECKLIST.map(s => <option key={s} value={s}>{LABEL_STATUS[s]}</option>)}
                </select>
                <select
                  value={filtroEmpresaId ?? ''}
                  onChange={(e) => { setFiltroEmpresaId(e.target.value ? Number(e.target.value) : null); setPagina(0); }}
                  disabled={empresasCatalogoVisivel.length <= 1}
                  className="border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-70 disabled:cursor-not-allowed"
                >
                  {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
                  {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              </div>

              <div className="overflow-x-auto border border-line rounded-lg relative min-h-[120px]">
                {(listaLoading || abrindoAutomatico) && (
                  <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-10">
                    <div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin"></div>
                  </div>
                )}
                <table className="w-full text-xs">
                  <thead className="bg-canvas sticky top-0">
                    <tr className="text-left text-muted uppercase tracking-wider font-bold">
                      <th className="p-2">Número</th>
                      <th className="p-2">Evento/Feira</th>
                      <th className="p-2">Local do Evento</th>
                      <th className="p-2">Endereço</th>
                      <th className="p-2">Período</th>
                      <th className="p-2">Status</th>
                      <th className="p-2 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checklists.length === 0 && !listaLoading ? (
                      <tr>
                        <td colSpan={7} className="p-6 text-center text-subtle font-semibold uppercase text-xs">
                          Nenhum checklist encontrado.
                        </td>
                      </tr>
                    ) : (
                      checklists.map((c) => (
                        <tr key={c.id} className={`border-t border-line ${c.fixado_em ? 'bg-amber-50 hover:bg-amber-100/70' : 'hover:bg-surface-alt'}`}>
                          <td className="p-2 font-semibold whitespace-nowrap">
                            {c.fixado_em && <span title="Fixado no topo" className="mr-1"><Icone emoji="📌" /></span>}
                            {gerarNumeroExibicao(c.numero)}
                          </td>
                          <td className="p-2">{c.evento_feira || '—'}</td>
                          <td className="p-2">{c.cliente || '—'}</td>
                          <td className="p-2">{c.local || '—'}</td>
                          <td className="p-2">{formatarDataBR(c.periodo_inicio)} a {formatarDataBR(c.periodo_fim)}</td>
                          <td className="p-2">
                            <span className={`text-[9px] font-bold uppercase px-2 py-1 rounded-full border ${COR_STATUS[c.status]}`}>{LABEL_STATUS[c.status]}</span>
                          </td>
                          <td className="p-2 text-center space-x-2 whitespace-nowrap">
                            <button
                              onClick={() => alternarFixado(c)}
                              title={c.fixado_em ? 'Desafixar do topo' : 'Fixar no topo da lista (pra toda a equipe)'}
                              className={`font-semibold text-[10px] px-3 py-1.5 rounded border transition-colors ${c.fixado_em ? 'bg-amber-400 text-white border-amber-500 hover:bg-amber-500' : 'bg-white text-amber-600 border-amber-200 hover:bg-amber-50'}`}
                            >
                              <Icone emoji="📌" /> {c.fixado_em ? 'Fixado' : 'Fixar'}
                            </button>
                            <button onClick={() => abrirChecklist(c.id)} className="bg-blue-50 text-accent hover:bg-blue-100 border border-blue-200 font-semibold text-[10px] px-3 py-1.5 rounded transition-colors">
                              <Icone emoji="📂" /> Abrir
                            </button>
                            {c.status !== 'FINALIZADO' && (
                              <button onClick={() => excluirChecklist(c)} className="bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 font-semibold text-[10px] px-3 py-1.5 rounded transition-colors">
                                <Icone emoji="🗑️" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-between items-center mt-4">
                <button onClick={() => setPagina(p => Math.max(0, p - 1))} disabled={pagina === 0 || listaLoading} className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors">
                  <Icone emoji="⬅" /> Anterior
                </button>
                <span className="text-xs font-semibold text-muted">
                  Página {totalRegistros === 0 ? 0 : pagina + 1} de {Math.max(1, Math.ceil(totalRegistros / TAMANHO_PAGINA))}
                </span>
                <button onClick={() => setPagina(p => p + 1)} disabled={(pagina + 1) * TAMANHO_PAGINA >= totalRegistros || listaLoading} className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors">
                  Próxima <Icone emoji="➡" />
                </button>
              </div>
            </div>
          )}

          {/* ==================================================================== */}
          {/* VIEW: DIVERGÊNCIAS */}
          {/* ==================================================================== */}
          {view === 'divergencias' && (
            <div className="bg-white rounded-xl border border-line shadow-sm p-6 no-print">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-navy"><Icone emoji="⚠️" /> Divergências</h2>
                  <p className="text-xs text-muted mt-0.5">Itens salvos com quantidade diferente da esperada na Saída ou no Retorno.</p>
                </div>
                <div className="flex gap-2 items-center">
                  <select
                    value={filtroTipoDivergencia}
                    onChange={(e) => { setFiltroTipoDivergencia(e.target.value as '' | TipoDivergencia); setPaginaDivergencias(0); }}
                    className="border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  >
                    <option value="">Todos os tipos</option>
                    <option value="SAIDA">Saída</option>
                    <option value="RETORNO">Retorno</option>
                  </select>
                  <select
                    value={filtroEmpresaId ?? ''}
                    onChange={(e) => { setFiltroEmpresaId(e.target.value ? Number(e.target.value) : null); setPaginaDivergencias(0); }}
                    disabled={empresasCatalogoVisivel.length <= 1}
                    className="border border-line rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-70 disabled:cursor-not-allowed"
                  >
                    {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
                    {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                  </select>
                  <button onClick={imprimirDivergencias} disabled={imprimindoDivergencias} className={botaoCls('primario', 'sm')}>
                    {imprimindoDivergencias ? <><Icone emoji="⏳" /> Gerando...</> : <><Icone emoji="🖨️" /> Imprimir / PDF</>}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-line rounded-lg relative min-h-[120px]">
                {divergenciasLoading && (
                  <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-10">
                    <div className="w-8 h-8 border-4 border-line border-t-accent rounded-full animate-spin"></div>
                  </div>
                )}
                <table className="w-full text-xs">
                  <thead className="bg-canvas sticky top-0">
                    <tr className="text-left text-muted uppercase tracking-wider font-bold">
                      <th className="p-2">Data</th>
                      <th className="p-2">Checklist</th>
                      <th className="p-2">Tipo</th>
                      <th className="p-2">Item</th>
                      <th className="p-2 text-center">Esperado</th>
                      <th className="p-2 text-center">Real</th>
                      <th className="p-2">Usuário</th>
                      <th className="p-2 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {divergencias.length === 0 && !divergenciasLoading ? (
                      <tr>
                        <td colSpan={8} className="p-6 text-center text-subtle font-semibold uppercase text-xs">
                          Nenhuma divergência registrada.
                        </td>
                      </tr>
                    ) : (
                      divergencias.map((d) => (
                        <tr key={d.id} className="border-t border-line hover:bg-surface-alt">
                          <td className="p-2 whitespace-nowrap">{formatarDataHoraBR(d.created_at)}</td>
                          <td className="p-2">
                            <p className="font-semibold">{gerarNumeroExibicao(d.checklist_numero)}</p>
                            <p className="text-[10px] text-muted">{d.evento_feira || d.cliente || '—'}</p>
                          </td>
                          <td className="p-2">
                            <span className={`text-[9px] font-bold uppercase px-2 py-1 rounded-full border ${COR_TIPO_DIVERGENCIA[d.tipo]}`}>{LABEL_TIPO_DIVERGENCIA[d.tipo]}</span>
                          </td>
                          <td className="p-2">
                            <p className="font-semibold">{d.descricao}</p>
                            <p className="text-[10px] text-muted">{d.secao}</p>
                          </td>
                          <td className="p-2 text-center">{d.qtd_esperada ?? '—'}</td>
                          <td className="p-2 text-center font-semibold text-orange-600">{d.qtd_real ?? '—'}</td>
                          <td className="p-2">{d.usuario_nome}</td>
                          <td className="p-2 text-center">
                            <button onClick={() => abrirChecklist(d.checklist_id)} className="bg-blue-50 text-accent hover:bg-blue-100 border border-blue-200 font-semibold text-[10px] px-3 py-1.5 rounded transition-colors">
                              <Icone emoji="📂" /> Abrir
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-between items-center mt-4">
                <button onClick={() => setPaginaDivergencias(p => Math.max(0, p - 1))} disabled={paginaDivergencias === 0 || divergenciasLoading} className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors">
                  <Icone emoji="⬅" /> Anterior
                </button>
                <span className="text-xs font-semibold text-muted">
                  Página {totalDivergencias === 0 ? 0 : paginaDivergencias + 1} de {Math.max(1, Math.ceil(totalDivergencias / TAMANHO_PAGINA))}
                </span>
                <button onClick={() => setPaginaDivergencias(p => p + 1)} disabled={(paginaDivergencias + 1) * TAMANHO_PAGINA >= totalDivergencias || divergenciasLoading} className="text-xs font-bold bg-canvas text-navy px-4 py-2 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-line transition-colors">
                  Próxima <Icone emoji="➡" />
                </button>
              </div>
            </div>
          )}

          {/* Relatório de divergências — só existe/aparece na impressão, gerado pelo
              botão Imprimir/PDF acima (busca todas as páginas, sem paginação). Preso
              à view Divergências pra não vazar pro print do checklist em outra aba. */}
          {view === 'divergencias' && divergenciasImpressao.length > 0 && (
            <div className="hidden print:block bg-white p-4">
              <h1 className="text-xl font-semibold">Relatório de Divergências</h1>
              <p className="text-xs">
                Gerado em {formatarDataHoraBR(new Date().toISOString())}
                {filtroTipoDivergencia ? ` • Filtro: ${LABEL_TIPO_DIVERGENCIA[filtroTipoDivergencia]}` : ''}
                {` • ${divergenciasImpressao.length} registro(s)`}
              </p>
              <table className="w-full text-xs mt-4 border-collapse">
                <thead>
                  <tr className="text-left border-b-2 border-black">
                    <th className="p-1">Data</th>
                    <th className="p-1">Checklist</th>
                    <th className="p-1">Tipo</th>
                    <th className="p-1">Item</th>
                    <th className="p-1 text-center">Esperado</th>
                    <th className="p-1 text-center">Real</th>
                    <th className="p-1">Usuário</th>
                  </tr>
                </thead>
                <tbody>
                  {divergenciasImpressao.map(d => (
                    <tr key={d.id} className="border-b border-gray-300">
                      <td className="p-1 whitespace-nowrap">{formatarDataHoraBR(d.created_at)}</td>
                      <td className="p-1">{gerarNumeroExibicao(d.checklist_numero)} — {d.evento_feira || d.cliente || '—'}</td>
                      <td className="p-1">{LABEL_TIPO_DIVERGENCIA[d.tipo]}</td>
                      <td className="p-1">{d.descricao} ({d.secao})</td>
                      <td className="p-1 text-center">{d.qtd_esperada ?? '—'}</td>
                      <td className="p-1 text-center">{d.qtd_real ?? '—'}</td>
                      <td className="p-1">{d.usuario_nome}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* ==================================================================== */}
          {/* VIEW: EDITOR */}
          {/* ==================================================================== */}
          {view === 'editor' && (
            <>
              {corpEvento.length > 0 && (
                <div className="no-print rounded-xl border border-warning bg-warning-soft p-4">
                  <h3 className="text-sm font-semibold text-warning">🏢 Evento corporativo</h3>
                  <div className="mt-2 space-y-3">
                    {corpEvento.map(c => (
                      <div key={c.ficha} className="grid gap-x-6 gap-y-1 text-sm text-ink md:grid-cols-2">
                        <p className="md:col-span-2 font-semibold">OS {c.ficha}{c.cliente ? ` · ${c.cliente}` : ''}</p>
                        <p><span className="text-muted">Técnicos (mín.):</span> <b>{c.tecnicos ?? '—'}</b></p>
                        <p><span className="text-muted">Carregadores:</span> {c.carregadores}</p>
                        <p><span className="text-muted">Inauguração:</span> <b>{c.inauguracao}</b></p>
                        <p><span className="text-muted">Testes prévios:</span> {c.testes}</p>
                        <p className="md:col-span-2"><span className="text-muted">Estacionamento e descarga:</span> {c.descarga}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {/* Cabeçalho visível apenas na tela — edição dos campos do evento */}
              <div className="bg-white rounded-xl border border-line shadow-sm p-6 no-print">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-navy">{gerarNumeroExibicao(checklistAtual.numero)}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                    <select
                      value={checklistAtual.status}
                      onChange={(e) => setChecklistAtual(prev => ({ ...prev, status: e.target.value as StatusChecklist }))}
                      className={`text-xs font-bold uppercase px-3 py-2 rounded-lg border ${COR_STATUS[checklistAtual.status]}`}
                    >
                      {STATUS_CHECKLIST.map(s => <option key={s} value={s}>{LABEL_STATUS[s]}</option>)}
                    </select>
                    <button onClick={abrirImportarOS} className="bg-line hover:bg-line-strong text-navy font-bold text-xs px-3 md:px-5 py-2.5 rounded-lg shadow-sm border border-line-strong transition-colors">
                      <Icone emoji="📦" /> Importar das OS&apos;s
                    </button>
                    <button onClick={() => setModalQR(true)} title="Ler as etiquetas QR dos patrimônios na saída e no retorno" className="bg-line hover:bg-line-strong text-navy font-bold text-xs px-3 md:px-5 py-2.5 rounded-lg shadow-sm border border-line-strong transition-colors">
                      <Icone emoji="📷" /> Conferir por QR
                    </button>
                    <button onClick={unificarItensDuplicados} title="Junta itens repetidos (mesma seção e mesmo item) somando as quantidades" className="bg-line hover:bg-line-strong text-navy font-bold text-xs px-3 md:px-5 py-2.5 rounded-lg shadow-sm border border-line-strong transition-colors">
                      <Icone emoji="🧩" /> Unificar Duplicados
                    </button>
                    <button onClick={() => window.print()} className={botaoCls('primario', 'sm')}>
                      <Icone emoji="🖨️" /> Imprimir / PDF
                    </button>
                    <button onClick={salvarChecklist} disabled={salvando} className={botaoCls('sucesso', 'sm')}>
                      {salvando ? <><Icone emoji="⏳" /> Salvando...</> : <><Icone emoji="💾" /> Salvar Checklist</>}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Evento / Feira</label>
                    <input type="text" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm font-semibold uppercase" value={checklistAtual.evento_feira} onChange={e => { const v = up(e.target.value); const localAuto = buscarLocalPadrao(v); setChecklistAtual(prev => ({ ...prev, evento_feira: v, cliente: localAuto || prev.cliente })); }} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Local do Evento</label>
                    <input type="text" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm uppercase" value={checklistAtual.cliente} onChange={e => setChecklistAtual(prev => ({ ...prev, cliente: up(e.target.value) }))} />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Endereço do Local</label>
                    <input type="text" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm uppercase" value={checklistAtual.local} onChange={e => setChecklistAtual(prev => ({ ...prev, local: up(e.target.value) }))} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Data de Entrega</label>
                    <input type="text" placeholder="Ex: 02/08/2026" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm" value={checklistAtual.data_entrega} onChange={e => setChecklistAtual(prev => ({ ...prev, data_entrega: up(e.target.value) }))} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4 mt-4">
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Período Início</label>
                    <input type="date" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm" value={checklistAtual.periodo_inicio} onChange={e => setChecklistAtual(prev => ({ ...prev, periodo_inicio: e.target.value }))} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Período Fim</label>
                    <input type="date" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm" value={checklistAtual.periodo_fim} onChange={e => setChecklistAtual(prev => ({ ...prev, periodo_fim: e.target.value }))} />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Resp. Conferência / Saída</label>
                    <input type="text" readOnly disabled className="w-full p-2 border border-line bg-canvas rounded outline-none text-sm uppercase text-muted cursor-not-allowed" value={checklistAtual.responsavel_saida} placeholder="Preenchido ao salvar como Saída Conferida" />
                    <p className="mt-1 text-[9px] text-subtle">Automático: preenchido com o usuário logado ao salvar como Saída Conferida.</p>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Resp. Recebimento / Montagem</label>
                    <input type="text" className="w-full p-2 border border-line-strong rounded outline-none focus:border-accent text-sm uppercase" value={checklistAtual.responsavel_montagem} onChange={e => setChecklistAtual(prev => ({ ...prev, responsavel_montagem: up(e.target.value) }))} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Resp. Conferência / Retorno</label>
                    <input type="text" readOnly disabled className="w-full p-2 border border-line bg-canvas rounded outline-none text-sm uppercase text-muted cursor-not-allowed" value={checklistAtual.responsavel_retorno} placeholder="Preenchido ao salvar como Finalizado" />
                    <p className="mt-1 text-[9px] text-subtle">Automático: preenchido com o usuário logado ao salvar como Finalizado.</p>
                  </div>
                </div>
              </div>

              {/* Cabeçalho de impressão — reproduz o layout do checklist físico */}
              <div className="hidden print:block bg-white border-2 border-black rounded-none p-4">
                <h1 className="text-xl font-semibold">Checklist de Carga e Retorno</h1>
                <p className="text-xs">Controle de Saída e Devolução de Equipamentos • {gerarNumeroExibicao(checklistAtual.numero)}</p>
                <div className="grid grid-cols-2 gap-2 mt-3 text-xs">
                  <p><strong>Evento:</strong> {checklistAtual.evento_feira || '—'}</p>
                  <p><strong>Local do Evento:</strong> {checklistAtual.cliente || '—'}</p>
                  <p><strong>Período:</strong> {formatarDataBR(checklistAtual.periodo_inicio)} a {formatarDataBR(checklistAtual.periodo_fim)}</p>
                  <p><strong>Data de Entrega:</strong> {checklistAtual.data_entrega || '—'}</p>
                  <p className="col-span-2"><strong>Endereço:</strong> {checklistAtual.local || '—'}</p>
                </div>
              </div>

              {/* Seções de itens */}
              {temLocais && (
                <div className="no-print flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted font-semibold">Agrupar por:</span>
                  {(['CATEGORIA', 'LOCAL'] as const).map(m => (
                    <button key={m} onClick={() => setAgruparPor(m)} className={`px-3 py-1.5 rounded-lg border font-semibold ${agruparPor === m ? 'bg-accent text-white border-accent' : 'bg-white text-muted border-line-strong'}`}>
                      {m === 'CATEGORIA' ? 'Categoria' : 'Local (sala / estande)'}
                    </button>
                  ))}
                </div>
              )}
              <div className="space-y-5">
                {itensPorSecao.map(([secao, linhas]) => (
                  <div key={secao} className="bg-white rounded-xl border border-line shadow-sm overflow-hidden print:border print:border-black print:shadow-none print:break-inside-avoid">
                    <div className="bg-navy text-white px-4 py-2.5 flex justify-between items-center print:bg-white print:text-black print:border-b-2 print:border-black">
                      <h3 className="font-bold text-xs">{secao}</h3>
                      <button onClick={() => abrirModalAddItem(secao)} className="no-print bg-white/10 hover:bg-white/20 text-white text-[10px] font-semibold px-2 py-1 rounded transition-colors">
                        + Item
                      </button>
                    </div>
                    {/* Mobile: cartões empilhados — a tabela abaixo não cabe numa tela de
                        celular sem cortar colunas, e é nela que o time preenche o checklist
                        em campo. */}
                    <div className="md:hidden print:hidden divide-y divide-line">
                      {linhas.map(item => (
                        <div key={item.id} className={`p-3 space-y-2.5 ${item.extra ? 'bg-amber-50' : ''}`}>
                          <div className="flex items-start gap-2">
                            <input type="text" className="flex-1 min-w-0 bg-transparent outline-none font-semibold uppercase text-sm" value={item.descricao} onChange={e => atualizarItem(item.id, { descricao: up(e.target.value) })} />
                            {item.os_numero && <span className="flex-shrink-0 bg-blue-100 text-blue-700 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded" title="OS de origem">OS {item.os_numero}</span>}
                            {item.local && !porLocal && <span className="flex-shrink-0 bg-violet-100 text-violet-700 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded" title="Local (sala/estande)">{item.local}</span>}
                            {item.extra && <span className="flex-shrink-0 bg-amber-400 text-amber-900 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded">Extra</span>}
                            <button onClick={() => removerItem(item)} className="flex-shrink-0 text-red-500 hover:bg-red-50 rounded px-2 py-1 text-xs font-bold">✕</button>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-[11px] text-muted font-semibold uppercase">
                              <span>Qtd. Prevista:</span>
                              <input type="text" className="w-16 bg-transparent border-b border-line-strong outline-none text-center uppercase text-ink" value={item.qtd_prevista} onChange={e => atualizarItem(item.id, { qtd_prevista: up(e.target.value) })} />
                            </div>
                            <label className="flex items-center gap-1.5 text-[10px] text-amber-700 font-semibold uppercase">
                              <input type="checkbox" className="w-4 h-4 accent-amber-600 flex-shrink-0" checked={item.extra} onChange={e => atualizarItem(item.id, { extra: e.target.checked })} />
                              Extra
                            </label>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <label className="flex items-center justify-center gap-1.5 border border-line rounded-lg p-2">
                              <input type="checkbox" className="w-4 h-4 accent-accent flex-shrink-0" checked={item.saida_ok} onChange={e => alternarConferencia(item, 'saida', e.target.checked)} />
                              <span className="text-[10px] text-subtle font-semibold uppercase">Saída:</span>
                              <input type="number" className="w-12 bg-transparent border-b border-line-strong outline-none text-center" value={item.saida_qtd ?? ''} onChange={e => atualizarItem(item.id, { saida_qtd: e.target.value === '' ? null : Number(e.target.value) })} />
                            </label>
                            <label className="flex items-center justify-center gap-1.5 border border-line rounded-lg p-2">
                              <input type="checkbox" className="w-4 h-4 accent-accent flex-shrink-0" checked={item.retorno_ok} onChange={e => alternarConferencia(item, 'retorno', e.target.checked)} />
                              <span className="text-[10px] text-subtle font-semibold uppercase">Retorno:</span>
                              <input type="number" className="w-12 bg-transparent border-b border-line-strong outline-none text-center" value={item.retorno_qtd ?? ''} onChange={e => atualizarItem(item.id, { retorno_qtd: e.target.value === '' ? null : Number(e.target.value) })} />
                            </label>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop / impressão: tabela original */}
                    <table className="hidden md:table print:table w-full text-xs">
                      <thead className="bg-surface-alt print:bg-white">
                        <tr className="text-left text-muted uppercase tracking-wider font-bold text-[10px]">
                          <th className="p-2">Descrição do Item</th>
                          <th className="p-2 w-24 text-center">Qtd. Prevista</th>
                          <th className="p-2 w-16 text-center no-print">Extra</th>
                          <th className="p-2 w-32 text-center">Saída (Separação)</th>
                          <th className="p-2 w-32 text-center">Retorno (Desmontagem)</th>
                          <th className="p-2 w-10 no-print"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {linhas.map(item => (
                          <tr key={item.id} className={`border-t border-line ${item.extra ? 'bg-amber-50' : ''}`}>
                            <td className="p-2">
                              <div className="flex items-center gap-1.5">
                                <input type="text" className="flex-1 min-w-0 bg-transparent outline-none font-semibold print:font-normal uppercase" value={item.descricao} onChange={e => atualizarItem(item.id, { descricao: up(e.target.value) })} />
                                {item.os_numero && <span className="flex-shrink-0 bg-blue-100 text-blue-700 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded print:bg-white print:border print:border-black" title="OS de origem">OS {item.os_numero}</span>}
                                {item.local && !porLocal && <span className="flex-shrink-0 bg-violet-100 text-violet-700 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded print:bg-white print:border print:border-black" title="Local (sala/estande)">{item.local}</span>}
                                {porLocal && <span className="flex-shrink-0 text-[9px] font-semibold uppercase text-muted">{item.secao}</span>}
                                {item.extra && <span className="flex-shrink-0 bg-amber-400 text-amber-900 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded">Extra</span>}
                              </div>
                            </td>
                            <td className="p-2 text-center">
                              <input type="text" className="w-full bg-transparent outline-none text-center uppercase" value={item.qtd_prevista} onChange={e => atualizarItem(item.id, { qtd_prevista: up(e.target.value) })} />
                            </td>
                            <td className="p-2 text-center no-print">
                              <input type="checkbox" className="w-4 h-4 accent-amber-600" checked={item.extra} onChange={e => atualizarItem(item.id, { extra: e.target.checked })} />
                            </td>
                            <td className="p-2">
                              <div className="flex items-center justify-center gap-1.5">
                                <input type="checkbox" className="w-4 h-4 accent-accent" checked={item.saida_ok} onChange={e => alternarConferencia(item, 'saida', e.target.checked)} />
                                <span className="text-[10px] text-subtle">Qtd:</span>
                                <input type="number" className="w-14 bg-transparent border-b border-line-strong outline-none text-center" value={item.saida_qtd ?? ''} onChange={e => atualizarItem(item.id, { saida_qtd: e.target.value === '' ? null : Number(e.target.value) })} />
                              </div>
                            </td>
                            <td className="p-2">
                              <div className="flex items-center justify-center gap-1.5">
                                <input type="checkbox" className="w-4 h-4 accent-accent" checked={item.retorno_ok} onChange={e => alternarConferencia(item, 'retorno', e.target.checked)} />
                                <span className="text-[10px] text-subtle">Qtd:</span>
                                <input type="number" className="w-14 bg-transparent border-b border-line-strong outline-none text-center" value={item.retorno_qtd ?? ''} onChange={e => atualizarItem(item.id, { retorno_qtd: e.target.value === '' ? null : Number(e.target.value) })} />
                              </div>
                            </td>
                            <td className="p-2 text-center no-print">
                              <button onClick={() => removerItem(item)} className="text-red-500 hover:bg-red-50 rounded px-1.5 py-0.5 text-xs font-bold">✕</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>

              <div className="no-print">
                <button onClick={() => abrirModalAddItem('')} className="bg-canvas hover:bg-line text-navy border border-line-strong font-bold text-xs px-5 py-2.5 rounded-lg transition-colors">
                  + Adicionar Item em Nova Seção
                </button>
              </div>

              <div className="bg-white rounded-xl border border-line shadow-sm p-6 print:border print:border-black print:shadow-none">
                <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Observações de Campo / Avarias / Faltas</label>
                <textarea rows={3} className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm resize-none uppercase" value={checklistAtual.observacoes} onChange={e => setChecklistAtual(prev => ({ ...prev, observacoes: up(e.target.value) }))} />
              </div>

              {/* Assinaturas — só aparece na impressão */}
              <div className="hidden print:grid print:grid-cols-3 print:gap-6 print:mt-8 text-xs text-center">
                <div className="border-t border-black pt-2">
                  <p className="font-semibold">Conferência / Saída</p>
                  <p>{checklistAtual.responsavel_saida || 'Responsável Estoque / Galpão'}</p>
                </div>
                <div className="border-t border-black pt-2">
                  <p className="font-semibold">Recebimento / Montagem</p>
                  <p>{checklistAtual.responsavel_montagem || 'Técnico no Local (Evento)'}</p>
                </div>
                <div className="border-t border-black pt-2">
                  <p className="font-semibold">Conferência / Retorno</p>
                  <p>{checklistAtual.responsavel_retorno || 'Responsável Devolução'}</p>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ============================================================================ */}
      {accessToken && (
        <ModalConferenciaMontagem aberto={modalConferencia} onFechar={() => setModalConferencia(false)} accessToken={accessToken}
          avisar={(msg, tipo) => toast(msg, tipo)} />
      )}

      {/* MODAL: NOVO CHECKLIST */}
      {/* ============================================================================ */}
      {modalNovo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-accent p-5 flex justify-between items-center text-white flex-shrink-0">
              <h3 className="font-bold text-sm"><Icone emoji="➕" /> Novo Checklist</h3>
              <button onClick={() => setModalNovo(false)} className="text-white hover:text-red-300 text-2xl leading-none">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div>
                <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Evento / Feira</label>
                <input
                  type="text"
                  placeholder="Buscar evento/feira cadastrado..."
                  autoComplete="off"
                  className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-sm uppercase"
                  value={camposManuais.evento_feira}
                  onChange={e => {
                    setEventoSelecionado(null);
                    setCamposManuais(prev => ({ ...prev, evento_feira: up(e.target.value) }));
                  }}
                />

                {!eventoSelecionado && (
                  <>
                    <p className="mt-2 text-[10px] font-semibold text-subtle uppercase tracking-wider">
                      {camposManuais.evento_feira.trim().length >= 2 ? 'Resultados da busca' : 'Eventos em aberto'}
                    </p>
                    <div className="mt-1 border border-line rounded-lg divide-y divide-line max-h-56 overflow-y-auto relative min-h-[48px]">
                      {buscandoEvento && (
                        <div className="absolute inset-0 bg-white/70 flex items-center justify-center z-10">
                          <div className="w-5 h-5 border-4 border-line border-t-accent rounded-full animate-spin"></div>
                        </div>
                      )}
                      {resultadosEvento.length === 0 && !buscandoEvento ? (
                        <p className="p-3 text-center text-[10px] text-subtle font-semibold uppercase">Nenhum evento encontrado.</p>
                      ) : (
                        resultadosEvento.map(ev => (
                          <button key={ev.nome} onClick={() => selecionarEvento(ev)} className="w-full text-left p-2.5 hover:bg-canvas transition-colors">
                            <p className="text-xs font-semibold text-navy">{ev.nome}</p>
                            <p className="text-[10px] text-muted">{ev.local || 'Sem local cadastrado'} · {formatarDataBR(ev.data_inicial)} a {formatarDataBR(ev.data_final)}</p>
                          </button>
                        ))
                      )}
                    </div>
                  </>
                )}

                {eventoSelecionado && (
                  <p className="mt-2 text-xs font-semibold text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2 flex justify-between items-center">
                    <span><Icone emoji="✅" /> Vinculado ao evento {eventoSelecionado.nome}</span>
                    <button onClick={() => { setEventoSelecionado(null); setNonceEvento(v => v + 1); }} className="text-[10px] underline text-green-800">Trocar</button>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Empresa</label>
                <select
                  className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-sm disabled:opacity-70 disabled:cursor-not-allowed"
                  value={checklistEmpresaId ?? ''}
                  onChange={e => setChecklistEmpresaId(e.target.value ? Number(e.target.value) : null)}
                  disabled={empresasCatalogoVisivel.length <= 1}
                >
                  <option value="">-- Selecione --</option>
                  {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
                {eventoSelecionado && checklistEmpresaId && (
                  <p className="mt-1 text-[10px] text-subtle">Detectada automaticamente pela Ficha de Reserva do evento — pode trocar se estiver errada.</p>
                )}
              </div>

              <div>
                <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Local do Evento</label>
                <input type="text" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm uppercase" value={camposManuais.cliente} onChange={e => setCamposManuais(prev => ({ ...prev, cliente: up(e.target.value) }))} />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Endereço do Local</label>
                <input type="text" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm uppercase" value={camposManuais.local} onChange={e => setCamposManuais(prev => ({ ...prev, local: up(e.target.value) }))} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Período Início</label>
                  <input type="date" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm" value={camposManuais.periodo_inicio} onChange={e => setCamposManuais(prev => ({ ...prev, periodo_inicio: e.target.value }))} />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Período Fim</label>
                  <input type="date" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm" value={camposManuais.periodo_fim} onChange={e => setCamposManuais(prev => ({ ...prev, periodo_fim: e.target.value }))} />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Data de Entrega</label>
                <input type="text" placeholder="Ex: 02/08/2026" className="w-full p-2.5 border border-line-strong rounded outline-none focus:border-accent text-sm" value={camposManuais.data_entrega} onChange={e => setCamposManuais(prev => ({ ...prev, data_entrega: up(e.target.value) }))} />
              </div>
              <p className="text-[10px] text-muted">O checklist já nasce com o modelo padrão de itens (editável depois na tela do checklist).</p>
            </div>

            <div className="p-5 border-t border-line bg-white flex-shrink-0">
              <button onClick={criarChecklist} disabled={criando || !checklistEmpresaId} className={`${botaoCls('sucesso', 'md')} w-full`}>
                {criando ? <><Icone emoji="⏳" /> Criando...</> : <><Icone emoji="💾" /> Criar Checklist</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: ADICIONAR ITEM (no editor de um checklist) */}
      {/* ============================================================================ */}
      {modalAddItem.open && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-accent p-5 flex justify-between items-center text-white flex-shrink-0">
              <h3 className="font-bold text-sm">+ Adicionar Item</h3>
              <button onClick={() => setModalAddItem(prev => ({ ...prev, open: false }))} className="text-white hover:text-red-300 text-2xl leading-none">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              <div className="flex gap-2">
                <button onClick={() => setModalAddItem(prev => ({ ...prev, modo: 'livre' }))} className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors ${modalAddItem.modo === 'livre' ? 'bg-accent text-white border-accent' : 'bg-white text-muted border-line-strong'}`}>Item Livre</button>
                <button onClick={() => setModalAddItem(prev => ({ ...prev, modo: 'catalogo' }))} className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors ${modalAddItem.modo === 'catalogo' ? 'bg-accent text-white border-accent' : 'bg-white text-muted border-line-strong'}`}>Do Catálogo</button>
              </div>

              {modalAddItem.modo === 'livre' ? (
                <div>
                  <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Descrição</label>
                  <input type="text" className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-sm uppercase" value={modalAddItem.descricaoLivre} onChange={e => setModalAddItem(prev => ({ ...prev, descricaoLivre: up(e.target.value) }))} placeholder="Ex: Cabos de Rede (Patch Cords)" />
                  <p className="mt-1 text-[10px] text-subtle">Itens livres entram na seção <strong>{SECAO_DIVERSOS}</strong>.</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Categoria</label>
                    <select className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-sm" value={modalAddItem.categoriaId} onChange={e => setModalAddItem(prev => ({ ...prev, categoriaId: e.target.value, equipamentoId: '' }))}>
                      <option value="">-- Categoria --</option>
                      {categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Equipamento</label>
                    <select className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-sm" value={modalAddItem.equipamentoId} onChange={e => setModalAddItem(prev => ({ ...prev, equipamentoId: e.target.value }))}>
                      <option value="">-- Equipamento --</option>
                      {equipamentosAtivos.filter(e => !modalAddItem.categoriaId || e.categoria_id === modalAddItem.categoriaId).map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Observação (opcional)</label>
                    <input type="text" className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-sm uppercase" value={modalAddItem.observacaoCatalogo} onChange={e => setModalAddItem(prev => ({ ...prev, observacaoCatalogo: up(e.target.value) }))} placeholder="Ex: cor branca, com estabilizador..." />
                    {modalAddItem.equipamentoId && (
                      <p className="mt-1 text-[10px] text-subtle">
                        Descrição final: <strong>{equipamentos.find(e => e.id === modalAddItem.equipamentoId)?.nome}{modalAddItem.observacaoCatalogo.trim() ? ` (${modalAddItem.observacaoCatalogo.trim()})` : ''}</strong>
                      </p>
                    )}
                  </div>
                  <p className="col-span-2 text-[10px] text-subtle">A seção do item é a categoria do equipamento escolhido — não é possível criar seções avulsas.</p>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-semibold text-muted uppercase mb-1">Qtd. Prevista</label>
                <input type="text" className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-sm uppercase" value={modalAddItem.qtdPrevista} onChange={e => setModalAddItem(prev => ({ ...prev, qtdPrevista: up(e.target.value) }))} placeholder="Ex: 01, Lote, Pacote..." />
              </div>

              <label className="flex items-center gap-2 p-2.5 border border-amber-300 bg-amber-50 rounded-lg cursor-pointer">
                <input type="checkbox" className="w-4 h-4 accent-amber-600 flex-shrink-0" checked={modalAddItem.extra} onChange={e => setModalAddItem(prev => ({ ...prev, extra: e.target.checked }))} />
                <span className="text-xs font-semibold text-amber-800 uppercase">Equipamento Extra (a mais do que o pedido original)</span>
              </label>

              {seletorOsNovoItem(modalAddItem.modo === 'catalogo' ? (modalAddItem.equipamentoId ? [modalAddItem.equipamentoId] : []) : null)}
            </div>

            <div className="p-5 border-t border-line bg-white flex-shrink-0">
              <button onClick={confirmarAddItem} disabled={modalAddItem.modo === 'catalogo' ? !modalAddItem.equipamentoId : !modalAddItem.descricaoLivre.trim()} className={`${botaoCls('sucesso', 'md')} w-full`}>
                Adicionar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: SUGESTÃO DE ACESSÓRIOS (gatilhos_acessorios) */}
      {/* ============================================================================ */}
      {modalSugestaoAcessorios.open && (modalSugestaoAcessorios.itemPrincipal || modalSugestaoAcessorios.posImportacao) && (
        <div className="fixed inset-0 z-[160] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-accent p-5 text-white flex-shrink-0">
              <h3 className="font-bold text-sm"><Icone emoji="🧩" /> Acessórios Sugeridos</h3>
              <p className="text-[10px] text-blue-100 mt-0.5">{modalSugestaoAcessorios.itemPrincipal
                ? <>Para {modalSugestaoAcessorios.itemPrincipal.descricao}, o estoque tem os seguintes acessórios vinculados:</>
                : <>Os itens importados das OS&apos;s têm estes acessórios vinculados. Marque os que vão junto:</>}</p>
            </div>

            <div className="p-6 overflow-y-auto space-y-2 bg-surface-alt">
              {modalSugestaoAcessorios.acessorios.map(a => (
                <div key={a.id} className="flex items-center gap-2 p-2 border border-line bg-white rounded-lg">
                  <input type="checkbox" className="w-4 h-4 accent-accent flex-shrink-0" checked={a.selecionado} onChange={e => atualizarAcessorioSugerido(a.id, { selecionado: e.target.checked })} />
                  <span className="flex-1 min-w-0 text-xs font-semibold uppercase truncate">{a.nome}</span>
                  <input type="text" className="w-16 flex-shrink-0 bg-transparent border-b border-line-strong outline-none text-xs text-center uppercase" placeholder="Qtd." value={a.qtd} onChange={e => atualizarAcessorioSugerido(a.id, { qtd: up(e.target.value) })} />
                </div>
              ))}
              {seletorOsNovoItem([
                ...(modalSugestaoAcessorios.itemPrincipal ? [modalSugestaoAcessorios.itemPrincipal.equipamentoId] : []),
                ...modalSugestaoAcessorios.acessorios.filter(a => a.selecionado).map(a => a.id),
              ])}
            </div>

            <div className="p-5 border-t border-line bg-white flex-shrink-0 flex gap-3">
              <button onClick={() => confirmarSugestaoAcessorios(false)} className="flex-1 bg-canvas hover:bg-line text-navy border border-line-strong font-bold text-xs py-3 rounded-lg transition-colors">
                {modalSugestaoAcessorios.posImportacao ? 'Nenhum acessório' : 'Só o item principal'}
              </button>
              <button onClick={() => confirmarSugestaoAcessorios(true)} className={`${botaoCls('sucesso', 'sm')} flex-1`}>
                {modalSugestaoAcessorios.posImportacao ? 'Adicionar selecionados' : 'Adicionar com selecionados'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: IMPORTAR ITENS DAS OS's */}
      {/* ============================================================================ */}
      {modalQR && checklistAtual.id && (
        <ConferenciaQR
          checklistId={String(checklistAtual.id)}
          accessToken={accessToken}
          itens={itens.filter(i => !ehItemNovo(i.id)).map(i => ({ id: i.id, descricao: i.descricao, qtd_prevista: i.qtd_prevista, saida_qtd: i.saida_qtd, retorno_qtd: i.retorno_qtd }))}
          itensNaoSalvos={itens.some(i => ehItemNovo(i.id))}
          onContagem={(itemId, tipo, contagem) => setItens(prev => prev.map(i => {
            if (i.id !== itemId) return i;
            const previsto = parseInt(i.qtd_prevista, 10);
            if (tipo === 'SAIDA') return { ...i, saida_qtd: contagem || null, saida_ok: contagem > 0 && (Number.isNaN(previsto) || contagem >= previsto) };
            return { ...i, retorno_qtd: contagem || null, retorno_ok: contagem > 0 && contagem >= (i.saida_qtd ?? (Number.isNaN(previsto) ? contagem : previsto)) };
          }))}
          onSalvar={salvarChecklist}
          onFechar={() => setModalQR(false)}
        />
      )}

      {modalImportarOS && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-accent p-5 flex justify-between items-center text-white flex-shrink-0">
              <div>
                <h3 className="font-bold text-sm"><Icone emoji="📦" /> Importar Itens das OS&apos;s</h3>
                <p className="text-[10px] text-blue-100 mt-0.5">Evento: {checklistAtual.evento_feira || '—'}</p>
              </div>
              <button onClick={() => setModalImportarOS(false)} className="text-white hover:text-red-300 text-2xl leading-none">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 bg-surface-alt">
              {importandoOS ? (
                <p className="text-center text-subtle text-xs font-semibold py-6">Buscando OS&apos;s do evento...</p>
              ) : itensImportadosOS.length === 0 ? (
                <p className="text-center text-subtle text-xs font-semibold py-6">Nenhum item encontrado.</p>
              ) : (
                <>
                  <div className="flex gap-2">
                    <button onClick={() => setModoConsolidadoOS(false)} className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors ${!modoConsolidadoOS ? 'bg-accent text-white border-accent' : 'bg-white text-muted border-line-strong'}`}>
                      <Icone emoji="📋" /> Individual (por OS)
                    </button>
                    <button onClick={() => setModoConsolidadoOS(true)} className={`flex-1 py-2 rounded-lg text-xs font-bold border transition-colors ${modoConsolidadoOS ? 'bg-accent text-white border-accent' : 'bg-white text-muted border-line-strong'}`}>
                      <Icone emoji="🔗" /> Consolidado (agrupado)
                    </button>
                  </div>

                  <div className="bg-white p-2.5 rounded-lg border border-line space-y-2">
                    <div className="flex justify-between items-center">
                      <p className="text-[10px] font-bold text-muted uppercase">
                        {modoConsolidadoOS
                          ? `${itensConsolidadosOS.filter(c => c.selecionado).length} de ${itensConsolidadosOS.length} selecionado(s)`
                          : `${itensImportadosOS.filter(i => i.selecionado).length} de ${itensImportadosOS.length} selecionado(s)`}
                      </p>
                      <div className="flex gap-3">
                        <button onClick={() => alternarTodosImportadosOS(true)} className="text-[10px] font-bold text-accent underline">Marcar todos</button>
                        <button onClick={() => alternarTodosImportadosOS(false)} className="text-[10px] font-bold text-muted underline">Desmarcar todos</button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 border-t border-line pt-2">
                      <label className="text-[10px] font-semibold text-muted uppercase flex-shrink-0">Categoria p/ selecionados:</label>
                      <select onChange={e => { if (e.target.value !== '__placeholder__') aplicarCategoriaSelecionadosOS(e.target.value); e.target.value = '__placeholder__'; }} defaultValue="__placeholder__" className="flex-1 p-1.5 border border-line-strong rounded text-xs outline-none focus:border-accent">
                        <option value="__placeholder__" disabled>-- Aplicar categoria do catálogo --</option>
                        <option value="">DIVERSOS (sem categoria)</option>
                        {categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                      </select>
                    </div>
                  </div>

                  {modoConsolidadoOS ? (
                    <div className="space-y-1.5">
                      {itensConsolidadosOS.map(item => (
                        <div key={item.descricao} className={`flex flex-wrap items-center gap-2 p-2 border rounded-lg ${item.jaExiste ? 'border-amber-200 bg-amber-50' : 'border-line bg-white'}`}>
                          <input type="checkbox" className="w-4 h-4 accent-accent flex-shrink-0" checked={item.selecionado} onChange={e => alternarConsolidadoOS(item.descricao, e.target.checked)} />
                          <div className="flex-1 min-w-[120px]">
                            <p className="text-xs font-semibold">{item.descricao}</p>
                            <p className="text-[9px] text-subtle">OS&apos;s: {item.osNumeros.join(', ')}</p>
                          </div>
                          <span className="flex-shrink-0 w-14 text-xs text-center font-semibold">
                            {item.qtdSomada || '—'}{item.temQtdNaoNumerica && '+'}
                          </span>
                          <select className="flex-shrink-0 w-36 p-1 border border-line-strong rounded text-[10px] outline-none focus:border-accent" value={item.categoriaId} onChange={e => aplicarCategoriaConsolidadoOS(item.descricao, e.target.value)}>
                            <option value="">Diversos</option>
                            {categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                          </select>
                          {item.jaExiste && <span className="flex-shrink-0 text-[8px] font-bold uppercase text-amber-600">já existe</span>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    itensImportadosPorOS.map(([numeroFicha, linhas]) => (
                      <div key={numeroFicha}>
                        <h4 className="text-[10px] font-bold text-ink border-b border-line-strong pb-2 mb-2">
                          OS Nº {numeroFicha}{linhas[0]?.ficha_cliente ? ` — ${linhas[0].ficha_cliente}` : ''}
                        </h4>
                        <div className="space-y-1.5">
                          {linhas.map(item => (
                            <div key={item.key} className={`flex flex-wrap items-center gap-2 p-2 border rounded-lg ${item.jaExiste ? 'border-amber-200 bg-amber-50' : 'border-line bg-white'}`}>
                              <input type="checkbox" className="w-4 h-4 accent-accent flex-shrink-0" checked={item.selecionado} onChange={e => atualizarItemImportadoOS(item.key, { selecionado: e.target.checked })} />
                              <input type="text" className="flex-1 min-w-[120px] bg-transparent outline-none text-xs font-semibold uppercase" value={item.descricao} onChange={e => atualizarItemImportadoOS(item.key, { descricao: up(e.target.value) })} />
                              <input type="text" className="w-14 flex-shrink-0 bg-transparent border-b border-line-strong outline-none text-xs text-center uppercase" placeholder="Qtd." value={item.qtd} onChange={e => atualizarItemImportadoOS(item.key, { qtd: up(e.target.value) })} />
                              <select className="flex-shrink-0 w-36 p-1 border border-line-strong rounded text-[10px] outline-none focus:border-accent" value={item.categoriaId} onChange={e => atualizarItemImportadoOS(item.key, { categoriaId: e.target.value })}>
                                <option value="">Diversos</option>
                                {categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                              </select>
                              {item.local && <span className="flex-shrink-0 bg-violet-100 text-violet-700 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded" title="Local (sala/estande)">{item.local}</span>}
                              {item.jaExiste && <span className="flex-shrink-0 text-[8px] font-bold uppercase text-amber-600">já existe</span>}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>

            <div className="p-5 border-t border-line bg-white flex-shrink-0">
              {(() => {
                const qtdSelecionados = modoConsolidadoOS
                  ? itensConsolidadosOS.filter(c => c.selecionado).length
                  : itensImportadosOS.filter(i => i.selecionado).length;
                return (
                  <button onClick={confirmarImportarOS} disabled={qtdSelecionados === 0} className={`${botaoCls('sucesso', 'md')} w-full`}>
                    Importar {qtdSelecionados > 0 ? `(${qtdSelecionados})` : ''}
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: MODELO PADRÃO */}
      {/* ============================================================================ */}
      {modalModelo && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="bg-navy p-5 flex justify-between items-center text-white flex-shrink-0">
              <div>
                <h3 className="font-bold text-sm"><Icone emoji="🛠️" /> Modelo Padrão de Itens</h3>
                <p className="text-[10px] text-blue-200 mt-0.5">Usado para pré-carregar todo checklist novo.</p>
              </div>
              <button onClick={() => setModalModelo(false)} className="text-white hover:text-red-300 text-2xl leading-none">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto bg-surface-alt">
              <div className="bg-white p-4 rounded-lg border border-line shadow-sm mb-6">
                <h4 className="text-[10px] font-bold text-muted mb-3">Adicionar Item ao Modelo</h4>
                <div className="flex gap-2 mb-3">
                  <button onClick={() => setNovoModelo(prev => ({ ...prev, modo: 'livre' }))} className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${novoModelo.modo === 'livre' ? 'bg-accent text-white border-accent' : 'bg-white text-muted border-line-strong'}`}>Item Livre</button>
                  <button onClick={() => setNovoModelo(prev => ({ ...prev, modo: 'catalogo' }))} className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${novoModelo.modo === 'catalogo' ? 'bg-accent text-white border-accent' : 'bg-white text-muted border-line-strong'}`}>Do Catálogo</button>
                </div>
                {novoModelo.modo === 'livre' ? (
                  <div className="mb-3">
                    <input type="text" placeholder="Descrição do item" className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-xs uppercase" value={novoModelo.descricaoLivre} onChange={e => setNovoModelo(prev => ({ ...prev, descricaoLivre: up(e.target.value) }))} />
                    <p className="mt-1 text-[10px] text-subtle">Itens livres entram na seção <strong>{SECAO_DIVERSOS}</strong>.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 mb-1">
                    <select className="p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-xs" value={novoModelo.categoriaId} onChange={e => setNovoModelo(prev => ({ ...prev, categoriaId: e.target.value, equipamentoId: '' }))}>
                      <option value="">-- Categoria --</option>
                      {categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                    </select>
                    <select className="p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-xs" value={novoModelo.equipamentoId} onChange={e => setNovoModelo(prev => ({ ...prev, equipamentoId: e.target.value }))}>
                      <option value="">-- Equipamento --</option>
                      {equipamentosAtivos.filter(e => !novoModelo.categoriaId || e.categoria_id === novoModelo.categoriaId).map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                    </select>
                    <div className="col-span-2">
                      <input type="text" placeholder="Observação (opcional) — ex: cor branca, com estabilizador..." className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-xs uppercase" value={novoModelo.observacaoCatalogo} onChange={e => setNovoModelo(prev => ({ ...prev, observacaoCatalogo: up(e.target.value) }))} />
                      {novoModelo.equipamentoId && (
                        <p className="mt-1 text-[10px] text-subtle">
                          Descrição final: <strong>{equipamentosAtivos.find(e => e.id === novoModelo.equipamentoId)?.nome}{novoModelo.observacaoCatalogo.trim() ? ` (${novoModelo.observacaoCatalogo.trim()})` : ''}</strong>
                        </p>
                      )}
                    </div>
                    <p className="col-span-2 text-[10px] text-subtle mb-2">A seção do item é a categoria do equipamento escolhido — não é possível criar seções avulsas.</p>
                  </div>
                )}
                <div>
                  <input type="text" placeholder="Qtd. Padrão (ex: 01, Lote, Pacote)" className="w-full p-2.5 border border-line-strong rounded-lg outline-none focus:border-accent text-xs mb-3 uppercase" value={novoModelo.qtdPadrao} onChange={e => setNovoModelo(prev => ({ ...prev, qtdPadrao: up(e.target.value) }))} />
                </div>
                <button onClick={adicionarItemModelo} disabled={novoModelo.modo === 'catalogo' ? !novoModelo.equipamentoId : !novoModelo.descricaoLivre.trim()} className={`${botaoCls('sucesso', 'sm')} w-full`}>
                  Adicionar ao Modelo
                </button>
              </div>

              {modeloLoading ? (
                <p className="text-center text-subtle text-xs font-semibold py-6">Carregando modelo...</p>
              ) : (
                <div className="space-y-4">
                  {modeloPorSecao.map(([secao, linhas]) => (
                    <div key={secao}>
                      <h4 className="text-[10px] font-bold text-ink border-b border-line-strong pb-2 mb-2">{secao}</h4>
                      <div className="space-y-1.5">
                        {linhas.map(item => (
                          <div key={item.id} className={`flex justify-between items-center bg-white p-2.5 border border-line rounded-lg ${!item.ativo ? 'opacity-50' : ''}`}>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-semibold text-navy truncate">{item.descricao}</p>
                              <p className="text-[10px] text-subtle">Qtd. padrão: {item.qtd_padrao || '—'}</p>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              <label className="flex items-center gap-1 cursor-pointer" title="Ativo no modelo">
                                <input type="checkbox" className="w-3.5 h-3.5 accent-accent" checked={item.ativo} onChange={() => alternarAtivoModelo(item)} />
                                <span className="text-[9px] font-semibold text-muted uppercase">{item.ativo ? 'Ativo' : 'Inativo'}</span>
                              </label>
                              <button onClick={() => removerItemModelo(item)} className="text-red-500 hover:bg-red-50 px-2 py-1 rounded text-xs font-bold"><Icone emoji="🗑️" /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DIALOG GERAL DE RESPOSTAS */}
      {dialog.open && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 no-print">
          <div className="bg-white p-8 rounded-xl shadow-2xl text-center max-w-sm w-full mx-4">
            <div className="text-5xl mb-4">
              {dialog.type === 'loading' ? <><Icone emoji="⏳" /></> : dialog.type === 'success' ? <><Icone emoji="✅" /></> : <><Icone emoji="❌" /></>}
            </div>
            <h3 className={`text-xl font-bold mb-2 ${dialog.type === 'error' ? 'text-red-600' : 'text-navy'}`}>
              {dialog.title}
            </h3>
            <p className="text-sm text-muted font-medium mb-6">{dialog.msg}</p>
            {dialog.type !== 'loading' && (
              <button onClick={() => setDialog(prev => ({ ...prev, open: false }))} className={`${botaoCls('primario', 'sm')} w-full`}>OK, Entendido</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
