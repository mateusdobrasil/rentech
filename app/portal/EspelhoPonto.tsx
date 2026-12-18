"use client";

// app/portal/EspelhoPonto.tsx
// Aba "Espelho de Ponto" do Portal do Funcionário: mostra as batidas dia a
// dia do mês selecionado (mesma leitura usada no PDF anexado ao holerite,
// ver app/lib/gerarEspelhoPontoPdf.ts), permite baixar o PDF equivalente e,
// num dia com ponto incompleto (ímpar) ou falta, abrir JustificarPonto pra
// pedir justificativa/abono — sempre indo pra fila de aprovação do RH/
// Operacional (app/admin/rh/ponto, app/admin/operacional/registro-ponto),
// nunca gravando o ajuste/abono direto.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { buscarMeuEspelhoPontoAction, baixarMeuEspelhoPontoPdfAction, listarMinhasSolicitacoesPontoAction, type MinhaSolicitacaoPonto } from './actions/actions-ponto';
import JustificarPonto from './JustificarPonto';
import SolicitarFolga from './SolicitarFolga';
import { botaoCls, tab } from '../components/ui/erp';
import { Icone } from '../components/ui/Icone';

export interface RegistroDia {
  data: string;
  entrada_1: string | null;
  saida_1: string | null;
  entrada_2: string | null;
  saida_2: string | null;
  minutosTrabalhados: number;
  minutosAbonados: number;
  motivoAbono: string | null;
}

const DIAS_SEMANA = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
const hhmm = (min: number) => `${Math.floor((min || 0) / 60).toString().padStart(2, '0')}:${((min || 0) % 60).toString().padStart(2, '0')}`;
const hhmmBatida = (t: string | null) => (t ? t.slice(0, 5) : '--:--');

function timeToMinutesLocal(t: string): number {
  const [h, m] = t.slice(0, 5).split(':').map(Number);
  return (h * 60) + m;
}

// Pra cada uma das 4 batidas (Entrada, Saída Alm., Ret. Alm., Saída), indica
// se ela caiu no dia seguinte à data do registro — detectado comparando com
// a batida anterior: se o horário "voltou pra trás", só pode ser porque
// virou a meia-noite (turno noturno, ex.: entrou 08:13 e só saiu 01:57).
function diasSeguintesBatidas(e1: string | null, s1: string | null, e2: string | null, s2: string | null): boolean[] {
  let diaAtual = 0;
  let anteriorMin: number | null = null;
  return [e1, s1, e2, s2].map(v => {
    if (!v) return false;
    const mins = timeToMinutesLocal(v);
    if (anteriorMin !== null && mins < anteriorMin) diaAtual += 1;
    anteriorMin = mins;
    return diaAtual > 0;
  });
}

function mesAtualSaoPaulo(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
}

export default function EspelhoPonto({ accessToken }: { accessToken: string }) {
  const [mesReferencia, setMesReferencia] = useState(mesAtualSaoPaulo);
  const [registros, setRegistros] = useState<RegistroDia[]>([]);
  const [feriados, setFeriados] = useState<string[]>([]);
  const [dataAdmissao, setDataAdmissao] = useState<string | null>(null);
  const [dataDesligamento, setDataDesligamento] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');

  const [solicitacoes, setSolicitacoes] = useState<MinhaSolicitacaoPonto[]>([]);
  const [folgaAberta, setFolgaAberta] = useState(false);
  const [diaSelecionado, setDiaSelecionado] =useState<{ dataIso: string; reg: RegistroDia | undefined; falta: boolean } | null>(null);

  const carregarSolicitacoes = useCallback(() => {
    listarMinhasSolicitacoesPontoAction(accessToken, mesReferencia).then(res => {
      if (res.ok) setSolicitacoes(res.info);
    });
  }, [accessToken, mesReferencia]);

  useEffect(() => {
    let cancelado = false;
    setCarregando(true);
    setErro('');
    buscarMeuEspelhoPontoAction(accessToken, mesReferencia).then(res => {
      if (cancelado) return;
      if (res.ok) {
        setRegistros(res.info.registros);
        setFeriados(res.info.feriados);
        setDataAdmissao(res.info.dataAdmissao);
        setDataDesligamento(res.info.dataDesligamento);
      } else {
        setErro(res.erro || 'Erro ao carregar o espelho de ponto.');
      }
      setCarregando(false);
    });
    return () => { cancelado = true; };
  }, [accessToken, mesReferencia]);

  useEffect(() => { carregarSolicitacoes(); }, [carregarSolicitacoes]);

  const linhas = useMemo(() => {
    const porDia: Record<string, RegistroDia> = {};
    registros.forEach(r => { porDia[r.data] = r; });

    const [ano, mesNum] = mesReferencia.split('-').map(Number);
    const diasNoMes = new Date(ano, mesNum, 0).getDate();
    const hoje = new Date(); hoje.setHours(23, 59, 59, 999);

    const dias: { dataIso: string; diaSemana: number; reg: RegistroDia | undefined; observacao: string; alerta: boolean; incompleto: boolean; clicavel: boolean }[] = [];
    for (let d = 1; d <= diasNoMes; d++) {
      const data = new Date(ano, mesNum - 1, d);
      if (data > hoje) break;
      const dataIso = `${ano}-${String(mesNum).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (dataAdmissao && dataIso < dataAdmissao) continue;
      if (dataDesligamento && dataIso > dataDesligamento) continue;

      const diaSemana = data.getDay();
      const isFeriado = feriados.includes(dataIso);
      const reg = porDia[dataIso];
      const trabalhados = reg?.minutosTrabalhados || 0;
      const abonados = reg?.minutosAbonados || 0;
      const temRegistro = trabalhados > 0 || abonados > 0;
      // Mesma checagem usada no RH/Operacional (RegistroPontoConsulta.tsx):
      // quantidade par de batidas está OK, ímpar é entrada/saída incompleta.
      const qtdBatidas = [reg?.entrada_1, reg?.saida_1, reg?.entrada_2, reg?.saida_2].filter(Boolean).length;
      const incompleto = abonados === 0 && qtdBatidas % 2 === 1;

      let observacao = '';
      let alerta = false;
      if (isFeriado) observacao = temRegistro ? 'Trabalhado (feriado)' : 'Feriado';
      else if (diaSemana === 0) observacao = temRegistro ? 'Trabalhado (DSR)' : 'DSR';
      // Dia com batida ímpar (ex.: só 15:29) tem 0 min trabalhados, mas não é
      // falta: é ponto incompleto — não conta nas Faltas nem abre como "Falta".
      else if (!temRegistro && !incompleto && diaSemana !== 6) { observacao = 'Falta'; alerta = true; }
      if (incompleto) observacao = 'Ponto incompleto';
      if (abonados > 0) observacao = `Abono ${hhmm(abonados)}${reg?.motivoAbono ? ` — ${reg.motivoAbono}` : ''}`;

      dias.push({ dataIso, diaSemana, reg, observacao, alerta, incompleto, clicavel: alerta || incompleto });
    }
    return dias;
  }, [registros, feriados, dataAdmissao, dataDesligamento, mesReferencia]);

  const solicitacoesPorDia = useMemo(() => {
    const mapa: Record<string, MinhaSolicitacaoPonto[]> = {};
    solicitacoes.forEach(s => { (mapa[s.data_referencia] ||= []).push(s); });
    return mapa;
  }, [solicitacoes]);

  // Rótulo curto pra sinalizar, na própria linha, que já existe solicitação
  // pra aquele dia — prioriza Pendente (é o que mais importa saber antes de
  // tentar enviar outra), senão mostra o resultado mais recente.
  function rotuloSolicitacao(dataIso: string): string | null {
    const sols = solicitacoesPorDia[dataIso];
    if (!sols || sols.length === 0) return null;
    if (sols.some(s => s.status === 'PENDENTE')) return 'Solicitação pendente';
    if (sols.some(s => s.status === 'APROVADA')) return 'Solicitação aprovada';
    return 'Solicitação rejeitada';
  }

  const totais = useMemo(() => {
    let trabalhado = 0, abonado = 0, faltas = 0;
    linhas.forEach(l => {
      trabalhado += l.reg?.minutosTrabalhados || 0;
      abonado += l.reg?.minutosAbonados || 0;
      if (l.alerta) faltas++;
    });
    return { trabalhado, abonado, faltas };
  }, [linhas]);

  const baixarPdf = async () => {
    setBaixando(true);
    setErro('');
    try {
      const res = await baixarMeuEspelhoPontoPdfAction(accessToken, mesReferencia);
      if (!res.ok) { setErro(res.erro || 'Erro ao gerar o PDF.'); return; }
      const bin = atob(res.info.pdfBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) {
      setErro('Erro ao gerar o PDF: ' + e.message);
    } finally {
      setBaixando(false);
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-line p-3 md:p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label className="text-[12px] font-medium text-muted">Mês</label>
          <input
            type="month"
            value={mesReferencia}
            max={mesAtualSaoPaulo()}
            onChange={e => setMesReferencia(e.target.value)}
            className="text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setFolgaAberta(true)}
            className={botaoCls('secundario', 'sm')}
          >
            <Icone emoji="🏖️" /> Solicitar folga
          </button>
          <button
            onClick={baixarPdf}
            disabled={baixando || carregando}
            className={botaoCls('primario', 'sm')}
          >
            {baixando ? 'Gerando...' : <><Icone emoji="⬇" /> Baixar PDF</>}
          </button>
        </div>
      </div>

      {erro && <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold px-4 py-3 rounded-lg">{erro}</div>}

      {carregando ? (
        <p className="text-center py-12 text-subtle font-semibold">Carregando...</p>
      ) : linhas.length === 0 ? (
        <p className="text-center py-12 text-subtle font-semibold">Nenhum dia neste mês.</p>
      ) : (
        <>
          {/* Mobile: cartões empilhados */}
          <div className="md:hidden space-y-2">
            {linhas.map(l => {
              const diasL = diasSeguintesBatidas(l.reg?.entrada_1 || null, l.reg?.saida_1 || null, l.reg?.entrada_2 || null, l.reg?.saida_2 || null);
              const rotuloSol = rotuloSolicitacao(l.dataIso);
              return (
              <div
                key={l.dataIso}
                onClick={() => l.clicavel && setDiaSelecionado({ dataIso: l.dataIso, reg: l.reg, falta: l.alerta })}
                className={`bg-surface-alt rounded-lg border p-3 ${l.clicavel ? 'border-amber-300 cursor-pointer active:bg-amber-50' : 'border-line'}`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-semibold text-navy text-[13px]">
                    {l.dataIso.split('-').reverse().slice(0, 2).join('/')} · {DIAS_SEMANA[l.diaSemana]}
                  </span>
                  <span className="text-xs font-semibold text-navy">{l.reg?.minutosTrabalhados ? hhmm(l.reg.minutosTrabalhados) : '-'}</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 text-center mb-2">
                  {[l.reg?.entrada_1, l.reg?.saida_1, l.reg?.entrada_2, l.reg?.saida_2].map((v, i) => (
                    <div key={i} className="bg-white rounded-lg py-1.5 text-[11px] font-semibold text-navy border border-line">
                      {hhmmBatida(v || null)}
                      {diasL[i] && <div className="text-[11px] font-semibold text-amber-600 leading-tight mt-0.5">dia seguinte</div>}
                    </div>
                  ))}
                </div>
                {l.observacao && (
                  <p className={`text-[11px] font-semibold break-words ${l.alerta ? 'text-red-600' : 'text-muted'}`}>{l.observacao}</p>
                )}
                {rotuloSol ? (
                  <p className="text-[11px] font-semibold text-amber-600 mt-0.5">{rotuloSol}</p>
                ) : l.clicavel && (
                  <p className="text-[11px] font-semibold text-accent mt-0.5">{l.alerta ? 'Toque para justificar/abonar ›' : 'Toque para justificar ›'}</p>
                )}
              </div>
              );
            })}
          </div>

          {/* Desktop: tabela completa */}
          <div className="hidden md:block overflow-x-auto">
            <table className={tab.tabela}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={`${tab.th} text-left`}>Data</th>
                  <th className={tab.th}>Entrada</th>
                  <th className={tab.th}>Saída Alm.</th>
                  <th className={tab.th}>Ret. Alm.</th>
                  <th className={tab.th}>Saída</th>
                  <th className={tab.th}>Total</th>
                  <th className={`${tab.th} text-left`}>Observação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {linhas.map(l => {
                  const temIntervalo = !!(l.reg?.entrada_2 && l.reg?.saida_2);
                  const colSaidaAlmoco = temIntervalo ? l.reg?.saida_1 ?? null : null;
                  const colRetAlmoco = temIntervalo ? l.reg?.entrada_2 ?? null : null;
                  const colSaida = temIntervalo ? l.reg?.saida_2 ?? null : l.reg?.saida_1 ?? null;
                  const diasL = diasSeguintesBatidas(l.reg?.entrada_1 || null, l.reg?.saida_1 || null, l.reg?.entrada_2 || null, l.reg?.saida_2 || null);
                  const diaSaidaAlmoco = temIntervalo && diasL[1];
                  const diaRetAlmoco = temIntervalo && diasL[2];
                  const diaSaida = temIntervalo ? diasL[3] : diasL[1];
                  const rotuloSol = rotuloSolicitacao(l.dataIso);
                  return (
                    <tr
                      key={l.dataIso}
                      onClick={() => l.clicavel && setDiaSelecionado({ dataIso: l.dataIso, reg: l.reg, falta: l.alerta })}
                      className={`transition-colors ${l.clicavel ? 'cursor-pointer hover:bg-amber-50' : 'hover:bg-surface-alt'}`}
                    >
                      <td className="px-3 py-2 text-left font-semibold text-navy">
                        {l.dataIso.split('-').reverse().slice(0, 2).join('/')} <span className="text-subtle font-medium">{DIAS_SEMANA[l.diaSemana]}</span>
                      </td>
                      <td className="px-3 py-2 font-medium">{hhmmBatida(l.reg?.entrada_1 || null)}</td>
                      <td className="px-3 py-2 font-medium">{hhmmBatida(colSaidaAlmoco)}{diaSaidaAlmoco && <div className="text-[11px] font-semibold text-amber-600 leading-tight">dia seguinte</div>}</td>
                      <td className="px-3 py-2 font-medium">{hhmmBatida(colRetAlmoco)}{diaRetAlmoco && <div className="text-[11px] font-semibold text-amber-600 leading-tight">dia seguinte</div>}</td>
                      <td className="px-3 py-2 font-medium">{hhmmBatida(colSaida)}{diaSaida && <div className="text-[11px] font-semibold text-amber-600 leading-tight">dia seguinte</div>}</td>
                      <td className="px-3 py-2 font-semibold">{l.reg?.minutosTrabalhados ? hhmm(l.reg.minutosTrabalhados) : '-'}</td>
                      <td className={`p-2 text-left text-[11px] font-semibold ${l.alerta ? 'text-red-600' : 'text-muted'}`}>
                        {l.observacao}
                        {rotuloSol ? (
                          <span className="block text-amber-600 normal-case">{rotuloSol}</span>
                        ) : l.clicavel && (
                          <span className="block text-accent normal-case">{l.alerta ? 'Justificar/abonar ›' : 'Justificar ›'}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap gap-3 pt-2 border-t border-line">
            <span className="text-xs font-semibold text-navy">Total trabalhado: <span className="text-accent">{hhmm(totais.trabalhado)}</span></span>
            <span className="text-xs font-semibold text-navy">Total abonado: <span className="text-accent">{hhmm(totais.abonado)}</span></span>
            <span className={`text-xs font-semibold ${totais.faltas > 0 ? 'text-red-600' : 'text-navy'}`}>Faltas: {totais.faltas}</span>
          </div>
        </>
      )}

      {diaSelecionado && (
        <JustificarPonto
          accessToken={accessToken}
          dataIso={diaSelecionado.dataIso}
          reg={diaSelecionado.reg}
          falta={diaSelecionado.falta}
          solicitacoesDoDia={solicitacoesPorDia[diaSelecionado.dataIso] || []}
          onClose={() => setDiaSelecionado(null)}
          onEnviado={carregarSolicitacoes}
        />
      )}

      {folgaAberta && <SolicitarFolga accessToken={accessToken} onClose={() => setFolgaAberta(false)} />}
    </div>
  );
}
