'use server';

// app/admin/comercial/parceiros/actions.ts
// Lista de colaboradores para a OP (Ficha do Funcionário). A sincronização de
// parceiros e colaboradores com o P2S foi DESLIGADA em 2026-12-17 e a aba
// Colaboradores saiu da página Parceiros: clientes e fornecedores são
// cadastrados só no sistema (actions-cadastro.ts) e os colaboradores ficam no
// RH — os do P2S foram importados para a Ficha do Funcionário como inativos.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso } from '../../../lib/serverAuth';

type Resultado = { ok: boolean; erro?: string; info?: any };

// ============================================================================
// BUSCA LEVE PRA IMPORT EM /admin/op/nova E /admin/op/responsavel — botão
// "Banco de Colaboradores", independente da Natureza do Pagamento (pedido do
// usuário 2026-09-17). Só os campos que uma OP usa pra preencher o
// favorecido (nome/CPF/telefone/endereço/PIX/conta) — de propósito SEM os
// campos sensíveis de RH que a aba Colaboradores expõe (RG, PIS, título de
// eleitor, raça/cor, deficiência, filiação etc.). Por isso é gateada pela
// permissão de /admin/op/nova, não a mais restrita de ROTA_COLABORADORES —
// quem pode criar OP não precisa ter acesso ao cadastro completo de
// colaboradores só pra puxar nome/CPF de quem vai receber o pagamento.
//
// SÓ folha_funcionarios (2026-09-18, pedido explícito do usuário): antes
// também unia com `colaboradores` (cópia sincronizada do TCustomColaborador
// do PrimeStart, sem PIX/conta estruturados — só o texto livre
// dados_bancarios_obs), pra cobrir quem só existia lá. Usuário pediu pra
// buscar só na nossa própria base (folha_funcionarios), não mais nos dados
// de origem PrimeStart — mesmo que isso deixe de fora quem nunca foi
// cadastrado em folha_funcionarios.
export interface ColaboradorParaOp {
  chave: string; // "folha:<id>" — só identifica a linha na lista, não é salvo em lugar nenhum
  nome: string;
  cpf: string | null;
  telefone: string | null;
  endereco: string | null;
  pix_tipo: string | null;
  pix_chave: string | null;
  banco_codigo: string | null;
  banco_agencia: string | null;
  banco_conta: string | null;
  banco_tipo: string | null;
}

export async function buscarColaboradoresParaOpAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, '/admin/op/nova');
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { data: folha, error: erroFolha } = await db.from('folha_funcionarios')
    .select('id, nome_completo, cpf, celular, endereco, pix_tipo, pix_chave, banco_codigo, banco_agencia, banco_conta, banco_tipo')
    .eq('ativo', true);
  if (erroFolha) return { ok: false, erro: erroFolha.message };

  const registros: ColaboradorParaOp[] = (folha || []).map(f => ({
    chave: `folha:${f.id}`,
    nome: f.nome_completo,
    cpf: f.cpf,
    telefone: f.celular,
    endereco: f.endereco,
    pix_tipo: f.pix_tipo,
    pix_chave: f.pix_chave,
    banco_codigo: f.banco_codigo,
    banco_agencia: f.banco_agencia,
    banco_conta: f.banco_conta,
    banco_tipo: f.banco_tipo,
  }));

  registros.sort((a, b) => a.nome.localeCompare(b.nome));
  return { ok: true, info: { registros } };
}
