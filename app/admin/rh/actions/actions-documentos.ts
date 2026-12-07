'use server';

// app/admin/rh/actions-documentos.ts
// Grava no Supabase Storage os PDFs separados por funcionário (adiantamento /
// holerite mensal) e registra o ponteiro em folha_documentos_contabeis.
// A separação por página é feita no CLIENTE (pdf-lib); aqui recebemos cada
// pedaço já em base64 e persistimos.
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcessoAlgumaRota, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { extrairTextoPdf, identificarFuncionarioNoTexto } from '../../../lib/textract';
import { zerarLeituraPensao } from '../../../lib/pensaoContabil';

type Resultado = { ok: boolean; erro?: string; info?: any };

const BUCKET = 'documentos-folha';
// Usado pela tela de separar holerites da contabilidade (SepararHolerites):
// aba de /admin/rh/holerite e /admin/financeiro/rh (adiantamento e mensal),
// /admin/rh/decimo-terceiro (13º) e /admin/rh/rescisao (recibo de rescisão);
// e pela leitura dos PDFs de férias em /admin/rh/ferias-afastamentos.
const ROTAS_PERMITIDAS = ['/admin/rh/holerite', '/admin/financeiro/rh', '/admin/rh/decimo-terceiro', '/admin/rh/ferias-afastamentos', '/admin/rh/rescisao'];

async function validarAcessoDocumentos(accessToken: string) {
  return validarAcessoAlgumaRota(accessToken, ROTAS_PERMITIDAS);
}

const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();

// ============================================================================
// SALVAR DOCUMENTOS SEPARADOS (lote de uma importação)
// Cada item: { funcionarioNome, pdfBase64, paginaOrigem }
// ============================================================================
export async function salvarDocumentosContabeisAction(payload: {
  mesReferencia: string;
  tipo: 'ADIANTAMENTO' | 'HOLERITE_MENSAL' | 'DECIMO_TERCEIRO' | 'FERIAS' | 'RESCISAO_CONTABILIDADE';
  nomeArquivoOrigem: string;
  importadoPor: string;
  itens: { funcionarioNome: string; pdfBase64: string; paginaOrigem: number; confiancaMatch?: 'ALTA' | 'MEDIA' | 'MANUAL' }[];
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDocumentos(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  const { mesReferencia, tipo, nomeArquivoOrigem, importadoPor, itens } = payload;

  if (!itens.length) return { ok: false, erro: 'Nenhuma página para salvar.' };

  const salvos: string[] = [];
  const falhas: string[] = [];

  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const nomesLote = Array.from(new Set(itens.map(i => i.funcionarioNome)));
    const { data: funcsLote } = await db.from('folha_funcionarios').select('nome_completo, empresa_id').in('nome_completo', nomesLote);
    const empresaPorNome: Record<string, number | null> = {};
    (funcsLote || []).forEach(f => { empresaPorNome[f.nome_completo] = f.empresa_id; });

    for (const item of itens) {
      if (!empresaPermitida(empresasPermitidas, empresaPorNome[item.funcionarioNome])) {
        falhas.push(`${item.funcionarioNome}: sem permissão para gravar documentos deste funcionário.`);
        continue;
      }

      const bytes = Buffer.from(item.pdfBase64, 'base64');
      const path = `${mesReferencia}/${tipo.toLowerCase()}/${slug(item.funcionarioNome)}.pdf`;

      // Sobe (upsert) o PDF no Storage
      const { error: upErr } = await db.storage.from(BUCKET).upload(path, bytes, {
        contentType: 'application/pdf', upsert: true
      });
      if (upErr) { falhas.push(`${item.funcionarioNome}: ${upErr.message}`); continue; }

      // Registra o ponteiro (upsert por funcionário+mês+tipo). Reimportar troca
      // o PDF, então o valor lido do arquivo anterior deixa de valer: zera o
      // cache do OCR pra forçar nova leitura. Sem isso o recibo seguia com o
      // valor velho — caso Katia, out/2026 (R$ 1.666,16 do arquivo importado
      // em 04/10 no lugar do líquido real de R$ 2.178,74 do PDF de 04/11).
      const { error: dbErr } = await db.from('folha_documentos_contabeis').upsert({
        funcionario_nome: item.funcionarioNome,
        empresa_id: empresaPorNome[item.funcionarioNome] ?? null,
        mes_referencia: mesReferencia,
        tipo,
        storage_path: path,
        pagina_origem: item.paginaOrigem,
        nome_arquivo_origem: nomeArquivoOrigem,
        confianca_match: item.confiancaMatch || 'MANUAL',
        importado_por: importadoPor || null,
        importado_em: new Date().toISOString(),
        valor_ocr: null,
        ocr_processado_em: null
      }, { onConflict: 'funcionario_nome,mes_referencia,tipo' });
      if (dbErr) { falhas.push(`${item.funcionarioNome}: ${dbErr.message}`); continue; }
      await zerarLeituraPensao(db, item.funcionarioNome, mesReferencia, tipo);

      salvos.push(item.funcionarioNome);
    }

    return { ok: salvos.length > 0, info: { salvos: salvos.length, total: itens.length, falhas } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// ELEGÍVEIS À SEPARAÇÃO — ativos cujo contrato recebe holerite da
// contabilidade (null conta como sim, igual a /admin/financeiro/rh), em ordem
// alfabética. Usado pelo Separar Holerites do 13º.
// ============================================================================
export async function listarElegiveisHoleriteContabAction(payload: { empresaId?: number | null }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDocumentos(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { data: regras } = await db.from('folha_parametros').select('nome_regra, recebe_holerite_contabilidade');
    const contratos = new Set((regras || []).filter(r => r.recebe_holerite_contabilidade !== false).map(r => r.nome_regra));
    let q = db.from('folha_funcionarios').select('nome_completo, tipo_contrato, empresa_id').eq('ativo', true).order('nome_completo');
    if (payload.empresaId) q = q.eq('empresa_id', payload.empresaId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const elegiveis = (data || [])
      .filter(f => contratos.has(f.tipo_contrato) && empresaPermitida(empresasPermitidas, f.empresa_id))
      .map(f => ({ nome_completo: f.nome_completo, tipo_contrato: f.tipo_contrato }));
    return { ok: true, info: { elegiveis } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// OCR — IDENTIFICAR FUNCIONÁRIO NA PÁGINA (AWS Textract)
// Lê o texto da página isolada e tenta casar com um dos nomes elegíveis.
// Mesmo mecanismo (app/lib/textract.ts) usado para ler valores no Financeiro.
// Nunca "chuta": se o nome não aparecer com segurança, devolve nome: null e
// a tela mantém a associação manual/posicional para revisão.
// ============================================================================
export async function identificarFuncionarioOcrAction(payload: {
  pdfBase64: string;
  nomesElegiveis: string[];
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDocumentos(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  try {
    const texto = await extrairTextoPdf(payload.pdfBase64);
    if (!texto) return { ok: false, erro: 'Nenhum texto detectado pela AWS.' };

    const match = identificarFuncionarioNoTexto(texto, payload.nomesElegiveis);
    if (!match) {
      return { ok: false, erro: 'Não foi possível identificar o funcionário com segurança.', info: { _textoLido: texto.substring(0, 500) } };
    }
    return { ok: true, info: { nome: match.nome, confianca: match.confianca, _textoLido: texto.substring(0, 500) } };
  } catch (e: any) {
    return { ok: false, erro: 'Falha na comunicação com a AWS: ' + e.message };
  }
}

// ============================================================================
// LISTAR DOCUMENTOS de um mês (para conferência / status)
// ============================================================================
export async function listarDocumentosContabeisAction(payload: {
  mesReferencia: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDocumentos(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    let q = db
      .from('folha_documentos_contabeis')
      .select('funcionario_nome, tipo, storage_path, pagina_origem, importado_em')
      .eq('mes_referencia', payload.mesReferencia)
      .order('funcionario_nome');
    if (empresasPermitidas) q = q.or(`empresa_id.is.null,empresa_id.in.(${empresasPermitidas.join(',') || '0'})`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return { ok: true, info: { documentos: data || [] } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// GERAR SIGNED URL para baixar/visualizar um documento
// ============================================================================
export async function urlDocumentoContabilAction(payload: {
  funcionarioNome: string; mesReferencia: string; tipo: 'ADIANTAMENTO' | 'HOLERITE_MENSAL' | 'DECIMO_TERCEIRO' | 'FERIAS' | 'AVISO_FERIAS' | 'RESCISAO_CONTABILIDADE';
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcessoDocumentos(accessToken);
  if (!acesso.ok) return { ok: false, erro: acesso.message };

  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const { data: func } = await db.from('folha_funcionarios').select('empresa_id').eq('nome_completo', payload.funcionarioNome).maybeSingle();
    if (!empresaPermitida(empresasPermitidas, func?.empresa_id)) {
      return { ok: false, erro: 'Você não tem permissão para acessar este documento.' };
    }

    const path = `${payload.mesReferencia}/${payload.tipo.toLowerCase()}/${slug(payload.funcionarioNome)}.pdf`;
    const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 60 * 10);
    if (error) throw new Error(error.message);
    return { ok: true, info: { url: data.signedUrl } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}