Português · [English](en/12-messenger.md)

# 12. Messenger

O Messenger usa o mesmo app, o mesmo login e o mesmo token de Página do Instagram. Leia o [capítulo 11](11-instagram.md) primeiro: a conexão (login, `state`, busca das Páginas, escolha, assinatura do webhook) é idêntica. Aqui fica só o que muda.

## Pré-requisitos do cliente

1. Uma Página do Facebook.
2. A pessoa que conecta com acesso total à Página.

Permissões do app: `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement` e `business_management` ([capítulo 05](05-permissoes.md)).

## Conectar

Siga os passos 1 a 8 do capítulo 11, sem ler `instagram_business_account`. Na assinatura do webhook, a lista muda:

```
POST /vXX.0/ID_DA_PAGINA/subscribed_apps
subscribed_fields=messages,messaging_postbacks,messaging_referrals,messaging_optins,message_reads,message_deliveries,message_reactions,message_echoes,message_edits
```

Lembrete do [capítulo 07](07-webhooks.md): um nome inválido derruba a chamada inteira. `messaging_seen` e `messaging_reactions` não existem aqui.

**O que este kit faz.** A lista acima é a que o kit assina por padrão, a constante `MESSENGER_DEFAULT_FIELDS`, em [`packages/core/src/pages/connection.ts`](../packages/core/src/pages/connection.ts). O sistema de origem assinava menos: sem `messaging_referrals`, `message_deliveries`, `message_echoes` e `message_edits`. Quem conectou a Página com uma versão anterior do kit precisa conectar de novo para receber as edições. A chamada é `subscribePageToApp`, que confere os nomes antes de enviar. Os escopos pedidos quando não há Configuração são `MESSENGER_SCOPES`.

A etapa de escolha das Páginas é a mesma do Instagram ([capítulo 11](11-instagram.md), passo 7).

> **Da documentação.** Se o cliente conecta Messenger e Instagram na mesma Página, a assinatura da Página é uma só por app. Envie a união dos campos dos dois canais e confira o resultado com `GET /ID_DA_PAGINA/subscribed_apps`, para uma chamada não apagar os campos da outra.

No kit, a união é a própria lista do Messenger, que contém a do Instagram. Conectar o Messenger sempre assina com ela. Conectar o Instagram numa Página que já está no Messenger também (`subscribedFields`, em [`packages/server/src/connections/pages.ts`](../packages/server/src/connections/pages.ts)). O exemplo não faz a conferência com `GET`.

## Desconectar

A assinatura é da Página, não do canal. É isso que torna a desconexão delicada quando Instagram e Messenger usam a mesma Página.

**O que este kit faz.** `DELETE /connections/:id`, em [`packages/server/src/routes/connections.ts`](../packages/server/src/routes/connections.ts), faz nesta ordem:

1. **Confere se o outro canal ainda usa a mesma Página.** Instagram e Messenger da mesma Página dividem uma única assinatura. Se existe outra conexão ainda ligada (Instagram ou Messenger) apontando para aquela Página, a assinatura fica onde está, e só a conexão pedida é desligada.
2. **Se era o último canal da Página, tira a assinatura** com `DELETE /ID_DA_PAGINA/subscribed_apps`, usando o token da Página.
3. **Confere o `success` da resposta.** Um 200 não basta: a Meta pode responder `success: false`, e aí a assinatura continua lá. A rota devolve `unsubscribed: true` só quando veio `success: true`.
4. **Desliga a conexão**: status `disconnected` e token apagado. O histórico de conversas fica.

A retirada da assinatura é de melhor esforço. Se o token já morreu e a chamada falha, a falha vai para o log e a desconexão segue: token morto não pode impedir ninguém de desconectar. Nesse caso `unsubscribed` volta falso, e a assinatura pode ter ficado para trás na Meta.

Um limite do exemplo: quando a assinatura fica porque o outro canal ainda usa a Página, a lista de campos não é reduzida. Desligar o Messenger e manter o Instagram deixa a Página assinada com a lista maior, do Messenger.

## Receber

O webhook chega com `object: "page"`. Os eventos ficam em `entry[].messaging[]`.

| Evento | Como reconhecer |
|---|---|
| Mensagem de texto | `message.text` |
| Anexo | `message.attachments[]` |
| Clique em botão | `postback`, com `payload` e `title` |
| Resposta rápida | `message.quick_reply.payload` |
| Leitura | `read.watermark`. Tudo até aquela marca foi lido |
| Reação | `reaction`, com `action`, `emoji` e `mid` |
| Aceite | `optin` |
| Origem | `referral`, ou `postback.referral` |
| Eco | `message.is_echo: true` |

Cuidados:

- `sender.id` é o identificador da pessoa **para aquela Página** (PSID). A mesma pessoa tem outro identificador em outra Página.
- Leitura não traz ID de mensagem, só a marca d'água. Marque como lidas as mensagens enviadas até aquele instante, **pela hora da Meta**, não pela sua. Quem traz essa hora é o eco. Comparar com a hora em que você começou a enviar marca como lida uma mensagem que ainda estava saindo quando a pessoa leu a anterior.
- Depois que a pessoa digita o telefone num formulário do Messenger, pode chegar um anexo do tipo `template` vazio. Ignore em vez de gravar mensagem em branco.
- O `timestamp` vem em milissegundos, mas trate os dois formatos.

O leitor é `parsePageWebhook`, em [`packages/core/src/pages/webhook.ts`](../packages/core/src/pages/webhook.ts), o mesmo do Instagram. No servidor, a leitura por marca d'água e a confirmação de entrega (`message_deliveries`) atualizam o status das mensagens enviadas (`handleInboxEvent`, em [`packages/server/src/inbox/handlers.ts`](../packages/server/src/inbox/handlers.ts)). Aceite (`optin`) e origem (`referral`) são lidos e gravados na `inbox`, sem tratamento.

### Nome de quem escreveu

```
GET /vXX.0/ID_DA_PESSOA?fields=first_name,last_name,profile_pic
```

Em modo de desenvolvimento falha para quem não é testador. Trate a falha.

No kit, `getUserProfile` tenta essa consulta e, se a Meta recusar, tenta achar o nome nos participantes da conversa (`GET /me/conversations`). Se as duas falharem, devolve vazio. Faz o mesmo quando a Meta responde sem erro e sem nome. O servidor de exemplo pergunta fora do webhook, como no Instagram ([capítulo 11](11-instagram.md)).

## Enviar

```
POST /vXX.0/me/messages
Authorization: Bearer TOKEN_DA_PAGINA
```

```json
{
  "recipient": { "id": "PSID" },
  "messaging_type": "RESPONSE",
  "message": { "text": "Olá" }
}
```

> **Da documentação.** O campo `messaging_type` aceita `RESPONSE` (resposta dentro da janela), `UPDATE` e `MESSAGE_TAG` (fora da janela, com uma `tag`).

O que aconteceu em produção: o sistema de origem não enviava esse campo, e as respostas dentro da janela funcionavam.

**O que este kit faz.** Os construtores de texto e de anexo (`buildText` e `buildAttachment` do módulo `messenger`, que chamam `buildPageText` e `buildPageAttachment` em [`packages/core/src/pages/send.ts`](../packages/core/src/pages/send.ts)) sempre enviam o campo, com um de dois valores:

| Situação | O que vai no corpo |
|---|---|
| Sem marcação | `"messaging_type": "RESPONSE"` |
| Com marcação (`tag`) | `"messaging_type": "MESSAGE_TAG"` e `"tag"` com a marcação |

`UPDATE` nunca é enviado. A reação é uma `sender_action` e não leva `messaging_type`. No servidor de exemplo, a única marcação que chega a ser usada é `HUMAN_AGENT`, e só fora da janela ([capítulo 13](13-janela-de-24h.md)).

### Diferenças para o Instagram

| Ponto | Messenger | Instagram |
|---|---|---|
| Texto | Até 2.000 caracteres | Até 1.000 bytes |
| Legenda em mídia | Não existe | Não existe |
| Citar mensagem no envio | `reply_to` ao lado de `message` | Igual |
| Reação | Qualquer emoji, pela documentação. Não enviamos | Só coração |
| Áudio | Não temos relato de recusa por formato | Não aceita OGG/Opus |

Mídia e texto vão em duas mensagens, nesta ordem: mídia, depois texto.

**O lugar do `reply_to` nos enganou.** Testamos com a citação dentro de `message`, como ela vem no webhook. O Messenger recusou o envio inteiro com erro `100` (`Invalid keys "reply_to" were found in param "message"`), e concluímos que o canal não aceitava citação. O erro era nosso: no envio o campo vai ao lado de `message`, nos dois canais ([Messenger](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages), [Instagram](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/send-message)).

```json
{
  "recipient": { "id": "PSID" },
  "messaging_type": "RESPONSE",
  "message": { "text": "Olá" },
  "reply_to": { "mid": "ID_DA_MENSAGEM_CITADA" }
}
```

No kit, `replyToMid` monta esse corpo. O formato vem da documentação e ainda não tem prova em produção: trate a recusa e reenvie sem a citação.

A reação existe no construtor (`buildReaction`, com qualquer emoji) e na rota de envio do exemplo, mas, como nós não enviávamos reação no Messenger, esse caminho não tem prova em produção. Em `POST /messages`, uma mídia com `caption` no Messenger ou no Instagram vira duas mensagens, o arquivo e depois o texto. Texto acima do limite do canal é dividido. As partes saem em ordem e, se uma for recusada, as seguintes não saem (`earlier_part_failed`).

### Respostas rápidas, botões e cards

O sistema de origem não enviava nada disto. O que está aqui vem da documentação, e o kit ainda não tem prova em produção.

| Recurso | Construtor | Limites | O toque chega como |
|---|---|---|---|
| Respostas rápidas | `buildQuickReplies` | Até 13, título com até 20 caracteres, `payload` com até 1.000 | `message.quick_reply.payload` |
| Texto com botões | `buildButtons` | Texto com até 640 caracteres, de 1 a 3 botões | `postback`, no botão desse tipo |
| Cards | `buildCards` | Até 10 cards e 3 botões em cada. Título e subtítulo com até 80 caracteres | `postback`, no botão desse tipo |

A resposta rápida some depois do toque. O botão fica na conversa.

O Instagram aceita os três, com menos opções:

| Ponto | Messenger | Instagram |
|---|---|---|
| Resposta rápida que pede telefone ou e-mail | Sim | Não |
| Imagem na resposta rápida | Sim | Não documentada |
| Botão de ligar | Sim | Não documentado |
| Onde aparece | Sem limitação documentada | Só no aplicativo do celular. Na versão web, não |

> **Da documentação.** Limites lidos em dezembro de 2026: respostas rápidas ([Messenger](https://developers.facebook.com/docs/messenger-platform/send-messages/quick-replies), [Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/quick-replies)), botões ([Messenger](https://developers.facebook.com/docs/messenger-platform/send-messages/template/button), [Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/button-template)) e cards ([Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/generic-template)). A página de cards do Messenger não abriu para nós: o kit aplica nele os limites do Instagram. O limite de 1.000 no `payload` só está escrito para a resposta rápida do Messenger, e o kit o usa em todos os casos. Para o título do botão a Meta recomenda menos de 20 caracteres, sem dizer que recusa, e o kit não barra.

**O que este kit faz.** Os construtores ficam em [`packages/core/src/pages/interactive.ts`](../packages/core/src/pages/interactive.ts) e recusam, antes de enviar, o que passa dos limites ou não existe no canal. A rota `POST /messages` do servidor de exemplo aceita os três (`quick_replies`, `buttons` e `cards`) e responde 422 `not_supported` para o que o canal não tem. O corpo de cada um está no [`packages/server/README.md`](../packages/server/README.md). Imagem na resposta rápida e o pedido de telefone ou e-mail ficaram só no `core`.

### Responder um comentário em privado

Quem comenta num post pode receber uma mensagem privada, mesmo sem nunca ter escrito para a Página. As regras são estreitas:

- **Uma mensagem por comentário**, em até 7 dias. Em transmissão ao vivo do Instagram, só durante a transmissão.
- **Não abre a janela de 24 horas.** Ela só abre quando a pessoa responde.
- **O endereço documentado é outro:** `POST /ID_DA_PAGINA/messages`, nos dois canais. Não testamos `/me/messages` aqui.

```json
{
  "recipient": { "comment_id": "ID_DO_COMENTARIO" },
  "message": { "text": "Oi! Te mandei o preço por aqui." }
}
```

No Messenger também dá para responder a um post de visitante, com `post_id` no lugar de `comment_id`.

> **Da documentação.** Fontes: [Messenger](https://developers.facebook.com/docs/messenger-platform/discovery/private-replies) e [Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/private-replies). No Instagram, a página pede também a permissão `instagram_manage_comments` ([capítulo 05](05-permissoes.md)).

**O que testamos.** Em dezembro de 2026, com uma Página de teste e um comentário do administrador do app, a resposta privada foi entregue. No Instagram ainda não testamos.

**Como o comentário chega.** Não vem em `messaging[]`, e sim em `changes[]`, e cada canal se assina de um jeito:

| | Página | Instagram |
|---|---|---|
| Campo | `feed`, com `item` igual a `comment` | `comments` e, nas transmissões, `live_comments` |
| Onde assina | `POST /ID_DA_PAGINA/subscribed_apps`, e também no painel | Só no painel do app. A Meta não aceita esses campos em `subscribed_apps` |
| O que mais vem junto | Posts, curtidas, reações e compartilhamentos | Nada |
| Edição e remoção | Sim, em `verb` | Não documentadas |
| Hora do comentário | `created_time` | Não vem. Use o `time` da entrega |
| Permissão além das de mensagem | Nenhuma, pela página de resposta privada. No nosso teste, o texto e o autor vieram sem `pages_read_user_content`, mas quem comentou era administrador do app | `instagram_manage_comments` |

> **Da documentação.** Campos lidos em dezembro de 2026: [`feed`](https://developers.facebook.com/docs/graph-api/webhooks/reference/page/), [exemplos do Instagram](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples), [permissões do Instagram](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields) e [`subscribed_apps`](https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps/). A Meta não publica um exemplo de comentário no `feed`.

**O app precisa estar publicado.** Sem isso, o `feed` não chega, mesmo com as mensagens chegando ([capítulo 02](02-criar-o-app.md)).

O comentário no `feed` veio assim. O da própria Página vem igual, com o ID dela em `from`:

```json
{
  "field": "feed",
  "value": {
    "item": "comment",
    "verb": "add",
    "from": { "id": "PSID", "name": "Maria" },
    "message": "Quanto custa?",
    "post_id": "ID_DA_PAGINA_ID_DO_POST",
    "parent_id": "ID_DA_PAGINA_ID_DO_POST",
    "comment_id": "ID_DO_POST_ID_DO_COMENTARIO",
    "created_time": 1700000000
  }
}
```

E a Meta recusou a resposta privada com estes erros. Os códigos `10900` e `10903` estão na [referência](https://developers.facebook.com/docs/graph-api/reference/page/messages/). Os subcódigos vimos só no teste:

| Situação | Código | Motivo no kit |
|---|---|---|
| Comentário já respondido | `10900` | `comment_already_replied` |
| Comentário escrito por uma Página | `10903`, subcódigo `1893062` | `comment_not_repliable` |
| Comentário que não existe | `100`, subcódigo `1893060` | `comment_not_found` |

Não testamos o comentário com mais de 7 dias.

**O que este kit faz.** No `core`, `parseWebhook` devolve o comentário como evento `comment`, com `own` ligado quando quem escreveu foi a própria Página ou conta. `buildPrivateReply` monta o corpo, só com texto, e `sendPrivateReply` envia.

No servidor de exemplo, o caminho de comentário a conversa é este:

1. `PAGE_COMMENTS=true` assina `feed` nas Páginas do Messenger e pede `instagram_manage_comments` no login do Instagram. Com Configuração (`config_id`), a permissão se marca nela. A permissão precisa estar no app antes: sem ela, o login do Instagram para em `Invalid Scopes: instagram_manage_comments` (a própria tela diz que só quem desenvolve o app vê o erro, e que os demais entram sem a permissão). Quem já estava conectado precisa conectar de novo.
2. O comentário vai para a tabela `comments`. Edição atualiza o texto e remoção apaga dali o texto e o nome, em qualquer ordem de chegada. O evento original fica na `inbox` até a limpeza (`INBOX_RETENTION_DAYS`), como o das mensagens. O que chegar é gravado mesmo sem `PAGE_COMMENTS`: no Instagram, quem liga é o painel. Nenhuma conversa é criada ainda.
3. `POST /comments/ID/private-reply`, com `{ "text": "..." }`, põe a resposta na fila. O `ID` é o da tabela. Comentário próprio, removido ou com mais de 7 dias é recusado antes de chamar a Meta, e só cabe uma resposta por comentário. Se ela falhar, dá para tentar de novo. O motivo `unconfirmed` quer dizer que houve uma tentativa antes e a seguinte foi recusada. Se a anterior ficou sem resposta, ela pode ter chegado, então olhe a conversa antes.
4. A Meta responde com o ID da pessoa (`recipient_id`). É aí que nasce a conversa, com o nome que veio no comentário, porque no Instagram o perfil de quem só comentou não pode ser consultado.
5. A janela de 24 horas continua fechada até a pessoa responder.

O servidor não responde sozinho a comentário nenhum: quem decide é quem chama a rota.

### Mídia por URL

A Meta baixa o arquivo. Valem as mesmas regras do Instagram: URL pública ou assinada, erros `2018047` e `2018007` quando ela não consegue.

## Janela e marcação

Fora da janela de 24 horas, a resposta é erro `10`, com uma mensagem de "fora da janela permitida". Veja o [capítulo 13](13-janela-de-24h.md).

> **Da documentação.** O subcódigo desse caso é `2018278` no Messenger e `2534022` no Instagram ([códigos de erro](https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes)). Nem todo `10` é janela: a mesma tabela usa o código para Página com envio restrito (`1893063`) e para conversa controlada por outro app (`2018300`). Leia o subcódigo antes de dizer ao atendente que o prazo acabou.

## O que não usamos

Para você saber que existe e que este guia não cobre:

| Recurso | Situação |
|---|---|
| `message_echoes` | Não assinávamos. Mensagens enviadas direto pela caixa de entrada da Página não apareciam no sistema. O kit assina por padrão e grava o eco como mensagem enviada |
| `messaging_handovers` | Não assinamos. Se outro app (um robô, por exemplo) também atende a Página, os dois respondem |
| Agente de IA da Meta | Da documentação. Enquanto ele atende, a conversa é dele: a mensagem do cliente não chega em `messages`, só em `standby` (com assinatura e a permissão *Access standby channel* na Página), e o envio do seu app pode ser recusado (`10` com `2018300` no Messenger, `100` com `2534037` no Instagram). A vez volta com `pass_thread_control`, em `messaging_handovers`, ou só com um aviso em `messages`, que traz `admin_text` e nenhuma mensagem ([agente e outros apps](https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversation-routing/meta-business-agent-partner-apps)). O kit guarda esses eventos sem tratar e não assina `standby` nem `messaging_handovers` |
| Situação da Página | Da documentação, desde janeiro de 2026: `GET /ID_DA_PAGINA/page_status` e o webhook `business_integrity` dizem se a Página está restrita, e até quando ([integridade](https://developers.facebook.com/docs/pages-api/integrity-webhook)). O kit não consulta: ao checar uma Página bloqueada, ele só confirma o token |
| Marketing e modelos de utilidade | Fora do escopo. Da documentação: marketing é pago, vai só para quem aceitou receber e pede ser Provedor de Tecnologia, com `ads_management` e `paid_marketing_messages` ou `marketing_messages_messenger` ([mensagens de marketing](https://developers.facebook.com/documentation/business-messaging/messenger-platform/marketing-messages-on-messenger)). Os modelos de utilidade pedem `pages_utility_messaging` |

## Erros que mais vimos

| Código | Significado real |
|---|---|
| `10` | Fora da janela de 24 horas, quase sempre. Leia o subcódigo |
| `190` | Token inválido |
| `190` / `460` | O cliente trocou a senha. App removido é o `458` ([capítulo 14](14-tokens.md)) |
| `551` | A pessoa não pode receber mensagens agora |
| `100` | Parâmetro inválido. Leia `error_user_msg` |
| `200` | Falta permissão, ou a Página não deu a função de mensagens ao usuário |

## Próximo passo

A janela de 24 horas: [capítulo 13](13-janela-de-24h.md).
