import './globals.css';
import Navbar from '../components/Navbar'; // Importando o componente
import HeaderAlfalight from '../components/Header_alfalight';
import { Inter } from 'next/font/google';
import { CabecalhoAlfalight, ConteudoSite } from './components/MolduraSite';

// Fonte do sistema (padrão visual do ERP, 2026-12-15). Exposta como a variável
// --font-inter, que o app/globals.css usa no body e no font-sans do Tailwind.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata = {
  title: 'Rentech - Ecossistema Digital',
  description: 'Engenharia Audiovisual para Grandes Eventos'
};

// Esconde a Navbar da Rentech antes da primeira pintura, sem servidor
// precisar saber o host/origem (isso manteria o site inteiro em SSR
// dinâmico). Script roda antes da hidratação, então não há flash da Navbar
// aparecendo e sumindo. Três casos, duas classes:
// 1. Qualquer acesso pelo subdomínio da AlfaLight (portal.alfalight.com.br) —
//    a Navbar da Rentech nunca aparece nesse domínio, em NENHUMA rota (login,
//    freelance, portal do funcionário, admin etc.) — decisão do usuário
//    2026-09-09: era só a home antes, mas o vazamento em /portal/login (uma
//    rota fora da lista antiga) mostrou que o certo é banir por domínio
//    inteiro, não rota por rota.
// 2. No domínio da AlfaLight, além de esconder a Navbar (item 1), MOSTRA o
//    Header_alfalight no lugar dela (ver a classe white-label-alfalight-header
//    logo abaixo, mesmo mecanismo de classe pré-pintura) — não só na home:
//    decisão do usuário 2026-09-10 de estender a mesma regra pras rotas onde
//    a AlfaLight de fato manda gente entrar (/freelance, /login, /admin,
//    /portal). O componente fica sempre no DOM (ver app/layout.tsx mais
//    abaixo), só a visibilidade muda por CSS.
// 3. WebView do app mobile (mobile/components/WebViewScreen.tsx) — a navegação
//    já é toda controlada pelo app nativo, então a Navbar do site (que levaria
//    pra outras páginas fora do que o app abriu de propósito) fica escondida.
//    A flag é marcada em localStorage por app/mobile-bridge/page.tsx, no
//    mesmo navegador/origem da WebView, antes de qualquer página do site
//    carregar.
const ROTAS_COM_HEADER_ALFALIGHT = ['/', '/freelance', '/login', '/admin', '/portal', '/cliente'];
const HIDE_NAVBAR_SCRIPT = `
  try {
    if (location.hostname === 'portal.alfalight.com.br') {
      document.documentElement.classList.add('white-label-hide-navbar');

      var rotasComHeader = ${JSON.stringify(ROTAS_COM_HEADER_ALFALIGHT)};
      var path = location.pathname;
      var temHeader = rotasComHeader.some(function (rota) {
        return rota === '/' ? path === '/' : (path === rota || path.indexOf(rota + '/') === 0);
      });
      if (temHeader) {
        document.documentElement.classList.add('white-label-alfalight-header');
      }
    }
    if (localStorage.getItem('rentech_app_mobile') === '1') {
      document.documentElement.classList.add('white-label-hide-navbar');
      // sem o menu lateral do ERP no app (ver html.app-mobile no globals.css)
      document.documentElement.classList.add('app-mobile');
    }
  } catch (e) {}
  // Tema escuro do painel (escolhido em /admin/conta — ver app/lib/temaTela.ts),
  // aplicado aqui pra página já abrir escura, sem piscar clara.
  try {
    var p = location.pathname;
    if ((p === '/admin' || p.indexOf('/admin/') === 0) && localStorage.getItem('rentech_tema') === 'escuro') {
      document.documentElement.classList.add('tema-escuro');
    }
  } catch (e) {}
  // Layout do ERP no /admin (app/admin/ErpShell.tsx): abre o menu lateral já no
  // tamanho escolhido (recolhido ou aberto), sem piscar. A Navbar do site sai do
  // painel pela rota (components/Navbar.tsx e app/components/MolduraSite.tsx).
  try {
    if (localStorage.getItem('rentech_menu_recolhido') === '1') {
      document.documentElement.classList.add('menu-recolhido');
    }
  } catch (e) {}
`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // suppressHydrationWarning no <html> abaixo: HIDE_NAVBAR_SCRIPT muda a
  // className dele antes da hidratação de propósito (não dá pra saber no
  // servidor se é white-label/app mobile) — é o padrão recomendado pra esse
  // caso (ver https://react.dev/link/hydration-mismatch), não indica bug.
  // Sem isso, o Next mostra um overlay de erro em dev cobrindo a página
  // inteira, embora não afete build de produção.
  return (
    <html lang="pt-BR" className={`scroll-smooth ${inter.variable}`} suppressHydrationWarning>

      {/* O fundo preto padrão do ecossistema já pode ficar no body */}
      <body className="bg-[#000000] text-slate-50 font-sans antialiased">
        {/* Script clássico (não next/script) de propósito: precisa ser
            parser-blocking, primeiro filho do body, pra rodar antes da
            Navbar pintar na tela — next/script beforeInteractive enfileira
            e roda tarde demais pra evitar o flash. */}
        <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: HIDE_NAVBAR_SCRIPT }} />

        {/* O Navbar agora aparece em TODAS as páginas automaticamente */}
        <Navbar />

        {/* Sempre no DOM (evita mismatch de hidratação) — visibilidade
            decidida por CSS via a classe white-label-alfalight-header,
            marcada no <html> antes da pintura pelo script acima quando o
            host é portal.alfalight.com.br numa das ROTAS_COM_HEADER_ALFALIGHT.
            Ver app/globals.css. No painel (/admin) nem entra: lá o ERP tem
            barra própria (app/components/MolduraSite.tsx). */}
        <CabecalhoAlfalight>
          <HeaderAlfalight />
        </CabecalhoAlfalight>

        {/* Aqui é onde o Next.js renderiza o conteúdo específico de cada página
            (pt-20 compensa a Navbar fixa, fora do painel) */}
        <ConteudoSite>{children}</ConteudoSite>

      </body>
    </html>
  );
}