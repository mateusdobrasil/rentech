"use client";

import { useState, useEffect, useMemo } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Image from 'next/image';
import { Analytics } from "@vercel/analytics/next";
import logoColorido from '../../../../imgs/logo.png';
import {
  obterRescisaoAction, atualizarItemCalculoAction, recalcularRescisaoAction, atualizarFgtsAction,
  adicionarAnexoRescisaoAction, urlAnexoRescisaoAction, removerAnexoRescisaoAction, homologarRescisaoAction, cancelarRescisaoAction,
  enviarRescisaoParaAssinaturaAction, obterAssinaturaRescisaoAction, atualizarAssinaturaRescisaoAction,
  baixarAssinadoRescisaoAction, gerarPdfRescisaoAction, gerarPdfCompletoRescisaoAction, marcarRescisaoPagaAction,
  type BaseSalarialRescisao
} from '../../actions/actions-rescisao';
import type { ItemRescisao, MotivoRescisao } from '../../../../lib/calculoRescisao';
import { usePageAccess } from '../../../../components/hooks/usePageAccess';
import { HubErro } from '../../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../../components/ui/NotificationProvider';
import { formatarMoeda, formatarDataBR, numeroParaExtenso } from '../../../../lib/formatadores';
import { AcessoNegado, botaoCls, CarregandoPagina } from '../../../../components/ui/erp';
import { Icone } from '../../../../components/ui/Icone';

const fmtData = (d: string | null) => formatarDataBR(d);
const fmtMoeda = formatarMoeda;


// ============================================================================
// INPUT COM MÁSCARA DE MOEDA (R$) — mesmo componente usado em holerite/page.tsx
// ============================================================================
function InputMoeda({ value, onChange, className, disabled }: {
  value: number; onChange: (v: number) => void; className?: string; disabled?: boolean;
}) {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const digitos = e.target.value.replace(/\D/g, '');
    const centavos = digitos ? parseInt(digitos, 10) : 0;
    onChange(centavos / 100);
  };
  return (
    <input type="text" inputMode="numeric" value={fmtMoeda(value)} onChange={handleChange} disabled={disabled} className={className} />
  );
}

// ============================================================================
// LISTA DE ANEXOS — usada tanto pro TRCT (caso CONTABILIDADE) quanto pro
// anexo opcional da contabilidade (caso PRÓPRIO). O "Escolher Arquivo" nativo
// do <input type="file"> some/fica sem aparência de botão em alguns
// navegadores — envolvido num <label> estilizado ele sempre parece clicável.
// ============================================================================
function ListaAnexos({ anexos, podeEditar, enviando, removendoId, onAdd, onRemove, onView }: {
  anexos: { id: number; nome_arquivo: string; criado_em: string }[]; podeEditar: boolean; enviando: boolean;
  removendoId: number | null; onAdd: (file: File) => void; onRemove: (id: number) => void; onView: (id: number) => void;
}) {
  return (
    <div>
      {anexos.length > 0 ? (
        <ul className="space-y-2 mb-3">
          {anexos.map(a => (
            <li key={a.id} className="flex items-center gap-3 bg-surface-alt border border-line rounded-lg px-3 py-2">
              <span className="text-xs text-muted font-medium flex-1 truncate">{a.nome_arquivo}</span>
              <button onClick={() => onView(a.id)} className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg shrink-0"><Icone emoji="📎" /> Ver</button>
              {podeEditar && (
                <button onClick={() => onRemove(a.id)} disabled={removendoId === a.id} className="text-[11px] font-bold text-red-600 bg-red-50 hover:bg-red-100 px-3 py-1.5 rounded-lg shrink-0 disabled:opacity-50">
                  {removendoId === a.id ? '...' : <><Icone emoji="🗑" /> Remover</>}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-subtle font-semibold uppercase mb-3">Nenhum anexo enviado ainda.</p>
      )}
      {podeEditar && (
        <div>
          <label className={`inline-flex items-center gap-2 text-[11px] font-bold text-white px-4 py-2.5 rounded-lg uppercase cursor-pointer ${enviando ? 'bg-gray-400 pointer-events-none' : 'bg-accent hover:bg-navy-hover'}`}>
            <Icone emoji="📎" /> {enviando ? 'Enviando...' : 'Escolher Arquivo'}
            <input type="file" accept="application/pdf,image/*" disabled={enviando} className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) onAdd(f); e.target.value = ''; }} />
          </label>
        </div>
      )}
    </div>
  );
}

const ASSINATURA_STATUS_INFO: Record<string, { label: string; cor: string }> = {
  ENVIADO: { label: 'Enviado — aguardando', cor: 'bg-amber-50 text-amber-700 ring-amber-200' },
  VISUALIZADO: { label: 'Visualizado pelo funcionário', cor: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  ASSINADO: { label: 'Assinado', cor: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  REJEITADO: { label: 'Rejeitado', cor: 'bg-red-50 text-red-700 ring-red-200' }
};

const MOTIVO_LABEL: Record<string, string> = {
  SEM_JUSTA_CAUSA: 'Sem justa causa (dispensa)', PEDIDO_DEMISSAO: 'Pedido de demissão', JUSTA_CAUSA: 'Justa causa',
  ACORDO_MUTUO: 'Acordo mútuo (CLT 484-A)', TERMINO_CONTRATO_EXPERIENCIA: 'Término de contrato de experiência',
  APOSENTADORIA: 'Aposentadoria'
};
const AVISO_LABEL: Record<string, string> = { INDENIZADO: 'Indenizado', TRABALHADO: 'Trabalhado', ISENTO: 'Não se aplica' };

const STATUS_INFO: Record<string, { label: string; cor: string }> = {
  RASCUNHO: { label: 'Rascunho', cor: 'bg-surface-alt text-muted ring-line' },
  EM_CALCULO: { label: 'Em cálculo', cor: 'bg-indigo-50 text-indigo-700 ring-indigo-200' },
  AGUARDANDO_DOCUMENTO: { label: 'Aguardando documento', cor: 'bg-amber-50 text-amber-700 ring-amber-200' },
  AGUARDANDO_HOMOLOGACAO: { label: 'Aguardando homologação', cor: 'bg-amber-50 text-amber-700 ring-amber-200' },
  HOMOLOGADA: { label: 'Homologada', cor: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  CANCELADA: { label: 'Cancelada', cor: 'bg-surface-alt text-subtle ring-line' }
};

const TIPO_LABEL: Record<ItemRescisao['tipo'], { label: string; cor: string }> = {
  PROVENTO: { label: 'Proventos', cor: 'text-emerald-700' },
  DESCONTO: { label: 'Descontos', cor: 'text-red-700' },
  INFORMATIVO: { label: 'Informativo', cor: 'text-muted' }
};

interface DadosCalculo {
  itens: ItemRescisao[]; totalProventos: number; totalDescontos: number; valorLiquido: number;
  diasAvisoPrevio: number; dataProjecaoAvisoPrevio: string | null; calculadoEm: string;
}

interface RescisaoRow {
  id: number; funcionario_nome: string; cargo: string | null; departamento: string | null;
  data_admissao: string | null; data_desligamento: string; motivo: MotivoRescisao; tipo_aviso_previo: string | null;
  dias_aviso_previo: number | null; tipo_folha: 'PROPRIO' | 'CONTABILIDADE'; status: string;
  saldo_fgts_informado: number | null; fgts_percentual_multa: number | null; fgts_valor_multa: number | null;
  dados_calculo: DadosCalculo | null; valor_total_liquido: number | null;
  base_salarial_calculo: BaseSalarialRescisao; base_salarial_valor: number | null;
  homologado_em: string | null; homologado_por: string | null;
  pago_em: string | null; pago_lote_id: number | null;
}

interface AnexoRescisao {
  id: number; nome_arquivo: string; tipo_mime: string | null; enviado_por: string | null; criado_em: string;
}

const BASES_SALARIAIS: { value: BaseSalarialRescisao; label: string }[] = [
  { value: 'FOLHA', label: 'Salário Folha' },
  { value: 'CONTRATO', label: 'Salário Contrato Total' },
  { value: 'DIFERENCA', label: 'Diferença (Contrato − Folha)' }
];

// ============================================================================
// DOCUMENTO DO TERMO DE RESCISÃO — mesmo estilo visual da prévia do Holerite
// (HoleriteDoc em app/admin/rh/holerite/page.tsx): logo, cabeçalho de dados,
// duas colunas CRÉDITOS/DÉBITOS e valor líquido por extenso. Pedido do
// usuário 2026-09-18: visualizar a rescisão "igual a previsualização do
// Holerite" em vez de só abrir o PDF gerado numa aba nova.
// ============================================================================
const TermoRescisaoDoc = ({ rescisao, itens, totais, saldoFgts, valorMultaFgts, percentualFgts }: {
  rescisao: RescisaoRow; itens: ItemRescisao[];
  totais: { totalProventos: number; totalDescontos: number; valorLiquido: number };
  saldoFgts: number; valorMultaFgts: number; percentualFgts: string;
}) => {
  const creditos = itens.filter(i => i.tipo === 'PROVENTO');
  const debitos = itens.filter(i => i.tipo === 'DESCONTO');
  const informativos = itens.filter(i => i.tipo === 'INFORMATIVO' && i.valor !== 0);
  const linhasMax = Math.max(creditos.length, debitos.length, 1);

  return (
    <div className="termo-rescisao-doc w-full max-w-5xl bg-surface p-2 md:p-8 border border-line shadow-lg print:border-none print:shadow-none print:p-0 print:max-w-none mx-auto">
      <div className="flex justify-between items-start border-b-2 border-black pb-3 mb-3">
        <Image src={logoColorido} alt="Rentech Logo" width={140} height={44} />
        <div className="text-right">
          <h1 className="text-lg font-semibold text-title print:text-black">Termo de Rescisão do Contrato de Trabalho</h1>
          <p className="text-sm font-semibold text-ink">Desligamento: {fmtData(rescisao.data_desligamento)}</p>
          {rescisao.status !== 'HOMOLOGADA' && <p className="text-[11px] font-semibold text-amber-600 print:hidden">Prévia — ainda não homologada</p>}
        </div>
      </div>

      <table className="w-full text-xs border-2 border-black mb-3 uppercase font-semibold">
        <tbody>
          <tr className="border-b border-black">
            <td className="p-1.5 w-32 border-r border-black bg-surface-muted">NOME:</td>
            <td className="p-1.5" colSpan={3}>{rescisao.funcionario_nome}</td>
          </tr>
          <tr className="border-b border-black">
            <td className="p-1.5 w-32 border-r border-black bg-surface-muted">FUNÇÃO:</td>
            <td className="p-1.5 border-r border-black">{rescisao.cargo || '—'}</td>
            <td className="p-1.5 w-28 border-r border-black bg-surface-muted">DEPARTAMENTO:</td>
            <td className="p-1.5">{rescisao.departamento || '—'}</td>
          </tr>
          <tr className="border-b border-black">
            <td className="p-1.5 w-32 border-r border-black bg-surface-muted">ADMISSÃO:</td>
            <td className="p-1.5 border-r border-black">{fmtData(rescisao.data_admissao)}</td>
            <td className="p-1.5 w-28 border-r border-black bg-surface-muted">DESLIGAMENTO:</td>
            <td className="p-1.5">{fmtData(rescisao.data_desligamento)}</td>
          </tr>
          <tr>
            <td className="p-1.5 w-32 border-r border-black bg-surface-muted">MOTIVO:</td>
            <td className="p-1.5 border-r border-black">{MOTIVO_LABEL[rescisao.motivo] || rescisao.motivo}</td>
            <td className="p-1.5 w-28 border-r border-black bg-surface-muted">AVISO PRÉVIO:</td>
            <td className="p-1.5">{AVISO_LABEL[rescisao.tipo_aviso_previo || ''] || '—'} {rescisao.dias_aviso_previo ? `(${rescisao.dias_aviso_previo}d)` : ''}</td>
          </tr>
        </tbody>
      </table>

      <div className="grid grid-cols-2 border-2 border-black border-b-0">
        <div className="text-center font-bold uppercase py-0.5 border-r-2 border-black bg-surface-muted text-title print:text-black text-xs">CRÉDITOS</div>
        <div className="text-center font-bold uppercase py-0.5 bg-surface-muted text-title print:text-black text-xs">DÉBITOS</div>
      </div>

      <div className="grid grid-cols-2 border-2 border-black">
        <div className="border-r-2 border-black flex flex-col">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b-2 border-black bg-line text-title print:text-black">
                <th className="p-1 text-left uppercase tracking-wider">Descrição</th>
                <th className="p-1 text-right uppercase tracking-wider">Valores</th>
              </tr>
            </thead>
            <tbody className="font-semibold text-ink">
              {creditos.map(item => (
                <tr key={item.codigo}><td className="p-1">{item.descricao}</td><td className="p-1 text-right">{fmtMoeda(item.valor)}</td></tr>
              ))}
              {Array.from({ length: Math.max(0, linhasMax - creditos.length) }).map((_, i) => <tr key={`esp-cred-${i}`}><td className="p-1 text-transparent">_</td><td></td></tr>)}
            </tbody>
          </table>
          <div className="mt-auto border-t-2 border-black bg-surface-muted flex justify-between p-1.5 font-bold text-xs"><span>TOTAL CRÉDITO</span><span>{fmtMoeda(totais.totalProventos)}</span></div>
        </div>

        <div className="flex flex-col">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b-2 border-black bg-line text-title print:text-black">
                <th className="p-1 text-left uppercase tracking-wider">Descrição</th>
                <th className="p-1 text-right uppercase tracking-wider">Valores</th>
              </tr>
            </thead>
            <tbody className="font-semibold text-ink">
              {debitos.map(item => (
                <tr key={item.codigo}><td className="p-1">{item.descricao}</td><td className="p-1 text-right">{fmtMoeda(item.valor)}</td></tr>
              ))}
              {Array.from({ length: Math.max(0, linhasMax - debitos.length) }).map((_, i) => <tr key={`esp-deb-${i}`}><td className="p-1 text-transparent">_</td><td></td></tr>)}
            </tbody>
          </table>
          <div className="mt-auto border-t-2 border-black bg-surface-muted flex justify-between p-1.5 font-bold text-xs"><span>TOTAL DÉBITO</span><span>{fmtMoeda(totais.totalDescontos)}</span></div>
        </div>
      </div>

      {informativos.length > 0 && (
        <div className="border-x-2 border-b-2 border-black text-[11px] text-muted p-1.5">
          {informativos.map(i => <p key={i.codigo}><Icone emoji="ℹ" /> {i.descricao}: {fmtMoeda(i.valor)}</p>)}
        </div>
      )}

      <table className="w-full border-x-2 border-b-2 border-black text-xs">
        <tbody>
          <tr className="border-b border-line-strong"><td className="p-1.5 font-semibold bg-surface-muted w-2/3">Valor Líquido a Receber</td><td className="p-1.5 font-bold text-right text-base text-emerald-700 print:text-black">{fmtMoeda(totais.valorLiquido)}</td></tr>
          <tr><td className="p-1.5 font-semibold bg-surface-muted">Valor por Extenso</td><td className="p-1.5 font-semibold text-[11px] uppercase">{numeroParaExtenso(totais.valorLiquido)}</td></tr>
        </tbody>
      </table>

      <table className="w-full border-x-2 border-b-2 border-black text-xs mt-3">
        <tbody>
          <tr className="border-b border-line-strong bg-surface-alt">
            <td className="p-1.5 font-bold uppercase text-[11px] text-muted" colSpan={2}>FGTS (depositado à parte — não soma ao valor líquido acima)</td>
          </tr>
          <tr>
            <td className="p-1.5 font-semibold w-2/3">Saldo FGTS informado × multa ({percentualFgts || 0}%)</td>
            <td className="p-1.5 font-bold text-right">{fmtMoeda(saldoFgts)} × {percentualFgts || 0}% = {fmtMoeda(valorMultaFgts)}</td>
          </tr>
        </tbody>
      </table>

      <div className="mt-10 print:mt-8 flex-col items-center justify-center w-2/3 mx-auto flex">
        <div className="border-t-2 border-black w-full mb-1"></div>
        <strong className="text-sm uppercase tracking-wider">{rescisao.funcionario_nome}</strong>
        <p className="text-[11px] mt-0.5 text-muted">Assinatura de Quitação de Contrato</p>
        <div className="mt-3 text-[11px] text-muted">São Paulo, ____ de ____________________ de 20____.</div>
      </div>
    </div>
  );
};

export default function DetalheRescisaoPage() {
  const router = useRouter();
  const toast = useToast();
  const confirmar = useConfirm();
  const params = useParams<{ id: string }>();
  const id = Number(params.id);

  // A permissão é registrada para o módulo (/admin/rh/rescisao), não para
  // cada id individual do segmento dinâmico (que seria algo como
  // /admin/rh/rescisao/42).
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess({
    nomeFallback: 'Equipe RH',
    rota: '/admin/rh/rescisao'
  });

  const [loading, setLoading] = useState(true);
  const [rescisao, setRescisao] = useState<RescisaoRow | null>(null);
  const [itens, setItens] = useState<ItemRescisao[]>([]);
  const [saldoFgts, setSaldoFgts] = useState(0);
  const [percentualFgts, setPercentualFgts] = useState('0');
  const [salarioFolha, setSalarioFolha] = useState(0);
  const [salarioContrato, setSalarioContrato] = useState(0);
  const [baseEscolhida, setBaseEscolhida] = useState<BaseSalarialRescisao>('FOLHA');
  const [anexos, setAnexos] = useState<AnexoRescisao[]>([]);
  const [mostrarPrevia, setMostrarPrevia] = useState(false);
  const [opVinculada, setOpVinculada] = useState<{ id: string; numero_op: number; status: string } | null>(null);

  const carregar = async () => {
    setLoading(true);
    try {
      const res = await obterRescisaoAction({ id }, accessToken);
      if (!res.ok) { toast('Erro ao carregar rescisão: ' + res.erro, 'error'); return; }
      const r: RescisaoRow = res.info.rescisao;
      setRescisao(r);
      setItens(r.dados_calculo?.itens || []);
      setSaldoFgts(Number(r.saldo_fgts_informado ?? 0));
      setPercentualFgts(String(r.fgts_percentual_multa ?? 0));
      setSalarioFolha(Number(res.info.salarioFolha) || 0);
      setSalarioContrato(Number(res.info.salarioContrato) || 0);
      setBaseEscolhida(r.base_salarial_calculo || 'FOLHA');
      setAnexos(res.info.anexos || []);
      setOpVinculada(res.info.opVinculada || null);
    } catch (e: any) { toast('Erro ao carregar rescisão: ' + e.message, 'error'); }
    finally { setLoading(false); }
  };

  useEffect(() => { if (!authLoading && !acessoNegado && id) carregar(); }, [authLoading, acessoNegado, id]);

  const totaisLocais = useMemo(() => {
    const totalProventos = Math.round(itens.filter(i => i.tipo === 'PROVENTO').reduce((s, i) => s + (Number(i.valor) || 0), 0) * 100) / 100;
    const totalDescontos = Math.round(itens.filter(i => i.tipo === 'DESCONTO').reduce((s, i) => s + (Number(i.valor) || 0), 0) * 100) / 100;
    return { totalProventos, totalDescontos, valorLiquido: Math.round((totalProventos - totalDescontos) * 100) / 100 };
  }, [itens]);

  const valorMultaFgts = useMemo(() => {
    const pct = Number(percentualFgts) || 0;
    return Math.round(saldoFgts * (pct / 100) * 100) / 100;
  }, [saldoFgts, percentualFgts]);

  const editarValorItem = (codigo: string, novoValor: number) => {
    setItens(prev => prev.map(i => i.codigo === codigo ? { ...i, valor: novoValor } : i));
  };

  // "Outros descontos" não vem de nenhuma fórmula — o RH descreve do que se
  // trata (ex.: uniforme não devolvido, dano a equipamento).
  const editarDescricaoItem = (codigo: string, novaDescricao: string) => {
    setItens(prev => prev.map(i => i.codigo === codigo ? { ...i, descricao: novaDescricao || 'Outros descontos' } : i));
  };

  const [salvandoItens, setSalvandoItens] = useState(false);
  const salvarItens = async () => {
    setSalvandoItens(true);
    try {
      const res = await atualizarItemCalculoAction({ id, itens }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregar();
    } catch (e: any) { toast('Erro ao salvar alterações: ' + e.message, 'error'); }
    finally { setSalvandoItens(false); }
  };

  const [recalculando, setRecalculando] = useState(false);
  const recalcular = async () => {
    if (!(await confirmar('Recalcular vai sobrescrever qualquer edição manual feita nas linhas do cálculo e atualizar a estimativa do saldo do FGTS (mantendo o percentual da multa já salvo). Continuar?'))) return;
    setRecalculando(true);
    try {
      const res = await recalcularRescisaoAction({ id, baseSalarialCalculo: baseEscolhida }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      // Atualiza os itens/totais do cálculo e o saldo estimado do FGTS — não
      // usa carregar() aqui pra não sobrescrever o percentual da multa caso
      // o usuário tenha uma edição própria ainda não salva nesse campo.
      setItens(res.info.dadosCalculo.itens);
      setRescisao(prev => prev ? {
        ...prev, dados_calculo: res.info.dadosCalculo, valor_total_liquido: res.info.dadosCalculo.valorLiquido,
        base_salarial_calculo: res.info.baseSalarialCalculo, base_salarial_valor: res.info.baseSalarialValor
      } : prev);
      setSaldoFgts(res.info.saldoFgtsInformado);
    } catch (e: any) { toast('Erro ao recalcular: ' + e.message, 'error'); }
    finally { setRecalculando(false); }
  };

  const [salvandoFgts, setSalvandoFgts] = useState(false);
  const salvarFgts = async () => {
    setSalvandoFgts(true);
    try {
      const res = await atualizarFgtsAction({ id, saldoFgtsInformado: saldoFgts, percentualOverride: Number(percentualFgts) || 0 }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregar();
    } catch (e: any) { toast('Erro ao salvar FGTS: ' + e.message, 'error'); }
    finally { setSalvandoFgts(false); }
  };

  const [enviandoArquivo, setEnviandoArquivo] = useState(false);
  const [removendoAnexoId, setRemovendoAnexoId] = useState<number | null>(null);
  const fileParaBase64 = (file: File): Promise<string> => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res((r.result as string).split(',')[1]);
    r.onerror = rej; r.readAsDataURL(file);
  });
  const adicionarAnexo = async (file: File) => {
    setEnviandoArquivo(true);
    try {
      const arquivoBase64 = await fileParaBase64(file);
      const res = await adicionarAnexoRescisaoAction({ id, arquivoBase64, nomeArquivo: file.name, tipoMime: file.type, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregar();
    } catch (e: any) { toast('Erro ao enviar arquivo: ' + e.message, 'error'); }
    finally { setEnviandoArquivo(false); }
  };

  const removerAnexo = async (anexoId: number) => {
    if (!(await confirmar({ message: 'Remover este anexo?', danger: true, confirmLabel: 'Remover' }))) return;
    setRemovendoAnexoId(anexoId);
    try {
      const res = await removerAnexoRescisaoAction({ anexoId }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregar();
    } catch (e: any) { toast('Erro ao remover anexo: ' + e.message, 'error'); }
    finally { setRemovendoAnexoId(null); }
  };

  const abrirAnexo = async (anexoId: number) => {
    try {
      const res = await urlAnexoRescisaoAction({ anexoId }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) { toast('Erro ao abrir anexo: ' + e.message, 'error'); }
  };

  // Gera o termo de rescisão em PDF a partir do que foi calculado (mesmo
  // padrão da prévia de holerite: base64 → Blob → abre numa aba nova).
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const visualizarTermoCalculado = async () => {
    setGerandoPdf(true);
    try {
      const res = await gerarPdfRescisaoAction({ id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const bin = atob(res.info.pdfBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) { toast('Erro ao gerar o termo: ' + e.message, 'error'); }
    finally { setGerandoPdf(false); }
  };

  // Mesmo termo calculado ACIMA + TODOS os anexos (extrato FGTS, exame
  // demissional etc.), juntos num PDF só, na mesma ordem em que vão pra
  // assinatura (ver gerarPdfCompletoRescisaoAction) — pedido do usuário
  // 2026-09-18 pra não precisar abrir anexo por anexo pra conferir tudo.
  const [gerandoPdfCompleto, setGerandoPdfCompleto] = useState(false);
  const visualizarTermoCompleto = async () => {
    setGerandoPdfCompleto(true);
    try {
      const res = await gerarPdfCompletoRescisaoAction({ id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const bin = atob(res.info.pdfBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) { toast('Erro ao gerar o termo completo: ' + e.message, 'error'); }
    finally { setGerandoPdfCompleto(false); }
  };

  const [homologando, setHomologando] = useState(false);
  const homologar = async () => {
    if (!(await confirmar('Homologar esta rescisão vai marcar o funcionário como inativo, gravar a data de desligamento na ficha e lançar a movimentação de demissão. Esta ação não é facilmente reversível. Continuar?'))) return;
    setHomologando(true);
    try {
      const res = await homologarRescisaoAction({ id, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregar();
    } catch (e: any) { toast('Erro ao homologar: ' + e.message, 'error'); }
    finally { setHomologando(false); }
  };

  const [marcandoPago, setMarcandoPago] = useState(false);
  const marcarPago = async (pago: boolean) => {
    const msg = pago
      ? 'Marcar esta rescisão como paga? Ela deixará de aparecer no filtro "Rescisão" do lote de pagamento em /admin/financeiro/rh.'
      : 'Desfazer a marcação de paga? A rescisão volta a aparecer no filtro "Rescisão" do lote de pagamento.';
    if (!(await confirmar(msg))) return;
    setMarcandoPago(true);
    try {
      const res = await marcarRescisaoPagaAction({ id, pago, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregar();
    } catch (e: any) { toast('Erro ao atualizar status de pagamento: ' + e.message, 'error'); }
    finally { setMarcandoPago(false); }
  };

  const [cancelando, setCancelando] = useState(false);
  const cancelar = async () => {
    if (!(await confirmar({ message: 'Cancelar esta rescisão?', danger: true, confirmLabel: 'Cancelar', cancelLabel: 'Voltar' }))) return;
    setCancelando(true);
    try {
      const res = await cancelarRescisaoAction({ id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      if (res.info?.avisoManual) toast('Rescisão cancelada. Como já estava homologada, ajuste manualmente a ficha do funcionário (ativo/data de desligamento) se necessário.', 'info');
      await carregar();
    } catch (e: any) { toast('Erro ao cancelar: ' + e.message, 'error'); }
    finally { setCancelando(false); }
  };

  // ==========================================================================
  // ASSINATURA (Autentique) — só depois de homologada.
  // ==========================================================================
  interface AssinaturaInfo { status: string; link_assinatura: string | null; sandbox: boolean; enviado_em: string | null; assinado_em: string | null; }
  const [assinatura, setAssinatura] = useState<AssinaturaInfo | null>(null);
  const [sandboxAssinatura, setSandboxAssinatura] = useState(true);
  const [enviandoAssinatura, setEnviandoAssinatura] = useState(false);
  const [atualizandoAssinatura, setAtualizandoAssinatura] = useState(false);
  const [baixandoAssinado, setBaixandoAssinado] = useState(false);

  const carregarAssinatura = async () => {
    const res = await obterAssinaturaRescisaoAction({ id }, accessToken);
    if (res.ok) setAssinatura(res.info.assinatura);
  };

  useEffect(() => { if (rescisao?.status === 'HOMOLOGADA') carregarAssinatura(); }, [rescisao?.status]);

  const enviarParaAssinatura = async () => {
    if (!(await confirmar('Enviar o TRCT para assinatura do funcionário via Autentique?\n\n' +
      (sandboxAssinatura ? '🧪 MODO TESTE (sandbox): não gasta créditos.' : '⚠ MODO REAL: consome um documento do plano Autentique.')))) return;
    setEnviandoAssinatura(true);
    try {
      const res = await enviarRescisaoParaAssinaturaAction({ id, usuarioNome: usuarioAtual, sandbox: sandboxAssinatura }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregarAssinatura();
    } catch (e: any) { toast('Erro ao enviar para assinatura: ' + e.message, 'error'); }
    finally { setEnviandoAssinatura(false); }
  };

  const atualizarStatusAssinatura = async () => {
    setAtualizandoAssinatura(true);
    try {
      const res = await atualizarAssinaturaRescisaoAction({ id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      await carregarAssinatura();
    } catch (e: any) { toast('Erro ao atualizar status: ' + e.message, 'error'); }
    finally { setAtualizandoAssinatura(false); }
  };

  const baixarAssinado = async () => {
    setBaixandoAssinado(true);
    try {
      const res = await baixarAssinadoRescisaoAction({ id }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      window.open(res.info.url, '_blank', 'noopener,noreferrer');
    } catch (e: any) { toast('Erro ao baixar assinado: ' + e.message, 'error'); }
    finally { setBaixandoAssinado(false); }
  };

  if (authLoading || (loading && !rescisao)) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar a Rescisão de Funcionário." voltarPara="/admin" />;

  if (!rescisao) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="bg-surface p-8 rounded-xl shadow-xl text-center max-w-md w-full">
          <p className="text-sm text-muted mb-6">Rescisão não encontrada.</p>
          <button onClick={() => router.push('/admin/rh/rescisao')} className={`${botaoCls('primario', 'sm')} w-full`}>Voltar</button>
        </div>
      </div>
    );
  }

  const ehFinal = rescisao.status === 'HOMOLOGADA' || rescisao.status === 'CANCELADA';
  const podeHomologar = !ehFinal && (rescisao.tipo_folha === 'PROPRIO' ? !!rescisao.dados_calculo : anexos.length > 0);
  // Sem vínculo com a contabilidade (folha própria) o termo é gerado na hora
  // a partir do cálculo — não depende de anexo pra poder enviar.
  const podeEnviarAssinatura = anexos.length > 0 || (rescisao.tipo_folha === 'PROPRIO' && !!rescisao.dados_calculo);

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1000px]">
          <button onClick={() => router.push('/admin/rh/rescisao')} className={botaoCls('link')}>← Voltar para as rescisões</button>
        </div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1000px] mx-auto w-full space-y-4">
        {/* Header */}
        <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
          <div className="flex flex-wrap justify-between items-start gap-3">
            <div>
              <h1 className="text-xl font-semibold text-title">{rescisao.funcionario_nome}</h1>
              <p className="text-[11px] text-muted font-semibold uppercase mt-1">{rescisao.cargo || '—'} · {rescisao.departamento || '—'}</p>
            </div>
            <span className={`text-[11px] font-bold px-3 py-1 rounded-full uppercase ${STATUS_INFO[rescisao.status]?.cor}`}>
              {STATUS_INFO[rescisao.status]?.label || rescisao.status}
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
            <div>
              <p className="text-[11px] font-bold text-subtle uppercase tracking-widest">Admissão</p>
              <p className="text-sm font-semibold text-ink">{fmtData(rescisao.data_admissao)}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-subtle uppercase tracking-widest">Desligamento</p>
              <p className="text-sm font-semibold text-ink">{fmtData(rescisao.data_desligamento)}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-subtle uppercase tracking-widest">Motivo</p>
              <p className="text-sm font-semibold text-ink">{MOTIVO_LABEL[rescisao.motivo] || rescisao.motivo}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold text-subtle uppercase tracking-widest">Aviso prévio</p>
              <p className="text-sm font-semibold text-ink">{AVISO_LABEL[rescisao.tipo_aviso_previo || ''] || '—'} {rescisao.dias_aviso_previo ? `(${rescisao.dias_aviso_previo}d)` : ''}</p>
            </div>
          </div>
          {rescisao.status === 'HOMOLOGADA' && (
            <p className="text-[11px] text-emerald-700 font-semibold mt-3">✓ Homologada em {rescisao.homologado_em ? new Date(rescisao.homologado_em).toLocaleString('pt-BR') : '—'} por {rescisao.homologado_por || '—'}.</p>
          )}
          {rescisao.pago_em && (
            <p className="text-[11px] text-emerald-700 font-semibold mt-1">
              <Icone emoji="💰" /> {rescisao.pago_lote_id
                ? `Pago via PIX em ${new Date(rescisao.pago_em).toLocaleString('pt-BR')} (Financeiro RH, lote #${rescisao.pago_lote_id}).`
                : `Marcado como paga em ${new Date(rescisao.pago_em).toLocaleString('pt-BR')}.`}
            </p>
          )}
        </div>

        {/* Ações pós-homologação: visualizar TRCT e enviar para assinatura (Autentique) */}
        {rescisao.status === 'HOMOLOGADA' && (
          <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
            <h3 className="text-sm font-semibold text-title mb-3">Ações</h3>
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={visualizarTermoCompleto}
                disabled={gerandoPdfCompleto || (rescisao.tipo_folha !== 'PROPRIO' && anexos.length === 0)}
                title="Junta o termo calculado (se houver) com todos os anexos, num único PDF"
                className={botaoCls('primario', 'sm')}
              >
                {gerandoPdfCompleto ? 'Gerando...' : <><Icone emoji="👁" /> Visualizar Termo Calculado</>}
              </button>

              {!assinatura ? (
                <>
                  <label className="flex items-center justify-center gap-2 text-[11px] font-bold uppercase tracking-wider cursor-pointer bg-surface-alt px-3 h-[38px] rounded-lg border border-line select-none">
                    <input type="checkbox" checked={sandboxAssinatura} onChange={e => setSandboxAssinatura(e.target.checked)} className="accent-amber-600" />
                    <span className={sandboxAssinatura ? 'text-amber-600' : 'text-red-600'}>{sandboxAssinatura ? <><Icone emoji="🧪" /> Teste</> : <><Icone emoji="⚠" /> Real</>}</span>
                  </label>
                  <button
                    onClick={enviarParaAssinatura} disabled={enviandoAssinatura || !podeEnviarAssinatura}
                    className={botaoCls('sucesso', 'sm')}
                  >
                    {enviandoAssinatura ? 'Enviando...' : <><Icone emoji="📤" /> Enviar para assinatura</>}
                  </button>
                  {!podeEnviarAssinatura && <span className="text-[11px] text-subtle font-semibold uppercase">Anexe o TRCT antes de enviar.</span>}
                </>
              ) : (
                <>
                  <span className={`text-[11px] font-bold px-3 py-1.5 rounded-full uppercase ${ASSINATURA_STATUS_INFO[assinatura.status]?.cor || 'bg-surface-alt text-muted ring-line'}`}>
                    {ASSINATURA_STATUS_INFO[assinatura.status]?.label || assinatura.status}
                    {assinatura.sandbox && ' · teste'}
                  </span>
                  {assinatura.status !== 'ASSINADO' && (
                    <button onClick={atualizarStatusAssinatura} disabled={atualizandoAssinatura} className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg disabled:opacity-50">
                      {atualizandoAssinatura ? 'Atualizando...' : '↻ Atualizar status'}
                    </button>
                  )}
                  {assinatura.status !== 'ASSINADO' && assinatura.link_assinatura && (
                    <button onClick={() => window.open(assinatura.link_assinatura!, '_blank', 'noopener,noreferrer')} className={botaoCls('primario', 'sm')}>
                      <Icone emoji="🔗" /> Link de assinatura
                    </button>
                  )}
                  {assinatura.status === 'ASSINADO' && (
                    <button onClick={baixarAssinado} disabled={baixandoAssinado} className={botaoCls('sucesso', 'sm')}>
                      {baixandoAssinado ? 'Baixando...' : <><Icone emoji="⬇" /> Baixar assinado</>}
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-3 mt-3 pt-3 border-t border-line">
              {rescisao.tipo_folha === 'PROPRIO' && !rescisao.pago_em && (rescisao.valor_total_liquido || 0) > 0 && (
                opVinculada ? (
                  <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-4 py-2.5 rounded-lg uppercase" title="Reprove a OP existente (em /admin/financeiro/ops) para poder criar uma nova.">
                    <Icone emoji="🔒" /> Já existe a OP #{opVinculada.numero_op} ({opVinculada.status}) para esta rescisão
                  </span>
                ) : (
                  <button
                    onClick={() => router.push(`/admin/op/nova?rescisaoId=${id}`)}
                    className={botaoCls('primario', 'sm')}
                    title="Abre a Nova OP já preenchida com os dados desta rescisão — confira e envie por lá."
                  >
                    <Icone emoji="💳" /> Criar OP de Pagamento
                  </button>
                )
              )}
              {!rescisao.pago_em ? (
                <button onClick={() => marcarPago(true)} disabled={marcandoPago} className={botaoCls('sucesso', 'sm')}>
                  {marcandoPago ? 'Salvando...' : <><Icone emoji="💰" /> Marcar como paga</>}
                </button>
              ) : !rescisao.pago_lote_id ? (
                <button onClick={() => marcarPago(false)} disabled={marcandoPago} className="text-[11px] font-bold text-muted bg-surface-muted hover:bg-line px-4 py-2.5 rounded-lg disabled:opacity-50">
                  {marcandoPago ? 'Salvando...' : '↺ Desfazer marcação de paga'}
                </button>
              ) : (
                <span className="text-[11px] font-bold text-subtle uppercase">Paga via lote bancário — não pode ser desmarcada por aqui.</span>
              )}
            </div>
          </div>
        )}

        {rescisao.tipo_folha === 'CONTABILIDADE' ? (
          <>
            {/* CASO CONTABILIDADE */}
            <div className="bg-surface-alt border border-line rounded-xl p-5">
              <p className="text-sm font-semibold text-muted"><Icone emoji="📎" /> Folha administrada pela contabilidade — nenhum valor é calculado aqui. Anexe o TRCT enviado pela contabilidade para poder homologar.</p>
            </div>
            <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
              <h3 className="text-sm font-semibold text-title mb-3">TRCT</h3>
              <p className="text-[11px] text-subtle font-medium mb-3">Pode anexar mais de um arquivo (ex.: TRCT + extrato do FGTS + exame demissional) — todos vão juntos, num documento só, pra assinatura.</p>
              <ListaAnexos
                anexos={anexos} podeEditar={!ehFinal} enviando={enviandoArquivo} removendoId={removendoAnexoId}
                onAdd={adicionarAnexo} onRemove={removerAnexo} onView={abrirAnexo}
              />
            </div>
          </>
        ) : (
          <>
            {/* CASO PRÓPRIO */}
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <p className="text-xs font-semibold text-amber-800"><Icone emoji="⚠️" /> Valores calculados automaticamente com base em regras gerais da CLT. Confira e ajuste com a contabilidade antes de homologar — não é fonte legal autoritativa.</p>
            </div>

            <div id="calculo-rescisao-card" className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
              <div className="flex justify-between items-center p-4 border-b border-line">
                <h3 className="text-sm font-semibold text-title">Cálculo da rescisão</h3>
                <div className="flex gap-2">
                  <button onClick={() => setMostrarPrevia(m => !m)} className={`text-[11px] font-bold px-3 py-1.5 rounded-lg ${mostrarPrevia ? 'text-white bg-indigo-700' : 'text-indigo-700 bg-indigo-50 hover:bg-indigo-100'}`}>
                    {mostrarPrevia ? '✕ Fechar prévia' : <><Icone emoji="👁" /> Prévia</>}
                  </button>
                  <button onClick={visualizarTermoCalculado} disabled={gerandoPdf} className={botaoCls('primario', 'sm')}>
                    {gerandoPdf ? 'Gerando...' : <><Icone emoji="⬇" /> Baixar PDF do Termo</>}
                  </button>
                  {!ehFinal && (
                    <button onClick={recalcular} disabled={recalculando} className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg disabled:opacity-50">
                      {recalculando ? 'Recalculando...' : '↻ Recalcular automaticamente'}
                    </button>
                  )}
                </div>
              </div>

              {mostrarPrevia && (
                <div className="p-4 bg-canvas border-b border-line">
                  <TermoRescisaoDoc rescisao={rescisao} itens={itens} totais={totaisLocais} saldoFgts={saldoFgts} valorMultaFgts={valorMultaFgts} percentualFgts={percentualFgts} />
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 px-4 py-3 border-b border-line bg-surface-alt">
                <label className="text-[11px] font-bold text-muted uppercase whitespace-nowrap">Base salarial do cálculo</label>
                {ehFinal ? (
                  <span className="text-xs font-semibold text-title">{BASES_SALARIAIS.find(b => b.value === rescisao.base_salarial_calculo)?.label || rescisao.base_salarial_calculo}</span>
                ) : (
                  <select value={baseEscolhida} onChange={e => setBaseEscolhida(e.target.value as BaseSalarialRescisao)} className="p-2 border border-line-strong rounded-lg text-xs font-semibold bg-surface w-full sm:w-auto">
                    {BASES_SALARIAIS.map(b => <option key={b.value} value={b.value}>{b.label}</option>)}
                  </select>
                )}
                <span className="text-[11px] font-semibold text-subtle">
                  Folha: {fmtMoeda(salarioFolha)} • Contrato: {fmtMoeda(salarioContrato)} • Usado no último cálculo: <strong className="text-muted">{fmtMoeda(rescisao.base_salarial_valor)}</strong>
                  {!ehFinal && baseEscolhida !== rescisao.base_salarial_calculo && ' — clique em "Recalcular" para aplicar'}
                </span>
              </div>

              {(['PROVENTO', 'DESCONTO', 'INFORMATIVO'] as const).map(tipo => {
                const linhas = itens.filter(i => i.tipo === tipo);
                if (linhas.length === 0) return null;
                return (
                  <div key={tipo} className="border-b border-line last:border-b-0">
                    <p className={`text-[11px] font-bold uppercase tracking-widest px-4 pt-3 pb-1 ${TIPO_LABEL[tipo].cor}`}>{TIPO_LABEL[tipo].label}</p>
                    {linhas.map(item => (
                      <div key={item.codigo} className="flex items-center gap-3 px-4 py-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-ink truncate">{item.codigo === 'OUTROS_DESCONTOS' ? 'Outros descontos' : item.descricao}</p>
                          {item.codigo === 'OUTROS_DESCONTOS' ? (
                            <input
                              type="text" disabled={ehFinal}
                              placeholder="Descreva do que se trata (ex.: uniforme não devolvido, dano a equipamento)"
                              value={item.descricao.replace(/^Outros descontos:\s*/, '').replace(/^Outros descontos$/, '')}
                              onChange={e => editarDescricaoItem(item.codigo, e.target.value ? `Outros descontos: ${e.target.value}` : 'Outros descontos')}
                              className="text-[11px] text-muted w-full border-b border-dashed border-line-strong focus:border-indigo-400 outline-none bg-transparent py-0.5 disabled:text-subtle"
                            />
                          ) : (
                            <p className="text-[11px] text-subtle truncate">{item.formula}</p>
                          )}
                        </div>
                        <InputMoeda
                          value={item.valor} disabled={ehFinal}
                          onChange={v => editarValorItem(item.codigo, v)}
                          className="w-36 p-2 border border-line-strong rounded-lg text-sm font-bold text-right tabular-nums disabled:bg-surface-muted"
                        />
                      </div>
                    ))}
                  </div>
                );
              })}

              {!ehFinal && (
                <div className="p-4 flex justify-end">
                  <button onClick={salvarItens} disabled={salvandoItens} className={botaoCls('primario', 'sm')}>
                    {salvandoItens ? 'Salvando...' : 'Salvar alterações'}
                  </button>
                </div>
              )}

              <div className="bg-surface-alt p-4 grid grid-cols-3 gap-3 text-center">
                <div>
                  <p className="text-[11px] font-bold text-subtle uppercase tracking-widest">Proventos</p>
                  <p className="text-lg font-bold text-emerald-700">{fmtMoeda(totaisLocais.totalProventos)}</p>
                </div>
                <div>
                  <p className="text-[11px] font-bold text-subtle uppercase tracking-widest">Descontos</p>
                  <p className="text-lg font-bold text-red-700">{fmtMoeda(totaisLocais.totalDescontos)}</p>
                </div>
                <div>
                  <p className="text-[11px] font-bold text-subtle uppercase tracking-widest">Valor líquido</p>
                  <p className="text-lg font-bold text-title">{fmtMoeda(totaisLocais.valorLiquido)}</p>
                </div>
              </div>
            </div>

            {/* FGTS */}
            <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
              <h3 className="text-sm font-semibold text-title mb-1">Multa do FGTS</h3>
              <p className="text-[11px] text-subtle font-medium mb-3">O saldo abaixo já vem com um cálculo prévio (estimativa de 8% do salário × meses de casa) — corrija com o valor real do extrato do FGTS/contabilidade antes de homologar. Valor depositado na conta do FGTS, não soma ao valor líquido pago no TRCT.</p>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-muted uppercase mb-1">Saldo FGTS informado</label>
                  <InputMoeda value={saldoFgts} disabled={ehFinal} onChange={setSaldoFgts} className="w-full p-2.5 border border-line-strong rounded-lg text-sm font-semibold disabled:bg-surface-muted" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-muted uppercase mb-1">Percentual da multa</label>
                  <input type="number" step="0.01" value={percentualFgts} disabled={ehFinal} onChange={e => setPercentualFgts(e.target.value)} className="w-full p-2.5 border border-line-strong rounded-lg text-sm font-semibold disabled:bg-surface-muted" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-muted uppercase mb-1">Valor da multa</label>
                  <p className="p-2.5 text-sm font-bold text-title">{fmtMoeda(valorMultaFgts)}</p>
                </div>
              </div>
              {!ehFinal && (
                <div className="flex justify-end mt-3">
                  <button onClick={salvarFgts} disabled={salvandoFgts} className={botaoCls('primario', 'sm')}>
                    {salvandoFgts ? 'Salvando...' : 'Salvar FGTS'}
                  </button>
                </div>
              )}
            </div>

            {/* Anexo(s) opcional(is) da contabilidade — somam ao nosso termo
                calculado (mergePdfs) na hora de enviar pra assinatura, não o
                substituem. */}
            <div className="bg-surface rounded-xl shadow-sm border border-line p-5">
              <h3 className="text-sm font-semibold text-title mb-1">Anexos da Contabilidade (opcional)</h3>
              <p className="text-[11px] text-subtle font-medium mb-3">Ex.: extrato do FGTS, exame demissional. Pode anexar mais de um — todos são enviados JUNTO com o nosso termo de rescisão calculado acima, num documento só, mesma assinatura. Não substitui o cálculo.</p>
              {/* Diferente do resto do painel (travado em !ehFinal): estes
                  anexos continuam editáveis mesmo já HOMOLOGADA, porque o
                  envio pra assinatura só é permitido DEPOIS de homologar — o
                  documento da contabilidade (ex.: extrato do FGTS) muitas
                  vezes só chega nessa altura. Só CANCELADA trava de vez. */}
              <ListaAnexos
                anexos={anexos} podeEditar={rescisao.status !== 'CANCELADA'} enviando={enviandoArquivo} removendoId={removendoAnexoId}
                onAdd={adicionarAnexo} onRemove={removerAnexo} onView={abrirAnexo}
              />
            </div>
          </>
        )}

        {/* Ações finais */}
        {!ehFinal && (
          <div className="flex justify-end gap-3 pb-8">
            <button onClick={cancelar} disabled={cancelando} className="text-xs font-bold text-muted bg-surface-muted hover:bg-line px-5 py-3 rounded-lg disabled:opacity-50">
              {cancelando ? 'Cancelando...' : 'Cancelar rescisão'}
            </button>
            <button onClick={homologar} disabled={!podeHomologar || homologando} className={botaoCls('sucesso', 'sm')}>
              {homologando ? 'Homologando...' : '✓ Homologar Rescisão'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
