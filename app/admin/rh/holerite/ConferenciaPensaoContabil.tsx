"use client";
// app/admin/rh/holerite/ConferenciaPensaoContabil.tsx
// Conferência da pensão com a contabilidade (pedido do usuário, 2026-12-07),
// dentro do quadro ⚖️: para cada holerite mensal, 13º (P1/P2) e recibo de
// férias importados, quanto a contabilidade descontou de pensão (lido do PDF)
// × o nosso pagamento fechado — ou × a OP, quando quem paga é a contabilidade
// (contrato só documental; 13º/férias Via Contabilidade). Servidor em
// app/lib/pensaoContabil.ts.
import { formatarMoeda } from '../../../lib/formatadores';
import { tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

export interface LinhaConferenciaPensaoUI {
  chave: string;
  tipo: 'HOLERITE_MENSAL' | 'DECIMO_TERCEIRO' | 'FERIAS';
  mesReferencia: string;
  rotulo: string;
  via: 'EMPRESA' | 'CONTABILIDADE' | 'NENHUMA';
  leitura: { lido: boolean; erro: string | null; total: number | null; itens: { descricao: string; valor: number; referencia: number | null }[]; inss: number | null };
  pensaoAtiva: boolean;
  nosso: number | null;
  nossoDetalhe: string[];
  opTotal: number | null;
  opNumeros: number[];
  diferenca: number | null;
  podeGerarOp: boolean;
}

const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%`;

export default function ConferenciaPensaoContabil({ linhas, carregando, msgSql, ocupado, onReler, onGerarOp }: {
  linhas: LinhaConferenciaPensaoUI[];
  carregando: boolean;
  msgSql: string | null;
  ocupado: string | null;                       // chave da linha em ação
  onReler: (l: LinhaConferenciaPensaoUI) => void;
  onGerarOp: (l: LinhaConferenciaPensaoUI) => void;
}) {
  return (
    <div className="mt-4 border-t border-purple-100 pt-3">
      <h4 className="text-[11px] font-bold text-purple-700 mb-1"><Icone emoji="🔍" /> Conferência com a contabilidade</h4>
      <p className="text-[12px] font-medium text-gray-500 mb-2 leading-relaxed">
        Pensão lida nos PDFs importados (holerite mensal, 13º e recibo de férias) × o nosso pagamento. Quem recebe pela nossa folha tem o desconto aqui e a OP sai com o nosso valor;
        quando quem paga é a contabilidade, ela desconta e a OP sai com o valor lido.
      </p>
      {msgSql && <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 mb-2"><Icone emoji="⚠" /> {msgSql}</p>}
      {carregando && <p className="text-[11px] font-semibold text-purple-500 animate-pulse">Lendo os documentos da contabilidade…</p>}
      {!carregando && !msgSql && linhas.length === 0 && (
        <p className="text-[12px] font-medium text-gray-400">Nenhum documento da contabilidade com pensão para conferir.</p>
      )}
      {linhas.length > 0 && (
        <div className="overflow-x-auto">
          <table className={tab.tabela}>
            <thead>
              <tr className={tab.cabecalho}>
                <th className={`${tab.th} text-left pr-2`}>Pagamento</th>
                <th className={`${tab.th} text-right`}>Contabilidade</th>
                <th className={`${tab.th} text-right`}>Nosso / OP</th>
                <th className={`${tab.th} text-right`}>Diferença</th>
                <th className={`${tab.th} pl-2`}></th>
              </tr>
            </thead>
            <tbody>
              {linhas.map(l => {
                const lt = l.leitura;
                const contab = lt.erro ? <span className="text-red-600 font-semibold" title={lt.erro}>não lido</span>
                  : lt.total == null ? <span className="text-gray-400">—</span>
                  : (
                    <span title={lt.itens.map(i => `${i.descricao}: ${formatarMoeda(i.valor)}`).join('\n') || 'Sem linha de pensão'}>
                      <b className="text-purple-800">{formatarMoeda(lt.total)}</b>
                      {lt.itens.length === 1 && lt.itens[0].referencia ? <span className="text-gray-500"> ({pct(lt.itens[0].referencia)})</span> : null}
                      {lt.inss != null && <span className="block text-[11px] text-gray-400">INSS {formatarMoeda(lt.inss)}</span>}
                    </span>
                  );
                const nosso = l.via === 'CONTABILIDADE'
                  ? (l.opTotal != null
                    ? <span>OP {l.opNumeros.map(n => `#${n}`).join(', ')}: <b>{formatarMoeda(l.opTotal)}</b></span>
                    : <span className="text-gray-400">sem OP</span>)
                  : l.nosso != null
                    ? <span title={l.nossoDetalhe.join('\n')}><b>{formatarMoeda(l.nosso)}</b>{l.opTotal != null && <span className="block text-[11px] text-gray-400">OP {l.opNumeros.map(n => `#${n}`).join(', ')}</span>}</span>
                    : <span className="text-gray-400">{l.via === 'NENHUMA' ? 'não pago aqui' : 'não fechado'}</span>;
                const dif = l.diferenca;
                return (
                  <tr key={l.chave} className="border-b border-purple-50 align-top">
                    <td className="py-1.5 pr-2">
                      <span className="font-semibold text-gray-700 ">{l.rotulo}</span>
                      <span className={`ml-1 text-[11px] font-semibold px-1.5 py-0.5 rounded ${l.via === 'CONTABILIDADE' ? 'bg-sky-50 text-sky-700 ring-sky-200' : l.via === 'EMPRESA' ? 'bg-purple-50 text-purple-700 ring-purple-200' : 'bg-gray-50 text-gray-500 ring-gray-200'}`}>
                        {l.via === 'CONTABILIDADE' ? 'Contabilidade paga' : l.via === 'EMPRESA' ? 'Nossa folha' : 'Fora daqui'}
                      </span>
                      {!l.pensaoAtiva && <span className="block text-[12px] font-medium text-gray-400">pensão cadastrada fora da vigência</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right">{contab}</td>
                    <td className="py-1.5 px-2 text-right">{nosso}</td>
                    <td className="py-1.5 px-2 text-right font-bold">
                      {dif == null ? <span className="text-gray-300">—</span>
                        : Math.abs(dif) < 0.01 ? <span className="text-emerald-600">✓ bate</span>
                        : <span className="text-red-600" title="Contabilidade − nosso"><Icone emoji="⚠" /> {dif > 0 ? '+' : '−'}{formatarMoeda(Math.abs(dif))}</span>}
                    </td>
                    <td className="py-1.5 pl-2 text-right whitespace-nowrap">
                      {l.podeGerarOp && (
                        <button onClick={() => onGerarOp(l)} disabled={!!ocupado}
                          className="text-[11px] font-bold bg-purple-600 text-white px-2 py-1 rounded mr-1 disabled:opacity-50">
                          {ocupado === l.chave ? '…' : 'Gerar OP'}
                        </button>
                      )}
                      <button onClick={() => onReler(l)} disabled={!!ocupado} title="Ler de novo o PDF da contabilidade"
                        className="text-[11px] font-bold bg-purple-100 text-purple-700 px-2 py-1 rounded disabled:opacity-50">
                        {ocupado === l.chave ? '…' : '↻ Reler'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
