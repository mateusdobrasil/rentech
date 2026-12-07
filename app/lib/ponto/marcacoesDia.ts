// Marcações de ponto de um dia e a leitura de entrada/saída PELA ORDEM DOS
// HORÁRIOS (Portaria 671: o registro legal guarda só o horário da marcação;
// quem diz o que é entrada ou saída é o tratamento do ponto).
//
// Até dez/2026 cada batida nascia com um rótulo fixo (ENTRADA_1, SAIDA_1...)
// pela ordem de chegada: quem esquecia a entrada e batia às 18:00 ficava com
// a "Entrada" às 18:00, e na justificativa não conseguia corrigir a entrada
// porque ela já estava preenchida. Agora:
//   - a batida (ledger) e o ajuste aprovado são só um horário;
//   - o dia é montado juntando tudo e ordenando: 1ª entrada, 2ª saída,
//     3ª entrada, 4ª saída;
//   - justificar = INCLUIR um horário esquecido; batida errada/duplicada =
//     DESCONSIDERAR (o ledger nunca é apagado, ela só deixa de contar).
//
// Módulo puro (sem import de servidor): usado pelo bot do WhatsApp, pelo
// lembrete de ponto incompleto, pela aprovação do RH, pelo Portal e pelas
// telas (rótulos).

export type TipoBatida = 'ENTRADA_1' | 'SAIDA_1' | 'ENTRADA_2' | 'SAIDA_2';
export const ORDEM_BATIDAS: TipoBatida[] = ['ENTRADA_1', 'SAIDA_1', 'ENTRADA_2', 'SAIDA_2'];

// Dia completo = 4 batidas (ou 2, sem intervalo). Acima disso o bot recusa.
export const MAX_MARCACOES_DIA = 4;

// Batida sozinha no dia: antes do meio-dia é lida como entrada, a partir do
// meio-dia como saída (decidido 2026-12-07 — a ficha não tem jornada e a
// Escala está vazia, então não há horário esperado pra comparar).
const MEIO_DIA_MIN = 12 * 60;

// Justificativa com horário antes disso pergunta se foi na madrugada do dia
// seguinte (fechando um turno noturno) — mesma janela do bot ao bater ponto.
export const FIM_MADRUGADA = '06:00';

export interface RegistroLedgerDia {
  nsr: number;
  tipo_batida?: string | null;
  data_hora_batida: string;
}

export interface AjusteDia {
  id: number;
  tipo_batida?: string | null;
  data_hora_ajustada: string;
  acao?: 'INCLUIR' | 'DESCONSIDERAR' | string | null;
  nsr_alvo?: number | null;
  ajuste_alvo_id?: number | null;
  criado_em?: string | null;
}

export interface Marcacao {
  quando: Date;
  origem: 'LEDGER' | 'AJUSTE';
  nsr?: number;
  ajusteId?: number;
}

export function dataReferenciaBR(data: Date): string {
  return data.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

export function horaHHMM(data: Date): string {
  return data.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function somarDiasIso(dataIso: string, dias: number): string {
  const [a, m, d] = dataIso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + dias);
  return dt.toISOString().slice(0, 10);
}

// Junta batidas do ledger e ajustes aprovados numa lista só, em ordem de
// horário, já sem o que foi desconsiderado.
export function montarMarcacoes(registros: RegistroLedgerDia[], ajustes: AjusteDia[]): Marcacao[] {
  const desconsiderar = ajustes.filter(a => a.acao === 'DESCONSIDERAR');
  // Uma desconsideração pode ser desfeita pelo RH com outra desconsideração
  // apontando pra ela (ajuste_alvo_id) — "Reativar" no ledger.
  const canceladas = new Set(desconsiderar.filter(a => a.ajuste_alvo_id != null).map(a => Number(a.ajuste_alvo_id)));
  const ativas = desconsiderar.filter(a => !canceladas.has(a.id));
  const nsrFora = new Set(ativas.filter(a => a.nsr_alvo != null).map(a => Number(a.nsr_alvo)));
  const ajusteFora = new Set(ativas.filter(a => a.ajuste_alvo_id != null).map(a => Number(a.ajuste_alvo_id)));

  const inclusoes = ajustes.filter(a => a.acao !== 'DESCONSIDERAR' && !ajusteFora.has(a.id));

  // Ajustes ANTIGOS (anteriores a dez/2026) carregam tipo_batida: na regra da
  // época o ajuste SUBSTITUÍA a batida do ledger com o mesmo rótulo, e dois
  // ajustes no mesmo rótulo valiam pelo último. Mantido só pra eles, pra um
  // dia antigo recalculado não mudar de valor. Ajuste novo não tem rótulo.
  const ultimoLegadoPorRotulo = new Map<string, AjusteDia>();
  for (const a of [...inclusoes].sort((x, y) => x.id - y.id)) {
    if (a.tipo_batida) ultimoLegadoPorRotulo.set(a.tipo_batida, a);
  }
  const inclusoesValidas = inclusoes.filter(a => !a.tipo_batida || ultimoLegadoPorRotulo.get(a.tipo_batida) === a);
  const substituidos = new Set<number>();
  for (const a of ultimoLegadoPorRotulo.values()) {
    const alvo = [...registros]
      .sort((x, y) => x.nsr - y.nsr)
      .find(r => r.tipo_batida === a.tipo_batida && !substituidos.has(r.nsr)
        && (!a.criado_em || new Date(r.data_hora_batida).getTime() <= new Date(a.criado_em).getTime()));
    if (alvo) substituidos.add(alvo.nsr);
  }

  const lista: Marcacao[] = [
    ...registros.filter(r => !nsrFora.has(r.nsr) && !substituidos.has(r.nsr))
      .map(r => ({ quando: new Date(r.data_hora_batida), origem: 'LEDGER' as const, nsr: r.nsr })),
    ...inclusoesValidas.map(a => ({ quando: new Date(a.data_hora_ajustada), origem: 'AJUSTE' as const, ajusteId: a.id })),
  ];
  return lista.sort((x, y) => x.quando.getTime() - y.quando.getTime() || (x.nsr ?? 0) - (y.nsr ?? 0));
}

// Batida sozinha no dia é saída? (meio-dia em diante, ou já na madrugada do
// dia seguinte — fechando um turno noturno).
function batidaSozinhaEhSaida(quando: Date, dataReferencia: string): boolean {
  if (dataReferenciaBR(quando) > dataReferencia) return true;
  const [h, m] = horaHHMM(quando).split(':').map(Number);
  return h * 60 + m >= MEIO_DIA_MIN;
}

export interface DiaClassificado {
  entrada_1: Date | null;
  saida_1: Date | null;
  entrada_2: Date | null;
  saida_2: Date | null;
  minutosTrabalhados: number;
  quantidade: number; // marcações válidas (pode passar de 4: só as 4 primeiras entram nos campos)
}

// Lê o dia pela ordem dos horários. Cálculo das horas igual ao de sempre
// (e ao do lançamento manual do RH): 2 batidas = entrada+saída, descontando
// 1h de almoço quando cobrem 6h ou mais; 4 batidas = soma dos dois períodos;
// ímpar = só os pares fechados contam (o dia fica pendente de justificativa).
export function classificarDia(marcacoes: Marcacao[], dataReferencia: string): DiaClassificado {
  const t = marcacoes.slice(0, MAX_MARCACOES_DIA).map(m => m.quando);
  const dia: DiaClassificado = { entrada_1: null, saida_1: null, entrada_2: null, saida_2: null, minutosTrabalhados: 0, quantidade: marcacoes.length };

  if (t.length === 1) {
    if (batidaSozinhaEhSaida(t[0], dataReferencia)) dia.saida_1 = t[0]; else dia.entrada_1 = t[0];
    return dia;
  }
  [dia.entrada_1, dia.saida_1, dia.entrada_2, dia.saida_2] = [t[0] ?? null, t[1] ?? null, t[2] ?? null, t[3] ?? null];

  const diffMin = (ini: Date, fim: Date) => Math.round((fim.getTime() - ini.getTime()) / 60000);
  if (t.length === 2) {
    let mins = diffMin(t[0], t[1]);
    if (mins >= 360) mins -= 60;
    dia.minutosTrabalhados = mins;
  } else if (t.length >= 3) {
    dia.minutosTrabalhados = diffMin(t[0], t[1]) + (t.length === 4 ? diffMin(t[2], t[3]) : 0);
  }
  return dia;
}

// Qual batida falta num dia ímpar — texto do lembrete ("não registrou a
// entrada/saída de ontem"). null = dia par (ou vazio), nada faltando.
export function batidaFaltante(marcacoes: Marcacao[], dataReferencia: string): 'entrada' | 'saída' | null {
  if (marcacoes.length % 2 === 0) return null;
  if (marcacoes.length === 1) return batidaSozinhaEhSaida(marcacoes[0].quando, dataReferencia) ? 'entrada' : 'saída';
  return 'saída';
}

// Rótulo gravado na batida nova do ledger: a posição dela no dia no momento
// em que chegou. Só informativo (o cálculo não usa) — a coluna é obrigatória.
export function rotuloPorPosicao(posicao: number): TipoBatida {
  return ORDEM_BATIDAS[Math.min(Math.max(posicao, 0), ORDEM_BATIDAS.length - 1)];
}

// Texto da batida pedida numa solicitação de justificativa, pras telas de
// aprovação (web e app). Antiga = rótulo fixo; nova = inclusão de horário.
export function descreverBatidaSolicitada(s: { tipo_batida?: string | null; dia_seguinte?: boolean | null }): string {
  if (s.tipo_batida) return s.tipo_batida.startsWith('ENTRADA') ? 'Entrada' : 'Saída';
  return s.dia_seguinte ? 'Incluir batida (madrugada seguinte)' : 'Incluir batida';
}

// Leitura do dia no banco: ledger + ajustes aprovados de um funcionário.
// db tipado solto pra o módulo continuar sem import de servidor.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function carregarMarcacoesDia(db: any, funcionarioNome: string, dataReferencia: string): Promise<Marcacao[]> {
  const [{ data: registros, error: e1 }, { data: ajustes, error: e2 }] = await Promise.all([
    db.from('folha_ponto_whatsapp_registros').select('nsr, tipo_batida, data_hora_batida')
      .eq('funcionario_nome', funcionarioNome).eq('data_referencia', dataReferencia),
    db.from('folha_ponto_whatsapp_ajustes').select('id, tipo_batida, data_hora_ajustada, acao, nsr_alvo, ajuste_alvo_id, criado_em')
      .eq('funcionario_nome', funcionarioNome).eq('data_referencia', dataReferencia),
  ]);
  if (e1) throw new Error(`Falha ao ler as batidas do dia: ${e1.message}`);
  if (e2) throw new Error(`Falha ao ler os ajustes do dia: ${e2.message}`);
  return montarMarcacoes(registros || [], ajustes || []);
}
