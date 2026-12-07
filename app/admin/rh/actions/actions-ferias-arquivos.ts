'use server';

// app/admin/rh/actions/actions-ferias-arquivos.ts
// Importação em lote dos arquivos de férias da contabilidade (pedido do
// usuário, 2026-12-03): a contabilidade manda DOIS PDFs por colaborador — o
// AVISO DE FÉRIAS e o RECIBO DE FÉRIAS. Na aba Pagamento de
// /admin/rh/ferias-afastamentos o usuário solta todos de uma vez; cada página
// é lida (camada nativa; Textract só se for escaneado), o colaborador sai pelo
// CPF da linha "Empregado" (nome como reserva) e o tipo pelo título.
// - Recibo  → folha_documentos_contabeis tipo FERIAS (mesmo registro que
//   Separar Holerites gravava; o líquido já entra como valor_ocr, então o
//   lote PIX e o holerite + contrato funcionam sem "Ler valores").
// - Aviso   → tipo AVISO_FERIAS (.sql/Pendentes/folha_documentos_aviso_ferias.sql).
// Os dois vão juntos (aviso + recibo, num PDF só) para assinatura.
// Chave: colaborador + ano do início do gozo (mes_referencia = "AAAA").
import { PDFDocument } from 'pdf-lib';
import { supabaseAdmin } from '../../../lib/supabase';
import { validarAcesso, obterEmpresasPermitidas, empresaPermitida } from '../../../lib/serverAuth';
import { registrarLogAuditoria } from '../../../actions';
import { extrairTextoNativoPorPagina, extrairTextoPdf, identificarFuncionarioNoTexto } from '../../../lib/textract';
import { lerArquivoFerias, type TipoArquivoFerias } from '../../../lib/arquivosFeriasContab';
import { zerarLeituraPensao } from '../../../lib/pensaoContabil';

type Resultado = { ok: boolean; erro?: string; info?: any };

const ROTA = '/admin/rh/ferias-afastamentos';
const SETOR = 'RECURSOS HUMANOS / FÉRIAS';
const BUCKET = 'documentos-folha';
const TIPO_DOC: Record<TipoArquivoFerias, 'FERIAS' | 'AVISO_FERIAS'> = { RECIBO: 'FERIAS', AVISO: 'AVISO_FERIAS' };

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();

export interface PedacoArquivoFerias {
  nomeArquivo: string;
  paginas: number[];                 // 1-based, no arquivo de origem
  pdfBase64: string;                 // só as páginas deste colaborador
  tipo: TipoArquivoFerias | null;
  cpfLido: string | null;
  nomeLido: string | null;
  funcionarioNome: string | null;
  empresaId: number | null;
  confianca: 'ALTA' | 'MEDIA' | null; // ALTA = CPF; MEDIA = nome
  ano: number | null;
  gozoInicio: string | null;
  gozoFim: string | null;
  liquido: number | null;
  agendamento: 'BATE' | 'DIFERENTE' | 'SEM' | null; // gozo do PDF × folha_ferias
  jaImportado: boolean;
  jaAssinado: boolean;
}

// ============================================================================
// ANALISAR — um arquivo por chamada (a tela manda um por vez, com progresso).
// Não grava nada.
// ============================================================================
export async function analisarArquivoFeriasContabAction(payload: { pdfBase64: string; nomeArquivo: string }, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const original = await PDFDocument.load(Buffer.from(payload.pdfBase64, 'base64'));
    const total = original.getPageCount();
    let nativos: string[] = [];
    try { nativos = await extrairTextoNativoPorPagina(payload.pdfBase64); } catch { /* escaneado/corrompido: Textract por página */ }

    const soPaginas = async (indices: number[]) => {
      const novo = await PDFDocument.create();
      (await novo.copyPages(original, indices)).forEach(p => novo.addPage(p));
      return Buffer.from(await novo.save()).toString('base64');
    };

    // Lê página a página e agrupa as seguidas do mesmo colaborador e tipo
    // (página sem título nem CPF = continuação da anterior).
    const grupos: { indices: number[]; texto: string }[] = [];
    let chaveAnterior = '';
    for (let i = 0; i < total; i++) {
      let texto = nativos[i] || '';
      if (texto.trim().length <= 20) {
        try { texto = await extrairTextoPdf(await soPaginas([i])); } catch { texto = ''; }
      }
      const l = lerArquivoFerias(texto);
      const chave = l.tipo || l.cpf ? `${l.tipo}|${l.cpf || l.nomeLido}` : '';
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && (!chave || chave === chaveAnterior)) {
        ultimo.indices.push(i); ultimo.texto += '\n' + texto;
      } else {
        grupos.push({ indices: [i], texto });
        chaveAnterior = chave;
      }
    }

    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    let qFuncs = db.from('folha_funcionarios').select('id, nome_completo, cpf, empresa_id, ativo');
    if (empresasPermitidas) qFuncs = qFuncs.in('empresa_id', empresasPermitidas.length ? empresasPermitidas : [0]);
    const { data: funcs, error: erroFuncs } = await qFuncs;
    if (erroFuncs) throw new Error(erroFuncs.message);
    // Ativos primeiro: CPF repetido (religado) casa com a ficha ativa.
    const fichas = (funcs || []).slice().sort((a, b) => Number(!!b.ativo) - Number(!!a.ativo));
    const nomesAtivos = fichas.filter(f => f.ativo).map(f => f.nome_completo);

    const pedacos: PedacoArquivoFerias[] = [];
    for (const g of grupos) {
      const l = lerArquivoFerias(g.texto);
      let ficha = l.cpf ? fichas.find(f => (f.cpf || '').replace(/\D/g, '') === l.cpf) : undefined;
      let confianca: PedacoArquivoFerias['confianca'] = ficha ? 'ALTA' : null;
      if (!ficha) {
        const m = identificarFuncionarioNoTexto(l.nomeLido || g.texto, nomesAtivos);
        if (m) { ficha = fichas.find(f => f.nome_completo === m.nome); confianca = 'MEDIA'; }
      }
      const ano = l.gozoInicio ? Number(l.gozoInicio.slice(0, 4)) : null;

      let agendamento: PedacoArquivoFerias['agendamento'] = null;
      let jaImportado = false, jaAssinado = false;
      if (ficha && l.tipo) {
        const { data: periodos } = await db.from('folha_ferias').select('id, data_inicio_gozo')
          .eq('funcionario_nome', ficha.nome_completo).eq('status', 'AGENDADA');
        const doGozo = (periodos || []).find(p => p.data_inicio_gozo === l.gozoInicio);
        agendamento = !l.gozoInicio ? null : doGozo ? 'BATE' : (periodos || []).some(p => String(p.data_inicio_gozo || '').slice(0, 4) === String(ano)) ? 'DIFERENTE' : 'SEM';
        if (ano) {
          const { data: doc } = await db.from('folha_documentos_contabeis').select('id')
            .eq('funcionario_nome', ficha.nome_completo).eq('mes_referencia', String(ano)).eq('tipo', TIPO_DOC[l.tipo]).maybeSingle();
          jaImportado = !!doc;
          const marcadores = [`FERIAS-CONTAB-${ano}`, ...(doGozo ? [`FERIAS-${doGozo.id}`] : [])];
          const { data: assin } = await db.from('folha_holerite_assinaturas').select('status')
            .eq('funcionario_nome', ficha.nome_completo).in('mes_referencia', marcadores);
          jaAssinado = (assin || []).some(a => a.status === 'ASSINADO');
        }
      }

      pedacos.push({
        nomeArquivo: payload.nomeArquivo,
        paginas: g.indices.map(i => i + 1),
        pdfBase64: g.indices.length === total ? payload.pdfBase64 : await soPaginas(g.indices),
        tipo: l.tipo, cpfLido: l.cpf, nomeLido: l.nomeLido,
        funcionarioNome: ficha?.nome_completo || null, empresaId: ficha?.empresa_id ?? null, confianca,
        ano, gozoInicio: l.gozoInicio, gozoFim: l.gozoFim, liquido: l.liquido,
        agendamento, jaImportado, jaAssinado
      });
    }
    return { ok: true, info: { pedacos } };
  } catch (e: any) {
    return { ok: false, erro: `${payload.nomeArquivo}: ${e.message}` };
  }
}

// ============================================================================
// SALVAR — grava os pedaços conferidos na tela (Storage + ponteiro).
// ============================================================================
export async function salvarArquivosFeriasContabAction(payload: {
  itens: { funcionarioNome: string; tipo: TipoArquivoFerias; ano: number; pdfBase64: string; nomeArquivo: string; paginaOrigem: number; liquido: number | null; confianca: 'ALTA' | 'MEDIA' | 'MANUAL' }[];
  usuarioNome: string;
}, accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  const salvos: string[] = [];
  const falhas: string[] = [];
  try {
    if (!payload.itens.length) return { ok: false, erro: 'Nenhum arquivo para salvar.' };
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    const nomes = Array.from(new Set(payload.itens.map(i => i.funcionarioNome)));
    const { data: funcs } = await db.from('folha_funcionarios').select('nome_completo, empresa_id').in('nome_completo', nomes);
    const empresaPorNome: Record<string, number | null> = {};
    (funcs || []).forEach(f => { empresaPorNome[f.nome_completo] = f.empresa_id; });

    for (const item of payload.itens) {
      const rotulo = `${item.funcionarioNome} (${item.tipo === 'AVISO' ? 'aviso' : 'recibo'})`;
      if (!(item.funcionarioNome in empresaPorNome)) { falhas.push(`${rotulo}: ficha não encontrada.`); continue; }
      if (!empresaPermitida(empresasPermitidas, empresaPorNome[item.funcionarioNome])) { falhas.push(`${rotulo}: sem permissão para esta empresa.`); continue; }
      if (!(item.ano >= 2020 && item.ano <= 2100)) { falhas.push(`${rotulo}: ano inválido.`); continue; }
      const tipo = TIPO_DOC[item.tipo];
      if (!tipo) { falhas.push(`${rotulo}: tipo inválido.`); continue; }

      const path = `${item.ano}/${tipo.toLowerCase()}/${slug(item.funcionarioNome)}.pdf`;
      const { error: upErr } = await db.storage.from(BUCKET).upload(path, Buffer.from(item.pdfBase64, 'base64'), { contentType: 'application/pdf', upsert: true });
      if (upErr) { falhas.push(`${rotulo}: ${upErr.message}`); continue; }

      const liquido = tipo === 'FERIAS' && item.liquido != null && item.liquido > 0 ? Math.round(item.liquido * 100) / 100 : null;
      const { error: dbErr } = await db.from('folha_documentos_contabeis').upsert({
        funcionario_nome: item.funcionarioNome,
        empresa_id: empresaPorNome[item.funcionarioNome] ?? null,
        mes_referencia: String(item.ano),
        tipo,
        storage_path: path,
        pagina_origem: item.paginaOrigem || 1,
        nome_arquivo_origem: item.nomeArquivo,
        confianca_match: item.confianca,
        importado_por: payload.usuarioNome || null,
        importado_em: new Date().toISOString(),
        // Recibo: o líquido lido na importação já vale como leitura (OCR).
        valor_ocr: liquido,
        ocr_processado_em: liquido != null ? new Date().toISOString() : null
      }, { onConflict: 'funcionario_nome,mes_referencia,tipo' });
      if (dbErr) { falhas.push(`${rotulo}: ${dbErr.message}`); continue; }
      await zerarLeituraPensao(db, item.funcionarioNome, String(item.ano), tipo);
      salvos.push(rotulo);
    }

    if (salvos.length) {
      await registrarLogAuditoria({
        usuario_nome: payload.usuarioNome || 'Sistema',
        acao: `IMPORTOU ${salvos.length} ARQUIVO(S) DE FÉRIAS DA CONTABILIDADE (AVISO/RECIBO)`,
        setor: SETOR, equipamento_nome: nomes.length === 1 ? nomes[0] : `${nomes.length} colaboradores`
      });
    }
    return { ok: salvos.length > 0, erro: salvos.length ? undefined : falhas[0], info: { salvos: salvos.length, total: payload.itens.length, falhas } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================================
// COLABORADORES — lista da tela para corrigir à mão quem o PDF não identificou.
// ============================================================================
export async function colaboradoresArquivosFeriasAction(accessToken: string): Promise<Resultado> {
  const acesso = await validarAcesso(accessToken, ROTA);
  if (!acesso.ok) return { ok: false, erro: acesso.message };
  const db = supabaseAdmin();
  try {
    const empresasPermitidas = await obterEmpresasPermitidas(acesso.perfil.id, acesso.perfil.permissaoNormalizada);
    let q = db.from('folha_funcionarios').select('nome_completo, empresa_id').eq('ativo', true).order('nome_completo');
    if (empresasPermitidas) q = q.in('empresa_id', empresasPermitidas.length ? empresasPermitidas : [0]);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return { ok: true, info: { colaboradores: (data || []).map(f => ({ nome: f.nome_completo as string, empresaId: f.empresa_id as number | null })) } };
  } catch (e: any) {
    return { ok: false, erro: e.message };
  }
}
