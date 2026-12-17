// app/admin/hubsCatalogo.ts
// Cartões de cada hub do painel (2026-12-01). Antes cada lista ficava dentro
// da página do hub; agora mora aqui para a aba "Ordem dos Hubs"
// (Parâmetros → Permissões) conseguir mostrar e reordenar os cartões.
// A ordem que vale na tela é a salva em parametros_hub_ordem (aplicada pelo
// useModuleAccess); sem ordem salva, vale a ordem destas listas.
// Quem vê cada cartão continua decidido em parametros_paginas_permissoes.
import type { ModuloCard } from '../components/ui/ModuleGrid';

// Estrutura dos módulos do sistema. As permissões de cada um NÃO ficam mais
// aqui — vêm da tabela parametros_paginas_permissoes (gerida em /admin/parametros/permissoes),
// buscadas pelo campo "link" (= endereco_route). Isso mantém o hub sempre em
// sincronia com o que a própria página de destino já exige para entrar.
export const MODULOS_SISTEMA: ModuloCard[] = [
  {
    titulo: 'Diretor (IA)',
    descricao: 'Relatório diário de cada empresa: recebimentos, pagamentos, locações, expedição, frota, RH e o que pede atenção.',
    icone: '🧭',
    link: '/admin/diretoria',
    cor: 'border-navy/50 hover:border-navy',
    bgIcon: 'bg-slate-100 text-navy'
  },
  {
    titulo: 'Ordens de Pagamentos',
    descricao: 'Solicite novas Ordens de Pagamento, acompanhe as suas e gerencie assinaturas de contratos.',
    icone: '📋',
    link: '/admin/op',
    cor: 'border-accent/50 hover:border-accent',
    bgIcon: 'bg-blue-50 text-accent'
  }, 
  {
    titulo: 'RH',
    descricao: 'Funcionários, holerites, ponto, benefícios, documentos, férias, rescisões e relatórios de RH.',
    icone: '❤️',
    link: '/admin/rh',
    cor: 'border-rose-500/50 hover:border-rose-500',
    bgIcon: 'bg-rose-50 text-rose-600'
  },
  {
    titulo: 'Financeiro',
    descricao: 'Lotes de pagamento, Ordens de Pagamento, Consignado, contas a pagar e integração bancária.',
    icone: '💰',
    link: '/admin/financeiro',
    cor: 'border-emerald-500/50 hover:border-emerald-500',
    bgIcon: 'bg-emerald-50 text-emerald-600'
  },
  {
    titulo: 'Fiscal',
    descricao: 'NF-e, NFS-e e MDF-e pela Focus NFe: emissão e acompanhamento, manifesto das viagens e parâmetros fiscais.',
    icone: '🏛️',
    link: '/admin/fiscal',
    cor: 'border-slate-500/50 hover:border-slate-500',
    bgIcon: 'bg-slate-50 text-slate-600'
  },
  {
    titulo: 'Comercial',
    descricao: 'Documentos da empresa e da frota, parceiros e cadastro de eventos/feiras.',
    icone: '🤝',
    link: '/admin/comercial',
    cor: 'border-slate-500/50 hover:border-slate-500',
    bgIcon: 'bg-slate-50 text-slate-600'
  },
  {
    titulo: 'Agenda',
    descricao: 'Entregas, eventos em andamento e retiradas das fichas aprovadas, por dia, semana ou mês. Feita para a TV da operação.',
    icone: '📅',
    link: '/admin/agenda',
    cor: 'border-teal-500/50 hover:border-teal-500',
    bgIcon: 'bg-teal-50 text-teal-600'
  },
  {
    titulo: 'Locações',
    descricao: 'Fichas de reserva e de locação: orçamentos, reservas, disponibilidade de equipamentos e tabelas de preço.',
    icone: '🎛️',
    link: '/admin/locacoes',
    cor: 'border-violet-500/50 hover:border-violet-500',
    bgIcon: 'bg-violet-50 text-violet-600'
  },
  {
    titulo: 'Relatórios',
    descricao: 'Vendas, conversão de orçamentos, financeiro e equipamentos — por período e empresa, com Excel e PDF.',
    icone: '📈',
    link: '/admin/relatorios',
    cor: 'border-sky-500/50 hover:border-sky-500',
    bgIcon: 'bg-sky-50 text-sky-600'
  },
  {
    titulo: 'Operacional',
    descricao: 'Controle de frota, documentos de veículos, relatórios operacionais e registro de ponto.',
    icone: '👷‍♂️',
    link: '/admin/operacional',
    cor: 'border-slate-500/50 hover:border-slate-500',
    bgIcon: 'bg-slate-50 text-slate-600'
  },
  {
    titulo: 'Estoque',
    descricao: 'Controle de estoque, expedição, produtos e marcas.',
    icone: '📦',
    link: '/admin/estoque',
    cor: 'border-amber-500/50 hover:border-amber-500',
    bgIcon: 'bg-amber-50 text-amber-600'
  },
  {
    titulo: 'Banco de Talentos',
    descricao: 'Acesso à lista de colaboradores Freelance, especialidades e chaves PIX.',
    icone: '👷',
    link: '/admin/freelance',
    cor: 'border-blue-500/50 hover:border-blue-500',
    bgIcon: 'bg-blue-50 text-blue-600'
  },
  {
    titulo: 'Portal de Downloads',
    descricao: 'Faça upload e gerencie os arquivos, softwares e manuais públicos da Rentech.',
    icone: '📁',
    link: '/admin/downloads',
    cor: 'border-cyan-500/50 hover:border-cyan-500',
    bgIcon: 'bg-cyan-50 text-cyan-600'
  },
  {
    titulo: 'Rentech Academy',
    descricao: 'Gerencie os artigos de dicas técnicas de TV, LED, som e luz publicados em /academy.',
    icone: '🎓',
    link: '/admin/academy',
    cor: 'border-indigo-500/50 hover:border-indigo-500',
    bgIcon: 'bg-indigo-50 text-indigo-600'
  },
  {
    titulo: 'Suporte e Chamados',
    descricao: 'Abra chamados para TI, Financeiro, Operacional, RH e outras áreas e acompanhe até a solução.',
    icone: '🛟',
    link: '/admin/suporte',
    cor: 'border-teal-500/50 hover:border-teal-500',
    bgIcon: 'bg-teal-50 text-teal-600'
  },
  {
    titulo: 'Manuais',
    descricao: 'Manuais do sistema com as telas reais: locação, inventário, suporte, Diretor (IA), ponto e roteiros de teste.',
    icone: '📚',
    link: '/admin/manuais',
    cor: 'border-sky-500/50 hover:border-sky-500',
    bgIcon: 'bg-sky-50 text-sky-600'
  },
  {
    titulo: 'Parâmetros',
    descricao: 'Controle de acesso, conteúdo do site, integrações, agendamentos, empresas do grupo e log de auditoria.',
    icone: '⚙️',
    link: '/admin/parametros',
    cor: 'border-purple-500/50 hover:border-purple-500',
    bgIcon: 'bg-purple-50 text-purple-600'
  }
];

// Lista de módulos do hub. As permissões de cada um NÃO ficam aqui — vêm da
// tabela parametros_paginas_permissoes (gerida em /admin/permissoes), buscadas
// pelo campo "link" (= endereco_route). Isso mantém o hub sempre em
// sincronia com o que a própria página de destino já exige para entrar.
export const modulosComercial: ModuloCard[] = [
  {
    titulo: 'Ocorrências: Cobrança',
    descricao: 'Avarias e extravios de clientes: definir valor, parcelas e conserto, ou pedir suspensão/cancelamento à gestão.',
    icone: '⚠', link: '/admin/estoque/manutencao',
    cor: 'bg-orange-50 border-orange-200 text-orange-700', hover: 'hover:border-orange-500'
  },
  {
    titulo: 'Documentos da Empresa',
    descricao: 'Consulte e baixe certidões, cartão CNPJ, contrato social e demais documentos da Rentech.',
    icone: '📁', link: '/admin/comercial/documentos',
    cor: 'bg-slate-50 border-slate-200 text-slate-700', hover: 'hover:border-slate-500'
  },
  {
    titulo: 'Documentos da Frota',
    descricao: 'Ficha dos veículos e documentos dos veículos da empresa.',
    icone: '🚚', link: '/admin/comercial/frota',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  // Fichas de Reserva mudou para o hub Locações (/admin/locacoes/fichas-reserva)
  // em 2026-11-16 — ver .sql/Pendentes/locacao_fase1.sql.
  {
    titulo: 'Eventos/Feiras',
    descricao: 'Cadastro de eventos e feiras, criados só no sistema, com o local escolhido de Locais de Eventos.',
    icone: '🎪', link: '/admin/comercial/eventos-feiras',
    cor: 'bg-cyan-50 border-cyan-200 text-cyan-700', hover: 'hover:border-cyan-500'
  },
  {
    titulo: 'Locais de Eventos',
    descricao: 'Pavilhões, hotéis e centros de convenções com endereço, contato e orientações de carga, usados nos eventos.',
    icone: '📍', link: '/admin/comercial/locais-eventos',
    cor: 'bg-cyan-50 border-cyan-200 text-cyan-700', hover: 'hover:border-cyan-500'
  },
  {
    titulo: 'Parceiros',
    descricao: 'Cadastro de clientes, fornecedores e colaboradores sincronizado direto do PrimeStart (P2S).',
    icone: '🤝', link: '/admin/comercial/parceiros',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  },
  {
    titulo: 'Carteira de Clientes',
    descricao: 'Vendedor responsável por cliente. O vendedor padrão só vê as fichas dos clientes da carteira dele.',
    icone: '👥', link: '/admin/comercial/carteira',
    cor: 'bg-violet-50 border-violet-200 text-violet-700', hover: 'hover:border-violet-500'
  },
  {
    titulo: 'Comissões de Vendas',
    descricao: 'Comissão por vendedor sobre o que o cliente pagou (locação e serviços), fechamento mensal e % de cada vendedor.',
    icone: '💰', link: '/admin/comercial/comissoes',
    cor: 'bg-emerald-50 border-emerald-200 text-emerald-700', hover: 'hover:border-emerald-500'
  }
];

// Lista de módulos do hub. As permissões de cada um NÃO ficam mais aqui —
// vêm da tabela parametros_paginas_permissoes (gerida em /admin/parametros/permissoes),
// buscadas pelo campo "link" (= endereco_route). Isso mantém o hub sempre
// em sincronia com o que a própria página de destino já exige para entrar.
//
// Transferidos para cá (antes viviam soltos em /admin/operacional): Controle
// de Estoque, Produtos e Checklist de Carga (agora "Expedição").
export const modulosEstoque: ModuloCard[] = [
  {
    titulo: 'Controle de Estoque',
    descricao: 'Gestão de entrada, saída e manutenção de equipamentos cadastrados.',
    icone: '📦', link: '/admin/estoque/controle',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  },
  {
    titulo: 'Equipamentos de Locação',
    descricao: 'Controle por patrimônio ou quantidade, saldos por empresa, patrimônios com etiqueta QR, kits e carga de saldos do P2S.',
    icone: '🎛️', link: '/admin/estoque/equipamentos',
    cor: 'bg-violet-50 border-violet-200 text-violet-700', hover: 'hover:border-violet-500'
  },
  {
    titulo: 'Avarias e Manutenção',
    descricao: 'OS de manutenção (interna ou fornecedor) com custo e prazo; ocorrências de avaria/extravio com responsável, cobrança e histórico.',
    icone: '🔧', link: '/admin/estoque/manutencao',
    cor: 'bg-orange-50 border-orange-200 text-orange-700', hover: 'hover:border-orange-500'
  },
  {
    titulo: 'Inventário',
    descricao: 'Contagem geral ou parcial do estoque (quantidade e QR por patrimônio), divergências em valor e ajuste dos saldos.',
    icone: '🧮', link: '/admin/estoque/inventario',
    cor: 'bg-sky-50 border-sky-200 text-sky-700', hover: 'hover:border-sky-500'
  },
  {
    titulo: 'Expedição',
    descricao: 'Saída e retorno de equipamentos por evento, vinculado às fichas de reserva.',
    icone: '✅', link: '/admin/estoque/expedicao',
    cor: 'bg-teal-50 border-teal-200 text-teal-700', hover: 'hover:border-teal-500'
  },
  {
    titulo: 'Produtos',
    descricao: 'Catálogo de produtos sincronizado direto do PrimeStart (P2S) — todos os atributos, preços por tabela e estoque por local.',
    icone: '🗃️', link: '/admin/estoque/produtos',
    cor: 'bg-rose-50 border-rose-200 text-rose-700', hover: 'hover:border-rose-500'
  },
  {
    titulo: 'Marcas',
    descricao: 'Marcas dos produtos sincronizados do PrimeStart, agrupadas com a contagem de itens de cada uma.',
    icone: '🏷️', link: '/admin/estoque/marcas',
    cor: 'bg-indigo-50 border-indigo-200 text-indigo-700', hover: 'hover:border-indigo-500'
  }
];

// Lista de módulos do hub. As permissões de cada um NÃO ficam mais aqui —
// vêm da tabela parametros_paginas_permissoes (gerida em /admin/permissoes),
// buscadas pelo campo "link" (= endereco_route). Isso mantém o hub sempre
// em sincronia com o que a própria página de destino já exige para entrar.
//
// Transferidas para cá (antes viviam soltas em /admin/rh e /admin/op):
// Lotes de Pagamento (era "Financeiro" em /admin/rh), Ordens de Pagamento
// (eram /admin/rh/financeiro, /admin/rh/consignado e /admin/op/financeiro).
export const modulosFinanceiro: ModuloCard[] = [
  {
    titulo: 'Lotes de Pagamento',
    descricao: 'Lotes de pagamento, OCR de comprovantes e arquivos bancários (CNAB).',
    icone: '💰', link: '/admin/financeiro/rh',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Ordens de Pagamento',
    descricao: 'Painel geral para aprovação, baixa e conferência de todas as Ordens de Pagamento.',
    icone: '📋', link: '/admin/financeiro/ops',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  {
    titulo: 'Crédito Consignado',
    descricao: 'Gestão de Empréstimos Consignados no GOV.BR.',
    icone: '🪙', link: '/admin/financeiro/consignado',
    cor: 'bg-purple-50 border-purple-200 text-purple-700', hover: 'hover:border-purple-500'
  },
  {
    titulo: 'Relatórios e Dashboard',
    descricao: 'OPs, Lotes de Pagamento e Consignado consolidados para decisão e auditoria.',
    icone: '📊', link: '/admin/financeiro/relatorios',
    cor: 'bg-indigo-50 border-indigo-200 text-indigo-700', hover: 'hover:border-indigo-500'
  },
  {
    titulo: 'Integração Bancária',
    descricao: 'Consulta direta às APIs dos bancos integrados (Itaú SISPAG) para conciliação.',
    icone: '🔌', link: '/admin/financeiro/integracao',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  },
  {
    titulo: 'Contas a Pagar',
    descricao: 'Contas a pagar da locadora sincronizadas direto do PrimeStart (P2S) — em aberto, vencidas e quitadas.',
    icone: '💳', link: '/admin/financeiro/contas-pagar',
    cor: 'bg-rose-50 border-rose-200 text-rose-700', hover: 'hover:border-rose-500'
  },
  {
    titulo: 'Contas a Receber',
    descricao: 'Títulos a receber sincronizados do PrimeStart (P2S) — a vencer, inadimplência por empresa e recebidos.',
    icone: '💵', link: '/admin/financeiro/contas-receber',
    cor: 'bg-teal-50 border-teal-200 text-teal-700', hover: 'hover:border-teal-500'
  },
  {
    titulo: 'Títulos a Receber (Locação)',
    descricao: 'Títulos das fichas de reserva (parcelas), das avarias cobradas e avulsos — baixa, vencidos e recebido no mês. Ensaio enquanto o P2S for oficial.',
    icone: '💵', link: '/admin/financeiro/titulos-receber',
    cor: 'bg-emerald-50 border-emerald-200 text-emerald-700', hover: 'hover:border-emerald-500'
  },
  {
    titulo: 'Caixa e Bancos',
    descricao: 'Contas financeiras com saldo do dia, extrato, transferências e lançamentos avulsos. Na transição, os pagamentos e recebimentos do P2S entram sozinhos.',
    icone: '🏦', link: '/admin/financeiro/caixa',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Fluxo de Caixa e DRE',
    descricao: 'Saldo projetado (realizado × previsto a pagar/receber) por dia, semana ou mês e DRE gerencial pelo plano de contas, em caixa ou competência.',
    icone: '📈', link: '/admin/financeiro/fluxo',
    cor: 'bg-lime-50 border-lime-200 text-lime-700', hover: 'hover:border-lime-500'
  },
  {
    titulo: 'Conciliação Bancária',
    descricao: 'Importe o extrato OFX do banco: o que bate com o sistema concilia sozinho; o resto você casa (inclusive lote SISPAG com vários pagamentos), lança ou ignora.',
    icone: '🔗', link: '/admin/financeiro/conciliacao',
    cor: 'bg-cyan-50 border-cyan-200 text-cyan-700', hover: 'hover:border-cyan-500'
  },
  {
    titulo: 'Contas a Pagar (Sistema)',
    descricao: 'Contas lançadas (boletos, impostos, fornecedores), recorrentes (aluguel, luz, internet) e as OPs — pagamento, parcelas e a virada da chave do P2S.',
    icone: '💸', link: '/admin/financeiro/titulos-pagar',
    cor: 'bg-rose-50 border-rose-200 text-rose-700', hover: 'hover:border-rose-500'
  },
  {
    titulo: 'Faturamento',
    descricao: 'Notas de Débito das locações devolvidas: fila a faturar, emissão individual ou em lote, parcelas e envio por e-mail, WhatsApp e Portal do Cliente.',
    icone: '🧾', link: '/admin/financeiro/faturamento',
    cor: 'bg-teal-50 border-teal-200 text-teal-700', hover: 'hover:border-teal-500'
  },
  {
    titulo: 'Parâmetros do Financeiro',
    descricao: 'Os parâmetros do financeiro num lugar só: condições de pagamento (parcelas, prazos e base de cada uma) usadas nas fichas de locação e no faturamento.',
    icone: '⚙️', link: '/admin/financeiro/parametros',
    cor: 'bg-slate-50 border-slate-200 text-slate-700', hover: 'hover:border-slate-500'
  },
  {
    titulo: 'Fiscal',
    descricao: 'Atalho para o hub Fiscal: Notas Fiscais (NF-e / NFS-e), MDF-e das viagens, Parâmetros Fiscais e o relatório de notas.',
    icone: '🏛️', link: '/admin/fiscal',
    cor: 'bg-slate-50 border-slate-200 text-slate-700', hover: 'hover:border-slate-500'
  }
];

// Hub Locações (criado 2026-11-16, Fase 1 da substituição do P2S): reúne tudo
// que envolve Ficha de Reserva e Ficha de Locação. As permissões de cada
// módulo vêm de parametros_paginas_permissoes (campo "link" = endereco_route),
// como nos outros hubs. Os próximos módulos (Orçamentos/Fichas próprias,
// Tabelas de Preço, Disponibilidade, Fichas de Locação) entram aqui conforme
// ficarem prontos.
export const modulosLocacoes: ModuloCard[] = [
  {
    titulo: 'Orçamentos e Reservas',
    descricao: 'Fichas de reserva próprias: orçamento com preço pela tabela, checagem de disponibilidade e reserva dos equipamentos.',
    icone: '📝', link: '/admin/locacoes/reservas',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  {
    titulo: 'Fichas de Locação',
    descricao: 'Saídas e devoluções das OSs, trocas, extravios, prorrogação e complemento — com a OS assinada pelo cliente na tela. Inclui o histórico do P2S.',
    icone: '🚚', link: '/admin/locacoes/fichas-locacao',
    cor: 'bg-indigo-50 border-indigo-200 text-indigo-700', hover: 'hover:border-indigo-500'
  },
  {
    titulo: 'Sublocação',
    descricao: 'Equipamento de parceiros quando falta no estoque: pedido, entrada e devolução, avaria, pagamento por OP, margem e ranking de parceiros.',
    icone: '🤝', link: '/admin/locacoes/sublocacoes',
    cor: 'bg-sky-50 border-sky-200 text-sky-700', hover: 'hover:border-sky-500'
  },
  {
    titulo: 'Agenda de Disponibilidade',
    descricao: 'Calendário por equipamento: quanto sobra livre em cada dia, com as reservas do P2S e as daqui, e as faltas em destaque.',
    icone: '📅', link: '/admin/locacoes/agenda',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  },
  {
    titulo: 'Indicadores de Utilização',
    descricao: 'Taxa de utilização, ociosidade, receita e retorno sobre o valor do estoque por equipamento — o que comprar e o que está parado.',
    icone: '📊', link: '/admin/locacoes/indicadores',
    cor: 'bg-emerald-50 border-emerald-200 text-emerald-700', hover: 'hover:border-emerald-500'
  },
  {
    titulo: 'Fichas de Reserva (P2S)',
    descricao: 'Consulta, importação e sincronização das fichas de reserva do PrimeStart (P2S), vinculadas aos eventos e feiras.',
    icone: '📋', link: '/admin/locacoes/fichas-reserva',
    cor: 'bg-emerald-50 border-emerald-200 text-emerald-700', hover: 'hover:border-emerald-500'
  },
  {
    titulo: 'Tabelas de Preço',
    descricao: 'Preços de locação por faixa de dias (1, 3, 5…), diária extra e mensal — tabelas padrão, por cliente e por evento, com vigência.',
    icone: '💲', link: '/admin/locacoes/tabelas-preco',
    cor: 'bg-violet-50 border-violet-200 text-violet-700', hover: 'hover:border-violet-500'
  },
];

// Lista de módulos do hub. As permissões de cada um NÃO ficam mais aqui —
// vêm da tabela parametros_paginas_permissoes (gerida em /admin/permissoes),
// buscadas pelo campo "link" (= endereco_route). Isso mantém o hub sempre
// em sincronia com o que a própria página de destino já exige para entrar.
export const modulosOp: ModuloCard[] = [
  {
    titulo: 'Solicitar Nova OP',
    descricao: 'Preencha o formulário para enviar um pagamento para análise da diretoria.',
    icone: '➕', link: '/admin/op/nova',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Minhas OPs',
    descricao: 'Acompanhe o status ou edite as Ordens de Pagamento solicitadas por você.',
    icone: '📋', link: '/admin/op/responsavel',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  {
    titulo: 'Gestão de Assinaturas',
    descricao: 'Gestão de Assinaturas de contratos e documentos.',
    icone: '📃', link: '/admin/op/assinaturas',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Natureza & Classificação Financeira',
    descricao: 'Naturezas de pagamento disponíveis na Nova OP e a Classificação Financeira enviada ao PrimeStart.',
    icone: '🏷️', link: '/admin/op/naturezas',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  }
];

// Lista de módulos do hub. As permissões de cada um NÃO ficam mais aqui —
// vêm da tabela parametros_paginas_permissoes (gerida em /admin/permissoes),
// buscadas pelo campo "link" (= endereco_route). Isso mantém o hub sempre
// em sincronia com o que a própria página de destino já exige para entrar.
export const modulosOperacional: ModuloCard[] = [
  {
    titulo: 'Controle de Frota',
    descricao: 'Ficha dos veículos, documentos, seguros, vencimentos e manutenções.',
    icone: '🚚', link: '/admin/operacional/frota',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  {
    titulo: 'Multas e Débitos',
    descricao: 'Multas, IPVA e licenciamento da frota consultados no Detran-SP, condutor, desconto em folha e OP.',
    icone: '🚨', link: '/admin/operacional/multas',
    cor: 'bg-rose-50 border-rose-200 text-rose-700', hover: 'hover:border-rose-500'
  },
  {
    titulo: 'Relatórios Operacionais',
    descricao: 'Relatório completo da frota e controle de estoque, com indicadores e gráficos.',
    icone: '📊', link: '/admin/operacional/relatorios',
    cor: 'bg-indigo-50 border-indigo-200 text-indigo-700', hover: 'hover:border-indigo-500'
  },
  {
    titulo: 'Registro de Ponto',
    descricao: 'Consulta (somente leitura) se cada colaborador já registrou o ponto do dia.',
    icone: '🕒', link: '/admin/operacional/registro-ponto',
    cor: 'bg-sky-50 border-sky-200 text-sky-700', hover: 'hover:border-sky-500'
  },
  {
    titulo: 'Escala de Trabalho',
    descricao: 'Monta a escala diária dos colaboradores por local e horário de chegada.',
    icone: '🗓️', link: '/admin/operacional/escala',
    cor: 'bg-emerald-50 border-emerald-200 text-emerald-700', hover: 'hover:border-emerald-500'
  }
];

// Lista de módulos do hub. As permissões de cada um NÃO ficam aqui — vêm da
// tabela parametros_paginas_permissoes (gerida em Parâmetros → Controle de Acesso),
// buscadas pelo campo "link" (= endereco_route). Isso mantém o hub sempre em
// sincronia com o que a própria página de destino já exige para entrar.
export const modulosParametros: ModuloCard[] = [
  {
    titulo: 'Controle de Acesso e Diretórios',
    descricao: 'Usuários, setores de permissão e mapeamento de rotas protegidas do sistema.',
    icone: '🔐', link: '/admin/parametros/permissoes',
    cor: 'border-purple-500/50 hover:border-purple-500', bgIcon: 'bg-purple-50 text-purple-600'
  },
  {
    titulo: 'Agendamentos e Disparos',
    descricao: 'Automações de lembretes e rotinas diárias via WhatsApp e e-mail.',
    icone: '⏰', link: '/admin/parametros/agendamentos',
    cor: 'border-blue-500/50 hover:border-blue-500', bgIcon: 'bg-blue-50 text-blue-600'
  },
  {
    titulo: 'Conteúdo do Site',
    descricao: 'Textos, imagens e vídeos do site institucional exibidos em tempo real.',
    icone: '🌐', link: '/admin/parametros/conteudo',
    cor: 'border-accent/50 hover:border-accent', bgIcon: 'bg-blue-50 text-accent'
  },
  {
    titulo: 'Integrações',
    descricao: 'Bancos e parceiros para pagamentos, assinaturas e envio de informações.',
    icone: '🔗', link: '/admin/parametros/integracao',
    cor: 'border-emerald-500/50 hover:border-emerald-500', bgIcon: 'bg-emerald-50 text-emerald-600'
  },
  {
    titulo: 'Histórico do P2S',
    descricao: 'Importação de todo o histórico de locações e financeiro do PrimeStart, mês a mês, com o progresso.',
    icone: '🗄️', link: '/admin/parametros/historico-p2s',
    cor: 'border-orange-500/50 hover:border-orange-500', bgIcon: 'bg-orange-50 text-orange-600'
  },
  {
    titulo: 'Virada da Chave',
    descricao: 'Tira o P2S de cena empresa por empresa: congela a integração, migra as OS em andamento e as contas em aberto e liga o Financeiro e o Faturamento oficiais.',
    icone: '🔑', link: '/admin/parametros/virada',
    cor: 'border-red-500/50 hover:border-red-500', bgIcon: 'bg-red-50 text-red-600'
  },
  {
    titulo: 'Cadastro de Empresas',
    descricao: 'Empresas do Grupo Rentech (CNPJs) usadas para vincular funcionários e restringir acesso.',
    icone: '🏢', link: '/admin/parametros/empresas',
    cor: 'border-amber-500/50 hover:border-amber-500', bgIcon: 'bg-amber-50 text-amber-600'
  },
  {
    titulo: 'Log de Auditoria',
    descricao: 'Histórico completo de ações realizadas no sistema: acessos, edições e alterações.',
    icone: '🔍', link: '/admin/parametros/log',
    cor: 'border-slate-500/50 hover:border-slate-500', bgIcon: 'bg-slate-50 text-slate-600'
  }
];

// HUB Relatórios (2026-11-17). Permissão de cada relatório em
// parametros_paginas_permissoes (campo link = endereco_route), como nos outros hubs.
export const modulosRelatorios: ModuloCard[] = [
  {
    titulo: 'Vendas',
    descricao: 'Locações confirmadas por período, vendedor, cliente e evento; ticket médio e comparação com o ano anterior.',
    icone: '💰', link: '/admin/relatorios/vendas',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  {
    titulo: 'Orçamentos e Conversão',
    descricao: 'Emitidos × aprovados × perdidos, taxa de conversão por vendedor, prazo até aprovar, motivos de perda e orçamentos em aberto.',
    icone: '🎯', link: '/admin/relatorios/orcamentos',
    cor: 'bg-violet-50 border-violet-200 text-violet-700', hover: 'hover:border-violet-500'
  },
  {
    titulo: 'Financeiro',
    descricao: 'Recebido × pago por mês, a receber e a pagar, inadimplência por idade, maiores devedores e despesas por categoria.',
    icone: '🏦', link: '/admin/relatorios/financeiro',
    cor: 'bg-emerald-50 border-emerald-200 text-emerald-700', hover: 'hover:border-emerald-500'
  },
  {
    titulo: 'Equipamentos e Operação',
    descricao: 'Mais e menos alugados, receita por equipamento e categoria, saídas e devoluções, devoluções atrasadas.',
    icone: '📦', link: '/admin/relatorios/equipamentos',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  },  {
    titulo: 'Clientes (Curva ABC)',
    descricao: 'Ranking por receita (classes A, B e C), ticket, clientes novos, recompra e quem parou de alugar.',
    icone: '👥', link: '/admin/relatorios/clientes',
    cor: 'bg-sky-50 border-sky-200 text-sky-700', hover: 'hover:border-sky-500'
  },
  {
    titulo: 'Eventos e Feiras',
    descricao: 'Receita, OS e clientes por evento, comparando com a edição anterior.',
    icone: '🎪', link: '/admin/relatorios/eventos',
    cor: 'bg-fuchsia-50 border-fuchsia-200 text-fuchsia-700', hover: 'hover:border-fuchsia-500'
  },
  {
    titulo: 'Comissão de Vendedores',
    descricao: 'Vendido × recebido e a comissão de cada vendedor (fechada e em aberto), pela regra de Comissões.',
    icone: '🤝', link: '/admin/relatorios/comissao',
    cor: 'bg-indigo-50 border-indigo-200 text-indigo-700', hover: 'hover:border-indigo-500'
  },
  {
    titulo: 'Faturamento',
    descricao: 'Notas de Débito emitidas, o que falta faturar e o prazo da devolução até a nota.',
    icone: '🧾', link: '/admin/relatorios/faturamento',
    cor: 'bg-teal-50 border-teal-200 text-teal-700', hover: 'hover:border-teal-500'
  },
  {
    titulo: 'Ocupação e Retorno',
    descricao: 'Ocupação do estoque por equipamento e categoria, o que ficou parado e a receita sobre o valor do bem.',
    icone: '📈', link: '/admin/relatorios/ocupacao',
    cor: 'bg-lime-50 border-lime-200 text-lime-700', hover: 'hover:border-lime-500'
  },
  {
    titulo: 'Sublocação',
    descricao: 'Custo com parceiros, margem na OS, avarias de parceiro e o que mais faltou.',
    icone: '🔁', link: '/admin/relatorios/sublocacao',
    cor: 'bg-orange-50 border-orange-200 text-orange-700', hover: 'hover:border-orange-500'
  },
  {
    titulo: 'Avarias e Extravios',
    descricao: 'Ocorrências, custo de reposição e cobrado × recebido × perdoado, por cliente e equipamento.',
    icone: '🛠️', link: '/admin/relatorios/avarias',
    cor: 'bg-rose-50 border-rose-200 text-rose-700', hover: 'hover:border-rose-500'
  },
  {
    titulo: 'Notas Fiscais',
    descricao: 'NF-e e NFS-e emitidas por tipo e período: autorizadas, canceladas e com erro.',
    icone: '🏛️', link: '/admin/relatorios/notas-fiscais',
    cor: 'bg-slate-50 border-slate-200 text-slate-700', hover: 'hover:border-slate-500'
  },
];

// Lista de módulos do hub. As permissões de cada um NÃO ficam mais aqui —
// vêm da tabela parametros_paginas_permissoes (gerida em /admin/permissoes),
// buscadas pelo campo "link" (= endereco_route). Isso mantém o hub sempre
// em sincronia com o que a própria página de destino já exige para entrar.
export const modulosRh: ModuloCard[] = [
  {
    titulo: 'Ocorrências: Apuração',
    descricao: 'Avarias e extravios do operacional: apurar responsáveis, valores e parcelas, termo de desconto e lançamento na folha.',
    icone: '⚠', link: '/admin/estoque/manutencao',
    cor: 'bg-orange-50 border-orange-200 text-orange-700', hover: 'hover:border-orange-500'
  },
  {
    titulo: 'Gestão de Funcionários',
    descricao: 'Gestão de cadastro e gerenciamento dos os funcionários.',
    icone: '🧑', link: '/admin/rh/funcionario',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Gestão de Holerites',
    descricao: 'Visualizaçao de holerites, fechamentos e envio de assinaturas.',
    icone: '💰', link: '/admin/rh/holerite',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Gestão de Assinaturas',
    descricao: 'Gestão de Assinaturas de contratos e documentos.',
    icone: '📃', link: '/admin/rh/assinaturas',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Gestão de Benefícios',
    descricao: 'Transporte, refeição, alimentação e outros benefícios.',
    icone: '🎁', link: '/admin/rh/beneficios',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Gestão de Documentos',
    descricao: 'Gestão de RG, CPF, CTPS, comprovante de residência, contrato, ASO admissional/periódico, CNH, certificados, advertência e outros',
    icone: '📁', link: '/admin/rh/documentos',
    cor: 'bg-green-50 border-green-200 text-green-700', hover: 'hover:border-green-500'
  },
  {
    titulo: 'Controle de Ponto',
    descricao: 'Importação de registros, cálculo de horas extras e espelhos.',
    icone: '⏱️', link: '/admin/rh/ponto',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  {
    titulo: 'Férias e Afastamentos',
    descricao: 'Prazos e agendamento (inclusive férias coletivas), pagamento com assinatura e lote, e atestados/licenças.',
    icone: '🏖️', link: '/admin/rh/ferias-afastamentos',
    cor: 'bg-emerald-50 border-emerald-200 text-emerald-700', hover: 'hover:border-emerald-500'
  },
  {
    titulo: 'Rescisão de Funcionário',
    descricao: 'Registro e cálculo de rescisões CLT, com upload do TRCT para casos de folha na contabilidade.',
    icone: '📤', link: '/admin/rh/rescisao',
    cor: 'bg-red-50 border-red-200 text-red-700', hover: 'hover:border-red-500'
  },
  {
    titulo: '13º Salário',
    descricao: 'Via Empresa (parcelas, assinatura e lote PIX), Via Contabilidade (valor dos holerites) e quem fica sem 13º.',
    icone: '🎄', link: '/admin/rh/decimo-terceiro',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  },
  {
    titulo: 'Relatórios e Dashboards',
    descricao: 'Relatórios financeiros e analíticos.',
    icone: '📊', link: '/admin/rh/relatorios',
    cor: 'bg-blue-50 border-blue-200 text-blue-700', hover: 'hover:border-blue-500'
  },
  {
    titulo: 'Parâmetros de Contrato',
    descricao: 'Motor de regras de cálculo (CLT, PJ, Temporário, etc).',
    icone: '⚙️', link: '/admin/rh/parametros',
    cor: 'bg-purple-50 border-purple-200 text-purple-700', hover: 'hover:border-purple-500'
  }
];

// Hub Fiscal (2026-12-15): antes era uma página só em Financeiro › Fiscal, com o
// MDF-e e os Parâmetros em abas (Parâmetros só para o Administrador). Virou hub
// para separar quem emite (Notas Fiscais), quem cuida da viagem (MDF-e) e quem
// configura (Parâmetros Fiscais — contador/gestor), cada um com a sua rota em
// Permissões. O relatório é o mesmo de Relatórios › Notas Fiscais.
export const modulosFiscal: ModuloCard[] = [
  {
    titulo: 'Notas Fiscais',
    descricao: 'Emitir NF-e e NFS-e (serviço, locação, remessa, retorno, venda) e acompanhar as emitidas: DANFE, XML, cancelamento e carta de correção.',
    icone: '🧾', link: '/admin/fiscal/notas',
    cor: 'bg-slate-50 border-slate-200 text-slate-700', hover: 'hover:border-slate-500'
  },
  {
    titulo: 'MDF-e (viagens)',
    descricao: 'Manifesto da carga das viagens: emitir com veículo e motoristas, incluir motorista, encerrar e baixar o DAMDFE.',
    icone: '🚚', link: '/admin/fiscal/mdfe',
    cor: 'bg-amber-50 border-amber-200 text-amber-700', hover: 'hover:border-amber-500'
  },
  {
    titulo: 'Parâmetros Fiscais',
    descricao: 'Ambiente (homologação × produção), regime, códigos da NFS-e passados pela contabilidade, operações da NF-e (CFOP/CST) e dados do MDF-e.',
    icone: '⚙️', link: '/admin/fiscal/parametros',
    cor: 'bg-purple-50 border-purple-200 text-purple-700', hover: 'hover:border-purple-500'
  },
  {
    titulo: 'Relatório de Notas Fiscais',
    descricao: 'NF-e e NFS-e emitidas por tipo e período: autorizadas, canceladas e com erro.',
    icone: '📊', link: '/admin/relatorios/notas-fiscais',
    cor: 'bg-sky-50 border-sky-200 text-sky-700', hover: 'hover:border-sky-500'
  },
];

export interface HubCatalogo { rota: string; nome: string; modulos: ModuloCard[] }

export const HUBS: HubCatalogo[] = [
  { rota: '/admin', nome: 'Painel principal', modulos: MODULOS_SISTEMA },
  { rota: '/admin/comercial', nome: 'Comercial', modulos: modulosComercial },
  { rota: '/admin/estoque', nome: 'Estoque', modulos: modulosEstoque },
  { rota: '/admin/financeiro', nome: 'Financeiro', modulos: modulosFinanceiro },
  { rota: '/admin/fiscal', nome: 'Fiscal', modulos: modulosFiscal },
  { rota: '/admin/locacoes', nome: 'Locações', modulos: modulosLocacoes },
  { rota: '/admin/op', nome: 'OP (Ordem de Pagamento)', modulos: modulosOp },
  { rota: '/admin/operacional', nome: 'Operacional', modulos: modulosOperacional },
  { rota: '/admin/parametros', nome: 'Parâmetros', modulos: modulosParametros },
  { rota: '/admin/relatorios', nome: 'Relatórios', modulos: modulosRelatorios },
  { rota: '/admin/rh', nome: 'RH', modulos: modulosRh },
];
