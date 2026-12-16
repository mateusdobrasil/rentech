"use client";
// app/admin/rh/holerite/PensaoAlimenticia.tsx
// Quadro "⚖️ Pensão Alimentícia" da aba Bônus e Descontos (pedido do usuário,
// 2026-12-05). Controlado pela página: a lista é salva junto com os bônus e
// descontos (botão Salvar da aba). Cálculo em app/lib/pensaoAlimenticia.ts.
import InputMoeda from './InputMoeda';
import { formatarMoeda } from '../../../lib/formatadores';
import {
  pensoesDoHolerite, pensaoAtivaNoMes, ROTULO_BASE_PENSAO,
  type BasePensao, type TipoValorPensao,
} from '../../../lib/pensaoAlimenticia';
import { botaoCls } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

export interface PensaoForm {
  id?: number;
  descricao: string;
  tipo_valor: TipoValorPensao;
  valor: number;
  percentual: number;
  base_percentual: BasePensao;
  incide_13: boolean;
  incide_ferias: boolean;
  mes_inicio: string;
  mes_fim: string | null;
  beneficiario_nome: string;
  beneficiario_cpf: string;
  beneficiario_celular: string;
  tipo_pagamento: 'PIX' | 'TRANSFERÊNCIA';
  pix_tipo: string;
  pix_chave: string;
  banco_codigo: string;
  banco_agencia: string;
  banco_conta: string;
  banco_tipo: string;
  observacao: string;
  // Usa o valor lido no documento da contabilidade de cada pagamento
  // (contabil = valores lidos, preenchidos pelo servidor; não é salvo).
  usar_valor_contabilidade: boolean;
  contabil?: Record<string, number> | null;
}

export interface OpPensaoResumo {
  numero_op: number; status: string; pago_em: string | null; total_geral: number;
  data_vencimento: string | null; pensao_id: number; pensao_referencia: string;
}

// Linha do banco → formulário
export const pensaoDoBanco = (p: any): PensaoForm => ({
  id: p.id, descricao: p.descricao || '', tipo_valor: p.tipo_valor === 'VALOR' ? 'VALOR' : 'PERCENTUAL',
  valor: Number(p.valor) || 0, percentual: Number(p.percentual) || 0,
  base_percentual: (p.base_percentual || 'SALARIO') as BasePensao,
  incide_13: p.incide_13 !== false, incide_ferias: p.incide_ferias !== false,
  mes_inicio: p.mes_inicio || '', mes_fim: p.mes_fim || null,
  beneficiario_nome: p.beneficiario_nome || '', beneficiario_cpf: p.beneficiario_cpf || '', beneficiario_celular: p.beneficiario_celular || '',
  tipo_pagamento: p.tipo_pagamento === 'TRANSFERÊNCIA' ? 'TRANSFERÊNCIA' : 'PIX',
  pix_tipo: p.pix_tipo || 'CPF/CNPJ', pix_chave: p.pix_chave || '',
  banco_codigo: p.banco_codigo || '', banco_agencia: p.banco_agencia || '', banco_conta: p.banco_conta || '', banco_tipo: p.banco_tipo || 'CORRENTE',
  observacao: p.observacao || '',
  usar_valor_contabilidade: !!p.usar_valor_contabilidade,
  contabil: p.contabil || null,
});

const novaPensao = (mesReferencia: string): PensaoForm => ({
  descricao: '', tipo_valor: 'PERCENTUAL', valor: 0, percentual: 0, base_percentual: 'SALARIO',
  incide_13: true, incide_ferias: true, mes_inicio: mesReferencia, mes_fim: null,
  beneficiario_nome: '', beneficiario_cpf: '', beneficiario_celular: '',
  tipo_pagamento: 'PIX', pix_tipo: 'CPF/CNPJ', pix_chave: '',
  banco_codigo: '', banco_agencia: '', banco_conta: '', banco_tipo: 'CORRENTE', observacao: '',
  usar_valor_contabilidade: false,
});

const mesBR = (m: string | null) => m ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : '';
const dataBR = (d: string | null) => d ? d.split('-').reverse().join('/') : '';
const rotuloReferencia = (ref: string) => {
  let m = /^13-(\d{4})-P(\d)$/.exec(ref);
  if (m) return `13º ${m[1]} — ${m[2]}ª parc.`;
  m = /^FERIAS-(\d+)$/.exec(ref);
  if (m) return 'Férias';
  return `Folha ${mesBR(ref)}`;
};
const mascaraCpf = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 11);
  return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
};
const mascaraCelular = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 10) return d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2');
  return d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
};

const inp = 'w-full p-1.5 border border-gray-200 rounded text-xs disabled:bg-gray-200 disabled:text-gray-500';
const lbl = 'text-[12px] font-medium text-gray-500 block mb-0.5';

export default function QuadroPensaoAlimenticia({
  pensoes, onChange, ops, mesReferencia, bases, soDocumental, semTabela, conferencia,
}: {
  pensoes: PensaoForm[];
  onChange: (p: PensaoForm[]) => void;
  ops: OpPensaoResumo[];
  mesReferencia: string;
  // Bases do mês aberto (do motor da folha) para mostrar o valor de cada pensão.
  bases: Record<BasePensao, number> | null;
  soDocumental: boolean;
  semTabela: boolean;
  // Conferência com a contabilidade (ConferenciaPensaoContabil), no fim do quadro.
  conferencia?: React.ReactNode;
}) {
  const alterar = (idx: number, campos: Partial<PensaoForm>) => onChange(pensoes.map((p, i) => i === idx ? { ...p, ...campos } : p));
  const remover = (idx: number) => onChange(pensoes.filter((_, i) => i !== idx));

  return (
    <div className="bg-white p-5 rounded-xl shadow-sm border border-purple-200">
      <div className="flex justify-between items-center border-b border-purple-100 pb-2 mb-3">
        <h3 className="font-bold text-purple-700"><Icone emoji="⚖️" /> Pensão Alimentícia</h3>
        <button onClick={() => onChange([...pensoes, novaPensao(mesReferencia)])} disabled={semTabela}
          className="text-[11px] bg-purple-100 text-purple-700 font-bold px-3 py-1.5 rounded disabled:opacity-50">+ Adicionar</button>
      </div>
      <p className="text-[11px] font-semibold text-purple-800 bg-purple-50 border border-purple-200 rounded-lg px-3 py-2 mb-3 leading-relaxed">
        <Icone emoji="ℹ️" /> Desconta no holerite do mês e, ao fechar a folha, gera uma OP para o beneficiário com vencimento no 5º dia útil (mesma data do pagamento).
        Em percentual, pode descontar também no 13º e nas férias (Via Empresa), gerando a OP de cada pagamento.
      </p>
      {semTabela && <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 mb-3"><Icone emoji="⚠" /> Rode o SQL .sql/Pendentes/folha_pensao_alimenticia.sql para cadastrar pensão.</p>}
      {soDocumental && pensoes.length > 0 && (
        <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 mb-3"><Icone emoji="⚠" /> Contrato só documental: quem desconta a pensão é a contabilidade, no holerite dela. Ao fechar a folha, a OP do beneficiário sai com o valor lido nesse holerite (veja a conferência abaixo).</p>
      )}

      <div className="space-y-3">
        {pensoes.map((p, idx) => {
          const encerrada = !!p.mes_fim && p.mes_fim < mesReferencia;
          const ativa = pensaoAtivaNoMes(p, mesReferencia);
          const linhaMes = bases && ativa && !soDocumental ? pensoesDoHolerite([{ ...p, id: p.id }], mesReferencia, bases)[0] : null;
          const opsDela = p.id ? ops.filter(o => o.pensao_id === p.id) : [];
          return (
            <div key={p.id ?? `nova-${idx}`} className={`p-3 border rounded-lg relative group ${encerrada ? 'bg-gray-100 border-gray-200' : 'bg-purple-50/30 border-purple-100'}`}>
              <button onClick={() => remover(idx)} title={opsDela.length ? 'Já gerou OP: use a competência final para encerrar' : 'Excluir'}
                className={`${botaoCls('perigo', 'md')} w-5`}>X</button>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <div className="col-span-2 md:col-span-4 flex items-center gap-2">
                  <input type="text" placeholder="Descrição (ex.: PENSÃO — FILHOS / PROCESSO Nº)" value={p.descricao} onChange={e => alterar(idx, { descricao: e.target.value })} className={`${inp} uppercase`} />
                  {encerrada && <span className="text-[11px] bg-gray-300 text-gray-600 px-2 py-0.5 rounded font-semibold whitespace-nowrap"><Icone emoji="⏹" /> Encerrada</span>}
                </div>

                <div>
                  <label className={lbl}>Tipo</label>
                  <select value={p.tipo_valor} onChange={e => alterar(idx, { tipo_valor: e.target.value as TipoValorPensao })} className={`${inp} bg-white`}>
                    <option value="PERCENTUAL">Percentual</option>
                    <option value="VALOR">Valor fixo</option>
                  </select>
                </div>
                {p.tipo_valor === 'VALOR' ? (
                  <div>
                    <label className={lbl}>Valor mensal</label>
                    <InputMoeda value={p.valor} onChange={v => alterar(idx, { valor: v })} className={`${inp} text-purple-700 font-semibold`} />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className={lbl}>Percentual (%)</label>
                      <input type="number" min={0} max={100} step={0.01} value={p.percentual || ''} onChange={e => alterar(idx, { percentual: Number(e.target.value) })} className={`${inp} text-purple-700 font-semibold`} />
                    </div>
                    <div className="col-span-2">
                      <label className={lbl}>Sobre</label>
                      <select value={p.base_percentual} onChange={e => alterar(idx, { base_percentual: e.target.value as BasePensao })} className={`${inp} bg-white`}>
                        {(Object.keys(ROTULO_BASE_PENSAO) as BasePensao[]).map(b => <option key={b} value={b}>{ROTULO_BASE_PENSAO[b]}</option>)}
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label className={lbl}>Competência inicial</label>
                  <input type="month" value={p.mes_inicio} onChange={e => alterar(idx, { mes_inicio: e.target.value })} className={inp} />
                </div>
                <div>
                  <label className={lbl}>Competência final (opcional)</label>
                  <div className="flex gap-1">
                    <input type="month" value={p.mes_fim || ''} min={p.mes_inicio || undefined} onChange={e => alterar(idx, { mes_fim: e.target.value || null })} className={inp} />
                    {p.mes_fim && <button onClick={() => alterar(idx, { mes_fim: null })} title="Sem fim" className="text-[11px] font-bold text-gray-500 px-1">✕</button>}
                  </div>
                </div>
                <div className="col-span-2 md:col-span-4">
                  <label className="flex items-start gap-1.5 text-[12px] font-medium text-gray-600 cursor-pointer">
                    <input type="checkbox" className="mt-0.5" checked={p.usar_valor_contabilidade}
                      onChange={e => alterar(idx, { usar_valor_contabilidade: e.target.checked, ...(e.target.checked ? { incide_13: true, incide_ferias: true } : {}) })} />
                    <span>
                      Usar o valor descontado pela contabilidade
                      <span className="block text-[11px] font-medium normal-case text-gray-500">
                        Em cada pagamento (holerite, 13º e férias), o desconto e a OP usam a pensão lida no documento da contabilidade. Sem o documento importado, vale o {p.tipo_valor === 'PERCENTUAL' ? 'percentual' : 'valor fixo'} acima.
                      </span>
                    </span>
                  </label>
                </div>
                {p.tipo_valor === 'PERCENTUAL' || p.usar_valor_contabilidade ? (
                  <div className="col-span-2 flex items-end gap-4 pb-1">
                    <label className="flex items-center gap-1.5 text-[12px] font-medium text-gray-600 cursor-pointer">
                      <input type="checkbox" checked={p.incide_13} onChange={e => alterar(idx, { incide_13: e.target.checked })} /> Desconta no 13º
                    </label>
                    <label className="flex items-center gap-1.5 text-[12px] font-medium text-gray-600 cursor-pointer">
                      <input type="checkbox" checked={p.incide_ferias} onChange={e => alterar(idx, { incide_ferias: e.target.checked })} /> Desconta nas férias
                    </label>
                  </div>
                ) : (
                  <div className="col-span-2 flex items-end pb-1"><span className="text-[12px] font-medium text-gray-400">Valor fixo: só no holerite mensal (13º e férias só em percentual)</span></div>
                )}

                <div className="col-span-2 md:col-span-4 border-t border-purple-100 pt-2 mt-1">
                  <span className="text-[11px] font-semibold text-purple-700">Beneficiário (recebe o repasse)</span>
                </div>
                <div className="col-span-2">
                  <label className={lbl}>Nome</label>
                  <input type="text" value={p.beneficiario_nome} onChange={e => alterar(idx, { beneficiario_nome: e.target.value })} className={`${inp} uppercase`} />
                </div>
                <div>
                  <label className={lbl}>CPF</label>
                  <input type="text" inputMode="numeric" value={mascaraCpf(p.beneficiario_cpf)} onChange={e => alterar(idx, { beneficiario_cpf: e.target.value.replace(/\D/g, '') })} className={inp} />
                </div>
                <div>
                  <label className={lbl}>Celular</label>
                  <input type="text" inputMode="numeric" value={mascaraCelular(p.beneficiario_celular)} onChange={e => alterar(idx, { beneficiario_celular: e.target.value.replace(/\D/g, '') })} className={inp} />
                </div>
                <div>
                  <label className={lbl}>Pagamento</label>
                  <select value={p.tipo_pagamento} onChange={e => alterar(idx, { tipo_pagamento: e.target.value as PensaoForm['tipo_pagamento'] })} className={`${inp} bg-white`}>
                    <option value="PIX">PIX</option>
                    <option value="TRANSFERÊNCIA">Transferência (TED)</option>
                  </select>
                </div>
                {p.tipo_pagamento === 'PIX' ? (
                  <>
                    <div>
                      <label className={lbl}>Tipo da chave</label>
                      <select value={p.pix_tipo} onChange={e => alterar(idx, { pix_tipo: e.target.value })} className={`${inp} bg-white`}>
                        <option value="CPF/CNPJ">CPF / CNPJ</option>
                        <option value="CELULAR">Celular</option>
                        <option value="EMAIL">E-mail</option>
                        <option value="ALEATÓRIO">Aleatória</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className={lbl}>Chave Pix</label>
                      <input type="text" value={p.pix_chave} onChange={e => alterar(idx, { pix_chave: e.target.value })} className={inp} />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className={lbl}>Banco (código)</label>
                      <input type="text" inputMode="numeric" placeholder="341" value={p.banco_codigo} onChange={e => alterar(idx, { banco_codigo: e.target.value.replace(/\D/g, '').slice(0, 3) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Agência</label>
                      <input type="text" inputMode="numeric" value={p.banco_agencia} onChange={e => alterar(idx, { banco_agencia: e.target.value.replace(/\D/g, '').slice(0, 5) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Conta (com dígito)</label>
                      <input type="text" value={p.banco_conta} onChange={e => alterar(idx, { banco_conta: e.target.value })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Tipo de conta</label>
                      <select value={p.banco_tipo} onChange={e => alterar(idx, { banco_tipo: e.target.value })} className={`${inp} bg-white`}>
                        <option value="CORRENTE">Corrente</option>
                        <option value="POUPANCA">Poupança</option>
                      </select>
                    </div>
                  </>
                )}
                <div className="col-span-2 md:col-span-4">
                  <label className={lbl}>Observação (ex.: nº do processo, vara)</label>
                  <input type="text" value={p.observacao} onChange={e => alterar(idx, { observacao: e.target.value })} className={inp} />
                </div>

                <div className="col-span-2 md:col-span-4 bg-purple-50 border border-purple-200 rounded-lg px-2 py-1.5">
                  {soDocumental ? (
                    <p className="text-[11px] font-semibold text-amber-700 ">Contrato só documental: desconto no holerite da contabilidade</p>
                  ) : linhaMes ? (
                    <p className="text-[11px] font-semibold text-purple-800 leading-tight">
                      <Icone emoji="💸" /> Desconto em {mesBR(mesReferencia)}: {formatarMoeda(linhaMes.valor)} <span className="font-semibold text-purple-600 normal-case">({linhaMes.formula})</span>
                    </p>
                  ) : (
                    <p className="text-[12px] font-medium text-gray-500">{ativa ? 'Sem valor neste mês (base zerada)' : `Fora da vigência em ${mesBR(mesReferencia)}`}</p>
                  )}
                  {!p.id && <p className="text-[11px] font-semibold text-purple-600 mt-0.5">Salve para valer no fechamento</p>}
                  {opsDela.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {opsDela.slice(0, 8).map(o => (
                        <span key={o.numero_op} title={`Vencimento ${dataBR(o.data_vencimento)}`}
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded ${o.status === 'PAGO' || o.pago_em ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : o.status === 'REPROVADA' ? 'bg-gray-200 text-gray-500 line-through' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>
                          OP #{o.numero_op} · {rotuloReferencia(o.pensao_referencia)} · {formatarMoeda(Number(o.total_geral))} · {o.status === 'PENDENTE' && o.pago_em ? 'NO BANCO' : o.status}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {pensoes.length === 0 && <p className="text-[12px] text-gray-400 font-medium text-center py-2">Nenhuma pensão alimentícia cadastrada</p>}
      </div>
      {pensoes.some(p => p.id) && conferencia}
    </div>
  );
}
