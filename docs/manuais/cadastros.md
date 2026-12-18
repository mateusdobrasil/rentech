# Cadastros do sistema

## Visão geral

Os cadastros que vinham do P2S agora também podem ser feitos no próprio sistema: clientes e fornecedores, produtos, eventos e feiras, e o plano de contas (centros e sub-centros). Quem é vendedor passa a ser marcado na Ficha do RH.

As telas deste manual são do sistema real, em 23/11/2026, com cadastros fictícios (CLIENTE EXEMPLO e FUNCIONARIO EXEMPLO). Os formulários de produto e evento foram preenchidos só para a foto, sem salvar.

| Cadastro | Onde fica | Botão | Chave contra duplicado |
| --- | --- | --- | --- |
| Clientes e fornecedores | Comercial → Parceiros | + Novo cliente / fornecedor | CPF ou CNPJ |
| Produtos e equipamentos | Estoque → Produtos | + Novo produto | Código (categoria.subcategoria.sequência) ou nome |
| Categorias e subcategorias | Estoque → Produtos → aba Categorias | + Nova categoria / + Subcategoria | Número e nome dentro da categoria |
| Marcas | Estoque → Marcas | + Nova marca | Nome (sem acento, maiúsculas ou pontuação) |
| Eventos e feiras | Comercial → Eventos e Feiras | + Novo evento | Nome + data inicial |
| Locais de eventos | Comercial → Locais de Eventos | + Novo local | Nome + cidade |
| Centros e sub-centros | OP → Natureza & Classificação Financeira | + Centro / + Sub-centro | Código do centro ou do sub-centro |
| Vendedor, cliente e fornecedor do funcionário | RH → Ficha do Funcionário → Papéis comerciais | Marcar a caixa | CPF da ficha |

## Antes e depois da virada

O P2S continua oficial até a virada da chave. Por isso a regra muda conforme a fase:

> **Eventos e feiras já saíram dessa regra (16/12/2026):** o histórico todo foi importado, a sincronização de eventos com o P2S foi desligada e os eventos são criados e editados só aqui, mesmo os que vieram do P2S.
>
> **Clientes e fornecedores também (17/12/2026):** a página Parceiros não sincroniza mais com o P2S; todo cadastro é editado aqui, inclusive os que vieram de lá. Os colaboradores deixaram de vir do P2S: os dados ficam na Ficha do Funcionário (RH), e os que estavam no P2S foram importados lá como inativos.
>
> **Produtos também (17/12/2026):** Estoque → Produtos não sincroniza mais com o P2S (saiu o quadro Sincronizar via API e a rotina das 11h e 17h). Todo produto é editado aqui, inclusive os que vieram de lá, e as categorias e subcategorias ganharam cadastro próprio na aba **Categorias**. Produto novo cadastrado no P2S não chega mais: cadastre aqui.

- **Antes da virada:** já dá para cadastrar aqui. O cadastro nasce com origem **SISTEMA**. Se depois o mesmo cliente, produto ou evento for cadastrado no P2S, a sincronização **adota** o cadastro daqui (pela chave da tabela acima) em vez de criar outro. O cadastro mantém o mesmo número e passa a seguir o P2S.
- **Cadastros que vieram do P2S** ficam só para leitura enquanto o P2S for oficial. Altere no P2S; a mudança chega aqui na sincronização das 11h e das 17h. A exceção é a carteira do vendedor, que pode mudar sempre.
- **Depois que todas as empresas congelarem o P2S:** o sistema vira a origem de todos os cadastros. Tudo pode ser editado aqui e a sincronização de cadastros para.
- **Quando todas as empresas concluírem a virada:** a ligação com o P2S desliga de vez. Qualquer tentativa de falar com o P2S avisa "P2S desligado" e as rotinas automáticas do P2S deixam de rodar.

## Clientes e fornecedores

> O passo a passo completo, com o **Ramo / serviço** dos fornecedores (gráfica, engenharia, papelaria…), contatos e bloqueio, está no manual **Clientes e fornecedores (Parceiros)**.

**Onde fica:** Comercial → Parceiros, botão **+ Novo cliente / fornecedor**. Clicar num parceiro da lista abre o mesmo formulário para editar. O selo SISTEMA marca o cadastro feito aqui.

![Comercial → Parceiros: a lista com o botão + Novo cliente / fornecedor](img/cadastros/01-parceiros.png)

1. **Tipo:** Pessoa jurídica ou Pessoa física, e os papéis (cliente, fornecedor, transportadora).
2. **CNPJ ou CPF:** é a chave do cadastro. Se já existir um cadastro com o mesmo documento, o sistema não salva e mostra o nome e o código do que já existe.
3. **Buscar na Receita** (pessoa jurídica): preenche razão social, nome fantasia, endereço e telefone pelo CNPJ. Confira antes de salvar.
4. **Endereço principal:** ao digitar o CEP, logradouro, bairro, cidade e UF vêm sozinhos. É o endereço que sai na proposta, no contrato e na nota fiscal.
5. **Telefones e e-mails:** o e-mail principal (ou o de um contato) é com o que o cliente entra no Portal do Cliente.
6. **Contatos e outros endereços** (entrega, cobrança): botões **+ Contato** e **+ Endereço**.
7. **Situação:** Ativo ou Bloqueado. Bloquear pede o motivo.
![Novo cliente: os dados vieram da Receita pelo CNPJ e o endereço pelo CEP](img/cadastros/02-novo-cliente.png)

8. **Carteira do vendedor:** o vendedor responsável pelo cliente. O vendedor só vê e atende os clientes da carteira dele; sem carteira, o cliente entra na carteira de quem fizer a primeira ficha.

**CNPJ ou CPF repetido:** o sistema não salva e diz qual cadastro já usa o documento.

![CNPJ já cadastrado: o sistema recusa e mostra o cadastro existente](img/cadastros/03-duplicado.png)

## Produtos e equipamentos

**Onde fica:** Estoque → Produtos, aba **Produtos**, botão **+ Novo produto**. Todo produto pode ser editado, inclusive os que vieram do P2S (o rodapé do formulário mostra a origem).

- **Categoria e subcategoria:** escolha da lista. Só aparecem as ativas do cadastro; se faltar alguma, cadastre antes na aba **Categorias** (abaixo).
- **Código:** categoria.subcategoria.sequência (ex.: 11.02.0003). Deixe vazio para o sistema gerar o próximo da subcategoria.
- **Nome, unidade, marca e modelo:** o nome é a outra chave contra duplicado.
- **Para locação / Para venda**, e **Em desuso** (some das listas).
- **Controle:** Por quantidade (saldo) ou Por patrimônio (cada peça com número e QR).
- **Dias de preparo e de retorno:** prendem a agenda antes e depois da locação.
- **Valor de indenização:** é o que se cobra no extravio. O custo de reposição fica ao lado. Nos dois campos, digite só os números: os dois últimos são os centavos (`150000` vira 1.500,00).
- **Nota fiscal:** NCM, origem da mercadoria e peso.

![Novo produto: o código 01.01.0026 foi gerado pela subcategoria](img/cadastros/04-novo-produto.png)

Saldos, patrimônios e kits continuam em Estoque → Equipamentos de Locação; o preço, em Locações → Tabelas de Preço.

### Categorias e subcategorias

**Onde fica:** Estoque → Produtos, aba **Categorias**.

O número da categoria e o da subcategoria formam o código do produto: em **13.02.0004**, 13 é a categoria e 02 a subcategoria. Por isso o número **não muda** depois de criado; o nome pode mudar. As que vieram dos produtos do P2S entraram na carga inicial com o selo **P2S**; as cadastradas aqui ganham o selo **SISTEMA**.

1. Clique em **+ Nova categoria**. Escolha a empresa: o sistema sugere o próximo número livre dela (faixa **01–49 Rentech**, **50–90 Alfa Light**; "Sem empresa" para casos como 99 - DIVERSOS).
2. Digite só o nome (sem o número) e salve. Fica, por exemplo, **26 - DRONE**.
3. Na linha da categoria, clique em **+ Subcategoria**. O número sugerido é o próximo livre da categoria. Todo produto precisa de uma subcategoria.

| Ação | O que acontece |
| --- | --- |
| Clicar na categoria | Abre e fecha a lista das subcategorias, com o nº de produtos de cada uma |
| Editar | Muda o nome (e a empresa, na categoria). O nome novo é gravado em todos os produtos dela |
| Inativar / Reativar | A inativa sai da lista do cadastro de produto; os produtos dela não mudam e continuam salvando |
| 🗑 Excluir | Só aparece sem nenhum produto (e, na categoria, sem subcategoria): para corrigir um cadastro errado |

- **Número ou nome repetido** na mesma categoria não é aceito (o nome é comparado sem acento e pontuação).
- **Mostrar inativas** traz as inativas de volta para a lista.
- Estas categorias são as do código do produto. As categorias da tela Controle de Estoque (simulador e Expedição) são outro cadastro e não mudaram.

### Marcas

**Onde fica:** Estoque → Marcas, botão **+ Nova marca**.

As marcas têm cadastro próprio no sistema, sem depender do P2S. As que já estavam nos produtos entraram na carga inicial com o selo **P2S**; as cadastradas aqui ganham o selo **SISTEMA**.

1. Clique em **+ Nova marca** e digite o nome. Ele fica em maiúsculas.
2. Se já existir uma marca igual (mesmo sem acento ou pontuação), a janela avisa e não deixa cadastrar de novo.
3. Clique em **Cadastrar**. A marca passa a aparecer na lista do campo Marca em **+ Novo produto**.

- **Abrir uma marca** mostra os produtos dela. Lá ficam **Inativar marca** e **Reativar marca**: a inativa sai da lista do cadastro de produto, mas os produtos não mudam.
- **Marca digitada no produto** que ainda não existe entra sozinha no cadastro.
- **Marcas usadas em produtos sem cadastro** aparecem num aviso no topo da tela, com o botão **Cadastrar todas**.

### Três telas, três papéis

| Tela | Para que serve | Vale para reservar? |
| --- | --- | --- |
| Estoque → Produtos | O catálogo: o que se aluga ou vende, com código, categoria e dados da nota | É a lista que aparece no orçamento, na ficha e na OS |
| Estoque → Equipamentos de Locação | Quanto existe de cada produto, por quantidade ou por patrimônio | Sim: a disponibilidade da reserva sai daqui |
| Estoque → Controle de Estoque | Ficha técnica (peso, consumo, medidas), simulador de videowall e acessórios sugeridos na Expedição | Não |

Em **Equipamentos de Locação** a lista mostra **uma empresa por vez**: abre na Rentech e troca nos botões de empresa ao lado dos filtros. O total de unidades disponíveis e a coluna de saldo são só da empresa escolhida (não há mais a opção "Todas").

### Ligar o Controle de Estoque a Produtos

**Onde fica:** Estoque → Controle de Estoque, aba **🔗 Ligar a Produtos**.

Cada equipamento da ficha técnica deve apontar para o produto do catálogo. Assim o primeiro inventário parte de uma lista só, e a Expedição sugere os acessórios também para os itens que vêm da OS.

- **Sugestões:** cada equipamento mostra até 3 produtos de nome parecido, com a nota de semelhança. Verde (80% ou mais) costuma ser o mesmo item; confira os amarelos.
- **Ligar sugestões fortes:** liga de uma vez os que têm sugestão de 80% ou mais sem empate com a segunda.
- **Outro produto…:** escolha pelo código ou pelo nome.
- **＋ Criar produto:** cria o produto com o nome, a categoria e a subcategoria escolhidos e já liga. Só aparece para quem também acessa Estoque → Produtos.
- **Não é item de locação:** para o que não se aluga (cabo de configuração, material de uso interno).
- **Desfazer:** volta o item para pendente.

A "qtd antiga" é a contagem que existia no Controle de Estoque. Serve só de referência: a contagem que vale é a do inventário, em Equipamentos de Locação.

## Eventos e feiras

**Onde fica:** Comercial → Eventos e Feiras, botão **+ Novo evento**. Clicar num evento da lista abre para editar.

Desde 16/12/2026 os eventos são criados **só no sistema**. Não há mais sincronização com o P2S (nem botão, nem planilha, nem rotina das 11h e 17h), e todo evento pode ser editado, inclusive os que vieram do P2S.

- **Nome do evento** é obrigatório. Nome + data inicial não pode repetir.
- **Datas e horários (vão para a agenda operacional):** inauguração (data e hora), último dia do evento e desmontagem (data e hora). Inauguração e desmontagem são obrigatórias, inclusive para salvar um evento antigo que ainda não as tinha. Datas invertidas (último dia antes da inauguração) e desmontagem antes do fim do evento são recusadas.
- **Local do evento:** digite parte do nome, da cidade ou do bairro e escolha um local cadastrado. O quadro mostra endereço, contato e orientações de carga. **Editar** abre o cadastro do local; **Trocar** escolhe outro. Se o local ainda não existe, **+ Cadastrar local** abre o cadastro ali mesmo, e ao salvar ele já fica escolhido no evento.
- **Evento antigo com local sem cadastro:** a lista marca o local com um asterisco laranja. Ao abrir o evento aparece "Local antigo sem cadastro"; escolha o local cadastrado e salve.
- **Data final, montadora, promotor, tipo e responsável** completam o cadastro.
- **Status:** Futuro, Em Execução ou Finalizado segue as datas sozinho e é recalculado todo dia.

### Evento semelhante já cadastrado

Ao salvar, o sistema procura eventos parecidos, para não duplicar a programação da operação. Ele compara:

- **nome parecido**, ignorando acentos, artigos, ano e número da edição ("FEICON 2027" × "FEICON BATIMAT 2027");
- **mesmo local**, **mesmo promotor** e **mesma montadora**;
- **período sobreposto ou próximo** (até 7 dias de diferença), inclusive quando as datas de um dos cadastros estão **invertidas**.

Se achar, aparece o alerta **Evento semelhante já cadastrado**, com cada evento parecido e o motivo (mesmo nome, mesmo local, período sobreposto…):

- **Usar este cadastro** (recomendado): fecha o novo e abre o evento existente.
- **Criar novo mesmo assim:** exige explicar por que é outro evento (por exemplo, outra edição, outro pavilhão ou evento paralelo). O motivo fica no histórico.

### Confirmação das datas e dos horários

Ao cadastrar, ou ao mudar qualquer data ou horário, o sistema mostra o resumo (inauguração, período e desmontagem) com a pergunta:

> "Estas informações serão enviadas diretamente à agenda operacional e impactarão a programação logística. Confirma as datas e os horários informados?"

Só salva com **Sim, confirmo**. **Não, revisar** volta ao formulário. Na Agenda da operação, o cartão do evento mostra a inauguração e a desmontagem com hora. A OS que não informou a própria desmontagem passa a usar a desmontagem do evento.

### Quem cadastrou e quem alterou

No rodapé do evento aparecem quem o cadastrou, a última alteração e quem confirmou as datas. **Ver histórico de alterações** lista cada mudança: quem fez, quando, o valor anterior e o novo de cada campo, e o motivo quando havia evento semelhante. O histórico começou em 16/12/2026; cadastros anteriores aparecem como "não registrado".

![Novo evento / feira](img/cadastros/05-novo-evento.png)

O evento cadastrado aqui já aparece no orçamento da locação e na Expedição, que sugere endereço e datas pelas fichas do sistema.

## Locais de eventos

**Onde fica:** Comercial → Locais de Eventos (também pelo botão **Locais de Eventos** em Eventos e Feiras), botão **+ Novo local**. Clicar num local da lista abre para editar.

- **Nome do local** é obrigatório. O mesmo nome na mesma cidade não pode repetir.
- **Endereço:** ao digitar o CEP, logradouro, bairro, cidade e UF vêm sozinhos (ou pelo botão **Buscar**).
- **Contato no local, telefone, e-mail e site.**
- **Orientações de acesso e carga:** doca, portão de carga, horários de montagem e desmontagem, credenciamento, estacionamento de caminhão. Aparece no evento que usa o local.
- **Ativo:** local inativo some da busca dentro do evento, mas continua nos eventos que já o usam.
- **Excluir** só aparece para local sem nenhum evento. Com evento, inative.
- **Renomear** um local atualiza o nome em todos os eventos que o usam.

A lista começou com os **1.538 locais padrões de Eventos/Feiras do P2S**, importados uma vez em 16/12/2026 com nome e endereço. Na mesma carga, cada evento foi ligado ao local que tinha no P2S. Daqui em diante, os locais são cadastrados só aqui.

## Plano de contas: centros e sub-centros

**Onde fica:** OP → Natureza & Classificação Financeira, painel **Centros e sub-centros (plano de contas)**. Clique no título para abrir.

- **Novo centro:** número, nome e se é de Custo ou de Receita.
- **Novo sub-centro:** escolha o centro, informe o código (ex.: 6.4) e o nome.
- Cada sub-centro novo já vira uma **natureza da OP classificada**, pronta para usar na Ordem de Pagamento.

![OP → Natureza & Classificação Financeira: painel de centros e sub-centros aberto](img/cadastros/06-plano-contas.png)

Antes da virada, centros e sub-centros continuam vindo do P2S. Crie aqui só o que faltar no P2S.

## Vendedor, cliente e fornecedor na Ficha do RH

**Onde fica:** RH → Ficha do Funcionário, aba Essencial, painel **💼 Papéis comerciais** (abaixo de "Pode dirigir"). O painel aparece depois que a ficha é salva pela primeira vez. Cada marcação **grava na hora**, sem depender do botão Salvar.

![Ficha do RH com o painel Papéis comerciais: vendedor e cliente marcados](img/cadastros/07-ficha-rh.png)

Abaixo das caixas, o painel mostra o cadastro de vendedor ligado (número e origem) e o parceiro achado pelo CPF.

**Vendedor.** Marcar liga a ficha ao cadastro de vendedor: o que já existe no P2S (pelo CPF, ou pelo nome quando não há CPF) ou um novo, criado pelo sistema. Carteira, comissões e fichas usam esse cadastro.

Desde 17/12/2026 os vendedores são só os do sistema:

- **Vendedor ativo** é a ficha do RH **ativa** com **Vendedor** marcado. Só ele aparece para escolher na ficha de locação, na Carteira e no cadastro do cliente.
- **Histórico** é o vendedor que veio do P2S sem ficha no RH, ou cuja ficha foi desligada ou desmarcada. Ele continua com o nome nas fichas antigas, na Carteira, nas Comissões e nos Relatórios (com "(histórico)"), mas não recebe nada novo. Os clientes da carteira dele ficam com ele até a gestão passar para um vendedor ativo.
- **Usuário do sistema:** o vendedor de um usuário é a ficha do RH ligada a ele em Parâmetros → Permissões (campo "Colaborador vinculado"). Não há mais escolha separada de vendedor no acesso de Locação. Para alguém vender, ligue o usuário à ficha dele e marque Vendedor no RH.
- Desmarcar Vendedor não apaga o cadastro: ele vira histórico.
- Quando o P2S tem o mesmo CPF duas vezes (readmissão), vale o cadastro do vendedor, depois o ativo, depois o mais recente.

**Cliente e fornecedor.** O **CPF da ficha é a chave**, para nunca duplicar o cadastro.

- Sem um CPF válido salvo na ficha, as caixas ficam travadas.
- Se você mudou o CPF, salve a ficha antes de marcar.
- Se já existe um parceiro com aquele CPF, ele é usado. Se não existe, o sistema cria o cadastro com os dados da ficha (nome, endereço, celular e e-mail).
- Se o parceiro veio do P2S, enquanto o P2S for oficial a marcação de cliente ou fornecedor dele muda no P2S. O painel avisa.
- Desmarcar cliente não mexe em fornecedor, e vice-versa.

## Desligar e religar um colaborador

**Desligar:** a homologação da rescisão desliga a ficha sozinha (inativa e grava a data de desligamento). Também dá para preencher a **Data de Desligamento** na ficha. **Suspender**, sem data de desligamento, só tira a pessoa de atividade, sem desligar.

**Religar** (quem voltou a trabalhar na empresa):

1. Na ficha, clique em **Reativar**. Como a ficha tem data de desligamento, o sistema pede a **data da nova admissão**, que precisa ser depois do desligamento.
2. Clique em **Gravar Ficha**. O vínculo anterior (admissão, desligamento, cargo, contrato e salários) vai para o **🗂 Histórico de vínculos**; a ficha fica com a nova admissão e sem data de desligamento.

O **🗂 Histórico de vínculos** aparece na ficha, abaixo das datas de admissão e desligamento, só para leitura: cada vínculo anterior, quando foi religado e por quem.

Depois do religamento, Férias, 13º e Benefícios contam a partir da **nova admissão**. Os períodos de férias do vínculo antigo saem da lista, porque já foram acertados na rescisão.

## Dúvidas frequentes

**Cadastrei um cliente aqui e depois no P2S. Ficou duplicado?** Não. Na sincronização, o cadastro do P2S com o mesmo CPF/CNPJ adota o daqui: fica um só, com o mesmo código.

**O formulário não deixa editar o cliente.** Ele veio do P2S e o P2S ainda é oficial. Altere lá; a carteira do vendedor dá para mudar aqui.

**O vendedor não aparece na carteira nem nas comissões.** Confira na Ficha do RH se a caixa Vendedor está marcada e se o funcionário está ativo.

**As caixas de cliente e fornecedor estão travadas na Ficha do RH.** Falta CPF válido na ficha. Preencha, salve e marque de novo.

**Por que o centro que criei não aparece na OP?** A OP usa a natureza. Use a natureza criada junto com o sub-centro: ela leva o nome do centro e do sub-centro (ex.: "EQUIPAMENTOS — 6.4 TELEVISORES").
