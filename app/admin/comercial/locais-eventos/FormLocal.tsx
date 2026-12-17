"use client";

// Cadastro de Local de Evento (2026-12-16): novo e edição. Também abre de
// dentro do evento (Eventos/Feiras → "+ Cadastrar local"), por isso o zIndex.
import { useEffect, useRef, useState } from 'react';
import Modal from '../../../components/ui/Modal';
import { useToast, useConfirm } from '../../../components/ui/NotificationProvider';
import { carregarLocalAction, consultarCepLocalAction, excluirLocalAction, salvarLocalAction } from './actions';
import { botaoCls, cls } from '../../../components/ui/erp';

interface Form {
  nome: string; cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; pais: string;
  contato_nome: string; telefone: string; email: string; site: string; orientacoes_acesso: string; observacoes: string; ativo: boolean;
}
const VAZIO: Form = { nome: '', cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', pais: 'Brasil', contato_nome: '', telefone: '', email: '', site: '', orientacoes_acesso: '', observacoes: '', ativo: true };
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));

interface Props {
  localId: string | null;
  accessToken: string;
  onClose: () => void;
  onSalvo: (local: { id: string; nome: string }) => void;
  /** Nome sugerido ao cadastrar de dentro do evento. */
  nomeInicial?: string;
  zIndex?: number;
}

export default function FormLocal({ localId, accessToken, onClose, onSalvo, nomeInicial, zIndex }: Props) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [f, setF] = useState<Form>({ ...VAZIO, nome: nomeInicial || '' });
  const [carregando, setCarregando] = useState(!!localId);
  const [salvando, setSalvando] = useState(false);
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [eventos, setEventos] = useState(0);
  const [doP2s, setDoP2s] = useState(false);
  const fecharRef = useRef(onClose);
  useEffect(() => { fecharRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!localId) return;
    let vivo = true;
    carregarLocalAction(localId, accessToken).then(r => {
      if (!vivo) return;
      setCarregando(false);
      if (!r.ok) { toast(r.erro || 'Falha ao abrir o local.', 'error'); fecharRef.current(); return; }
      const l = r.info.local;
      setF({
        nome: s(l.nome), cep: s(l.cep), logradouro: s(l.logradouro), numero: s(l.numero), complemento: s(l.complemento), bairro: s(l.bairro),
        cidade: s(l.cidade), uf: s(l.uf), pais: s(l.pais) || 'Brasil', contato_nome: s(l.contato_nome), telefone: s(l.telefone), email: s(l.email),
        site: s(l.site), orientacoes_acesso: s(l.orientacoes_acesso), observacoes: s(l.observacoes), ativo: l.ativo !== false,
      });
      setEventos(r.info.eventos || 0); setDoP2s(!!l.p2s_oid);
    });
    return () => { vivo = false; };
  }, [localId, accessToken, toast]);

  const muda = (p: Partial<Form>) => setF(a => ({ ...a, ...p }));

  const buscarCep = async () => {
    if (f.cep.replace(/\D/g, '').length !== 8) { toast('Digite o CEP com 8 dígitos.', 'error'); return; }
    setBuscandoCep(true);
    const r = await consultarCepLocalAction(f.cep, accessToken);
    setBuscandoCep(false);
    if (!r.ok) { toast(r.erro || 'Consulta de CEP indisponível.', 'error'); return; }
    const c = r.info;
    setF(a => ({ ...a, logradouro: c.logradouro || a.logradouro, bairro: c.bairro || a.bairro, cidade: c.cidade || a.cidade, uf: c.uf || a.uf }));
  };

  const salvar = async () => {
    setSalvando(true);
    const r = await salvarLocalAction({ id: localId, ...f }, accessToken);
    setSalvando(false);
    if (!r.ok) { toast(r.erro || 'Falha ao salvar.', 'error'); return; }
    const extra = r.info.eventosAtualizados ? ` O nome foi atualizado em ${r.info.eventosAtualizados} evento(s).` : '';
    toast((localId ? 'Local salvo.' : 'Local cadastrado.') + extra, 'success');
    onSalvo({ id: r.info.id, nome: f.nome.trim().toUpperCase() });
  };

  const excluir = async () => {
    if (!localId) return;
    const ok = await confirmar({ title: 'Excluir local', message: `Excluir "${f.nome}"? Só é possível sem eventos ligados.`, confirmLabel: 'Excluir', danger: true });
    if (!ok) return;
    const r = await excluirLocalAction(localId, accessToken);
    if (!r.ok) { toast(r.erro || 'Falha ao excluir.', 'error'); return; }
    toast('Local excluído.', 'success');
    onClose();
    onSalvo({ id: '', nome: '' });
  };

  const lab = cls.rotulo;
  return (
    <Modal open onClose={onClose} zIndex={zIndex} title={localId ? (f.nome || 'Local') : 'Novo local de evento'} maxWidthClassName="max-w-3xl"
      footer={<div className="flex items-center justify-between gap-2">
        <div>{localId && eventos === 0 && <button onClick={excluir} className={botaoCls('perigo', 'sm')}>Excluir</button>}</div>
        <div className="flex gap-2">
          <button onClick={onClose} className={botaoCls('secundario', 'sm')}>Cancelar</button>
          <button onClick={salvar} disabled={salvando || carregando} className={botaoCls('primario', 'sm')}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>}>
      {carregando ? <p className="text-sm text-muted">Carregando…</p> : (
        <div className="space-y-4">
          {localId && <p className="text-xs text-muted">{eventos ? `${eventos} evento(s) usam este local.` : 'Nenhum evento usa este local ainda.'}{doP2s ? ' Veio dos locais padrões do P2S.' : ''}</p>}
          <div><label className={lab}>Nome do local *</label><input value={f.nome} onChange={e => muda({ nome: e.target.value })} placeholder="Ex.: EXPO CENTER NORTE" className={cls.input} /></div>

          <div className="grid gap-3 md:grid-cols-6">
            <div className="md:col-span-2"><label className={lab}>CEP</label>
              <div className="flex gap-2">
                <input value={f.cep} onChange={e => muda({ cep: e.target.value })} onBlur={() => { if (f.cep.replace(/\D/g, '').length === 8 && !f.logradouro) buscarCep(); }} placeholder="00000-000" className={cls.input} />
                <button type="button" onClick={buscarCep} disabled={buscandoCep} className={botaoCls('secundario', 'sm')}>{buscandoCep ? '…' : 'Buscar'}</button>
              </div>
            </div>
            <div className="md:col-span-4"><label className={lab}>Logradouro</label><input value={f.logradouro} onChange={e => muda({ logradouro: e.target.value })} className={cls.input} /></div>
            <div><label className={lab}>Número</label><input value={f.numero} onChange={e => muda({ numero: e.target.value })} className={cls.input} /></div>
            <div className="md:col-span-2"><label className={lab}>Complemento</label><input value={f.complemento} onChange={e => muda({ complemento: e.target.value })} placeholder="Pavilhão, portão…" className={cls.input} /></div>
            <div className="md:col-span-3"><label className={lab}>Bairro</label><input value={f.bairro} onChange={e => muda({ bairro: e.target.value })} className={cls.input} /></div>
            <div className="md:col-span-3"><label className={lab}>Cidade</label><input value={f.cidade} onChange={e => muda({ cidade: e.target.value })} className={cls.input} /></div>
            <div><label className={lab}>UF</label><input value={f.uf} maxLength={2} onChange={e => muda({ uf: e.target.value.toUpperCase() })} className={cls.input} /></div>
            <div className="md:col-span-2"><label className={lab}>País</label><input value={f.pais} onChange={e => muda({ pais: e.target.value })} className={cls.input} /></div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div><label className={lab}>Contato no local</label><input value={f.contato_nome} onChange={e => muda({ contato_nome: e.target.value })} placeholder="Nome / setor de operações" className={cls.input} /></div>
            <div><label className={lab}>Telefone</label><input value={f.telefone} onChange={e => muda({ telefone: e.target.value })} className={cls.input} /></div>
            <div><label className={lab}>E-mail</label><input value={f.email} onChange={e => muda({ email: e.target.value })} className={cls.input} /></div>
            <div><label className={lab}>Site</label><input value={f.site} onChange={e => muda({ site: e.target.value })} className={cls.input} /></div>
          </div>

          <div><label className={lab}>Orientações de acesso e carga</label><textarea value={f.orientacoes_acesso} onChange={e => muda({ orientacoes_acesso: e.target.value })} rows={3} placeholder="Doca, portão de carga, horários de montagem/desmontagem, credenciamento, estacionamento de caminhão…" className={cls.textarea} /></div>
          <div><label className={lab}>Observações</label><textarea value={f.observacoes} onChange={e => muda({ observacoes: e.target.value })} rows={2} className={cls.textarea} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.ativo} onChange={e => muda({ ativo: e.target.checked })} /> Ativo (aparece na escolha do local dentro do evento)</label>
        </div>
      )}
    </Modal>
  );
}
