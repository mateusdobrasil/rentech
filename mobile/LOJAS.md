# Fichas das lojas — app Rentech

Textos para copiar e colar no **App Store Connect** (Apple) e no **Play Console** (Google).
Se o app passar a coletar algo novo (permissão nova em `app.json`), revisar as seções de privacidade daqui, a página
`app/privacidade/page.tsx` do site e os formulários das duas lojas.

- Política de privacidade: `https://rentech.tech/privacidade`
- Exclusão de conta: `https://rentech.tech/privacidade#exclusao`
- Suporte: `https://rentech.tech/suporte`
- E-mail de contato: `contato@locadorarentech.com.br`
- Site: `https://www.locadorarentech.com.br`

---

## 1. Textos comuns

### Descrição completa (serve para as duas lojas — até 4.000 caracteres)

```
O Rentech é o aplicativo de trabalho das equipes da Rentech e da Alfa Light. Ele reúne no celular as rotinas do dia a dia de quem está no depósito, na estrada ou no evento — e funciona mesmo sem internet nas telas mais usadas.

Uso interno: o acesso é liberado pela empresa. Não há cadastro aberto; entre com o login e a senha que você recebeu.

O QUE VOCÊ ENCONTRA NO APP

• Checklist de veículo
Registre a saída e o retorno do veículo: quilometragem, itens conferidos e fotos de avarias tiradas na hora. O registro fica salvo mesmo sem sinal e é enviado assim que a conexão voltar.

• Conferência de carga
Confira item a item o que sai e o que volta de cada evento e aponte divergências na hora, direto do depósito.

• Meu Ponto
Consulte o espelho de ponto do mês, inclusive offline.

• Aprovações
Gestores aprovam justificativas de ponto, abonos, folgas e ordens de pagamento de onde estiverem.

• Holerites e documentos
Consulte seus holerites e documentos de trabalho.

• Notificações
Receba aviso de pendências e aprovações assim que elas aparecem.

• Entrada com Face ID ou digital
Desbloqueie o app com a biometria do seu aparelho. A biometria é verificada pelo próprio sistema do celular e nunca sai dele.

Cada pessoa vê só os módulos liberados para o seu cargo.

Dúvidas: contato@locadorarentech.com.br
```

### Notas da versão 1.0.0

```
Primeira versão nas lojas: checklist de veículo, conferência de carga, Meu Ponto, aprovações, holerites e notificações.
```

---

## 2. Apple — App Store Connect

### Informações do app (aba "Informações do app")

| Campo | Valor |
|---|---|
| Nome (até 30) | `Rentech` |
| Subtítulo (até 30) | `Ponto, frota e carga da equipe` |
| Categoria principal | Negócios |
| Categoria secundária | Produtividade |
| URL da política de privacidade | `https://rentech.tech/privacidade` |
| Direitos de conteúdo | Não contém, mostra nem acessa conteúdo de terceiros |

### Classificação etária (questionário)

Responder **Não / Nenhum** em todas as perguntas (violência, conteúdo sexual, linguagem, drogas, jogos de azar,
conteúdo gerado por usuários exposto publicamente, chat entre usuários, navegação web livre, etc.).
Resultado esperado: **4+**.

> Sobre "navegador web sem restrição": responder **Não**. A WebView do app só abre páginas do próprio sistema
> (`rentech.tech`), não navega livremente.

### Página da versão 1.0.0

| Campo | Valor |
|---|---|
| Texto promocional (até 170) | `Checklist de veículo, conferência de carga, ponto e aprovações da equipe Rentech no celular — inclusive sem internet.` |
| Descrição | a descrição completa da seção 1 |
| Palavras-chave (até 100) | `ponto,checklist,frota,veiculo,carga,expedicao,locacao,equipe,holerite,aprovacao,eventos` |
| URL de suporte | `https://rentech.tech/suporte` |
| URL de marketing | (deixar vazio) |
| Copyright | `2026 Rentech Locação de Equipamentos Audiovisual e Informática Ltda` |
| Lançamento da versão | **Lançar manualmente esta versão** (só lançar depois que a Apple aprovar o pedido de Unlisted) |

### Capturas de tela

- **Prontas em `mobile/store/apple-iphone-6.3/`** (6 imagens de 1206 × 2622, na ordem 01 → 06): Início, Carga,
  conferência por item, checklist de veículo, frota e Perfil. Feitas em 07/12/2026 na conta de demonstração, com
  cargas fictícias (já apagadas do banco) e as placas dos veículos borradas.
- No App Store Connect, enviar no espaço **iPhone com Dynamic Island (tela média)** — 6,1"/6,3", o único
  obrigatório desde 2026 (a Apple reduz para os tamanhos menores). O antigo 6,5" (1284 × 2778) é recusado nesse
  espaço.
- Capturas de iPad **não** são pedidas: o `app.json` está com `supportsTablet: false` (o app abre no iPad no modo
  iPhone). Se um dia ligar o iPad, a Apple passa a exigir capturas de iPad 13".

### Informações para a revisão da Apple (App Review Information)

| Campo | Valor |
|---|---|
| Login obrigatório | Sim |
| Usuário | `revisao.app@locadorarentech.com.br` |
| Senha | _(fora do repositório — guardada com o responsável pelas lojas)_ |
| Contato | nome, telefone e e-mail de quem responde à Apple |

Notas (em inglês, que é o que o revisor lê mais rápido):

```
Rentech is an internal workforce app used only by the employees of Rentech and Alfa Light (Brazilian equipment-rental companies). Accounts are created by the company's HR/admin team; there is no public sign-up, so there is no in-app account creation. Account deletion requests are handled by e-mail as described at https://rentech.tech/privacidade#exclusao.

Demo account: on the login screen choose "Equipe" and sign in with the credentials above. The demo account has the vehicle checklist (Frota) and cargo check (Carga) modules enabled. It runs against our live system, so please browse freely but avoid saving a vehicle checklist or a cargo check: saving notifies our warehouse team.

Permissions:
- Location: read once, only while the app is open, when the user registers a vehicle departure/return in the vehicle checklist. No background location.
- Camera: used to photograph vehicle damage inside the checklist. The photo library is not accessed.
- Face ID: optional unlock; handled entirely by iOS (LocalAuthentication).
- Notifications: optional alerts about pending approvals.

Some screens (payslips, documents) open pages of our own web system (rentech.tech) inside a WebView; no external browsing.

We intend to request Unlisted App distribution after approval, since the app is meant only for our employees.
```

### Privacidade do app ("Privacidade do app" → dados coletados)

**Rastreamento:** Não. O app não rastreia ninguém e não tem SDK de anúncios ou analytics.

Para **todos** os itens abaixo: **vinculado à identidade do usuário = Sim**, **usado para rastreamento = Não**,
**finalidade = Funcionalidade do app**.

| Categoria Apple | Item | Observação |
|---|---|---|
| Informações de contato | Nome | |
| Informações de contato | Endereço de e-mail | login da equipe |
| Localização | Localização precisa | só no checklist de veículo |
| Conteúdo do usuário | Fotos ou vídeos | fotos de avaria |
| Conteúdo do usuário | Outro conteúdo do usuário | checklists, justificativas, conferências |
| Saúde e condicionamento físico | Saúde | só o atestado que o colaborador anexa a uma justificativa |
| Informações financeiras | Outras informações financeiras | holerite / salário |
| Identificadores | ID do usuário | |
| Identificadores | ID do dispositivo | token de notificação |
| Outros dados | Outros tipos de dados | CPF, marcações de ponto |

**Não coletados:** histórico de navegação, histórico de busca, contatos, dados de diagnóstico/crash, dados de uso,
compras, informações de pagamento, informações confidenciais (biometria não sai do aparelho).

### Depois da aprovação — pedido de Unlisted

1. Com o app **aprovado e ainda não lançado** (por causa do "lançar manualmente"), preencher o formulário de
   distribuição não listada da Apple (developer.apple.com → Support → "Unlisted App Distribution").
2. Justificativa sugerida:

```
Rentech is an internal app used only by the employees of Rentech and Alfa Light. Access requires an account created by the company; it has no use for the general public. We would like to distribute it through a direct link to our team only.
```

3. Quando a Apple confirmar, lançar a versão. O link do app é o que vai para a equipe.

---

## 3. Google — Play Console

### Ficha principal da loja

| Campo | Valor |
|---|---|
| Nome do app (até 30) | `Rentech` |
| Descrição curta (até 80) | `Checklist de veículo, carga, ponto e aprovações da equipe Rentech.` |
| Descrição completa | a descrição completa da seção 1 |
| Ícone | 512 × 512 PNG (a partir de `assets/images/icon.png`) |
| Recurso gráfico | 1024 × 500 PNG/JPG — obrigatório (logo sobre fundo escuro serve) |
| Capturas de celular | **prontas em `mobile/store/google-play/`** (6 imagens de 1080 × 1920, ordem 01 → 06) |

### Configurações da loja

| Campo | Valor |
|---|---|
| Categoria | Empresas |
| Tags | Produtividade, Gestão de equipes |
| E-mail | `contato@locadorarentech.com.br` |
| Site | `https://www.locadorarentech.com.br` |

### Conteúdo do app ("Política" → "Conteúdo do app")

| Declaração | Resposta |
|---|---|
| Política de privacidade | `https://rentech.tech/privacidade` |
| Anúncios | O app **não** contém anúncios |
| Acesso ao app | **Todas ou algumas funcionalidades são restritas** → usuário `revisao.app@locadorarentech.com.br`, a senha e: "Na tela de login, escolha 'Equipe'. A conta mostra os módulos Frota e Carga do sistema em uso; por favor, não salve checklists, porque isso avisa a equipe do depósito." |
| Classificação do conteúdo | Categoria **Utilitário, produtividade, comunicação ou outro** → **Não** em tudo. Resultado esperado: Livre |
| Público-alvo | **18 anos ou mais** (só essa faixa). Não atrai crianças. |
| App de notícias | Não |
| Apps governamentais | Não |
| Recursos financeiros | O app não oferece nenhum recurso financeiro |
| Apps de saúde | Não é app de saúde (nenhuma opção marcada) |
| Exclusão de conta | URL: `https://rentech.tech/privacidade#exclusao` |

### Segurança dos dados

Respostas gerais:

| Pergunta | Resposta |
|---|---|
| O app coleta ou compartilha dados do usuário? | Sim |
| Todos os dados são criptografados em trânsito? | Sim |
| Método de criação de conta | Nome de usuário e senha (contas criadas pela empresa) |
| O usuário pode pedir exclusão dos dados? | Sim — `https://rentech.tech/privacidade#exclusao` |

Dados — para **todos**: **Coletado = Sim**, **Compartilhado = Não** (provedores de hospedagem e de notificação não
contam como compartilhamento), **Processado temporariamente = Não**, **Finalidade = Funcionalidade do app** (e
**Gerenciamento da conta** nos dados de identificação).

| Tipo (Google) | Item | Obrigatório ou opcional |
|---|---|---|
| Local | Local exato | Opcional (o checklist segue sem GPS se negar) |
| Informações pessoais | Nome | Obrigatório |
| Informações pessoais | Endereço de e-mail | Obrigatório |
| Informações pessoais | IDs do usuário | Obrigatório |
| Informações pessoais | Outras informações (CPF) | Obrigatório |
| Informações financeiras | Outras informações financeiras (holerite) | Obrigatório |
| Saúde e fitness | Informações de saúde (atestado anexado) | Opcional |
| Fotos e vídeos | Fotos | Opcional |
| Atividade no app | Outros conteúdos gerados pelo usuário (checklists, justificativas, ponto) | Obrigatório |
| IDs do dispositivo ou outros | IDs do dispositivo (token de notificação) | Opcional |

**Não coletados:** contatos, mensagens, arquivos, calendário, agenda, áudio, histórico de navegação, informações do
app e desempenho (crash/diagnóstico), dados de pagamento.

### Teste fechado (exigência da conta pessoal)

1. Play Console → **Testar e lançar → Teste fechado** → criar a faixa (a `alpha` do `eas.json`).
2. **Testadores:** lista de e-mails (contas Google) ou um Grupo do Google, com **12 pessoas ou mais**.
3. Enviar o link de participação; cada pessoa precisa **aceitar no link e instalar pela Play Store**.
4. Manter as 12+ pessoas com o app instalado por **14 dias seguidos**, usando de verdade (o Google pergunta sobre
   o uso e o retorno recebido).
5. Depois disso aparece **"Solicitar acesso à produção"**. Respostas sugeridas para o questionário:
   - Como recrutou os testadores: funcionários da própria empresa, que são o público do app.
   - Como foi o teste: uso diário em checklist de veículo, conferência de carga e ponto.
   - Retorno recebido: _(anotar os ajustes que a equipe pedir durante os 14 dias)_.
   - Público do app: funcionários da Rentech e da Alfa Light; acesso só com conta criada pela empresa.

---

## 4. Conta de demonstração (para os revisores)

Criada em 07/12/2026.

- Login: `revisao.app@locadorarentech.com.br` (aba **Equipe**). A senha não fica no repositório.
- Cargo próprio **DEMONSTRACAO** (cadastrado em Parâmetros → Permissões), liberado **só** em `/mobile/frota` e
  `/mobile/carga`. Não vê Ponto, OP, financeiro nem dados de funcionários no app. No sistema web, nenhuma rota libera esse cargo.
- Vinculada à empresa Rentech: vê as cargas e os veículos reais. As cargas fictícias usadas nas capturas já foram
  apagadas.
- Sem 2FA (o revisor não recebe código).
- Precisa do app com `mobile/lib/permissoes.ts` atualizado (setores livres passam intactos). No build 3 do TestFlight
  (0.1.0) essa conta entra mas não vê nenhuma aba.
- Depois que as duas lojas aprovarem, dá para desativar a conta em Permissões e reativar só em cada nova revisão.
- Para refazer as capturas: emulador Android `Pixel_7` com `-memory 4096` + Expo Go do SDK 54 + `expo start --go
  --no-dev`; nunca salvar checklist (salvar a saída de uma carga manda push para a equipe de Carga).
