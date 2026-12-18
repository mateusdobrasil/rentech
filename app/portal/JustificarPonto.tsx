"use client";

// app/portal/JustificarPonto.tsx
// Modal aberto a partir de um dia clicável do Espelho de Ponto (ver
// EspelhoPonto.tsx): ponto incompleto (ímpar) oferece incluir a batida
// esquecida; falta (nenhuma batida) oferece incluir batida OU pedir abono.
// O colaborador informa só o HORÁRIO: entrada ou saída sai da ordem dos
// horários do dia (ver app/lib/ponto/marcacoesDia.ts). Em qualquer dos dois
// casos só cria uma solicitação PENDENTE em folha_ponto_whatsapp_solicitacoes
// — a mesma fila/aprovação do fluxo WhatsApp (app/admin/rh/ponto,
// app/admin/operacional/registro-ponto) — nunca grava o ajuste/abono direto.
import { useState } from 'react';
import { solicitarJustificativaBatidaAction, solicitarAbonoDiaAction, urlUploadAtestadoAction, type MinhaSolicitacaoPonto } from './actions/actions-ponto';
import { supabase } from '../lib/supabase';
import type { RegistroDia } from './EspelhoPonto';
import { botaoCls } from '../components/ui/erp';
import { Icone } from '../components/ui/Icone';

const LIMITE_ATESTADO_MB = 10;

const CAMPOS = ['entrada_1', 'saida_1', 'entrada_2', 'saida_2'] as const;
const MAX_BATIDAS_DIA = 4;
const FIM_MADRUGADA = '06:00';

const STATUS_LABEL: Record<MinhaSolicitacaoPonto['status'], string> = {
  PENDENTE: 'Pendente — aguardando análise',
  APROVADA: 'Aprovada',
  REJEITADA: 'Rejeitada',
};
const STATUS_COR: Record<MinhaSolicitacaoPonto['status'], string> = {
  PENDENTE: 'text-amber-600', APROVADA: 'text-green-600', REJEITADA: 'text-red-600',
};

interface Props {
  accessToken: string;
  dataIso: string;
  reg: RegistroDia | undefined;
  falta: boolean;
  solicitacoesDoDia: MinhaSolicitacaoPonto[];
  onClose: () => void;
  onEnviado: () => void;
}

export default function JustificarPonto({ accessToken, dataIso, reg, falta, solicitacoesDoDia, onClose, onEnviado }: Props) {
  const [modo, setModo] = useState<'menu' | 'justificar' | 'abono'>('menu');
  const [horario, setHorario] = useState('');
  const [diaSeguinte, setDiaSeguinte] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState(false);
  const [atestado, setAtestado] = useState<File | null>(null);

  const dataBR = dataIso.split('-').reverse().join('/');
  // Batidas que já valem no dia, em ordem de horário
  // (a coluna é time: vem "15:29:00" — mostra só HH:MM)
  const batidasDoDia = CAMPOS.map(c => reg?.[c]).filter((h): h is string => !!h).map(h => h.slice(0, 5));
  const justificativas = solicitacoesDoDia.filter(s => s.tipo === 'JUSTIFICATIVA_BATIDA');
  const pendentes = justificativas.filter(s => s.status === 'PENDENTE').length;
  const podeIncluir = batidasDoDia.length + pendentes < MAX_BATIDAS_DIA;
  const statusAbono = solicitacoesDoDia.find(s => s.tipo === 'ABONO_DIA');
  const madrugada = !!horario && horario < FIM_MADRUGADA;
  const dataSeguinteBR = (() => {
    const [a, m, d] = dataIso.split('-').map(Number);
    const dt = new Date(Date.UTC(a, m - 1, d + 1));
    return dt.toISOString().slice(0, 10).split('-').reverse().join('/');
  })();

  const abrirInclusao = () => {
    setHorario(''); setDiaSeguinte(false); setMotivo(''); setErro('');
    setModo('justificar');
  };

  const enviarJustificativa = async () => {
    if (!horario) { setErro('Informe o horário.'); return; }
    if (!motivo.trim()) { setErro('Informe o motivo.'); return; }
    setEnviando(true); setErro('');
    const res = await solicitarJustificativaBatidaAction(
      { dataReferencia: dataIso, horario, diaSeguinte: madrugada && diaSeguinte, motivo },
      accessToken
    );
    setEnviando(false);
    if (!res.ok) { setErro(res.erro || 'Erro ao enviar a solicitação.'); return; }
    setSucesso(true);
    onEnviado();
  };

  const enviarAbono = async () => {
    if (!motivo.trim()) { setErro('Informe o motivo.'); return; }
    if (atestado && atestado.size > LIMITE_ATESTADO_MB * 1024 * 1024) { setErro(`O atestado passa de ${LIMITE_ATESTADO_MB} MB. Tire uma foto menor ou envie o PDF.`); return; }
    setEnviando(true); setErro('');
    try {
      // atestado: sobe direto pro Storage privado (link assinado) antes de criar o pedido
      let anexo: { caminho: string; nome: string } | null = null;
      if (atestado) {
        const url = await urlUploadAtestadoAction({ dataReferencia: dataIso, nomeArquivo: atestado.name, tamanho: atestado.size, tipo: atestado.type }, accessToken);
        if (!url.ok) { setErro(url.erro || 'Não foi possível enviar o atestado.'); return; }
        const { error } = await supabase.storage.from(url.info.bucket).uploadToSignedUrl(url.info.caminho, url.info.token, atestado, { contentType: atestado.type || 'application/octet-stream' });
        if (error) { setErro('Não foi possível enviar o atestado: ' + error.message); return; }
        anexo = { caminho: url.info.caminho, nome: atestado.name };
      }
      const res = await solicitarAbonoDiaAction({ dataReferencia: dataIso, motivo, anexo }, accessToken);
      if (!res.ok) { setErro(res.erro || 'Erro ao enviar a solicitação.'); return; }
      setSucesso(true);
      onEnviado();
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 border border-line" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-semibold text-navy">{dataBR}</h3>
            <p className="text-[12px] text-muted font-medium">{falta ? 'Falta' : 'Ponto incompleto'}</p>
          </div>
          <button onClick={onClose} className="text-subtle hover:text-muted text-xl leading-none">✕</button>
        </div>

        {sucesso ? (
          <div className="text-center py-4">
            <div className="text-4xl mb-2"><Icone emoji="✅" /></div>
            <p className="text-sm font-semibold text-navy mb-1">Solicitação enviada!</p>
            <p className="text-xs text-muted mb-4">Ela segue para análise do RH/gestor. Você será avisado pelo WhatsApp quando for decidida.</p>
            <button onClick={onClose} className={`${botaoCls('primario', 'lg')} w-full`}>
              Fechar
            </button>
          </div>
        ) : modo === 'menu' ? (
          <div className="space-y-2">
            <p className="text-xs text-muted font-medium mb-3">
              {falta
                ? 'Você pode pedir abono do dia inteiro, ou incluir uma batida que esqueceu de registrar.'
                : 'Informe o horário da batida que você esqueceu. O sistema organiza entrada e saída pela ordem dos horários.'}
            </p>

            {batidasDoDia.length > 0 && (
              <p className="text-xs text-navy font-semibold mb-2">Batidas do dia: {batidasDoDia.join(', ')}</p>
            )}

            {justificativas.map(sol => (
              <div key={sol.id} className="p-3 rounded-lg border border-line bg-surface-alt">
                <span className="block text-sm font-semibold text-navy">
                  Batida às {sol.horario_solicitado}{sol.dia_seguinte ? ' (madrugada seguinte)' : ''}
                </span>
                <span className={`block text-[11px] font-semibold mt-0.5 ${STATUS_COR[sol.status]}`}>{STATUS_LABEL[sol.status]}</span>
                {sol.status === 'REJEITADA' && sol.motivo_rejeicao && <span className="block text-[11px] text-muted mt-0.5">{sol.motivo_rejeicao}</span>}
              </div>
            ))}

            {podeIncluir ? (
              <button
                onClick={abrirInclusao}
                className="w-full text-left p-3 rounded-lg border border-line hover:border-accent hover:bg-surface-alt transition-colors"
              >
                <span className="block text-sm font-semibold text-navy">Incluir batida esquecida</span>
              </button>
            ) : !falta && (
              <p className="text-xs text-subtle font-medium">O dia já tem {MAX_BATIDAS_DIA} batidas (contando pedidos em análise). Se alguma está errada, fale com o RH.</p>
            )}

            {falta && (
              <button
                disabled={statusAbono?.status === 'PENDENTE'}
                onClick={() => { setMotivo(''); setErro(''); setModo('abono'); }}
                className="w-full text-left p-3 rounded-lg border border-line hover:border-accent hover:bg-surface-alt transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line disabled:hover:bg-white"
              >
                <span className="block text-sm font-semibold text-navy">Pedir abono do dia inteiro</span>
                {statusAbono && <span className={`block text-[11px] font-semibold mt-0.5 ${STATUS_COR[statusAbono.status]}`}>{STATUS_LABEL[statusAbono.status]}</span>}
              </button>
            )}
          </div>
        ) : modo === 'justificar' ? (
          <div className="space-y-3">
            <p className="text-xs text-muted font-semibold ">Incluir batida esquecida</p>
            {batidasDoDia.length > 0 && <p className="text-xs text-muted">Batidas do dia: {batidasDoDia.join(', ')}</p>}
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Horário da batida</label>
              <input
                type="time" value={horario} onChange={e => setHorario(e.target.value)}
                className="h-11 w-full text-[15px] px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
            </div>
            {madrugada && (
              <label className="flex items-start gap-2 p-3 rounded-lg border border-line text-xs font-semibold text-navy cursor-pointer">
                <input type="checkbox" checked={diaSeguinte} onChange={e => setDiaSeguinte(e.target.checked)} className="mt-0.5" />
                <span>Foi na madrugada seguinte ({dataSeguinteBR}), fechando o turno deste dia</span>
              </label>
            )}
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Motivo</label>
              <textarea
                value={motivo} onChange={e => setMotivo(e.target.value)} rows={3}
                placeholder="Ex: esqueci de bater o ponto"
                className="w-full text-[15px] resize-none py-2 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
            </div>
            {erro && <p className="text-xs text-red-600 font-semibold">{erro}</p>}
            <div className="flex gap-2 pt-1">
              <button onClick={() => setModo('menu')} className={`${botaoCls('secundario', 'sm')} flex-1`}>Voltar</button>
              <button
                onClick={enviarJustificativa} disabled={enviando}
                className={`${botaoCls('primario', 'sm')} flex-1`}
              >
                {enviando ? 'Enviando...' : 'Enviar'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Motivo do abono</label>
              <textarea
                value={motivo} onChange={e => setMotivo(e.target.value)} rows={3}
                placeholder="Ex: atestado médico, falta justificada"
                className="w-full text-[15px] resize-none py-2 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-muted mb-1">Atestado (opcional)</label>
              {atestado ? (
                <div className="flex items-center justify-between gap-2 p-3 border border-line rounded-lg bg-surface-alt">
                  <span className="text-xs font-semibold text-navy truncate"><Icone emoji="📎" /> {atestado.name}</span>
                  <button type="button" onClick={() => setAtestado(null)} className="text-[11px] font-semibold text-red-600 shrink-0">Remover</button>
                </div>
              ) : (
                <label className="flex items-center justify-center gap-2 p-3 border-2 border-dashed border-line-strong rounded-lg text-xs font-semibold text-accent cursor-pointer hover:border-accent hover:bg-surface-alt transition-colors">
                  <Icone emoji="📷" /> Foto ou PDF do atestado
                  <input type="file" accept="image/*,application/pdf" className="hidden" onChange={e => { setAtestado(e.target.files?.[0] || null); e.target.value = ''; }} />
                </label>
              )}
              <p className="text-[11px] text-subtle mt-1">Até {LIMITE_ATESTADO_MB} MB. Só o RH vê o atestado. Sem anexo, o pedido segue para análise do mesmo jeito.</p>
            </div>
            {erro && <p className="text-xs text-red-600 font-semibold">{erro}</p>}
            <div className="flex gap-2 pt-1">
              <button onClick={() => setModo('menu')} className={`${botaoCls('secundario', 'sm')} flex-1`}>Voltar</button>
              <button
                onClick={enviarAbono} disabled={enviando}
                className={`${botaoCls('primario', 'sm')} flex-1`}
              >
                {enviando ? 'Enviando...' : 'Enviar'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
