# Checklist de Veículos e Rodízio

## Visão geral

**Onde fica:**

- **Motorista:** Portal → **Checklist de Veículo** (ou o app, aba Frota).
- **Gestão:** Operacional → **Frota**, aba **Checklists**.
- **Suspensões do rodízio:** Operacional → Frota → **Gerenciar Frota** → botão **🚦 Rodízio**.

O motorista abre o checklist na **saída** (veículo, destino, KM, combustível, itens e avarias) e fecha na **volta** (KM final, combustível, itens e avarias). O KM do veículo é atualizado na volta. O checklist também é a base da sugestão de condutor em **Multas e Débitos**.

**Descartar no app:** um checklist que ainda **não foi enviado** ao sistema (rascunho, na fila sem rede ou com erro de envio) pode ser apagado do celular pelo botão **Descartar rascunho**, no fim da tela do checklist. Ele apaga também as fotos de avaria e o retorno que estava sendo preenchido. Na volta, **Descartar retorno** apaga só o preenchimento do retorno — o checklist continua aberto. Checklist já enviado não se descarta pelo app. Use o descarte só quando o veículo **não saiu** (desistência ou teste).

## Aviso de rodízio na saída

Assim que o motorista escolhe o veículo, o sistema confere o **final da placa** e o **dia da semana**. Se a placa está no rodízio de São Paulo naquele dia, aparece o quadro **🚦 Rodízio hoje** e o checklist só abre depois de uma destas escolhas:

| Escolha | Quando usar |
| --- | --- |
| **Estou ciente** | Vai circular só fora do horário do rodízio (antes das 7h, entre 10h e 17h, depois das 20h) ou fora do centro expandido. |
| **Assumo a responsabilidade** | Vai circular no horário proibido; uma eventual multa do rodízio fica com o motorista. |
| **Autorizado por gestor** | Vai circular no horário proibido com autorização; é obrigatório digitar o nome do gestor. |

Na lista do motorista, o veículo no rodízio aparece com **— RODÍZIO HOJE** ao lado do nome. Se o checklist estiver sendo aberto já dentro do horário proibido, o quadro avisa.

**No app:** o mesmo quadro aparece na tela **Novo checklist**, logo abaixo da lista de veículos, e o botão **Criar e começar a vistoria** só libera depois da escolha. O app calcula o rodízio no próprio celular, então o aviso funciona **sem internet**: o calendário de feriados e suspensões (dos próximos 4 meses) é guardado toda vez que a tela **Frota** abre com rede.

**Regra usada:**

| Dia | Finais de placa |
| --- | --- |
| Segunda | 1 e 2 |
| Terça | 3 e 4 |
| Quarta | 5 e 6 |
| Quinta | 7 e 8 |
| Sexta | 9 e 0 |

- Horário proibido: **7h às 10h e 17h às 20h**, no centro expandido de São Paulo.
- **Não vale** no fim de semana, em **feriado** (nacional, estadual ou municipal de São Paulo, cadastrado em RH → Parâmetros → Feriados) e nos períodos de **suspensão** cadastrados.
- **Moto** não entra no rodízio.
- **Caminhão:** continua no rodízio quando a suspensão é só de carros, e o quadro lembra de conferir as restrições de caminhões (ZMRC).

## Onde a gestão vê

Na aba **Checklists** da Frota:

- A coluna **Saída** mostra o selo **🚦** quando o veículo estava no rodízio: **ciente**, **responsab.** (motorista assumiu), **gestor** (com o nome ao passar o mouse) ou **sem ciência** (checklist aberto por uma versão antiga do app, que ainda não pergunta). Checklist feito **offline** no app é conferido no dia e na hora em que foi criado no celular, não quando sincroniza.
- Ao abrir o checklist, o quadro **Rodízio no dia da saída** mostra a escolha do motorista e o nome do gestor, quando houver.

Use essa informação junto com **Multas e Débitos**: numa multa de rodízio, o checklist do dia mostra quem dirigia e quem assumiu ou autorizou.

## Suspensões do rodízio

A Prefeitura suspende o rodízio em alguns períodos — por exemplo, o de **carros** fica suspenso de **21/12/2026 a 08/01/2027** (Portaria SMT/SEMTRA nº 35/2026), mas o de **caminhões continua**. Esse período já vem cadastrado.

Para cadastrar outro:

1. Operacional → Frota → **Gerenciar Frota** → **🚦 Rodízio**.
2. Informe **De**, **Até** e a descrição (ex.: o número da portaria).
3. Marque **Também suspende o rodízio de caminhões** só se a portaria disser isso.
4. Clique em **Adicionar**.

Nos dias suspensos, o aviso não aparece no checklist. Para desfazer, use **Excluir** na lista.
