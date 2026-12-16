"use client";

// Aba "📥 Retorno de Arquivo" de /admin/financeiro/rh — lê o arquivo de
// retorno do SISPAG (boletos pagos por arquivo CNAB) e dá baixa nas OPs e
// contas a pagar que vieram com ocorrência "00" (Pagamento efetuado). A
// leitura e a baixa acontecem no servidor (importarRetornoSispagAction); aqui
// só se mostra a prévia e se pede confirmação antes de gravar.

import { useState } from 'react';
import { importarRetornoSispagAction, type LinhaRetornoSispag } from '../../rh/actions/actions-financeiro';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { botaoCls, tab } from '../../../components/ui/erp';
import { Icone } from '../../../components/ui/Icone';

const BRL = (v: number) => 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBR = (iso: string | null) => iso ? iso.split('-').reverse().join('/') : '—';

const SELO_SITUACAO: Record<LinhaRetornoSispag['situacao'], { rotulo: string; cor: string }> = {
  PAGO: { rotulo: 'Pago', cor: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  AGENDADO: { rotulo: 'Agendado', cor: 'bg-sky-50 text-sky-700 ring-sky-200' },
  PARCIAL: { rotulo: 'Pago em parte', cor: 'bg-amber-50 text-amber-800 ring-amber-200' },
  RECUSADO: { rotulo: 'Recusado', cor: 'bg-red-50 text-red-700 ring-red-200' },
};

const ROTULO_ACAO: Record<LinhaRetornoSispag['acao'], { rotulo: string; cor: string }> = {
  BAIXAR: { rotulo: 'Vai dar baixa', cor: 'text-emerald-700' },
  BAIXADA: { rotulo: '✓ Baixa feita', cor: 'text-emerald-700' },
  JA_BAIXADA: { rotulo: 'Já estava baixada', cor: 'text-gray-500' },
  SEM_ACAO: { rotulo: 'Nada a fazer', cor: 'text-gray-500' },
  NAO_ENCONTRADA: { rotulo: 'Não encontrada', cor: 'text-red-600' },
  SEM_PERMISSAO: { rotulo: 'Sem permissão', cor: 'text-red-600' },
};

export default function RetornoArquivoSispag({ accessToken }: { accessToken: string }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [arquivo, setArquivo] = useState<{ nome: string; conteudo: string } | null>(null);
  const [linhas, setLinhas] = useState<LinhaRetornoSispag[] | null>(null);
  const [ignorados, setIgnorados] = useState(0);
  const [processando, setProcessando] = useState(false);

  const ler = async (file: File | undefined) => {
    if (!file) return;
    setLinhas(null);
    setProcessando(true);
    try {
      const conteudo = await file.text();
      const res = await importarRetornoSispagAction({ conteudo, aplicar: false }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setArquivo({ nome: file.name, conteudo });
      setLinhas(res.info.linhas);
      setIgnorados(res.info.ignorados);
      if (res.info.linhas.length === 0) toast('O arquivo não tem pagamentos de boleto (segmentos J/O).', 'info');
    } catch (e) {
      setArquivo(null);
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setProcessando(false);
    }
  };

  const aBaixar = (linhas || []).filter(l => l.acao === 'BAIXAR');

  const aplicar = async () => {
    if (!arquivo || aBaixar.length === 0) return;
    const ok = await confirmar({
      title: 'Dar baixa pelo retorno do Itaú',
      message: `${aBaixar.length} pagamento(s) vão virar PAGO (e ser quitados no PrimeStart quando houver conta lá).\n\n` +
        'Use só arquivo de retorno do ambiente de PRODUÇÃO — o retorno do ambiente de Teste é simulado e daria baixa em pagamento que não aconteceu.',
      confirmLabel: 'Dar baixa',
      danger: true,
    });
    if (!ok) return;
    setProcessando(true);
    try {
      const res = await importarRetornoSispagAction({ conteudo: arquivo.conteudo, aplicar: true }, accessToken);
      if (!res.ok) throw new Error(res.erro);
      setLinhas(res.info.linhas);
      toast(`${res.info.baixadas} baixa(s) feita(s).${res.info.avisosP2s.length ? ` ${res.info.avisosP2s.length} com aviso do PrimeStart — veja a coluna Observação.` : ''}`, res.info.avisosP2s.length ? 'info' : 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setProcessando(false);
    }
  };

  return (
    <div className="bg-white p-4 rounded-xl shadow-sm border border-line">
      <h3 className="text-xs font-bold text-navy mb-1"><Icone emoji="📥" /> Retorno de arquivo SISPAG (boletos)</h3>
      <p className="text-[11px] text-gray-500 mb-4">
        Arquivo baixado no Itaú Empresas em Transmissão de Arquivo → Transmissão (Produção) → Retorno. Cada pagamento é ligado à OP ou conta a pagar
        pelo &quot;seu número&quot; (OP622, CP45). Só ocorrência <strong>00 — Pagamento efetuado</strong> dá baixa; agendados e recusados aparecem só para conferência.
      </p>

      <label className={`inline-flex items-center gap-2 text-xs font-semibold px-4 py-2.5 rounded-lg cursor-pointer ${processando ? 'bg-gray-200 text-gray-500' : 'bg-navy hover:bg-[#13296b] text-white'}`}>
        {processando ? <><Icone emoji="⏳" /> Lendo...</> : <><Icone emoji="📂" /> Escolher arquivo de retorno</>}
        <input type="file" accept=".txt,.ret,.rem,text/plain" className="hidden" disabled={processando}
          onChange={e => { ler(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {arquivo && <span className="ml-3 text-[11px] font-semibold text-gray-500">{arquivo.nome}</span>}

      {linhas && linhas.length > 0 && (
        <>
          <div className="mt-4 overflow-x-auto">
            <table className={tab.tabela}>
              <thead>
                <tr className={tab.cabecalho}>
                  <th className={tab.th}>Seu nº</th>
                  <th className={tab.th}>Favorecido</th>
                  <th className={`${tab.th} text-right`}>Valor pago</th>
                  <th className={tab.th}>Data</th>
                  <th className={tab.th}>Retorno do Itaú</th>
                  <th className={tab.th}>Ação</th>
                  <th className={tab.th}>Observação</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l, i) => (
                  <tr key={`${l.seuNumero}-${i}`} className={`border-b border-line ${i % 2 ? 'bg-surface-alt' : ''}`}>
                    <td className="px-3 py-2 font-bold text-navy whitespace-nowrap">{l.seuNumero || '—'}</td>
                    <td className="px-3 py-2">{l.favorecido}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {BRL(l.valorPago)}
                      {l.valorEsperado != null && Math.abs(l.valorEsperado - l.valorPago) > 0.009 && (
                        <span className="block text-[11px] text-amber-700">sistema: {BRL(l.valorEsperado)}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{dataBR(l.dataPagamento)}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${SELO_SITUACAO[l.situacao].cor}`}>{SELO_SITUACAO[l.situacao].rotulo}</span>
                      <span className="block text-[11px] text-gray-500 mt-0.5">{l.descricao}</span>
                    </td>
                    <td className={`p-2 font-bold whitespace-nowrap ${ROTULO_ACAO[l.acao].cor}`}>{ROTULO_ACAO[l.acao].rotulo}</td>
                    <td className="px-3 py-2 text-[11px] text-amber-700">{l.aviso || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ignorados > 0 && <p className="mt-2 text-[11px] text-gray-500">{ignorados} registro(s) de outro tipo (PIX/TED) ignorados — esses são conferidos pela aba Retorno API Itaú.</p>}
          <div className="mt-4 flex items-center gap-3">
            <button onClick={aplicar} disabled={processando || aBaixar.length === 0}
              className={botaoCls('sucesso', 'sm')}>
              ✓ Dar baixa em {aBaixar.length} pagamento(s)
            </button>
            {aBaixar.length === 0 && <span className="text-[11px] text-gray-500">Nenhum pagamento novo com ocorrência 00 neste arquivo.</span>}
          </div>
        </>
      )}
    </div>
  );
}
