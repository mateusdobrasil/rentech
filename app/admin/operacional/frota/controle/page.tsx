"use client";

import { useState, useEffect, useMemo } from 'react';
import { useConfirm } from '../../../../components/ui/NotificationProvider';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../../lib/supabase';
import { registrarLogAuditoria } from '../../../../actions';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../../components/hooks/usePageAccess';
import { HubErro } from '../../../../components/ui/HubStates';
import { ehAdministradorGlobal } from '../../../../lib/permissoes';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../../../components/ui/erp';
import { Icone, comIcones } from '../../../../components/ui/Icone';
import SuspensoesRodizio from './SuspensoesRodizio';

// Listas fixas de apoio
const TIPOS_VEICULO = ['CAMINHÃO', 'VAN', 'CARRO', 'UTILITÁRIO', 'CARRETA', 'MOTO', 'ÔNIBUS', 'OUTRO'];
const ICONE_TIPO: Record<string, string> = {
  'CAMINHÃO': '🚛', 'VAN': '🚐', 'CARRO': '🚗', 'UTILITÁRIO': '🚚',
  'CARRETA': '⛟', 'MOTO': '🏍️', 'ÔNIBUS': '🚌', 'OUTRO': '🚙'
};
const STATUS_VEICULO = ['ATIVO', 'EM MANUTENÇÃO', 'INATIVO'];
const COR_STATUS: Record<string, string> = {
  'ATIVO': 'bg-green-100 text-green-700 border-green-300',
  'EM MANUTENÇÃO': 'bg-amber-100 text-amber-700 border-amber-300',
  'INATIVO': 'bg-surface-muted text-muted border-line-strong'
};
const PROPRIEDADE_VEICULO = ['PRÓPRIO', 'ALUGADO'];
const COR_PROPRIEDADE: Record<string, string> = {
  'PRÓPRIO': 'bg-surface-muted text-muted border-line-strong',
  'ALUGADO': 'bg-indigo-100 text-indigo-700 border-indigo-300'
};
const TIPOS_DOCUMENTO = ['APÓLICE DE SEGURO', 'CRLV', 'CONTRATO DE LOCAÇÃO', 'NOTA FISCAL', 'OUTRO'];
const ICONE_DOCUMENTO: Record<string, string> = {
  'APÓLICE DE SEGURO': '🛡️', 'CRLV': '🪪', 'CONTRATO DE LOCAÇÃO': '📃', 'NOTA FISCAL': '🧾', 'OUTRO': '📎'
};

// Interface do Banco de Dados
interface Veiculo {
  id: string;
  apelido: string;
  tipo: string;
  empresa_id: number | null;
  marca?: string;
  modelo?: string;
  ano_fabricacao?: number | null;
  ano_modelo?: number | null;
  placa: string;
  renavam?: string;
  chassi?: string;
  cor?: string;
  combustivel?: string;
  km_atual?: number | null;
  status: string;
  propriedade: string;
  exibir_na_frota: boolean;
  locacao_locadora?: string;
  locacao_vigencia_inicio?: string | null;
  locacao_vigencia_fim?: string | null;
  locacao_apolice?: string;
  locacao_contato_nome?: string;
  locacao_contato_telefone?: string;
  apolice_numero?: string;
  segurado_nome?: string;
  segurado_cnpj?: string;
  seguradora?: string;
  seguradora_telefone?: string;
  corretora?: string;
  seguro_vigencia_inicio?: string | null;
  seguro_vigencia_fim?: string | null;
  crlv_vencimento?: string | null;
  ipva_vencimento?: string | null;
  observacoes?: string;
  // MDF-e (manifesto da viagem) — 2026-11-21
  tara_kg?: number | null;
  capacidade_kg?: number | null;
  capacidade_m3?: number | null;
  tipo_rodado?: string | null;
  tipo_carroceria?: string | null;
  uf_licenciamento?: string | null;
}

interface Documento {
  id: string;
  veiculo_id: string;
  tipo: string;
  descricao?: string;
  arquivo_url: string;
  arquivo_path: string;
  visivel_frota: boolean;
  created_at?: string;
}

// Calcula o status de vencimento de uma data (seguro, CRLV, locação)
function getStatusVencimento(dataStr?: string | null): { texto: string; cor: string } {
  if (!dataStr) return { texto: 'Sem data cadastrada', cor: 'bg-surface-muted text-muted border-line-strong' };
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const alvo = new Date(`${dataStr}T00:00:00`);
  const diffDias = Math.ceil((alvo.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDias < 0) return { texto: `Vencido há ${Math.abs(diffDias)}d`, cor: 'bg-red-100 text-red-700 border-red-300' };
  if (diffDias <= 30) return { texto: `Vence em ${diffDias}d`, cor: 'bg-amber-100 text-amber-700 border-amber-300' };
  return { texto: `Válido até ${alvo.toLocaleDateString('pt-BR')}`, cor: 'bg-green-100 text-green-700 border-green-300' };
}

// Padroniza a escrita em maiúsculas nos campos de texto livre
const up = (v: string) => v.toUpperCase();

// Colunas do tipo "date" no Postgres rejeitam string vazia — normaliza para null
const dataOuNulo = (v?: string | null) => (v && v.trim() !== '' ? v : null);

const veiculoVazio: Partial<Veiculo> = {
  apelido: '', tipo: 'CAMINHÃO', empresa_id: null, marca: '', modelo: '', ano_fabricacao: undefined, ano_modelo: undefined,
  placa: '', renavam: '', chassi: '', cor: '', combustivel: '', km_atual: undefined, status: 'ATIVO',
  propriedade: 'PRÓPRIO', exibir_na_frota: false, locacao_locadora: '', locacao_vigencia_inicio: '', locacao_vigencia_fim: '',
  locacao_apolice: '', locacao_contato_nome: '', locacao_contato_telefone: '',
  apolice_numero: '', segurado_nome: '', segurado_cnpj: '', seguradora: '', seguradora_telefone: '',
  corretora: '', seguro_vigencia_inicio: '', seguro_vigencia_fim: '', crlv_vencimento: '', ipva_vencimento: '', observacoes: ''
};

export default function PainelControleFrota() {
  const router = useRouter();
  const confirmar = useConfirm();
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, permissaoBruta, accessToken } = usePageAccess({ nomeFallback: 'Usuário' });
  const [modalRodizio, setModalRodizio] = useState(false);

  // Estados de Dados
  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [loading, setLoading] = useState(true);

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — a
  // proteção de verdade é a RLS no banco (esta tela lê/grava direto pelo
  // cliente anon, sem Server Action); isso aqui só alimenta os seletores.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  // Filtros
  const [busca, setBusca] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('TODOS');
  const [filtroPropriedade, setFiltroPropriedade] = useState('TODOS');
  const [filtroEmpresaId, setFiltroEmpresaId] = useState<number | null>(null);
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresaId(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  // Estados de UI (Modal)
  const [dialog, setDialog] = useState<{ open: boolean; type: 'loading' | 'success' | 'error'; title: string; msg: string }>({ open: false, type: 'loading', title: '', msg: '' });
  const [modalVeiculo, setModalVeiculo] = useState<{ open: boolean; isNew: boolean; v: Partial<Veiculo> | null }>({ open: false, isNew: false, v: null });
  const [enviando, setEnviando] = useState(false);

  // Estados do modal de Documentos
  const [modalDocumentos, setModalDocumentos] = useState<{ open: boolean; veiculo: Veiculo | null }>({ open: false, veiculo: null });
  const [documentos, setDocumentos] = useState<Documento[]>([]);
  const [carregandoDocumentos, setCarregandoDocumentos] = useState(false);
  const [novoDocTipo, setNovoDocTipo] = useState(TIPOS_DOCUMENTO[0]);
  const [novoDocDescricao, setNovoDocDescricao] = useState('');
  const [novoDocVisivel, setNovoDocVisivel] = useState(false);
  const [arquivoNovoDocumento, setArquivoNovoDocumento] = useState<File | null>(null);
  const [enviandoDocumento, setEnviandoDocumento] = useState(false);

  // 2. Carregar Veículos
  useEffect(() => {
    if (!authLoading && !acessoNegado) carregarDados();
  }, [authLoading, acessoNegado]);

  const carregarDados = async () => {
    setLoading(true);
    const { data } = await supabase.from('frota_veiculos').select('*').order('apelido', { ascending: true });
    if (data) setVeiculos(data);
    setLoading(false);
  };

  // Veículos dentro do escopo de empresa do usuário — base de tudo abaixo
  // (lista, alerta), pra nenhum cálculo "vazar" um veículo de outra empresa
  // mesmo quando os filtros de status/propriedade/busca estão de lado.
  const veiculosEscopo = useMemo(() =>
    !filtroEmpresaId ? veiculos : veiculos.filter(v => v.empresa_id == null || v.empresa_id === filtroEmpresaId),
    [veiculos, filtroEmpresaId]);

  // Filtro Dinâmico
  const veiculosFiltrados = useMemo(() => {
    return veiculosEscopo.filter(v => {
      const termo = busca.toLowerCase();
      const matchBusca = v.apelido.toLowerCase().includes(termo) || (v.placa || '').toLowerCase().includes(termo) || (v.modelo || '').toLowerCase().includes(termo);
      const matchStatus = filtroStatus === 'TODOS' || v.status === filtroStatus;
      const matchPropriedade = filtroPropriedade === 'TODOS' || v.propriedade === filtroPropriedade;
      return matchBusca && matchStatus && matchPropriedade;
    });
  }, [veiculosEscopo, busca, filtroStatus, filtroPropriedade]);

  // Veículos com documentação vencida ou a vencer em até 30 dias
  const veiculosComAlerta = useMemo(() => {
    return veiculosEscopo.filter(v => {
      const crlv = getStatusVencimento(v.crlv_vencimento);
      const ipva = getStatusVencimento(v.ipva_vencimento);
      const alertaCrlvIpva = crlv.cor.includes('red') || crlv.cor.includes('amber') || ipva.cor.includes('red') || ipva.cor.includes('amber');
      if (v.propriedade === 'ALUGADO') {
        const locacao = getStatusVencimento(v.locacao_vigencia_fim);
        return alertaCrlvIpva || locacao.cor.includes('red') || locacao.cor.includes('amber');
      }
      const seguro = getStatusVencimento(v.seguro_vigencia_fim);
      return alertaCrlvIpva || seguro.cor.includes('red') || seguro.cor.includes('amber');
    });
  }, [veiculosEscopo]);

  // ============================================================================
  // UPLOAD DE ARQUIVOS (Storage bucket "frota")
  // ============================================================================
  const enviarArquivo = async (file: File, pasta: string): Promise<{ url: string; path: string } | null> => {
    const fileExt = file.name.split('.').pop();
    const fileName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
    const filePath = `${pasta}/${fileName}`;

    const { error: uploadError } = await supabase.storage.from('frota').upload(filePath, file);
    if (uploadError) {
      setDialog({ open: true, type: 'error', title: 'Erro no Upload', msg: uploadError.message });
      return null;
    }

    const { data } = supabase.storage.from('frota').getPublicUrl(filePath);
    return { url: data.publicUrl, path: filePath };
  };

  // ============================================================================
  // AÇÕES DE CRUD - VEÍCULOS
  // ============================================================================
  const abrirModalNovoVeiculo = () => {
    setModalVeiculo({
      open: true, isNew: true,
      v: { ...veiculoVazio, empresa_id: empresasCatalogoVisivel.length === 1 ? empresasCatalogoVisivel[0].id : null },
    });
  };

  const abrirModalEditarVeiculo = (v: Veiculo) => {
    setModalVeiculo({ open: true, isNew: false, v: { ...v } });
  };

  const salvarVeiculo = async () => {
    if (!modalVeiculo.v?.apelido || !modalVeiculo.v?.placa) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'O Apelido e a Placa são obrigatórios.' });
      return;
    }
    if (!modalVeiculo.v?.empresa_id) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'Selecione a empresa (Rentech/AlfaLight) deste veículo.' });
      return;
    }

    setEnviando(true);
    let payload: Partial<Veiculo> = {
      ...modalVeiculo.v,
      seguro_vigencia_inicio: dataOuNulo(modalVeiculo.v.seguro_vigencia_inicio),
      seguro_vigencia_fim: dataOuNulo(modalVeiculo.v.seguro_vigencia_fim),
      crlv_vencimento: dataOuNulo(modalVeiculo.v.crlv_vencimento),
      ipva_vencimento: dataOuNulo(modalVeiculo.v.ipva_vencimento),
      locacao_vigencia_inicio: dataOuNulo(modalVeiculo.v.locacao_vigencia_inicio),
      locacao_vigencia_fim: dataOuNulo(modalVeiculo.v.locacao_vigencia_fim),
    };

    let res;
    if (modalVeiculo.isNew) {
      res = await supabase.from('frota_veiculos').insert([payload]);
    } else {
      res = await supabase.from('frota_veiculos').update(payload).eq('id', payload.id);
    }

    setEnviando(false);

    if (res.error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: res.error.message });
    } else {
      registrarLogAuditoria({
        usuario_nome: usuarioAtual,
        acao: modalVeiculo.isNew ? 'CADASTROU VEÍCULO' : 'EDITOU VEÍCULO',
        setor: 'FROTA',
        equipamento_id: modalVeiculo.isNew ? null : (payload.id ?? null),
        equipamento_nome: `${payload.apelido} (${payload.placa})`,
      });
      setDialog({ open: true, type: 'success', title: 'Concluído', msg: 'Veículo salvo com sucesso.' });
      setModalVeiculo({ open: false, isNew: false, v: null });
      carregarDados();
      setTimeout(() => setDialog(prev => ({ ...prev, open: false })), 2000);
    }
  };

  const excluirVeiculo = async (v: Veiculo) => {
    if (!(await confirmar({ message: `Tem certeza que deseja remover "${v.apelido}" (${v.placa})? Essa ação não pode ser desfeita.`, danger: true, confirmLabel: 'Remover' }))) return;

    const { error } = await supabase.from('frota_veiculos').delete().eq('id', v.id);
    if (error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: error.message });
      return;
    }

    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: 'REMOVEU VEÍCULO',
      setor: 'FROTA',
      equipamento_id: v.id,
      equipamento_nome: `${v.apelido} (${v.placa})`,
    });
    carregarDados();
  };

  // ============================================================================
  // AÇÕES DE CRUD - DOCUMENTOS
  // ============================================================================
  const carregarDocumentos = async (veiculoId: string) => {
    setCarregandoDocumentos(true);
    const { data } = await supabase.from('frota_documentos').select('*').eq('veiculo_id', veiculoId).order('created_at', { ascending: false });
    setDocumentos(data || []);
    setCarregandoDocumentos(false);
  };

  const abrirModalDocumentos = (v: Veiculo) => {
    setModalDocumentos({ open: true, veiculo: v });
    setNovoDocTipo(TIPOS_DOCUMENTO[0]);
    setNovoDocDescricao('');
    setNovoDocVisivel(false);
    setArquivoNovoDocumento(null);
    carregarDocumentos(v.id);
  };

  const adicionarDocumento = async () => {
    if (!modalDocumentos.veiculo || !arquivoNovoDocumento) {
      setDialog({ open: true, type: 'error', title: 'Atenção', msg: 'Selecione um arquivo para anexar.' });
      return;
    }

    setEnviandoDocumento(true);
    const resultado = await enviarArquivo(arquivoNovoDocumento, `documentos/${modalDocumentos.veiculo.id}`);
    if (!resultado) { setEnviandoDocumento(false); return; }

    const { error } = await supabase.from('frota_documentos').insert([{
      veiculo_id: modalDocumentos.veiculo.id,
      tipo: novoDocTipo,
      descricao: novoDocDescricao || null,
      arquivo_url: resultado.url,
      arquivo_path: resultado.path,
      visivel_frota: novoDocVisivel,
    }]);

    setEnviandoDocumento(false);

    if (error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: error.message });
      return;
    }

    registrarLogAuditoria({
      usuario_nome: usuarioAtual,
      acao: `ANEXOU DOCUMENTO (${novoDocTipo})`,
      setor: 'FROTA',
      equipamento_id: modalDocumentos.veiculo.id,
      equipamento_nome: `${modalDocumentos.veiculo.apelido} (${modalDocumentos.veiculo.placa})`,
    });

    setNovoDocDescricao('');
    setNovoDocVisivel(false);
    setArquivoNovoDocumento(null);
    carregarDocumentos(modalDocumentos.veiculo.id);
  };

  const alternarVisibilidadeDocumento = async (doc: Documento) => {
    const novoValor = !doc.visivel_frota;
    setDocumentos(prev => prev.map(d => d.id === doc.id ? { ...d, visivel_frota: novoValor } : d));
    await supabase.from('frota_documentos').update({ visivel_frota: novoValor }).eq('id', doc.id);
  };

  const excluirDocumento = async (doc: Documento) => {
    if (!(await confirmar({ message: 'Tem certeza que deseja remover este documento?', danger: true, confirmLabel: 'Remover' }))) return;

    await supabase.storage.from('frota').remove([doc.arquivo_path]);
    const { error } = await supabase.from('frota_documentos').delete().eq('id', doc.id);
    if (error) {
      setDialog({ open: true, type: 'error', title: 'Erro', msg: error.message });
      return;
    }

    setDocumentos(prev => prev.filter(d => d.id !== doc.id));
  };

  // ============================================================================
  // RENDERIZAÇÃO
  // ============================================================================

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar o Controle de Frota." voltarPara="/admin/operacional/frota" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-6">
      <Analytics />


      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Gerenciar Frota" descricao="Cadastro, documentos e seguros da frota."
          acoes={<div className="flex gap-2"><button onClick={() => setModalRodizio(true)} className={botaoCls('secundario')}><Icone emoji="🚦" /> Rodízio</button><button onClick={() => router.push('/admin/operacional/frota')} className={botaoCls('secundario')}>← Voltar à frota</button></div>} /></div>
        {modalRodizio && accessToken && <SuspensoesRodizio accessToken={accessToken} onFechar={() => setModalRodizio(false)} />}
      </div>

      <div className="px-4 md:px-8 pt-6 flex-shrink-0">
        {veiculosComAlerta.length > 0 && (
          <div className="mb-4 bg-amber-50 border border-amber-300 text-amber-800 text-xs font-semibold px-4 py-3 rounded-lg">
            <Icone emoji="⚠️" /> {veiculosComAlerta.length} veículo(s) com Seguro, Licenciamento, IPVA ou Contrato de Locação vencido ou vencendo nos próximos 30 dias.
          </div>
        )}
        <div className="bg-surface p-4 rounded-lg shadow-sm border border-line flex flex-col md:flex-row gap-4 justify-between items-center">
          <div className="flex flex-col md:flex-row w-full md:w-auto gap-4 flex-grow max-w-2xl">
            <input
              type="text"
              placeholder="Buscar por apelido, placa ou modelo..."
              className="flex-grow text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            <select
              className="text-sm cursor-pointer w-full md:w-48 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={filtroStatus}
              onChange={(e) => setFiltroStatus(e.target.value)}
            >
              <option value="TODOS">Todos os status</option>
              {STATUS_VEICULO.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <select
              className="text-sm cursor-pointer w-full md:w-48 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={filtroPropriedade}
              onChange={(e) => setFiltroPropriedade(e.target.value)}
            >
              <option value="TODOS">Próprio / alugado</option>
              {PROPRIEDADE_VEICULO.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <select
              className="text-sm cursor-pointer w-full md:w-48 disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              value={filtroEmpresaId ?? ''}
              onChange={(e) => setFiltroEmpresaId(e.target.value ? Number(e.target.value) : null)}
              disabled={empresasCatalogoVisivel.length <= 1}
            >
              {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
              {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </div>

          <button onClick={abrirModalNovoVeiculo} className={`${botaoCls('primario', 'sm')} w-full md:w-auto`}>
            <Icone emoji="➕" /> Novo Veículo
          </button>
        </div>
      </div>

      <div className="px-4 md:px-8 py-6 flex-grow">
        {loading ? (
          <div className="py-12 text-center text-sm text-muted">Carregando frota...</div>
        ) : veiculosFiltrados.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted bg-surface rounded-lg border border-dashed border-line-strong">Nenhum veículo encontrado.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {veiculosFiltrados.map(v => {
              const seguro = getStatusVencimento(v.seguro_vigencia_fim);
              const crlv = getStatusVencimento(v.crlv_vencimento);
              const ipva = getStatusVencimento(v.ipva_vencimento);
              const locacao = getStatusVencimento(v.locacao_vigencia_fim);
              return (
                <div key={v.id} className="bg-surface rounded-xl shadow-sm border border-line p-5 flex flex-col gap-3">
                  <div className="flex justify-between items-start">
                    <div className="flex items-center gap-2">
                      <span className="text-3xl">{comIcones(ICONE_TIPO[v.tipo] || <><Icone emoji="🚙" /></>)}</span>
                      <div>
                        <h3 className="font-semibold text-title text-sm">{v.apelido}</h3>
                        <p className="text-[12px] text-muted font-medium">{v.placa}</p>
                      </div>
                    </div>
                    <div className="flex flex-col gap-1 items-end">
                      <span className={`text-[11px] font-semibold px-2 py-1 rounded-full border ${COR_STATUS[v.status] || COR_STATUS['INATIVO']}`}>{v.status}</span>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${COR_PROPRIEDADE[v.propriedade] || COR_PROPRIEDADE['PRÓPRIO']}`}>{v.propriedade || 'PRÓPRIO'}</span>
                      <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-50 text-blue-700 ring-blue-200">
                        <Icone emoji="🏭" /> {v.empresa_id ? (empresasCatalogo.find(e => e.id === v.empresa_id)?.nome || '?') : 'Sem empresa'}
                      </span>
                      {!v.exibir_na_frota && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full border bg-surface-muted text-subtle border-line-strong" title="Este veículo não aparece na página de visualização da Frota"><Icone emoji="🙈" /> Oculto</span>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-muted font-medium truncate" title={`${v.marca || ''} ${v.modelo || ''}`}>
                    {v.marca} {v.modelo} {v.ano_modelo ? `• ${v.ano_modelo}` : ''}
                  </p>

                  <div className="space-y-1.5 border-t border-surface-muted pt-3">
                    {v.propriedade !== 'ALUGADO' && (
                      <div className="flex justify-between items-center">
                        <span className="text-[12px] text-subtle font-medium">Seguro</span>
                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${seguro.cor}`}>{seguro.texto}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center">
                      <span className="text-[12px] text-subtle font-medium">Licenciamento</span>
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${crlv.cor}`}>{crlv.texto}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-[12px] text-subtle font-medium">IPVA</span>
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${ipva.cor}`}>{ipva.texto}</span>
                    </div>
                    {v.propriedade === 'ALUGADO' && (
                      <div className="flex justify-between items-center">
                        <span className="text-[12px] text-subtle font-medium">Locação</span>
                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${locacao.cor}`}>{locacao.texto}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex gap-2 pt-2 mt-auto">
                    <button onClick={() => abrirModalEditarVeiculo(v)} className={`${botaoCls('secundario', 'sm')} flex-1`}>
                      <Icone emoji="✏️" /> Editar Ficha
                    </button>
                    <button onClick={() => abrirModalDocumentos(v)} className={botaoCls('secundario', 'sm')} title="Documentos anexados">
                      <Icone emoji="📁" />
                    </button>
                    <button onClick={() => excluirVeiculo(v)} className={botaoCls('perigo', 'sm')} title="Remover veículo">
                      <Icone emoji="🗑️" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ============================================================================ */}
      {/* MODAL: CRIAR / EDITAR VEÍCULO */}
      {/* ============================================================================ */}
      {modalVeiculo.open && modalVeiculo.v && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <h3 className="text-base font-semibold text-title">{modalVeiculo.isNew ? <><Icone emoji="➕" /> Novo Veículo</> : <><Icone emoji="✏️" /> Editar Veículo</>}</h3>
              <button onClick={() => setModalVeiculo({ open: false, isNew: false, v: null })} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              {/* Dados do Veículo */}
              <div>
                <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Dados do Veículo</h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Apelido</label>
                    <input type="text" placeholder="Ex: CAMINHÃO 01" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.apelido || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, apelido: up(e.target.value) } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Tipo</label>
                    <select className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.tipo || 'OUTRO'} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, tipo: e.target.value } })}>
                      {TIPOS_VEICULO.map(t => <option key={t} value={t}>{ICONE_TIPO[t]} {t}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Placa</label>
                    <input type="text" placeholder="Ex: KLY0182" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.placa || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, placa: e.target.value.toUpperCase() } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Empresa</label>
                    <select
                      className="w-full text-sm cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                      value={modalVeiculo.v.empresa_id ?? ''}
                      onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, empresa_id: e.target.value ? Number(e.target.value) : null } })}
                      disabled={empresasCatalogoVisivel.length <= 1}
                    >
                      {empresasCatalogoVisivel.length !== 1 && <option value="">Selecione...</option>}
                      {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Marca</label>
                    <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.marca || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, marca: up(e.target.value) } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Modelo</label>
                    <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.modelo || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, modelo: up(e.target.value) } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Ano Fabricação</label>
                    <input type="number" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.ano_fabricacao ?? ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, ano_fabricacao: e.target.value ? parseInt(e.target.value) : undefined } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Ano Modelo</label>
                    <input type="number" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.ano_modelo ?? ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, ano_modelo: e.target.value ? parseInt(e.target.value) : undefined } })} />
                  </div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">RENAVAM</label>
                    <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.renavam || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, renavam: up(e.target.value) } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Chassi</label>
                    <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.chassi || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, chassi: up(e.target.value) } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Cor</label>
                    <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.cor || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, cor: up(e.target.value) } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Combustível</label>
                    <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.combustivel || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, combustivel: up(e.target.value) } })} />
                  </div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">KM Atual</label>
                    <input type="number" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.km_atual ?? ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, km_atual: e.target.value ? parseFloat(e.target.value) : undefined } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Status</label>
                    <select className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.status || 'ATIVO'} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, status: e.target.value } })}>
                      {STATUS_VEICULO.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Propriedade</label>
                    <select className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.propriedade || 'PRÓPRIO'} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, propriedade: e.target.value } })}>
                      {PROPRIEDADE_VEICULO.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Exibir na Frota</label>
                    <label className="flex items-center gap-2 p-2 border border-line-strong rounded cursor-pointer h-[38px]">
                      <input type="checkbox" className="w-4 h-4 accent-accent" checked={!!modalVeiculo.v.exibir_na_frota} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, exibir_na_frota: e.target.checked } })} />
                      <span className="text-xs font-semibold text-title">{modalVeiculo.v.exibir_na_frota ? 'Sim' : 'Não'}</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Dados do MDF-e (manifesto da viagem com NF-e) — do CRLV */}
              <div>
                <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Dados para o MDF-e</h4>
                <p className="text-[11px] text-muted mb-3">Do CRLV. Usados no manifesto quando o veículo leva NF-e (Fiscal › MDF-e).</p>
                <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Tara (kg)</label>
                    <input type="number" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.tara_kg ?? ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, tara_kg: e.target.value ? parseInt(e.target.value) : null } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Capacidade (kg)</label>
                    <input type="number" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.capacidade_kg ?? ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, capacidade_kg: e.target.value ? parseInt(e.target.value) : null } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Capacidade (m³)</label>
                    <input type="number" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.capacidade_m3 ?? ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, capacidade_m3: e.target.value ? parseInt(e.target.value) : null } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Rodado</label>
                    <select className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.tipo_rodado || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, tipo_rodado: e.target.value || null } })}>
                      <option value="">—</option>
                      <option value="01">Truck</option>
                      <option value="02">Toco</option>
                      <option value="03">Cavalo mecânico</option>
                      <option value="04">Van</option>
                      <option value="05">Utilitário</option>
                      <option value="06">Outros</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Carroceria</label>
                    <select className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.tipo_carroceria || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, tipo_carroceria: e.target.value || null } })}>
                      <option value="">—</option>
                      <option value="00">Não aplicável</option>
                      <option value="01">Aberta</option>
                      <option value="02">Fechada / baú</option>
                      <option value="03">Granelera</option>
                      <option value="04">Porta container</option>
                      <option value="05">Sider</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">UF licenciamento</label>
                    <select className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.uf_licenciamento || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, uf_licenciamento: e.target.value || null } })}>
                      <option value="">—</option>
                      <option value="AC">AC</option>
                      <option value="AL">AL</option>
                      <option value="AM">AM</option>
                      <option value="AP">AP</option>
                      <option value="BA">BA</option>
                      <option value="CE">CE</option>
                      <option value="DF">DF</option>
                      <option value="ES">ES</option>
                      <option value="GO">GO</option>
                      <option value="MA">MA</option>
                      <option value="MG">MG</option>
                      <option value="MS">MS</option>
                      <option value="MT">MT</option>
                      <option value="PA">PA</option>
                      <option value="PB">PB</option>
                      <option value="PE">PE</option>
                      <option value="PI">PI</option>
                      <option value="PR">PR</option>
                      <option value="RJ">RJ</option>
                      <option value="RN">RN</option>
                      <option value="RO">RO</option>
                      <option value="RR">RR</option>
                      <option value="RS">RS</option>
                      <option value="SC">SC</option>
                      <option value="SE">SE</option>
                      <option value="SP">SP</option>
                      <option value="TO">TO</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Dados da Locação (apenas se o veículo for alugado) */}
              {modalVeiculo.v.propriedade === 'ALUGADO' && (
                <div>
                  <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Dados da Locação</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Locadora</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.locacao_locadora || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, locacao_locadora: up(e.target.value) } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Apólice da Locadora</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.locacao_apolice || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, locacao_apolice: up(e.target.value) } })} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Vigência Início</label>
                      <input type="date" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.locacao_vigencia_inicio || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, locacao_vigencia_inicio: e.target.value } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Vigência Fim</label>
                      <input type="date" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.locacao_vigencia_fim || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, locacao_vigencia_fim: e.target.value } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Contato (Nome)</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.locacao_contato_nome || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, locacao_contato_nome: up(e.target.value) } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Contato (Telefone)</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.locacao_contato_telefone || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, locacao_contato_telefone: up(e.target.value) } })} />
                    </div>
                  </div>
                </div>
              )}

              {/* Dados do Seguro (não se aplica a veículo alugado — fica sob responsabilidade da locadora) */}
              {modalVeiculo.v.propriedade !== 'ALUGADO' && (
                <div>
                  <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Dados do Seguro</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Apólice</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.apolice_numero || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, apolice_numero: up(e.target.value) } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Seguradora</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.seguradora || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, seguradora: up(e.target.value) } })} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Segurado</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.segurado_nome || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, segurado_nome: up(e.target.value) } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">CNPJ/CPF do Segurado</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.segurado_cnpj || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, segurado_cnpj: up(e.target.value) } })} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Telefone Seguradora</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.seguradora_telefone || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, seguradora_telefone: up(e.target.value) } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Corretora</label>
                      <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.corretora || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, corretora: up(e.target.value) } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Vigência Início</label>
                      <input type="date" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.seguro_vigencia_inicio || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, seguro_vigencia_inicio: e.target.value } })} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Vigência Fim</label>
                      <input type="date" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.seguro_vigencia_fim || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, seguro_vigencia_fim: e.target.value } })} />
                    </div>
                  </div>
                </div>
              )}

              {/* Documentação */}
              <div>
                <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Documentação</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Vencimento do Licenciamento</label>
                    <input type="date" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.crlv_vencimento || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, crlv_vencimento: e.target.value } })} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Vencimento do IPVA</label>
                    <input type="date" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.ipva_vencimento || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, ipva_vencimento: e.target.value } })} />
                  </div>
                </div>
                {!modalVeiculo.isNew && modalVeiculo.v.id && (
                  <p className="text-[11px] text-muted mt-3">
                    Para anexar apólice, CRLV e outros arquivos, use o botão{' '}
                    <button type="button" onClick={() => abrirModalDocumentos(modalVeiculo.v as Veiculo)} className="text-accent font-semibold underline"><Icone emoji="📁" /> Documentos</button>{' '}
                    no card do veículo.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Observações</label>
                <textarea rows={2} className="w-full text-sm resize-none py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={modalVeiculo.v.observacoes || ''} onChange={e => setModalVeiculo({ ...modalVeiculo, v: { ...modalVeiculo.v, observacoes: up(e.target.value) } })} />
              </div>
            </div>

            <div className="p-5 border-t border-line bg-surface flex-shrink-0">
              <button onClick={salvarVeiculo} disabled={enviando} className={`${botaoCls('sucesso', 'md')} w-full`}>
                {enviando ? <><Icone emoji="⏳" /> Enviando...</> : <><Icone emoji="💾" /> Confirmar e Salvar</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================ */}
      {/* MODAL: DOCUMENTOS DO VEÍCULO */}
      {/* ============================================================================ */}
      {modalDocumentos.open && modalDocumentos.veiculo && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-4 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-title"><Icone emoji="📁" /> Documentos do Veículo</h3>
                <p className="text-[11px] text-muted mt-0.5">{modalDocumentos.veiculo.apelido} ({modalDocumentos.veiculo.placa})</p>
              </div>
              <button onClick={() => setModalDocumentos({ open: false, veiculo: null })} aria-label="Fechar" className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-xl leading-none text-subtle transition-colors hover:bg-surface-muted hover:text-ink">&times;</button>
            </div>

            <div className="p-6 overflow-y-auto bg-surface-alt space-y-6">
              {/* Formulário de novo documento */}
              <div className="bg-surface p-4 rounded-lg border border-line shadow-sm">
                <h4 className="mb-3 text-[12px] font-semibold text-title">Anexar Novo Documento</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Tipo</label>
                    <select className="w-full text-sm cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={novoDocTipo} onChange={e => setNovoDocTipo(e.target.value)}>
                      {TIPOS_DOCUMENTO.map(t => <option key={t} value={t}>{ICONE_DOCUMENTO[t]} {t}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Descrição (opcional)</label>
                    <input type="text" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" value={novoDocDescricao} onChange={e => setNovoDocDescricao(up(e.target.value))} />
                  </div>
                </div>
                <div className="mt-3">
                  <label className="block text-[12px] font-medium text-muted mb-1">Arquivo (PDF ou imagem)</label>
                  <input type="file" accept=".pdf,image/*" className="w-full p-1.5 border border-line-strong rounded-lg outline-none text-xs" onChange={e => setArquivoNovoDocumento(e.target.files?.[0] || null)} />
                </div>
                <div className="mt-3 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" className="w-4 h-4 accent-accent" checked={novoDocVisivel} onChange={e => setNovoDocVisivel(e.target.checked)} />
                    <span className="text-xs font-semibold text-[#78350F]">Este documento pode ser exibido para a equipe de Operações na tela da Frota</span>
                  </label>
                  <p className="text-[11px] text-amber-800 mt-1 ml-6">Deixe desmarcado se o arquivo contiver dados financeiros ou informações sensíveis (ex: boleto, valor pago, dados bancários).</p>
                </div>
                <button
                  onClick={adicionarDocumento}
                  disabled={enviandoDocumento || !arquivoNovoDocumento}
                  className={`${botaoCls('primario', 'sm')} mt-3 w-full`}
                >
                  {enviandoDocumento ? <><Icone emoji="⏳" /> Enviando...</> : <><Icone emoji="➕" /> Adicionar Documento</>}
                </button>
              </div>

              {/* Lista de documentos existentes */}
              <div>
                <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Documentos Anexados</h4>
                {carregandoDocumentos ? (
                  <p className="text-center text-subtle text-xs font-semibold py-6">Carregando...</p>
                ) : documentos.length === 0 ? (
                  <p className="text-center text-subtle text-xs font-semibold py-6 bg-surface border border-dashed border-line-strong rounded-lg">Nenhum documento anexado ainda.</p>
                ) : (
                  <div className="space-y-2">
                    {documentos.map(doc => (
                      <div key={doc.id} className="bg-surface p-3 rounded-lg border border-line flex items-center gap-3">
                        <span className="text-xl">{comIcones(ICONE_DOCUMENTO[doc.tipo] || <><Icone emoji="📎" /></>)}</span>
                        <div className="flex-grow min-w-0">
                          <p className="text-xs font-medium text-title truncate">{doc.tipo}</p>
                          {doc.descricao && <p className="text-[11px] text-muted truncate">{doc.descricao}</p>}
                        </div>
                        <a href={doc.arquivo_url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-accent font-semibold underline flex-shrink-0">Ver</a>
                        <label className="flex items-center gap-1.5 flex-shrink-0 cursor-pointer" title="Visível na Frota">
                          <input type="checkbox" className="w-3.5 h-3.5 accent-accent" checked={doc.visivel_frota} onChange={() => alternarVisibilidadeDocumento(doc)} />
                          <span className="text-[12px] font-medium text-muted">{doc.visivel_frota ? 'Visível' : 'Restrito'}</span>
                        </label>
                        <button onClick={() => excluirDocumento(doc)} className="text-red-500 hover:bg-red-50 px-2 py-1 rounded text-xs font-semibold flex-shrink-0" title="Remover documento"><Icone emoji="🗑️" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DIALOG GERAL DE RESPOSTAS */}
      {dialog.open && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surface p-8 rounded-xl shadow-2xl text-center max-w-sm w-full mx-4">
            <div className="text-5xl mb-4">
              {dialog.type === 'loading' ? <><Icone emoji="⏳" /></> : dialog.type === 'success' ? <><Icone emoji="✅" /></> : <><Icone emoji="❌" /></>}
            </div>
            <h3 className={`text-xl font-semibold mb-2 ${dialog.type === 'error' ? 'text-red-600' : 'text-title'}`}>
              {dialog.title}
            </h3>
            <p className="text-sm text-muted font-medium mb-6">{dialog.msg}</p>
            {dialog.type !== 'loading' && (
              <button onClick={() => setDialog({ ...dialog, open: false })} className={`${botaoCls('primario', 'sm')} w-full`}>OK, Entendido</button>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
