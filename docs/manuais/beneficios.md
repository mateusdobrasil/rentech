# Benefícios

## Visão geral

**Onde fica:** Painel → RH → **Benefícios**. A tela tem duas abas:

- **🎁 Cadastro de Benefícios:** o que cada colaborador recebe, o **📊 Gerar Grid** do mês e o **✓ Gerar Benefício**.
- **📅 Benefícios por Mês:** quem recebeu em cada competência e a situação do pagamento.

**Empresa:** escolha Rentech ou Alfa Light. Não existe "todas as empresas", e a Rentech vem selecionada. A escolha vale para a lista, o Grid, o Gerar Benefício e a aba por mês. Escolhendo Alfa Light, o Grid e o pedido saem só com quem é da Alfa Light.

## Cadastrar o benefício do colaborador

Na linha do colaborador, **+ Add** (ou **+**, se ele já tem benefício) abre o cadastro:

- **Tipo** (VR, VT, cesta…) e **meio de pagamento** (Cartão Flash, transferência…). Tipos e meios novos são criados em **⚙ Tipos e Meios**.
- **Valor** e **modalidade**:

| Modalidade | Como entra no mês |
| --- | --- |
| **Dias úteis** | valor do dia × dias úteis trabalhados no mês |
| **Dias fixos** | valor do dia × os dias informados, sem passar dos dias úteis trabalhados |
| **Valor único** | o valor cheio no mês inteiro trabalhado; mês incompleto = valor ÷ 22 × dias úteis trabalhados, até o valor cheio |

- **✏️** edita, **🕐** mostra o histórico e **✕** remove. Remover só desativa e guarda o histórico; em **👁 Mostrar removidos** dá para **↺ Reativar** com os valores de antes.

## Como o valor do mês é calculado

O mês é contado em **dias úteis**: segunda a sexta, menos os feriados da empresa do colaborador. Depois entram as regras:

- **Admissão no meio do mês:** conta a partir da admissão.
- **Desligamento marcado** (aviso prévio, saída já combinada): conta só até a data de desligamento. Desligamento antes do mês = sem benefício no mês.
- **Inativo:** fica fora do mês, sem proporcional.
- **Férias agendadas:** os dias úteis em gozo **não contam**. No Grid, a célula mostra o desconto, por exemplo `35,00×9 (−12d férias)`.
- **Valor único:** mês inteiro trabalhado = valor cheio. Mês incompleto (admissão, desligamento ou férias) = valor ÷ 22 × dias úteis trabalhados, no máximo o valor cheio. Exemplo: R$ 440 com 18 dias trabalhados = R$ 360.
- Quem não tem nenhum dia útil trabalhado no mês (férias o mês todo, por exemplo) fica fora do Grid.

## Gerar Grid e Gerar Benefício

1. Escolha a **competência** e clique em **📊 Gerar Grid**. O título mostra o mês e a empresa.
2. **Base dos valores:** **Cadastro em 01/MM** (o cadastro como estava no começo da competência; padrão para o mês atual e os passados) ou **Cadastro atual**.
3. Cada colaborador tem uma caixa. Quem já teve benefício gerado no mês aparece com **⚠ já gerado** (ou **✓ registrado pago**) e nasce desmarcado.
4. **⬇ Conferência** baixa uma planilha só para conferir; não grava nada.
5. **✓ Gerar Benefício** grava tudo de uma vez:
   - **Cartão Flash:** baixa o arquivo para a Flash e registra o pedido.
   - **O restante** (transferência) fica disponível em Financeiro → RH, fonte **Benefícios**, na mesma competência.

Trocar o mês, a base ou a **empresa** com o Grid aberto trava o **Gerar Benefício** até clicar em **Atualizar**.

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
- **O VR de alguém veio menor.** Veja a célula no Grid: férias agendadas, admissão ou desligamento no mês reduzem os dias.
- **O valor único veio quebrado.** O mês não foi inteiro trabalhado (férias, admissão ou desligamento): vale valor ÷ 22 × dias.
- **Gerei o benefício errado.** Cancele o pedido Flash, se houver, e gere de novo: o colaborador volta a ficar disponível.
