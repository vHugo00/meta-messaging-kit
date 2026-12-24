Português · [English](en/09-whatsapp-messages.md)

# 09. WhatsApp: mensagens, mídia, limites e qualidade

## Enviar

Toda mensagem sai por uma chamada:

```
POST /vXX.0/ID_DO_NUMERO/messages
Authorization: Bearer TOKEN_DA_CONEXAO
```

```json
{
  "messaging_product": "whatsapp",
  "recipient_type": "individual",
  "to": "5511999999999",
  "type": "text",
  "text": { "body": "Olá" }
}
```

A resposta traz o ID da mensagem (`wamid`) em `messages[0].id`.

### 2xx quer dizer "aceitei", não "entreguei"

A resposta de sucesso só diz que a Meta aceitou o pedido. A entrega, a leitura e **a maior parte das falhas** chegam depois, pelo webhook, em `statuses`.

Consequências:

1. Guarde o `wamid` na hora, para casar com o status que vem depois.
2. O motivo de uma falha está em `statuses[].errors[0]`: `code`, `title` e, com sorte, `error_data.details`. Guarde os três.
3. Não mostre "entregue" com base na resposta do envio.

O `wamid` tem `.`, `=` e `/`. Não use em caminho de URL nem em nome de arquivo sem codificar.

### Texto livre só dentro da janela

Mensagem que não é template só é aceita até 24 horas depois da última mensagem **do cliente**. Fora disso, só template aprovado. Detalhes no [capítulo 13](13-janela-de-24h.md).

### Responder citando uma mensagem

Envie `context: { "message_id": "WAMID_ORIGINAL" }`. Só vale um `wamid` real. ID interno do seu banco faz a chamada falhar.

### Marcar como lida

```json
{ "messaging_product": "whatsapp", "status": "read", "message_id": "WAMID_RECEBIDO" }
```

Marque quando um humano abrir a conversa, não ao receber. Marcar uma mensagem marca as anteriores também.

### Pegadinhas de envio

| Situação | O que acontece |
|---|---|
| Enviar para o próprio número da conexão | Erro `#100` |
| Enviar `link` e `id` de mídia juntos | Recusado. É um ou outro |
| Enviar para quem nunca falou com você, sem template | `131047` |
| Destinatário sem WhatsApp, ou número errado | `131026`, pelo webhook |

## Receber

As mensagens chegam em `entry[].changes[].value.messages[]`. O nome do contato vem em `value.contacts[]`.

### Tipos que tratamos

| `type` | Conteúdo |
|---|---|
| `text` | `text.body` |
| `image`, `video`, `audio`, `document`, `sticker` | ID da mídia, tipo e, quando há, legenda |
| `location` | Latitude, longitude, nome e endereço |
| `contacts` | Um ou mais cartões de contato |
| `button` | Clique em botão de template |
| `interactive` | Resposta de lista ou botão (`button_reply`, `list_reply`) |
| `reaction` | Emoji e o `wamid` da mensagem reagida. Emoji vazio é reação removida |
| `edit`, `revoke` | A pessoa editou ou apagou uma mensagem. O `wamid` da original vem em `original_message_id`. Só na coexistência ([capítulo 08](08-whatsapp-conexao.md)) |
| `system` | Aviso do sistema, por exemplo troca de número |
| `unsupported` | A API não entrega o conteúdo. Vem com o erro `131051` ou `131060` |

### Quando chega `unsupported`

Nem todo `unsupported` é uma mensagem perdida. No `131051`, o campo `unsupported.type` diz o que era:

- **`album`**: a pessoa mandou várias fotos de uma vez. Este envelope chega primeiro, vazio, e as fotos chegam depois, como mensagens normais. Não mostre nada. Nós mostrávamos um aviso, e quem atendia achava que as fotos tinham sido recusadas.
- **`edit` e `revoke`**: a pessoa editou ou apagou uma mensagem, e a Meta não diz qual. É assim fora da coexistência. Também não há o que mostrar.
- **O resto** (`unknown`, no que vimos: enquete e visualização única): mostre "mensagem não suportada, veja no celular" em vez de sumir com ela. A pessoa escreveu, e a janela de 24 horas conta a partir daí.

No `131060` o tipo é suportado, mas a mensagem não pôde ser lida. Vimos isso com a criptografia entre os dois números quebrada: as mensagens da pessoa chegavam assim, e as nossas ficavam em `sent`, sem nunca passar a `delivered`. Mostre o mesmo aviso, e desconfie de mensagem parada em `sent`.

> **Da documentação.** Na coexistência o `131060` é esperado na primeira mensagem de alguém, principalmente de quem veio de um anúncio de clique para WhatsApp, e em conversa com aparelho vinculado sem suporte. Costuma se resolver em segundos, e a mensagem está no app do celular ([coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users), [referência](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/unsupported)). As páginas não dizem se ela é entregue de novo, inteira, com o mesmo ID.

**O que este kit faz.** O `core` marca os envelopes vazios com `ignorable: true`. O servidor de exemplo não grava esses, e grava os outros como mensagem do tipo `unsupported`, com o que a Meta informou. Se a mensagem inteira chegar depois com o mesmo ID, ela toma o lugar do aviso.

### Origem e pedido de saída

O campo `referral` aparece quando a conversa começou num anúncio de clique para WhatsApp. Guarde, mesmo que não use agora.

O botão "Parar promoções" de um template de marketing chega como `button_reply`. Trate como pedido de saída, não como resposta comum. Quem para pelas opções do próprio WhatsApp não aperta botão nenhum: esse aviso vem no campo `user_preferences` ([capítulo 07](07-webhooks.md)).

### Nome de usuário e o novo identificador

O cliente pode criar um nome de usuário no WhatsApp e falar com a empresa sem mostrar o telefone. Para isso a Meta criou outro identificador, o `BSUID`, no formato `BR.` seguido de letras e números.

- Toda mensagem traz o `BSUID` em `from_user_id`, com ou sem nome de usuário. O `from`, que é o telefone, pode faltar.
- O `BSUID` é único por par de portfólio empresarial e usuário. Não serve para achar a mesma pessoa em outra empresa.
- De quem usa nome de usuário, o telefone só continua vindo se aquele número da empresa trocou mensagem com a pessoa nos últimos 30 dias, ou se ela está na agenda que a Meta guarda para o portfólio (`contact book`).
- Para responder, mande o `BSUID` em `recipient`, no lugar de `to`. Template de autenticação não aceita e devolve o erro `131062`: ele exige o telefone.
- Quem troca de número ganha também um `BSUID` novo. O aviso é uma mensagem de sistema: `user_changed_number`, ou `user_changed_user_id` quando a Meta não pode mostrar o telefone. O anterior vem em `previous_user_id`.

Efeito prático: não use o telefone como chave única obrigatória do contato. Guarde os dois identificadores desde a primeira mensagem, para reconhecer a pessoa no dia em que o telefone parar de vir.

> **Da documentação.** O `BSUID` chega nos webhooks desde abril de 2026, e dá para enviar para ele desde julho. Os nomes de usuário estão sendo liberados aos poucos, e a página avisa que o formato ainda pode mudar ([identificador por empresa](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids)).

**O que este kit faz.** O `core` lê os dois identificadores, envia para qualquer um deles e devolve a troca como `identity_change`, com o antes e o depois de cada um. O servidor de exemplo guarda **um** identificador por conversa: o telefone, ou o `BSUID` quando ele falta. Ele não junta os dois nem trata `identity_change`. Quando a pessoa troca de número, ou o telefone para de vir, nasce outra conversa.

## Mídia

### Enviar

Dois jeitos: por `link` (URL pública) ou por `id` (envio prévio do arquivo à Meta). Preferimos `id`.

```
POST /vXX.0/ID_DO_NUMERO/media
Content-Type: multipart/form-data
campos: messaging_product=whatsapp, type=<mime>, file=<arquivo>
```

- Não defina o cabeçalho `Content-Type` do multipart na mão. Deixe a biblioteca gerar, senão o limite (`boundary`) falta e a Meta recusa.
- O `id` devolvido vale 30 dias.

Limites que usamos, da documentação na época:

| Tipo | Limite |
|---|---|
| Imagem | 5 MB |
| Vídeo | 16 MB |
| Áudio | 16 MB |
| Documento | 100 MB |
| Figurinha | WEBP, 512 x 512, sem legenda |

**Valide o tamanho antes de enviar.** Arquivo acima do limite pode ser aceito na chamada e falhar depois, pelo webhook, com `131053`.

### Nota de voz

Para aparecer como áudio gravado (com a onda e a foto), o arquivo precisa ser OGG com codec Opus, mono, e o envio precisa de `"voice": true` dentro de `audio`.

O gravador do Chrome (`MediaRecorder`) pode gerar MP4, que a Meta recusa como nota de voz. Converta no servidor.

### Baixar

São dois passos.

1. `GET /vXX.0/ID_DA_MIDIA` devolve uma `url` temporária, o tipo e o tamanho.
2. `GET` nessa `url`, **com o mesmo cabeçalho `Authorization: Bearer`**. Sem o token, a resposta é erro.

> **Da documentação.** Desde outubro de 2025 o webhook já traz a `url` junto do ID. Ela vale 5 minutos: baixando na hora, dá para pular o primeiro passo. O ID que chega no webhook vale **7 dias**, não os 30 do arquivo que você envia. Depois disso, o arquivo do cliente se perde ([mídia](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media)).

Cuidados que o kit aplica:

- A `url` vem de fora. Só baixe de domínios conhecidos da Meta (`whatsapp.net`, `fbcdn.net`, `fbsbx.com`, `cdninstagram.com`).
- Não siga redirecionamento para endereço privado.
- Limite o tamanho do download.
- Baixe logo: a `url` expira em minutos.

**O que este kit faz.** No `core`, em [`packages/core/src/whatsapp/media.ts`](../packages/core/src/whatsapp/media.ts): `getMediaUrl` faz o primeiro passo e `downloadMedia` o segundo. `isAllowedMediaUrl` confere o domínio (constante `META_MEDIA_HOSTS`) antes de anexar o token e de novo a cada redirecionamento, que é seguido à mão, no máximo três vezes. Endereço em forma de IP é recusado. O tamanho é limitado por `maxBytes`, que você informa, e o download é cortado assim que passa. Os construtores de envio (`buildText`, `buildMedia`, `buildTemplate`, `buildButtons`, `buildList`, `buildCtaUrl`, `buildReaction`, `buildMarkAsRead`) e os limites por tipo (`WHATSAPP_MEDIA_LIMITS`) estão em [`packages/core/src/whatsapp/send.ts`](../packages/core/src/whatsapp/send.ts). Botões, lista e botão de link também saem por `POST /messages`, e o que passa dos limites da Meta é recusado antes de entrar na fila.

O servidor de exemplo **não** baixa mídia: ele grava a referência que veio no evento e para aí. Não há rota de download nem armazenamento. As funções existem no `core` para você chamar no seu tratador ([capítulo 17](17-checklist-de-producao.md)).

## Limite de envio (tiers)

Existe um teto de pessoas diferentes que a empresa pode chamar fora da janela a cada 24 horas. Responder a quem escreveu não conta.

> **Da documentação.** Desde outubro de 2025 o teto é do **portfólio**, e todos os números dele dividem a mesma cota: um pode gastar a dos outros. Num número com mais de um provedor, o que o outro envia também conta. Começa em 250 e sobe para 2.000, 10.000, 100.000 e ilimitado. A primeira subida pede a empresa verificada, ou 2.000 mensagens entregues em 30 dias com template de boa qualidade. As seguintes são automáticas ([limites de envio](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits)).

O que vimos na prática:

- Na versão v25.0, o campo `messaging_limit_tier` do número passou a vir omitido. A documentação manda pedir `whatsapp_business_manager_messaging_limit` no lugar.
- O webhook `phone_number_quality_update` traz o limite com vocabulário próprio, que não é o do campo da Graph. Guarde o texto cru e traduza na tela. Ele vinha em `current_limit`. A documentação trocou por `max_daily_conversations_per_business` em 2026, e o kit lê os dois (`currentLimit`).
- O campo `throughput` traz a vazão: `STANDARD` são 80 mensagens por segundo. `HIGH` chega a 1.000.

### Ritmo

- `130429`: você passou da vazão. Diminua e tente de novo com intervalo crescente.
- `131056`: muitas mensagens para o mesmo destinatário em pouco tempo. Não insista. Espere pelo menos 15 minutos antes de tentar esse par de novo.
- `131049`: a Meta decidiu não entregar um template de marketing para aquela pessoa, para protegê-la de excesso. Não é erro seu, e tentar de novo logo piora. Espere um dia ou mais.

> **Da documentação.** `131048` parece ritmo e não é: a Meta segurou o número porque mensagens anteriores foram bloqueadas ou denunciadas como spam. Confira a qualidade no WhatsApp Manager e reveja para quem você dispara ([códigos de erro](https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes/)).

## Qualidade

Cada número tem uma nota de qualidade, calculada a partir de bloqueios e denúncias de quem recebe.

| `quality_rating` | Significado |
|---|---|
| `GREEN` | Alta |
| `YELLOW` | Média. Atenção |
| `RED` | Baixa. O número pode ser rebaixado de nível ou restrito |

```
GET /vXX.0/ID_DO_NUMERO?fields=quality_rating,status,health_status,throughput
```

O que derruba a qualidade, na nossa leitura: template de marketing para quem não pediu, lista comprada e volume alto logo depois de conectar.

Mostre a qualidade para o cliente na sua tela. Ele é quem escolhe para quem dispara.

## Próximo passo

Templates e preços: [capítulo 10](10-whatsapp-templates-e-precos.md).
