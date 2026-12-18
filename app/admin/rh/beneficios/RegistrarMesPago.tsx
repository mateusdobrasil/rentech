"use client";

// "Registrar mês pago por fora" (aba Benefícios por Mês) — competência paga
// fora do sistema (ex.: outubro/2026, pago adiantado no fim de setembro).
// Calcula os benefícios do mês como o Grid (gridBeneficiosAction), deixa
// desmarcar quem não recebeu e grava o histórico JÁ COMO PAGO na data
// informada (gerarBeneficioAction com jaPagoEm): pedido Flash nasce PAGO, nada
// vai pro lote, nenhum arquivo é baixado. Saiu do Grid em 2026-11-09 (lá
// confundia com o Gerar Benefício normal).
import { useEffect, useMemo, useState } from 'react';
import { useConfirm } from '../../../components/ui/NotificationProvider';
import { gridBeneficiosAction, gerarBeneficioAction } from '../actions/actions-beneficios';
import { formatarMoeda } from '../../../lib/formatadores';
import { botaoCls, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const BRL = formatarMoeda;
const mesAtualIso = () => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`; };
// Pagamento adiantado: sugere o último dia do mês anterior à competência
const ultimoDiaMesAnterior = (mes: string) => {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
type Base = 'INICIO_MES' | 'ATUAL';

export default function RegistrarMesPago({ mesInicial, accessToken, usuarioAtual, empresaId, nomeEmpresa, onFechar, onRegistrado }: {
  mesInicial: string; accessToken: string; usuarioAtual: string;
  empresaId: number | null; nomeEmpresa: string; // empresa escolhida na página
  onFechar: () => void; onRegistrado: (mes: string) => void;
}) {
  const [mes, setMes] = useState(mesInicial);
  const confirmar = useConfirm();
  const [base, setBase] = useState<Base>(mesInicial <= mesAtualIso() ? 'INICIO_MES' : 'ATUAL');
  const [dataPago, setDataPago] = useState(ultimoDiaMesAnterior(mesInicial));
  const [funcionarios, setFuncionarios] = useState<any[]>([]);
  const [jaGerados, setJaGerados] = useState<Record<string, { em: string; pagoEm: string | null }>>({});
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [carregando, setCarregando] = useState(true);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setCarregando(true); setErro(null);
    gridBeneficiosAction({ mesReferencia: mes, base, empresaId }, accessToken).then(res => {
      if (!res.ok) { setErro(res.erro || 'Não foi possível calcular o mês.'); setFuncionarios([]); setCarregando(false); return; }
      setFuncionarios(res.info.funcionarios);
      const jg = res.info.jaGerados || {};
      setJaGerados(jg);
      // Quem já tem benefício gerado/registrado no mês nasce desmarcado
      setMarcados(new Set(res.info.funcionarios.map((f: any) => f.funcionario_nome).filter((n: string) => !jg[n])));
      setCarregando(false);
    });
  }, [mes, base, empresaId, accessToken]);

  const trocarMes = (m: string) => { if (!m) return; setMes(m); setBase(m <= mesAtualIso() ? 'INICIO_MES' : 'ATUAL'); setDataPago(ultimoDiaMesAnterior(m)); };
  const alternar = (n: string) => setMarcados(prev => { const s = new Set(prev); if (s.has(n)) s.delete(n); else s.add(n); return s; });

  const totais = useMemo(() => funcionarios.filter(f => marcados.has(f.funcionario_nome))
    .reduce((acc, f) => ({ flash: acc.flash + (f.totalFlash || 0), lote: acc.lote + (f.totalLote || 0) }), { flash: 0, lote: 0 }), [funcionarios, marcados]);

  const registrar = async () => {
    const nomes = funcionarios.filter(f => marcados.has(f.funcionario_nome)).map(f => f.funcionario_nome);
    if (nomes.length === 0 || !dataPago) return;
    const mesBR = mes.split('-').reverse().join('/');
    const dataBR = dataPago.split('-').reverse().join('/');
    const repetidos = nomes.filter(n => jaGerados[n]);
    if (!(await confirmar(`REGISTRAR como já pagos em ${dataBR} os benefícios de ${mesBR} de ${nomes.length} funcionário(s) da ${nomeEmpresa}?\n\n` +
      `Nenhum arquivo Flash será baixado e nada vai para o lote — só fica o histórico, marcado como pago.\n\n` +
      `⚡ Cartão Flash: ${BRL(totais.flash)}\n🏦 Transferência: ${BRL(totais.lote)}` +
      (repetidos.length ? `\n\n⚠ ${repetidos.length} já tinham benefício gerado neste mês: ${repetidos.join(', ')}` : '')))) return;

    setGravando(true); setErro(null);
    const res = await gerarBeneficioAction({ mesReferencia: mes, nomes, base, jaPagoEm: dataPago, empresaId, usuarioNome: usuarioAtual }, accessToken);
    setGravando(false);
    if (!res.ok) { setErro(res.erro || 'Não foi possível registrar.'); return; }
    onRegistrado(mes);
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={onFechar}>
      <div className="bg-surface rounded-xl shadow-xl max-w-3xl w-full max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-5 border-b border-line">
          <div className="flex justify-between items-start gap-3">
            <div>
              <h2 className="text-base font-semibold text-title"><Icone emoji="📝" /> Registrar mês pago por fora</h2>
              <p className="text-xs text-muted mt-1">Para uma competência que já foi paga fora do sistema. Grava só o histórico, já como pago — <strong>não baixa arquivo Flash e não vai para o lote</strong>.</p>
            </div>
            <button onClick={onFechar} className="text-[11px] font-bold bg-surface-muted px-3 py-1.5 rounded-lg shrink-0">Fechar</button>
          </div>
          <div className="flex flex-wrap items-end gap-3 mt-4">
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Competência</label>
              <input type="month" value={mes} onChange={e => trocarMes(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Valores</label>
              <select value={base} onChange={e => setBase(e.target.value as Base)} className="text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value="INICIO_MES">Cadastro em 01/{mes.slice(5)}</option>
                <option value="ATUAL">Cadastro atual</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Pago em</label>
              <input type="date" value={dataPago} onChange={e => setDataPago(e.target.value)} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </div>
          </div>
        </div>

        <div className="overflow-auto p-5 flex-1">
          {carregando ? (
            <p className="text-center py-10 text-subtle font-semibold ">Calculando...</p>
          ) : erro && funcionarios.length === 0 ? (
            <p className="text-center py-10 text-red-600 font-semibold">{erro}</p>
          ) : funcionarios.length === 0 ? (
            <p className="text-center py-10 text-subtle font-semibold ">Nenhum benefício cadastrado para este mês.</p>
          ) : (
            <table className={tab.tabela}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={`${tab.th} text-left w-8`}>
                    <input type="checkbox" checked={marcados.size === funcionarios.length}
                      onChange={e => setMarcados(e.target.checked ? new Set(funcionarios.map(f => f.funcionario_nome)) : new Set())} className="w-4 h-4" />
                  </th>
                  <th className={`${tab.th} text-left`}>Funcionário</th>
                  <th className={`${tab.th} text-right text-[#E85A28]`}><Icone emoji="⚡" /> Flash</th>
                  <th className={`${tab.th} text-right text-emerald-700`}><Icone emoji="🏦" /> Lote</th>
                  <th className={`${tab.th} text-right text-indigo-700`}>Total</th>
                </tr>
              </thead>
              <tbody>
                {funcionarios.map((f, idx) => {
                  const marcado = marcados.has(f.funcionario_nome);
                  const jg = jaGerados[f.funcionario_nome];
                  return (
                    <tr key={f.funcionario_nome} onClick={() => alternar(f.funcionario_nome)}
                      className={`cursor-pointer border-b border-line ${idx % 2 ? 'bg-surface-alt' : 'bg-surface'} ${marcado ? '' : 'opacity-40'}`}>
                      <td className="px-3 py-2" onClick={e => e.stopPropagation()}>
                        <input type="checkbox" checked={marcado} onChange={() => alternar(f.funcionario_nome)} className="w-4 h-4" />
                      </td>
                      <td className="px-3 py-2 font-bold text-title">
                        {f.funcionario_nome}
                        {jg && (
                          <span className="ml-2 text-[11px] font-semibold bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded ">
                            {jg.pagoEm ? `já registrado pago ${jg.pagoEm.split('-').reverse().join('/')}` : `já gerado ${new Date(jg.em).toLocaleDateString('pt-BR')}`}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-[#E85A28] font-semibold">{f.totalFlash ? BRL(f.totalFlash) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-700 font-semibold">{f.totalLote ? BRL(f.totalLote) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-indigo-700 font-bold">{BRL(f.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex flex-wrap justify-between items-center gap-3 p-5 border-t border-line">
          <p className="text-[11px] font-semibold text-muted">
            {marcados.size} selecionado(s) · <Icone emoji="⚡" /> {BRL(totais.flash)} · <Icone emoji="🏦" /> {BRL(totais.lote)} · <span className="text-indigo-700 font-bold">{BRL(totais.flash + totais.lote)}</span>
          </p>
          {erro && funcionarios.length > 0 && <p className="text-xs text-red-600 font-semibold w-full">{erro}</p>}
          <button onClick={registrar} disabled={gravando || carregando || marcados.size === 0 || !dataPago}
            className={botaoCls('alerta', 'sm')}>
            {gravando ? <><Icone emoji="⏳" /> Registrando...</> : <><Icone emoji="📝" />{` Registrar como pago (${marcados.size})`}</>}
          </button>
        </div>
      </div>
    </div>
  );
}
