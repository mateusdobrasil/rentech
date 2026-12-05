"use client";

// Aba "📜 Convenção Coletiva" de /admin/rh/parametros (pedido do usuário,
// 2026-12-05): uma convenção por vigência, com os valores que o sistema usa —
// extras mínimos dos Modelos de Contrato, trava do início das férias, VR
// mínimo, piso, adiantamento mínimo, teto do desconto de VT e aviso prévio.
// Regras em app/lib/convencaoColetiva.ts; gravação em actions-convencao.ts.
import { useState } from 'react';
import { salvarConvencaoAction, excluirConvencaoAction } from '../actions/actions-convencao';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { convencaoNaData, type ConvencaoColetiva as Convencao } from '../../../lib/convencaoColetiva';
import { formatarDataBR } from '../../../lib/formatadores';

const BRL = (v: number | null) => v == null ? '—' : 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hojeIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

type Form = Record<string, any>;

const formVazio = (base?: Convencao | null): Form => {
  // Nova convenção: parte da última (só muda vigência e nome).
  if (base) {
    const ini = new Date(base.vigencia_fim + 'T12:00:00'); ini.setDate(ini.getDate() + 1);
    const inicio = ini.toISOString().slice(0, 10);
    const fim = new Date(ini); fim.setFullYear(fim.getFullYear() + 1); fim.setDate(fim.getDate() - 1);
    const a1 = inicio.slice(0, 4), a2 = String(Number(a1) + 1);
    return { ...base, id: undefined, nome: `Convenção Coletiva ${a1}/${a2}`, vigencia_inicio: inicio, vigencia_fim: fim.toISOString().slice(0, 10), reajuste_pct: '', observacoes: '' };
  }
  return {
    nome: '', sindicato: '', vigencia_inicio: '', vigencia_fim: '', reajuste_pct: '',
    extra_semana_pct: 60, extra_sabado_pct: 60, extra_dom_fer_pct: 100, ferias_inicio_restrito: true,
    piso_salarial: '', piso_horas_mes: 220, vr_minimo_dia: '', adiantamento_min_pct: '', vt_desconto_max_pct: 6,
    aviso_dias_base: 30, aviso_dias_por_ano: 3, aviso_dias_max: 90, aviso_especial_dias: '', aviso_especial_idade: '', aviso_especial_anos_casa: '',
    observacoes: ''
  };
};

export default function ConvencaoColetiva({ convencoes, accessToken, usuarioAtual, onAlterado }: {
  convencoes: Convencao[]; accessToken: string; usuarioAtual: string; onAlterado: () => void;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const vigente = convencaoNaData(convencoes, hojeIso());

  const campo = (k: string) => (e: any) => setForm(f => ({ ...(f as Form), [k]: e.target.value }));
  const numInput = (k: string, label: string, opts: { step?: string; dica?: string } = {}) => (
    <div>
      <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">{label}</label>
      <input type="number" min="0" step={opts.step || '1'} value={form?.[k] ?? ''} onChange={campo(k)}
        className="w-full p-2.5 border border-gray-300 rounded-lg text-sm font-black text-[#0C1D4D]" />
      {opts.dica && <p className="text-[9px] font-bold text-gray-400 uppercase mt-1">{opts.dica}</p>}
    </div>
  );

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    try {
      const res = await salvarConvencaoAction({ convencao: form, usuarioNome: usuarioAtual }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      toast('Convenção salva.', 'success');
      setForm(null);
      onAlterado();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async (c: Convencao) => {
    if (!(await confirmar({ message: `Excluir "${c.nome}"? As regras do período (travas e avisos) deixam de valer.`, danger: true, confirmLabel: 'Excluir' }))) return;
    const res = await excluirConvencaoAction({ id: c.id, usuarioNome: usuarioAtual }, accessToken);
    if (!res.ok) { toast(res.erro || 'Erro ao excluir.', 'error'); return; }
    toast('Convenção excluída.', 'success');
    if (form?.id === c.id) setForm(null);
    onAlterado();
  };

  return (
    <div className="p-4 md:px-8 pb-8 flex-grow max-w-[1200px] mx-auto w-full flex flex-col lg:flex-row gap-6">
      {/* LISTA */}
      <aside className="w-full lg:w-1/3 flex-shrink-0 space-y-4">
        <div className="bg-[#0C1D4D] p-5 rounded-2xl shadow-md text-white">
          <h2 className="font-black uppercase tracking-wider mb-2">Convenções Coletivas</h2>
          <p className="text-xs text-blue-200 mb-4">Uma por vigência. O sistema usa a convenção que vale na data de cada fato (agendamento, rescisão…).</p>
          <button onClick={() => setForm(formVazio(convencoes[0] || null))} className="w-full bg-blue-500 hover:bg-blue-400 text-white font-black uppercase tracking-widest text-xs py-3 rounded-xl transition-all shadow-sm">
            + NOVA CONVENÇÃO
          </button>
        </div>
        <div className="bg-white rounded-2xl shadow-sm border border-[#E2E8F0] overflow-hidden">
          {convencoes.length === 0 && <p className="p-6 text-center text-xs font-bold text-gray-400 uppercase">Nenhuma convenção cadastrada.</p>}
          {convencoes.map(c => (
            <div key={c.id} className={`p-4 border-b border-[#E2E8F0] hover:bg-gray-50 flex justify-between items-center gap-2 ${form?.id === c.id ? 'bg-blue-50' : ''}`}>
              <button onClick={() => setForm({ ...c })} className="text-left w-full">
                <span className="font-black text-[#0C1D4D] uppercase text-sm block">{c.nome}</span>
                <span className="text-[10px] font-bold text-gray-500 block">{formatarDataBR(c.vigencia_inicio)} a {formatarDataBR(c.vigencia_fim)}</span>
                {vigente?.id === c.id && <span className="text-[9px] font-black px-2 py-0.5 rounded uppercase inline-block mt-1 bg-emerald-100 text-emerald-700">✔ Vigente</span>}
              </button>
              <button onClick={() => excluir(c)} className="text-red-500 font-bold text-xs hover:bg-red-50 px-2 py-1 rounded">X</button>
            </div>
          ))}
        </div>
      </aside>

      {/* EDITOR / RESUMO */}
      <main className="flex-grow bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-[#E2E8F0] h-fit">
        {!form ? (
          vigente ? (
            <div className="space-y-4">
              <h2 className="text-xl font-black text-[#0C1D4D] uppercase tracking-wider border-b-2 border-[#E2E8F0] pb-4">Vigente: {vigente.nome}</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200"><b className="text-[10px] uppercase text-gray-500 block">Horas extras (mínimo)</b>Semana {vigente.extra_semana_pct}% · Sábado {vigente.extra_sabado_pct}% · Dom/feriado {vigente.extra_dom_fer_pct}%</div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200"><b className="text-[10px] uppercase text-gray-500 block">Início das férias</b>{vigente.ferias_inicio_restrito ? 'Não pode começar sexta, sábado, domingo ou feriado (salvo dia normal de trabalho)' : 'Sem restrição'}</div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200"><b className="text-[10px] uppercase text-gray-500 block">Piso salarial</b>{BRL(vigente.piso_salarial)}{vigente.piso_horas_mes ? ` (${vigente.piso_horas_mes}h)` : ''}</div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200"><b className="text-[10px] uppercase text-gray-500 block">VR mínimo por dia</b>{BRL(vigente.vr_minimo_dia)}</div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200"><b className="text-[10px] uppercase text-gray-500 block">Adiantamento / VT</b>Adiantamento ≥ {vigente.adiantamento_min_pct ?? '—'}% · Desconto VT ≤ {vigente.vt_desconto_max_pct ?? '—'}%</div>
                <div className="p-3 rounded-xl bg-gray-50 border border-gray-200"><b className="text-[10px] uppercase text-gray-500 block">Aviso prévio</b>{vigente.aviso_dias_base} + {vigente.aviso_dias_por_ano}/ano, até {vigente.aviso_dias_max}{vigente.aviso_especial_dias ? ` · Especial: ${vigente.aviso_especial_dias} dias (≥ ${vigente.aviso_especial_idade} anos e > ${vigente.aviso_especial_anos_casa} anos de casa)` : ''}</div>
              </div>
              {vigente.observacoes && <p className="text-xs text-gray-600 whitespace-pre-line">{vigente.observacoes}</p>}
              <button onClick={() => setForm({ ...vigente })} className="text-xs font-black uppercase text-[#336699] hover:underline">✏️ Editar</button>
            </div>
          ) : (
            <p className="text-center text-sm font-bold text-amber-700 uppercase py-10">⚠ Nenhuma convenção vigente hoje — travas e avisos da convenção ficam desligados.</p>
          )
        ) : (
          <div className="space-y-6">
            <h2 className="text-xl font-black text-[#0C1D4D] uppercase tracking-wider border-b-2 border-[#E2E8F0] pb-4">{form.id ? `Editando: ${form.nome}` : 'Nova Convenção'}</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Nome</label>
                <input type="text" value={form.nome || ''} onChange={campo('nome')} className="w-full p-3 border border-gray-300 rounded-lg text-sm font-black bg-gray-50" placeholder="Convenção Coletiva 2027/2028" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Sindicatos</label>
                <input type="text" value={form.sindicato || ''} onChange={campo('sindicato')} className="w-full p-2.5 border border-gray-300 rounded-lg text-sm" placeholder="SINDIEVENTOS × SINDIPROM" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Vigência — início</label>
                <input type="date" value={form.vigencia_inicio || ''} onChange={campo('vigencia_inicio')} className="w-full p-2.5 border border-gray-300 rounded-lg text-sm font-bold" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Vigência — fim</label>
                <input type="date" value={form.vigencia_fim || ''} onChange={campo('vigencia_fim')} className="w-full p-2.5 border border-gray-300 rounded-lg text-sm font-bold" />
              </div>
              {numInput('reajuste_pct', 'Reajuste (%) — informativo', { step: '0.01' })}
            </div>

            <div className="border p-5 rounded-xl space-y-3 border-gray-200 bg-gray-50/50">
              <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-xs">Horas extras — mínimo da convenção</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {numInput('extra_semana_pct', 'Semana (%)', { step: '0.01' })}
                {numInput('extra_sabado_pct', 'Sábado (%)', { step: '0.01' })}
                {numInput('extra_dom_fer_pct', 'Domingo/Feriado (%)', { step: '0.01' })}
              </div>
              <p className="text-[9px] font-bold text-gray-400 uppercase">Modelo de Contrato novo já nasce com estes valores; o que ficar abaixo aparece com ⚠ no Motor de Regras. Um modelo pode pagar mais.</p>
            </div>

            <div className="border p-5 rounded-xl space-y-3 border-teal-200 bg-teal-50/40">
              <h3 className="font-black text-teal-800 uppercase tracking-wider text-xs">Férias</h3>
              <label className="flex items-center gap-3 font-bold text-sm text-[#0C1D4D] cursor-pointer">
                <input type="checkbox" checked={form.ferias_inicio_restrito !== false} onChange={e => setForm(f => ({ ...(f as Form), ferias_inicio_restrito: e.target.checked }))} className="w-4 h-4 accent-teal-600" />
                Início das férias não pode cair em sexta, sábado, domingo ou feriado
              </label>
              <p className="text-[9px] font-bold text-gray-400 uppercase pl-7">Ao agendar, o sistema bloqueia — a não ser que o RH marque "é dia normal de trabalho dele" (fica registrado quem marcou).</p>
            </div>

            <div className="border p-5 rounded-xl space-y-3 border-gray-200 bg-gray-50/50">
              <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-xs">Salário e benefícios</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {numInput('piso_salarial', 'Piso salarial (R$)', { step: '0.01', dica: 'Aviso na Ficha quando o salário registrado for menor' })}
                {numInput('piso_horas_mes', 'Jornada do piso (h/mês)')}
                {numInput('vr_minimo_dia', 'VR mínimo por dia (R$)', { step: '0.01', dica: 'Aviso nos Benefícios (VR/VA abaixo)' })}
                {numInput('adiantamento_min_pct', 'Adiantamento mínimo (% do salário)', { step: '0.01', dica: 'Aviso na Ficha' })}
                {numInput('vt_desconto_max_pct', 'Desconto máximo de VT (% do salário)', { step: '0.01', dica: 'Referência (o desconto de VT é feito pela contabilidade)' })}
              </div>
            </div>

            <div className="border p-5 rounded-xl space-y-3 border-gray-200 bg-gray-50/50">
              <h3 className="font-black text-[#0C1D4D] uppercase tracking-wider text-xs">Aviso prévio (Rescisão)</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {numInput('aviso_dias_base', 'Dias base')}
                {numInput('aviso_dias_por_ano', 'Dias por ano completo')}
                {numInput('aviso_dias_max', 'Teto (dias)')}
                {numInput('aviso_especial_dias', 'Especial — dias base', { dica: 'Vazio = sem aviso especial' })}
                {numInput('aviso_especial_idade', 'Especial — idade mínima')}
                {numInput('aviso_especial_anos_casa', 'Especial — mais de N anos de casa')}
              </div>
              <p className="text-[9px] font-bold text-gray-400 uppercase">Especial: quem tem a idade mínima e mais que os anos de casa parte dos dias especiais em vez da base, somando os dias por ano, até o teto.</p>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Observações</label>
              <textarea value={form.observacoes || ''} onChange={campo('observacoes')} rows={3} className="w-full p-2.5 border border-gray-300 rounded-lg text-sm" />
            </div>

            <div className="flex gap-2 justify-end">
              <button onClick={() => setForm(null)} className="text-xs font-black uppercase px-5 py-3 rounded-xl border border-gray-300 text-gray-600 hover:bg-gray-50">Cancelar</button>
              <button onClick={salvar} disabled={salvando} className="text-xs font-black uppercase px-6 py-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white disabled:opacity-50">{salvando ? '⏳ Salvando' : '💾 Salvar convenção'}</button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
