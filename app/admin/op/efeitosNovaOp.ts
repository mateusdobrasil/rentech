// app/admin/op/efeitosNovaOp.ts
// O que acontece depois que uma OP nasce — e-mail (solicitante + Financeiro),
// WhatsApp das automações "Nova Ordem de Pagamento", push do app e a Conta a
// Pagar no PrimeStart. Saiu de criarOP (actions.ts) em 2026-12-05 para a OP
// automática da pensão alimentícia (app/lib/opPensao.ts) seguir exatamente o
// mesmo caminho da OP feita na tela.
//
// SEM 'use server': nada aqui é endpoint. Quem chama já validou sessão e
// permissão.
import { exigirSmtp } from '../../lib/cofre/smtp';
import { dispararAutomacoesPorEventoWhatsApp, dispararAutomacoesPorEventoEmail } from '../../lib/automacoes';
import { notificarPush } from '../../lib/push';
import { gerarHtmlEmailOP } from './emailTemplate';
import { criarContaPagarParaOP } from '../financeiro/ops/enviarOpP2sCore';

// ============================================================================
// DISPARO DE E-MAIL VIA SMTP COM MAGIC LINK E DATA TRATADA (PT-BR)
// ============================================================================
export async function enviarEmailOP(op: any, emailSolicitante: string, apenasCopia: boolean = false) {
  try {
    const { transporter, remetente } = await exigirSmtp();

    // 1. Envio para o Solicitante (Sem o Botão)
    await transporter.sendMail({
      from: `"Sistema Rentech" <${remetente}>`,
      to: emailSolicitante,
      subject: apenasCopia ? `[Segunda Via] Cópia da OP - OS: ${op.os_numero || 'S/N'}` : `[Cópia] Sua OP foi enviada - OS: ${op.os_numero || 'S/N'}`,
      html: gerarHtmlEmailOP(op, false)
    });

    // 2. Envio para o Financeiro (COM o Botão)
    if (!apenasCopia) {
      await transporter.sendMail({
        from: `"Sistema Rentech" <${remetente}>`,
        to: process.env.FINANCEIRO_EMAIL || 'financeiro@locadorarentech.com.br',
        subject: `[APROVAÇÃO] Nova OP Recebida - OS: ${op.os_numero || 'S/N'}`,
        html: gerarHtmlEmailOP(op, true)
      });
    }

    return { success: true };

  } catch (error: any) {
    console.error("Erro crítico no envio de email via SMTP:", error);
    return { success: false, message: error.message || "Falha na conexão com o servidor de e-mail." };
  }
}

// Cada disparo é independente e nunca desfaz a OP já gravada.
export async function dispararEfeitosNovaOP(op: any & { id: string; numero_op: number }) {
  // E-MAIL — "op" precisa vir com id/numero_op (gerados pelo banco), senão o
  // link de baixa do e-mail sai como ".../api/baixar-op?id=undefined".
  try {
    await enviarEmailOP(op, op.responsavel_email);
  } catch (emailError) {
    console.error("A OP foi criada, mas houve um erro no disparo do e-mail:", emailError);
  }

  // AGENDAMENTOS — card(s) do evento "Nova Ordem de Pagamento criada", pelo
  // WhatsApp e pelo E-mail; cada canal só sai se estiver marcado no card, e
  // respeita o toggle, os destinatários e o texto. Até 2026-12-07 só o
  // WhatsApp era chamado: card só com E-mail marcado não enviava nada.
  const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const contextoAgendamento = {
    numero_op: op.numero_op || op.id,
    os_numero: op.os_numero || 'S/N',
    solicitante: op.responsavel_nome,
    favorecido: op.empresa_recebedora,
    valor: Number(op.total_geral || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
    link: `${baseUrl}/api/baixar-op?id=${op.id}`,
  };
  try {
    await dispararAutomacoesPorEventoWhatsApp('NOVA_OP', contextoAgendamento);
  } catch (whatsappError) {
    console.error("A OP foi criada, mas houve um erro no disparo do WhatsApp:", whatsappError);
  }
  try {
    await dispararAutomacoesPorEventoEmail('NOVA_OP', contextoAgendamento, `Nova OP #${contextoAgendamento.numero_op} — OS ${contextoAgendamento.os_numero}`);
  } catch (emailAgendamentoError) {
    console.error("A OP foi criada, mas houve um erro no e-mail do agendamento:", emailAgendamentoError);
  }

  // PUSH (app mobile) — quem tem acesso a /admin/financeiro/ops.
  try {
    await notificarPush(
      '/mobile/op',
      'Nova OP aguardando pagamento',
      `OP #${op.numero_op} — ${op.empresa_recebedora} — ${Number(op.total_geral || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`,
      { tipo: 'op', id: op.id }
    );
  } catch (pushError) {
    console.error("A OP foi criada, mas houve um erro no disparo do push:", pushError);
  }

  // PRIMESTART — cria a Conta a Pagar no ERP assim que a OP é salva (decisão
  // do usuário em 2026-08-17). Se não achar o fornecedor pelo CNPJ/CPF,
  // cadastra um Parceiro novo (enviarOpP2sCore.ts). Falhou = a OP continua
  // criada e o botão manual em /admin/financeiro/ops fica de fallback.
  try {
    await criarContaPagarParaOP(op, op.responsavel_nome);
  } catch (p2sError) {
    console.error("A OP foi criada, mas houve um erro ao enviar pro PrimeStart:", p2sError);
  }
}
