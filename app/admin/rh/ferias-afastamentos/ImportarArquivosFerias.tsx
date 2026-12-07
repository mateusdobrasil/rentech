"use client";

// Painel "📥 Importar Aviso + Recibo" da aba Pagamento de
// /admin/rh/ferias-afastamentos (pedido do usuário, 2026-12-03): a
// contabilidade manda dois PDFs por colaborador (AVISO e RECIBO DE FÉRIAS).
// Solta todos de uma vez (ou um PDF com várias páginas); cada um é lido no
// servidor — colaborador pelo CPF, tipo pelo título, gozo e líquido — e a
// tabela mostra o que foi achado para conferir/corrigir antes de gravar.
import { useState, useEffect, useRef } from 'react';
import {
  analisarArquivoFeriasContabAction, salvarArquivosFeriasContabAction, colaboradoresArquivosFeriasAction,
  type PedacoArquivoFerias
} from '../actions/actions-ferias-arquivos';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { formatarDataBR } from '../../../lib/formatadores';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';

const BRL = (v: number) => 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const porNome = (a: string, b: string) => (a || '').localeCompare(b || '', 'pt-BR', { sensitivity: 'base' });

type Linha = PedacoArquivoFerias & { chave: string; incluir: boolean };

const paraBase64 = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

const pronta = (l: Linha) => !!l.funcionarioNome && !!l.tipo && !!l.ano;

export default function ImportarArquivosFerias({ accessToken, usuarioAtual, empresas, onSalvo, onFechar }: {
  accessToken: string; usuarioAtual: string; empresas: { id: number; nome: string }[];
  onSalvo: () => void; onFechar: () => void;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const inputRef = useRef<HTMLInputElement>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [colaboradores, setColaboradores] = useState<{ nome: string; empresaId: number | null }[]>([]);
  const [progresso, setProgresso] = useState<string | null>(null);
  const [falhasLeitura, setFalhasLeitura] = useState<string[]>([]);
  const [arrastando, setArrastando] = useState(false);

  useEffect(() => {
    colaboradoresArquivosFeriasAction(accessToken).then(r => { if (r.ok) setColaboradores([...(r.info.colaboradores || [])].sort((a, b) => porNome(a.nome, b.nome))); });
  }, [accessToken]);

  const nomeEmpresa = (id: number | null) => empresas.find(e => e.id === id)?.nome || '—';

  const lerArquivos = async (lista: FileList | File[]) => {
    const pdfs = Array.from(lista).filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (!pdfs.length) { toast('Selecione arquivos PDF.', 'error'); return; }
    const falhas: string[] = [];
    for (let i = 0; i < pdfs.length; i++) {
      setProgresso(`Lendo ${i + 1} de ${pdfs.length}: ${pdfs[i].name}`);
      try {
        const r = await analisarArquivoFeriasContabAction({ pdfBase64: await paraBase64(pdfs[i]), nomeArquivo: pdfs[i].name }, accessToken);
        if (!r.ok) { falhas.push(r.erro || pdfs[i].name); continue; }
        const novas: Linha[] = (r.info.pedacos as PedacoArquivoFerias[]).map((p, k) => ({
          ...p, chave: `${Date.now()}-${i}-${k}`,
          incluir: !!p.funcionarioNome && !!p.tipo && !!p.ano && !p.jaAssinado
        }));
        setLinhas(prev => [...prev, ...novas]);
      } catch (e: any) {
        falhas.push(`${pdfs[i].name}: ${e.message || 'falha de conexão'}`);
      }
    }
    setFalhasLeitura(prev => [...prev, ...falhas]);
    setProgresso(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const alterar = (chave: string, mudanca: Partial<Linha>) => setLinhas(prev => prev.map(l => {
    if (l.chave !== chave) return l;
    const n = { ...l, ...mudanca };
    if ('funcionarioNome' in mudanca) {
      n.empresaId = colaboradores.find(c => c.nome === mudanca.funcionarioNome)?.empresaId ?? null;
      n.confianca = null; // escolhido à mão
      n.agendamento = null; n.jaImportado = false; n.jaAssinado = false;
    }
    if (!pronta(n)) n.incluir = false;
    return n;
  }));

  // Mesmo colaborador + tipo + ano mais de uma vez no lote: só um pode ir.
  const chaveDoc = (l: Linha) => `${l.funcionarioNome}|${l.tipo}|${l.ano}`;
  const repetidas = new Set<string>();
  const contagem: Record<string, number> = {};
  linhas.filter(l => l.incluir && pronta(l)).forEach(l => { contagem[chaveDoc(l)] = (contagem[chaveDoc(l)] || 0) + 1; });
  Object.entries(contagem).forEach(([k, n]) => { if (n > 1) repetidas.add(k); });

  // Resumo por colaborador/ano: quem veio com os dois arquivos.
  const pares: Record<string, { aviso: boolean; recibo: boolean }> = {};
  linhas.filter(l => l.incluir && pronta(l)).forEach(l => {
    const k = `${l.funcionarioNome}|${l.ano}`;
    pares[k] = pares[k] || { aviso: false, recibo: false };
    if (l.tipo === 'AVISO') pares[k].aviso = true; else pares[k].recibo = true;
  });
  const valoresPares = Object.values(pares);
  const completos = valoresPares.filter(p => p.aviso && p.recibo).length;
  const soAviso = Object.entries(pares).filter(([, p]) => !p.recibo).map(([k]) => k.split('|')[0]);
  const soRecibo = Object.entries(pares).filter(([, p]) => !p.aviso).map(([k]) => k.split('|')[0]);

  const selecionadas = linhas.filter(l => l.incluir && pronta(l));

  const salvar = async () => {
    if (!selecionadas.length) return;
    if (repetidas.size) { toast('Há arquivos repetidos (mesmo colaborador, tipo e ano) marcados — desmarque um deles.', 'error'); return; }
    const substituindo = selecionadas.filter(l => l.jaImportado).length;
    const assinados = selecionadas.filter(l => l.jaAssinado).length;
    if (!(await confirmar(
      `Gravar ${selecionadas.length} arquivo(s) de ${valoresPares.length} colaborador(es)?` +
      (substituindo ? `\n\n${substituindo} substitui(em) arquivo já importado.` : '') +
      (assinados ? `\n\n⚠ ${assinados} é(são) de férias JÁ ASSINADAS — o documento assinado não muda; o novo arquivo só vale para um novo envio.` : '')
    ))) return;
    setProgresso('Gravando...');
    let salvos = 0;
    const falhas: string[] = [];
    try {
      // Em blocos, para não mandar todos os PDFs numa requisição só.
      for (let i = 0; i < selecionadas.length; i += 8) {
        const bloco = selecionadas.slice(i, i + 8);
        setProgresso(`Gravando ${Math.min(i + 8, selecionadas.length)} de ${selecionadas.length}...`);
        const r = await salvarArquivosFeriasContabAction({
          itens: bloco.map(l => ({
            funcionarioNome: l.funcionarioNome!, tipo: l.tipo!, ano: l.ano!, pdfBase64: l.pdfBase64,
            nomeArquivo: l.nomeArquivo, paginaOrigem: l.paginas[0] || 1, liquido: l.liquido,
            confianca: l.confianca || 'MANUAL'
          })),
          usuarioNome: usuarioAtual
        }, accessToken);
        salvos += r.info?.salvos || 0;
        falhas.push(...(r.info?.falhas || (r.ok ? [] : [r.erro || 'falha ao gravar'])));
      }
    } catch (e: any) {
      falhas.push(e.message || 'falha de conexão');
    }
    setProgresso(null);
    const gravadas = new Set(selecionadas.map(l => l.chave));
    if (!falhas.length) setLinhas(prev => prev.filter(l => !gravadas.has(l.chave)));
    setFalhasLeitura(falhas);
    toast(`${salvos} de ${selecionadas.length} arquivo(s) gravado(s).${falhas.length ? ` ${falhas.length} falha(s).` : ''}`, falhas.length ? 'error' : 'success');
    if (salvos) onSalvo();
  };

  const seloAgendamento = (l: Linha) => {
    if (!l.funcionarioNome || !l.gozoInicio) return null;
    if (l.agendamento === 'BATE') return <span className="text-[9px] font-black text-emerald-600 uppercase block">✓ bate com o agendado</span>;
    if (l.agendamento === 'DIFERENTE') return <span className="text-[9px] font-black text-amber-600 uppercase block" title="Há férias agendadas neste ano com outro início de gozo — confira na aba Férias">⚠ agendado com outra data</span>;
    if (l.agendamento === 'SEM') return <span className="text-[9px] font-black text-amber-600 uppercase block" title="Agende o gozo na aba Férias">⚠ sem agendamento no sistema</span>;
    return null;
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border-2 border-indigo-200 overflow-hidden">
      <div className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#E2E8F0]">
        <div>
          <h3 className="text-sm font-black text-[#0C1D4D] uppercase tracking-wider">📥 Importar Aviso + Recibo de Férias</h3>
          <p className="text-xs text-[#64748B] font-medium mt-1">
            Solte todos os PDFs da contabilidade de uma vez (os dois de cada colaborador, ou um PDF com várias páginas). O sistema identifica o colaborador pelo CPF, o tipo pelo título e o ano pelo início do gozo.
          </p>
        </div>
        <button onClick={onFechar} className="text-[10px] font-black text-gray-500 uppercase hover:bg-gray-100 px-3 py-2 rounded-lg border border-gray-200 self-start">✕ Fechar</button>
      </div>

      <div className="p-5 space-y-4">
        <div
          onDragOver={e => { e.preventDefault(); setArrastando(true); }}
          onDragLeave={() => setArrastando(false)}
          onDrop={e => { e.preventDefault(); setArrastando(false); if (!progresso) lerArquivos(e.dataTransfer.files); }}
          onClick={() => !progresso && inputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${arrastando ? 'border-indigo-500 bg-indigo-50' : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-indigo-300'}`}
        >
          <input ref={inputRef} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={e => e.target.files && lerArquivos(e.target.files)} />
          {progresso
            ? <span className="text-sm font-bold text-indigo-700">⏳ {progresso}</span>
            : <span className="text-sm font-bold text-[#64748B]">Arraste os PDFs aqui ou <span className="text-indigo-600 underline">clique para escolher</span> (vários de uma vez)</span>}
        </div>

        {falhasLeitura.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-700 font-medium space-y-1">
            <strong className="block uppercase text-[10px] font-black mb-1">⚠ Não deu para ler/gravar:</strong>
            {falhasLeitura.map((f, i) => <div key={i}>{f}</div>)}
          </div>
        )}

        {linhas.length > 0 && (
          <>
            <div className="text-[11px] font-bold text-[#64748B] flex flex-wrap gap-x-4 gap-y-1">
              <span>{linhas.length} documento(s) lido(s) · {selecionadas.length} marcado(s)</span>
              <span className="text-emerald-600">✓ {completos} colaborador(es) com aviso e recibo</span>
              {soAviso.length > 0 && <span className="text-amber-600" title={soAviso.join(', ')}>⚠ Só aviso: {soAviso.length}</span>}
              {soRecibo.length > 0 && <span className="text-amber-600" title={soRecibo.join(', ')}>⚠ Só recibo: {soRecibo.length}</span>}
            </div>
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
              <table className="w-full text-sm text-left border-collapse">
                <thead className="bg-[#F8FAFC] border-b-2 border-[#E2E8F0]">
                  <tr className="text-[10px] uppercase font-black tracking-widest text-[#64748B]">
                    <th className="p-3 w-8"></th>
                    <th className="p-3">Arquivo</th>
                    <th className="p-3">Tipo</th>
                    <th className="p-3">Colaborador</th>
                    <th className="p-3">Gozo (do PDF)</th>
                    <th className="p-3">Ano</th>
                    <th className="p-3 text-right">Líquido</th>
                    <th className="p-3">Situação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] font-medium">
                  {linhas.map(l => {
                    const repetida = l.incluir && pronta(l) && repetidas.has(chaveDoc(l));
                    return (
                      <tr key={l.chave} className={`align-top ${!pronta(l) ? 'bg-red-50/40' : repetida ? 'bg-amber-50/60' : ''}`}>
                        <td className="p-3">
                          <input type="checkbox" checked={l.incluir} disabled={!pronta(l)} onChange={e => alterar(l.chave, { incluir: e.target.checked })} className="accent-indigo-600 w-4 h-4" />
                        </td>
                        <td className="p-3 text-[11px] font-bold text-gray-600 max-w-[220px]">
                          <span className="block truncate" title={l.nomeArquivo}>{l.nomeArquivo}</span>
                          {l.paginas.length > 0 && <span className="text-[9px] text-gray-400 block">pág. {l.paginas.join(', ')}</span>}
                        </td>
                        <td className="p-3">
                          <select value={l.tipo || ''} onChange={e => alterar(l.chave, { tipo: (e.target.value || null) as Linha['tipo'] })}
                            className={`p-1.5 border rounded-lg text-xs font-black outline-none ${l.tipo ? 'border-[#CBD5E1] bg-white' : 'border-red-300 bg-red-50 text-red-700'}`}>
                            <option value="">⚠ Escolha</option>
                            <option value="AVISO">Aviso</option>
                            <option value="RECIBO">Recibo</option>
                          </select>
                        </td>
                        <td className="p-3">
                          <select value={l.funcionarioNome || ''} onChange={e => alterar(l.chave, { funcionarioNome: e.target.value || null })}
                            className={`p-1.5 border rounded-lg text-xs font-bold outline-none max-w-[260px] ${l.funcionarioNome ? 'border-[#CBD5E1] bg-white' : 'border-red-300 bg-red-50 text-red-700'}`}>
                            <option value="">⚠ Não identificado — escolha</option>
                            {l.funcionarioNome && !colaboradores.some(c => c.nome === l.funcionarioNome) && <option value={l.funcionarioNome}>{l.funcionarioNome} (inativo)</option>}
                            {colaboradores.map(c => <option key={c.nome} value={c.nome}>{c.nome}</option>)}
                          </select>
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            {l.funcionarioNome && <span className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase ${corSeloEmpresa(l.empresaId)}`}>{nomeEmpresa(l.empresaId)}</span>}
                            {l.confianca === 'ALTA' && <span className="text-[9px] font-black text-emerald-600 uppercase">✓ pelo CPF</span>}
                            {l.confianca === 'MEDIA' && <span className="text-[9px] font-black text-amber-600 uppercase" title={`CPF do PDF: ${l.cpfLido || 'não lido'}`}>⚠ pelo nome — confira</span>}
                            {!l.funcionarioNome && l.nomeLido && <span className="text-[9px] font-bold text-gray-400">PDF: {l.nomeLido}{l.cpfLido ? ` · CPF ${l.cpfLido}` : ''}</span>}
                          </div>
                        </td>
                        <td className="p-3 text-[11px] font-bold text-gray-600 whitespace-nowrap">
                          {l.gozoInicio ? `${formatarDataBR(l.gozoInicio)} — ${formatarDataBR(l.gozoFim)}` : <span className="text-amber-600">não lido</span>}
                          {seloAgendamento(l)}
                        </td>
                        <td className="p-3">
                          <input type="number" value={l.ano ?? ''} onChange={e => alterar(l.chave, { ano: Number(e.target.value) || null })}
                            className={`w-20 p-1.5 border rounded-lg text-xs font-bold outline-none ${l.ano ? 'border-[#CBD5E1] bg-white' : 'border-red-300 bg-red-50'}`} />
                        </td>
                        <td className="p-3 text-right tabular-nums text-xs font-bold text-[#0C1D4D]">
                          {l.tipo === 'RECIBO' ? (l.liquido != null ? BRL(l.liquido) : <span className="text-[9px] font-black text-amber-600 uppercase">não lido</span>) : '—'}
                        </td>
                        <td className="p-3 text-[9px] font-black uppercase space-y-0.5">
                          {!pronta(l) && <span className="text-red-600 block">⛔ Falta {[!l.tipo && 'tipo', !l.funcionarioNome && 'colaborador', !l.ano && 'ano'].filter(Boolean).join(', ')}</span>}
                          {repetida && <span className="text-amber-600 block">⚠ Repetido no lote</span>}
                          {l.jaAssinado && <span className="text-red-600 block" title="As férias deste ano já foram assinadas">⚠ Férias já assinadas</span>}
                          {l.jaImportado && <span className="text-gray-500 block">↻ Substitui o já importado</span>}
                          {pronta(l) && !repetida && !l.jaAssinado && !l.jaImportado && <span className="text-emerald-600 block">✓ Pronto</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button onClick={() => { setLinhas([]); setFalhasLeitura([]); }} disabled={!!progresso} className="text-[10px] font-black text-gray-500 uppercase hover:bg-gray-100 px-4 py-2.5 rounded-lg border border-gray-200 disabled:opacity-50">Limpar</button>
              <button onClick={salvar} disabled={!!progresso || !selecionadas.length} className="text-[10px] font-black bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-lg uppercase tracking-wider disabled:opacity-50">
                💾 Gravar {selecionadas.length} arquivo(s)
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
