Português · [English](en/13-24-hour-window.md)

# 13. A janela de 24 horas e as marcações

## A regra

Nos três canais, a empresa só pode escrever livremente para uma pessoa durante 24 horas depois da **última mensagem que a pessoa enviou**. Cada mensagem nova da pessoa reabre a janela.

| Canal | Dentro da janela | Fora da janela |
|---|---|---|
| WhatsApp | Qualquer tipo de mensagem | Só template aprovado |
| Instagram | Qualquer tipo de mensagem | Só com marcação de atendimento humano, até 7 dias |
| Messenger | Qualquer tipo de mensagem | Só com marcação, conforme a política |

O que conta é mensagem **recebida**. Mensagem enviada por você não abre nem estende a janela. Reação e clique em botão, na nossa leitura, contam como mensagem da pessoa, mas não dependa disso sem testar.

## Como calcular

Guarde, por conversa, o horário da última mensagem recebida. Use o `timestamp` do evento, não a hora em que o seu servidor processou. Já recebemos mensagem com 2 horas e meia de atraso: pela hora do servidor a janela pareceria aberta, e pela hora real já tinha fechado.

O campo só anda para frente. Um evento atrasado não pode voltar o relógio.

**O que este kit faz.** As duas perguntas são funções puras em [`packages/core/src/window.ts`](../packages/core/src/window.ts): `canSend` responde "pode enviar agora?" (e, quando não pode, qual seria a saída: template ou atendimento humano) e `messagingWindow` responde "quanto falta para fechar?". No pacote `server`, o relógio é a coluna `conversations.last_inbound_at`, que só anda para frente (`upsertConversation`, em [`packages/server/src/messages.ts`](../packages/server/src/messages.ts)), e a conferência acontece em `enqueueMessage`, em [`packages/server/src/outbox/enqueue.ts`](../packages/server/src/outbox/enqueue.ts), antes de gravar ou enviar qualquer coisa. Envio recusado pela janela responde 422 em `POST /messages`.

Dois detalhes do exemplo: a janela é tratada como fechada 2 minutos antes da hora, porque a mensagem ainda passa por uma fila, e só mensagem e clique em botão recebidos movem o relógio, inclusive a mensagem que chega sem o conteúdo (`unsupported`, [capítulo 09](09-whatsapp-mensagens.md)). Reação recebida não move.

## O que mostrar para o atendente

O erro de janela fechada só aparece depois da tentativa. É melhor não deixar tentar.

1. Mostre na conversa quanto tempo falta.
2. Com a janela fechada, troque a caixa de texto por uma escolha de template (WhatsApp) ou por um aviso (Instagram e Messenger).
3. Trate o erro mesmo assim. O seu relógio e o da Meta não são o mesmo.

## Como a Meta responde fora da janela

| Canal | Resposta |
|---|---|
| WhatsApp | `131047`. Chega pelo webhook de status, não na chamada de envio |
| Instagram | Erro `10`, na chamada. Subcódigo documentado: `2534022` |
| Messenger | Erro `10`, na chamada. Subcódigo documentado: `2018278` |

O mesmo código `10` no WhatsApp quer dizer falta de permissão. A chave para interpretar um erro é o canal, a operação, o código e o subcódigo juntos ([capítulo 15](15-erros.md)).

Erro de janela é **definitivo**. Não coloque na fila de novas tentativas.

## WhatsApp: template reabre a conversa, não a janela

Um template enviado fora da janela chega, mas não abre a janela de texto livre. Ela só abre quando a pessoa responde.

Por isso, template de reativação precisa convidar à resposta. "Posso te ajudar com mais alguma coisa?" funciona melhor que um aviso sem pergunta.

## Instagram e Messenger: marcação de atendimento humano

> **Da documentação.** Fora da janela, é possível enviar com `messaging_type: "MESSAGE_TAG"` e `tag: "HUMAN_AGENT"`. A marcação permite resposta escrita por uma pessoa em até 7 dias depois da última mensagem do usuário. É proibido usar em mensagem automática ou de robô. O uso pede a permissão ou o recurso de atendimento humano aprovado no App Review. Confira a política atual, porque as marcações mudam com frequência.

```json
{
  "recipient": { "id": "ID_DA_PESSOA" },
  "messaging_type": "MESSAGE_TAG",
  "tag": "HUMAN_AGENT",
  "message": { "text": "Oi, aqui é do atendimento. Desculpe a demora." }
}
```

Este guia não tem o relato dessa etapa. O sistema de origem não usava marcação: fora da janela, o envio simplesmente falhava e a tela avisava.

**O que este kit faz.** O exemplo implementa a marcação, a partir da documentação e sem prova em produção. Em `POST /messages`, o campo `"humanAgent": true` diz que quem escreve é uma pessoa. Entre 24 horas e 7 dias depois da última mensagem do usuário, `canSend` libera o envio e o construtor acrescenta `messaging_type: "MESSAGE_TAG"` e `tag: "HUMAN_AGENT"`. Dentro da janela a marcação não é usada, e no WhatsApp o pedido é recusado. O servidor confia no campo: garantir que só um atendente consiga marcá-lo, e registrar quem enviou, é trabalho do seu sistema.

Se você implementar:

1. Só permita em mensagem digitada por um atendente. Nunca em automação.
2. Controle os 7 dias no seu código, com o mesmo relógio da janela.
3. Registre quem enviou. Se a Meta questionar o uso, você precisa mostrar que foi uma pessoa.

> **Da documentação.** `CONFIRMED_EVENT_UPDATE`, `POST_PURCHASE_UPDATE` e `ACCOUNT_UPDATE` acabaram: desde 27/04/2026 a Meta as recusa com erro `100` ([mensagens](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages)). Para avisar de pedido, agendamento ou conta fora da janela do Messenger, ela indica os [modelos de utilidade](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages/utility-messages). O kit só conhece a `HUMAN_AGENT`.

## Anúncio de clique para conversa

> **Da documentação.** No WhatsApp, quando a conversa começa num anúncio de clique para WhatsApp ou num botão de Página, existe uma janela em que nada é cobrado, nem template (`free entry point`). Ela pode ficar aberta por até 7 dias ([preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).

O que vimos: o evento traz `referral` na primeira mensagem. Guarde. Mesmo sem tratar a janela estendida, a origem do contato é o dado que o cliente mais pede.

## Resumo para o código

| Pergunta | Resposta |
|---|---|
| De onde vem o relógio? | Do `timestamp` da última mensagem recebida |
| O relógio volta? | Nunca |
| Envio meu abre janela? | Não |
| Erro de janela repete na fila? | Não. É definitivo |
| Posso confiar só no meu cálculo? | Não. Trate o erro da Meta também |

## Próximo passo

Tokens: [capítulo 14](14-tokens.md).
