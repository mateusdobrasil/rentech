"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { registrarLogAuditoria } from '../actions';
import { Analytics } from "@vercel/analytics/next";
import { botaoCls } from '../components/ui/erp';
import { lerMoedaBR, mascaraMoedaBR } from '../lib/formatadores';

export default function CadastroFreelance() {
  const router = useRouter();

  const [loading, setLoading] = useState(false);
  const [sucesso, setSucesso] = useState(false);
  const [erroMsg, setErroMsg] = useState('');

  const [lgpdAceita, setLgpdAceita] = useState(false);
  const [mostrarRecusa, setMostrarRecusa] = useState(false);

  // Empresa do grupo (Rentech × AlfaLight) para a qual o freelancer está se
  // cadastrando. Não é mais escolhida por ele — vem do domínio de onde ele
  // acessou (portal.alfalight.com.br = AlfaLight; qualquer outro domínio,
  // inclusive localhost em teste, = Rentech), mesma técnica usada na troca
  // de logo de app/login/page.tsx. Os setores/níveis abaixo dependem dela:
  // cada empresa loca equipamento diferente, então tem sua própria lista.
  const [empresas, setEmpresas] = useState<{ id: number; nome: string }[]>([]);
  const [empresaTravada, setEmpresaTravada] = useState<{ id: number; nome: string } | null>(null);
  // Sem isso, uma falha de rede nesta busca inicial (comum em quem preenche
  // pelo celular, no local do evento) deixava "Empresa de Cadastro" preso em
  // "Carregando..." pra sempre — sem empresa_id, o botão de enviar nunca
  // habilita e o formulário fica todo travado sem explicação nenhuma.
  const [erroEmpresas, setErroEmpresas] = useState(false);
  const [tentativaEmpresas, setTentativaEmpresas] = useState(0);

  useEffect(() => {
    let cancelado = false;
    setErroEmpresas(false);
    supabase.from('empresas').select('id, nome').eq('ativo', true).order('nome')
      .then(
        ({ data, error }) => {
          if (cancelado) return;
          if (error) { setErroEmpresas(true); return; }
          setEmpresas(data || []);
        },
        () => { if (!cancelado) setErroEmpresas(true); }
      );
    return () => { cancelado = true; };
  }, [tentativaEmpresas]);

  useEffect(() => {
    if (empresas.length === 0) return;
    const ehAlfaLight = window.location.hostname === 'portal.alfalight.com.br';
    const alvo = empresas.find(e => e.nome.toLowerCase().includes(ehAlfaLight ? 'alfa' : 'rentech'));
    if (!alvo) return;
    setEmpresaTravada(alvo);
    setFormData(prev => ({ ...prev, empresa_id: String(alvo.id) }));
  }, [empresas]);

  const [setores, setSetores] = useState<{ id: string; nome: string }[]>([]);
  const [niveis, setNiveis] = useState<{ id: string; nome: string }[]>([]);
  // setor_id -> nivel_id ('' = "Não trabalho com o Item")
  const [niveisEscolhidos, setNiveisEscolhidos] = useState<Record<string, string>>({});

  const [formData, setFormData] = useState({
    empresa_id: '',
    nome: '', cpf: '', data_nascimento: '', email: '', telefone: '', endereco: '',
    pix_chave: '', pix_tipo: 'CPF', valor_diaria: '', // NOVO CAMPO AQUI
    comentarios: ''
  });

  // Nome exibido nas Regras e Normas de Trabalho e na declaração de aceite —
  // deriva de formData.empresa_id (o campo "Empresa de Cadastro" já validado
  // e usado no envio), não da detecção por domínio direto: assim o texto
  // sempre acompanha a empresa que de fato vai receber o cadastro, mesmo se
  // um dia a trava por domínio for relaxada. Enquanto ainda carrega, cai em
  // "Rentech" (domínio padrão, cobre a maior parte do tráfego).
  const nomeEmpresaRegras = empresas.find(e => String(e.id) === formData.empresa_id)?.nome || 'Rentech';

  // Recarrega o catálogo de setores/níveis toda vez que a empresa escolhida
  // muda — e limpa as respostas já dadas, já que a lista de setores muda.
  useEffect(() => {
    setNiveisEscolhidos({});
    if (!formData.empresa_id) { setSetores([]); setNiveis([]); return; }
    const empresaId = Number(formData.empresa_id);
    Promise.all([
      supabase.from('freelancers_setores').select('id, nome').eq('empresa_id', empresaId).eq('ativo', true).order('ordem'),
      supabase.from('freelancers_niveis').select('id, nome').eq('empresa_id', empresaId).eq('ativo', true).order('ordem'),
    ]).then(([resSetores, resNiveis]) => {
      setSetores(resSetores.data || []);
      setNiveis(resNiveis.data || []);
    }).catch(err => console.error('Falha ao carregar setores/níveis:', err));
  }, [formData.empresa_id]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErroMsg('');

    // Tudo dentro de try/catch/finally: antes, uma falha de REDE (não um erro
    // de validação do banco, e sim a requisição em si falhando — comum em
    // quem preenche pelo celular no local do evento) fazia o insert() lançar
    // exceção sem cair no "else" de baixo. Como não havia try/catch, isso
    // pulava o setLoading(false) final e travava o botão em "A Enviar
    // Cadastro..." pra sempre, sem nenhuma mensagem — a pessoa via a tela
    // travada e desistia, achando que o cadastro nunca foi enviado.
    try {
      // O id é gerado aqui no cliente (e não deixado pro banco gerar com
      // .select('id') depois do insert) de propósito: ler o registro recém
      // criado de volta exige uma política de SELECT liberada pro papel
      // "anon" no RLS — e como esta tabela guarda CPF, chave PIX, telefone e
      // endereço, abrir SELECT público seria vazar dado sensível de todo
      // mundo já cadastrado pra internet inteira (e contradiz o próprio
      // texto de LGPD desta página, que promete uso só interno). O INSERT
      // já é liberado pro anônimo — só o INSERT ... RETURNING é que precisa
      // de SELECT, então evitamos o RETURNING gerando o id antes.
      const idFreelancer = crypto.randomUUID();
      const payloadFinal = {
        ...formData,
        id: idFreelancer,
        empresa_id: formData.empresa_id ? Number(formData.empresa_id) : null,
        // Garante que o valor da diária seja salvo como número no banco, mesmo se o usuário digitar vírgula
        valor_diaria: lerMoedaBR(formData.valor_diaria) || null,
        lgpd_aceite: true,
      };

      const { error } = await supabase.from('freelancers').insert([payloadFinal]);

      if (!error) {
        // Um insert em lote com os setores respondidos (setor sem resposta =
        // "Não trabalho com o Item", não vira linha nenhuma). Se isso falhar,
        // o cadastro em si já foi feito — só avisa no console (try/catch
        // próprio: o cadastro não pode ficar "preso" por causa disso, senão
        // uma nova tentativa esbarra no CPF/telefone já gravado e a pessoa
        // acha que nunca conseguiu se cadastrar).
        const linhasSetorNivel = Object.entries(niveisEscolhidos)
          .filter(([, nivelId]) => nivelId)
          .map(([setorId, nivelId]) => ({ freelancer_id: idFreelancer, setor_id: setorId, nivel_id: nivelId }));
        if (linhasSetorNivel.length > 0) {
          try {
            const { error: erroSetores } = await supabase.from('freelancers_setor_nivel').insert(linhasSetorNivel);
            if (erroSetores) console.error('Falha ao gravar setores/níveis do freelancer:', erroSetores.message);
          } catch (erroSetoresInesperado) {
            console.error('Falha inesperada ao gravar setores/níveis do freelancer:', erroSetoresInesperado);
          }
        }

        registrarLogAuditoria({
          usuario_nome: formData.nome,
          acao: 'AUTO-CADASTRO FREELANCER',
          setor: 'FREELANCE',
          equipamento_nome: `Tel: ${formData.telefone} | PIX: ${formData.pix_tipo} — ${formData.pix_chave}`,
        });
        setSucesso(true);
        window.scrollTo(0, 0);
      } else {
        console.error('Falha ao gravar o cadastro de freelancer:', error);
        if (error.code === '23505' || error.message.includes('duplicate') || error.message.includes('unique')) {
          setErroMsg("⚠️ Este CPF ou Número de WhatsApp já se encontra cadastrado em nossa base.");
        } else {
          // Inclui o motivo devolvido pelo banco (ex.: permissão/RLS) — sem
          // isso a mensagem genérica escondia erros de configuração (como o
          // 42501 de RLS que derrubou o auto-cadastro) e só dava pra
          // descobrir a causa abrindo o DevTools do navegador.
          setErroMsg(`❌ Não foi possível gravar o cadastro (${error.message || 'erro desconhecido'}). Tente novamente ou avise a Rentech.`);
        }
      }
    } catch (erroInesperado) {
      console.error('Falha inesperada ao enviar o cadastro de freelancer:', erroInesperado);
      setErroMsg("❌ Não foi possível enviar o cadastro. Verifique a sua conexão com a internet e tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  if (sucesso) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-6 text-center">
        <div className="bg-white p-10 rounded-xl shadow-xl max-w-md w-full border-t-8 border-green-600">
          <div className="text-6xl mb-4">✅</div>
          <h1 className="text-2xl font-semibold text-navy mb-2">Cadastro Recebido!</h1>
          <p className="text-muted font-medium mb-8">
            As suas informações foram enviadas para o banco de talentos da Rentech Locadora com sucesso.
          </p>
          <button onClick={() => window.location.reload()} className={`${botaoCls('primario', 'lg')} w-full`}>
            Fazer Novo Cadastro
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col pb-12 relative">
      <Analytics />

      {/* ========================================================================= */}
      {/* MODAL DE RECUSA */}
      {/* ========================================================================= */}
      {mostrarRecusa && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
          <div className="bg-white p-8 md:p-10 rounded-3xl shadow-2xl max-w-sm w-full text-center border-t-8 border-red-500 animate-in fade-in zoom-in duration-300">
            <div className="text-5xl mb-6">🛑</div>
            <h2 className="text-lg font-semibold text-navy mb-4">
              Acesso Restrito
            </h2>
            <p className="text-muted text-sm font-medium mb-8 leading-relaxed">
              Sem o aceite da política de privacidade, não podemos recolher e armazenar os seus dados técnicos e de pagamento. Por razões de segurança jurídica, o seu cadastro não poderá prosseguir.
            </p>
            <button 
              onClick={() => router.push('/')} 
              className={`${botaoCls('perigo', 'lg')} w-full`}
            >
              OK, Voltar ao Site
            </button>
            <button 
              onClick={() => setMostrarRecusa(false)} 
              className="w-full py-3 mt-3 bg-transparent text-muted font-semibold text-xs rounded-lg hover:bg-line transition-colors"
            >
              Mudei de Ideia
            </button>
          </div>
        </div>
      )}
      
      {/* ========================================================================= */}
      {/* MODAL DE BLOQUEIO LGPD */}
      {/* ========================================================================= */}
      {!lgpdAceita && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-md p-4">
          <div className="bg-white p-8 md:p-10 rounded-3xl shadow-2xl max-w-lg w-full text-center border-t-8 border-accent animate-in fade-in zoom-in duration-300">
            <div className="text-5xl mb-6">🔐</div>
            <h2 className="text-2xl font-semibold text-navy mb-4">
              Privacidade e LGPD
            </h2>
            <p className="text-muted text-sm font-medium mb-4 text-justify leading-relaxed">
              Para integrar o nosso Banco de Talentos, a <strong>{nomeEmpresaRegras}</strong> precisa de recolher os seus dados pessoais sensíveis (como Nome, CPF, Contatos e Chave PIX).
            </p>
            <p className="text-muted text-sm font-medium mb-8 text-justify leading-relaxed">
              Garantimos que as suas informações serão armazenadas com segurança e utilizadas <strong>exclusivamente</strong> para fins de escalação de equipe, contatos operacionais e pagamentos de diárias, em total conformidade com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018).
            </p>
            
            <div className="flex flex-col gap-3">
              <button 
                onClick={() => setLgpdAceita(true)}
                className={`${botaoCls('primario', 'lg')} w-full`}
              >
                Li e Aceito os Termos
              </button>
              <button 
                onClick={() => setMostrarRecusa(true)} 
                className="w-full py-3 bg-canvas text-muted font-semibold text-xs rounded-lg hover:bg-line transition-colors"
              >
                Não Concordo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CONTEÚDO DA PÁGINA */}
      {/* ========================================================================= */}
      <div className={!lgpdAceita ? 'pointer-events-none opacity-40 blur-sm h-screen overflow-hidden' : ''}>
        
        <div className="bg-navy text-center py-10 px-4 rounded-b-[40px] shadow-lg mb-8">
          <h1 className="text-2xl md:text-3xl font-semibold text-white mb-2">
            Banco de Talentos
          </h1>
          <p className="text-subtle text-sm max-w-lg mx-auto font-medium">
            Faça parte da nossa equipe de freelancers. Preencha os seus dados técnicos e informações para pagamento de diárias (PIX).
          </p>
        </div>

        <div className="container mx-auto px-4 max-w-3xl">
          <form onSubmit={handleSubmit} className="bg-white p-6 md:p-10 rounded-xl shadow-sm border border-line space-y-8">
            
            {/* Dados Pessoais */}
            <div>
              <h2 className="text-navy font-semibold text-base mb-4 border-b border-line pb-2">👤 Dados Pessoais</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-[12px] font-medium text-muted mb-1">Empresa de Cadastro</label>
                  <div className="w-full p-3 bg-canvas border border-line-strong rounded-lg text-sm font-semibold text-navy">
                    {empresaTravada ? empresaTravada.nome : erroEmpresas ? '⚠️ Falha ao carregar' : 'Carregando...'}
                  </div>
                  {erroEmpresas ? (
                    <button type="button" onClick={() => setTentativaEmpresas(t => t + 1)} className="mt-1 text-[11px] text-red-600 font-semibold hover:underline">
                      Não foi possível identificar a empresa. Verifique a sua conexão e toque para tentar novamente.
                    </button>
                  ) : (
                    <p className="mt-1 text-[11px] text-subtle font-semibold">Definida automaticamente pelo endereço deste formulário.</p>
                  )}
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[12px] font-medium text-muted mb-1">Nome Completo</label>
                  <input required type="text" name="nome" value={formData.nome} onChange={handleChange} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">CPF</label>
                  <input required type="text" name="cpf" value={formData.cpf} onChange={handleChange} placeholder="Apenas números" className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Data de Nascimento</label>
                  <input required type="date" name="data_nascimento" value={formData.data_nascimento} onChange={handleChange} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
              </div>
            </div>

            {/* Contato e Endereço */}
            <div>
              <h2 className="text-navy font-semibold text-base mb-4 border-b border-line pb-2">📍 Contato e Endereço</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">WhatsApp</label>
                  <input required type="tel" name="telefone" value={formData.telefone} onChange={handleChange} placeholder="(11) 90000-0000" className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">E-mail</label>
                  <input required type="email" name="email" value={formData.email} onChange={handleChange} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[12px] font-medium text-muted mb-1">Endereço Completo</label>
                  <input required type="text" name="endereco" value={formData.endereco} onChange={handleChange} placeholder="Rua, Número, Bairro, Cidade" className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
              </div>
            </div>

            {/* Dados Bancários e Diária */}
            <div>
              <h2 className="text-navy font-semibold text-base mb-4 border-b border-line pb-2">💳 Dados para Pagamento (PIX)</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[12px] font-medium text-muted mb-1">Tipo de Chave</label>
                  <select name="pix_tipo" value={formData.pix_tipo} onChange={handleChange} className="w-full text-sm cursor-pointer h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt">
                    <option value="CPF">CPF</option>
                    <option value="Celular">Celular</option>
                    <option value="E-mail">E-mail</option>
                    <option value="Chave Aleatória">Chave Aleatória</option>
                    <option value="CNPJ">CNPJ</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[12px] font-medium text-muted mb-1">A sua Chave PIX</label>
                  <input required type="text" name="pix_chave" value={formData.pix_chave} onChange={handleChange} className="w-full text-sm h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt" />
                </div>
                
                {/* NOVO CAMPO: Valor da Diária */}
                <div className="md:col-span-3 bg-sky-50 p-4 rounded-lg border border-sky-200">
                  <label className="block text-[11px] font-semibold text-sky-700 mb-1">Pretensão Média de Diária (R$)</label>
                  <div className="relative">
                    <span className="absolute left-3 top-3 text-muted font-semibold text-sm">R$</span>
                    <input 
                      required 
                      type="text"
                      inputMode="numeric"
                      name="valor_diaria"
                      value={formData.valor_diaria}
                      onChange={e => setFormData({ ...formData, valor_diaria: mascaraMoedaBR(e.target.value) })}
                      placeholder="Ex: 350,00"
                      className="w-full pl-10 text-sm tabular-nums h-9 pr-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                    />
                  </div>
                  <p className="text-[11px] text-muted font-semibold mt-1">* Valor base orientativo para cotação das Ordens de Pagamento.</p>
                </div>
              </div>
              <p className="text-[11px] text-red-500 font-semibold mt-2">* Não nos responsabilizamos por dados de PIX informados incorretamente.</p>
            </div>

            {/* Conhecimento Técnico */}
            <div>
              <h2 className="text-navy font-semibold text-base mb-4 border-b border-line pb-2">⚙️ Nível de Conhecimento Técnico</h2>

              {!formData.empresa_id ? (
                <p className="text-xs text-subtle font-semibold bg-surface-alt border border-dashed border-line-strong rounded-lg p-4 text-center">
                  Selecione a Empresa de Cadastro no início do formulário para ver os setores.
                </p>
              ) : setores.length === 0 ? (
                <p className="text-xs text-subtle font-semibold bg-surface-alt border border-dashed border-line-strong rounded-lg p-4 text-center">
                  Nenhum setor cadastrado ainda para esta empresa.
                </p>
              ) : (
                <>
                  <p className="text-xs text-muted mb-4">Seja sincero na sua avaliação para que o possamos escalar para os eventos corretos.</p>
                  <div className="space-y-4">
                    {setores.map((setor) => (
                      <div key={setor.id} className="flex flex-col md:flex-row md:items-center justify-between bg-surface-alt p-3 rounded-lg border border-line">
                        <label className="text-sm font-semibold text-navy mb-2 md:mb-0">{setor.nome}</label>
                        <select
                          value={niveisEscolhidos[setor.id] || ''}
                          onChange={e => setNiveisEscolhidos(prev => ({ ...prev, [setor.id]: e.target.value }))}
                          className="w-full md:w-64 text-[13px] cursor-pointer h-11 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"
                        >
                          <option value="">Não trabalho com o Item</option>
                          {niveis.map(n => <option key={n.id} value={n.id}>{n.nome}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Experiência / Comentários */}
            <div>
              <h2 className="text-navy font-semibold text-base mb-4 border-b border-line pb-2">📝 Resumo Profissional</h2>
              <label className="block text-[12px] font-medium text-muted mb-1">Fale um pouco sobre si (Opcional)</label>
              <textarea name="comentarios" rows={4} value={formData.comentarios} onChange={handleChange} placeholder="Descreva a sua experiência, empresas que já atendeu, softwares que domina (ex: NovaStar, vMix, MA, etc)..." className="w-full text-sm resize-none py-2 px-3 rounded-lg border border-line-strong bg-white text-ink placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:bg-surface-muted disabled:text-muted read-only:bg-surface-alt"></textarea>
            </div>

            {/* REGRAS OPERACIONAIS E CHECKBOX DE ACEITE */}
            <div>
              <h2 className="text-navy font-semibold text-base mb-4 border-b border-line pb-2">📋 Regras e Normas de Trabalho</h2>
              <div className="bg-sky-100/50 border border-sky-200 p-5 rounded-lg mb-4">
                <ul className="list-disc pl-5 space-y-3 text-sm text-navy font-medium">
                  <li>O Freelancer deverá chegar com <strong>15 minutos de antecedência</strong> no local combinado.</li>
                  <li>Atrasos superiores a 1 hora poderão gerar desconto proporcional na diária ou substituição do profissional.</li>
                  <li>Caso precise sair antes do horário previsto, o profissional deverá solicitar autorização prévia.</li>
                  <li>A {nomeEmpresaRegras} <strong>não paga dobra de diária</strong>. Horas excedentes serão tratadas como adicional de horas conforme política interna.</li>
                  <li>Os pagamentos ocorrerão em até <strong>5 dias úteis</strong> após o encerramento do evento.</li>
                  <li><strong>Não é permitido</strong> orientar, corrigir, prometer entregas, negociar ou emitir opiniões técnicas, comerciais ou operacionais diretamente com o cliente. Toda a comunicação deve ser direcionada ao líder ou responsável da {nomeEmpresaRegras} no local.</li>
                  <li>Ao finalizar o seu horário, é obrigatório solicitar ao responsável no evento se vai continuar a trabalhar ou se será liberado.</li>
                  <li>É <strong>proibido o uso de uniforme de outra empresa</strong>. Caso a {nomeEmpresaRegras} não disponibilize uniforme, o profissional deve apresentar-se com uma t-shirt preta lisa.</li>
                  <li><strong>Uso Obrigatório:</strong> Bota de segurança e Capacete (EPIs).</li>
                  <li>Zelar pelos equipamentos da empresa (danos por uso inadequado ou negligência serão descontados).</li>
                </ul>
              </div>
              <label className="flex items-start gap-3 cursor-pointer p-4 border border-line rounded-lg hover:bg-surface-alt transition-colors">
                <input type="checkbox" required className="mt-1 w-5 h-5 accent-accent cursor-pointer shrink-0" />
                <span className="text-sm font-semibold text-navy leading-tight">
                  Declaro que li, compreendi e concordo integralmente com todas as regras operacionais e de prestação de serviços estabelecidas pela {nomeEmpresaRegras}.
                </span>
              </label>
            </div>

            {/* CAIXA DE ERRO SE HOUVER DUPLICIDADE */}
            {erroMsg && (
              <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-lg text-center font-semibold text-sm shadow-sm mt-4">
                {erroMsg}
              </div>
            )}

            <button type="submit" disabled={loading || !lgpdAceita || !formData.empresa_id} className={`${botaoCls('primario', 'lg')} w-full mt-6`}>
              {loading ? 'A Enviar Cadastro...' : 'Enviar Cadastro'}
            </button>

          </form>
        </div>
      </div>
    </div>
  );
}