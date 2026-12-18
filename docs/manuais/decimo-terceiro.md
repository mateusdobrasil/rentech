# 13º Salário

## Visão geral

**Onde fica:** Painel → RH → **13º Salário**.

No topo, escolha a **empresa** (Rentech ou Alfa Light; nunca as duas juntas, e a Rentech vem selecionada) e o **ano**. A tela mostra todos os colaboradores ativos da empresa em três listas:

| Lista | Quem entra | O que o RH faz |
| --- | --- | --- |
| 💰 **Via Empresa** | Contrato com "Recebe 13º Salário pela empresa?" marcado | Define as parcelas, fecha, envia para assinatura e paga pelo lote PIX do Itaú (baixa quando o Itaú confirma) |
| 🏢 **Via Contabilidade** | Contrato com "Entra na separação dos PDFs de holerite da contabilidade?" marcado (e que não é Via Empresa) | Importa os 2 holerites da contabilidade, lê o valor, envia o holerite para assinatura e paga pelo lote PIX do Itaú |
| 🚫 **Sem 13º Salário** | Quem não cai em nenhuma das duas | Confere se está certo: se alguém ali deveria receber, corrige o contrato |

**Onde se configura:** RH → Parâmetros, no Modelo de Contrato:

- **Recebe 13º Salário pela empresa?** só fica habilitada com **Recebe holerite (contabilidade)?** desmarcada. As duas juntas pagariam o 13º duas vezes; por isso, se você marcar o holerite da contabilidade, o 13º pela empresa é desmarcado na hora.
- **Entra na separação dos PDFs de holerite da contabilidade?** coloca o contrato na Via Contabilidade.

## Via Empresa: definir as parcelas

Cada linha mostra o colaborador, o cargo e o **📄 Salário folha** (o salário da folha na ficha, só para consulta), além de avos, bruto, 1ª parcela e 2ª parcela.

**Sem descontos:** a Via Empresa não desconta INSS nem IRRF. O valor de cada parcela é o que se paga.

**Valor sugerido:** sem digitar nada, a linha mostra:

- Bruto = salário ÷ 12 × avos do ano. O salário é o da folha ou, se ele estiver vazio, o do contrato.
- 1ª parcela = 50% do bruto (prazo legal: 30/11).
- 2ª parcela = bruto − 1ª parcela (prazo legal: 20/12).

**Digitar as parcelas:** os campos **1ª Parcela** e **2ª Parcela** aceitam o valor que a empresa vai pagar. Digite só os números: os dois últimos são os centavos (`150050` vira 1.500,50).

- O valor digitado é **exatamente o que se paga**. O bruto vira 1ª + 2ª.
- Digite **as duas**: com uma só preenchida, a outra conta como zero e a linha não fecha.
- Campos vazios = vale o valor sugerido (em cinza dentro do campo).

**👁 Prévia:** em cada linha, abre o holerite das duas parcelas (uma por página) com os valores que estão na tela naquele momento, digitados ou sugeridos, sem gravar e sem enviar nada. Use antes do **Fechar Todos** para conferir. Na linha já fechada, mostra os valores congelados.

## Via Empresa: fechar, assinar e pagar

1. **🔒 Fechar Todos** congela os valores de todas as linhas em aberto. Depois de fechado, mudança de salário não altera mais nada.
2. **O que não fecha** (fica de fora, e o aviso ao fechar diz quantas e quais):
   - **⛔ Sem data de admissão:** a ficha do funcionário está sem a data de admissão. Sem ela os avos não podem ser contados. Preencha a ficha e feche de novo.
   - **⛔ Valor zerado:** a 1ª ou a 2ª parcela está em zero.
3. Com a linha fechada, cada parcela tem os botões:
   - **📤 Assinatura**: gera o holerite da parcela e envia pela Autentique. A ficha precisa ter CPF e celular ou e-mail. Parcela zerada não é enviada.
   - **✓ Marcar paga**: só para pagamento feito fora do lote (TED manual, por exemplo). Dá para desfazer, menos quando foi paga pelo lote. Com a parcela **🏦 No banco**, no lugar do botão aparece o selo **No banco #N**: a baixa vem da confirmação do Itaú.
4. **🧪 Teste / ⚠ Real:** aparece no topo junto com os botões de assinatura (depois do fechamento, ou quando já há holerite da contabilidade importado). Em Teste (o padrão), o envio para assinatura não gasta documento do plano Autentique. Mude para Real só quando os valores estiverem conferidos.
5. **↺ Reabrir** pede o motivo e só funciona se nenhuma das parcelas estiver paga. A linha volta ao valor sugerido; digite de novo as parcelas, se for o caso.

**Holerite do 13º:** sai no mesmo modelo do holerite de salário ("Demonstrativo de Pagamento"), um por parcela, com o texto **13º Salário - 1ª parcela** ou **13º Salário - 2ª parcela**. Em Créditos vai a parcela; não há débitos, e o rodapé diz "valores definidos pela empresa". Depois de assinado, o funcionário vê o holerite no Portal com esse mesmo nome.

**Pagamento:** em Financeiro → RH, monte o lote com a fonte **13º Integral — 1ª Parcela** ou **13º Integral — 2ª Parcela** (grupo Avulsos) e envie ao banco pela API PIX do Itaú. Parcela zerada não entra. Veja abaixo, em **Baixa do pagamento**, como a parcela passa a paga.

**Pensão alimentícia:** quem tem pensão em percentual com "Desconta no 13º" mostra **⚖️ − R$ X pensão** abaixo da parcela. Ao fechar, a pensão de cada parcela fica gravada, o holerite traz o débito e o lote paga a parcela já sem ela. O beneficiário recebe por uma OP criada no fechamento (vence em 30/11 e 20/12). Veja o manual **Pensão Alimentícia**.

**📤 Enviar assinaturas (todos de uma vez):** no topo da tela, escolha a **1ª parcela** ou a **2ª parcela** e clique em **📤 Enviar assinaturas**. O número no botão é quantos vão sair: todos os **fechados da Via Empresa** com aquela parcela ainda não paga e com valor, e todos da **Via Contabilidade** com o holerite daquela parcela importado. Quem já está **Enviado**, **Visualizado** ou **Assinado** fica de fora; Rejeitado e Cancelado entram de novo. Os envios saem um por vez, e no fim aparece quantos foram e a lista dos que não saíram, com o motivo (ficha sem CPF, sem celular e e-mail…). Vale o mesmo 🧪 Teste / ⚠ Real do topo.

**Acompanhar as assinaturas:** RH → Assinaturas, aba **13º Salário**. O botão **↻ Atualizar Todas** consulta de uma vez, na Autentique, todas as parcelas ainda Enviadas ou Visualizadas (respeitando os filtros de empresa e colaborador) e mostra o que mudou. Para uma só, use o **↻ Consultar** da linha.

## Via Contabilidade: importar os holerites

A contabilidade manda **dois holerites**, um para cada parcela. Importe cada um separadamente:

1. Na tela do 13º, na seção **Via Contabilidade**, clique em **📄 Separar Holerites do 13º**. A lista de colaboradores é a da empresa escolhida no alto.
2. Informe o **Ano** e a **Parcela** (1ª ou 2ª). Uma parcela não substitui a outra.
3. Envie o PDF, confira o nome de cada página e salve. A lista do 13º se atualiza sozinha.

O Separar Holerites de RH → Holerites não tem mais o tipo 13º.

Na tela do 13º, cada colaborador mostra a **1ª Parcela** e a **2ª Parcela**:

- O valor lido do holerite, ou **⏳ aguardando leitura** se o valor ainda não foi lido.
- **⚠ Não importado** quando o holerite daquela parcela ainda não entrou.
- **👁 Ver** abre o PDF.
- **📤 Assinatura** envia pela Autentique o próprio holerite da contabilidade daquela parcela (a ficha precisa ter CPF e celular ou e-mail). Embaixo aparece a situação: **— Assinatura pendente**, **📤 Enviado**, **👁 Visualizado** ou **✅ Assinado**. Depois de assinado o botão some. Para mandar para todos de uma vez, use **📤 Enviar assinaturas** no topo.

**🔍 Ler valores (OCR)** lê de uma vez os holerites das duas parcelas que ainda estão sem valor. **🔄 Reler tudo** lê de novo, inclusive os que já tinham valor. As falhas aparecem numa lista vermelha; nesse caso, confira o PDF e digite o valor no lote do Financeiro RH.

**Pagamento:** em Financeiro → RH, marque a fonte **13º Salário (contabilidade)**. Aparece o campo **13º (contabilidade) — parcela**: escolha a 1ª ou a 2ª. Cada lote paga uma parcela. Envie ao banco pela API PIX, como na Via Empresa: a baixa funciona igual (veja **Baixa do pagamento**).

**No holerite mensal:** o Resumo de Recebimentos mostra a 1ª parcela no holerite de competência **novembro** e a 2ª no de **dezembro**.

## Baixa do pagamento (lote PIX)

Vale para a Via Empresa e para a Via Contabilidade. Cada parcela passa por duas etapas:

1. **🏦 No banco (lote #N):** o lote foi enviado em Financeiro → RH e a API do Itaú aceitou o PIX. A parcela já sai dos próximos lotes, para não pagar em dobro, mas **ainda não está paga**: falta autorizar no Itaú Empresas.
2. **✅ Paga (lote #N):** o Itaú confirmou o pagamento como **Efetuado**.

**Como a confirmação chega:** depois de autorizar no Itaú Empresas, clique em **🏦 Conferir pagamentos no banco** no topo da tela do 13º. O botão só aparece quando há parcela no banco, e o número nele é quantas são. Ele consulta cada pagamento no Itaú: os efetuados ficam pagos, e os que ainda estão pendentes aparecem numa lista. A baixa também acontece sozinha quando alguém consulta o status no Financeiro (**Consultar status atual** no lote ou **Atualizar status** no Relatório de Lote).

**Se o Itaú recusar ou o pagamento expirar:** em Financeiro → RH, use **Reabrir para reenvio** no item. A parcela volta a ficar a pagar e pode entrar em outro lote.

**Enquanto está no banco:** o **✓ Marcar paga** e o **↺ Reabrir** do 13º ficam bloqueados. A baixa vem da confirmação do Itaú.

## Sem 13º Salário

Lista os colaboradores ativos da empresa que não estão em nenhuma das duas listas, com o motivo:

- **Sem Modelo de Contrato na ficha.** Preencha o contrato na ficha do funcionário.
- **Modelo de Contrato não existe em Parâmetros.** O nome na ficha não bate com nenhum contrato cadastrado. Corrija a ficha ou cadastre o contrato.
- **"Recebe 13º pela empresa" sem efeito.** O contrato tem a opção marcada, mas também recebe holerite da contabilidade. Escolha um dos dois em Parâmetros.
- **O contrato não tem nenhuma das duas opções.** Normal para quem não tem direito ao 13º (freelancer, PJ). Se a pessoa deveria receber, ajuste o contrato em Parâmetros.

Quando ninguém fica de fora, a lista mostra **"✓ Todos os colaboradores ativos desta empresa estão em Via Empresa ou Via Contabilidade"**.

## Dúvidas comuns

- **O colaborador não aparece em nenhuma lista.** A tela mostra só os ativos da empresa escolhida no topo. Confira se a ficha está ativa e na empresa certa.
- **Digitei a parcela errada e já fechei.** Use **↺ Reabrir** (só antes de qualquer parcela ir para o banco ou ser paga), digite de novo e feche.
- **Autorizei no Itaú e a parcela continua "🏦 No banco".** Clique em **🏦 Conferir pagamentos no banco**. Se o Itaú ainda não marcou como Efetuado, ela aparece na lista de pendentes; confira de novo mais tarde.
- **A parcela não aparece no lote do Financeiro RH.** Ela já está no banco ou paga (veja o selo na tela do 13º). Na Via Contabilidade, confira também se o holerite daquela parcela foi importado.
- **O Itaú recusou o PIX.** Em Financeiro → RH, use **Reabrir para reenvio** no item do lote. A parcela volta a ficar a pagar.
- **Importei o holerite na parcela errada.** Importe de novo o PDF certo em cada parcela: a nova importação substitui a da mesma parcela.
- **Holerites do 13º importados antes de 28/11/2026 não aparecem.** Eles foram gravados no formato antigo (só o ano). Importe de novo escolhendo a parcela.
- **A assinatura não saiu: "CPF ausente ou inválido".** Preencha o CPF, e o celular ou o e-mail, na ficha do funcionário e envie de novo.
