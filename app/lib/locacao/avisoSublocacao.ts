// app/lib/locacao/avisoSublocacao.ts
// Aviso à vendedora quando o Financeiro reprova a OP da sublocação
// (2026-12-16). Card "Sublocação: devolvida para correção" em Agendamentos e
// Disparos (chave sublocacao-correcao), mesmo padrão do Suporte:
//   - card desligado → nenhum aviso (nem push);
//   - "WhatsApp" marcado → celular da Ficha do Funcionário ligada ao usuário
//     (perfis_usuarios.funcionario_id); Meta fora da janela de 24h usa o
//     template do card (se houver);
//   - "E-mail" marcado → e-mail da ficha; sem ficha, o e-mail de login;
//   - push do app sempre que o card estiver ativo.
// Destinatário: quem cadastrou a sublocação; sem ele, os usuários ligados ao
// vendedor da OS (Permissões → Locação). SEM 'use server' (não é endpoint).
import { transporteSmtp } from '../cofre/smtp';
import { supabaseAdmin } from '../supabase';
import { resolverProvedorAutomacao, enviarComJanela, type ProvedorAutomacao, type TemplateMeta } from '../whatsapp';
import { notificarPushParaUsuario } from '../push';

export const CHAVE_AVISO_CORRECAO = 'sublocacao-correcao';
const baseUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const preencher = (t: string, vars: Record<string, string>) => t.replace(/\{\{(\w+)\}\}/g, (m, k) => vars[k] ?? m);
const paramMeta = (s: string) => s.replace(/\s*\n+\s*/g, ' · ').replace(/\t/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 900);

export interface AvisoCorrecao { sublocacaoId: number; numero: string; osNumero: string | null; motivo: string; responsavelPerfilId: string | null; fichaId?: number | null }

/** Quem recebe: o responsável; sem ele, os usuários ligados ao vendedor da OS. */
async function destinatarios(db: ReturnType<typeof supabaseAdmin>, a: AvisoCorrecao): Promise<string[]> {
  if (a.responsavelPerfilId) return [a.responsavelPerfilId];
  if (!a.fichaId) return [];
  const { data: f } = await db.from('locacao_fichas_reserva').select('vendedor_id').eq('id', a.fichaId).maybeSingle();
  if (!f?.vendedor_id) return [];
  const { data } = await db.from('locacao_acesso_usuarios').select('perfil_id').eq('vendedor_id', f.vendedor_id);
  return ((data || []) as any[]).map(x => x.perfil_id).filter(Boolean);
}

export async function avisarCorrecaoSublocacao(a: AvisoCorrecao): Promise<{ enviados: number }> {
  const db = supabaseAdmin();
  let enviados = 0;
  try {
    const { data: card } = await db.from('parametros_automacoes')
      .select('ativo, canais, mensagem, provedor_whatsapp, meta_template_nome, meta_template_idioma, meta_template_variaveis')
      .eq('chave', CHAVE_AVISO_CORRECAO).maybeSingle();
    if (!card || card.ativo === false) return { enviados };
    const canais: string[] = card.canais || [];
    const ids = [...new Set(await destinatarios(db, a))];
    if (!ids.length) return { enviados };

    const { data: perfis } = await db.from('perfis_usuarios').select('id, nome, email, funcionario_id, ativo').in('id', ids);
    const lista = ((perfis || []) as any[]).filter(p => p.ativo !== false);
    const fichaIds = lista.map(p => p.funcionario_id).filter(Boolean);
    const { data: fichas } = fichaIds.length ? await db.from('folha_funcionarios').select('id, nome_completo, celular, email').in('id', fichaIds) : { data: [] as any[] };
    const fichaPor = new Map(((fichas || []) as any[]).map(f => [f.id, f]));

    const link = `${baseUrl()}/admin/locacoes/sublocacoes/${a.sublocacaoId}`;
    const modelo = card.mensagem || 'Olá {{primeiro_nome}}! A sublocação {{numero}} da OS {{os}} voltou do Financeiro para correção.\nMotivo: {{motivo}}\n\nCorrigir: {{link}}';
    const provedor = canais.includes('WhatsApp') ? await resolverProvedorAutomacao((card.provedor_whatsapp as ProvedorAutomacao) || 'PADRAO') : null;
    const smtp = canais.includes('E-mail') ? await transporteSmtp() : null;

    let zap = 0, mail = 0;
    for (const p of lista) {
      const ficha = p.funcionario_id ? fichaPor.get(p.funcionario_id) : null;
      const nome = String(ficha?.nome_completo || p.nome || 'Colaborador').trim();
      const vars: Record<string, string> = { primeiro_nome: nome.split(' ')[0], nome_completo: nome, numero: a.numero, os: a.osNumero || '—', motivo: a.motivo, link };
      const texto = preencher(modelo, vars);

      await notificarPushParaUsuario(p.id, `Sublocação ${a.numero}: corrigir`, `Financeiro reprovou: ${a.motivo}`.slice(0, 180), { tipo: 'SUBLOCACAO_CORRECAO', sublocacao_id: a.sublocacaoId })
        .catch(e => console.error('[sublocação] push:', e));

      if (provedor && ficha?.celular) {
        const template: TemplateMeta | null = card.meta_template_nome ? {
          nome: card.meta_template_nome, idioma: card.meta_template_idioma || 'pt_BR',
          parametros: ((card.meta_template_variaveis as string[]) || ['primeiro_nome']).map(v => paramMeta(vars[v] ?? '')),
        } : null;
        const r = await enviarComJanela(provedor, ficha.celular, texto, template).catch(e => ({ ok: false, erro: String(e) }));
        if (r.ok) zap++; else console.error(`[sublocação] WhatsApp para ${nome} falhou:`, (r as any).erro);
      }
      const email = String(ficha?.email || p.email || '').trim();
      if (smtp?.transporter && email.includes('@')) {
        try {
          await smtp.transporter.sendMail({
            from: `"Locação · Rentech" <${smtp.remetente}>`, to: email,
            subject: `[Sublocação ${a.numero}] Devolvida pelo Financeiro para correção`,
            text: texto,
            html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:600px">
<p style="font-size:11px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#64748B">🤝 Sublocação ${esc(a.numero)} · OS ${esc(a.osNumero || '—')}</p>
<p style="font-size:14px">Olá, ${esc(vars.primeiro_nome)}! O Financeiro reprovou a OP desta sublocação e ela voltou para você corrigir.</p>
<div style="padding:12px 14px;background:#FEF2F2;border-left:4px solid #DC2626;border-radius:6px;font-size:13px"><b>Motivo:</b> ${esc(a.motivo)}</div>
<p><a href="${esc(link)}" style="display:inline-block;background:#0C1D4D;color:#fff;text-decoration:none;font-weight:bold;font-size:13px;padding:12px 20px;border-radius:8px">Abrir e corrigir</a></p></div>`,
          });
          mail++;
        } catch (e: any) {
          console.error(`[sublocação] e-mail para ${nome} falhou:`, e?.message);
        }
      }
    }
    enviados = zap + mail;
    await db.from('parametros_automacoes').update({ ultima_execucao: new Date().toISOString() }).eq('chave', CHAVE_AVISO_CORRECAO);
    const envios = [zap && { chave: CHAVE_AVISO_CORRECAO, canal: 'WhatsApp', quantidade: zap }, mail && { chave: CHAVE_AVISO_CORRECAO, canal: 'E-mail', quantidade: mail }].filter(Boolean);
    if (envios.length) await db.from('parametros_automacoes_envios').insert(envios);
  } catch (e) {
    console.error('[sublocação] falha ao avisar a correção:', e);
  }
  return { enviados };
}
