"use client";

// Cadastro de evento/feira (2026-11-23): novo e edição. Desde 2026-12-16 todo
// evento é editável (sem sincronização com o P2S) e o local é escolhido do
// cadastro de Locais de Eventos — com "+ Cadastrar local" aqui mesmo.
// Validação (2026-12-16): alerta de evento SEMELHANTE já cadastrado (prioriza
// usar o existente; criar mesmo assim pede o motivo), inauguração e
// desmontagem com data e hora obrigatórias e confirmação delas antes de ir
// para a agenda operacional, e o registro de quem cadastrou/alterou.
// Regras em app/lib/cadastros/eventos.ts e eventosDuplicidade.ts.
import { useEffect, useRef, useState } from 'react';
import Modal from '../../../components/ui/Modal';
import { useToast } from '../../../components/ui/NotificationProvider';
import { carregarEventoAction, historicoEventoAction, salvarEventoAction } from './actions';
import { carregarLocalAction, listarLocaisAction } from '../locais-eventos/actions';
import FormLocal from '../locais-eventos/FormLocal';
import { botaoCls, cls } from '../../../components/ui/erp';

interface Form { nome: string; data_inicial: string; data_final: string; hora_inauguracao: string; data_desmontagem: string; hora_desmontagem: string; local: string; montadora: string; promotor: string; tipo_evento: string; colaborador_responsavel: string; observacoes: string }
const VAZIO: Form = { nome: '', data_inicial: '', data_final: '', hora_inauguracao: '', data_desmontagem: '', hora_desmontagem: '', local: '', montadora: '', promotor: '', tipo_evento: '', colaborador_responsavel: '', observacoes: '' };
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));

interface LocalResumo {
  id: string; nome: string; logradouro?: string | null; numero?: string | null; complemento?: string | null; bairro?: string | null;
  cidade?: string | null; uf?: string | null; cep?: string | null; contato_nome?: string | null; telefone?: string | null; orientacoes_acesso?: string | null;
}
const endereco = (l: LocalResumo) => [[l.logradouro, l.numero].filter(Boolean).join(', '), l.complemento, l.bairro, [l.cidade, l.uf].filter(Boolean).join('/'), l.cep ? `CEP ${l.cep}` : null].filter(Boolean).join(' - ');

interface Semelhante { id: string; nome: string; data_inicial: string | null; data_final: string | null; local: string | null; promotor: string | null; montadora: string | null; motivos: string[] }
interface Auditoria { criado_por: string | null; created_at: string | null; atualizado_por: string | null; updated_at: string | null; datas_confirmadas_por: string | null; datas_confirmadas_em: string | null }
interface ItemHistorico { acao: string; usuario: string; alteracoes: Record<string, { de: unknown; para: unknown }> | null; datas_confirmadas: boolean; justificativa_duplicidade: string | null; semelhantes: { nome: string }[] | null; criado_em: string }
const br = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
const quando = (ts: string | null | undefined) => (ts ? new Date(ts).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '');
const periodoTxt = (a: string | null, b: string | null) => (a && b && a !== b ? `${br(a)} a ${br(b)}` : br(a || b));

interface Props { eventoId: string | null; accessToken: string; onClose: () => void; onSalvo: () => void; /** "Usar este cadastro" no alerta de evento semelhante. */ onAbrirEvento?: (id: string) => void }

export default function FormEvento({ eventoId, accessToken, onClose, onSalvo, onAbrirEvento }: Props) {
  const toast = useToast();
  const [f, setF] = useState<Form>(VAZIO);
  const [local, setLocal] = useState<LocalResumo | null>(null);
  const [buscaLocal, setBuscaLocal] = useState('');
  const [resultados, setResultados] = useState<LocalResumo[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [formLocal, setFormLocal] = useState<{ id: string | null } | null>(null);
  // montado só quando abre (key = evento): para "novo" o estado já nasce certo
  const [carregando, setCarregando] = useState(!!eventoId);
  const [salvando, setSalvando] = useState(false);
  const [semelhantes, setSemelhantes] = useState<Semelhante[] | null>(null);
  const [justificativa, setJustificativa] = useState('');
  const [alertaDatas, setAlertaDatas] = useState<string | null>(null);
  const [auditoria, setAuditoria] = useState<Auditoria | null>(null);
  const [historico, setHistorico] = useState<ItemHistorico[] | null>(null);
  const fecharRef = useRef(onClose);
  useEffect(() => { fecharRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!eventoId) return;
    let vivo = true;
    carregarEventoAction(eventoId, accessToken).then(r => {
      if (!vivo) return;
      setCarregando(false);
      if (!r.ok) { toast(r.erro || 'Falha ao abrir o evento.', 'error'); fecharRef.current(); return; }
      const e = r.info.evento;
      setAuditoria({ criado_por: e.criado_por ?? null, created_at: e.created_at ?? null, atualizado_por: e.atualizado_por ?? null, updated_at: e.updated_at ?? null, datas_confirmadas_por: e.datas_confirmadas_por ?? null, datas_confirmadas_em: e.datas_confirmadas_em ?? null });
      setF({ nome: s(e.nome), data_inicial: s(e.data_inicial).slice(0, 10), data_final: s(e.data_final).slice(0, 10), hora_inauguracao: s(e.hora_inauguracao).slice(0, 5), data_desmontagem: s(e.data_desmontagem).slice(0, 10), hora_desmontagem: s(e.hora_desmontagem).slice(0, 5), local: s(e.local), montadora: s(e.montadora), promotor: s(e.promotor), tipo_evento: s(e.tipo_evento), colaborador_responsavel: s(e.colaborador_responsavel), observacoes: s(e.observacoes) });
      setLocal(r.info.local || null);
    });
    return () => { vivo = false; };
  }, [eventoId, accessToken, toast]);

  // busca de locais (só quando não há local escolhido)
  useEffect(() => {
    if (local || buscaLocal.trim().length < 2) { setResultados([]); return; }
    let vivo = true;
    const h = setTimeout(async () => {
      setBuscando(true);
      const r = await listarLocaisAction({ busca: buscaLocal, tamanho: 8 }, accessToken);
      if (!vivo) return;
      setBuscando(false);
      setResultados(r.ok ? r.info.locais : []);
    }, 250);
    return () => { vivo = false; clearTimeout(h); };
  }, [buscaLocal, local, accessToken]);

  const muda = (p: Partial<Form>) => setF(a => ({ ...a, ...p }));

  const escolherLocal = (l: LocalResumo) => { setLocal(l); setBuscaLocal(''); setResultados([]); muda({ local: l.nome }); };
  const trocarLocal = () => { setLocal(null); setBuscaLocal(''); muda({ local: '' }); };

  const localCadastrado = async (l: { id: string; nome: string }) => {
    setFormLocal(null);
    if (!l.id) { setLocal(null); return; }
    const r = await carregarLocalAction(l.id, accessToken);
    escolherLocal(r.ok ? r.info.local : l);
  };

  // Um só caminho: o servidor devolve a pendência (semelhante / confirmar datas)
  // e a tela pergunta e reenvia com a resposta.
  const salvar = async (o: { justificativa?: string; confirmouDatas?: boolean } = {}) => {
    if (f.data_final && f.data_inicial && f.data_final < f.data_inicial) { toast(`As datas parecem invertidas: a final (${br(f.data_final)}) é anterior à inicial (${br(f.data_inicial)}).`, 'error'); return; }
    setSalvando(true);
    // Sem local escolhido: evento antigo mantém o texto antigo; "Trocar" sem escolher deixa sem local.
    const r = await salvarEventoAction({
      id: eventoId, ...f, local_id: local?.id || null, local: local ? local.nome : (f.local || null), data_final: f.data_final || null,
      justificativa_duplicidade: o.justificativa || null, confirmou_datas: !!o.confirmouDatas,
    }, accessToken);
    setSalvando(false);
    if (!r.ok) { toast(r.erro || 'Falha ao salvar.', 'error'); return; }
    const i = r.info;
    if (!i.salvo && i.pendencia === 'DUPLICIDADE') { setSemelhantes(i.semelhantes); return; }
    if (!i.salvo && i.pendencia === 'DATAS') { setAlertaDatas(i.mensagem); return; }
    setSemelhantes(null); setAlertaDatas(null);
    toast(eventoId ? 'Evento salvo.' : 'Evento cadastrado.', 'success');
    onSalvo();
  };
  // justificativa aceita fica guardada para o segundo passo (confirmar datas)
  const [justificativaAceita, setJustificativaAceita] = useState('');
  const criarMesmoAssim = () => {
    const j = justificativa.trim();
    if (j.length < 10) { toast('Explique em poucas palavras por que este evento é diferente (mínimo 10 caracteres).', 'error'); return; }
    setJustificativaAceita(j); setSemelhantes(null);
    salvar({ justificativa: j });
  };
  const confirmarDatas = () => { setAlertaDatas(null); salvar({ justificativa: justificativaAceita || undefined, confirmouDatas: true }); };

  const verHistorico = async () => {
    if (!eventoId) return;
    if (historico) { setHistorico(null); return; }
    const r = await historicoEventoAction(eventoId, accessToken);
    if (!r.ok) { toast(r.erro || 'Falha ao carregar o histórico.', 'error'); return; }
    setHistorico(r.info);
  };

  const lab = cls.rotulo;
  return (
    <>
      <Modal open onClose={onClose} title={eventoId ? (f.nome || 'Evento') : 'Novo evento / feira'} maxWidthClassName="max-w-2xl"
        footer={<div className="flex justify-end gap-2">
          <button onClick={onClose} className={botaoCls('secundario', 'sm')}>Cancelar</button>
          <button onClick={() => salvar({ justificativa: justificativaAceita || undefined })} disabled={salvando || carregando} className={botaoCls('primario', 'sm')}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>}>
        {carregando ? <p className="text-sm text-muted">Carregando…</p> : (
          <div className="space-y-4">
            <div><label className={lab}>Nome do evento *</label><input value={f.nome} onChange={e => muda({ nome: e.target.value })} placeholder="Ex.: FEICON 2027" className={cls.input} /></div>
            <div className="rounded-lg border border-line p-3">
              <p className="mb-2 text-[12px] font-semibold text-title">Datas e horários (vão para a agenda operacional)</p>
              <div className="grid gap-3 md:grid-cols-3">
                <div><label className={lab}>Inauguração — data *</label><input type="date" value={f.data_inicial} onChange={e => muda({ data_inicial: e.target.value })} className={cls.input} /></div>
                <div><label className={lab}>Inauguração — hora *</label><input type="time" value={f.hora_inauguracao} onChange={e => muda({ hora_inauguracao: e.target.value })} className={cls.input} /></div>
                <div><label className={lab}>Último dia do evento</label><input type="date" value={f.data_final} onChange={e => muda({ data_final: e.target.value })} className={cls.input} /></div>
                <div><label className={lab}>Desmontagem — data *</label><input type="date" value={f.data_desmontagem} onChange={e => muda({ data_desmontagem: e.target.value })} className={cls.input} /></div>
                <div><label className={lab}>Desmontagem — hora *</label><input type="time" value={f.hora_desmontagem} onChange={e => muda({ hora_desmontagem: e.target.value })} className={cls.input} /></div>
              </div>
              {f.data_final && f.data_inicial && f.data_final < f.data_inicial && <p className="mt-2 text-xs font-medium text-red-600">Datas invertidas: o último dia é anterior à inauguração.</p>}
              {f.data_desmontagem && (f.data_final || f.data_inicial) && f.data_desmontagem < (f.data_final || f.data_inicial) && <p className="mt-2 text-xs font-medium text-red-600">A desmontagem está antes do fim do evento.</p>}
            </div>

            <div>
              <label className={lab}>Local do evento</label>
              {local ? (
                <div className="rounded-lg border border-line bg-surface-alt px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">📍 {local.nome}</p>
                      {endereco(local) && <p className="text-xs text-muted">{endereco(local)}</p>}
                      {(local.contato_nome || local.telefone) && <p className="text-xs text-muted">Contato: {[local.contato_nome, local.telefone].filter(Boolean).join(' · ')}</p>}
                      {local.orientacoes_acesso && <p className="mt-1 text-xs text-ink"><span className="font-medium">Acesso/carga:</span> {local.orientacoes_acesso}</p>}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button type="button" onClick={() => setFormLocal({ id: local.id })} className={botaoCls('fantasma', 'sm')}>Editar</button>
                      <button type="button" onClick={trocarLocal} className={botaoCls('secundario', 'sm')}>Trocar</button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="relative">
                  {f.local && <p className="mb-1.5 text-xs text-amber-700">Local antigo sem cadastro: <b>{f.local}</b>. Escolha o local cadastrado abaixo (ou deixe assim).</p>}
                  <div className="flex gap-2">
                    <input value={buscaLocal} onChange={e => setBuscaLocal(e.target.value)} placeholder="Buscar local cadastrado (nome, cidade, bairro)…" className={cls.input} />
                    <button type="button" onClick={() => setFormLocal({ id: null })} className={`${botaoCls('secundario', 'sm')} whitespace-nowrap`}>+ Cadastrar local</button>
                  </div>
                  {buscaLocal.trim().length >= 2 && (
                    <div className="absolute left-0 right-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface shadow-lg">
                      {buscando && <p className="px-3 py-2 text-xs text-muted">Buscando…</p>}
                      {!buscando && !resultados.length && <p className="px-3 py-2 text-xs text-muted">Nenhum local encontrado. Use “+ Cadastrar local”.</p>}
                      {resultados.map(l => (
                        <button key={l.id} type="button" onClick={() => escolherLocal(l)} className="block w-full border-b border-line/70 px-3 py-2 text-left last:border-0 hover:bg-surface-alt">
                          <span className="block text-sm font-medium text-ink">{l.nome}</span>
                          <span className="block text-xs text-muted">{endereco(l) || 'sem endereço'}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div><label className={lab}>Montadora</label><input value={f.montadora} onChange={e => muda({ montadora: e.target.value })} className={cls.input} /></div>
              <div><label className={lab}>Promotor</label><input value={f.promotor} onChange={e => muda({ promotor: e.target.value })} className={cls.input} /></div>
              <div><label className={lab}>Tipo</label><input value={f.tipo_evento} onChange={e => muda({ tipo_evento: e.target.value })} placeholder="Feira, congresso, show…" className={cls.input} /></div>
              <div><label className={lab}>Responsável</label><input value={f.colaborador_responsavel} onChange={e => muda({ colaborador_responsavel: e.target.value })} className={cls.input} /></div>
            </div>
            <div><label className={lab}>Observações</label><textarea value={f.observacoes} onChange={e => muda({ observacoes: e.target.value })} rows={3} className={cls.textarea} /></div>
            <p className="text-[11px] text-subtle">O status (Futuro, Em Execução, Finalizado) segue as datas sozinho.</p>
            {auditoria && (
              <div className="border-t border-line pt-3 text-[12px] text-muted">
                <p>Cadastrado por <b className="text-ink">{auditoria.criado_por || 'não registrado (cadastro antigo)'}</b>{auditoria.created_at ? ` em ${quando(auditoria.created_at)}` : ''}.
                  {auditoria.atualizado_por && <> Última alteração por <b className="text-ink">{auditoria.atualizado_por}</b> em {quando(auditoria.updated_at)}.</>}</p>
                {auditoria.datas_confirmadas_por && <p>Datas e horários confirmados por <b className="text-ink">{auditoria.datas_confirmadas_por}</b> em {quando(auditoria.datas_confirmadas_em)}.</p>}
                <button type="button" onClick={verHistorico} className="mt-1 text-accent hover:underline">{historico ? 'Ocultar histórico' : 'Ver histórico de alterações'}</button>
                {historico && (historico.length ? (
                  <ul className="mt-2 space-y-2">
                    {historico.map((h, k) => (
                      <li key={k} className="rounded-md bg-surface-alt px-3 py-2">
                        <p className="text-ink"><b>{h.acao === 'CADASTROU' ? 'Cadastrou' : 'Alterou'}</b> · {h.usuario} · {quando(h.criado_em)}{h.datas_confirmadas ? ' · confirmou datas e horários' : ''}</p>
                        {h.alteracoes && Object.entries(h.alteracoes).map(([campo, v]) => (
                          <p key={campo}>{campo}: {h.acao === 'CADASTROU' ? String(v.para ?? '—') : <>{String(v.de ?? '—')} → {String(v.para ?? '—')}</>}</p>
                        ))}
                        {h.justificativa_duplicidade && <p className="text-amber-700">Havia evento semelhante ({(h.semelhantes || []).map(x => x.nome).join(', ')}). Motivo: {h.justificativa_duplicidade}</p>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-1">Sem alterações registradas (o histórico começou em 16/12/2026).</p>)}
              </div>
            )}
          </div>
        )}
      </Modal>
      {semelhantes && (
        <Modal open zIndex={130} onClose={() => setSemelhantes(null)} title="⚠️ Evento semelhante já cadastrado" maxWidthClassName="max-w-2xl" headerColor="#d97706"
          footer={<div className="flex justify-end gap-2">
            <button onClick={() => setSemelhantes(null)} className={botaoCls('secundario', 'sm')}>Voltar e revisar</button>
            <button onClick={criarMesmoAssim} disabled={salvando} className={botaoCls('alerta', 'sm')}>{eventoId ? 'Salvar mesmo assim' : 'Criar novo mesmo assim'}</button>
          </div>}>
          <p className="text-sm text-ink">Encontramos {semelhantes.length === 1 ? 'um evento parecido' : `${semelhantes.length} eventos parecidos`} com este. <b>Prefira usar o cadastro existente</b> para não duplicar a programação da operação.</p>
          <ul className="space-y-2">
            {semelhantes.map(x => (
              <li key={x.id} className="rounded-lg border border-line px-3 py-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">{x.nome}</p>
                    <p className="text-xs text-muted">{periodoTxt(x.data_inicial, x.data_final)}{x.local ? ` · 📍 ${x.local}` : ''}{x.promotor ? ` · Promotor ${x.promotor}` : ''}</p>
                    <p className="mt-1 flex flex-wrap gap-1">{x.motivos.map(m => <span key={m} className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">{m}</span>)}</p>
                  </div>
                  {onAbrirEvento && <button onClick={() => { setSemelhantes(null); onAbrirEvento(x.id); }} className={`${botaoCls('primario', 'sm')} shrink-0`}>Usar este cadastro</button>}
                </div>
              </li>
            ))}
          </ul>
          <div>
            <label className={lab}>É mesmo outro evento? Explique por quê (obrigatório para {eventoId ? 'salvar' : 'criar'})</label>
            <textarea value={justificativa} onChange={e => setJustificativa(e.target.value)} rows={2} placeholder="Ex.: outra edição, outro pavilhão, evento paralelo no mesmo local…" className={cls.textarea} />
          </div>
        </Modal>
      )}
      {alertaDatas && (
        <Modal open zIndex={130} onClose={() => setAlertaDatas(null)} title="📅 Confirme as datas e os horários" maxWidthClassName="max-w-lg" headerColor="#1d4ed8"
          footer={<div className="flex justify-end gap-2">
            <button onClick={() => setAlertaDatas(null)} className={botaoCls('secundario', 'sm')}>Não, revisar</button>
            <button onClick={confirmarDatas} disabled={salvando} className={botaoCls('primario', 'sm')}>{salvando ? 'Salvando…' : 'Sim, confirmo'}</button>
          </div>}>
          <div className="rounded-lg bg-surface-alt px-4 py-3 text-sm">
            <p><b>{f.nome.toUpperCase()}</b></p>
            <p>Inauguração: <b>{br(f.data_inicial)} às {f.hora_inauguracao || '—'}</b></p>
            <p>Evento: {periodoTxt(f.data_inicial, f.data_final || f.data_inicial)}</p>
            <p>Desmontagem: <b>{br(f.data_desmontagem)} às {f.hora_desmontagem || '—'}</b></p>
            {local && <p>Local: {local.nome}</p>}
          </div>
          <p className="text-sm font-medium text-ink">{alertaDatas}</p>
        </Modal>
      )}
      {formLocal && (
        <FormLocal key={formLocal.id ?? 'novo'} localId={formLocal.id} accessToken={accessToken} zIndex={120}
          nomeInicial={formLocal.id ? undefined : buscaLocal}
          onClose={() => setFormLocal(null)}
          onSalvo={localCadastrado} />
      )}
    </>
  );
}
