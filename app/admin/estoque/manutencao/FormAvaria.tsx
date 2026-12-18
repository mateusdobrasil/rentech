"use client";

// Formulário de avaria (2026-11-17) — usado na tela Avarias e Manutenção e
// na conferência de retorno da Expedição (peça lida pelo QR já vem escolhida).
// Fotos: upload direto do navegador para o bucket privado por URL assinada.
// Ocorrência (2026-12-16): tipo (avaria/extravio) e responsabilidade
// obrigatória — cliente, operacional (funcionários) ou "não sei — apurar".
import { useState, useCallback } from 'react';
import { supabase } from '../../../lib/supabase';
import Modal from '../../../components/ui/Modal';
import CampoBusca, { type OpcaoBusca } from '../../../components/ui/CampoBusca';
import { formatarMoeda, mascaraMoedaBR, numeroParaMoedaBR } from '../../../lib/formatadores';
import {
  registrarAvariaAction, buscarItemEstoqueAction, buscarFornecedoresAction, buscarFichasAction, urlUploadFotoAction,
} from './actions';
import { buscarFuncionariosOcorrenciaAction } from './actions-ocorrencias';
import { botaoCls, cls } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

export interface ItemAvaria { patrimonio_id: number | null; produto_id: number; nome: string; controle: string; valor_indenizacao: number | null }

const GRAVIDADES = [
  { v: 'LEVE', r: 'Leve', d: 'Riscos, sujeira, detalhe estético' },
  { v: 'MEDIA', r: 'Média', d: 'Funciona com defeito / precisa reparo' },
  { v: 'GRAVE', r: 'Grave', d: 'Não funciona, conserto caro' },
  { v: 'PERDA_TOTAL', r: 'Perda total', d: 'Sem conserto / extraviado — dá baixa' },
] as const;

export function lerValorBR(s: string): number | null {
  const t = (s || '').replace(/\s|R\$/g, '');
  if (!t) return null;
  const v = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(v) ? v : NaN;
}

export async function enviarFotos(arquivos: File[], accessToken: string): Promise<string[]> {
  const caminhos: string[] = [];
  for (const f of arquivos) {
    const r = await urlUploadFotoAction(f.name, accessToken);
    if (!r.ok) throw new Error(r.erro || 'Falha ao preparar o envio da foto.');
    const { error } = await supabase.storage.from('locacao-avarias').uploadToSignedUrl(r.info.caminho, r.info.token, f, { contentType: f.type || 'image/jpeg' });
    if (error) throw new Error(`Falha ao enviar foto: ${error.message}`);
    caminhos.push(r.info.caminho);
  }
  return caminhos;
}

export default function FormAvaria({ empresaId, accessToken, itemInicial, checklistId, permitirSemMovimento, podeEstoque = true, onSalvo, onFechar }: {
  empresaId: number; accessToken: string; itemInicial?: ItemAvaria | null; checklistId?: string | null;
  /** Mostra "Não movimentar estoque" (só a tela Avarias e Manutenção). */
  permitirSemMovimento?: boolean;
  /** false = usuário de fora do Estoque (RH/Financeiro/Comercial): só registra, sem OS e sem mexer no estoque. */
  podeEstoque?: boolean;
  onSalvo: (r: { avariaId: number; manutencaoId: number | null }) => void; onFechar: () => void;
}) {
  const [semMovimento, setSemMovimento] = useState(false);
  const [item, setItem] = useState<ItemAvaria | null>(itemInicial || null);
  const [quantidade, setQuantidade] = useState('1');
  const [gravidade, setGravidade] = useState<'LEVE' | 'MEDIA' | 'GRAVE' | 'PERDA_TOTAL'>('MEDIA');
  const [descricao, setDescricao] = useState('');
  const [fotos, setFotos] = useState<File[]>([]);
  const [ficha, setFicha] = useState<OpcaoBusca | null>(null);
  const [tipo, setTipo] = useState<'AVARIA' | 'EXTRAVIO'>('AVARIA');
  const [resp, setResp] = useState<'CLIENTE' | 'OPERACIONAL' | 'A_DEFINIR' | null>(null);
  const [funcionarios, setFuncionarios] = useState<{ id: string; nome: string }[]>([]);
  const [valor, setValor] = useState('');
  const [abrirOS, setAbrirOS] = useState(true);
  const [tipoOS, setTipoOS] = useState<'INTERNA' | 'TERCEIRO'>('INTERNA');
  const [fornecedor, setFornecedor] = useState<OpcaoBusca | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const buscarItem = useCallback(async (t: string) => { const r = await buscarItemEstoqueAction(t, empresaId, accessToken); return r.ok ? r.info : []; }, [empresaId, accessToken]);
  const buscarFichas = useCallback(async (t: string) => { const r = await buscarFichasAction(t, empresaId, accessToken); return r.ok ? r.info : []; }, [empresaId, accessToken]);
  const buscarFunc = useCallback(async (t: string) => {
    const r = await buscarFuncionariosOcorrenciaAction(t, accessToken);
    return r.ok ? (r.info as any[]).map(f => ({ id: f.id, nome: f.nome, detalhe: f.cargo || undefined })) : [];
  }, [accessToken]);
  const buscarFornec = useCallback(async (t: string) => { const r = await buscarFornecedoresAction(t, accessToken); return r.ok ? r.info : []; }, [accessToken]);

  const sugerirIndenizacao = () => {
    const q = item?.patrimonio_id ? 1 : (lerValorBR(quantidade) || 1);
    if (item?.valor_indenizacao && !valor) setValor(numeroParaMoedaBR(Math.round(item.valor_indenizacao * q * 100) / 100));
  };
  const escolherGravidade = (g: typeof gravidade) => {
    setGravidade(g);
    if (g === 'PERDA_TOTAL') sugerirIndenizacao();
  };
  const escolherTipo = (t: typeof tipo) => {
    setTipo(t);
    if (t === 'EXTRAVIO') { setGravidade('PERDA_TOTAL'); sugerirIndenizacao(); }
    else if (gravidade === 'PERDA_TOTAL') setGravidade('MEDIA');
  };
  const semMovEfetivo = !podeEstoque || (!!permitirSemMovimento && semMovimento);

  const salvar = async () => {
    setErro(null);
    if (!item) return setErro('Escolha o equipamento.');
    if (item.controle === 'INDIVIDUAL' && !item.patrimonio_id) return setErro('Este produto é por patrimônio — escolha a peça (busque pelo nº).');
    if (!descricao.trim()) return setErro(tipo === 'EXTRAVIO' ? 'Descreva o extravio.' : 'Descreva a avaria.');
    if (!resp) return setErro('Escolha de quem é a responsabilidade (cliente, operacional ou apurar).');
    const q = item.patrimonio_id ? 1 : lerValorBR(quantidade);
    if (q === null || Number.isNaN(q) || q <= 0) return setErro('Quantidade inválida.');
    const v = lerValorBR(valor);
    if (Number.isNaN(v)) return setErro('Valor inválido.');
    setSalvando(true);
    try {
      const caminhos = fotos.length ? await enviarFotos(fotos, accessToken) : [];
      const r = await registrarAvariaAction({
        empresa_id: empresaId, produto_id: item.produto_id, patrimonio_id: item.patrimonio_id, quantidade: q, gravidade,
        descricao, fotos: caminhos, ficha_id: ficha ? Number(ficha.id) : null, parceiro_id: resp === 'CLIENTE' ? ((ficha?.extra as any)?.parceiro_id || null) : null,
        checklist_id: checklistId || null, valor_cobranca: v,
        abrir_os: podeEstoque && gravidade !== 'PERDA_TOTAL' && abrirOS ? { tipo: tipoOS, fornecedor_id: fornecedor ? Number(fornecedor.id) : null } : null,
        sem_movimento_estoque: semMovEfetivo, tipo, responsabilidade: resp,
        funcionarios: resp === 'OPERACIONAL' ? funcionarios : [],
      }, accessToken);
      if (!r.ok) throw new Error(r.erro || 'Erro ao registrar.');
      onSalvo(r.info);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const labelCls = cls.rotulo;
const inputCls = cls.input;
return (
    <Modal open onClose={onFechar} zIndex={140} title="⚠ Registrar avaria / extravio" maxWidthClassName="max-w-2xl"
      footer={<div className="flex justify-between items-center gap-2">
        {erro ? <p className="text-xs text-red-600 font-semibold">{erro}</p> : <span />}
        <div className="flex gap-2">
          <button onClick={onFechar} className={botaoCls('secundario', 'sm')}>Cancelar</button>
          <button onClick={salvar} disabled={salvando} className={botaoCls('perigo', 'sm')}>{salvando ? 'Salvando...' : 'Registrar'}</button>
        </div>
      </div>}>
      <div>
        <label className={labelCls}>Equipamento</label>
        {itemInicial ? (
          <p className="text-sm font-semibold text-navy border border-line rounded-lg px-3 py-2 bg-surface-alt">{itemInicial.nome}</p>
        ) : (
          <CampoBusca placeholder="Buscar produto, ou nº do patrimônio..." buscar={buscarItem}
            valor={item ? { id: item.produto_id, nome: item.nome } : null} onLimpar={() => setItem(null)}
            onEscolher={o => { const x = o.extra as any; setItem({ patrimonio_id: x.patrimonio_id, produto_id: x.produto_id, nome: o.nome, controle: x.controle, valor_indenizacao: x.valor_indenizacao }); }} />
        )}
        {item?.valor_indenizacao ? <p className="text-[11px] text-gray-500 mt-1">Valor de indenização (reposição): {formatarMoeda(item.valor_indenizacao)}</p> : null}
      </div>
      {item && !item.patrimonio_id && (
        <div className="w-40"><label className={labelCls}>Quantidade</label><input value={quantidade} onChange={e => setQuantidade(e.target.value)} inputMode="decimal" className={inputCls} /></div>
      )}
      <div>
        <label className={labelCls}>Ocorrência</label>
        <div className="grid grid-cols-2 gap-2">
          {([['AVARIA', 'Avaria', 'Voltou danificado / com defeito'], ['EXTRAVIO', 'Extravio', 'Não voltou / sumiu — dá baixa']] as const).map(([v, r, d]) => (
            <button key={v} type="button" onClick={() => escolherTipo(v)}
              className={`text-left p-2 rounded-lg border-2 ${tipo === v ? (v === 'EXTRAVIO' ? 'border-red-500 bg-red-50' : 'border-accent bg-blue-50') : 'border-line'}`}>
              <p className="text-xs font-bold text-navy">{r}</p><p className="text-[11px] text-gray-500 leading-tight">{d}</p>
            </button>
          ))}
        </div>
      </div>
      {tipo === 'AVARIA' && <div>
        <label className={labelCls}>Gravidade</label>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {GRAVIDADES.map(g => (
            <button key={g.v} type="button" onClick={() => escolherGravidade(g.v)}
              className={`text-left p-2 rounded-lg border-2 ${gravidade === g.v ? (g.v === 'PERDA_TOTAL' ? 'border-red-500 bg-red-50' : 'border-accent bg-blue-50') : 'border-line'}`}>
              <p className="text-xs font-bold text-navy">{g.r}</p><p className="text-[11px] text-gray-500 leading-tight">{g.d}</p>
            </button>
          ))}
        </div>
      </div>}
      <div><label className={labelCls}>O que aconteceu</label><textarea value={descricao} onChange={e => setDescricao(e.target.value)} rows={3} className={inputCls} placeholder="Ex.: tela trincada no canto inferior esquerdo; voltou sem o cabo de força" /></div>
      <div>
        <label className={labelCls}>Fotos</label>
        <input type="file" accept="image/*" capture="environment" multiple onChange={e => setFotos(Array.from(e.target.files || []).slice(0, 8))} className="text-xs" />
        {fotos.length > 0 && <p className="text-[11px] text-gray-500 mt-1">{fotos.length} foto(s) — enviadas ao registrar.</p>}
      </div>
      <div>
        <label className={labelCls}>De quem é a responsabilidade? *</label>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {([['CLIENTE', 'Cliente', 'Gera a cobrança: Comercial/Financeiro definem valor e parcelas'], ['OPERACIONAL', 'Operacional (equipe)', 'Funcionário(s) da empresa — o RH apura e define o desconto'], ['A_DEFINIR', 'Não sei — apurar', 'Vai para a apuração do RH']] as const).map(([v, r, d]) => (
            <button key={v} type="button" onClick={() => setResp(v)}
              className={`text-left p-2 rounded-lg border-2 ${resp === v ? 'border-accent bg-blue-50' : 'border-line'}`}>
              <p className="text-xs font-bold text-navy">{r}</p><p className="text-[11px] text-gray-500 leading-tight">{d}</p>
            </button>
          ))}
        </div>
      </div>
      {resp === 'CLIENTE' && (
        <div className="grid md:grid-cols-3 gap-3 border border-line rounded-lg p-3">
          <div className="md:col-span-2">
            <label className={labelCls}>OS / cliente responsável</label>
            <CampoBusca placeholder="Buscar pelo cliente ou nº da OS..." buscar={buscarFichas} valor={ficha} onEscolher={setFicha} onLimpar={() => setFicha(null)} />
            {!ficha && <p className="text-[11px] text-amber-700 mt-1">Sem a OS dá para registrar, mas a cobrança só sai depois de vincular o cliente.</p>}
          </div>
          <div><label className={labelCls}>Valor sugerido</label><input value={valor} onChange={e => setValor(mascaraMoedaBR(e.target.value))} inputMode="numeric" placeholder="R$ (opcional)" className={`${inputCls} text-right tabular-nums`} /></div>
        </div>
      )}
      {resp === 'OPERACIONAL' && (
        <div className="border border-line rounded-lg p-3 space-y-2">
          <label className={labelCls}>Funcionário(s) responsável(is)</label>
          <CampoBusca placeholder="Buscar funcionário pelo nome..." buscar={buscarFunc} valor={null}
            onEscolher={o => setFuncionarios(l => l.some(f => f.id === String(o.id)) ? l : [...l, { id: String(o.id), nome: o.nome }])} />
          {funcionarios.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {funcionarios.map(f => (
                <span key={f.id} className="inline-flex items-center gap-1 text-xs font-semibold bg-surface-alt border border-line rounded-full px-2 py-0.5">
                  {f.nome}<button type="button" onClick={() => setFuncionarios(l => l.filter(x => x.id !== f.id))} className="text-gray-400 hover:text-red-600" aria-label={`Tirar ${f.nome}`}>×</button>
                </span>
              ))}
            </div>
          )}
          <p className="text-[11px] text-gray-500">{funcionarios.length ? 'O RH recebe a ocorrência para definir valores, divisão e parcelas — o desconto só entra na folha com o termo assinado.' : 'Sem responsável identificado: vai para a apuração do RH.'}</p>
        </div>
      )}
      {resp === 'A_DEFINIR' && <p className="text-xs bg-blue-50 border border-blue-200 text-blue-800 rounded-lg p-3">O RH recebe a ocorrência para apurar e definir se é do cliente, da equipe ou se ninguém responde.</p>}
      {!podeEstoque && <p className="text-xs bg-surface-alt border border-line text-gray-600 rounded-lg p-3">Registro da ocorrência sem mexer no estoque nem abrir OS — o Estoque cuida da peça.</p>}
      {podeEstoque && permitirSemMovimento && (
        <div className={`rounded-lg p-3 border-2 ${semMovimento ? 'border-amber-400 bg-amber-50' : 'border-line'}`}>
          <label className="flex items-center gap-2 text-sm font-semibold text-navy">
            <input type="checkbox" checked={semMovimento} onChange={e => setSemMovimento(e.target.checked)} />
            Não movimentar estoque
          </label>
          {semMovimento ? (
            <div role="alert" className="mt-2 text-xs text-amber-900 space-y-1">
              <p className="font-bold"><Icone emoji="⚠" /> Atenção: este lançamento NÃO vai mexer no estoque.</p>
              <p>Use só para registrar o que já está em manutenção/avaria sem controle. {item?.patrimonio_id ? 'O patrimônio não muda de situação' : 'O saldo não muda'}{gravidade === 'PERDA_TOTAL' ? ' e não há baixa' : ''}, a disponibilidade continua a mesma e, se abrir OS, concluir ou encerrar essa OS também não devolve nem baixa nada.</p>
              <p>Se a peça ainda conta como disponível no estoque, acerte o saldo/situação pela contagem (inventário) — não por aqui.</p>
            </div>
          ) : (
            <p className="text-[11px] text-gray-500 mt-1">Para registrar itens que já estão parados em manutenção/avaria sem controle, sem interferir na contagem do estoque.</p>
          )}
        </div>
      )}
      {!podeEstoque ? null : gravidade === 'PERDA_TOTAL' ? (
        semMovimento && permitirSemMovimento
          ? <p className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-3">Perda total só como registro: nada é baixado do estoque.</p>
          : <p className="text-xs bg-red-50 border border-red-200 text-red-700 rounded-lg p-3">{tipo === 'EXTRAVIO' ? 'Extravio' : 'Perda total'}: {item?.patrimonio_id ? 'o patrimônio é BAIXADO' : 'a quantidade sai do saldo'} ao registrar.</p>
      ) : (
        <div className="border border-line rounded-lg p-3 space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-navy"><input type="checkbox" checked={abrirOS} onChange={e => setAbrirOS(e.target.checked)} />{semMovimento && permitirSemMovimento ? 'Abrir OS de manutenção agora (só registro — não tira da disponibilidade)' : 'Abrir OS de manutenção agora (tira da disponibilidade)'}</label>
          {abrirOS && (
            <div className="grid md:grid-cols-2 gap-2">
              <select value={tipoOS} onChange={e => setTipoOS(e.target.value as any)} className={inputCls}>
                <option value="INTERNA">Manutenção interna</option>
                <option value="TERCEIRO">Em fornecedor / assistência</option>
              </select>
              {tipoOS === 'TERCEIRO' && <CampoBusca placeholder="Fornecedor..." buscar={buscarFornec} valor={fornecedor} onEscolher={setFornecedor} onLimpar={() => setFornecedor(null)} />}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
