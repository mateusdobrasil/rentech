import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabase';
import { emitirBoletoSenatran, idsVeiculosRestritosMultas } from '../../../lib/multasCore';
import { provedorConfigurado, validadeCertificadoA1 } from '../../../lib/consultaDebitosVeiculares';
import { notificarPush } from '../../../lib/push';

// Boletos SOLICITADOS na SENATRAN (Multas e Débitos).
//
// A SENATRAN aceita o pedido do boleto e o órgão autuador tem até 72h para
// liberar. Este cron busca de novo, uma vez por dia, as multas em aberto com
// boleto solicitado nos últimos 7 dias e ainda sem linha digitável.
// Cada busca custa ~R$ 0,38 na Infosimples.
//
// Agenda (vercel.json): todo dia às 12h UTC (9h em Brasília). Liga/desliga
// junto com a consulta semanal (card "consulta-semanal-multas").
export const maxDuration = 300;

const CHAVE_CARD_CONTROLE = 'consulta-semanal-multas';
const ROTA_TELA = '/admin/operacional/multas';
const ORCAMENTO_MS = 200_000;
const JANELA_DIAS = 7;
const INTERVALO_MINIMO_H = 18;

export async function GET(request: Request) {
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Acesso Não Autorizado' }, { status: 401 });
  }
  const inicio = Date.now();
  const db = supabaseAdmin();

  const { data: card } = await db.from('parametros_automacoes').select('ativo').eq('chave', CHAVE_CARD_CONTROLE).maybeSingle();
  if (!card || card.ativo === false) return NextResponse.json({ success: true, executado: false, motivo: 'Rotina desativada em Agendamentos e Disparos.' });
  if (!(await provedorConfigurado())) return NextResponse.json({ success: false, executado: false, motivo: 'Infosimples sem token/certificado configurado.' });
  const cert = await validadeCertificadoA1();
  if (cert && cert.diasRestantes < 0) return NextResponse.json({ success: false, executado: false, motivo: 'Certificado A1 vencido.' });

  const desde = new Date(Date.now() - JANELA_DIAS * 86400000).toISOString();
  const ultimaTentativaAte = new Date(Date.now() - INTERVALO_MINIMO_H * 3600000).toISOString();
  const { data, error } = await db.from('frota_multas_debitos')
    .select('id, veiculo_id, auto_infracao, data_vencimento, senatran_chave, boleto_desconto_indisponivel, boleto_solicitado_em, boleto_tentativa_em')
    .eq('tipo', 'MULTA').eq('status', 'ABERTO').is('linha_digitavel', null)
    .gte('boleto_solicitado_em', desde)
    .or(`boleto_tentativa_em.is.null,boleto_tentativa_em.lte.${ultimaTentativaAte}`)
    .order('boleto_solicitado_em', { ascending: true });
  if (error) return NextResponse.json({ success: false, executado: false, motivo: error.message });
  type Pendente = { id: string; veiculo_id: string; auto_infracao: string | null; data_vencimento: string | null; senatran_chave: string | null; boleto_desconto_indisponivel: boolean | null; boleto_solicitado_em: string | null };
  const pendentes = (data || []) as Pendente[];
  if (pendentes.length === 0) return NextResponse.json({ success: true, executado: true, buscados: 0 });

  const { data: veiculosData } = await db.from('frota_veiculos')
    .select('id, apelido, placa, empresa_id').in('id', [...new Set(pendentes.map(p => p.veiculo_id))]);
  const veiculos = new Map(((veiculosData || []) as { id: string; apelido: string | null; placa: string | null; empresa_id: number | null }[]).map(v => [v.id, v]));
  const restritos = await idsVeiculosRestritosMultas(db);

  const resumo: { ait: string | null; placa: string | null; status: string; mensagem?: string }[] = [];
  let liberados = 0;
  for (const p of pendentes) {
    if (Date.now() - inicio > ORCAMENTO_MS) break;
    const v = veiculos.get(p.veiculo_id);
    if (!v?.placa) { resumo.push({ ait: p.auto_infracao, placa: null, status: 'SEM_PLACA' }); continue; }
    const r = await emitirBoletoSenatran(db, p, { id: v.id, apelido: v.apelido, placa: v.placa, empresa_id: v.empresa_id }, 'CONSULTA AUTOMÁTICA');
    resumo.push({ ait: p.auto_infracao, placa: v.placa, status: r.status, mensagem: r.status === 'ERRO' ? r.mensagem : undefined });
    if (r.status === 'EMITIDO' && !restritos.has(v.id)) liberados++; // restrito fica fora do push da equipe
  }

  if (liberados > 0) {
    try {
      await notificarPush(ROTA_TELA, 'Boletos de multa liberados', `${liberados} boleto(s) solicitado(s) na SENATRAN já estão disponíveis. Veja em Operacional → Multas e Débitos.`);
    } catch (e) { console.error('Push de boletos liberados falhou:', e); }
  }

  return NextResponse.json({ success: true, executado: true, buscados: resumo.length, restantes: pendentes.length - resumo.length, liberados, resumo });
}
