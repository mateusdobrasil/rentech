// Ponto via WhatsApp: motor da conversa (PONTO, JUSTIFICAR, ABONAR), matching
// do funcionário por celular, e consolidação das batidas confirmadas em
// folha_ponto_diaria. O ledger em si (folha_ponto_whatsapp_registros) é
// append-only — NSR e cadeia de hash são calculados por trigger no banco
// (ver folha_ponto_whatsapp.sql). Esta lib nunca edita/apaga uma batida já
// confirmada, só grava novas ou lança ajustes aditivos.
//
// JUSTIFICAR (batida esquecida) e ABONAR (dia sem bater ponto) nunca gravam
// direto: criam uma solicitação pendente em folha_ponto_whatsapp_solicitacoes,
// que só vira ajuste/abono de verdade quando o RH aprova (ver
// actions-ponto-whatsapp.ts) — o funcionário nunca aprova a própria exceção.
import { supabaseAdmin } from './supabase';
import { filtrarPorFuncionario, type RefOuNome } from './funcionarioRef';
import { registrarLogAuditoria } from '../actions';
import { dispararAutomacoesPorEventoWhatsApp } from './automacoes';
import { notificarPush } from './push';
import {
  carregarMarcacoesDia, classificarDia, rotuloPorPosicao, somarDiasIso,
  MAX_MARCACOES_DIA, FIM_MADRUGADA, type Marcacao,
} from './ponto/marcacoesDia';

// Entrada/saída não é mais escolhida na hora da batida: o dia é lido pela
// ordem dos horários (ver app/lib/ponto/marcacoesDia.ts). O bot só registra o
// horário e diz qual batida do dia ela é (1ª, 2ª...).
export type { TipoBatida } from './ponto/marcacoesDia';
type Fluxo = 'MENU_INICIAL' | 'CONFIRMAR_BATIDA' | 'JUSTIFICAR' | 'ABONAR' | 'FOLGAR';

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

const MINUTOS_EXPIRACAO_PENDENCIA = 5;
// Janela retroativa para JUSTIFICAR/ABONAR pelo WhatsApp — regra de negócio
// combinada: no máximo os últimos 7 dias corridos (hoje incluso).
const JANELA_DIAS_RETROATIVOS = 7;
// FOLGAR é prospectivo (data futura, digitada em texto livre, sem menu
// numerado) — limite de tamanho do período só pra evitar erro de digitação
// virar um pedido de meses inteiros sem querer.
export const MAX_DIAS_PERIODO_FOLGA = 30;

export interface ResultadoPonto {
  mensagem: string;
}

interface Contexto {
  // Conversas gravadas antes de dez/2026 (rótulo fixo da batida). Só lido
  // como fallback do texto do lembrete; nada novo grava isso.
  tipo_batida?: string;
  data_hora_proposta?: string; // ISO — usado no fluxo CONFIRMAR_BATIDA
  data_referencia?: string;    // YYYY-MM-DD — usado em CONFIRMAR_BATIDA/JUSTIFICAR/ABONAR/FOLGAR
  data_referencia_fim?: string; // YYYY-MM-DD — fim do período, usado em FOLGAR
  horario?: string;            // HH:MM — usado em JUSTIFICAR
  dia_seguinte?: boolean;      // JUSTIFICAR: o horário caiu na madrugada do dia seguinte
  motivo?: string;             // usado em ABONAR/FOLGAR, antes de gravar a solicitação
  // 'LEMBRETE' = conversa aberta por lembrete automático (lembretePontoIncompleto.ts):
  // JUSTIFICAR já vem com o dia (só falta o horário); ABONAR já vem com o
  // dia e espera o "ABONAR" (confirmado) antes de aceitar o motivo.
  origem?: 'LEMBRETE';
  batida_faltante?: 'entrada' | 'saída'; // texto do lembrete de ponto incompleto
  confirmado?: boolean;
}

export interface AnexoWhatsApp {
  url: string;
  nomeArquivo: string;
  mimeType: string;
  // Presente quando a URL exige autenticação para ser baixada (Meta Cloud
  // API); a Z-API entrega uma URL pública direta, sem precisar disso.
  authHeader?: string;
}

interface PendenciaPonto {
  celular: string;
  funcionario_nome: string;
  fluxo: Fluxo;
  etapa: string;
  contexto: Contexto;
  expira_em: string;
}

function digitsOnly(v: string | null | undefined): string {
  return (v || '').replace(/\D/g, '');
}

// Normaliza um número de celular BR para comparação, tolerando variações
// comuns entre o que fica cadastrado na ficha do funcionário e o que a
// Z-API entrega no webhook: presença/ausência do 55 (país) e do 9º dígito.
function normalizarParaComparacao(numero: string): string {
  let d = digitsOnly(numero);
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11) d = d.slice(0, 2) + d.slice(3);
  return d;
}

function horaHHMM(data: Date): string {
  return data.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });
}

function dataReferenciaBR(data: Date): string {
  return data.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

function timeToMinutes(timeStr: string | null): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return (h * 60) + m;
}

function formatarDataBR(dataIso: string): string {
  return dataIso.split('-').reverse().join('/');
}

// Exportada porque actions-ponto-whatsapp.ts reusa a mesma formatação nas
// mensagens de aprovação/rejeição de FOLGA_DIA.
export function formatarPeriodoBR(inicio: string, fim: string): string {
  return inicio === fim ? formatarDataBR(inicio) : `${formatarDataBR(inicio)} a ${formatarDataBR(fim)}`;
}

// Data (YYYY-MM-DD) menos N dias, tratada como valor de calendário puro
// (sem hora), pra não sofrer com o fuso do relógio do servidor.
function subtrairDias(dataIso: string, dias: number): string {
  const [ano, mes, dia] = dataIso.split('-').map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().split('T')[0];
}

function diaSemanaDe(dataIso: string): number {
  const [ano, mes, dia] = dataIso.split('-').map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
}

// Combina uma data de referência com um horário HH:MM num timestamp válido.
// Brasil não observa mais horário de verão (abolido em 2019), então
// America/Sao_Paulo é sempre UTC-3 fixo — sem pegadinha de DST aqui (mesma
// premissa já usada em app/api/cron/motor/route.ts).
export function timestampBR(dataReferencia: string, horaHHMMValor: string): string {
  return new Date(`${dataReferencia}T${horaHHMMValor}:00-03:00`).toISOString();
}

function extrairHorario(texto: string): string | null {
  const m = texto.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

// Valida DD/MM/AAAA como data de calendário real (rejeita 31/02 etc, já que
// Date normaliza overflow em vez de sinalizar erro).
function parseDataBR(texto: string): string | null {
  const m = texto.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const dia = Number(m[1]);
  const mes = Number(m[2]);
  const ano = Number(m[3]);
  if (mes < 1 || mes > 12) return null;

  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

interface PeriodoFolga { inicio: string; fim: string; }
type ResultadoPeriodoFolga = { ok: true; periodo: PeriodoFolga } | { ok: false; erro: 'FORMATO' | 'PASSADO' | 'ORDEM' | 'PERIODO_LONGO' };

// FOLGAR é prospectivo e digitado em texto livre (diferente do menu numerado
// retroativo de JUSTIFICAR/ABONAR) — aceita uma data única ou um período
// separado por "a"/"até"/"-".
function parsePeriodoFolga(texto: string, agora: Date): ResultadoPeriodoFolga {
  const partes = texto.trim().split(/\s+(?:a|até|ate|-)\s+/i);
  if (partes.length > 2) return { ok: false, erro: 'FORMATO' };

  const inicioIso = parseDataBR(partes[0]);
  if (!inicioIso) return { ok: false, erro: 'FORMATO' };
  const fimIso = partes.length === 2 ? parseDataBR(partes[1]) : inicioIso;
  if (!fimIso) return { ok: false, erro: 'FORMATO' };

  return validarPeriodoFolga(inicioIso, fimIso, agora);
}

// Regra única do período de folga (WhatsApp e Portal do Funcionário):
// a partir de hoje, fim >= início e no máximo MAX_DIAS_PERIODO_FOLGA corridos.
export function validarPeriodoFolga(inicioIso: string, fimIso: string, agora: Date): ResultadoPeriodoFolga {
  if (fimIso < inicioIso) return { ok: false, erro: 'ORDEM' };
  if (inicioIso < dataReferenciaBR(agora)) return { ok: false, erro: 'PASSADO' };

  const diasNoPeriodo = Math.round((new Date(`${fimIso}T00:00:00Z`).getTime() - new Date(`${inicioIso}T00:00:00Z`).getTime()) / 86400000) + 1;
  if (diasNoPeriodo > MAX_DIAS_PERIODO_FOLGA) return { ok: false, erro: 'PERIODO_LONGO' };

  return { ok: true, periodo: { inicio: inicioIso, fim: fimIso } };
}

function normalizarResposta(texto: string): 'SIM' | 'NAO' | 'OUTRO' {
  const t = texto.trim().toUpperCase();
  if (['SIM', 'S', '1', 'YES', 'OK', 'CONFIRMAR'].includes(t)) return 'SIM';
  if (['NAO', 'NÃO', 'N', '2', 'NO', 'CANCELAR'].includes(t)) return 'NAO';
  return 'OUTRO';
}

interface ItemMenuDia { indice: number; dataIso: string; rotulo: string; }

// Menu numerado dos últimos JANELA_DIAS_RETROATIVOS dias (hoje incluso),
// usado tanto em JUSTIFICAR quanto em ABONAR — responder só o número evita
// ter que interpretar datas em texto livre.
function diasParaMenu(agora: Date): ItemMenuDia[] {
  const hojeIso = dataReferenciaBR(agora);
  const itens: ItemMenuDia[] = [];
  for (let i = 0; i < JANELA_DIAS_RETROATIVOS; i++) {
    const dataIso = subtrairDias(hojeIso, i);
    const rotuloBase = i === 0 ? 'Hoje' : i === 1 ? 'Ontem' : DIAS_SEMANA[diaSemanaDe(dataIso)];
    itens.push({ indice: i + 1, dataIso, rotulo: `${rotuloBase} (${formatarDataBR(dataIso)})` });
  }
  return itens;
}

function montarMenuDias(itens: ItemMenuDia[]): string {
  return itens.map(it => `${it.indice}) ${it.rotulo}`).join('\n');
}

function montarMenuInicial(): string {
  return 'Olá, tudo bem?O que você deseja fazer? Responda com o número:\n1) Registrar ponto\n2) Justificar batida esquecida\n3) Abonar o dia (falta/atestado)\n4) Solicitar folga';
}

type Db = ReturnType<typeof supabaseAdmin>;

async function buscarFuncionarioPorCelular(db: Db, telefone: string): Promise<{ nome_completo: string } | null> {
  const { data } = await db
    .from('folha_funcionarios')
    .select('nome_completo, celular')
    .eq('ativo', true)
    .eq('ponto_whatsapp_ativo', true)
    .not('celular', 'is', null);

  const alvo = normalizarParaComparacao(telefone);
  const achado = (data || []).find((f) => normalizarParaComparacao(f.celular) === alvo);
  return achado ? { nome_completo: achado.nome_completo } : null;
}

// Resolvida de novo (não carregada junto no fluxo) em cada ponto de grvação
// pra não precisar acrescentar empresaId a toda assinatura de função da
// máquina de estados do bot — o custo de mais uma consulta simples é
// irrelevante no volume de um webhook de chat.
async function empresaIdDoFuncionario(db: Db, funcionarioNome: string): Promise<number | null> {
  const { data } = await db.from('folha_funcionarios').select('empresa_id').eq('nome_completo', funcionarioNome).maybeSingle();
  return data?.empresa_id ?? null;
}

// "08:00, 18:00" — batidas do dia pra mostrar ao funcionário antes de pedir
// o horário esquecido.
function listarHorarios(marcacoes: Marcacao[], dataReferencia: string): string {
  return marcacoes.map(m => horaHHMM(m.quando) + (dataReferenciaBR(m.quando) > dataReferencia ? ' (dia seguinte)' : '')).join(', ');
}

// Exportada porque app/portal/actions/actions-ponto.ts reaproveita o mesmo
// dedupe antes de inserir uma solicitação nova (justificativa/abono criados
// direto no Portal, não só via WhatsApp). Na justificativa o que repete é o
// HORÁRIO pedido (a mesma batida enviada duas vezes) — dá pra pedir mais de
// uma batida esquecida no mesmo dia.
// funcionario: referência com ID (portal) ou só o nome (fluxo WhatsApp) — app/lib/funcionarioRef.ts
export async function existeSolicitacaoPendente(db: Db, funcionario: RefOuNome, dataReferencia: string, tipo: 'JUSTIFICATIVA_BATIDA' | 'ABONO_DIA' | 'FOLGA_DIA', horario?: string | null): Promise<boolean> {
  let query = filtrarPorFuncionario(db.from('folha_ponto_whatsapp_solicitacoes')
    .select('id'), funcionario)
    .eq('data_referencia', dataReferencia)
    .eq('tipo', tipo)
    .eq('status', 'PENDENTE');
  if (horario) query = query.eq('horario_solicitado', horario);

  const { data } = await query.limit(1);
  return !!(data && data.length > 0);
}

// Batidas pendentes de aprovação + já valendo no dia: limite de 4 conta as duas.
async function solicitacoesPendentesDoDia(db: Db, funcionarioNome: string, dataReferencia: string): Promise<number> {
  const { count } = await db.from('folha_ponto_whatsapp_solicitacoes')
    .select('id', { count: 'exact', head: true })
    .eq('funcionario_nome', funcionarioNome).eq('data_referencia', dataReferencia)
    .eq('tipo', 'JUSTIFICATIVA_BATIDA').eq('status', 'PENDENTE');
  return count || 0;
}

async function salvarPendencia(db: Db, celular: string, funcionarioNome: string, fluxo: Fluxo, etapa: string, contexto: Contexto, agora: Date): Promise<void> {
  const { error } = await db.from('folha_ponto_whatsapp_pendencias').upsert({
    celular,
    funcionario_nome: funcionarioNome,
    empresa_id: await empresaIdDoFuncionario(db, funcionarioNome),
    fluxo,
    etapa,
    contexto,
    expira_em: new Date(agora.getTime() + MINUTOS_EXPIRACAO_PENDENCIA * 60000).toISOString(),
  });
  // Falha aqui não pode passar em silêncio: sem a pendência salva, a próxima
  // mensagem do funcionário é tratada como uma conversa nova, e ele fica
  // preso vendo sempre a mesma pergunta de novo.
  if (error) throw new Error(`Falha ao salvar o estado da conversa: ${error.message}`);
}

async function limparPendencia(db: Db, celular: string): Promise<void> {
  await db.from('folha_ponto_whatsapp_pendencias').delete().eq('celular', celular);
}

async function buscarPendenciaValida(db: Db, celular: string, agora: Date, funcionarioNome?: string): Promise<PendenciaPonto | null> {
  let { data } = await db.from('folha_ponto_whatsapp_pendencias').select('*').eq('celular', celular).maybeSingle();
  // A conversa do lembrete automático é gravada com o celular da ficha, que
  // pode vir num formato diferente do que o webhook entrega (55, 9º dígito).
  // Achou pelo funcionário: passa pra chave do número que está falando agora.
  if (!data && funcionarioNome) {
    const { data: porNome } = await db.from('folha_ponto_whatsapp_pendencias').select('*').eq('funcionario_nome', funcionarioNome).limit(1).maybeSingle();
    if (porNome) {
      await db.from('folha_ponto_whatsapp_pendencias').delete().eq('celular', porNome.celular);
      await db.from('folha_ponto_whatsapp_pendencias').upsert({ ...porNome, celular });
      data = { ...porNome, celular };
    }
  }
  if (!data) return null;
  if (new Date(data.expira_em).getTime() < agora.getTime()) {
    await limparPendencia(db, celular);
    return null;
  }
  return data as PendenciaPonto;
}

// Reconstrói o dia (batidas do ledger + ajustes, lidos pela ordem dos
// horários — ver app/lib/ponto/marcacoesDia.ts) e sobrescreve a linha
// WHATSAPP de folha_ponto_diaria. Nunca toca num dia que o RH lançou,
// corrigiu ou descartou à mão (origem MANUAL_RH) nem nos dias antigos
// vindos do Pontomais (CSV_PONTOMAIS, importação já desativada): a
// consolidação é pulada e um aviso é logado para o RH conciliar (o registro
// no ledger legal acontece de qualquer forma, isto só afeta o relatório).
// Exportada porque também é chamada depois que o RH aprova uma justificativa
// ou desconsidera uma batida (precisa recalcular o relatório).
// Devolve false quando o dia ficou de fora por ter lançamento manual do RH.
export async function consolidarDia(db: Db, funcionarioNome: string, dataReferencia: string): Promise<boolean> {
  const { data: existenteOutraOrigem } = await db
    .from('folha_ponto_diaria')
    .select('id')
    .eq('funcionario_nome', funcionarioNome)
    .eq('data_registro', dataReferencia)
    .neq('origem', 'WHATSAPP')
    .maybeSingle();

  if (existenteOutraOrigem) {
    await registrarLogAuditoria({
      usuario_nome: 'SISTEMA (WHATSAPP)',
      acao: `CONFLITO DE PONTO: ${funcionarioNome} já tem ponto lançado/corrigido pelo RH em ${dataReferencia}; batida via WhatsApp não sobrescreveu o relatório`,
      setor: 'RECURSOS HUMANOS / PONTO WHATSAPP',
    });
    return false;
  }

  // Timestamps completos (não só HH:MM): uma batida que fecha um turno
  // noturno fica sob a data de ontem com o horário real de hoje de madrugada
  // — "01:57" do dia seguinte vem DEPOIS de "08:13", não antes.
  const marcacoes = await carregarMarcacoesDia(db, funcionarioNome, dataReferencia);
  const dia = classificarDia(marcacoes, dataReferencia);
  const hhmm = (d: Date | null) => (d ? horaHHMM(d) : null);
  const e1 = hhmm(dia.entrada_1), s1 = hhmm(dia.saida_1), e2 = hhmm(dia.entrada_2), s2 = hhmm(dia.saida_2);
  const minutosTrabalhados = dia.minutosTrabalhados;

  if (dia.quantidade > MAX_MARCACOES_DIA) {
    await registrarLogAuditoria({
      usuario_nome: 'SISTEMA (WHATSAPP)',
      acao: `PONTO COM MAIS DE ${MAX_MARCACOES_DIA} BATIDAS: ${funcionarioNome} em ${dataReferencia} (${dia.quantidade}) — só as ${MAX_MARCACOES_DIA} primeiras entraram no relatório; desconsidere a que sobra no Ledger`,
      setor: 'RECURSOS HUMANOS / PONTO WHATSAPP',
    });
  }

  await db.from('folha_ponto_diaria').delete()
    .eq('funcionario_nome', funcionarioNome)
    .eq('data_registro', dataReferencia)
    .eq('origem', 'WHATSAPP');

  await db.from('folha_ponto_diaria').insert({
    funcionario_nome: funcionarioNome,
    empresa_id: await empresaIdDoFuncionario(db, funcionarioNome),
    data_registro: dataReferencia,
    entrada_1: e1, saida_1: s1, entrada_2: e2, saida_2: s2,
    minutos_trabalhados: minutosTrabalhados,
    origem: 'WHATSAPP',
  });
  return true;
}

interface DadosConfirmacaoBatida {
  funcionario_nome: string;
  celular: string;
  data_hora_proposta: string;
  // Normalmente a batida pertence ao dia calendário do próprio horário. Mas
  // numa batida de madrugada que fecha um turno noturno (ver
  // iniciarFluxoConfirmarBatida), ela é gravada sob a data de ontem mesmo com
  // o timestamp real caindo hoje — por isso o dia é decidido explicitamente
  // em vez de sempre derivado de data_hora_proposta.
  data_referencia: string;
}

// Grava a batida no ledger e devolve qual batida do dia ela é (1ª, 2ª...).
// O tipo_batida gravado é só a posição dela no dia quando chegou (a coluna é
// obrigatória); entrada/saída sai da ordem dos horários na consolidação.
async function confirmarBatida(db: Db, dados: DadosConfirmacaoBatida, messageId: string | null, payloadBruto: unknown): Promise<{ nsr: number; data_hora_batida: string; posicao: number }> {
  const antes = await carregarMarcacoesDia(db, dados.funcionario_nome, dados.data_referencia);
  const quando = new Date(dados.data_hora_proposta).getTime();
  const posicao = antes.filter(m => m.quando.getTime() <= quando).length; // 0 = 1ª do dia

  const { data, error } = await db.from('folha_ponto_whatsapp_registros').insert({
    funcionario_nome: dados.funcionario_nome,
    empresa_id: await empresaIdDoFuncionario(db, dados.funcionario_nome),
    celular: dados.celular,
    tipo_batida: rotuloPorPosicao(posicao),
    data_referencia: dados.data_referencia,
    data_hora_batida: dados.data_hora_proposta,
    zapi_message_id: messageId,
    payload_bruto: payloadBruto ?? null,
  }).select('nsr, data_hora_batida').single();

  if (error) throw new Error(`Falha ao gravar a batida no ledger: ${error.message}`);

  await consolidarDia(db, dados.funcionario_nome, dados.data_referencia);

  return { ...(data as { nsr: number; data_hora_batida: string }), posicao: posicao + 1 };
}

// ============================================================================
// FLUXO: CONFIRMAR_BATIDA (bater ponto em tempo real — comportamento original)
// ============================================================================
// Janela de madrugada em que uma primeira batida do dia é ambígua: pode ser
// o início do turno de hoje ou o fechamento de um turno noturno que começou
// ontem (ex.: entrou 08:13 ontem, só bate de novo 01:57). Fora dessa janela,
// a primeira batida do dia é sempre tratada como início do turno de hoje.
const INICIO_JANELA_MADRUGADA_MIN = 1;   // 00:01
const FIM_JANELA_MADRUGADA_MIN = 5 * 60 + 59; // 05:59

async function iniciarFluxoConfirmarBatida(db: Db, funcionarioNome: string, celular: string, agora: Date): Promise<ResultadoPonto> {
  const dataReferencia = dataReferenciaBR(agora);
  const marcacoesHoje = await carregarMarcacoesDia(db, funcionarioNome, dataReferencia);

  const minutosAgora = timeToMinutes(horaHHMM(agora));
  const naJanelaMadrugada = minutosAgora >= INICIO_JANELA_MADRUGADA_MIN && minutosAgora <= FIM_JANELA_MADRUGADA_MIN;
  if (marcacoesHoje.length === 0 && naJanelaMadrugada) {
    await salvarPendencia(db, celular, funcionarioNome, 'CONFIRMAR_BATIDA', 'ESCOLHER_TIPO_MADRUGADA', {
      data_hora_proposta: agora.toISOString(),
    }, agora);
    return { mensagem: perguntaMadrugada(horaHHMM(agora)) };
  }

  if (marcacoesHoje.length >= MAX_MARCACOES_DIA) {
    return { mensagem: 'Todas as batidas de hoje já foram registradas. Se precisar corrigir algo, envie qualquer mensagem para ver as opções.' };
  }

  await salvarPendencia(db, celular, funcionarioNome, 'CONFIRMAR_BATIDA', 'AGUARDANDO_CONFIRMACAO', {
    data_hora_proposta: agora.toISOString(),
    data_referencia: dataReferencia,
  }, agora);

  return { mensagem: `Confirma o registro do ponto às ${horaHHMM(agora)}? Responda SIM ou NAO.` };
}

function perguntaMadrugada(hora: string): string {
  return `Essa batida das ${hora} é:
1) Começando o turno de hoje
2) Fechando o turno de ontem
Responda com o número.`;
}

// Resposta à pergunta da janela de madrugada: a batida abre o turno de hoje
// ou fecha o turno noturno de ontem? (decide o DIA; entrada/saída continua
// vindo da ordem dos horários).
async function avancarEscolherTipoMadrugada(db: Db, pendencia: PendenciaPonto, texto: string, agora: Date): Promise<ResultadoPonto> {
  const { data_hora_proposta } = pendencia.contexto;
  if (!data_hora_proposta) {
    await limparPendencia(db, pendencia.celular);
    return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
  }

  const escolha = texto.trim();
  const dataBatida = dataReferenciaBR(new Date(data_hora_proposta));
  const horaBatida = horaHHMM(new Date(data_hora_proposta));

  if (escolha === '1') {
    const hoje = await carregarMarcacoesDia(db, pendencia.funcionario_nome, dataBatida);
    if (hoje.length >= MAX_MARCACOES_DIA) {
      await limparPendencia(db, pendencia.celular);
      return { mensagem: 'Todas as batidas de hoje já foram registradas. Se precisar corrigir algo, envie qualquer mensagem para ver as opções.' };
    }
    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'CONFIRMAR_BATIDA', 'AGUARDANDO_CONFIRMACAO', {
      data_hora_proposta,
      data_referencia: dataBatida,
    }, agora);
    return { mensagem: `Confirma o registro do ponto às ${horaBatida}? Responda SIM ou NAO.` };
  }

  if (escolha === '2') {
    const ontem = subtrairDias(dataBatida, 1);
    const marcacoesOntem = await carregarMarcacoesDia(db, pendencia.funcionario_nome, ontem);
    // Turno em aberto = número ímpar de batidas (entrou e não saiu)
    if (marcacoesOntem.length % 2 === 0 || marcacoesOntem.length >= MAX_MARCACOES_DIA) {
      await limparPendencia(db, pendencia.celular);
      return { mensagem: `Não encontramos um turno em aberto em ${formatarDataBR(ontem)} pra fechar. Envie uma nova mensagem pra bater o ponto normalmente.` };
    }
    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'CONFIRMAR_BATIDA', 'AGUARDANDO_CONFIRMACAO', {
      data_hora_proposta,
      data_referencia: ontem,
    }, agora);
    return { mensagem: `Confirma o registro do ponto às ${horaBatida}, fechando o turno de ${formatarDataBR(ontem)}? Responda SIM ou NAO.` };
  }

  return { mensagem: `Não entendi. ${perguntaMadrugada(horaBatida)}` };
}

async function avancarConfirmarBatida(db: Db, pendencia: PendenciaPonto, texto: string, messageId: string | null, payloadBruto: unknown, agora: Date): Promise<ResultadoPonto> {
  if (pendencia.etapa === 'ESCOLHER_TIPO_MADRUGADA') {
    return await avancarEscolherTipoMadrugada(db, pendencia, texto, agora);
  }

  const { data_hora_proposta, data_referencia } = pendencia.contexto;
  if (!data_hora_proposta || !data_referencia) {
    await limparPendencia(db, pendencia.celular);
    return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
  }

  const resposta = normalizarResposta(texto);
  if (resposta === 'SIM') {
    const registro = await confirmarBatida(db, {
      funcionario_nome: pendencia.funcionario_nome,
      celular: pendencia.celular,
      data_hora_proposta,
      data_referencia,
    }, messageId, payloadBruto);
    await limparPendencia(db, pendencia.celular);
    const hora = horaHHMM(new Date(registro.data_hora_batida));
    const diaDaBatida = dataReferenciaBR(new Date(registro.data_hora_batida)) === data_referencia ? 'do dia' : `de ${formatarDataBR(data_referencia)}`;
    return { mensagem: `✅ Ponto registrado às ${hora} (${registro.posicao}ª batida ${diaDaBatida}) — NSR ${registro.nsr}.` };
  }
  if (resposta === 'NAO') {
    await limparPendencia(db, pendencia.celular);
    return { mensagem: 'Ok, registro cancelado. Envie uma nova mensagem quando quiser bater o ponto.' };
  }
  return { mensagem: `Confirma o registro do ponto às ${horaHHMM(new Date(data_hora_proposta))}? Responda SIM ou NAO.` };
}

// ============================================================================
// FLUXO: JUSTIFICAR (bateu só uma parte do ponto, esqueceu uma batida)
// ============================================================================
async function iniciarFluxoJustificar(db: Db, funcionarioNome: string, celular: string, agora: Date): Promise<ResultadoPonto> {
  const itens = diasParaMenu(agora);
  await salvarPendencia(db, celular, funcionarioNome, 'JUSTIFICAR', 'ESCOLHER_DIA', {}, agora);
  return { mensagem: `Para qual dia é a justificativa? Responda com o número:\n${montarMenuDias(itens)}\n\nOu envie CANCELAR para desistir.` };
}

const PERGUNTA_HORARIO = 'A que horas foi a batida que você esqueceu? Responda no formato HH:MM (ex: 08:15).';

function perguntaDiaSeguinte(horario: string, dataReferencia: string): string {
  return `Essa batida das ${horario} foi:\n1) Na madrugada do próprio dia ${formatarDataBR(dataReferencia)}\n2) Na madrugada seguinte (${formatarDataBR(somarDiasIso(dataReferencia, 1))}), fechando o turno de ${formatarDataBR(dataReferencia)}\nResponda com o número.`;
}

// Confere o horário informado contra o dia: não pode repetir uma batida que
// já existe nem passar de 4 batidas (contando os pedidos ainda pendentes).
async function validarHorarioJustificado(db: Db, funcionarioNome: string, dataReferencia: string, horario: string, diaSeguinte: boolean): Promise<string | null> {
  const marcacoes = await carregarMarcacoesDia(db, funcionarioNome, dataReferencia);
  const pendentes = await solicitacoesPendentesDoDia(db, funcionarioNome, dataReferencia);
  if (marcacoes.length + pendentes >= MAX_MARCACOES_DIA) {
    return `O dia ${formatarDataBR(dataReferencia)} já tem ${MAX_MARCACOES_DIA} batidas (contando pedidos em análise). Se alguma está errada, fale com o RH.`;
  }
  const alvo = timestampBR(diaSeguinte ? somarDiasIso(dataReferencia, 1) : dataReferencia, horario);
  if (marcacoes.some(m => m.quando.toISOString() === alvo)) {
    return `Já existe uma batida às ${horario} em ${formatarDataBR(dataReferencia)}. Informe o horário da batida que ficou faltando.`;
  }
  return null;
}

async function avancarJustificar(db: Db, pendencia: PendenciaPonto, texto: string, agora: Date): Promise<ResultadoPonto> {
  const contexto = pendencia.contexto;

  if (pendencia.etapa === 'ESCOLHER_DIA') {
    const itens = diasParaMenu(agora);
    const escolha = itens.find(it => String(it.indice) === texto.trim());
    if (!escolha) {
      return { mensagem: `Não entendi. Responda com o número do dia:\n${montarMenuDias(itens)}` };
    }

    const marcacoes = await carregarMarcacoesDia(db, pendencia.funcionario_nome, escolha.dataIso);
    if (marcacoes.length >= MAX_MARCACOES_DIA) {
      await limparPendencia(db, pendencia.celular);
      return { mensagem: `O dia ${escolha.rotulo} já está com as ${MAX_MARCACOES_DIA} batidas completas. Nada para justificar.` };
    }

    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'JUSTIFICAR', 'INFORMAR_HORARIO', { data_referencia: escolha.dataIso }, agora);
    const jaTem = marcacoes.length
      ? `Batidas de ${escolha.rotulo}: ${listarHorarios(marcacoes, escolha.dataIso)}.`
      : `Nenhuma batida em ${escolha.rotulo}. (Se faltou o dia todo, envie CANCELAR e use a opção 3) Abonar o dia.)`;
    return { mensagem: `${jaTem}\n${PERGUNTA_HORARIO}` };
  }

  // Conversa que estava no meio quando o bot mudou (escolha do tipo de batida
  // não existe mais): segue direto pro horário.
  if (pendencia.etapa === 'ESCOLHER_BATIDA') {
    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'JUSTIFICAR', 'INFORMAR_HORARIO', { data_referencia: contexto.data_referencia }, agora);
    return { mensagem: PERGUNTA_HORARIO };
  }

  if (pendencia.etapa === 'INFORMAR_HORARIO') {
    const horario = extrairHorario(texto);
    const dataRef = contexto.data_referencia;
    if (!dataRef) { await limparPendencia(db, pendencia.celular); return { mensagem: montarMenuInicial() }; }

    // Conversa aberta pelo lembrete automático ("não bateu a saída ontem,
    // deseja justificar?"): o dia já vem pronto e não pede motivo — só o
    // horário. Aceita SIM/NÃO ou o horário direto. Qualquer outra coisa
    // (ex.: "oi" pra bater o ponto de hoje) descarta o lembrete e segue o
    // atendimento normal, pra não prender o funcionário.
    if (contexto.origem === 'LEMBRETE' && !horario) {
      const t = texto.trim().toUpperCase();
      const faltante = contexto.batida_faltante || (contexto.tipo_batida?.startsWith('ENTRADA') ? 'entrada' : 'saída');
      if (['SIM', 'S', 'QUERO', 'OK'].includes(t)) {
        return { mensagem: `A que horas foi a ${faltante} de ${formatarDataBR(dataRef)}? Responda no formato HH:MM (ex: 18:00).` };
      }
      if (['NAO', 'NÃO', 'N', 'CANCELAR'].includes(t)) {
        await limparPendencia(db, pendencia.celular);
        return { mensagem: 'Ok! Se mudar de ideia, use a opção 2) Justificar batida esquecida no menu.' };
      }
      await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'MENU_INICIAL', 'ESCOLHER_OPCAO', {}, agora);
      return { mensagem: montarMenuInicial() };
    }

    if (!horario) {
      return { mensagem: 'Não entendi o horário. Responda no formato HH:MM (ex: 08:15).' };
    }

    // Madrugada: pergunta se foi no próprio dia ou já no dia seguinte
    // (fechando um turno noturno) — sem isso, 01:30 viraria a 1ª batida do dia.
    if (horario < FIM_MADRUGADA) {
      await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'JUSTIFICAR', 'CONFIRMAR_MADRUGADA', { ...contexto, horario }, agora);
      return { mensagem: perguntaDiaSeguinte(horario, dataRef) };
    }

    return await seguirComHorario(db, pendencia, { ...contexto, horario, dia_seguinte: false }, agora);
  }

  if (pendencia.etapa === 'CONFIRMAR_MADRUGADA') {
    const { data_referencia: dataRef, horario } = contexto;
    if (!dataRef || !horario) { await limparPendencia(db, pendencia.celular); return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' }; }
    const escolha = texto.trim();
    if (escolha !== '1' && escolha !== '2') {
      return { mensagem: `Não entendi. ${perguntaDiaSeguinte(horario, dataRef)}` };
    }
    return await seguirComHorario(db, pendencia, { ...contexto, dia_seguinte: escolha === '2' }, agora);
  }

  if (pendencia.etapa === 'INFORMAR_MOTIVO') {
    const motivo = texto.trim();
    if (!motivo) {
      return { mensagem: 'Preciso de um motivo, mesmo que curto. Pode escrever?' };
    }

    const { data_referencia: dataReferencia, horario } = contexto;
    if (!dataReferencia || !horario) {
      await limparPendencia(db, pendencia.celular);
      return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
    }

    return await criarSolicitacaoJustificativa(db, pendencia, dataReferencia, horario, !!contexto.dia_seguinte, motivo);
  }

  await limparPendencia(db, pendencia.celular);
  return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
}

// Horário (e dia) decididos: confere contra o dia e pede o motivo — ou, se a
// conversa veio do lembrete automático, já envia sem motivo.
async function seguirComHorario(db: Db, pendencia: PendenciaPonto, contexto: Contexto, agora: Date): Promise<ResultadoPonto> {
  const { data_referencia: dataRef, horario } = contexto;
  if (!dataRef || !horario) { await limparPendencia(db, pendencia.celular); return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' }; }

  const erro = await validarHorarioJustificado(db, pendencia.funcionario_nome, dataRef, horario, !!contexto.dia_seguinte);
  if (erro) {
    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'JUSTIFICAR', 'INFORMAR_HORARIO', { ...contexto, horario: undefined, dia_seguinte: undefined }, agora);
    return { mensagem: erro };
  }

  if (contexto.origem === 'LEMBRETE') {
    return await criarSolicitacaoJustificativa(db, pendencia, dataRef, horario, !!contexto.dia_seguinte, 'Batida esquecida — informada pelo lembrete automático do WhatsApp');
  }
  await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'JUSTIFICAR', 'INFORMAR_MOTIVO', contexto, agora);
  return { mensagem: 'Qual o motivo? (ex: esqueci de bater, celular sem internet)' };
}

// Fim do JUSTIFICAR (manual ou vindo do lembrete): cria a solicitação PENDENTE
// pro RH aprovar — o funcionário nunca aprova a própria exceção. A
// solicitação é só "incluir uma batida às HH:MM" (tipo_batida vazio): se é
// entrada ou saída sai da ordem dos horários depois de aprovada.
async function criarSolicitacaoJustificativa(db: Db, pendencia: PendenciaPonto, dataReferencia: string, horario: string, diaSeguinte: boolean, motivo: string): Promise<ResultadoPonto> {
  const jaExiste = await existeSolicitacaoPendente(db, pendencia.funcionario_nome, dataReferencia, 'JUSTIFICATIVA_BATIDA', horario);
  await limparPendencia(db, pendencia.celular);
  if (jaExiste) {
    return { mensagem: `Você já tem uma solicitação pendente para a batida das ${horario} nesse dia. Aguarde o RH analisar.` };
  }

  const { error } = await db.from('folha_ponto_whatsapp_solicitacoes').insert({
    tipo: 'JUSTIFICATIVA_BATIDA',
    funcionario_nome: pendencia.funcionario_nome,
    empresa_id: await empresaIdDoFuncionario(db, pendencia.funcionario_nome),
    celular: pendencia.celular,
    data_referencia: dataReferencia,
    tipo_batida: null,
    horario_solicitado: horario,
    dia_seguinte: diaSeguinte,
    motivo,
  });
  if (error) throw new Error(`Falha ao gravar a solicitação: ${error.message}`);

  const quando = `${horario}${diaSeguinte ? ' (madrugada seguinte)' : ''}`;
  await registrarLogAuditoria({
    usuario_nome: 'SISTEMA (WHATSAPP)',
    acao: `SOLICITAÇÃO DE JUSTIFICATIVA: ${pendencia.funcionario_nome} — incluir batida às ${quando} em ${dataReferencia}`,
    setor: 'RECURSOS HUMANOS / PONTO WHATSAPP',
  });

  // Avisa quem tem a aba Ponto no app — falha aqui não pode derrubar a
  // confirmação pro funcionário, por isso o try/catch isolado.
  try {
    await notificarPush('/mobile/ponto', 'Nova justificativa de ponto', `${pendencia.funcionario_nome} pediu a inclusão de uma batida às ${quando} em ${formatarDataBR(dataReferencia)}.`, { tipo: 'ponto' });
  } catch (e) {
    console.error('Falha ao notificar aprovadores sobre nova justificativa:', e);
  }

  return { mensagem: `✅ Solicitação enviada ao RH: batida às ${quando} em ${formatarDataBR(dataReferencia)}. Você será avisado quando for analisada.` };
}

// Bucket privado já usado para documentos de funcionário (RH → Documentos) —
// reaproveitado aqui para atestados anexados via WhatsApp. Nunca fica
// público: a visualização é sempre por signed URL, gerada sob demanda
// (ver urlAnexoSolicitacaoAction em actions-ponto-whatsapp.ts).
const BUCKET_DOCUMENTOS_FUNCIONARIO = 'documentos-funcionarios';

const REGEX_DIACRITICOS = new RegExp('[' + String.fromCodePoint(0x300) + '-' + String.fromCodePoint(0x36f) + ']', 'g');

function slugTexto(s: string): string {
  return s.normalize('NFD').replace(REGEX_DIACRITICOS, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
}

const RESPOSTAS_SEM_ANEXO = ['SEM ANEXO', 'SEMANEXO', 'SEM', 'PULAR', 'NAO', 'NÃO', 'N'];

// Baixa o anexo (foto/PDF) da URL temporária do provedor (Z-API ou Meta) e
// sobe para o Storage privado do funcionário — a URL expira, então precisa
// virar arquivo nosso na hora que chega.
async function salvarAnexoAbono(db: Db, funcionarioNome: string, anexo: AnexoWhatsApp): Promise<{ path: string; nome: string }> {
  const resposta = await fetch(anexo.url, anexo.authHeader ? { headers: { Authorization: anexo.authHeader } } : undefined);
  if (!resposta.ok) throw new Error(`Falha ao baixar o anexo (HTTP ${resposta.status}).`);
  const bytes = Buffer.from(await resposta.arrayBuffer());

  const extensao = (anexo.nomeArquivo.split('.').pop() || 'bin').toLowerCase();
  const nomeBase = slugTexto(anexo.nomeArquivo.replace(/\.[^.]+$/, '')) || 'anexo';
  const path = `${slugTexto(funcionarioNome)}/atestados-whatsapp/${Date.now()}-${nomeBase}.${extensao}`;

  const { error } = await db.storage.from(BUCKET_DOCUMENTOS_FUNCIONARIO).upload(path, bytes, {
    contentType: anexo.mimeType || 'application/octet-stream',
    upsert: false,
  });
  if (error) throw new Error(`Falha ao salvar o anexo: ${error.message}`);

  return { path, nome: anexo.nomeArquivo };
}

// ============================================================================
// FLUXO: ABONAR (dia inteiro sem bater ponto — atestado, falta justificada etc.)
// ============================================================================
async function iniciarFluxoAbonar(db: Db, funcionarioNome: string, celular: string, agora: Date): Promise<ResultadoPonto> {
  const itens = diasParaMenu(agora);
  await salvarPendencia(db, celular, funcionarioNome, 'ABONAR', 'ESCOLHER_DIA', {}, agora);
  return { mensagem: `Para qual dia é o abono? Responda com o número:\n${montarMenuDias(itens)}\n\nOu envie CANCELAR para desistir.` };
}

async function avancarAbonar(db: Db, pendencia: PendenciaPonto, texto: string, agora: Date, anexo: AnexoWhatsApp | null): Promise<ResultadoPonto> {
  const contexto = pendencia.contexto;

  if (pendencia.etapa === 'ESCOLHER_DIA') {
    const itens = diasParaMenu(agora);
    const escolha = itens.find(it => String(it.indice) === texto.trim());
    if (!escolha) {
      return { mensagem: `Não entendi. Responda com o número do dia:\n${montarMenuDias(itens)}` };
    }
    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'ABONAR', 'INFORMAR_MOTIVO', { data_referencia: escolha.dataIso }, agora);
    return { mensagem: `Qual o motivo do abono em ${escolha.rotulo}? (ex: atestado médico, falta justificada)` };
  }

  if (pendencia.etapa === 'INFORMAR_MOTIVO') {
    // Conversa aberta pelo lembrete "não registrou ponto ontem": até o
    // funcionário responder ABONAR, nada que ele escreva vira motivo (um "oi"
    // pra bater o ponto de hoje não pode virar pedido de abono). Outra
    // resposta descarta o lembrete e segue o atendimento normal.
    if (contexto.origem === 'LEMBRETE' && !contexto.confirmado) {
      const t = texto.trim().toUpperCase();
      if (['ABONAR', 'SIM', 'S', 'QUERO'].includes(t)) {
        await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'ABONAR', 'INFORMAR_MOTIVO', { ...contexto, confirmado: true }, agora);
        return { mensagem: `Qual o motivo da ausência em ${formatarDataBR(contexto.data_referencia || '')}? (ex: atestado médico, falta justificada)` };
      }
      if (['NAO', 'NÃO', 'N', 'CANCELAR'].includes(t)) {
        await limparPendencia(db, pendencia.celular);
        return { mensagem: 'Ok! Se precisar, use a opção 3) Abonar o dia no menu.' };
      }
      await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'MENU_INICIAL', 'ESCOLHER_OPCAO', {}, agora);
      return { mensagem: montarMenuInicial() };
    }

    const motivo = texto.trim();
    if (!motivo) {
      return { mensagem: 'Preciso de um motivo, mesmo que curto. Pode escrever?' };
    }
    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'ABONAR', 'ANEXAR_ATESTADO', { ...contexto, motivo }, agora);
    return { mensagem: 'Se tiver atestado ou outro documento, envie a foto ou o PDF agora. Ou responda SEM ANEXO para continuar sem.' };
  }

  if (pendencia.etapa === 'ANEXAR_ATESTADO') {
    const dataReferencia = contexto.data_referencia;
    const motivo = contexto.motivo;
    if (!dataReferencia || !motivo) {
      await limparPendencia(db, pendencia.celular);
      return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
    }

    let anexoSalvo: { path: string; nome: string } | null = null;
    if (anexo) {
      try {
        anexoSalvo = await salvarAnexoAbono(db, pendencia.funcionario_nome, anexo);
      } catch {
        return { mensagem: 'Não consegui salvar o arquivo enviado. Tente reenviar a foto/PDF, ou responda SEM ANEXO para continuar sem.' };
      }
    } else if (!RESPOSTAS_SEM_ANEXO.includes(texto.trim().toUpperCase())) {
      return { mensagem: 'Não entendi. Envie a foto/PDF do atestado, ou responda SEM ANEXO para continuar sem.' };
    }

    const jaExiste = await existeSolicitacaoPendente(db, pendencia.funcionario_nome, dataReferencia, 'ABONO_DIA', null);
    await limparPendencia(db, pendencia.celular);
    if (jaExiste) {
      return { mensagem: 'Você já tem uma solicitação de abono pendente para esse dia. Aguarde o RH analisar.' };
    }

    await db.from('folha_ponto_whatsapp_solicitacoes').insert({
      tipo: 'ABONO_DIA',
      funcionario_nome: pendencia.funcionario_nome,
      empresa_id: await empresaIdDoFuncionario(db, pendencia.funcionario_nome),
      celular: pendencia.celular,
      data_referencia: dataReferencia,
      dia_todo: true,
      motivo,
      anexo_path: anexoSalvo?.path || null,
      anexo_nome: anexoSalvo?.nome || null,
    });

    await registrarLogAuditoria({
      usuario_nome: 'SISTEMA (WHATSAPP)',
      acao: `SOLICITAÇÃO DE ABONO: ${pendencia.funcionario_nome} — ${dataReferencia}${anexoSalvo ? ' (com anexo)' : ''}`,
      setor: 'RECURSOS HUMANOS / PONTO WHATSAPP',
    });

    try {
      await notificarPush('/mobile/ponto', 'Nova solicitação de abono', `${pendencia.funcionario_nome} pediu abono em ${formatarDataBR(dataReferencia)}.`, { tipo: 'ponto' });
    } catch (e) {
      console.error('Falha ao notificar aprovadores sobre novo abono:', e);
    }

    return { mensagem: `✅ Solicitação de abono enviada ao RH para ${formatarDataBR(dataReferencia)}${anexoSalvo ? ' (com anexo)' : ''}. Você será avisado quando for analisada.` };
  }

  await limparPendencia(db, pendencia.celular);
  return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
}

// ============================================================================
// FLUXO: FOLGAR (solicitar folga — data específica ou período, sem anexo)
// ============================================================================
async function iniciarFluxoFolgar(db: Db, funcionarioNome: string, celular: string, agora: Date): Promise<ResultadoPonto> {
  await salvarPendencia(db, celular, funcionarioNome, 'FOLGAR', 'INFORMAR_DATA', {}, agora);
  return { mensagem: 'Para qual data você quer folgar? Responda no formato DD/MM/AAAA (ex: 20/08/2026) ou um período (ex: 20/08/2026 a 22/08/2026).\n\nOu envie CANCELAR para desistir.' };
}

async function avancarFolgar(db: Db, pendencia: PendenciaPonto, texto: string, agora: Date): Promise<ResultadoPonto> {
  const contexto = pendencia.contexto;

  if (pendencia.etapa === 'INFORMAR_DATA') {
    const resultado = parsePeriodoFolga(texto, agora);
    if (!resultado.ok) {
      const mensagens: Record<typeof resultado.erro, string> = {
        FORMATO: 'Não entendi a data. Responda no formato DD/MM/AAAA (ex: 20/08/2026) ou um período (ex: 20/08/2026 a 22/08/2026).',
        PASSADO: 'A data não pode ser no passado. Informe uma data a partir de hoje.',
        ORDEM: 'A data final do período não pode ser antes da data inicial.',
        PERIODO_LONGO: `O período não pode passar de ${MAX_DIAS_PERIODO_FOLGA} dias corridos. Se precisar de mais tempo, fale com o RH.`,
      };
      return { mensagem: mensagens[resultado.erro] };
    }

    await salvarPendencia(db, pendencia.celular, pendencia.funcionario_nome, 'FOLGAR', 'INFORMAR_MOTIVO', {
      data_referencia: resultado.periodo.inicio,
      data_referencia_fim: resultado.periodo.fim,
    }, agora);
    return { mensagem: `Qual o motivo da folga em ${formatarPeriodoBR(resultado.periodo.inicio, resultado.periodo.fim)}?` };
  }

  if (pendencia.etapa === 'INFORMAR_MOTIVO') {
    const motivo = texto.trim();
    if (!motivo) {
      return { mensagem: 'Preciso de um motivo, mesmo que curto. Pode escrever?' };
    }

    const { data_referencia: dataReferencia, data_referencia_fim: dataReferenciaFim } = contexto;
    if (!dataReferencia || !dataReferenciaFim) {
      await limparPendencia(db, pendencia.celular);
      return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
    }

    const jaExiste = await existeSolicitacaoPendente(db, pendencia.funcionario_nome, dataReferencia, 'FOLGA_DIA', null);
    await limparPendencia(db, pendencia.celular);
    if (jaExiste) {
      return { mensagem: 'Você já tem uma solicitação de folga pendente começando nessa data. Aguarde o RH ou seu gestor analisar.' };
    }

    await db.from('folha_ponto_whatsapp_solicitacoes').insert({
      tipo: 'FOLGA_DIA',
      funcionario_nome: pendencia.funcionario_nome,
      empresa_id: await empresaIdDoFuncionario(db, pendencia.funcionario_nome),
      celular: pendencia.celular,
      data_referencia: dataReferencia,
      data_referencia_fim: dataReferenciaFim,
      dia_todo: true,
      motivo,
    });

    await registrarLogAuditoria({
      usuario_nome: 'SISTEMA (WHATSAPP)',
      acao: `SOLICITAÇÃO DE FOLGA: ${pendencia.funcionario_nome} — ${formatarPeriodoBR(dataReferencia, dataReferenciaFim)}`,
      setor: 'RECURSOS HUMANOS / PONTO WHATSAPP',
    });

    // Avisa os gestores operacionais (automação cadastrada em
    // /admin/parametros/agendamentos com evento de sistema "Solicitação de
    // folga") — falha aqui não pode derrubar a confirmação pro funcionário,
    // por isso o try/catch isolado.
    try {
      await dispararAutomacoesPorEventoWhatsApp('SOLICITACAO_FOLGA', {
        solicitante: pendencia.funcionario_nome,
        periodo: formatarPeriodoBR(dataReferencia, dataReferenciaFim),
        motivo,
      });
    } catch (e) {
      console.error('Falha ao notificar gestores sobre nova solicitação de folga:', e);
    }

    try {
      await notificarPush('/mobile/ponto', 'Nova solicitação de folga', `${pendencia.funcionario_nome} pediu folga em ${formatarPeriodoBR(dataReferencia, dataReferenciaFim)}.`, { tipo: 'ponto' });
    } catch (e) {
      console.error('Falha ao notificar aprovadores sobre nova folga:', e);
    }

    return { mensagem: `✅ Solicitação de folga enviada para aprovação: ${formatarPeriodoBR(dataReferencia, dataReferenciaFim)}. Você será avisado quando for analisada.` };
  }

  await limparPendencia(db, pendencia.celular);
  return { mensagem: 'Ocorreu um erro no fluxo. Envie qualquer mensagem para recomeçar.' };
}

// ============================================================================
// FLUXO: MENU_INICIAL (toda primeira mensagem do funcionário cai aqui)
// ============================================================================
async function avancarMenuInicial(db: Db, pendencia: PendenciaPonto, texto: string, agora: Date): Promise<ResultadoPonto> {
  const escolha = texto.trim().toUpperCase();
  if (['1', 'PONTO', 'REGISTRAR PONTO'].includes(escolha)) {
    return await iniciarFluxoConfirmarBatida(db, pendencia.funcionario_nome, pendencia.celular, agora);
  }
  if (['2', 'JUSTIFICAR'].includes(escolha)) {
    return await iniciarFluxoJustificar(db, pendencia.funcionario_nome, pendencia.celular, agora);
  }
  if (['3', 'ABONAR'].includes(escolha)) {
    return await iniciarFluxoAbonar(db, pendencia.funcionario_nome, pendencia.celular, agora);
  }
  if (['4', 'FOLGA', 'FOLGAR'].includes(escolha)) {
    return await iniciarFluxoFolgar(db, pendencia.funcionario_nome, pendencia.celular, agora);
  }
  return { mensagem: `Não entendi. Responda só com o número:\n${montarMenuInicial()}` };
}

// ============================================================================
// ROTEADOR PRINCIPAL — chamado pelo webhook (app/api/webhooks/zapi-ponto)
// ============================================================================
export async function processarMensagemPontoWhatsApp(payload: {
  telefone: string;
  texto: string;
  messageId: string | null;
  anexo?: AnexoWhatsApp | null;
  payloadBruto?: unknown;
}): Promise<ResultadoPonto | null> {
  const texto = (payload.texto || '').trim();

  const db = supabaseAdmin();

  // Registra que este número acabou de falar com a gente — é o que abre a
  // janela de 24h de atendimento da Meta (ver janelaAbertaParaCelular em
  // app/lib/whatsapp.ts), usada pelas notificações de aprovação/rejeição de
  // ponto pra saber se pode mandar texto livre ou precisa de um Message
  // Template aprovado. O client do Supabase não lança exceção em erro (só
  // devolve `{ error }`), então isso nunca interrompe o fluxo de ponto.
  await db.from('folha_whatsapp_janela').upsert({ celular: payload.telefone, ultima_mensagem_em: new Date().toISOString() });

  const funcionario = await buscarFuncionarioPorCelular(db, payload.telefone);
  if (!funcionario) {
    await registrarLogAuditoria({
      usuario_nome: 'SISTEMA (WHATSAPP)',
      acao: `TENTATIVA DE PONTO DE NÚMERO NÃO HABILITADO: ${payload.telefone}`,
      setor: 'RECURSOS HUMANOS / PONTO WHATSAPP',
    });
    return { mensagem: 'Não localizamos seu número no cadastro de ponto via WhatsApp. Fale com o RH.' };
  }

  const agora = new Date();
  const pendencia = await buscarPendenciaValida(db, payload.telefone, agora, funcionario.nome_completo);

  if (pendencia) {
    if (texto.toUpperCase() === 'CANCELAR' && (pendencia.fluxo === 'JUSTIFICAR' || pendencia.fluxo === 'ABONAR' || pendencia.fluxo === 'FOLGAR')) {
      await limparPendencia(db, payload.telefone);
      return { mensagem: 'Ok, solicitação cancelada.' };
    }
    if (pendencia.fluxo === 'MENU_INICIAL') {
      return await avancarMenuInicial(db, pendencia, texto, agora);
    }
    if (pendencia.fluxo === 'CONFIRMAR_BATIDA') {
      return await avancarConfirmarBatida(db, pendencia, texto, payload.messageId, payload.payloadBruto, agora);
    }
    if (pendencia.fluxo === 'JUSTIFICAR') {
      return await avancarJustificar(db, pendencia, texto, agora);
    }
    if (pendencia.fluxo === 'FOLGAR') {
      return await avancarFolgar(db, pendencia, texto, agora);
    }
    return await avancarAbonar(db, pendencia, texto, agora, payload.anexo ?? null);
  }

  // Toda primeira mensagem (sem pendência ativa) mostra o menu de opções —
  // o funcionário responde só com o número (1/2/3) na próxima mensagem.
  await salvarPendencia(db, payload.telefone, funcionario.nome_completo, 'MENU_INICIAL', 'ESCOLHER_OPCAO', {}, agora);
  return { mensagem: montarMenuInicial() };
}
