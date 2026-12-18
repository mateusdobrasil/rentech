"use client";

import { useState, useEffect, useRef, Fragment } from 'react';
import { Analytics } from "@vercel/analytics/next";
import {
  listarConsignadosAction, importarConsignacoesArquivoAction, listarConsignadosPersistidosAction,
} from '../../rh/actions/actions-consignado';
import { type ConsignadoFuncionario } from '../../rh/actions/consignadoCore';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const formatarCpf = (cpf: string | null) => {
  if (!cpf) return '—';
  const digitos = cpf.replace(/\D/g, '');
  if (digitos.length !== 11) return cpf;
  return digitos.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
};

const formatarMoeda = (valor: number | null) => {
  if (valor === null || valor === undefined) return '—';
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};

export default function GestaoDeConsignado() {
  const { authLoading, acessoNegado, erro: erroAcesso, tentarNovamente, accessToken } = usePageAccess();

  const [lista, setLista] = useState<ConsignadoFuncionario[]>([]);
  const [loading, setLoading] = useState(true);
  const [importando, setImportando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [expandidoCpf, setExpandidoCpf] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Três fontes possíveis para a mesma tabela: o retrato persistido em
  // financeiro_consignados (padrão ao abrir a tela), consulta ao vivo via API
  // (exige certificado digital, ainda não configurado) ou importação manual
  // do arquivo baixado no Portal Emprega Brasil (usável hoje). As duas
  // últimas gravam em financeiro_consignados e disparam aviso de novo empréstimo.
  const [fonte, setFonte] = useState<'BANCO' | 'API' | 'ARQUIVO'>('BANCO');
  const [competenciaArquivo, setCompetenciaArquivo] = useState<string | null>(null);
  const [nomeArquivoImportado, setNomeArquivoImportado] = useState<string | null>(null);
  const [atualizadoEm, setAtualizadoEm] = useState<string | null>(null);
  const [avisoNovos, setAvisoNovos] = useState<number | null>(null);

  const [mesAnoSelecionado, setMesAnoSelecionado] = useState(() => {
    const hoje = new Date();
    return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
  });

  // Carga padrão ao abrir a tela: o último retrato gravado em
  // financeiro_consignados (sem chamar API nem exigir arquivo nenhum).
  const carregarPersistido = async () => {
    setLoading(true);
    setErro(null);
    setFonte('BANCO');
    const res = await listarConsignadosPersistidosAction(accessToken);
    if (!res.ok) {
      setErro(res.erro || 'Falha ao carregar os dados persistidos de consignado.');
      setLista([]);
    } else {
      setLista(res.info.lista || []);
      setAtualizadoEm(res.info.atualizadoEm || null);
      setCompetenciaArquivo(res.info.competencia || null);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!authLoading && !acessoNegado) carregarPersistido();
  }, [authLoading, acessoNegado]);

  const carregarLista = async (mesAnoAlvo?: string) => {
    setLoading(true);
    setErro(null);
    setAvisoNovos(null);
    setFonte('API');
    const competencia = (mesAnoAlvo || mesAnoSelecionado).replace('-', '');
    const res = await listarConsignadosAction(competencia, accessToken);
    if (!res.ok) {
      setErro(res.erro || 'Falha ao carregar os dados de consignado.');
      setLista([]);
    } else {
      setLista(res.info.lista || []);
      setAvisoNovos(res.info.novosDetectados ?? 0);
      setAtualizadoEm(new Date().toISOString());
    }
    setLoading(false);
  };

  // Importação manual do arquivo de consignações baixado no Portal Emprega
  // Brasil — não depende do certificado digital da API ao vivo. Substitui a
  // lista atual pelo conteúdo do arquivo, sem tocar mesAnoSelecionado (que
  // dispara a consulta via API), para não sobrescrever o que acabou de ser
  // importado.
  const handleImportarArquivo = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setImportando(true);
    setErro(null);
    setAvisoNovos(null);
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const texto = e.target?.result as string;
        let registros: any[];
        try {
          const json = JSON.parse(texto);
          registros = Array.isArray(json) ? json : (json.registros || json.consignacoes || [json]);
        } catch {
          throw new Error('Arquivo inválido: não é um JSON válido.');
        }

        const res = await importarConsignacoesArquivoAction({ registros }, accessToken);
        if (!res.ok) throw new Error(res.erro);

        setLista(res.info.lista);
        setCompetenciaArquivo(res.info.competencia || null);
        setNomeArquivoImportado(file.name);
        setFonte('ARQUIVO');
        setAvisoNovos(res.info.novosDetectados ?? 0);
        setAtualizadoEm(new Date().toISOString());
      } catch (error: any) {
        setErro(error.message);
      } finally {
        setImportando(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsText(file, 'UTF-8');
  };

  // Só mostra quem realmente tem consignação — evita listar todo o quadro de
  // funcionários ativos (a maioria sem empréstimo nenhum) e deixa a tela mais limpa.
  const listaFiltrada = lista
    .filter(f => f.qtd_emprestimos > 0)
    .filter(f =>
      f.nome_completo.toLowerCase().includes(busca.toLowerCase()) ||
      (f.cpf || '').includes(busca.replace(/\D/g, ''))
    );

  const integracaoPendente = lista.length > 0 && lista.every(f => f.status === 'NAO_CONFIGURADO');
  const totalGeralParcelas = lista.reduce((acc, f) => acc + f.valor_total_parcelas, 0);

  if (authLoading) return <CarregandoPagina />;

  if (erroAcesso) return <HubErro mensagem={erroAcesso} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar o Consignado." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Crédito Consignado" descricao="Gestão de Empréstimos Consignados no GOV.BR." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 flex-grow flex flex-col max-w-[1400px] mx-auto w-full">

        {integracaoPendente && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-4 mb-6 text-sm">
            <Icone emoji="⚠️" /> <strong>Integração com a API do GOV.BR (Crédito Trabalhador / Dataprev) ainda não configurada.</strong> Os funcionários abaixo estão listados a partir do cadastro interno, mas as consignações ainda não podem ser consultadas — depende do certificado digital ICP-Brasil vinculado ao CNPJ da empresa (ou com procuração eletrônica), que ainda não foi configurado.
          </div>
        )}

        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line mb-6 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center flex-1">
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Competência</label>
              <input
                type="month"
                value={mesAnoSelecionado}
                onChange={(e) => setMesAnoSelecionado(e.target.value)}
                className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
            </div>
            <div className="flex-1">
              <label className="block text-[12px] font-medium text-muted mb-1">Buscar</label>
              <input
                type="text"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Nome ou CPF..."
                className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <input ref={fileInputRef} type="file" accept="application/json,.json" onChange={handleImportarArquivo} className="hidden" />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importando}
              className={botaoCls('secundario', 'sm')}
            >
              {importando ? 'Importando...' : <><Icone emoji="📂" /> Importar Arquivo</>}
            </button>
            <button
              onClick={() => carregarLista()}
              disabled={loading}
              className={botaoCls('primario', 'sm')}
            >
              {loading ? 'Atualizando...' : <><Icone emoji="🔄" /> Consultar API</>}
            </button>
          </div>
        </div>

        {erro && (
          <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-4 mb-6 text-sm">{erro}</div>
        )}

        {fonte === 'ARQUIVO' && (
          <div className="bg-blue-50 border border-blue-200 text-blue-800 rounded-lg p-4 mb-6 text-sm">
            <Icone emoji="📂" /> Exibindo dados importados do arquivo <strong>{nomeArquivoImportado}</strong>{competenciaArquivo ? <> — competência <strong>{competenciaArquivo}</strong></> : null}.
          </div>
        )}

        {avisoNovos !== null && avisoNovos > 0 && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg p-4 mb-6 text-sm">
            <Icone emoji="🔔" /> <strong>{avisoNovos} novo(s) empréstimo(s) consignado(s)</strong> detectado(s) nesta atualização — aviso disparado para o RH/Financeiro (WhatsApp + e-mail, conforme configurado em Agendamentos e Disparos).
          </div>
        )}
        {avisoNovos === 0 && (
          <div className="bg-surface-alt border border-line text-muted rounded-lg p-4 mb-6 text-sm">
            <Icone emoji="✅" /> Nenhum empréstimo novo nesta atualização — apenas contratos já conhecidos.
          </div>
        )}

        {!integracaoPendente && !loading && (
          <div className="bg-surface p-4 rounded-xl shadow-sm border border-line mb-6 flex items-center justify-between flex-wrap gap-2">
            <div>
              <span className="text-xs font-semibold text-muted">
                Total a descontar na competência {competenciaArquivo || mesAnoSelecionado.split('-').reverse().join('/')}
              </span>
              {atualizadoEm && (
                <p className="text-[11px] text-subtle mt-0.5">
                  Última atualização: {new Date(atualizadoEm).toLocaleString('pt-BR')}
                </p>
              )}
            </div>
            <span className="text-lg font-semibold text-title">{formatarMoeda(totalGeralParcelas)}</span>
          </div>
        )}

        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          <div className="overflow-x-auto">
            <table className={tab.tabela}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={tab.th}>Funcionário</th>
                  <th className={tab.th}>CPF</th>
                  <th className={tab.th}>Matrícula</th>
                  <th className={`${tab.th} text-right`}>Qtd Consignações</th>
                  <th className={`${tab.th} text-right`}>Total a Descontar</th>
                  <th className={tab.th}></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr><td colSpan={6} className="p-8 text-center text-subtle font-medium">Carregando...</td></tr>
                ) : listaFiltrada.length === 0 ? (
                  <tr><td colSpan={6} className="p-8 text-center text-subtle font-medium">Nenhum colaborador com empréstimo consignado encontrado.</td></tr>
                ) : (
                  listaFiltrada.map((f) => (
                    <Fragment key={f.nome_completo}>
                      <tr className="hover:bg-surface-alt transition-colors">
                        <td className="px-3 py-2.5 font-semibold">{f.nome_completo}</td>
                        <td className="px-3 py-2.5">{formatarCpf(f.cpf)}</td>
                        <td className="px-3 py-2.5">{f.matricula || '—'}</td>
                        <td className="px-3 py-2.5 text-right">{f.qtd_emprestimos || '—'}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">{formatarMoeda(f.valor_total_parcelas)}</td>
                        <td className="px-3 py-2.5 text-right">
                          {f.emprestimos.length > 0 && (
                            <button
                              onClick={() => setExpandidoCpf(expandidoCpf === f.cpf ? null : f.cpf)}
                              className="text-[12px] font-medium text-accent hover:underline"
                            >
                              {expandidoCpf === f.cpf ? 'Fechar' : 'Ver detalhes'}
                            </button>
                          )}
                        </td>
                      </tr>
                      {expandidoCpf === f.cpf && f.emprestimos.length > 0 && (
                        <tr>
                          <td colSpan={6} className="p-0 bg-surface-alt">
                            <table className={tab.tabela}>
                              <thead>
                                <tr className={tab.cabecalho}>
                                  <th className={`${tab.th} pl-6`}>Instituição</th>
                                  <th className={tab.th}>Contrato</th>
                                  <th className={`${tab.th} text-right`}>Parcela</th>
                                  <th className={`${tab.th} text-right`}>Parcelas</th>
                                  <th className={tab.th}>Início Contrato</th>
                                  <th className={tab.th}>Fim Contrato</th>
                                  <th className={tab.th}>Desconto (Início→Fim)</th>
                                </tr>
                              </thead>
                              <tbody>
                                {f.emprestimos.map((e, idx) => (
                                  <tr key={idx} className={`${tab.linha} last:border-0`}>
                                    <td className="px-3 py-2 pl-6 font-semibold">{e.instituicaoNome} <span className="text-subtle font-normal">({e.instituicaoCodigo})</span></td>
                                    <td className="px-3 py-2">{e.contrato}</td>
                                    <td className="px-3 py-2 text-right">{formatarMoeda(e.valorParcela)}</td>
                                    <td className="px-3 py-2 text-right">{e.totalParcelas}</td>
                                    <td className="px-3 py-2">{e.dataInicioContrato}</td>
                                    <td className="px-3 py-2">{e.dataFimContrato}</td>
                                    <td className="px-3 py-2">{e.competenciaInicioDesconto} → {e.competenciaFimDesconto}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
