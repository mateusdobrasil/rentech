// app/api/webhooks/autentique/route.ts
// Recebe os eventos da Autentique e atualiza folha_holerite_assinaturas (RH)
// ou op_assinaturas (Ordens de Pagamento) — um mesmo token da Autentique
// serve os dois fluxos, então este endpoint tenta as duas tabelas pelo
// autentique_doc_id (só um dos dois terá o documento). Escrita via service role.
//
// A Autentique tem DOIS formatos de webhook, e este endpoint aceita os dois:
//  1) Clássico (painel): corpo em x-www-form-urlencoded, campos "partes[0][assinado][created]".
//  2) Novo (Events/v2): corpo em application/json, com event.data.signatures[].
// Detectamos pelo Content-Type e normalizamos para os mesmos campos de saída.
//
// Configure a URL deste endpoint no painel da Autentique.
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabase';
import { finalizarAssinaturaOP } from '../../../admin/op/assinaturaOpCore';
import { processarEventoProposta } from '../../../admin/locacoes/reservas/propostaCore';
import { processarEventoContrato } from '../../../admin/locacoes/reservas/contratoCore';
import { processarEventoComissao } from '../../../lib/comercial/fechamentoBv';
import { processarEventoTermoOcorrencia } from '../../../lib/locacao/ocorrencias';

type Extraido = {
  docId: string | null;
  assinadoEm: string | null;
  visualizadoEm: string | null;
  rejeitadoEm: string | null;
};

// ---- Formato CLÁSSICO: x-www-form-urlencoded (partes[0][...][created]) ----
function extrairDeUrlEncoded(raw: string): Extraido {
  const params = new URLSearchParams(raw);
  const flat: Record<string, string> = {};
  params.forEach((v, k) => { flat[k] = v; });

  const pick = (...cs: string[]) => {
    for (const c of cs) if (flat[c] != null && flat[c] !== '') return flat[c];
    return null;
  };

  return {
    docId: pick('uuid', 'id', 'document[id]', 'documento[uuid]'),
    assinadoEm: pick('partes[0][assinado][created]', 'assinado[created]', 'signed[created]'),
    visualizadoEm: pick('partes[0][visualizado][created]', 'visualizado[created]', 'viewed[created]'),
    rejeitadoEm: pick('partes[0][rejeitado][created]', 'rejeitado[created]', 'rejected[created]'),
  };
}

// ---- Formato NOVO: application/json (event.data com signatures[]) ----
function extrairDeJson(body: any): Extraido {
  // A estrutura do documento pode vir em event.data.object ou event.data
  const data = body?.event?.data?.object || body?.event?.data || body?.data || body;
  const docId = data?.id || data?.uuid || body?.event?.data?.id || null;

  // Considera apenas os signatários (action SIGN) — a primeira signature é o
  // autor do documento, que não assina. Fallback: todas, se action não vier.
  const todas = data?.signatures || [];
  const sigs = todas.filter((s: any) => s?.action?.name === 'SIGN');
  const lista = sigs.length > 0 ? sigs : todas;
  let assinadoEm: string | null = null;
  let visualizadoEm: string | null = null;
  let rejeitadoEm: string | null = null;
  for (const s of lista) {
    if (!assinadoEm && (s?.signed?.created_at || s?.signed?.created)) assinadoEm = s.signed.created_at || s.signed.created;
    if (!visualizadoEm && (s?.viewed?.created_at || s?.viewed?.created)) visualizadoEm = s.viewed.created_at || s.viewed.created;
    if (!rejeitadoEm && (s?.rejected?.created_at || s?.rejected?.created)) rejeitadoEm = s.rejected.created_at || s.rejected.created;
  }

  return { docId, assinadoEm, visualizadoEm, rejeitadoEm };
}

export async function POST(req: NextRequest) {
  try {
    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    const raw = await req.text();

    let dados: Extraido;
    let trilha: any;

    if (contentType.includes('application/json')) {
      const body = JSON.parse(raw);
      dados = extrairDeJson(body);
      trilha = body;
    } else {
      // urlencoded (ou desconhecido — tentamos urlencoded, que é o clássico)
      dados = extrairDeUrlEncoded(raw);
      const params = new URLSearchParams(raw);
      const flat: Record<string, string> = {};
      params.forEach((v, k) => { flat[k] = v; });
      trilha = flat;
    }

    if (!dados.docId) {
      // Sem id não há o que atualizar; responde 200 para não haver reentrega em loop.
      return NextResponse.json({ ok: false, motivo: 'sem id de documento no payload', contentType }, { status: 200 });
    }

    const status = dados.rejeitadoEm ? 'REJEITADO'
      : dados.assinadoEm ? 'ASSINADO'
      : dados.visualizadoEm ? 'VISUALIZADO'
      : 'ENVIADO';

    const db = supabaseAdmin();
    const atualizadoEm = new Date().toISOString();

    // 1) Tenta RH primeiro (folha_holerite_assinaturas). Confere se o docId
    // pertence a este fluxo ANTES de decidir se atualiza — um envio CANCELADO
    // nunca é reaberto por um evento atrasado da Autentique (ex.: alguém que
    // abriu o link antes do cancelamento bloquear o prazo), mas ainda assim
    // pertence a este fluxo, então não deve cair na tentativa de OP abaixo.
    const { data: folhaExistente } = await db
      .from('folha_holerite_assinaturas')
      .select('status')
      .eq('autentique_doc_id', dados.docId)
      .maybeSingle();

    if (folhaExistente) {
      if (folhaExistente.status === 'CANCELADO') {
        return NextResponse.json({ ok: true, status: 'CANCELADO', origem: 'RH', motivo: 'envio cancelado — evento ignorado' });
      }
      const { error: folhaError } = await db
        .from('folha_holerite_assinaturas')
        .update({ status, trilha, visualizado_em: dados.visualizadoEm || null, assinado_em: dados.assinadoEm || null, atualizado_em: atualizadoEm })
        .eq('autentique_doc_id', dados.docId);
      if (folhaError) {
        console.error('Webhook Autentique — falha ao atualizar folha_holerite_assinaturas:', folhaError.message);
        return NextResponse.json({ ok: false, erro: folhaError.message }, { status: 200 });
      }
      return NextResponse.json({ ok: true, status, origem: 'RH' });
    }

    // 2) Não é RH: tenta Ordens de Pagamento (op_assinaturas).
    const { data: opAtualizada, error: opError } = await db
      .from('op_assinaturas')
      .update({ status, trilha, visualizado_em: dados.visualizadoEm || null, assinado_em: dados.assinadoEm || null, atualizado_em: atualizadoEm })
      .eq('autentique_doc_id', dados.docId)
      .select('op_id');

    if (opError) {
      console.error('Webhook Autentique — falha ao atualizar op_assinaturas:', opError.message);
      return NextResponse.json({ ok: false, erro: opError.message }, { status: 200 });
    }

    if (opAtualizada && opAtualizada.length > 0) {
      // Assinado: baixa o PDF, arquiva e atualiza a OP (recibo_url/status),
      // igual ao que o canvas manuscrito fazia automaticamente antes.
      if (status === 'ASSINADO') {
        try {
          await finalizarAssinaturaOP(opAtualizada[0].op_id, dados.docId);
        } catch (e: any) {
          console.error('Webhook Autentique — falha ao finalizar assinatura de OP:', e.message);
        }
      }
      return NextResponse.json({ ok: true, status, origem: 'OP' });
    }

    // 3a) Contrato de locação (locacao_contratos, 2026-11-17) — dois
    // signatários (cliente + locadora): o status vem da consulta ao documento,
    // não do payload (que marca "assinado" já na primeira assinatura).
    try {
      if (await processarEventoContrato(db, dados.docId)) return NextResponse.json({ ok: true, origem: 'CONTRATO_LOCACAO' });
    } catch (e: any) {
      console.error('Webhook Autentique — falha ao processar contrato de locação:', e.message);
      return NextResponse.json({ ok: false, erro: e.message }, { status: 200 });
    }

    // 3b) Proposta de locação (locacao_propostas, 2026-11-16) — assinou:
    // arquiva o PDF, aprova a ficha e tenta reservar (propostaCore.ts).
    try {
      const tratado = await processarEventoProposta(db, dados.docId, {
        status, visualizadoEm: dados.visualizadoEm, assinadoEm: dados.assinadoEm, rejeitadoEm: dados.rejeitadoEm, trilha,
      });
      if (tratado) return NextResponse.json({ ok: true, status, origem: 'PROPOSTA_LOCACAO' });
    } catch (e: any) {
      console.error('Webhook Autentique — falha ao processar proposta de locação:', e.message);
      return NextResponse.json({ ok: false, erro: e.message }, { status: 200 });
    }

    // 3c) Demonstrativo do BV (comissão de vendas, 2026-12-15) — assinou:
    // arquiva o PDF e libera o "Gerar OP" (app/lib/comercial/fechamentoBv.ts).
    try {
      if (await processarEventoComissao(db, dados.docId)) return NextResponse.json({ ok: true, status, origem: 'DEMONSTRATIVO_BV' });
    } catch (e: any) {
      console.error('Webhook Autentique — falha ao processar demonstrativo de BV:', e.message);
      return NextResponse.json({ ok: false, erro: e.message }, { status: 200 });
    }

    // 3d) Termo de autorização de desconto de ocorrência (avaria/extravio, 2026-12-16)
    // — assinou: arquiva o PDF e lança o desconto em folha (app/lib/locacao/ocorrencias.ts).
    try {
      if (await processarEventoTermoOcorrencia(db, dados.docId)) return NextResponse.json({ ok: true, status, origem: 'TERMO_OCORRENCIA' });
    } catch (e: any) {
      console.error('Webhook Autentique — falha ao processar termo de ocorrência:', e.message);
      return NextResponse.json({ ok: false, erro: e.message }, { status: 200 });
    }

    // Nenhum fluxo tem esse docId — não há o que atualizar.
    return NextResponse.json({ ok: false, motivo: 'docId não encontrado em nenhum fluxo de assinatura' }, { status: 200 });
  } catch (e: any) {
    console.error('Webhook Autentique — erro:', e.message);
    return NextResponse.json({ ok: false, erro: e.message }, { status: 200 });
  }
}

// Alguns provedores fazem um GET de verificação ao cadastrar o webhook.
export async function GET() {
  return NextResponse.json({ ok: true, servico: 'webhook-autentique' });
}