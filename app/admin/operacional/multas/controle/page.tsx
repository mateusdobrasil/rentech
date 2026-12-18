"use client";

// /admin/operacional/multas/controle — escolhe quais veículos aparecem na
// tela de Multas e Débitos para a equipe. Veículo "restrito" (ex.: carros
// alugados da diretoria) continua sendo controlado normalmente, mas só quem
// tem acesso a ESTA rota enxerga ele, as multas e os pedágios dele — regra
// aplicada no servidor (app/admin/operacional/actions/actions-multas.ts) e
// nos avisos automáticos.

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import { usePageAccess } from '../../../../components/hooks/usePageAccess';
import { HubErro } from '../../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../../components/ui/NotificationProvider';
import { corSeloEmpresa } from '../../../../lib/coresEmpresa';
import { formatarMoeda } from '../../../../lib/formatadores';
import {
  listarVeiculosControleMultasAction, salvarVisibilidadeMultasAction, type VeiculoControleMultas,
} from '../../actions/actions-multas';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina, tab } from '../../../../components/ui/erp';
import { Icone } from '../../../../components/ui/Icone';

export default function ControleMultasPage() {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();

  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [veiculos, setVeiculos] = useState<VeiculoControleMultas[]>([]);
  const [empresas, setEmpresas] = useState<{ id: number; nome: string }[]>([]);
  const [salvandoId, setSalvandoId] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [mostrarInativos, setMostrarInativos] = useState(false);

  const carregar = useCallback(async () => {
    if (!accessToken) return;
    const res = await listarVeiculosControleMultasAction(accessToken);
    if (!res.ok) { setErroCarga(res.erro || 'Falha ao carregar.'); setCarregando(false); return; }
    setErroCarga(null);
    setVeiculos(res.info.veiculos);
    setEmpresas(res.info.empresas);
    setCarregando(false);
  }, [accessToken]);

  useEffect(() => {
    if (authLoading || acessoNegado || !accessToken) return;
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado]);

  const lista = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return veiculos
      .filter(v => mostrarInativos || v.status !== 'INATIVO')
      .filter(v => !termo || `${v.apelido} ${v.placa || ''}`.toLowerCase().includes(termo));
  }, [veiculos, busca, mostrarInativos]);

  const restritos = veiculos.filter(v => !v.exibir_em_multas && v.status !== 'INATIVO');

  const alternar = async (v: VeiculoControleMultas) => {
    const exibir = !v.exibir_em_multas;
    if (!exibir) {
      const ok = await confirm({
        title: 'Restringir veículo',
        message: `${v.apelido} (${v.placa || 's/ placa'}) deixa de aparecer na tela de Multas para a equipe — multas, pedágios e avisos automáticos dele só ficam visíveis para quem acessa esta página de controle.${v.multas_abertas ? ` Ele tem ${v.multas_abertas} multa(s) em aberto.` : ''}`,
        confirmLabel: 'Restringir',
      });
      if (!ok) return;
    }
    setSalvandoId(v.id);
    const res = await salvarVisibilidadeMultasAction({ veiculoId: v.id, exibir }, accessToken);
    setSalvandoId(null);
    if (!res.ok) { toast(res.erro || 'Falha ao salvar.', 'error'); return; }
    setVeiculos(lst => lst.map(x => x.id === v.id ? { ...x, exibir_em_multas: exibir } : x));
    toast(exibir ? `${v.apelido} liberado para a equipe.` : `${v.apelido} agora é restrito.`, 'success');
  };

  const empresaNome = (id: number | null) => (id === null ? 'Todas' : empresas.find(e => e.id === id)?.nome || `Empresa ${id}`);

  if (authLoading) return <CarregandoPagina />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar o controle de Multas." voltarPara="/admin/operacional/multas" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink pt-4 pb-16">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-5xl"><CabecalhoPagina titulo="Controle de Multas" descricao="Escolha quais veículos a equipe enxerga na tela de Multas e Débitos."
          acoes={<button onClick={() => router.push('/admin/operacional/multas')} className={botaoCls('secundario')}>← Voltar às multas</button>} /></div>
      </div>

      <div className="max-w-5xl mx-auto px-4 md:px-8 mt-6 space-y-4">
        <div className="bg-surface rounded-xl border border-line shadow-sm p-4 text-xs text-muted space-y-1">
          <p><strong className="text-title"><Icone emoji="👁️" /> Visível:</strong> o veículo, as multas e os pedágios dele aparecem para todos que acessam Multas e Débitos.</p>
          <p><strong className="text-title"><Icone emoji="🔒" /> Restrito:</strong> só quem tem acesso a esta página de controle enxerga — use para os carros da diretoria. Também fica de fora dos avisos automáticos de WhatsApp/push para a equipe.</p>
          <p className="text-subtle">Quem pode abrir esta página é definido em Parâmetros → Permissões (rota <code className="font-mono">/admin/operacional/multas/controle</code>).</p>
        </div>

        {erroCarga && (
          <div className="bg-red-50 border border-red-300 text-red-700 rounded-lg p-3 text-xs font-medium flex justify-between items-center gap-3">
            <span><Icone emoji="❌" /> {erroCarga}</span>
            <button onClick={() => { setCarregando(true); carregar(); }} className="font-semibold text-[11px] underline">Tentar de novo</button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar veículo ou placa..." className="flex-1 min-w-[200px] text-[13px] h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
          <label className="flex items-center gap-2 text-[12px] font-medium text-muted cursor-pointer">
            <input type="checkbox" checked={mostrarInativos} onChange={e => setMostrarInativos(e.target.checked)} /> Mostrar inativos
          </label>
          <span className="text-[12px] font-medium text-muted">{restritos.length} restrito(s)</span>
        </div>

        {carregando ? (
          <div className="bg-surface rounded-xl border border-line p-10 text-center text-sm text-subtle">Carregando...</div>
        ) : (
          <div className="bg-surface rounded-xl border border-line shadow-sm overflow-x-auto">
            <table className={`${tab.tabela} min-w-[720px]`}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={tab.th}>Veículo</th><th className={tab.th}>Empresa</th><th className={tab.th}>Propriedade</th>
                  <th className={`${tab.th} text-right`}>Em aberto</th><th className={tab.th}>Na tela de Multas</th>
                </tr>
              </thead>
              <tbody>
                {lista.map(v => (
                  <tr key={v.id} className={`border-t border-surface-muted ${v.exibir_em_multas ? '' : 'bg-amber-50/40'}`}>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-title ">{v.apelido}</div>
                      <div className="text-[11px] font-mono text-subtle">{v.placa || 'sem placa'}{v.status === 'INATIVO' ? ' · inativo' : ''}{v.exibir_na_frota === false ? ' · fora da Frota' : ''}</div>
                    </td>
                    <td className="px-3 py-2.5"><span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${corSeloEmpresa(v.empresa_id)}`}>{v.empresa_id === null ? <><Icone emoji="🌐" /> Todas</> : empresaNome(v.empresa_id)}</span></td>
                    <td className="px-3 py-2.5">
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${v.propriedade === 'ALUGADO' ? 'bg-indigo-100 text-indigo-700 border-indigo-300' : 'bg-surface-muted text-muted border-line-strong'}`}>{v.propriedade || '—'}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {v.multas_abertas ? <span className="font-semibold">{v.multas_abertas} · {formatarMoeda(v.valor_aberto)}</span> : <span className="text-subtle">—</span>}
                      {v.pedagios_abertos ? <div className="text-[11px] text-orange-600 font-semibold">{v.pedagios_abertos} pedágio(s)</div> : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <button onClick={() => alternar(v)} disabled={salvandoId === v.id}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors disabled:opacity-50 ${v.exibir_em_multas ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100' : 'bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200'}`}>
                        {salvandoId === v.id ? 'Salvando...' : v.exibir_em_multas ? <><Icone emoji="👁️" /> Visível para a equipe</> : <><Icone emoji="🔒" /> Restrito</>}
                      </button>
                    </td>
                  </tr>
                ))}
                {lista.length === 0 && <tr><td colSpan={5} className="p-10 text-center text-subtle">Nenhum veículo.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
