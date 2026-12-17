// app/lib/locacao/dadosDocumentos.ts
// Carrega uma ficha com tudo que a PROPOSTA e o CONTRATO precisam (empresa,
// cliente, evento, itens com categoria, composição dos kits, ficha técnica de
// LED, vendedor, parcelas) e monta os dados de cada PDF. 2026-11-17.
// SEM checagem de acesso — quem chama já validou.
import type { supabaseAdmin } from '../supabase';
import { diasInclusivos, hojeISO } from './datas';
import { numeroFichaPorId } from './fichaNumero';
import { sugerirParcelas } from '../financeiro/parcelas';
import { formatarDocumento, nomeCategoria } from './pdfBase';
import { calcularLed, especDoProduto, type EspecLed } from './ledTecnico';
import { contatoVendedor } from './contatoVendedor';
import { PROPOSTA_EXTRAS_PADRAO, PROPOSTA_TERMO_PADRAO, CONTRATO_CLAUSULAS_PADRAO, ROTULO_FORMA_PAGAMENTO } from './textosPadrao';
import { GRUPO_SERVICOS, type DadosPropostaPdf } from './gerarPropostaPdf';
import type { DadosContratoPdf } from './gerarContratoPdf';
import { locaisDaFichaReserva, LOCAL_GERAL, type LocalFicha } from './locaisFicha';
import { linhasChecklist, normalizarChecklist } from './checklistCorporativo';
import { condicaoPorId } from '../financeiro/condicoesPagamentoDb';
import { calcularParcelasCondicao, type CondicaoPagamento } from '../financeiro/condicoesPagamento';

/** Evento corporativo: linhas do checklist para os documentos (null se não for). */
const linhasCorporativo = (f: any) => (f?.evento_corporativo ? linhasChecklist(normalizarChecklist(f.checklist_corporativo)) : null);

type Db = ReturnType<typeof supabaseAdmin>;
const MODALIDADE_ROTULO: Record<string, string> = { DIARIA: 'Por diária', PERIODO: 'Período fechado', MENSAL: 'Mensal' };
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

async function carregarContexto(db: Db, fichaId: number) {
  const { data: f, error } = await db.from('locacao_fichas_reserva').select('*').eq('id', fichaId).single();
  if (error) throw error;
  const [rEmp, rCli, rEv, rItens, rVend, rTit] = await Promise.all([
    db.from('empresas').select('*').eq('id', f.empresa_id).single(),
    db.from('parceiros').select('nome_exibicao, nome_completo, cnpj, cpf, inscricao_estadual, endereco1, numero1, complemento1, bairro1, cidade1, estado1, cep1, telefone1, email1').eq('id', f.parceiro_id).maybeSingle(),
    f.evento_id ? db.from('eventos_feiras').select('nome, local').eq('id', f.evento_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    db.from('locacao_fichas_reserva_itens').select('*, produto:produtos(nome_item, codigo_formatado, unidade, categoria_nome, sub_categoria_nome)').eq('ficha_id', fichaId).order('ordem'),
    contatoVendedor(db, f.vendedor_id, f.vendedor_nome),
    db.from('financeiro_titulos_receber').select('valor, vencimento, status').eq('ficha_id', fichaId).neq('status', 'CANCELADO').order('vencimento'),
  ]);
  for (const r of [rEmp, rCli, rEv, rItens] as any[]) if (r.error) throw r.error;
  const itens: any[] = rItens.data || [];

  // composição dos kits
  const kitIds = itens.filter(i => i.tipo === 'KIT' && i.produto_id).map(i => i.produto_id);
  const composicao = new Map<number, string>();
  if (kitIds.length) {
    const { data: comps } = await db.from('locacao_kit_itens')
      .select('kit_produto_id, quantidade, opcional, componente:produtos!locacao_kit_itens_componente_produto_id_fkey(nome_item)')
      .in('kit_produto_id', kitIds).order('ordem');
    const porKit = new Map<number, string[]>();
    for (const c of (comps || []) as any[]) {
      porKit.set(c.kit_produto_id, [...(porKit.get(c.kit_produto_id) || []), `${n(c.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}x ${c.componente?.nome_item || ''}${c.opcional ? ' (opcional)' : ''}`]);
    }
    for (const [k, l] of porKit) composicao.set(k, l.join(' · '));
  }

  // ficha técnica de LED (tabela pode não existir antes do SQL)
  const led = new Map<number, EspecLed>();
  const prodIds = [...new Set(itens.map(i => i.produto_id).filter(Boolean))];
  if (prodIds.length) {
    const { data } = await db.from('locacao_produto_led').select('*').in('produto_id', prodIds);
    for (const r of (data || []) as any[]) led.set(r.produto_id, r as EspecLed);
  }

  // locais da ficha (salas/estandes): nome de cada item e subtotal por local
  const locais = await locaisDaFichaReserva(db, fichaId);
  const localPorId = new Map(locais.map(l => [l.id, l]));
  const localDoItem = (i: any): LocalFicha | null => (i.local_id ? localPorId.get(i.local_id) ?? null : null);

  const emp: any = rEmp.data, cli: any = rCli.data, ev: any = rEv.data, vend = rVend;
  const nomeEmp = `${emp?.nome_curto || ''} ${emp?.nome || ''}`.toUpperCase();
  const condicao = await condicaoPorId(db, f.condicao_pagamento_id);
  return { f, emp, cli, ev, vend, itens, composicao, led, locais, localDoItem, condicao, titulos: (rTit.data || []) as any[], logo: (/ALFA/.test(nomeEmp) ? 'ALFALIGHT' : 'RENTECH') as 'ALFALIGHT' | 'RENTECH' };
}

const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

function enderecoCliente(cli: any): string | null {
  if (!cli) return null;
  return [
    [cli.endereco1, cli.numero1].filter(Boolean).join(', '), cli.complemento1, cli.bairro1,
    [cli.cidade1, cli.estado1].filter(Boolean).join('/'), cli.cep1 ? `CEP ${cli.cep1}` : null,
  ].filter(Boolean).join(' - ') || null;
}

/** Parcelas: as dos títulos já gerados; senão sugeridas pela condição ("após entrega" conta da saída/montagem). */
function parcelasDaFicha(f: any, titulos: any[], condicao: CondicaoPagamento | null = null): { vencimento: string; valor: number }[] {
  if (titulos.length) return titulos.map(t => ({ vencimento: t.vencimento, valor: n(t.valor) }));
  // condição cadastrada: vencimentos estimados com a fatura hoje
  if (condicao) return calcularParcelasCondicao(n(f.valor_total), condicao.parcelas, { fatura: hojeISO(), inicio: f.data_inicio, fim: f.data_fim, retorno: f.data_retorno || f.data_desmontagem || f.data_fim }).map(p => ({ vencimento: p.vencimento, valor: p.valor }));
  const cond = String(f.condicao_pagamento || '');
  const base = /entrega|montagem|evento/i.test(cond) ? (f.data_saida || f.data_montagem || f.data_inicio) : hojeISO();
  return sugerirParcelas(n(f.valor_total), cond, base, f.data_fim).map(p => ({ vencimento: p.vencimento, valor: p.valor }));
}

export async function montarDadosProposta(db: Db, fichaId: number, mostrarValoresItens: boolean): Promise<DadosPropostaPdf> {
  const { f, emp, cli, ev, vend, itens, composicao, led, locais, localDoItem, titulos, logo, condicao } = await carregarContexto(db, fichaId);
  const comLocais = locais.length > 0;
  return {
    numero: numeroFichaPorId(fichaId),
    emitidaEm: hojeSP(),
    ordemGrupos: comLocais ? [...locais.map(l => l.nome), LOCAL_GERAL] : null,
    subtituloGrupo: comLocais ? Object.fromEntries(locais.filter(l => l.responsavel || l.observacoes).map(l => [l.nome, [l.responsavel ? `Responsável: ${l.responsavel}` : null, l.observacoes].filter(Boolean).join(' · ')])) : null,
    validade: f.validade_orcamento,
    empresa: {
      nome: emp?.nome_curto || emp?.nome || '', razao_social: emp?.razao_social, cnpj: formatarDocumento(emp?.cnpj, null),
      endereco: emp?.endereco, telefone: emp?.telefone, email: emp?.email_contato, site: emp?.site, logo,
    },
    cliente: {
      nome: cli ? (cli.nome_completo || cli.nome_exibicao) : 'Cliente', documento: cli ? formatarDocumento(cli.cnpj, cli.cpf) : null,
      inscricao: cli?.inscricao_estadual || null, endereco: enderecoCliente(cli),
      contato: f.contato_nome, telefone: f.contato_telefone || cli?.telefone1 || null, email: f.contato_email || cli?.email1 || null,
    },
    evento: {
      nome: ev?.nome || null, local: f.local_entrega || ev?.local || null, estande: f.endereco_estande,
      inicio: f.data_inicio, fim: f.data_fim, dias: diasInclusivos(f.data_inicio, f.data_fim), diasCobrados: f.dias_cobrados,
      montagem: f.data_montagem, desmontagem: f.data_desmontagem, saida: f.data_saida, retorno: f.data_retorno,
    },
    modalidade: MODALIDADE_ROTULO[f.modalidade] || f.modalidade,
    // contato da vendedora: Ficha do Funcionário (nossa base), nunca o telefone do P2S
    vendedor: vend?.nome ? { nome: vend.nome, telefone: vend.celular, email: vend.email } : null,
    itens: itens.map(i => {
      const espec = i.produto_id ? especDoProduto(led.get(i.produto_id), i.produto) : null;
      const montagem = espec && n(i.led_largura_m) > 0 && n(i.led_altura_m) > 0 ? calcularLed(espec, n(i.led_largura_m), n(i.led_altura_m)) : null;
      const cat = i.produto?.categoria_nome ? nomeCategoria(i.produto.categoria_nome) : '';
      return {
        tipo: i.tipo, descricao: i.descricao, codigo: i.produto?.codigo_formatado || null, unidade: i.produto?.unidade || null,
        quantidade: n(i.quantidade), dias: i.dias, valor_unitario: n(i.valor_unitario), desconto_valor: n(i.desconto_valor),
        valor_total: n(i.valor_total), composicao: i.tipo === 'KIT' ? composicao.get(i.produto_id) || null : null,
        grupo: comLocais ? (localDoItem(i)?.nome || LOCAL_GERAL) : i.produto_id && cat ? cat : GRUPO_SERVICOS,
        led: montagem ? { montagem, descricao: espec?.descricao_tecnica || null, pitch: espec?.pitch_mm ?? null } : null,
      };
    }),
    totais: { equipamentos: n(f.valor_equipamentos), servicos: n(f.valor_servicos), desconto: n(f.desconto_valor), total: n(f.valor_total) },
    mostrarValoresItens,
    pagamento: {
      forma: f.forma_pagamento ? ROTULO_FORMA_PAGAMENTO[f.forma_pagamento] || f.forma_pagamento : null,
      condicao: f.condicao_pagamento, parcelas: parcelasDaFicha(f, titulos, condicao),
    },
    observacoes: f.observacoes,
    corporativo: linhasCorporativo(f),
    extras: emp?.proposta_extras?.trim() || PROPOSTA_EXTRAS_PADRAO,
    termo: emp?.proposta_condicoes?.trim() || PROPOSTA_TERMO_PADRAO,
  };
}

export async function montarDadosContrato(db: Db, fichaId: number, assinantes?: { papel: string; nome: string }[]): Promise<DadosContratoPdf> {
  const { f, emp, cli, ev, itens, composicao, locais, localDoItem, titulos, logo, condicao } = await carregarContexto(db, fichaId);
  const ehEquip = (i: any) => i.produto_id && (i.tipo === 'EQUIPAMENTO' || i.tipo === 'KIT' || i.tipo === 'OUTRO');
  // com locais: objetos e extras na ordem dos locais (Geral no fim) + subtotal de cada local
  const posLocal = (i: any) => { const l = localDoItem(i); return l ? locais.indexOf(l) : locais.length; };
  const ordenados = locais.length ? [...itens].sort((a, b) => posLocal(a) - posLocal(b)) : itens;
  const porLocal = locais.length
    ? [...locais, null].map(l => ({ nome: l ? l.nome : LOCAL_GERAL, valor: Math.round(itens.filter(i => localDoItem(i) === l).reduce((a, i) => a + n(i.valor_total), 0) * 100) / 100, tem: itens.some(i => localDoItem(i) === l) }))
      .filter(x => x.tem).map(({ nome, valor }) => ({ nome, valor }))
    : null;
  return {
    numero: numeroFichaPorId(fichaId),
    data: hojeSP(),
    empresa: {
      razao_social: emp?.razao_social || emp?.nome || '', cnpj: formatarDocumento(emp?.cnpj, null), endereco: emp?.endereco || null,
      inscricao_estadual: emp?.inscricao_estadual || null, inscricao_municipal: emp?.inscricao_municipal || null, logo,
    },
    cliente: {
      nome: cli ? (cli.nome_completo || cli.nome_exibicao) : 'Cliente', pessoaFisica: !!cli && !cli.cnpj && !!cli.cpf,
      documento: cli ? formatarDocumento(cli.cnpj, cli.cpf) : null, inscricao_estadual: cli?.inscricao_estadual || null,
      logradouro: [cli?.endereco1, cli?.numero1 ? `nº ${cli.numero1}` : null, cli?.complemento1].filter(Boolean).join(', ') || null,
      bairro: cli?.bairro1 || null, cidade: cli?.cidade1 || null, uf: cli?.estado1 || null, cep: cli?.cep1 || null,
    },
    porLocal,
    objetos: ordenados.filter(ehEquip).map(i => ({
      local: locais.length ? (localDoItem(i)?.nome || LOCAL_GERAL) : null,
      codigo: i.produto?.codigo_formatado || '', quantidade: n(i.quantidade),
      descricao: i.descricao + (i.tipo === 'KIT' && composicao.get(i.produto_id) ? ` (${composicao.get(i.produto_id)})` : ''),
    })),
    extras: ordenados.filter(i => !ehEquip(i)).map(i => ({ descricao: i.descricao, dataRef: null, quantidade: n(i.quantidade), local: locais.length ? (localDoItem(i)?.nome || LOCAL_GERAL) : null })),
    inicio: f.data_inicio, termino: f.data_fim, evento: ev?.nome || null,
    local: f.local_entrega || ev?.local || null, estande: f.endereco_estande || null,
    condicao: f.condicao_pagamento || null, forma: f.forma_pagamento ? ROTULO_FORMA_PAGAMENTO[f.forma_pagamento] || f.forma_pagamento : null,
    parcelas: parcelasDaFicha(f, titulos, condicao),
    valores: { locacao: n(f.valor_equipamentos), servicos: n(f.valor_servicos), desconto: n(f.desconto_valor), total: n(f.valor_total) },
    clausulas: emp?.contrato_clausulas?.trim() || CONTRATO_CLAUSULAS_PADRAO,
    corporativo: linhasCorporativo(f),
    assinantes,
  };
}
