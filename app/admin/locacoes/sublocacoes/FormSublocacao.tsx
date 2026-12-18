"use client";

// Formulário da Sublocação (2026-11-20): nasce da falta na OS ("Sublocar o
// que falta"), da tela de Sublocação ou na edição. Pedido ao parceiro com
// itens (produto equivalente do nosso catálogo), custo e período.
// 2026-12-16 (Comercial + Financeiro): OS obrigatória e pagamento negociado
// obrigatório — forma e dados de pagamento, quem assina o recibo, condição
// combinada e as parcelas (vencimentos). Vencimento antes do recebimento
// previsto da OS + margem: só avisa. Confirmada, a OP vai sozinha ao Financeiro.
import { useState, useEffect } from 'react';
import Modal from '../../../components/ui/Modal';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { formatarMoeda, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import { FORMAS_PAGAMENTO_SUB, TIPOS_CHAVE_PIX, type FormaPagamentoSub } from '../../../lib/locacao/sublocacaoPagamento';
import {
  criarSublocacaoAction, editarSublocacaoAction, buscarFornecedoresAction, buscarProdutosSublocacaoAction, buscarOsSublocacaoAction,
  previsaoRecebimentoOsAction, dadosPagamentoFornecedorAction,
} from './actions';

export interface ItemForm { produto_id: number; nome: string; codigo?: string | null; quantidade: string; valor_unitario: string }
export interface PagamentoInicial {
  forma?: string | null; pix_tipo?: string | null; pix_chave?: string | null;
  banco_codigo?: string | null; banco_agencia?: string | null; banco_conta?: string | null; banco_tipo?: string | null;
  signatario_cpf?: string | null; signatario_celular?: string | null;
  parcelas?: { vencimento: string; valor: number }[] | null;
}
export interface InicialSublocacao {
  empresa_id?: number | null;
  ficha_reserva_id?: number | null;
  osRotulo?: string | null;
  fornecedor?: { id: number; nome: string } | null;
  data_retirada?: string;
  data_devolucao?: string;
  valor_frete?: number | null;
  vencimento?: string | null;
  contato?: string | null;
  condicoes?: string | null;
  observacoes?: string | null;
  itens: ItemForm[];
  pagamento?: PagamentoInicial | null;
  /** Devolvida pelo Financeiro: motivo mostrado no topo do formulário. */
  correcaoMotivo?: string | null;
  /** Já houve entrada do parceiro: só valores, pagamento e datas mudam. */
  itensTravados?: boolean;
}

const num = (s: string) => { const x = Number(String(s || '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
const numSimples = (s: string) => { const x = Number(String(s || '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
const arred = (v: number) => Math.round(v * 100) / 100;
const reais = (v: number) => numeroParaMoedaBR(v);
const dataBR = (iso?: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
const btn = 'text-[11px] md:text-xs font-semibold px-4 py-2.5 rounded-lg shadow-sm disabled:opacity-40 transition-colors';
const inp = 'mt-1 w-full border border-line rounded-lg px-3 py-2 text-sm';
const ROTULO_FORMA: Record<FormaPagamentoSub, string> = { PIX: 'PIX', 'TRANSFERÊNCIA': 'Transferência (TED)', BOLETO: 'Boleto (vem com a cobrança)' };

interface Previsao { data: string | null; origem: string; margem: number; limite: string | null }

export default function FormSublocacao({ aberto, onClose, accessToken, inicial, sublocacaoId, onSalvo, titulo }: {
  aberto: boolean; onClose: () => void; accessToken: string; inicial: InicialSublocacao;
  empresas?: { id: number; nome: string }[]; sublocacaoId?: number | null; onSalvo: (id: number, aviso: string | null) => void; titulo?: string;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const editando = !!sublocacaoId;
  const [os, setOs] = useState<{ id: number; nome: string } | null>(null);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [osBusca, setOsBusca] = useState('');
  const [osAchadas, setOsAchadas] = useState<any[]>([]);
  const [forn, setForn] = useState<{ id: number; nome: string } | null>(null);
  const [fornBusca, setFornBusca] = useState('');
  const [fornAchados, setFornAchados] = useState<any[]>([]);
  const [itens, setItens] = useState<ItemForm[]>([]);
  const [prodBusca, setProdBusca] = useState('');
  const [prodAchados, setProdAchados] = useState<any[]>([]);
  const [retirada, setRetirada] = useState('');
  const [devolucao, setDevolucao] = useState('');
  const [frete, setFrete] = useState('');
  const [contato, setContato] = useState('');
  const [condicoes, setCondicoes] = useState('');
  const [obs, setObs] = useState('');
  const [confirmado, setConfirmado] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  // pagamento negociado
  const [forma, setForma] = useState<FormaPagamentoSub | ''>('');
  const [pixTipo, setPixTipo] = useState('CPF/CNPJ');
  const [pixChave, setPixChave] = useState('');
  const [bancoCodigo, setBancoCodigo] = useState('');
  const [bancoAgencia, setBancoAgencia] = useState('');
  const [bancoConta, setBancoConta] = useState('');
  const [bancoTipo, setBancoTipo] = useState('CORRENTE');
  const [sigCpf, setSigCpf] = useState('');
  const [sigCel, setSigCel] = useState('');
  const [parcelas, setParcelas] = useState<{ vencimento: string; valor: string }[]>([]);
  const [previsao, setPrevisao] = useState<Previsao | null>(null);
  const [origemPagto, setOrigemPagto] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto) return;
    setEmpresaId(inicial.empresa_id ?? null);
    setOs(inicial.ficha_reserva_id ? { id: inicial.ficha_reserva_id, nome: inicial.osRotulo || `OS #${inicial.ficha_reserva_id}` } : null);
    setForn(inicial.fornecedor || null); setFornBusca(''); setFornAchados([]);
    setItens(inicial.itens); setProdBusca(''); setProdAchados([]);
    setRetirada(inicial.data_retirada || ''); setDevolucao(inicial.data_devolucao || '');
    setFrete(inicial.valor_frete ? numeroParaMoedaBR(inicial.valor_frete) : '');
    setContato(inicial.contato || ''); setCondicoes(inicial.condicoes || ''); setObs(inicial.observacoes || ''); setConfirmado(true);
    setOsBusca(''); setOsAchadas([]);
    const p = inicial.pagamento || {};
    setForma((p.forma as FormaPagamentoSub) || ''); setPixTipo(p.pix_tipo || 'CPF/CNPJ'); setPixChave(p.pix_chave || '');
    setBancoCodigo(p.banco_codigo || ''); setBancoAgencia(p.banco_agencia || ''); setBancoConta(p.banco_conta || ''); setBancoTipo(p.banco_tipo || 'CORRENTE');
    setSigCpf(p.signatario_cpf || ''); setSigCel(p.signatario_celular || '');
    setParcelas((p.parcelas || []).map(x => ({ vencimento: x.vencimento, valor: reais(Number(x.valor)) })));
    if (!(p.parcelas || []).length && inicial.vencimento) setParcelas([{ vencimento: inicial.vencimento, valor: '' }]);
    setPrevisao(null); setOrigemPagto(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  useEffect(() => {
    if (!aberto || fornBusca.trim().length < 2) return;
    const t = setTimeout(async () => { const r = await buscarFornecedoresAction(fornBusca, accessToken); if (r.ok) setFornAchados(r.info); }, 300);
    return () => clearTimeout(t);
  }, [aberto, fornBusca, accessToken]);
  useEffect(() => {
    if (!aberto || prodBusca.trim().length < 2) return;
    const t = setTimeout(async () => { const r = await buscarProdutosSublocacaoAction(prodBusca, accessToken); if (r.ok) setProdAchados(r.info); }, 300);
    return () => clearTimeout(t);
  }, [aberto, prodBusca, accessToken]);
  useEffect(() => {
    if (!aberto || osBusca.trim().length < 2) return;
    const t = setTimeout(async () => { const r = await buscarOsSublocacaoAction(osBusca, accessToken); if (r.ok) setOsAchadas(r.info); }, 300);
    return () => clearTimeout(t);
  }, [aberto, osBusca, accessToken]);
  // recebimento previsto da OS (1ª parcela do cliente) + margem
  useEffect(() => {
    if (!aberto || !os) { setPrevisao(null); return; }
    let vivo = true;
    previsaoRecebimentoOsAction(os.id, accessToken).then(r => { if (vivo) setPrevisao(r.ok ? r.info : null); });
    return () => { vivo = false; };
  }, [aberto, os, accessToken]);

  const escolherFornecedor = async (p: { id: number; nome: string }) => {
    setForn(p); setFornAchados([]); setFornBusca('');
    if (forma) return;   // já preenchido: não sobrescreve
    const r = await dadosPagamentoFornecedorAction(p.id, accessToken);
    const d = r.ok ? r.info : null;
    if (!d) return;
    if (d.forma) setForma(d.forma);
    if (d.pix_tipo) setPixTipo(d.pix_tipo);
    if (d.pix_chave) setPixChave(d.pix_chave);
    if (d.banco_codigo) setBancoCodigo(d.banco_codigo);
    if (d.banco_agencia) setBancoAgencia(d.banco_agencia);
    if (d.banco_conta) setBancoConta(d.banco_conta);
    if (d.banco_tipo) setBancoTipo(d.banco_tipo);
    if (d.signatario_cpf && !sigCpf) setSigCpf(d.signatario_cpf);
    if (d.signatario_celular && !sigCel) setSigCel(d.signatario_celular);
    if (d.forma || d.signatario_cpf || d.signatario_celular) setOrigemPagto(d.origem);
  };

  const custoItens = arred(itens.reduce((a, i) => a + arred(numSimples(i.quantidade) * num(i.valor_unitario)), 0));
  const total = arred(custoItens + num(frete));
  const somaParcelas = arred(parcelas.reduce((a, p) => a + num(p.valor), 0));
  const vencPadrao = previsao?.limite || '';
  const dividir = (qtd: number) => {
    const base = Math.floor((total / qtd) * 100) / 100;
    setParcelas(Array.from({ length: qtd }, (_, i) => ({
      vencimento: parcelas[i]?.vencimento || vencPadrao,
      valor: reais(i === qtd - 1 ? arred(total - base * (qtd - 1)) : base),
    })));
  };
  const antesDoLimite = (v: string) => !!(previsao?.limite && v && v < previsao.limite);

  const salvar = async () => {
    if (!os) { toast('Escolha a OS do cliente: toda sublocação é vinculada a uma OS.', 'error'); return; }
    if (!forn) { toast('Escolha o parceiro.', 'error'); return; }
    const lista = itens.filter(i => numSimples(i.quantidade) > 0).map(i => ({ produto_id: i.produto_id, quantidade: numSimples(i.quantidade), valor_unitario: num(i.valor_unitario) }));
    if (!lista.length) { toast('Inclua ao menos um equipamento com quantidade.', 'error'); return; }
    if (!forma) { toast('Escolha a forma de pagamento ao fornecedor.', 'error'); return; }
    if (!parcelas.length) { toast('Informe ao menos um vencimento.', 'error'); return; }
    if (Math.abs(somaParcelas - total) > 0.01) { toast(`As parcelas somam ${formatarMoeda(somaParcelas)}, mas o custo é ${formatarMoeda(total)}.`, 'error'); return; }
    if (lista.some(i => i.valor_unitario <= 0) && !(await confirmar('Há item com custo zero. Salvar mesmo assim?'))) return;
    if (parcelas.some(p => antesDoLimite(p.vencimento)) && !(await confirmar({
      title: 'Vencimento antes do recebimento',
      message: `Algum vencimento fica antes de ${dataBR(previsao?.limite)} (recebimento previsto da OS ${dataBR(previsao?.data)} + ${previsao?.margem} dias de margem). Dá para salvar, mas a sublocação e a OP vão com o alerta para o Financeiro. Salvar assim?`,
      confirmLabel: 'Salvar com alerta',
    }))) return;
    const base = {
      fornecedor_id: forn.id, data_retirada: retirada, data_devolucao: devolucao, valor_frete: num(frete),
      contato, condicoes, observacoes: obs, itens: lista,
      pagamento: {
        forma: forma as FormaPagamentoSub, pix_tipo: pixTipo, pix_chave: pixChave, banco_codigo: bancoCodigo, banco_agencia: bancoAgencia, banco_conta: bancoConta, banco_tipo: bancoTipo,
        signatario_cpf: sigCpf, signatario_celular: sigCel, parcelas: parcelas.map(p => ({ vencimento: p.vencimento, valor: num(p.valor) })),
      },
    };
    setOcupado(true);
    const r = editando
      ? await editarSublocacaoAction(sublocacaoId!, base, accessToken)
      : await criarSublocacaoAction({ ...base, empresa_id: empresaId || 0, ficha_reserva_id: os.id, confirmar: confirmado }, accessToken);
    setOcupado(false);
    if (!r.ok) { toast(r.erro || 'Falha ao salvar.', 'error'); return; }
    const ops: number[] = r.info?.ops || [];
    if (ops.length) toast(`OP ${ops.map(x => `#${x}`).join(', ')} enviada ao Financeiro — aguarda a cobrança do fornecedor.`, 'success');
    if (r.info?.avisoOp) toast(r.info.avisoOp, 'error');
    if (r.info?.alerta) toast(`⚠ ${r.info.alerta}`, 'info');
    onSalvo(editando ? sublocacaoId! : r.info.id, r.info?.aviso || null);
  };

  const travado = !!inicial.itensTravados;
  return (
    <Modal open={aberto} onClose={onClose} title={titulo || (editando ? (inicial.correcaoMotivo ? '✏️ Corrigir sublocação' : '✏️ Editar sublocação') : '🤝 Nova sublocação')} maxWidthClassName="max-w-4xl"
      footer={<div className="flex flex-col md:flex-row justify-between gap-3 md:items-center">
        <span className="text-sm font-bold text-navy">Custo: {formatarMoeda(total)}</span>
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className={`${btn} bg-white border border-line`}>Cancelar</button>
          <button disabled={ocupado} onClick={salvar} className={`${btn} bg-navy text-white`}>{ocupado ? 'Salvando…' : editando ? (inicial.correcaoMotivo ? 'Salvar correção e reenviar ao Financeiro' : 'Salvar') : confirmado ? 'Salvar confirmada' : 'Salvar como solicitada'}</button>
        </div>
      </div>}>
      {inicial.correcaoMotivo && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700"><strong>Devolvida pelo Financeiro:</strong> {inicial.correcaoMotivo}. Corrija e salve — uma OP nova vai para conferência.</div>
      )}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="text-xs font-semibold">OS do cliente *
          {os ? (
            <div className="mt-1 flex items-center justify-between border border-line rounded-lg px-3 py-2 text-sm"><span className="font-semibold">{os.nome}</span>{!inicial.ficha_reserva_id && !editando && <button onClick={() => setOs(null)} className="text-red-500 text-xs">trocar</button>}</div>
          ) : (
            <>
              <input value={osBusca} onChange={e => { setOsBusca(e.target.value); if (e.target.value.trim().length < 2) setOsAchadas([]); }} placeholder="FR-… ou cliente" className={`${inp} border-amber-300`} />
              {osAchadas.length > 0 && (
                <div className="border border-line rounded-lg max-h-40 overflow-y-auto divide-y divide-line mt-1 font-normal">
                  {osAchadas.map(o => <button key={o.id} onClick={() => { setOs({ id: o.id, nome: o.nome }); setEmpresaId(o.empresa_id); if (!retirada) setRetirada(o.inicio); if (!devolucao) setDevolucao(o.fim); setOsAchadas([]); }} className="w-full text-left px-3 py-2 text-xs hover:bg-surface-alt"><strong>{o.nome}</strong> <span className="text-gray-400">{o.detalhe}</span></button>)}
                </div>
              )}
              <p className="mt-1 font-normal text-[11px] text-gray-500">Toda sublocação é vinculada a uma OS (e entra no BV dela).</p>
            </>
          )}
        </div>
        <div className="text-xs font-semibold">Parceiro (de quem sublocamos) *
          {forn ? (
            <div className="mt-1 flex items-center justify-between border border-line rounded-lg px-3 py-2 text-sm"><span className="font-semibold">{forn.nome}</span><button onClick={() => setForn(null)} className="text-red-500 text-xs">trocar</button></div>
          ) : (
            <>
              <input value={fornBusca} onChange={e => { setFornBusca(e.target.value); if (e.target.value.trim().length < 2) setFornAchados([]); }} placeholder="Nome ou CNPJ…" className={inp} />
              {fornAchados.length > 0 && (
                <div className="border border-line rounded-lg max-h-40 overflow-y-auto divide-y divide-line mt-1 font-normal">
                  {fornAchados.map(p => <button key={p.id} onClick={() => escolherFornecedor({ id: p.id, nome: p.nome })} className="w-full text-left px-3 py-2 text-xs hover:bg-surface-alt"><strong>{p.nome}</strong> <span className="text-gray-400">{p.detalhe}</span></button>)}
                </div>
              )}
            </>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 md:col-span-2 md:max-w-md">
          <label className="text-xs font-semibold">Retirada no parceiro<input type="date" value={retirada} onChange={e => setRetirada(e.target.value)} className={inp} /></label>
          <label className="text-xs font-semibold">Devolução ao parceiro<input type="date" value={devolucao} min={retirada} onChange={e => setDevolucao(e.target.value)} className={inp} /></label>
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-navy mb-2">Equipamentos</p>
        {travado && <p className="mb-2 text-[11px] text-gray-500">Já houve entrada do parceiro: dá para corrigir o custo, mas não os equipamentos e as quantidades.</p>}
        <div className="border border-line rounded-lg divide-y divide-line">
          {!itens.length && <p className="p-3 text-xs text-gray-400">Busque abaixo o equipamento equivalente do nosso catálogo.</p>}
          {itens.map((it, k) => (
            <div key={`${it.produto_id}-${k}`} className="p-3 flex flex-col md:flex-row md:items-center gap-2 text-xs">
              <span className="flex-1 font-semibold">{it.nome} {it.codigo && <span className="text-gray-400 font-normal">{it.codigo}</span>}</span>
              <label className="flex items-center gap-1">Qtd<input value={it.quantidade} disabled={travado} onChange={e => setItens(prev => prev.map((x, j) => j === k ? { ...x, quantidade: e.target.value } : x))} className="w-20 border rounded-lg px-2 py-1.5 text-right disabled:bg-surface-alt" /></label>
              <label className="flex items-center gap-1">Custo unit. (período)<input inputMode="numeric" value={it.valor_unitario} onChange={e => setItens(prev => prev.map((x, j) => j === k ? { ...x, valor_unitario: mascaraMoedaBR(e.target.value) } : x))} placeholder="0,00" className="w-28 border rounded-lg px-2 py-1.5 text-right tabular-nums" /></label>
              <span className="w-28 text-right font-semibold">{formatarMoeda(numSimples(it.quantidade) * num(it.valor_unitario))}</span>
              {!travado && <button onClick={() => setItens(prev => prev.filter((_, j) => j !== k))} className="text-red-500 font-bold px-2">✕</button>}
            </div>
          ))}
        </div>
        {!travado && <input value={prodBusca} onChange={e => { setProdBusca(e.target.value); if (e.target.value.trim().length < 2) setProdAchados([]); }} placeholder="+ Incluir equipamento (nome, código ou categoria)…" className={`${inp} mt-2`} />}
        {prodAchados.length > 0 && (
          <div className="border border-line rounded-lg max-h-40 overflow-y-auto divide-y divide-line mt-1">
            {prodAchados.map(p => <button key={p.id} onClick={() => { setItens(prev => [...prev, { produto_id: p.id, nome: p.nome_item, codigo: p.codigo_formatado, quantidade: '1', valor_unitario: '' }]); setProdBusca(''); setProdAchados([]); }} className="w-full text-left px-3 py-2 text-xs hover:bg-surface-alt"><strong>{p.nome_item}</strong> <span className="text-gray-400">{p.codigo_formatado} · {p.categoria_nome}</span></button>)}
          </div>
        )}
      </div>

      <div className="grid md:grid-cols-3 gap-3">
        <label className="text-xs font-semibold">Frete (R$)<input inputMode="numeric" value={frete} onChange={e => setFrete(mascaraMoedaBR(e.target.value))} placeholder="0,00" className={`${inp} text-right tabular-nums`} /></label>
        <label className="text-xs font-semibold md:col-span-2">Contato no parceiro<input value={contato} onChange={e => setContato(e.target.value)} placeholder="nome / telefone" className={inp} /></label>
      </div>

      {/* ---------- pagamento negociado com o fornecedor ---------- */}
      <div className="rounded-lg border border-sky-200 bg-sky-50/40 p-4 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-xs font-semibold text-navy">💳 Pagamento ao fornecedor *</p>
          {origemPagto && <span className="text-[11px] text-gray-500">Preenchido com {origemPagto} — confira.</span>}
        </div>
        <label className="block text-xs font-semibold">Condição de pagamento combinada *<input value={condicoes} onChange={e => setCondicoes(e.target.value)} placeholder="ex.: 30 dias após a devolução, boleto com NF" className={inp} /></label>
        <div className="grid md:grid-cols-3 gap-3">
          <label className="text-xs font-semibold">Forma *
            <select value={forma} onChange={e => setForma(e.target.value as FormaPagamentoSub)} className={inp}>
              <option value="">— escolha —</option>
              {FORMAS_PAGAMENTO_SUB.map(f => <option key={f} value={f}>{ROTULO_FORMA[f]}</option>)}
            </select>
          </label>
          {forma === 'PIX' && <>
            <label className="text-xs font-semibold">Tipo da chave<select value={pixTipo} onChange={e => setPixTipo(e.target.value)} className={inp}>{TIPOS_CHAVE_PIX.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
            <label className="text-xs font-semibold">Chave PIX *<input value={pixChave} onChange={e => setPixChave(e.target.value)} className={inp} /></label>
          </>}
          {forma === 'BOLETO' && <p className="md:col-span-2 self-end pb-2 text-[11px] text-gray-500">O boleto vem com a cobrança formal do fornecedor; o Financeiro confere antes de pagar.</p>}
        </div>
        {forma === 'TRANSFERÊNCIA' && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="text-xs font-semibold">Tipo de conta<select value={bancoTipo} onChange={e => setBancoTipo(e.target.value)} className={inp}><option value="CORRENTE">Corrente</option><option value="POUPANCA">Poupança</option></select></label>
            <label className="text-xs font-semibold">Banco (código) *<input value={bancoCodigo} onChange={e => setBancoCodigo(e.target.value)} placeholder="341" className={inp} /></label>
            <label className="text-xs font-semibold">Agência *<input value={bancoAgencia} onChange={e => setBancoAgencia(e.target.value)} className={inp} /></label>
            <label className="text-xs font-semibold">Conta *<input value={bancoConta} onChange={e => setBancoConta(e.target.value)} className={inp} /></label>
          </div>
        )}
        <div className="grid md:grid-cols-2 gap-3">
          <label className="text-xs font-semibold">CPF de quem assina o recibo *<input value={sigCpf} onChange={e => setSigCpf(e.target.value)} placeholder="000.000.000-00" className={inp} /></label>
          <label className="text-xs font-semibold">Celular de quem assina *<input value={sigCel} onChange={e => setSigCel(e.target.value)} placeholder="(11) 90000-0000" className={inp} /></label>
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold">Vencimentos *</p>
            <div className="flex items-center gap-1 text-[11px] text-gray-500">
              Dividir o custo em:
              {[1, 2, 3, 4].map(q => <button key={q} type="button" disabled={total <= 0} onClick={() => dividir(q)} className="rounded border border-line bg-white px-2 py-0.5 font-semibold text-navy disabled:opacity-40">{q}×</button>)}
            </div>
          </div>
          {previsao && (
            <p className="mt-1 text-[11px] text-gray-600">
              Recebimento previsto da OS: <strong>{dataBR(previsao.data)}</strong> ({previsao.origem}) + {previsao.margem} dias de margem → vencimento a partir de <strong>{dataBR(previsao.limite)}</strong>.
            </p>
          )}
          <div className="mt-2 space-y-2">
            {!parcelas.length && <p className="text-[11px] text-gray-400">Use “Dividir o custo” ou “+ Vencimento”.</p>}
            {parcelas.map((p, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="w-8 font-semibold text-gray-500">{i + 1}ª</span>
                <input type="date" value={p.vencimento} onChange={e => setParcelas(prev => prev.map((x, j) => j === i ? { ...x, vencimento: e.target.value } : x))} className={`border rounded-lg px-2 py-1.5 ${antesDoLimite(p.vencimento) ? 'border-red-400 bg-red-50' : 'border-line'}`} />
                <input inputMode="numeric" value={p.valor} onChange={e => setParcelas(prev => prev.map((x, j) => j === i ? { ...x, valor: mascaraMoedaBR(e.target.value) } : x))} placeholder="0,00" className="w-28 border border-line rounded-lg px-2 py-1.5 text-right tabular-nums" />
                <button type="button" onClick={() => setParcelas(prev => prev.filter((_, j) => j !== i))} className="text-red-500 font-bold px-2">✕</button>
                {antesDoLimite(p.vencimento) && <span className="font-semibold text-red-600">⚠ antes do recebimento previsto + margem</span>}
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button type="button" onClick={() => setParcelas(prev => [...prev, { vencimento: vencPadrao, valor: reais(Math.max(0, arred(total - somaParcelas))) }])} className="font-semibold text-navy hover:underline">+ Vencimento</button>
            <span className={Math.abs(somaParcelas - total) > 0.01 ? 'font-semibold text-red-600' : 'text-emerald-700'}>Parcelas: {formatarMoeda(somaParcelas)} de {formatarMoeda(total)}</span>
          </div>
        </div>
      </div>

      <label className="block text-xs font-semibold">Observações<input value={obs} onChange={e => setObs(e.target.value)} className={inp} /></label>
      {!editando && (
        <label className={`flex items-start gap-2 text-xs rounded-lg border p-3 ${confirmado ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'border-line text-gray-600'}`}>
          <input type="checkbox" checked={confirmado} onChange={e => setConfirmado(e.target.checked)} className="mt-0.5" />
          <span><strong>O parceiro já confirmou.</strong> Confirmada, a quantidade sublocada deixa de pesar no nosso estoque{os ? ` para a ${os.nome.split(' — ')[0]}` : ''}, a reserva passa e a OP vai para o Financeiro (aguardando a cobrança do fornecedor). Sem confirmar, fica como “solicitada”.</span>
        </label>
      )}
    </Modal>
  );
}
