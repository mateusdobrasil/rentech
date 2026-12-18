"use client";

import { useState, useRef, useEffect } from 'react';
import { salvarDocumentosContabeisAction, identificarFuncionarioOcrAction } from '../actions/actions-documentos';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { botaoCls } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

// pdf-lib e pdfjs são carregados dinamicamente (client-side) para separar e
// renderizar as páginas. Nada disso depende do servidor/Vercel.

interface FuncionarioElegivel {
  nome_completo: string;
  tipo_contrato: string;
}

interface PaginaSeparada {
  paginaOrigem: number;      // 1-based
  imagemDataUrl: string;     // preview renderizado
  pdfBase64: string;         // a página isolada em PDF
  funcionarioNome: string;   // associação (editável); '' = ignorar
  confianca: 'ALTA' | 'MEDIA' | 'MANUAL'; // ALTA/MEDIA = achado pelo OCR; MANUAL = chute posicional, precisa conferir
}

// Cada tela importa só os seus tipos (pedido do usuário, 2026-12-03):
// /admin/rh/holerite (aba "📄 Separar Holerites") e /admin/financeiro/rh =
// adiantamento e holerite mensal; /admin/rh/decimo-terceiro = 13º;
// /admin/rh/rescisao = recibo de rescisão. Férias tem importador próprio
// (ImportarArquivosFerias, em /admin/rh/ferias-afastamentos).
export type TipoSeparacao = 'ADIANTAMENTO' | 'HOLERITE_MENSAL' | 'DECIMO_TERCEIRO' | 'RESCISAO_CONTABILIDADE';
const ROTULO_TIPO: Record<TipoSeparacao, string> = {
  ADIANTAMENTO: 'Adiantamento (dia 20)',
  HOLERITE_MENSAL: 'Holerite de pagamento mensal',
  DECIMO_TERCEIRO: 'Décimo Terceiro (13º)',
  RESCISAO_CONTABILIDADE: 'Rescisão (recibo da contabilidade)',
};

interface Props {
  // AAAA-MM; no 13º, o ano (AAAA).
  mesReferencia: string;
  usuarioAtual: string;
  accessToken: string;
  // Funcionários ativos cujo contrato tem recebe_holerite_contabilidade = true,
  // já em ordem alfabética. Vem da página de Ponto.
  elegiveis: FuncionarioElegivel[];
  // Sem onFechar (aba própria), o botão "Voltar" não aparece.
  onFechar?: () => void;
  tipos?: TipoSeparacao[];
  // Chamado depois de gravar (a tela recarrega o que mostra).
  onSalvo?: () => void;
}

export default function SepararHolerites({ mesReferencia, usuarioAtual, accessToken, elegiveis, onFechar, tipos = ['ADIANTAMENTO', 'HOLERITE_MENSAL'], onSalvo }: Props) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [competencia, setCompetencia] = useState(tipos[0] === 'DECIMO_TERCEIRO' ? mesReferencia.slice(0, 4) : mesReferencia);
  const [tipo, setTipo] = useState<TipoSeparacao>(tipos[0]);
  // O 13º não é por mês (pedido do usuário de 2026-11-28): vem em 2 holerites
  // (1ª e 2ª parcela), gravados como "AAAA-P1"/"AAAA-P2" — ver
  // referenciaDocumento em actions-financeiro.ts. Férias saiu daqui em
  // 2026-12-03: aviso + recibo entram pelo "📥 Importar Aviso + Recibo" da aba
  // Pagamento de /admin/rh/ferias-afastamentos (ImportarArquivosFerias).
  const anoApenas = tipo === 'DECIMO_TERCEIRO';
  const [parcela13, setParcela13] = useState<1 | 2>(() => new Date().getMonth() === 11 ? 2 : 1);
  const referenciaGravacao = tipo === 'DECIMO_TERCEIRO' ? `${competencia}-P${parcela13}` : competencia;
  const [processando, setProcessando] = useState(false);
  const [progresso, setProgresso] = useState('');
  const [paginas, setPaginas] = useState<PaginaSeparada[]>([]);
  const [nomeArquivo, setNomeArquivo] = useState('');
  const [salvando, setSalvando] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Formata 'AAAA-MM' → 'MM/AAAA'
  const mesBR = (iso: string) => { if (!iso) return ''; const [a, m] = iso.split('-'); return `${m}/${a}`; };
  // Mês de pagamento = competência + 1 mês (a Rentech paga no mês seguinte)
  const mesPagamento = (comp: string) => {
    if (!comp) return '';
    const [a, m] = comp.split('-').map(Number);
    const d = new Date(a, m, 1); // m já é o mês seguinte (0-based + 1)
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  };

  // Carrega o pdf.js uma vez (do CDN) e devolve a lib pronta
  const carregarPdfjs = async (): Promise<any> => {
    const w = window as any;
    if (w.pdfjsLib) return w.pdfjsLib;
    await new Promise<void>((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.onload = () => res(); s.onerror = () => rej(new Error('Falha ao carregar pdf.js'));
      document.head.appendChild(s);
    });
    w.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    return w.pdfjsLib;
  };

  const carregarPdfLib = async (): Promise<any> => {
    const w = window as any;
    if (w.PDFLib) return w.PDFLib;
    await new Promise<void>((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';
      s.onload = () => res(); s.onerror = () => rej(new Error('Falha ao carregar pdf-lib'));
      document.head.appendChild(s);
    });
    return w.PDFLib;
  };

  // Converte bytes → base64 em blocos. Fazer String.fromCharCode(...array) de
  // uma vez estoura a pilha ("Maximum call stack size exceeded") em PDFs grandes.
  const bytesParaBase64 = (bytes: Uint8Array): string => {
    let binario = '';
    const bloco = 0x8000; // 32KB por vez
    for (let i = 0; i < bytes.length; i += bloco) {
      binario += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + bloco)));
    }
    return btoa(binario);
  };

  const handleArquivo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf') { toast('Envie um arquivo PDF.', 'error'); return; }

    setProcessando(true);
    setPaginas([]);
    setNomeArquivo(file.name);
    try {
      setProgresso('Carregando bibliotecas...');
      const [pdfjsLib, PDFLib] = await Promise.all([carregarPdfjs(), carregarPdfLib()]);

      const buffer = await file.arrayBuffer();

      // 1) Renderiza cada página como imagem (preview) com pdf.js
      setProgresso('Lendo o PDF...');
      const doc = await pdfjsLib.getDocument({ data: buffer.slice(0) }).promise;
      const totalPaginas = doc.numPages;

      // 2) Carrega o mesmo PDF no pdf-lib para poder recortar páginas
      const pdfOrigem = await PDFLib.PDFDocument.load(buffer.slice(0));

      const novas: PaginaSeparada[] = [];
      for (let i = 1; i <= totalPaginas; i++) {
        setProgresso(`Separando página ${i} de ${totalPaginas}...`);

        // Preview: renderiza SÓ o cabeçalho (canto superior esquerdo), onde ficam
        // o nome e os dados do funcionário. Escala maior deixa o texto nítido;
        // recortamos ~24% da altura e ~50% da largura (metade esquerda).
        const page = await doc.getPage(i);
        const viewport = page.getViewport({ scale: 1.4 });
        const fatiaTopo = Math.round(viewport.height * 0.24);
        const fatiaLargura = Math.round(viewport.width * 0.5);
        const canvas = document.createElement('canvas');
        canvas.width = fatiaLargura;                   // metade esquerda
        canvas.height = fatiaTopo;                     // só a faixa do cabeçalho
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        // render normal; o canvas menor "corta" naturalmente o que passa da faixa
        await page.render({ canvasContext: ctx, viewport }).promise;
        const imagemDataUrl = canvas.toDataURL('image/jpeg', 0.85);

        // recorta a página i para um PDF isolado
        const novoPdf = await PDFLib.PDFDocument.create();
        const [copiada] = await novoPdf.copyPages(pdfOrigem, [i - 1]);
        novoPdf.addPage(copiada);
        const bytes = await novoPdf.save();
        const pdfBase64 = bytesParaBase64(bytes);

        // Identifica o funcionário lendo o texto da página via AWS Textract
        // (mesmo OCR usado no Financeiro). Se não achar com segurança, cai
        // para o chute posicional (ordem alfabética) marcado como MANUAL,
        // para o usuário conferir.
        setProgresso(`Lendo página ${i} de ${totalPaginas} com OCR (AWS)...`);
        let funcionarioNome = '';
        let confianca: 'ALTA' | 'MEDIA' | 'MANUAL' = 'MANUAL';
        try {
          const ocr = await identificarFuncionarioOcrAction({
            pdfBase64, nomesElegiveis: elegiveis.map(f => f.nome_completo)
          }, accessToken);
          if (ocr.ok && ocr.info?.nome) {
            funcionarioNome = ocr.info.nome;
            confianca = ocr.info.confianca;
          }
        } catch { /* segue para o fallback abaixo */ }

        if (!funcionarioNome) {
          // fallback: pré-associação por ordem alfabética (página i → i-ésimo elegível)
          funcionarioNome = elegiveis[i - 1]?.nome_completo || '';
        }

        novas.push({ paginaOrigem: i, imagemDataUrl, pdfBase64, funcionarioNome, confianca });
      }

      setPaginas(novas);
      setProgresso('');
    } catch (err: any) {
      toast('Erro ao processar o PDF: ' + err.message, 'error');
    } finally {
      setProcessando(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const alterarAssociacao = (idx: number, nome: string) => {
    // Troca manual sobrescreve o que o OCR achou — deixa de ser ALTA/MEDIA
    setPaginas(prev => prev.map((p, i) => i === idx ? { ...p, funcionarioNome: nome, confianca: 'MANUAL' } : p));
  };

  // Nomes já usados (para sinalizar duplicidade)
  const nomesUsados = paginas.filter(p => p.funcionarioNome).map(p => p.funcionarioNome);
  const duplicados = new Set(nomesUsados.filter((n, i) => nomesUsados.indexOf(n) !== i));
  const semAssociacao = paginas.filter(p => !p.funcionarioNome).length;
  const achadasPeloOcr = paginas.filter(p => p.confianca === 'ALTA' || p.confianca === 'MEDIA').length;
  const precisamRevisao = paginas.filter(p => p.funcionarioNome && p.confianca === 'MANUAL').length;

  const salvar = async () => {
    const itens = paginas.filter(p => p.funcionarioNome).map(p => ({
      funcionarioNome: p.funcionarioNome, pdfBase64: p.pdfBase64, paginaOrigem: p.paginaOrigem,
      confiancaMatch: p.confianca
    }));
    if (itens.length === 0) { toast('Associe pelo menos uma página a um funcionário.', 'error'); return; }
    if (duplicados.size > 0) {
      if (!(await confirmar(`Há ${duplicados.size} funcionário(s) associados a mais de uma página. O último sobrescreve. Continuar?`))) return;
    }

    setSalvando(true);
    // Envia um item por chamada: mandar todas as páginas juntas em uma única
    // Server Action estoura o limite de tamanho de requisição da hospedagem
    // (a Vercel limita o corpo da requisição independente do bodySizeLimit
    // configurado no next.config.ts), o que fazia o salvamento falhar com
    // "An unexpected response was received from the server".
    let salvos = 0;
    const falhas: string[] = [];
    try {
      for (let i = 0; i < itens.length; i++) {
        setProgresso(`Salvando ${i + 1} de ${itens.length}...`);
        const res = await salvarDocumentosContabeisAction({
          mesReferencia: referenciaGravacao, tipo, nomeArquivoOrigem: nomeArquivo, importadoPor: usuarioAtual, itens: [itens[i]]
        }, accessToken);
        if (res.ok) {
          salvos += res.info?.salvos || 0;
          if (res.info?.falhas?.length) falhas.push(...res.info.falhas);
        } else {
          falhas.push(`${itens[i].funcionarioNome}: ${res.erro || 'falha desconhecida'}`);
        }
      }
      setProgresso('');
      const falhasMsg = falhas.length ? `\n\nFalhas:\n${falhas.join('\n')}` : '';
      toast(`${salvos} de ${itens.length} documento(s) salvos.${falhasMsg}`, falhas.length ? 'error' : 'success');
      if (salvos > 0) { setPaginas([]); setNomeArquivo(''); onSalvo?.(); }
    } catch (e: any) {
      setProgresso('');
      toast('Erro ao salvar: ' + e.message, 'error');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-surface p-5 rounded-xl shadow-sm border border-line">
        <div className="flex justify-between items-center mb-4">
          <div>
            <h2 className="text-base font-semibold text-title">Separar Holerites da Contabilidade</h2>
            <p className="text-sm text-muted">Importa o PDF, separa por página e associa a cada funcionário.</p>
          </div>
          {onFechar && <button onClick={onFechar} className="text-[11px] font-bold bg-surface-muted hover:bg-line text-muted px-4 py-2 rounded-lg"><Icone emoji="⬅" /> Voltar</button>}
        </div>

        {/* Tipo de documento primeiro — decide se competência é mês ou ano */}
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end mb-4">
          <div className="flex-1">
            <label className="block text-[12px] font-medium text-muted mb-1">Tipo de documento</label>
            {tipos.length === 1 ? (
              <div className="w-full p-2.5 border border-line rounded-lg text-sm font-semibold bg-surface-alt text-title">{ROTULO_TIPO[tipo]}</div>
            ) : (
            <select
              value={tipo}
              onChange={e => {
                const novoTipo = e.target.value as typeof tipo;
                const novoAnoApenas = novoTipo === 'DECIMO_TERCEIRO';
                setTipo(novoTipo);
                setCompetencia(prev => {
                  if (!prev) return prev;
                  if (novoAnoApenas) return prev.slice(0, 4);
                  return prev.length === 4 ? `${prev}-01` : prev;
                });
              }}
              disabled={paginas.length > 0}
              className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
            >
              {tipos.map(t => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
            </select>
            )}
            {!tipos.includes('DECIMO_TERCEIRO') && !tipos.includes('RESCISAO_CONTABILIDADE') && (
              <span className="block text-[11px] font-semibold text-subtle mt-1">
                13º, rescisão e férias têm importação própria: RH → 13º Salário, RH → Rescisão e RH → Férias e Afastamentos (aba Pagamento).
              </span>
            )}
          </div>
        </div>

        {/* Competência (editável): ano só pro 13º (1 por parcela), mês +
            pagamento calculado pros demais tipos */}
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-4">
          <div className="flex-1">
            <label className="block text-[11px] font-semibold text-blue-700 mb-1">{anoApenas ? 'Ano' : 'Mês de competência'}</label>
            {anoApenas ? (
              <input type="number" value={competencia} onChange={e => setCompetencia(e.target.value)} disabled={paginas.length > 0} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            ) : (
              <input type="month" value={competencia} onChange={e => setCompetencia(e.target.value)} disabled={paginas.length > 0} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
            )}
          </div>
          {tipo === 'DECIMO_TERCEIRO' && (
            <div className="flex-1">
              <label className="block text-[11px] font-semibold text-blue-700 mb-1">Parcela</label>
              <select value={parcela13} onChange={e => setParcela13(Number(e.target.value) as 1 | 2)} disabled={paginas.length > 0} className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                <option value={1}>1ª parcela</option>
                <option value={2}>2ª parcela</option>
              </select>
            </div>
          )}
          {!anoApenas && (
            <>
              <div className="hidden sm:flex items-center pb-3 text-blue-400 font-bold">→</div>
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-blue-700 mb-1">Mês de pagamento (automático)</label>
                <div className="w-full p-2.5 border border-blue-200 rounded-lg text-sm font-bold bg-blue-100 text-blue-800">
                  {competencia ? mesPagamento(competencia) : '—'}
                </div>
              </div>
            </>
          )}
          <div className="flex-[2] text-[11px] font-medium text-blue-700 pb-1">
            {anoApenas ? (
              <>13º de <strong>{competencia || '—'}</strong> — <strong>{parcela13}ª parcela</strong>. Importe a 1ª e a 2ª separadamente; uma não substitui a outra.</>
            ) : (
              <>Competência <strong>{mesBR(competencia) || '—'}</strong> será paga em <strong>{competencia ? mesPagamento(competencia) : '—'}</strong>.</>
            )}
            {paginas.length > 0 && <span className="block text-amber-600 font-semibold mt-1">Para trocar, limpe a importação atual.</span>}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1">
            <label className="block text-[12px] font-medium text-muted mb-1">Arquivo PDF da contabilidade</label>
            <input ref={fileRef} type="file" accept="application/pdf" onChange={handleArquivo} disabled={processando || !competencia} className="w-full text-sm file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-navy file:text-white file:font-semibold file:text-xs file:uppercase disabled:opacity-50" />
          </div>
        </div>

        <div className="mt-3 text-[11px] font-semibold text-muted">
          {elegiveis.length} {tipo === 'RESCISAO_CONTABILIDADE' ? 'rescisão(ões) homologada(s) ainda não paga(s)' : 'funcionário(s) elegível(is) (contrato com holerite da contabilidade)'}, em ordem alfabética.
        </div>

        {processando && (
          <div className="mt-4 bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm font-semibold text-blue-700">
            <Icone emoji="⏳" /> {progresso}
          </div>
        )}
      </div>

      {paginas.length > 0 && (
        <div className="bg-surface p-5 rounded-xl shadow-sm border border-line">
          {/* Barra de status da conferência */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-4 border-b border-line">
            <div className="flex items-center gap-4 text-xs font-semibold flex-wrap">
              <span className="text-ink">{paginas.length} página(s)</span>
              <span className="text-subtle">·</span>
              <span className={elegiveis.length === paginas.length ? 'text-emerald-600' : 'text-amber-600'}>
                {elegiveis.length === paginas.length
                  ? '✓ Contagem bate com os elegíveis'
                  : <><Icone emoji="⚠" />{` ${paginas.length} páginas vs ${elegiveis.length} elegíveis`}</>}
              </span>
              {semAssociacao > 0 && <span className="text-amber-600">· {semAssociacao} sem associação</span>}
              {duplicados.size > 0 && <span className="text-red-600">· {duplicados.size} duplicado(s)</span>}
              <span className="text-emerald-600">· {achadasPeloOcr} identificado(s) por OCR</span>
              {precisamRevisao > 0 && <span className="text-amber-600">· {precisamRevisao} sem leitura (revisar manualmente)</span>}
            </div>
            <button onClick={salvar} disabled={salvando} className={botaoCls('sucesso', 'sm')}>
              {salvando ? <><Icone emoji="⏳" />{` ${progresso || 'Salvando...'}`}</> : <><Icone emoji="💾" /> Salvar Documentos</>}
            </button>
          </div>

          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 mb-4 font-medium">
            <Icone emoji="⚠" /> O nome de cada página foi lido automaticamente por OCR (AWS Textract). Onde o OCR não conseguiu ler com segurança, a página cai para a ordem alfabética e fica marcada como &ldquo;revisar&rdquo; — confira essas pelo nome visível e ajuste no dropdown se necessário.
          </p>

          {/* Grade de revisão: imagem da página + dropdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {paginas.map((p, idx) => {
              const dup = p.funcionarioNome && duplicados.has(p.funcionarioNome);
              return (
                <div key={idx} className={`border rounded-lg overflow-hidden ${!p.funcionarioNome ? 'border-amber-300' : dup ? 'border-red-300' : p.confianca === 'MANUAL' ? 'border-blue-200' : 'border-line'}`}>
                  <div className="bg-surface-alt px-3 py-2 flex items-center justify-between border-b border-line">
                    <span className="text-[12px] font-medium text-muted">Página {p.paginaOrigem}</span>
                    <div className="flex items-center gap-1.5">
                      {p.confianca === 'ALTA' && <span className="text-[11px] font-semibold text-emerald-600 ">✓ OCR</span>}
                      {p.confianca === 'MEDIA' && <span className="text-[11px] font-semibold text-blue-600 ">OCR (conferir)</span>}
                      {p.funcionarioNome && p.confianca === 'MANUAL' && <span className="text-[11px] font-semibold text-amber-600 "><Icone emoji="⚠" /> revisar</span>}
                      {dup && <span className="text-[11px] font-semibold text-red-600 "><Icone emoji="⚠" /> duplicado</span>}
                      {!p.funcionarioNome && <span className="text-[11px] font-semibold text-amber-600 ">ignorada</span>}
                    </div>
                  </div>
                  <img src={p.imagemDataUrl} alt={`Cabeçalho da página ${p.paginaOrigem}`} className="w-full object-contain bg-surface border-b border-line" />
                  <div className="p-2 border-t border-line">
                    <select
                      value={p.funcionarioNome}
                      onChange={e => alterarAssociacao(idx, e.target.value)}
                      className={`w-full p-2 border rounded text-xs font-semibold ${!p.funcionarioNome ? 'border-amber-300 bg-amber-50 text-amber-700' : dup ? 'border-red-300 bg-red-50 text-red-700' : 'border-line-strong text-title'}`}
                    >
                      <option value="">— ignorar esta página —</option>
                      {elegiveis.map(f => (
                        <option key={f.nome_completo} value={f.nome_completo}>{f.nome_completo}</option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}