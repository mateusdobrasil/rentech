# Férias e Afastamentos

## Visão geral

**Onde fica:** Painel → RH → **Férias e Afastamentos**. A tela tem três abas:

| Aba | Para quê |
| --- | --- |
| 🏖 **Férias** | Prazos de cada período (aquisitivo e concessivo), agendamento do gozo e férias coletivas |
| 💰 **Pagamento** | Valor, holerite, assinatura e pagamento das férias agendadas |
| 🩺 **Afastamentos** | Atestados e licenças, com anexo e abono no ponto |

**Empresa:** escolha Rentech ou Alfa Light no topo. Não existe "todas as empresas", e a Rentech vem selecionada.

**Quem aparece:** os colaboradores **ativos** cujo contrato paga férias (veja "Configurar no Modelo de Contrato"). Desligados saem da lista; as férias deles são acertadas na rescisão. Colaborador sem data de admissão na ficha não aparece, porque os períodos são contados a partir dela.

## Configurar no Modelo de Contrato

Em RH → Parâmetros, no Modelo de Contrato, três opções decidem como ficam as férias:

| Contrato | Opções marcadas | Férias |
| --- | --- | --- |
| **Só contrato** (nossa folha) | "Recebe fechamento (nossa folha)?" + "Recebe Férias pela empresa?" | **Via Empresa**, sobre o salário do contrato |
| **Holerite + contrato** | "Recebe fechamento", "Recebe holerite (contabilidade)" + "Recebe Férias pela empresa?" | **Via Empresa**, com o valor cheio na base escolhida (o holerite da contabilidade aparece só como informação) |
| **Só holerite** (CLT pela contabilidade) | "Recebe holerite (contabilidade)" + "Entra na separação dos PDFs da contabilidade" | **Via Contabilidade**: vale o holerite de férias da contabilidade |

- **"Recebe Férias pela empresa?"** só habilita com **"Recebe fechamento (nossa folha)?"** marcado. Ao desmarcar o fechamento, a opção de férias desliga sozinha.
- Ela é separada da opção do 13º. Um contrato pode receber férias pela empresa e não o 13º, por exemplo.
- Com **"Recebe Férias pela empresa?"** marcado, aparece **Valor das férias**, a base do cálculo da Via Empresa:

| Base | Valor das férias |
| --- | --- |
| **Contrato** (padrão) | Salário do contrato ÷ 30 × dias de gozo. Ex.: contrato 7.000, 30 dias → 7.000,00 |
| **Contrato + 1/3** | Salário do contrato ÷ 30 × dias de gozo, + 1/3. Ex.: 9.333,33 |
| **Holerite** | O valor do recibo de férias da contabilidade. Ex.: 3.531,69. Só habilita com "Recebe holerite (contabilidade)?" marcado |

- O valor é **cheio**: o holerite de férias da contabilidade **não é descontado**. Ele aparece na coluna **Holerite contab.** só como informação.
- Trocar a base não muda férias já **fechadas**. Para recalcular, reabra o pagamento.

## Aba Férias: prazos e agendamento

Cada colaborador tem uma linha por **período aquisitivo** (12 meses a partir da admissão). O **período concessivo** é o prazo de 12 meses depois do aquisitivo para tirar as férias, sob pena de pagar em dobro.

**Situação de cada período:**

- **🌱 Em aquisição · 7/12:** o período atual, ainda incompleto, com os meses já adquiridos. Pode ser agendado (férias proporcionais ou coletivas).
- **Disponível:** período completo, ainda não agendado.
- **⏳ Vencendo:** o prazo para tirar termina em até 60 dias.
- **⚠ Vencida:** o prazo já passou.
- **📅 Agendada**, **🏖 Em gozo**, **✓ Concluída:** conforme as datas do gozo.

**Filtros:** Disponível, Em aquisição, Vencidas, Vencendo e Agendadas podem ser **combinados**. Marque quantos quiser: aparece quem se encaixa em qualquer um deles, e o ✓ mostra os marcados. **Todos** limpa a seleção. Os números do topo (Funcionários, Vencidas, Vencendo, Agendadas/Em gozo) são da empresa escolhida.

**Agendar:** botão **Agendar** no período.

1. Informe a **data de início**, os **dias de gozo** (5 a 30) e os **dias vendidos** (abono, até 10). Gozo + abono não passa de 30.
2. **Início em sexta, sábado, domingo ou feriado:** pela Convenção Coletiva, o sistema não grava. Se for dia normal de trabalho do colaborador, marque **É dia normal de trabalho dele**; fica registrado quem marcou. Veja o manual Convenção Coletiva.
3. Para mudar, use ✏️; para cancelar, ✕.
4. Depois que o pagamento é **fechado** na aba Pagamento, o agendamento fica travado. Reabra o pagamento para mudar ou cancelar.

**Férias coletivas:** marque os filtros **Em aquisição** e **Disponível** para ver todo mundo que pode sair, e agende cada um. No período em aquisição, a lei dá 2,5 dias por mês trabalhado (7/12 ≈ 17 dias). O sistema não limita os dias, então confira antes de agendar 30.

**Colaborador religado:** depois de um religamento, só aparecem os períodos do vínculo atual, a partir da nova admissão. Veja o manual Cadastros do sistema.

## Aba Pagamento: importar Aviso + Recibo da contabilidade

A contabilidade manda **dois PDFs por colaborador**: o **Aviso de Férias** e o **Recibo de Férias**. Os dois entram de uma vez, sem carregar um a um.

1. Na aba **Pagamento**, clique em **📥 Importar Aviso + Recibo**.
2. Arraste todos os PDFs para o quadro, ou clique e escolha vários. Também serve um PDF só com várias páginas, um colaborador por página.
3. O sistema lê cada documento e mostra numa tabela:
   - **Tipo:** Aviso ou Recibo, pelo título do PDF.
   - **Colaborador:** pelo CPF da linha "Empregado" (**✓ pelo CPF**). Se não achar o CPF, tenta pelo nome (**⚠ pelo nome — confira**).
   - **Gozo:** as datas do PDF, com **✓ bate com o agendado** ou **⚠** se o agendamento na aba Férias for diferente ou não existir.
   - **Ano:** o ano do início do gozo (ex.: gozo de 21/12/2026 a 19/01/2027 = 2026).
   - **Líquido:** só no recibo.
4. Confira. O que faltar (tipo, colaborador ou ano) aparece em vermelho; escolha na própria linha. O resumo no alto mostra quem veio **com aviso e recibo** e quem veio **só com um**.
5. Clique em **💾 Gravar N arquivo(s)**.

**Depois de gravar:**

- O **líquido do recibo já entra como valor lido**, então não precisa clicar em **🔍 Ler valores (OCR)**.
- Importar de novo o mesmo colaborador e ano **substitui** o arquivo (**↻ Substitui o já importado**).
- **⚠ Férias já assinadas:** o documento assinado não muda. O arquivo novo só vale para um novo envio.

**Na assinatura, o aviso e o recibo vão juntos, num PDF só:**

- **Via Contabilidade:** aviso + recibo.
- **Holerite + contrato:** o nosso holerite + aviso + recibo.

O colaborador assina tudo de uma vez e confere os dois no Portal.

**📤 Enviar assinaturas (N)**, no alto da aba, envia de uma vez:

- as férias **Via Empresa** já fechadas;
- as **Via Contabilidade** com recibo.

Ficam de fora as já enviadas ou assinadas. Respeita o **🧪 Teste / ⚠ Real**.

## Aba Pagamento: Via Empresa

Escolha a empresa e o **ano**. Aparece um item por período **agendado** com início do gozo no ano.

**Valor sugerido (sem INSS/IRRF: o total é o que a empresa paga):**

- **Férias** = salário do contrato ÷ 30 × dias de gozo. Com a base **Contrato + 1/3**, soma **1/3** (a coluna mostra "com 1/3").
- **Abono** (dias vendidos) = salário do contrato ÷ 30 × dias, na mesma base.
- **Base Holerite:** o valor é o do **recibo de férias da contabilidade**.
- **Holerite + contrato:** a coluna **Holerite contab.** mostra o recibo só como informação, sem descontar. Se o aviso não foi importado, aparece **⚠ sem aviso**.

**Digitar o valor:** o campo **Total** aceita o valor que a empresa vai pagar. Digite só os números: os dois últimos são os centavos (`400000` vira 4.000,00). Vazio = vale o sugerido.

Cada linha mostra o 📄 **Salário contrato**, o selo **Só contrato** ou **Holerite + contrato** e a **Base** (Contrato, Contrato + 1/3 ou Holerite), que muda em RH → Parâmetros.

**Ações da linha:**

- **👁 Prévia:** abre o holerite sem gravar nem enviar.
  - Só contrato: o nosso holerite.
  - Holerite + contrato: o nosso holerite + o aviso + o recibo da contabilidade, no mesmo PDF.
- **🔒 Fechar:** congela o valor daquele período. Cada período fecha separado, porque as férias acontecem em datas diferentes.

**🔒 Fechar todos (N)**, no alto da aba, fecha de uma vez as férias em aberto prontas para fechar. Antes, mostra quantas são e o total.

- Vale o total digitado na linha, se houver.
- Ficam de fora as linhas **sem data de admissão**, com **valor zerado** e, na base **Holerite**, as **sem recibo** lido. A confirmação diz quantas.
- Se alguma falhar, aparece a lista **⚠ Não fechadas** com o motivo.
- **📤 Assinatura:** envia o holerite pela Autentique (o mesmo pacote da Prévia). A ficha precisa ter CPF e celular ou e-mail.
- **✓ Marcar paga:** para pagamento feito fora do lote. Dá para desfazer, menos quando foi pago pelo lote. Não aparece com as férias **🏦 No banco**.
- **↺ Reabrir:** pede o motivo e só funciona antes de pago e antes de ir ao banco.

**Não fecha** (e o sistema avisa):

- **⛔ Sem data de admissão** na ficha.
- **⛔ Valor zerado.**
- **⛔ Falta recibo de férias:** base **Holerite** sem o recibo de férias da contabilidade. Importe em **📥 Importar Aviso + Recibo**, ou digite o total.

**🧪 Teste / ⚠ Real:** aparece quando há holerite para assinar. Em Teste (o padrão), o envio não gasta documento do plano Autentique.

**O holerite** sai no mesmo modelo do holerite de salário ("Demonstrativo de Pagamento"), com o título "Férias - 05/01/2027 a 24/01/2027". Os créditos são Férias e Abono (mais 1/3 e 1/3 sobre o abono, na base Contrato + 1/3), sem débitos.

**Pagamento:** em Financeiro → RH, monte o lote com a fonte **🏖️ Férias (empresa)** (grupo Avulsos). Igual ao 13º:

| Situação | Quando | Na linha |
| --- | --- | --- |
| No banco | A API do Itaú aceitou o lote (ainda falta autorizar no Itaú Empresas) | **🏦 No banco #lote**. As férias já saem dos próximos lotes. |
| Paga | O Itaú confirmou **Efetuado** | **✅ Paga (lote #N)** |

- **🏦 Conferir pagamentos no banco (N)**, no alto da aba, consulta no Itaú as férias no banco e dá a baixa das efetuadas. A aba **Situação no Itaú** do lote faz o mesmo.
- Se o pagamento **expirou** ou foi **recusado** no Itaú, use **♻ Reabrir** no item do lote (Financeiro → RH): as férias voltam a ficar a pagar e o item pode ser enviado de novo.

**Pensão alimentícia:** quem tem pensão em percentual com "Desconta nas férias" mostra **⚖️ − R$ X pensão** abaixo do valor. Ao fechar, a pensão fica gravada, o holerite traz o débito e o lote paga as férias já sem ela. O beneficiário recebe por uma OP criada no fechamento (vence 2 dias antes do gozo). Veja o manual **Pensão Alimentícia**.

## Aba Pagamento: Via Contabilidade

**Importar:** pelo **📥 Importar Aviso + Recibo** (acima). É um aviso e um recibo por colaborador por ano.

Na lista aparecem o gozo agendado, o aviso e o recibo do ano:

- **✓ Aviso 👁** abre o aviso; **⚠ Aviso não importado** se faltar.
- **✓ Recibo**, com o valor lido, **⏳ aguardando leitura** ou **⚠ Recibo não importado**.
- **🔍 Ler valores (OCR)** lê os recibos que ainda estão sem valor; **🔄 Reler tudo** lê de novo.
- **👁 Recibo** abre o recibo da contabilidade.
- **📤 Assinatura** envia o aviso e o recibo juntos pela Autentique, com o status ao lado.

**Pagamento:** em Financeiro → RH, fonte **Férias (contabilidade)**.

## Sem férias pela empresa nem pela contabilidade

A terceira lista da aba Pagamento mostra os ativos da empresa que não estão em nenhuma das duas, com o motivo:

- **Sem Modelo de Contrato na ficha.**
- **Modelo de Contrato não existe em Parâmetros.**
- **"Recebe Férias pela empresa" sem efeito:** o contrato não recebe fechamento (nossa folha).
- **Nenhuma das opções:** normal para freelancer e PJ.

## Assinaturas e Portal

- No **Portal do Funcionário**, o holerite assinado aparece como **"Férias"** (Via Empresa) ou **"Férias 2026"** (contabilidade).
- Em RH → Assinaturas, aba **🏖️ Férias**, ficam todas as férias enviadas para assinatura:
  - **Via Empresa:** uma linha por período, com as datas do gozo.
  - **Via Contabilidade:** uma linha por ano (aviso + recibo).
  - **↻ Atualizar Todas** consulta na Autentique as ainda Enviadas ou Visualizadas, respeitando os filtros de empresa e colaborador. Para uma só, use o **↻ Consultar** da linha.
  - Cada linha tem **🔗 Link**, **🚫 Cancelar** e, depois de assinada, **⬇ Obter PDF**.
  - O número vermelho na aba mostra quantas ainda faltam assinar.
- Na aba **Por Colaborador** também há o filtro **Férias**.

## Onde as férias aparecem em outras telas

- **Holerite do mês (RH → Holerites):** as férias são pagas antes do gozo, então o holerite não paga esses dias de novo.
  - O salário e o complemento do contrato saem **proporcionais**: 30 menos os dias de gozo no mês. Ex.: gozo de 21/12 a 19/01 → dezembro 19/30, janeiro 11/30. Somando as férias, os dois meses dão exatamente dois salários.
  - O **adiantamento** do dia 20 também sai proporcional (ex.: 19/30 do valor da ficha), no holerite e no lote de Adiantamento do Financeiro RH, que mostra "🏖️ X dia(s) de férias no mês".
  - Dias de férias **não contam como falta**, nem para descontar VR/VT.
  - Dias vendidos (abono) não mudam nada: nesses dias a pessoa trabalha.
  - O cartão do holerite mostra **🏖️ X dia(s) de férias**. Se a folha foi fechada antes desta regra, aparece **⚠ Fechada sem descontar as férias — reabra**.
- **Ponto:** dias de férias não aparecem como falta.
- **Benefícios:** os dias úteis em gozo de férias agendadas não contam no benefício do mês.
- **Rescisão:** o período em aquisição é cancelado na homologação, porque o proporcional é pago na rescisão.
- **Relatório Custo da Folha:** as férias entram na projeção, provisionadas (Competência) ou no mês do gozo (Caixa).

## Aba Afastamentos

1. **+ Lançar afastamento:** colaborador, tipo (atestado, licença…), data de início, data de fim (se já souber), CID, observação e o anexo (atestado ou laudo).
2. Os dias do afastamento viram **abono no ponto**: não contam falta nem exigem batida. Sem data de fim, o abono vai até hoje; os dias seguintes entram quando você editar ou encerrar.
3. Na linha: **📎** abre o anexo, **✏️** edita, **✓** encerra (pede a data de fim) e **✕** exclui o afastamento e os abonos dele.
4. Filtros Ativos, Encerrados e Todos, e busca por nome ou tipo.

## Dúvidas comuns

- **Um colaborador não aparece na aba Férias.** Confira se a ficha está ativa e tem data de admissão, e se o Modelo de Contrato dele paga férias (Parâmetros).
- **Quero mudar o gozo, mas está travado.** O pagamento já foi fechado: reabra na aba Pagamento e depois mude o agendamento.
- **Holerite + contrato não fecha.** Falta importar o recibo de férias da contabilidade daquele ano (📥 Importar Aviso + Recibo), ou digite o total.
- **Um PDF ficou "⚠ Não identificado".** O CPF do PDF não bate com nenhuma ficha. Confira o CPF na Ficha do Funcionário, ou escolha o colaborador na linha.
- **O colaborador saiu e voltou.** Religue pela ficha (REATIVAR pede a nova admissão). Os períodos do vínculo antigo saem da lista.
