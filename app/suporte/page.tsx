import type { Metadata } from 'next';
import Link from 'next/link';

// Página pública de suporte do app mobile — é a "URL de suporte" exigida pela
// App Store (precisa ter forma de contato). Ver mobile/LOJAS.md.

export const metadata: Metadata = {
  title: 'Suporte do app — Rentech',
  description: 'Ajuda e contato para quem usa o app Rentech.',
};

const EMAIL = 'contato@locadorarentech.com.br';

export default function SuporteApp() {
  return (
    <main className="min-h-screen bg-white">
      <article className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16 text-gray-700 leading-relaxed">
        <h1 className="text-2xl sm:text-3xl font-black text-gray-900">Suporte do app Rentech</h1>
        <p className="mt-4">
          O app Rentech é a ferramenta de trabalho das equipes da Rentech e da Alfa Light. O acesso é liberado pela empresa:
          se você trabalha conosco e ainda não tem login, fale com o seu gestor ou com o RH.
        </p>

        <h2 className="text-lg font-bold text-gray-900 mt-10 mb-3">Fale com a gente</h2>
        <p>
          E-mail: <a href={`mailto:${EMAIL}?subject=Suporte%20-%20app%20Rentech`} className="text-blue-700 underline">{EMAIL}</a>
          <br />
          Rentech Locação de Equipamentos · Rua João Ventura Batista, 457 · Vila Guilherme · São Paulo/SP
        </p>
        <p className="mt-3">
          Para agilizar, conte no e-mail o seu nome, o modelo do celular, a tela em que o problema aconteceu e, se puder, mande
          uma captura de tela.
        </p>

        <h2 className="text-lg font-bold text-gray-900 mt-10 mb-3">Dúvidas comuns</h2>
        <ul className="list-disc pl-5 space-y-2">
          <li>
            <strong>Esqueci a senha:</strong> equipe — use &quot;Esqueci a senha&quot; no sistema web; colaborador — peça ao RH um novo
            acesso.
          </li>
          <li>
            <strong>Não vejo um módulo (Frota, Carga, Ponto, OP):</strong> cada módulo é liberado conforme o cargo. Peça a liberação ao
            seu gestor.
          </li>
          <li>
            <strong>Fiquei sem internet no meio de um checklist:</strong> pode continuar. O registro fica salvo no celular e é enviado
            quando a conexão voltar.
          </li>
          <li>
            <strong>Excluir a conta e os dados:</strong> veja a{' '}
            <Link href="/privacidade#exclusao" className="text-blue-700 underline">Política de Privacidade</Link>.
          </li>
        </ul>
      </article>
    </main>
  );
}
