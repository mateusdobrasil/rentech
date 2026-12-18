"use client";

import { useState, useEffect, useMemo } from 'react';
import { Analytics } from "@vercel/analytics/next";
import { supabase } from '../../../lib/supabase';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { AcessoNegado, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

// Listas fixas de apoio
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
const ICONE_DOCUMENTO: Record<string, string> = {
  'APÓLICE DE SEGURO': '🛡️', 'CRLV': '🪪', 'CONTRATO DE LOCAÇÃO': '📃', 'NOTA FISCAL': '🧾', 'OUTRO': '📎'
};

// Interfaces do Banco de Dados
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
}

interface Documento {
  id: string;
  veiculo_id: string;
  tipo: string;
  descricao?: string;
  arquivo_url: string;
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

// Pior urgência entre os documentos do veículo (CRLV + IPVA + Seguro ou Locação, conforme o caso)
function getUrgenciaVeiculo(v: Veiculo): 'vencido' | 'proximo' | null {
  const status = [getStatusVencimento(v.crlv_vencimento), getStatusVencimento(v.ipva_vencimento)];
  status.push(v.propriedade === 'ALUGADO' ? getStatusVencimento(v.locacao_vigencia_fim) : getStatusVencimento(v.seguro_vigencia_fim));

  if (status.some(s => s.cor.includes('red'))) return 'vencido';
  if (status.some(s => s.cor.includes('amber'))) return 'proximo';
  return null;
}

export default function ComercialFrotaPage() {
  const { authLoading, acessoNegado, erro, tentarNovamente, permissaoBruta } = usePageAccess();

  // Estados de Dados
  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [documentos, setDocumentos] = useState<Documento[]>([]);
  const [loading, setLoading] = useState(true);

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — a
  // proteção de verdade é a RLS no banco (esta tela lê direto pelo cliente
  // anon, sem Server Action); isso aqui só alimenta o seletor da tela.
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

  // Veículo selecionado (ficha lateral)
  const [veiculoSelecionadoId, setVeiculoSelecionadoId] = useState('');

  // 2. Carregar apenas os veículos liberados para exibição na Frota
  useEffect(() => {
    if (!authLoading && !acessoNegado) carregarDados();
  }, [authLoading, acessoNegado]);

  const carregarDados = async () => {
    setLoading(true);
    const { data: veiculosData } = await supabase
      .from('frota_veiculos').select('*').eq('exibir_na_frota', true).order('apelido', { ascending: true });

    if (veiculosData) {
      setVeiculos(veiculosData);
      const ids = veiculosData.map(v => v.id);
      if (ids.length > 0) {
        const { data: documentosData } = await supabase
          .from('frota_documentos').select('id, veiculo_id, tipo, descricao, arquivo_url').in('veiculo_id', ids).eq('visivel_frota', true);
        setDocumentos(documentosData || []);
      } else {
        setDocumentos([]);
      }
    }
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
    return veiculosEscopo.filter(v => getUrgenciaVeiculo(v) !== null);
  }, [veiculosEscopo]);

  // Mantém sempre um veículo selecionado para a ficha lateral, acompanhando os filtros
  useEffect(() => {
    if (veiculosFiltrados.length === 0) {
      if (veiculoSelecionadoId) setVeiculoSelecionadoId('');
      return;
    }
    if (!veiculosFiltrados.some(v => v.id === veiculoSelecionadoId)) {
      setVeiculoSelecionadoId(veiculosFiltrados[0].id);
    }
  }, [veiculosFiltrados, veiculoSelecionadoId]);

  // Busca em veiculosFiltrados (não no array bruto "veiculos") — a ficha
  // nunca pode mostrar um veículo que o filtro de empresa já excluiu, mesmo
  // que ele ainda esteja em memória de um carregamento anterior.
  const veiculoDetalhe = useMemo(() => {
    return veiculosFiltrados.find(v => v.id === veiculoSelecionadoId) || null;
  }, [veiculosFiltrados, veiculoSelecionadoId]);

  // ============================================================================
  // RENDERIZAÇÃO
  // ============================================================================

  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar a Frota." voltarPara="/admin/comercial" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-7xl"><CabecalhoPagina titulo="Documentos da Frota" descricao="Ficha dos veículos e documentos dos veículos da empresa." /></div>
      </div>

      <div className="px-4 md:px-8 py-6 flex-grow flex flex-col">
        {veiculosComAlerta.length > 0 && (
          <div className="mb-4 bg-amber-50 border border-amber-300 text-amber-800 text-xs font-semibold px-4 py-3 rounded-lg">
            <Icone emoji="⚠️" /> {veiculosComAlerta.length} veículo(s) com Seguro, Licenciamento, IPVA ou Contrato de Locação vencido ou vencendo nos próximos 30 dias.
          </div>
        )}

        {loading ? (
          <div className="py-12 text-center text-sm text-muted">Carregando frota...</div>
        ) : veiculos.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted bg-surface rounded-lg border border-dashed border-line-strong">Nenhum veículo disponível para visualização no momento.</div>
        ) : (
          <div className="flex flex-col md:flex-row gap-5 flex-grow min-h-0">
            {/* SIDEBAR: busca, filtros e lista de veículos */}
            <div className="w-full md:w-80 flex-shrink-0 flex flex-col gap-3">
              <input
                type="text"
                placeholder="Buscar..."
                className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
              />
              <div className="flex gap-2">
                <select
                  className="flex-1 text-[13px] cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={filtroStatus}
                  onChange={(e) => setFiltroStatus(e.target.value)}
                >
                  <option value="TODOS">Todos os status</option>
                  {STATUS_VEICULO.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <select
                  className="flex-1 text-[13px] cursor-pointer h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={filtroPropriedade}
                  onChange={(e) => setFiltroPropriedade(e.target.value)}
                >
                  <option value="TODOS">Próprio / alugado</option>
                  {PROPRIEDADE_VEICULO.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <select
                className="text-[13px] cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                value={filtroEmpresaId ?? ''}
                onChange={(e) => setFiltroEmpresaId(e.target.value ? Number(e.target.value) : null)}
                disabled={empresasCatalogoVisivel.length <= 1}
              >
                {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
                {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>

              <div className="bg-surface rounded-lg border border-line shadow-sm overflow-y-auto flex-grow max-h-[70vh] md:max-h-none divide-y divide-surface-muted">
                {veiculosFiltrados.length === 0 ? (
                  <p className="text-center text-subtle text-xs font-semibold p-6">Nenhum veículo encontrado.</p>
                ) : (
                  veiculosFiltrados.map(v => (
                    <button
                      key={v.id}
                      onClick={() => setVeiculoSelecionadoId(v.id)}
                      className={`w-full text-left p-3 flex items-center gap-3 transition-colors ${v.id === veiculoSelecionadoId ? 'bg-blue-50 border-l-4 border-accent' : 'hover:bg-surface-alt border-l-4 border-transparent'}`}
                    >
                      <span className="relative text-2xl flex-shrink-0">
                        {comIcones(ICONE_TIPO[v.tipo] || <><Icone emoji="🚙" /></>)}
                        {(() => {
                          const urgencia = getUrgenciaVeiculo(v);
                          if (!urgencia) return null;
                          return (
                            <span
                              className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border border-white ${urgencia === 'vencido' ? 'bg-red-500' : 'bg-amber-500'}`}
                              title={urgencia === 'vencido' ? 'Documento vencido' : 'Documento vence em até 30 dias'}
                            />
                          );
                        })()}
                      </span>
                      <div className="min-w-0 flex-grow">
                        <p className="font-medium text-title text-xs truncate">{v.apelido}</p>
                        <p className="text-[12px] text-muted font-medium">{v.placa}</p>
                      </div>
                      <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full border flex-shrink-0 ${COR_STATUS[v.status] || COR_STATUS['INATIVO']}`}>{v.status}</span>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* FICHA COMPLETA DO VEÍCULO SELECIONADO */}
            <div className="flex-grow bg-surface rounded-xl border border-line shadow-sm overflow-y-auto">
              {!veiculoDetalhe ? (
                <div className="h-full flex items-center justify-center text-subtle text-sm font-semibold p-12 text-center">Selecione um veículo na lista ao lado para ver a ficha completa.</div>
              ) : (
                <FichaVeiculo veiculo={veiculoDetalhe} documentos={documentos.filter(d => d.veiculo_id === veiculoDetalhe.id)} empresasCatalogo={empresasCatalogo} />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// FICHA COMPLETA DO VEÍCULO (somente leitura)
// ============================================================================
function Campo({ label, valor }: { label: string; valor?: string | number | null }) {
  return (
    <div>
      <span className="block text-[12px] font-medium text-subtle mb-0.5">{label}</span>
      <span className="block text-sm font-semibold text-title">{valor || valor === 0 ? valor : '—'}</span>
    </div>
  );
}

function FichaVeiculo({ veiculo, documentos, empresasCatalogo }: { veiculo: Veiculo; documentos: Documento[]; empresasCatalogo: { id: number; nome: string }[] }) {
  const seguro = getStatusVencimento(veiculo.seguro_vigencia_fim);
  const crlv = getStatusVencimento(veiculo.crlv_vencimento);
  const ipva = getStatusVencimento(veiculo.ipva_vencimento);
  const locacao = getStatusVencimento(veiculo.locacao_vigencia_fim);

  return (
    <div className="p-6 space-y-6">
      <div className="flex justify-between items-start flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <span className="text-4xl">{comIcones(ICONE_TIPO[veiculo.tipo] || <><Icone emoji="🚙" /></>)}</span>
          <div>
            <h2 className="font-semibold text-title text-lg">{veiculo.apelido}</h2>
            <p className="text-xs text-muted font-semibold">{veiculo.placa} · {veiculo.tipo}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <span className={`text-[11px] font-medium px-3 py-1.5 rounded-full border ${COR_STATUS[veiculo.status] || COR_STATUS['INATIVO']}`}>{veiculo.status}</span>
          <span className={`text-[11px] font-medium px-3 py-1.5 rounded-full border ${COR_PROPRIEDADE[veiculo.propriedade] || COR_PROPRIEDADE['PRÓPRIO']}`}>{veiculo.propriedade || 'PRÓPRIO'}</span>
          <span className="text-[11px] font-medium px-3 py-1.5 rounded-full border bg-blue-50 text-blue-700 border-blue-200">
            <Icone emoji="🏭" /> {veiculo.empresa_id ? (empresasCatalogo.find(e => e.id === veiculo.empresa_id)?.nome || '?') : 'Sem empresa'}
          </span>
        </div>
      </div>

      <div>
        <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Dados do Veículo</h4>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Campo label="Marca" valor={veiculo.marca} />
          <Campo label="Modelo" valor={veiculo.modelo} />
          <Campo label="Ano Fabricação" valor={veiculo.ano_fabricacao} />
          <Campo label="Ano Modelo" valor={veiculo.ano_modelo} />
          <Campo label="RENAVAM" valor={veiculo.renavam} />
          <Campo label="Chassi" valor={veiculo.chassi} />
          <Campo label="Cor" valor={veiculo.cor} />
          <Campo label="Combustível" valor={veiculo.combustivel} />
          <Campo label="KM Atual" valor={veiculo.km_atual ? `${veiculo.km_atual.toLocaleString('pt-BR')} km` : undefined} />
        </div>
      </div>

      {veiculo.propriedade === 'ALUGADO' ? (
        <div>
          <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Dados da Locação</h4>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Campo label="Locadora" valor={veiculo.locacao_locadora} />
            <Campo label="Apólice da Locadora" valor={veiculo.locacao_apolice} />
            <Campo label="Contato" valor={veiculo.locacao_contato_nome} />
            <Campo label="Telefone" valor={veiculo.locacao_contato_telefone} />
          </div>
          <div className="flex items-center gap-2 mt-4">
            <span className="text-[12px] text-subtle font-medium">Vigência do Contrato</span>
            <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${locacao.cor}`}>{locacao.texto}</span>
          </div>
        </div>
      ) : (
        <div>
          <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Dados do Seguro</h4>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Campo label="Apólice" valor={veiculo.apolice_numero} />
            <Campo label="Seguradora" valor={veiculo.seguradora} />
            <Campo label="Segurado" valor={veiculo.segurado_nome} />
            <Campo label="CNPJ do Segurado" valor={veiculo.segurado_cnpj} />
            <Campo label="Telefone Seguradora" valor={veiculo.seguradora_telefone} />
            <Campo label="Corretora" valor={veiculo.corretora} />
          </div>
          <div className="flex items-center gap-2 mt-4">
            <span className="text-[12px] text-subtle font-medium">Vigência do Seguro</span>
            <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${seguro.cor}`}>{seguro.texto}</span>
          </div>
        </div>
      )}

      <div>
        <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Documentação</h4>
        <div className="flex items-center gap-3 flex-wrap mb-3">
          <span className="text-[12px] text-subtle font-medium">Licenciamento</span>
          <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${crlv.cor}`}>{crlv.texto}</span>
          <span className="text-[12px] text-subtle font-medium">IPVA</span>
          <span className={`text-[11px] font-medium px-2 py-0.5 rounded border ${ipva.cor}`}>{ipva.texto}</span>
        </div>
        {documentos.length === 0 ? (
          <p className="text-xs text-subtle font-medium">Nenhum documento disponível para visualização.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {documentos.map(doc => (
              <a key={doc.id} href={doc.arquivo_url} target="_blank" rel="noopener noreferrer" className="bg-surface-muted hover:bg-line text-ink font-semibold text-xs px-3 py-2 rounded-lg transition-colors flex items-center gap-2 w-fit">
                <span>{comIcones(ICONE_DOCUMENTO[doc.tipo] || <><Icone emoji="📎" /></>)}</span>
                <span className="uppercase">{doc.tipo}</span>
                {doc.descricao && <span className="text-subtle font-medium normal-case">— {doc.descricao}</span>}
              </a>
            ))}
          </div>
        )}
      </div>

      {veiculo.observacoes && (
        <div>
          <h4 className="mb-3 border-b border-line pb-2 text-[13px] font-semibold text-title">Observações</h4>
          <p className="text-sm text-muted font-medium whitespace-pre-wrap">{veiculo.observacoes}</p>
        </div>
      )}
    </div>
  );
}
