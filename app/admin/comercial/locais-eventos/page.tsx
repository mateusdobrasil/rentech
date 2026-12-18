"use client";

// Locais de Eventos (2026-12-16): cadastro dos locais (pavilhões, hotéis,
// centros de convenções…) com endereço, contato e orientações de carga.
// O evento (Eventos/Feiras) escolhe o local daqui. Regras em
// app/lib/cadastros/locaisEventos.ts.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { AcessoNegado, BarraFiltros, botaoCls, CabecalhoPagina, Card, CarregandoPagina, cls, PaginaErp, Selo, tab, Vazio } from '../../../components/ui/erp';
import { listarLocaisAction } from './actions';
import FormLocal from './FormLocal';

interface LinhaLocal {
  id: string; nome: string; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null;
  contato_nome: string | null; telefone: string | null; ativo: boolean; eventos: number;
}
const TAMANHO = 50;

export default function LocaisEventosPage() {
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [busca, setBusca] = useState('');
  const [inativos, setInativos] = useState(false);
  const [pagina, setPagina] = useState(0);
  const [linhas, setLinhas] = useState<LinhaLocal[]>([]);
  const [total, setTotal] = useState(0);
  const [carregando, setCarregando] = useState(false);
  const [erroLista, setErroLista] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [form, setForm] = useState<{ id: string | null } | null>(null);

  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;
    let vivo = true;
    const h = setTimeout(async () => {
      setCarregando(true);
      const r = await listarLocaisAction({ busca, incluirInativos: inativos, pagina, tamanho: TAMANHO }, accessToken);
      if (!vivo) return;
      setCarregando(false);
      if (!r.ok) { setErroLista(r.erro || 'Falha ao listar.'); setLinhas([]); return; }
      setErroLista(''); setLinhas(r.info.locais); setTotal(r.info.total);
    }, 300);
    return () => { vivo = false; clearTimeout(h); };
  }, [authLoading, acessoNegado, accessToken, busca, inativos, pagina, recarga]);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar Locais de Eventos." voltarPara="/admin/comercial" />;

  const paginas = Math.max(1, Math.ceil(total / TAMANHO));
  return (
    <PaginaErp>
      <CabecalhoPagina titulo="📍 Locais de Eventos"
        descricao="Pavilhões, hotéis e centros de convenções com endereço, contato e orientações de carga. O evento escolhe o local daqui."
        acoes={<>
          <Link href="/admin/comercial/eventos-feiras" className={botaoCls('secundario', 'sm')}>Eventos/Feiras</Link>
          <button onClick={() => setForm({ id: null })} className={botaoCls('primario', 'sm')}>+ Novo local</button>
        </>} />

      <Card semPadding>
        <div className="border-b border-line p-4">
          <BarraFiltros acoes={<span className="text-xs text-muted">{total} local(is)</span>}>
            <input value={busca} onChange={e => { setBusca(e.target.value); setPagina(0); }} placeholder="Buscar por nome, cidade, bairro ou rua…" className={`${cls.filtro} w-80 max-w-full`} />
            <label className="flex items-center gap-2 text-[13px] text-muted"><input type="checkbox" checked={inativos} onChange={e => { setInativos(e.target.checked); setPagina(0); }} /> Mostrar inativos</label>
          </BarraFiltros>
        </div>
        {erroLista && <p className="px-4 pt-3 text-sm font-medium text-red-600">{erroLista}</p>}
        <div className={`${tab.rolagem} relative min-h-[120px]`}>
          {carregando && <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface/60"><div className="h-7 w-7 animate-spin rounded-full border-4 border-line border-t-accent" /></div>}
          <table className={tab.tabela}>
            <thead><tr className={tab.cabecalho}>
              <th className={tab.th}>Local</th><th className={tab.th}>Endereço</th><th className={tab.th}>Cidade/UF</th><th className={tab.th}>Contato</th><th className={`${tab.th} text-right`}>Eventos</th>
            </tr></thead>
            <tbody>
              {linhas.map(l => (
                <tr key={l.id} className={`${tab.linha} cursor-pointer`} onClick={() => setForm({ id: l.id })}>
                  <td className={`${tab.td} font-medium text-ink`}>{l.nome} {!l.ativo && <Selo tom="neutro">inativo</Selo>}</td>
                  <td className={`${tab.td} text-muted`}>{[[l.logradouro, l.numero].filter(Boolean).join(', '), l.bairro].filter(Boolean).join(' - ') || '—'}</td>
                  <td className={`${tab.td} whitespace-nowrap`}>{[l.cidade, l.uf].filter(Boolean).join('/') || '—'}</td>
                  <td className={`${tab.td} text-muted`}>{[l.contato_nome, l.telefone].filter(Boolean).join(' · ') || '—'}</td>
                  <td className={`${tab.td} ${tab.num}`}>{l.eventos || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!carregando && !linhas.length && <Vazio icone="📍">Nenhum local encontrado.</Vazio>}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
          <button onClick={() => setPagina(p => Math.max(0, p - 1))} disabled={pagina === 0 || carregando} className={botaoCls('secundario', 'sm')}>Anterior</button>
          <span className="text-xs text-muted">Página {pagina + 1} de {paginas}</span>
          <button onClick={() => setPagina(p => p + 1)} disabled={pagina + 1 >= paginas || carregando} className={botaoCls('secundario', 'sm')}>Próxima</button>
        </div>
      </Card>

      {form && (
        <FormLocal key={form.id ?? 'novo'} localId={form.id} accessToken={accessToken}
          onClose={() => setForm(null)}
          onSalvo={() => { setForm(null); setRecarga(v => v + 1); }} />
      )}
    </PaginaErp>
  );
}
