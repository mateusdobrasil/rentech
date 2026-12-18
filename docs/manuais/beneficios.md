# Benefícios

## Visão geral

**Onde fica:** Painel → RH → **Benefícios**. A tela tem três abas:

- **🎁 Cadastro de Benefícios:** o que cada colaborador recebe, o **📊 Gerar Grid** do mês e o **✓ Gerar Benefício**.
- **📅 Benefícios por Mês:** quem recebeu em cada competência e a situação do pagamento.
- **🗓️ Recesso / Ausência:** o recesso (ex.: fim de ano) ou outra ausência e quem fica em casa nele, para o benefício não pagar esses dias.

**Empresa:** escolha Rentech ou Alfa Light. Não existe "todas as empresas", e a Rentech vem selecionada. A escolha vale para a lista, o Grid, o Gerar Benefício, a aba por mês e os recessos. Escolhendo Alfa Light, o Grid e o pedido saem só com quem é da Alfa Light.

## Cadastrar o benefício do colaborador

Na linha do colaborador, **+ Add** (ou **+**, se ele já tem benefício) abre o cadastro:

- **Tipo** (VR, VT, cesta…) e **meio de pagamento** (Cartão Flash, transferência…). Tipos e meios novos são criados em **⚙ Tipos e Meios**.
- **Valor** (digite só os números: os dois últimos são os centavos, `3250` vira 32,50) e **modalidade**:

| Modalidade | Como entra no mês |
| --- | --- |
| **Dias úteis** | valor do dia × dias úteis trabalhados no mês |
| **Dias fixos** | valor do dia × os dias informados, sem passar dos dias úteis trabalhados |
| **Valor único** | o valor cheio no mês inteiro trabalhado; mês incompleto = valor ÷ 22 × dias úteis trabalhados, até o valor cheio |

- **VR/VA abaixo do mínimo da Convenção Coletiva** (R$ 32,00/dia em 2026/2027) aparece com ⚠ no cadastro e na lista. O valor único mensal é comparado por ÷ 22. É só aviso; veja o manual Convenção Coletiva.
- **✏️** edita, **🕐** mostra o histórico e **✕** remove. Remover só desativa e guarda o histórico; em **👁 Mostrar removidos** dá para **↺ Reativar** com os valores de antes.

## Como o valor do mês é calculado

O mês é contado em **dias úteis**: segunda a sexta, menos os feriados da empresa do colaborador. Depois entram as regras:

- **Admissão no meio do mês:** conta a partir da admissão.
- **Desligamento marcado** (aviso prévio, saída já combinada): conta só até a data de desligamento. Desligamento antes do mês = sem benefício no mês.
- **Inativo:** fica fora do mês, sem proporcional.
- **Férias agendadas:** os dias úteis em gozo **não contam**. No Grid, a célula mostra o desconto, por exemplo `35,00×9 (−12d férias)`.
- **Recesso:** os dias úteis entre as datas do colaborador no recesso (aba 🗓️ Recesso / Ausência) **não contam**. Dia que já é férias conta só como férias. No Grid: `35,00×14 (−5d recesso)`.
- **Valor único:** mês inteiro trabalhado = valor cheio. Mês incompleto (admissão, desligamento, férias ou recesso) = valor ÷ 22 × dias úteis trabalhados, no máximo o valor cheio. Exemplo: R$ 440 com 18 dias trabalhados = R$ 360.
- Quem não tem nenhum dia útil trabalhado no mês (férias o mês todo, por exemplo) fica fora do Grid.

> O recesso entra no cálculo **quando o Grid é gerado**. Benefício já gerado (pedido Flash ou lote) não muda sozinho: cadastre o recesso antes do Gerar Grid do mês.

## Gerar Grid e Gerar Benefício

1. Escolha a **competência** e clique em **📊 Gerar Grid**. O título mostra o mês e a empresa.
2. **Base dos valores:** **Cadastro em 01/MM** (o cadastro como estava no começo da competência; padrão para o mês atual e os passados) ou **Cadastro atual**.
3. Cada colaborador tem uma caixa. Quem já teve benefício gerado no mês aparece com **⚠ já gerado** (ou **✓ registrado pago**) e nasce desmarcado.
4. **⬇ Conferência** baixa uma planilha só para conferir; não grava nada.
5. **✓ Gerar Benefício** grava tudo de uma vez:
   - **Cartão Flash:** baixa o arquivo para a Flash e registra o pedido.
   - **O restante** (transferência) fica disponível em Financeiro → RH, fonte **Benefícios**, na mesma competência.

Trocar o mês, a base ou a **empresa** com o Grid aberto trava o **Gerar Benefício** até clicar em **Atualizar**.

## Recesso / Ausência

Para quem **não tem férias** mas fica em casa no recesso, como o de fim de ano. Sem o recesso cadastrado, essas pessoas recebem o mês cheio.

1. Na aba **🗓️ Recesso / Ausência**, com a empresa escolhida, clique em **➕ Novo recesso**.
2. Dê um nome (ex.: *Recesso de fim de ano 2026*) e as **datas padrão**: **De** é o primeiro dia de recesso e **Até**, o último. Os dois dias contam como recesso.
3. Marque os colaboradores que entram (**☑ Marcar todos** e a busca ajudam). Cada um marcado começa com as datas padrão.
4. **Quem sai ou volta em outra data:** mude só as datas da linha dele. A linha fica com a borda amarela, para mostrar que não segue o padrão.
5. **💾 Salvar recesso.**

Detalhes:

- Pode haver mais de um recesso, por exemplo um por grupo. Cada recesso aparece como um cartão: **▼ Ver** mostra quem está nele e as datas de cada um (em amarelo, as que fogem do padrão), **✏️ Editar** e **🗑 Excluir**.
- Mudar as datas padrão no editor leva junto as linhas que ainda estavam nelas. **↺ Datas padrão nos marcados** volta todos os marcados para o padrão.
- Quem tem **férias agendadas** que encostam no recesso aparece com o aviso 🏖. Não precisa tirar ninguém: os dias de férias são descontados como férias e não contam duas vezes.
- O recesso pode passar de um mês para o outro (ex.: 22/12 a 02/01). Cada mês desconta só os seus dias úteis, e feriados e fins de semana não entram na conta.
- Só entram colaboradores ativos da empresa escolhida.

## Pedidos Flash

Em **🧾 Pedidos Flash**, os pedidos do mês. Depois de pagar na plataforma da Flash, confirme aqui com a data. Use **Cancelar** quando o arquivo foi gerado mas não vai ser pago: os colaboradores daquele pedido voltam a ficar disponíveis.

## Benefícios por Mês

Escolha a competência (‹ ›) e a empresa. Para cada colaborador aparecem:

- os valores do mês e a parte **Flash** e **Lote**;
- a situação de cada parte: pago, pendente ou cancelado.

Filtros **✓ Recebeu** e **⏳ Pendente**, busca e **⬇ CSV**.

**📝 Registrar mês pago por fora:** para competência paga fora do sistema (por exemplo, adiantada no mês anterior). Grava o histórico já como pago, sem baixar arquivo Flash e sem mandar nada para o lote. Usa a empresa escolhida.

## Dúvidas comuns

- **Escolhi Alfa Light e o Grid trouxe todo mundo.** Clique em **Atualizar**: o Grid é da empresa que estava escolhida quando foi gerado.
- **O VR de alguém veio menor.** Veja a célula no Grid: férias agendadas, recesso, admissão ou desligamento no mês reduzem os dias.
- **Cadastrei o recesso e o Grid não mudou.** Clique em **Atualizar** no Grid. Se o benefício do mês já foi gerado, cancele o pedido Flash (se houver) e gere de novo.
- **O valor único veio quebrado.** O mês não foi inteiro trabalhado (férias, recesso, admissão ou desligamento): vale valor ÷ 22 × dias.
- **Gerei o benefício errado.** Cancele o pedido Flash, se houver, e gere de novo: o colaborador volta a ficar disponível.
