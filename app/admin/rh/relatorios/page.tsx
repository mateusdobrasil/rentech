"use client";

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { buscarTodasPaginas } from '../../../lib/paginacao';
import { Analytics } from "@vercel/analytics/next";
import { gridBeneficiosAction } from '../actions/actions-beneficios';
import { painelDocumentosAction } from '../actions/actions-documentos-func';
import { listarAssinaturasAction } from '../actions/actions-assinatura';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast } from '../../../components/ui/NotificationProvider';
import { indexarFeriados, feriadosDaEmpresa } from '../../../lib/feriados';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
// Motor da folha — o mesmo do holerite (fonte única)
import { apurarPonto, montarDadosHolerite, mapearRegrasContrato, datasFeriasNoMes, type Desconto, type Bonus, type PeriodoFerias } from '../../../lib/motorFolha';
import { feriasDoMesAction } from '../actions/actions-ferias-folha';
import { pensoesParaCalculoAction } from '../actions/actions-pensao';
import type { PensaoCalculo } from '../../../lib/pensaoAlimenticia';
import { formatarMoeda } from '../../../lib/formatadores';
import RelatorioColaboradores from './RelatorioColaboradores';

// ============================================================================
// UTILITÁRIOS
// ============================================================================
const formatCurrency = formatarMoeda;
const formatTimeStr = (totalMins: number) => {
  const neg = totalMins < 0; const abs = Math.abs(totalMins);
  return `${neg ? '-' : ''}${Math.floor(abs / 60).toString().padStart(2, '0')}:${(abs % 60).toString().padStart(2, '0')}`;
};
const formatarMesAnoBR = (mesAnoIso: string) => {
  if (!mesAnoIso) return '';
  const [ano, mes] = mesAnoIso.split('-');
  return `${mes}/${ano}`;
};

// ============================================================================
// PALETA (ordem fixa — identidade nunca depende de rank/valor)
// ============================================================================
const PALETA_CATEGORICA = ['#2a78d6', '#008300', '#e87ba4', '#eda100', '#1baf7a', '#eb6834', '#4a3aa7', '#e34948'];
function corPorCategoria(nome: string, listaOrdenada: string[]): string {
  const i = listaOrdenada.indexOf(nome);
  return i >= 0 && i < PALETA_CATEGORICA.length ? PALETA_CATEGORICA[i] : '#94A3B8';
}

const COR_MOTIVO: Record<string, string> = { 'ADMISSAO': '#16A34A', 'DEMISSAO': '#DC2626', 'ALTERACAO_CARGO': '#336699' };
const LABEL_MOTIVO: Record<string, string> = { 'ADMISSAO': 'Admissão', 'DEMISSAO': 'Desligamento', 'ALTERACAO_CARGO': 'Alteração de Cargo' };
const COR_STATUS_ASSINATURA: Record<string, string> = { 'ENVIADO': '#D97706', 'VISUALIZADO': '#336699', 'ASSINADO': '#16A34A', 'REJEITADO': '#DC2626', 'CANCELADO': '#94A3B8' };

// ============================================================================
// INTERFACES
// ============================================================================

interface LinhaRelatorio {
  nome: string; cargo: string; tipoContrato: string;
  minsTrabalhados: number; minsExtras60: number; minsExtras100: number;
  faltas: number; totalCreditos: number; totalDebitos: number; liquido: number;
  fechado: boolean;
  empresaId: number | null;
}

interface FuncionarioResumo { nome_completo: string; cargo: string; ativo: boolean; data_admissao: string | null; data_desligamento: string | null; empresa_id?: number | null; }
interface Movimentacao { funcionario_nome: string; motivo: 'ADMISSAO' | 'DEMISSAO' | 'ALTERACAO_CARGO'; cargo: string | null; data_movimentacao: string; }
interface LinhaDocumentos { nome: string; cargo: string; empresaId?: number | null; totalDocs: number; vencidos: number; vencendo: number; semDocumentos: boolean; }
interface PainelDocumentos { linhas: LinhaDocumentos[]; totais: { funcionarios: number; semDocumentos: number; totalDocs: number; vencidos: number; vencendo: number } }
interface Assinatura { funcionario_nome: string; mes_referencia: string; status: 'ENVIADO' | 'VISUALIZADO' | 'ASSINADO' | 'REJEITADO' | 'CANCELADO'; titulo_avulso?: string | null; empresa_id?: number | null; }

// ============================================================================
// CARTÃO DE INDICADOR
// ============================================================================
const CardKPI = ({ titulo, valor, cor, sub }: { titulo: string; valor: string; cor: string; sub?: string }) => (
  <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5">
    <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">{titulo}</p>
    <p className="text-2xl font-black" style={{ color: cor }}>{valor}</p>
    {sub && <p className="text-[11px] font-bold text-gray-500 mt-1">{sub}</p>}
  </div>
);

// ============================================================================
// GRÁFICO DE BARRAS HORIZONTAIS (SVG puro, sem dependências)
// ============================================================================
const BarrasHorizontais = ({ dados, cor, formato }: {
  dados: { label: string; valor: number; cor?: string }[]; cor: string; formato: (n: number) => string;
}) => {
  const max = Math.max(...dados.map(d => d.valor), 1);
  const alturaLinha = 26;
  const altura = dados.length * alturaLinha + 10;
  const larguraLabel = 150;
  const larguraBarra = 420;

  if (dados.length === 0) {
    return <p className="text-xs text-center text-[#94A3B8] font-bold py-8">Sem dados suficientes para este gráfico.</p>;
  }

  return (
    <svg viewBox={`0 0 ${larguraLabel + larguraBarra + 90} ${altura}`} className="w-full" style={{ maxHeight: `${altura}px` }}>
      {dados.map((d, i) => {
        const y = i * alturaLinha + 5;
        const w = (d.valor / max) * larguraBarra;
        return (
          <g key={i}>
            <text x={larguraLabel - 8} y={y + 15} textAnchor="end" fontSize="11" fontWeight="700" fill="#334155">
              {d.label.length > 20 ? d.label.slice(0, 19) + '…' : d.label}
            </text>
            <rect x={larguraLabel} y={y + 4} width={larguraBarra} height={16} rx="4" fill="#F1F5F9" />
            <rect x={larguraLabel} y={y + 4} width={Math.max(w, d.valor > 0 ? 2 : 0)} height={16} rx="4" fill={d.cor || cor} />
            <text x={larguraLabel + Math.max(w, 2) + 6} y={y + 16} fontSize="10" fontWeight="700" fill="#64748B">
              {formato(d.valor)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// GRÁFICO DE PARES (duas barras por linha — usado em Créditos x Débitos e em
// Admissões x Desligamentos). Cores fixas por papel (A/B), nunca por rank.
// ============================================================================
const BarrasDuplas = ({ dados, corA, corB, formato }: {
  dados: { label: string; a: number; b: number }[]; corA: string; corB: string; formato: (n: number) => string;
}) => {
  const max = Math.max(...dados.map(d => Math.max(d.a, d.b)), 1);
  const alturaLinha = 40;
  const altura = dados.length * alturaLinha + 10;
  const larguraLabel = 150;
  const larguraBarra = 420;

  if (dados.length === 0) {
    return <p className="text-xs text-center text-[#94A3B8] font-bold py-8">Sem dados suficientes para este gráfico.</p>;
  }

  return (
    <svg viewBox={`0 0 ${larguraLabel + larguraBarra + 100} ${altura}`} className="w-full" style={{ maxHeight: `${altura}px` }}>
      {dados.map((d, i) => {
        const y = i * alturaLinha + 5;
        const wA = (d.a / max) * larguraBarra;
        const wB = (d.b / max) * larguraBarra;
        return (
          <g key={i}>
            <text x={larguraLabel - 8} y={y + 20} textAnchor="end" fontSize="11" fontWeight="700" fill="#334155">
              {d.label.length > 20 ? d.label.slice(0, 19) + '…' : d.label}
            </text>
            <rect x={larguraLabel} y={y + 2} width={Math.max(wA, 2)} height={13} rx="4" fill={corA} />
            <text x={larguraLabel + Math.max(wA, 2) + 5} y={y + 12} fontSize="9" fontWeight="700" fill={corA}>{formato(d.a)}</text>
            <rect x={larguraLabel} y={y + 18} width={Math.max(wB, 2)} height={13} rx="4" fill={corB} />
            <text x={larguraLabel + Math.max(wB, 2) + 5} y={y + 28} fontSize="9" fontWeight="700" fill={corB}>{formato(d.b)}</text>
          </g>
        );
      })}
    </svg>
  );
};

export default function RelatoriosRH() {
  const router = useRouter();
  const { usuarioAtual, emailUsuario, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });

  // Restrição por empresa: só quem é literalmente "Administrador" vê todas
  // (ehAdministradorGlobal). Os demais ficam nas empresas às quais estão
  // vinculados em perfis_usuarios_empresas — mesmo critério do resto do RH.
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null | undefined>(undefined);
  const [filtroEmpresa, setFiltroEmpresa] = useState<string>('TODAS');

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
      : empresasCatalogo.filter(e => (empresasPermitidas || []).includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  const nomeEmpresa = (id: number | null | undefined) =>
    id == null ? '—' : (empresasCatalogo.find(e => e.id === id)?.nome || 'Empresa removida');

  const daEmpresaEscolhida = (empresaId: number | null | undefined) =>
    filtroEmpresa === 'TODAS' || String(empresaId) === filtroEmpresa;
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [linhas, setLinhas] = useState<LinhaRelatorio[]>([]);
  const [ordenacao, setOrdenacao] = useState<'nome' | 'liquido' | 'extras' | 'faltas'>('nome');
  const [modoRelatorio, setModoRelatorio] = useState<'folha' | 'financeiro' | 'beneficios' | 'quadro' | 'compliance' | 'colaboradores'>('folha');
  const modoFinanceiro = modoRelatorio === 'financeiro'; // compat com o código existente
  const [beneficiosMes, setBeneficiosMes] = useState<{ diasUteis: number; colunas: string[]; funcionarios: any[]; totaisColuna: Record<string, number>; totalGeral: number }>({ diasUteis: 0, colunas: [], funcionarios: [], totaisColuna: {}, totalGeral: 0 });

  // Quadro de Pessoal & Turnover — dados vivos, independentes do mês de competência selecionado
  const [loadingQuadro, setLoadingQuadro] = useState(true);
  const [todosFuncionarios, setTodosFuncionarios] = useState<FuncionarioResumo[]>([]);
  const [movimentacoes, setMovimentacoes] = useState<Movimentacao[]>([]);
  const [documentosPanel, setDocumentosPanel] = useState<PainelDocumentos>({ linhas: [], totais: { funcionarios: 0, semDocumentos: 0, totalDocs: 0, vencidos: 0, vencendo: 0 } });
  const [assinaturasMes, setAssinaturasMes] = useState<Assinatura[]>([]);

  const [mesReferencia, setMesReferencia] = useState(() => {
    // Competência = mês anterior ao corrente (o mês corrente é o de pagamento)
    const hoje = new Date();
    const comp = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
    return `${comp.getFullYear()}-${String(comp.getMonth() + 1).padStart(2, '0')}`;
  });

  useEffect(() => {
    // empresasPermitidas === undefined: ainda resolvendo. Sem esta guarda o
    // relatório financeiro (salário, extras, descontos) seria montado sem
    // restrição e mostraria gente de outra empresa até o próximo render.
    if (!authLoading && !acessoNegado && empresasPermitidas !== undefined) carregarRelatorio(mesReferencia);
  }, [mesReferencia, authLoading, acessoNegado, empresasPermitidas]);

  // Carrega os benefícios calculados para o mês (para o grid de benefícios)
  useEffect(() => {
    if (authLoading || acessoNegado) return;
    let vivo = true;
    gridBeneficiosAction({ mesReferencia }, accessToken).then(res => {
      if (vivo && res.ok) setBeneficiosMes(res.info);
    });
    return () => { vivo = false; };
  }, [mesReferencia, authLoading, acessoNegado, accessToken]);

  // Carrega o Quadro de Pessoal (movimentações + funcionários) e o Painel de Documentos.
  // Não depende do mês de competência — é uma fotografia viva do quadro atual.
  useEffect(() => {
    // empresasPermitidas === undefined: ainda resolvendo. Sem esta guarda o
    // quadro seria montado sem restrição e mostraria gente de outra empresa
    // até o próximo render.
    if (authLoading || acessoNegado || empresasPermitidas === undefined) return;
    let vivo = true;

    const carregarQuadro = async () => {
      setLoadingQuadro(true);
      try {
        let qFuncsQuadro = supabase.from('folha_funcionarios').select('nome_completo, cargo, ativo, data_admissao, data_desligamento, empresa_id');
        if (empresasPermitidas) qFuncsQuadro = qFuncsQuadro.in('empresa_id', empresasPermitidas);
        const [{ data: funcsData, error: erroFuncs }, { data: movsData }, docsRes] = await Promise.all([
          qFuncsQuadro,
          supabase.from('folha_movimentacoes').select('funcionario_nome, motivo, cargo, data_movimentacao').order('data_movimentacao', { ascending: false }),
          painelDocumentosAction(accessToken),
        ]);
        if (!vivo) return;
        if (erroFuncs) throw new Error(erroFuncs.message);
        const nomesPermitidos = new Set((funcsData || []).map(f => f.nome_completo));
        setTodosFuncionarios(funcsData || []);
        setMovimentacoes((movsData || []).filter(m => nomesPermitidos.has(m.funcionario_nome)));
        if (docsRes.ok) setDocumentosPanel(docsRes.info);
        else toast('Documentos: ' + (docsRes.erro || 'não foi possível carregar.'), 'error');
      } catch (e: any) {
        if (vivo) toast('Erro ao montar o quadro de pessoal: ' + e.message, 'error');
      } finally {
        // Nunca deixa as abas Quadro/Compliance presas em "Montando..."
        if (vivo) setLoadingQuadro(false);
      }
    };
    carregarQuadro();

    return () => { vivo = false; };
    // empresasPermitidas nas dependências: ela chega DEPOIS do login (outro
    // efeito busca), e sem isso a guarda acima saía na 1ª vez e o efeito nunca
    // rodava de novo — as abas ficavam presas em "Montando..." (11/2026).
  }, [authLoading, acessoNegado, accessToken, empresasPermitidas]);

  // Carrega as assinaturas (holerites + avulsos) do mês selecionado
  useEffect(() => {
    if (authLoading || acessoNegado) return;
    let vivo = true;
    listarAssinaturasAction({ mesReferencia }, accessToken).then(res => {
      if (vivo && res.ok) setAssinaturasMes(res.info.assinaturas || []);
    });
    return () => { vivo = false; };
  }, [mesReferencia, authLoading, acessoNegado, accessToken]);

  const carregarRelatorio = async (mesAno: string) => {
    setLoading(true);
    try {
      const [ano, mes] = mesAno.split('-');
      const dataInicio = `${ano}-${mes}-01`;
      const dataFim = `${ano}-${mes}-${new Date(Number(ano), Number(mes), 0).getDate()}`;

      let qFuncsRel = supabase.from('folha_funcionarios').select('*').eq('ativo', true).order('nome_completo');
      // Isolamento por empresa direto na origem: o relatório financeiro
      // (salário, extras, descontos) fica correto por consequência, já que
      // é montado a partir só destes funcionários.
      if (empresasPermitidas) qFuncsRel = qFuncsRel.in('empresa_id', empresasPermitidas);

      const [
        { data: funcs }, { data: regrasData }, { data: descs }, { data: bons },
        { data: fechs }, { data: pontoData }, { data: abonoData }, { data: fData }, { data: benData }
      ] = await Promise.all([
        qFuncsRel,
        supabase.from('folha_parametros').select('*'),
        supabase.from('folha_descontos').select('*'),
        supabase.from('folha_bonus').select('*'),
        supabase.from('folha_holerites').select('funcionario_nome, dados').eq('mes_referencia', mesAno),
        // Ponto e abonos do mês de todos — paginados (limite de 1.000 da Data API)
        buscarTodasPaginas<any>((de, ate) => supabase.from('folha_ponto_diaria').select('funcionario_nome, data_registro, minutos_trabalhados').gte('data_registro', dataInicio).lte('data_registro', dataFim).order('id').range(de, ate)),
        buscarTodasPaginas<any>((de, ate) => supabase.from('folha_ponto_abono').select('funcionario_nome, data_abono, minutos_abonados').gte('data_abono', dataInicio).lte('data_abono', dataFim).order('id').range(de, ate)),
        supabase.from('folha_feriados').select('*'),
        // VR/VT vêm da Gestão de Benefícios (tipos 6 e 7), mesma fonte do holerite
        supabase.from('folha_beneficios').select('funcionario_nome, tipo_id, valor_mensal').eq('ativo', true).in('tipo_id', [6, 7])
      ]);

      // Mapa de regras
      const regras = mapearRegrasContrato(regrasData);

      // Feriado municipal vale só pra empresa daquela cidade — cada funcionário
      // resolve a própria lista na hora de apurar.
      const indiceFeriados = indexarFeriados(fData);

      const beneficiosVrVt: Record<string, { vr: number; vt: number }> = {};
      (benData || []).forEach(b => {
        const atual = (beneficiosVrVt[b.funcionario_nome] ||= { vr: 0, vt: 0 });
        if (b.tipo_id === 6) atual.vr = Number(b.valor_mensal) || 0;
        else atual.vt = Number(b.valor_mensal) || 0;
      });

      // Agrupa ponto + abono por funcionário/dia
      const porFunc: Record<string, Record<string, { trabalhados: number; abonados: number }>> = {};
      (pontoData || []).forEach(p => {
        (porFunc[p.funcionario_nome] ||= {});
        (porFunc[p.funcionario_nome][p.data_registro] ||= { trabalhados: 0, abonados: 0 }).trabalhados = p.minutos_trabalhados;
      });
      (abonoData || []).forEach(a => {
        (porFunc[a.funcionario_nome] ||= {});
        (porFunc[a.funcionario_nome][a.data_abono] ||= { trabalhados: 0, abonados: 0 }).abonados = a.minutos_abonados;
      });

      const descPorFunc: Record<string, Desconto[]> = {};
      (descs || []).forEach(d => { (descPorFunc[d.funcionario_nome] ||= []).push({ ...d, tipo: d.tipo || 'PARCELADO' }); });
      const bonusPorFunc: Record<string, Bonus[]> = {};
      (bons || []).forEach(b => { (bonusPorFunc[b.funcionario_nome] ||= []).push(b); });
      const fechPorFunc: Record<string, any> = {};
      (fechs || []).forEach(f => { fechPorFunc[f.funcionario_nome] = f.dados; });

      // Filtra quem estava ativo NO MÊS: admitido até o fim do mês e não
      // desligado antes do início. Evita admitido em julho aparecer em junho.
      const trabalhouNoMes = (f: any) => {
        const adm = f.data_admissao as string | null;
        const des = f.data_desligamento as string | null;
        if (adm && adm.slice(0, 7) > mesAno) return false;      // admitido depois do mês
        if (des && des.slice(0, 7) < mesAno) return false;      // desligado antes do mês
        return true;
      };

      // Férias do mês: saem do salário/adiantamento e não contam falta (mesmo
      // motor do holerite). Falha na leitura não trava o relatório.
      const resFerias = await feriasDoMesAction({ mesAno }, accessToken).catch(() => null);
      const feriasPorNome: Record<string, PeriodoFerias[]> = resFerias?.ok ? (resFerias.info.porNome || {}) : {};
      // Pensão alimentícia (mesmo motor do holerite). Falha não trava o relatório.
      const resPensoes = await pensoesParaCalculoAction(accessToken).catch(() => null);
      const pensoesPorNome: Record<string, PensaoCalculo[]> = {};
      if (resPensoes?.ok) (resPensoes.info.pensoes || []).forEach((p: any) => { (pensoesPorNome[p.funcionario_nome] ||= []).push(p); });

      const resultado: LinhaRelatorio[] = (funcs || []).filter(trabalhouNoMes).map((f: any) => {
        const periodosFerias = feriasPorNome[f.nome_completo] || [];
        const ap = apurarPonto(porFunc[f.nome_completo] || {}, [...feriadosDaEmpresa(indiceFeriados, f.empresa_id ?? null)], mesAno, (f as any).data_admissao, (f as any).data_desligamento, datasFeriasNoMes(periodosFerias, mesAno, f.data_admissao, f.data_desligamento));
        const fechado = !!fechPorFunc[f.nome_completo];

        // Se a folha está fechada, usa os totais congelados; senão calcula ao vivo
        let totalCreditos: number, totalDebitos: number, liquido: number;
        if (fechado) {
          const snap = fechPorFunc[f.nome_completo];
          totalCreditos = snap.totalCreditos; totalDebitos = snap.totalDebitos; liquido = snap.valorLiquidoReceber;
        } else {
          // Mesmo motor do holerite (app/lib/motorFolha.ts) — os números batem
          const fin = montarDadosHolerite(f, regras, descPorFunc[f.nome_completo] || [], bonusPorFunc[f.nome_completo] || [], ap, mesAno, beneficiosVrVt[f.nome_completo] || { vr: 0, vt: 0 }, periodosFerias, pensoesPorNome[f.nome_completo] || []);
          totalCreditos = fin.totalCreditos; totalDebitos = fin.totalDebitos; liquido = fin.valorLiquidoReceber;
        }

        return {
          nome: f.nome_completo, cargo: f.cargo || '—', tipoContrato: f.tipo_contrato || '—',
          minsTrabalhados: ap.minsTrabalhadosTotal, minsExtras60: ap.mins60, minsExtras100: ap.mins100,
          faltas: ap.faltas, totalCreditos, totalDebitos, liquido, fechado,
          empresaId: f.empresa_id ?? null
        };
      });

      setLinhas(resultado);
    } catch (e: any) {
      toast('Erro ao montar o relatório: ' + e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  // ============================================================================
  // TOTAIS E ORDENAÇÃO
  // ============================================================================
  // Todas as fontes já vêm restritas à(s) empresa(s) do usuário (query filtrada
  // na origem). linhasEscopo aplica por cima a empresa ESCOLHIDA no filtro —
  // útil pro Administrador global, que enxerga as duas, restringir a visão.
  const linhasEscopo = useMemo(() => linhas.filter(l => daEmpresaEscolhida(l.empresaId)), [linhas, filtroEmpresa]);

  const totais = useMemo(() => linhasEscopo.reduce((acc, l) => ({
    creditos: acc.creditos + l.totalCreditos,
    debitos: acc.debitos + l.totalDebitos,
    liquido: acc.liquido + l.liquido,
    minsTrab: acc.minsTrab + l.minsTrabalhados,
    minsExtra: acc.minsExtra + l.minsExtras60 + l.minsExtras100,
    faltas: acc.faltas + l.faltas,
    fechados: acc.fechados + (l.fechado ? 1 : 0)
  }), { creditos: 0, debitos: 0, liquido: 0, minsTrab: 0, minsExtra: 0, faltas: 0, fechados: 0 }), [linhasEscopo]);

  const linhasOrdenadas = useMemo(() => {
    const arr = [...linhasEscopo];
    switch (ordenacao) {
      case 'liquido': return arr.sort((a, b) => b.liquido - a.liquido);
      case 'extras': return arr.sort((a, b) => (b.minsExtras60 + b.minsExtras100) - (a.minsExtras60 + a.minsExtras100));
      case 'faltas': return arr.sort((a, b) => b.faltas - a.faltas);
      default: return arr.sort((a, b) => a.nome.localeCompare(b.nome));
    }
  }, [linhasEscopo, ordenacao]);

  // Top 8 para os gráficos (senão fica ilegível com equipe grande)
  const topExtras = useMemo(() => [...linhasEscopo]
    .map(l => ({ label: l.nome, valor: l.minsExtras60 + l.minsExtras100 }))
    .filter(d => d.valor > 0).sort((a, b) => b.valor - a.valor).slice(0, 8), [linhasEscopo]);
  const topLiquido = useMemo(() => [...linhasEscopo]
    .sort((a, b) => b.liquido - a.liquido).slice(0, 8), [linhasEscopo]);
  const comFaltas = useMemo(() => linhasEscopo.filter(l => l.faltas > 0).length, [linhasEscopo]);

  // ============================================================================
  // AGREGAÇÕES — QUADRO DE PESSOAL & TURNOVER (janela móvel de 12 meses)
  // ============================================================================
  // Mesmo raciocínio do relatório financeiro: fonte já restrita ao usuário,
  // aqui só aplica a empresa ESCOLHIDA no filtro por cima.
  const todosFuncionariosEscopo = useMemo(() =>
    todosFuncionarios.filter(f => daEmpresaEscolhida(f.empresa_id)),
    [todosFuncionarios, filtroEmpresa]);
  const ativos = useMemo(() => todosFuncionariosEscopo.filter(f => f.ativo), [todosFuncionariosEscopo]);
  // Eventos do quadro. Admissão e desligamento vêm das DATAS DA FICHA
  // (data_admissao / data_desligamento), que o RH sempre preenche — antes
  // vinham só de folha_movimentacoes, que quase ninguém lança à mão (só a
  // homologação da rescisão grava DEMISSAO sozinha): em 11/2026 o relatório
  // mostrava 0 admissões em 12 meses quando a ficha tinha 30, e 4 de 8
  // desligamentos. As movimentações continuam valendo para alteração de cargo
  // e, como reserva, para admissão/desligamento de quem não tem a data na ficha.
  const movimentacoesEscopo = useMemo(() => {
    const eventos: Movimentacao[] = [];
    const comAdmissaoNaFicha = new Set<string>();
    const comDesligamentoNaFicha = new Set<string>();
    todosFuncionariosEscopo.forEach(f => {
      if (f.data_admissao) {
        comAdmissaoNaFicha.add(f.nome_completo);
        eventos.push({ funcionario_nome: f.nome_completo, motivo: 'ADMISSAO', cargo: f.cargo || null, data_movimentacao: f.data_admissao.slice(0, 10) });
      }
      if (f.data_desligamento) {
        comDesligamentoNaFicha.add(f.nome_completo);
        eventos.push({ funcionario_nome: f.nome_completo, motivo: 'DEMISSAO', cargo: f.cargo || null, data_movimentacao: f.data_desligamento.slice(0, 10) });
      }
    });
    const nomesEscopo = new Set(todosFuncionariosEscopo.map(f => f.nome_completo));
    movimentacoes.forEach(m => {
      if (!nomesEscopo.has(m.funcionario_nome)) return;
      if (m.motivo === 'ADMISSAO' && comAdmissaoNaFicha.has(m.funcionario_nome)) return;
      if (m.motivo === 'DEMISSAO' && comDesligamentoNaFicha.has(m.funcionario_nome)) return;
      eventos.push(m);
    });
    // Mais recente primeiro (a lista "Movimentações Recentes" pega os 30 primeiros)
    return eventos.sort((a, b) => (b.data_movimentacao || '').localeCompare(a.data_movimentacao || ''));
  }, [movimentacoes, todosFuncionariosEscopo]);

  const cargosOrdenados = useMemo(() => Array.from(new Set(ativos.map(f => f.cargo || 'SEM CARGO'))).sort(), [ativos]);
  const quadroPorCargo = useMemo(() => {
    const contagem: Record<string, number> = {};
    ativos.forEach(f => { const c = f.cargo || 'SEM CARGO'; contagem[c] = (contagem[c] || 0) + 1; });
    const ordenado = [...cargosOrdenados].sort((a, b) => contagem[b] - contagem[a]);
    const principais = ordenado.slice(0, 8);
    const outros = ordenado.slice(8).reduce((s, c) => s + contagem[c], 0);
    const dados = principais.map(c => ({ label: c, valor: contagem[c], cor: corPorCategoria(c, cargosOrdenados) }));
    if (outros > 0) dados.push({ label: 'OUTROS', valor: outros, cor: '#94A3B8' });
    return dados;
  }, [ativos, cargosOrdenados]);

  const movimentacoesPorMes = useMemo(() => {
    const hoje = new Date();
    const meses: { chave: string; label: string }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
      meses.push({ chave: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }) });
    }
    const admissoesPorMes: Record<string, number> = {};
    const desligamentosPorMes: Record<string, number> = {};
    movimentacoesEscopo.forEach(m => {
      const chave = (m.data_movimentacao || '').slice(0, 7);
      if (m.motivo === 'ADMISSAO') admissoesPorMes[chave] = (admissoesPorMes[chave] || 0) + 1;
      if (m.motivo === 'DEMISSAO') desligamentosPorMes[chave] = (desligamentosPorMes[chave] || 0) + 1;
    });
    return meses.map(m => ({ label: m.label, a: admissoesPorMes[m.chave] || 0, b: desligamentosPorMes[m.chave] || 0 }));
  }, [movimentacoesEscopo]);

  const kpisQuadro = useMemo(() => {
    const hoje = new Date();
    const ha12Meses = new Date(hoje.getFullYear(), hoje.getMonth() - 12, hoje.getDate());
    // Janela: últimos 12 meses até hoje (desligamento já agendado pra frente não conta ainda)
    const mov12 = movimentacoesEscopo.filter(m => {
      const d = new Date(`${m.data_movimentacao}T00:00:00`);
      return d >= ha12Meses && d <= hoje;
    });
    const admissoes12 = mov12.filter(m => m.motivo === 'ADMISSAO').length;
    const desligamentos12 = mov12.filter(m => m.motivo === 'DEMISSAO').length;
    const quadroAtual = ativos.length;
    const quadroInicio = Math.max(0, quadroAtual - admissoes12 + desligamentos12);
    const mediaQuadro = (quadroAtual + quadroInicio) / 2;
    const turnoverPct = mediaQuadro > 0 ? (desligamentos12 / mediaQuadro) * 100 : 0;

    const tenures = ativos
      .filter(f => f.data_admissao)
      .map(f => (hoje.getTime() - new Date(`${f.data_admissao}T00:00:00`).getTime()) / (1000 * 60 * 60 * 24 * 30.44));
    const tempoMedioMeses = tenures.length > 0 ? tenures.reduce((s, t) => s + t, 0) / tenures.length : 0;

    return { quadroAtual, admissoes12, desligamentos12, turnoverPct, tempoMedioMeses };
  }, [movimentacoesEscopo, ativos]);

  const movimentacoesRecentes = useMemo(() => movimentacoesEscopo.slice(0, 30), [movimentacoesEscopo]);

  // ============================================================================
  // AGREGAÇÕES — COMPLIANCE (Documentos & Assinaturas)
  // ============================================================================
  // Filtro de Empresa do topo também vale aqui (antes era ignorado nesta aba)
  const documentosEscopo = useMemo(() => documentosPanel.linhas.filter(l => daEmpresaEscolhida(l.empresaId)), [documentosPanel, filtroEmpresa]);
  const totaisDocumentos = useMemo(() => ({
    funcionarios: documentosEscopo.length,
    semDocumentos: documentosEscopo.filter(l => l.semDocumentos).length,
    vencidos: documentosEscopo.reduce((s, l) => s + l.vencidos, 0),
    vencendo: documentosEscopo.reduce((s, l) => s + l.vencendo, 0),
  }), [documentosEscopo]);
  const documentosCriticos = useMemo(() => [...documentosEscopo]
    .filter(l => l.vencidos + l.vencendo > 0)
    .sort((a, b) => (b.vencidos + b.vencendo) - (a.vencidos + a.vencendo)), [documentosEscopo]);

  const documentosTopGrafico = useMemo(() => documentosCriticos.slice(0, 8)
    .map(l => ({ label: l.nome, valor: l.vencidos + l.vencendo, cor: l.vencidos > 0 ? '#DC2626' : '#D97706' })), [documentosCriticos]);

  // Assinaturas da empresa escolhida. CANCELADO (envio desfeito pelo RH) sai
  // das contas: antes entrava no total "enviados" sem cair em nenhum card e
  // baixava o % de assinados (09/2026: 36 de 39 = 92%, quando eram 36 de 36).
  const assinaturasEscopo = useMemo(() => assinaturasMes.filter(a => daEmpresaEscolhida(a.empresa_id)), [assinaturasMes, filtroEmpresa]);
  const assinaturasValidas = useMemo(() => assinaturasEscopo.filter(a => a.status !== 'CANCELADO'), [assinaturasEscopo]);
  const assinaturasPorStatus = useMemo(() => {
    const contagem: Record<string, number> = { 'ENVIADO': 0, 'VISUALIZADO': 0, 'ASSINADO': 0, 'REJEITADO': 0 };
    assinaturasValidas.forEach(a => { contagem[a.status] = (contagem[a.status] || 0) + 1; });
    return Object.entries(contagem).filter(([, v]) => v > 0)
      .map(([status, valor]) => ({ label: status.charAt(0) + status.slice(1).toLowerCase(), valor, cor: COR_STATUS_ASSINATURA[status] || '#94A3B8' }));
  }, [assinaturasValidas]);

  const kpisAssinaturas = useMemo(() => {
    const total = assinaturasValidas.length;
    const assinadas = assinaturasValidas.filter(a => a.status === 'ASSINADO').length;
    const pendentes = assinaturasValidas.filter(a => a.status === 'ENVIADO' || a.status === 'VISUALIZADO').length;
    const rejeitadas = assinaturasValidas.filter(a => a.status === 'REJEITADO').length;
    const canceladas = assinaturasEscopo.length - total;
    return { total, assinadas, pendentes, rejeitadas, canceladas, pct: total > 0 ? (assinadas / total) * 100 : 0 };
  }, [assinaturasValidas, assinaturasEscopo]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F0F4F8] flex items-center justify-center pt-16">
        <div className="w-10 h-10 border-4 border-[#E2E8F0] border-t-[#336699] rounded-full animate-spin shadow-sm"></div>
      </div>
    );
  }

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) {
    return (
      <div className="min-h-screen bg-[#F0F4F8] flex items-center justify-center p-4">
        <div className="bg-white p-8 rounded-2xl shadow-xl text-center max-w-md w-full border border-red-200">
          <div className="text-5xl mb-4">⛔</div>
          <h2 className="text-xl font-black text-red-600 uppercase tracking-wider mb-2">Acesso Restrito</h2>
          <p className="text-sm text-gray-500 mb-6">Você não possui permissão para acessar os Relatórios da Folha.</p>
          <button onClick={() => router.push('/admin')} className="bg-[#0C1D4D] text-white px-6 py-3 rounded-lg font-bold uppercase text-xs w-full tracking-wider hover:bg-[#284B8C] transition-colors">
            Voltar ao Menu Principal
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F0F4F8] font-sans text-[#0A2A4A] flex flex-col pt-4">
      <Analytics />

      <style jsx global>{`
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          .no-print { display: none !important; }
          .print-break { page-break-inside: avoid; }
        }
      `}</style>

      <div className="bg-[#E0F2FE] border-b border-[#BAE6FD] px-4 md:px-8 py-4 flex-shrink-0 flex justify-between items-center shadow-sm no-print">
        <p className="text-[#0369A1] font-medium text-sm">
          📊 <strong>Relatório Geral da Folha</strong>. Consolidado de créditos, débitos, horas e faltas do mês.
        </p>
        <button onClick={() => router.push('/admin/rh')} className="text-[10px] md:text-xs font-black bg-white hover:bg-blue-50 border border-[#BAE6FD] text-[#0369A1] px-4 py-2 rounded-lg transition-colors shadow-sm tracking-wider uppercase">
          ⬅ VOLTAR AO RH
        </button>
      </div>

      <div className="p-4 md:px-8 pt-6 flex-grow max-w-[1500px] mx-auto w-full">

        {/* BARRA DE CONTROLES */}
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col sm:flex-row justify-between items-center gap-4 mb-6 no-print">
          <div>
            <h1 className="text-lg font-black text-[#0C1D4D] uppercase tracking-wider">Relatório da Folha — {formatarMesAnoBR(mesReferencia)}</h1>
            <p className="text-sm text-[#64748B]">{linhasEscopo.length} funcionário(s) ativo(s) • {totais.fechados} folha(s) fechada(s)</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {empresasCatalogoVisivel.length > 1 && (
              <select
                value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
                className="p-2 border border-[#CBD5E1] rounded-lg text-sm font-bold bg-[#F8FAFC] cursor-pointer"
              >
                <option value="TODAS">🏭 Todas as empresas</option>
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            )}
            <input type="month" value={mesReferencia} onChange={(e) => setMesReferencia(e.target.value)} className="p-2 border border-[#CBD5E1] rounded-lg text-sm font-bold bg-[#F8FAFC]" />
            <button onClick={() => setModoRelatorio('financeiro')} disabled={linhas.length === 0} className="bg-[#16A34A] text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-[#15803D] transition-all disabled:opacity-50">
              💵 Relatório Financeiro
            </button>
            <button onClick={() => setModoRelatorio('beneficios')} className="bg-indigo-600 text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-indigo-700 transition-all">
              🎁 Benefícios
            </button>
            <button onClick={() => setModoRelatorio('quadro')} className="bg-[#336699] text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-[#284B8C] transition-all">
              🔄 Quadro & Turnover
            </button>
            <button onClick={() => setModoRelatorio('compliance')} className="bg-teal-600 text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-teal-700 transition-all">
              🪪 Compliance
            </button>
            <button onClick={() => setModoRelatorio('colaboradores')} className="bg-[#7C3AED] text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-[#6D28D9] transition-all">
              👥 Colaboradores
            </button>
            <button onClick={() => window.print()} disabled={linhas.length === 0} className="bg-[#0C1D4D] text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-[#284B8C] transition-all disabled:opacity-50">
              🖨️ Imprimir / PDF
            </button>
          </div>
        </div>

        {/* Cabeçalho de impressão — só da folha/financeiro; as outras abas têm o seu */}
        <div className={`hidden mb-4 border-b-2 border-black pb-2 ${modoRelatorio === 'folha' || modoFinanceiro ? 'print:block' : ''}`}>
          <h1 className="text-xl font-black uppercase">{modoFinanceiro ? 'Relatório Financeiro' : 'Relatório da Folha'} — {formatarMesAnoBR(mesReferencia)}</h1>
          <p className="text-sm">Emitido em {new Date().toLocaleDateString('pt-BR')} • {linhas.length} funcionário(s)</p>
        </div>

        {/* ==================== RELATÓRIO FINANCEIRO ==================== */}
        {modoFinanceiro && !loading && linhas.length > 0 && (
          <div>
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col sm:flex-row justify-between items-center gap-4 mb-6 no-print">
              <div>
                <h2 className="text-lg font-black text-[#16A34A] uppercase tracking-wider">💵 Relatório Financeiro — {formatarMesAnoBR(mesReferencia)}</h2>
                <p className="text-sm text-[#64748B]">Grid de pagamento: créditos, débitos e valor a receber por funcionário.</p>
              </div>
              <div className="flex items-center gap-3">
                <button onClick={() => setModoRelatorio('folha')} className="text-[#64748B] font-bold text-sm hover:text-[#0C1D4D] transition-colors flex items-center gap-2">⬅ Relatório Completo</button>
                <button onClick={() => window.print()} className="bg-[#16A34A] text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-[#15803D] transition-all">
                  🖨️ Imprimir Grid Financeiro
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden print:border-none print:shadow-none">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead className="bg-[#F8FAFC] print:bg-transparent border-b-2 border-black">
                    <tr className="text-[10px] uppercase font-black tracking-widest text-[#0C1D4D] print:text-black">
                      <th className="p-3 w-10 text-center">#</th>
                      <th className="p-3">Colaborador</th>
                      <th className="p-3">Cargo</th>
                      <th className="p-3 text-right text-green-700 print:text-black">Créditos</th>
                      <th className="p-3 text-right text-red-600 print:text-black">Débitos</th>
                      <th className="p-3 text-right">Valor a Receber</th>
                      <th className="p-3 text-center w-32 print:table-cell">Assinatura</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {[...linhas].sort((a, b) => a.nome.localeCompare(b.nome)).map((l, i) => (
                      <tr key={i} className="hover:bg-[#F8FAFC] print:hover:bg-transparent">
                        <td className="p-3 text-center text-gray-400 font-bold">{i + 1}</td>
                        <td className="p-3 font-black text-[#0C1D4D] print:text-black">{l.nome}</td>
                        <td className="p-3 text-xs text-gray-500 uppercase">{l.cargo}</td>
                        <td className="p-3 text-right font-bold text-green-700 print:text-black">{formatCurrency(l.totalCreditos)}</td>
                        <td className="p-3 text-right font-bold text-red-600 print:text-black">{formatCurrency(l.totalDebitos)}</td>
                        <td className="p-3 text-right font-black text-[#0C1D4D] print:text-black text-base">{formatCurrency(l.liquido)}</td>
                        <td className="p-3 border-l border-gray-200 print:border-black"></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-black bg-[#F8FAFC] print:bg-transparent font-black text-[#0C1D4D] print:text-black">
                      <td className="p-3"></td>
                      <td className="p-3 uppercase text-xs tracking-wider" colSpan={2}>Total Geral ({linhas.length} func.)</td>
                      <td className="p-3 text-right text-green-700 print:text-black">{formatCurrency(totais.creditos)}</td>
                      <td className="p-3 text-right text-red-600 print:text-black">{formatCurrency(totais.debitos)}</td>
                      <td className="p-3 text-right text-base">{formatCurrency(totais.liquido)}</td>
                      <td className="p-3 border-l border-gray-200 print:border-black"></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div className="mt-8 hidden print:flex justify-between text-xs px-4">
              <div className="text-center">
                <div className="border-t-2 border-black w-56 pt-1">Responsável Financeiro</div>
              </div>
              <div className="text-center">
                <div className="border-t-2 border-black w-56 pt-1">Diretoria</div>
              </div>
            </div>

            <p className="text-[10px] text-gray-400 font-medium mt-4 no-print">
              Valores de folhas fechadas são os congelados no fechamento; folhas em aberto são calculadas ao vivo.
            </p>
          </div>
        )}

        {/* ==================== GRID DE BENEFÍCIOS ==================== */}
        {modoRelatorio === 'beneficios' && (
          <div>
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col sm:flex-row justify-between items-center gap-4 mb-6 no-print">
              <div>
                <h2 className="text-lg font-black text-indigo-600 uppercase tracking-wider">🎁 Benefícios — {formatarMesAnoBR(mesReferencia)}</h2>
                <p className="text-sm text-[#64748B]">Benefícios fixos por funcionário. Mês com <strong>{beneficiosMes.diasUteis} dias úteis</strong> (usado nos benefícios por diária).</p>
              </div>
              <div className="flex items-center gap-3">
                <button onClick={() => setModoRelatorio('folha')} className="text-[#64748B] font-bold text-sm hover:text-[#0C1D4D] transition-colors flex items-center gap-2">⬅ Relatório Completo</button>
                <button onClick={() => window.print()} className="bg-indigo-600 text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-indigo-700 transition-all">
                  🖨️ Imprimir Grid
                </button>
              </div>
            </div>

            {beneficiosMes.funcionarios.length === 0 ? (
              <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-16 text-center text-gray-400 font-bold uppercase tracking-wider">
                Nenhum benefício fixo cadastrado. Conceda benefícios na aba Benefícios do RH.
              </div>
            ) : (
              <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden print:border-none print:shadow-none">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead className="bg-[#F8FAFC] print:bg-transparent border-b-2 border-black">
                      <tr>
                        <th className="p-3 text-left font-black text-[#0C1D4D] uppercase text-[11px] tracking-wider">Funcionário</th>
                        {beneficiosMes.colunas.map((c: string) => (
                          <th key={c} className="p-3 text-right font-black text-[#0C1D4D] uppercase text-[11px] tracking-wider whitespace-nowrap">{c}</th>
                        ))}
                        <th className="p-3 text-right font-black text-indigo-700 uppercase text-[11px] tracking-wider">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {beneficiosMes.funcionarios.map((f: any) => (
                        <tr key={f.funcionario_nome} className="hover:bg-[#F8FAFC] print:hover:bg-transparent">
                          <td className="p-3 font-black text-[#0C1D4D] whitespace-nowrap">{f.funcionario_nome}</td>
                          {beneficiosMes.colunas.map((c: string) => (
                            <td key={c} className="p-3 text-right tabular-nums text-gray-700 whitespace-nowrap">
                              {f.valores[c] ? (
                                <>
                                  {f.detalhes?.[c] && <span className="text-[9px] text-gray-400 font-medium mr-1.5">{f.detalhes[c]}</span>}
                                  {formatCurrency(f.valores[c])}
                                </>
                              ) : <span className="text-gray-300">—</span>}
                            </td>
                          ))}
                          <td className="p-3 text-right font-black text-indigo-700 tabular-nums whitespace-nowrap">{formatCurrency(f.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-black bg-[#F8FAFC] print:bg-transparent">
                        <td className="p-3 font-black text-[#0C1D4D] uppercase text-[11px]">Total</td>
                        {beneficiosMes.colunas.map((c: string) => (
                          <td key={c} className="p-3 text-right font-black text-[#0C1D4D] tabular-nums whitespace-nowrap">{formatCurrency(beneficiosMes.totaisColuna[c] || 0)}</td>
                        ))}
                        <td className="p-3 text-right font-black text-indigo-700 text-base tabular-nums whitespace-nowrap">{formatCurrency(beneficiosMes.totalGeral)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            <p className="text-[10px] text-gray-400 font-medium mt-4 no-print">
              VR e VT não entram aqui — são calculados por dia trabalhado no holerite. Este grid mostra os benefícios fixos. Benefícios por diária = valor × dias úteis trabalhados (proporcional à admissão/desligamento). Mês com {beneficiosMes.diasUteis} dias úteis.
            </p>
          </div>
        )}

        {/* ==================== COLABORADORES ==================== */}
        {modoRelatorio === 'colaboradores' && (
          <RelatorioColaboradores
            accessToken={accessToken}
            filtroEmpresa={filtroEmpresa}
            nomeEmpresa={nomeEmpresa}
            onVoltar={() => setModoRelatorio('folha')}
          />
        )}

        {/* ==================== QUADRO DE PESSOAL & TURNOVER ==================== */}
        {modoRelatorio === 'quadro' && (
          <div>
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col sm:flex-row justify-between items-center gap-4 mb-6 no-print">
              <div>
                <h2 className="text-lg font-black text-[#336699] uppercase tracking-wider">🔄 Quadro de Pessoal & Turnover</h2>
                <p className="text-sm text-[#64748B]">Fotografia viva do quadro atual — não depende do mês selecionado acima.</p>
              </div>
              <div className="flex items-center gap-3">
                <button onClick={() => setModoRelatorio('folha')} className="text-[#64748B] font-bold text-sm hover:text-[#0C1D4D] transition-colors flex items-center gap-2">⬅ Relatório Completo</button>
                <button onClick={() => window.print()} className="bg-[#336699] text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-[#284B8C] transition-all">
                  🖨️ Imprimir
                </button>
              </div>
            </div>

            <div className="hidden print:block mb-4 border-b-2 border-black pb-2">
              <h1 className="text-xl font-black uppercase">Quadro de Pessoal & Turnover</h1>
              <p className="text-sm">Emitido em {new Date().toLocaleDateString('pt-BR')} • {kpisQuadro.quadroAtual} colaborador(es) ativo(s)</p>
            </div>

            {loadingQuadro ? (
              <div className="bg-white border-2 border-dashed border-gray-300 rounded-2xl p-16 text-center text-gray-400 font-bold uppercase tracking-wider">
                Montando o quadro de pessoal...
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6 print-break">
                  <CardKPI titulo="Quadro Atual" valor={String(kpisQuadro.quadroAtual)} cor="#0C1D4D" sub="Colaboradores ativos" />
                  <CardKPI titulo="Admissões (12 meses)" valor={String(kpisQuadro.admissoes12)} cor="#16A34A" />
                  <CardKPI titulo="Desligamentos (12 meses)" valor={String(kpisQuadro.desligamentos12)} cor="#DC2626" />
                  <CardKPI titulo="Turnover (12 meses)" valor={`${kpisQuadro.turnoverPct.toFixed(1)}%`} cor="#D97706" sub="Desligamentos / quadro médio" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6 print-break">
                  <CardKPI titulo="Tempo Médio de Casa" valor={kpisQuadro.tempoMedioMeses >= 12 ? `${(kpisQuadro.tempoMedioMeses / 12).toFixed(1)} anos` : `${kpisQuadro.tempoMedioMeses.toFixed(0)} meses`} cor="#336699" sub="Entre colaboradores ativos" />
                  <CardKPI titulo="Cargos Distintos" valor={String(cargosOrdenados.length)} cor="#336699" />
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
                  <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5 print-break">
                    <div className="flex items-center gap-4 mb-4 border-b border-[#E2E8F0] pb-2">
                      <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm">Admissões x Desligamentos — 6 Meses</h3>
                      <div className="flex items-center gap-3 text-[10px] font-black uppercase">
                        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#16A34A] inline-block"></span> Admissões</span>
                        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#DC2626] inline-block"></span> Desligamentos</span>
                      </div>
                    </div>
                    <BarrasDuplas dados={movimentacoesPorMes} corA="#16A34A" corB="#DC2626" formato={(n) => String(n)} />
                  </div>
                  <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5 print-break">
                    <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm mb-4 border-b border-[#E2E8F0] pb-2">Quadro Ativo por Cargo</h3>
                    <BarrasHorizontais dados={quadroPorCargo} cor="#336699" formato={(n) => String(n)} />
                  </div>
                </div>

                <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden print-break">
                  <div className="p-5 border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm">Movimentações Recentes</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                      <thead className="bg-white border-b-2 border-[#E2E8F0]">
                        <tr className="text-[9px] uppercase font-black tracking-widest text-[#64748B]">
                          <th className="p-3">Data</th>
                          <th className="p-3">Colaborador</th>
                          <th className="p-3">Movimentação</th>
                          <th className="p-3">Cargo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {movimentacoesRecentes.length === 0 ? (
                          <tr><td colSpan={4} className="text-center py-12 text-[#94A3B8] font-bold">Nenhuma movimentação registrada.</td></tr>
                        ) : movimentacoesRecentes.map((m, i) => (
                          <tr key={i} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="p-3 font-bold">{new Date(`${m.data_movimentacao}T00:00:00`).toLocaleDateString('pt-BR')}</td>
                            <td className="p-3 font-black text-[#0C1D4D]">{m.funcionario_nome}</td>
                            <td className="p-3">
                              <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full border" style={{ color: COR_MOTIVO[m.motivo], borderColor: COR_MOTIVO[m.motivo] }}>{LABEL_MOTIVO[m.motivo] || m.motivo}</span>
                            </td>
                            <td className="p-3 text-[#475569]">{m.cargo || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== COMPLIANCE (DOCUMENTOS & ASSINATURAS) ==================== */}
        {modoRelatorio === 'compliance' && (
          <div>
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col sm:flex-row justify-between items-center gap-4 mb-6 no-print">
              <div>
                <h2 className="text-lg font-black text-teal-700 uppercase tracking-wider">🪪 Compliance — Documentos & Assinaturas</h2>
                <p className="text-sm text-[#64748B]">Documentos: fotografia viva. Assinaturas: referentes a {formatarMesAnoBR(mesReferencia)}.</p>
              </div>
              <div className="flex items-center gap-3">
                <button onClick={() => setModoRelatorio('folha')} className="text-[#64748B] font-bold text-sm hover:text-[#0C1D4D] transition-colors flex items-center gap-2">⬅ Relatório Completo</button>
                <button onClick={() => window.print()} className="bg-teal-600 text-white font-black uppercase tracking-widest text-xs px-6 py-3 rounded-xl shadow-md hover:bg-teal-700 transition-all">
                  🖨️ Imprimir
                </button>
              </div>
            </div>

            <div className="hidden print:block mb-4 border-b-2 border-black pb-2">
              <h1 className="text-xl font-black uppercase">Compliance — Documentos & Assinaturas</h1>
              <p className="text-sm">Emitido em {new Date().toLocaleDateString('pt-BR')} • Assinaturas de {formatarMesAnoBR(mesReferencia)}</p>
            </div>

            {loadingQuadro ? (
              <div className="bg-white border-2 border-dashed border-gray-300 rounded-2xl p-16 text-center text-gray-400 font-bold uppercase tracking-wider">
                Montando o painel de compliance...
              </div>
            ) : (
              <>
                <h3 className="text-xs font-black text-[#64748B] uppercase tracking-widest mb-3">📁 Documentos Cadastrais</h3>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6 print-break">
                  <CardKPI titulo="Colaboradores" valor={String(totaisDocumentos.funcionarios)} cor="#0C1D4D" />
                  <CardKPI titulo="Sem Nenhum Documento" valor={String(totaisDocumentos.semDocumentos)} cor="#DC2626" />
                  <CardKPI titulo="Documentos Vencidos" valor={String(totaisDocumentos.vencidos)} cor="#DC2626" />
                  <CardKPI titulo="Vencendo em 30 Dias" valor={String(totaisDocumentos.vencendo)} cor="#D97706" />
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
                  <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5 print-break">
                    <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm mb-4 border-b border-[#E2E8F0] pb-2">Documentos Vencidos/Vencendo — Top 8</h3>
                    <BarrasHorizontais dados={documentosTopGrafico} cor="#DC2626" formato={(n) => String(n)} />
                  </div>
                  <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5 print-break">
                    <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm mb-4 border-b border-[#E2E8F0] pb-2">Funil de Assinaturas — {formatarMesAnoBR(mesReferencia)}</h3>
                    <BarrasHorizontais dados={assinaturasPorStatus} cor="#336699" formato={(n) => String(n)} />
                  </div>
                </div>

                <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden mb-8 print-break">
                  <div className="p-5 border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm">Colaboradores com Pendência Documental</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                      <thead className="bg-white border-b-2 border-[#E2E8F0]">
                        <tr className="text-[9px] uppercase font-black tracking-widest text-[#64748B]">
                          <th className="p-3">Colaborador</th>
                          <th className="p-3">Cargo</th>
                          <th className="p-3 text-center">Total Docs.</th>
                          <th className="p-3 text-center text-red-600">Vencidos</th>
                          <th className="p-3 text-center text-amber-600">Vencendo (30d)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {documentosCriticos.length === 0 ? (
                          <tr><td colSpan={5} className="text-center py-12 text-[#94A3B8] font-bold">Nenhuma pendência documental encontrada.</td></tr>
                        ) : documentosCriticos.map((l, i) => (
                          <tr key={i} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="p-3 font-black text-[#0C1D4D]">{l.nome}</td>
                            <td className="p-3 text-[#475569] text-xs uppercase">{l.cargo}</td>
                            <td className="p-3 text-center font-bold">{l.totalDocs}</td>
                            <td className="p-3 text-center font-black text-red-600">{l.vencidos || '—'}</td>
                            <td className="p-3 text-center font-black text-amber-600">{l.vencendo || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <h3 className="text-xs font-black text-[#64748B] uppercase tracking-widest mb-3">✍️ Assinaturas do Mês</h3>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6 print-break">
                  <CardKPI titulo="Documentos Enviados" valor={String(kpisAssinaturas.total)} cor="#0C1D4D" sub={kpisAssinaturas.canceladas > 0 ? `+ ${kpisAssinaturas.canceladas} cancelado(s), fora da conta` : undefined} />
                  <CardKPI titulo="Assinados" valor={String(kpisAssinaturas.assinadas)} cor="#16A34A" sub={`${kpisAssinaturas.pct.toFixed(0)}% do total`} />
                  <CardKPI titulo="Pendentes" valor={String(kpisAssinaturas.pendentes)} cor="#D97706" sub="Enviado ou visualizado" />
                  <CardKPI titulo="Rejeitados" valor={String(kpisAssinaturas.rejeitadas)} cor="#DC2626" />
                </div>

                <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden print-break">
                  <div className="p-5 border-b border-[#E2E8F0] bg-[#F8FAFC]">
                    <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm">Assinaturas — {formatarMesAnoBR(mesReferencia)}</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                      <thead className="bg-white border-b-2 border-[#E2E8F0]">
                        <tr className="text-[9px] uppercase font-black tracking-widest text-[#64748B]">
                          <th className="p-3">Colaborador</th>
                          <th className="p-3">Documento</th>
                          <th className="p-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {assinaturasEscopo.length === 0 ? (
                          <tr><td colSpan={3} className="text-center py-12 text-[#94A3B8] font-bold">Nenhuma assinatura enviada neste mês.</td></tr>
                        ) : [...assinaturasEscopo].sort((a, b) => a.funcionario_nome.localeCompare(b.funcionario_nome)).map((a, i) => (
                          <tr key={i} className="hover:bg-[#F8FAFC] transition-colors">
                            <td className="p-3 font-black text-[#0C1D4D]">{a.funcionario_nome}</td>
                            <td className="p-3 text-[#475569]">{a.titulo_avulso || 'Holerite'}</td>
                            <td className="p-3 text-center">
                              <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full border" style={{ color: COR_STATUS_ASSINATURA[a.status], borderColor: COR_STATUS_ASSINATURA[a.status] }}>{a.status}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== RELATÓRIO COMPLETO ==================== */}
        {modoRelatorio === 'folha' && (
        <>
        {loading ? (
          <div className="bg-white border-2 border-dashed border-gray-300 rounded-2xl p-16 text-center text-gray-400 font-bold uppercase tracking-wider">
            Montando o relatório...
          </div>
        ) : linhas.length === 0 ? (
          <div className="bg-white border-2 border-dashed border-gray-300 rounded-2xl p-16 text-center text-gray-400 font-bold uppercase tracking-wider">
            Nenhum funcionário ativo encontrado para este mês.
          </div>
        ) : (
          <>
            {/* KPIs GERAIS */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6 print-break">
              <CardKPI titulo="Total de Créditos" valor={formatCurrency(totais.creditos)} cor="#16A34A" />
              <CardKPI titulo="Total de Débitos" valor={formatCurrency(totais.debitos)} cor="#DC2626" />
              <CardKPI titulo="Líquido da Folha" valor={formatCurrency(totais.liquido)} cor="#0C1D4D" sub={`${linhas.length} colaboradores`} />
              <CardKPI titulo="Custo Médio / Func." valor={formatCurrency(totais.liquido / (linhas.length || 1))} cor="#336699" />
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6 print-break">
              <CardKPI titulo="Horas Trabalhadas" valor={formatTimeStr(totais.minsTrab)} cor="#0C1D4D" sub="Inclui abonos em dia útil" />
              <CardKPI titulo="Horas Extras (Total)" valor={formatTimeStr(totais.minsExtra)} cor="#336699" sub="60% + 100%" />
              <CardKPI titulo="Faltas (Dias)" valor={String(totais.faltas)} cor="#DC2626" sub={`${comFaltas} func. com faltas`} />
              <CardKPI titulo="Folhas Fechadas" valor={`${totais.fechados} / ${linhas.length}`} cor="#16A34A" sub={totais.fechados === linhas.length ? 'Mês fechado' : 'Em aberto'} />
            </div>

            {/* GRÁFICOS */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
              {topExtras.length > 0 && (
                <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5 print-break">
                  <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm mb-4 border-b border-[#E2E8F0] pb-2">Top Horas Extras</h3>
                  <BarrasHorizontais dados={topExtras} cor="#336699" formato={formatTimeStr} />
                </div>
              )}
              <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5 print-break">
                <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm mb-4 border-b border-[#E2E8F0] pb-2">Maiores Líquidos</h3>
                <BarrasHorizontais dados={topLiquido.map(l => ({ label: l.nome, valor: l.liquido }))} cor="#16A34A" formato={formatCurrency} />
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] p-5 mb-6 print-break">
              <div className="flex items-center gap-4 mb-4 border-b border-[#E2E8F0] pb-2">
                <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm">Créditos x Débitos por Funcionário</h3>
                <div className="flex items-center gap-3 text-[10px] font-black uppercase">
                  <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#16A34A] inline-block"></span> Créditos</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-[#DC2626] inline-block"></span> Débitos</span>
                </div>
              </div>
              <BarrasDuplas dados={linhasOrdenadas.map(l => ({ label: l.nome, a: l.totalCreditos, b: l.totalDebitos }))} corA="#16A34A" corB="#DC2626" formato={formatCurrency} />
            </div>

            {/* TABELA DETALHADA */}
            <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden print-break">
              <div className="p-5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-col sm:flex-row justify-between items-center gap-3">
                <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-sm">Detalhamento por Funcionário</h3>
                <div className="flex bg-white p-1 rounded-lg border border-[#E2E8F0] no-print">
                  {([['nome', 'Nome'], ['liquido', 'Líquido'], ['extras', 'Extras'], ['faltas', 'Faltas']] as const).map(([val, lbl]) => (
                    <button key={val} onClick={() => setOrdenacao(val)} className={`px-3 py-1.5 text-[10px] font-black uppercase tracking-wider rounded transition-all ${ordenacao === val ? 'bg-[#0C1D4D] text-white' : 'text-[#64748B] hover:text-[#0C1D4D]'}`}>
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead className="bg-white border-b-2 border-[#E2E8F0]">
                    <tr className="text-[9px] uppercase font-black tracking-widest text-[#64748B]">
                      <th className="p-3">Colaborador</th>
                      <th className="p-3 text-center">H. Trab.</th>
                      <th className="p-3 text-center text-[#336699]">Extra 60%</th>
                      <th className="p-3 text-center text-red-600">Extra 100%</th>
                      <th className="p-3 text-center">Faltas</th>
                      <th className="p-3 text-right text-green-700">Créditos</th>
                      <th className="p-3 text-right text-red-600">Débitos</th>
                      <th className="p-3 text-right">Líquido</th>
                      <th className="p-3 text-center no-print">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {linhasOrdenadas.map((l, i) => (
                      <tr key={i} className="hover:bg-[#F8FAFC] transition-colors">
                        <td className="p-3">
                          <span className="font-black text-[#0C1D4D] block">{l.nome}</span>
                          <span className="text-[10px] text-gray-500 font-medium">{l.cargo} • {l.tipoContrato}</span>
                          {empresasCatalogoVisivel.length > 1 && (
                            <span className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase inline-block mt-0.5 ${corSeloEmpresa(l.empresaId)}`}>
                              🏭 {nomeEmpresa(l.empresaId)}
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center font-bold">{formatTimeStr(l.minsTrabalhados)}</td>
                        <td className="p-3 text-center font-bold text-[#336699]">{l.minsExtras60 > 0 ? formatTimeStr(l.minsExtras60) : '—'}</td>
                        <td className="p-3 text-center font-bold text-red-600">{l.minsExtras100 > 0 ? formatTimeStr(l.minsExtras100) : '—'}</td>
                        <td className={`p-3 text-center font-black ${l.faltas > 0 ? 'text-red-600' : 'text-gray-300'}`}>{l.faltas || '—'}</td>
                        <td className="p-3 text-right font-bold text-green-700">{formatCurrency(l.totalCreditos)}</td>
                        <td className="p-3 text-right font-bold text-red-600">{formatCurrency(l.totalDebitos)}</td>
                        <td className="p-3 text-right font-black text-[#0C1D4D]">{formatCurrency(l.liquido)}</td>
                        <td className="p-3 text-center no-print">
                          {l.fechado
                            ? <span className="text-[9px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded font-black uppercase">🔒 Fechada</span>
                            : <span className="text-[9px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded font-black uppercase">Aberta</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-[#0C1D4D] bg-[#F8FAFC] font-black text-[#0C1D4D]">
                      <td className="p-3 uppercase text-xs tracking-wider">Total Geral</td>
                      <td className="p-3 text-center">{formatTimeStr(totais.minsTrab)}</td>
                      <td className="p-3 text-center text-[#336699]" colSpan={2}>Extras: {formatTimeStr(totais.minsExtra)}</td>
                      <td className="p-3 text-center text-red-600">{totais.faltas}</td>
                      <td className="p-3 text-right text-green-700">{formatCurrency(totais.creditos)}</td>
                      <td className="p-3 text-right text-red-600">{formatCurrency(totais.debitos)}</td>
                      <td className="p-3 text-right">{formatCurrency(totais.liquido)}</td>
                      <td className="p-3 no-print"></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <p className="text-[10px] text-gray-400 font-medium mt-4 text-center">
              Folhas fechadas usam os valores congelados no fechamento. Folhas em aberto são calculadas ao vivo e podem mudar conforme o ponto.
            </p>
          </>
        )}
        </>
        )}
      </div>
    </div>
  );
}