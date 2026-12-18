# Pagamentos pelo Itaú (OP e lote)

## Visão geral

Os pagamentos do sistema saem da conta do Itaú por dois caminhos:

| Caminho | O que paga | Onde |
| --- | --- | --- |
| **API do Itaú** (botão ↗ Enviar ao banco) | PIX por chave, PIX por agência/conta e PIX por QR Code / copia e cola | Financeiro → Lotes de Pagamento |
| **Arquivo SISPAG** (enviado no Itaú Empresas) | Boleto só com código de barras, além dos arquivos de PIX e TED | Financeiro → Lotes de Pagamento → botões 📄 SISPAG Itaú |

Nos dois casos o pagamento ainda é **aprovado no Itaú Empresas** antes de sair.

## Forma de pagamento na OP

Na Nova OP, em **Dados Bancários para Pagamento**, escolha a **Forma**:

| Forma | O que informar | Como sai |
| --- | --- | --- |
| PIX | Tipo de Chave e a chave | API (Enviar ao banco) |
| PIX com Tipo de Chave **QR Code / copia e cola** | O código PIX copia e cola | API (Enviar ao banco) |
| Transferência (TED/DOC) | Banco, agência e conta | API, como PIX por agência/conta |
| Boleto bancário | A linha digitável | Arquivo 📄 SISPAG Itaú (Boletos) |
| Dinheiro | — | Pagamento manual |

## Boleto com QR Code PIX (copia e cola)

Muitos boletos trazem também um **QR Code PIX** (boleto híbrido). Nesse caso, pague pelo PIX: ele vai pela API, sem arquivo, e cai na hora.

1. Na Nova OP, escolha **Forma = PIX** e **Tipo de Chave = QR Code / copia e cola**.
2. Cole o **PIX copia e cola** do boleto (o código que começa com `000201`). Não é a linha digitável.
3. Clique em **🔎 Conferir QR Code**. O sistema mostra o recebedor, o valor do QR e se a cobrança ainda aceita pagamento.
4. Lance os itens da OP com o **mesmo valor do QR Code**.
5. Salve. O sistema confere de novo e não deixa salvar se:
   - o código estiver incompleto ou alterado (dígito de conferência errado);
   - o valor do QR for diferente do total da OP (o Itaú recusaria o pagamento);
   - a cobrança já estiver paga, vencida ou cancelada no banco do recebedor.

Se o banco do recebedor não responder na hora, a OP é salva e o Itaú confere o valor no envio do lote.

Depois de aprovada, a OP entra no lote como **PIX QR Code**, com o nome do recebedor, e sai no **↗ Enviar ao banco**, junto com os outros PIX. Ela não entra no arquivo 📄 SISPAG Itaú (PIX), que é só para PIX por chave.

**Boleto só com código de barras:** continua pela Forma = Boleto bancário e pelo arquivo 📄 SISPAG Itaú (Boletos). O Itaú não tem API para pagar boleto pelo código de barras.

## Lote e envio ao banco

1. Em **Financeiro → Lotes de Pagamento**, monte e salve o lote com as OPs aprovadas.
2. Clique em **↗ Enviar ao banco**. Os PIX (por chave, por QR Code e por agência/conta) vão pela API do Itaú, na data de pagamento do lote.
3. Aprove os pagamentos no **Itaú Empresas**.
4. Os boletos só com código de barras saem pelo botão **📄 SISPAG Itaú (Boletos)**: envie o arquivo no Itaú Empresas e, depois, importe o retorno na aba **📥 Retorno de Arquivo**.

Se o Itaú recusar um item, o motivo aparece na linha do lote. No PIX por QR Code, o motivo mais comum é **908 — Valor do pagamento divergente do valor do qrcode**: corrija a OP com o valor do QR e envie de novo.
