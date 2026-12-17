"use client";

// Painel "Sublocação" do editor da OS (2026-11-20): o que esta OS pegou com
// parceiros, o custo e a margem (preço da OS dos itens sublocados × custo).
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { margemOsAction } from '../../sublocacoes/actions';
import { formatarMoeda } from '../../../../lib/formatadores';
import { botaoCls, tab } from '../../../../components/ui/erp';
import { Icone } from '../../../../components/ui/Icone';

const STATUS: Record<string, string> = { SOLICITADO: 'bg-amber-50 text-amber-700 ring-amber-200', CONFIRMADO: 'bg-blue-50 text-blue-700 ring-blue-200', ENCERRADO: 'bg-gray-200 text-gray-600' };
const ROTULO: Record<string, string> = { SOLICITADO: 'solicitada', CONFIRMADO: 'confirmada', ENCERRADO: 'encerrada' };
const SIT_FIN: Record<string, string> = { CORRECAO: 'text-red-600', SEM_OP: 'text-red-600', AGUARDANDO_COBRANCA: 'text-amber-700', CONFERIDA: 'text-blue-700', PAGA: 'text-emerald-700' };

export default function PainelSublocacoes({ fichaId, accessToken, versao, podeSublocar, onSublocar }: {
  fichaId: number; accessToken: string; versao: number; podeSublocar: boolean; onSublocar: () => void;
}) {
  const router = useRouter();
  const [m, setM] = useState<any>(null);

  useEffect(() => {
    let vivo = true;
    margemOsAction(fichaId, accessToken).then(r => { if (vivo) setM(r.ok ? r.info : { sublocacoes: [] }); });
    return () => { vivo = false; };
  }, [fichaId, accessToken, versao]);

  if (!m || (!m.sublocacoes.length && !podeSublocar)) return null;
  return (
    <div className="bg-white p-6 rounded-xl border border-line shadow-sm">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-navy"><Icone emoji="🤝" /> Sublocação</h2>
          <p className="text-xs text-gray-500 mt-1">Equipamento pego com parceiros para esta OS. Confirmada, a quantidade deixa de pesar no nosso estoque.</p>
        </div>
        {podeSublocar && <button onClick={onSublocar} className={botaoCls('secundario', 'sm')}>+ Sublocar</button>}
      </div>
      {m.sublocacoes.length > 0 && (
        <div className="overflow-x-auto mt-4">
          <table className={tab.tabela}>
            <thead><tr className={tab.cabecalho}>
              <th className={tab.th}>Sublocação</th><th className={tab.th}>Parceiro / itens</th><th className={`${tab.th} text-right`}>Receita na OS</th><th className={`${tab.th} text-right`}>Custo</th><th className={`${tab.th} text-right`}>Margem</th>
            </tr></thead>
            <tbody>
              {m.sublocacoes.map((s: any) => (
                <tr key={s.id} onClick={() => router.push(`/admin/locacoes/sublocacoes/${s.id}`)} className="border-b border-surface-muted hover:bg-surface-alt cursor-pointer">
                  <td className="px-3 py-2 whitespace-nowrap"><strong>{s.numero}</strong> <span className={`ml-1 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS[s.status] || ''}`}>{ROTULO[s.status] || s.status}</span></td>
                  <td className="px-3 py-2"><p className="font-semibold">{s.fornecedor}</p><p className="text-[11px] text-gray-500">{s.itens}</p>
                    {s.financeiro && SIT_FIN[s.financeiro.codigo] && <p className={`text-[11px] font-semibold ${SIT_FIN[s.financeiro.codigo]}`}>💳 {s.financeiro.rotulo}</p>}
                    {s.correcao && <p className="text-[11px] text-red-600">↩ {s.correcao}</p>}</td>
                  <td className="px-3 py-2 text-right">{formatarMoeda(s.receita)}</td>
                  <td className="px-3 py-2 text-right">{formatarMoeda(s.custo)}</td>
                  <td className={`p-2 text-right font-bold ${s.margem < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{formatarMoeda(s.margem)}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className="px-3 py-2" colSpan={2}>Total</td><td className="px-3 py-2 text-right">{formatarMoeda(m.receita)}</td><td className="px-3 py-2 text-right">{formatarMoeda(m.custo)}</td>
                <td className={`p-2 text-right ${m.margem < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{formatarMoeda(m.margem)}{m.receita > 0 ? ` (${Math.round((m.margem / m.receita) * 100)}%)` : ''}</td>
              </tr>
            </tbody>
          </table>
          <p className="text-[11px] text-gray-400 mt-2">Receita = preço unitário do equipamento nesta OS × quantidade sublocada. Custo = equipamentos + frete + avarias cobradas pelo parceiro.</p>
          {m.bv?.pendente && <p className="text-[11px] font-semibold text-red-700 bg-red-50 rounded-lg px-3 py-2 mt-2"><Icone emoji="🔒" /> BV desta OS bloqueado até o Financeiro conferir a sublocação — {m.bv.motivo}</p>}
          {m.bv && !m.bv.pendente && m.custo > 0 && <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2 mt-2"><Icone emoji="🔓" /> Sublocação conferida pelo Financeiro{m.bv.liberadaEm ? ` em ${m.bv.liberadaEm.split('-').reverse().join('/')}` : ''}: não trava o BV desta OS.</p>}
          {m.custo > 0 && <p className="text-[11px] font-semibold text-violet-700 bg-violet-50 rounded-lg px-3 py-2 mt-2"><Icone emoji="🤝" /> Consta sublocação nesta ficha: a comissão do vendedor é sobre o valor cobrado menos o custo da sublocação ({formatarMoeda(m.custo)}).</p>}
        </div>
      )}
    </div>
  );
}
