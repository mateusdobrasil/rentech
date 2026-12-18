"use client";

import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../../lib/supabase';
import { tab } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

// Data (YYYY-MM-DD) de hoje no fuso de São Paulo — mesma convenção usada no
// motor de ponto via WhatsApp (app/lib/pontoWhatsapp.ts), pra não desalinhar
// com o dia que o funcionário está batendo o ponto.
function hojeSaoPaulo(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

interface Funcionario {
  nome_completo: string;
  cargo: string | null;
  ponto_whatsapp_ativo: boolean;
  empresa_id: number | null;
}

interface RegistroDiario {
  funcionario_nome: string;
  entrada_1: string | null;
  saida_1: string | null;
  entrada_2: string | null;
  saida_2: string | null;
  origem: string;
}

interface AbonoDia {
  funcionario_nome: string;
  dia_todo: boolean;
  hora_inicio: string | null;
  hora_fim: string | null;
  motivo: string | null;
}

type StatusPonto = 'SEM_REGISTRO' | 'INCOMPLETO' | 'COMPLETO' | 'ABONADO';

const ROTULO_ORIGEM: Record<string, string> = {
  WHATSAPP: '📲 WhatsApp',
  CSV_PONTOMAIS: '📄 Pontomais',
  MANUAL: '✍️ Lançado pelo RH',
};

const ROTULO_STATUS: Record<StatusPonto, string> = {
  SEM_REGISTRO: 'Sem registro',
  INCOMPLETO: 'Incompleto',
  COMPLETO: 'Completo',
  ABONADO: 'Abonado',
};

const COR_STATUS: Record<StatusPonto, string> = {
  SEM_REGISTRO: 'bg-red-100 text-red-700 border-red-300',
  INCOMPLETO: 'bg-amber-100 text-amber-700 border-amber-300',
  COMPLETO: 'bg-green-100 text-green-700 border-green-300',
  ABONADO: 'bg-surface-muted text-muted border-line-strong',
};

// Consulta diária de ponto (leitura), reaproveitada tanto na página standalone
// do Operacional (/admin/operacional/registro-ponto) quanto como aba dentro
// do Controle de Ponto do RH (/admin/rh/ponto) — auth e o "shell" da página
// ficam por conta de cada tela que a usa.
interface RegistroPontoConsultaProps {
  // O painel "Desabilitados para WhatsApp" só faz sentido no contexto do RH
  // (que gerencia a habilitação); no Operacional some, mas os desabilitados
  // continuam fora da tabela/filtro principal.
  mostrarPainelDesabilitados?: boolean;
  // Empresa (Rentech × AlfaLight) escolhida pela tela que usa este
  // componente — null = todas. Funcionário sem empresa definida sempre
  // aparece (mesma regra usada em /admin/operacional/relatorios).
  filtroEmpresaId?: number | null;
}

export default function RegistroPontoConsulta({ mostrarPainelDesabilitados = true, filtroEmpresaId = null }: RegistroPontoConsultaProps) {
  const [dataSelecionada, setDataSelecionada] = useState(hojeSaoPaulo);
  const [busca, setBusca] = useState('');
  const [funcionarios, setFuncionarios] = useState<Funcionario[]>([]);
  const [registrosDoDia, setRegistrosDoDia] = useState<RegistroDiario[]>([]);
  const [abonosDoDia, setAbonosDoDia] = useState<AbonoDia[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.from('folha_funcionarios')
      .select('nome_completo, cargo, ponto_whatsapp_ativo, empresa_id')
      .eq('ativo', true)
      .order('nome_completo')
      .then(({ data }) => setFuncionarios(data || []));
  }, []);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      supabase.from('folha_ponto_diaria')
        .select('funcionario_nome, entrada_1, saida_1, entrada_2, saida_2, origem')
        .eq('data_registro', dataSelecionada),
      supabase.from('folha_ponto_abono')
        .select('funcionario_nome, dia_todo, hora_inicio, hora_fim, motivo')
        .eq('data_abono', dataSelecionada),
    ]).then(([{ data: registros }, { data: abonos }]) => {
      setRegistrosDoDia(registros || []);
      setAbonosDoDia(abonos || []);
      setLoading(false);
    });
  }, [dataSelecionada]);

  const todasAsLinhas = useMemo(() => {
    return funcionarios
      .filter(f => f.nome_completo.toLowerCase().includes(busca.trim().toLowerCase()))
      .filter(f => !filtroEmpresaId || f.empresa_id == null || f.empresa_id === filtroEmpresaId)
      .map(f => {
        const registro = registrosDoDia.find(r => r.funcionario_nome === f.nome_completo) || null;
        const abono = abonosDoDia.find(a => a.funcionario_nome === f.nome_completo) || null;

        const e1 = registro?.entrada_1 || null;
        const s1 = registro?.saida_1 || null;
        const e2 = registro?.entrada_2 || null;
        const s2 = registro?.saida_2 || null;
        const temAlgumaBatida = !!(e1 || s1 || e2 || s2);
        // Mesma checagem usada no espelho de ponto do RH (app/admin/rh/ponto/page.tsx):
        // uma quantidade par de batidas está OK (duas quaisquer viram entrada+saída
        // automaticamente); só uma quantidade ímpar é assimétrica/incompleta.
        const qtdBatidas = [e1, s1, e2, s2].filter(Boolean).length;
        const batidaAssimetrica = qtdBatidas % 2 === 1;

        let status: StatusPonto;
        if (!temAlgumaBatida && abono?.dia_todo) status = 'ABONADO';
        else if (!temAlgumaBatida) status = 'SEM_REGISTRO';
        else if (batidaAssimetrica) status = 'INCOMPLETO';
        else status = 'COMPLETO';

        return { funcionario: f, e1, s1, e2, s2, origem: registro?.origem || null, abono, status };
      });
  }, [funcionarios, registrosDoDia, abonosDoDia, busca, filtroEmpresaId]);

  const linhas = useMemo(
    () => todasAsLinhas.filter(l => l.funcionario.ponto_whatsapp_ativo),
    [todasAsLinhas]
  );

  const resumo = useMemo(() => {
    const c = { SEM_REGISTRO: 0, INCOMPLETO: 0, COMPLETO: 0, ABONADO: 0 } as Record<StatusPonto, number>;
    linhas.forEach(l => { c[l.status]++; });
    return c;
  }, [linhas]);

  const [filtroStatus, setFiltroStatus] = useState<StatusPonto | 'TODOS'>('TODOS');
  const linhasFiltradas = useMemo(
    () => filtroStatus === 'TODOS' ? linhas : linhas.filter(l => l.status === filtroStatus),
    [linhas, filtroStatus]
  );

  const desabilitados = useMemo(
    () => todasAsLinhas.filter(l => !l.funcionario.ponto_whatsapp_ativo),
    [todasAsLinhas]
  );
  const [desabilitadosAberto, setDesabilitadosAberto] = useState(false);

  const ehHoje = dataSelecionada === hojeSaoPaulo();

  return (
    <div>
      <div className="flex flex-col md:flex-row gap-4 mb-6">
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex flex-wrap items-center gap-3">
          <label className="text-[12px] font-medium text-muted">Dia</label>
          <input type="date" value={dataSelecionada} onChange={(e) => setDataSelecionada(e.target.value)} className="text-sm flex-grow sm:flex-grow-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
          {!ehHoje && (
            <button onClick={() => setDataSelecionada(hojeSaoPaulo())} className="text-[12px] font-medium text-accent hover:underline">Voltar para hoje</button>
          )}
        </div>
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-line flex items-center gap-3 flex-grow">
          <label className="text-[12px] font-medium text-muted shrink-0">Buscar</label>
          <input type="text" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome do colaborador..." className="text-sm flex-grow min-w-0 h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-6">
        <button
          onClick={() => setFiltroStatus('TODOS')}
          className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition-all ${
            filtroStatus === 'TODOS'
              ? 'bg-navy text-white border-navy ring-2 ring-offset-1 ring-navy'
              : 'bg-surface text-title border-line-strong hover:bg-surface-alt'
          }`}
        >
          Todos: {linhas.length}
        </button>
        {(Object.keys(ROTULO_STATUS) as StatusPonto[]).map(s => (
          <button
            key={s}
            onClick={() => setFiltroStatus(filtroStatus === s ? 'TODOS' : s)}
            className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition-all ${COR_STATUS[s]} ${
              filtroStatus === s ? 'ring-2 ring-offset-1 ring-current' : filtroStatus !== 'TODOS' ? 'opacity-40' : ''
            }`}
          >
            {ROTULO_STATUS[s]}: {resumo[s]}
          </button>
        ))}
      </div>

      {mostrarPainelDesabilitados && !loading && desabilitados.length > 0 && (
        <div className="bg-surface rounded-xl shadow-sm border border-line mb-6 overflow-hidden">
          <button
            onClick={() => setDesabilitadosAberto(v => !v)}
            className="w-full flex items-center justify-between gap-3 p-4 hover:bg-surface-alt transition-colors"
          >
            <span className="text-xs font-medium text-muted flex items-center gap-2">
              <Icone emoji="🚫" /> Desabilitados para WhatsApp
              <span className="text-[11px] bg-surface-muted text-muted px-2 py-0.5 rounded-full font-semibold">{desabilitados.length}</span>
            </span>
            <span className="text-xs font-semibold text-accent">{desabilitadosAberto ? '▲ Ocultar' : '▼ Ver'}</span>
          </button>
          {desabilitadosAberto && (
            <div className="border-t border-line p-4 flex flex-wrap gap-2">
              {desabilitados.map(l => (
                <div key={l.funcionario.nome_completo} className="bg-surface-alt border border-line rounded-lg px-3 py-2 text-xs">
                  <div className="font-semibold text-title">{l.funcionario.nome_completo}</div>
                  <div className="text-[11px] text-subtle font-medium">{l.funcionario.cargo || 'Sem função'}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="bg-surface rounded-xl shadow-sm border border-line p-8 text-center text-subtle font-semibold">Carregando...</div>
      ) : linhasFiltradas.length === 0 ? (
        <div className="bg-surface rounded-xl shadow-sm border border-line p-8 text-center text-subtle font-semibold">
          {linhas.length === 0 ? 'Nenhum colaborador encontrado.' : 'Nenhum colaborador com esse status.'}
        </div>
      ) : (
        <>
          {/* Mobile: cartões empilhados — a tabela de 7 colunas não cabe numa
              tela de celular sem cortar/espremer texto. */}
          <div className="md:hidden space-y-3">
            {linhasFiltradas.map(l => (
              <div key={l.funcionario.nome_completo} className="bg-surface rounded-xl shadow-sm border border-line p-4">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-title leading-tight">{l.funcionario.nome_completo}</div>
                    <div className="text-[11px] text-subtle font-medium">{l.funcionario.cargo || 'Sem função'}</div>
                  </div>
                  <span className={`shrink-0 text-[11px] font-medium px-2.5 py-1 rounded-full border ${COR_STATUS[l.status]}`} title={l.abono?.motivo || undefined}>
                    {ROTULO_STATUS[l.status]}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center mb-3">
                  {[
                    { rotulo: 'Entrada 1', valor: l.e1 },
                    { rotulo: 'Saída 1', valor: l.s1 },
                    { rotulo: 'Entrada 2', valor: l.e2 },
                    { rotulo: 'Saída 2', valor: l.s2 },
                  ].map(b => (
                    <div key={b.rotulo} className="bg-surface-alt rounded-lg py-2 px-2 flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-subtle">{b.rotulo}</span>
                      <span className="text-xs font-semibold text-title">{b.valor || '--:--'}</span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-muted">{l.origem ? comIcones((ROTULO_ORIGEM[l.origem] || l.origem)) : '—'}</span>
                  {l.funcionario.ponto_whatsapp_ativo && <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">WhatsApp habilitado</span>}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop: tabela completa */}
          <div className="hidden md:block bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
            <div className="overflow-x-auto">
              <table className={tab.tabela}>
                <thead>
                  <tr className={tab.cabecalho}>
                    <th className={`${tab.th} text-left`}>Colaborador</th>
                    <th className={tab.th}>Entrada 1</th>
                    <th className={tab.th}>Saída 1</th>
                    <th className={tab.th}>Entrada 2</th>
                    <th className={tab.th}>Saída 2</th>
                    <th className={tab.th}>Origem</th>
                    <th className={tab.th}>Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {linhasFiltradas.map(l => (
                    <tr key={l.funcionario.nome_completo} className="hover:bg-surface-alt transition-colors">
                      <td className="px-3 py-2.5 text-left">
                        <div className="font-semibold text-title">{l.funcionario.nome_completo}</div>
                        <div className="text-[11px] text-subtle font-medium flex items-center gap-1.5">
                          {l.funcionario.cargo || 'Sem função'}
                          {l.funcionario.ponto_whatsapp_ativo && <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-50 text-emerald-700 ring-emerald-200">WhatsApp habilitado</span>}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-medium">{l.e1 || '--:--'}</td>
                      <td className="px-3 py-2.5 font-medium">{l.s1 || '--:--'}</td>
                      <td className="px-3 py-2.5 font-medium">{l.e2 || '--:--'}</td>
                      <td className="px-3 py-2.5 font-medium">{l.s2 || '--:--'}</td>
                      <td className="px-3 py-2.5 text-[11px] font-semibold text-muted">{l.origem ? comIcones((ROTULO_ORIGEM[l.origem] || l.origem)) : '—'}</td>
                      <td className="px-3 py-2.5">
                        <span className={`text-[11px] font-medium px-2.5 py-1 rounded-full border ${COR_STATUS[l.status]}`} title={l.abono?.motivo || undefined}>
                          {ROTULO_STATUS[l.status]}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
