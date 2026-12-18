## Visão geral

Uma locação passa por cinco telas: a Ficha de Reserva (a OS), a Ficha de Locação (saídas e devoluções), o Faturamento (Nota de Débito), os Títulos a Receber e o Caixa. Cada tela é de uma área: Comercial, Operação e Financeiro.

![Ciclo da locação: 8 etapas em 3 áreas](img/locacao/ciclo.png)

A reserva é o ponto de virada: só ela prende equipamento na agenda e libera a Operação. Orçamento perdido ou cancelado sai do fluxo antes dela; avaria e extravio da devolução viram ocorrências, com cobrança do cliente ou apuração do RH.

As telas deste manual são do sistema real. Elas mostram um ciclo de exemplo feito em 16/12/2026 com um cliente fictício. Esse ciclo é ensaio e é cancelado em seguida pelo "Limpar o ensaio".

**Campos de valor em reais:** na OS, na tabela de preço, na sublocação, no faturamento, nos títulos, no Caixa, nas avarias e nas notas fiscais, digite só os números. Os dois últimos são sempre os centavos: `150000` vira 1.500,00 e `5` vira 0,05. O ponto do milhar e a vírgula entram sozinhos, letras são ignoradas e o Backspace tira o último dígito. No saldo inicial de uma conta do Caixa, comece com `-` para um saldo negativo.

| Etapa | Quem faz | Onde fica | O que muda |
| --- | --- | --- | --- |
| 1. Cliente | Comercial | Comercial → Parceiros e Carteira | Cliente é um parceiro do cadastro (novo pelo sistema ou vindo do P2S); a carteira define o vendedor |
| 2. Pedido e orçamento | Comercial | Locações → Orçamentos e Reservas | Ficha nasce como Orçamento, com preço pela tabela |
| 3. Aprovação e reserva | Comercial | Mesma ficha → Aprovar e reservar | Equipamentos ficam reservados na agenda |
| 4. Saída do material | Operação | Locações → Fichas de Locação (ou Expedição) | Ficha de Locação FL-xxxxx/A; OS assinada na tela |
| 5. Retorno | Operação | Mesma Ficha de Locação → Devolução | Falta vira extravio e ocorrência do cliente |
| 6. Faturamento | Financeiro | Financeiro → Faturamento | OS finalizada vira Nota de Débito e parcelas |
| 7. Cobrança e recebimento | Financeiro | Financeiro → Títulos a Receber e Caixa | Baixa do título entra no extrato da conta |

A ficha muda de status sozinha conforme a operação anda: Orçamento → Enviado → Aprovado → Reservada → Em locação → Finalizada. Perdido e Cancelada encerram o orçamento sem locação.

## 1. Cliente

O cliente da ficha é um parceiro do cadastro. Ele pode ser cadastrado aqui ou vir do P2S.

**Onde fica:** Comercial → Parceiros. A busca aceita nome, CNPJ, CPF ou cidade.

**Cliente novo:** botão **+ Novo cliente / fornecedor**. O CNPJ ou CPF é a chave: o sistema não deixa cadastrar o mesmo documento duas vezes. **Buscar na Receita** preenche os dados pelo CNPJ, e o CEP preenche o endereço. O passo a passo está no manual Cadastros do sistema.

**Cliente do P2S:** enquanto o P2S for oficial, o cadastro que veio de lá é só leitura aqui (altere no P2S). A sincronização roda às 11h e às 17h; para não esperar, use **Sincronizar agora**. Se o mesmo CPF/CNPJ for cadastrado nos dois lugares, a sincronização junta num cadastro só.

**Funcionário como cliente:** marque Cliente no painel Papéis comerciais da Ficha do RH. O CPF da ficha é a chave.

**O que conferir antes do orçamento:**

- **Razão social e CNPJ/CPF:** saem na proposta, no contrato e na Nota de Débito.
- **Endereço:** cidade e UF aparecem na ficha; a UF decide se a nota fiscal precisa de MDF-e (saída de SP).
- **E-mail:** é com ele que o cliente entra no Portal do Cliente.

**Carteira do vendedor:** cada cliente pode ter um vendedor responsável (Comercial → Carteira, ou no próprio cadastro do cliente). Quem é vendedor é marcado na Ficha do RH (painel Papéis comerciais). O vendedor só vê e atende os clientes da carteira dele. Um cliente sem carteira entra na carteira do vendedor da primeira ficha salva.

**Portal do Cliente:** o cliente entra em /cliente com o e-mail do cadastro e um código de 6 dígitos, que chega por e-mail e vale 10 minutos. Lá ele vê propostas, reservas e histórico, e pode pedir orçamento (próxima seção).

## 2. Pedido, orçamento e reserva

Todo pedido vira uma Ficha de Reserva (FR), que é a OS da locação. Ela nasce como Orçamento e só prende equipamento na agenda depois de **Aprovar e reservar**.

**Onde fica:** Locações → Orçamentos e Reservas.

**A lista:** escolha a situação na primeira caixa (Todas as fichas, Orçamentos abertos, Reservadas, Em locação, Finalizadas, Perdidas / canceladas) e use os filtros de datas do evento e de empresa. A empresa é escolhida na lista ao lado das datas, uma por vez, e a Rentech vem selecionada. Fichas do P2S e criadas aqui aparecem juntas (as do P2S com o selo P2S). A coluna **Estande / endereço** mostra o estande ou endereço da ficha e, embaixo, o local de entrega. Nas fichas do P2S, o estande vem do campo adicional 3 da ficha de lá (na API, "TextoSeguro"); a importação traz esse campo, e as fichas com evento terminando de 2024 em diante foram preenchidas em 18/12/2026. Antes de 2024 o P2S usava esse campo para outras coisas, por isso as fichas mais antigas ficam sem estande. A lista vem da ficha **mais recente para a mais antiga**, pela data de emissão (no P2S, a data de cadastro de lá), que aparece embaixo do número da ficha. Mostra 300 fichas por vez; **Mostrar mais** traz as próximas. Há duas buscas: **🔍 Buscar cliente** (nome ou razão social) e **🔍 Buscar evento** (nome do evento). Preenchidas as duas, a lista traz só as fichas daquele cliente naquele evento. Com busca, a lista procura em todas as situações. O rodapé mostra quantas fichas há no filtro e a soma das exibidas.

### Como o pedido chega

- **Pelo Portal do Cliente:** o cliente preenche evento, local, datas e o que precisa, e clica em Enviar pedido de orçamento. Na lista de fichas aparece a faixa verde "pedido(s) de orçamento do Portal do Cliente". Em **Ver pedidos**, escolha a empresa e clique em **Converter em orçamento**. A ficha já nasce com cliente, contato, local e datas, e o texto do pedido fica nas Observações internas.
- **Por telefone, e-mail ou WhatsApp:** clique em **+ Novo orçamento** e preencha tudo à mão.

![Portal do Cliente: formulário Pedir orçamento preenchido](img/locacao/03-portal-pedido.png)

![Lista de fichas: Pedidos do Portal do Cliente com o botão Converter em orçamento](img/locacao/06-pedidos-portal.png)

![Orçamento FR-111012 criado a partir do pedido do portal](img/locacao/07-orcamento-do-pedido.png)

### Tabelas de preço

**Onde fica:** Locações → Tabelas de Preço. Abra uma tabela para ver e editar a grade: uma coluna por faixa de dias, mais diária extra, mensal e indenização.

- **Reajustar preços:** aplica um percentual em todos os preços da tabela aberta de uma vez (faixas, diária extra e mensal).
  - Aceita decimal e negativo: -5 reduz 5%.
  - O arredondamento pode ser em centavos ou em real inteiro.
  - Antes de aplicar, a tela mostra a prévia de antes → depois.
  - O reajuste fica anotado nas observações da tabela.
  - Orçamentos e fichas já lançados não mudam.
- **Exportar Excel:** baixa a tabela aberta em duas abas.
  - **Preços:** código, produto, categoria, unidade, R$/dia de cada faixa, diária extra, mensal, indenização e em desuso.
  - **Tabela:** nome, tipo, empresa, vigência e situação.
- **Cuidados:** salve a grade antes de reajustar, porque com alteração não salva o reajuste não abre. Numa tabela importada do P2S, uma nova importação substitui o reajuste.

### Montar o orçamento

1. **Cliente e evento:** cliente (obrigatório; a busca acha pelo nome fantasia, razão social, CNPJ ou CPF com ou sem pontuação, código do cliente, e-mail ou telefone, e aceita várias palavras em qualquer ordem, como "events gl". Os resultados vêm por relevância: primeiro o nome fantasia igual ou que começa com o que foi digitado, depois a palavra inteira no nome e por último a palavra dentro de outra; assim "informa" traz a INFORMA MARKETS antes de todo "INFORMATICA"), evento ou feira (opcional; evento novo é cadastrado em Comercial → Eventos e Feiras, botão + Novo evento), contato, telefone, e-mail, local de entrega e estande.
2. **Comercial:** empresa (Rentech ou Alfa Light), modalidade, vendedor da comissão, validade, condição e forma de pagamento.
   - **Por diária:** preço pelas faixas de dias da tabela.
   - **Período fechado:** a tabela sugere e o vendedor ajusta o valor do evento.
   - **Mensal:** valor mensal da tabela vezes os meses (cada 30 dias ou fração).
3. **Datas:** o quadro vem em três grupos: **🚚 Ida** (saída e montagem), **📅 Evento** (início, fim e dias cobrados) e **↩ Volta** (desmontagem e retorno). Início e fim do evento são obrigatórios e definem os dias cobrados. Ida e Volta não entram no preço, mas prendem a agenda, junto com os dias de preparo e de retorno de cada equipamento. Embaixo de cada data aparece o dia da semana; se a ordem estiver errada (por exemplo, montagem depois do início), o aviso em vermelho aparece na hora, antes de salvar. A última linha mostra o período em que a agenda fica presa.
4. **Equipamentos:** busque por nome, código ou categoria (kits também). O preço vem da tabela e a ficha mostra a conta, por exemplo "2 × R$ 150,00 + 1 × R$ 150,00 (diária da faixa)". Quantidade, valor e desconto podem ser editados em cada linha.
5. **Serviços e extras:** **+ Serviço**, **+ Frete** ou **+ Outro**, com descrição e valor.
6. **Verificar disponibilidade:** a tabela mostra, por equipamento, o período na agenda, quanto precisa, o estoque, o já reservado, o livre e a falta.
7. **Salvar.** O total aparece no rodapé dos itens, com desconto geral opcional.

Desconto acima do limite do usuário trava a ficha até alguém com alçada clicar em **Aprovar desconto**.

### Várias salas ou estandes no mesmo orçamento

Evento corporativo com várias salas ou feira com vários estandes cabe num orçamento só, com os itens separados por local.

1. Na ficha, clique em **+ Local (sala / estande)**. Cada local vira um bloco com nome, responsável no local e observações (andar, acesso, horário de montagem).
2. Em cada bloco, busque os equipamentos e use **+ Serviço**, **+ Frete** ou **+ Outro**; o item entra naquele local. O mesmo equipamento pode estar em vários locais, e a disponibilidade soma tudo.
3. Para trocar um item de local, use a caixa de seleção embaixo da descrição. Item sem local fica em **Geral**.
4. Nos botões do bloco: **▲ ▼** mudam a ordem dos locais, **Duplicar** cria outro local com os mesmos itens (útil para estandes iguais) e **Remover** apaga o local; os itens dele passam para Geral.

Cada bloco mostra o subtotal do local. A separação aparece em todo o caminho:

- **Proposta:** itens agrupados por local, com o subtotal de cada um.
- **Contrato:** objetos e extras agrupados por local e o valor de cada local.
- **Ficha de Locação e OS de saída/devolução:** uma tabela por local, com o responsável.
- **Expedição:** ao importar as OS, cada item traz o local; no checklist, **Agrupar por: Local** monta a lista sala por sala, e a conferência baixa primeiro o item do mesmo local na FL. **Unificar duplicados** não junta itens de locais diferentes.
- **Nota de Débito:** uma faixa por local com o subtotal.
- **Portal do Cliente:** o nome do local aparece acima de cada item.

### Evento corporativo: checklist obrigatório

Ao criar um orçamento, o sistema pergunta: **É um evento corporativo?** A resposta é obrigatória para salvar e fica no quadro **🏢 Evento corporativo**, logo abaixo das datas. Dá para mudar a resposta enquanto a ficha está em orçamento.

Se for corporativo, o quadro abre um checklist com oito itens, **todos obrigatórios para aprovar e reservar**:

1. **ART do engenheiro elétrico e do estrutural:** quem providencia (Rentech, Cliente, Montadora, Terceiro ou Não se aplica) e o nome ou CREA.
2. **Responsabilidade pela estrutura:** quem é; se for Montadora ou Terceiro, o nome.
3. **Responsabilidade pelo acabamento:** o mesmo da estrutura.
4. **Quantidade mínima de técnicos.**
5. **Estacionamento e local de descarga:** onde estacionar, doca, horários e regras do local.
6. **Necessidade de carregadores:** sim ou não; se sim, quantos.
7. **Horário de inauguração:** data e hora.
8. **Testes prévios e cobrança:** sim ou não; se sim, a data e se é cobrado (com o valor), cortesia ou incluso.

Cada item tem uma observação livre. O quadro mostra quantos itens faltam. Enquanto faltar algum, **Aprovar e reservar** é recusado e a tela leva até o quadro. Depois de reservada, o checklist não pode ficar incompleto.

As informações aparecem também:

- **Na proposta e no contrato:** um bloco "Evento corporativo — responsabilidades".
- **Na OS (PDF):** um quadro "Evento corporativo" para a equipe de campo.
- **Na Expedição:** ao abrir o checklist do evento, um quadro com técnicos, carregadores, descarga, inauguração e testes.
- **Na Agenda da operação (TV):** o selo **🏢 Corporativo** com o horário da inauguração.

Duplicar uma ficha corporativa copia o checklist, mas apaga a data e a hora da inauguração e a data dos testes, que mudam de um evento para outro. Depois de reservada como corporativa, a resposta Sim/Não só muda desfazendo a reserva. Fichas que vêm do P2S não têm o quadro.

### Proposta e aprovação

- **Baixar PDF:** a proposta com itens, valores e condições; **Valor por item** decide se os preços aparecem linha a linha.
- **Enviar proposta:** manda para o cliente assinar pela Autentique. Quando ele assina, a ficha é aprovada e reservada sozinha. Se faltar a forma de pagamento (ou o checklist do evento corporativo), ela é aprovada mas não reserva; o histórico diz o que falta.
- **Marcar como enviado:** use quando a proposta foi por outro meio.
- **Aprovar e reservar:** exige a **condição** e a **forma de pagamento** (quadro Comercial), porque sem elas não dá para faturar. O sistema pede confirmação e reserva tudo para o período. Se faltar qualquer item, nada é reservado e aparece a lista de faltas. Depois de reservada, as duas podem ser trocadas, mas não apagadas.
- **Condição de pagamento:** é escolhida numa lista cadastrada pelo Financeiro em **Financeiro → Parâmetros do Financeiro → Condições de Pagamento** (por exemplo, "À vista" ou "50% na aprovação + 50% no fim do evento"). Embaixo do campo aparece como ela se divide. Cada condição tem as parcelas em % do valor e o prazo em dias, contado da emissão da fatura, do início ou do fim do evento, ou da devolução. Condição desativada some da lista, mas continua valendo nas fichas que já a usam.
- **Perdido** e **Cancelar** pedem o motivo. **Voltar a orçamento**, **Duplicar** e **Excluir** completam os botões; Excluir só aparece em ficha Orçamento, Enviado, Perdido ou Cancelada (ficha que teve movimento deve ser cancelada, não excluída).

### Depois de reservada

A ficha fica só com **Desfazer reserva**, **Cancelar** e **Duplicar** no topo, e ganha quatro blocos:

| Bloco | Para que serve |
| --- | --- |
| Contrato de locação | Baixar contrato ou Enviar contrato para assinatura (cliente e representante da locadora, pela Autentique) |
| Ficha de Locação | Abrir ficha de locação para a saída; Prorrogar o período |
| Sublocação | Pedir a parceiros o que falta no estoque |
| Faturamento | Faturar (Nota de Débito) ou Só gerar títulos |

![FR-111012 reservada: itens, totais, proposta, contrato, ficha de locação, sublocação, faturamento e histórico](img/locacao/13-reservada.png)

O Histórico, no pé da ficha, registra cada passo com data, hora e usuário.

## 3. Disponibilidade, agenda e sublocação

A agenda mostra, dia a dia, quanto sobra livre de cada equipamento. Ela soma as fichas aprovadas ou em locação importadas do P2S e as fichas reservadas aqui, com os dias de preparo e de retorno de cada produto.

**Onde fica:** Locações → Agenda de Disponibilidade.

- **Filtros:** empresa (Rentech ou Alfa Light), data inicial com ◀ ▶ e Hoje, período de 14, 30, 60 ou 90 dias, busca por equipamento, categoria, Só reservados e Só com falta.
- **Célula:** o número é o que sobra livre no dia. A cor sobe de "pouco uso" para 40%+, 75%+, esgotado (0) e falta (vermelho, negativo). Célula vazia é dia sem reserva.
- **Detalhe:** passe o mouse ou clique na célula para ver as fichas daquele dia, por exemplo "09/02/2027: 2 reservado(s) de 14 — 12 livre(s)".
- **Cartões do topo:** equipamentos com falta, equipamentos reservados, fichas no período e a hora da última importação do P2S (automática às 11h e às 17h).

![Agenda de disponibilidade filtrada na caixa de som, de 01 a 14/02/2027](img/locacao/15-agenda-item.png)

No exemplo, a ficha reservou 2 caixas de som de 09/02 a 13/02/2027, e a agenda mostra 12 livres de 14 nesses dias.

**Quando o equipamento fica livre de novo:** pela **data de retorno informada** na ficha (ou a desmontagem, ou o fim do evento), mais os dias de retorno do produto. Não é preciso esperar a baixa da devolução: se a ficha diz que o material volta dia 20, ele já aparece livre para reservas a partir daí.

**Material atrasado:** passou o retorno e não houve baixa, o equipamento **segue preso até a baixa**, também nas datas futuras, e aparece na agenda como "até a baixa (atrasado)" e na Agenda da operação como retirada **Atrasada**. Ele volta a ficar livre com a devolução registrada (aqui ou no P2S), com um novo retorno informado em **✏️ Alterar montagem, desmontagem e retorno**, ou com a prorrogação da locação.

### Quando falta equipamento

A falta aparece em três lugares: no Verificar disponibilidade da ficha, na lista de faltas do Aprovar e reservar e em vermelho na agenda. Para cobrir, use a sublocação.

**Onde fica:** Locações → Sublocação, ou o botão **Sublocar o que falta** dentro da ficha.

- A sublocação registra o parceiro, os equipamentos, o período, o custo, a entrada (veio do parceiro) e a devolução (voltou para ele). A situação vai de Solicitada a Confirmada e fica Encerrada quando tudo foi devolvido.
- Confirmada pelo parceiro, a quantidade sublocada deixa de pesar no nosso estoque e a ficha pode ser reservada.
- **Toda sublocação é vinculada a uma OS.** Quem cadastra é a vendedora responsável pela OS; a vendedora com carteira só encontra as OS dos clientes dela. Não existe mais sublocação avulsa.
- A tela também mostra a margem da OS (receita do item × custo da sublocação). Os cartões mostram o que está com a gente agora e o que falta pagar fora de OP.

#### Pagamento ao parceiro: preenchimento obrigatório

Ao cadastrar, a vendedora informa o que foi negociado com o fornecedor. Sem esses dados a sublocação não é salva:

- **Condição negociada** (texto, por exemplo "30 dias após a devolução").
- **Forma de pagamento:** PIX (tipo e chave), Transferência (banco, agência e conta) ou Boleto (o boleto vem com a cobrança do fornecedor).
- **Signatário do recibo:** CPF e celular de quem assina pelo fornecedor.
- **Vencimentos:** uma ou mais parcelas, com data e valor. A soma tem que fechar com o custo (equipamentos + frete). O botão **Dividir o custo em 1–4×** monta as parcelas.

Ao escolher o fornecedor, os dados de pagamento vêm preenchidos da última sublocação ou OP dele. Confira antes de salvar.

**Vencimento × recebimento da OS:** o fornecedor deve vencer **depois** da previsão de recebimento da OS mais a margem de segurança. A previsão é a **primeira parcela** do cliente: o 1º título da OS ou, sem título, a condição de pagamento da OS. A margem fica em **Financeiro → Parâmetros do Financeiro → 🤝 Sublocação** (padrão 10 dias). Parcela que vence antes aparece em vermelho no formulário; a sublocação pode ser salva mesmo assim, depois de confirmar, e a OP chega ao Financeiro com o selo **⚠ Vence antes do recebimento**.

#### OP automática e conferência pelo Financeiro

1. **Parceiro confirmou** (ou a sublocação já nasce confirmada): o sistema gera sozinho **uma OP por vencimento**, com o fornecedor, a forma de pagamento, os valores e a OS. A vendedora não precisa abrir a OP.
2. A OP fica **📨 Aguardando cobrança** em Financeiro → OPs. Nesse estado ela não pode ser baixada e não entra no lote de pagamento.
3. Quando a cobrança formal do fornecedor chega, o Financeiro confere valores, vencimentos e condição e clica em **📨 Cobrança conferida** (pode escrever uma observação). A OP passa a **✔ Cobrança conferida** e segue o fluxo normal: lote, pagamento e baixa.
4. **Divergência:** o Financeiro **reprova** a OP com o motivo (obrigatório em OP de sublocação). A sublocação volta **↩ para correção**: a vendedora recebe o aviso (push, WhatsApp e e-mail, pela automação "Sublocação devolvida para correção"), vê o motivo no topo da sublocação e clica em **✏️ Corrigir**. Ao salvar a correção, uma OP nova é gerada e volta para o Financeiro.
5. Depois que a OP existe, a sublocação só muda pela correção: o botão Editar fica bloqueado até o Financeiro reprovar. Se já houve entrada do parceiro, a correção muda só valores, pagamento e datas, não os equipamentos.
6. Custo que aparece depois (por exemplo, avaria cobrada pelo parceiro) entra pelo botão **💳 OP complementar**, que também nasce aguardando a cobrança.

A sublocação mostra a situação no Financeiro (sem OP, aguardando cobrança, devolvida para correção, conferida, paga), os dados de pagamento, os vencimentos, as OPs com os selos e o **Histórico** com criação, confirmação, OPs geradas, conferências, reprovações e correções, com data e usuário. A lista de sublocações e o painel 🤝 Sublocação da OS mostram a mesma situação.
- **Comissão:** ficha com sublocação comissiona sobre o valor cobrado menos o custo da sublocação (equipamentos + frete + avaria cobrada pelo parceiro, mesmo antes de a OP ser paga). O custo é abatido proporcionalmente em cada recebimento. Em Comercial → Comissões a ficha aparece com o selo 🤝 sublocação.
- A aba Ranking de parceiros e produtos mostra com quem e o que mais se subloca.

## 4. Saída do material

A saída é registrada na Ficha de Locação (FL), que nasce da OS reservada com o número da OS mais uma letra: FL-111012/A. Cada saída gera uma OS de saída assinada pelo cliente na tela.

**Onde fica:** na OS, bloco Ficha de Locação → **Abrir ficha de locação**. Depois, em Locações → Fichas de Locação.

### Aviso para a Expedição

Quando a OS é aprovada e reservada, a equipe recebe um push no app ("Nova OS para separar") e a OS entra no painel **OS para separar** da Expedição. Ela sai do painel quando um checklist importa os itens dela. A conferência do checklist registra a saída e o retorno na FL sozinha. O botão **OS para separação** da FL imprime a lista para separar.

### Periféricos e acessórios adicionados no checklist

Periférico ou acessório que não está na OS (cabo, suporte, controle…) pode ir na FL e no comprovante, só para controle de saída e retorno, sem valor. Para isso, ele precisa ser vinculado à OS quando é adicionado ao checklist.

1. No checklist da Expedição, importe os itens da OS (**📦 Importar das OS's**).
2. Adicione o periférico por **+ Item → Do Catálogo**, ou marque-o na janela **Acessórios Sugeridos**.
3. Em **Vincular à OS (ficha de locação)**, confira a OS. Se o checklist tem uma OS só, ela já vem marcada; nos acessórios sugeridos depois da importação, vem a OS dos itens importados. Com várias OS, escolha a certa.
4. Marque a saída conferida e salve o checklist. O periférico entra na FL daquela OS com o selo **Extra** e sai na OS de saída e na de devolução. O aviso da gravação diz "não está na OS — registrado como extra (controle de saída e retorno, sem valor)".

| O que foi adicionado | Onde aparece |
| --- | --- |
| Do Catálogo, vinculado à OS, com produto ligado | Checklist, FL (Extra) e OS de saída e de devolução |
| Vinculado a "Nenhuma — só neste checklist" | Só no checklist impresso |
| Item Livre (digitado à mão) | Só no checklist impresso: não tem produto |
| Equipamento sem produto ligado | Só no checklist impresso. A janela avisa; ligue o produto em Estoque → Controle de Estoque → Ligar a Produtos |

- **Sem cobrança:** o faturamento sai da OS, então o extra não gera aluguel.
- **Se não voltar:** ao finalizar o checklist, vira extravio e ocorrência do cliente, como qualquer item da FL. Deixar de cobrar passa pela aprovação da gestão.
- **NF-e de remessa:** o periférico que saiu entra na sugestão de itens, pelo valor do bem.

### Registrar a saída pela ficha

1. Clique em **Registrar saída**.
2. Confira a data. Ela vai até hoje, nunca no futuro.
3. Clique em **Preencher tudo que está pendente**, ou digite a quantidade de cada item. Item controlado por patrimônio pede a leitura do QR da etiqueta (ou o número digitado).
4. Escreva uma observação, se precisar, e clique em **Registrar e colher assinatura**.
5. Entregue o celular ou tablet ao responsável do cliente. Ele confere a OS (Ver a OS antes de assinar), digita nome e documento (opcional) e assina na tela.
6. **Salvar e baixar OS** grava a assinatura e baixa o PDF. **Assinar depois** deixa a OS sem assinatura para colher mais tarde.

![Registrar saída: data, leitura de QR, quantidades e observações](img/locacao/18-registrar-saida.png)

![Assinatura de quem recebeu, colhida na tela](img/locacao/19-assinatura-saida.png)

### O que a FL mostra

- **Topo:** cliente e CNPJ, evento e local, período com montagem e desmontagem, saída e devolução, contato e vendedor, e as fichas desta OS (/A, /B…).
- **Equipamentos:** previsto, saiu, voltou, extraviado, com o cliente e a sair.
- **OS e comprovantes:** cada OS de saída ou devolução, com data, usuário, observação, quem assinou e o PDF.
- **Movimentações:** cada linha de saída e entrada, com patrimônio quando houver.

![FL-111012/A em locação, com a OS de saída assinada](img/locacao/20-ficha-locacao-com-saida.png)

No exemplo, a saída de 2 microfones e 2 caixas foi registrada em 16/12/2026 e assinada por "Ana Exemplo"; a OS passou para **Em locação**.

### Durante a locação

- **Troca:** peça com defeito volta e outra sai, com motivo e gravidade da avaria.
- **Prorrogar** e **Complemento** ficam com o Comercial, na OS, porque mudam o valor. O complemento abre uma nova FL (/B).
- **NF-e de remessa:** abre Fiscal → Notas Fiscais já preenchido com a FL. Se o destino for fora de SP, a nota pede MDF-e.

## 5. Retorno do material

O retorno é registrado na mesma Ficha de Locação, em **Registrar devolução**. Quando tudo volta e o retorno é encerrado, a FL e a OS ficam Finalizadas e a OS entra na fila do faturamento.

### Registrar a devolução

1. Clique em **Registrar devolução** e confira a data.
2. Clique em **Preencher tudo que está com o cliente**, ou digite o que voltou de cada item. Patrimônio é lido pelo QR.
3. Se algo voltou com problema, clique em **⚠ avaria** na linha do item e preencha:
   - quantidade (ou a peça, quando é patrimônio);
   - gravidade: Leve, Média, Grave ou Perda total;
   - o que aconteceu;
   - responsabilidade: cliente, operacional (equipe) ou apurar pelo RH;
   - **abrir OS de manutenção**, que tira a peça do estoque até o conserto.
4. Marque **Devolução final — encerrar o retorno** quando não houver mais nada para voltar.
5. Clique em **Registrar e colher assinatura**. Quem entregou assina na tela, como na saída.

![Registrar devolução com avaria em um microfone e devolução final marcada](img/locacao/21-registrar-devolucao.png)

**Cuidado com a devolução final:** o que não voltou vira extravio, sai do estoque e abre uma ocorrência do cliente. Comercial e Financeiro definem a cobrança; cancelar só com aprovação da gestão.

No exemplo, voltaram as 2 caixas e os 2 microfones, um deles com o cabo com mau contato (avaria Média, cobrar do cliente, OS de manutenção aberta). A FL-111012/A ficou Finalizada, a OS FR-111012 também, e a avaria recebeu o número 21.

![FL-111012/A finalizada: tudo voltou, duas OS assinadas e as movimentações](img/locacao/23-ficha-locacao-finalizada.png)

### Avarias, extravios e ocorrências

**Onde fica:** Estoque → Avarias e Manutenção, abas **OS de manutenção** e **Ocorrências**. Comercial e RH também têm um cartão no hub que abre a mesma tela.

Toda avaria ou extravio vira uma **ocorrência**, acompanhada até ser resolvida. Ela nasce do retorno da FL, da conferência da Expedição, da sublocação ou do botão **Registrar avaria / extravio**. Quem registra diz de quem é a responsabilidade:

| Responsabilidade | O que acontece |
| --- | --- |
| Cliente | Comercial e Financeiro recebem o aviso para definir a cobrança |
| Operacional (equipe) | Vai para a apuração do RH, com ou sem os funcionários já indicados |
| Não sei — apurar | Vai para a apuração do RH |

O extravio da devolução final nasce como ocorrência do cliente, com o valor de indenização do produto como sugestão. O título não é mais gerado na hora.

**Cobrança do cliente**

1. Abra a ocorrência e preencha **valor total**, **parcelas** (até 24), **1º vencimento** e o **intervalo** entre parcelas.
2. Na avaria, diga **quem faz o conserto**: a locadora, uma assistência ou o próprio cliente.
3. Clique em **Definir condições e enviar ao Financeiro**.
4. O Financeiro clica em **Formalizar cobrança**, na ocorrência ou no quadro **Ocorrências a formalizar** de Títulos a Receber. Saem os títulos, um por parcela.
5. Com todas as parcelas pagas, a ocorrência fica **Resolvida** sozinha.

**Suspender ou cancelar a cobrança:** a vendedora (ou o Financeiro) clica em **Pedir suspensão** ou **Pedir cancelamento** e escreve a justificativa. Só Administrador ou Diretoria aprovam ou rejeitam. Cancelamento aprovado cancela os títulos em aberto e baixa o boleto no Itaú, se houver. Cobrança suspensa volta com **Retomar cobrança**.

Se o Financeiro cancelar um título em Títulos a Receber (para reemitir, por exemplo), a ocorrência volta para "a formalizar". Deixar de cobrar continua exigindo o pedido aprovado.

**Apuração do RH (operacional)**

1. O RH informa o **prejuízo total** e a **conclusão da apuração**.
2. Inclui os funcionários responsáveis e define, para cada um, a **parte**, o **abatimento** (o que a empresa absorve), as **parcelas** e o **mês do 1º desconto**. **Dividir igualmente** reparte o valor.
3. Clica em **Salvar apuração**.
4. Para cada funcionário, clica em **Enviar para assinatura**. O termo de ciência e autorização de desconto (CLT art. 462 §1º) vai pela Autentique, no WhatsApp ou e-mail da Ficha do Funcionário. **Ver termo** mostra o PDF antes; **Teste** cria na sandbox, sem envio e sem desconto.
5. Assinado o termo, o desconto parcelado entra sozinho em Bônus e Descontos do holerite. Se falhar, use **Lançar desconto**.
6. Depois da última parcela, a ocorrência fica **Resolvida**.

Funcionário que recusa o termo não tem desconto lançado; o RH trata o caso. Se ninguém responde pela ocorrência (desgaste, caso fortuito), o RH usa **Encerrar sem responsável**, com justificativa. Tirar a responsabilidade do cliente só a gestão pode.

**Filtros da aba Ocorrências:** em aberto, triagem (sem responsável definido), cobrança a definir, a formalizar, RH, aguardando a gestão, suspensas e encerradas. Quem é do RH, Financeiro ou Comercial entra direto no filtro da sua pendência.

**Histórico:** cada ocorrência guarda registro, responsabilidade, condições, pedidos e decisões, termos, descontos e pagamentos, com data e usuário.

**Avisos:** quatro cards em Parâmetros → Agendamentos (cobrança do cliente, a formalizar, apuração do RH, aprovação da gestão), por WhatsApp e e-mail, com o link da ocorrência.

- **OS de manutenção:** acompanha o conserto. Enquanto está aberta, a peça não conta como disponível na agenda. Só Estoque e Operacional abrem e mexem nas OS.
- **Registrar avaria / extravio** e **+ Abrir OS** servem para casos fora de uma devolução.


## 6. Faturamento

A OS é faturada depois da devolução, numa Nota de Débito com tudo junto: equipamentos, serviços, frete e prorrogações. A nota gera as parcelas em Títulos a Receber.

**Onde fica:** Financeiro → Faturamento. Também dá para começar pela OS, no bloco Faturamento.

### A fila "A faturar"

- Mostra as OS finalizadas que ainda têm saldo: OS, cliente e evento, período, data da devolução, total, já cobrado e a faturar.
- O saldo é o total da OS mais as prorrogações, menos os títulos já gerados para ela.
- **Incluir OS ainda em locação (antecipar)** traz também as que ainda não voltaram.
- Marque várias OS e use **Faturar em lote** para emitir todas com o mesmo prazo.

### Emitir a Nota de Débito

1. Clique em **Faturar** na linha da OS. O sistema mostra os itens e o saldo a faturar.
2. Escolha o número de parcelas (até 24), o 1º vencimento, o desconto em R$ e a forma (Transferência, PIX, Boleto, Depósito ou Cartão). A condição combinada na OS aparece embaixo para conferência. Se a OS tem uma condição cadastrada, as parcelas já vêm sugeridas por ela (valores e vencimentos), contando a emissão como hoje; confira antes de emitir.
3. Ajuste a data e o valor de cada parcela, se precisar.
4. Escreva as observações que saem na nota.
5. Clique em **Emitir Nota de Débito**.

![Faturar FR-111012: composição, 2 parcelas, forma e observações da Nota de Débito](img/locacao/30-faturar-modal.png)

No exemplo, a FR-111012 virou a Nota de Débito ENS-0002, de R$ 1.750,00, em 2 parcelas de R$ 875,00 (30/12/2026 e 29/01/2027), no boleto.

### Notas emitidas

A aba **Notas emitidas** lista nota, emissão, cliente, OS, valor, situação e envio, com filtro de período e Excel. Em cada nota:

| Botão | O que faz |
| --- | --- |
| PDF | Baixa a Nota de Débito |
| e-mail | Manda o PDF anexo e o link para o cliente |
| WhatsApp | Abre a mensagem com o link da nota |
| link | Copia o link público da nota |
| NFS-e | Abre a emissão da nota fiscal de serviço (o Fiscal ainda está em homologação) |
| cancelar | Cancela a nota com motivo; as parcelas em aberto são canceladas e o saldo volta para a fila. Se alguma parcela já foi recebida, estorne o recebimento antes |

![Notas emitidas: ENS-0002 paga em parte, com PDF, e-mail, WhatsApp, link, NFS-e e cancelar](img/locacao/31-notas-emitidas.png)

A situação acompanha as parcelas. Depois da baixa da 1ª parcela, a ENS-0002 ficou **Paga em parte**.

**Na fase paralela:** as Notas de Débito daqui são da série de ensaio (ENS-), com marca d'água, e o e-mail vai só para você. A nota oficial continua saindo do P2S. Na virada da chave, a numeração oficial continua do último número de Nota de Débito do P2S.

**Sem Nota de Débito:** o botão **Só gerar títulos**, na OS, cria as parcelas direto em Títulos a Receber. As parcelas já vêm sugeridas pela **condição de pagamento cadastrada** da OS (Financeiro → Parâmetros do Financeiro → Condições de Pagamento), igual ao faturamento: os percentuais e prazos da condição, contados de hoje (a emissão), do início ou do fim do evento, ou da devolução. Dá para ajustar valores e datas antes de gerar. Ficha antiga, sem condição escolhida da lista, segue com a sugestão lida do texto da condição.

## 7. Cobrança e recebimento

Cada valor a receber da locação é um título em Títulos a Receber, e o recebimento é a baixa desse título. Depois da virada da chave, a baixa também lança a entrada no Caixa.

**Onde fica:** Financeiro → Títulos a Receber.

### De onde vêm os títulos

| Origem | Como nasce |
| --- | --- |
| Fichas | Parcelas da Nota de Débito, ou do Só gerar títulos da OS |
| Avarias | Formalizar cobrança, na ocorrência do cliente com as condições definidas (uma parcela por título) |
| Reposição (não devolvido) | Idem, na ocorrência de extravio aberta na devolução final |
| Avulsos | + Título avulso: empresa, cliente, descrição, valor (digite só os números: os dois últimos são os centavos, `150000` vira 1.500,00), vencimento |

No exemplo ficaram três títulos: as duas parcelas de R$ 875,00 da ENS-0002 e a avaria nº 21, de R$ 80,00 com vencimento em 15/01/2027.

### A tela

- **Cartões:** a vencer, vencidos, em aberto e recebido no mês.
- **Filtros:** situação, origem, busca (cliente, descrição, ficha, número) e empresa. O botão Excel exporta a lista.
- **Em cada título:** Boleto, Receber e Cancelar quando está em aberto; Estornar quando já foi recebido.

### Boleto com PIX (BoleCode Itaú)

O boleto sai registrado no Itaú com um QR Code de PIX. O cliente paga pelo boleto ou pelo PIX, e o título baixa sozinho (veja "Como o pagamento chega" abaixo).

Só emite boleto a empresa com a integração do Itaú configurada (Integrações → Itaú). Hoje é só a Rentech; num título da Alfa Light, a tela avisa que a empresa não tem a integração.

1. Clique em **Boleto** na linha do título.
2. Confira o pagador. O nome, o CPF/CNPJ e o endereço vêm do cadastro do cliente. Se faltar algum dado, corrija em Comercial → Parceiros e abra o boleto de novo.
3. Confira o vencimento. Ele não pode ser no passado. Se você mudar a data, o vencimento do título muda junto na emissão.
4. Clique em **Simular** para o Itaú validar os dados. Nada é registrado. A simulação mostra a linha digitável, mas não o PIX: o QR de verdade só é gerado na emissão.
5. Clique em **Emitir boleto** para registrar o boleto no Itaú. Esse botão é só do Administrador.

Com o boleto emitido, a linha mostra o selo 🧾 Boleto emitido. O botão **🧾 Boleto** mostra a linha digitável e o PIX copia e cola, com botões para copiar, e baixa o **PDF do boleto** (recibo do pagador, QR Code do PIX e ficha de compensação).

**Vários de uma vez:** marque os títulos na primeira coluna e use **Simular boletos** ou **Emitir boletos**. Cada boleto sai com o vencimento do próprio título. Títulos já vencidos ficam de fora; emita esses pela linha, com a nova data.

**Sem resposta do Itaú na emissão:** clique em **Emitir boleto** de novo. Antes de reenviar, o sistema confere no Itaú se aquele boleto chegou a ser registrado, então não sai boleto em dobro.

**Como o pagamento chega:** o título é baixado sozinho, com a data, o valor e a forma (Boleto ou PIX) que o Itaú informa, de dois jeitos:

- **Aviso do Itaú:** o banco avisa o sistema quando o boleto é pago pelo código de barras e, em outro aviso, quando é pago pelo QR do PIX. A baixa sai na hora.
- **Conferência no Itaú:** de hora em hora, das 8h20 às 20h20, o sistema consulta no Itaú todos os boletos emitidos e baixa os que foram pagos. É a garantia para qualquer aviso que não chegue.

Para conferir na hora, abra o **🧾 Boleto** e clique em **🔄 Conferir pagamento no Itaú**. A baixa automática aparece com "ITAÚ (AVISO DE PAGAMENTO)", "ITAÚ (AVISO DE PIX)" ou "ITAÚ (CONFERÊNCIA AUTOMÁTICA)" no campo de quem baixou.

**Pago depois de cancelado:** se o cliente pagar o boleto de um título já cancelado, o título ganha o selo ⚠ Pago depois de cancelado, com o valor e a data. Confira com o Financeiro se reativa a cobrança ou devolve o valor.

**Regras do boleto:** multa de 2% e juros de 1% ao mês depois do vencimento, sem protesto e sem negativação. O banco não aceita valor diferente do calculado.

**Cancelar título com boleto:** ao cancelar, o sistema primeiro dá baixa no boleto no Itaú, para o cliente não conseguir mais pagar. Isso vale também para as parcelas de uma Nota de Débito cancelada. Se o Itaú não aceitar a baixa, o título não é cancelado e a tela mostra o motivo. Você pode desistir ou clicar em **Cancelar mesmo assim**. Nesse caso o título fica com o selo ⚠ Boleto ativo — baixar no Itaú. Para resolver, use **Baixar no Itaú** no botão 🧾 Boleto ou dê baixa no Itaú Empresas. Se a baixa for feita no Itaú Empresas, a conferência de hora em hora tira o selo sozinha.

### Dar baixa (registrar o recebimento)

1. Clique em **Receber** na linha do título.
2. Confira a data do pagamento e o valor recebido.
3. Escolha a forma e informe juros/multa ou desconto, se houver.
4. Escreva uma observação, se precisar, e clique em **Confirmar recebimento**.

![Registrar recebimento da parcela 1/2 da ENS-0002](img/locacao/33-baixa-titulo.png)

No exemplo, a parcela 1/2 (R$ 875,00) foi recebida em 16/12/2026 por boleto. O cartão "Recebido no mês" passou a R$ 875,00, a parcela saiu da lista de abertos e a Nota de Débito ficou Paga em parte.

![Títulos a Receber depois da baixa: R$ 875,00 recebidos no mês, avaria e parcela 2/2 em aberto](img/locacao/34-titulos-apos-baixa.png)

**Errou a baixa?** Use **Estornar**: o título volta para "em aberto". **Cancelar** pede motivo e serve para o que não será cobrado.

### Caixa e bancos

**Onde fica:** Financeiro → Caixa e Bancos, com saldo por conta, extrato, transferências e lançamentos avulsos.

Depois da virada, cada baixa entra no extrato como entrada na conta escolhida, ou na primeira conta bancária ativa da empresa. Na fase paralela a baixa fica só registrada, e o Caixa mostra os movimentos vindos do P2S.

**Na fase paralela:** a cobrança real é feita no P2S; os títulos daqui são o ensaio. Todos podem simular boletos, mas só o Administrador emite, e é um boleto de verdade: cuidado para não cobrar duas vezes o que já foi cobrado pelo P2S.

### BV do vendedor (comissão)

**Onde fica:** Comercial → Comissões.

- **Quando o BV é liberado:** só com o faturamento da OS **quitado** pelo cliente, ou seja, nada a faturar e todos os títulos da OS pagos. Até lá, os recebimentos ficam no quadro "BV aguardando quitação da OS", com o BV previsto e o que falta. Quando a OS quita, todos os recebimentos dela entram juntos no mês da quitação.
- **Sublocação:** a OS com sublocação comissiona sobre o valor cobrado menos o custo da sublocação (selo 🤝).
- **BV travado pela sublocação:** enquanto alguma sublocação da OS estiver pendente (aguardando o parceiro, sem OP, com OP aguardando a cobrança ou devolvida para correção), o BV daquela OS fica em "BV aguardando quitação da OS" com o motivo "sublocação pendente — …". Ele é liberado quando o Financeiro confere a cobrança (ou paga a OP), no mês da conferência, se for depois da quitação do cliente. O painel 🤝 Sublocação da OS mostra 🔒 enquanto o BV está travado.
- **Fechamento do mês:** 🔒 Fechar grava o BV de cada vendedor. Depois, em cada fechamento:
  1. **📄 Demonstrativo:** o PDF com as fichas, os recebimentos, a % aplicada e o total.
  2. **✍️ Enviar p/ assinatura:** o vendedor recebe o link da Autentique pelo WhatsApp (ou e-mail) da Ficha do RH, e só o CPF dele assina. Com "Assinatura em modo teste" marcado nada é enviado: você abre o link e assina.
  3. **💸 Gerar OP:** só aparece depois de assinado. Abre a Nova OP preenchida com a natureza **RH — 3.20 BV**, o vendedor como favorecido e o Pix ou a conta da Ficha do RH.
  4. Quando a OP é paga, o fechamento fica **pago** sozinho. **Marcar paga** serve só para BV pago por fora, sem OP.
- **Reabrir** desfaz o fechamento e cancela a assinatura pendente. Fica bloqueado enquanto houver OP não reprovada.
- O vendedor precisa estar ligado à Ficha do RH (caixa **Vendedor** na Ficha do Funcionário), com CPF e celular ou e-mail.

## 8. Portal do Cliente, indicadores e relatórios

O cliente acompanha a locação pelo Portal; a empresa acompanha pelos Indicadores de Utilização e pelos Relatórios.

### O que o cliente vê no Portal

| Aba | Conteúdo |
| --- | --- |
| Propostas | Orçamentos enviados, com o PDF para baixar (original e assinado) |
| Reservas | Locações aprovadas que ainda vão acontecer ou estão em andamento |
| Histórico | Locações concluídas, com período, local, empresa, valor e Detalhes |
| + Pedir orçamento | O formulário de pedido (seção 2) |

No exemplo, depois da devolução, a FR-111012 aparece no Histórico do cliente como **Concluída**, com R$ 1.750,00.

![Portal do Cliente: histórico com a FR-111012 concluída](img/locacao/37-portal-historico.png)

**Na fase paralela:** o Portal mostra só as fichas feitas no sistema, sem as do P2S, e ainda não mostra títulos. As duas coisas são ligadas na virada da chave.

### Agenda da operação (TV)

**Onde fica:** Painel → Agenda.

Mostra as fichas **aprovadas** (reservadas, em locação ou finalizadas) em três grupos: 🚚 **Entregas** (dia em que o material sai), 🎪 **Em andamento** (evento acontecendo) e ↩️ **Retiradas** (dia em que o material volta). As fichas do mesmo evento aparecem juntas num cartão, com o local, os clientes, a empresa, o responsável e a situação da Expedição.

- **Dia, Semana ou Mês:** escolha no topo. O Dia mostra as três colunas e, embaixo, o resumo de amanhã. A Semana tem uma coluna por dia e o Mês é um calendário; clique num dia para abri-lo.
- **Situação:** na entrega, "A sair", "2/5 saíram" ou "✓ Saiu"; na retirada, "A retirar", "✓ Retornou" ou **"Atrasada"** (em vermelho), quando o dia da retirada passou e o material ainda está em locação.
- **Datas:** valem as datas informadas na OS. Sem montagem, a Agenda considera **2 dias antes do início** do evento; sem desmontagem, **o fim do evento**. Sem saída, o material sai na montagem; sem retorno, volta na desmontagem. A data deduzida aparece com o selo "estimada".
- **Mudou a montagem, a desmontagem ou o retorno?** Na ficha aprovada (reservada ou em locação), inclusive a do P2S, use **✏️ Alterar montagem, desmontagem e retorno** no quadro Datas. Na ficha do sistema, a reserva dos equipamentos acompanha: se os dias aumentam, o sistema confere a disponibilidade antes. Na ficha do P2S, as datas ficam só aqui e o P2S não muda.
- **Locação longa** (mais de 31 dias) aparece só na entrega e na retirada, não em "Em andamento".
- **Na TV:** clique em **⛶ Tela cheia**. A tela se atualiza sozinha a cada minuto, as colunas rolam sozinhas quando não cabem e, enquanto a Agenda estiver aberta, o sistema não desloga por inatividade. O modo e a empresa escolhidos ficam guardados naquele aparelho.

### Indicadores de Utilização

**Onde fica:** Locações → Indicadores de Utilização.

Para cada equipamento, mostra estoque, número de locações, utilização, receita, receita por unidade e retorno sobre o valor do estoque, em 30 dias, 90 dias, 6 meses, 12 meses ou período livre. Os cartões destacam a utilização média, a receita, os itens de alta demanda (80% ou mais, candidatos a comprar), os ociosos e os locados sem estoque. Usa as fichas confirmadas do P2S e daqui.

### Relatórios

**Onde fica:** Painel → Relatórios.

| Relatório | Responde |
| --- | --- |
| Orçamentos e Conversão | Emitidos × aprovados × perdidos, conversão por vendedor, motivos de perda |
| Equipamentos e Operação | Mais e menos alugados, saídas e devoluções, devoluções atrasadas |
| Clientes (Curva ABC) | Ranking por receita, clientes novos, recompra e quem parou de alugar |
| Eventos e Feiras | Receita, OS e clientes por evento, comparando com a edição anterior |
| Comissão de Vendedores | Vendido × recebido e a comissão de cada vendedor |
| Faturamento | Notas de Débito emitidas, o que falta faturar e o prazo da devolução até a nota |
| Ocupação e Retorno | Ocupação do estoque, o que ficou parado e a receita sobre o valor do bem |
| Sublocação | Custo com parceiros, margem na OS e o que mais faltou |
| Avarias e Extravios | Ocorrências, custo de reposição e cobrado × recebido × perdoado |
| Financeiro | Recebido × pago, a receber, inadimplência por idade e maiores devedores |

## 9. Dúvidas frequentes e cuidados

**O que vale hoje, o sistema ou o P2S?** O P2S continua oficial até a virada da chave. O que é feito aqui é ensaio. As fichas do P2S chegam sozinhas às 11h e às 17h até a virada da chave da empresa, aparecem com o selo P2S, só para leitura, e as aprovadas ou em locação ocupam a agenda. O botão Importar do P2S agora saiu da tela em 18/12/2026, depois da última importação manual.

**O que acontece com os testes antes da virada?** Antes de congelar o P2S, o Administrador usa **Limpar o ensaio** (Parâmetros → Virada da chave, Passo 1). Ele cancela as fichas, títulos, notas, avarias e OS de manutenção de teste, para não sujarem a agenda nem o financeiro.

**Cliente novo não aparece na busca.** Cadastre em Comercial → Parceiros (+ Novo cliente / fornecedor). Se ele foi cadastrado no P2S, clique em Sincronizar agora ou espere a sincronização das 11h ou das 17h. Se ele estiver na carteira de outro vendedor, só esse vendedor (ou quem vê todas) consegue atendê-lo.

**O cliente não recebe o código do Portal.** O e-mail dele precisa estar no cadastro da empresa. O código vale 10 minutos.

**Aprovar e reservar não reservou.** Faltou algum item no período; nada é reservado pela metade. Veja a lista de faltas, troque o item, mude as datas ou use Sublocar o que falta.

**A ficha não deixa enviar nem reservar.** Há desconto acima do seu limite esperando **Aprovar desconto** de quem tem alçada.

**Preciso mudar o pedido depois de reservado.** Antes da saída, edite a OS e salve; a reserva é refeita. Depois da saída, o Comercial usa **Complemento** (nova FL /B) ou **Prorrogar** na OS.

**A saída não aceita a data.** Saída e devolução não aceitam data futura; registre no dia em que o material sair.

**O cliente não pôde assinar na hora.** Use **Assinar depois**. O botão Assinar fica no comprovante, na lista OS e comprovantes da FL.

**Marquei devolução final com item faltando.** O que não voltou virou extravio e ocorrência do cliente. Para não cobrar, peça o cancelamento na ocorrência; Administrador ou Diretoria aprovam.

**Cancelar ou excluir uma ficha?** Excluir apaga de vez, com itens e histórico, e só aparece em Orçamento, Enviado, Perdido ou Cancelada. Ficha que teve reserva ou saída deve ser cancelada, com motivo, para manter o histórico.

**O MDF-e não mostra o caminhão ou o motorista.** O manifesto lista só os veículos com **Exibir na Frota** marcado e só os funcionários com **Pode dirigir veículos da frota** marcado na Ficha do Funcionário. Marque lá e abra o MDF-e de novo.

**O MDF-e tem mais de um motorista, mas o DAMDFE mostra um só.** O DAMDFE da SEFAZ imprime só o primeiro condutor. Os outros vão nas Observações do manifesto. O PDF baixado pelo sistema ganha a folha **Condutores do manifesto** com todos eles, com data e protocolo: os da emissão e os incluídos depois por ➕ Motorista.

**Ida e Volta no MDF-e.** Cada aba guarda as NF-e marcadas nela, e o contador aparece na aba. O manifesto leva só as notas da aba aberta.

**Cancelar uma NF-e que está num MDF-e.** A SEFAZ recusa, mesmo com o manifesto encerrado. Se o MDF-e ainda está aberto, cancele o MDF-e primeiro (o aviso leva à aba). Se o MDF-e já foi encerrado, a nota não se cancela mais: use a carta de correção.

**Preciso cancelar uma Nota de Débito com parcela paga.** Estorne o recebimento da parcela em Títulos a Receber e depois cancele a nota.
