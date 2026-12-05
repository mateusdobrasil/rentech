// app/lib/leituraConvencaoColetiva.ts
// Lê o PDF da Convenção Coletiva com o Claude e devolve os campos da aba
// "📜 Convenção Coletiva" (/admin/rh/parametros) para pré-preencher o
// formulário. O RH sempre confere antes de salvar (pedido do usuário,
// 2026-12-05). Mesmo padrão de app/lib/leituraNotificacaoMulta.ts.
//
// Chave: ANTHROPIC_API_KEY (cofre). Só roda no servidor.
import Anthropic from '@anthropic-ai/sdk';
import { segredo } from './cofre/segredos';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

const MODELO = 'claude-opus-5-5';
const PRECO_ENTRADA_USD_MTOK = 4;
const PRECO_SAIDA_USD_MTOK = 20;
export const custoLeituraConvencaoUsd = (entrada: number, saida: number) =>
  Math.round((entrada * PRECO_ENTRADA_USD_MTOK + saida * PRECO_SAIDA_USD_MTOK) / 1e6 * 10000) / 10000;

// Sem campos anuláveis: a API aceita no máximo 16 parâmetros com união de
// tipos no schema. Ausente = "" (texto) ou -1 (número); normalizarLeitura()
// converte para null antes de devolver.
const ConvencaoLidaSchema = z.object({
  eh_convencao: z.boolean().describe('true se o documento é uma Convenção Coletiva de Trabalho (ou Acordo Coletivo); false se for outra coisa.'),
  nome: z.string().describe('Nome curto no formato "Convenção Coletiva AAAA/AAAA" (anos da vigência). Vazio ("") se não constar.'),
  sindicato: z.string().describe('Sindicatos signatários abreviados, laboral × patronal (ex.: "SINDIEVENTOS × SINDIPROM"). Vazio ("") se não constar.'),
  vigencia_inicio: z.string().describe('Início da vigência, AAAA-MM-DD. Vazio ("") se não constar.'),
  vigencia_fim: z.string().describe('Fim da vigência, AAAA-MM-DD. Vazio ("") se não constar.'),
  reajuste_pct: z.number().describe('Percentual de reajuste salarial geral (ex.: 6 para 6%). -1 se não constar.'),
  extra_semana_pct: z.number().describe('Adicional de hora extra em dia útil, em % (ex.: 60). -1 se não constar.'),
  extra_sabado_pct: z.number().describe('Adicional de hora extra aos sábados, em %. Se a convenção não distingue sábado, use o mesmo do dia útil. -1 se não constar.'),
  extra_dom_fer_pct: z.number().describe('Adicional de hora extra em domingos e feriados (sem folga compensatória), em % (ex.: 100). -1 se não constar.'),
  ferias_inicio_restrito: z.boolean().describe('true se a convenção proíbe o início das férias em certos dias (sexta, sábado, domingo, feriado, véspera…).'),
  ferias_inicio_regra: z.string().describe('Texto curto da regra do início das férias, como está na cláusula. Vazio ("") se não constar.'),
  piso_salarial: z.number().describe('Piso salarial geral em reais. Se houver vários pisos por função, o menor geral e liste os demais em observacoes. -1 se não constar.'),
  piso_horas_mes: z.number().describe('Jornada mensal a que o piso se refere (ex.: 220). -1 se não constar.'),
  vr_minimo_dia: z.number().describe('Valor mínimo do vale-refeição/alimentação por dia trabalhado, em reais. -1 se não constar.'),
  adiantamento_min_pct: z.number().describe('Percentual mínimo do adiantamento salarial / vale quinzenal, se houver. -1 se não constar.'),
  vt_desconto_max_pct: z.number().describe('Desconto máximo do vale-transporte, em % do salário (ex.: 6). -1 se não constar.'),
  aviso_dias_base: z.number().describe('Dias base do aviso prévio (normalmente 30). -1 se não constar.'),
  aviso_dias_por_ano: z.number().describe('Dias acrescidos por ano completo de trabalho (ex.: 3). -1 se não constar.'),
  aviso_dias_max: z.number().describe('Teto total do aviso prévio em dias (ex.: 90). -1 se não constar.'),
  aviso_especial_dias: z.number().describe('Dias do aviso prévio especial (ex.: 45), se a convenção tiver. -1 se não constar.'),
  aviso_especial_idade: z.number().describe('Idade mínima para o aviso especial (ex.: 50). -1 se não constar.'),
  aviso_especial_anos_casa: z.number().describe('Anos de casa exigidos para o aviso especial — o número N de "mais de N anos" (ex.: 7). -1 se não constar.'),
  aviso_especial_soma_por_ano: z.boolean().describe('true se os dias por ano somam ao aviso especial ("sem prejuízo" da proporcionalidade); false se o especial substitui.'),
  observacoes: z.string().describe('Em português, tópicos curtos (uma linha cada, começando com "- "), com as demais regras relevantes para folha e RH: banco de horas, contribuições descontadas em folha, seguro de vida, estabilidades, abonos de falta, pisos por função, multas. Cite o número da cláusula. Vazio ("") se não constar.'),
  avisos: z.string().describe('Em português, curto: o que não foi encontrado, ficou ambíguo ou precisa de conferência humana. Vazio ("") se tudo claro.'),
});
type ConvencaoLidaBruta = z.infer<typeof ConvencaoLidaSchema>;
export type ConvencaoLida = { [K in keyof ConvencaoLidaBruta]: ConvencaoLidaBruta[K] extends boolean ? boolean : ConvencaoLidaBruta[K] | null };

function normalizarLeitura(b: ConvencaoLidaBruta): ConvencaoLida {
  const out: any = {};
  for (const [k, v] of Object.entries(b)) {
    if (typeof v === 'number') out[k] = v < 0 ? null : v;
    else if (typeof v === 'string') out[k] = v.trim() === '' ? null : v.trim();
    else out[k] = v;
  }
  return out as ConvencaoLida;
}

const INSTRUCOES = `Você extrai parâmetros de folha de pagamento de Convenções Coletivas de Trabalho brasileiras (CCT) para o sistema de RH de uma empresa.

Regras:
- Use só o que está escrito no documento. Campo que não aparece = "" (texto) ou -1 (número); nunca invente nem use valores da CLT ou de outras convenções.
- Datas no formato AAAA-MM-DD. Percentuais e valores como número (60, 1908.00), sem "%" nem "R$".
- Quando houver regra geral e regras por função ou faixa salarial, preencha com a regra geral e descreva as demais em observacoes.
- Se o documento não for uma convenção ou acordo coletivo, use eh_convencao false e explique em avisos.
- Em avisos, aponte o que o RH precisa conferir: valores ambíguos, cláusulas que dependem de interpretação ou campos que você não achou.`;

export type ResultadoLeituraConvencao =
  | { ok: true; dados: ConvencaoLida; modelo: string; tokensEntrada: number; tokensSaida: number }
  | { ok: false; erro: string };

export async function lerConvencaoColetivaPdf(pdf: Buffer): Promise<ResultadoLeituraConvencao> {
  const apiKey = await segredo('ANTHROPIC_API_KEY');
  if (!apiKey) return { ok: false, erro: 'Leitura automática não configurada: falta a chave do Claude (Parâmetros → Empresas → Sistema → Credenciais).' };

  const client = new Anthropic({ apiKey });
  try {
    const resposta = await client.beta.messages.parse({
      model: MODELO,
      max_tokens: 16000,
      // Recusa por classificador de segurança: refaz no modelo de fallback
      // dentro da mesma chamada.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(ConvencaoLidaSchema) },
      system: INSTRUCOES,
      messages: [{
        role: 'user',
        content: [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.toString('base64') } },
          { type: 'text', text: 'Extraia os parâmetros desta convenção coletiva.' },
        ],
      }],
    });

    if (resposta.stop_reason === 'refusal') return { ok: false, erro: 'A IA não conseguiu ler este documento. Preencha manualmente.' };
    if (resposta.stop_reason === 'max_tokens') return { ok: false, erro: 'A leitura foi interrompida (resposta longa demais). Tente de novo.' };
    if (!resposta.parsed_output) return { ok: false, erro: 'Não foi possível interpretar a resposta da leitura. Preencha manualmente.' };

    return {
      ok: true,
      dados: normalizarLeitura(resposta.parsed_output),
      modelo: resposta.model,
      tokensEntrada: resposta.usage.input_tokens,
      tokensSaida: resposta.usage.output_tokens,
    };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, erro: 'Chave da API da Anthropic inválida (ANTHROPIC_API_KEY).' };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, erro: 'Limite de uso da IA atingido. Tente de novo em alguns minutos.' };
    if (e instanceof Anthropic.BadRequestError) {
      if (/credit balance/i.test(e.message)) return { ok: false, erro: 'A conta da Anthropic está sem créditos. Recarregue em platform.claude.com → Plans & Billing e tente de novo.' };
      return { ok: false, erro: `A IA recusou o arquivo: ${e.message}` };
    }
    if (e instanceof Anthropic.APIError) return { ok: false, erro: `Erro na IA (${e.status}): ${e.message}` };
    return { ok: false, erro: `Falha ao ler a convenção: ${e instanceof Error ? e.message : String(e)}` };
  }
}
