"use client";

import { useEffect, useState } from 'react';
import {
  carregarChecklistVeiculoAction,
  abrirChecklistAction,
  finalizarChecklistAction,
  registrarAvariaChecklistAction,
} from './actions/actions-checklist-veiculo';
import { botaoCls } from '../components/ui/erp';
import { Icone } from '../components/ui/Icone';

interface RodizioHoje { aplica: boolean; final: number | null; diaSemana: string; caminhao: boolean; horarioProibidoAgora: boolean; motivo: string; }
interface Veiculo { id: string; apelido: string; tipo: string; placa: string; rodizioHoje?: RodizioHoje | null; }
type OpcaoRodizio = 'FORA_HORARIO' | 'RESPONSABILIDADE' | 'AUTORIZADO_GESTOR';
interface ModeloItem { id: string; ordem: number; descricao: string; }
interface ChecklistAberto { id: string; numero: number; veiculo_id: string; destino: string | null; km_inicial: number | null; combustivel_saida: string | null; saida_em: string; }
interface ChecklistHistorico {
  id: string; numero: number; status: 'EM_ANDAMENTO' | 'FINALIZADO';
  destino: string | null; km_inicial: number | null; km_final: number | null;
  saida_em: string; retorno_em: string | null;
  veiculo: { apelido: string; placa: string } | null;
}
interface AvariaPendente { descricao: string; arquivo: File | null; }

const NIVEIS_COMBUSTIVEL = ['VAZIO', 'RESERVA', '1/4', '1/2', '3/4', 'CHEIO'];

const fmtDataHora = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

const lerComoBase64 = (arquivo: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(arquivo);
  });

export default function ChecklistVeiculo({ accessToken }: { accessToken: string }) {
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [mensagem, setMensagem] = useState<{ tipo: 'erro' | 'sucesso'; texto: string } | null>(null);

  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [checklistAberto, setChecklistAberto] = useState<ChecklistAberto | null>(null);
  const [historico, setHistorico] = useState<ChecklistHistorico[]>([]);

  const [itensModelo, setItensModelo] = useState<ModeloItem[]>([]);
  const [itensMarcados, setItensMarcados] = useState<Record<string, boolean>>({});
  const [avarias, setAvarias] = useState<AvariaPendente[]>([]);

  // Formulário de Saída
  const [veiculoId, setVeiculoId] = useState('');
  const [kmInicial, setKmInicial] = useState('');
  const [combustivelSaida, setCombustivelSaida] = useState('');
  const [destino, setDestino] = useState('');
  const [rodizioOpcao, setRodizioOpcao] = useState<OpcaoRodizio | null>(null);
  const [rodizioGestor, setRodizioGestor] = useState('');

  // Formulário de Retorno
  const [kmFinal, setKmFinal] = useState('');
  const [combustivelRetorno, setCombustivelRetorno] = useState('');

  const etapaAtual: 'SAIDA' | 'RETORNO' = checklistAberto ? 'RETORNO' : 'SAIDA';

  const carregar = async () => {
    setCarregando(true);
    const res = await carregarChecklistVeiculoAction(accessToken);
    if (res.ok) {
      setVeiculos(res.info.veiculos);
      setChecklistAberto(res.info.checklistAberto);
      setHistorico(res.info.historico);
      setItensModelo(res.info.itensModelo);
    } else {
      setMensagem({ tipo: 'erro', texto: res.erro || 'Erro ao carregar o checklist.' });
    }
    setItensMarcados({});
    setAvarias([]);
    setCarregando(false);
  };

  useEffect(() => { carregar(); }, [accessToken]);

  const alternarItem = (id: string) => setItensMarcados(prev => ({ ...prev, [id]: !prev[id] }));

  const adicionarAvaria = () => setAvarias(prev => [...prev, { descricao: '', arquivo: null }]);
  const atualizarAvaria = (idx: number, patch: Partial<AvariaPendente>) =>
    setAvarias(prev => prev.map((a, i) => i === idx ? { ...a, ...patch } : a));
  const removerAvaria = (idx: number) => setAvarias(prev => prev.filter((_, i) => i !== idx));

  // Depois que o checklist (header) já existe, grava cada avaria pendente —
  // com foto (lida como base64) quando houver. Retorna as descrições que
  // falharam ao gravar, pra quem chama avisar o usuário em vez de declarar
  // sucesso com uma avaria perdida.
  const registrarAvariasPendentes = async (checklistId: string, etapa: 'SAIDA' | 'RETORNO'): Promise<string[]> => {
    const falhas: string[] = [];
    for (const avaria of avarias) {
      if (!avaria.descricao.trim()) continue;
      const base64 = avaria.arquivo ? await lerComoBase64(avaria.arquivo) : undefined;
      const res = await registrarAvariaChecklistAction(accessToken, {
        checklistId, etapa, descricao: avaria.descricao.trim(),
        arquivoBase64: base64, nomeArquivo: avaria.arquivo?.name, tipoMime: avaria.arquivo?.type,
      });
      if (!res.ok) falhas.push(avaria.descricao.trim());
    }
    return falhas;
  };

  const itensParaEnviar = () => itensModelo.map(i => ({ descricao: i.descricao, ordem: i.ordem, marcado: !!itensMarcados[i.id] }));

  const veiculoSelecionado = veiculos.find(v => v.id === veiculoId);
  const rodizio = veiculoSelecionado?.rodizioHoje?.aplica ? veiculoSelecionado.rodizioHoje : null;
  const escolherVeiculo = (id: string) => { setVeiculoId(id); setRodizioOpcao(null); setRodizioGestor(''); };

  const enviarSaida = async () => {
    if (!veiculoId) { setMensagem({ tipo: 'erro', texto: 'Selecione o veículo.' }); return; }
    if (rodizio && !rodizioOpcao) { setMensagem({ tipo: 'erro', texto: 'Este veículo está no rodízio hoje: marque se vai circular fora do horário ou no horário proibido.' }); return; }
    if (rodizio && rodizioOpcao === 'AUTORIZADO_GESTOR' && rodizioGestor.trim().length < 3) { setMensagem({ tipo: 'erro', texto: 'Informe o nome do gestor que autorizou.' }); return; }
    if (!kmInicial) { setMensagem({ tipo: 'erro', texto: 'Informe o KM inicial.' }); return; }

    setEnviando(true);
    setMensagem(null);
    const res = await abrirChecklistAction(accessToken, {
      veiculoId, kmInicial: parseFloat(kmInicial), combustivelSaida, destino: destino.trim(),
      itens: itensParaEnviar(),
      rodizio: rodizio ? { opcao: rodizioOpcao, gestor: rodizioOpcao === 'AUTORIZADO_GESTOR' ? rodizioGestor.trim() : null } : null,
    });
    if (!res.ok) {
      setMensagem({ tipo: 'erro', texto: res.erro || 'Falha ao abrir o checklist.' });
      setEnviando(false);
      return;
    }

    const falhasAvaria = await registrarAvariasPendentes(res.info.id, 'SAIDA');
    setEnviando(false);
    setMensagem(falhasAvaria.length > 0
      ? { tipo: 'erro', texto: `Checklist de saída registrado, mas falhou ao salvar ${falhasAvaria.length === 1 ? 'a avaria' : 'as avarias'}: ${falhasAvaria.join(', ')}. Registre de novo ao voltar.` }
      : { tipo: 'sucesso', texto: `Checklist de saída registrado! Boa viagem.` });
    setVeiculoId(''); setKmInicial(''); setCombustivelSaida(''); setDestino(''); setRodizioOpcao(null); setRodizioGestor('');
    await carregar();
  };

  const enviarRetorno = async () => {
    if (!checklistAberto) return;
    if (!kmFinal) { setMensagem({ tipo: 'erro', texto: 'Informe o KM final.' }); return; }

    setEnviando(true);
    setMensagem(null);
    const res = await finalizarChecklistAction(accessToken, {
      checklistId: checklistAberto.id, kmFinal: parseFloat(kmFinal), combustivelRetorno,
      itens: itensParaEnviar(),
    });
    if (!res.ok) {
      setMensagem({ tipo: 'erro', texto: res.erro || 'Falha ao finalizar o checklist.' });
      setEnviando(false);
      return;
    }

    const falhasAvaria = await registrarAvariasPendentes(checklistAberto.id, 'RETORNO');
    setEnviando(false);
    setMensagem(falhasAvaria.length > 0
      ? { tipo: 'erro', texto: `Checklist de retorno finalizado, mas falhou ao salvar ${falhasAvaria.length === 1 ? 'a avaria' : 'as avarias'}: ${falhasAvaria.join(', ')}. Registre de novo.` }
      : { tipo: 'sucesso', texto: 'Checklist de retorno finalizado. Obrigado!' });
    setKmFinal(''); setCombustivelRetorno('');
    await carregar();
  };

  const veiculoDoChecklistAberto = veiculos.find(v => v.id === checklistAberto?.veiculo_id);

  if (carregando) {
    return <p className="text-center py-12 text-subtle font-semibold">Carregando...</p>;
  }

  return (
    <div className="space-y-4">
      {mensagem && (
        <div className={`text-xs font-semibold px-4 py-3 rounded-lg border ${mensagem.tipo === 'erro' ? 'bg-red-50 border-red-200 text-red-700' : 'bg-green-50 border-green-200 text-green-700'}`}>
          {mensagem.texto}
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-line p-4 md:p-5 space-y-4">
        {etapaAtual === 'SAIDA' ? (
          <>
            <h3 className="font-semibold text-navy text-sm"><Icone emoji="🚚" /> Iniciar Checklist de Saída</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Veículo</label>
                <select value={veiculoId} onChange={e => escolherVeiculo(e.target.value)} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">— Selecione —</option>
                  {veiculos.map(v => <option key={v.id} value={v.id}>{v.apelido} ({v.placa}){v.rodizioHoje?.aplica ? ' — RODÍZIO HOJE' : ''}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Destino</label>
                <input type="text" value={destino} onChange={e => setDestino(e.target.value)} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">KM Inicial</label>
                <input type="number" value={kmInicial} onChange={e => setKmInicial(e.target.value)} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Combustível</label>
                <select value={combustivelSaida} onChange={e => setCombustivelSaida(e.target.value)} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">— Selecione —</option>
                  {NIVEIS_COMBUSTIVEL.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            </div>
            {rodizio && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                <p className="text-[13px] font-semibold text-amber-900"><Icone emoji="🚦" /> Rodízio hoje — placa final {rodizio.final}</p>
                <p className="text-[12px] text-amber-900">
                  {rodizio.motivo}
                  {rodizio.horarioProibidoAgora && <b> Agora já é horário do rodízio.</b>}
                  {rodizio.caminhao && ' Caminhão: confira também as restrições de caminhões (ZMRC).'}
                </p>
                <div className="space-y-1.5">
                  <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer bg-white ${rodizioOpcao === 'FORA_HORARIO' ? 'border-emerald-500' : 'border-line'}`}>
                    <input type="radio" name="rodizio" className="mt-0.5" checked={rodizioOpcao === 'FORA_HORARIO'} onChange={() => setRodizioOpcao('FORA_HORARIO')} />
                    <span className="text-[12px] text-navy"><b>Estou ciente</b> — vou circular só fora do horário do rodízio (antes das 7h, entre 10h e 17h ou depois das 20h) ou fora do centro expandido.</span>
                  </label>
                  <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer bg-white ${rodizioOpcao === 'RESPONSABILIDADE' ? 'border-red-500' : 'border-line'}`}>
                    <input type="radio" name="rodizio" className="mt-0.5" checked={rodizioOpcao === 'RESPONSABILIDADE'} onChange={() => setRodizioOpcao('RESPONSABILIDADE')} />
                    <span className="text-[12px] text-navy"><b>Vou circular no horário proibido e assumo a responsabilidade</b> — uma eventual multa do rodízio fica sob minha responsabilidade.</span>
                  </label>
                  <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer bg-white ${rodizioOpcao === 'AUTORIZADO_GESTOR' ? 'border-blue-500' : 'border-line'}`}>
                    <input type="radio" name="rodizio" className="mt-0.5" checked={rodizioOpcao === 'AUTORIZADO_GESTOR'} onChange={() => setRodizioOpcao('AUTORIZADO_GESTOR')} />
                    <span className="text-[12px] text-navy"><b>Vou circular no horário proibido com autorização de um gestor</b></span>
                  </label>
                  {rodizioOpcao === 'AUTORIZADO_GESTOR' && (
                    <input type="text" value={rodizioGestor} onChange={e => setRodizioGestor(e.target.value)} placeholder="Nome do gestor que autorizou"
                      className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                  )}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <h3 className="font-semibold text-navy text-sm"><Icone emoji="🔁" /> Finalizar Checklist de Retorno</h3>
            <p className="text-xs text-muted -mt-2">
              {veiculoDoChecklistAberto ? `${veiculoDoChecklistAberto.apelido} (${veiculoDoChecklistAberto.placa})` : 'Veículo'}
              {checklistAberto?.destino ? ` · Destino: ${checklistAberto.destino}` : ''} · Saída em {fmtDataHora(checklistAberto?.saida_em)}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">KM Final</label>
                <input type="number" value={kmFinal} onChange={e => setKmFinal(e.target.value)} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-muted mb-1">Combustível</label>
                <select value={combustivelRetorno} onChange={e => setCombustivelRetorno(e.target.value)} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                  <option value="">— Selecione —</option>
                  {NIVEIS_COMBUSTIVEL.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            </div>
          </>
        )}

        <div>
          <h4 className="mb-2 text-[12px] font-semibold text-muted">Checklist</h4>
          <div className="space-y-1.5">
            {itensModelo.map(item => (
              <label key={item.id} className="flex items-center gap-2 bg-surface-alt rounded-lg border border-line px-3 py-2 cursor-pointer">
                <input type="checkbox" checked={!!itensMarcados[item.id]} onChange={() => alternarItem(item.id)} className="w-4 h-4" />
                <span className="text-[13px] font-semibold text-navy">{item.descricao}</span>
              </label>
            ))}
          </div>
        </div>

        <div>
          <div className="flex justify-between items-center mb-2">
            <h4 className="text-[11px] font-semibold text-muted">Avarias (opcional)</h4>
            <button onClick={adicionarAvaria} className="text-[11px] font-semibold text-accent"><Icone emoji="➕" /> Adicionar</button>
          </div>
          {avarias.length === 0 ? (
            <p className="text-[11px] text-subtle">Nenhuma avaria reportada.</p>
          ) : (
            <div className="space-y-2">
              {avarias.map((a, idx) => (
                <div key={idx} className="bg-surface-alt rounded-lg border border-line p-2.5 space-y-1.5">
                  <div className="flex gap-2">
                    <input
                      type="text" placeholder="Descreva a avaria..." value={a.descricao}
                      onChange={e => atualizarAvaria(idx, { descricao: e.target.value })}
                      className="flex-1 text-[13px] h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    />
                    <button onClick={() => removerAvaria(idx)} className="text-red-500 text-xs font-semibold px-2">✕</button>
                  </div>
                  <input type="file" accept="image/*" capture="environment" onChange={e => atualizarAvaria(idx, { arquivo: e.target.files?.[0] || null })} className="text-[11px] w-full" />
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={etapaAtual === 'SAIDA' ? enviarSaida : enviarRetorno}
          disabled={enviando}
          className={`${botaoCls('sucesso', 'lg')} w-full`}
        >
          {enviando ? <><Icone emoji="⏳" /> Enviando...</> : etapaAtual === 'SAIDA' ? <><Icone emoji="💾" /> Iniciar Checklist</> : <><Icone emoji="💾" /> Finalizar Checklist</>}
        </button>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-line p-4 md:p-5">
        <h4 className="mb-3 text-[12px] font-semibold text-muted">Meu Histórico</h4>
        {historico.length === 0 ? (
          <p className="text-[11px] text-subtle">Nenhum checklist registrado ainda.</p>
        ) : (
          <div className="space-y-2">
            {historico.map(c => (
              <div key={c.id} className="flex items-center justify-between bg-surface-alt rounded-lg border border-line px-3 py-2.5">
                <div>
                  <p className="text-[13px] font-semibold text-navy">{c.veiculo ? `${c.veiculo.apelido} (${c.veiculo.placa})` : 'Veículo'}</p>
                  <p className="text-[11px] text-subtle">{fmtDataHora(c.saida_em)} → {fmtDataHora(c.retorno_em)}</p>
                </div>
                <span className={`text-[11px] font-semibold px-2 py-1 rounded-full border ${c.status === 'FINALIZADO' ? 'bg-green-100 text-green-700 border-green-300' : 'bg-blue-100 text-blue-700 border-blue-300'}`}>
                  {c.status === 'FINALIZADO' ? 'Finalizado' : 'Em Andamento'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
