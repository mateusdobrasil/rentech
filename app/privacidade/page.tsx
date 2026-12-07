import type { Metadata } from 'next';

// Política de privacidade pública — exigida pela App Store e pelo Google Play
// para publicar o app mobile (mobile/). URL usada nas lojas:
// https://rentech.tech/privacidade (e #exclusao para pedido de exclusão).
// Ao mudar o que o app coleta (mobile/app.json → permissões/plugins), revisar
// esta página E os formulários de privacidade das duas lojas.

export const metadata: Metadata = {
  title: 'Política de Privacidade — Rentech',
  description: 'Como o app Rentech e os sistemas da Rentech tratam dados pessoais.',
};

const ATUALIZADA_EM = '7 de dezembro de 2026';
const EMAIL = 'contato@locadorarentech.com.br';

function Secao({ id, titulo, children }: { id?: string; titulo: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="text-lg font-bold text-gray-900 mt-10 mb-3">{titulo}</h2>
      <div className="space-y-3 text-gray-700 leading-relaxed">{children}</div>
    </section>
  );
}

export default function PoliticaPrivacidade() {
  return (
    <main className="min-h-screen bg-white">
      <article className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <h1 className="text-2xl sm:text-3xl font-black text-gray-900">Política de Privacidade</h1>
        <p className="text-sm text-gray-500 mt-2">App Rentech e sistemas da Rentech · Atualizada em {ATUALIZADA_EM}</p>

        <Secao titulo="1. Quem somos">
          <p>
            Esta política explica como a <strong>RENTECH - LOCAÇÃO DE EQUIPAMENTOS AUDIOVISUAL E INFORMÁTICA LTDA</strong>{' '}
            (CNPJ 22.618.891/0001-87, Rua João Ventura Batista, 457, Vila Guilherme, São Paulo/SP) e a empresa do mesmo grupo{' '}
            <strong>ALFA LIGHT LOCAÇÃO E MANUTENÇÃO DE SISTEMA DE AR CONDICIONADO LTDA</strong> (CNPJ 34.075.821/0001-09, Osasco/SP)
            tratam dados pessoais no aplicativo <strong>Rentech</strong> (iOS e Android) e nos sistemas web da Rentech.
          </p>
          <p>
            Cada empresa é a controladora dos dados das pessoas que trabalham para ela. Dúvidas e pedidos sobre seus dados:{' '}
            <a href={`mailto:${EMAIL}`} className="text-blue-700 underline">{EMAIL}</a>.
          </p>
        </Secao>

        <Secao titulo="2. A quem o app se destina">
          <p>
            O app Rentech é uma ferramenta de trabalho de uso interno, destinada a colaboradores e à equipe das empresas acima.
            Não há cadastro aberto: o acesso é criado pela empresa e só funciona com login e senha fornecidos por ela.
            O app não é destinado a menores de 18 anos nem ao público em geral.
          </p>
        </Secao>

        <Secao titulo="3. Quais dados tratamos">
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong>Identificação e acesso:</strong> nome, e-mail (equipe) ou CPF (colaborador), cargo, empresa e o registro de
              acesso ao app.
            </li>
            <li>
              <strong>Ponto e jornada:</strong> marcações de ponto, espelho do mês, justificativas, abonos e pedidos de folga que você
              envia pelo app, inclusive o atestado médico quando você o anexa a uma justificativa.
            </li>
            <li>
              <strong>Holerites e documentos:</strong> holerites, informes e documentos de trabalho que a empresa disponibiliza para
              você consultar e assinar no app.
            </li>
            <li>
              <strong>Checklist de veículo:</strong> veículo, quilometragem, itens conferidos e, no momento em que você registra a
              saída ou o retorno, a <strong>localização aproximada do aparelho</strong> (latitude, longitude e endereço). A
              localização é lida <strong>só nesse momento</strong>, com o app aberto. O app não acompanha sua localização em segundo
              plano.
            </li>
            <li>
              <strong>Fotos:</strong> fotos de avarias tiradas com a câmera dentro do checklist. O app não acessa a galeria de fotos
              do aparelho.
            </li>
            <li>
              <strong>Conferência de carga, ordens de pagamento e aprovações:</strong> os registros que você faz nessas telas, com
              data, hora e autor.
            </li>
            <li>
              <strong>Notificações:</strong> um identificador do aparelho para envio de notificações (token de push), se você as
              ativar.
            </li>
          </ul>
        </Secao>

        <Secao titulo="4. Biometria (Face ID / digital)">
          <p>
            O desbloqueio por Face ID ou digital é feito <strong>inteiramente pelo sistema do seu aparelho</strong>. O app recebe só
            a resposta &quot;confirmado&quot; ou &quot;não confirmado&quot;. Nenhuma imagem do rosto ou impressão digital é lida,
            guardada ou enviada pelo app.
          </p>
        </Secao>

        <Secao titulo="5. Para que usamos os dados">
          <ul className="list-disc pl-5 space-y-2">
            <li>Controlar a jornada e cumprir as obrigações trabalhistas e de registro de ponto (cumprimento de obrigação legal e execução do contrato de trabalho).</li>
            <li>Disponibilizar holerites e documentos de trabalho (execução do contrato e obrigação legal). Atestados médicos são usados só para justificar a ausência, com acesso restrito a quem aprova o ponto e ao RH (cumprimento de obrigação legal e exercício regular de direitos).</li>
            <li>Controlar o uso, a conservação e a segurança dos veículos e equipamentos da empresa (legítimo interesse e execução do contrato).</li>
            <li>Registrar a conferência de carga e as aprovações internas (execução do contrato e legítimo interesse).</li>
            <li>Avisar você de pendências e aprovações por notificação (com o seu consentimento, que pode ser retirado nas configurações).</li>
          </ul>
          <p>
            Não vendemos dados, não usamos os dados para publicidade e o app não contém rastreadores de anúncios nem de terceiros
            para análise de comportamento.
          </p>
        </Secao>

        <Secao titulo="6. Com quem compartilhamos">
          <p>
            Só com quem é necessário para o app funcionar: provedores de hospedagem e banco de dados em nuvem, e os serviços de
            notificação da Apple, do Google e da Expo (que entregam as notificações no aparelho). Esses provedores podem manter
            servidores fora do Brasil; nesses casos a transferência segue as regras da LGPD.
          </p>
          <p>
            Também podemos compartilhar dados com a contabilidade da empresa e com autoridades públicas quando a lei exigir.
          </p>
        </Secao>

        <Secao titulo="7. Por quanto tempo guardamos">
          <p>
            Pelo tempo do vínculo de trabalho e, depois dele, pelos prazos exigidos pela legislação trabalhista, previdenciária e
            fiscal. Encerrados esses prazos, os dados são excluídos ou anonimizados. Os dados guardados no próprio aparelho para uso
            offline são apagados ao sair da conta ou desinstalar o app.
          </p>
        </Secao>

        <Secao titulo="8. Segurança">
          <p>
            Os dados trafegam criptografados (HTTPS), o acesso é feito por login individual e cada pessoa só vê o que o seu cargo
            permite.
          </p>
        </Secao>

        <Secao titulo="9. Seus direitos">
          <p>
            Pela Lei Geral de Proteção de Dados (Lei 13.709/2018), você pode pedir: confirmação de que tratamos seus dados, acesso a
            eles, correção, anonimização ou exclusão do que for desnecessário, portabilidade, informação sobre com quem
            compartilhamos e revisão do consentimento. Envie o pedido para{' '}
            <a href={`mailto:${EMAIL}`} className="text-blue-700 underline">{EMAIL}</a>.
          </p>
        </Secao>

        <Secao id="exclusao" titulo="10. Exclusão da conta e dos dados">
          <p>
            As contas do app são criadas e encerradas pela empresa. Para pedir a exclusão da sua conta e dos dados ligados a ela,
            envie um e-mail para <a href={`mailto:${EMAIL}?subject=Exclus%C3%A3o%20de%20conta%20-%20app%20Rentech`} className="text-blue-700 underline">{EMAIL}</a>{' '}
            com o assunto &quot;Exclusão de conta - app Rentech&quot;, informando seu nome e CPF ou e-mail de acesso.
          </p>
          <p>
            A conta é desativada e os dados são excluídos em até 30 dias, exceto os que a lei nos obriga a guardar (por exemplo,
            registros de ponto e documentos trabalhistas), que ficam guardados só pelo prazo legal e depois são excluídos.
          </p>
        </Secao>

        <Secao titulo="11. Mudanças nesta política">
          <p>
            Quando esta política mudar, a data no topo da página será atualizada. Mudanças importantes também serão avisadas no app.
          </p>
        </Secao>
      </article>
    </main>
  );
}
