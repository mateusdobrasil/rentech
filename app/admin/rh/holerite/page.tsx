//app\admin\rh\holerite\page.tsx

"use client";
 
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { supabase } from '../../../lib/supabase';
import { filtrarPorFuncionario, type RefFuncionario } from '../../../lib/funcionarioRef';
import { buscarTodasPaginas } from '../../../lib/paginacao';
import { Analytics } from "@vercel/analytics/next";
import { fecharFolhaLoteAction, reabrirFolhaAction, salvarBonusDescontosAction, salvarDadosSalariaisAction } from '../actions/actions-folha';
import { listarAbonosPendentesDoMesAction } from '../actions/actions-ponto-whatsapp';
import { enviarHoleriteAssinaturaAction, enviarHoleritesLoteAction, previaDocumentoAssinaturaAction } from '../actions/actions-assinatura';
import SepararHolerites from './SepararHolerites';
import InputMoeda from './InputMoeda';
import QuadroPensaoAlimenticia, { pensaoDoBanco, type PensaoForm, type OpPensaoResumo } from './PensaoAlimenticia';
import type { PensaoCalculo } from '../../../lib/pensaoAlimenticia';
import { listarPensoesFuncionarioAction, pensoesParaCalculoAction, salvarPensoesAction, conferirPensaoContabilAction, gerarOpPensaoContabilAction } from '../actions/actions-pensao';
import ConferenciaPensaoContabil, { type LinhaConferenciaPensaoUI } from './ConferenciaPensaoContabil';
import logoColorido from '../../../../app/imgs/logo.png';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { indexarFeriados, feriadosDaEmpresa } from '../../../lib/feriados';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { numeroParaExtenso } from '../../../lib/formatadores';
// Motor da folha — fonte única, compartilhada com /admin/rh/relatorios
import {
  apurarPonto, montarDadosHolerite, mapearRegrasContrato, calcularMesFim, REGRA_PADRAO, datasFeriasNoMes,
  type RegraContrato, type DadosHolerite, type Desconto, type Bonus, type PeriodoFerias,
} from '../../../lib/motorFolha';
import { feriasDoMesAction } from '../actions/actions-ferias-folha';
import { formatarMoeda } from '../../../lib/formatadores';
import { listarConvencoesAction } from '../actions/actions-convencao';
import { convencaoNaData, avisoPisoSalarial, avisoAdiantamentoMinimo, type ConvencaoColetiva } from '../../../lib/convencaoColetiva';

// Utilitários
const formatCurrency = formatarMoeda;

const formatTimeStr = (totalMins: number) => `${Math.floor(totalMins / 60).toString().padStart(2, '0')}:${(totalMins % 60).toString().padStart(2, '0')}:00`;

const formatarMesAnoBR = (mesAnoIso: string) => {
  if (!mesAnoIso) return '';
  const [ano, mes] = mesAnoIso.split('-');
  return `${mes}/${ano}`;
};

const competenciaParaPagamento = (mesAnoIso: string) => {
  if (!mesAnoIso) return '';
  const [ano, mes] = mesAnoIso.split('-').map(Number);
  const d = new Date(ano, mes, 1);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

const getParcelaAtual = (mesInicio: string, mesRef: string) => {
  if (!mesInicio || !mesRef) return 1;
  const [anoI, mesI] = mesInicio.split('-').map(Number);
  const [anoR, mesR] = mesRef.split('-').map(Number);
  return (anoR - anoI) * 12 + (mesR - mesI) + 1;
};

interface FuncionarioFin {
  id?: string; // folha_funcionarios.id (vínculo por ID)
  nome_completo: string; cargo: string; tipo_contrato: string; ativo: boolean;
  recebe_transporte: boolean; valor_transporte: number;
  recebe_refeicao: boolean; valor_refeicao: number;
  salario_folha: number; salario_contrato: number;
  valor_diaria: number; valor_adiantamento: number; valor_premio_diaria_viagem: number;
  // Valor pago por dia trabalhado acima da base do contrato (regra
  // paga_dias_excedentes). Campo próprio: não confundir com
  // valor_premio_diaria_viagem nem com o valor_diaria antigo da ficha.
  diaria_extra: number;
  // Redução sazonal (só vale se o contrato permite): metade do salário base +
  // complemento nos meses 1–12 escolhidos, todo ano.
  reducao_sazonal_ativa: boolean | null;
  reducao_sazonal_mes1: number | null;
  reducao_sazonal_mes2: number | null;
  data_admissao: string | null; data_desligamento: string | null;
  data_nascimento: string | null; cpf: string | null; celular: string | null; email: string | null;
  banco_codigo: string | null; banco_agencia: string | null; banco_conta: string | null; banco_tipo: string | null;
  pix_tipo: string | null; pix_chave: string | null;
  recebe_fechamento: boolean | null; recebe_holerite: boolean | null;
  // Empresa do funcionário: isolamento entre Rentech e Alfa Light nesta tela.
  empresa_id: number | null;
}

interface Fechamento {
  id: number;
  funcionario_nome: string;
  mes_referencia: string;
  dados: DadosHolerite;
  fechado_por: string | null;
  fechado_em: string;
}

interface ItemLote {
  func: FuncionarioFin;
  dados: DadosHolerite;
  fechamento: Fechamento | null;
  statusAssinatura: string | null;
  // true quando a folha foi reaberta e fechada de novo DEPOIS do envio/
  // assinatura atual — o documento assinado é de uma versão antiga do
  // holerite, então precisa de reenvio mesmo estando "ASSINADO".
  assinaturaDesatualizada: boolean;
  soDocumental: boolean;
}

interface RegistroDiaPonto {
  trabalhados: number; abonados: number;
  entrada_1: string | null; saida_1: string | null; entrada_2: string | null; saida_2: string | null;
}

// ============================================================================
// VALIDAÇÃO DAS BATIDAS DE PONTO — usada antes de fechar a folha do mês
// Um dia só é considerado OK se tiver uma quantidade par de batidas: nenhuma
// (dia sem registro, a falta é tratada à parte), duas (quaisquer duas —
// contam como entrada+saída automaticamente) ou as 4 completas. Uma
// quantidade ímpar de batidas (1 ou 3) é incompleta e bloqueia o fechamento.
// ============================================================================
const diaComBatidasOk = (r?: RegistroDiaPonto): boolean => {
  if (!r) return true;
  const { entrada_1: e1, saida_1: s1, entrada_2: e2, saida_2: s2 } = r;
  const qtdBatidas = [e1, s1, e2, s2].filter(Boolean).length;
  return qtdBatidas % 2 === 0;
};

const encontrarBatidasIncompletas = (
  dias: Record<string, RegistroDiaPonto>,
  mesAno: string,
  dataAdmissao?: string | null,
  dataDesligamento?: string | null
): string[] => {
  const [ano, mes] = mesAno.split('-').map(Number);
  const diasNoMes = new Date(ano, mes, 0).getDate();
  const hoje = new Date(); hoje.setHours(23, 59, 59, 999);
  const problemas: string[] = [];

  for (let d = 1; d <= diasNoMes; d++) {
    const data = new Date(ano, mes - 1, d);
    if (data > hoje) break;
    const dataIso = `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (dataAdmissao && dataIso < dataAdmissao) continue;
    if (dataDesligamento && dataIso > dataDesligamento) continue;

    if (!diaComBatidasOk(dias[dataIso])) {
      problemas.push(dataIso.split('-').reverse().join('/'));
    }
  }
  return problemas;
};

// ============================================================================
// DOCUMENTO DO HOLERITE — compacto para caber em UMA página impressa
// ============================================================================
const HoleriteDoc = ({ nome, dados, mesRef, fechamento }: {
  nome: string; dados: DadosHolerite; mesRef: string; fechamento: Fechamento | null;
}) => {
  const v = dados;
  return (
    <div className="holerite-doc w-full max-w-5xl bg-white p-2 md:p-8 border border-gray-200 shadow-lg print:border-none print:shadow-none print:p-0 print:max-w-none mb-8 print:mb-0">
      <div className="flex justify-between items-start border-b-2 border-black pb-3 mb-3">
        <Image src={logoColorido} alt="Rentech Logo" width={140} height={44} />
        <div className="text-right">
          <h1 className="text-lg font-black uppercase text-[#0C1D4D] print:text-black">Demonstrativo de Pagamento</h1>
          <p className="text-sm font-bold text-gray-700">Competência: {formatarMesAnoBR(mesRef)}</p>
          <p className="text-sm font-black text-emerald-700 print:text-black">Pagamento: {competenciaParaPagamento(mesRef)}</p>
          {!fechamento && <p className="text-[10px] font-black text-amber-600 uppercase print:hidden">Prévia — folha em aberto</p>}
        </div>
      </div>

      <table className="w-full text-xs border-2 border-black mb-3 uppercase font-bold">
        <tbody>
          <tr className="border-b border-black">
            <td className="p-1.5 w-32 border-r border-black bg-gray-100">NOME:</td>
            <td className="p-1.5" colSpan={3}>{nome}</td>
          </tr>
          <tr className="border-b border-black">
            <td className="p-1.5 w-32 border-r border-black bg-gray-100">REGRA CONTRATO:</td>
            <td className="p-1.5 border-r border-black">{v.tipoContrato}</td>
            <td className="p-1.5 w-28 border-r border-black bg-gray-100">SITUAÇÃO:</td>
            <td className="p-1.5">{v.ativo ? 'ATIVO' : 'INATIVO'}</td>
          </tr>
          <tr>
            <td className="p-1.5 w-32 border-r border-black bg-gray-100">FUNÇÃO:</td>
            <td className="p-1.5 border-r border-black">{v.cargo}</td>
            <td className="p-1.5 w-28 border-r border-black bg-gray-100">EMISSÃO:</td>
            <td className="p-1.5">{fechamento ? new Date(fechamento.fechado_em).toLocaleDateString('pt-BR') : new Date().toLocaleDateString('pt-BR')}</td>
          </tr>
        </tbody>
      </table>

      <div className="grid grid-cols-2 border-2 border-black border-b-0">
        <div className="text-center font-black uppercase py-0.5 border-r-2 border-black bg-gray-100 text-[#0C1D4D] print:text-black text-xs">CRÉDITOS</div>
        <div className="text-center font-black uppercase py-0.5 bg-gray-100 text-[#0C1D4D] print:text-black text-xs">DÉBITOS</div>
      </div>

      <div className="grid grid-cols-2 border-2 border-black">
        <div className="border-r-2 border-black flex flex-col">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b-2 border-black bg-[#E2E8F0] text-[#0C1D4D] print:text-black">
                <th className="p-1 text-left w-1/2 uppercase tracking-wider">Descrição</th>
                <th className="p-1 text-center uppercase tracking-wider border-x border-black">Ref.</th>
                <th className="p-1 text-right uppercase tracking-wider">Valores</th>
              </tr>
            </thead>
            <tbody className="font-semibold text-gray-800">
              {v.salarioBaseExibido > 0 && <tr><td className="p-1">SALÁRIO BASE CONTRATUAL{v.avosSalario < 30 ? ' (PROPORCIONAL)' : ''}{v.diasFerias ? ` — ${v.diasFerias} DIA(S) DE FÉRIAS NO MÊS, PAGOS À PARTE` : ''}</td><td className="p-1 text-center border-x border-gray-300">{v.avosSalario}</td><td className="p-1 text-right">{formatCurrency(v.salarioBaseExibido)}</td></tr>}
              {(v.complementoContratoExibido > 0 || v.reducaoSazonal) && <tr><td className="p-1">HORA EXTRA (CLASSE){v.reducaoSazonal ? ' (REDUÇÃO SAZONAL — TOTAL 50% DO CONTRATO)' : ''}</td><td className="p-1 text-center border-x border-gray-300">{v.avosSalario}</td><td className="p-1 text-right">{formatCurrency(v.complementoContratoExibido)}</td></tr>}

              {v.regra.tipo_pagamento_fds === 'HORA_PERCENTUAL' ? (
                <>
                  {v.totalExtra60 > 0 && (
                    <tr>
                      <td className="p-1">HORA EXTRA {v.regra.percentual_extra_semana}% (SEG A SÁB)</td>
                      <td className="p-1 border-x border-gray-300 text-center">{formatTimeStr(v.minutosExtras60)}</td>
                      <td className="p-1 text-right">{formatCurrency(v.totalExtra60)}</td>
                    </tr>
                  )}
                  {v.totalExtra100 > 0 && (
                    <tr>
                      <td className="p-1">HORA EXTRA {v.regra.percentual_extra_dom_fer}% (DOM/FERIADO)</td>
                      <td className="p-1 border-x border-gray-300 text-center">{formatTimeStr(v.minutosExtras100)}</td>
                      <td className="p-1 text-right">{formatCurrency(v.totalExtra100)}</td>
                    </tr>
                  )}
                </>
              ) : (
                v.totalDiariasFdsFechada > 0 && (
                  <tr>
                    <td className="p-1">DIÁRIAS DE FIM DE SEMANA / APOIO</td>
                    <td className="p-1 border-x border-gray-300 text-center">{v.diasTrabalhadosFds}D</td>
                    <td className="p-1 text-right">{formatCurrency(v.totalDiariasFdsFechada)}</td>
                  </tr>
                )
              )}

              {v.totalDiariasExcedentes > 0 && (
                <tr>
                  <td className="p-1">DIÁRIAS BÔNUS</td>
                  <td className="p-1 border-x border-gray-300 text-center">{v.diasExcedentes}D</td>
                  <td className="p-1 text-right">{formatCurrency(v.totalDiariasExcedentes)}</td>
                </tr>
              )}

              {v.bonusAtivos.map((b, i) => (
                <tr key={`bonus-${i}`}>
                  <td className="p-1 truncate uppercase">{b.descricao}</td>
                  <td className="p-1 text-center border-x border-gray-300 text-[10px] font-black">{b.recorrencia === 'MENSAL' ? 'FIXO' : 'PRÊMIO'}</td>
                  <td className="p-1 text-right">{formatCurrency(b.valor)}</td>
                </tr>
              ))}

              {v.totalVr > 0 && <tr><td className="p-1">VALE REFEIÇÃO (VR)</td><td className="p-1 border-x border-gray-300 text-center text-[10px] font-black">{v.qtdVr} {v.qtdVr === 1 ? 'DIA' : 'DIAS'}</td><td className="p-1 text-right">{formatCurrency(v.totalVr)}</td></tr>}
              {v.totalVt > 0 && <tr><td className="p-1">VALE TRANSPORTE (VT)</td><td className="p-1 border-x border-gray-300 text-center text-[10px] font-black">{v.qtdVt} {v.qtdVt === 1 ? 'DIA' : 'DIAS'}</td><td className="p-1 text-right">{formatCurrency(v.totalVt)}</td></tr>}

              {Array.from({ length: Math.max(0, 3 - v.bonusAtivos.length) }).map((_, i) => <tr key={`esp-cred-${i}`}><td className="p-1 text-transparent">_</td><td className="border-x border-gray-300"></td><td></td></tr>)}
            </tbody>
          </table>
          <div className="mt-auto border-t-2 border-black bg-gray-100 flex justify-between p-1.5 font-black text-xs"><span>TOTAL CRÉDITO</span><span>{formatCurrency(v.totalCreditos)}</span></div>
        </div>

        <div className="flex flex-col">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b-2 border-black bg-[#E2E8F0] text-[#0C1D4D] print:text-black">
                <th className="p-1 text-left w-1/2 uppercase tracking-wider">Descrição</th>
                <th className="p-1 text-center uppercase tracking-wider border-x border-black">Ref.</th>
                <th className="p-1 text-right uppercase tracking-wider">Valores</th>
              </tr>
            </thead>
            <tbody className="font-semibold text-gray-800">
              {v.valorAdiantamento > 0 && <tr><td className="p-1">ADIANTAMENTO QUINZENAL{v.diasFerias && v.valorAdiantamentoFicha && v.valorAdiantamentoFicha !== v.valorAdiantamento ? ` (PROPORCIONAL ÀS FÉRIAS — FICHA ${formatCurrency(v.valorAdiantamentoFicha)})` : ''}</td><td className="p-1 text-center border-x border-gray-300 text-[10px] font-black">DIA 20</td><td className="p-1 text-right">{formatCurrency(v.valorAdiantamento)}</td></tr>}

              {v.descontosAtivos.map((d, i) => {
                const parcelaAtual = getParcelaAtual(d.mes_inicio, mesRef);
                const refText = d.tipo === 'FIXO' ? 'FIXO' : `${parcelaAtual}/${d.parcelas}`;
                return (
                  <tr key={`desc-${i}`}>
                    <td className="p-1 truncate uppercase">{d.descricao}</td>
                    <td className="p-1 text-center border-x border-gray-300 text-[10px] font-black">{refText}</td>
                    <td className="p-1 text-right">{formatCurrency(d.valor_parcela)}</td>
                  </tr>
                )
              })}

              {(v.pensoes || []).map((p, i) => (
                <tr key={`pensao-${i}`}>
                  <td className="p-1 truncate uppercase" title={p.formula}>{p.descricao}</td>
                  <td className="p-1 text-center border-x border-gray-300 text-[10px] font-black">PENSÃO</td>
                  <td className="p-1 text-right">{formatCurrency(p.valor)}</td>
                </tr>
              ))}

              {v.regra.desconta_faltas && (
                v.valorDescontoFaltas > 0 ? (
                  <tr>
                    <td className="p-1">FALTAS (CONTRATO ÷ 30 POR DIA)</td>
                    <td className="p-1 border-x border-gray-300 text-center text-[10px] font-black">{v.diasFaltas}D</td>
                    <td className="p-1 text-right">{formatCurrency(v.valorDescontoFaltas)}</td>
                  </tr>
                ) : (
                  <tr><td className="p-1 text-gray-400">FALTAS</td><td className="p-1 border-x border-gray-300 text-center">-</td><td className="p-1 text-right text-gray-400">-</td></tr>
                )
              )}

              {v.descontoVrFaltas > 0 && <tr><td className="p-1">DESC. VR POR FALTA</td><td className="p-1 border-x border-gray-300 text-center text-[10px] font-black">{v.diasFaltas} {v.diasFaltas === 1 ? 'DIA' : 'DIAS'}</td><td className="p-1 text-right">{formatCurrency(v.descontoVrFaltas)}</td></tr>}
              {v.descontoVtFaltas > 0 && <tr><td className="p-1">DESC. VT POR FALTA</td><td className="p-1 border-x border-gray-300 text-center text-[10px] font-black">{v.diasFaltas} {v.diasFaltas === 1 ? 'DIA' : 'DIAS'}</td><td className="p-1 text-right">{formatCurrency(v.descontoVtFaltas)}</td></tr>}

              {Array.from({ length: Math.max(0, 4 - v.descontosAtivos.length - (v.pensoes?.length || 0)) }).map((_, i) => <tr key={`esp-deb-${i}`}><td className="p-1 text-transparent">_</td><td className="border-x border-gray-300"></td><td></td></tr>)}
            </tbody>
          </table>
          <div className="mt-auto border-t-2 border-black bg-gray-100 flex justify-between p-1.5 font-black text-xs"><span>TOTAL DÉBITO</span><span>{formatCurrency(v.totalDebitos)}</span></div>
        </div>
      </div>

      <table className="w-full border-x-2 border-b-2 border-black text-xs">
        <tbody>
          <tr className="border-b border-gray-300"><td className="p-1.5 font-bold bg-gray-100 w-2/3">Valor Líquido a Receber</td><td className="p-1.5 font-black text-right text-base text-emerald-700 print:text-black">{formatCurrency(v.valorLiquidoReceber)}</td></tr>
          <tr><td className="p-1.5 font-bold bg-gray-100">Valor por Extenso</td><td className="p-1.5 font-bold text-[10px] uppercase">{numeroParaExtenso(v.valorLiquidoReceber)}</td></tr>
        </tbody>
      </table>

      <div className="mt-10 print:mt-8 flex-col items-center justify-center w-2/3 mx-auto hidden print:flex">
        <div className="border-t-2 border-black w-full mb-1"></div>
        <strong className="text-sm uppercase tracking-wider">{nome}</strong>
        <p className="text-[10px] mt-0.5 text-gray-600">Assinatura de Quitação de Contrato</p>
        <div className="mt-3 text-[10px] text-gray-500">São Paulo, ____ de ____________________ de 20____.</div>
      </div>
    </div>
  );
};

// Valor unitário de VR/VT por funcionário, vindo da Gestão de Benefícios —
// fonte única desses valores (o RH cadastra só lá). Tipos 6 = VALE REFEIÇÃO,
// 7 = VALE TRANSPORTE em folha_beneficio_tipos.
const TIPO_BENEFICIO_VR = 6;
const TIPO_BENEFICIO_VT = 7;

const buscarBeneficiosVrVt = async (): Promise<Record<string, { vr: number; vt: number }>> => {
  const { data } = await supabase
    .from('folha_beneficios')
    .select('funcionario_nome, tipo_id, valor_mensal')
    .eq('ativo', true)
    .in('tipo_id', [TIPO_BENEFICIO_VR, TIPO_BENEFICIO_VT]);

  const mapa: Record<string, { vr: number; vt: number }> = {};
  (data || []).forEach(b => {
    const atual = (mapa[b.funcionario_nome] ||= { vr: 0, vt: 0 });
    if (b.tipo_id === TIPO_BENEFICIO_VR) atual.vr = Number(b.valor_mensal) || 0;
    else atual.vt = Number(b.valor_mensal) || 0;
  });
  return mapa;
};

const MESES_DO_ANO = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const extrairDadosSalariais = (f: FuncionarioFin | null) => f ? {
  salario_folha: f.salario_folha, salario_contrato: f.salario_contrato,
  valor_adiantamento: f.valor_adiantamento, valor_premio_diaria_viagem: f.valor_premio_diaria_viagem,
  diaria_extra: f.diaria_extra,
  reducao_sazonal_ativa: !!f.reducao_sazonal_ativa,
  reducao_sazonal_mes1: f.reducao_sazonal_mes1 ?? null, reducao_sazonal_mes2: f.reducao_sazonal_mes2 ?? null
} : null;

export default function HoleritePage() {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();

  const [loading, setLoading] = useState(false);
  const [loadingLote, setLoadingLote] = useState(false);

  const [regrasContrato, setRegrasContrato] = useState<Record<string, RegraContrato>>({});
  const [beneficiosVrVt, setBeneficiosVrVt] = useState<Record<string, { vr: number; vt: number }>>({});
  const [funcionarioSelecionado, setFuncionarioSelecionado] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'BONUS_DESCONTOS' | 'HOLERITES' | 'SEPARAR'>('HOLERITES');

  const [listaFuncionarios, setListaFuncionarios] = useState<FuncionarioFin[]>([]);
  const [buscaGrid, setBuscaGrid] = useState('');
  const [filtroContrato, setFiltroContrato] = useState('TODOS');
  // Restrição por empresa: só quem é literalmente 'Administrador' vê todas
  // (ehAdministradorGlobal). Os demais ficam nas empresas às quais estão
  // vinculados em perfis_usuarios_empresas — mesmo critério de /admin/rh/funcionario.
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null | undefined>(undefined);
  const [filtroEmpresa, setFiltroEmpresa] = useState<string>('TODAS');

  const [lote, setLote] = useState<ItemLote[]>([]);
  const [enviandoAssinatura, setEnviandoAssinatura] = useState<string | null>(null);
  const [gerandoPrevia, setGerandoPrevia] = useState<string | null>(null);
  const [sandboxAssinatura, setSandboxAssinatura] = useState(true);
  const [buscaHolerite, setBuscaHolerite] = useState('');
  // Holerites começam todos recolhidos — só nome/status/ações aparecem, o
  // documento em si só some na tela quando expandido (não some do DOM: a
  // classe print:block garante que "Imprimir Todos" continua imprimindo
  // todo mundo, recolhido ou não).
  const [holeritesExpandidos, setHoleritesExpandidos] = useState<Set<string>>(new Set());
  const toggleHoleriteExpandido = (nome: string) => {
    setHoleritesExpandidos(prev => {
      const novo = new Set(prev);
      if (novo.has(nome)) novo.delete(nome); else novo.add(nome);
      return novo;
    });
  };

  // O lote já vem restrito às empresas que o usuário pode ver. loteEscopo aplica
  // por cima a empresa ESCOLHIDA no filtro — as ações em massa (fechar folha,
  // enviar assinatura, imprimir) usam este, para agir só sobre o que está na tela.
  const loteEscopo = useMemo(() =>
    filtroEmpresa === 'TODAS' ? lote : lote.filter(item => String(item.func.empresa_id) === filtroEmpresa),
    [lote, filtroEmpresa]);

  const loteFiltrado = useMemo(() => {
    const termo = buscaHolerite.trim().toLowerCase();
    if (!termo) return loteEscopo;
    return loteEscopo.filter(item => item.func.nome_completo.toLowerCase().includes(termo));
  }, [loteEscopo, buscaHolerite]);

  // Funcionários elegíveis à separação de holerite (contrato com a flag
  // recebe_holerite_contabilidade ligada), em ordem alfabética — base da
  // pré-associação por ordem em SepararHolerites.
  const elegiveisContabilidade = useMemo(() => loteEscopo
    .filter(item => regrasContrato[item.func.tipo_contrato]?.recebe_holerite_contabilidade ?? true)
    .map(item => ({ nome_completo: item.func.nome_completo, tipo_contrato: item.func.tipo_contrato })),
  [loteEscopo, regrasContrato]);

  const [fechamentoSelecionado, setFechamentoSelecionado] = useState<Fechamento | null>(null);
  // Gozos de férias do colaborador aberto que tocam o mês (saem do salário,
  // do adiantamento e das faltas — ver app/lib/motorFolha.ts).
  const [feriasSelecionado, setFeriasSelecionado] = useState<PeriodoFerias[]>([]);
  const [apuracaoSelecionado, setApuracaoSelecionado] = useState({ mins60: 0, mins100: 0, diasFds: 0, faltas: 0, qtdVr: 0, qtdVt: 0, diasTrabalhados: 0 });
  const [formSelecionado, setFormSelecionado] = useState<FuncionarioFin | null>(null);
  const [descontosSelecionado, setDescontosSelecionado] = useState<Desconto[]>([]);
  const [bonusSelecionado, setBonusSelecionado] = useState<Bonus[]>([]);
  const [snapshotBonusDesc, setSnapshotBonusDesc] = useState('');
  // Pensão alimentícia (actions-pensao.ts): do colaborador aberto (cadastro
  // completo + OPs geradas) e de todos do lote (só campos do cálculo).
  const [pensoesSelecionado, setPensoesSelecionado] = useState<PensaoForm[]>([]);
  const [opsPensaoSelecionado, setOpsPensaoSelecionado] = useState<OpPensaoResumo[]>([]);
  const [semTabelaPensao, setSemTabelaPensao] = useState(false);
  // Conferência com a contabilidade (pensão lida nos PDFs importados).
  const [conferenciaPensao, setConferenciaPensao] = useState<{ linhas: LinhaConferenciaPensaoUI[]; msgSql: string | null; carregando: boolean }>({ linhas: [], msgSql: null, carregando: false });
  const [acaoConferencia, setAcaoConferencia] = useState<string | null>(null);
  const [pensoesPorFunc, setPensoesPorFunc] = useState<Record<string, PensaoCalculo[]>>({});
  const [mostrarQuitados, setMostrarQuitados] = useState(false);
  const [mostrarBonusEncerrados, setMostrarBonusEncerrados] = useState(false);
  const [alvoEncerramento, setAlvoEncerramento] = useState<{ tipo: 'desconto' | 'bonus'; idx: number } | null>(null);
  const [mesEncerramento, setMesEncerramento] = useState('');

  const fichaAtualSerializada = useMemo(
    () => JSON.stringify({ descontosSelecionado, bonusSelecionado, dadosSalariais: extrairDadosSalariais(formSelecionado), pensoes: pensoesSelecionado }),
    [descontosSelecionado, bonusSelecionado, formSelecionado, pensoesSelecionado]
  );
  const temAlteracoesNaoSalvas = snapshotBonusDesc !== '' && fichaAtualSerializada !== snapshotBonusDesc;

  const [mesReferencia, setMesReferencia] = useState(() => {
    const hoje = new Date();
    const comp = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
    return `${comp.getFullYear()}-${String(comp.getMonth() + 1).padStart(2, '0')}`;
  });

  // Valida a sessão e a permissão antes de liberar a página. Espera as regras
  // (folha_parametros) e a lista de funcionários carregarem ANTES de liberar
  // authLoading: o efeito abaixo dispara carregarLote() assim que authLoading
  // vira false, e carregarLote() monta o holerite de cada funcionário usando
  // regrasContrato — se essa chamada corresse contra um regrasContrato ainda
  // vazio (fetch em andamento), cada funcionário caía no REGRA_PADRAO em vez
  // da regra real do contrato dele (ex.: PJ mostrando hora extra em vez de
  // diária, CLT mostrando salário base que a regra manda esconder). Como
  // dependia de qual fetch vencia a corrida, o resultado mudava a cada
  // recarregamento da página.
  const { usuarioAtual, emailUsuario, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({
    nomeFallback: 'Equipe RH',
    // Os benefícios entram aqui pelo mesmo motivo das regras: se o lote for
    // calculado antes deles chegarem, o VR/VT sai zerado no demonstrativo.
    aoAutorizar: () => Promise.all([
      carregarRegras(),
      carregarListaFuncionarios(),
      buscarBeneficiosVrVt().then(setBeneficiosVrVt),
    ])
  });

  const [convencoes, setConvencoes] = useState<ConvencaoColetiva[]>([]);
  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;
    listarConvencoesAction(accessToken).then(res => { if (res.ok) setConvencoes(res.info?.convencoes || []); });
  }, [authLoading, acessoNegado, accessToken]);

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

  useEffect(() => {
    // empresasPermitidas === undefined: ainda resolvendo. Sem esta guarda o lote
    // seria montado sem restrição e mostraria funcionários de outra empresa até
    // o próximo render.
    if (!authLoading && empresasPermitidas !== undefined) carregarLote(mesReferencia);
  }, [mesReferencia, authLoading, empresasPermitidas]);

  // Reenvio/cancelamento de assinatura acontece em /admin/rh/assinaturas —
  // uma aba desta página aberta ao lado fica com o status (ASSINADO/CANCELADO)
  // desatualizado até alguém recarregar. Revalida sozinha quando a aba volta
  // a ficar visível, sem precisar de F5.
  useEffect(() => {
    if (authLoading || empresasPermitidas === undefined) return;
    const aoVoltarFoco = () => { if (document.visibilityState === 'visible') carregarLote(mesReferencia); };
    document.addEventListener('visibilitychange', aoVoltarFoco);
    window.addEventListener('focus', aoVoltarFoco);
    return () => {
      document.removeEventListener('visibilitychange', aoVoltarFoco);
      window.removeEventListener('focus', aoVoltarFoco);
    };
  }, [mesReferencia, authLoading, empresasPermitidas]);

  const carregarListaFuncionarios = async () => {
    const { data } = await supabase.from('folha_funcionarios').select('*').order('nome_completo');
    if (data) setListaFuncionarios(data);
  };

  const carregarRegras = async () => {
    const { data: regrasData } = await supabase.from('folha_parametros').select('*');
    if (regrasData) {
      setRegrasContrato(mapearRegrasContrato(regrasData));
    }
  };

  // ref: só um colaborador (filtra pelo ID). nomePorId: mês de todos — agrupa
  // pela ficha (ID → nome atual), com o nome gravado como reserva.
  // Férias do mês por nome da ficha (servidor). Falha não trava a folha: avisa
  // e segue sem descontar férias.
  const buscarFeriasDoMes = async (mesAno: string): Promise<Record<string, PeriodoFerias[]>> => {
    try {
      const res = await feriasDoMesAction({ mesAno }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      return res.info.porNome || {};
    } catch (e: any) {
      toast('Não foi possível ler as férias do mês (o holerite sai sem descontar férias): ' + e.message, 'error');
      return {};
    }
  };

  const buscarPontoDoMes = async (mesAno: string, ref?: RefFuncionario, nomePorId?: Record<string, string>) => {
    const [ano, mes] = mesAno.split('-');
    const dataInicio = `${ano}-${mes}-01`;
    const dataFim = `${ano}-${mes}-${new Date(Number(ano), Number(mes), 0).getDate()}`;

    // Paginado: sem `nome` é o mês de TODOS (~700 linhas em 2026), perto do
    // limite de 1.000 da Data API, que corta sem avisar — o holerite sairia
    // sem parte do ponto de alguém.
    const montarPonto = (de: number, ate: number) => {
      let q = supabase.from('folha_ponto_diaria')
        .select('funcionario_nome, funcionario_id, data_registro, minutos_trabalhados, entrada_1, saida_1, entrada_2, saida_2')
        .gte('data_registro', dataInicio).lte('data_registro', dataFim);
      if (ref) q = filtrarPorFuncionario(q, ref);
      return q.order('id').range(de, ate);
    };
    const montarAbono = (de: number, ate: number) => {
      let q = supabase.from('folha_ponto_abono')
        .select('funcionario_nome, funcionario_id, data_abono, minutos_abonados')
        .gte('data_abono', dataInicio).lte('data_abono', dataFim);
      if (ref) q = filtrarPorFuncionario(q, ref);
      return q.order('id').range(de, ate);
    };

    const [{ data: pontoData }, { data: abonoData }, { data: fData }] = await Promise.all([
      buscarTodasPaginas<any>(montarPonto), buscarTodasPaginas<any>(montarAbono), supabase.from('folha_feriados').select('*')
    ]);

    // Índice, e não lista: o feriado municipal só vale pra empresa daquela
    // cidade, então cada funcionário resolve a lista dele na hora de apurar.
    const indiceFeriados = indexarFeriados(fData);

    const chaveDe = (r: { funcionario_nome: string; funcionario_id?: string | null }) =>
      ref ? ref.funcionarioNome : ((r.funcionario_id && nomePorId?.[r.funcionario_id]) || r.funcionario_nome);
    const porFuncionario: Record<string, Record<string, RegistroDiaPonto>> = {};
    (pontoData || []).forEach(registro => {
      const p = { ...registro, funcionario_nome: chaveDe(registro) };
      if (!porFuncionario[p.funcionario_nome]) porFuncionario[p.funcionario_nome] = {};
      if (!porFuncionario[p.funcionario_nome][p.data_registro]) porFuncionario[p.funcionario_nome][p.data_registro] = { trabalhados: 0, abonados: 0, entrada_1: null, saida_1: null, entrada_2: null, saida_2: null };
      porFuncionario[p.funcionario_nome][p.data_registro].trabalhados = p.minutos_trabalhados;
      porFuncionario[p.funcionario_nome][p.data_registro].entrada_1 = p.entrada_1;
      porFuncionario[p.funcionario_nome][p.data_registro].saida_1 = p.saida_1;
      porFuncionario[p.funcionario_nome][p.data_registro].entrada_2 = p.entrada_2;
      porFuncionario[p.funcionario_nome][p.data_registro].saida_2 = p.saida_2;
    });
    (abonoData || []).forEach(registro => {
      const a = { ...registro, funcionario_nome: chaveDe(registro) };
      if (!porFuncionario[a.funcionario_nome]) porFuncionario[a.funcionario_nome] = {};
      if (!porFuncionario[a.funcionario_nome][a.data_abono]) porFuncionario[a.funcionario_nome][a.data_abono] = { trabalhados: 0, abonados: 0, entrada_1: null, saida_1: null, entrada_2: null, saida_2: null };
      porFuncionario[a.funcionario_nome][a.data_abono].abonados = a.minutos_abonados;
    });

    return { porFuncionario, indiceFeriados };
  };

  const carregarPensoes = async (funcionarioId: string | null, nome: string): Promise<PensaoForm[]> => {
    const res = await listarPensoesFuncionarioAction({ funcionarioId, funcionarioNome: nome }, accessToken);
    const lista: PensaoForm[] = res.ok ? (res.info.pensoes || []).map(pensaoDoBanco) : [];
    setPensoesSelecionado(lista);
    setOpsPensaoSelecionado(res.ok ? res.info.ops || [] : []);
    setSemTabelaPensao(!!(res.ok && res.info.semTabela));
    if (!res.ok) toast('Não foi possível carregar as pensões alimentícias: ' + res.erro, 'error');
    // Conferência em segundo plano: a 1ª vez lê os PDFs da contabilidade.
    if (lista.some(p => p.id)) carregarConferenciaPensao(funcionarioId, nome);
    else setConferenciaPensao({ linhas: [], msgSql: null, carregando: false });
    return lista;
  };

  const carregarConferenciaPensao = async (funcionarioId: string | null, nome: string, reler?: { tipo: string; mesReferencia: string }) => {
    if (!reler) setConferenciaPensao(c => ({ ...c, linhas: [], carregando: true }));
    const res = await conferirPensaoContabilAction({ funcionarioId, funcionarioNome: nome, reler: reler || null }, accessToken);
    if (!res.ok) {
      toast('Conferência da pensão com a contabilidade: ' + res.erro, 'error');
      setConferenciaPensao(c => ({ ...c, carregando: false }));
      return;
    }
    setConferenciaPensao({ linhas: res.info.linhas || [], msgSql: res.info.msgSql || null, carregando: false });
  };

  const relerConferenciaPensao = async (l: LinhaConferenciaPensaoUI) => {
    if (!funcionarioSelecionado) return;
    setAcaoConferencia(l.chave);
    await carregarConferenciaPensao(formSelecionado?.id ?? null, funcionarioSelecionado, { tipo: l.tipo, mesReferencia: l.mesReferencia });
    setAcaoConferencia(null);
  };

  const gerarOpConferenciaPensao = async (l: LinhaConferenciaPensaoUI) => {
    if (!funcionarioSelecionado) return;
    if (!(await confirmar(`Gerar a OP da pensão de ${funcionarioSelecionado} (${l.rotulo}) com ${l.leitura.total != null ? formatarMoeda(l.leitura.total) : ''}, o valor descontado pela contabilidade?\n\n` +
      'A OP nasce como qualquer OP nova: avisa por e-mail, WhatsApp e push e vai para o PrimeStart.'))) return;
    setAcaoConferencia(l.chave);
    const res = await gerarOpPensaoContabilAction({ funcionarioId: formSelecionado?.id ?? null, funcionarioNome: funcionarioSelecionado, tipo: l.tipo, mesReferencia: l.mesReferencia, usuarioNome: usuarioAtual }, accessToken);
    setAcaoConferencia(null);
    if (!res.ok) { toast(res.erro || 'Falha ao gerar a OP.', 'error'); return; }
    const r = res.info;
    if (r.criadas.length) toast(`OP da pensão criada: ${r.criadas.map((n: number) => '#' + n).join(', ')}.`, 'success');
    if (r.atualizadas.length) toast(`OP da pensão atualizada: ${r.atualizadas.map((n: number) => '#' + n).join(', ')}.`, 'success');
    (r.avisos || []).forEach((a: string) => toast(a, 'info'));
    await carregarPensoes(formSelecionado?.id ?? null, funcionarioSelecionado);
  };

  const carregarDetalhes = async (nome: string, mesAno: string) => {
    setLoading(true);

    const { data: funcData, error: funcError } = await supabase
      .from('folha_funcionarios').select('*').eq('nome_completo', nome).single();
    if (funcError || !funcData) {
      toast(`Não foi possível carregar a ficha de ${nome}: ${funcError?.message || 'registro não encontrado'}`, 'error');
      setLoading(false);
      return;
    }
    // Barreira final: a lista lateral já é filtrada, mas o nome também chega por
    // seleção anterior/estado. Sem isto, um funcionário de outra empresa ainda
    // abriria com salário e descontos visíveis.
    if (empresasPermitidas && !empresasPermitidas.includes(funcData.empresa_id)) {
      toast('Você não tem permissão para ver os dados deste funcionário.', 'error');
      setFuncionarioSelecionado(null);
      setLoading(false);
      return;
    }
    setFormSelecionado(funcData);
    // Pelo ID da ficha (vínculo por ID — app/lib/funcionarioRef.ts)
    const refFunc: RefFuncionario = { funcionarioId: funcData.id, funcionarioNome: nome };

    const { data: descData } = await filtrarPorFuncionario(supabase.from('folha_descontos').select('*'), refFunc);
    const descontosCarregados = descData ? descData.map(d => ({ ...d, tipo: d.tipo || 'PARCELADO' })) : [];
    setDescontosSelecionado(descontosCarregados);

    const { data: bonusData } = await filtrarPorFuncionario(supabase.from('folha_bonus').select('*'), refFunc);
    const bonusCarregados = bonusData || [];
    setBonusSelecionado(bonusCarregados);

    const pensoesCarregadas = await carregarPensoes(funcData.id ?? null, nome);

    setSnapshotBonusDesc(JSON.stringify({ descontosSelecionado: descontosCarregados, bonusSelecionado: bonusCarregados, dadosSalariais: extrairDadosSalariais(funcData), pensoes: pensoesCarregadas }));

    const { data: fechData } = await filtrarPorFuncionario(supabase
      .from('folha_holerites').select('*'), refFunc)
      .eq('mes_referencia', mesAno).maybeSingle();
    setFechamentoSelecionado(fechData || null);

    const [{ porFuncionario, indiceFeriados }, feriasMes] = await Promise.all([buscarPontoDoMes(mesAno, refFunc), buscarFeriasDoMes(mesAno)]);
    const periodosFerias = feriasMes[nome] || [];
    setFeriasSelecionado(periodosFerias);
    setApuracaoSelecionado(apurarPonto(porFuncionario[nome] || {}, [...feriadosDaEmpresa(indiceFeriados, funcData.empresa_id ?? null)], mesAno, funcData.data_admissao, funcData.data_desligamento, datasFeriasNoMes(periodosFerias, mesAno, funcData.data_admissao, funcData.data_desligamento)));

    setLoading(false);
  };

  useEffect(() => {
    if (funcionarioSelecionado && !authLoading) {
      carregarDetalhes(funcionarioSelecionado, mesReferencia);
    }
  }, [funcionarioSelecionado, mesReferencia, authLoading]);

  const salvarBonusDescontos = async (): Promise<boolean> => {
    if (!funcionarioSelecionado || !formSelecionado) return false;
    if (regrasContrato[formSelecionado.tipo_contrato]?.permite_reducao_sazonal && formSelecionado.reducao_sazonal_ativa) {
      const { reducao_sazonal_mes1: m1, reducao_sazonal_mes2: m2 } = formSelecionado;
      if (!m1 || !m2) { toast('Redução sazonal: escolha os dois meses.', 'error'); return false; }
      if (m1 === m2) { toast('Redução sazonal: escolha dois meses diferentes.', 'error'); return false; }
    }
    setLoading(true);
    try {
      const res = await salvarBonusDescontosAction({
        funcionarioId: formSelecionado.id ?? null,
        funcionarioNome: funcionarioSelecionado,
        descontos: descontosSelecionado,
        bonus: bonusSelecionado,
        usuarioNome: usuarioAtual
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      const resSalarial = await salvarDadosSalariaisAction({
        funcionarioId: formSelecionado.id ?? null,
        funcionarioNome: funcionarioSelecionado,
        salario_folha: formSelecionado.salario_folha,
        salario_contrato: formSelecionado.salario_contrato,
        valor_adiantamento: formSelecionado.valor_adiantamento,
        valor_premio_diaria_viagem: formSelecionado.valor_premio_diaria_viagem,
        diaria_extra: formSelecionado.diaria_extra,
        // Só vai pro banco se o contrato permite — senão a action mantém como está
        ...(regrasContrato[formSelecionado.tipo_contrato]?.permite_reducao_sazonal ? {
          reducao_sazonal_ativa: !!formSelecionado.reducao_sazonal_ativa,
          reducao_sazonal_mes1: formSelecionado.reducao_sazonal_mes1 ?? null,
          reducao_sazonal_mes2: formSelecionado.reducao_sazonal_mes2 ?? null,
        } : {}),
        usuarioNome: usuarioAtual
      }, accessToken);
      if (!resSalarial.ok) throw new Error(resSalarial.erro);

      // Pensões só quando mudaram (a action registra auditoria a cada gravação).
      let pensoesSalvas = pensoesSelecionado;
      const pensoesAntes = snapshotBonusDesc ? JSON.stringify(JSON.parse(snapshotBonusDesc).pensoes || []) : '[]';
      if (JSON.stringify(pensoesSelecionado) !== pensoesAntes) {
        const resPensao = await salvarPensoesAction({
          funcionarioId: formSelecionado.id ?? null, funcionarioNome: funcionarioSelecionado,
          pensoes: pensoesSelecionado, usuarioNome: usuarioAtual
        }, accessToken);
        if (!resPensao.ok) throw new Error(resPensao.erro);
        pensoesSalvas = await carregarPensoes(formSelecionado.id ?? null, funcionarioSelecionado);
      }

      toast("Bônus, descontos e dados salariais guardados com sucesso!", 'success');
      setSnapshotBonusDesc(JSON.stringify({ descontosSelecionado, bonusSelecionado, dadosSalariais: extrairDadosSalariais(formSelecionado), pensoes: pensoesSalvas }));
      carregarListaFuncionarios();
      carregarLote(mesReferencia);
      return true;
    } catch (e: any) { toast("Erro ao salvar: " + e.message, 'error'); return false; }
    finally { setLoading(false); }
  };

  const trocarFuncionario = async (nome: string) => {
    if (nome === funcionarioSelecionado) return;

    if (temAlteracoesNaoSalvas) {
      const salvar = await confirmar({
        title: 'Alterações não salvas',
        message: `Os bônus/descontos de ${formSelecionado?.nome_completo || 'este colaborador'} têm alterações não salvas.\n\nSalvar antes de trocar de colaborador?`,
        confirmLabel: 'Salvar e trocar',
        cancelLabel: 'Descartar',
      });
      if (salvar) {
        const ok = await salvarBonusDescontos();
        if (!ok) return;
      }
    }

    setFuncionarioSelecionado(nome);
  };

  const addDesconto = () => setDescontosSelecionado([...descontosSelecionado, { descricao: '', tipo: 'PARCELADO', parcelas: 1, mes_inicio: mesReferencia, mes_fim: mesReferencia, valor_parcela: 0 }]);
  const addBonus = () => setBonusSelecionado([...bonusSelecionado, { descricao: '', recorrencia: 'UNICO', mes_referencia: mesReferencia, valor: 0 }]);
  const removeDesconto = (idx: number) => setDescontosSelecionado(descontosSelecionado.filter((_, i) => i !== idx));
  const removeBonus = (idx: number) => setBonusSelecionado(bonusSelecionado.filter((_, i) => i !== idx));

  const abrirEncerramento = (tipo: 'desconto' | 'bonus', idx: number) => {
    setAlvoEncerramento({ tipo, idx });
    setMesEncerramento(mesReferencia);
  };
  const cancelarEncerramento = () => { setAlvoEncerramento(null); setMesEncerramento(''); };
  const confirmarEncerramento = () => {
    if (!alvoEncerramento || !mesEncerramento) return;
    if (alvoEncerramento.tipo === 'desconto') {
      const d = descontosSelecionado[alvoEncerramento.idx];
      if (d && mesEncerramento < d.mes_inicio) { toast('O mês de encerramento não pode ser antes da competência inicial.', 'error'); return; }
      handleDescontoChange(alvoEncerramento.idx, 'mes_fim', mesEncerramento);
    } else {
      const novosBonus = [...bonusSelecionado];
      novosBonus[alvoEncerramento.idx] = { ...novosBonus[alvoEncerramento.idx], mes_fim: mesEncerramento };
      setBonusSelecionado(novosBonus);
    }
    cancelarEncerramento();
  };
  const reabrirEncerramento = (tipo: 'desconto' | 'bonus', idx: number) => {
    if (tipo === 'desconto') handleDescontoChange(idx, 'mes_fim', '2099-12');
    else {
      const novosBonus = [...bonusSelecionado];
      novosBonus[idx] = { ...novosBonus[idx], mes_fim: null };
      setBonusSelecionado(novosBonus);
    }
  };

  const handleDescontoChange = <K extends keyof Desconto>(idx: number, campo: K, valor: Desconto[K]) => {
    const novosDescontos = [...descontosSelecionado];
    novosDescontos[idx] = { ...novosDescontos[idx], [campo]: valor };
    if (campo === 'tipo') {
      novosDescontos[idx].mes_fim = valor === 'FIXO' ? '2099-12' : calcularMesFim(novosDescontos[idx].mes_inicio, novosDescontos[idx].parcelas);
    } else if (campo === 'mes_inicio' || campo === 'parcelas') {
      if (novosDescontos[idx].tipo === 'PARCELADO') {
        novosDescontos[idx].mes_fim = calcularMesFim(novosDescontos[idx].mes_inicio, novosDescontos[idx].parcelas || 1);
      }
    }
    setDescontosSelecionado(novosDescontos);
  };

  // Quem o usuário PODE ver (permissão). O filtroEmpresa abaixo é só a escolha
  // dele dentro desse conjunto.
  const funcVisiveis = useMemo(() =>
    empresasPermitidas === null
      ? listaFuncionarios
      : empresasPermitidas === undefined
        ? []
        : listaFuncionarios.filter(f => f.empresa_id != null && empresasPermitidas.includes(f.empresa_id)),
    [listaFuncionarios, empresasPermitidas]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => (empresasPermitidas || []).includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  const contratosDisponiveis = useMemo(() => {
    const set = new Set<string>();
    funcVisiveis.forEach(f => { if (f.tipo_contrato) set.add(f.tipo_contrato); });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [funcVisiveis]);

  const funcFiltrados = useMemo(() =>
    funcVisiveis
      .filter(f => f.nome_completo.toLowerCase().includes(buscaGrid.toLowerCase()))
      .filter(f => filtroContrato === 'TODOS' || f.tipo_contrato === filtroContrato)
      .filter(f => filtroEmpresa === 'TODAS' || String(f.empresa_id) === filtroEmpresa)
      .sort((a, b) => {
        if (a.ativo !== b.ativo) return a.ativo ? -1 : 1;
        return a.nome_completo.localeCompare(b.nome_completo);
      }),
    [funcVisiveis, buscaGrid, filtroContrato, filtroEmpresa]);

  // d.id/b.id só existe depois de SALVO (vem do select('*') no carregamento —
  // ver carregarFuncionario). Um item recém-adicionado por addDesconto/
  // addBonus ainda não tem id: calcular "quitado"/"encerrado" nele fazia o
  // item sumir da lista (filtro abaixo) assim que a data digitada caía antes
  // da competência vigente, no meio do próprio lançamento — sem chance de
  // terminar de preencher ou corrigir. Rascunho (sem id) nunca é tratado
  // como quitado/encerrado; o travamento só vale depois de salvar de verdade.
  const descontosComIndice = useMemo(() => descontosSelecionado.map((d, idx) => {
    let quitado = false;
    if (d.id) {
      if (d.tipo === 'PARCELADO' && d.mes_inicio && d.parcelas > 0) {
        const fimReal = calcularMesFim(d.mes_inicio, d.parcelas);
        quitado = mesReferencia > fimReal;
      } else if (d.tipo === 'FIXO' && d.mes_fim && d.mes_fim !== '2099-12') {
        quitado = mesReferencia > d.mes_fim;
      }
    }
    return { d, idx, quitado };
  }), [descontosSelecionado, mesReferencia]);
  const qtdQuitados = useMemo(() => descontosComIndice.filter(x => x.quitado).length, [descontosComIndice]);

  const bonusComIndice = useMemo(() => bonusSelecionado.map((b, idx) => ({
    b, idx,
    encerrado: !!b.id && (
      (b.recorrencia === 'UNICO' && !!b.mes_referencia && mesReferencia > b.mes_referencia)
      || (b.recorrencia === 'MENSAL' && !!b.mes_fim && mesReferencia > b.mes_fim)
    )
  })), [bonusSelecionado, mesReferencia]);
  const qtdBonusEncerrados = useMemo(() => bonusComIndice.filter(x => x.encerrado).length, [bonusComIndice]);

  const carregarLote = async (mesAno: string) => {
    setLoadingLote(true);
    try {
      let queryFuncs = supabase.from('folha_funcionarios').select('*').eq('ativo', true).order('nome_completo');
      // Isolamento por empresa direto na origem: tudo que deriva do lote (ações
      // em massa de fechamento e assinatura, contadores, impressão) fica correto
      // por consequência.
      if (empresasPermitidas) queryFuncs = queryFuncs.in('empresa_id', empresasPermitidas);
      const { data: funcs, error: erroFuncs } = await queryFuncs;
      // Descontos parcelados e bônus recorrentes dependem do histórico inteiro
      // do funcionário pra calcular se já quitaram/encerraram (não dá pra
      // filtrar por mês) — mas só interessam os funcionários ativos que
      // aparecem na grade, então cortamos por nome em vez de trazer a tabela
      // inteira (incluindo desligados que nem seriam exibidos aqui).
      const idsAtivos = (funcs || []).map(f => f.id).filter(Boolean);
      // ID da ficha → nome atual: agrupa tudo pela ficha (o nome gravado fica de reserva)
      const nomePorId: Record<string, string> = Object.fromEntries((funcs || []).map(f => [f.id, f.nome_completo]));
      const chaveFunc = (r: { funcionario_nome: string; funcionario_id?: string | null }) => (r.funcionario_id && nomePorId[r.funcionario_id]) || r.funcionario_nome;
      const [{ data: descs, error: erroDescs }, { data: bons, error: erroBons }, { data: fechs, error: erroFechs }, { data: assins, error: erroAssins }, ponto] = await Promise.all([
        idsAtivos.length ? supabase.from('folha_descontos').select('*').in('funcionario_id', idsAtivos) : Promise.resolve({ data: [] as Desconto[], error: null }),
        idsAtivos.length ? supabase.from('folha_bonus').select('*').in('funcionario_id', idsAtivos) : Promise.resolve({ data: [] as Bonus[], error: null }),
        supabase.from('folha_holerites').select('*').eq('mes_referencia', mesAno),
        supabase.from('folha_holerite_assinaturas').select('funcionario_nome, funcionario_id, status, enviado_em').eq('mes_referencia', mesAno),
        buscarPontoDoMes(mesAno, undefined, nomePorId)
      ]);
      const feriasMes = await buscarFeriasDoMes(mesAno);
      const resPensoes = await pensoesParaCalculoAction(accessToken);
      const pensoesLote: Record<string, PensaoCalculo[]> = {};
      if (resPensoes.ok) (resPensoes.info.pensoes || []).forEach((p: any) => { (pensoesLote[chaveFunc(p)] ||= []).push(p); });
      setPensoesPorFunc(pensoesLote);

      if (erroFuncs || erroDescs || erroBons || erroFechs || erroAssins) {
        if (erroFuncs) console.error('Erro ao buscar funcionários:', erroFuncs);
        if (erroDescs) console.error('Erro ao buscar descontos:', erroDescs);
        if (erroBons) console.error('Erro ao buscar bônus:', erroBons);
        if (erroFechs) console.error('Erro ao buscar fechamentos:', erroFechs);
        if (erroAssins) console.error('Erro ao buscar assinaturas:', erroAssins);
        toast('Alguns dados da folha deste mês podem estar incompletos — falha ao carregar. Recarregue a página e tente novamente.', 'error');
      }

      const assinPorFunc: Record<string, string> = {};
      const assinEnviadoEmPorFunc: Record<string, string | null> = {};
      (assins || []).forEach(a => { const k = chaveFunc(a); assinPorFunc[k] = a.status; assinEnviadoEmPorFunc[k] = a.enviado_em; });

      const descPorFunc: Record<string, Desconto[]> = {};
      (descs || []).forEach(d => {
        const key = chaveFunc(d);
        if (!descPorFunc[key]) descPorFunc[key] = [];
        descPorFunc[key].push({ ...d, tipo: d.tipo || 'PARCELADO' });
      });

      const bonusPorFunc: Record<string, Bonus[]> = {};
      (bons || []).forEach(b => {
        const key = chaveFunc(b);
        if (!bonusPorFunc[key]) bonusPorFunc[key] = [];
        bonusPorFunc[key].push(b);
      });

      const fechPorFunc: Record<string, Fechamento> = {};
      (fechs || []).forEach(f => { fechPorFunc[chaveFunc(f)] = f; });

      const admitidoAteOMes = (dataAdmissao: string | null) => {
        if (!dataAdmissao) return true;
        return dataAdmissao.slice(0, 7) <= mesAno;
      };

      // Desligado antes do mês não tem holerite nele, mesmo com a ficha ainda
      // ativa (caso Alessandro, temporário desligado em 30/11/2026 aparecia em
      // dezembro). Desligado DENTRO do mês continua: recebe o mês parcial.
      const naoDesligadoAntesDoMes = (dataDesligamento: string | null) => {
        if (!dataDesligamento) return true;
        return dataDesligamento.slice(0, 7) >= mesAno;
      };

      const lista: ItemLote[] = (funcs || [])
        .filter(f => admitidoAteOMes(f.data_admissao) && naoDesligadoAntesDoMes(f.data_desligamento))
        .map(f => {
          const regra = regrasContrato[f.tipo_contrato];
          const soDocumental = regra?.so_documental === true;
          const periodosFerias = feriasMes[f.nome_completo] || [];
          const apuracao = apurarPonto(ponto.porFuncionario[f.nome_completo] || {}, [...feriadosDaEmpresa(ponto.indiceFeriados, f.empresa_id ?? null)], mesAno, f.data_admissao, f.data_desligamento, datasFeriasNoMes(periodosFerias, mesAno, f.data_admissao, f.data_desligamento));
          const dados = montarDadosHolerite(
            f, regrasContrato,
            descPorFunc[f.nome_completo] || [],
            bonusPorFunc[f.nome_completo] || [],
            apuracao, mesAno, beneficiosVrVt[f.nome_completo] || { vr: 0, vt: 0 }, periodosFerias,
            pensoesLote[f.nome_completo] || []
          );
          const fechamento = fechPorFunc[f.nome_completo] || null;
          const assinaturaEnviadoEm = assinEnviadoEmPorFunc[f.nome_completo] || null;
          const assinaturaDesatualizada = !!(fechamento && assinaturaEnviadoEm && fechamento.fechado_em > assinaturaEnviadoEm);
          return { func: f, dados, fechamento, statusAssinatura: assinPorFunc[f.nome_completo] || null, assinaturaDesatualizada, soDocumental };
        });

      setLote(lista);
    } catch (e: any) {
      toast('Erro ao montar os holerites do mês: ' + e.message, 'error');
    } finally {
      setLoadingLote(false);
    }
  };

  const fecharFolhaTodos = async () => {
    const abertos = loteEscopo.filter(l => !l.fechamento && !l.soDocumental);
    const jaFechados = loteEscopo.length - abertos.length;

    if (abertos.length === 0) {
      toast('Todos os funcionários deste mês já estão com a folha fechada.', 'info');
      return;
    }

    setLoadingLote(true);
    try {
      // Antes de fechar, revalida ao vivo (podem ter mudado desde que o lote
      // foi carregado): (1) cada dia trabalhado precisa ter ENTRADA+SAÍDA ou
      // ENTRADA+SAÍDA ALMOÇO+RETORNO ALMOÇO+SAÍDA — batida ímpar/incompleta
      // trava o fechamento; (2) nenhum funcionário do lote pode ter
      // solicitação de abono via WhatsApp ainda PENDENTE no mês — enquanto
      // não aprovada/rejeitada pelo RH, o dia conta como falta no cálculo.
      const nomesAbertos = abertos.map(l => l.func.nome_completo);
      const [{ porFuncionario }, resAbonos] = await Promise.all([
        buscarPontoDoMes(mesReferencia, undefined, Object.fromEntries(abertos.map(l => [l.func.id, l.func.nome_completo]))),
        listarAbonosPendentesDoMesAction({ mesAno: mesReferencia, nomes: nomesAbertos, ids: abertos.map(l => l.func.id).filter((i): i is string => !!i) }, accessToken)
      ]);
      if (!resAbonos.ok) throw new Error(resAbonos.erro);

      const relatorioProblemas = abertos
        .map(item => ({
          nome: item.func.nome_completo,
          dias: encontrarBatidasIncompletas(
            porFuncionario[item.func.nome_completo] || {},
            mesReferencia, item.func.data_admissao, item.func.data_desligamento
          )
        }))
        .filter(r => r.dias.length > 0);

      const abonosPorNome: Record<string, string[]> = {};
      const nomeDaFicha: Record<string, string> = Object.fromEntries(abertos.map(l => [l.func.id, l.func.nome_completo]));
      (resAbonos.info || []).forEach(a => {
        (abonosPorNome[(a.funcionario_id && nomeDaFicha[a.funcionario_id]) || a.funcionario_nome] ||= []).push(a.data_referencia.split('-').reverse().join('/'));
      });
      const relatorioAbonos = Object.entries(abonosPorNome).map(([nome, dias]) => ({ nome, dias }));

      if (relatorioProblemas.length > 0 || relatorioAbonos.length > 0) {
        let msg = 'Não é possível fechar a folha:\n';
        if (relatorioProblemas.length > 0) {
          msg +=
            `\n⏱ BATIDAS DE PONTO INCOMPLETAS\n` +
            `Cada dia trabalhado precisa ter ENTRADA e SAÍDA, ou ENTRADA, SAÍDA ALMOÇO, RETORNO ALMOÇO e SAÍDA.\n` +
            relatorioProblemas.map(r => `• ${r.nome}: ${r.dias.join(', ')}`).join('\n') +
            `\nCorrija essas batidas na tela de Ponto.\n`;
        }
        if (relatorioAbonos.length > 0) {
          msg +=
            `\n📋 ABONOS AINDA NÃO AUTORIZADOS\n` +
            `Há solicitação de abono via WhatsApp pendente de análise — o dia conta como falta até ser aprovado ou rejeitado.\n` +
            relatorioAbonos.map(r => `• ${r.nome}: ${r.dias.join(', ')}`).join('\n') +
            `\nAprove ou rejeite em RH → Ponto → Gestão de Ponto → Ponto via WhatsApp → Solicitações Pendentes.\n`;
        }
        msg += `\nCorrija e tente fechar a folha novamente.`;
        toast(msg, 'error');
        return;
      }

      // Holerite fechado com valor zerado/negativo passava direto pro "Enviar
      // para assinatura em lote" sem nenhum aviso — caso real do Inácio
      // (AlfaLight), que saiu pra assinatura com R$0,00. Contratos que pagam
      // o salário base pela contabilidade (paga_salario_base=false) ficam de
      // fora dessa trava: pra eles o valor da NOSSA folha é legitimamente
      // zero todo mês — quem valida o valor real é o OCR, no envio.
      const zerados = abertos.filter(l => l.dados.regra?.paga_salario_base !== false && l.dados.valorLiquidoReceber <= 0);
      if (zerados.length > 0) {
        toast(
          'Não é possível fechar a folha:\n\n' +
          '💰 HOLERITE ZERADO OU NEGATIVO\n' +
          zerados.map(l => `• ${l.func.nome_completo}: ${formatCurrency(l.dados.valorLiquidoReceber)}`).join('\n') +
          '\n\nConfira o salário na ficha do funcionário, benefícios e descontos antes de fechar.' +
          '\n\nCorrija e tente fechar a folha novamente.',
          'error'
        );
        return;
      }
    } catch (e: any) {
      toast('Erro ao validar o fechamento: ' + e.message, 'error');
      return;
    } finally {
      setLoadingLote(false);
    }

    const totalLiquido = abertos.reduce((acc, l) => acc + l.dados.valorLiquidoReceber, 0);
    if (!(await confirmar(`Fechar a folha de ${formatarMesAnoBR(mesReferencia)} para ${abertos.length} funcionário(s)?` +
      (jaFechados > 0 ? `\n(${jaFechados} já estava(m) fechado(s) e não será(ão) alterado(s).)` : '') +
      `\n\nTotal líquido a fechar: ${formatCurrency(totalLiquido)}\n\n` +
      `Após o fechamento, os holerites ficam congelados e não mudam mesmo que o ponto, os feriados ou as regras sejam alterados.`))) return;

    setLoadingLote(true);
    try {
      const linhas = abertos.map(l => ({ funcionario_nome: l.func.nome_completo, dados: l.dados }));
      const res = await fecharFolhaLoteAction({ mesReferencia, linhas, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      toast(`Folha de ${formatarMesAnoBR(mesReferencia)} fechada para ${abertos.length} funcionário(s)!`, 'success');
      const ops = res.info?.opsPensao;
      if (ops && (ops.criadas.length || ops.atualizadas.length)) {
        toast(`Pensão alimentícia: ${ops.criadas.length ? `OP ${ops.criadas.map((n: number) => '#' + n).join(', ')} criada(s)` : ''}${ops.criadas.length && ops.atualizadas.length ? '; ' : ''}${ops.atualizadas.length ? `OP ${ops.atualizadas.map((n: number) => '#' + n).join(', ')} atualizada(s)` : ''} — vencimento no 5º dia útil.`, 'success');
      }
      if (ops?.avisos?.length) toast(ops.avisos.join('\n'), 'error');
      carregarLote(mesReferencia);
    } catch (e: any) {
      toast('Erro ao fechar a folha: ' + e.message, 'error');
    } finally {
      setLoadingLote(false);
    }
  };

  const reabrirFolhaDe = async (fech: Fechamento) => {
    if (!(await confirmar(`Reabrir a folha de ${fech.funcionario_nome} (${formatarMesAnoBR(fech.mes_referencia)})?\n\n` +
      `O holerite voltará a ser calculado ao vivo e poderá mudar.`))) return;

    setLoadingLote(true);
    try {
      const res = await reabrirFolhaAction({
        ids: [fech.id], mesReferencia: fech.mes_referencia, usuarioNome: usuarioAtual,
        descricao: fech.funcionario_nome
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      if (res.info?.avisosPensao?.length) toast(res.info.avisosPensao.join('\n'), 'info');
      carregarLote(mesReferencia);
    } catch (e: any) {
      toast('Erro ao reabrir a folha: ' + e.message, 'error');
      setLoadingLote(false);
    }
  };

  const reabrirFolhaTodos = async () => {
    const fechados = loteEscopo.filter(l => l.fechamento);
    if (fechados.length === 0) {
      toast('Nenhuma folha fechada neste mês para reabrir.', 'info');
      return;
    }

    if (!(await confirmar(`Reabrir a folha de ${formatarMesAnoBR(mesReferencia)} para TODOS os ${fechados.length} funcionário(s) fechado(s)?\n\n` +
      `Os holerites voltarão a ser calculados ao vivo e poderão mudar conforme o ponto, os feriados e as regras.\n\n` +
      `Use apenas para corrigir um fechamento feito com dados errados.`))) return;

    setLoadingLote(true);
    try {
      const ids = fechados.map(l => l.fechamento!.id);
      const res = await reabrirFolhaAction({
        ids, mesReferencia, usuarioNome: usuarioAtual,
        descricao: `${fechados.length} funcionário(s) em lote`
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);

      toast(`${fechados.length} folha(s) de ${formatarMesAnoBR(mesReferencia)} reaberta(s).`, 'success');
      if (res.info?.avisosPensao?.length) toast(res.info.avisosPensao.join('\n'), 'info');
      carregarLote(mesReferencia);
    } catch (e: any) {
      toast('Erro ao reabrir as folhas: ' + e.message, 'error');
      setLoadingLote(false);
    }
  };

  const previaPdf = async (item: ItemLote) => {
    setGerandoPrevia(item.func.nome_completo);
    try {
      const res = await previaDocumentoAssinaturaAction({
        funcionarioId: item.func.id ?? null,
        funcionarioNome: item.func.nome_completo,
        mesReferencia,
        soDocumental: item.soDocumental,
        dadosAoVivo: item.fechamento ? undefined : item.dados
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

  const enviarAssinatura = async (item: ItemLote) => {
    if (!item.soDocumental && !item.fechamento) {
      toast('Só é possível enviar para assinatura holerites com a folha FECHADA.', 'error');
      return;
    }
    if (item.statusAssinatura === 'ASSINADO' && !item.assinaturaDesatualizada) {
      toast('Este holerite já foi assinado.', 'info');
      return;
    }

    const jaEnviado = item.statusAssinatura === 'ENVIADO' || item.statusAssinatura === 'VISUALIZADO';
    if (!(await confirmar((item.assinaturaDesatualizada
        ? `⚠ A folha foi reaberta e fechada de novo depois da assinatura anterior — o documento assinado é de uma versão antiga do holerite.\n\n`
        : '') +
      `${jaEnviado || item.assinaturaDesatualizada ? 'REENVIAR' : 'Enviar'} ${item.soDocumental ? 'os holerites da contabilidade' : 'o holerite'} de ${item.func.nome_completo} (${formatarMesAnoBR(mesReferencia)}) para assinatura?\n\n` +
      `Destino: ${item.func.celular ? 'WhatsApp ' + item.func.celular : item.func.email || 'sem contato'}\n` +
      `CPF exigido na assinatura: ${item.func.cpf || 'NÃO PREENCHIDO ⚠'}\n` +
      (item.soDocumental
        ? `\n📄 Contrato documental: envia os documentos da contabilidade + recibo com o valor do holerite OCR pagamento já lido para este mês.`
        : '\n🧾 Inclui o recibo de pagamento como último arquivo.') +
      (sandboxAssinatura ? '\n🧪 MODO TESTE (sandbox): não gasta créditos e o documento é temporário.' : '\n⚠ MODO REAL: consome um documento do seu plano Autentique.')))) return;

    setEnviandoAssinatura(item.func.nome_completo);
    try {
      const res = await enviarHoleriteAssinaturaAction({
        funcionarioId: item.func.id ?? null,
        funcionarioNome: item.func.nome_completo,
        mesReferencia,
        enviadoPor: usuarioAtual,
        sandbox: sandboxAssinatura,
        soDocumental: item.soDocumental
      }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const anexosMsg = res.info?.anexados?.length ? `\n\nAnexado: ${item.soDocumental ? '' : 'resumo + '}${res.info.anexados.join(' + ')}` : '';
      toast(`Enviado para assinatura!${anexosMsg}${res.info?.link ? `\n\nLink: ${res.info.link}` : ''}`, 'success');
      carregarLote(mesReferencia);
    } catch (e: any) {
      toast('Erro ao enviar para assinatura: ' + e.message, 'error');
    } finally {
      setEnviandoAssinatura(null);
    }
  };

  const enviarAssinaturaTodos = async () => {
    const fechadosNaoAssinados = loteEscopo.filter(l => l.fechamento && l.statusAssinatura !== 'ENVIADO' && l.statusAssinatura !== 'VISUALIZADO' && (l.statusAssinatura !== 'ASSINADO' || l.assinaturaDesatualizada));
    if (fechadosNaoAssinados.length === 0) {
      toast('Não há holerites fechados pendentes de envio neste mês.', 'info');
      return;
    }
    if (!(await confirmar(`Enviar ${fechadosNaoAssinados.length} holerite(s) fechado(s) para assinatura?\n\n` +
      `🧾 Cada um sai com o recibo de pagamento anexado por último.\n` +
      `📄 Fichas documentais usam o valor do holerite OCR pagamento já lido — quem ainda não tem OCR rodado neste mês falha e aparece na lista de falhas.\n\n` +
      (sandboxAssinatura ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : `⚠ MODO REAL: consome ${fechadosNaoAssinados.length} documento(s) do seu plano Autentique.`)))) return;

    setEnviandoAssinatura('LOTE');
    try {
      const res = await enviarHoleritesLoteAction({ mesReferencia, enviadoPor: usuarioAtual, sandbox: sandboxAssinatura }, accessToken);
      const falhasMsg = res.info?.falhas?.length ? `\n\nFalhas:\n${res.info.falhas.join('\n')}` : '';
      const docMsg = res.info?.documentais ? `\n(inclui ${res.info.documentais} ficha(s) documental(is))` : '';
      toast(`${res.info?.enviados || 0} de ${res.info?.total || 0} documento(s) enviado(s).${docMsg}${falhasMsg}`, 'success');
      carregarLote(mesReferencia);
    } catch (e: any) {
      toast('Erro no envio em lote: ' + e.message, 'error');
    } finally {
      setEnviandoAssinatura(null);
    }
  };

  const dadosSelecionado = formSelecionado
    ? montarDadosHolerite(formSelecionado, regrasContrato, descontosSelecionado, bonusSelecionado, apuracaoSelecionado, mesReferencia, beneficiosVrVt[formSelecionado.nome_completo] || { vr: 0, vt: 0 }, feriasSelecionado, pensoesSelecionado)
    : null;
  const regraAtiva = dadosSelecionado?.regra || null;
  const beneficioSelecionado = (formSelecionado && beneficiosVrVt[formSelecionado.nome_completo]) || { vr: 0, vt: 0 };
  const salarioBaseCalculo = formSelecionado ? (formSelecionado.salario_folha > 0 ? formSelecionado.salario_folha : formSelecionado.salario_contrato) : 0;
  const valorHoraBase = salarioBaseCalculo / 220;
  // Convenção Coletiva (hoje): ⚠ de piso e de adiantamento mínimo nos Dados Salariais.
  const convencaoAtual = convencaoNaData(convencoes, new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }));
  const salarioReferenciaCct = salarioBaseCalculo;

  const totalFechados = loteEscopo.filter(l => l.fechamento).length;

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F0F4F8] flex items-center justify-center">
        <p className="text-[#64748B] font-bold text-sm uppercase tracking-wider">Validando acesso...</p>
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
          <p className="text-sm text-gray-500 mb-6">Você não possui permissão para acessar esta página.</p>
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
          @page { size: A4 portrait; margin: 8mm; }
          .holerite-doc {
            page-break-after: always;
            break-inside: avoid;
            font-size: 10px;
          }
          .holerite-doc:last-child { page-break-after: auto; }
          .holerite-doc table td, .holerite-doc table th { padding: 2px 4px !important; }
        }
      `}</style>

      <div className="bg-[#E0F2FE] border-b border-[#BAE6FD] px-4 md:px-8 py-4 flex-shrink-0 flex justify-between items-center shadow-sm print:hidden">
        <p className="text-[#0369A1] font-medium text-sm">
          💰 <strong>Holerites Dinâmicos</strong>. Feriados e Multiplicadores lidos automaticamente do Motor de Regras.
        </p>
        <button onClick={() => router.push('/admin/rh')} className="text-[10px] md:text-xs font-black bg-white hover:bg-blue-50 border border-[#BAE6FD] text-[#0369A1] px-4 py-2 rounded-lg transition-colors shadow-sm tracking-wider uppercase">
          ⬅ VOLTAR AO RH
        </button>
      </div>

      <div className="p-4 md:px-8 pt-6 print:hidden">
        <div className="bg-white p-3 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col sm:flex-row items-center gap-2 max-w-[1500px] mx-auto w-full">
          <div className="flex bg-[#F1F5F9] p-1 rounded-xl border border-[#E2E8F0] w-full sm:w-auto">
            <button
              onClick={() => setActiveTab('BONUS_DESCONTOS')}
              className={`flex-1 sm:flex-initial px-5 py-2.5 text-xs font-black uppercase tracking-wider rounded-lg transition-colors shadow-sm ${activeTab === 'BONUS_DESCONTOS' ? 'bg-[#0C1D4D] text-white' : 'text-gray-500 hover:text-[#0C1D4D]'}`}
            >
              💵 Bônus e Descontos
            </button>
            <button
              onClick={() => setActiveTab('HOLERITES')}
              className={`flex-1 sm:flex-initial px-5 py-2.5 text-xs font-black uppercase tracking-wider rounded-lg transition-colors shadow-sm ${activeTab === 'HOLERITES' ? 'bg-[#0C1D4D] text-white' : 'text-gray-500 hover:text-[#0C1D4D]'}`}
            >
              📄 Holerites
            </button>
            {/* Aba própria desde 2026-12-03 (antes era um botão na barra
                lateral dos Holerites). Aqui só adiantamento e holerite
                mensal: 13º, rescisão e férias são importados nas páginas
                deles. */}
            <button
              onClick={() => setActiveTab('SEPARAR')}
              className={`flex-1 sm:flex-initial px-5 py-2.5 text-xs font-black uppercase tracking-wider rounded-lg transition-colors shadow-sm ${activeTab === 'SEPARAR' ? 'bg-[#0C1D4D] text-white' : 'text-gray-500 hover:text-[#0C1D4D]'}`}
            >
              📄 Separar Holerites
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'BONUS_DESCONTOS' && (
        <div className="p-4 md:px-8 pb-10 flex-grow flex flex-col lg:flex-row gap-6 max-w-[1500px] mx-auto w-full print:hidden">

          {/* LISTAGEM LATERAL */}
          <aside className="w-full lg:w-80 flex-shrink-0 space-y-4">
            <div className="bg-[#0C1D4D] p-5 rounded-2xl shadow-md text-white">
              <h2 className="font-black uppercase tracking-wider mb-4">Colaboradores</h2>
              <input
                type="text" placeholder="Buscar nome..." value={buscaGrid} onChange={e => setBuscaGrid(e.target.value)}
                className="w-full p-2.5 rounded-lg text-sm text-white bg-[#1E3A6E] outline-none font-bold placeholder:text-blue-200"
              />
              <select
                value={filtroContrato} onChange={e => setFiltroContrato(e.target.value)}
                className="w-full mt-3 p-2.5 rounded-lg text-sm text-white bg-[#1E3A6E] outline-none font-bold cursor-pointer"
              >
                <option value="TODOS">Todos os contratos</option>
                {contratosDisponiveis.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              {empresasCatalogoVisivel.length > 1 && (
                <select
                  value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
                  className="w-full mt-2 p-2.5 rounded-lg text-sm text-white bg-[#1E3A6E] outline-none font-bold cursor-pointer"
                >
                  <option value="TODAS">Todas as empresas</option>
                  {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
              )}
              {(filtroContrato !== 'TODOS' || filtroEmpresa !== 'TODAS') && (
                <p className="text-[10px] text-blue-200 font-bold mt-2 uppercase tracking-wider">
                  {funcFiltrados.length} de {funcVisiveis.length} — filtrado
                </p>
              )}
            </div>

            <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden max-h-[65vh] overflow-y-auto">
              {funcFiltrados.map((f, i) => (
                <div
                  key={i} onClick={() => trocarFuncionario(f.nome_completo)}
                  className={`p-4 border-b border-[#E2E8F0] cursor-pointer transition-colors flex justify-between items-center ${funcionarioSelecionado === f.nome_completo ? 'bg-blue-50 border-l-4 border-l-[#336699]' : 'hover:bg-gray-50'}`}
                >
                  <div>
                    <strong className={`block text-xs uppercase tracking-wider ${f.ativo ? 'text-[#0C1D4D]' : 'text-gray-400 line-through'}`}>{f.nome_completo}</strong>
                    <span className="text-[10px] text-gray-500 font-medium">{f.cargo || 'Sem função'}</span>
                  </div>
                  {!f.ativo && <span className="bg-red-100 text-red-700 text-[9px] font-black px-2 py-0.5 rounded">INATIVO</span>}
                </div>
              ))}
            </div>
          </aside>

          {/* CORPO */}
          <main className="flex-grow flex flex-col gap-4">
            {!funcionarioSelecionado || !formSelecionado ? (
              <div className="bg-white border-2 border-dashed border-gray-300 rounded-2xl h-full flex items-center justify-center text-gray-400 font-bold uppercase tracking-wider p-20">
                Selecione um colaborador no menu lateral
              </div>
            ) : (
              <div className="flex flex-col gap-4 pb-20">
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-[#E2E8F0] flex flex-col sm:flex-row justify-between items-center gap-4">
                  <div>
                    <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider">{formSelecionado.nome_completo}</h3>
                    <span className="text-[10px] text-gray-400 font-bold uppercase">{formSelecionado.cargo || 'sem cargo'} • {formSelecionado.tipo_contrato}</span>
                  </div>
                  <button onClick={salvarBonusDescontos} disabled={loading} className={`font-black uppercase tracking-widest text-xs px-6 py-2.5 rounded-xl shadow-md transition-all active:scale-[0.98] disabled:opacity-50 ${temAlteracoesNaoSalvas ? 'bg-[#16A34A] hover:bg-[#15803D] text-white animate-pulse' : 'bg-[#0C1D4D] hover:bg-[#284B8C] text-white'}`}>
                    {loading ? '⏳ Gravando...' : '💾 Gravar'}
                  </button>
                </div>

                <div className="bg-white p-5 rounded-2xl shadow-sm border border-[#E2E8F0]">
                  <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider border-b border-[#E2E8F0] pb-2 mb-4">Dados Salariais</h3>
                  <div className="grid grid-cols-2 gap-4">
                    <div><label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Salário Folha</label><InputMoeda value={formSelecionado.salario_folha} onChange={v => setFormSelecionado({...formSelecionado, salario_folha: v})} className="w-full p-2 border border-gray-300 rounded text-sm font-bold text-[#0C1D4D]" />
                      {avisoPisoSalarial(salarioReferenciaCct, convencaoAtual) && <p className="text-[9px] font-black text-amber-700 mt-0.5 uppercase">⚠ {avisoPisoSalarial(salarioReferenciaCct, convencaoAtual)}</p>}
                    </div>
                    <div><label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Salário Contrato Total</label><InputMoeda value={formSelecionado.salario_contrato} onChange={v => setFormSelecionado({...formSelecionado, salario_contrato: v})} className="w-full p-2 border border-gray-300 rounded text-sm font-bold text-[#16A34A]" /></div>

                    {regraAtiva && (regraAtiva.direito_vr || regraAtiva.direito_vt) ? (
                      <div className="col-span-2 bg-blue-50/50 p-3 rounded-lg border border-blue-100">
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[10px] font-black text-[#336699] uppercase tracking-wider">Benefícios (VR / VT)</span>
                          <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                            {regraAtiva.modalidade_beneficio === 'VALOR_FECHADO' ? 'Valor Fechado (÷30)' : 'Por Dia'}
                          </span>
                        </div>
                        {/* Somente leitura: o valor é cadastrado na Gestão de Benefícios
                            e apenas espelhado aqui, para o RH não ter que manter dois
                            campos (era a fonte de divergência entre as telas). */}
                        <div className="grid grid-cols-2 gap-4">
                          {regraAtiva.direito_vr && (
                            <div>
                              <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">
                                {regraAtiva.modalidade_beneficio === 'VALOR_FECHADO' ? 'VR — Valor do Mês' : 'VR — Diária'}
                              </label>
                              <div className="w-full p-2 border border-blue-200 rounded text-sm font-bold bg-white text-[#0C1D4D]">
                                {formatCurrency(beneficioSelecionado.vr)}
                              </div>
                              {regraAtiva.modalidade_beneficio === 'VALOR_FECHADO' && beneficioSelecionado.vr > 0 && (
                                <p className="text-[9px] font-bold text-blue-600 mt-0.5 uppercase">Diária: {formatCurrency(beneficioSelecionado.vr / 30)}</p>
                              )}
                            </div>
                          )}
                          {regraAtiva.direito_vt && (
                            <div>
                              <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">
                                {regraAtiva.modalidade_beneficio === 'VALOR_FECHADO' ? 'VT — Valor do Mês' : 'VT — Diária'}
                              </label>
                              <div className="w-full p-2 border border-blue-200 rounded text-sm font-bold bg-white text-[#0C1D4D]">
                                {formatCurrency(beneficioSelecionado.vt)}
                              </div>
                              {regraAtiva.modalidade_beneficio === 'VALOR_FECHADO' && beneficioSelecionado.vt > 0 && (
                                <p className="text-[9px] font-bold text-blue-600 mt-0.5 uppercase">Diária: {formatCurrency(beneficioSelecionado.vt / 30)}</p>
                              )}
                            </div>
                          )}
                        </div>
                        {beneficioSelecionado.vr === 0 && beneficioSelecionado.vt === 0 && (
                          <p className="text-[9px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-2 uppercase">
                            ⚠ Sem VR/VT cadastrado em RH → Benefícios para este funcionário. Nada de extra será pago.
                          </p>
                        )}
                        <p className="text-[9px] text-blue-500 font-medium mt-2 uppercase">
                          Valores vêm de <button type="button" onClick={() => router.push('/admin/rh/beneficios')} className="underline font-black">RH → Benefícios</button> (fonte única). Aqui geram apenas o EXTRA por jornada: sábado, domingo, feriado ou hora extra acima de 3h. Direito e modalidade no Motor de Regras.
                        </p>
                      </div>
                    ) : (
                      <div className="col-span-2 bg-gray-50 p-3 rounded-lg border border-gray-200 text-[10px] font-bold text-gray-400 uppercase text-center">
                        Este contrato ({formSelecionado.tipo_contrato}) não dá direito a VR/VT. Ajuste no Motor de Regras se necessário.
                      </div>
                    )}
                    <div><label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Prêmio por Diária de Viagem</label><InputMoeda value={formSelecionado.valor_premio_diaria_viagem} onChange={v => setFormSelecionado({...formSelecionado, valor_premio_diaria_viagem: v})} className="w-full p-2 border border-gray-300 rounded text-sm font-bold text-[#16A34A]" /></div>
                    {regraAtiva?.paga_dias_excedentes && (
                      <div>
                        <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Diária Bônus</label>
                        <InputMoeda value={formSelecionado.diaria_extra} onChange={v => setFormSelecionado({...formSelecionado, diaria_extra: v})} className="w-full p-2 border border-violet-300 rounded text-sm font-bold text-violet-700" />
                        <p className="text-[9px] font-bold text-violet-600 mt-0.5 uppercase">Pago por dia acima de {regraAtiva?.dias_base_mes}d no mês</p>
                      </div>
                    )}
                    <div><label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Adiantamento (Dia 20)</label><InputMoeda value={formSelecionado.valor_adiantamento} onChange={v => setFormSelecionado({...formSelecionado, valor_adiantamento: v})} className="w-full p-2 border border-gray-300 rounded text-sm font-bold text-red-600" />
                      {avisoAdiantamentoMinimo(Number(formSelecionado.valor_adiantamento) || 0, salarioReferenciaCct, convencaoAtual) && <p className="text-[9px] font-black text-amber-700 mt-0.5 uppercase">⚠ {avisoAdiantamentoMinimo(Number(formSelecionado.valor_adiantamento) || 0, salarioReferenciaCct, convencaoAtual)}</p>}
                    </div>
                    {regraAtiva?.permite_reducao_sazonal && (
                      <div className={`col-span-2 p-3 rounded-lg border-2 ${formSelecionado.reducao_sazonal_ativa ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}>
                        <label className="flex items-center gap-2 text-[11px] font-black text-[#0C1D4D] uppercase cursor-pointer">
                          <input type="checkbox" checked={!!formSelecionado.reducao_sazonal_ativa}
                            onChange={e => setFormSelecionado({ ...formSelecionado, reducao_sazonal_ativa: e.target.checked })}
                            className="w-4 h-4 accent-amber-600" />
                          Redução sazonal — recebe metade do salário nos meses sem serviço
                        </label>
                        {formSelecionado.reducao_sazonal_ativa && (
                          <>
                            <div className="grid grid-cols-2 gap-3 mt-3">
                              {(['reducao_sazonal_mes1', 'reducao_sazonal_mes2'] as const).map((campo, i) => (
                                <div key={campo}>
                                  <label className="block text-[10px] font-bold text-amber-800 uppercase mb-1">{i + 1}º mês</label>
                                  <select value={formSelecionado[campo] ?? ''}
                                    onChange={e => setFormSelecionado({ ...formSelecionado, [campo]: e.target.value ? Number(e.target.value) : null })}
                                    className="w-full p-2 border border-amber-300 rounded text-sm font-bold text-amber-800 bg-white">
                                    <option value="">— Escolha —</option>
                                    {MESES_DO_ANO.map((nome, idx) => <option key={idx + 1} value={idx + 1}>{nome}</option>)}
                                  </select>
                                </div>
                              ))}
                            </div>
                            <p className="text-[9px] font-bold text-amber-700 mt-2 uppercase">
                              Todo ano, nesses meses: recebe metade do salário de contrato{formSelecionado.salario_contrato > 0 ? ` (${formatCurrency(formSelecionado.salario_contrato / 2)})` : ''}. O salário base fica igual e a diferença sai do complemento. Hora extra, diárias e bônus seguem normais; faltas e adiantamento não mudam.
                            </p>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Contrato "só documental" não passa pelo fechamento da nossa
                    folha (o holerite vem pronto da contabilidade e o lote paga o
                    valor lido dele) — bônus/descontos lançados aqui ficavam
                    salvos sem efeito nenhum, sem aviso. Caso real: multa da
                    Katia em 09/2026 paga sem o desconto. */}
                {regraAtiva?.so_documental && (
                  <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4">
                    <p className="text-xs font-black text-amber-800 uppercase tracking-wider">⚠ Contrato só documental ({formSelecionado.tipo_contrato})</p>
                    <p className="text-xs font-bold text-amber-800 mt-1">
                      O holerite deste colaborador vem pronto da contabilidade e o pagamento usa o valor desse holerite.
                      Bônus e descontos lançados aqui <span className="underline">NÃO são aplicados automaticamente</span> — informe a contabilidade para que entrem no holerite oficial.
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  <div className="bg-white p-5 rounded-2xl shadow-sm border border-green-200">
                    <div className="flex justify-between items-center border-b border-green-100 pb-2 mb-4">
                      <h3 className="font-black text-[#16A34A] uppercase tracking-wider">Bônus e Prêmios</h3>
                      <button onClick={addBonus} className="text-[10px] bg-green-100 text-green-700 font-black px-3 py-1.5 rounded uppercase tracking-wider">+ ADICIONAR</button>
                    </div>
                    <p className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mb-3 uppercase">ℹ️ As datas são a COMPETÊNCIA (mês trabalhado). O pagamento sai sempre no mês seguinte.</p>
                    <div className="space-y-3">
                      {bonusComIndice
                        .filter(({ encerrado }) => mostrarBonusEncerrados || !encerrado)
                        .map(({ b, idx, encerrado }) => (
                        <div key={idx} className={`p-3 border rounded-lg grid grid-cols-2 gap-2 relative group ${encerrado ? 'bg-gray-100 border-gray-200' : 'bg-green-50/30 border-green-100'}`}>
                          {!encerrado && <button onClick={() => removeBonus(idx)} className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-5 h-5 font-bold opacity-0 group-hover:opacity-100">X</button>}
                          <div className="col-span-2 flex items-center justify-between gap-2">
                            <input type="text" placeholder="Descrição" value={b.descricao} disabled={encerrado} onChange={e => { const n = [...bonusSelecionado]; n[idx].descricao = e.target.value; setBonusSelecionado(n); }} className="w-full p-1.5 border border-gray-200 rounded text-xs uppercase disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed" />
                            {encerrado && <span className="text-[9px] bg-gray-300 text-gray-600 px-2 py-0.5 rounded font-black uppercase whitespace-nowrap">🔒 Pago</span>}
                          </div>
                          <div><label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">Valor R$</label><InputMoeda value={b.valor} disabled={encerrado} onChange={v => { const n = [...bonusSelecionado]; n[idx].valor = v; setBonusSelecionado(n); }} className="w-full p-1.5 border border-gray-200 rounded text-xs text-[#16A34A] font-bold disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed" /></div>
                          <div><label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">Recorrência</label><select value={b.recorrencia} disabled={encerrado} onChange={e => { const n = [...bonusSelecionado]; n[idx].recorrencia = e.target.value as 'MENSAL'|'UNICO'; setBonusSelecionado(n); }} className="w-full p-1.5 border border-gray-200 rounded text-xs bg-white disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed"><option value="UNICO">Única Vez</option><option value="MENSAL">Fixo (Mensal)</option></select></div>
                          {b.recorrencia === 'UNICO' && <div className="col-span-2"><label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">Competência do Bônus</label><input type="month" value={b.mes_referencia} disabled={encerrado} onChange={e => { const n = [...bonusSelecionado]; n[idx].mes_referencia = e.target.value; setBonusSelecionado(n); }} className="w-full p-1.5 border border-gray-200 rounded text-xs disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed" />{b.mes_referencia && <p className="text-[9px] font-bold text-emerald-600 mt-0.5 uppercase">💵 Sai no pagamento de {competenciaParaPagamento(b.mes_referencia)}</p>}</div>}
                          {b.recorrencia === 'MENSAL' && (
                            encerrado ? (
                              <div className="col-span-2 bg-gray-200 border border-gray-300 rounded-lg px-2 py-1.5">
                                <span className="text-[9px] font-black text-gray-600 uppercase">🔒 Pago até {formatarMesAnoBR(b.mes_fim || '')} — última vez em {competenciaParaPagamento(b.mes_fim || '')}</span>
                              </div>
                            ) : (
                              <div className="col-span-2">
                                {alvoEncerramento?.tipo === 'bonus' && alvoEncerramento.idx === idx ? (
                                  <div className="flex items-end gap-2 bg-amber-50 border border-amber-200 rounded-lg p-2">
                                    <div className="flex-grow">
                                      <label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">Encerrar após a competência</label>
                                      <input type="month" value={mesEncerramento} min={b.mes_referencia || undefined} onChange={e => setMesEncerramento(e.target.value)} className="w-full p-1.5 border border-gray-200 rounded text-xs" />
                                    </div>
                                    <button onClick={confirmarEncerramento} className="text-[10px] bg-amber-600 hover:bg-amber-700 text-white font-black px-2.5 py-1.5 rounded uppercase">Confirmar</button>
                                    <button onClick={cancelarEncerramento} className="text-[10px] bg-gray-200 hover:bg-gray-300 text-gray-700 font-black px-2.5 py-1.5 rounded uppercase">Cancelar</button>
                                  </div>
                                ) : b.mes_fim ? (
                                  <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                                    <span className="text-[9px] font-black text-amber-700 uppercase">⏳ Encerra após {formatarMesAnoBR(b.mes_fim)}</span>
                                    <button onClick={() => reabrirEncerramento('bonus', idx)} className="text-[9px] font-black text-amber-700 underline uppercase">↺ Reabrir</button>
                                  </div>
                                ) : (
                                  <button onClick={() => abrirEncerramento('bonus', idx)} className="text-[10px] bg-amber-100 hover:bg-amber-200 text-amber-700 font-black px-3 py-1.5 rounded uppercase tracking-wider w-full">⏹ Encerrar</button>
                                )}
                              </div>
                            )
                          )}
                        </div>
                      ))}

                      {bonusSelecionado.length === 0 && (
                        <p className="text-[11px] text-gray-400 font-medium text-center py-2 uppercase">Nenhum bônus lançado</p>
                      )}
                    </div>

                    {qtdBonusEncerrados > 0 && (
                      <button
                        onClick={() => setMostrarBonusEncerrados(!mostrarBonusEncerrados)}
                        className="w-full mt-3 text-[10px] font-black uppercase tracking-wider text-gray-500 hover:text-[#0C1D4D] bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-lg py-2 transition-colors"
                      >
                        {mostrarBonusEncerrados
                          ? `▲ Ocultar ${qtdBonusEncerrados} bônus já pago(s)`
                          : `▼ Ver ${qtdBonusEncerrados} bônus já pago(s)`}
                      </button>
                    )}
                  </div>

                  <div className="bg-white p-5 rounded-2xl shadow-sm border border-red-200">
                    <div className="flex justify-between items-center border-b border-red-100 pb-2 mb-4">
                      <h3 className="font-black text-red-600 uppercase tracking-wider">Débitos e Descontos</h3>
                      <button onClick={addDesconto} className="text-[10px] bg-red-100 text-red-700 font-black px-3 py-1.5 rounded uppercase tracking-wider">+ ADICIONAR</button>
                    </div>
                    <p className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mb-3 uppercase">ℹ️ A "Competência 1ª Parcela" é o mês trabalhado. O desconto sai no pagamento do mês seguinte.</p>
                    <div className="space-y-3">
                      {descontosComIndice
                        .filter(({ quitado }) => mostrarQuitados || !quitado)
                        .map(({ d, idx, quitado }) => {
                        return (
                        <div key={idx} className={`p-3 border rounded-lg grid grid-cols-2 gap-2 relative group ${quitado ? 'bg-gray-100 border-gray-200' : 'bg-red-50/30 border-red-100'}`}>
                          {!quitado && <button onClick={() => removeDesconto(idx)} className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-5 h-5 font-bold opacity-0 group-hover:opacity-100">X</button>}
                          <div className="col-span-2 flex items-center justify-between gap-2">
                            <input type="text" placeholder="Descrição do Desconto" value={d.descricao} disabled={quitado} onChange={e => handleDescontoChange(idx, 'descricao', e.target.value)} className="w-full p-1.5 border border-gray-200 rounded text-xs uppercase disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed" />
                            {quitado && <span className="text-[9px] bg-gray-300 text-gray-600 px-2 py-0.5 rounded font-black uppercase whitespace-nowrap">🔒 Quitado</span>}
                          </div>
                          <div>
                            <label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">{d.tipo === 'PARCELADO' ? 'Valor da Parcela' : 'Valor Mensal'}</label>
                            <InputMoeda placeholder="Valor R$" value={d.valor_parcela} disabled={quitado} onChange={v => handleDescontoChange(idx, 'valor_parcela', v)} className="w-full p-1.5 border border-gray-200 rounded text-xs text-red-600 font-bold disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed" />
                          </div>
                          <div>
                            <select value={d.tipo} disabled={quitado} onChange={e => handleDescontoChange(idx, 'tipo', e.target.value as Desconto['tipo'])} className="w-full p-1.5 border border-gray-200 rounded text-xs bg-white disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed">
                              <option value="PARCELADO">Parcelado</option>
                              <option value="FIXO">Fixo (Mensal)</option>
                            </select>
                          </div>
                          <div><label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">Competência 1ª Parcela</label><input type="month" value={d.mes_inicio} disabled={quitado} onChange={e => handleDescontoChange(idx, 'mes_inicio', e.target.value)} className="w-full p-1.5 border border-gray-200 rounded text-xs disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed" /></div>

                          {d.tipo === 'PARCELADO' ? (
                            <div><label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">Qtd Parcelas</label><input type="number" placeholder="Qtd Parc." value={d.parcelas} disabled={quitado} onChange={e => handleDescontoChange(idx, 'parcelas', Number(e.target.value))} className="w-full p-1.5 border border-gray-200 rounded text-xs disabled:bg-gray-200 disabled:text-gray-500 disabled:cursor-not-allowed" /></div>
                          ) : (
                            <div className="flex items-end"><div className="w-full p-1.5 bg-gray-100 text-gray-500 rounded text-[10px] text-center font-bold">FIXO CONTÍNUO</div></div>
                          )}

                          {d.tipo === 'PARCELADO' && d.mes_inicio && (
                            <div className="col-span-2 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1.5">
                              <p className="text-[9px] font-black text-emerald-700 uppercase leading-tight">
                                💵 1ª parcela paga em {competenciaParaPagamento(d.mes_inicio)}
                                {d.mes_fim && ` • última em ${competenciaParaPagamento(d.mes_fim)}`}
                              </p>
                              <p className="text-[9px] font-black text-emerald-700 uppercase leading-tight mt-0.5">
                                🧮 Valor total do débito: {formatCurrency(d.valor_parcela * (d.parcelas || 1))} ({d.parcelas || 1}x de {formatCurrency(d.valor_parcela)})
                              </p>
                              {quitado && <p className="text-[9px] font-bold text-gray-500 uppercase mt-0.5">Encerrada, bloqueada para edição</p>}
                            </div>
                          )}

                          {d.tipo === 'FIXO' && (
                            quitado ? (
                              <div className="col-span-2 bg-gray-200 border border-gray-300 rounded-lg px-2 py-1.5">
                                <span className="text-[9px] font-black text-gray-600 uppercase">🔒 Descontado até {formatarMesAnoBR(d.mes_fim)} — última parcela paga em {competenciaParaPagamento(d.mes_fim)}</span>
                              </div>
                            ) : (
                              <div className="col-span-2">
                                {alvoEncerramento?.tipo === 'desconto' && alvoEncerramento.idx === idx ? (
                                  <div className="flex items-end gap-2 bg-amber-50 border border-amber-200 rounded-lg p-2">
                                    <div className="flex-grow">
                                      <label className="text-[9px] font-bold uppercase text-gray-500 block mb-0.5">Encerrar após a competência</label>
                                      <input type="month" value={mesEncerramento} min={d.mes_inicio || undefined} onChange={e => setMesEncerramento(e.target.value)} className="w-full p-1.5 border border-gray-200 rounded text-xs" />
                                    </div>
                                    <button onClick={confirmarEncerramento} className="text-[10px] bg-amber-600 hover:bg-amber-700 text-white font-black px-2.5 py-1.5 rounded uppercase">Confirmar</button>
                                    <button onClick={cancelarEncerramento} className="text-[10px] bg-gray-200 hover:bg-gray-300 text-gray-700 font-black px-2.5 py-1.5 rounded uppercase">Cancelar</button>
                                  </div>
                                ) : d.mes_fim && d.mes_fim !== '2099-12' ? (
                                  <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                                    <span className="text-[9px] font-black text-amber-700 uppercase">⏳ Encerra após {formatarMesAnoBR(d.mes_fim)}</span>
                                    <button onClick={() => reabrirEncerramento('desconto', idx)} className="text-[9px] font-black text-amber-700 underline uppercase">↺ Reabrir</button>
                                  </div>
                                ) : (
                                  <button onClick={() => abrirEncerramento('desconto', idx)} className="text-[10px] bg-amber-100 hover:bg-amber-200 text-amber-700 font-black px-3 py-1.5 rounded uppercase tracking-wider w-full">⏹ Encerrar</button>
                                )}
                              </div>
                            )
                          )}
                        </div>
                        );
                      })}

                      {descontosSelecionado.length === 0 && (
                        <p className="text-[11px] text-gray-400 font-medium text-center py-2 uppercase">Nenhum desconto lançado</p>
                      )}
                      {descontosSelecionado.length > 0 && qtdQuitados === descontosSelecionado.length && !mostrarQuitados && (
                        <p className="text-[11px] text-gray-400 font-medium text-center py-2 uppercase">Todos os descontos deste colaborador já estão quitados</p>
                      )}
                    </div>

                    {qtdQuitados > 0 && (
                      <button
                        onClick={() => setMostrarQuitados(!mostrarQuitados)}
                        className="w-full mt-3 text-[10px] font-black uppercase tracking-wider text-gray-500 hover:text-[#0C1D4D] bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-lg py-2 transition-colors"
                      >
                        {mostrarQuitados
                          ? `▲ Ocultar ${qtdQuitados} desconto(s) quitado(s)`
                          : `▼ Ver ${qtdQuitados} desconto(s) quitado(s)`}
                      </button>
                    )}
                  </div>
                </div>

                <QuadroPensaoAlimenticia
                  pensoes={pensoesSelecionado}
                  onChange={setPensoesSelecionado}
                  ops={opsPensaoSelecionado}
                  mesReferencia={mesReferencia}
                  bases={dadosSelecionado ? {
                    SALARIO: dadosSelecionado.salarioBaseExibido + dadosSelecionado.complementoContratoExibido,
                    SALARIO_FOLHA: dadosSelecionado.salarioBaseExibido,
                    BRUTO: dadosSelecionado.totalCreditos - dadosSelecionado.totalVr - dadosSelecionado.totalVt,
                  } : null}
                  soDocumental={!!regraAtiva?.so_documental}
                  semTabela={semTabelaPensao}
                  conferencia={
                    <ConferenciaPensaoContabil
                      linhas={conferenciaPensao.linhas}
                      carregando={conferenciaPensao.carregando}
                      msgSql={conferenciaPensao.msgSql}
                      ocupado={acaoConferencia}
                      onReler={relerConferenciaPensao}
                      onGerarOp={gerarOpConferenciaPensao}
                    />
                  }
                />
              </div>
            )}
          </main>
        </div>
      )}

      {activeTab === 'HOLERITES' && (
      <div className="p-4 md:px-8 pt-6 pb-10 flex-grow flex flex-col lg:flex-row gap-6 max-w-[1500px] mx-auto w-full">

        {/* BARRA LATERAL DE AÇÕES */}
        <aside className="w-full lg:w-80 flex-shrink-0 space-y-4 print:hidden">
          <div className="bg-[#0C1D4D] p-5 rounded-2xl shadow-md text-white">
            <h2 className="font-black uppercase tracking-wider mb-1">Folha do Mês</h2>
            <p className="text-[11px] text-blue-200 font-bold mb-4">
              {loteEscopo.length} funcionário(s) ativo(s) • {totalFechados} fechado(s)
            </p>
            <label className="block text-[10px] font-black text-blue-200 uppercase mb-1">Competência</label>
            <input type="month" value={mesReferencia} onChange={(e) => setMesReferencia(e.target.value)} className="w-full p-2.5 rounded-lg text-sm text-white bg-[#1E3A6E] outline-none font-bold" />
            {empresasCatalogoVisivel.length > 1 && (
              <>
                <label className="block text-[10px] font-black text-blue-200 uppercase mb-1 mt-3">Empresa</label>
                <select
                  value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)}
                  className="w-full p-2.5 rounded-lg text-sm text-white bg-[#1E3A6E] outline-none font-bold cursor-pointer"
                >
                  <option value="TODAS">Todas as empresas</option>
                  {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
                {filtroEmpresa !== 'TODAS' && (
                  <p className="text-[10px] text-amber-300 font-bold mt-2 uppercase tracking-wider">
                    ⚠ As ações em lote abaixo valem só para esta empresa
                  </p>
                )}
              </>
            )}
          </div>

          <div className="bg-white p-5 rounded-2xl shadow-sm border border-[#E2E8F0] space-y-2">
            <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-xs border-b border-[#E2E8F0] pb-2 mb-1">Ações em Lote</h3>
            <button onClick={fecharFolhaTodos} disabled={loadingLote || loteEscopo.length === 0} className="w-full bg-[#16A34A] text-white font-black uppercase tracking-widest text-xs px-6 py-2.5 rounded-xl shadow-md hover:bg-[#15803D] transition-all disabled:opacity-50">
              🔒 Fechar Folha do Mês (Todos)
            </button>
            {totalFechados > 0 && (
              <button onClick={reabrirFolhaTodos} disabled={loadingLote} className="w-full bg-white border-2 border-red-300 text-red-600 font-black uppercase tracking-widest text-xs px-6 py-2.5 rounded-xl hover:bg-red-50 transition-all disabled:opacity-50">
                🔓 Reabrir Todos ({totalFechados})
              </button>
            )}
            <button onClick={() => window.print()} disabled={loteEscopo.length === 0} className="w-full bg-[#0C1D4D] text-white font-black uppercase tracking-widest text-xs px-6 py-2.5 rounded-xl shadow-md hover:bg-[#284B8C] transition-all disabled:opacity-50">
              🖨️ Imprimir Todos ({loteEscopo.length} páginas)
            </button>
          </div>

          {totalFechados > 0 && (
            <div className="bg-indigo-50 border border-indigo-200 p-5 rounded-2xl space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-lg">✍️</span>
                <h3 className="text-xs font-black text-indigo-900 uppercase tracking-wider">Assinatura Digital</h3>
              </div>
              <p className="text-[10px] text-indigo-700 font-bold mb-2">Envia os holerites fechados para assinatura com validação por CPF (Autentique).</p>
              <label className="w-full flex items-center gap-2 text-[11px] font-black uppercase tracking-wider cursor-pointer bg-white px-3 py-2.5 rounded-lg border border-indigo-200">
                <input type="checkbox" checked={sandboxAssinatura} onChange={e => setSandboxAssinatura(e.target.checked)} />
                <span className={sandboxAssinatura ? 'text-amber-600' : 'text-red-600'}>{sandboxAssinatura ? '🧪 Modo Teste' : '⚠ Modo Real'}</span>
              </label>
              <button onClick={enviarAssinaturaTodos} disabled={enviandoAssinatura !== null} className="w-full bg-indigo-600 text-white font-black uppercase tracking-widest text-xs px-6 py-2.5 rounded-xl shadow-md hover:bg-indigo-700 transition-all disabled:opacity-50">
                {enviandoAssinatura === 'LOTE' ? '⏳ Enviando...' : '📤 Enviar Todos p/ Assinatura'}
              </button>
              <button onClick={() => router.push('/admin/rh/assinaturas')} className="w-full bg-white border-2 border-indigo-300 text-indigo-700 font-black uppercase tracking-widest text-xs px-5 py-2.5 rounded-xl hover:bg-indigo-50 transition-all">
                📋 Acompanhar
              </button>
            </div>
          )}
        </aside>

        {/* GRID DE HOLERITES */}
        <main className="flex-grow flex flex-col items-center gap-4">
          <input
            type="text"
            placeholder="🔍 Buscar colaborador pelo nome..."
            value={buscaHolerite}
            onChange={(e) => setBuscaHolerite(e.target.value)}
            className="w-full max-w-5xl p-2.5 border border-[#CBD5E1] rounded-lg text-sm font-bold bg-white shadow-sm print:hidden"
          />

          <div className="w-full flex flex-col items-center gap-4 overflow-y-auto overscroll-contain max-h-[75vh] pr-1 print:overflow-visible print:max-h-none">
          {loadingLote ? (
            <div className="w-full max-w-5xl bg-white border-2 border-dashed border-gray-300 rounded-2xl p-16 text-center text-gray-400 font-bold uppercase tracking-wider print:hidden">
              Montando os holerites do mês...
            </div>
          ) : loteEscopo.length === 0 ? (
            <div className="w-full max-w-5xl bg-white border-2 border-dashed border-gray-300 rounded-2xl p-16 text-center text-gray-400 font-bold uppercase tracking-wider print:hidden">
              Nenhum funcionário ativo encontrado.
            </div>
          ) : loteFiltrado.length === 0 ? (
            <div className="w-full max-w-5xl bg-white border-2 border-dashed border-gray-300 rounded-2xl p-16 text-center text-gray-400 font-bold uppercase tracking-wider print:hidden">
              Nenhum colaborador encontrado para "{buscaHolerite}".
            </div>
          ) : (
            loteFiltrado.map(item => (
              item.soDocumental ? (
                <div key={item.func.nome_completo} className="w-full max-w-5xl print:hidden">
                  <div className="bg-white border-2 border-dashed border-indigo-200 rounded-2xl p-5 flex flex-col sm:flex-row justify-between items-center gap-3 mb-6">
                    <div className="flex items-center gap-3">
                      <span className="text-2xl">📄</span>
                      <div>
                        <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider">{item.func.nome_completo}</h3>
                        <p className="text-[11px] text-gray-500 font-bold uppercase">{item.func.tipo_contrato} • só documental (sem cálculo) • envia holerites da contabilidade</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => previaPdf(item)} disabled={gerandoPrevia !== null} className="text-[10px] font-black text-gray-500 uppercase tracking-wider hover:bg-gray-100 px-3 py-2 rounded-lg disabled:opacity-50 border border-gray-200">
                        {gerandoPrevia === item.func.nome_completo ? '⏳' : '👁 Prévia'}
                      </button>
                      {item.statusAssinatura && (
                        <span className={`text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-wider ${
                          item.statusAssinatura === 'ASSINADO' ? 'bg-green-100 text-green-700' :
                          item.statusAssinatura === 'VISUALIZADO' ? 'bg-blue-100 text-blue-700' :
                          item.statusAssinatura === 'REJEITADO' ? 'bg-red-100 text-red-700' :
                          item.statusAssinatura === 'CANCELADO' ? 'bg-gray-100 text-gray-500' :
                          'bg-indigo-100 text-indigo-700'
                        }`}>
                          {item.statusAssinatura === 'ASSINADO' ? '✅ Assinado' :
                           item.statusAssinatura === 'VISUALIZADO' ? '👁 Visualizado' :
                           item.statusAssinatura === 'REJEITADO' ? '✖ Rejeitado' :
                           item.statusAssinatura === 'CANCELADO' ? '🚫 Cancelado' : '📤 Enviado'}
                        </span>
                      )}
                      {item.statusAssinatura !== 'ASSINADO' && (
                        <button onClick={() => enviarAssinatura(item)} disabled={enviandoAssinatura !== null} className="bg-indigo-600 text-white font-black uppercase tracking-widest text-[10px] px-4 py-2 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
                          {enviandoAssinatura === item.func.nome_completo ? '⏳ Enviando...' : item.statusAssinatura ? '↻ Reenviar' : '📤 Enviar p/ Assinatura'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
              <div key={item.func.nome_completo} className="w-full max-w-5xl flex flex-col items-center">
                <div className="w-full flex flex-col sm:flex-row justify-between sm:items-center gap-2 mb-2 print:hidden bg-white border border-[#E2E8F0] rounded-xl px-4 py-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <strong className="text-sm font-black text-[#0C1D4D] uppercase tracking-tight mr-1">{item.func.nome_completo}</strong>
                    <span className={`text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-wider ${item.fechamento ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                      {item.fechamento
                        ? `🔒 Fechada em ${new Date(item.fechamento.fechado_em).toLocaleDateString('pt-BR')} por ${item.fechamento.fechado_por || '—'}`
                        : '⚠ Em aberto — valores podem mudar com o ponto'}
                    </span>
                    {item.statusAssinatura && (
                      <span className={`text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-wider ${
                        item.statusAssinatura === 'ASSINADO' ? 'bg-green-100 text-green-700' :
                        item.statusAssinatura === 'VISUALIZADO' ? 'bg-blue-100 text-blue-700' :
                        item.statusAssinatura === 'REJEITADO' ? 'bg-red-100 text-red-700' :
                        item.statusAssinatura === 'CANCELADO' ? 'bg-gray-100 text-gray-500' :
                        'bg-indigo-100 text-indigo-700'
                      }`}>
                        {item.statusAssinatura === 'ASSINADO' ? '✅ Assinado' :
                         item.statusAssinatura === 'VISUALIZADO' ? '👁 Visualizado' :
                         item.statusAssinatura === 'REJEITADO' ? '✖ Rejeitado' :
                         item.statusAssinatura === 'CANCELADO' ? '🚫 Cancelado' : '📤 Enviado'}
                      </span>
                    )}
                    {item.assinaturaDesatualizada && (
                      <span className="text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-wider bg-amber-100 text-amber-700" title="A folha foi reaberta e fechada de novo depois desta assinatura — o documento assinado é de uma versão antiga do holerite.">
                        ⚠ Reenvio necessário
                      </span>
                    )}
                    {/* Férias no mês: salário e adiantamento proporcionais (motorFolha). */}
                    {(item.dados.diasFerias ?? 0) > 0 && (
                      <span className="text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-wider bg-cyan-100 text-cyan-800" title={`Salário ${item.dados.avosSalario}/30 e adiantamento proporcional — os dias de férias foram pagos à parte (Férias e Afastamentos → Pagamento).`}>
                        🏖️ {item.dados.diasFerias} dia(s) de férias
                      </span>
                    )}
                    {item.fechamento && (item.dados.diasFerias ?? 0) > 0 && item.fechamento.dados?.diasFerias === undefined && (
                      <span className="text-[10px] font-black px-3 py-1 rounded-full uppercase tracking-wider bg-red-100 text-red-700" title="Esta folha foi fechada antes do desconto das férias no holerite — reabra e feche de novo para o salário e o adiantamento saírem proporcionais.">
                        ⚠ Fechada sem descontar as férias — reabra
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    <button onClick={() => toggleHoleriteExpandido(item.func.nome_completo)} className="text-[10px] font-black text-[#336699] uppercase tracking-wider hover:bg-blue-50 px-3 py-1 rounded disabled:opacity-50 border border-blue-200">
                      {holeritesExpandidos.has(item.func.nome_completo) ? '▲ Ocultar Holerite' : '▼ Ver Holerite'}
                    </button>
                    <button onClick={() => previaPdf(item)} disabled={gerandoPrevia !== null} className="text-[10px] font-black text-gray-500 uppercase tracking-wider hover:bg-gray-100 px-3 py-1 rounded disabled:opacity-50 border border-gray-200">
                      {gerandoPrevia === item.func.nome_completo ? '⏳' : '👁 Prévia PDF'}
                    </button>
                    {item.fechamento && (item.statusAssinatura !== 'ASSINADO' || item.assinaturaDesatualizada) && (
                      <button onClick={() => enviarAssinatura(item)} disabled={enviandoAssinatura !== null} className="text-[10px] font-black text-indigo-600 uppercase tracking-wider hover:bg-indigo-50 px-3 py-1 rounded disabled:opacity-50 border border-indigo-200">
                        {enviandoAssinatura === item.func.nome_completo ? '⏳ Enviando...' : item.statusAssinatura ? '↻ Reenviar' : '📤 Assinatura'}
                      </button>
                    )}
                    {item.fechamento && (
                      <button onClick={() => reabrirFolhaDe(item.fechamento!)} disabled={loadingLote} className="text-[10px] font-black text-red-600 uppercase tracking-wider hover:bg-red-50 px-3 py-1 rounded disabled:opacity-50">
                        🔓 Reabrir
                      </button>
                    )}
                  </div>
                </div>
                <div className={`w-full flex flex-col items-center ${holeritesExpandidos.has(item.func.nome_completo) ? '' : 'hidden'} print:flex`}>
                  <HoleriteDoc
                    nome={item.func.nome_completo}
                    dados={item.fechamento ? item.fechamento.dados : item.dados}
                    mesRef={mesReferencia}
                    fechamento={item.fechamento}
                  />
                </div>
              </div>
              )
            ))
          )}
          </div>
        </main>
      </div>
      )}

      {activeTab === 'SEPARAR' && (
        <div className="p-4 md:px-8 pt-6 pb-10 max-w-[1500px] mx-auto w-full print:hidden">
          <SepararHolerites
            key={mesReferencia}
            mesReferencia={mesReferencia}
            usuarioAtual={usuarioAtual}
            accessToken={accessToken}
            elegiveis={elegiveisContabilidade}
          />
        </div>
      )}
    </div>
  );
}