"use client";

import { useState, useEffect, useMemo, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { criarOP, NovaOPData, conferirQrPixOpAction } from '../actions';
import { lerQrPix, TIPO_CHAVE_QRCODE } from '../../../lib/pixQrCode';
import { supabase } from '../../../lib/supabase';
import { Analytics } from "@vercel/analytics/next";
import { useAcessoRota } from '../useAcessoRota';
import { useToast } from '../../../components/ui/NotificationProvider';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { obterDadosPagamentoRescisaoAction } from '../../rh/actions/actions-rescisao';
import { obterDadosPagamentoMultaAction } from '../../operacional/actions/actions-multas';
import { dadosOpSublocacaoAction } from '../../locacoes/sublocacoes/actions';
import { dadosOpComissaoAction } from '../../comercial/comissoes/actions';
import { listarNaturezasPagamentoParaSelectAction } from '../actions-naturezas';
import { buscarColaboradoresParaOpAction, type ColaboradorParaOp } from '../../comercial/parceiros/actions';
import { AcessoNegado, botaoCls, CarregandoPagina } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';
import { CampoMoeda } from '../../../components/ui/CampoMoeda';

interface ItemOP {
  id: number;
  descricao: string;
  qtd: number;
  valorUnitario: number;
}

// Interface simplificada do Freelancer para o Modal (AGORA COM VALOR DIARIA)
interface FreelancerBusca {
  id: string;
  nome: string;
  cpf: string;
  telefone: string;
  pix_chave: string;
  pix_tipo: string;
  endereco: string;
  valor_diaria: number | null;
}

// Interface simplificada do Funcionário para o Modal do Banco de Funcionários (REEMBOLSO)
interface FuncionarioBusca {
  id: string;
  nome_completo: string;
  cpf: string | null;
  celular: string | null;
  pix_chave: string | null;
  pix_tipo: string | null;
  endereco: string | null;
  banco_codigo: string | null;
  banco_agencia: string | null;
  banco_conta: string | null;
  banco_tipo: string | null;
}


export default function NovaOrdemPagamento() {
  return (
    <Suspense fallback={null}>
      <NovaOrdemPagamentoForm />
    </Suspense>
  );
}

function NovaOrdemPagamentoForm() {
  const router = useRouter();
  // Pré-preenchimento vindo do botão "💳 Criar OP de Pagamento" na tela de
  // detalhe da rescisão (/admin/rh/rescisao/[id]) — ver o useEffect mais
  // abaixo. O RH ainda revisa e confirma aqui antes do envio de verdade
  // (e-mail/WhatsApp/PrimeStart só disparam ao clicar em "Enviar OP").
  const rescisaoId = useSearchParams().get('rescisaoId');
  // Preenchido quando a rescisão de origem já tem uma OP não reprovada —
  // trava a tela inteira em vez de deixar um formulário vazio/confuso.
  const [opRescisaoBloqueada, setOpRescisaoBloqueada] = useState<string | null>(null);
  // Mesmo esquema, vindo do botão "Criar OP de pagamento" de
  // /admin/operacional/multas (?multaIds=<uuid>,<uuid>... — uma OP pode
  // pagar várias multas; ?multaId= continua aceito).
  const parametrosUrl = useSearchParams();
  const multaIdsParam = parametrosUrl.get('multaIds') || parametrosUrl.get('multaId') || '';
  const multaIds = useMemo(() => multaIdsParam.split(',').map(s => s.trim()).filter(Boolean), [multaIdsParam]);
  const [opMultaBloqueada, setOpMultaBloqueada] = useState<string | null>(null);
  // Sublocação (2026-11-20): botão "Gerar OP" em /admin/locacoes/sublocacoes/[id]
  // (?sublocacaoId=) — favorecido = parceiro, itens = equipamentos/frete/avarias,
  // OS do cliente. Grava op_ordens_pagamento.sublocacao_id; o pagamento volta
  // para a sublocação (status da OP).
  const sublocacaoId = parametrosUrl.get('sublocacaoId');
  const [opSublocacaoBloqueada, setOpSublocacaoBloqueada] = useState<string | null>(null);
  // BV (2026-12-15): botão "Gerar OP" do fechamento em /admin/comercial/comissoes
  // (?comissaoFechamentoId=) — só com o demonstrativo assinado; natureza
  // "RH — 3.20 BV", favorecido = vendedor pela Ficha do RH. Grava
  // op_ordens_pagamento.comissao_fechamento_id; OP paga → BV pago.
  const comissaoFechamentoId = parametrosUrl.get('comissaoFechamentoId');
  const [opComissaoBloqueada, setOpComissaoBloqueada] = useState<string | null>(null);

  // Sessão + permissão da rota, resolvidas pelo hook compartilhado do módulo.
  const { authLoading, acessoNegado, perfil } = useAcessoRota('/admin/op/nova');
  const toast = useToast();

  const [loading, setLoading] = useState(false);
  const [modal, setModal] = useState<{ open: boolean; success: boolean; msg: string; title: string }>({ open: false, success: false, msg: '', title: '' });

  // Estado dos Dados Pessoais / Projeto
  const [responsavelNome, setResponsavelNome] = useState('');
  const [responsavelEmail, setResponsavelEmail] = useState('');
  const [carregandoUsuario, setCarregandoUsuario] = useState(true);
  const [natureza, setNatureza] = useState('SUBLOCAÇÃO');
  // Catálogo de Natureza do Pagamento (op_naturezas_pagamento — gerido em
  // /admin/op/naturezas), substitui a lista fixa que existia antes aqui.
  const [naturezasDisponiveis, setNaturezasDisponiveis] = useState<string[]>([]);
  // agrupadas por centro financeiro (plano de contas do P2S, ~230 naturezas)
  const [gruposNaturezas, setGruposNaturezas] = useState<{ centro: string; naturezas: string[] }[]>([]);

  // Empresa (Rentech × AlfaLight) da OP. null = ainda não sabemos o que o
  // usuário pode ver; [] catálogo ainda carregando. Trava sozinho quando o
  // usuário só tem acesso a uma empresa (empresasCatalogoVisivel.length === 1).
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [osNum, setOsNum] = useState('');
  const [osCliente, setOsCliente] = useState('');
  const [osEvento, setOsEvento] = useState('');
  const [osPeriodo, setOsPeriodo] = useState('');

  // Estado do Favorecido (Recebedor)
  const [empresaRecebedora, setEmpresaRecebedora] = useState('');
  const [cnpjCpf, setCnpjCpf] = useState('');
  const [endereco, setEndereco] = useState('');
  // Celular de quem vai assinar o recibo digitalmente — obrigatório: é o
  // canal usado pela Autentique para enviar o link de assinatura.
  const [celularSignatario, setCelularSignatario] = useState('');
  // CPF do signatário só é pedido separadamente quando o favorecido é PJ
  // (cnpjCpf com 14 dígitos): a Autentique valida por CPF, nunca por CNPJ.
  // Quando o favorecido já é pessoa física, o CPF digitado acima é reaproveitado
  // — não faz sentido pedir o mesmo documento duas vezes.
  const [cpfSignatario, setCpfSignatario] = useState('');
  const cpfFavorecidoLimpo = cnpjCpf.replace(/\D/g, '');
  const favorecidoEhPessoaFisica = cpfFavorecidoLimpo.length === 11;
  
  // Estado Financeiro
  const [tipoPagamento, setTipoPagamento] = useState('PIX');
  const [chavePix, setChavePix] = useState('CELULAR');
  const [dadosPagamento, setDadosPagamento] = useState('');
  // PIX por QR Code / copia e cola (boleto com QR): resultado da conferência
  // no servidor (nome, valor do QR e se bate com o total da OP).
  type ConferenciaQr = Extract<Awaited<ReturnType<typeof conferirQrPixOpAction>>, { ok: true }>;
  const [qrInfo, setQrInfo] = useState<ConferenciaQr | null>(null);
  const [conferindoQr, setConferindoQr] = useState(false);
  // Só usados quando tipoPagamento === 'TRANSFERÊNCIA' — dados estruturados
  // (mesmo formato de folha_funcionarios) pra a OP entrar no lote automático
  // do Financeiro RH junto com PIX, em vez de cair só como texto livre.
  const [bancoTipo, setBancoTipo] = useState('CORRENTE');
  const [bancoCodigo, setBancoCodigo] = useState('');
  const [bancoAgencia, setBancoAgencia] = useState('');
  const [bancoConta, setBancoConta] = useState('');
  const [dataVencimento, setDataVencimento] = useState('');
  const [obs, setObs] = useState('');
  
  // Captura dos arquivos selecionados — pode anexar mais de um comprovante
  // (NF + recibo + comprovante de PIX, por exemplo).
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [uploadStatus, setUploadStatus] = useState('');

  // Modais e Estados da Busca de Freelancers
  const [modalFreelanceAberto, setModalFreelanceAberto] = useState(false);
  const [listaFreelancers, setListaFreelancers] = useState<FreelancerBusca[]>([]);
  const [termoBuscaFree, setTermoBuscaFree] = useState('');
  const [loadingFree, setLoadingFree] = useState(false);

  // Modais e Estados da Busca de Funcionários (Banco de Funcionários, para REEMBOLSO)
  const [modalFuncionarioAberto, setModalFuncionarioAberto] = useState(false);
  const [listaFuncionarios, setListaFuncionarios] = useState<FuncionarioBusca[]>([]);
  const [termoBuscaFunc, setTermoBuscaFunc] = useState('');
  const [loadingFunc, setLoadingFunc] = useState(false);

  // Modais e Estados da Busca de Colaboradores (folha_funcionarios) — botão sempre visível,
  // independente da Natureza do Pagamento escolhida (diferente dos dois acima).
  const [modalColaboradorAberto, setModalColaboradorAberto] = useState(false);
  const [listaColaboradores, setListaColaboradores] = useState<ColaboradorParaOp[]>([]);
  const [termoBuscaColaborador, setTermoBuscaColaborador] = useState('');
  const [loadingColaborador, setLoadingColaborador] = useState(false);

  // Gestão Dinâmica de Itens
  const [itens, setItens] = useState<ItemOP[]>(
    Array.from({ length: 3 }, (_, i) => ({ id: i, descricao: '', qtd: 0, valorUnitario: 0 }))
  );

  // Deriva os dados de exibição do responsável a partir do perfil já
  // validado pelo hook (nome cadastrado > nome dos metadados de auth > nome
  // "bonito" extraído do e-mail).
  useEffect(() => {
    if (!perfil) return;

    setResponsavelEmail(perfil.email);
    const nomeMetadados = perfil.userMetadata.full_name || perfil.userMetadata.nome || perfil.userMetadata.name;
    const nome = perfil.nome || nomeMetadados || (perfil.email ? perfil.email.split('@')[0].replace(/[._-]/g, ' ') : '');
    setResponsavelNome((nome as string).toUpperCase());
    setCarregandoUsuario(false);
  }, [perfil]);

  // Carrega o catálogo de empresas e a que(is) o usuário logado pode ver —
  // só quem é literalmente "Administrador" (ehAdministradorGlobal) enxerga
  // todas; Diretoria/Gerência/demais ficam restritos ao vínculo deles em
  // perfis_usuarios_empresas, igual ao resto do sistema.
  useEffect(() => {
    if (!perfil) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(perfil!.permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', perfil!.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [perfil]);

  // Carrega o catálogo de Natureza do Pagamento — se vier vazio (tabela sem
  // linhas ainda) ou a chamada falhar, mantém o valor padrão do state
  // ('SUBLOCAÇÃO') como única opção, pra nunca deixar o select vazio.
  useEffect(() => {
    if (!perfil) return;
    async function carregarNaturezas() {
      const res = await listarNaturezasPagamentoParaSelectAction(perfil!.accessToken);
      if (res.ok && res.info.naturezas.length > 0) { setNaturezasDisponiveis(res.info.naturezas); setGruposNaturezas(res.info.grupos || []); }
    }
    carregarNaturezas();
  }, [perfil]);

  const empresasCatalogoVisivel = useMemo(() =>
    empresasPermitidas === null
      ? empresasCatalogo
      : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id)),
    [empresasCatalogo, empresasPermitidas]);

  // Se só existe uma empresa visível, trava nela automaticamente.
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) {
      setEmpresaId(empresasCatalogoVisivel[0].id);
    }
  }, [empresasCatalogoVisivel]);

  const formatarMoeda = (valor: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valor || 0);
  };

  const aplicarMascaraCpfCnpj = (valor: string) => {
    let v = valor.replace(/\D/g, "");
    if (v.length <= 11) {
      v = v.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
    } else {
      v = v.replace(/^(\d{2})(\d)/, "$1.$2").replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1/$2").replace(/(\d{4})(\d)/, "$1-$2");
    }
    setCnpjCpf(v);
  };

  const aplicarMascaraCpfSignatario = (valor: string) => {
    const v = valor.replace(/\D/g, "").slice(0, 11)
      .replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
    setCpfSignatario(v);
  };

  const aplicarMascaraCelularSignatario = (valor: string) => {
    const v = valor.replace(/\D/g, "").slice(0, 11)
      .replace(/(\d{2})(\d)/, "($1) $2").replace(/(\d{5})(\d)/, "$1-$2");
    setCelularSignatario(v);
  };

  // ============================================================================
  // BUSCA AUTOMÁTICA DA DIÁRIA AO DIGITAR O CPF
  // ============================================================================
  const handleCpfBlur = async () => {
    if (natureza !== 'FREELANCE' || !cnpjCpf) return;
    
    // Tira os pontos e traços para procurar no banco (caso esteja salvo limpo)
    const cpfLimpo = cnpjCpf.replace(/\D/g, "");
    
    // Busca na tabela freelancers se o CPF existe
    const { data } = await supabase
      .from('freelancers')
      .select('valor_diaria')
      // Procura tanto pelo valor com máscara quanto sem máscara
      .or(`cpf.eq.${cnpjCpf},cpf.eq.${cpfLimpo}`)
      .limit(1)
      .single();

    if (data && data.valor_diaria) {
      setItens(prev => {
        const arr = [...prev];
        // Preenche a linha 1 apenas se ela ainda estiver vazia (para não apagar algo que você já tenha digitado)
        if (!arr[0].descricao || arr[0].valorUnitario === 0) {
          arr[0] = { ...arr[0], descricao: 'DIÁRIA DE TRABALHO', qtd: 1, valorUnitario: data.valor_diaria };
        }
        return arr;
      });
    }
  };

  const adicionarLinhaItem = () => {
    setItens([...itens, { id: Date.now(), descricao: '', qtd: 0, valorUnitario: 0 }]);
  };

  const removerLinhaItem = (id: number) => {
    if (itens.length > 1) {
      setItens(itens.filter(item => item.id !== id));
    }
  };

  const atualizarItem = (id: number, campo: keyof ItemOP, valor: any) => {
    setItens(itens.map(item => item.id === id ? { ...item, [campo]: valor } : item));
  };

  const totalGeral = useMemo(() => {
    return itens.reduce((acc, item) => acc + (item.qtd * item.valorUnitario), 0);
  }, [itens]);

  // PIX copia e cola: lê o QR no servidor (valor do QR dinâmico fica no banco
  // do recebedor) e compara com o total atual da OP.
  const conferirQr = async () => {
    setConferindoQr(true);
    const c = await conferirQrPixOpAction(dadosPagamento, totalGeral, perfil?.accessToken || '');
    setConferindoQr(false);
    if (!c.ok) { toast(c.erro || 'Erro.', 'error'); return; }
    setQrInfo(c);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const selecionados = Array.from(e.target.files);
    e.target.value = ''; // permite selecionar o mesmo arquivo de novo depois de removê-lo

    const validos: File[] = [];
    const grandesDemais: string[] = [];
    for (const file of selecionados) {
      if (file.size > 5 * 1024 * 1024) grandesDemais.push(file.name);
      else validos.push(file);
    }
    if (grandesDemais.length > 0) {
      toast(`Arquivo(s) muito grande(s) (limite 5MB): ${grandesDemais.join(', ')}`, 'error');
    }
    if (validos.length > 0) {
      setArquivos(prev => [...prev, ...validos]);
    }
  };

  const removerArquivo = (idx: number) => {
    setArquivos(prev => prev.filter((_, i) => i !== idx));
  };

  // ============================================================================
  // FUNÇÕES DE BUSCA DE FREELANCER (MODAL)
  // ============================================================================
  const abrirModalFreelance = async () => {
    setModalFreelanceAberto(true);
    setLoadingFree(true);
    // Sem limit baixo aqui: era .limit(100), então freelancers cadastrados
    // há mais tempo (fora dos 100 mais recentes) nunca apareciam na busca,
    // mesmo digitando o nome/CPF exato — a lista inteira precisa estar
    // carregada pro filtro abaixo (freelancersFiltrados) ter o que buscar.
    const { data, error } = await supabase.from('freelancers').select('id, nome, cpf, telefone, pix_chave, pix_tipo, endereco, valor_diaria').order('created_at', { ascending: false }).limit(5000);
    if (!error && data) {
      setListaFreelancers(data);
    }
    setLoadingFree(false);
  };

  const selecionarFreelancer = (free: FreelancerBusca) => {
    setEmpresaRecebedora(free.nome);
    setCnpjCpf(free.cpf || '');
    aplicarMascaraCpfCnpj(free.cpf || '');
    setEndereco(free.endereco || '');
    // Freelancer é sempre pessoa física — o CPF acima já serve como
    // signatário; não precisa preencher o campo separado.
    aplicarMascaraCelularSignatario(free.telefone || '');
    setTipoPagamento('PIX');
    
    let tipoMapeado = 'CELULAR';
    const tipoFree = (free.pix_tipo || '').toUpperCase();
    if (tipoFree.includes('CPF') || tipoFree.includes('CNPJ')) tipoMapeado = 'CPF/CNPJ';
    if (tipoFree.includes('EMAIL') || tipoFree.includes('E-MAIL')) tipoMapeado = 'EMAIL';
    if (tipoFree.includes('ALEAT')) tipoMapeado = 'ALEATÓRIO';
    
    setChavePix(tipoMapeado);
    setDadosPagamento(free.pix_chave);
    setModalFreelanceAberto(false);

    // Preenche a tabela de itens automaticamente com a diária!
    if (free.valor_diaria) {
      setItens(prev => {
        const arr = [...prev];
        arr[0] = { ...arr[0], descricao: 'DIÁRIA DE TRABALHO', qtd: 1, valorUnitario: free.valor_diaria! };
        return arr;
      });
    }
  };

  const freelancersFiltrados = useMemo(() => {
    if (!termoBuscaFree) return listaFreelancers;
    const termo = termoBuscaFree.toLowerCase();
    // CPF é comparado só pelos dígitos dos dois lados: o cadastro nem sempre
    // grava o CPF com a mesma pontuação que a pessoa digitou (não há máscara
    // obrigatória no formulário público de freelancer), então comparar a
    // string crua fazia buscas por CPF sem pontuação nunca baterem.
    const termoDigitos = termo.replace(/\D/g, '');
    return listaFreelancers.filter(f =>
      f.nome.toLowerCase().includes(termo) ||
      (termoDigitos && f.cpf && f.cpf.replace(/\D/g, '').includes(termoDigitos))
    );
  }, [listaFreelancers, termoBuscaFree]);

  // ============================================================================
  // FUNÇÕES DE BUSCA DE FUNCIONÁRIO (MODAL — REEMBOLSO)
  // ============================================================================
  const abrirModalFuncionario = async () => {
    if (!empresaId) {
      toast("Selecione a empresa da OP antes de buscar no Banco de Funcionários.", 'error');
      return;
    }
    setModalFuncionarioAberto(true);
    setLoadingFunc(true);
    // Reembolso é sempre de um funcionário — filtra pela mesma empresa
    // escolhida no topo do formulário, pra não misturar funcionário
    // Rentech numa OP marcada como AlfaLight (ou vice-versa).
    const { data, error } = await supabase
      .from('folha_funcionarios')
      .select('id, nome_completo, cpf, celular, pix_chave, pix_tipo, endereco, banco_codigo, banco_agencia, banco_conta, banco_tipo')
      .eq('ativo', true)
      .eq('empresa_id', empresaId)
      .order('nome_completo', { ascending: true });
    if (!error && data) {
      setListaFuncionarios(data);
    }
    setLoadingFunc(false);
  };

  const selecionarFuncionario = (func: FuncionarioBusca) => {
    setEmpresaRecebedora(func.nome_completo);
    setCnpjCpf(func.cpf || '');
    aplicarMascaraCpfCnpj(func.cpf || '');
    setEndereco(func.endereco || '');
    // Funcionário é sempre pessoa física — o CPF acima já serve como
    // signatário; não precisa preencher o campo separado.
    aplicarMascaraCelularSignatario(func.celular || '');

    const temContaBancaria = !!(func.banco_codigo && func.banco_agencia && func.banco_conta);

    if (func.pix_chave) {
      setTipoPagamento('PIX');
      let tipoMapeado = 'CELULAR';
      const tipoFunc = (func.pix_tipo || '').toUpperCase();
      if (tipoFunc.includes('CPF') || tipoFunc.includes('CNPJ')) tipoMapeado = 'CPF/CNPJ';
      if (tipoFunc.includes('EMAIL') || tipoFunc.includes('E-MAIL')) tipoMapeado = 'EMAIL';
      if (tipoFunc.includes('ALEAT')) tipoMapeado = 'ALEATÓRIO';
      setChavePix(tipoMapeado);
      setDadosPagamento(func.pix_chave);
    } else if (temContaBancaria) {
      // Sem Pix cadastrado na ficha, mas com agência/conta — puxa direto pra
      // TRANSFERÊNCIA, já nos campos estruturados (em vez de deixar em branco
      // pro usuário redigitar à mão).
      setTipoPagamento('TRANSFERÊNCIA');
      setBancoTipo(func.banco_tipo || 'CORRENTE');
      setBancoCodigo(func.banco_codigo || '');
      setBancoAgencia(func.banco_agencia || '');
      setBancoConta(func.banco_conta || '');
      setDadosPagamento('');
    } else {
      setTipoPagamento('PIX');
      setChavePix('CELULAR');
      setDadosPagamento('');
    }
    setModalFuncionarioAberto(false);
  };

  // Veio do botão "💳 Criar OP de Pagamento" em /admin/rh/rescisao/[id]
  // (?rescisaoId=...) — pré-preenche natureza, favorecido, dados
  // bancários/Pix e o valor líquido já calculado, igual ao Autocompletar do
  // Banco de Funcionários acima, só que disparado automaticamente ao abrir
  // a tela em vez de por um clique manual.
  useEffect(() => {
    if (!rescisaoId || !perfil?.accessToken) return;
    (async () => {
      const res = await obterDadosPagamentoRescisaoAction({ id: Number(rescisaoId) }, perfil.accessToken);
      if (!res.ok) {
        if (res.erro?.startsWith('Já existe a OP')) { setOpRescisaoBloqueada(res.erro); return; }
        toast('Não foi possível carregar os dados da rescisão: ' + res.erro, 'error');
        return;
      }
      const d = res.info;

      setNatureza('RESCISÃO');
      if (d.empresaId) setEmpresaId(d.empresaId);
      setEmpresaRecebedora(d.funcionarioNome);
      setCnpjCpf(d.cpf || '');
      aplicarMascaraCpfCnpj(d.cpf || '');
      setEndereco(d.endereco || '');
      aplicarMascaraCelularSignatario(d.celular || '');
      setObs(`REFERENTE À RESCISÃO DE CONTRATO — PROCESSO #${rescisaoId}`);
      setItens(prev => {
        const arr = [...prev];
        arr[0] = { ...arr[0], descricao: 'PAGAMENTO DE RESCISÃO CONTRATUAL', qtd: 1, valorUnitario: d.valorLiquido };
        return arr;
      });
      setDataVencimento(prev => prev || new Date().toISOString().slice(0, 10));

      const temContaBancaria = !!(d.bancoCodigo && d.bancoAgencia && d.bancoConta);
      if (d.pixChave) {
        setTipoPagamento('PIX');
        let tipoMapeado = 'CELULAR';
        const tipoPix = (d.pixTipo || '').toUpperCase();
        if (tipoPix.includes('CPF') || tipoPix.includes('CNPJ')) tipoMapeado = 'CPF/CNPJ';
        if (tipoPix.includes('EMAIL') || tipoPix.includes('E-MAIL')) tipoMapeado = 'EMAIL';
        if (tipoPix.includes('ALEAT')) tipoMapeado = 'ALEATÓRIO';
        setChavePix(tipoMapeado);
        setDadosPagamento(d.pixChave);
      } else if (temContaBancaria) {
        setTipoPagamento('TRANSFERÊNCIA');
        setBancoTipo(d.bancoTipo || 'CORRENTE');
        setBancoCodigo(d.bancoCodigo);
        setBancoAgencia(d.bancoAgencia);
        setBancoConta(d.bancoConta);
      } else {
        toast('Rescisão carregada, mas o funcionário não tem Pix nem conta bancária cadastrados — preencha manualmente.', 'info');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rescisaoId, perfil?.accessToken]);

  // Veio de /admin/operacional/multas (?multaIds=...) — favorecido = órgão
  // autuador / Detran / Sefaz, pagamento por boleto (a linha digitável o
  // usuário cola do boleto de cada multa), um item por débito.
  useEffect(() => {
    if (multaIds.length === 0 || !perfil?.accessToken) return;
    (async () => {
      const res = await obterDadosPagamentoMultaAction({ ids: multaIds }, perfil.accessToken);
      if (!res.ok) {
        if (res.erro?.startsWith('Já existe a OP') || res.erro?.startsWith('Este débito está')) { setOpMultaBloqueada(res.erro); return; }
        toast('Não foi possível carregar os dados da multa/débito: ' + res.erro, 'error');
        return;
      }
      const d = res.info;
      setNatureza('MULTAS E DÉBITOS VEICULARES');
      if (d.empresaId) setEmpresaId(d.empresaId);
      setEmpresaRecebedora(d.favorecido);
      setTipoPagamento('BOLETO');
      // Linha digitável já guardada na multa (Prefeitura SP, DER ou escaneada).
      setDadosPagamento(d.dadosPagamento || '');
      setObs(d.observacao);
      const base = Date.now();
      setItens((d.itens as { descricao: string; valor: number }[]).map((it, i) => ({ id: base + i, descricao: it.descricao, qtd: 1, valorUnitario: it.valor })));
      if (d.dataVencimento) setDataVencimento(d.dataVencimento);
      else setDataVencimento(prev => prev || new Date().toISOString().slice(0, 10));
      const semBoleto = Number(d.semBoleto) || 0;
      toast(semBoleto === 0
        ? `${d.itens.length > 1 ? `${d.itens.length} multas/débitos carregados` : 'Multa carregada'} com a linha digitável — confira os dados e o signatário antes de enviar.`
        : `${d.itens.length > 1 ? `${d.itens.length} multas/débitos carregados` : 'Multa carregada'} — ${semBoleto === d.itens.length ? 'cole a linha digitável do boleto' : `${semBoleto} ainda sem boleto, complete a linha digitável`} e confira o signatário antes de enviar.`, 'info');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multaIdsParam, perfil?.accessToken]);

  useEffect(() => {
    if (!sublocacaoId || !perfil?.accessToken) return;
    (async () => {
      const res = await dadosOpSublocacaoAction(Number(sublocacaoId), perfil.accessToken);
      if (!res.ok) { setOpSublocacaoBloqueada(res.erro || 'Não foi possível carregar a sublocação.'); return; }
      const d = res.info;
      if (d.natureza) setNatureza(d.natureza);
      if (d.empresaId) setEmpresaId(d.empresaId);
      setEmpresaRecebedora(d.favorecido);
      if (d.documento) { setCnpjCpf(d.documento); aplicarMascaraCpfCnpj(d.documento); }
      setEndereco(d.endereco || '');
      if (d.telefone) aplicarMascaraCelularSignatario(d.telefone);
      if (d.os) { setOsNum(d.os.numero); setOsCliente(String(d.os.cliente || '').toUpperCase()); setOsEvento(String(d.os.evento || '').toUpperCase()); setOsPeriodo(d.os.periodo); }
      setObs(d.observacao);
      const base = Date.now();
      setItens((d.itens as { descricao: string; qtd: number; valor: number }[]).map((it, i) => ({ id: base + i, descricao: it.descricao, qtd: it.qtd, valorUnitario: it.valor })));
      setDataVencimento(d.vencimento || new Date().toISOString().slice(0, 10));
      toast(`Sublocação carregada — ${d.natureza ? '' : 'escolha a natureza de pagamento, '}confira a forma de pagamento (PIX/transferência/boleto), o signatário e anexe a NF ou recibo do parceiro.`, 'info');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sublocacaoId, perfil?.accessToken]);

  useEffect(() => {
    if (!comissaoFechamentoId || !perfil?.accessToken) return;
    (async () => {
      const res = await dadosOpComissaoAction(Number(comissaoFechamentoId), perfil.accessToken);
      if (!res.ok) { setOpComissaoBloqueada(res.erro || 'Não foi possível carregar o BV.'); return; }
      const d = res.info;
      setNatureza(d.natureza);
      if (d.empresaId) setEmpresaId(d.empresaId);
      selecionarFuncionario({
        nome_completo: d.favorecido, cpf: d.cpf, endereco: d.endereco, celular: d.celular, pix_tipo: d.pixTipo, pix_chave: d.pixChave,
        banco_codigo: d.bancoCodigo, banco_agencia: d.bancoAgencia, banco_conta: d.bancoConta, banco_tipo: d.bancoTipo,
      } as unknown as FuncionarioBusca);
      setObs(d.observacao);
      const base = Date.now();
      setItens((d.itens as { descricao: string; qtd: number; valor: number }[]).map((it, i) => ({ id: base + i, descricao: it.descricao, qtd: it.qtd, valorUnitario: it.valor })));
      setDataVencimento(prev => prev || new Date().toISOString().slice(0, 10));
      toast('BV carregado (demonstrativo assinado) — confira a forma de pagamento e o vencimento antes de enviar.', 'info');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comissaoFechamentoId, perfil?.accessToken]);

  const funcionariosFiltrados = useMemo(() => {
    if (!termoBuscaFunc) return listaFuncionarios;
    const termo = termoBuscaFunc.toLowerCase();
    // Mesmo tratamento do Banco de Talentos: compara CPF só pelos dígitos,
    // já que o cadastro de RH nem sempre grava com a mesma pontuação digitada.
    const termoDigitos = termo.replace(/\D/g, '');
    return listaFuncionarios.filter(f =>
      f.nome_completo.toLowerCase().includes(termo) ||
      (termoDigitos && f.cpf && f.cpf.replace(/\D/g, '').includes(termoDigitos))
    );
  }, [listaFuncionarios, termoBuscaFunc]);

  // ============================================================================
  // FUNÇÕES DE BUSCA DE COLABORADOR (MODAL — sempre disponível, qualquer Natureza)
  // ============================================================================
  const abrirModalColaborador = async () => {
    if (!perfil?.accessToken) return;
    setModalColaboradorAberto(true);
    setLoadingColaborador(true);
    const res = await buscarColaboradoresParaOpAction(perfil.accessToken);
    if (res.ok) setListaColaboradores(res.info.registros);
    else toast('Não foi possível carregar o Banco de Colaboradores: ' + res.erro, 'error');
    setLoadingColaborador(false);
  };

  // buscarColaboradoresParaOpAction busca só em folha_funcionarios (nossa
  // própria base, não o PrimeStart) — aqui é só aplicar o registro escolhido.
  const selecionarColaborador = (col: ColaboradorParaOp) => {
    setEmpresaRecebedora(col.nome);
    setCnpjCpf(col.cpf || '');
    aplicarMascaraCpfCnpj(col.cpf || '');
    setEndereco(col.endereco || '');
    // Colaborador é sempre pessoa física — o CPF acima já serve como
    // signatário; não precisa preencher o campo separado.
    aplicarMascaraCelularSignatario(col.telefone || '');
    setModalColaboradorAberto(false);

    const temPix = !!col.pix_chave;
    const temContaBancaria = !!(col.banco_codigo && col.banco_agencia && col.banco_conta);
    if (temPix) {
      setTipoPagamento('PIX');
      let tipoMapeado = 'CELULAR';
      const tipoPix = (col.pix_tipo || '').toUpperCase();
      if (tipoPix.includes('CPF') || tipoPix.includes('CNPJ')) tipoMapeado = 'CPF/CNPJ';
      if (tipoPix.includes('EMAIL') || tipoPix.includes('E-MAIL')) tipoMapeado = 'EMAIL';
      if (tipoPix.includes('ALEAT')) tipoMapeado = 'ALEATÓRIO';
      setChavePix(tipoMapeado);
      setDadosPagamento(col.pix_chave || '');
    } else if (temContaBancaria) {
      setTipoPagamento('TRANSFERÊNCIA');
      setBancoTipo(col.banco_tipo || 'CORRENTE');
      setBancoCodigo(col.banco_codigo || '');
      setBancoAgencia(col.banco_agencia || '');
      setBancoConta(col.banco_conta || '');
      setDadosPagamento('');
    }

    if (temPix || temContaBancaria) {
      toast('Dados de pagamento (PIX/conta) preenchidos a partir do cadastro de funcionário.', 'success');
    } else {
      toast('Sem PIX/conta bancária cadastrados na folha para este colaborador — preencha manualmente.', 'info');
    }
  };

  const colaboradoresFiltrados = useMemo(() => {
    if (!termoBuscaColaborador) return listaColaboradores;
    const termo = termoBuscaColaborador.toLowerCase();
    const termoDigitos = termo.replace(/\D/g, '');
    return listaColaboradores.filter(c =>
      c.nome.toLowerCase().includes(termo) ||
      (termoDigitos && c.cpf && c.cpf.replace(/\D/g, '').includes(termoDigitos))
    );
  }, [listaColaboradores, termoBuscaColaborador]);

  // ============================================================================
  // ENVIO DO FORMULÁRIO
  // ============================================================================
  const handleSubmeterFormulario = async () => {
    setLoading(true);
    setUploadStatus('');

    if (!empresaId) {
      setModal({ open: true, success: false, title: 'Atenção', msg: 'Selecione a empresa (Rentech/AlfaLight) desta OP.' });
      setLoading(false);
      return;
    }

    const itensValidos = itens
      .filter(i => i.descricao.trim() !== '' && i.qtd > 0)
      .map(i => ({ descricao: i.descricao.toUpperCase(), qtd: i.qtd, valor_unitario: i.valorUnitario, total: i.qtd * i.valorUnitario }));

    if (itensValidos.length === 0) {
      setModal({ open: true, success: false, title: 'Atenção', msg: 'Adicione pelo menos um item válido com quantidade e valor.' });
      setLoading(false);
      return;
    }

    const cpfSignatarioFinal = favorecidoEhPessoaFisica ? cnpjCpf : cpfSignatario;
    if (cpfSignatarioFinal.replace(/\D/g, '').length !== 11) {
      setModal({ open: true, success: false, title: 'Atenção', msg: 'Informe um CPF válido do signatário — é obrigatório para o envio da assinatura digital.' });
      setLoading(false);
      return;
    }
    if (celularSignatario.replace(/\D/g, '').length < 10) {
      setModal({ open: true, success: false, title: 'Atenção', msg: 'Informe um celular válido do signatário (com DDD) — é obrigatório para o envio da assinatura digital.' });
      setLoading(false);
      return;
    }
    if (tipoPagamento === 'TRANSFERÊNCIA' && !(bancoCodigo.trim() && bancoAgencia.trim() && bancoConta.trim())) {
      setModal({ open: true, success: false, title: 'Atenção', msg: 'Informe banco, agência e conta do favorecido — obrigatório para o Financeiro conseguir incluir esta OP no lote de pagamento.' });
      setLoading(false);
      return;
    }
    if (tipoPagamento === 'PIX' && chavePix === TIPO_CHAVE_QRCODE) {
      setUploadStatus('Conferindo o QR Code...');
      const c = await conferirQrPixOpAction(dadosPagamento, totalGeral, perfil?.accessToken || '');
      setUploadStatus('');
      if (!c.ok || c.problema) {
        if (c.ok) setQrInfo(c);
        setModal({ open: true, success: false, title: 'PIX copia e cola', msg: c.ok ? c.problema! : c.erro });
        setLoading(false);
        return;
      }
      setQrInfo(c);
    }

    const urlsAnexos: string[] = [];

    for (let i = 0; i < arquivos.length; i++) {
      const arquivo = arquivos[i];
      setUploadStatus(arquivos.length > 1 ? `Fazendo upload do comprovante ${i + 1} de ${arquivos.length}...` : 'Fazendo upload do comprovante...');
      const fileExt = arquivo.name.split('.').pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;
      const filePath = `anexos_ops/${fileName}`;

      const { error: uploadError } = await supabase.storage.from('comprovantes').upload(filePath, arquivo);

      if (uploadError) {
        setModal({ open: true, success: false, title: 'Erro no Anexo', msg: `Falha ao fazer upload de "${arquivo.name}": ${uploadError.message}` });
        setLoading(false);
        return;
      }
      const { data: publicUrlData } = supabase.storage.from('comprovantes').getPublicUrl(filePath);
      urlsAnexos.push(publicUrlData.publicUrl);
    }

    setUploadStatus('Registrando ordem de pagamento...');

    const payload: NovaOPData = {
      responsavel_nome: responsavelNome.toUpperCase() || 'USUÁRIO DO SISTEMA',
      responsavel_email: responsavelEmail,
      natureza_pagamento: natureza,
      empresa_id: empresaId,
      os_numero: osNum.toUpperCase(),
      os_cliente: osCliente.toUpperCase(),
      os_evento: osEvento.toUpperCase(),
      os_periodo: osPeriodo.toUpperCase(),
      empresa_recebedora: empresaRecebedora.toUpperCase(),
      cnpj_cpf_recebedora: cnpjCpf,
      endereco_recebedora: endereco.toUpperCase(),
      cpf_signatario: cpfSignatarioFinal,
      telefone_recebedora: celularSignatario,
      tipo_pagamento: tipoPagamento,
      chave_pix: tipoPagamento === 'PIX' ? chavePix : '',
      // Pra TRANSFERÊNCIA, dados_pagamento vira só um resumo legível (usado
      // nas telas que ainda exibem texto livre — e-mail, detalhe da OP); o
      // que o Financeiro RH de fato lê pra montar o lote são os 4 campos
      // estruturados abaixo (banco_codigo/agencia/conta/tipo).
      dados_pagamento: tipoPagamento === 'TRANSFERÊNCIA'
        ? `AG ${bancoAgencia} / CC ${bancoConta} / BANCO ${bancoCodigo}`
        : dadosPagamento,
      banco_codigo: tipoPagamento === 'TRANSFERÊNCIA' ? bancoCodigo : null,
      banco_agencia: tipoPagamento === 'TRANSFERÊNCIA' ? bancoAgencia : null,
      banco_conta: tipoPagamento === 'TRANSFERÊNCIA' ? bancoConta : null,
      banco_tipo: tipoPagamento === 'TRANSFERÊNCIA' ? bancoTipo : null,
      data_vencimento: dataVencimento,
      observacao: obs.toUpperCase(),
      itens: itensValidos,
      total_geral: totalGeral,
      file_url: urlsAnexos[0] || '',
      file_urls: urlsAnexos,
      rescisao_id: rescisaoId ? Number(rescisaoId) : null,
      ...(multaIds.length ? { multa_debito_ids: multaIds } : {}),
      ...(sublocacaoId ? { sublocacao_id: Number(sublocacaoId) } : {}),
      ...(comissaoFechamentoId ? { comissao_fechamento_id: Number(comissaoFechamentoId) } : {}),
    };

    const resposta = await criarOP(payload, perfil?.accessToken || '');

    if (resposta.success) {
      setModal({ open: true, success: true, title: 'Sucesso!', msg: 'A Ordem de Pagamento foi registrada e enviada ao Financeiro.' });
    } else {
      setModal({ open: true, success: false, title: 'Erro de Conexão', msg: resposta.message || 'Falha ao salvar no banco de dados.' });
    }
    setLoading(false);
    setUploadStatus('');
  };

  if (authLoading) return <CarregandoPagina />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para criar Ordens de Pagamento." voltarPara="/admin" />;

  if (opRescisaoBloqueada) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full border border-amber-200">
          <div className="text-5xl mb-4"><Icone emoji="🔒" /></div>
          <h2 className="text-lg font-semibold text-amber-600 mb-2">OP já existe pra esta rescisão</h2>
          <p className="text-sm text-gray-500 mb-6">{opRescisaoBloqueada}</p>
          <button onClick={() => router.push(`/admin/rh/rescisao/${rescisaoId}`)} className={`${botaoCls('primario', 'sm')} w-full`}>
            <Icone emoji="⬅" /> Voltar para a Rescisão
          </button>
        </div>
      </div>
    );
  }

  if (opSublocacaoBloqueada) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full border border-amber-200">
          <div className="text-5xl mb-4"><Icone emoji="🔒" /></div>
          <h2 className="text-lg font-semibold text-amber-600 mb-2">Não dá pra gerar OP</h2>
          <p className="text-sm text-gray-500 mb-6">{opSublocacaoBloqueada}</p>
          <button onClick={() => router.push(`/admin/locacoes/sublocacoes/${sublocacaoId}`)} className={`${botaoCls('primario', 'sm')} w-full`}>
            <Icone emoji="⬅" /> Voltar para a sublocação
          </button>
        </div>
      </div>
    );
  }

  if (opComissaoBloqueada) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full border border-amber-200">
          <div className="text-5xl mb-4"><Icone emoji="🔒" /></div>
          <h2 className="text-lg font-semibold text-amber-600 mb-2">Não dá pra gerar OP</h2>
          <p className="text-sm text-gray-500 mb-6">{opComissaoBloqueada}</p>
          <button onClick={() => router.push('/admin/comercial/comissoes')} className={`${botaoCls('primario', 'sm')} w-full`}>
            <Icone emoji="⬅" /> Voltar para Comissões
          </button>
        </div>
      </div>
    );
  }

  if (opMultaBloqueada) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full border border-amber-200">
          <div className="text-5xl mb-4"><Icone emoji="🔒" /></div>
          <h2 className="text-lg font-semibold text-amber-600 mb-2">Não dá pra gerar OP</h2>
          <p className="text-sm text-gray-500 mb-6">{opMultaBloqueada}</p>
          <button onClick={() => router.push('/admin/operacional/multas')} className={`${botaoCls('primario', 'sm')} w-full`}>
            <Icone emoji="⬅" /> Voltar para Multas e Débitos
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas p-4 lg:p-10 font-sans text-ink print:bg-surface print:p-0">
      <Analytics/>
      
      {/* Modal de Feedback Principal */}
      {modal.open && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm print:hidden">
          <div className="bg-surface p-8 rounded-xl shadow-2xl text-center max-w-sm w-full mx-4 transform transition-all">
            <div className={`text-6xl mb-4 ${modal.success ? 'text-green-500' : 'text-red-500'}`}>
              {modal.success ? <><Icone emoji="✅" /></> : <><Icone emoji="❌" /></>}
            </div>
            <h3 className="text-2xl font-bold text-ink mb-2">{modal.title}</h3>
            <p className="text-muted mb-8 font-medium">{modal.msg}</p>
            <button 
              onClick={() => {
                setModal({ ...modal, open: false });
                if (modal.success) router.push('/admin/op'); 
              }}
              className={`${botaoCls('primario', 'md')} w-full`}
            >
              OK, voltar
            </button>
          </div>
        </div>
      )}

      {/* Modal do Banco de Talentos (Freelancers) */}
      {modalFreelanceAberto && (
        <div className="fixed inset-0 z-[8000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="bg-navy p-5 flex justify-between items-center text-white">
              <h3 className="font-bold text-sm"><Icone emoji="👷" /> Buscar no Banco de Talentos</h3>
              <button onClick={() => setModalFreelanceAberto(false)} className="text-white hover:text-red-400 text-2xl leading-none">&times;</button>
            </div>
            
            <div className="p-4 border-b border-line bg-surface-alt">
              <input 
                type="text" 
                placeholder="Pesquisar por nome ou CPF..." 
                className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink outline-none focus:border-accent"
                value={termoBuscaFree}
                onChange={(e) => setTermoBuscaFree(e.target.value)}
              />
            </div>

            <div className="overflow-y-auto flex-grow p-4 bg-surface">
              {loadingFree ? (
                <div className="text-center py-10 text-muted font-semibold text-sm">Carregando freelancers...</div>
              ) : freelancersFiltrados.length === 0 ? (
                <div className="text-center py-10 text-muted font-semibold text-sm">Nenhum profissional encontrado.</div>
              ) : (
                <div className="space-y-3">
                  {freelancersFiltrados.map((free) => (
                    <div key={free.id} className="border border-line rounded-lg p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:border-accent transition-colors">
                      <div>
                        <strong className="block text-sm font-bold text-title">{free.nome}</strong>
                        <p className="text-xs text-muted mt-1">CPF: {free.cpf || 'Não info.'} | Cel: {free.telefone}</p>
                      </div>
                      <button 
                        onClick={() => selecionarFreelancer(free)}
                        className="w-full sm:w-auto bg-sky-100 text-sky-700 hover:bg-sky-200 font-semibold text-[11px] px-4 py-2 rounded-lg transition-colors flex-shrink-0"
                      >
                        Selecionar Dados
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal do Banco de Funcionários (REEMBOLSO) */}
      {modalFuncionarioAberto && (
        <div className="fixed inset-0 z-[8000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="bg-navy p-5 flex justify-between items-center text-white">
              <h3 className="font-bold text-sm"><Icone emoji="👷" /> Buscar no Banco de Funcionários</h3>
              <button onClick={() => setModalFuncionarioAberto(false)} className="text-white hover:text-red-400 text-2xl leading-none">&times;</button>
            </div>

            <div className="p-4 border-b border-line bg-surface-alt">
              <input
                type="text"
                placeholder="Pesquisar por nome ou CPF..."
                className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink outline-none focus:border-accent"
                value={termoBuscaFunc}
                onChange={(e) => setTermoBuscaFunc(e.target.value)}
              />
            </div>

            <div className="overflow-y-auto flex-grow p-4 bg-surface">
              {loadingFunc ? (
                <div className="text-center py-10 text-muted font-semibold text-sm">Carregando funcionários...</div>
              ) : funcionariosFiltrados.length === 0 ? (
                <div className="text-center py-10 text-muted font-semibold text-sm">Nenhum funcionário encontrado.</div>
              ) : (
                <div className="space-y-3">
                  {funcionariosFiltrados.map((func) => (
                    <div key={func.id} className="border border-line rounded-lg p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:border-accent transition-colors">
                      <div>
                        <strong className="block text-sm font-bold text-title">{func.nome_completo}</strong>
                        <p className="text-xs text-muted mt-1">CPF: {func.cpf || 'Não info.'} | Cel: {func.celular || 'Não info.'}</p>
                      </div>
                      <button
                        onClick={() => selecionarFuncionario(func)}
                        className="w-full sm:w-auto bg-sky-100 text-sky-700 hover:bg-sky-200 font-semibold text-[11px] px-4 py-2 rounded-lg transition-colors flex-shrink-0"
                      >
                        Selecionar Dados
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal do Banco de Colaboradores (folha_funcionarios) — independente da Natureza */}
      {modalColaboradorAberto && (
        <div className="fixed inset-0 z-[8000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="bg-navy p-5 flex justify-between items-center text-white">
              <h3 className="font-bold text-sm"><Icone emoji="🪪" /> Buscar no Banco de Colaboradores</h3>
              <button onClick={() => setModalColaboradorAberto(false)} className="text-white hover:text-red-400 text-2xl leading-none">&times;</button>
            </div>

            <div className="p-4 border-b border-line bg-surface-alt">
              <input
                type="text"
                placeholder="Pesquisar por nome ou CPF..."
                className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink outline-none focus:border-accent"
                value={termoBuscaColaborador}
                onChange={(e) => setTermoBuscaColaborador(e.target.value)}
              />
              <p className="text-[11px] text-subtle font-semibold mt-2">
                <Icone emoji="ℹ" /> Nome/CPF/endereço/celular vêm do PrimeStart e/ou da folha. PIX/conta bancária vêm da folha quando cadastrados — quando não achar, mostra o texto livre do PrimeStart (se houver) como dica pra digitar manualmente.
              </p>
            </div>

            <div className="overflow-y-auto flex-grow p-4 bg-surface">
              {loadingColaborador ? (
                <div className="text-center py-10 text-muted font-semibold text-sm">Carregando colaboradores...</div>
              ) : colaboradoresFiltrados.length === 0 ? (
                <div className="text-center py-10 text-muted font-semibold text-sm">Nenhum colaborador encontrado.</div>
              ) : (
                <div className="space-y-3">
                  {colaboradoresFiltrados.map((col) => (
                    <div key={col.chave} className="border border-line rounded-lg p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:border-accent transition-colors">
                      <div>
                        <strong className="block text-sm font-bold text-title">{col.nome}</strong>
                        <p className="text-xs text-muted mt-1">CPF: {col.cpf || 'Não info.'} | Cel: {col.telefone || 'Não info.'}</p>
                        {(col.pix_chave || col.banco_conta) && (
                          <p className="text-[11px] text-emerald-600 mt-1 font-semibold">✓ PIX/conta cadastrados (folha)</p>
                        )}
                      </div>
                      <button
                        onClick={() => selecionarColaborador(col)}
                        className="w-full sm:w-auto bg-sky-100 text-sky-700 hover:bg-sky-200 font-semibold text-[11px] px-4 py-2 rounded-lg transition-colors flex-shrink-0"
                      >
                        Selecionar Dados
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="max-w-4xl mx-auto bg-surface rounded-xl shadow-lg border border-line overflow-hidden print:border-none print:shadow-none">
        
        {/* Cabeçalho — sem logo fixa: a tela é usada por qualquer empresa do grupo (Rentech, AlfaLight, ...) */}
        <div className="bg-navy p-6 lg:p-8 flex flex-col items-end gap-3 print:bg-transparent print:border-b-2 print:border-black">
          <div className="text-right">
            <h2 className="text-2xl font-bold text-white print:text-black">Ordem de Pagamento</h2>
            <p className="text-[#999999] text-sm font-semibold print:text-gray-500">Solicitação Financeira Administrativa</p>
          </div>
          <button
            onClick={() => router.push('/admin/op')}
            className={botaoCls('secundario', 'sm')}
          >
            ← Voltar às OPs
          </button>
        </div>

        <div className="p-6 lg:p-8 space-y-8">
          
          {/* Sessão 1: Responsável e Natureza */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-sky-50 border border-sky-200 rounded-lg p-4">
              <div className="flex items-center justify-between mb-2">
                <label className="block text-xs font-semibold text-sky-700 uppercase tracking-wider">Responsável (Logado)</label>
                <span className="text-[11px] font-bold uppercase tracking-wider bg-sky-700 text-white px-2 py-0.5 rounded-full">Automático</span>
              </div>
              {carregandoUsuario ? (
                <p className="text-sm text-muted font-semibold animate-pulse py-1">Identificando usuário...</p>
              ) : (
                <>
                  <input
                    type="text"
                    readOnly
                    placeholder="Nome não identificado"
                    className="w-full p-3 bg-surface border border-sky-200 rounded-lg text-sm text-ink outline-none font-semibold uppercase cursor-default"
                    value={responsavelNome}
                  />
                  <p className="text-xs text-sky-700 font-semibold mt-2 truncate">
                    <Icone emoji="✉️" /> {responsavelEmail || 'E-mail não disponível'}
                  </p>
                </>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-2">Empresa</label>
              <select
                className="w-full p-3 bg-surface-alt border border-line rounded-lg text-sm text-ink focus:border-[#00A8E8] outline-none font-semibold cursor-pointer mb-4 disabled:opacity-70 disabled:cursor-not-allowed"
                value={empresaId ?? ''}
                onChange={(e) => setEmpresaId(e.target.value ? Number(e.target.value) : null)}
                disabled={empresasCatalogoVisivel.length <= 1}
              >
                {empresasCatalogoVisivel.length !== 1 && <option value="">Selecione a empresa...</option>}
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
              <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-2">Natureza do Pagamento</label>
              <select className="w-full p-3 bg-surface-alt border border-line rounded-lg text-sm text-ink focus:border-[#00A8E8] outline-none font-semibold cursor-pointer" value={natureza} onChange={(e) => setNatureza(e.target.value)}>
                {!naturezasDisponiveis.includes(natureza) && <option value={natureza}>{natureza || 'Selecione…'}</option>}
                {gruposNaturezas.length > 0
                  ? gruposNaturezas.map(g => (
                    <optgroup key={g.centro} label={g.centro}>
                      {g.naturezas.map(n => <option key={n} value={n}>{n}</option>)}
                    </optgroup>
                  ))
                  : naturezasDisponiveis.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </section>

          {/* Sessão 2: Dados da OS */}
          <section className="bg-surface-alt p-5 rounded-lg border border-line">
            <h3 className="text-sm font-semibold text-ink mb-4 border-b border-line pb-2">Dados do Projeto / Evento</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <input type="text" placeholder="Nº DA OS" className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink uppercase focus:border-accent outline-none" value={osNum} onChange={(e) => setOsNum(e.target.value)} />
              <input type="text" placeholder="CLIENTE" className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink uppercase focus:border-accent outline-none" value={osCliente} onChange={(e) => setOsCliente(e.target.value)} />
              <input type="text" placeholder="EVENTO" className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink uppercase focus:border-accent outline-none" value={osEvento} onChange={(e) => setOsEvento(e.target.value)} />
              <input type="text" placeholder="PERÍODO (Ex: 10/05 a 12/05)" className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink uppercase focus:border-accent outline-none" value={osPeriodo} onChange={(e) => setOsPeriodo(e.target.value)} />
            </div>
          </section>

          {/* Sessão 3: Favorecido */}
          <section className="space-y-4">
            <div className="flex justify-between items-center border-b border-line pb-2 mb-2">
              <h3 className="text-sm font-semibold text-ink">Dados do Favorecido (Recebedor)</h3>
              
              <div className="flex flex-wrap gap-2 justify-end">
                {natureza === 'FREELANCE' && (
                  <button
                    onClick={abrirModalFreelance}
                    className={botaoCls('primario', 'sm')}
                  >
                    <Icone emoji="👷" /> Autocompletar do Banco de Talentos
                  </button>
                )}
                {natureza === 'REEMBOLSO' && (
                  <button
                    onClick={abrirModalFuncionario}
                    className={botaoCls('primario', 'sm')}
                  >
                    <Icone emoji="👷" /> Autocompletar do Banco de Funcionários
                  </button>
                )}
                {/* Independente da Natureza escolhida — pedido explícito do
                    usuário 2026-09-17, diferente dos dois acima. */}
                <button
                  onClick={abrirModalColaborador}
                  className={botaoCls('secundario', 'sm')}
                >
                  <Icone emoji="🪪" /> Importar Dados de Colaborador
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <input type="text" placeholder="NOME DA EMPRESA OU PROFISSIONAL" className="w-full p-3 bg-surface border border-line-strong rounded-lg text-sm text-ink uppercase font-semibold focus:border-accent outline-none" value={empresaRecebedora} onChange={(e) => setEmpresaRecebedora(e.target.value)} />
              
              {/* CAMPO DE CPF COM O EVENTO onBlur ADICIONADO */}
              <input 
                type="text" 
                placeholder="CNPJ OU CPF" 
                className="w-full p-3 bg-surface border border-line-strong rounded-lg text-sm text-ink font-semibold focus:border-accent outline-none" 
                value={cnpjCpf} 
                onChange={(e) => aplicarMascaraCpfCnpj(e.target.value)} 
                onBlur={handleCpfBlur} 
              />
            </div>
            <input type="text" placeholder="ENDEREÇO COMPLETO (OPCIONAL)" className="w-full p-3 bg-surface border border-line-strong rounded-lg text-sm text-ink uppercase focus:border-accent outline-none" value={endereco} onChange={(e) => setEndereco(e.target.value)} />

            <div className="bg-canvas border border-line-strong rounded-lg p-4 space-y-2">
              <p className="text-[11px] font-bold text-muted uppercase tracking-wider">
                <Icone emoji="✍️" /> Assinatura digital (obrigatório — usado pela Autentique para validar e enviar por WhatsApp)
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {favorecidoEhPessoaFisica ? (
                  <div className="w-full p-3 bg-surface border border-dashed border-line-strong rounded-lg text-sm text-muted font-medium flex items-center">
                    CPF do signatário: <span className="ml-1 font-semibold text-ink">{cnpjCpf}</span> (mesmo do favorecido acima)
                  </div>
                ) : (
                  <input
                    type="text"
                    placeholder="CPF DE QUEM VAI ASSINAR (a Autentique não aceita CNPJ)"
                    className="w-full p-3 bg-surface border border-line-strong rounded-lg text-sm text-ink font-semibold focus:border-accent outline-none"
                    value={cpfSignatario}
                    onChange={(e) => aplicarMascaraCpfSignatario(e.target.value)}
                  />
                )}
                <input
                  type="text"
                  placeholder="CELULAR DO SIGNATÁRIO (COM DDD)"
                  className="w-full p-3 bg-surface border border-line-strong rounded-lg text-sm text-ink font-semibold focus:border-accent outline-none"
                  value={celularSignatario}
                  onChange={(e) => aplicarMascaraCelularSignatario(e.target.value)}
                />
              </div>
            </div>
          </section>

          {/* Sessão 4: Financeiro */}
          <section className="bg-sky-100/40 p-5 rounded-lg border border-sky-200">
            <h3 className="text-sm font-semibold text-[#0284C7] mb-4 border-b border-sky-200 pb-2">Dados Bancários para Pagamento</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
              <div>
                <label className="block text-[11px] font-semibold text-sky-700 uppercase tracking-wider mb-1">Forma</label>
                <select className="w-full p-2.5 bg-surface border border-sky-200 rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-[#00A8E8]" value={tipoPagamento} onChange={(e) => setTipoPagamento(e.target.value)}>
                  <option value="PIX">PIX</option>
                  <option value="BOLETO">Boleto bancário</option>
                  <option value="TRANSFERÊNCIA">Transferência (TED/DOC)</option>
                  <option value="DINHEIRO">Dinheiro (espécie)</option>
                </select>
              </div>

              {tipoPagamento === 'PIX' && (
                <div>
                  <label className="block text-[11px] font-semibold text-sky-700 uppercase tracking-wider mb-1">Tipo de Chave</label>
                  <select className="w-full p-2.5 bg-surface border border-sky-200 rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-[#00A8E8]" value={chavePix} onChange={(e) => setChavePix(e.target.value)}>
                    <option value="CELULAR">Celular</option>
                    <option value="EMAIL">E-mail</option>
                    <option value="CPF/CNPJ">CPF / CNPJ</option>
                    <option value="ALEATÓRIO">Chave aleatória</option>
                    <option value={TIPO_CHAVE_QRCODE}>QR Code / copia e cola</option>
                  </select>
                </div>
              )}

              <div className={tipoPagamento !== 'PIX' ? 'md:col-span-2' : ''}>
                <label className="block text-[11px] font-semibold text-[#EF4444] uppercase tracking-wider mb-1">Data de Vencimento Obrigatória</label>
                <input type="date" className="w-full p-2.5 bg-surface border border-[#FCA5A5] rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-red-400" value={dataVencimento} onChange={(e) => setDataVencimento(e.target.value)} required />
              </div>
            </div>

            {tipoPagamento === 'TRANSFERÊNCIA' ? (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-sky-700 uppercase tracking-wider mb-1">Tipo de Conta</label>
                  <select className="w-full p-2.5 bg-surface border border-sky-200 rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-[#00A8E8]" value={bancoTipo} onChange={(e) => setBancoTipo(e.target.value)}>
                    <option value="CORRENTE">Corrente</option>
                    <option value="POUPANCA">Poupança</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-sky-700 uppercase tracking-wider mb-1">Banco (código)</label>
                  <input type="text" placeholder="341" className="w-full p-2.5 bg-surface border border-sky-200 rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-[#00A8E8]" value={bancoCodigo} onChange={(e) => setBancoCodigo(e.target.value)} />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-sky-700 uppercase tracking-wider mb-1">Agência</label>
                  <input type="text" placeholder="0000" className="w-full p-2.5 bg-surface border border-sky-200 rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-[#00A8E8]" value={bancoAgencia} onChange={(e) => setBancoAgencia(e.target.value)} />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-sky-700 uppercase tracking-wider mb-1">Conta</label>
                  <input type="text" placeholder="00000-0" className="w-full p-2.5 bg-surface border border-sky-200 rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-[#00A8E8]" value={bancoConta} onChange={(e) => setBancoConta(e.target.value)} />
                </div>
              </div>
            ) : tipoPagamento === 'PIX' && chavePix === TIPO_CHAVE_QRCODE ? (
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold text-sky-700 uppercase tracking-wider">PIX copia e cola (boleto com QR Code ou cobrança)</label>
                <textarea rows={3} placeholder="Cole aqui o código PIX copia e cola (começa com 000201). Não é a linha digitável do boleto."
                  className="w-full p-3 bg-surface border border-sky-200 rounded-lg text-xs font-mono text-ink outline-none focus:ring-2 focus:ring-[#00A8E8] break-all"
                  value={dadosPagamento} onChange={(e) => { setDadosPagamento(e.target.value); setQrInfo(null); }} />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={conferirQr} disabled={conferindoQr || !dadosPagamento.trim()} className={botaoCls('secundario', 'sm')}>
                    {conferindoQr ? 'Conferindo...' : <><Icone emoji="🔎" /> Conferir QR Code</>}
                  </button>
                  {!qrInfo && dadosPagamento.trim() && (() => { const l = lerQrPix(dadosPagamento); return l.valido
                    ? <span className="text-xs text-sky-800">{l.nome || 'Recebedor'}{l.valor != null ? ` · R$ ${l.valor.toFixed(2).replace('.', ',')}` : ' · valor no QR dinâmico'} — confira antes de enviar</span>
                    : <span className="text-xs text-red-600">{l.erro}</span>; })()}
                </div>
                {qrInfo && (
                  <div className={`rounded-lg border px-3 py-2 text-xs leading-relaxed ${qrInfo.problema ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
                    <p className="font-semibold">{qrInfo.problema ? <><Icone emoji="⚠" /> {qrInfo.problema}</> : <><Icone emoji="✔" /> QR Code conferido — o valor bate com o total da OP.</>}</p>
                    <p>Recebedor: <strong>{qrInfo.nome || '—'}</strong>{qrInfo.cidade ? ` (${qrInfo.cidade})` : ''}
                      {qrInfo.valor != null ? <> · Valor do QR: <strong>R$ {qrInfo.valor.toFixed(2).replace('.', ',')}</strong></> : ' · QR sem valor fixo'}
                      {qrInfo.devedor ? ` · Pagador: ${qrInfo.devedor}` : ''}{qrInfo.vencimento ? ` · Vence ${qrInfo.vencimento.split('-').reverse().join('/')}` : ''}</p>
                    {qrInfo.aviso && <p className="text-amber-700">{qrInfo.aviso} O Itaú confere o valor no envio do lote.</p>}
                  </div>
                )}
                <p className="text-[11px] text-sky-800">O pagamento sai pela API do Itaú, no envio do lote, como um PIX. O total da OP precisa ser igual ao valor do QR Code.</p>
              </div>
            ) : (
              <input type="text" placeholder="DIGITE A CHAVE PIX, CÓDIGO DE BARRAS OU AGÊNCIA/CONTA" className="w-full p-3 bg-surface border border-sky-200 rounded-lg text-sm text-ink font-semibold outline-none focus:ring-2 focus:ring-[#00A8E8]" value={dadosPagamento} onChange={(e) => setDadosPagamento(e.target.value)} />
            )}
          </section>

          {/* Sessão 5: Itens da OP */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-ink mb-2 border-b border-line pb-2">Detalhamento dos Itens a Pagar</h3>
            
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead>
                  <tr className="bg-navy text-white text-[11px] uppercase tracking-wider font-semibold">
                    <th className="p-3 w-1/2">Descrição do Serviço / Item</th>
                    <th className="p-3 w-24 text-center">Qtd</th>
                    <th className="p-3 w-32">Valor Unit. (R$)</th>
                    <th className="p-3 w-32 text-right">Total (R$)</th>
                    <th className="p-3 w-12 text-center print:hidden"><Icone emoji="🗑️" /></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {itens.map((item) => (
                    <tr key={item.id} className="bg-surface hover:bg-surface-alt">
                      <td className="p-2">
                        <input type="text" placeholder={natureza === 'FREELANCE' ? "Ex: Diária de Painel de LED..." : "Detalhes do serviço..."} className="w-full p-2 border border-transparent hover:border-line-strong focus:border-[#00A8E8] rounded bg-transparent uppercase text-sm outline-none" value={item.descricao} onChange={(e) => atualizarItem(item.id, 'descricao', e.target.value)} />
                      </td>
                      <td className="p-2">
                        <input type="number" min="0" className="w-full p-2 border border-line-strong rounded text-center text-sm font-semibold outline-none focus:border-[#00A8E8]" value={item.qtd || ''} onChange={(e) => atualizarItem(item.id, 'qtd', parseFloat(e.target.value) || 0)} />
                      </td>
                      <td className="p-2">
                        <CampoMoeda className="w-full p-2 border border-line-strong rounded text-sm font-semibold outline-none focus:border-[#00A8E8]" valor={item.valorUnitario || null} onChange={v => atualizarItem(item.id, 'valorUnitario', v || 0)} />
                      </td>
                      <td className="p-2 text-right font-semibold text-title">
                        {formatarMoeda(item.qtd * item.valorUnitario)}
                      </td>
                      <td className="p-2 text-center print:hidden">
                        <button onClick={() => removerLinhaItem(item.id)} className="text-red-400 hover:text-red-600 hover:scale-110 transition-transform disabled:opacity-30" disabled={itens.length === 1}><Icone emoji="✖" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button onClick={adicionarLinhaItem} className="w-full py-3 bg-canvas border border-dashed border-subtle text-muted font-semibold text-xs rounded-lg hover:bg-line hover:text-ink transition-colors print:hidden">
              <Icone emoji="➕" /> Adicionar Nova Linha de Item
            </button>

            {/* Totalizador */}
            <div className="bg-navy text-white p-6 rounded-lg flex justify-between items-center shadow-lg mt-6">
              <span className="text-sm font-bold uppercase tracking-widest text-subtle">Valor Total a Pagar</span>
              <span className="text-3xl font-bold tracking-tighter text-[#00A8E8]">{formatarMoeda(totalGeral)}</span>
            </div>
          </section>

          {/* Sessão 6: Anexos e Finalização */}
          <section className="bg-surface-alt p-5 rounded-lg border border-line print:hidden">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-xs font-semibold text-ink uppercase tracking-wider mb-2"><Icone emoji="📎" /> Anexar Comprovante / NF / Recibo</label>
                <div className="flex items-center gap-3">
                  <label className="shrink-0 py-2.5 px-4 rounded-md text-sm font-semibold bg-sky-100 text-sky-700 hover:bg-sky-200 cursor-pointer transition-colors">
                    Escolher arquivo(s)
                    <input
                      type="file"
                      multiple
                      onChange={handleFileChange}
                      className="hidden"
                      accept=".pdf, image/*"
                    />
                  </label>
                  <span className="text-sm text-muted truncate">
                    {arquivos.length > 0 ? `${arquivos.length} arquivo(s) selecionado(s)` : 'Nenhum arquivo selecionado'}
                  </span>
                </div>
                <p className="text-[11px] text-subtle mt-1">Formatos aceitos: PDF, JPG, PNG (Max 5MB por arquivo) — pode selecionar mais de um</p>
                {arquivos.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {arquivos.map((f, idx) => (
                      <li key={`${f.name}-${f.lastModified}-${idx}`} className="flex items-center justify-between gap-2 bg-surface border border-line rounded-lg px-3 py-1.5 text-xs">
                        <span className="truncate text-ink font-semibold" title={f.name}>{f.name}</span>
                        <span className="text-subtle shrink-0">{(f.size / 1024 / 1024).toFixed(1)}MB</span>
                        <button
                          type="button"
                          onClick={() => removerArquivo(idx)}
                          className="shrink-0 text-red-500 hover:text-red-700 font-bold px-1"
                          title="Remover"
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-muted uppercase tracking-wider mb-2">Observações Adicionais</label>
                <input type="text" placeholder="Qualquer informação extra para o financeiro..." className="w-full p-3 border border-line-strong rounded-lg text-sm text-ink uppercase focus:border-accent outline-none" value={obs} onChange={(e) => setObs(e.target.value)} />
              </div>
            </div>
          </section>

          {/* Botão de Envio */}
          <div className="pt-4 border-t border-line print:hidden">
            <button 
              onClick={handleSubmeterFormulario}
              disabled={loading}
              className={`${botaoCls('sucesso', 'md')} w-full`}
            >
              {loading ? (uploadStatus || 'Processando ordem de pagamento...') : 'Salvar e enviar ao financeiro ➔'}
            </button>
            <p className="text-center text-[11px] text-subtle mt-3 font-medium">
              Ao enviar, esta OP entrará no fluxo de aprovação gerencial
            </p>
          </div>

        </div>
      </div>
    </div>
  );
}