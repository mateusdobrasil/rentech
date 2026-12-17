// app/lib/rodizioSP.ts
// Rodízio municipal de veículos de São Paulo, usado no checklist de saída da
// frota: ao escolher o veículo, o motorista vê se a placa está no rodízio hoje
// e registra a ciência (fora do horário) ou a responsabilidade/autorização do
// gestor (no horário proibido).
//
// Regra (CET/SMT): segunda a sexta, das 7h às 10h e das 17h às 20h, no centro
// expandido, pelo último dígito da placa:
//   segunda 1 e 2 · terça 3 e 4 · quarta 5 e 6 · quinta 7 e 8 · sexta 9 e 0.
// Não vale em feriado (folha_feriados) nem nas suspensões cadastradas em
// frota_rodizio_suspensoes (ex.: fim de ano 21/12/2026–08/01/2027, que é só
// para carros — o rodízio de caminhões continua). Moto não entra no rodízio.
import type { supabaseAdmin } from './supabase';

type Db = ReturnType<typeof supabaseAdmin>;

export type OpcaoRodizio = 'FORA_HORARIO' | 'RESPONSABILIDADE' | 'AUTORIZADO_GESTOR';
export const OPCOES_RODIZIO: OpcaoRodizio[] = ['FORA_HORARIO', 'RESPONSABILIDADE', 'AUTORIZADO_GESTOR'];
export const ROTULO_OPCAO_RODIZIO: Record<OpcaoRodizio, string> = {
  FORA_HORARIO: 'Ciente — vai circular fora do horário do rodízio',
  RESPONSABILIDADE: 'Vai circular no horário proibido — motorista assumiu a responsabilidade',
  AUTORIZADO_GESTOR: 'Vai circular no horário proibido — autorizado por gestor',
};
export const HORARIO_RODIZIO = '7h às 10h e 17h às 20h';

const FINAIS_POR_DIA: Record<number, [number, number]> = { 1: [1, 2], 2: [3, 4], 3: [5, 6], 4: [7, 8], 5: [9, 0] };
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const JANELAS_MIN: [number, number][] = [[7 * 60, 10 * 60], [17 * 60, 20 * 60]];

export interface AvaliacaoRodizio {
  aplica: boolean;              // placa no rodízio hoje
  final: number | null;         // último dígito da placa
  diaSemana: string;
  caminhao: boolean;
  horarioProibidoAgora: boolean; // agora está dentro de uma janela do rodízio
  motivo: string;               // explicação curta (aplica ou não)
}

export function finalDaPlaca(placa: string | null | undefined): number | null {
  const m = String(placa || '').replace(/[^A-Za-z0-9]/g, '').match(/(\d)$/);
  return m ? Number(m[1]) : null;
}

const ehCaminhao = (tipo: string | null | undefined) => /CAMINH/i.test(tipo || '');
const ehMoto = (tipo: string | null | undefined) => /MOTO/i.test(tipo || '');

// Data/hora atual em Brasília (o servidor roda em UTC).
export function agoraBrasilia(base = new Date()): { dataIso: string; diaSemana: number; minutos: number } {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(base);
  const p = (t: string) => partes.find(x => x.type === t)?.value || '';
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { dataIso: `${p('year')}-${p('month')}-${p('day')}`, diaSemana: dias[p('weekday')] ?? 0, minutos: Number(p('hour')) * 60 + Number(p('minute')) };
}

export function avaliarRodizio(p: {
  placa: string | null; tipo: string | null; diaSemana: number; minutos: number;
  feriado: string | null; suspensao: { descricao: string | null; inclui_caminhoes: boolean } | null;
}): AvaliacaoRodizio {
  const final = finalDaPlaca(p.placa);
  const caminhao = ehCaminhao(p.tipo);
  const diaSemana = DIAS[p.diaSemana];
  const base = { final, diaSemana, caminhao, horarioProibidoAgora: false };
  if (ehMoto(p.tipo)) return { ...base, aplica: false, motivo: 'Moto não entra no rodízio.' };
  if (final === null) return { ...base, aplica: false, motivo: 'Placa sem dígito final.' };
  const finais = FINAIS_POR_DIA[p.diaSemana];
  if (!finais) return { ...base, aplica: false, motivo: 'Sem rodízio no fim de semana.' };
  if (p.feriado) return { ...base, aplica: false, motivo: `Feriado (${p.feriado}) — sem rodízio.` };
  if (p.suspensao && (!caminhao || p.suspensao.inclui_caminhoes)) {
    return { ...base, aplica: false, motivo: `Rodízio suspenso${p.suspensao.descricao ? ` (${p.suspensao.descricao})` : ''}.` };
  }
  if (!finais.includes(final)) return { ...base, aplica: false, motivo: `Final ${final} não está no rodízio de ${diaSemana}.` };
  const horarioProibidoAgora = JANELAS_MIN.some(([a, b]) => p.minutos >= a && p.minutos < b);
  return {
    ...base, aplica: true, horarioProibidoAgora,
    motivo: `Placa final ${final} está no rodízio de ${diaSemana}: proibido circular no centro expandido de São Paulo das ${HORARIO_RODIZIO}.`,
  };
}

// Avalia o rodízio de HOJE para uma lista de veículos (feriados e suspensões
// do banco). Tolerante: sem a tabela de suspensões, considera que não há.
export async function rodizioHojeParaVeiculos(
  db: Db, veiculos: { id: string; placa: string | null; tipo: string | null; empresa_id?: number | null }[],
): Promise<Record<string, AvaliacaoRodizio>> {
  const agora = agoraBrasilia();
  const [{ data: feriados }, { data: suspensoes }, { data: empresas }] = await Promise.all([
    db.from('folha_feriados').select('descricao, empresa_id').eq('data_feriado', agora.dataIso),
    db.from('frota_rodizio_suspensoes').select('descricao, inclui_caminhoes')
      .lte('data_inicio', agora.dataIso).gte('data_fim', agora.dataIso),
    db.from('empresas').select('id, cidade'),
  ]);
  // O rodízio é da cidade de São Paulo: vale feriado nacional/estadual
  // (empresa_id vazio) ou municipal de empresa sediada em SP — o municipal de
  // Osasco (Alfa Light) não suspende o rodízio de SP.
  const empresasSP = new Set(((empresas || []) as { id: number; cidade: string | null }[])
    .filter(e => /^S[AÃ]O PAULO$/i.test((e.cidade || '').trim())).map(e => e.id));
  const fers = ((feriados || []) as { descricao: string | null; empresa_id: number | null }[])
    .filter(f => f.empresa_id == null || empresasSP.has(f.empresa_id));
  const susps = (suspensoes || []) as { descricao: string | null; inclui_caminhoes: boolean | null }[];
  const saida: Record<string, AvaliacaoRodizio> = {};
  for (const v of veiculos) {
    const caminhao = ehCaminhao(v.tipo);
    const feriado = fers[0];
    // Para caminhão só vale suspensão que inclua caminhões.
    const suspensao = susps.find(s => !caminhao || s.inclui_caminhoes) || null;
    saida[v.id] = avaliarRodizio({
      placa: v.placa, tipo: v.tipo, diaSemana: agora.diaSemana, minutos: agora.minutos,
      feriado: feriado ? (feriado.descricao || 'feriado') : null,
      suspensao: suspensao ? { descricao: suspensao.descricao, inclui_caminhoes: !!suspensao.inclui_caminhoes } : null,
    });
  }
  return saida;
}
