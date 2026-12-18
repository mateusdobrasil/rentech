"use client";

// Botão "Buscar feriados do ano" da aba Feriados (RH → Parâmetros), 2026-11-28.
// Nacionais pela BrasilAPI; estaduais e municipais (cidades das empresas) pela
// IA com pesquisa na web, se marcado. Mostra uma prévia — o que já existe vem
// marcado como cadastrado — e grava só as linhas escolhidas.
import { useEffect, useMemo, useState } from 'react';
import { buscarFeriadosAnoAction, importarFeriadosAction, type LinhaFeriadoSugerido } from '../actions/actions-feriados-busca';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { useToast } from '../../../components/ui/NotificationProvider';
import { botaoCls } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaSemana = (iso: string) => DIAS[new Date(iso + 'T12:00:00').getDay()];
const dataBR = (iso: string) => iso.split('-').reverse().join('/');
const ESFERA: Record<LinhaFeriadoSugerido['esfera'], string> = {
  NACIONAL: 'bg-blue-100 text-blue-800 border-blue-300',
  ESTADUAL: 'bg-violet-100 text-violet-800 border-violet-300',
  MUNICIPAL: 'bg-amber-100 text-amber-800 border-amber-300',
};
// nasce marcado: o que é novo, cai em dia útil, (se veio da IA) tem confiança alta
// ou média e não repete uma data que já está na lista como nacional
const marcarPorPadrao = (l: LinhaFeriadoSugerido, datasNacionais: Set<string>) =>
  l.situacao === 'NOVO' && new Date(l.data + 'T12:00:00').getDay() !== 0 && l.confianca !== 'BAIXA' &&
  !(l.esfera !== 'NACIONAL' && datasNacionais.has(l.data));
const datasNacionaisDe = (linhas: LinhaFeriadoSugerido[]) => new Set(linhas.filter(l => l.esfera === 'NACIONAL').map(l => l.data));

export default function BuscarFeriados({ accessToken, nomeEmpresa, onImportado }: {
  accessToken: string;
  nomeEmpresa: (id: number | null) => string;
  onImportado: () => void;
}) {
  const toast = useToast();
  const anoPadrao = (() => { const h = new Date(); return h.getMonth() >= 10 ? h.getFullYear() + 1 : h.getFullYear(); })();
  const [mostrar, setMostrar] = useState(false);
  const [ano, setAno] = useState(anoPadrao);
  const [incluirLocais, setIncluirLocais] = useState(true);
  const [buscando, setBuscando] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [resultado, setResultado] = useState<{ ano: number; linhas: LinhaFeriadoSugerido[]; avisos: string[]; ia: { buscas: number } | null } | null>(null);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!mostrar) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !buscando && !gravando) setMostrar(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [mostrar, buscando, gravando]);

  const buscar = async () => {
    setBuscando(true);
    setResultado(null);
    try {
      const r = await buscarFeriadosAnoAction({ ano, incluirLocais }, accessToken);
      if (!r.ok) { toast(r.erro || 'Não foi possível buscar os feriados.', 'error'); return; }
      setResultado(r.info);
      const ls = r.info.linhas as LinhaFeriadoSugerido[];
      const nac = datasNacionaisDe(ls);
      setMarcadas(new Set(ls.filter(l => marcarPorPadrao(l, nac)).map(l => l.chave)));
    } catch (e: any) {
      toast('Falha na busca: ' + e.message, 'error');
    } finally {
      setBuscando(false);
    }
  };

  const gravar = async () => {
    if (!resultado) return;
    const itens = resultado.linhas.filter(l => marcadas.has(l.chave) && l.situacao !== 'JA_CADASTRADO')
      .map(l => ({ data: l.data, descricao: l.descricao, empresa_id: l.empresa_id }));
    if (itens.length === 0) return;
    setGravando(true);
    try {
      const r = await importarFeriadosAction({ itens }, accessToken);
      if (!r.ok) { toast(r.erro || 'Não foi possível cadastrar.', 'error'); return; }
      const { gravados, jaExistiam, erros } = r.info as { gravados: number; jaExistiam: number; erros: string[] };
      toast(`${gravados} feriado(s) cadastrado(s)${jaExistiam ? `, ${jaExistiam} já existia(m)` : ''}${erros.length ? `. ${erros.length} com erro: ${erros.slice(0, 2).join('; ')}` : '.'}`, erros.length ? 'error' : 'success');
      onImportado();
      setMostrar(false);
      setResultado(null);
    } finally {
      setGravando(false);
    }
  };

  const linhas = resultado?.linhas || [];
  const qtdMarcadas = useMemo(() => linhas.filter(l => marcadas.has(l.chave) && l.situacao !== 'JA_CADASTRADO').length, [linhas, marcadas]);
  const contagem = useMemo(() => ({
    novos: linhas.filter(l => l.situacao === 'NOVO').length,
    cadastrados: linhas.filter(l => l.situacao !== 'NOVO').length,
  }), [linhas]);
  const datasNacionais = useMemo(() => datasNacionaisDe(linhas), [linhas]);
  const alternar = (chave: string) => setMarcadas(s => { const n = new Set(s); n.has(chave) ? n.delete(chave) : n.add(chave); return n; });

  return (
    <>
      <button onClick={() => setMostrar(true)} className={`${botaoCls('secundario', 'sm')} w-full sm:w-auto mb-4`}>
        <Icone emoji="🔎" /> Buscar feriados do ano
      </button>

      {mostrar && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center p-3 overflow-y-auto overscroll-contain text-ink" onClick={() => !buscando && !gravando && setMostrar(false)}>
          <div className="bg-surface rounded-xl shadow-2xl w-full max-w-4xl my-auto" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center px-5 py-4 border-b border-surface-muted">
              <h3 className="font-semibold text-title text-sm"><Icone emoji="🔎" /> Buscar feriados do ano</h3>
              <button onClick={() => !buscando && !gravando && setMostrar(false)} className="text-subtle hover:text-ink text-xl leading-none" aria-label="Fechar">×</button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-end gap-4">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Ano</label>
                  <select value={ano} onChange={e => { setAno(Number(e.target.value)); setResultado(null); }} disabled={buscando} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                    {[anoPadrao - 1, anoPadrao, anoPadrao + 1].map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
                <label className="flex items-start gap-2 text-sm cursor-pointer max-w-md">
                  <input type="checkbox" checked={incluirLocais} onChange={e => { setIncluirLocais(e.target.checked); setResultado(null); }} disabled={buscando} className="mt-1" />
                  <span><strong>Incluir estaduais e municipais</strong> (cidade de cada empresa) — pesquisa feita pelo nosso agente de IA na internet, leva 1 a 2 minutos.</span>
                </label>
                <button onClick={buscar} disabled={buscando} className={`${botaoCls('alerta', 'sm')} ml-auto`}>
                  {buscando ? 'Buscando…' : 'Buscar'}
                </button>
              </div>
              <p className="text-[11px] text-muted">Nacionais: BrasilAPI (oficial). Nada é gravado até você conferir e clicar em Cadastrar.</p>

              {buscando && (
                <div className="border-2 border-dashed border-amber-200 rounded-xl p-10 text-center text-sm font-semibold text-amber-700">
                  {incluirLocais ? 'Buscando os nacionais e pesquisando as leis estaduais e municipais… isso leva 1 a 2 minutos.' : 'Buscando os feriados nacionais…'}
                </div>
              )}

              {resultado && !buscando && (<>
                {resultado.avisos.length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 space-y-1">
                    {resultado.avisos.map((a, i) => <p key={i}><Icone emoji="⚠" /> {a}</p>)}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-muted">
                    {linhas.length} feriado(s) em {resultado.ano}: {contagem.novos} novo(s), {contagem.cadastrados} já cadastrado(s){resultado.ia ? ` • IA fez ${resultado.ia.buscas} busca(s) na web` : ''}
                  </p>
                  <div className="flex gap-3 text-[11px] font-semibold">
                    <button onClick={() => setMarcadas(new Set(linhas.filter(l => l.situacao === 'NOVO').map(l => l.chave)))} className="text-accent hover:underline">Marcar novos</button>
                    <button onClick={() => setMarcadas(new Set())} className="text-muted hover:underline">Desmarcar</button>
                  </div>
                </div>

                <div className="border border-line rounded-lg overflow-hidden divide-y divide-surface-muted">
                  {linhas.length === 0 && <p className="p-8 text-center text-xs font-semibold text-subtle ">Nada encontrado.</p>}
                  {linhas.map(l => {
                    const cadastrado = l.situacao === 'JA_CADASTRADO';
                    const domingo = new Date(l.data + 'T12:00:00').getDay() === 0;
                    return (
                      <label key={l.chave} className={`flex items-start gap-3 p-3 ${cadastrado ? 'bg-surface-alt opacity-70' : 'cursor-pointer hover:bg-amber-50/40'}`}>
                        <input type="checkbox" className="mt-1" disabled={cadastrado} checked={!cadastrado && marcadas.has(l.chave)} onChange={() => alternar(l.chave)} />
                        <div className="w-24 flex-shrink-0">
                          <strong className="block text-sm text-title">{dataBR(l.data)}</strong>
                          <span className={`text-[11px] font-semibold ${domingo ? 'text-subtle' : 'text-muted'}`}>{diaSemana(l.data)}</span>
                        </div>
                        <div className="min-w-0 flex-grow">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <strong className="text-sm text-title">{l.descricao}</strong>
                            <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded border ${ESFERA[l.esfera]}`}>{l.esfera === 'NACIONAL' ? 'Nacional' : l.esfera === 'ESTADUAL' ? `Estadual ${l.local}` : `Municipal ${l.local}`}</span>
                            <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${l.empresa_id === null ? 'bg-surface-alt text-muted ring-line' : corSeloEmpresa(l.empresa_id)}`}>{l.empresa_id === null ? 'Todas as empresas' : nomeEmpresa(l.empresa_id)}</span>
                            {l.esfera !== 'NACIONAL' && l.confianca && (
                              <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${l.confianca === 'ALTA' ? 'bg-green-50 text-green-700 ring-green-200' : l.confianca === 'MEDIA' ? 'bg-yellow-50 text-yellow-800 ring-yellow-200' : 'bg-red-50 text-red-700 ring-red-200'}`}>Confiança {l.confianca.toLowerCase()}</span>
                            )}
                            {cadastrado && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-green-100 text-green-700 ">✓ Já cadastrado{l.cadastradoComo ? `: ${l.cadastradoComo}` : ''}</span>}
                            {l.esfera !== 'NACIONAL' && datasNacionais.has(l.data) && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 ">Mesma data do nacional</span>}
                            {l.situacao === 'COBERTO_POR_TODAS' && <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 ">Já existe para todas{l.cadastradoComo ? `: ${l.cadastradoComo}` : ''}</span>}
                          </div>
                          {(l.base_legal || l.observacao || (l.fonte_url && l.esfera !== 'NACIONAL')) && (
                            <p className="text-[11px] text-muted mt-0.5">
                              {l.base_legal && <>{l.base_legal}</>}
                              {l.observacao && <>{l.base_legal ? ' • ' : ''}{l.observacao}</>}
                              {l.fonte_url && l.esfera !== 'NACIONAL' && /^https?:\/\//.test(l.fonte_url) && (
                                <> • <a href={l.fonte_url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="text-accent underline">fonte</a></>
                              )}
                            </p>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted">Nascem desmarcados: o que já está cadastrado, o que cai no domingo, o municipal que repete uma data nacional da lista e o que a IA não conseguiu confirmar (confiança baixa). Confira a fonte antes de cadastrar um municipal.</p>
              </>)}
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 px-5 py-4 border-t border-surface-muted">
              <button onClick={() => setMostrar(false)} disabled={buscando || gravando} className={botaoCls('secundario', 'sm')}>Fechar</button>
              <button onClick={gravar} disabled={!resultado || gravando || buscando || qtdMarcadas === 0} className={botaoCls('alerta', 'sm')}>
                {gravando ? 'Cadastrando…' : `Cadastrar ${qtdMarcadas} feriado(s)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
