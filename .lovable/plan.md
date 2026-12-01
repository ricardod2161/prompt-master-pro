# Auditoria somente leitura do RestaurantOS: achados e plano de correção

Nada foi alterado. Classificação: [código] = evidência só no código; [teste] = existe teste automatizado (não executado nesta auditoria); [real] = precisa de validação em ambiente isolado.

## Alta prioridade
1. Pagamento online sem login do chamador: `create-order-payment/index.ts:11-48` e `supabase/config.toml:18-19`. Basta conhecer os IDs do pedido e da unidade. [código]
2. O mesmo pedido pode ser cobrado várias vezes: o sistema não confere se o pedido já foi pago e só bloqueia repetição dentro da mesma sessão de pagamento, não do mesmo pedido (`create-order-payment:58-109`, migração SESSION:559-581). [código]
3. Pedidos cancelados ou antigos ainda podem gerar cobrança (`create-order-payment:39-63`). [código]
4. Envio de WhatsApp em conexões manuais (legadas) chama o endereço salvo sem lista de servidores permitidos e sem bloquear redirecionamentos (`send-bill-receipt:142-153`, `send-whatsapp-message:120`, `send-order-notification:867`), ao contrário do `whatsapp-connect`. [código]
5. Qualquer membro da unidade (garçom, cozinha) pode aprovar ou recusar pagamentos e alterar pedidos pelo banco. A permissão confere só se a pessoa pertence à unidade, não o papel dela (`has_unit_access` BASE:369-382; SESSION:367-380). [código]
6. No WhatsApp, quem é gerente em uma unidade e só membro em outra passa como gerente na segunda (`whatsapp-connect/index.ts:41-48`). [real, depende do modelo de papéis]
7. O estoque não é baixado automaticamente nas vendas: nenhuma venda consome a ficha técnica (`product_ingredients`). Só movimentos manuais baixam o estoque. [código]
8. O pedido do PDV/balcão é gravado em várias etapas separadas, com preço vindo do navegador (`src/hooks/useOrders.ts:128-201`). Se uma etapa falhar, o pedido fica pela metade ou duplicado. [código]
9. Quitar a conta marca como concluídos também os pedidos ainda pendentes ou em preparo, e a mesa é liberada (SESSION:387-405). Pode sumir comida da tela da cozinha. [real]
10. Os registros do WhatsApp ainda guardam telefone, trechos de áudio transcrito e respostas do provedor (`whatsapp-webhook:426,1582,1638,1662,2030`). [código]
11. O bloqueio por plano (`SubscriptionGate.tsx:44-50`) só existe na tela. O banco não confere o plano. [código]

## Média prioridade
12. O QR Code da mesa pode ser reutilizado em outras ocupações para fazer pedidos depois. Já há teste para token inválido e preço adulterado [teste: security-1b/1c]. [código]
13. Pedido público sem proteção contra envio repetido: se a resposta se perder, um novo envio cria outro pedido. [código]
14. Um pagamento pendente registrado pelo cliente já reserva saldo da conta até a equipe recusar (SESSION:293-341). [código + teste de concorrência existe]
15. O faturamento conta pedidos não pagos (`useDashboard.ts:151-159`, `Reports.tsx:51-55`). [código]
16. Os relatórios só consideram os primeiros 500 pedidos do período (`Reports.tsx:45-53`). [código]
17. Fechar o caixa não está ligado à confirmação da conta, e o próprio fechamento grava em etapas separadas (`useCashRegister.ts:134-165`). [real]
18. Comprovantes só são reenviados quando alguém clica em reenviar. Não há envio automático, e um envio interrompido não aparece para novo envio (`PendingBillPayments.tsx`). [código]
19. Comprovante pode sair duas vezes se o servidor cair entre o envio e a gravação, e uma falha ao gravar o resultado não é verificada (`send-bill-receipt:148-177`). [código]
20. A chave do webhook fica no endereço, que pode aparecer em registros de acesso; a chave global vale para qualquer unidade (`whatsapp-webhook:1880-1932`). [teste para chave ausente ou errada]
21. O início dos 14 dias grátis é recalculado a partir das unidades vinculadas em cada consulta e não fica gravado. Remover vínculos pode reiniciar o período (`check-subscription:83-102`). [código]
22. O delivery grava em etapas separadas, ignora erros e não confere se entregador e pedido são da mesma unidade (`useDelivery.ts:112-146`). [real]
23. Duas ferramentas de migração convivem: a pasta drizzle e a pasta supabase. [código]
24. Recriar o banco do zero pela sequência de migrações não foi testado, e as permissões podem divergir. [real]

## O que está publicado
Não confirmei. O código lido é o do projeto, não as funções publicadas. A última correção da troca de número da zintra não foi publicada, por decisão sua.

## Proteções confirmadas no código
Preço do pedido por QR calculado no servidor; contas isoladas por ocupação da mesa; assinatura do Stripe e controle de eventos; robô desligado é respeitado; troca e adoção de número protegidas; sem cache privado no app instalado; só chave pública no navegador.

## Ordem sugerida de correção
1. Pagamento online: exigir login ou o token do QR, recusar pedido pago, cancelado ou antigo, e não permitir mais de uma cobrança por pedido (itens 1-3).
2. Envio de WhatsApp: aplicar a mesma lista de servidores permitidos e bloquear redirecionamentos (item 4); reduzir dados pessoais nos registros (item 10).
3. Permissões por papel no banco: aprovar pagamento e fechar caixa só para caixa, gerente ou admin; papel conferido por unidade (itens 5, 6, 11).
4. Pedido do PDV numa única operação no servidor, com preço do servidor (item 8); separar pagamento de preparo (item 9).
5. Baixa automática de estoque na venda e estorno no cancelamento (item 7).
6. Relatórios: faturamento por pagamentos recebidos e sem limite de 500 pedidos (itens 15-16).
7. Itens 12-14 e 17-24.

## Testes de aceite pendentes (ambiente isolado)
- Stripe em modo de teste: duas cobranças do mesmo pedido, pedido cancelado ou já pago, evento repetido, pagamento depois do cancelamento.
- Ciclo completo: pedido por QR com tamanho escolhido, cozinha, pagamento parcial, antecipado e total, comprovante, fechamento do caixa e próxima ocupação.
- Estoque: vender produto com ficha técnica pelo QR, PDV e WhatsApp, depois cancelar.
- Permissões feitas direto no banco com garçom, cozinha, caixa, gerente e usuário de duas unidades (exige `QA_STAFF_ACCESS_TOKEN`).
- WhatsApp: servidor não permitido, redirecionamento, tempo esgotado, queda antes de gravar o comprovante, troca de número real na zintra.
- Plano: liberação manual vencida ou revogada, Stripe fora do ar, acesso direto depois do vencimento.
- Privacidade: permissões finais publicadas para visitante e para outra unidade, regras dos arquivos, registros de acesso.
- Publicação: recriar o banco pelas migrações num banco vazio e comparar com o publicado.
- Relatórios com mais de 500 pedidos, fuso horário e troca de unidade.
