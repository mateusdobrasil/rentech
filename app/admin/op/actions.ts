"use server";

import { createClient } from '@supabase/supabase-js';
import { registrarLogAuditoria } from '../../actions';
import { revalidatePath } from 'next/cache';
import { normalizarPermissao, ehAltaGestaoOP } from '../../lib/permissoes';
import { obterEmpresasPermitidas, empresaPermitida, validarAcesso as validarAcessoCentral, validarAcessoAlgumaRota as validarAcessoAlgumaRotaCentral } from '../../lib/serverAuth';
import { enviarEmailOP, dispararEfeitosNovaOP } from './efeitosNovaOp';
import { ItemOPNormalizado, validarNovaOP, validarItensOP } from './utils';
import { criarContaPagarParaOP, atualizarContaPagarParaOP } from '../financeiro/ops/enviarOpP2sCore';
import { excluirObjeto } from '../../lib/p2s';
import { opEmEmpresaCongelada, MSG_P2S_CONGELADO } from '../../lib/virada/estado';
import { conferirCobrancaOp, devolverSublocacaoParaCorrecao } from '../../lib/locacao/sublocacaoFinanceiro';
import { registrarHistoricoSublocacao, faltaSqlSublocacao, MSG_SQL_SUBLOCACAO } from '../../lib/locacao/sublocacaoPagamento';
import { avisarCorrecaoSublocacao } from '../../lib/locacao/avisoSublocacao';
import { limparEmv, TIPO_CHAVE_QRCODE } from '../../lib/pixQrCode';
import { conferirQrPix, problemaQrPixParaOp } from '../../lib/pixQrCodeServidor';

// ============================================================================
// CLIENTE ADMIN: IGNORA RLS PARA OPERAÇÕES DO SERVIDOR
// Certifique-se de que a variável SUPABASE_SERVICE_ROLE_KEY está no seu .env.local
// ============================================================================
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// Tipagem de segurança para garantir que a OP não falte dados
export interface NovaOPData {
  responsavel_nome: string;
  responsavel_email: string;
  natureza_pagamento: string;
  os_numero: string;
  os_cliente: string;
  os_evento: string;
  os_periodo: string;
  // Rentech × AlfaLight — a quem esta OP pertence. Escolhida na tela (trava
  // sozinha se o usuário só tiver acesso a uma empresa), mas revalidada aqui
  // no servidor contra perfis_usuarios_empresas antes de gravar.
  empresa_id: number | null;
  empresa_recebedora: string;
  cnpj_cpf_recebedora: string;
  endereco_recebedora: string;
  // Celular do signatário (E.164 ou BR cru) — obrigatório: é o canal usado
  // pela Autentique para enviar o recibo para assinatura via WhatsApp.
  telefone_recebedora: string;
  // CPF de quem vai assinar o recibo — obrigatório mesmo quando o favorecido
  // é PJ (cnpj_cpf_recebedora pode ser um CNPJ), pois a Autentique valida o
  // signatário por CPF, nunca por CNPJ.
  cpf_signatario: string;
  tipo_pagamento: string;
  chave_pix: string;
  dados_pagamento: string;
  // Só preenchidos quando tipo_pagamento = TRANSFERÊNCIA — mesmas 4 colunas
  // de folha_funcionarios, pra a OP entrar no lote automático do Financeiro
  // RH pela mesma lógica que já existe pra funcionário (ver
  // montarLoteSalariosAction em app/admin/rh/actions/actions-financeiro.ts).
  banco_codigo?: string | null;
  banco_agencia?: string | null;
  banco_conta?: string | null;
  banco_tipo?: string | null;
  itens: ItemOPNormalizado[];
  total_geral: number;
  data_vencimento: string; // YYYY-MM-DD
  observacao: string;
  file_url: string;
  // Anexos podem ser mais de um comprovante (NF + recibo + PIX, por exemplo).
  // file_url continua guardando o primeiro, por compatibilidade com telas que
  // ainda só mostram um único link (e-mail, painel financeiro).
  file_urls?: string[];
  // Preenchido só quando a OP nasce do botão "Criar OP de Pagamento" em
  // /admin/rh/rescisao/[id] (?rescisaoId=). Liga a OP à rescisão de origem
  // (ver .sql/op_ordens_pagamento_rescisao_id.sql) — usado pra barrar uma
  // segunda OP pra mesma rescisão e pra sinalizar isso no lote do Financeiro
  // RH (fonte RESCISAO em montarLoteSalariosAction).
  rescisao_id?: number | null;
  // Mesmo papel de rescisao_id, para a OP que nasce do botão "Criar OP de
  // pagamento" em /admin/operacional/multas (?multaIds=a,b,c). Uma OP pode
  // pagar várias multas. Só vai no payload quando preenchido — a coluna vem
  // de .sql/Pendentes/operacional_multas_melhorias.sql.
  multa_debito_ids?: string[] | null;
  // OP de pagamento ao parceiro de uma sublocação (?sublocacaoId= na tela) —
  // coluna de .sql/Pendentes/locacao_sublocacao.sql. Só vai no payload quando preenchido.
  sublocacao_id?: number | null;
  // OP do BV (comissão de vendas) de um fechamento — botão "Gerar OP" de
  // /admin/comercial/comissoes (?comissaoFechamentoId=), só com o demonstrativo
  // assinado. OP paga → fechamento PAGO. Só vai no payload quando preenchido.
  comissao_fechamento_id?: number | null;
}

// ============================================================================
// VALIDAÇÃO DE SESSÃO E PERMISSÃO — SEMPRE NO SERVIDOR
// ----------------------------------------------------------------------------
// Antes, cada Server Action confiava cegamente em parâmetros vindos do cliente
// (nivelAcesso, usuarioAtual, usuarioAlteracao...) para decidir o que mostrar
// ou quem "fez" a ação. Como Server Actions são endpoints HTTP de verdade, dava
// para chamá-las diretamente pulando toda a checagem de permissão que só
// existia na tela (useEffect). Agora cada action abaixo recebe o access_token
// da sessão Supabase do chamador e revalida, aqui no servidor, contra a mesma
// tabela parametros_paginas_permissoes que já controlava o acesso às páginas.
// ============================================================================
interface PerfilValidado {
  id: string;
  nome: string;
  email: string;
  permissaoBruta: string;
  permissaoNormalizada: string;
}

export async function obterPerfilValidado(accessToken: string): Promise<PerfilValidado | null> {
  if (!accessToken) return null;

  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(accessToken);
  if (userError || !userData?.user) return null;

  // select('*') de propósito: o resto do app nunca lista colunas específicas
  // aqui, e sim acessa perfil.permissao / perfil.nivel como propriedades
  // opcionais do objeto retornado. Nomear as colunas explicitamente quebra a
  // consulta inteira (erro do Postgrest) se alguma delas não existir na tabela
  // em algum ambiente — e como este é o único perfil de acesso usado por TODA
  // Server Action do módulo, isso derruba a leitura/gravação de OPs inteira
  // silenciosamente (a action só retorna { success: false }, sem aviso na UI).
  const { data: perfil, error: perfilError } = await supabaseAdmin
    .from('perfis_usuarios')
    .select('*')
    .eq('id', userData.user.id)
    .single();

  if (perfilError || !perfil) return null;

  const permissaoBruta = perfil.permissao || perfil.nivel || '';
  return {
    id: userData.user.id,
    nome: (perfil.nome || userData.user.email || 'Usuário') as string,
    email: (perfil.email || userData.user.email || '') as string,
    permissaoBruta,
    permissaoNormalizada: normalizarPermissao(permissaoBruta),
  };
}

export async function possuiAcessoRota(permissaoNormalizada: string, rota: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('parametros_paginas_permissoes')
    .select('permissoes_permitidas')
    .eq('endereco_route', rota)
    .single();

  return ((data?.permissoes_permitidas as string[]) || []).includes(permissaoNormalizada);
}

type ResultadoAcesso =
  | { ok: true; perfil: PerfilValidado }
  | { ok: false; message: string };

// Delegam pro serverAuth central, que além da permissão cobra o 2FA da rota
// quando ela exige (ex.: /admin/financeiro/ops) — ver app/lib/serverAuth.ts.
async function validarAcesso(accessToken: string, rota: string): Promise<ResultadoAcesso> {
  return validarAcessoCentral(accessToken, rota);
}
async function validarAcessoAlgumaRota(accessToken: string, rotas: string[]): Promise<ResultadoAcesso> {
  return validarAcessoAlgumaRotaCentral(accessToken, rotas);
}

// PIX por QR Code / copia e cola (boleto híbrido ou cobrança com QR): lê o
// código, o valor (no próprio código ou no endereço do QR dinâmico) e diz se
// o Itaú vai aceitar pagar o total da OP. Usado pela Nova OP antes de salvar.
export async function conferirQrPixOpAction(emv: string, totalOp: number, accessToken: string) {
  const acesso = await validarAcesso(accessToken, '/admin/op/nova');
  if (!acesso.ok) return { ok: false as const, erro: acesso.message };
  const c = await conferirQrPix(emv);
  return {
    ok: true as const,
    problema: problemaQrPixParaOp(c, totalOp),
    nome: c.nome, cidade: c.cidade, valor: c.valorCobrado, dinamico: c.dinamico,
    situacao: c.situacao, devedor: c.devedor, vencimento: c.vencimento, aviso: c.consultaFalhou,
  };
}

// 1. Criar Nova OP (exige acesso à rota /admin/op/nova)
export async function criarOP(data: NovaOPData, accessToken: string) {
  const acesso = await validarAcesso(accessToken, '/admin/op/nova');
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;

  // A validação no formulário (nova/page.tsx) já barra a maioria destes casos,
  // mas como a action é um endpoint HTTP de verdade, precisa revalidar aqui —
  // senão uma chamada direta, sem passar pela tela, grava OPs com itens vazios,
  // valores inválidos ou sem data de vencimento.
  const erroValidacao = validarNovaOP(data);
  if (erroValidacao) return { success: false, message: erroValidacao };

  // PIX por QR Code: o código precisa estar inteiro e o valor bater com o
  // total (senão o Itaú recusa no lote — motivo 908). Se o banco do
  // recebedor não responder, deixa salvar: o Itaú confere no envio.
  if (String(data.tipo_pagamento || '').toUpperCase() === 'PIX' && String(data.chave_pix || '').toUpperCase() === TIPO_CHAVE_QRCODE) {
    data.dados_pagamento = limparEmv(data.dados_pagamento);
    const problemaQr = problemaQrPixParaOp(await conferirQrPix(data.dados_pagamento), Number(data.total_geral) || 0);
    if (problemaQr) return { success: false, message: problemaQr };
  }

  // A empresa escolhida na tela precisa estar entre as que o usuário
  // realmente pode enxergar (resolvido aqui no servidor via
  // perfis_usuarios_empresas) — nunca confiar cegamente no que o cliente
  // mandou, senão um usuário só-Rentech poderia gravar uma OP como AlfaLight
  // manipulando a chamada direta.
  const empresasPermitidas = await obterEmpresasPermitidas(perfil.id, perfil.permissaoNormalizada);
  if (!empresaPermitida(empresasPermitidas, data.empresa_id)) {
    return { success: false, message: 'Você não tem permissão para criar uma OP para esta empresa.' };
  }

  // Regra do usuário (2026-09-18): uma rescisão só pode ter UMA OP em aberto
  // por vez — a segunda só é permitida depois que a primeira for reprovada.
  // Revalida aqui (não só na pré-carga de nova/page.tsx) porque a action é um
  // endpoint HTTP de verdade, chamável direto sem passar pela tela.
  if (data.rescisao_id) {
    const { data: opExistente } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .select('numero_op, status')
      .eq('rescisao_id', data.rescisao_id)
      .neq('status', 'REPROVADA')
      .limit(1)
      .maybeSingle();
    if (opExistente) {
      return { success: false, message: `Já existe a OP #${opExistente.numero_op} (${opExistente.status}) para esta rescisão. Reprove-a antes de criar uma nova.` };
    }
  }

  // Mesma regra para multas/débitos veiculares: cada débito só pode estar em
  // UMA OP em aberto, e todos têm que ser de empresas que o usuário enxerga.
  if (data.multa_debito_ids && data.multa_debito_ids.length > 0) {
    const ids = Array.from(new Set(data.multa_debito_ids));
    const { data: debitos } = await supabaseAdmin
      .from('frota_multas_debitos').select('id, empresa_id').in('id', ids);
    if (!debitos || debitos.length !== ids.length) return { success: false, message: 'Multa/débito de origem não encontrado.' };
    if (debitos.some(d => !empresaPermitida(empresasPermitidas, d.empresa_id))) return { success: false, message: 'Você não tem acesso a algum dos débitos.' };
    const { data: opExistente } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .select('numero_op, status')
      .overlaps('multa_debito_ids', ids)
      .neq('status', 'REPROVADA')
      .limit(1)
      .maybeSingle();
    if (opExistente) {
      return { success: false, message: `Já existe a OP #${opExistente.numero_op} (${opExistente.status}) para ${ids.length > 1 ? 'algum dos débitos' : 'este débito'}. Reprove-a antes de criar uma nova.` };
    }
    data.multa_debito_ids = ids;
  } else {
    delete data.multa_debito_ids;
  }

  // Sublocação: tem de existir, ser de empresa visível e estar confirmada.
  if (data.sublocacao_id) {
    const { data: sub } = await supabaseAdmin.from('locacao_sublocacoes').select('id, empresa_id, status').eq('id', data.sublocacao_id).maybeSingle();
    if (!sub) return { success: false, message: 'Sublocação de origem não encontrada.' };
    if (!empresaPermitida(empresasPermitidas, sub.empresa_id)) return { success: false, message: 'Você não tem acesso à empresa desta sublocação.' };
    if (!['CONFIRMADO', 'ENCERRADO'].includes(sub.status)) return { success: false, message: 'A sublocação precisa estar confirmada para gerar OP.' };
    // 2026-12-16: OP de sublocação nasce aguardando a cobrança do fornecedor
    // (o Financeiro confere antes de pagar; libera o BV da OS)
    (data as any).aguardando_cobranca = true;
  } else {
    delete data.sublocacao_id;
  }

  // BV: fechamento assinado, ainda não pago e sem outra OP não reprovada.
  if (data.comissao_fechamento_id) {
    const { data: fech } = await supabaseAdmin.from('comercial_comissao_fechamentos').select('id, status, assinatura_status').eq('id', data.comissao_fechamento_id).maybeSingle();
    if (!fech) return { success: false, message: 'Fechamento de BV de origem não encontrado.' };
    if (fech.status === 'PAGO') return { success: false, message: 'Este BV já está pago.' };
    if (fech.assinatura_status !== 'ASSINADO') return { success: false, message: 'O demonstrativo do BV ainda não foi assinado pelo vendedor.' };
    const { data: opExistente } = await supabaseAdmin.from('op_ordens_pagamento').select('numero_op, status')
      .eq('comissao_fechamento_id', data.comissao_fechamento_id).neq('status', 'REPROVADA').limit(1).maybeSingle();
    if (opExistente) return { success: false, message: `Já existe a OP #${opExistente.numero_op} (${opExistente.status}) para este BV. Reprove-a antes de criar uma nova.` };
  } else {
    delete data.comissao_fechamento_id;
  }

  try {
    // O solicitante vem sempre do perfil validado no servidor — nunca do que o
    // cliente mandar no payload — para impedir que alguém crie uma OP em nome
    // de outra pessoa manipulando a chamada.
    const payload: NovaOPData = {
      ...data,
      responsavel_nome: perfil.nome.toUpperCase(),
      responsavel_email: perfil.email,
      telefone_recebedora: data.telefone_recebedora || '',
    };

    let { data: novaOp, error } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .insert([payload])
      .select('id, numero_op')
      .single();
    // antes do SQL da sublocação × Financeiro a coluna não existe: grava sem ela
    if (error && (payload as any).aguardando_cobranca && /aguardando_cobranca/.test(error.message || '')) {
      delete (payload as any).aguardando_cobranca;
      ({ data: novaOp, error } = await supabaseAdmin.from('op_ordens_pagamento').insert([payload]).select('id, numero_op').single());
    }

    if (error) throw error;
    if (!novaOp) throw new Error('OP não gravada.');
    if (data.sublocacao_id) await registrarHistoricoSublocacao(supabaseAdmin as any, data.sublocacao_id, 'OP_GERADA', `OP #${novaOp.numero_op} criada à mão por ${payload.responsavel_nome} — ${Number(payload.total_geral).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}, vence ${String(payload.data_vencimento).split('-').reverse().join('/')}; aguardando a cobrança do fornecedor.`, perfil.nome);

    registrarLogAuditoria({
      usuario_nome: payload.responsavel_nome,
      acao: 'CRIOU OP',
      setor: 'OP',
      equipamento_id: novaOp.id,
      equipamento_nome: `OS ${payload.os_numero || 'S/N'} — ${payload.empresa_recebedora}`,
    });

    // E-mail, WhatsApp, push e Conta a Pagar no PrimeStart — mesmo caminho da
    // OP automática da pensão alimentícia (efeitosNovaOp.ts). Nenhum desfaz a OP.
    await dispararEfeitosNovaOP({ ...payload, id: novaOp.id, numero_op: novaOp.numero_op });

    revalidatePath('/admin');
    return { success: true, id: novaOp.id };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// 2. Listar OPs — a rota chamada define o que a página tem direito de ver.
// "Minhas OPs" (responsavel) só mostra tudo para cargos de alta gestão; os
// demais só veem as OPs que ELES MESMOS solicitaram, e esse "eles mesmos" vem
// do perfil validado no servidor — não de um parâmetro enviado pelo cliente.
export async function listarOPs(accessToken: string, rota: '/admin/op/responsavel' | '/admin/financeiro/ops') {
  const acesso = await validarAcesso(accessToken, rota);
  if (!acesso.ok) return { success: false, message: acesso.message, data: [] };
  const { perfil } = acesso;

  const verTodas = rota === '/admin/financeiro/ops' || ehAltaGestaoOP(perfil.permissaoBruta);

  try {
    let query = supabaseAdmin
      .from('op_ordens_pagamento')
      .select('*')
      .order('data_criacao', { ascending: false }); // Traz as mais recentes primeiro

    if (!verTodas) {
      query = query.ilike('responsavel_nome', perfil.nome);
    }

    const { data, error } = await query;

    if (error) throw error;

    return { success: true, data: data || [] };
  } catch (error: any) {
    console.error("Erro ao listar OPs:", error);
    return { success: false, message: error.message, data: [] };
  }
}

// 3. Atualizar Status (exclusivo do Painel Financeiro)
export async function atualizarStatus(opId: string, novoStatus: string, accessToken: string) {
  const acesso = await validarAcesso(accessToken, '/admin/financeiro/ops');
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;

  try {
    if (novoStatus === 'PAGO') {
      const { data: atual, error: eA } = await supabaseAdmin.from('op_ordens_pagamento').select('aguardando_cobranca').eq('id', opId).maybeSingle();
      if (!eA && atual?.aguardando_cobranca) return { success: false, message: 'Esta OP de sublocação está aguardando a cobrança do fornecedor: confira a cobrança (📨 Cobrança conferida) antes de dar baixa.' };
    }
    const { error } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .update({ status: novoStatus, updated_at: new Date().toISOString() })
      .eq('id', opId);

    if (error) throw error;

    // Nome vem do perfil validado no servidor, não de texto livre enviado
    // pelo cliente.
    registrarLogAuditoria({
      usuario_nome: perfil.nome,
      acao: `BAIXOU OP — STATUS: ${novoStatus}`,
      setor: 'OP',
      equipamento_id: opId,
    });

    revalidatePath('/admin');
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// 3.1 Reprovar OP — para quando a OP foi criada mas não foi autorizada pelo
// Financeiro. Diferente de atualizarStatus (genérica), essa: só permite
// reprovar quem ainda está PENDENTE (uma OP já paga não pode ser "reprovada"
// depois — nesse caso o caminho é outro, fora do escopo daqui); guarda o
// motivo digitado anexado à observação da OP; e loga a ação com o texto
// correto (a genérica sempre grava "BAIXOU OP", mesmo pra outros status).
export async function reprovarOPAction(opId: string, motivo: string, accessToken: string) {
  const acesso = await validarAcesso(accessToken, '/admin/financeiro/ops');
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;

  try {
    const { data: op, error: buscaError } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .select('status, observacao, os_numero, numero_op, p2s_conta_pagar_oid, sublocacao_id')
      .eq('id', opId)
      .single();
    if (buscaError) throw buscaError;
    if (!op) return { success: false, message: 'OP não encontrada.' };
    if (op.status !== 'PENDENTE') return { success: false, message: `Só é possível reprovar uma OP pendente (status atual: ${op.status}).` };
    // sublocação: o motivo volta para a vendedora corrigir (obrigatório)
    if (op.sublocacao_id && !String(motivo || '').trim()) return { success: false, message: 'OP de sublocação: informe o motivo — ele volta para a vendedora corrigir.' };

    const notaReprovacao = `[REPROVADA em ${new Date().toLocaleString('pt-BR')} por ${perfil.nome}]${motivo ? `: ${motivo}` : ''}`;

    // ======================================================================
    // EXCLUI A CONTA A PAGAR NO PRIMESTART, SE JÁ TINHA SIDO ENVIADA
    // Usuário pediu (2026-09-16) que reprovar a OP também desfaça o
    // lançamento no ERP — senão a conta ficava esquecida, em aberto, sem
    // ninguém perceber lá que a OP correspondente foi reprovada. Se o
    // PrimeStart recusar (ex.: 409, contabilidade já vinculou algo à conta),
    // NÃO bloqueia a reprovação: só avisa (log + observação da própria OP)
    // pra alguém tratar manualmente, mantendo o vínculo salvo.
    // ======================================================================
    const dadosUpdate: Record<string, unknown> = { status: 'REPROVADA', updated_at: new Date().toISOString() };
    let notaP2s = '';
    if (op.p2s_conta_pagar_oid && await opEmEmpresaCongelada(supabaseAdmin as any, opId)) {
      notaP2s = ` — ${MSG_P2S_CONGELADO}`;
    } else if (op.p2s_conta_pagar_oid) {
      try {
        await excluirObjeto('PRODUCAO', op.p2s_conta_pagar_oid);
        dadosUpdate.p2s_conta_pagar_oid = null;
        dadosUpdate.p2s_conta_pagar_enviado_em = null;
        dadosUpdate.p2s_conta_pagar_enviado_por = null;
        notaP2s = ` — Conta a Pagar ${op.p2s_conta_pagar_oid} excluída no PrimeStart.`;
      } catch (p2sError: any) {
        console.error('OP reprovada, mas falhou ao excluir a Conta a Pagar no PrimeStart:', p2sError);
        notaP2s = ` — ATENÇÃO: não foi possível excluir a Conta a Pagar ${op.p2s_conta_pagar_oid} no PrimeStart (${p2sError.message || p2sError}); trate manualmente.`;
      }
    }

    dadosUpdate.observacao = [op.observacao, notaReprovacao + notaP2s].filter(Boolean).join('\n');

    const { error } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .update(dadosUpdate)
      .eq('id', opId);
    if (error) throw error;

    registrarLogAuditoria({
      usuario_nome: perfil.nome,
      acao: `REPROVOU OP${motivo ? ` — MOTIVO: ${motivo}` : ''}${notaP2s}`,
      setor: 'OP',
      equipamento_id: opId,
      equipamento_nome: `OS ${op.os_numero || 'S/N'}`,
    });

    // Sublocação × Financeiro (2026-12-16): volta para a vendedora corrigir + aviso
    let devolvida: string | null = null;
    if (op.sublocacao_id) {
      try {
        const dev = await devolverSublocacaoParaCorrecao(supabaseAdmin as any, op.sublocacao_id, op.numero_op, motivo, perfil.nome);
        if (dev) {
          const { data: sub } = await supabaseAdmin.from('locacao_sublocacoes').select('ficha_reserva_id').eq('id', op.sublocacao_id).maybeSingle();
          await avisarCorrecaoSublocacao({ sublocacaoId: dev.sublocacaoId, numero: dev.numero, osNumero: dev.osNumero, motivo: motivo.trim(), responsavelPerfilId: dev.responsavelPerfilId, fichaId: sub?.ficha_reserva_id ?? null });
          devolvida = `${dev.numero} voltou para ${dev.responsavelNome || 'a vendedora'} corrigir.`;
        }
      } catch (e: any) {
        console.error('OP reprovada, mas a sublocação não voltou para correção:', e);
      }
    }

    revalidatePath('/admin');
    return { success: true, devolvida };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// 3.1.1 Cobrança conferida (2026-12-16) — OP de sublocação nasce "aguardando a
// cobrança do fornecedor"; ao receber a cobrança formal e conferir valores,
// vencimento e condição, o Financeiro marca aqui. Libera o pagamento e o BV da OS.
export async function conferirCobrancaOPAction(opId: string, observacao: string, accessToken: string) {
  const acesso = await validarAcesso(accessToken, '/admin/financeiro/ops');
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;
  try {
    const r = await conferirCobrancaOp(supabaseAdmin as any, opId, perfil.nome, observacao);
    registrarLogAuditoria({ usuario_nome: perfil.nome, acao: `CONFERIU A COBRANÇA DA OP #${r.numero_op}${observacao?.trim() ? ` — ${observacao.trim()}` : ''}`, setor: 'OP', equipamento_id: opId });
    revalidatePath('/admin');
    return { success: true };
  } catch (error: any) {
    return { success: false, message: faltaSqlSublocacao(error) ? MSG_SQL_SUBLOCACAO : error.message };
  }
}

// 3.2 Reabrir OP reprovada — desfaz uma reprovação feita por engano, volta
// pra PENDENTE. Só faz sentido a partir de REPROVADA (uma OP já paga segue
// o fluxo normal, não "reabre" por aqui).
export async function reabrirOPAction(opId: string, accessToken: string) {
  const acesso = await validarAcesso(accessToken, '/admin/financeiro/ops');
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;

  try {
    const { data: op, error: buscaError } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .select('id, numero_op, os_numero, os_cliente, os_evento, natureza_pagamento, empresa_recebedora, cnpj_cpf_recebedora, total_geral, data_vencimento, observacao, itens, status, p2s_conta_pagar_oid')
      .eq('id', opId)
      .single();
    if (buscaError) throw buscaError;
    if (!op) return { success: false, message: 'OP não encontrada.' };
    if (op.status !== 'REPROVADA') return { success: false, message: `Só é possível reabrir uma OP reprovada (status atual: ${op.status}).` };
    const { data: opSub } = await supabaseAdmin.from('op_ordens_pagamento').select('sublocacao_id').eq('id', opId).maybeSingle();
    const sublocacaoId: number | null = opSub?.sublocacao_id ?? null;
    if (sublocacaoId) {
      const { data: outra } = await supabaseAdmin.from('op_ordens_pagamento').select('numero_op').eq('sublocacao_id', sublocacaoId).neq('id', opId).neq('status', 'REPROVADA').limit(1).maybeSingle();
      if (outra) return { success: false, message: `A sublocação já foi corrigida e tem a OP #${outra.numero_op} em aberto — reabrir esta duplicaria o pagamento.` };
    }

    const { error } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .update({ status: 'PENDENTE', updated_at: new Date().toISOString() })
      .eq('id', opId);
    if (error) throw error;

    // ======================================================================
    // RECRIA A CONTA A PAGAR NO PRIMESTART, SE ELA TINHA SIDO EXCLUÍDA
    // Fecha o ciclo do reprovarOPAction (que exclui a conta ao reprovar,
    // decisão do usuário em 2026-09-16 — ver [[project_op_reprovar_exclui_p2s]]):
    // reabrir devolve a OP pra PENDENTE, então o lançamento no ERP também
    // volta a existir. Só cria se p2s_conta_pagar_oid estiver nulo — se a
    // exclusão na reprovação tinha falhado (409, vínculo no PrimeStart), o
    // oid antigo continua lá e recriar duplicaria a conta. Mesmo padrão de
    // criarOP: nunca bloqueia a reabertura se o ERP estiver fora do ar.
    // ======================================================================
    let notaP2s = '';
    if (!op.p2s_conta_pagar_oid) {
      try {
        const info = await criarContaPagarParaOP(op, perfil.nome);
        notaP2s = ` — Conta a Pagar ${info.p2sOid} recriada no PrimeStart.`;
      } catch (p2sError: any) {
        console.error('OP reaberta, mas houve um erro ao recriar a Conta a Pagar no PrimeStart:', p2sError);
      }
    }

    if (sublocacaoId) {
      const { error: eS } = await supabaseAdmin.from('locacao_sublocacoes').update({ correcao_pendente: false, atualizado_em: new Date().toISOString() }).eq('id', sublocacaoId);
      if (!eS) await registrarHistoricoSublocacao(supabaseAdmin as any, sublocacaoId, 'OP_REABERTA', `Financeiro reabriu a OP #${op.numero_op} (reprovação desfeita) — a correção deixou de ser necessária.`, perfil.nome);
    }

    registrarLogAuditoria({
      usuario_nome: perfil.nome,
      acao: `REABRIU OP REPROVADA — VOLTOU PARA PENDENTE${notaP2s}`,
      setor: 'OP',
      equipamento_id: opId,
      equipamento_nome: `OS ${op.os_numero || 'S/N'}`,
    });

    revalidatePath('/admin');
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// 4. Buscar OP Específica para Edição
export async function buscarOP(opId: string, accessToken: string) {
  const acesso = await validarAcessoAlgumaRota(accessToken, ['/admin/op/responsavel', '/admin/financeiro/ops']);
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;
  // Ver OP de outro responsável: só com acesso completo ao Financeiro (permissão + 2FA)
  const temFinanceiro = (await validarAcesso(accessToken, '/admin/financeiro/ops')).ok;

  try {
    const { data: op, error } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .select('*')
      .eq('id', opId)
      .single();

    if (error) throw error;

    const podeVerTudo = temFinanceiro || ehAltaGestaoOP(perfil.permissaoBruta);
    if (!podeVerTudo && (op.responsavel_nome || '').toUpperCase().trim() !== perfil.nome.toUpperCase().trim()) {
      return { success: false, message: 'Você não tem permissão para ver esta OP.' };
    }

    return { success: true, data: op };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// 5. Atualizar Dados da OP (exclusivo da página "Minhas OPs")
export async function atualizarOP(opId: string, dadosAtualizados: Partial<NovaOPData>, accessToken: string) {
  const acesso = await validarAcesso(accessToken, '/admin/op/responsavel');
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;

  // Mesma lógica de validação de criarOP, mas só para os campos que de fato
  // vieram na atualização (a edição é parcial).
  if (dadosAtualizados.itens) {
    const erroItens = validarItensOP(dadosAtualizados.itens);
    if (erroItens) return { success: false, message: erroItens };
  }
  if (dadosAtualizados.data_vencimento !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(dadosAtualizados.data_vencimento)) {
    return { success: false, message: 'Informe uma data de vencimento válida.' };
  }

  try {
    // Defesa em profundidade: mesmo a listagem já filtrando o que cada usuário
    // vê, revalidamos aqui que a OP pertence a ele antes de gravar (cargos de
    // alta gestão podem editar qualquer OP, como já podiam ver todas).
    if (!ehAltaGestaoOP(perfil.permissaoBruta)) {
      const { data: opAtual, error: opError } = await supabaseAdmin
        .from('op_ordens_pagamento')
        .select('responsavel_nome')
        .eq('id', opId)
        .single();

      if (opError) throw opError;
      if ((opAtual?.responsavel_nome || '').toUpperCase().trim() !== perfil.nome.toUpperCase().trim()) {
        return { success: false, message: 'Você não tem permissão para editar esta OP.' };
      }
    }

    const { data: opAtualizada, error } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .update({ ...dadosAtualizados, updated_at: new Date().toISOString() })
      .eq('id', opId)
      .select('id, numero_op, os_numero, os_cliente, os_evento, natureza_pagamento, empresa_recebedora, cnpj_cpf_recebedora, total_geral, data_vencimento, observacao, itens, p2s_conta_pagar_oid')
      .single();

    if (error) throw error;

    registrarLogAuditoria({
      usuario_nome: perfil.nome,
      acao: 'EDITOU OP',
      setor: 'OP',
      equipamento_id: opId,
    });

    // =========================================================
    // SINCRONIZA A EDIÇÃO COM O PRIMESTART
    // Se esta OP já tinha sido enviada pro ERP (p2s_conta_pagar_oid
    // preenchido), reflete a alteração na mesma Conta a Pagar — usuário
    // pediu que editar a OP também atualize o PrimeStart, não só a criação.
    // Nunca bloqueia a edição em si (ERP fora do ar, etc.).
    // =========================================================
    try {
      await atualizarContaPagarParaOP(opAtualizada, perfil.nome);
    } catch (p2sError) {
      console.error("A OP foi editada, mas houve um erro ao sincronizar com o PrimeStart:", p2sError);
    }

    revalidatePath('/admin');
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

// ============================================================================
// DISPARO DE E-MAIL VIA SMTP COM MAGIC LINK E DATA TRATADA (PT-BR)
// ----------------------------------------------------------------------------
// enviarEmailOPInterno() faz o trabalho de fato e só é chamada a partir deste
// arquivo (por criarOP, já validado, e pela action pública abaixo) — não tem
// checagem de sessão própria porque não é, e não deve ser, exposta ao cliente.
// ============================================================================
// Movida para efeitosNovaOp.ts (compartilhada com a OP da pensão alimentícia).
const enviarEmailOPInterno = enviarEmailOP;

// Versão exposta como Server Action (usada pelos botões "Receber Cópia" e
// "Reenviar" nas páginas responsavel/financeiro). Exige um access_token válido,
// busca a OP direto do banco pelo id (nunca confia num objeto "op" vindo do
// cliente) e envia sempre para o e-mail do próprio usuário autenticado — nunca
// para um destinatário arbitrário informado na chamada — para que esta action
// não possa virar um "relay" de e-mails para terceiros.
export async function dispararEmailOP(opId: string, accessToken: string, apenasCopia: boolean = false) {
  const acesso = await validarAcessoAlgumaRota(accessToken, ['/admin/op/responsavel', '/admin/financeiro/ops']);
  if (!acesso.ok) return { success: false, message: acesso.message };
  const { perfil } = acesso;
  // Ver OP de outro responsável: só com acesso completo ao Financeiro (permissão + 2FA)
  const temFinanceiro = (await validarAcesso(accessToken, '/admin/financeiro/ops')).ok;

  try {
    const { data: op, error } = await supabaseAdmin
      .from('op_ordens_pagamento')
      .select('*')
      .eq('id', opId)
      .single();

    if (error) throw error;

    const podeVerTudo = temFinanceiro || ehAltaGestaoOP(perfil.permissaoBruta);
    if (!podeVerTudo && (op.responsavel_nome || '').toUpperCase().trim() !== perfil.nome.toUpperCase().trim()) {
      return { success: false, message: 'Você não tem permissão para ver esta OP.' };
    }

    if (!perfil.email) {
      return { success: false, message: 'Não foi possível identificar o seu e-mail cadastrado.' };
    }

    return await enviarEmailOPInterno(op, perfil.email, apenasCopia);
  } catch (error: any) {
    console.error("Erro ao localizar OP para envio de e-mail:", error);
    return { success: false, message: error.message };
  }
}

// Assinatura das Ordens de Pagamento agora é feita via Autentique — ver
// app/admin/op/actions-assinatura.ts (envio, consulta e arquivamento do PDF
// assinado) e app/api/webhooks/autentique/route.ts (atualização de status).
