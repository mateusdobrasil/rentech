"use client";

// Ocorrências de avaria/extravio do cliente com as condições definidas pelo
// Comercial/Financeiro, esperando o Financeiro formalizar (gerar os títulos).
// Regras em app/lib/locacao/ocorrencias.ts (2026-12-16).
import { useState, useEffect, useCallback } from 'react';
import { ocorrenciasAFormalizarAction, formalizarOcorrenciaAction } from './actions';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { Card, Selo, botaoCls, tab } from '../../../components/ui/erp';
import { corSeloEmpresa } from '../../../lib/coresEmpresa';
import { formatarMoeda, formatarDataBR } from '../../../lib/formatadores';

interface Item {
  id: number; empresa_id: number; tipo: string; valor: number; parcelas: number; primeiro_vencimento: string | null; intervalo_dias: number | null;
  condicao: string | null; definida_por: string | null; pedido_pendente: boolean; equipamento: string; cliente: string | null; os: string | null;
}

export default function PainelOcorrencias({ accessToken, nomeEmpresa, onMudou }: { accessToken: string; nomeEmpresa: (id: number) => string; onMudou: () => void }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [itens, setItens] = useState<Item[]>([]);
  const [pode, setPode] = useState(false);
  const [ocupado, setOcupado] = useState<number | null>(null);

  const carregar = useCallback(async () => {
    const r = await ocorrenciasAFormalizarAction(accessToken);
    if (r.ok) { setItens(r.info.itens); setPode(r.info.podeFormalizar); }
  }, [accessToken]);
  useEffect(() => { if (accessToken) carregar(); }, [accessToken, carregar]);

  if (!itens.length) return null;
  const formalizar = async (it: Item) => {
    if (!(await confirmar({ title: 'Formalizar a cobrança?', message: `Gera ${it.parcelas} título(s) para ${it.cliente || 'o cliente'}, total ${formatarMoeda(it.valor)}.`, confirmLabel: 'Gerar títulos' }))) return;
    setOcupado(it.id);
    const r = await formalizarOcorrenciaAction(it.id, accessToken);
    setOcupado(null);
    if (!r.ok) return toast(r.erro || 'Erro.', 'error');
    toast(`Ocorrência #${it.id}: ${r.info.titulos} título(s) gerado(s).`, 'success');
    carregar(); onMudou();
  };

  return (
    <Card titulo={`Ocorrências a formalizar (${itens.length})`} descricao="Avarias e extravios do cliente com valor e parcelas definidos — gere os títulos para iniciar a cobrança." semPadding>
      <div className="overflow-x-auto">
        <table className={tab.tabela}>
          <thead><tr className={tab.cabecalho}>
            <th className={tab.th}>Ocorrência</th><th className={tab.th}>Cliente / OS</th><th className={tab.th}>Condições</th><th className={`${tab.th} text-right`}>Valor</th><th className={tab.th} />
          </tr></thead>
          <tbody>
            {itens.map(it => (
              <tr key={it.id} className="border-b border-surface-muted align-top">
                <td className="px-3 py-2"><a href={`/admin/estoque/manutencao?ocorrencia=${it.id}`} className="font-bold text-navy hover:underline">#{it.id}</a> <Selo tom={it.tipo === 'EXTRAVIO' ? 'perigo' : 'alerta'}>{it.tipo === 'EXTRAVIO' ? 'Extravio' : 'Avaria'}</Selo>
                  <span className="block text-[12px]">{it.equipamento}</span>
                  <span className={`text-[11px] px-1 rounded ${corSeloEmpresa(it.empresa_id)}`}>{nomeEmpresa(it.empresa_id)}</span></td>
                <td className="px-3 py-2">{it.cliente || '—'}{it.os && <span className="block text-[11px] text-gray-500">{it.os}</span>}</td>
                <td className="px-3 py-2 text-[12px]">{it.parcelas}x · 1º venc. {formatarDataBR(it.primeiro_vencimento)}{it.parcelas > 1 ? ` · a cada ${it.intervalo_dias} dias` : ''}{it.condicao && <span className="block text-gray-500">{it.condicao}</span>}<span className="block text-[11px] text-gray-400">por {it.definida_por}</span></td>
                <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{formatarMoeda(it.valor)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {it.pedido_pendente ? <Selo tom="alerta">pedido na gestão</Selo>
                    : pode ? <button disabled={ocupado === it.id} onClick={() => formalizar(it)} className={botaoCls('sucesso', 'sm')}>{ocupado === it.id ? 'Gerando...' : 'Formalizar'}</button>
                      : <span className="text-[11px] text-gray-400">só Financeiro</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
