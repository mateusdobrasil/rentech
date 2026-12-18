"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Analytics } from "@vercel/analytics/next";
import {
  listarIntegracoesAction, salvarIntegracaoAction,
  statusTokenAutentiqueAction, estatisticasAutentiqueAction,
  statusZapiAction, estatisticasZapiAction, statusMetaAction, statusItauApiAction,
  statusGovBrConsignadoAction,
  obterRoteamentoWhatsAppAction, salvarRoteamentoWhatsAppAction,
  enviarTesteWhatsAppAction, enviarTesteTemplateWhatsAppAction,
  statusP2sAction, testarConexaoP2sAction,
  type ConfigRoteamentoWhatsApp
} from './actions';
import { usePageAccess } from '../../../components/hooks/usePageAccess';
import { HubErro } from '../../../components/ui/HubStates';
import WebhookCobrancaItau from './WebhookCobrancaItau';
import { useToast } from '../../../components/ui/NotificationProvider';
import { supabase } from '../../../lib/supabase';
import { ehAdministradorGlobal } from '../../../lib/permissoes';
import { AcessoNegado, botaoCls, CabecalhoPagina, CarregandoPagina } from '../../../components/ui/erp';
import { Icone, comIcones } from '../../../components/ui/Icone';

const fmtDataHora = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

interface Integracao {
  id: number; parceiro: string; nome_exibicao: string; tipo: string;
  ativo: boolean; ambiente: string; config: any;
  empresa_id: number | null;
}
interface EstatisticasAutentique {
  total: number; assinados: number; rejeitados: number; pendentes: number;
  producao: number; sandbox: number; ultimoEnvio: string | null;
}
interface StatusZapi {
  instanceConfigurado: boolean; tokenConfigurado: boolean; clientTokenConfigurado: boolean;
}
interface EstatisticasZapi {
  total: number; ativas: number; ultimoDisparo: string | null;
}
interface StatusMeta {
  tokenConfigurado: boolean; phoneNumberIdConfigurado: boolean; appSecretConfigurado: boolean; verifyTokenConfigurado: boolean;
}
interface StatusItauApiAmbiente {
  clientIdConfigurado: boolean; clientSecretConfigurado: boolean;
  certificadoConfigurado: boolean; chaveConfigurada: boolean;
}
interface StatusItauApi {
  sandbox: StatusItauApiAmbiente; producao: StatusItauApiAmbiente;
}
interface StatusGovBrConsignado {
  cnpjConfigurado: boolean; certificadoConfigurado: boolean; senhaConfigurado: boolean; ambiente: string;
}
interface StatusP2sAmbiente {
  hostConfigurado: boolean; portaConfigurada: boolean; usuarioConfigurado: boolean; senhaConfigurada: boolean; host?: string;
}
interface StatusP2s {
  sandbox: StatusP2sAmbiente; producao: StatusP2sAmbiente;
}

const ICONE_TIPO: Record<string, string> = { BANCO: '🏦', BENEFICIO: '🎁', ASSINATURA: '✍️', MENSAGERIA: '💬', CONSIGNADO: '🏛️', ERP: '🧩' };
const ROTULO_PROVEDOR: Record<'ZAPI' | 'META', string> = { ZAPI: 'Z-API', META: 'Meta (Cloud API)' };

export default function IntegracaoPage() {
  const router = useRouter();
  const { usuarioAtual, authLoading, acessoNegado, erro, tentarNovamente, accessToken, permissaoBruta } = usePageAccess({ nomeFallback: 'Equipe RH' });
  const toast = useToast();

  const [integracoes, setIntegracoes] = useState<Integracao[]>([]);
  const [loading, setLoading] = useState(true);

  // Empresa(s) que o usuário pode enxergar (Rentech × AlfaLight) — só quem é
  // literalmente "Administrador" (ehAdministradorGlobal) vê/edita integrações
  // de todas; os demais ficam restritos ao vínculo em perfis_usuarios_empresas,
  // igual ao resto do sistema.
  const [empresasPermitidas, setEmpresasPermitidas] = useState<number[] | null>(null);
  const [empresasCatalogo, setEmpresasCatalogo] = useState<{ id: number; nome: string }[]>([]);

  useEffect(() => {
    if (authLoading || acessoNegado) return;
    async function carregarEmpresas() {
      const { data: empresasData } = await supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome');
      setEmpresasCatalogo(empresasData || []);

      if (ehAdministradorGlobal(permissaoBruta)) {
        setEmpresasPermitidas(null);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: vinculos } = await supabase
        .from('perfis_usuarios_empresas').select('empresa_id').eq('perfil_id', session.user.id);
      setEmpresasPermitidas((vinculos || []).map(v => v.empresa_id));
    }
    carregarEmpresas();
  }, [authLoading, acessoNegado, permissaoBruta]);

  const empresasCatalogoVisivel = empresasPermitidas === null
    ? empresasCatalogo
    : empresasCatalogo.filter(e => empresasPermitidas.includes(e.id));

  // Filtro de exibição dos cards por empresa — trava sozinho se só há uma
  // empresa disponível.
  const [filtroEmpresa, setFiltroEmpresa] = useState<number | null>(null);
  useEffect(() => {
    if (empresasCatalogoVisivel.length === 1) setFiltroEmpresa(empresasCatalogoVisivel[0].id);
  }, [empresasCatalogoVisivel]);

  const [tokenAutentiqueOk, setTokenAutentiqueOk] = useState<boolean | null>(null);
  const [statsAutentique, setStatsAutentique] = useState<EstatisticasAutentique | null>(null);

  const [statusZapi, setStatusZapi] = useState<StatusZapi | null>(null);
  const [statsZapi, setStatsZapi] = useState<EstatisticasZapi | null>(null);
  const [statusMeta, setStatusMeta] = useState<StatusMeta | null>(null);
  const [statusItauApi, setStatusItauApi] = useState<StatusItauApi | null>(null);
  const [statusGovBr, setStatusGovBr] = useState<StatusGovBrConsignado | null>(null);
  const [statusP2s, setStatusP2s] = useState<StatusP2s | null>(null);
  const [roteamento, setRoteamento] = useState<ConfigRoteamentoWhatsApp | null>(null);

  const [testeP2sRodando, setTesteP2sRodando] = useState(false);
  const [testeP2sResultado, setTesteP2sResultado] = useState<{ ok: boolean; msg: string } | null>(null);

  const [editParceiro, setEditParceiro] = useState<Integracao | null>(null);
  const [edEmpresaId, setEdEmpresaId] = useState<number | null>(null);
  const [edAtivo, setEdAtivo] = useState(false);
  const [edAmbiente, setEdAmbiente] = useState<'SANDBOX' | 'PRODUCAO'>('SANDBOX');
  const [edAgencia, setEdAgencia] = useState('');
  const [edConta, setEdConta] = useState('');
  const [edCnpj, setEdCnpj] = useState('');
  const [edRazaoSocial, setEdRazaoSocial] = useState('');
  const [edModoRoteamento, setEdModoRoteamento] = useState<'GLOBAL' | 'INDEPENDENTE'>('GLOBAL');
  const [edProvedorGlobal, setEdProvedorGlobal] = useState<'ZAPI' | 'META'>('ZAPI');
  const [edProvedorEnvio, setEdProvedorEnvio] = useState<'ZAPI' | 'META'>('ZAPI');
  const [edProvedorRecebimento, setEdProvedorRecebimento] = useState<'ZAPI' | 'META'>('ZAPI');
  const [salvandoRoteamento, setSalvandoRoteamento] = useState(false);

  const [testeCelular, setTesteCelular] = useState('');
  const [testeEnviando, setTesteEnviando] = useState(false);
  const [testeResultado, setTesteResultado] = useState<{ ok: boolean; msg: string; detalhe?: string } | null>(null);

  const [testeTemplateNome, setTesteTemplateNome] = useState('hello_world');
  const [testeTemplateIdioma, setTesteTemplateIdioma] = useState('en_US');
  const [testeTemplateParametros, setTesteTemplateParametros] = useState('');
  const [testeTemplateBotao, setTesteTemplateBotao] = useState('');
  const [testeTemplateEnviando, setTesteTemplateEnviando] = useState(false);
  const [testeTemplateResultado, setTesteTemplateResultado] = useState<{ ok: boolean; msg: string; detalhe?: string } | null>(null);

  useEffect(() => {
    if (!authLoading && !acessoNegado) carregar();
  }, [authLoading, acessoNegado]);

  // Integração sem empresa (null) é "de todas" — continua aparecendo
  // independente do filtro, mesmo critério usado no resto do sistema.
  const integracoesVisiveis = !filtroEmpresa ? integracoes : integracoes.filter(i => i.empresa_id == null || i.empresa_id === filtroEmpresa);

  const carregar = async () => {
    setLoading(true);
    try {
      const [integ, tokenRes, statsRes, zapiStatusRes, zapiStatsRes, metaStatusRes, roteamentoRes, itauApiStatusRes, govBrStatusRes, p2sStatusRes] = await Promise.all([
        listarIntegracoesAction(accessToken),
        statusTokenAutentiqueAction(accessToken), estatisticasAutentiqueAction(accessToken),
        statusZapiAction(accessToken), estatisticasZapiAction(accessToken),
        statusMetaAction(accessToken), obterRoteamentoWhatsAppAction(accessToken),
        statusItauApiAction(accessToken), statusGovBrConsignadoAction(accessToken),
        statusP2sAction(accessToken)
      ]);
      if (integ.ok) setIntegracoes(integ.info.integracoes);
      if (tokenRes.ok) setTokenAutentiqueOk(tokenRes.info.configurado);
      if (statsRes.ok) setStatsAutentique(statsRes.info);
      if (zapiStatusRes.ok) setStatusZapi(zapiStatusRes.info);
      if (zapiStatsRes.ok) setStatsZapi(zapiStatsRes.info);
      if (metaStatusRes.ok) setStatusMeta(metaStatusRes.info);
      if (roteamentoRes.ok) setRoteamento(roteamentoRes.info);
      if (itauApiStatusRes.ok) setStatusItauApi(itauApiStatusRes.info);
      if (govBrStatusRes.ok) setStatusGovBr(govBrStatusRes.info);
      if (p2sStatusRes.ok) setStatusP2s(p2sStatusRes.info);
    } finally { setLoading(false); }
  };

  const abrirConfig = (i: Integracao) => {
    setEditParceiro(i); setEdEmpresaId(i.empresa_id); setEdAtivo(i.ativo); setEdAmbiente(i.ambiente as any);
    setEdAgencia(i.config?.agencia_debito || ''); setEdConta(i.config?.conta_debito || '');
    setEdCnpj(i.config?.cnpj || ''); setEdRazaoSocial(i.config?.razao_social || '');
    setTesteCelular(''); setTesteResultado(null);
    setTesteTemplateNome('hello_world'); setTesteTemplateIdioma('en_US'); setTesteTemplateParametros(''); setTesteTemplateResultado(null);
    setTesteP2sResultado(null);
    if (i.parceiro === 'WHATSAPP_ROTEAMENTO' && roteamento) {
      setEdModoRoteamento(roteamento.modo); setEdProvedorGlobal(roteamento.provedor_global);
      setEdProvedorEnvio(roteamento.provedor_envio); setEdProvedorRecebimento(roteamento.provedor_recebimento);
    }
  };

  const salvarConfig = async () => {
    if (!editParceiro) return;
    const res = await salvarIntegracaoAction({
      parceiro: editParceiro.parceiro, ativo: edAtivo, ambiente: edAmbiente,
      empresaId: edEmpresaId,
      config: {
        ...editParceiro.config, agencia_debito: edAgencia, conta_debito: edConta,
        cnpj: edCnpj, razao_social: edRazaoSocial
      }
    }, accessToken);
    if (!res.ok) { toast(res.erro || 'Erro ao salvar a integração.', 'error'); return; }
    setEditParceiro(null);
    carregar();
  };

  const enviarTeste = async (provedor: 'ZAPI' | 'META') => {
    setTesteEnviando(true); setTesteResultado(null);
    try {
      const res = await enviarTesteWhatsAppAction(provedor, testeCelular, accessToken);
      setTesteResultado(res.ok
        ? { ok: true, msg: 'Aceito pelo provedor — isso ainda não confirma a entrega no aparelho.', detalhe: res.info?.detalhe }
        : { ok: false, msg: res.erro || 'Falha ao enviar.' });
    } finally { setTesteEnviando(false); }
  };

  const enviarTesteTemplate = async () => {
    setTesteTemplateEnviando(true); setTesteTemplateResultado(null);
    try {
      const res = await enviarTesteTemplateWhatsAppAction(testeTemplateNome, testeTemplateIdioma, testeTemplateParametros, testeCelular, testeTemplateBotao, accessToken);
      setTesteTemplateResultado(res.ok
        ? { ok: true, msg: 'Template aceito pela Meta.', detalhe: res.info?.detalhe }
        : { ok: false, msg: res.erro || 'Falha ao enviar.' });
    } finally { setTesteTemplateEnviando(false); }
  };

  const testarP2s = async () => {
    if (!editParceiro) return;
    setTesteP2sRodando(true); setTesteP2sResultado(null);
    try {
      const res = await testarConexaoP2sAction(edAmbiente, accessToken);
      setTesteP2sResultado(res.ok ? { ok: true, msg: res.info?.detalhe || 'Conexão confirmada.' } : { ok: false, msg: res.erro || 'Falha ao conectar.' });
    } finally { setTesteP2sRodando(false); }
  };

  const salvarRoteamento = async () => {
    setSalvandoRoteamento(true);
    try {
      const res = await salvarRoteamentoWhatsAppAction({
        modo: edModoRoteamento, provedor_global: edProvedorGlobal,
        provedor_envio: edProvedorEnvio, provedor_recebimento: edProvedorRecebimento
      }, accessToken);
      if (!res.ok) { toast(res.erro || 'Erro ao salvar o roteamento.', 'error'); return; }
      setEditParceiro(null);
      carregar();
    } finally { setSalvandoRoteamento(false); }
  };

  // Enquanto valida a sessão, mostra um estado de carregamento (evita piscar a
  // página antes da checagem de permissão)
  if (authLoading) return <CarregandoPagina />;

  if (erro) return <HubErro mensagem={erro} onTentarNovamente={tentarNovamente} />;

  if (acessoNegado) return <AcessoNegado mensagem="Você não possui permissão para acessar as Integrações." voltarPara="/admin" />;

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pt-4">
      <Analytics />

      <div className="px-4 pt-2 md:px-8">
        <div className="mx-auto max-w-[1400px]"><CabecalhoPagina titulo="Integrações" descricao="Bancos e parceiros para pagamentos, assinaturas e envio de informações." /></div>
      </div>

      <div className="p-4 md:px-8 pt-6 max-w-[1400px] mx-auto w-full">
        <div className="flex items-center gap-2 mb-4">
          <label className="text-[12px] font-medium text-muted"><Icone emoji="🏭" /> Empresa</label>
          <select
            value={filtroEmpresa ?? ''}
            onChange={(e) => setFiltroEmpresa(e.target.value ? Number(e.target.value) : null)}
            disabled={empresasCatalogoVisivel.length <= 1}
            className="text-sm disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
          >
            {empresasCatalogoVisivel.length !== 1 && <option value="">Todas as empresas</option>}
            {empresasCatalogoVisivel.map((e) => (
              <option key={e.id} value={e.id}>{e.nome}</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {loading ? <p className="text-subtle font-semibold p-8">Carregando...</p> : integracoesVisiveis.length === 0 ? (
            <p className="text-subtle font-semibold p-8 col-span-full text-center">Nenhuma integração para esta empresa.</p>
          ) : integracoesVisiveis.map(i => (
            <div key={i.id} className="bg-surface rounded-xl shadow-sm border border-line p-5">
              <div className="flex justify-between items-start mb-3">
                <div className="flex items-center gap-3">
                  <span className="text-3xl">{comIcones(ICONE_TIPO[i.tipo] || <><Icone emoji="🔗" /></>)}</span>
                  <div>
                    <h3 className="font-semibold text-title text-sm">{i.nome_exibicao}</h3>
                    <p className="text-[12px] text-subtle font-medium">{i.tipo}</p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  {i.parceiro !== 'WHATSAPP_ROTEAMENTO' && (
                    <span className={`text-[11px] font-semibold px-2 py-1 rounded-full ${i.ativo ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-surface-alt text-subtle ring-line'}`}>
                      {i.ativo ? '● Ativo' : '○ Inativo'}
                    </span>
                  )}
                  <span className="inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-50 text-blue-700 ring-blue-200">
                    <Icone emoji="🏭" /> {i.empresa_id ? (empresasCatalogo.find(e => e.id === i.empresa_id)?.nome || 'Empresa removida') : 'Todas as empresas'}
                  </span>
                </div>
              </div>

              {i.parceiro === 'AUTENTIQUE' && (
                <div className="mb-3 pb-3 border-b border-line space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-muted font-medium">Token no servidor</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${tokenAutentiqueOk ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {tokenAutentiqueOk === null ? '…' : tokenAutentiqueOk ? '✓ Configurado' : '✕ Ausente'}
                    </span>
                  </div>
                  {statsAutentique && (
                    <div className="flex flex-wrap gap-1.5">
                      <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-surface-muted text-muted">{statsAutentique.total} enviados</span>
                      <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-green-100 text-green-700">{statsAutentique.assinados} assinados</span>
                      <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-amber-100 text-amber-700">{statsAutentique.pendentes} pendentes</span>
                      {statsAutentique.rejeitados > 0 && (
                        <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-red-100 text-red-600">{statsAutentique.rejeitados} rejeitados</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {i.parceiro === 'FLASH' && (
                <div className="mb-3 pb-3 border-b border-line">
                  <span className="inline-block inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-orange-100 text-orange-700"><Icone emoji="📄" /> Arquivo manual (CSV)</span>
                  <p className="text-[11px] text-subtle font-semibold mt-1.5 leading-snug">
                    Sem API — gere o CSV em RH → Grid de Benefícios ("<Icone emoji="⚡" /> Gerar Flash") e suba manualmente na plataforma Flash.
                  </p>
                </div>
              )}

              {i.parceiro === 'ZAPI' && (
                <div className="mb-3 pb-3 border-b border-line space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-muted font-medium">Credenciais no servidor</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusZapi && statusZapi.instanceConfigurado && statusZapi.tokenConfigurado && statusZapi.clientTokenConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {!statusZapi ? '…' : (statusZapi.instanceConfigurado && statusZapi.tokenConfigurado && statusZapi.clientTokenConfigurado) ? '✓ Configuradas' : '✕ Incompletas'}
                    </span>
                  </div>
                  {statsZapi && (
                    <div className="flex flex-wrap gap-1.5">
                      <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-surface-muted text-muted">{statsZapi.total} automações</span>
                      <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-green-100 text-green-700">{statsZapi.ativas} ativas</span>
                    </div>
                  )}
                </div>
              )}

              {i.parceiro === 'META' && (
                <div className="mb-3 pb-3 border-b border-line space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-muted font-medium">Credenciais no servidor</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusMeta && statusMeta.tokenConfigurado && statusMeta.phoneNumberIdConfigurado && statusMeta.appSecretConfigurado && statusMeta.verifyTokenConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {!statusMeta ? '…' : (statusMeta.tokenConfigurado && statusMeta.phoneNumberIdConfigurado && statusMeta.appSecretConfigurado && statusMeta.verifyTokenConfigurado) ? '✓ Configuradas' : '✕ Incompletas'}
                    </span>
                  </div>
                  <p className="text-[11px] text-subtle font-semibold leading-snug">API oficial do WhatsApp (Meta Cloud API) — alternativa à Z-API.</p>
                </div>
              )}

              {i.parceiro === 'WHATSAPP_ROTEAMENTO' && (
                <div className="mb-3 pb-3 border-b border-line space-y-2">
                  {roteamento ? (
                    roteamento.modo === 'GLOBAL' ? (
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] text-muted font-medium">Modo Global</span>
                        <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-100 text-blue-700">{ROTULO_PROVEDOR[roteamento.provedor_global]}</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-[12px] text-muted font-medium">Envio</span>
                          <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-100 text-blue-700">{ROTULO_PROVEDOR[roteamento.provedor_envio]}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[12px] text-muted font-medium">Recebimento</span>
                          <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-100 text-blue-700">{ROTULO_PROVEDOR[roteamento.provedor_recebimento]}</span>
                        </div>
                      </>
                    )
                  ) : <p className="text-[11px] text-subtle font-semibold">…</p>}
                </div>
              )}

              {i.parceiro === 'ITAU' && (
                <div className="mb-3 pb-3 border-b border-line space-y-2">
                  <span className="inline-block inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-100 text-emerald-700"><Icone emoji="🔌" /> API SISPAG (PIX)</span>
                  <p className="text-[11px] text-subtle font-semibold mt-1.5 leading-snug">
                    Envio de PIX da folha direto via API (Cash Management/SISPAG). TED e demais formas continuam pelo arquivo CNAB240 manual em RH → Financeiro.
                  </p>
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-muted font-medium">Credenciais {i.ambiente === 'PRODUCAO' ? 'Produção (OAuth + mTLS)' : 'Sandbox (OAuth)'}</span>
                    {(() => {
                      const amb = i.ambiente === 'PRODUCAO' ? statusItauApi?.producao : statusItauApi?.sandbox;
                      // mTLS só é exigido em produção — sandbox funciona só com OAuth.
                      const ok = i.ambiente === 'PRODUCAO'
                        ? !!(amb?.clientIdConfigurado && amb?.clientSecretConfigurado && amb?.certificadoConfigurado && amb?.chaveConfigurada)
                        : !!(amb?.clientIdConfigurado && amb?.clientSecretConfigurado);
                      return (
                        <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${ok ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>
                          {!statusItauApi ? '…' : ok ? '✓ Configuradas' : '✕ Não configuradas'}
                        </span>
                      );
                    })()}
                  </div>
                  {i.empresa_id != null && <WebhookCobrancaItau empresaId={i.empresa_id} accessToken={accessToken} />}
                </div>
              )}

              {i.parceiro === 'GOVBR_CONSIGNADO' && (
                <div className="mb-3 pb-3 border-b border-line space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-muted font-medium">Certificado no servidor</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusGovBr && statusGovBr.cnpjConfigurado && statusGovBr.certificadoConfigurado && statusGovBr.senhaConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {!statusGovBr ? '…' : (statusGovBr.cnpjConfigurado && statusGovBr.certificadoConfigurado && statusGovBr.senhaConfigurado) ? '✓ Configurado' : '✕ Incompleto'}
                    </span>
                  </div>
                  <p className="text-[11px] text-subtle font-semibold leading-snug">API "Crédito Trabalhador" da Dataprev (mTLS) — consulta consignados dos funcionários em RH → Consignado.</p>
                </div>
              )}

              {i.parceiro === 'P2S' && (
                <div className="mb-3 pb-3 border-b border-line space-y-2">
                  {(() => {
                    const amb = i.ambiente === 'PRODUCAO' ? statusP2s?.producao : statusP2s?.sandbox;
                    const ok = !!(amb?.hostConfigurado && amb?.portaConfigurada && amb?.usuarioConfigurado && amb?.senhaConfigurada);
                    return (
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] text-muted font-medium">Credenciais ({i.ambiente === 'PRODUCAO' ? 'Produção' : 'Sandbox'})</span>
                        <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${ok ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                          {!statusP2s ? '…' : ok ? '✓ Configuradas' : '✕ Incompletas'}
                        </span>
                      </div>
                    );
                  })()}
                  <p className="text-[11px] text-subtle font-semibold leading-snug">ERP PrimeStart (P2S Tecnologia) — servidor de objetos REST, envio e recebimento de dados.</p>
                </div>
              )}

              <div className="flex items-center justify-between">
                {i.parceiro === 'WHATSAPP_ROTEAMENTO' ? <span /> : (
                  <span className={`text-[11px] font-semibold ${i.ambiente === 'PRODUCAO' ? 'text-title' : 'text-amber-600'}`}>
                    {i.ambiente === 'PRODUCAO' ? <><Icone emoji="🟢" /> Produção</> : <><Icone emoji="🟡" /> Sandbox</>}
                  </span>
                )}
                <button onClick={() => abrirConfig(i)} className={botaoCls('secundario', 'sm')}><Icone emoji="⚙" /> Configurar</button>
              </div>
            </div>
          ))}
        </div>

        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5">
          <p className="text-sm text-amber-800 font-medium">
            <Icone emoji="🔒" /> <strong>Segurança das credenciais.</strong> Chaves de API, certificados digitais e segredos dos bancos nunca devem ser digitados aqui nem guardados no banco de dados.
          </p>
        </div>
      </div>

      {editParceiro && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setEditParceiro(null)}>
          <div className="bg-surface rounded-xl shadow-xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-title mb-1">{editParceiro.nome_exibicao}</h2>
            <p className="text-[12px] text-subtle font-medium mb-4">{editParceiro.tipo}</p>

            <div className="space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Empresa</label>
                <select
                  className="w-full text-sm cursor-pointer disabled:cursor-not-allowed h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                  value={edEmpresaId ?? ''}
                  onChange={e => setEdEmpresaId(e.target.value ? Number(e.target.value) : null)}
                  disabled={empresasCatalogoVisivel.length <= 1}
                >
                  <option value="">Todas as empresas</option>
                  {empresasCatalogoVisivel.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                </select>
                <p className="text-[11px] text-subtle mt-1">
                  "Todas as empresas" = compartilhada (ex.: WhatsApp Meta). Presa a uma empresa = exclusiva dela (ex.: Banco Itaú, só Rentech) — só quem tem acesso a essa empresa vê/edita.
                </p>
              </div>

              {editParceiro.parceiro !== 'WHATSAPP_ROTEAMENTO' && (
                <>
                  <label className="flex items-center justify-between p-3 bg-surface-alt rounded-lg cursor-pointer">
                    <span className="text-xs font-medium text-title">Integração ativa</span>
                    <input type="checkbox" checked={edAtivo} onChange={e => setEdAtivo(e.target.checked)} className="w-5 h-5" />
                  </label>

                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Ambiente</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['SANDBOX', 'PRODUCAO'] as const).map(amb => (
                        <button key={amb} onClick={() => setEdAmbiente(amb)} className={`p-2.5 rounded-lg text-[11px] font-semibold border-2 ${edAmbiente === amb ? (amb === 'PRODUCAO' ? 'border-line-strong bg-surface-alt text-muted' : 'border-amber-400 bg-amber-50 text-amber-600') : 'border-line text-subtle'}`}>
                          {amb === 'SANDBOX' ? <><Icone emoji="🟡" /> Sandbox</> : <><Icone emoji="🟢" /> Produção</>}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {editParceiro.parceiro === 'META' && (
                <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-muted">Token de acesso</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusMeta?.tokenConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {!statusMeta ? '…' : statusMeta.tokenConfigurado ? '✓ Configurado' : '✕ Ausente'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-muted">Phone Number ID</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusMeta?.phoneNumberIdConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {!statusMeta ? '…' : statusMeta.phoneNumberIdConfigurado ? '✓ Configurado' : '✕ Ausente'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-muted">App Secret</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusMeta?.appSecretConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {!statusMeta ? '…' : statusMeta.appSecretConfigurado ? '✓ Configurado' : '✕ Ausente'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-muted">Verify Token do webhook</span>
                    <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusMeta?.verifyTokenConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                      {!statusMeta ? '…' : statusMeta.verifyTokenConfigurado ? '✓ Configurado' : '✕ Ausente'}
                    </span>
                  </div>
                  <p className="text-[11px] text-subtle font-semibold leading-snug">
                    As credenciais (META_WHATSAPP_TOKEN, META_WHATSAPP_PHONE_NUMBER_ID, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN) vivem só no ambiente do servidor — nunca são lidas, gravadas ou exibidas aqui.
                  </p>
                </div>
              )}

              {editParceiro.parceiro === 'META' && (
                <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                  <label className="block text-[12px] font-medium text-muted">Enviar mensagem de teste (Meta Cloud API)</label>
                  <input type="tel" value={testeCelular} onChange={e => setTesteCelular(e.target.value)} placeholder="DDD + celular (ex: 11987654321)" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                  <button onClick={() => enviarTeste('META')} disabled={testeEnviando} className={`${botaoCls('primario', 'sm')} w-full`}>
                    {testeEnviando ? 'Enviando...' : <><Icone emoji="📨" /> Enviar teste</>}
                  </button>
                  {testeResultado && (
                    <div>
                      <p className={`text-[11px] font-semibold ${testeResultado.ok ? 'text-emerald-600' : 'text-red-600'}`}>{testeResultado.msg}</p>
                      {testeResultado.detalhe && (
                        <p className="text-[11px] text-subtle font-mono break-all mt-1">{testeResultado.detalhe}</p>
                      )}
                    </div>
                  )}
                  <p className="text-[11px] text-subtle font-semibold leading-snug">
                    Se o número ainda estiver em modo de teste no painel da Meta, ele precisa constar na lista de "Recipient numbers" do App para receber.
                  </p>
                </div>
              )}

              {editParceiro.parceiro === 'META' && (
                <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                  <label className="block text-[12px] font-medium text-muted">Testar Message Template</label>
                  <p className="text-[11px] text-subtle font-semibold leading-snug">
                    Ignora a janela de 24h e o roteamento — manda o template direto. Use <code>hello_world</code> / <code>en_US</code> (sem parâmetros) pra validar o envio de template mesmo antes dos nossos templates saírem aprovados.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" value={testeTemplateNome} onChange={e => setTesteTemplateNome(e.target.value)} placeholder="Nome do template" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    <input type="text" value={testeTemplateIdioma} onChange={e => setTesteTemplateIdioma(e.target.value)} placeholder="Idioma (ex: en_US)" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                  </div>
                  <input type="text" value={testeTemplateParametros} onChange={e => setTesteTemplateParametros(e.target.value)} placeholder="Parâmetros do corpo, separados por vírgula — ou por | se algum valor tiver vírgula" className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                  <input type="text" value={testeTemplateBotao} onChange={e => setTesteTemplateBotao(e.target.value)} placeholder={'Código do botão "Copiar código" (só p/ templates de Autenticação com botão)'} className="w-full text-sm font-mono h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                  <button onClick={enviarTesteTemplate} disabled={testeTemplateEnviando} className={`${botaoCls('primario', 'sm')} w-full`}>
                    {testeTemplateEnviando ? 'Enviando...' : <><Icone emoji="📨" /> Testar template</>}
                  </button>
                  {testeTemplateResultado && (
                    <div>
                      <p className={`text-[11px] font-semibold ${testeTemplateResultado.ok ? 'text-emerald-600' : 'text-red-600'}`}>{testeTemplateResultado.msg}</p>
                      {testeTemplateResultado.detalhe && (
                        <p className="text-[11px] text-subtle font-mono break-all mt-1">{testeTemplateResultado.detalhe}</p>
                      )}
                    </div>
                  )}
                  <p className="text-[11px] text-subtle font-semibold leading-snug">
                    Usa o celular informado no teste de texto livre acima.
                  </p>
                </div>
              )}

              {editParceiro.parceiro === 'WHATSAPP_ROTEAMENTO' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-[12px] font-medium text-muted mb-1">Modo</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['GLOBAL', 'INDEPENDENTE'] as const).map(modo => (
                        <button key={modo} onClick={() => setEdModoRoteamento(modo)} className={`p-2.5 rounded-lg text-[11px] font-semibold border-2 ${edModoRoteamento === modo ? 'border-navy bg-blue-50 text-title' : 'border-line text-subtle'}`}>
                          {modo === 'GLOBAL' ? 'Global' : 'Independente'}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-subtle font-semibold mt-1.5 leading-snug">
                      {edModoRoteamento === 'GLOBAL'
                        ? 'Um único provedor cuida de envio (automações/lembretes) e recebimento (respostas dos funcionários no fluxo de Ponto).'
                        : 'Envio e recebimento podem usar provedores diferentes.'}
                    </p>
                  </div>

                  {edModoRoteamento === 'GLOBAL' ? (
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Provedor (envio + recebimento)</label>
                      <div className="grid grid-cols-2 gap-2">
                        {(['ZAPI', 'META'] as const).map(p => (
                          <button key={p} onClick={() => setEdProvedorGlobal(p)} className={`p-2.5 rounded-lg text-[11px] font-semibold border-2 ${edProvedorGlobal === p ? 'border-navy bg-blue-50 text-title' : 'border-line text-subtle'}`}>
                            {ROTULO_PROVEDOR[p]}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[12px] font-medium text-muted mb-1">Provedor de envio</label>
                        <p className="text-[11px] text-subtle font-semibold mb-1.5 leading-snug">Mensagens dos nós de agendadores e lembretes.</p>
                        <div className="grid grid-cols-2 gap-2">
                          {(['ZAPI', 'META'] as const).map(p => (
                            <button key={p} onClick={() => setEdProvedorEnvio(p)} className={`p-2.5 rounded-lg text-[11px] font-semibold border-2 ${edProvedorEnvio === p ? 'border-navy bg-blue-50 text-title' : 'border-line text-subtle'}`}>
                              {ROTULO_PROVEDOR[p]}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[12px] font-medium text-muted mb-1">Provedor de recebimento</label>
                        <p className="text-[11px] text-subtle font-semibold mb-1.5 leading-snug">Mensagens recebidas dos colaboradores/funcionários (fluxo de Ponto via WhatsApp).</p>
                        <div className="grid grid-cols-2 gap-2">
                          {(['ZAPI', 'META'] as const).map(p => (
                            <button key={p} onClick={() => setEdProvedorRecebimento(p)} className={`p-2.5 rounded-lg text-[11px] font-semibold border-2 ${edProvedorRecebimento === p ? 'border-navy bg-blue-50 text-title' : 'border-line text-subtle'}`}>
                              {ROTULO_PROVEDOR[p]}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {editParceiro.parceiro === 'AUTENTIQUE' && (
                <div className="space-y-3">
                  <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">Token da API</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${tokenAutentiqueOk ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {tokenAutentiqueOk === null ? '…' : tokenAutentiqueOk ? '✓ Configurado' : '✕ Ausente'}
                      </span>
                    </div>
                    <p className="text-[11px] text-subtle font-semibold leading-snug">
                      O token (AUTENTIQUE_API_TOKEN) vive só no ambiente do servidor — nunca é lido, gravado ou exibido aqui.
                    </p>
                  </div>

                  {statsAutentique && (
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-2">Uso da integração</label>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-3 bg-surface-alt rounded-lg text-center">
                          <p className="text-xl font-semibold text-title">{statsAutentique.total}</p>
                          <p className="text-[12px] font-medium text-subtle">Enviados</p>
                        </div>
                        <div className="p-3 bg-green-50 rounded-lg text-center">
                          <p className="text-xl font-semibold text-green-700">{statsAutentique.assinados}</p>
                          <p className="text-[11px] font-medium text-green-500">Assinados</p>
                        </div>
                        <div className="p-3 bg-amber-50 rounded-lg text-center">
                          <p className="text-xl font-semibold text-amber-700">{statsAutentique.pendentes}</p>
                          <p className="text-[11px] font-medium text-amber-500">Pendentes</p>
                        </div>
                        <div className="p-3 bg-red-50 rounded-lg text-center">
                          <p className="text-xl font-semibold text-red-700">{statsAutentique.rejeitados}</p>
                          <p className="text-[11px] font-medium text-red-400">Rejeitados</p>
                        </div>
                      </div>
                      <p className="text-[11px] text-subtle font-semibold mt-2">
                        {statsAutentique.producao} em produção · {statsAutentique.sandbox} em teste
                        {statsAutentique.ultimoEnvio && <> · último envio em {fmtDataHora(statsAutentique.ultimoEnvio)}</>}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {editParceiro.parceiro === 'FLASH' && (
                <div className="space-y-3">
                  <div className="p-3 bg-orange-50 rounded-lg space-y-1.5">
                    <span className="inline-block inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-orange-100 text-orange-700"><Icone emoji="📄" /> Arquivo manual (CSV)</span>
                    <p className="text-[11px] text-orange-800 font-semibold leading-snug">
                      A Flash não tem API integrada aqui. O pedido de benefícios é gerado na tela "Grid de Benefícios"
                      (botão "<Icone emoji="⚡" /> Gerar Flash"), já no formato de colunas que a plataforma da Flash espera
                      (Mobilidade / Refeição e Alimentação / Premiação), e enviado manualmente lá.
                    </p>
                  </div>
                  <button
                    onClick={() => router.push('/admin/rh/beneficios')}
                    className={`${botaoCls('alerta', 'sm')} w-full`}
                  >
                    <Icone emoji="🎁" /> Ir para Grid de Benefícios
                  </button>
                </div>
              )}

              {editParceiro.parceiro === 'ZAPI' && (
                <div className="space-y-3">
                  <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">Instância</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusZapi?.instanceConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusZapi ? '…' : statusZapi.instanceConfigurado ? '✓ Configurada' : '✕ Ausente'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">Token da instância</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusZapi?.tokenConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusZapi ? '…' : statusZapi.tokenConfigurado ? '✓ Configurado' : '✕ Ausente'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">Client-Token</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusZapi?.clientTokenConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusZapi ? '…' : statusZapi.clientTokenConfigurado ? '✓ Configurado' : '✕ Ausente'}
                      </span>
                    </div>
                    <p className="text-[11px] text-subtle font-semibold leading-snug">
                      As credenciais (ZAPI_INSTANCE, ZAPI_TOKEN, API_CLIENT_TOKEN) vivem só no ambiente do servidor — nunca são lidas, gravadas ou exibidas aqui.
                    </p>
                  </div>

                  {statsZapi && (
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-2">Uso da integração</label>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-3 bg-surface-alt rounded-lg text-center">
                          <p className="text-xl font-semibold text-title">{statsZapi.total}</p>
                          <p className="text-[12px] font-medium text-subtle">Automações c/ WhatsApp</p>
                        </div>
                        <div className="p-3 bg-green-50 rounded-lg text-center">
                          <p className="text-xl font-semibold text-green-700">{statsZapi.ativas}</p>
                          <p className="text-[11px] font-medium text-green-500">Ativas</p>
                        </div>
                      </div>
                      {statsZapi.ultimoDisparo && (
                        <p className="text-[11px] text-subtle font-semibold mt-2">último disparo em {fmtDataHora(statsZapi.ultimoDisparo)}</p>
                      )}
                    </div>
                  )}

                  <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                    <label className="block text-[12px] font-medium text-muted">Enviar mensagem de teste (Z-API)</label>
                    <input type="tel" value={testeCelular} onChange={e => setTesteCelular(e.target.value)} placeholder="DDD + celular (ex: 11987654321)" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    <button onClick={() => enviarTeste('ZAPI')} disabled={testeEnviando} className={`${botaoCls('primario', 'sm')} w-full`}>
                      {testeEnviando ? 'Enviando...' : <><Icone emoji="📨" /> Enviar teste</>}
                    </button>
                    {testeResultado && (
                      <div>
                        <p className={`text-[11px] font-semibold ${testeResultado.ok ? 'text-emerald-600' : 'text-red-600'}`}>{testeResultado.msg}</p>
                        {testeResultado.detalhe && (
                          <p className="text-[11px] text-subtle font-mono break-all mt-1">{testeResultado.detalhe}</p>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => router.push('/admin/agendamentos')}
                    className={`${botaoCls('sucesso', 'sm')} w-full`}
                  >
                    <Icone emoji="⏰" /> Ir para Agendamentos e Disparos
                  </button>
                </div>
              )}

              {editParceiro.parceiro === 'GOVBR_CONSIGNADO' && (
                <div className="space-y-3">
                  <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">CNPJ do empregador</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusGovBr?.cnpjConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusGovBr ? '…' : statusGovBr.cnpjConfigurado ? '✓ Configurado' : '✕ Ausente'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">Certificado ICP-Brasil (mTLS)</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusGovBr?.certificadoConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusGovBr ? '…' : statusGovBr.certificadoConfigurado ? '✓ Configurado' : '✕ Ausente'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">Senha do certificado</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${statusGovBr?.senhaConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusGovBr ? '…' : statusGovBr.senhaConfigurado ? '✓ Configurada' : '✕ Ausente'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-muted">Ambiente da API</span>
                      <span className="inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-blue-100 text-blue-700">
                        {statusGovBr?.ambiente === 'producao' ? 'Produção' : 'Homologação'}
                      </span>
                    </div>
                    <p className="text-[11px] text-subtle font-semibold leading-snug">
                      As credenciais (GOVBR_CONSIGNADO_CNPJ, GOVBR_CONSIGNADO_CERT_PFX_BASE64, GOVBR_CONSIGNADO_CERT_SENHA, GOVBR_CONSIGNADO_AMBIENTE) vivem só no ambiente do servidor — nunca são lidas, gravadas ou exibidas aqui. Autenticação por certificado digital (mTLS), não OAuth.
                    </p>
                  </div>
                  <p className="text-[11px] text-subtle font-semibold leading-snug">
                    Consulta ao vivo (com certificado) e importação manual do arquivo do Portal Emprega Brasil (sem certificado) alimentam a mesma lista, em RH → Consignado.
                  </p>
                  <button
                    onClick={() => router.push('/admin/rh/consignado')}
                    className={`${botaoCls('primario', 'sm')} w-full`}
                  >
                    <Icone emoji="🏛️" /> Ir para RH → Consignado
                  </button>
                </div>
              )}

              {editParceiro.parceiro === 'P2S' && (() => {
                const amb = edAmbiente === 'PRODUCAO' ? statusP2s?.producao : statusP2s?.sandbox;
                return (
                <div className="space-y-3">
                  <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                    <p className="text-[12px] font-medium text-muted">Credenciais — {edAmbiente === 'PRODUCAO' ? 'Produção' : 'Sandbox'}</p>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] text-muted font-medium">Servidor (host)</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.hostConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusP2s ? '…' : amb?.hostConfigurado ? '✓ Configurado' : '✕ Ausente'}
                      </span>
                    </div>
                    {amb?.host && <p className="text-[11px] text-subtle font-mono break-all -mt-1">{amb.host}</p>}
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] text-muted font-medium">Porta</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.portaConfigurada ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusP2s ? '…' : amb?.portaConfigurada ? '✓ Configurada' : '✕ Ausente'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] text-muted font-medium">Usuário da API</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.usuarioConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusP2s ? '…' : amb?.usuarioConfigurado ? '✓ Configurado' : '✕ Ausente'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] text-muted font-medium">Senha da API</span>
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.senhaConfigurada ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                        {!statusP2s ? '…' : amb?.senhaConfigurada ? '✓ Configurada' : '✕ Ausente'}
                      </span>
                    </div>
                    <p className="text-[11px] text-subtle font-semibold leading-snug">
                      {edAmbiente === 'SANDBOX'
                        ? 'Sandbox usa por padrão a instância Demo pública da P2S (demo.cloud.primestart.net, admin/admin) — sempre disponível, sem precisar configurar nada. Dá pra sobrepor com P2S_API_HOST_SANDBOX / _PORTA_SANDBOX / _USUARIO_SANDBOX / _SENHA_SANDBOX.'
                        : 'Credenciais de Produção (P2S_API_HOST, P2S_API_PORTA, P2S_API_USUARIO, P2S_API_SENHA, ou as variantes com sufixo _PRODUCAO) vivem só no ambiente do servidor — nunca são lidas, gravadas ou exibidas aqui.'}
                    </p>
                  </div>

                  <div className="p-3 bg-surface-alt rounded-lg space-y-2">
                    <label className="block text-[12px] font-medium text-muted">Testar conexão — {edAmbiente === 'PRODUCAO' ? 'Produção' : 'Sandbox'}</label>
                    <p className="text-[11px] text-subtle font-semibold leading-snug">Faz uma consulta leve (0 resultados esperados) só para confirmar rede e autenticação, sem depender do tamanho da base do cliente.</p>
                    <button onClick={testarP2s} disabled={testeP2sRodando} className={`${botaoCls('primario', 'sm')} w-full`}>
                      {testeP2sRodando ? 'Testando...' : <><Icone emoji="🔌" /> Testar conexão</>}
                    </button>
                    {testeP2sResultado && (
                      <p className={`text-[11px] font-semibold ${testeP2sResultado.ok ? 'text-emerald-600' : 'text-red-600'}`}>{testeP2sResultado.msg}</p>
                    )}
                  </div>
                </div>
                );
              })()}

              {editParceiro.tipo === 'BANCO' && (
                <div className="space-y-3">
                  {editParceiro.parceiro === 'ITAU' && (
                    <div className="p-3 bg-emerald-50 rounded-lg space-y-1">
                      <span className="inline-block inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset bg-emerald-100 text-emerald-700"><Icone emoji="🔌" /> API SISPAG (PIX)</span>
                      <p className="text-[11px] text-emerald-900 font-semibold leading-snug">
                        Pagamentos via PIX (chave) são enviados direto pela API Cash Management/SISPAG do Itaú, disparado pelo botão
                        "<Icone emoji="↗" /> Enviar ao banco" no histórico de lotes. TED e demais formas continuam pelo arquivo CNAB240 manual.
                      </p>
                    </div>
                  )}

                  {editParceiro.parceiro === 'ITAU' && (
                    <div className="p-3 bg-surface-alt rounded-lg space-y-3">
                      <p className="text-[12px] font-medium text-muted">Credenciais da API SISPAG</p>
                      <p className="text-[11px] text-subtle font-semibold leading-snug -mt-2">Sandbox e Produção são apps separados no portal do Itaú — client_id/secret próprios de cada um. mTLS (certificado) só é exigido em produção; o sandbox funciona só com OAuth.</p>

                      {([['sandbox', 'Sandbox'], ['producao', 'Produção']] as const).map(([chave, rotulo]) => {
                        const amb = statusItauApi?.[chave];
                        const exigeCertificado = chave === 'producao';
                        return (
                          <div key={chave} className="space-y-1.5 pt-1 border-t border-line first:border-t-0 first:pt-0">
                            <p className="text-[12px] font-medium text-muted">{rotulo}</p>
                            <div className="flex items-center justify-between">
                              <span className="text-[12px] text-muted font-medium">Client ID</span>
                              <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.clientIdConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                                {!statusItauApi ? '…' : amb?.clientIdConfigurado ? '✓ Configurado' : '✕ Ausente'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-[12px] text-muted font-medium">Client Secret</span>
                              <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.clientSecretConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                                {!statusItauApi ? '…' : amb?.clientSecretConfigurado ? '✓ Configurado' : '✕ Ausente'}
                              </span>
                            </div>
                            {exigeCertificado && (
                              <>
                                <div className="flex items-center justify-between">
                                  <span className="text-[12px] text-muted font-medium">Chave privada (mTLS)</span>
                                  <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.chaveConfigurada ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                                    {!statusItauApi ? '…' : amb?.chaveConfigurada ? '✓ Configurada' : '✕ Ausente'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-[12px] text-muted font-medium">Certificado (CRT, mTLS)</span>
                                  <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${amb?.certificadoConfigurado ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>
                                    {!statusItauApi ? '…' : amb?.certificadoConfigurado ? '✓ Configurado' : '✕ Aguardando emissão pelo Itaú'}
                                  </span>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}

                      <p className="text-[11px] text-subtle font-semibold leading-snug">
                        As credenciais (ITAU_API_CLIENT_ID_SANDBOX/PRODUCAO, ITAU_API_CLIENT_SECRET_SANDBOX/PRODUCAO, ITAU_API_CERT_KEY_BASE64_SANDBOX/PRODUCAO, ITAU_API_CERT_PEM_BASE64_SANDBOX/PRODUCAO) vivem só no ambiente do servidor — nunca são lidas, gravadas ou exibidas aqui. O header x-itau-apikey usa o próprio client_id, sem segredo à parte. A base URL de negócio (produção/sandbox) é escolhida automaticamente pelo Ambiente selecionado acima.
                      </p>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Agência débito</label>
                      <input type="text" value={edAgencia} onChange={e => setEdAgencia(e.target.value)} placeholder="0000" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Conta débito</label>
                      <input type="text" value={edConta} onChange={e => setEdConta(e.target.value)} placeholder="00000-0" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">CNPJ da empresa</label>
                      <input type="text" value={edCnpj} onChange={e => setEdCnpj(e.target.value)} placeholder="00.000.000/0000-00" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-muted mb-1">Razão social</label>
                      <input type="text" value={edRazaoSocial} onChange={e => setEdRazaoSocial(e.target.value)} placeholder="Razão social" className="w-full text-sm h-9 px-3 rounded-lg border border-line-strong bg-surface text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                    </div>
                  </div>
                  <p className="text-[11px] text-subtle font-semibold leading-snug">Esses dados são usados para montar os arquivos SISPAG (CNAB240) e também como conta pagadora nos envios de PIX via API. Sem eles, os botões "Gerar SISPAG Itaú" ficam bloqueados e o envio via API falha. A conta débito deve ser informada como "número-dígito" (ex: 09312-4).</p>
                </div>
              )}
            </div>

            <div className="flex gap-2 mt-5">
              <button onClick={() => setEditParceiro(null)} className={`${botaoCls('secundario', 'lg')} flex-1`}>Cancelar</button>
              {editParceiro.parceiro === 'WHATSAPP_ROTEAMENTO' ? (
                <button onClick={salvarRoteamento} disabled={salvandoRoteamento} className={`${botaoCls('primario', 'sm')} flex-1`}>
                  {salvandoRoteamento ? 'Salvando...' : 'Salvar'}
                </button>
              ) : (
                <button onClick={salvarConfig} className={`${botaoCls('primario', 'sm')} flex-1`}>Salvar</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
