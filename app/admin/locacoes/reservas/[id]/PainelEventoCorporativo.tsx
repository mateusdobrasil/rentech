"use client";

// Quadro "Evento corporativo" da ficha (2026-12-16): a pergunta (sim/não) e,
// se for corporativo, o checklist obrigatório para "Aprovar e reservar".
// Regras em app/lib/locacao/checklistCorporativo.ts.

import {
  RESPONSAVEIS, COBRANCAS_TESTES, pendenciasChecklist, TOTAL_ITENS_CHECKLIST,
  type ChecklistCorporativo, type ItemResponsavel, type Responsavel, type CobrancaTestes,
} from '../../../../lib/locacao/checklistCorporativo';
import { cls } from '../../../../components/ui/erp';

interface Props {
  corporativo: boolean | null;
  checklist: ChecklistCorporativo;
  editavel: boolean;
  /** Ficha já reservada como corporativa: a resposta sim/não não muda mais. */
  travarResposta?: boolean;
  onChange: (corporativo: boolean | null, checklist: ChecklistCorporativo) => void;
}

const inputCls = cls.input;
const labelCls = cls.rotulo;

function SimNao({ valor, onChange, disabled, nome }: { valor: boolean | null; onChange: (v: boolean) => void; disabled: boolean; nome: string }) {
  return (
    <div className="flex items-center gap-4 text-sm">
      {[true, false].map(v => (
        <label key={String(v)} className="flex items-center gap-1.5">
          <input type="radio" name={nome} checked={valor === v} onChange={() => onChange(v)} disabled={disabled} /> {v ? 'Sim' : 'Não'}
        </label>
      ))}
    </div>
  );
}

export default function PainelEventoCorporativo({ corporativo, checklist: c, editavel, travarResposta = false, onChange }: Props) {
  const mudar = (parcial: Partial<ChecklistCorporativo>) => onChange(corporativo, { ...c, ...parcial });
  const pend = corporativo ? pendenciasChecklist(c) : [];
  // itens (dos 8) que ainda têm alguma pendência
  const grupos = ['ART elétrica|ART estrutural', 'Responsabilidade pela estrutura', 'Responsabilidade pelo acabamento', 'Quantidade mínima', 'Estacionamento', 'Carregadores', 'Inauguração', 'Testes prévios'];
  const itensPendentes = grupos.filter(g => pend.some(p => g.split('|').some(x => p.startsWith(x)))).length;

  const linhaResp = (chave: 'art_eletrica' | 'art_estrutural' | 'estrutura' | 'acabamento', rotulo: string, rotuloNome: string) => {
    const x = c[chave];
    const set = (p: Partial<ItemResponsavel>) => mudar({ [chave]: { ...x, ...p } } as Partial<ChecklistCorporativo>);
    return (
      <div className="grid gap-2 md:grid-cols-[14rem_11rem_1fr_1fr] md:items-end">
        <p className="text-sm font-medium text-ink md:pb-2">{rotulo} <span className="text-danger">*</span></p>
        <div>
          <label className={labelCls}>Quem</label>
          <select value={x.resp || ''} onChange={e => set({ resp: (e.target.value || null) as Responsavel | null })} disabled={!editavel} className={inputCls}>
            <option value="">— escolha —</option>
            {RESPONSAVEIS.map(r => <option key={r.v} value={r.v}>{r.rotulo}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls}>{rotuloNome}</label>
          <input value={x.nome} onChange={e => set({ nome: e.target.value })} disabled={!editavel || x.resp === 'NAO_SE_APLICA'} className={inputCls} maxLength={160} />
        </div>
        <div>
          <label className={labelCls}>Observação</label>
          <input value={x.obs} onChange={e => set({ obs: e.target.value })} disabled={!editavel} className={inputCls} maxLength={300} />
        </div>
      </div>
    );
  };

  return (
    <div className={`rounded-xl border bg-white p-5 shadow-sm ${corporativo === null ? 'border-warning ring-2 ring-warning/30' : 'border-line'}`} id="evento-corporativo">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-navy">🏢 Evento corporativo</h2>
          <p className="text-xs text-muted">Se for, o checklist abaixo é obrigatório para aprovar e reservar.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium">É um evento corporativo? <span className="text-danger">*</span></span>
          <SimNao nome="evento-corporativo" valor={corporativo} disabled={!editavel || travarResposta} onChange={v => onChange(v, c)} />
        </div>
      </div>
      {corporativo === null && <p className="mt-2 text-sm font-medium text-warning">Responda antes de salvar o orçamento.</p>}

      {corporativo && (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          <div className={`rounded-lg px-3 py-2 text-sm ${pend.length ? 'bg-warning-soft text-warning' : 'bg-success-soft text-success'}`}>
            {pend.length
              ? <><b>{itensPendentes} de {TOTAL_ITENS_CHECKLIST} itens pendentes</b> — falta: {pend.join('; ')}.</>
              : <b>✓ Checklist completo — pode aprovar e reservar.</b>}
          </div>

          {linhaResp('art_eletrica', 'ART — engenheiro elétrico', 'Nome / CREA')}
          {linhaResp('art_estrutural', 'ART — engenheiro estrutural', 'Nome / CREA')}
          {linhaResp('estrutura', 'Responsabilidade pela estrutura', 'Empresa / pessoa')}
          {linhaResp('acabamento', 'Responsabilidade pelo acabamento', 'Empresa / pessoa')}

          <div className="grid gap-2 md:grid-cols-[14rem_11rem_1fr] md:items-end">
            <p className="text-sm font-medium text-ink md:pb-2">Quantidade mínima de técnicos <span className="text-danger">*</span></p>
            <div>
              <label className={labelCls}>Técnicos</label>
              <input value={c.tecnicos.qtd ?? ''} inputMode="numeric" disabled={!editavel} className={inputCls}
                onChange={e => mudar({ tecnicos: { ...c.tecnicos, qtd: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value.replace(/\D/g, '')) || 0)) } })} />
            </div>
            <div>
              <label className={labelCls}>Observação</label>
              <input value={c.tecnicos.obs} onChange={e => mudar({ tecnicos: { ...c.tecnicos, obs: e.target.value } })} disabled={!editavel} className={inputCls} maxLength={300} />
            </div>
          </div>

          <div className="grid gap-2 md:grid-cols-[14rem_1fr] md:items-start">
            <p className="text-sm font-medium text-ink md:pt-2">Estacionamento e local de descarga <span className="text-danger">*</span></p>
            <textarea value={c.descarga.texto} onChange={e => mudar({ descarga: { texto: e.target.value } })} disabled={!editavel} rows={2} maxLength={1000}
              className={cls.textarea} placeholder="Onde estacionar, doca/acesso de carga, horários permitidos, regras do local…" />
          </div>

          <div className="grid gap-2 md:grid-cols-[14rem_11rem_8rem_1fr] md:items-end">
            <p className="text-sm font-medium text-ink md:pb-2">Necessidade de carregadores <span className="text-danger">*</span></p>
            <div className="md:pb-2"><SimNao nome="carregadores" valor={c.carregadores.precisa} disabled={!editavel} onChange={v => mudar({ carregadores: { ...c.carregadores, precisa: v, qtd: v ? c.carregadores.qtd : null } })} /></div>
            <div>
              <label className={labelCls}>Quantidade</label>
              <input value={c.carregadores.qtd ?? ''} inputMode="numeric" disabled={!editavel || !c.carregadores.precisa} className={inputCls}
                onChange={e => mudar({ carregadores: { ...c.carregadores, qtd: e.target.value === '' ? null : Math.floor(Number(e.target.value.replace(/\D/g, '')) || 0) } })} />
            </div>
            <div>
              <label className={labelCls}>Observação</label>
              <input value={c.carregadores.obs} onChange={e => mudar({ carregadores: { ...c.carregadores, obs: e.target.value } })} disabled={!editavel} className={inputCls} maxLength={300} />
            </div>
          </div>

          <div className="grid gap-2 md:grid-cols-[14rem_11rem_8rem_1fr] md:items-end">
            <p className="text-sm font-medium text-ink md:pb-2">Horário de inauguração <span className="text-danger">*</span></p>
            <div>
              <label className={labelCls}>Data</label>
              <input type="date" value={c.inauguracao.data} onChange={e => mudar({ inauguracao: { ...c.inauguracao, data: e.target.value } })} disabled={!editavel} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Hora</label>
              <input type="time" value={c.inauguracao.hora} onChange={e => mudar({ inauguracao: { ...c.inauguracao, hora: e.target.value } })} disabled={!editavel} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Observação</label>
              <input value={c.inauguracao.obs} onChange={e => mudar({ inauguracao: { ...c.inauguracao, obs: e.target.value } })} disabled={!editavel} className={inputCls} maxLength={300} />
            </div>
          </div>

          <div className="grid gap-2 md:grid-cols-[14rem_11rem_8rem_10rem_8rem_1fr] md:items-end">
            <p className="text-sm font-medium text-ink md:pb-2">Testes prévios e cobrança <span className="text-danger">*</span></p>
            <div className="md:pb-2"><SimNao nome="testes" valor={c.testes.precisa} disabled={!editavel} onChange={v => mudar({ testes: { ...c.testes, precisa: v } })} /></div>
            <div>
              <label className={labelCls}>Data</label>
              <input type="date" value={c.testes.data} onChange={e => mudar({ testes: { ...c.testes, data: e.target.value } })} disabled={!editavel || !c.testes.precisa} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Cobrança</label>
              <select value={c.testes.cobranca || ''} onChange={e => mudar({ testes: { ...c.testes, cobranca: (e.target.value || null) as CobrancaTestes | null } })} disabled={!editavel || !c.testes.precisa} className={inputCls}>
                <option value="">—</option>
                {COBRANCAS_TESTES.map(x => <option key={x.v} value={x.v}>{x.rotulo}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Valor (R$)</label>
              <input type="number" min={0} step="0.01" value={c.testes.valor ?? ''} disabled={!editavel || !c.testes.precisa || c.testes.cobranca !== 'COBRADO'} className={inputCls}
                onChange={e => mudar({ testes: { ...c.testes, valor: e.target.value === '' ? null : Number(e.target.value) } })} />
            </div>
            <div>
              <label className={labelCls}>Observação</label>
              <input value={c.testes.obs} onChange={e => mudar({ testes: { ...c.testes, obs: e.target.value } })} disabled={!editavel} className={inputCls} maxLength={300} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
