// Disparo de WhatsApp para automações cadastradas em parametros_automacoes (tela
// Agendamentos e Disparos). Antes de enviar, respeita o "disjuntor" (`ativo`),
// o canal, a lista de `destinatarios` (vazio = todos os funcionários ativos
// com celular; com nomes = só eles) e usa o template salvo em `mensagem`,
// substituindo placeholders {{assim}} — nada disso depende mais de código.
import { transporteSmtp } from './cofre/smtp';
import { supabaseAdmin } from './supabase';
import { resolverProvedorAutomacao, enviarComJanela, type ProvedorAutomacao, type TemplateMeta } from './whatsapp';
import { carregarNomesEmpresas, nomeEmpresaPara } from './empresa';
import { registrarLogAuditoria } from '../actions';
import { listarPontoIncompletoOntem, listarSemPontoOntem, conversaAtivaComBot, gravarConversaLembrete, type DestinatarioLembretePonto } from './lembretePontoIncompleto';

interface ResultadoDisparoAutomacao {
  disparado: boolean; // false se a automação está desativada, sem canal WhatsApp ou sem mensagem configurada
  disparos: number;
  erros: string[];
}

function preencherTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, chave) => (vars[chave] !== undefined ? String(vars[chave]) : match));
}

// Brasil não observa mais horário de verão (abolido em 2019), então
// America/Sao_Paulo é sempre UTC-3 fixo — mesmo cálculo usado em
// app/api/cron/motor/route.ts e app/lib/documentos.ts.
function hojeNoBrasil(): Date {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
}

// Funcionários ativos, com celular, cujo mês/dia de nascimento batem com hoje
// (o ano de nascimento é ignorado). Usado pelo público 'ANIVERSARIANTES_FUNCIONARIOS'.
// empresaId (opcional): quando a automação está presa a uma empresa, restringe
// os aniversariantes a ela — funcionário sem empresa definida (histórico)
// continua entrando, mesmo critério usado no resto do sistema.
async function listarAniversariantesFuncionarios(db: ReturnType<typeof supabaseAdmin>, empresaId: number | null): Promise<Destinatario[]> {
  const hoje = hojeNoBrasil();
  const mes = hoje.getMonth();
  const dia = hoje.getDate();

  let query = db
    .from('folha_funcionarios')
    .select('nome_completo, celular, data_nascimento, empresa_id')
    .eq('ativo', true)
    .not('celular', 'is', null)
    .not('data_nascimento', 'is', null);
  if (empresaId) query = query.or(`empresa_id.is.null,empresa_id.eq.${empresaId}`);
  const { data } = await query;

  return ((data || []) as (Destinatario & { data_nascimento: string })[])
    .filter(f => {
      const nascimento = new Date(`${f.data_nascimento}T00:00:00`);
      return nascimento.getMonth() === mes && nascimento.getDate() === dia;
    })
    .map(f => ({ nome_completo: f.nome_completo, celular: f.celular, empresa_id: f.empresa_id }));
}

// `empresa_id` acompanha o destinatário pra que {{empresa}} na mensagem (e o
// parâmetro correspondente no Message Template) cite a empresa DELE.
interface Destinatario {
  nome_completo: string;
  celular: string;
  empresa_id: number | null;
  // Variáveis só deste destinatário (público dinâmico que calcula algo por pessoa)
  vars?: Record<string, string>;
  // Público PONTO_INCOMPLETO_ONTEM: dados pra gravar a conversa depois do envio
  lembretePonto?: DestinatarioLembretePonto;
}

interface LinhaAutomacaoWhatsApp {
  chave: string;
  ativo: boolean;
  canais: string[];
  destinatarios: string[];
  mensagem: string | null;
  provedor_whatsapp: string | null;
  meta_template_nome: string | null;
  meta_template_idioma: string | null;
  meta_template_variaveis: string[] | null;
  publico_dinamico: string | null;
  empresa_id: number | null;
}

const CAMPOS_AUTOMACAO_WHATSAPP = 'chave, ativo, canais, destinatarios, mensagem, provedor_whatsapp, meta_template_nome, meta_template_idioma, meta_template_variaveis, publico_dinamico, empresa_id';

// Dispara uma linha de parametros_automacoes já carregada — reaproveitado tanto
// pelo disparo por `chave` (motor de Cron, que já sabe a chave exata) quanto
// pelo disparo por `evento_sistema` (que pode casar 0, 1 ou várias linhas).
async function executarDisparoWhatsApp(db: ReturnType<typeof supabaseAdmin>, automacao: LinhaAutomacaoWhatsApp, contexto: Record<string, string | number>): Promise<ResultadoDisparoAutomacao> {
  if (automacao.ativo === false || !(automacao.canais || []).includes('WhatsApp')) {
    return { disparado: false, disparos: 0, erros: [] };
  }
  if (!automacao.mensagem) {
    return { disparado: false, disparos: 0, erros: ['Automação sem mensagem configurada.'] };
  }

  let funcionarios: Destinatario[];
  if (automacao.publico_dinamico === 'ANIVERSARIANTES_FUNCIONARIOS') {
    // Destinatários calculados a cada execução — `destinatarios` não se aplica aqui.
    funcionarios = await listarAniversariantesFuncionarios(db, automacao.empresa_id);
  } else if (automacao.publico_dinamico === 'PONTO_INCOMPLETO_ONTEM' || automacao.publico_dinamico === 'SEM_PONTO_ONTEM') {
    // Lembretes de ponto de ontem (ver lembretePontoIncompleto.ts): só entrada
    // ou só saída → justificar; nenhuma batida num dia de trabalho → abonar.
    const lista = automacao.publico_dinamico === 'PONTO_INCOMPLETO_ONTEM'
      ? await listarPontoIncompletoOntem(db, automacao.empresa_id)
      : await listarSemPontoOntem(db, automacao.empresa_id);
    funcionarios = lista.map(d => ({ nome_completo: d.nome_completo, celular: d.celular, empresa_id: d.empresa_id, vars: d.vars, lembretePonto: d }));
  } else {
    const destinatarios: string[] = automacao.destinatarios || [];
    let query = db
      .from('folha_funcionarios')
      .select('nome_completo, celular, empresa_id')
      .eq('ativo', true)
      .not('celular', 'is', null);

    if (destinatarios.length > 0) {
      // Lista explícita de nomes — respeita a escolha manual do admin, não
      // filtra por empresa de novo (ela já reflete quem foi selecionado).
      query = query.in('nome_completo', destinatarios);
    } else if (automacao.empresa_id) {
      // "Todos os funcionários ativos" — sem isso, disparava pra Rentech E
      // AlfaLight juntas. Funcionário sem empresa definida ainda entra.
      query = query.or(`empresa_id.is.null,empresa_id.eq.${automacao.empresa_id}`);
    }

    const { data } = await query;
    funcionarios = (data || []) as Destinatario[];
  }

  // Resolve o provedor (Z-API ou Meta) uma única vez antes do loop — evita
  // uma leitura no banco por funcionário quando o disparo é em lote.
  // 'PADRAO' (default) segue o interruptor global de Envio; a automação
  // pode fixar Z-API ou Meta explicitamente, ignorando o global.
  const provedor = await resolverProvedorAutomacao((automacao.provedor_whatsapp as ProvedorAutomacao) || 'PADRAO');

  // Uma leitura só pro lote inteiro — {{empresa}} sai da empresa de cada
  // destinatário (ver nomeEmpresaPara), não de um nome fixo no texto.
  const empresas = await carregarNomesEmpresas(db);

  let disparos = 0;
  const erros: string[] = [];
  for (const f of funcionarios) {
    // Lembrete de ponto: quem está no meio de outra conversa com o bot fica
    // pra depois — gravar a conversa do lembrete atropelaria a dele.
    if (f.lembretePonto && await conversaAtivaComBot(db, f.celular, f.nome_completo)) {
      erros.push(`${f.nome_completo} (em outra conversa com o bot)`);
      continue;
    }

    const vars: Record<string, string | number> = {
      primeiro_nome: f.nome_completo.split(' ')[0],
      nome_completo: f.nome_completo,
      empresa: nomeEmpresaPara(empresas, f.empresa_id, automacao.empresa_id),
      ...contexto,
      ...(f.vars || {}),
    };
    const texto = preencherTemplate(automacao.mensagem, vars);

    // Template da Meta (se configurado) — os parâmetros variam por
    // funcionário porque dependem de `vars` (ex: primeiro_nome).
    const templateMeta: TemplateMeta | null = automacao.meta_template_nome ? {
      nome: automacao.meta_template_nome,
      idioma: automacao.meta_template_idioma || 'pt_BR',
      // A Meta recusa parâmetro de template com quebra de linha, tab ou 4+
      // espaços seguidos (erro 132018) — listas como {{lista}} viriam
      // multilinha. Achata tudo numa linha só, separada por " · ".
      parametros: ((automacao.meta_template_variaveis as string[]) || ['primeiro_nome'])
        .map(v => String(vars[v] ?? '').replace(/\s*\n+\s*/g, ' · ').replace(/\t/g, ' ').replace(/ {4,}/g, '   ').trim()),
    } : null;

    const res = await enviarComJanela(provedor, f.celular, texto, templateMeta);
    if (res.ok) disparos++; else erros.push(f.nome_completo);
    if (res.ok && f.lembretePonto) {
      // A resposta dele ("sim", horário) precisa achar a conversa pronta
      try { await gravarConversaLembrete(db, f.lembretePonto); }
      catch (e: any) { erros.push(`${f.nome_completo} (enviado, mas a conversa não foi gravada: ${e.message})`); }
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  await db.from('parametros_automacoes').update({ ultima_execucao: new Date().toISOString() }).eq('chave', automacao.chave);

  // Log agregado desta execução, usado pelos contadores "Enviados este mês"
  // na tela Agendamentos e Disparos.
  if (disparos > 0) {
    await db.from('parametros_automacoes_envios').insert({ chave: automacao.chave, canal: 'WhatsApp', quantidade: disparos });
  }

  // Um log só por execução (não um por destinatário) — evita inundar
  // logs_auditoria numa automação de massa (ex.: aniversariantes) e cobre os
  // dois caminhos de disparo (CRON e por evento) num lugar só, já que ambos
  // passam por aqui. Antes só o CRON gravava (inline em
  // app/api/cron/motor/route.ts); disparo por evento (Nova OP, Folga,
  // Consignado) nunca tinha log nenhum.
  registrarLogAuditoria({
    usuario_nome: 'AUTOMAÇÃO',
    acao: `DISPAROU AUTOMAÇÃO WHATSAPP (${provedor}): ${automacao.chave}`,
    setor: 'PARÂMETROS / AUTOMAÇÕES',
    equipamento_nome: `${disparos} enviado(s), ${erros.length} falha(s)`,
  });

  return { disparado: true, disparos, erros };
}

// `contexto` traz variáveis extras específicas do evento (ex: {{numero_op}}, {{valor}}
// para o webhook de OP). {{primeiro_nome}} e {{nome_completo}} já vêm prontos do
// cadastro do funcionário destinatário.
export async function dispararAutomacaoWhatsApp(chave: string, contexto: Record<string, string | number> = {}): Promise<ResultadoDisparoAutomacao> {
  const db = supabaseAdmin();

  const { data: automacao } = await db
    .from('parametros_automacoes')
    .select(CAMPOS_AUTOMACAO_WHATSAPP)
    .eq('chave', chave)
    .maybeSingle();

  if (!automacao) return { disparado: false, disparos: 0, erros: [] };
  return executarDisparoWhatsApp(db, automacao as unknown as LinhaAutomacaoWhatsApp, contexto);
}

// Irmã de dispararAutomacaoWhatsApp para automações de tipo WEBHOOK, casadas
// por `evento_sistema` (catálogo fixo, escolhido por dropdown na tela) em vez
// de por `chave` — várias automações podem reagir ao mesmo evento (ex: um
// aviso de WhatsApp pra Operacional e outro pra Diretoria na mesma Nova OP).
export async function dispararAutomacoesPorEventoWhatsApp(eventoSistema: string, contexto: Record<string, string | number> = {}): Promise<ResultadoDisparoAutomacao> {
  const db = supabaseAdmin();

  const { data: automacoes } = await db
    .from('parametros_automacoes')
    .select(CAMPOS_AUTOMACAO_WHATSAPP)
    .eq('tipo', 'WEBHOOK')
    .eq('evento_sistema', eventoSistema)
    .eq('ativo', true);

  let disparado = false;
  let disparos = 0;
  const erros: string[] = [];
  for (const automacao of (automacoes || []) as unknown as LinhaAutomacaoWhatsApp[]) {
    const resultado = await executarDisparoWhatsApp(db, automacao, contexto);
    if (resultado.disparado) disparado = true;
    disparos += resultado.disparos;
    erros.push(...resultado.erros);
  }

  return { disparado, disparos, erros };
}

interface LinhaAutomacaoEmail {
  chave: string;
  ativo: boolean;
  canais: string[];
  destinatarios: string[];
  mensagem: string | null;
  publico_dinamico: string | null;
  empresa_id: number | null;
}

const CAMPOS_AUTOMACAO_EMAIL = 'chave, ativo, canais, destinatarios, mensagem, publico_dinamico, empresa_id';

async function executarDisparoEmail(db: ReturnType<typeof supabaseAdmin>, automacao: LinhaAutomacaoEmail, contexto: Record<string, string | number>, assunto?: string): Promise<ResultadoDisparoAutomacao> {
  if (automacao.ativo === false || !(automacao.canais || []).includes('E-mail')) {
    return { disparado: false, disparos: 0, erros: [] };
  }
  if (!automacao.mensagem) {
    return { disparado: false, disparos: 0, erros: ['Automação sem mensagem configurada.'] };
  }
  // Público dinâmico (aniversariantes, ponto incompleto) não existe no e-mail —
  // sem esta trava, um público novo cairia no "todos os funcionários" abaixo.
  if (automacao.publico_dinamico && automacao.publico_dinamico !== 'PADRAO') {
    return { disparado: false, disparos: 0, erros: [`Público dinâmico "${automacao.publico_dinamico}" ainda não é suportado no canal E-mail.`] };
  }

  const destinatarios: string[] = automacao.destinatarios || [];
  let query = db.from('folha_funcionarios').select('nome_completo, email, empresa_id').eq('ativo', true).not('email', 'is', null);
  if (destinatarios.length > 0) {
    query = query.in('nome_completo', destinatarios);
  } else if (automacao.empresa_id) {
    query = query.or(`empresa_id.is.null,empresa_id.eq.${automacao.empresa_id}`);
  }
  const { data } = await query;
  const funcionarios = (data || []) as { nome_completo: string; email: string; empresa_id: number | null }[];

  if (funcionarios.length === 0) {
    return { disparado: true, disparos: 0, erros: [] };
  }

  const smtp = await transporteSmtp();
  if (!smtp) return { disparado: false, disparos: 0, erros: ['E-mail (SMTP) não configurado.'] };
  const { transporter } = smtp;

  const empresas = await carregarNomesEmpresas(db);

  let disparos = 0;
  const erros: string[] = [];
  for (const f of funcionarios) {
    const vars: Record<string, string | number> = {
      primeiro_nome: f.nome_completo.split(' ')[0],
      nome_completo: f.nome_completo,
      empresa: nomeEmpresaPara(empresas, f.empresa_id, automacao.empresa_id),
      ...contexto,
    };
    // A mensagem do card é escrita para o WhatsApp: no e-mail (texto simples)
    // tira o *negrito* para não sair com asteriscos.
    const texto = preencherTemplate(automacao.mensagem, vars).replace(/\*([^*\n]+)\*/g, '$1');

    try {
      await transporter.sendMail({
        from: `"Sistema Rentech" <${smtp.remetente}>`,
        to: f.email,
        subject: assunto || 'Aviso do Sistema Rentech',
        text: texto,
      });
      disparos++;
    } catch {
      erros.push(f.nome_completo);
    }
  }

  await db.from('parametros_automacoes').update({ ultima_execucao: new Date().toISOString() }).eq('chave', automacao.chave);
  if (disparos > 0) {
    await db.from('parametros_automacoes_envios').insert({ chave: automacao.chave, canal: 'E-mail', quantidade: disparos });
  }

  return { disparado: true, disparos, erros };
}

// Irmã de dispararAutomacaoWhatsApp para o canal "E-mail" — o checkbox de
// E-mail já existia na tela Agendamentos e Disparos, mas nada em parametros_automacoes
// de fato disparava e-mail (só o WhatsApp). Mesma leitura de configuração
// (ativo/canais/destinatarios/mensagem), mesmo `contexto`/placeholders, único
// canal muda: usa `folha_funcionarios.email` em vez de `celular`, e envia via
// SMTP (mesmo transporte usado em app/admin/op/actions.ts).
//
// Não cobre o público dinâmico de aniversariantes (só existe para WhatsApp
// até aqui) — se alguém configurar Aniversariantes + E-mail, retorna erro
// explícito em vez de silenciosamente não enviar nada.
export async function dispararAutomacaoEmail(chave: string, contexto: Record<string, string | number> = {}, assunto?: string): Promise<ResultadoDisparoAutomacao> {
  const db = supabaseAdmin();

  const { data: automacao } = await db
    .from('parametros_automacoes')
    .select(CAMPOS_AUTOMACAO_EMAIL)
    .eq('chave', chave)
    .maybeSingle();

  if (!automacao) return { disparado: false, disparos: 0, erros: [] };
  return executarDisparoEmail(db, automacao as unknown as LinhaAutomacaoEmail, contexto, assunto);
}

// Irmã de dispararAutomacoesPorEventoWhatsApp para o canal E-mail — mesmo
// casamento por `evento_sistema` em vez de `chave`.
export async function dispararAutomacoesPorEventoEmail(eventoSistema: string, contexto: Record<string, string | number> = {}, assunto?: string): Promise<ResultadoDisparoAutomacao> {
  const db = supabaseAdmin();

  const { data: automacoes } = await db
    .from('parametros_automacoes')
    .select(CAMPOS_AUTOMACAO_EMAIL)
    .eq('tipo', 'WEBHOOK')
    .eq('evento_sistema', eventoSistema)
    .eq('ativo', true);

  let disparado = false;
  let disparos = 0;
  const erros: string[] = [];
  for (const automacao of (automacoes || []) as unknown as LinhaAutomacaoEmail[]) {
    const resultado = await executarDisparoEmail(db, automacao, contexto, assunto);
    if (resultado.disparado) disparado = true;
    disparos += resultado.disparos;
    erros.push(...resultado.erros);
  }

  return { disparado, disparos, erros };
}
