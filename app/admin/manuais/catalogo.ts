// Catálogo do hub Manuais (2026-11-23). Lista o que existe; o conteúdo de
// cada manual fica em ./conteudo/<slug>.ts, GERADO por
// `npm run manuais` (scripts/gerar-manuais.mts) a partir das fontes em
// docs/manuais/ — Markdown exportado do documento do Claude + telas — ou de um
// PDF. Para atualizar um manual: troque a fonte, ajuste `atualizadoEm` aqui e
// rode o script de novo.
//
// `restrito`: só essas permissões (normalizadas) abrem o manual, além do
// Administrador. A página da lista esconde; a action recusa.

export type GrupoManual = 'SISTEMA' | 'TESTES' | 'TECNICO' | 'ANTIGO';

export interface ManualCatalogo {
  slug: string;
  titulo: string;
  descricao: string;
  grupo: GrupoManual;
  icone: string;
  atualizadoEm: string; // AAAA-MM-DD
  fonte?: string;       // Markdown em docs/ (vira página)
  pdf?: string;         // PDF em docs/ (vira download / leitor de PDF)
  restrito?: string[];
  aviso?: string;
}

export const GRUPOS: { grupo: GrupoManual; titulo: string; descricao: string }[] = [
  { grupo: 'SISTEMA', titulo: 'Manuais do sistema', descricao: 'Como usar cada parte do Rentech WEB no dia a dia.' },
  { grupo: 'TESTES', titulo: 'Testes', descricao: 'Roteiros para conferir o sistema antes de uma mudança grande.' },
  { grupo: 'TECNICO', titulo: 'Documentos técnicos', descricao: 'Integrações e decisões para a diretoria e a contabilidade.' },
  { grupo: 'ANTIGO', titulo: 'Versões antigas', descricao: 'Material anterior, mantido para consulta.' },
];

const SO_GESTAO = ['ADMINISTRADOR', 'DIRETORIA'];

export const MANUAIS: ManualCatalogo[] = [
  {
    slug: 'locacao', titulo: 'Sistema de Locação', grupo: 'SISTEMA', icone: '🎛️', atualizadoEm: '2026-12-18',
    descricao: 'O ciclo completo com as telas reais: cliente, pedido e orçamento, reserva, agenda, saída, retorno, ocorrências de avaria/extravio, faturamento, cobrança e recebimento.',
    fonte: 'docs/manuais/locacao.md',
  },
  {
    slug: 'cadastros', titulo: 'Cadastros do sistema', grupo: 'SISTEMA', icone: '🗂️', atualizadoEm: '2026-12-18',
    descricao: 'Clientes e fornecedores, produtos, marcas, eventos, plano de contas, os papéis comerciais na Ficha do RH e o religamento de colaborador (histórico de vínculos), com as regras antes e depois da virada.',
    fonte: 'docs/manuais/cadastros.md',
  },
  {
    slug: 'parceiros', titulo: 'Clientes e fornecedores (Parceiros)', grupo: 'SISTEMA', icone: '🤝', atualizadoEm: '2026-12-16',
    descricao: 'Cadastrar cliente e fornecedor (gráfica, engenheiro, papelaria…), Ramo / serviço, contatos, carteira do vendedor, bloqueio e os cadastros que vieram do P2S.',
    fonte: 'docs/manuais/parceiros.md',
  },
  {
    slug: 'relatorios', titulo: 'Relatórios do sistema', grupo: 'SISTEMA', icone: '📊', atualizadoEm: '2026-11-29',
    descricao: 'Todos os relatórios por área (Gestão e vendas, RH, Financeiro, Operacional e Diretoria), o que cada um mostra e o link para abrir — inclusive o Custo da Folha com projeção e simulador.',
    fonte: 'docs/manuais/relatorios.md',
  },
  {
    slug: 'inventario-estoque', titulo: 'Inventário de Estoque', grupo: 'SISTEMA', icone: '📦', atualizadoEm: '2026-12-17',
    descricao: 'Passo a passo da contagem do depósito: abrir o inventário, contar por quantidade, ler os patrimônios, conferir as divergências e aplicar — e como registrar itens parados em manutenção/avaria com "Não movimentar estoque".',
    fonte: 'docs/manuais/inventario-estoque.md',
  },
  {
    slug: 'inventario-virada', titulo: 'Inventário da virada', grupo: 'SISTEMA', icone: '🔑', atualizadoEm: '2026-12-17',
    descricao: 'Roteiro do dia da virada: a ordem certa (depois de migrar as OS), a preparação, a contagem completa e o que muda no estoque depois.',
    fonte: 'docs/manuais/inventario-virada.md',
  },
  {
    slug: 'suporte-chamados', titulo: 'Suporte e Chamados', grupo: 'SISTEMA', icone: '🎧', atualizadoEm: '2026-11-17',
    descricao: 'Como abrir, acompanhar e fechar um chamado, prioridades e prazos, e o que faz quem atende.',
    fonte: 'docs/manuais/suporte-chamados.md',
  },
  {
    slug: 'diretor-ia', titulo: 'Diretor (IA)', grupo: 'SISTEMA', icone: '🧭', atualizadoEm: '2026-12-18',
    descricao: 'Relatórios, alertas, caixa, chat e parâmetros do Diretor (IA), com as fontes antes e depois da virada da chave.',
    fonte: 'docs/manuais/diretor-ia.md', restrito: SO_GESTAO, // mesma audiência da tela /admin/diretoria
  },
  {
    slug: 'ponto-whatsapp', titulo: 'Ponto via WhatsApp', grupo: 'SISTEMA', icone: '🕒', atualizadoEm: '2026-11-23',
    descricao: 'Registro, justificativa, abono e folga pelo WhatsApp, lembretes do dia seguinte, Portal e app, painel do RH e dos gestores, a segurança do registro e o AFD da Portaria 671.',
    fonte: 'docs/manuais/ponto-whatsapp.md',
  },
  {
    slug: 'feriados', titulo: 'Feriados', grupo: 'SISTEMA', icone: '📅', atualizadoEm: '2026-12-16',
    descricao: 'Feriados nacionais, estaduais e municipais por empresa, o botão Buscar feriados do ano (BrasilAPI + agente de IA com a lei de cada data) e o cadastro manual.',
    fonte: 'docs/manuais/feriados.md',
  },
  {
    slug: 'frota-checklist', titulo: 'Checklist de Veículos e Rodízio', grupo: 'SISTEMA', icone: '🚦', atualizadoEm: '2026-12-17',
    descricao: 'Checklist de saída e volta da frota, o aviso de rodízio de São Paulo ao escolher o veículo (ciente, responsabilidade ou autorização do gestor), onde a gestão vê e as suspensões do rodízio.',
    fonte: 'docs/manuais/frota-checklist.md',
  },
  {
    slug: 'convencao-coletiva', titulo: 'Convenção Coletiva', grupo: 'SISTEMA', icone: '📜', atualizadoEm: '2026-12-05',
    descricao: 'Cadastro por vigência em RH → Parâmetros (com leitura do PDF pela IA): extras mínimos dos Modelos de Contrato, trava do início das férias com exceção, piso, VR mínimo, adiantamento e o aviso prévio (inclusive o especial) na Rescisão.',
    fonte: 'docs/manuais/convencao-coletiva.md',
  },
  {
    slug: 'pensao-alimenticia', titulo: 'Pensão Alimentícia', grupo: 'SISTEMA', icone: '⚖️', atualizadoEm: '2026-12-16',
    descricao: 'Cadastro na aba Bônus e Descontos do Holerite (valor fixo ou % sobre a base escolhida), desconto no holerite, no 13º e nas férias, e a OP do beneficiário criada no fechamento com vencimento na data do pagamento.',
    fonte: 'docs/manuais/pensao-alimenticia.md',
  },
  {
    slug: 'decimo-terceiro', titulo: '13º Salário', grupo: 'SISTEMA', icone: '🎄', atualizadoEm: '2026-12-18',
    descricao: 'Via Empresa (parcelas digitadas, fechamento, assinatura) e Via Contabilidade (os 2 holerites, leitura do valor, assinatura), envio de assinaturas para todos, pagamento pelo lote PIX com baixa na confirmação do Itaú e a lista de quem fica sem 13º.',
    fonte: 'docs/manuais/decimo-terceiro.md',
  },
  {
    slug: 'ferias', titulo: 'Férias e Afastamentos', grupo: 'SISTEMA', icone: '🏖️', atualizadoEm: '2026-12-18',
    descricao: 'Prazos e agendamento (inclusive o período em aquisição para as férias coletivas), importação em lote do aviso e do recibo da contabilidade, pagamento Via Empresa e Via Contabilidade com prévia, assinatura e lote, e os afastamentos.',
    fonte: 'docs/manuais/ferias.md',
  },
  {
    slug: 'beneficios', titulo: 'Benefícios', grupo: 'SISTEMA', icone: '🎁', atualizadoEm: '2026-12-18',
    descricao: 'Cadastro por colaborador, como o mês é calculado (desligamento, férias, recesso e valor único ÷ 22), Gerar Grid e Gerar Benefício por empresa, Recesso / Ausência, pedidos Flash e Benefícios por Mês.',
    fonte: 'docs/manuais/beneficios.md',
  },
  {
    slug: 'pagamentos-itau', titulo: 'Pagamentos pelo Itaú (OP e lote)', grupo: 'SISTEMA', icone: '💸', atualizadoEm: '2026-12-18',
    descricao: 'Como cada forma de pagamento da OP sai do Itaú: PIX por chave, por agência/conta e por QR Code / copia e cola (boleto com QR) pela API; boleto só com código de barras pelo arquivo SISPAG.',
    fonte: 'docs/manuais/pagamentos-itau.md',
  },
  {
    slug: 'roteiro-testes-locacao', titulo: 'Roteiro de testes da locação', grupo: 'TESTES', icone: '✅', atualizadoEm: '2026-12-17',
    descricao: 'As 12 partes que precisam estar aprovadas antes da virada da chave, com as regras da fase paralela.',
    fonte: 'docs/manuais/roteiro-testes-locacao.md',
  },
  {
    slug: 'integracao-p2s', titulo: 'Integração Rentech + PrimeStart via API', grupo: 'TECNICO', icone: '🔌', atualizadoEm: '2026-11-23',
    descricao: 'O que o sistema lê e escreve no PrimeStart: sincronizações, OP para Conta a Pagar, baixas, devolução, conciliação e o desligamento depois da virada.',
    fonte: 'docs/manuais/integracao-p2s.md', restrito: SO_GESTAO,
  },
  {
    slug: 'emissor-fiscal', titulo: 'Emissor fiscal para a locação', grupo: 'TECNICO', icone: '🧾', atualizadoEm: '2026-11-17',
    descricao: 'Recomendação do emissor de notas e os pontos para confirmar com a contabilidade.',
    fonte: 'docs/manuais/emissor-fiscal.md', restrito: SO_GESTAO,
  },
  {
    slug: 'ponto-whatsapp-2026-07', titulo: 'Ponto via WhatsApp (julho de 2026)', grupo: 'ANTIGO', icone: '🕒', atualizadoEm: '2026-07-12',
    descricao: 'Primeira versão do manual do ponto, com a implantação e a referência de arquivos.',
    pdf: 'docs/Manual - Ponto via WhatsApp.pdf', restrito: SO_GESTAO,
    aviso: 'Versão de julho de 2026, antes da folga, dos lembretes, do turno noturno, do Portal e do app. Para o dia a dia, use o manual Ponto via WhatsApp atual.',
  },
  {
    slug: 'rentech-web-2026-07', titulo: 'Manual Rentech WEB (julho de 2026)', grupo: 'ANTIGO', icone: '📘', atualizadoEm: '2026-07-12',
    descricao: 'Acesso, configuração e funcionalidades do sistema, gerado a partir do código em julho de 2026.',
    fonte: 'docs/MANUAL.md', pdf: 'docs/Manual-Rentech-Web.pdf', restrito: SO_GESTAO,
    aviso: 'Versão de julho de 2026: várias partes do sistema mudaram desde então. Para o dia a dia, prefira os manuais do sistema.',
  },
];

export const manualPorSlug = (slug: string) => MANUAIS.find(m => m.slug === slug) || null;

export function podeVerManual(m: ManualCatalogo, permissaoNormalizada: string): boolean {
  if (!m.restrito?.length) return true;
  return permissaoNormalizada === 'ADMINISTRADOR' || m.restrito.includes(permissaoNormalizada);
}
