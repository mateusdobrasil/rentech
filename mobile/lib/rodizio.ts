// mobile/lib/rodizio.ts
// Rodízio municipal de São Paulo no checklist de saída — mesma regra de
// app/lib/rodizioSP.ts (web). Calculado no aparelho porque o checklist pode
// ser feito offline, dias depois da última carga da Frota: o calendário de
// feriados de SP e suspensões vem do servidor (rodizioRegras em
// GET /api/portal/checklist-veiculo) e fica em cache.
//
// Segunda a sexta, 7h–10h e 17h–20h, pelo último dígito da placa:
// seg 1-2 · ter 3-4 · qua 5-6 · qui 7-8 · sex 9-0. Moto não entra.
// Caminhão só sai do rodízio em suspensão que inclua caminhões.
import AsyncStorage from '@react-native-async-storage/async-storage';

export type OpcaoRodizio = 'FORA_HORARIO' | 'RESPONSABILIDADE' | 'AUTORIZADO_GESTOR';
export interface EscolhaRodizio { opcao: OpcaoRodizio; gestor: string | null }

export interface RegrasRodizio {
  de: string;
  ate: string;
  feriados: { data: string; descricao: string | null }[];
  suspensoes: { data_inicio: string; data_fim: string; inclui_caminhoes: boolean; descricao: string | null }[];
}

export interface AvaliacaoRodizio {
  aplica: boolean;
  final: number | null;
  diaSemana: string;
  caminhao: boolean;
  horarioProibidoAgora: boolean;
  motivo: string;
}

const CHAVE = '@rentech/frota/rodizio-regras';
const FINAIS_POR_DIA: Record<number, [number, number]> = { 1: [1, 2], 2: [3, 4], 3: [5, 6], 4: [7, 8], 5: [9, 0] };
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const JANELAS_MIN: [number, number][] = [[7 * 60, 10 * 60], [17 * 60, 20 * 60]];
export const HORARIO_RODIZIO = '7h às 10h e 17h às 20h';

export async function salvarRegrasRodizioCache(regras: RegrasRodizio | null | undefined): Promise<void> {
  if (regras) await AsyncStorage.setItem(CHAVE, JSON.stringify(regras));
}

export async function lerRegrasRodizioCache(): Promise<RegrasRodizio | null> {
  const raw = await AsyncStorage.getItem(CHAVE);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// Data/hora em Brasília; se o Intl do aparelho não suportar fuso, usa a hora local.
function agoraBrasilia(): { dataIso: string; diaSemana: number; minutos: number } {
  const base = new Date();
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(base);
    const p = (t: string) => partes.find(x => x.type === t)?.value || '';
    const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const diaSemana = dias[p('weekday')];
    const dataIso = `${p('year')}-${p('month')}-${p('day')}`;
    if (diaSemana !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(dataIso)) {
      return { dataIso, diaSemana, minutos: Number(p('hour')) * 60 + Number(p('minute')) };
    }
  } catch { /* cai na hora local */ }
  const dd = (n: number) => String(n).padStart(2, '0');
  return {
    dataIso: `${base.getFullYear()}-${dd(base.getMonth() + 1)}-${dd(base.getDate())}`,
    diaSemana: base.getDay(),
    minutos: base.getHours() * 60 + base.getMinutes(),
  };
}

export function avaliarRodizio(placa: string | null, tipo: string | null, regras: RegrasRodizio | null): AvaliacaoRodizio {
  const agora = agoraBrasilia();
  const m = String(placa || '').replace(/[^A-Za-z0-9]/g, '').match(/(\d)$/);
  const final = m ? Number(m[1]) : null;
  const caminhao = /CAMINH/i.test(tipo || '');
  const diaSemana = DIAS[agora.diaSemana];
  const base = { final, diaSemana, caminhao, horarioProibidoAgora: false };
  if (/MOTO/i.test(tipo || '')) return { ...base, aplica: false, motivo: 'Moto não entra no rodízio.' };
  if (final === null) return { ...base, aplica: false, motivo: 'Placa sem dígito final.' };
  const finais = FINAIS_POR_DIA[agora.diaSemana];
  if (!finais) return { ...base, aplica: false, motivo: 'Sem rodízio no fim de semana.' };
  const feriado = regras?.feriados.find(f => f.data === agora.dataIso);
  if (feriado) return { ...base, aplica: false, motivo: `Feriado (${feriado.descricao || 'feriado'}) — sem rodízio.` };
  const suspensao = regras?.suspensoes.find(s => s.data_inicio <= agora.dataIso && s.data_fim >= agora.dataIso && (!caminhao || s.inclui_caminhoes));
  if (suspensao) return { ...base, aplica: false, motivo: `Rodízio suspenso${suspensao.descricao ? ` (${suspensao.descricao})` : ''}.` };
  if (!finais.includes(final)) return { ...base, aplica: false, motivo: `Final ${final} não está no rodízio de ${diaSemana}.` };
  return {
    ...base, aplica: true,
    horarioProibidoAgora: JANELAS_MIN.some(([a, b]) => agora.minutos >= a && agora.minutos < b),
    motivo: `Placa final ${final} está no rodízio de ${diaSemana}: proibido circular no centro expandido de São Paulo das ${HORARIO_RODIZIO}.`,
  };
}
