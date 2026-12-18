"use client";

// app/admin/fiscal/parametros/page.tsx — Parâmetros Fiscais (hub Fiscal, 2026-12-15).
// Página própria (rota /admin/fiscal/parametros) para separar quem configura
// (contador/gestor) de quem emite. Quem tem acesso à rota edita tudo, inclusive
// o ambiente (homologação × produção) — decisão do usuário 2026-12-15; 2FA da
// rota se marca em Parâmetros › Permissões.
import { useState, useEffect } from 'react';
import { Analytics } from '@vercel/analytics/next';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { painelParametrosFiscaisAction, salvarParametrosFiscaisAction, salvarOperacaoFiscalAction } from '../actions';
import { mini, inp, lbl, CabecalhoFiscal, AcessoNegadoFiscal, Carregando } from '../ui';
import { botaoCls } from '../../../components/ui/erp';

export default function ParametrosFiscaisPage() {
  const toast = useToast();
  const { authLoading, acessoNegado, erro, tentarNovamente, accessToken } = usePageAccess();
  const [info, setInfo] = useState<any>(null);
  const [empresaId, setEmpresaId] = useState<number | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  useEffect(() => {
    if (authLoading || acessoNegado || erro || !accessToken) return;
    let vivo = true;
    painelParametrosFiscaisAction(accessToken).then(r => {
      if (!vivo) return;
      if (r.ok) { setInfo(r.info); setEmpresaId(id => id ?? r.info.emissoras[0]?.id ?? null); } else toast(r.erro || 'Erro ao carregar.', 'error');
    });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, acessoNegado, erro, accessToken, recarregar]);

  if (authLoading) return <Carregando />;
  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;
  if (acessoNegado) return <AcessoNegadoFiscal />;
  const emissoras = info?.emissoras || [];
  const emissora = emissoras.find((e: any) => e.id === empresaId) || emissoras[0];
  return (
    <div className="min-h-screen bg-canvas text-ink pt-6 pb-16 px-3 md:px-8">
      <Analytics />
      <div className="max-w-7xl mx-auto space-y-4">
        <CabecalhoFiscal titulo="Parâmetros Fiscais" subtitulo="Ambiente, regime, códigos da NFS-e (contabilidade), operações da NF-e e dados do MDF-e." emissoras={emissoras} ativaId={emissora?.id ?? null} onEscolher={setEmpresaId} />
        {!info ? <p className="text-sm text-muted">Carregando…</p>
          : !emissoras.length ? <div className="bg-surface border border-line rounded-lg p-6 text-sm text-muted">Nenhuma empresa sua emite nota fiscal pelo sistema (só a Rentech).</div>
          : <Parametros key={emissora.id + ':' + recarregar} empresaId={emissora.id} info={info} tok={accessToken as string} onSalvo={() => setRecarregar(v => v + 1)} />}
      </div>
    </div>
  );
}

function Parametros({ empresaId, info, tok, onSalvo }: { empresaId: number; info: any; tok: string; onSalvo: () => void }) {
  const toast = useToast();
  const confirmar = useConfirm();
  // Parâmetros da empresa escolhida nos selos do topo (antes: sempre a 1ª, a Rentech).
  const doEmpresa = () => (info.parametros || []).find((x: any) => x.empresa_id === empresaId);
  const [p, setP] = useState<any>(() => ({ ...(doEmpresa() || {}) }));
  const [ops, setOps] = useState<any[]>(() => info.operacoes.map((o: any) => ({ ...o })));
  const [salvando, setSalvando] = useState(false);
  if (!doEmpresa()) return null;
  const empresa = info.emissoras.find((e: any) => e.id === p.empresa_id);
  const campo = (k: string, rot: string, dica?: string) => (
    <label className="text-xs"><span className={lbl}>{rot}</span><input value={p[k] ?? ''} onChange={e => setP((x: any) => ({ ...x, [k]: e.target.value }))} className={inp} />{dica && <span className="text-[11px] text-subtle">{dica}</span>}</label>
  );
  const tribIss = (k: string, padrao: number) => (
    <label className="text-xs"><span className={lbl}>Tributação do ISS</span>
      <select value={String(p[k] ?? padrao)} onChange={e => setP((x: any) => ({ ...x, [k]: Number(e.target.value) }))} className={inp}>
        <option value="1">1 · Operação tributável</option><option value="2">2 · Imunidade</option><option value="3">3 · Exportação</option><option value="4">4 · Não incidência</option>
      </select>
    </label>
  );
  const salvar = async () => {
    const original = doEmpresa() || {};
    if (p.ambiente === 'PRODUCAO' && original.ambiente !== 'PRODUCAO' && !(await confirmar({ title: 'Ir para PRODUÇÃO', message: 'A partir daqui NF-e, NFS-e e MDF-e desta empresa têm valor fiscal. Confirme que o contador validou códigos, alíquotas e CFOPs, que a numeração foi ajustada no painel da Focus e que o P2S deixou de emitir notas para esta empresa.', confirmLabel: 'Ir para produção' }))) return;
    setSalvando(true);
    const r = await salvarParametrosFiscaisAction(p.empresa_id, p, tok);
    setSalvando(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast('Parâmetros salvos.', 'success'); onSalvo();
  };
  const salvarOp = async (o: any) => {
    setSalvando(true);
    const r = await salvarOperacaoFiscalAction(o.codigo, o, tok);
    setSalvando(false);
    if (!r.ok) { toast(r.erro || 'Falha.', 'error'); return; }
    toast(`${o.nome} salva.`, 'success'); onSalvo();
  };
  const setOp = (k: number, c: string, v: string) => setOps(l => l.map((o, i) => (i === k ? { ...o, [c]: v } : o)));
  return (
    <div className="space-y-4">
      <div className="bg-surface rounded-xl border border-line shadow-sm p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-title">{empresa?.nome} — emissão</h2>
          <div className="flex flex-wrap gap-3">
          <label className="text-xs flex items-center gap-2"><span className={lbl}>Regime</span>
            <select value={p.regime || 'SIMPLES_NACIONAL'} onChange={e => setP((x: any) => ({ ...x, regime: e.target.value }))} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              <option value="SIMPLES_NACIONAL">Simples Nacional</option><option value="LUCRO_PRESUMIDO">Lucro Presumido</option>
            </select>
          </label>
          <label className="text-xs flex items-center gap-2"><span className={lbl}>Lucro Presumido a partir de</span>
            <input type="date" value={p.lucro_presumido_desde || ''} onChange={e => setP((x: any) => ({ ...x, lucro_presumido_desde: e.target.value }))} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
          </label>
          <label className="text-xs flex items-center gap-2"><span className={lbl}>Ambiente</span>
            <select value={p.ambiente} onChange={e => setP((x: any) => ({ ...x, ambiente: e.target.value }))} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              <option value="HOMOLOGACAO">Homologação (teste)</option><option value="PRODUCAO">Produção (valor fiscal)</option>
            </select>
          </label>
          </div>
        </div>
        <p className="text-[11px] text-muted">O regime tem de bater com a Prefeitura, a SEFAZ e o cadastro na Focus. Com a data preenchida, o sistema passa sozinho a emitir como Lucro Presumido nesse dia (antes dela a SEFAZ recusa CST e exige CSOSN) — lembre de mudar o regime também no painel da Focus.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs flex items-center gap-2"><span className={lbl}>Rota da NFS-e</span>
            <select value={p.nfse_rota || 'NACIONAL'} onChange={e => setP((x: any) => ({ ...x, nfse_rota: e.target.value }))} className="text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
              <option value="NACIONAL">Sistema Nacional da NFS-e (padrão)</option><option value="MUNICIPAL">Prefeitura de SP (antiga)</option>
            </select>
          </label>
          <span className="text-[11px] text-muted">A rota da Prefeitura nunca autorizou na Focus (erro 1002); a nacional autorizou em homologação em 15/12/2026. Precisa de &quot;Ambiente da NFSe Nacional&quot; ativo no painel da Focus (homologação e produção).</span>
        </div>
        {(p.nfse_rota || 'NACIONAL') === 'NACIONAL' ? (<>
        <p className="text-xs font-medium text-muted">NFS-e de serviço (técnico, montagem, operação) — códigos da contabilidade</p>
        <div className="grid md:grid-cols-4 gap-3">
          {campo('nfse_codigo_tributacao_nacional', 'Cód. tributação nacional (cTribNac)', '6 dígitos, ex.: 140101 = item 14.01.01')}
          {campo('nfse_codigo_nbs', 'Código NBS', '9 dígitos')}
          {campo('nfse_codigo_indicador_operacao', 'Indicador de operação (cIndOp)', '6 dígitos (Anexo VIII)')}
          {tribIss('nfse_tributacao_iss', 1)}
          {campo('nfse_ibs_cbs_situacao_tributaria', 'CST IBS/CBS', '3 dígitos')}
          {campo('nfse_ibs_cbs_classificacao_tributaria', 'cClassTrib', '6 dígitos')}
          {campo('nfse_codigo_tributario_municipio', 'Cód. tributação municipal (opcional)')}
        </div>
        <p className="text-xs font-medium text-muted">NFS-e de locação (sob pedido do cliente) — códigos da contabilidade</p>
        <div className="grid md:grid-cols-4 gap-3">
          {campo('nfse_locacao_codigo_tributacao_nacional', 'Cód. tributação nacional (cTribNac)', 'locação de bens móveis: 99.04.01 → 990401 (confirmar)')}
          {campo('nfse_locacao_codigo_nbs', 'Código NBS')}
          {campo('nfse_locacao_codigo_indicador_operacao', 'Indicador de operação (cIndOp)')}
          {tribIss('nfse_locacao_tributacao_iss', 4)}
          {campo('nfse_locacao_ibs_cbs_situacao_tributaria', 'CST IBS/CBS')}
          {campo('nfse_locacao_ibs_cbs_classificacao_tributaria', 'cClassTrib')}
          <div className="md:col-span-2">{campo('nfse_locacao_discriminacao_padrao', 'Texto padrão')}</div>
        </div>
        <div className="grid md:grid-cols-4 gap-3">
          {campo('nfse_percentual_tributos_simples', '% aproximado de tributos (Simples)', 'obrigatório para ME/EPP (pTotTribSN), ex.: 6')}
        </div>
        <p className="text-[11px] text-muted">Regras do Sistema Nacional: o tomador precisa existir na Receita (CPF/CNPJ válido de verdade); NBS, cIndOp, CST e cClassTrib são obrigatórios. ISS retido e o regime (Simples × Lucro Presumido) saem da nota e da data acima.</p>
        </>) : (<>
        <p className="text-xs font-medium text-muted">NFS-e de serviço (técnico, montagem, operação)</p>
        <div className="grid md:grid-cols-4 gap-3">
          {campo('nfse_item_lista_servico', 'Código de serviço (Prefeitura)', 'SP: 5 dígitos — o mesmo das NFS-e nº 68/70')}
          {campo('nfse_aliquota', 'Alíquota ISS (%)', 'ex.: 5')}
          {campo('nfse_codigo_cnae', 'CNAE (opcional)')}
          {campo('nfse_codigo_tributario_municipio', 'Cód. tributário municipal (opcional)')}
        </div>
        <p className="text-xs font-medium text-muted">NFS-e de locação (sob pedido do cliente)</p>
        <div className="grid md:grid-cols-4 gap-3">
          {campo('nfse_locacao_item_lista_servico', 'Código de serviço (Prefeitura)')}
          {campo('nfse_locacao_aliquota', 'Alíquota ISS (%)', 'vazio = não informa')}
          <div className="md:col-span-2">{campo('nfse_locacao_discriminacao_padrao', 'Texto padrão')}</div>
        </div>
        <p className="text-xs font-medium text-muted">NFS-e no Lucro Presumido com IBS/CBS (leiaute 2 de SP)</p>
        <div className="grid md:grid-cols-4 gap-3">
          {campo('nfse_codigo_nbs', 'Código NBS')}
          {campo('nfse_codigo_indicador_operacao', 'Indicador de operação (cIndOp)')}
          {campo('nfse_ibs_cbs_situacao_tributaria', 'CST IBS/CBS')}
          {campo('nfse_ibs_cbs_classificacao_tributaria', 'cClassTrib')}
        </div>
        </>)}
        <p className="text-xs font-medium text-muted">MDF-e (manifesto da viagem)</p>
        <div className="grid md:grid-cols-4 gap-3">
          {campo('mdfe_cep_carregamento', 'CEP de saída da carga', 'endereço da Rentech — exigido quando a viagem leva 1 NF-e')}
          <label className="text-xs"><span className={lbl}>Tipo de carga</span><select value={p.mdfe_tipo_carga || '05'} onChange={e => setP((x: any) => ({ ...x, mdfe_tipo_carga: e.target.value }))} className={inp}><option value="05">Carga geral</option><option value="04">Conteinerizada</option><option value="11">Perigosa (carga geral)</option></select></label>
          <div className="md:col-span-2">{campo('mdfe_produto_predominante', 'Produto predominante')}</div>
          {campo('mdfe_ncm', 'NCM predominante (opcional)')}
          {campo('mdfe_seguradora_nome', 'Seguradora da carga (opcional)')}
          {campo('mdfe_seguradora_cnpj', 'CNPJ da seguradora')}
          {campo('mdfe_apolice', 'Nº da apólice')}
          {campo('mdfe_averbacao', 'Nº de averbação (opcional)')}
        </div>
        <p className="text-[11px] text-muted">Seguro da carga é opcional para carga própria; preenchido (apólice + CNPJ da seguradora), vai em todo MDF-e.</p>
        <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={!!p.enviar_ibs_cbs} onChange={e => setP((x: any) => ({ ...x, enviar_ibs_cbs: e.target.checked }))} /> Enviar campos IBS/CBS (reforma tributária) — só no Lucro Presumido</label>
        <div className="flex justify-end"><button onClick={salvar} disabled={salvando} className={botaoCls('primario')}>Salvar parâmetros</button></div>
      </div>

      <div className="bg-surface rounded-xl border border-line shadow-sm p-4 space-y-3">
        <h2 className="text-sm font-semibold text-title">Operações da NF-e <span className="text-[11px] font-semibold normal-case text-subtle">— valem para todas as empresas</span></h2>
        <p className="text-xs text-muted">CST/alíquotas valem no Lucro Presumido; CSOSN e PIS/COFINS (Simples) valem enquanto a empresa for do Simples. Ponto de partida — o contador confere antes de ir para produção.</p>
        {ops.map((o, k) => (
          <div key={o.codigo} className="border border-line rounded-lg p-3 space-y-2">
            <div className="flex flex-wrap justify-between gap-2"><strong className="text-sm">{o.nome}</strong><span className="text-[12px] font-medium text-subtle">{o.tipo_documento === 0 ? 'entrada' : 'saída'} · valor {o.valor_base === 'BEM' ? 'do bem' : 'informado'}</span></div>
            <div className="grid grid-cols-2 md:grid-cols-8 gap-2">
              {([['natureza_operacao', 'Natureza', 'md:col-span-2'], ['cfop_interno', 'CFOP SP'], ['cfop_interestadual', 'CFOP fora'], ['icms_situacao_tributaria', 'CST ICMS'], ['pis_situacao_tributaria', 'CST PIS'], ['cofins_situacao_tributaria', 'CST COFINS'], ['icms_aliquota_interna', 'ICMS % SP'],
                 ['icms_aliquota_interestadual', 'ICMS % fora'], ['pis_aliquota', 'PIS %'], ['cofins_aliquota', 'COFINS %'], ['ibs_cbs_situacao_tributaria', 'CST IBS/CBS'], ['ibs_cbs_classificacao_tributaria', 'cClassTrib'], ['icms_csosn', 'CSOSN (Simples)'], ['pis_cst_simples', 'PIS (Simples)'], ['cofins_cst_simples', 'COFINS (Simples)']] as [string, string, string?][]).map(([c, r, cls]) => (
                <label key={c} className={`text-xs ${cls || ''}`}><span className="text-[12px] font-medium text-muted">{r}</span><input value={o[c] ?? ''} onChange={e => setOp(k, c, e.target.value)} className="mt-0.5 w-full border border-line rounded px-2 py-1 text-xs" /></label>
              ))}
              <label className="text-xs col-span-2 md:col-span-5"><span className="text-[12px] font-medium text-muted">Informações padrão</span><input value={o.informacoes_padrao ?? ''} onChange={e => setOp(k, 'informacoes_padrao', e.target.value)} className="mt-0.5 w-full border border-line rounded px-2 py-1 text-xs" /></label>
            </div>
            <div className="flex justify-end"><button onClick={() => salvarOp(o)} disabled={salvando} className={mini}>Salvar</button></div>
          </div>
        ))}
      </div>
    </div>
  );
}
