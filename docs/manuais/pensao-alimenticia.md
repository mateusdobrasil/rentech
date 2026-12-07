# Pensão Alimentícia

## Visão geral

**Onde fica:** RH → Holerites, colaborador aberto, aba **💵 Bônus e Descontos**, quadro **⚖️ Pensão Alimentícia** (abaixo de Bônus e Débitos).

A pensão é descontada do colaborador e repassada ao beneficiário por uma **OP** (Ordem de Pagamento), que vence **na mesma data do pagamento** do colaborador:

| Pagamento | Onde desconta | Quando a OP nasce | Vencimento da OP |
| --- | --- | --- | --- |
| Holerite do mês | Débito **PENSÃO** no holerite | Ao **fechar a folha** do mês | 5º dia útil do mês seguinte |
| 13º (Via Empresa) | Em cada parcela | Ao **fechar o 13º** (uma OP por parcela) | 30/11 e 20/12 (dia útil anterior, se cair em fim de semana ou feriado) |
| Férias (Via Empresa) | No total das férias | Ao **fechar o pagamento** das férias | 2 dias antes do início do gozo (ou hoje, se já passou) |

A OP sai com a natureza **PENSÃO ALIMENTÍCIA** (03 - RH / 3.4 SALARIO), em nome do beneficiário, com os dados de pagamento do cadastro. Como qualquer OP nova, avisa por e-mail, WhatsApp e push, vai para o PrimeStart como Conta a Pagar e entra no lote do Financeiro → RH pela fonte **Ordem de Pagamento**.

## Cadastrar a pensão

1. Abra o colaborador em RH → Holerites, aba **💵 Bônus e Descontos**.
2. No quadro **⚖️ Pensão Alimentícia**, clique em **+ ADICIONAR**.
3. Preencha:
   - **Descrição** (opcional): aparece no holerite e na OP. Ex.: PENSÃO — FILHOS (PROC. 1001234-56).
   - **Tipo:** **Percentual** ou **Valor fixo**.
   - **Percentual** e **Sobre** (só em percentual). A base é escolhida em cada pensão:
     - **Salário (base + complemento):** o salário do mês (Salário Folha + complemento do contrato), proporcional a admissão, desligamento e férias.
     - **Só o Salário Folha:** só o salário base CLT do mês.
     - **Bruto sem VR/VT:** todos os créditos do holerite (salário, horas extras, diárias, bônus), menos VR e VT.
   - **Competência inicial** e, se houver, **Competência final**. Sem final, vale até ser encerrada.
   - **Usar o valor descontado pela contabilidade** (opcional): veja abaixo.
   - **Desconta no 13º** e **Desconta nas férias** (em percentual ou com o valor da contabilidade; marcados por padrão).
   - **Beneficiário:** nome, CPF e celular (obrigatórios, porque a OP exige).
   - **Pagamento:** **PIX** (tipo da chave e chave) ou **Transferência** (banco, agência, conta e tipo de conta).
   - **Observação:** nº do processo, vara etc.
4. Clique em **Salvar** da aba (o mesmo dos bônus e descontos).

Cada pensão mostra o **desconto do mês aberto** com a conta (ex.: 30% × R$ 3.000,00) e as **OPs já geradas** (pendente, paga ou reprovada).

**Encerrar:** preencha a **Competência final**. Uma pensão que já gerou OP não pode ser excluída, só encerrada.

## No holerite do mês

A pensão aparece nos débitos como **PENSÃO**, com a descrição da pensão, e reduz o líquido a receber. O holerite em PDF (assinatura) traz a mesma linha.

Ao **fechar a folha**, a tela mostra as OPs criadas. Se a folha for **reaberta** e fechada de novo, a OP pendente é **atualizada** (valor e vencimento), sem duplicar. Se a OP já foi paga e o valor mudou, o sistema avisa para acertar a diferença à parte.

Se a pensão deixou de valer (encerrada ou excluída) e a folha foi fechada de novo, a OP antiga **continua aberta** e o sistema avisa: reprove-a em OPs.

**Faltas** não reduzem a base da pensão. Em **contrato só documental**, a pensão não é descontada aqui: o holerite vem pronto da contabilidade, que faz o desconto. Ao fechar a folha, a OP do beneficiário sai com o **valor lido no holerite da contabilidade** (veja Conferência com a contabilidade).

## No 13º e nas férias

Só valem as pensões em **percentual** com **Desconta no 13º** / **Desconta nas férias** marcado, ativas no mês do pagamento (13º: novembro para a 1ª parcela, dezembro para a 2ª; férias: mês do início do gozo). A base é o valor pago (a parcela ou o total das férias).

- Na tela do 13º e na aba **Pagamento** das férias, aparece **⚖️ − R$ X pensão** abaixo do valor.
- O holerite (prévia e assinatura) mostra a pensão nos débitos, e o líquido já vem descontado.
- No lote do Financeiro → RH, a parcela do 13º e as férias entram **já sem a pensão**, com a observação do desconto. O beneficiário recebe pela OP.

Via Contabilidade (13º e férias): o desconto é feito no holerite da contabilidade, e a OP do beneficiário é gerada com o valor lido, pelo botão **Gerar OP** da conferência.

## Conferência com a contabilidade

No fim do quadro **⚖️ Pensão Alimentícia** fica a tabela **🔍 Conferência com a contabilidade**. O sistema lê a linha de pensão (e o INSS) nos PDFs da contabilidade já importados:

- **Holerite mensal:** os 6 últimos meses;
- **13º:** 1ª e 2ª parcela;
- **Recibo de férias:** do ano.

A primeira leitura acontece ao abrir o colaborador. A tabela mostra, para cada pagamento:

| Coluna | O que é |
| --- | --- |
| Contabilidade | Pensão descontada no PDF, com o percentual (referência) e o INSS |
| Nosso / OP | O que o nosso pagamento fechado descontou (pensões + desconto lançado à mão com "PENSÃO" na descrição). Quando quem paga é a contabilidade, o valor da OP |
| Diferença | ✓ bate, ou ⚠ com a diferença (contabilidade − nosso) |

A regra de qual valor vale:

- **Recebe pela nossa folha** (e 13º/férias **Via Empresa**): o desconto é o nosso e a OP sai com o nosso valor. Uma ⚠ indica que o cadastro da pensão (percentual, base, "Desconta no 13º/férias") está diferente do que a contabilidade aplicou. Ao fechar a folha, o 13º ou as férias, o sistema também avisa se o documento da contabilidade já estiver importado e a pensão diferir.
- **Quem paga é a contabilidade** (contrato só documental; 13º/férias **Via Contabilidade**): ela desconta, e a OP sai com o valor lido. Na folha mensal a OP nasce ao fechar; se o holerite ainda não tinha sido importado, ou no 13º/férias, use **Gerar OP** na linha.

**↻ Reler** lê o PDF de novo (ex.: depois de trocar o arquivo). Reimportar o documento também apaga a leitura anterior.

## Usar o valor descontado pela contabilidade

Quando a contabilidade calcula a pensão de um jeito que o nosso percentual não reproduz (ex.: 33,33% sobre o valor menos o INSS), marque **Usar o valor descontado pela contabilidade** na pensão. Em cada pagamento pela nossa folha:

| Pagamento | Valor usado no desconto e na OP |
| --- | --- |
| Holerite do mês | Pensão lida no holerite da contabilidade do mês |
| 13º (Via Empresa) | Pensão lida no holerite do 13º da parcela |
| Férias (Via Empresa) | Pensão lida no recibo de férias da contabilidade do ano |

- O documento precisa estar **importado antes de fechar** o pagamento. Sem ele, vale o percentual (ou o valor fixo, só no holerite do mês), e a fórmula avisa "documento da contabilidade ainda não lido".
- Se o documento da contabilidade não tem pensão, o desconto fica zerado.
- Com mais de uma pensão no colaborador, cada linha de pensão do documento vai para uma pensão, na ordem do cadastro. Se a quantidade não bater, vale o cálculo normal.
- Se o pagamento já estava fechado, **reabra e feche de novo** para o novo valor valer. A OP pendente é atualizada.

## Dúvidas comuns

**A OP não foi gerada.**
A tela avisa o motivo. Os mais comuns: CPF ou celular do beneficiário inválido, ou o SQL da pensão ainda não rodou.

**O Relatório Custo da Folha mostra a pensão?**
Sim. A OP da pensão paga pelo lote conta como salário, 13º ou férias, conforme o pagamento de origem.

**Posso cadastrar mais de uma pensão para o mesmo colaborador?**
Sim. Cada uma tem o seu beneficiário, a sua base e a sua OP.
