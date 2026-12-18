"use client";

// Janela da ocorrência (avaria/extravio, 2026-12-16): responsabilidade,
// cobrança do cliente (condições → Financeiro formaliza), pedido de
// suspensão/cancelamento (aprovação da gestão), apuração do RH com termo de
// desconto (Autentique) e histórico. Regras em app/lib/locacao/ocorrencias.ts.
import { useState, useEffect, useCallback } from 'react';
import Modal from '../../../components/ui/Modal';
import CampoBusca, { type OpcaoBusca } from '../../../components/ui/CampoBusca';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { Aviso, botaoCls, cls, Selo, type TomSelo } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';
import { formatarMoeda, formatarDataBR, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { buscarFichasAction, urlsFotosAction } from './actions';
import { formalizarOcorrenciaAction } from '../../financeiro/titulos-receber/actions';
import {
  detalheOcorrenciaAction, buscarFuncionariosOcorrenciaAction, definirResponsabilidadeAction, encerrarSemResponsavelAction,
  definirCondicoesClienteAction, pedirSuspensaoCancelamentoAction, decidirPedidoAction, retomarCobrancaAction,
  salvarApuracaoAction, pdfTermoOcorrenciaAction, enviarTermoOcorrenciaAction, cancelarTermoOcorrenciaAction,
  lancarDescontoOcorrenciaAction, urlTermoAssinadoAction, type PapeisOcorrencia,
} from './actions-ocorrencias';
import { lerValorBR } from './FormAvaria';

export const SITUACAO: Record<string, { r: string; rCliente?: string; rOper?: string; tom: TomSelo }> = {
  ABERTA: { r: 'Aberta', rCliente: 'Cobrança a definir', tom: 'alerta' },
  EM_APURACAO: { r: 'Apuração do RH', tom: 'roxo' },
  DEFINIDA: { r: 'Definida', rCliente: 'A formalizar (Financeiro)', rOper: 'Termo / desconto', tom: 'info' },
  FORMALIZADA: { r: 'Formalizada', rCliente: 'Cobrança formalizada', rOper: 'Descontando em folha', tom: 'navy' },
  RESOLVIDA: { r: 'Resolvida', tom: 'sucesso' },
  SUSPENSA: { r: 'Cobrança suspensa', tom: 'neutro' },
  CANCELADA: { r: 'Cobrança cancelada', tom: 'neutro' },
};
export const rotuloSituacao = (a: { situacao: string; responsabilidade: string }) => {
  const s = SITUACAO[a.situacao];
  if (!s) return a.situacao;
  return (a.responsabilidade === 'CLIENTE' ? s.rCliente : a.responsabilidade === 'OPERACIONAL' ? s.rOper : null) || s.r;
};
export const RESP: Record<string, string> = { CLIENTE: 'Cliente', OPERACIONAL: 'Operacional', A_DEFINIR: 'A apurar', SEM_RESPONSAVEL: 'Sem responsável' };
const TERMO: Record<string, { r: string; tom: TomSelo }> = {
  NAO_ENVIADO: { r: 'Termo não enviado', tom: 'neutro' }, ENVIADO: { r: 'Termo enviado', tom: 'info' }, VISUALIZADO: { r: 'Termo visualizado', tom: 'info' },
  ASSINADO: { r: 'Termo assinado', tom: 'sucesso' }, REJEITADO: { r: 'Termo RECUSADO', tom: 'perigo' }, CANCELADO: { r: 'Termo cancelado', tom: 'neutro' },
};
const GRAV: Record<string, string> = { LEVE: 'Leve', MEDIA: 'Média', GRAVE: 'Grave', PERDA_TOTAL: 'Perda total' };
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const arred = (v: number) => Math.round(v * 100) / 100;
const br = (v: number | null | undefined) => (v == null || !Number.isFinite(Number(v)) ? '' : numeroParaMoedaBR(Number(v)));
const somarDias = (iso: string, d: number) => { const x = new Date(`${iso}T12:00:00`); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
const mesAtual = () => new Date().toISOString().slice(0, 7);
const mesBR = (am: string) => (am ? am.split('-').reverse().join('/') : '—');
function dividir(total: number, p: number) {
  const q = Math.max(1, Math.floor(p)); const base = Math.floor((total / q) * 100) / 100;
  const v = Array.from({ length: q }, () => base); v[q - 1] = arred(total - base * (q - 1)); return v;
}
const labelCls = cls.rotulo, inputCls = cls.input;

interface LinhaResp { id?: number | null; funcionario_id: string; funcionario_nome: string; valor: string; abatimento: string; parcelas: string; mes_inicio: string; observacao: string; termo_status?: string }

export default function ModalOcorrencia({ id, accessToken, onFechar, onMudou }: { id: number; accessToken: string; onFechar: () => void; onMudou: () => void }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [d, setD] = useState<{ caso: any; responsaveis: any[]; eventos: any[]; titulos: any[]; papeis: PapeisOcorrencia } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [fotos, setFotos] = useState<Record<string, string>>({});

  const carregar = useCallback(async () => {
    const r = await detalheOcorrenciaAction(id, accessToken);
    if (!r.ok) { toast(r.erro || 'Erro.', 'error'); onFechar(); return; }
    setD(r.info);
  }, [id, accessToken, toast, onFechar]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => {
    const c = d?.caso?.fotos || [];
    if (c.length) urlsFotosAction(c, accessToken).then(r => { if (r.ok) setFotos(r.info); });
  }, [d?.caso?.fotos, accessToken]);

  const executar = async (fn: () => Promise<{ ok: boolean; erro?: string; info?: any }>, msg: string) => {
    setOcupado(true);
    try {
      const r = await fn();
      if (!r.ok) { toast(r.erro || 'Erro.', 'error'); return null; }
      if (msg) toast(msg, 'success');
      for (const a of (r.info?.avisos || []) as string[]) toast(a, 'info');
      await carregar(); onMudou();
      return r;
    } finally { setOcupado(false); }
  };

  if (!d) return <Modal open onClose={onFechar} title={`Ocorrência #${id}`} maxWidthClassName="max-w-4xl"><p className="text-sm text-gray-400 py-8 text-center">Carregando...</p></Modal>;
  const a = d.caso, p = d.papeis;
  const encerrada = ['RESOLVIDA', 'CANCELADA'].includes(a.situacao);
  const temTitulos = d.titulos.some(t => t.status !== 'CANCELADO');
  const termoAtivo = d.responsaveis.some(r => ['ENVIADO', 'VISUALIZADO', 'ASSINADO'].includes(r.termo_status));
  const podeMudarResp = !encerrada && ['ABERTA', 'EM_APURACAO', 'DEFINIDA'].includes(a.situacao) && !temTitulos && !termoAtivo;
  const equipamento = `${a.patrimonio_numero ? `${a.patrimonio_numero} · ` : `${Number(a.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}× `}${a.produto_nome || ''}`;
  const indenizacao = a.valor_indenizacao ? n(a.valor_indenizacao) * (a.patrimonio_id ? 1 : n(a.quantidade) || 1) : null;

  return (
    <Modal open onClose={onFechar} title={`${a.tipo === 'EXTRAVIO' ? 'Extravio' : 'Avaria'} #${a.id}`} maxWidthClassName="max-w-4xl"
      footer={<div className="flex justify-end"><button onClick={onFechar} className={botaoCls('secundario', 'sm')}>Fechar</button></div>}>
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="text-sm space-y-1 min-w-0">
          <p className="font-bold text-navy">{equipamento} <span className="text-xs font-semibold text-red-600">· {a.tipo === 'EXTRAVIO' ? 'Extravio' : GRAV[a.gravidade]}</span></p>
          <p>{a.descricao}</p>
          <p className="text-xs text-gray-500">Registrada em {new Date(a.registrada_em).toLocaleString('pt-BR')} por {a.registrada_por}{a.ficha_id ? ` · OS ${a.ficha?.p2s_numero || ''}` : ''}{a.manutencao_id ? ` · manutenção #${a.manutencao_id}` : ''}{a.sublocacao_id ? ' · equipamento sublocado' : ''}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Selo tom={SITUACAO[a.situacao]?.tom}>{rotuloSituacao(a)}</Selo>
          <Selo tom="neutro">Responsabilidade: {RESP[a.responsabilidade] || a.responsabilidade}</Selo>
          {a.pedido_status === 'PENDENTE' && <Selo tom="alerta">Pedido aguardando a gestão</Selo>}
        </div>
      </div>
      {(a.fotos || []).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {(a.fotos as string[]).map(c => fotos[c]
            ? <a key={c} href={fotos[c]} target="_blank" rel="noreferrer"><img src={fotos[c]} alt="foto" className="w-20 h-20 object-cover rounded-lg border border-line" /></a>
            : <div key={c} className="w-20 h-20 rounded-lg bg-gray-100 animate-pulse" />)}
        </div>
      )}

      {/* Pedido pendente (gestão) */}
      {a.pedido_status === 'PENDENTE' && <BlocoDecisao a={a} p={p} ocupado={ocupado} executar={executar} accessToken={accessToken} />}

      {/* Responsabilidade */}
      {podeMudarResp && <BlocoResponsabilidade a={a} p={p} ocupado={ocupado} executar={executar} accessToken={accessToken} confirmar={confirmar} />}

      {a.responsabilidade === 'CLIENTE' && (
        <BlocoCliente a={a} p={p} titulos={d.titulos} indenizacao={indenizacao} ocupado={ocupado} executar={executar} accessToken={accessToken} confirmar={confirmar} />
      )}
      {a.responsabilidade === 'OPERACIONAL' && (
        <BlocoApuracao a={a} p={p} responsaveis={d.responsaveis} indenizacao={indenizacao} ocupado={ocupado} executar={executar} accessToken={accessToken} confirmar={confirmar} toast={toast} />
      )}
      {a.responsabilidade === 'A_DEFINIR' && !encerrada && (
        <Aviso tom="info" titulo={a.situacao === 'ABERTA' ? 'Sem responsável definido' : 'Em apuração'}>O RH define acima de quem é a responsabilidade — cliente, operacional (funcionários) ou encerrar sem responsável.</Aviso>
      )}
      {a.responsabilidade === 'SEM_RESPONSAVEL' && <Aviso tom="neutro" titulo="Encerrada sem responsável">{a.apuracao_conclusao || '—'} <span className="text-xs text-gray-500">({a.apurado_por}, {a.apurado_em ? new Date(a.apurado_em).toLocaleString('pt-BR') : ''})</span></Aviso>}

      {/* Histórico */}
      <div>
        <p className="text-xs font-bold text-navy uppercase tracking-wide mb-2">Histórico</p>
        {d.eventos.length === 0 ? <p className="text-xs text-gray-400">Sem registros (ocorrência anterior ao controle de histórico).</p> : (
          <ol className="border-l-2 border-line ml-1 space-y-2">
            {d.eventos.map(e => (
              <li key={e.id} className="pl-3 relative">
                <span className="absolute -left-[5px] top-1.5 w-2 h-2 rounded-full bg-accent" />
                <p className="text-[11px] text-gray-500">{new Date(e.criado_em).toLocaleString('pt-BR')} · {e.usuario}</p>
                <p className="text-xs">{e.texto}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Modal>
  );
}

type Exec = (fn: () => Promise<{ ok: boolean; erro?: string; info?: any }>, msg: string) => Promise<any>;
type Confirmar = ReturnType<typeof useConfirm>;

// ----------------------------------------------------------------------------
function BlocoDecisao({ a, p, ocupado, executar, accessToken }: { a: any; p: PapeisOcorrencia; ocupado: boolean; executar: Exec; accessToken: string }) {
  const [obs, setObs] = useState('');
  return (
    <div className="rounded-lg border-2 border-amber-300 bg-amber-50 p-3 space-y-2">
      <p className="text-sm font-bold text-amber-900"><Icone emoji="⏳" /> Pedido para {a.pedido_tipo === 'SUSPENDER' ? 'SUSPENDER' : 'CANCELAR'} a cobrança</p>
      <p className="text-xs text-amber-900">{a.pedido_por} em {new Date(a.pedido_em).toLocaleString('pt-BR')}: “{a.pedido_justificativa}”</p>
      {p.gestao ? (
        <>
          <input value={obs} onChange={e => setObs(e.target.value)} placeholder="Observação da decisão (obrigatória para rejeitar)" className={inputCls} />
          <div className="flex flex-wrap gap-2">
            <button disabled={ocupado} onClick={() => executar(() => decidirPedidoAction(a.id, true, obs, accessToken), 'Pedido aprovado.')} className={botaoCls('sucesso', 'sm')}>Aprovar</button>
            <button disabled={ocupado} onClick={() => executar(() => decidirPedidoAction(a.id, false, obs, accessToken), 'Pedido rejeitado — a cobrança segue.')} className={botaoCls('perigo', 'sm')}>Rejeitar</button>
          </div>
          {a.pedido_tipo === 'CANCELAR' && <p className="text-[11px] text-amber-800">Aprovar cancela os títulos em aberto (e baixa o boleto no Itaú, se emitido).</p>}
        </>
      ) : <p className="text-[11px] text-amber-800">Aguardando Administrador ou Diretoria.</p>}
    </div>
  );
}

// ----------------------------------------------------------------------------
function BlocoResponsabilidade({ a, p, ocupado, executar, accessToken, confirmar }: { a: any; p: PapeisOcorrencia; ocupado: boolean; executar: Exec; accessToken: string; confirmar: Confirmar }) {
  const [aberto, setAberto] = useState(a.responsabilidade === 'A_DEFINIR');
  const [resp, setResp] = useState<'CLIENTE' | 'OPERACIONAL' | 'A_DEFINIR'>(a.responsabilidade === 'SEM_RESPONSAVEL' ? 'A_DEFINIR' : a.responsabilidade);
  const [ficha, setFicha] = useState<OpcaoBusca | null>(null);
  const [funcs, setFuncs] = useState<{ id: string; nome: string }[]>([]);
  const [justif, setJustif] = useState('');
  const buscarFichas = useCallback(async (t: string) => { const r = await buscarFichasAction(t, a.empresa_id, accessToken); return r.ok ? r.info : []; }, [a.empresa_id, accessToken]);
  const buscarFunc = useCallback(async (t: string) => {
    const r = await buscarFuncionariosOcorrenciaAction(t, accessToken);
    return r.ok ? (r.info as any[]).map(f => ({ id: f.id, nome: f.nome, detalhe: f.cargo || undefined })) : [];
  }, [accessToken]);
  const tirarDoCliente = a.responsabilidade === 'CLIENTE';
  if (tirarDoCliente && !p.gestao) return null; // vendedora/financeiro: pedido de cancelamento
  const podeEncerrar = tirarDoCliente ? p.gestao : (p.rh || p.gestao);
  if (!aberto) {
    return (
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setAberto(true)} className={botaoCls('secundario', 'sm')}>Mudar responsabilidade</button>
      </div>
    );
  }
  const salvar = async () => {
    if (resp === 'CLIENTE' && !ficha && !a.parceiro_id) return executar(async () => ({ ok: false, erro: 'Escolha a OS do cliente responsável.' }), '');
    await executar(() => definirResponsabilidadeAction(a.id, { responsabilidade: resp, funcionarios: resp === 'OPERACIONAL' ? funcs : [], ficha_id: ficha ? Number(ficha.id) : undefined }, accessToken), 'Responsabilidade atualizada.');
  };
  const encerrar = async () => {
    if (!(await confirmar({ title: 'Encerrar sem responsável?', message: 'Ninguém será cobrado por esta ocorrência. A justificativa fica no histórico.', confirmLabel: 'Encerrar' }))) return;
    await executar(() => encerrarSemResponsavelAction(a.id, justif, accessToken), 'Ocorrência encerrada sem responsável.');
  };
  return (
    <div className="rounded-lg border border-line p-3 space-y-3">
      <p className="text-xs font-bold text-navy uppercase tracking-wide">Responsabilidade</p>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {([['CLIENTE', 'Cliente', 'Cobrança via Comercial/Financeiro'], ['OPERACIONAL', 'Operacional', 'Funcionário(s) — desconto com termo assinado'], ['A_DEFINIR', a.situacao === 'ABERTA' ? 'Apurar (RH)' : 'Continuar apurando', a.situacao === 'ABERTA' ? 'Manda para a apuração do RH' : 'Fica com o RH']] as const).map(([v, r, dd]) => (
          <button key={v} type="button" onClick={() => setResp(v)} className={`text-left p-2 rounded-lg border-2 ${resp === v ? 'border-accent bg-blue-50' : 'border-line'}`}>
            <p className="text-xs font-bold text-navy">{r}</p><p className="text-[11px] text-gray-500 leading-tight">{dd}</p>
          </button>
        ))}
      </div>
      {resp === 'CLIENTE' && (
        <div><label className={labelCls}>OS / cliente responsável {a.parceiro_id ? '(deixe vazio para manter o atual)' : ''}</label>
          <CampoBusca placeholder="Buscar pelo cliente ou nº da OS..." buscar={buscarFichas} valor={ficha} onEscolher={setFicha} onLimpar={() => setFicha(null)} /></div>
      )}
      {resp === 'OPERACIONAL' && (
        <div className="space-y-2">
          <label className={labelCls}>Funcionário(s) — pode deixar para a apuração</label>
          <CampoBusca placeholder="Buscar funcionário..." buscar={buscarFunc} valor={null} onEscolher={o => setFuncs(l => l.some(f => f.id === String(o.id)) ? l : [...l, { id: String(o.id), nome: o.nome }])} />
          <div className="flex flex-wrap gap-1.5">{funcs.map(f => <span key={f.id} className="inline-flex items-center gap-1 text-xs font-semibold bg-surface-alt border border-line rounded-full px-2 py-0.5">{f.nome}<button type="button" onClick={() => setFuncs(l => l.filter(x => x.id !== f.id))} className="text-gray-400 hover:text-red-600">×</button></span>)}</div>
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-center">
        <button disabled={ocupado} onClick={salvar} className={botaoCls('primario', 'sm')}>Salvar responsabilidade</button>
        {a.responsabilidade !== 'A_DEFINIR' && <button onClick={() => setAberto(false)} className={botaoCls('fantasma', 'sm')}>Cancelar</button>}
      </div>
      {podeEncerrar && (
        <div className="border-t border-line pt-3 space-y-2">
          <label className={labelCls}>Ninguém responde (desgaste, caso fortuito…) — justificativa</label>
          <div className="flex flex-col md:flex-row gap-2">
            <input value={justif} onChange={e => setJustif(e.target.value)} placeholder="Ex.: desgaste natural de uso; lâmpada no fim da vida útil" className={inputCls} />
            <button disabled={ocupado} onClick={encerrar} className={`${botaoCls('secundario', 'sm')} whitespace-nowrap`}>Encerrar sem responsável</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
function BlocoCliente({ a, p, titulos, indenizacao, ocupado, executar, accessToken, confirmar }: { a: any; p: PapeisOcorrencia; titulos: any[]; indenizacao: number | null; ocupado: boolean; executar: Exec; accessToken: string; confirmar: Confirmar }) {
  const hoje = new Date().toISOString().slice(0, 10);
  const [valor, setValor] = useState(br(a.valor_cobranca) || br(indenizacao));
  const [parcelas, setParcelas] = useState(String(a.parcelas || 1));
  const [venc, setVenc] = useState(a.primeiro_vencimento || somarDias(hoje, 7));
  const [intervalo, setIntervalo] = useState(String(a.intervalo_dias || 30));
  const [conserto, setConserto] = useState<string>(a.conserto_por || (a.tipo === 'EXTRAVIO' ? '' : 'LOCADORA'));
  const [condicao, setCondicao] = useState(a.condicao_pagamento || '');
  const [ficha, setFicha] = useState<OpcaoBusca | null>(null);
  const [pedido, setPedido] = useState<'SUSPENDER' | 'CANCELAR' | null>(null);
  const [justif, setJustif] = useState('');
  const buscarFichas = useCallback(async (t: string) => { const r = await buscarFichasAction(t, a.empresa_id, accessToken); return r.ok ? r.info : []; }, [a.empresa_id, accessToken]);
  const editavel = p.cobranca && ['ABERTA', 'DEFINIDA'].includes(a.situacao) && a.pedido_status !== 'PENDENTE';
  const v = lerValorBR(valor);
  const prev = v && v > 0 && n(parcelas) >= 1 ? dividir(v, n(parcelas)) : [];
  const ativos = titulos.filter(t => t.status !== 'CANCELADO');

  const salvar = () => {
    if (v === null || Number.isNaN(v)) return executar(async () => ({ ok: false, erro: 'Valor inválido.' }), '');
    return executar(() => definirCondicoesClienteAction(a.id, {
      valor: v, parcelas: n(parcelas), primeiro_vencimento: venc, intervalo_dias: n(intervalo), condicao, conserto_por: (conserto || null) as any,
      ficha_id: ficha ? Number(ficha.id) : null,
    }, accessToken), 'Condições salvas — o Financeiro foi avisado para formalizar.');
  };
  const formalizar = async () => {
    if (!(await confirmar({ title: 'Formalizar a cobrança?', message: `Gera ${a.parcelas || 1} título(s) a receber para ${a.cliente_nome || 'o cliente'}, total ${formatarMoeda(n(a.valor_cobranca))}.`, confirmLabel: 'Gerar títulos' }))) return;
    await executar(() => formalizarOcorrenciaAction(a.id, accessToken), 'Cobrança formalizada — títulos em Financeiro → Títulos a Receber.');
  };
  const pedir = async () => {
    if (!pedido) return;
    const r = await executar(() => pedirSuspensaoCancelamentoAction(a.id, pedido, justif, accessToken), 'Pedido enviado para a gestão.');
    if (r) { setPedido(null); setJustif(''); }
  };

  return (
    <div className="rounded-lg border border-line p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-navy uppercase tracking-wide">Cobrança do cliente</p>
        <p className="text-xs text-gray-600">{a.cliente_nome || <span className="text-red-600 font-semibold">sem cliente vinculado</span>}{a.vendedor_nome ? ` · vendedor(a) ${a.vendedor_nome}` : ''}</p>
      </div>
      {editavel ? (
        <>
          {!a.parceiro_id && (
            <div><label className={labelCls}>OS do cliente responsável *</label>
              <CampoBusca placeholder="Buscar pelo cliente ou nº da OS..." buscar={buscarFichas} valor={ficha} onEscolher={setFicha} onLimpar={() => setFicha(null)} /></div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div><label className={labelCls}>Valor total</label><input placeholder="0,00" value={valor} onChange={e => setValor(mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} />
              {indenizacao ? <p className="text-[11px] text-gray-500 mt-1">Indenização: {formatarMoeda(indenizacao)}</p> : null}</div>
            <div><label className={labelCls}>Parcelas</label><select value={parcelas} onChange={e => setParcelas(e.target.value)} className={inputCls}>{Array.from({ length: 24 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}x</option>)}</select></div>
            <div><label className={labelCls}>1º vencimento</label><input type="date" value={venc} min={hoje} onChange={e => setVenc(e.target.value)} className={inputCls} /></div>
            <div><label className={labelCls}>Intervalo (dias)</label><input value={intervalo} onChange={e => setIntervalo(e.target.value)} inputMode="numeric" disabled={n(parcelas) <= 1} className={inputCls} /></div>
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            {a.tipo !== 'EXTRAVIO' && (
              <div><label className={labelCls}>Quem faz o conserto</label>
                <select value={conserto} onChange={e => setConserto(e.target.value)} className={inputCls}>
                  <option value="LOCADORA">A locadora (cobra o custo do cliente)</option>
                  <option value="FORNECEDOR">Assistência / fornecedor</option>
                  <option value="CLIENTE">O cliente providencia o conserto</option>
                </select></div>
            )}
            <div><label className={labelCls}>Condição combinada (opcional)</label><input value={condicao} onChange={e => setCondicao(e.target.value)} placeholder="Ex.: boleto; desconto de 10% à vista combinado com o cliente" className={inputCls} /></div>
          </div>
          {prev.length > 0 && <p className="text-[11px] text-gray-600">{prev.length}x de {formatarMoeda(prev[0])}{prev.length > 1 && prev[prev.length - 1] !== prev[0] ? ` (última ${formatarMoeda(prev[prev.length - 1])})` : ''} · vencimentos {prev.slice(0, 4).map((_, i) => formatarDataBR(somarDias(venc, i * (n(intervalo) || 30)))).join(', ')}{prev.length > 4 ? '…' : ''}</p>}
          <button disabled={ocupado} onClick={salvar} className={botaoCls('primario', 'sm')}>{a.situacao === 'DEFINIDA' ? 'Atualizar condições' : 'Definir condições e enviar ao Financeiro'}</button>
        </>
      ) : a.situacao !== 'ABERTA' && n(a.valor_cobranca) > 0 ? (
        <p className="text-sm">{formatarMoeda(n(a.valor_cobranca))} em {a.parcelas || 1}x · 1º vencimento {formatarDataBR(a.primeiro_vencimento)}{n(a.parcelas) > 1 ? `, a cada ${a.intervalo_dias} dias` : ''}{a.conserto_por ? ` · conserto: ${a.conserto_por === 'CLIENTE' ? 'cliente' : a.conserto_por === 'FORNECEDOR' ? 'fornecedor' : 'locadora'}` : ''}{a.condicao_pagamento ? ` · ${a.condicao_pagamento}` : ''}<span className="block text-[11px] text-gray-500">Definido por {a.definida_por}</span></p>
      ) : (
        <p className="text-xs text-gray-500">Condições ainda não definidas — Comercial ou Financeiro definem valor, parcelas e quem conserta.</p>
      )}

      {a.situacao === 'DEFINIDA' && a.pedido_status !== 'PENDENTE' && (
        p.financeiro
          ? <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3"><button disabled={ocupado} onClick={formalizar} className={botaoCls('sucesso', 'sm')}><Icone emoji="💵" /> Formalizar cobrança ({a.parcelas || 1} título{n(a.parcelas) > 1 ? 's' : ''})</button><span className="text-[11px] text-emerald-800">Gera os títulos a receber com as parcelas acima.</span></div>
          : <p className="text-[11px] text-gray-500">Aguardando o Financeiro formalizar a cobrança.</p>
      )}

      {ativos.length > 0 && (
        <table className="w-full text-xs">
          <thead><tr className="text-left text-gray-500"><th className="py-1">Título</th><th>Parcela</th><th>Vencimento</th><th>Situação</th><th className="text-right">Valor</th></tr></thead>
          <tbody>{titulos.map(t => (
            <tr key={t.id} className={`border-t border-line ${t.status === 'CANCELADO' ? 'text-gray-400 line-through' : ''}`}>
              <td className="py-1">#{t.id}</td><td>{t.parcela || 1}/{t.total_parcelas || 1}</td><td>{formatarDataBR(t.vencimento)}</td>
              <td>{t.status === 'PAGO' ? <Selo tom="sucesso">Pago</Selo> : t.status === 'CANCELADO' ? 'Cancelado' : t.vencimento < hoje ? <Selo tom="perigo">Vencido</Selo> : <Selo tom="info">Em aberto</Selo>}</td>
              <td className="text-right">{formatarMoeda(n(t.valor))}</td>
            </tr>
          ))}</tbody>
        </table>
      )}

      {a.situacao === 'SUSPENSA' && (
        <Aviso tom="neutro" titulo="Cobrança suspensa">Aprovada por {a.decisao_por}{a.decisao_obs ? `: ${a.decisao_obs}` : ''}.
          {p.gestao && <button disabled={ocupado} onClick={() => executar(() => retomarCobrancaAction(a.id, accessToken), 'Cobrança retomada.')} className={`${botaoCls('secundario', 'sm')} ml-2`}>Retomar cobrança</button>}
        </Aviso>
      )}
      {a.pedido_status === 'REJEITADO' && <p className="text-[11px] text-gray-600">Último pedido ({a.pedido_tipo === 'SUSPENDER' ? 'suspensão' : 'cancelamento'}) rejeitado por {a.decisao_por}{a.decisao_obs ? `: ${a.decisao_obs}` : ''}.</p>}

      {p.cobranca && !['RESOLVIDA', 'CANCELADA'].includes(a.situacao) && a.pedido_status !== 'PENDENTE' && (
        pedido ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
            <label className={labelCls}>Justificativa para {pedido === 'SUSPENDER' ? 'suspender' : 'cancelar'} a cobrança (vai para Administrador/Diretoria)</label>
            <textarea value={justif} onChange={e => setJustif(e.target.value)} rows={2} className={cls.textarea} placeholder="Ex.: cliente estratégico, negociação do próximo evento em andamento" />
            <div className="flex gap-2"><button disabled={ocupado} onClick={pedir} className={botaoCls('alerta', 'sm')}>Enviar pedido</button><button onClick={() => setPedido(null)} className={botaoCls('fantasma', 'sm')}>Cancelar</button></div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {a.situacao !== 'SUSPENSA' && <button onClick={() => setPedido('SUSPENDER')} className={botaoCls('secundario', 'sm')}>Pedir suspensão</button>}
            <button onClick={() => setPedido('CANCELAR')} className={botaoCls('secundario', 'sm')}>Pedir cancelamento</button>
          </div>
        )
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
function BlocoApuracao({ a, p, responsaveis, indenizacao, ocupado, executar, accessToken, confirmar, toast }: { a: any; p: PapeisOcorrencia; responsaveis: any[]; indenizacao: number | null; ocupado: boolean; executar: Exec; accessToken: string; confirmar: Confirmar; toast: ReturnType<typeof useToast> }) {
  const mes = mesAtual();
  const [total, setTotal] = useState(br(a.valor_cobranca) || br(indenizacao));
  const [conclusao, setConclusao] = useState(a.apuracao_conclusao || '');
  const [linhas, setLinhas] = useState<LinhaResp[]>(() => responsaveis.map(r => ({
    id: r.id, funcionario_id: r.funcionario_id, funcionario_nome: r.funcionario_nome, valor: br(r.valor), abatimento: br(r.abatimento) || '0',
    parcelas: String(r.parcelas || 1), mes_inicio: r.mes_inicio || mes, observacao: r.observacao || '', termo_status: r.termo_status,
  })));
  const buscarFunc = useCallback(async (t: string) => {
    const r = await buscarFuncionariosOcorrenciaAction(t, accessToken);
    return r.ok ? (r.info as any[]).map(f => ({ id: f.id, nome: f.nome, detalhe: f.cargo || undefined })) : [];
  }, [accessToken]);
  const editavel = p.rh && ['ABERTA', 'EM_APURACAO', 'DEFINIDA'].includes(a.situacao);
  const travada = (l: LinhaResp) => ['ENVIADO', 'VISUALIZADO', 'ASSINADO'].includes(l.termo_status || '');
  const tot = lerValorBR(total) || 0;
  const somaPartes = linhas.reduce((s, l) => s + (lerValorBR(l.valor) || 0), 0);
  const set = (i: number, k: keyof LinhaResp, v: string) => setLinhas(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const dividirIgual = () => {
    const livres = linhas.filter(l => !travada(l));
    if (!livres.length || !(tot > 0)) return;
    const resto = tot - linhas.filter(travada).reduce((s, l) => s + (lerValorBR(l.valor) || 0), 0);
    const partes = dividir(Math.max(0, resto), livres.length);
    let k = 0;
    setLinhas(ls => ls.map(l => (travada(l) ? l : { ...l, valor: br(partes[k++]) })));
  };
  const salvar = () => executar(() => salvarApuracaoAction(a.id, {
    valor_total: tot, conclusao,
    responsaveis: linhas.map(l => ({ id: l.id, funcionario_id: l.funcionario_id, valor: lerValorBR(l.valor) || 0, abatimento: lerValorBR(l.abatimento) || 0, parcelas: n(l.parcelas) || 1, mes_inicio: l.mes_inicio, observacao: l.observacao })),
  }, accessToken), 'Apuração salva.');

  const verTermo = async (respId: number) => {
    const r = await pdfTermoOcorrenciaAction(respId, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    const blob = new Blob([Uint8Array.from(atob(r.info.base64), c => c.charCodeAt(0))], { type: 'application/pdf' });
    window.open(URL.createObjectURL(blob), '_blank');
  };
  const enviar = async (r: any, teste: boolean) => {
    if (!teste && !(await confirmar({ title: 'Enviar o termo para assinatura?', message: `${r.funcionario_nome} recebe o link da Autentique (WhatsApp ou e-mail da Ficha do RH). Assinado, o desconto entra na folha automaticamente.`, confirmLabel: 'Enviar' }))) return;
    const x = await executar(() => enviarTermoOcorrenciaAction(r.id, teste, accessToken), teste ? 'Termo de TESTE criado (sandbox — não lança desconto).' : 'Termo enviado para assinatura.');
    if (x?.info?.link && teste) window.open(x.info.link, '_blank');
  };
  const verAssinado = async (respId: number) => {
    const r = await urlTermoAssinadoAction(respId, accessToken);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    window.open(r.info.url, '_blank');
  };

  return (
    <div className="rounded-lg border border-line p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-navy uppercase tracking-wide">Apuração do RH — responsabilidade do operacional</p>
        {a.apurado_por && <p className="text-[11px] text-gray-500">Apurado por {a.apurado_por}</p>}
      </div>
      <Aviso tom="neutro">Desconto em folha por dano só com o <strong>termo de autorização assinado</strong> pelo funcionário (CLT art. 462 §1º). Respeite o limite do desconto mensal — prefira mais parcelas a uma parcela que comprometa o salário.</Aviso>
      {editavel ? (
        <>
          <div className="grid md:grid-cols-4 gap-3">
            <div><label className={labelCls}>Prejuízo total</label><input placeholder="0,00" value={total} onChange={e => setTotal(mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} />
              {indenizacao ? <p className="text-[11px] text-gray-500 mt-1">Indenização: {formatarMoeda(indenizacao)}</p> : null}</div>
            <div className="md:col-span-3"><label className={labelCls}>Conclusão da apuração *</label><textarea value={conclusao} onChange={e => setConclusao(e.target.value)} rows={2} className={cls.textarea} placeholder="O que foi apurado: como aconteceu, quem estava responsável pelo equipamento, testemunhas..." /></div>
          </div>
          <div className="space-y-2">
            {linhas.map((l, i) => {
              const liq = Math.max(0, (lerValorBR(l.valor) || 0) - (lerValorBR(l.abatimento) || 0));
              const parc = liq > 0 ? dividir(liq, n(l.parcelas) || 1)[0] : 0;
              const tr = travada(l);
              return (
                <div key={l.funcionario_id} className={`rounded-lg border p-2 ${tr ? 'border-emerald-200 bg-emerald-50/40' : 'border-line'}`}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <p className="text-sm font-semibold text-navy">{l.funcionario_nome}{tot > 0 && (lerValorBR(l.valor) || 0) > 0 ? <span className="text-[11px] text-gray-500 font-normal"> · {Math.round(((lerValorBR(l.valor) || 0) / tot) * 1000) / 10}%</span> : null}</p>
                    {tr ? <Selo tom="sucesso">termo {l.termo_status === 'ASSINADO' ? 'assinado' : 'enviado'} — valores travados</Selo>
                      : <button onClick={() => setLinhas(ls => ls.filter((_, j) => j !== i))} className="text-xs text-red-600 hover:underline">tirar</button>}
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                    <div><label className={labelCls}>Parte</label><input placeholder="0,00" value={l.valor} disabled={tr} onChange={e => set(i, 'valor', mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
                    <div><label className={labelCls}>Abatimento</label><input placeholder="0,00" value={l.abatimento} disabled={tr} onChange={e => set(i, 'abatimento', mascaraMoedaBR(e.target.value))} inputMode="numeric" className={`${inputCls} text-right tabular-nums`} /></div>
                    <div><label className={labelCls}>Parcelas</label><select value={l.parcelas} disabled={tr} onChange={e => set(i, 'parcelas', e.target.value)} className={inputCls}>{Array.from({ length: 24 }, (_, k) => <option key={k + 1} value={k + 1}>{k + 1}x</option>)}</select></div>
                    <div><label className={labelCls}>1º desconto</label><input type="month" value={l.mes_inicio} min={mes} disabled={tr} onChange={e => set(i, 'mes_inicio', e.target.value)} className={inputCls} /></div>
                    <div className="text-xs pt-5"><span className="font-semibold">{liq > 0 ? `${l.parcelas}x de ${formatarMoeda(parc)}` : 'nada a descontar'}</span></div>
                  </div>
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-80"><CampoBusca placeholder="+ Funcionário responsável..." buscar={buscarFunc} valor={null}
                onEscolher={o => setLinhas(ls => ls.some(l => l.funcionario_id === String(o.id)) ? ls : [...ls, { funcionario_id: String(o.id), funcionario_nome: o.nome, valor: '', abatimento: '0', parcelas: '1', mes_inicio: mes, observacao: '' }])} /></div>
              {linhas.length > 1 && <button onClick={dividirIgual} className={botaoCls('fantasma', 'sm')}>Dividir igualmente</button>}
              <span className={`text-xs ${somaPartes > tot + 0.009 ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>Soma das partes {formatarMoeda(somaPartes)} de {formatarMoeda(tot)}{somaPartes < tot - 0.009 ? ` — ${formatarMoeda(tot - somaPartes)} fica com a empresa` : ''}</span>
            </div>
          </div>
          <button disabled={ocupado} onClick={salvar} className={botaoCls('primario', 'sm')}>Salvar apuração</button>
        </>
      ) : (
        <div className="text-sm space-y-1">
          <p>Prejuízo {formatarMoeda(n(a.valor_cobranca))}{a.apuracao_conclusao ? ` — ${a.apuracao_conclusao}` : ''}</p>
          {!p.rh && a.situacao === 'EM_APURACAO' && <p className="text-xs text-gray-500">Aguardando a apuração do RH.</p>}
        </div>
      )}

      {/* Termos e descontos (depois de salva a apuração) */}
      {responsaveis.length > 0 && a.situacao !== 'EM_APURACAO' && (
        <div className="space-y-2">
          <p className="text-xs font-bold text-navy">Termos e descontos</p>
          {responsaveis.map(r => {
            const liq = Math.max(0, n(r.valor) - n(r.abatimento));
            return (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2">
                <div className="text-xs min-w-0">
                  <p className="font-semibold text-navy text-sm">{r.funcionario_nome}</p>
                  <p>{liq > 0 ? `${formatarMoeda(liq)} em ${r.parcelas}x de ${formatarMoeda(dividir(liq, n(r.parcelas) || 1)[0])} a partir de ${mesBR(r.mes_inicio)}` : 'Nada a descontar'}{n(r.abatimento) > 0 ? ` (abatimento ${formatarMoeda(n(r.abatimento))})` : ''}</p>
                  {r.desconto_lancado_em && <p className="text-emerald-700 font-semibold">Desconto lançado na folha em {new Date(r.desconto_lancado_em).toLocaleDateString('pt-BR')}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {liq > 0 && <Selo tom={TERMO[r.termo_status]?.tom}>{TERMO[r.termo_status]?.r}{r.termo_sandbox ? ' (teste)' : ''}</Selo>}
                  {p.rh && liq > 0 && (
                    <>
                      <button onClick={() => verTermo(r.id)} className={botaoCls('fantasma', 'sm')}>Ver termo</button>
                      {['NAO_ENVIADO', 'CANCELADO', 'REJEITADO'].includes(r.termo_status) && a.situacao === 'DEFINIDA' && (
                        <>
                          <button disabled={ocupado} onClick={() => enviar(r, false)} className={botaoCls('primario', 'sm')}>Enviar para assinatura</button>
                          <button disabled={ocupado} onClick={() => enviar(r, true)} title="Sandbox da Autentique: sem envio ao funcionário e sem desconto" className={botaoCls('secundario', 'sm')}>Teste</button>
                        </>
                      )}
                      {['ENVIADO', 'VISUALIZADO'].includes(r.termo_status) && r.termo_link && <a href={r.termo_link} target="_blank" rel="noreferrer" className={botaoCls('fantasma', 'sm')}>Link</a>}
                      {['ENVIADO', 'VISUALIZADO', 'ASSINADO'].includes(r.termo_status) && !r.desconto_lancado_em && (
                        <button disabled={ocupado} onClick={async () => { if (await confirmar({ title: 'Cancelar o termo?', message: 'O termo deixa de valer e a apuração pode ser alterada.', confirmLabel: 'Cancelar termo' })) executar(() => cancelarTermoOcorrenciaAction(r.id, accessToken), 'Termo cancelado.'); }} className={botaoCls('fantasma', 'sm')}>Cancelar termo</button>
                      )}
                      {r.termo_status === 'ASSINADO' && r.pdf_assinado_path && <button onClick={() => verAssinado(r.id)} className={botaoCls('fantasma', 'sm')}>Assinado (PDF)</button>}
                      {r.termo_status === 'ASSINADO' && !r.termo_sandbox && !r.desconto_lancado_em && (
                        <button disabled={ocupado} onClick={() => executar(() => lancarDescontoOcorrenciaAction(r.id, accessToken), 'Desconto lançado na folha.')} className={botaoCls('sucesso', 'sm')}>Lançar desconto</button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
