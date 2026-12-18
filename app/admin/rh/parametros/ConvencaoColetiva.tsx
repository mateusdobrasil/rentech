"use client";

// Aba "📜 Convenção Coletiva" de /admin/rh/parametros (pedido do usuário,
// 2026-12-05): uma convenção por vigência, com os valores que o sistema usa —
// extras mínimos dos Modelos de Contrato, trava do início das férias, VR
// mínimo, piso, adiantamento mínimo, teto do desconto de VT e aviso prévio.
// Regras em app/lib/convencaoColetiva.ts; gravação em actions-convencao.ts.
import { useState } from 'react';
import { salvarConvencaoAction, excluirConvencaoAction, urlUploadPdfConvencaoAction, lerPdfConvencaoAction, abrirPdfConvencaoAction } from '../actions/actions-convencao';
import { supabase } from '../../../lib/supabase';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { convencaoNaData, type ConvencaoColetiva as Convencao } from '../../../lib/convencaoColetiva';
import { formatarDataBR } from '../../../lib/formatadores';
import { botaoCls } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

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
    return { ...base, id: undefined, nome: `Convenção Coletiva ${a1}/${a2}`, vigencia_inicio: inicio, vigencia_fim: fim.toISOString().slice(0, 10), reajuste_pct: '', observacoes: '', arquivo_path: null };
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

  // Leitura do PDF pela IA: sobe por URL assinada → IA lê → preenche o
  // formulário. O RH confere antes de salvar.
  const [lendoPdf, setLendoPdf] = useState(false);
  const [leitura, setLeitura] = useState<{ avisos: string[]; regraFerias: string | null; custoUsd: number; preenchidos: number } | null>(null);

  const CAMPOS_LIDOS = ['nome', 'sindicato', 'vigencia_inicio', 'vigencia_fim', 'reajuste_pct', 'extra_semana_pct', 'extra_sabado_pct', 'extra_dom_fer_pct',
    'ferias_inicio_restrito', 'piso_salarial', 'piso_horas_mes', 'vr_minimo_dia', 'adiantamento_min_pct', 'vt_desconto_max_pct',
    'aviso_dias_base', 'aviso_dias_por_ano', 'aviso_dias_max', 'aviso_especial_dias', 'aviso_especial_idade', 'aviso_especial_anos_casa'];

  const carregarPdf = async (arquivo: File | undefined) => {
    if (!arquivo || !form) return;
    setLendoPdf(true);
    setLeitura(null);
    try {
      const up = await urlUploadPdfConvencaoAction({ nomeArquivo: arquivo.name, tamanho: arquivo.size }, accessToken);
      if (!up.ok) throw new Error(up.erro);
      const { error: erroUpload } = await supabase.storage.from(up.info.bucket).uploadToSignedUrl(up.info.caminho, up.info.token, arquivo, { contentType: 'application/pdf' });
      if (erroUpload) throw new Error(`Falha ao enviar o PDF: ${erroUpload.message}`);

      const res = await lerPdfConvencaoAction({ caminho: up.info.caminho }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      const d = res.info.dados;
      if (!d.eh_convencao) throw new Error(`O PDF não parece uma convenção coletiva${d.avisos ? ': ' + d.avisos : '.'}`);

      let preenchidos = 0;
      const novo: Form = { ...form, arquivo_path: up.info.caminho };
      for (const k of CAMPOS_LIDOS) {
        if (d[k] === null || d[k] === undefined || d[k] === '') continue;
        novo[k] = d[k];
        preenchidos++;
      }
      // Aviso especial ausente no PDF: limpa os 3 campos (vieram da convenção anterior).
      if (d.aviso_especial_dias == null) { novo.aviso_especial_dias = ''; novo.aviso_especial_idade = ''; novo.aviso_especial_anos_casa = ''; }
      if (d.observacoes) novo.observacoes = d.observacoes;
      setForm(novo);

      const avisos: string[] = [];
      if (d.avisos) avisos.push(d.avisos);
      if (d.aviso_especial_dias != null && d.aviso_especial_soma_por_ano === false) {
        avisos.push('Pela leitura, o aviso prévio especial SUBSTITUI os dias por ano. O sistema soma (especial + dias por ano, até o teto): confira a cláusula antes de usar.');
      }
      setLeitura({ avisos, regraFerias: d.ferias_inicio_regra || null, custoUsd: res.info.custoUsd, preenchidos });
      toast(`PDF lido: ${preenchidos} campo(s) preenchido(s). Confira antes de salvar.`, 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setLendoPdf(false);
    }
  };

  const verPdf = async (caminho: string) => {
    const res = await abrirPdfConvencaoAction({ caminho }, accessToken);
    if (!res.ok) { toast(res.erro || 'Não foi possível abrir o PDF.', 'error'); return; }
    window.open(res.info.url, '_blank', 'noopener');
  };

  const campo = (k: string) => (e: any) => setForm(f => ({ ...(f as Form), [k]: e.target.value }));
  const numInput = (k: string, label: string, opts: { step?: string; dica?: string } = {}) => (
    <div>
      <label className="block text-[12px] font-medium text-muted mb-1">{label}</label>
      <input type="number" min="0" step={opts.step || '1'} value={form?.[k] ?? ''} onChange={campo(k)}
        className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
      {opts.dica && <p className="text-[12px] font-medium text-subtle mt-1">{opts.dica}</p>}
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
        <div className="bg-navy p-5 rounded-xl shadow-sm text-white">
          <h2 className="font-semibold mb-2">Convenções Coletivas</h2>
          <p className="text-xs text-blue-200 mb-4">Uma por vigência. O sistema usa a convenção que vale na data de cada fato (agendamento, rescisão…).</p>
          <button onClick={() => { setLeitura(null); setForm(formVazio(convencoes[0] || null)); }} className="w-full bg-blue-500 hover:bg-blue-400 text-white font-semibold text-xs py-3 rounded-lg transition-all shadow-sm">
            + Nova convenção
          </button>
        </div>
        <div className="bg-surface rounded-xl shadow-sm border border-line overflow-hidden">
          {convencoes.length === 0 && <p className="p-6 text-center text-xs font-semibold text-subtle ">Nenhuma convenção cadastrada.</p>}
          {convencoes.map(c => (
            <div key={c.id} className={`p-4 border-b border-line hover:bg-surface-alt flex justify-between items-center gap-2 ${form?.id === c.id ? 'bg-blue-50' : ''}`}>
              <button onClick={() => { setLeitura(null); setForm({ ...c }); }} className="text-left w-full">
                <span className="font-semibold text-title text-sm block">{c.nome}</span>
                <span className="text-[11px] font-semibold text-muted block">{formatarDataBR(c.vigencia_inicio)} a {formatarDataBR(c.vigencia_fim)}</span>
                {vigente?.id === c.id && <span className="text-[11px] font-semibold px-2 py-0.5 rounded inline-block mt-1 bg-emerald-100 text-emerald-700"><Icone emoji="✔" /> Vigente</span>}
              </button>
              <button onClick={() => excluir(c)} className="text-red-500 font-semibold text-xs hover:bg-red-50 px-2 py-1 rounded">X</button>
            </div>
          ))}
        </div>
      </aside>

      {/* EDITOR / RESUMO */}
      <main className="flex-grow bg-surface p-6 md:p-8 rounded-xl shadow-sm border border-line h-fit">
        {!form ? (
          vigente ? (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold text-title border-b-2 border-line pb-4">Vigente: {vigente.nome}</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <div className="p-3 rounded-lg bg-surface-alt border border-line"><b className="text-[12px] text-muted block">Horas extras (mínimo)</b>Semana {vigente.extra_semana_pct}% · Sábado {vigente.extra_sabado_pct}% · Dom/feriado {vigente.extra_dom_fer_pct}%</div>
                <div className="p-3 rounded-lg bg-surface-alt border border-line"><b className="text-[12px] text-muted block">Início das férias</b>{vigente.ferias_inicio_restrito ? 'Não pode começar sexta, sábado, domingo ou feriado (salvo dia normal de trabalho)' : 'Sem restrição'}</div>
                <div className="p-3 rounded-lg bg-surface-alt border border-line"><b className="text-[12px] text-muted block">Piso salarial</b>{BRL(vigente.piso_salarial)}{vigente.piso_horas_mes ? ` (${vigente.piso_horas_mes}h)` : ''}</div>
                <div className="p-3 rounded-lg bg-surface-alt border border-line"><b className="text-[12px] text-muted block">VR mínimo por dia</b>{BRL(vigente.vr_minimo_dia)}</div>
                <div className="p-3 rounded-lg bg-surface-alt border border-line"><b className="text-[12px] text-muted block">Adiantamento / VT</b>Adiantamento ≥ {vigente.adiantamento_min_pct ?? '—'}% · Desconto VT ≤ {vigente.vt_desconto_max_pct ?? '—'}%</div>
                <div className="p-3 rounded-lg bg-surface-alt border border-line"><b className="text-[12px] text-muted block">Aviso prévio</b>{vigente.aviso_dias_base} + {vigente.aviso_dias_por_ano}/ano, até {vigente.aviso_dias_max}{vigente.aviso_especial_dias ? ` · Especial: ${vigente.aviso_especial_dias} dias (≥ ${vigente.aviso_especial_idade} anos e > ${vigente.aviso_especial_anos_casa} anos de casa)` : ''}</div>
              </div>
              {vigente.observacoes && <p className="text-xs text-muted whitespace-pre-line">{vigente.observacoes}</p>}
              <div className="flex gap-4">
                <button onClick={() => { setLeitura(null); setForm({ ...vigente }); }} className="text-xs font-semibold text-accent hover:underline"><Icone emoji="✏️" /> Editar</button>
                {vigente.arquivo_path && <button onClick={() => verPdf(vigente.arquivo_path!)} className="text-xs font-semibold text-accent hover:underline"><Icone emoji="📄" /> Ver PDF</button>}
              </div>
            </div>
          ) : (
            <p className="text-center text-sm font-semibold text-amber-700 py-10"><Icone emoji="⚠" /> Nenhuma convenção vigente hoje — travas e avisos da convenção ficam desligados.</p>
          )
        ) : (
          <div className="space-y-6">
            <h2 className="text-lg font-semibold text-title border-b-2 border-line pb-4">{form.id ? `Editando: ${form.nome}` : 'Nova Convenção'}</h2>

            <div className="border-2 border-dashed border-violet-300 bg-violet-50/60 p-4 rounded-lg space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-violet-800 text-xs"><Icone emoji="📄" /> PDF da convenção</p>
                  <p className="text-[11px] font-semibold text-violet-600 ">O agente de IA lê o PDF e preenche os campos abaixo. Confira antes de salvar.</p>
                </div>
                <div className="flex items-center gap-2">
                  {form.arquivo_path && <button type="button" onClick={() => verPdf(form.arquivo_path)} className="text-[12px] font-medium text-violet-700 hover:underline">Ver PDF</button>}
                  <label className={`text-[11px] font-semibold px-4 py-2.5 rounded-lg text-white cursor-pointer ${lendoPdf ? 'bg-violet-300 pointer-events-none' : 'bg-violet-600 hover:bg-violet-700'}`}>
                    {lendoPdf ? <><Icone emoji="⏳" /> Lendo o PDF… (até 2 min)</> : form.arquivo_path ? <><Icone emoji="📤" /> Carregar outro PDF</> : <><Icone emoji="📤" /> Carregar PDF e ler com IA</>}
                    <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={lendoPdf}
                      onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; carregarPdf(f); }} />
                  </label>
                </div>
              </div>
              {leitura && (
                <div className="text-[11px] text-violet-900 space-y-1 pt-1">
                  <p className="font-semibold"><Icone emoji="✔" /> {leitura.preenchidos} campo(s) preenchido(s) pela leitura{leitura.custoUsd ? ` · custo ≈ US$ ${leitura.custoUsd.toFixed(2)}` : ''}. As demais regras foram para Observações.</p>
                  {leitura.regraFerias && <p><b>Início das férias:</b> {leitura.regraFerias}</p>}
                  {leitura.avisos.map((a, i) => <p key={i} className="font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded p-2 whitespace-pre-line"><Icone emoji="⚠" /> {a}</p>)}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="block text-[12px] font-medium text-muted mb-1">Nome</label>
                <input type="text" value={form.nome || ''} onChange={campo('nome')} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder="Convenção Coletiva 2027/2028" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[12px] font-medium text-muted mb-1">Sindicatos</label>
                <input type="text" value={form.sindicato || ''} onChange={campo('sindicato')} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" placeholder="SINDIEVENTOS × SINDIPROM" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Vigência — início</label>
                <input type="date" value={form.vigencia_inicio || ''} onChange={campo('vigencia_inicio')} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Vigência — fim</label>
                <input type="date" value={form.vigencia_fim || ''} onChange={campo('vigencia_fim')} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              {numInput('reajuste_pct', 'Reajuste (%) — informativo', { step: '0.01' })}
            </div>

            <div className="border p-5 rounded-lg space-y-3 border-line bg-surface-alt/50">
              <h3 className="font-semibold text-title text-xs">Horas extras — mínimo da convenção</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {numInput('extra_semana_pct', 'Semana (%)', { step: '0.01' })}
                {numInput('extra_sabado_pct', 'Sábado (%)', { step: '0.01' })}
                {numInput('extra_dom_fer_pct', 'Domingo/Feriado (%)', { step: '0.01' })}
              </div>
              <p className="text-[12px] font-medium text-subtle">Modelo de Contrato novo já nasce com estes valores; o que ficar abaixo aparece com <Icone emoji="⚠" /> no Motor de Regras. Um modelo pode pagar mais.</p>
            </div>

            <div className="border p-5 rounded-lg space-y-3 border-teal-200 bg-teal-50/40">
              <h3 className="font-semibold text-teal-800 text-xs">Férias</h3>
              <label className="flex items-center gap-3 font-semibold text-sm text-title cursor-pointer">
                <input type="checkbox" checked={form.ferias_inicio_restrito !== false} onChange={e => setForm(f => ({ ...(f as Form), ferias_inicio_restrito: e.target.checked }))} className="w-4 h-4 accent-teal-600" />
                Início das férias não pode cair em sexta, sábado, domingo ou feriado
              </label>
              <p className="text-[12px] font-medium text-subtle pl-7">Ao agendar, o sistema bloqueia — a não ser que o RH marque "é dia normal de trabalho dele" (fica registrado quem marcou).</p>
            </div>

            <div className="border p-5 rounded-lg space-y-3 border-line bg-surface-alt/50">
              <h3 className="font-semibold text-title text-xs">Salário e benefícios</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {numInput('piso_salarial', 'Piso salarial (R$)', { step: '0.01', dica: 'Aviso na Ficha quando o salário registrado for menor' })}
                {numInput('piso_horas_mes', 'Jornada do piso (h/mês)')}
                {numInput('vr_minimo_dia', 'VR mínimo por dia (R$)', { step: '0.01', dica: 'Aviso nos Benefícios (VR/VA abaixo)' })}
                {numInput('adiantamento_min_pct', 'Adiantamento mínimo (% do salário)', { step: '0.01', dica: 'Aviso na Ficha' })}
                {numInput('vt_desconto_max_pct', 'Desconto máximo de VT (% do salário)', { step: '0.01', dica: 'Referência (o desconto de VT é feito pela contabilidade)' })}
              </div>
            </div>

            <div className="border p-5 rounded-lg space-y-3 border-line bg-surface-alt/50">
              <h3 className="font-semibold text-title text-xs">Aviso prévio (Rescisão)</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {numInput('aviso_dias_base', 'Dias base')}
                {numInput('aviso_dias_por_ano', 'Dias por ano completo')}
                {numInput('aviso_dias_max', 'Teto (dias)')}
                {numInput('aviso_especial_dias', 'Especial — dias base', { dica: 'Vazio = sem aviso especial' })}
                {numInput('aviso_especial_idade', 'Especial — idade mínima')}
                {numInput('aviso_especial_anos_casa', 'Especial — mais de N anos de casa')}
              </div>
              <p className="text-[12px] font-medium text-subtle">Especial: quem tem a idade mínima e mais que os anos de casa parte dos dias especiais em vez da base, somando os dias por ano, até o teto.</p>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Observações</label>
              <textarea value={form.observacoes || ''} onChange={campo('observacoes')} rows={form.observacoes && String(form.observacoes).length > 200 ? 10 : 3} className="w-full text-sm py-2 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            </div>

            <div className="flex gap-2 justify-end">
              <button onClick={() => setForm(null)} className={botaoCls('secundario', 'sm')}>Cancelar</button>
              <button onClick={salvar} disabled={salvando} className={botaoCls('sucesso', 'sm')}>{salvando ? <><Icone emoji="⏳" /> Salvando</> : <><Icone emoji="💾" /> Salvar convenção</>}</button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
