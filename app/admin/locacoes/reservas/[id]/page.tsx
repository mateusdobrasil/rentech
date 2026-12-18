"use client";

import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import {
  contextoNovaFichaAction, carregarFichaAction, salvarFichaAction, mudarStatusFichaAction, duplicarFichaAction,
  aprovarDescontoFichaAction, excluirFichaAction, alterarDatasOperacaoFichaAction,
  precificarFichaAction, verificarDisponibilidadeFichaAction,
  buscarClientesFichaAction, buscarEventosFichaAction, buscarProdutosFichaAction,
  type StatusFicha, type TipoItem, type AcaoStatus, type DadosFicha,
} from '../actions';
import type { Modalidade, OrigemPreco } from '../../../../lib/locacao/precificacao';
import type { LinhaDisponibilidade } from '../../../../lib/locacao/disponibilidade';
import type { AcessoTela } from '../../../../lib/locacao/acessoFichas';
import { pctLocacaoAplicada, type RegraComissao } from '../../../../lib/comercial/regraComissao';
import { usePageAccess } from '../../../../components/hooks/usePageAccess';
import { HubErro } from '../../../../components/ui/HubStates';
import CampoBusca, { type OpcaoBusca } from '../../../../components/ui/CampoBusca';
import { useToast, useConfirm, usePrompt } from '../../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR, mascaraMoedaBR } from '../../../../lib/formatadores';
import { diasInclusivos, dataValida, hojeISO } from '../../../../lib/locacao/datas';
import { STATUS_FICHA, MODALIDADES, numeroFicha } from '../statusFicha';
import PainelProposta from './PainelProposta';
import PainelTitulos from './PainelTitulos';
import PainelContrato from './PainelContrato';
import PainelFichaLocacao from './PainelFichaLocacao';
import PainelSublocacoes from './PainelSublocacoes';
import PainelEventoCorporativo from './PainelEventoCorporativo';
import { condicoesDaEmpresa, resumoCondicao, type CondicaoPagamento } from '../../../../lib/financeiro/condicoesPagamento';
import { checklistVazio, normalizarChecklist, pendenciasChecklist, type ChecklistCorporativo } from '../../../../lib/locacao/checklistCorporativo';
import Modal from '../../../../components/ui/Modal';
import FormSublocacao, { type InicialSublocacao } from '../../sublocacoes/FormSublocacao';
import { calcularLed, resumoLed, type EspecLed } from '../../../../lib/locacao/ledTecnico';
import { FORMAS_PAGAMENTO, ROTULO_FORMA_PAGAMENTO } from '../../../../lib/locacao/textosPadrao';
import { rotuloStatusP2s } from '../../../../lib/locacao/statusP2s';
import { AcessoNegado, botaoCls, CarregandoPagina, cls, tab } from '../../../../components/ui/erp';
import { Icone, comIcones } from '../../../../components/ui/Icone';

// Editor da Ficha de Reserva própria (orçamento → reserva), 2026-11-16.
// /admin/locacoes/reservas/nova cria; /admin/locacoes/reservas/<id> edita.
// Permissão: a mesma linha de /admin/locacoes/reservas.

interface EmpresaOpcao { id: number; nome: string; validadeDias?: number }
interface ItemUI {
  chave: string;
  id: number | null;
  tipo: TipoItem;
  produto_id: number | null;
  produto_codigo: string | null;
  unidade: string | null;
  controle: string | null;
  descricao: string;
  quantidade: string;
  dias: string;            // vazio = acompanha os dias da ficha
  valor_unitario: string;
  desconto: string;
  origem: OrigemPreco | null;
  preco_manual: boolean;
  semPreco: string | null; // motivo quando a tabela não precifica
  observacoes: string;
  led: EspecLed | null;     // painel de LED: ficha técnica do produto
  led_largura: string;      // medida pedida (m)
  led_altura: string;
  local: string | null;     // ref do local (sala/estande); null = Geral
}
// Local da ficha (sala, estande, ambiente): ref = "id:<id>" do salvo ou chave nova
interface LocalUI { ref: string; id: number | null; nome: string; responsavel: string; observacoes: string }
interface Cabecalho {
  empresa_id: number;
  modalidade: Modalidade;
  contato_nome: string; contato_telefone: string; contato_email: string;
  vendedor_id: number | null;
  vendedor_nome: string;
  local_entrega: string; endereco_estande: string;
  data_saida: string; data_montagem: string; data_inicio: string; data_fim: string; data_desmontagem: string; data_retorno: string;
  dias_cobrados: string;
  validade_orcamento: string;
  condicao_pagamento: string;
  condicao_pagamento_id: number | null;
  forma_pagamento: string;
  observacoes: string; observacoes_internas: string;
  desconto: string;
}

const ROTA = '/admin/locacoes/reservas';
const EDITAVEIS: StatusFicha[] = ['ORCAMENTO', 'ENVIADO', 'APROVADO', 'RESERVADA'];
const ROTULO_TIPO: Record<TipoItem, string> = { EQUIPAMENTO: 'Equipamento', KIT: 'Kit', SERVICO: 'Serviço', FRETE: 'Frete', OUTRO: 'Outro' };

// Equipamento/kit (e item do P2S ligado a produto) → Equipamentos; serviço, frete e "outro" livre → Serviços / Extras
const secaoItem = (i: { tipo: TipoItem; produto_id: number | null }): 'EQUIP' | 'SERV' =>
  i.tipo === 'EQUIPAMENTO' || i.tipo === 'KIT' || (i.tipo === 'OUTRO' && !!i.produto_id) ? 'EQUIP' : 'SERV';

let seqChave = 0;
const novaChave = () => `i${Date.now().toString(36)}${(seqChave++).toString(36)}`;

function lerValor(s: string): number | null {
  const t = (s || '').replace(/\s|R\$/g, '');
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) ? n : NaN;
}
const mostrar = (n: number | null | undefined, casas = 2) =>
  n === null || n === undefined ? '' : n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const mostrarQtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const somarDiasISO = (iso: string, d: number) => { const x = new Date(`${iso}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

function descreverOrigem(o: OrigemPreco | null): string {
  if (!o) return '';
  const tab = `${o.tabela_nome}`;
  if (o.modalidade === 'MENSAL') return `${tab}: ${o.meses} mês(es) × ${formatarMoeda(o.valor_mensal || 0)}`;
  let s = `${tab}: ${o.faixa_dias} × ${formatarMoeda(o.valor_diaria_faixa || 0)}`;
  if (o.dias_extra) s += ` + ${o.dias_extra} × ${formatarMoeda(o.valor_diaria_extra || 0)}${o.extra_pela_faixa ? ' (diária da faixa)' : ''}`;
  return s;
}

const cabecalhoVazio = (empresaId: number, vendedor: string, vendedorId: number | null = null, validadeDias = 7): Cabecalho => ({
  empresa_id: empresaId, modalidade: 'DIARIA', contato_nome: '', contato_telefone: '', contato_email: '', vendedor_id: vendedorId, vendedor_nome: vendedor,
  local_entrega: '', endereco_estande: '', data_saida: '', data_montagem: '', data_inicio: '', data_fim: '', data_desmontagem: '', data_retorno: '',
  dias_cobrados: '', validade_orcamento: somarDiasISO(hojeISO(), validadeDias), condicao_pagamento: '', condicao_pagamento_id: null, forma_pagamento: '', observacoes: '', observacoes_internas: '', desconto: '',
});

// Grid de gabinetes do painel de LED (prévia na ficha; a proposta desenha o mesmo).
function GradeLed({ colunas, linhas }: { colunas: number; linhas: number }) {
  const maxW = 220, maxH = 90;
  const lado = Math.max(2, Math.min(maxW / colunas, maxH / linhas));
  const w = colunas * lado, h = linhas * lado;
  return (
    <div className="flex-shrink-0">
      <svg width={w + 22} height={h + 16} className="block">
        <rect x={1} y={1} width={w} height={h} fill="#EEF5FF" stroke="#336699" strokeWidth={1.5} />
        {colunas <= 80 && Array.from({ length: colunas - 1 }, (_, c) => <line key={`c${c}`} x1={1 + (c + 1) * lado} y1={1} x2={1 + (c + 1) * lado} y2={1 + h} stroke="#B8CCE4" strokeWidth={0.6} />)}
        {linhas <= 60 && Array.from({ length: linhas - 1 }, (_, l) => <line key={`l${l}`} x1={1} y1={1 + (l + 1) * lado} x2={1 + w} y2={1 + (l + 1) * lado} stroke="#B8CCE4" strokeWidth={0.6} />)}
        <text x={1 + w / 2} y={h + 13} fontSize={9} textAnchor="middle" fill="#64748B">{colunas}</text>
        <text x={w + 6} y={1 + h / 2 + 3} fontSize={9} fill="#64748B">{linhas}</text>
      </svg>
    </div>
  );
}

export default function EditorFichaPage() {
  const router = useRouter();
  const params = useParams();
  const idParam = String(params?.id || '');
  const ehNova = idParam === 'nova';
  const fichaIdUrl = ehNova ? null : Number(idParam);

  const toast = useToast();
  const confirmar = useConfirm();
  const pedir = usePrompt();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess({ rota: ROTA });

  const [carregando, setCarregando] = useState(true);
  const [empresas, setEmpresas] = useState<EmpresaOpcao[]>([]);
  const [status, setStatus] = useState<StatusFicha>('ORCAMENTO');
  const [fichaInfo, setFichaInfo] = useState<any>(null);
  const [cab, setCab] = useState<Cabecalho>(cabecalhoVazio(0, ''));
  const [cliente, setCliente] = useState<OpcaoBusca | null>(null);
  const [evento, setEvento] = useState<OpcaoBusca | null>(null);
  const [itens, setItens] = useState<ItemUI[]>([]);
  const [locais, setLocais] = useState<LocalUI[]>([]);
  const [historico, setHistorico] = useState<any[]>([]);
  const [alocacoes, setAlocacoes] = useState<any[]>([]);
  const [tabelas, setTabelas] = useState<{ id: number; nome: string; tipo: string }[]>([]);
  const [disp, setDisp] = useState<{ linhas: LinhaDisponibilidade[]; temFalta: boolean } | null>(null);
  // sublocação (2026-11-20): "Sublocar o que falta" e o painel da OS
  const [sublocar, setSublocar] = useState<InicialSublocacao | null>(null);
  const [versaoSub, setVersaoSub] = useState(0);
  const [verificando, setVerificando] = useState(false);
  const [precificando, setPrecificando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [alterado, setAlterado] = useState(false);
  const [diasManual, setDiasManual] = useState(false);
  const [acesso, setAcesso] = useState<AcessoTela | null>(null);
  const [vendedores, setVendedores] = useState<{ id: number; nome: string }[]>([]);
  const [carteira, setCarteira] = useState<{ vendedor_id: number; nome: string } | null>(null);
  const [descPendente, setDescPendente] = useState(false);
  const [regrasComissao, setRegrasComissao] = useState<Record<number, RegraComissao>>({});
  // Montagem, desmontagem e retorno depois de aprovar (inclusive ficha do P2S)
  // Evento corporativo: perguntado ao criar; checklist obrigatório para aprovar
  const [corporativo, setCorporativo] = useState<boolean | null>(null);
  // Condições de pagamento cadastradas (Financeiro → Parâmetros); vazia = SQL ainda não rodado
  const [condicoes, setCondicoes] = useState<CondicaoPagamento[]>([]);
  const [checklistCorp, setChecklistCorp] = useState<ChecklistCorporativo>(checklistVazio);
  const [perguntaCorp, setPerguntaCorp] = useState(false);
  const [datasOp, setDatasOp] = useState<{ data_montagem: string; data_desmontagem: string; data_retorno: string } | null>(null);

  const doP2s = fichaInfo?.origem === 'P2S';
  const podeAlterar = !!acesso && (ehNova ? acesso.podeCriar : acesso.podeEditar);
  const editavel = EDITAVEIS.includes(status) && !doP2s && podeAlterar;
  const podeAlterarDatasOp = !ehNova && !editavel && !!acesso?.podeEditar && ['RESERVADA', 'EM_LOCACAO'].includes(status);
  const diasEvento = dataValida(cab.data_inicio) && dataValida(cab.data_fim) && cab.data_fim >= cab.data_inicio ? diasInclusivos(cab.data_inicio, cab.data_fim) : null;
  const diasCobrados = Math.max(1, Number(cab.dias_cobrados) || diasEvento || 1);
  // Bloco de Datas: valor em tela (inclui a alteração pós-aprovação), dia da semana e conferência da ordem
  const valorData = (k: keyof Cabecalho): string => String((datasOp && k in datasOp ? datasOp[k as keyof typeof datasOp] : cab[k]) || '');
  const diaSemana = (iso: string) => dataValida(iso) ? new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long' }) : '';
  const avisosDatas = (() => {
    const [sa, mo, ini, fim, de, re] = (['data_saida', 'data_montagem', 'data_inicio', 'data_fim', 'data_desmontagem', 'data_retorno'] as (keyof Cabecalho)[]).map(valorData);
    const v = dataValida, a: string[] = [];
    if (v(sa) && v(mo) && sa > mo) a.push('A saída precisa ser na montagem ou antes.');
    if (v(mo) && v(ini) && mo > ini) a.push('A montagem precisa ser no início do evento ou antes.');
    if (v(ini) && v(fim) && fim < ini) a.push('O fim do evento precisa ser no início ou depois.');
    if (v(de) && v(fim) && de < fim) a.push('A desmontagem precisa ser no fim do evento ou depois.');
    if (v(re) && v(de) && re < de) a.push('O retorno precisa ser na desmontagem ou depois.');
    const prim = [sa, mo, ini].find(v), ult = [re, de, fim].find(v);
    const agenda = prim && ult && ult >= prim ? { de: prim, ate: ult, dias: diasInclusivos(prim, ult) } : null;
    return { avisos: a, agenda };
  })();

  // ---------------- carregar ----------------
  const aplicarFicha = (info: any) => {
    const f = info.ficha;
    setEmpresas(info.empresas);
    setAcesso(info.acesso || null);
    setVendedores(info.vendedores || []);
    setCarteira(info.carteira || null);
    setDescPendente(!!info.descontoPendente);
    setRegrasComissao(info.regrasComissao || {});
    setCondicoes(info.condicoes || []);
    setFichaInfo(f);
    setStatus(f.status);
    setCorporativo(f.evento_corporativo ?? null);
    setChecklistCorp(normalizarChecklist(f.checklist_corporativo));
    setCab({
      empresa_id: f.empresa_id, modalidade: f.modalidade,
      contato_nome: f.contato_nome || '', contato_telefone: f.contato_telefone || '', contato_email: f.contato_email || '',
      vendedor_id: f.vendedor_id ?? null, vendedor_nome: f.vendedor_nome || '', local_entrega: f.local_entrega || '', endereco_estande: f.endereco_estande || '',
      data_saida: f.data_saida || '', data_montagem: f.data_montagem || '', data_inicio: f.data_inicio || '', data_fim: f.data_fim || '',
      data_desmontagem: f.data_desmontagem || '', data_retorno: f.data_retorno || '',
      dias_cobrados: f.dias_cobrados ? String(f.dias_cobrados) : '',
      validade_orcamento: f.validade_orcamento || '', condicao_pagamento: f.condicao_pagamento || '', condicao_pagamento_id: f.condicao_pagamento_id ?? null, forma_pagamento: f.forma_pagamento || '',
      observacoes: f.observacoes || '', observacoes_internas: f.observacoes_internas || '',
      desconto: Number(f.desconto_valor) ? mostrar(Number(f.desconto_valor)) : '',
    });
    setDiasManual(Boolean(f.dias_cobrados && f.data_inicio && f.data_fim && f.dias_cobrados !== diasInclusivos(f.data_inicio, f.data_fim)));
    setCliente(info.cliente);
    setEvento(info.evento);
    setLocais((info.locais || []).map((l: any) => ({ ref: `id:${l.id}`, id: l.id, nome: l.nome || '', responsavel: l.responsavel || '', observacoes: l.observacoes || '' })));
    setItens((info.itens || []).map((i: any) => ({
      chave: novaChave(), id: i.id, tipo: i.tipo, produto_id: i.produto_id, produto_codigo: i.produto_codigo, unidade: i.produto_unidade,
      controle: i.produto_controle, descricao: i.descricao, quantidade: mostrarQtd(Number(i.quantidade)),
      dias: i.dias && Number(i.dias) !== (f.dias_cobrados || 0) ? String(i.dias) : '',
      valor_unitario: mostrar(Number(i.valor_unitario)), desconto: Number(i.desconto_valor) ? mostrar(Number(i.desconto_valor)) : '',
      origem: i.origem_preco || null, preco_manual: !!i.preco_manual, semPreco: null, observacoes: i.observacoes || '',
      led: i.led_espec || null, led_largura: i.led_largura_m ? mostrar(Number(i.led_largura_m)) : '', led_altura: i.led_altura_m ? mostrar(Number(i.led_altura_m)) : '',
      local: i.local_id ? `id:${i.local_id}` : null,
    })));
    setHistorico(info.historico || []);
    setAlocacoes(info.alocacoes || []);
    setAlterado(false);
  };

  const carregar = async () => {
    setCarregando(true);
    if (ehNova) {
      const r = await contextoNovaFichaAction(accessToken);
      if (!r.ok) { toast(r.erro || 'Erro.', 'error'); setCarregando(false); return; }
      setEmpresas(r.info.empresas);
      setAcesso(r.info.acesso || null);
      setVendedores(r.info.vendedores || []);
      setRegrasComissao(r.info.regrasComissao || {});
      setCondicoes(r.info.condicoes || []);
      const a = r.info.acesso as AcessoTela | undefined;
      setCab(cabecalhoVazio(r.info.empresas[0]?.id || 0, a?.vendedorNome || r.info.usuario || '', a?.vendedorId ?? null, r.info.empresas[0]?.validadeDias || 7));
      setCorporativo(null); setChecklistCorp(checklistVazio()); setPerguntaCorp(true);
    } else {
      const r = await carregarFichaAction(fichaIdUrl!, accessToken);
      if (!r.ok) { toast(r.erro || 'Erro ao carregar a ficha.', 'error'); setCarregando(false); return; }
      aplicarFicha(r.info);
    }
    setCarregando(false);
  };

  useEffect(() => {
    if (!authLoading && !acessoNegado && !erro && accessToken) carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, idParam]);

  // aviso ao sair com alteração não salva
  useEffect(() => {
    if (!alterado) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [alterado]);

  const mudarCab = (parcial: Partial<Cabecalho>) => { setCab(c => ({ ...c, ...parcial })); setAlterado(true); };

  // dias cobrados acompanham o evento até o usuário mexer
  useEffect(() => {
    if (!diasManual && diasEvento) setCab(c => (c.dias_cobrados === String(diasEvento) ? c : { ...c, dias_cobrados: String(diasEvento) }));
  }, [diasEvento, diasManual]);

  // ---------------- buscas ----------------
  const buscarClientes = useCallback(async (t: string) => { const r = await buscarClientesFichaAction(t, accessToken); return r.ok ? r.info : []; }, [accessToken]);
  const buscarEventos = useCallback(async (t: string) => { const r = await buscarEventosFichaAction(t, accessToken); return r.ok ? r.info : []; }, [accessToken]);
  const buscarProdutos = useCallback(async (t: string) => {
    const r = await buscarProdutosFichaAction(t, accessToken);
    return r.ok ? (r.info as any[]).map(p => ({
      id: p.id, nome: p.nome_item,
      detalhe: [p.codigo_formatado, p.unidade, p.categoria_nome, p.eh_kit ? 'KIT' : null, p.controle_locacao === 'INDIVIDUAL' ? 'por patrimônio' : null].filter(Boolean).join(' · '),
      extra: p,
    })) : [];
  }, [accessToken]);

  // ---------------- preço ----------------
  const diasDoItem = (i: ItemUI) => Math.max(1, Number(i.dias) || diasCobrados);

  const precificar = async (alvo: ItemUI[], silencioso = false) => {
    const elegiveis = alvo.filter(i => i.produto_id && (i.tipo === 'EQUIPAMENTO' || i.tipo === 'KIT') && !i.preco_manual);
    if (!elegiveis.length) return;
    if (!dataValida(cab.data_inicio)) { if (!silencioso) toast('Informe o início do evento para calcular o preço.', 'info'); return; }
    setPrecificando(true);
    const r = await precificarFichaAction({
      empresa_id: cab.empresa_id, parceiro_id: cliente ? Number(cliente.id) : null, evento_id: evento ? String(evento.id) : null,
      data_inicio: cab.data_inicio, modalidade: cab.modalidade,
      itens: elegiveis.map(i => ({ chave: i.chave, produto_id: i.produto_id!, dias: diasDoItem(i) })),
    }, accessToken);
    setPrecificando(false);
    if (!r.ok) { if (!silencioso) toast(r.erro || 'Erro ao calcular preço.', 'error'); return; }
    setTabelas(r.info.tabelas);
    const precos = r.info.precos as Record<string, { valor_unitario: number | null; origem: OrigemPreco | null; motivo?: string }>;
    setItens(prev => prev.map(i => {
      const p = precos[i.chave];
      if (!p || i.preco_manual) return i;
      return { ...i, valor_unitario: p.valor_unitario === null ? i.valor_unitario : mostrar(p.valor_unitario), origem: p.origem, semPreco: p.valor_unitario === null ? (p.motivo || 'Sem preço na tabela') : null };
    }));
    setAlterado(true);
  };

  // Reprecifica automaticamente quando muda o que afeta o preço
  const chavePreco = `${cab.empresa_id}|${cliente?.id || ''}|${evento?.id || ''}|${cab.data_inicio}|${cab.modalidade}|${diasCobrados}`;
  const ultimaChavePreco = useRef<string | null>(null);
  useEffect(() => {
    if (carregando || !editavel) return;
    if (ultimaChavePreco.current === null) { ultimaChavePreco.current = chavePreco; return; }
    if (ultimaChavePreco.current === chavePreco) return;
    ultimaChavePreco.current = chavePreco;
    const t = setTimeout(() => { precificar(itens, true); }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chavePreco, carregando]);

  // ---------------- itens ----------------
  const adicionarProduto = (o: OpcaoBusca, local: string | null = null) => {
    const p = o.extra as any;
    const novo: ItemUI = {
      chave: novaChave(), id: null, tipo: p.eh_kit ? 'KIT' : 'EQUIPAMENTO', produto_id: p.id, produto_codigo: p.codigo_formatado, unidade: p.unidade,
      controle: p.controle_locacao, descricao: p.nome_item, quantidade: '1', dias: '', valor_unitario: '', desconto: '',
      origem: null, preco_manual: false, semPreco: null, observacoes: '',
      led: p.led || null, led_largura: '', led_altura: '', local,
    };
    setItens(prev => [...prev, novo]);
    setAlterado(true);
    setDisp(null);
    precificar([novo], true);
  };

  const adicionarLivre = (tipo: TipoItem, local: string | null = null) => {
    setItens(prev => [...prev, {
      chave: novaChave(), id: null, tipo, produto_id: null, produto_codigo: null, unidade: null, controle: null,
      descricao: tipo === 'FRETE' ? 'Frete' : tipo === 'SERVICO' ? 'Montagem e operação técnica' : '', quantidade: '1', dias: '',
      valor_unitario: '', desconto: '', origem: null, preco_manual: true, semPreco: null, observacoes: '',
      led: null, led_largura: '', led_altura: '', local,
    }]);
    setAlterado(true);
  };

  const mudarItem = (chave: string, parcial: Partial<ItemUI>, reprecificar = false) => {
    const atual = itens.find(i => i.chave === chave);
    setItens(prev => prev.map(i => (i.chave === chave ? { ...i, ...parcial } : i)));
    setAlterado(true);
    if ('quantidade' in parcial || 'dias' in parcial) setDisp(null);
    if (reprecificar && atual) precificar([{ ...atual, ...parcial }], true);
  };

  // painel de LED: largura × altura (m) → gabinetes inteiros → quantidade = m² real
  const mudarMedidaLed = (i: ItemUI, parcial: { led_largura?: string; led_altura?: string }) => {
    const prox = { ...i, ...parcial };
    const m = prox.led ? calcularLed(prox.led, lerValor(prox.led_largura) || 0, lerValor(prox.led_altura) || 0) : null;
    mudarItem(i.chave, { ...parcial, ...(m ? { quantidade: mostrarQtd(m.m2) } : {}) });
  };

  const removerItem = (chave: string) => { setItens(prev => prev.filter(i => i.chave !== chave)); setAlterado(true); setDisp(null); };
  // move dentro da própria seção (Equipamentos ou Serviços / Extras)
  const moverItem = (chave: string, dir: -1 | 1) => {
    setItens(prev => {
      const idx = prev.findIndex(i => i.chave === chave);
      if (idx < 0) return prev;
      const sec = secaoItem(prev[idx]);
      let alvo = idx + dir;
      while (alvo >= 0 && alvo < prev.length && (secaoItem(prev[alvo]) !== sec || prev[alvo].local !== prev[idx].local)) alvo += dir;
      if (alvo < 0 || alvo >= prev.length) return prev;
      const c = [...prev]; [c[idx], c[alvo]] = [c[alvo], c[idx]]; return c;
    });
    setAlterado(true);
  };

  // ---------------- locais (salas / estandes) ----------------
  const adicionarLocal = () => {
    const nome = `Local ${locais.length + 1}`;
    setLocais(prev => [...prev, { ref: novaChave(), id: null, nome, responsavel: '', observacoes: '' }]);
    setAlterado(true);
  };
  const mudarLocal = (ref: string, parcial: Partial<LocalUI>) => { setLocais(prev => prev.map(l => (l.ref === ref ? { ...l, ...parcial } : l))); setAlterado(true); };
  const moverLocal = (ref: string, dir: -1 | 1) => {
    setLocais(prev => {
      const i = prev.findIndex(l => l.ref === ref), j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const c = [...prev]; [c[i], c[j]] = [c[j], c[i]]; return c;
    });
    setAlterado(true);
  };
  const duplicarLocal = (ref: string) => {
    const orig = locais.find(l => l.ref === ref);
    if (!orig) return;
    const nomes = new Set(locais.map(l => l.nome.trim().toLowerCase()));
    let nome = `${orig.nome} (cópia)`;
    for (let k = 2; nomes.has(nome.toLowerCase()); k++) nome = `${orig.nome} (cópia ${k})`;
    const novo: LocalUI = { ...orig, ref: novaChave(), id: null, nome };
    setLocais(prev => { const c = [...prev]; c.splice(prev.findIndex(l => l.ref === ref) + 1, 0, novo); return c; });
    setItens(prev => [...prev, ...prev.filter(i => i.local === ref).map(i => ({ ...i, chave: novaChave(), id: null, local: novo.ref }))]);
    setAlterado(true);
    setDisp(null);
  };
  const removerLocal = async (ref: string) => {
    const l = locais.find(x => x.ref === ref);
    const qtd = itens.filter(i => i.local === ref).length;
    if (qtd && !(await confirmar({ title: 'Remover local', confirmLabel: 'Remover', message: `Remover "${l?.nome || 'local'}"? Os ${qtd} item(ns) dele não são apagados: passam para Geral.` }))) return;
    setLocais(prev => prev.filter(x => x.ref !== ref));
    setItens(prev => prev.map(i => (i.local === ref ? { ...i, local: null } : i)));
    setAlterado(true);
  };

  // ---------------- totais ----------------
  const totalItem = (i: ItemUI) => {
    const q = lerValor(i.quantidade) || 0, vu = lerValor(i.valor_unitario) || 0, d = lerValor(i.desconto) || 0;
    return [q, vu, d].some(Number.isNaN) ? 0 : Math.round((q * vu - d) * 100) / 100;
  };
  const ehEquip = (t: TipoItem) => t === 'EQUIPAMENTO' || t === 'KIT';
  const totEquip = itens.filter(i => ehEquip(i.tipo)).reduce((s, i) => s + totalItem(i), 0);
  const totServ = itens.filter(i => !ehEquip(i.tipo)).reduce((s, i) => s + totalItem(i), 0);
  const descontoGeral = lerValor(cab.desconto) || 0;
  const totalGeral = totEquip + totServ - (Number.isNaN(descontoGeral) ? 0 : descontoGeral);

  // ---------------- disponibilidade ----------------
  const datasAtuais = () => ({
    data_saida: cab.data_saida || null, data_montagem: cab.data_montagem || null, data_inicio: cab.data_inicio, data_fim: cab.data_fim,
    data_desmontagem: cab.data_desmontagem || null, data_retorno: cab.data_retorno || null,
  });

  const podeSublocarOs = !ehNova && !!fichaIdUrl && !doP2s && !!acesso?.podeEditar && ['ORCAMENTO', 'ENVIADO', 'APROVADO', 'RESERVADA', 'EM_LOCACAO'].includes(status);
  const abrirSublocarFaltas = () => {
    const faltas = (disp?.linhas || []).filter(l => l.falta > 0);
    if (!faltas.length || !fichaIdUrl) return;
    setSublocar({
      empresa_id: cab.empresa_id, ficha_reserva_id: fichaIdUrl, osRotulo: `${numeroFicha(fichaIdUrl)} — ${cliente?.nome || ''}`,
      data_retirada: faltas.map(l => l.periodo.inicio).sort()[0], data_devolucao: faltas.map(l => l.periodo.fim).sort().reverse()[0],
      itens: faltas.map(l => ({ produto_id: l.produto_id, nome: l.nome, codigo: l.codigo, quantidade: String(l.falta).replace('.', ','), valor_unitario: '' })),
    });
  };
  const abrirSublocarAvulsa = () => {
    if (!fichaIdUrl) return;
    setSublocar({ empresa_id: cab.empresa_id, ficha_reserva_id: fichaIdUrl, osRotulo: `${numeroFicha(fichaIdUrl)} — ${cliente?.nome || ''}`, data_retirada: cab.data_saida || cab.data_montagem || cab.data_inicio, data_devolucao: cab.data_retorno || cab.data_desmontagem || cab.data_fim, itens: [] });
  };

  const verificar = async () => {
    const demanda = itens.filter(i => ehEquip(i.tipo) && i.produto_id).map(i => ({ produto_id: i.produto_id!, quantidade: lerValor(i.quantidade) || 0 }));
    if (!demanda.length) return toast('Adicione equipamentos para verificar.', 'info');
    setVerificando(true);
    const r = await verificarDisponibilidadeFichaAction({ ficha_id: fichaIdUrl, empresa_id: cab.empresa_id, datas: datasAtuais(), itens: demanda }, accessToken);
    setVerificando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao verificar.', 'error');
    setDisp(r.info);
    toast(r.info.temFalta ? 'Há falta de equipamento no período.' : 'Tudo disponível no período.', r.info.temFalta ? 'error' : 'success');
  };

  // ---------------- salvar ----------------
  const montarDados = (): DadosFicha | string => {
    if (!cliente) return 'Escolha o cliente.';
    if (ehNova && corporativo === null) return 'Responda se é um evento corporativo (quadro Evento corporativo).';
    if (!dataValida(cab.data_inicio) || !dataValida(cab.data_fim)) return 'Informe o início e o fim do evento.';
    const desc = lerValor(cab.desconto);
    if (Number.isNaN(desc)) return 'Desconto geral inválido.';
    for (const l of locais) if (!l.nome.trim()) return 'Há local sem nome.';
    const itensOut = [];
    const ordemLocais = [...locais.map(l => l.ref), null];
    const ordenados = ordemLocais.flatMap(ref => {
      const doLocal = itens.filter(x => (x.local && locais.some(l => l.ref === x.local) ? x.local : null) === ref);
      return [...doLocal.filter(x => secaoItem(x) === 'EQUIP'), ...doLocal.filter(x => secaoItem(x) === 'SERV')];
    });
    for (const i of ordenados) {
      const q = lerValor(i.quantidade), vu = lerValor(i.valor_unitario), d = lerValor(i.desconto);
      if (q === null || Number.isNaN(q) || q <= 0) return `Quantidade inválida em "${i.descricao || ROTULO_TIPO[i.tipo]}".`;
      if (Number.isNaN(vu) || Number.isNaN(d)) return `Valor inválido em "${i.descricao || ROTULO_TIPO[i.tipo]}".`;
      if (!i.descricao.trim()) return 'Há item sem descrição.';
      itensOut.push({
        id: i.id, tipo: i.tipo, produto_id: i.produto_id, descricao: i.descricao, quantidade: q, dias: ehEquip(i.tipo) ? diasDoItem(i) : (Number(i.dias) || null),
        valor_unitario: vu || 0, desconto_valor: d || 0, origem_preco: i.preco_manual ? (i.origem ? { ...i.origem, sugerido: true } : null) : i.origem,
        preco_manual: i.preco_manual, observacoes: i.observacoes || null,
        led_largura_m: i.led ? lerValor(i.led_largura) : null, led_altura_m: i.led ? lerValor(i.led_altura) : null,
        local_ref: i.local && locais.some(l => l.ref === i.local) ? i.local : null,
      });
    }
    return {
      id: fichaIdUrl, empresa_id: cab.empresa_id, modalidade: cab.modalidade, parceiro_id: Number(cliente.id),
      contato_nome: cab.contato_nome, contato_telefone: cab.contato_telefone, contato_email: cab.contato_email,
      evento_id: evento ? String(evento.id) : null, tabela_preco_id: tabelas[0]?.id || fichaInfo?.tabela_preco_id || null,
      vendedor_id: cab.vendedor_id, vendedor_nome: cab.vendedor_nome, local_entrega: cab.local_entrega, endereco_estande: cab.endereco_estande,
      ...datasAtuais(), dias_cobrados: diasCobrados, validade_orcamento: cab.validade_orcamento || null,
      condicao_pagamento: cab.condicao_pagamento, forma_pagamento: cab.forma_pagamento || null,
      ...(condicoes.length ? { condicao_pagamento_id: cab.condicao_pagamento_id } : {}), observacoes: cab.observacoes, observacoes_internas: cab.observacoes_internas,
      desconto_valor: desc || 0, itens: itensOut,
      evento_corporativo: corporativo, checklist_corporativo: corporativo ? checklistCorp : null,
      locais: locais.map(l => ({ ref: l.ref, id: l.id, nome: l.nome.trim(), responsavel: l.responsavel || null, observacoes: l.observacoes || null })),
    };
  };

  const salvar = async (): Promise<number | null> => {
    const dados = montarDados();
    if (typeof dados === 'string') { toast(dados, 'error'); return null; }
    setSalvando(true);
    const r = await salvarFichaAction(dados, accessToken);
    setSalvando(false);
    if (!r.ok) {
      toast(r.erro || 'Erro ao salvar.', 'error');
      if (r.info?.faltas) setDisp({ linhas: r.info.faltas, temFalta: true });
      return null;
    }
    toast(ehNova ? 'Orçamento criado.' : 'Ficha salva.', 'success');
    if (r.info.aviso) toast(r.info.aviso, 'error');
    setAlterado(false);
    if (ehNova) { router.replace(`${ROTA}/${r.info.id}`); return r.info.id; }
    const rec = await carregarFichaAction(r.info.id, accessToken);
    if (rec.ok) aplicarFicha(rec.info);
    return r.info.id;
  };

  // ---------------- status ----------------
  const executar = async (acao: AcaoStatus) => {
    if (!fichaIdUrl) return;
    let motivo: string | null = null;
    if (acao === 'PERDER' || acao === 'CANCELAR') {
      motivo = await pedir({ title: acao === 'PERDER' ? 'Orçamento perdido' : 'Cancelar ficha', message: acao === 'PERDER' ? 'Por que o orçamento foi perdido? (preço, prazo, falta de equipamento, cliente desistiu…)' : 'Motivo do cancelamento:', placeholder: 'Motivo' });
      if (motivo === null) return;
      if (!motivo.trim()) return toast('Informe o motivo.', 'error');
    } else if (acao === 'RESERVAR') {
      if (!doP2s && condicoes.length && !cab.condicao_pagamento_id) {
        document.getElementById('condicao-pagamento')?.focus();
        return toast('Antes de aprovar, escolha a condição de pagamento (quadro Comercial) — sem ela não dá para faturar.', 'error');
      }
      if (!doP2s && !cab.forma_pagamento) {
        document.getElementById('forma-pagamento')?.focus();
        return toast('Antes de aprovar, defina a forma de pagamento (quadro Comercial) — sem ela não dá para faturar.', 'error');
      }
      if (!doP2s && corporativo === null) {
        document.getElementById('evento-corporativo')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return toast('Antes de aprovar, responda se é um evento corporativo.', 'error');
      }
      if (!doP2s && corporativo) {
        const pend = pendenciasChecklist(checklistCorp);
        if (pend.length) {
          document.getElementById('evento-corporativo')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return toast(`Evento corporativo: complete o checklist antes de aprovar — falta ${pend.join('; ')}.`, 'error');
        }
      }
      if (!(await confirmar({ title: 'Aprovar e reservar', confirmLabel: 'Reservar', message: 'O cliente aprovou? Os equipamentos serão reservados para o período (incluindo dias de preparo e retorno). Se faltar algo, nada é reservado e a lista de faltas aparece.' }))) return;
    } else if (acao === 'DESFAZER_RESERVA') {
      if (!(await confirmar({ title: 'Desfazer reserva', danger: true, confirmLabel: 'Desfazer', message: 'Os equipamentos voltam a ficar livres e a ficha volta para "Enviado".' }))) return;
    }
    if (alterado) {
      const ok = await confirmar({ title: 'Salvar antes', confirmLabel: 'Salvar e continuar', message: 'Há alterações não salvas. Salvar a ficha antes de continuar?' });
      if (!ok) return;
      const id = await salvar();
      if (!id) return;
    }
    setSalvando(true);
    const r = await mudarStatusFichaAction(fichaIdUrl, acao, motivo, accessToken);
    setSalvando(false);
    if (!r.ok) {
      toast(r.erro || 'Erro.', 'error');
      if (r.info?.faltas?.length) setDisp({ linhas: r.info.faltas, temFalta: true });
      return;
    }
    toast(`Ficha: ${STATUS_FICHA[r.info.status as StatusFicha]?.rotulo || r.info.status}.`, 'success');
    const rec = await carregarFichaAction(fichaIdUrl, accessToken);
    if (rec.ok) aplicarFicha(rec.info);
  };

  const duplicar = async () => {
    if (!fichaIdUrl) return;
    if (!(await confirmar({ title: 'Duplicar ficha', confirmLabel: 'Duplicar', message: 'Cria um orçamento novo com os mesmos dados e itens (sem reserva).' }))) return;
    const r = await duplicarFichaAction(fichaIdUrl, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro ao duplicar.', 'error');
    toast('Orçamento duplicado.', 'success');
    router.push(`${ROTA}/${r.info.id}`);
  };

  const aprovarDesconto = async () => {
    if (!fichaIdUrl) return;
    if (!(await confirmar({ title: 'Aprovar desconto', confirmLabel: 'Aprovar', message: `Aprovar o desconto de ${Number(fichaInfo?.desconto_pct || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% sobre a tabela? Depois disso a ficha pode ser enviada e reservada.` }))) return;
    setSalvando(true);
    const r = await aprovarDescontoFichaAction(fichaIdUrl, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao aprovar.', 'error');
    toast('Desconto aprovado.', 'success');
    const rec = await carregarFichaAction(fichaIdUrl, accessToken);
    if (rec.ok) aplicarFicha(rec.info);
  };

  const salvarDatasOp = async () => {
    if (!fichaIdUrl || !datasOp) return;
    setSalvando(true);
    const r = await alterarDatasOperacaoFichaAction(fichaIdUrl, datasOp, accessToken);
    setSalvando(false);
    if (!r.ok) {
      const faltas = (r.info?.faltas || []) as LinhaDisponibilidade[];
      return toast([r.erro || 'Erro ao alterar as datas.', ...faltas.slice(0, 5).map(l => `${l.nome}: faltam ${l.falta}`)].join(' · '), 'error');
    }
    toast(r.info?.mudancas?.length ? 'Datas alteradas.' : 'Nada mudou.', 'success');
    setDatasOp(null);
    const rec = await carregarFichaAction(fichaIdUrl, accessToken);
    if (rec.ok) aplicarFicha(rec.info);
  };

  const excluir = async () => {
    if (!fichaIdUrl) return;
    if (!(await confirmar({ title: 'Excluir ficha', danger: true, confirmLabel: 'Excluir', message: 'Apaga a ficha de vez (itens, histórico e propostas canceladas). Não dá para desfazer. Se ela teve movimento, prefira Cancelar.' }))) return;
    setSalvando(true);
    const r = await excluirFichaAction(fichaIdUrl, accessToken);
    setSalvando(false);
    if (!r.ok) return toast(r.erro || 'Erro ao excluir.', 'error');
    toast('Ficha excluída.', 'success');
    setAlterado(false);
    router.push(ROTA);
  };

  const voltar = async () => {
    if (alterado && !(await confirmar({ title: 'Sair sem salvar', danger: true, confirmLabel: 'Sair', message: 'Há alterações não salvas. Sair mesmo assim?' }))) return;
    router.push(ROTA);
  };

  // reservas por item (peças)
  const alocPorItem = useMemo(() => {
    const m = new Map<number, { qtd: number; pecas: string[] }>();
    for (const a of alocacoes) {
      if (!a.ficha_item_id) continue;
      const x = m.get(a.ficha_item_id) || { qtd: 0, pecas: [] };
      x.qtd += Number(a.quantidade) || 0;
      if (a.patrimonio) x.pecas.push(a.patrimonio);
      m.set(a.ficha_item_id, x);
    }
    return m;
  }, [alocacoes]);
  const faltaPorProduto = useMemo(() => new Map((disp?.linhas || []).map(l => [l.produto_id, l])), [disp]);

  // ============================================================================
  if (authLoading || (carregando && !acessoNegado && !erro)) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Orçamentos e Reservas." voltarPara="/admin/locacoes" />;
  if (!ehNova && !fichaInfo) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full">
          <p className="text-sm text-muted mb-6">Ficha não encontrada ou sem acesso.</p>
          <button onClick={() => router.push(ROTA)} className={`${botaoCls('primario', 'sm')} w-full`}>Voltar</button>
        </div>
      </div>
    );
  }

  const inputCls = cls.input;
  const labelCls = cls.rotulo;
const cardCls = 'bg-surface rounded-xl border border-line shadow-sm p-4 md:p-6';
  const btn = 'px-4 py-2 rounded-lg font-semibold text-[11px] disabled:opacity-40';

  // itens divididos em Equipamentos e Serviços / Extras
  const itensEquip = itens.filter(i => secaoItem(i) === 'EQUIP');
  const itensServ = itens.filter(i => secaoItem(i) === 'SERV');
  const linhaItem = (i: ItemUI, idx: number, total: number) => {
    const equip = ehEquip(i.tipo);
    const linhaDisp = i.produto_id ? faltaPorProduto.get(i.produto_id) : undefined;
    const res = i.id ? alocPorItem.get(i.id) : undefined;
    return (
        <tr key={i.chave} className={`${tab.linha} align-top`}>
          <td className="px-3 py-2 whitespace-nowrap">
            {editavel && (
              <span className="flex flex-col text-subtle">
                <button onClick={() => moverItem(i.chave, -1)} disabled={idx === 0} className="hover:text-muted disabled:opacity-30 leading-none">▲</button>
                <button onClick={() => moverItem(i.chave, 1)} disabled={idx === total - 1} className="hover:text-muted disabled:opacity-30 leading-none">▼</button>
              </span>
            )}
          </td>
          <td className="px-3 py-2 min-w-[260px]">
            <div className="flex items-center gap-2 mb-1">
              <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${equip ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-700'}`}>{ROTULO_TIPO[i.tipo]}</span>
              {i.controle === 'INDIVIDUAL' && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-surface-muted text-muted">patrimônio</span>}
              {i.produto_codigo && <span className="text-[11px] text-subtle">{i.produto_codigo}{i.unidade ? ` · ${i.unidade}` : ''}</span>}
            </div>
            {equip ? (
              <p className="font-semibold text-title">{i.descricao}</p>
            ) : (
              <input value={i.descricao} onChange={e => mudarItem(i.chave, { descricao: e.target.value })} disabled={!editavel} placeholder="Descrição"
                className="w-full border border-line rounded px-2 py-1 font-semibold text-title disabled:bg-transparent disabled:border-transparent" />
            )}
            {locais.length > 0 && editavel && (
              <select value={i.local || ''} onChange={e => mudarItem(i.chave, { local: e.target.value || null })} title="Mover para outro local"
                className="mt-1 text-[11px] border border-line rounded px-1.5 py-0.5 text-muted max-w-[220px]">
                {locais.map(l => <option key={l.ref} value={l.ref}>{l.nome || 'Local sem nome'}</option>)}
                <option value="">Geral (sem local)</option>
              </select>
            )}
            {equip && i.origem && !i.preco_manual && <p className="text-[11px] text-subtle mt-0.5">{descreverOrigem(i.origem)}</p>}
            {equip && i.preco_manual && <p className="text-[11px] text-amber-600 font-semibold mt-0.5">preço manual{i.origem ? ` · tabela: ${descreverOrigem(i.origem)}` : ''}</p>}
            {equip && i.semPreco && !i.preco_manual && <p className="text-[11px] text-red-500 font-semibold mt-0.5"><Icone emoji="⚠" /> {i.semPreco} — informe o valor</p>}
            {linhaDisp && (
              <p className={`text-[11px] font-semibold mt-0.5 ${linhaDisp.falta > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                {linhaDisp.falta > 0 ? <><Icone emoji="✖" />{` faltam ${mostrarQtd(linhaDisp.falta)} (disponível ${mostrarQtd(linhaDisp.disponivel)} de ${mostrarQtd(linhaDisp.capacidade)})`}</> : <><Icone emoji="✔" />{` disponível (${mostrarQtd(linhaDisp.disponivel)} livres)`}</>}
              </p>
            )}
            {res && <p className="text-[11px] text-emerald-700 mt-0.5">Reservado: {res.pecas.length ? res.pecas.join(', ') : mostrarQtd(res.qtd)}</p>}
            {i.led && (() => {
              const m = calcularLed(i.led, lerValor(i.led_largura) || 0, lerValor(i.led_altura) || 0);
              return (
                <div className="mt-1.5 bg-blue-50/60 border border-blue-100 rounded-lg p-2">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-title">
                    Painel:
                    <input value={i.led_largura} onChange={e => mudarMedidaLed(i, { led_largura: e.target.value })} disabled={!editavel} placeholder="larg." inputMode="decimal" className="w-14 border border-line-strong rounded px-1.5 py-0.5 text-right disabled:bg-transparent" />
                    m ×
                    <input value={i.led_altura} onChange={e => mudarMedidaLed(i, { led_altura: e.target.value })} disabled={!editavel} placeholder="alt." inputMode="decimal" className="w-14 border border-line-strong rounded px-1.5 py-0.5 text-right disabled:bg-transparent" />
                    m
                  </div>
                  {m ? (
                    <div className="flex flex-col md:flex-row gap-3 mt-1.5 items-start">
                      <GradeLed colunas={m.colunas} linhas={m.linhas} />
                      <div>
                        <p className="text-[11px] text-blue-800">{resumoLed(m)}</p>
                        {i.led.padrao && <p className="text-[11px] text-amber-700 mt-1">Ficha técnica padrão (gabinete 50 × 50 cm{i.led.pitch_mm ? `, P${String(i.led.pitch_mm).replace('.', ',')}` : ''}). Cadastre o painel em Estoque → Equipamentos para peso, consumo e medidas exatas.</p>}
                      </div>
                    </div>
                  ) : <p className="text-[11px] text-subtle mt-1">Informe largura × altura: o sistema monta o grid de gabinetes, a quantidade vira os m² e a proposta traz a ficha técnica.</p>}
                </div>
              );
            })()}
          </td>
          <td className="p-1"><input value={i.quantidade} onChange={e => mudarItem(i.chave, { quantidade: e.target.value })} disabled={!editavel} inputMode="decimal" className="w-full border border-line rounded px-2 py-1 text-right disabled:bg-transparent disabled:border-transparent" /></td>
          <td className="p-1">
            {equip ? (
              <input value={i.dias} onChange={e => mudarItem(i.chave, { dias: e.target.value.replace(/\D/g, '') }, true)} disabled={!editavel} placeholder={String(diasCobrados)}
                className="w-full border border-line rounded px-2 py-1 text-right disabled:bg-transparent disabled:border-transparent" />
            ) : <span className="block text-right text-subtle px-2 py-1">—</span>}
          </td>
          <td className="p-1">
            <div className="flex items-center gap-1">
              <input placeholder="0,00" value={i.valor_unitario} onChange={e => mudarItem(i.chave, { valor_unitario: mascaraMoedaBR(e.target.value), preco_manual: true })} disabled={!editavel} inputMode="numeric"
                className={`w-full border rounded px-2 py-1 text-right disabled:bg-transparent disabled:border-transparent ${i.preco_manual && equip ? 'border-amber-300 bg-amber-50' : 'border-line'}`} />
              {equip && i.preco_manual && editavel && (
                <button onClick={() => mudarItem(i.chave, { preco_manual: false }, true)} title="Voltar ao preço da tabela" className="text-accent font-semibold text-sm">↺</button>
              )}
            </div>
          </td>
          <td className="p-1"><input value={i.desconto} onChange={e => mudarItem(i.chave, { desconto: mascaraMoedaBR(e.target.value) })} disabled={!editavel} inputMode="numeric" placeholder="—" className="w-full border border-line rounded px-2 py-1 text-right disabled:bg-transparent disabled:border-transparent tabular-nums" /></td>
          <td className="px-3 py-2 text-right font-semibold text-title whitespace-nowrap">{formatarMoeda(totalItem(i))}</td>
          <td className="px-3 py-2">{editavel && <button onClick={() => removerItem(i.chave)} title="Remover" className="text-subtle hover:text-red-500 text-lg leading-none">×</button>}</td>
        </tr>
    );
  };
  const tabelaItens = (lista: ItemUI[], vazio: string) => (
    <div className="overflow-x-auto">
      <table className={tab.tabela}>
        <thead>
          <tr className={tab.cabecalho}>
            <th className={`${tab.th} w-14`}></th>
            <th className={tab.th}>Item</th>
            <th className={`${tab.th} text-right w-20`}>Qtd</th>
            <th className={`${tab.th} text-right w-16`}>Dias</th>
            <th className={`${tab.th} text-right w-32`}>Valor unit.<span className="block text-[11px] normal-case text-subtle">período todo</span></th>
            <th className={`${tab.th} text-right w-24`}>Desconto</th>
            <th className={`${tab.th} text-right w-28`}>Total</th>
            <th className={`${tab.th} w-8`}></th>
          </tr>
        </thead>
        <tbody>
          {lista.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-subtle">{vazio}</td></tr>}
          {lista.map((i, idx) => linhaItem(i, idx, lista.length))}
        </tbody>
      </table>
    </div>
  );

  const botoesStatus: { acao: AcaoStatus; rotulo: string; cls: string }[] = [];
  if (!ehNova && !doP2s && acesso) {
    if (status === 'ORCAMENTO') botoesStatus.push({ acao: 'ENVIAR', rotulo: 'Marcar como enviado', cls: 'bg-surface border border-accent text-accent' });
    if (['ORCAMENTO', 'ENVIADO', 'APROVADO'].includes(status)) botoesStatus.push({ acao: 'RESERVAR', rotulo: '✔ Aprovar e reservar', cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' });
    if (['ENVIADO', 'APROVADO'].includes(status)) botoesStatus.push({ acao: 'VOLTAR_ORCAMENTO', rotulo: 'Voltar a orçamento', cls: 'bg-surface border border-line-strong text-muted' });
    if (status === 'RESERVADA') botoesStatus.push({ acao: 'DESFAZER_RESERVA', rotulo: 'Desfazer reserva', cls: 'bg-surface border border-amber-300 text-amber-700' });
    if (['ORCAMENTO', 'ENVIADO', 'APROVADO'].includes(status)) botoesStatus.push({ acao: 'PERDER', rotulo: 'Perdido', cls: 'bg-surface border border-red-200 text-red-600' });
    if (EDITAVEIS.includes(status)) botoesStatus.push({ acao: 'CANCELAR', rotulo: 'Cancelar', cls: 'bg-surface border border-red-200 text-red-600' });
    if (['PERDIDO', 'CANCELADA'].includes(status)) botoesStatus.push({ acao: 'REABRIR', rotulo: 'Reabrir', cls: 'bg-surface border border-accent text-accent' });
  }
  // permissões do usuário: perder/cancelar = excluir; o resto = editar
  const botoesPermitidos = botoesStatus.filter(b => (b.acao === 'PERDER' || b.acao === 'CANCELAR') ? acesso?.podeExcluir : acesso?.podeEditar);
  const podeExcluirFicha = !ehNova && !doP2s && !!acesso?.podeExcluir && ['ORCAMENTO', 'ENVIADO', 'PERDIDO', 'CANCELADA'].includes(status);

  // estimativa do desconto sobre a tabela (o servidor recalcula ao salvar)
  const referenciaTabela = itens.reduce((s, i) => {
    const q = lerValor(i.quantidade) || 0, vu = lerValor(i.valor_unitario) || 0;
    if ([q, vu].some(Number.isNaN)) return s;
    const ref = ehEquip(i.tipo) && i.origem?.valor_tabela !== undefined ? i.origem.valor_tabela : vu;
    return s + q * ref;
  }, 0);
  const descontoEstimadoPct = referenciaTabela > 0.009 ? Math.max(0, ((referenciaTabela - totalGeral) / referenciaTabela) * 100) : 0;
  const passaLimite = !!acesso && !acesso.podeAprovarDesconto && descontoEstimadoPct > acesso.descontoMaxPct + 0.005;

  // comissão prevista do vendedor da ficha (regra: tabela/prazo padrão = cheia; faixas de desconto e de prazo)
  const regraVend = cab.vendedor_id ? regrasComissao[cab.vendedor_id] : undefined;
  const diasNaoCobrados = diasEvento ? Math.max(0, diasEvento - diasCobrados) : 0;
  const comissaoPrevista = regraVend ? pctLocacaoAplicada(regraVend, descontoEstimadoPct, diasNaoCobrados) : null;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />
      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl">
          <button onClick={voltar} className={botaoCls('link')}>← Voltar à lista</button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-7xl mx-auto space-y-6">

          {/* ---------- topo ---------- */}
          <div className={cardCls}>
            <div className="flex flex-col lg:flex-row justify-between items-start gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-semibold text-title tracking-tight">{ehNova ? 'Novo orçamento' : doP2s ? `P2S ${fichaInfo.p2s_numero}` : numeroFicha(fichaIdUrl!)}</h1>
                  {doP2s && <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-orange-100 text-orange-700">importada do P2S · {rotuloStatusP2s(fichaInfo.p2s_status)}</span>}
                  <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS_FICHA[status]?.cls}`}>{comIcones(STATUS_FICHA[status]?.rotulo)}</span>
                  {alterado && <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-amber-100 text-amber-700">não salvo</span>}
                </div>
                {fichaInfo?.motivo_perda && <p className="text-xs text-red-600 mt-1">Motivo: {fichaInfo.motivo_perda}</p>}
                {fichaInfo?.aprovado_em && <p className="text-xs text-muted mt-1">Aprovado em {new Date(fichaInfo.aprovado_em).toLocaleString('pt-BR')} por {fichaInfo.aprovado_por}</p>}
                {doP2s && <p className="text-xs text-orange-700 mt-1">Ficha do PrimeStart, importada só para leitura (o P2S segue oficial). Alterações são feitas lá e chegam na próxima importação{fichaInfo?.p2s_sincronizado_em ? ` — última: ${new Date(fichaInfo.p2s_sincronizado_em).toLocaleString('pt-BR')}` : ''}. Use Duplicar para simular uma cópia aqui.</p>}
                {!editavel && !doP2s && EDITAVEIS.includes(status) && !podeAlterar && <p className="text-xs text-muted mt-1">Só leitura — seu usuário não pode alterar fichas.</p>}
                {!editavel && !doP2s && !EDITAVEIS.includes(status) && <p className="text-xs text-muted mt-1">Ficha {STATUS_FICHA[status]?.rotulo.toLowerCase()} — só leitura{['PERDIDO', 'CANCELADA'].includes(status) ? ' (use Reabrir para editar)' : ''}.</p>}
                {descPendente && (
                  <p className="text-xs text-amber-700 font-semibold mt-1">
                    <Icone emoji="⏳" /> Desconto de {Number(fichaInfo?.desconto_pct || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% sobre a tabela aguardando aprovação — não dá para enviar a proposta nem reservar antes.
                  </p>
                )}
                {!descPendente && Number(fichaInfo?.desconto_pct) > 0 && fichaInfo?.desconto_aprovado_por && (
                  <p className="text-[11px] text-muted mt-1">Desconto de {Number(fichaInfo.desconto_aprovado_pct).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% aprovado por {fichaInfo.desconto_aprovado_por}.</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {descPendente && acesso?.podeAprovarDesconto && (
                  <button onClick={aprovarDesconto} disabled={salvando || alterado} title={alterado ? 'Salve antes de aprovar' : ''} className={`${btn} bg-amber-500 hover:bg-amber-600 text-white`}><Icone emoji="✔" /> Aprovar desconto</button>
                )}
                {botoesPermitidos.map(b => (
                  <button key={b.acao} onClick={() => executar(b.acao)} disabled={salvando} className={`${btn} ${b.cls}`}>{comIcones(b.rotulo)}</button>
                ))}
                {!ehNova && acesso?.podeCriar && <button onClick={duplicar} disabled={salvando} className={`${btn} bg-surface border border-line-strong text-muted`}>Duplicar</button>}
                {podeExcluirFicha && <button onClick={excluir} disabled={salvando} className={`${btn} bg-surface border border-red-300 text-red-700`}>Excluir</button>}
                {editavel && (
                  <button onClick={salvar} disabled={salvando || (!alterado && !ehNova)} className={`${btn} bg-navy hover:bg-navy-hover text-white`}>
                    {salvando ? 'Salvando...' : ehNova ? 'Criar orçamento' : 'Salvar'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-3 gap-6">
            {/* ---------- cliente / evento ---------- */}
            <div className={`${cardCls} lg:col-span-2 space-y-4`}>
              <h2 className="text-sm font-semibold text-title">Cliente e evento</h2>
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <div className="flex justify-between items-baseline gap-2">
                    <label className={labelCls}>Cliente *</label>
                    {editavel && <a href="/admin/comercial/parceiros?novo=1" target="_blank" rel="noopener" className="text-[11px] font-semibold text-accent hover:underline">+ cadastrar cliente novo</a>}
                  </div>
                  <CampoBusca placeholder="Buscar cliente por nome, CNPJ/CPF, código, e-mail, telefone ou cidade..." buscar={buscarClientes} valor={cliente} desabilitado={!editavel}
                    onEscolher={o => {
                      setCliente(o); setAlterado(true);
                      const ex = (o.extra || {}) as any;
                      setCarteira(ex.carteira_vendedor_id ? { vendedor_id: ex.carteira_vendedor_id, nome: ex.carteira_nome || '' } : null);
                      setCab(c => ({
                        ...c, contato_telefone: c.contato_telefone || ex.telefone || '', contato_email: c.contato_email || ex.email || '',
                        // gestão: o vendedor acompanha o dono da carteira do cliente
                        ...(acesso?.escopo === 'TODAS' && ex.carteira_vendedor_id ? { vendedor_id: ex.carteira_vendedor_id, vendedor_nome: ex.carteira_nome || c.vendedor_nome } : {}),
                      }));
                    }}
                    onLimpar={() => { setCliente(null); setCarteira(null); setAlterado(true); }} />
                  {cliente && (
                    <p className="text-[11px] mt-1 text-muted">
                      {carteira ? <>Carteira: <strong className="text-title">{carteira.nome}</strong></> : <span className="text-amber-600 font-semibold">Cliente sem carteira — entra na carteira do vendedor da ficha ao salvar.</span>}
                    </p>
                  )}
                </div>
                <div>
                  <label className={labelCls}>Evento / Feira</label>
                  <CampoBusca placeholder="Buscar evento (opcional)..." buscar={buscarEventos} valor={evento} desabilitado={!editavel}
                    onEscolher={o => {
                      setEvento(o); setAlterado(true);
                      const ex = (o.extra || {}) as any;
                      setCab(c => ({
                        ...c, data_inicio: c.data_inicio || ex.data_inicial || '', data_fim: c.data_fim || ex.data_final || ex.data_inicial || '',
                        local_entrega: c.local_entrega || ex.local || '',
                      }));
                    }}
                    onLimpar={() => { setEvento(null); setAlterado(true); }} />
                </div>
                <div><label className={labelCls}>Contato</label><input value={cab.contato_nome} onChange={e => mudarCab({ contato_nome: e.target.value })} disabled={!editavel} className={inputCls} /></div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={labelCls}>Telefone</label><input value={cab.contato_telefone} onChange={e => mudarCab({ contato_telefone: e.target.value })} disabled={!editavel} className={inputCls} /></div>
                  <div><label className={labelCls}>E-mail</label><input value={cab.contato_email} onChange={e => mudarCab({ contato_email: e.target.value })} disabled={!editavel} className={inputCls} /></div>
                </div>
                <div><label className={labelCls}>Local de entrega</label><input value={cab.local_entrega} onChange={e => mudarCab({ local_entrega: e.target.value })} disabled={!editavel} className={inputCls} /></div>
                <div><label className={labelCls}>Estande / endereço</label><input value={cab.endereco_estande} onChange={e => mudarCab({ endereco_estande: e.target.value })} disabled={!editavel} className={inputCls} /></div>
              </div>
            </div>

            {/* ---------- comercial ---------- */}
            <div className={`${cardCls} space-y-4`}>
              <h2 className="text-sm font-semibold text-title">Comercial</h2>
              {empresas.length > 1 ? (
                <div>
                  <label className={labelCls}>Empresa</label>
                  <select value={cab.empresa_id} onChange={e => mudarCab({ empresa_id: Number(e.target.value) })} disabled={!editavel || status === 'RESERVADA'} className={inputCls}>
                    {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                  </select>
                </div>
              ) : (
                <span className={`inline-block inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${corSeloEmpresa(cab.empresa_id)}`}>{empresas[0]?.nome}</span>
              )}
              <div>
                <label className={labelCls}>Modalidade</label>
                <select value={cab.modalidade} onChange={e => mudarCab({ modalidade: e.target.value as Modalidade })} disabled={!editavel} className={inputCls}>
                  {MODALIDADES.map(m => <option key={m.v} value={m.v}>{m.rotulo}</option>)}
                </select>
                <p className="text-[11px] text-subtle mt-1">{MODALIDADES.find(m => m.v === cab.modalidade)?.desc}</p>
              </div>
              <div>
                <label className={labelCls}>Vendedor (comissão)</label>
                {acesso?.escopo === 'TODAS' ? (
                  <select value={cab.vendedor_id ?? ''} disabled={!editavel} className={inputCls}
                    onChange={e => { const id = e.target.value ? Number(e.target.value) : null; mudarCab({ vendedor_id: id, vendedor_nome: vendedores.find(v => v.id === id)?.nome || '' }); }}>
                    <option value="">— sem vendedor —</option>
                    {cab.vendedor_id && !vendedores.some(v => v.id === cab.vendedor_id) && <option value={cab.vendedor_id}>{cab.vendedor_nome} (inativo)</option>}
                    {vendedores.map(v => <option key={v.id} value={v.id}>{v.nome}</option>)}
                  </select>
                ) : (
                  <input value={cab.vendedor_nome || acesso?.vendedorNome || ''} disabled className={inputCls} />
                )}
                {carteira && cab.vendedor_id && carteira.vendedor_id !== cab.vendedor_id && <p className="text-[11px] text-amber-600 font-semibold mt-1"><Icone emoji="⚠" /> O cliente é da carteira de {carteira.nome}.</p>}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div><label className={labelCls}>Validade</label><input type="date" value={cab.validade_orcamento} onChange={e => mudarCab({ validade_orcamento: e.target.value })} disabled={!editavel} className={inputCls} /></div>
                {!condicoes.length && <div><label className={labelCls}>Pagamento</label><input value={cab.condicao_pagamento} onChange={e => mudarCab({ condicao_pagamento: e.target.value })} placeholder="Ex.: 14 dias após entrega" disabled={!editavel} className={inputCls} /></div>}
              </div>
              {condicoes.length > 0 && (() => {
                const opcoes = condicoesDaEmpresa(condicoes, cab.empresa_id);
                const atual = condicoes.find(c => c.id === cab.condicao_pagamento_id) || null;
                if (atual && !opcoes.includes(atual)) opcoes.unshift(atual);   // desativada/da outra empresa, mas já é a da ficha
                return (
                  <div>
                    <label className={labelCls}>Condição de pagamento <span className="text-danger">*</span></label>
                    <select id="condicao-pagamento" value={cab.condicao_pagamento_id ?? ''} disabled={!editavel}
                      onChange={e => { const c = condicoes.find(x => x.id === Number(e.target.value)); mudarCab({ condicao_pagamento_id: c ? c.id : null, condicao_pagamento: c ? c.nome : cab.condicao_pagamento }); }}
                      className={`${inputCls} ${!cab.condicao_pagamento_id && editavel ? 'border-warning' : ''}`}>
                      <option value="">{!cab.condicao_pagamento_id && cab.condicao_pagamento ? `— escolha (antes: ${cab.condicao_pagamento}) —` : '—'}</option>
                      {opcoes.map(c => <option key={c.id} value={c.id}>{c.nome}{c.ativo ? '' : ' (desativada)'}</option>)}
                    </select>
                    {atual && <p className="mt-1 text-xs text-muted">{resumoCondicao(atual.parcelas)}</p>}
                  </div>
                );
              })()}
              <div>
                <label className={labelCls}>Forma de pagamento <span className="text-danger">*</span></label>
                <select id="forma-pagamento" value={cab.forma_pagamento} onChange={e => mudarCab({ forma_pagamento: e.target.value })} disabled={!editavel} className={`${inputCls} ${!cab.forma_pagamento && editavel ? 'border-warning' : ''}`}>
                  <option value="">—</option>
                  {FORMAS_PAGAMENTO.map(fp => <option key={fp} value={fp}>{ROTULO_FORMA_PAGAMENTO[fp]}</option>)}
                </select>
              </div>
            </div>
          </div>

          {/* ---------- datas ---------- */}
          <div className={cardCls}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-semibold text-title">Datas</h2>
              {podeAlterarDatasOp && (datasOp ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted">Alterando montagem, desmontagem e retorno{doP2s ? ' (só neste sistema; o P2S não muda)' : ''}</span>
                  <button onClick={() => setDatasOp(null)} disabled={salvando} className={botaoCls('secundario', 'sm')}>Cancelar</button>
                  <button onClick={salvarDatasOp} disabled={salvando} className={botaoCls('primario', 'sm')}>Salvar datas</button>
                </div>
              ) : (
                <button onClick={() => setDatasOp({ data_montagem: cab.data_montagem, data_desmontagem: cab.data_desmontagem, data_retorno: cab.data_retorno })}
                  className={botaoCls('secundario', 'sm')} title="Montagem, desmontagem e retorno podem mudar depois da aprovação">✏️ Alterar montagem, desmontagem e retorno</button>
              ))}
            </div>
            {(() => {
              const campoData = (k: keyof Cabecalho, rot: string) => (
                <div key={k} className="min-w-0">
                  <label className={labelCls}>{rot}</label>
                  {datasOp && k in datasOp
                    ? <input type="date" value={datasOp[k as keyof typeof datasOp]} onChange={e => setDatasOp({ ...datasOp, [k]: e.target.value })} className={`${inputCls} ring-2 ring-accent/40`} />
                    : <input type="date" value={cab[k] as string} onChange={e => mudarCab({ [k]: e.target.value } as Partial<Cabecalho>)} disabled={!editavel} className={inputCls} />}
                  <p className="mt-1 h-4 text-[11px] capitalize text-subtle">{diaSemana(valorData(k))}</p>
                </div>
              );
              const grupo = (titulo: string, dica: string, destaque: boolean, colunas: string, conteudo: ReactNode) => (
                <div className={`rounded-lg border p-3 ${destaque ? 'border-accent/30 bg-accent/5' : 'border-line bg-surface-alt'}`}>
                  <p className="text-[12px] font-semibold text-title">{titulo} <span className="font-normal text-subtle">· {dica}</span></p>
                  <div className={`mt-2 grid gap-3 ${colunas}`}>{conteudo}</div>
                </div>
              );
              return (
                <div className="grid grid-cols-1 xl:grid-cols-[1fr_1.4fr_1fr] gap-3">
                  {grupo('🚚 Ida', 'prende a agenda', false, 'grid-cols-2', <>{campoData('data_saida', 'Saída')}{campoData('data_montagem', 'Montagem')}</>)}
                  {grupo('📅 Evento', diasEvento ? `${diasEvento} dia(s)` : 'informe início e fim', true, 'grid-cols-[1fr_1fr_6.5rem]', <>
                    {campoData('data_inicio', 'Início *')}{campoData('data_fim', 'Fim *')}
                    <div className="min-w-0">
                      <label className={labelCls}>Dias cobrados</label>
                      <div className="flex items-center gap-1">
                        <input value={cab.dias_cobrados} onChange={e => { setDiasManual(true); mudarCab({ dias_cobrados: e.target.value.replace(/\D/g, '') }); }} disabled={!editavel} className={`${inputCls} text-center`} />
                        {diasManual && diasEvento && editavel && (
                          <button onClick={() => { setDiasManual(false); mudarCab({ dias_cobrados: String(diasEvento) }); }} title={`Voltar para ${diasEvento} dias do evento`} className="text-xs text-accent font-semibold px-1">↺</button>
                        )}
                      </div>
                      <p className="mt-1 h-4 text-[11px] text-subtle">{diasManual ? 'ajustado à mão' : ''}</p>
                    </div>
                  </>)}
                  {grupo('↩ Volta', 'prende a agenda', false, 'grid-cols-2', <>{campoData('data_desmontagem', 'Desmontagem')}{campoData('data_retorno', 'Retorno')}</>)}
                </div>
              );
            })()}
            {avisosDatas.avisos.length > 0 && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">
                {avisosDatas.avisos.map(a => <p key={a}>⚠️ {a}</p>)}
              </div>
            )}
            {avisosDatas.agenda && (
              <p className="mt-3 text-[12px] text-muted">
                Agenda presa de <b className="text-ink">{formatarDataBR(avisosDatas.agenda.de)}</b> a <b className="text-ink">{formatarDataBR(avisosDatas.agenda.ate)}</b> ({avisosDatas.agenda.dias} dia(s), sem contar o preparo e o retorno de cada equipamento).
              </p>
            )}
            <p className="text-[11px] text-subtle mt-1">
              O preço conta os dias cobrados; Ida e Volta só prendem a agenda.
            </p>
          </div>

          {/* ---------- evento corporativo (checklist obrigatório para aprovar) ---------- */}
          {!doP2s && (
            <PainelEventoCorporativo corporativo={corporativo} checklist={checklistCorp} editavel={editavel}
              travarResposta={status === 'RESERVADA' && fichaInfo?.evento_corporativo === true}
              onChange={(v, c) => { setCorporativo(v); setChecklistCorp(c); setAlterado(true); }} />
          )}
          <Modal open={perguntaCorp && ehNova && corporativo === null} onClose={() => setPerguntaCorp(false)} title="🏢 Evento corporativo?" maxWidthClassName="max-w-md"
            footer={<div className="flex justify-end gap-2">
              <button onClick={() => { setCorporativo(false); setPerguntaCorp(false); setAlterado(true); }} className={botaoCls('secundario')}>Não</button>
              <button onClick={() => { setCorporativo(true); setPerguntaCorp(false); setAlterado(true); }} className={botaoCls('primario')}>Sim, é corporativo</button>
            </div>}>
            <p className="text-sm text-ink">Este orçamento é de um <b>evento corporativo</b>?</p>
            <p className="mt-2 text-sm text-muted">Se for, a ficha ganha um checklist obrigatório para a aprovação: ART (elétrica e estrutural), responsáveis pela estrutura e pelo acabamento, técnicos, estacionamento e descarga, carregadores, inauguração e testes prévios.</p>
          </Modal>

          {/* ---------- itens ---------- */}
          <div className={cardCls}>
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-title">Itens</h2>
                {tabelas.length > 0 && <p className="text-[11px] text-muted mt-0.5">Tabelas aplicadas (prioridade): {tabelas.map(t => t.nome).join(' → ')}</p>}
                {editavel && !locais.length && <p className="text-[11px] text-muted mt-0.5">Evento com várias salas ou feira com vários estandes? Use <strong>+ Local</strong> para separar os itens de cada um no mesmo orçamento.</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {editavel && <button onClick={adicionarLocal} className={`${btn} bg-surface border border-line-strong text-title`}>+ Local (sala / estande)</button>}
                <button onClick={() => precificar(itens)} disabled={!editavel || precificando || !itens.some(i => ehEquip(i.tipo))} className={`${btn} bg-surface border border-line-strong text-title`}>{precificando ? 'Calculando...' : '↻ Recalcular preços'}</button>
                <button onClick={verificar} disabled={verificando || !itens.some(i => ehEquip(i.tipo))} className={`${btn} bg-surface border border-accent text-accent`}>{verificando ? 'Verificando...' : <><Icone emoji="🔎" /> Verificar disponibilidade</>}</button>
              </div>
            </div>

            {locais.length === 0 ? (
              <>
                {/* EQUIPAMENTOS */}
                <div className="flex justify-between items-center bg-navy text-white rounded-lg px-3 py-2 mb-1">
                  <span className="text-[11px] font-semibold">Equipamentos{itensEquip.length ? ` · ${itensEquip.length}` : ''}</span>
                  <span className="text-xs font-semibold">{formatarMoeda(totEquip)}</span>
                </div>
                {tabelaItens(itensEquip, 'Nenhum equipamento ainda — busque abaixo.')}
                {editavel && (
                  <div className="mt-2">
                    <CampoBusca placeholder="+ Adicionar equipamento ou kit: buscar por nome, código ou categoria..." buscar={buscarProdutos} onEscolher={adicionarProduto} />
                  </div>
                )}
    
                {/* SERVIÇOS / EXTRAS */}
                <div className="flex justify-between items-center bg-amber-600 text-white rounded-lg px-3 py-2 mb-1 mt-6">
                  <span className="text-[11px] font-semibold">Serviços / Extras{itensServ.length ? ` · ${itensServ.length}` : ''}</span>
                  <span className="text-xs font-semibold">{formatarMoeda(totServ)}</span>
                </div>
                {tabelaItens(itensServ, 'Nenhum serviço ou extra (montagem, operação, frete...).')}
                {editavel && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button onClick={() => adicionarLivre('SERVICO')} className={`${btn} bg-surface border border-amber-300 text-amber-800`}>+ Serviço</button>
                    <button onClick={() => adicionarLivre('FRETE')} className={`${btn} bg-surface border border-amber-300 text-amber-800`}>+ Frete</button>
                    <button onClick={() => adicionarLivre('OUTRO')} className={`${btn} bg-surface border border-amber-300 text-amber-800`}>+ Outro</button>
                  </div>
                )}
    
              </>
            ) : (
              [...locais, null].map((l, k) => {
                const ref = l ? l.ref : null;
                const doLocal = itens.filter(i => (i.local && locais.some(x => x.ref === i.local) ? i.local : null) === ref);
                if (!l && !doLocal.length) return null;
                const lista = [...doLocal.filter(i => secaoItem(i) === 'EQUIP'), ...doLocal.filter(i => secaoItem(i) === 'SERV')];
                const subtotal = lista.reduce((acc, i) => acc + totalItem(i), 0);
                const btnLocal = 'px-2 py-1 rounded text-[11px] font-semibold bg-white/10 hover:bg-white/20 disabled:opacity-30';
                return (
                  <div key={ref || 'geral'} className="mb-5 border border-line rounded-xl">
                    <div className="flex flex-wrap items-center gap-2 bg-navy text-white px-3 py-2 rounded-t-xl">
                      {l && editavel ? (
                        <input value={l.nome} onChange={e => mudarLocal(l.ref, { nome: e.target.value })} placeholder="Nome do local (ex.: Sala 1, Estande 42)"
                          className="bg-white/10 border border-white/25 rounded px-2 py-1 text-sm font-semibold text-white placeholder-white/50 min-w-[180px] flex-1 max-w-sm" />
                      ) : <span className="text-sm font-semibold">{l ? l.nome : 'Geral (sem local)'}</span>}
                      <span className="text-[11px] opacity-80">{lista.length} item(ns)</span>
                      <span className="ml-auto text-xs font-semibold">{formatarMoeda(subtotal)}</span>
                      {l && editavel && (
                        <span className="flex gap-1">
                          <button onClick={() => moverLocal(l.ref, -1)} disabled={k === 0} title="Subir o local" className={btnLocal}>▲</button>
                          <button onClick={() => moverLocal(l.ref, 1)} disabled={k === locais.length - 1} title="Descer o local" className={btnLocal}>▼</button>
                          <button onClick={() => duplicarLocal(l.ref)} title="Cria outro local com os mesmos itens" className={btnLocal}>Duplicar</button>
                          <button onClick={() => removerLocal(l.ref)} title="Remove o local (os itens vão para Geral)" className={btnLocal}>Remover</button>
                        </span>
                      )}
                    </div>
                    {l && (editavel || l.responsavel || l.observacoes) && (
                      <div className="grid md:grid-cols-2 gap-2 px-3 py-2 bg-surface-alt border-b border-line">
                        <input value={l.responsavel} onChange={e => mudarLocal(l.ref, { responsavel: e.target.value })} disabled={!editavel} placeholder="Responsável no local (nome e telefone)" className={inputCls} />
                        <input value={l.observacoes} onChange={e => mudarLocal(l.ref, { observacoes: e.target.value })} disabled={!editavel} placeholder="Observações (andar, acesso, horário de montagem...)" className={inputCls} />
                      </div>
                    )}
                    <div className="p-2">
                      {tabelaItens(lista, 'Nenhum item neste local ainda — busque abaixo.')}
                      {editavel && (
                        <div className="mt-2 flex flex-col md:flex-row gap-2">
                          <div className="flex-1">
                            <CampoBusca placeholder={`+ Equipamento ou kit em ${l ? l.nome || 'este local' : 'Geral'}: buscar por nome, código ou categoria...`} buscar={buscarProdutos} onEscolher={o => adicionarProduto(o, ref)} />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button onClick={() => adicionarLivre('SERVICO', ref)} className={`${btn} bg-surface border border-amber-300 text-amber-800`}>+ Serviço</button>
                            <button onClick={() => adicionarLivre('FRETE', ref)} className={`${btn} bg-surface border border-amber-300 text-amber-800`}>+ Frete</button>
                            <button onClick={() => adicionarLivre('OUTRO', ref)} className={`${btn} bg-surface border border-amber-300 text-amber-800`}>+ Outro</button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            <div className="mt-6 flex justify-end">
              <div className="w-full md:w-80 space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-muted">Equipamentos</span><span className="font-semibold">{formatarMoeda(totEquip)}</span></div>
                <div className="flex justify-between"><span className="text-muted">Serviços / frete</span><span className="font-semibold">{formatarMoeda(totServ)}</span></div>
                <div className="flex justify-between items-center gap-3">
                  <span className="text-muted">Desconto geral</span>
                  <input value={cab.desconto} onChange={e => mudarCab({ desconto: mascaraMoedaBR(e.target.value) })} disabled={!editavel} inputMode="numeric" placeholder="0,00"
                    className="w-28 border border-line rounded px-2 py-1 text-right disabled:bg-transparent disabled:border-transparent" />
                </div>
                <div className="flex justify-between border-t border-line pt-2 mt-2"><span className="font-semibold text-title">Total</span><span className="font-semibold text-xl text-title">{formatarMoeda(totalGeral)}</span></div>
                {descontoEstimadoPct > 0.005 && (
                  <div className={`flex justify-between text-[11px] ${passaLimite ? 'text-amber-700 font-semibold' : 'text-muted'}`}>
                    <span>Desconto sobre a tabela{acesso && !acesso.podeAprovarDesconto ? ` (seu limite: ${acesso.descontoMaxPct.toLocaleString('pt-BR')}%)` : ''}</span>
                    <span>{descontoEstimadoPct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%</span>
                  </div>
                )}
                {passaLimite && <p className="text-[11px] text-amber-700">Acima do seu limite: ao salvar, a ficha fica aguardando aprovação de desconto.</p>}
                {!doP2s && regraVend && comissaoPrevista && (
                  <div className={`mt-2 rounded-lg px-3 py-2 text-[11px] ${comissaoPrevista.pct < regraVend.pct_locacao - 0.0001 ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
                    <p className="font-semibold text-[11px]">Comissão prevista{cab.vendedor_nome ? ` · ${cab.vendedor_nome}` : ''}</p>
                    <p>Locação <strong>{comissaoPrevista.pct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%</strong>{comissaoPrevista.pct < regraVend.pct_locacao - 0.0001 ? ` (cheia: ${regraVend.pct_locacao.toLocaleString('pt-BR')}%)` : ''} · serviços {regraVend.pct_servicos.toLocaleString('pt-BR')}%</p>
                    <p className="text-[11px] opacity-80">{comissaoPrevista.motivo}</p>
                    <p className="text-[11px] opacity-80">Liberada quando o faturamento da OS estiver quitado pelo cliente; com sublocação, sobre o cobrado menos o custo.</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ---------- disponibilidade ---------- */}
          {disp && (
            <div className={`${cardCls} ${disp.temFalta ? 'border-red-200' : 'border-emerald-200'}`}>
              <div className="flex justify-between items-center mb-3">
                <h2 className={`text-sm font-semibold ${disp.temFalta ? 'text-red-600' : 'text-emerald-700'}`}>{disp.temFalta ? <><Icone emoji="✖" /> Falta equipamento</> : <><Icone emoji="✔" /> Tudo disponível</>}</h2>
                <div className="flex items-center gap-3">
                  {disp.temFalta && podeSublocarOs && (
                    <button disabled={alterado} title={alterado ? 'Salve a ficha antes' : ''} onClick={abrirSublocarFaltas}
                      className={botaoCls('primario', 'sm')}><Icone emoji="🤝" /> Sublocar o que falta</button>
                  )}
                  <button onClick={() => setDisp(null)} className="text-xs text-subtle font-semibold">fechar</button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className={tab.tabela}>
                  <thead>
                    <tr className={tab.cabecalho}>
                      <th className={tab.th}>Equipamento</th><th className={tab.th}>Período na agenda</th><th className={`${tab.th} text-right`}>Precisa</th>
                      <th className={`${tab.th} text-right`}>Estoque</th><th className={`${tab.th} text-right`}>Já reservado</th><th className={`${tab.th} text-right`}>Livre</th>{disp.linhas.some(l => (l.sublocado || 0) > 0) && <th className={`${tab.th} text-right`}>Sublocado</th>}<th className={`${tab.th} text-right`}>Falta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {disp.linhas.map(l => (
                      <tr key={l.produto_id} className={`border-b border-surface-muted ${l.falta > 0 ? 'bg-red-50/60' : ''}`}>
                        <td className="px-3 py-2">
                          <p className="font-semibold text-title">{l.nome}</p>
                          <p className="text-[11px] text-subtle">{[l.codigo, l.controle === 'INDIVIDUAL' ? 'por patrimônio' : 'por quantidade', l.viaKits.length ? `via kit: ${l.viaKits.join(', ')}` : null].filter(Boolean).join(' · ')}</p>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{formatarDataBR(l.periodo.inicio)} a {formatarDataBR(l.periodo.fim)}</td>
                        <td className="px-3 py-2 text-right font-semibold">{mostrarQtd(l.demanda)}</td>
                        <td className="px-3 py-2 text-right">{mostrarQtd(l.capacidade)}</td>
                        <td className="px-3 py-2 text-right">{mostrarQtd(l.ocupado)}</td>
                        <td className="px-3 py-2 text-right font-semibold">{mostrarQtd(l.disponivel)}</td>
                        {disp.linhas.some(x => (x.sublocado || 0) > 0) && <td className="px-3 py-2 text-right text-blue-700 font-semibold">{l.sublocado ? mostrarQtd(l.sublocado) : '—'}</td>}
                        <td className={`p-2 text-right font-semibold ${l.falta > 0 ? 'text-red-600' : 'text-subtle'}`}>{l.falta > 0 ? mostrarQtd(l.falta) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-subtle mt-3">"Já reservado" é o pico diário de outras fichas reservadas no mesmo período. Estoque: patrimônios ativos (itens por patrimônio) ou saldo menos manutenção (itens por quantidade) — ver Estoque → Equipamentos de Locação.</p>
            </div>
          )}

          {/* ---------- proposta (PDF + Autentique) ---------- */}
          {!ehNova && fichaIdUrl && !doP2s && (
            <PainelProposta
              fichaId={fichaIdUrl} accessToken={accessToken} status={status} alterado={alterado}
              contatoNome={cab.contato_nome} contatoTelefone={cab.contato_telefone} contatoEmail={cab.contato_email}
              clienteNome={cliente?.nome || ''}
              onMudou={async () => { const rec = await carregarFichaAction(fichaIdUrl, accessToken); if (rec.ok) aplicarFicha(rec.info); }}
            />
          )}

          {/* ---------- contrato (Autentique: cliente + locadora) ---------- */}
          {!ehNova && fichaIdUrl && !doP2s && (
            <PainelContrato
              fichaId={fichaIdUrl} accessToken={accessToken} status={status} alterado={alterado} podeEditar={!!acesso?.podeEditar}
              contatoNome={cab.contato_nome} contatoTelefone={cab.contato_telefone} contatoEmail={cab.contato_email}
              clienteNome={cliente?.nome || ''}
              onMudou={async () => { const rec = await carregarFichaAction(fichaIdUrl, accessToken); if (rec.ok) aplicarFicha(rec.info); }}
            />
          )}

          {/* ---------- ficha de locação (saída/devolução + OS assinada) ---------- */}
          {!ehNova && fichaIdUrl && !doP2s && (
            <PainelFichaLocacao fichaId={fichaIdUrl} accessToken={accessToken} status={status} alterado={alterado} podeEditar={!!acesso?.podeEditar}
              dataFim={cab.data_fim} onMudou={async () => { const rec = await carregarFichaAction(fichaIdUrl, accessToken); if (rec.ok) aplicarFicha(rec.info); }} />
          )}

          {/* ---------- sublocação (parceiros) ---------- */}
          {!ehNova && fichaIdUrl && !doP2s && (
            <PainelSublocacoes fichaId={fichaIdUrl} accessToken={accessToken} versao={versaoSub} podeSublocar={podeSublocarOs && !alterado} onSublocar={abrirSublocarAvulsa} />
          )}
          {sublocar && (
            <FormSublocacao aberto onClose={() => setSublocar(null)} accessToken={accessToken} inicial={sublocar} titulo="🤝 Sublocar com parceiro"
              onSalvo={(_, aviso) => {
                setSublocar(null); setVersaoSub(v => v + 1); setDisp(null);
                toast(aviso || (status === 'RESERVADA' || status === 'EM_LOCACAO' ? 'Sublocação salva — a reserva da OS foi refeita contando com o parceiro.' : 'Sublocação salva. Confirmada pelo parceiro, é só clicar em Reservar.'), aviso ? 'info' : 'success');
              }} />
          )}

          {/* ---------- faturamento (títulos a receber) ---------- */}
          {!ehNova && fichaIdUrl && !doP2s && (
            <PainelTitulos fichaId={fichaIdUrl} accessToken={accessToken} statusFicha={status} alterado={alterado} condicao={cab.condicao_pagamento} />
          )}

          {/* ---------- observações ---------- */}
          <div className="grid md:grid-cols-2 gap-6">
            <div className={cardCls}>
              <label className={labelCls}>Observações para o cliente</label>
              <textarea value={cab.observacoes} onChange={e => mudarCab({ observacoes: e.target.value })} disabled={!editavel} rows={4} className={inputCls} placeholder="Aparecem na proposta." />
            </div>
            <div className={cardCls}>
              <label className={labelCls}>Observações internas</label>
              <textarea value={cab.observacoes_internas} onChange={e => mudarCab({ observacoes_internas: e.target.value })} disabled={!editavel} rows={4} className={inputCls} placeholder="Só a equipe vê." />
            </div>
          </div>

          {/* ---------- histórico ---------- */}
          {historico.length > 0 && (
            <div className={cardCls}>
              <h2 className="text-sm font-semibold text-title mb-3">Histórico</h2>
              <ul className="space-y-2">
                {historico.map(h => (
                  <li key={h.id} className="text-xs flex gap-3">
                    <span className="text-subtle whitespace-nowrap">{new Date(h.criado_em).toLocaleString('pt-BR')}</span>
                    <span><strong className="text-title">{h.usuario}</strong> — {h.detalhe || h.acao}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
