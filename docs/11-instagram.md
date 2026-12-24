Português · [English](en/11-instagram.md)

# 11. Instagram

Este capítulo cobre o caminho que usamos: Instagram ligado a uma Página do Facebook, com o token da Página. A alternativa (Instagram Login, sem Página) está comparada no [capítulo 01](01-visao-geral.md) e não tem relato aqui.

## Pré-requisitos do cliente

1. Conta do Instagram do tipo profissional (comercial ou criador).
2. Conta ligada a uma Página do Facebook.
3. A pessoa que conecta precisa ter acesso total à Página.
4. No app do Instagram, a opção que permite acesso às mensagens por ferramentas conectadas precisa estar ligada.

> **Da documentação.** O caminho da opção é *Settings › Messages and story replies › Message controls › Connected tools › Allow access to messages* ([primeiros passos](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/get-started)). Se o dono da conta a desliga, a Meta responde `200` com subcódigo `2534041`.

Permissões do app: `instagram_basic`, `instagram_manage_messages`, `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement` e `business_management`. A razão de cada uma está no [capítulo 05](05-permissoes.md).

## Conectar

O login é o mesmo do Messenger. A diferença é só o que você lê da Página no fim.

### 1. Abrir o login

```
https://www.facebook.com/vXX.0/dialog/oauth?client_id=SEU_APP_ID&redirect_uri=URL_DE_RETORNO&config_id=SEU_CONFIG_ID&response_type=code&state=ESTADO_ASSINADO
```

Com `config_id`, o `scope` é ignorado. As permissões vêm da Configuração.

### 2. O `state`

O `state` protege contra alguém colar o código de outra pessoa na sessão da vítima. No kit ele:

- tem um valor aleatório de uso único;
- expira em 10 minutos;
- é assinado com HMAC, com um segredo só dele;
- fica amarrado a quem iniciou e ao canal.

**O que este kit faz.** `createState` e `verifyState`, em [`packages/core/src/oauth.ts`](../packages/core/src/oauth.ts), geram e conferem a assinatura, a validade e a amarração. O uso único é de quem chama: o `state` em si não guarda estado. No pacote `server` ([`packages/server/src/routes/pages.ts`](../packages/server/src/routes/pages.ts)), a rota `POST /connections/pages/login` grava o valor aleatório na tabela `oauth_nonces`, e o retorno o consome antes de qualquer outra coisa (`consumeNonce`). Um `state` visto uma vez nunca é aceito de novo, mesmo que a pessoa tenha cancelado o login. O segredo é `OAUTH_STATE_SECRET`, e o servidor se recusa a subir se ele for igual à chave secreta do app. A URL do passo 1 sai de `buildLoginUrl`.

Como o exemplo não tem usuários, o `state` é amarrado à conta única do servidor, não a uma pessoa. Num produto com login, amarre ao usuário ou à sessão (`boundTo`).

### 3. O retorno não conclui nada

A URL de retorno é pública. Qualquer pessoa pode chamá-la com um código. Por isso ela **não cria conexão nenhuma**: só devolve a pessoa para dentro do sistema. Quem conclui é uma rota autenticada, que confere se a sessão é da mesma pessoa que iniciou.

Concluir no retorno público abre o ataque clássico de CSRF em OAuth (RFC 6749, seção 10.12): alguém começa o login e faz outra pessoa terminá-lo, e a conta errada fica conectada.

**O que este kit faz.** O retorno é `GET /oauth/pages/callback` (`oauthCallbackRoutes`, no mesmo arquivo). Ele confere o `state`, troca o código, guarda cifrado o que a pessoa concedeu e manda o navegador de volta com um identificador na URL (`selection=ID`). Nenhuma conexão nasce ali. Quem conclui é `POST /connections/pages/selections/:id`, que pede a chave da API, depois da escolha do passo 7. Sem a chave, o identificador não abre nada.

O que falta, porque o exemplo não tem usuários: quem conclui é quem tem a chave, e nada confere que é a mesma pessoa que iniciou. Num produto com login, amarre o `state` e a escolha ao usuário e confira nas duas pontas.

### 4. Trocar o código

```
GET /vXX.0/oauth/access_token?client_id=SEU_APP_ID&client_secret=SEU_APP_SECRET&redirect_uri=URL_DE_RETORNO&code=CODIGO
```

Aqui o `redirect_uri` é obrigatório e precisa ser idêntico ao do passo 1. É o contrário do Embedded Signup.

Depois troque o token curto pelo longo ([capítulo 14](14-tokens.md)).

### 5. Achar as Páginas

Esta foi a etapa que mais deu problema. Entre outubro e novembro de 2026, 15 tentativas de conexão de clientes falharam aqui.

`GET /me/accounts` só lista as Páginas em que a pessoa tem função direta. Página que pertence a um portfólio empresarial pode não aparecer, mesmo com a pessoa sendo administradora do portfólio.

O que passamos a fazer, nesta ordem:

1. `GET /me/accounts?fields=id,name,access_token,instagram_business_account`
2. `GET /me/businesses`, e para cada negócio, `owned_pages` e `client_pages`. Pede `business_management`.
3. `debug_token`, lendo `granular_scopes[].target_ids`. São os IDs das Páginas que a pessoa marcou na janela de login.

Juntamos os três resultados, sem repetir.

**O que este kit faz.** A busca é `listGrantedPages`, em [`packages/core/src/pages/connection.ts`](../packages/core/src/pages/connection.ts). Ela lê `me/accounts`, depois `me/businesses` com `owned_pages` e `client_pages` (até 25 negócios por padrão, com paginação), e só recorre ao `debug_token` quando os dois primeiros caminhos não acharam nenhuma Página. O resultado separa `pages` (com token), `withoutToken` (Páginas sem função de mensagens) e `problems` (as chamadas que falharam, só com código). O campo `complete` diz se a busca foi até o fim: quando é falso, pode faltar Página.

E quando a lista vem vazia, distinguimos a causa. Mensagem genérica de "nenhuma Página encontrada" não ajuda ninguém.

| Causa | Como reconhecer | O que dizer ao cliente |
|---|---|---|
| Erro da Meta | A resposta tem `error` | Tente de novo. Guarde o código |
| Sem permissão | A pessoa desmarcou permissões na janela | Refaça o login e aceite todas |
| Nenhuma Página | A pessoa não marcou nenhuma Página | Refaça e selecione a Página |
| Página de portfólio | Há IDs em `target_ids`, mas a Página não vem com token | Peça acesso total à Página dentro do portfólio |

No servidor de exemplo, a causa volta para a tela como um código na URL, e a tela tem uma frase para cada um:

| Código | O que aconteceu |
|---|---|
| `pages_lookup_failed` | A Meta falhou no meio da busca e nenhuma Página que sirva apareceu. Não é "nenhuma Página": é tentar de novo |
| `missing_permissions` | A pessoa desmarcou uma permissão que o canal precisa |
| `no_pages` | A busca foi até o fim e a pessoa não marcou nenhuma Página |
| `no_page_role` | Há Página, mas a Meta não entregou o token de nenhuma |
| `no_instagram_account` | Nenhuma das Páginas tem uma conta do Instagram ligada |
| `invalid_token`, `meta_error` | O token é de outro app, ou a Meta recusou a troca do código |
| `login_cancelled`, `invalid_state`, `state_already_used` | A pessoa desistiu, ou o `state` não confere, venceu ou já foi usado |

Se a busca falhou no meio mas achou alguma Página, o login segue, e a tela avisa que pode faltar alguma.

Duas armadilhas de código:

- A resposta de erro da Graph não tem `data`. Escrever `resposta.data || []` transforma um erro em "nenhuma Página" e esconde a causa. Confira `error` antes.
- Página que vem sem `access_token` quer dizer que a pessoa não tem a função de mensagens naquela Página.

### 6. Ler a conta do Instagram

No item da Página, o campo `instagram_business_account.id` é o ID da conta do Instagram. Se não vier, a conta não está ligada à Página ou não é profissional.

### 7. Escolha da Página

Mostre a lista para a pessoa escolher, mesmo quando há uma Página só: é o clique que o revisor do App Review procura ([capítulo 06](06-app-review.md)). Conectar tudo o que ela concedeu também assina Páginas que ninguém pediu, e o login de uma agência alcança dezenas. Entre listar e escolher, guardamos os tokens num registro temporário cifrado, com validade de 15 minutos. Os tokens não vão para o navegador.

**O que este kit faz.** O mesmo desenho, em [`packages/server/src/connections/pages.ts`](../packages/server/src/connections/pages.ts):

- `startPageSelection` grava a lista na tabela `page_selections`, cifrada, por 15 minutos.
- `GET /connections/pages/selections/:id` devolve o nome de cada Página, a conta do Instagram ligada a ela e se já está conectada. O token não sai do servidor.
- `POST` na mesma rota recebe os `pageIds` escolhidos e conecta só esses (`connectSelectedPages`). Cada Página é independente: a que falhou volta em `failed`, com o motivo, e não derruba as outras.
- A lista é apagada quando todas as pedidas deram certo. Enquanto houver falha, dá para tentar de novo sem refazer o login.
- Escolha abandonada também é apagada, não só recusada: `forgetExpiredSelections` roda a cada minuto no processo dos trabalhadores. A linha guarda o token de cada Página que a pessoa concedeu, inclusive das que ela não ia conectar.

A tela é o componente `PagePicker`, em [`packages/web/src/components/PagePicker.tsx`](../packages/web/src/components/PagePicker.tsx).

### 8. Assinar o webhook e gravar

```
POST /vXX.0/ID_DA_PAGINA/subscribed_apps
subscribed_fields=messages,message_reads,message_reactions,messaging_postbacks,messaging_referrals
```

Com o token da Página. Se essa chamada falhar, não marque a conexão como ativa ([capítulo 07](07-webhooks.md)).

Grave o ID da Página, o ID do Instagram e, cifrado, o token da Página.

**O que este kit faz.** A assinatura é `subscribePageToApp`, e a lista padrão do Instagram é `INSTAGRAM_DEFAULT_FIELDS`, igual à de cima. Como `subscribed_apps` **substitui** a lista da Página, o servidor confere antes se aquela Página já está conectada no Messenger: se está, assina com a lista do Messenger, que contém a do Instagram, para uma chamada não apagar os campos da outra (`subscribedFields`, em [`packages/server/src/connections/pages.ts`](../packages/server/src/connections/pages.ts)). Página cuja assinatura falha não é gravada. A conexão guarda o ID do Instagram em `external_account_id`, o ID da Página em `external_parent_id` e o token cifrado. Os IDs ficam em claro, porque é por eles que o webhook acha o dono.

### A mesma Página em duas contas

Se a mesma Página for conectada em duas contas do seu sistema, o evento chega uma vez só e precisa de um dono. Sem trava, a mensagem pode cair na conta errada.

O kit não resolve isso, só não sofre do problema: o servidor de exemplo tem uma conta só. A unicidade que existe é por conta (`account_id`, canal e ID do ativo), e o webhook acha a conexão pelo ID do ativo, sem olhar a conta. Ao passar para várias empresas, crie a trava: uma Página ativa em uma conta por vez.

### Desconectar

Ao desconectar, chame `DELETE /ID_DA_PAGINA/subscribed_apps` antes de apagar o token. Sem isso, a Meta continua enviando eventos de uma Página que você não reconhece mais.

Mas não chame sem olhar. A assinatura é da Página, não do canal: se o Instagram e o Messenger usam a mesma Página, tirar a assinatura ao desligar um deles deixa o outro mudo.

**O que este kit faz.** `DELETE /connections/:id`, em [`packages/server/src/routes/connections.ts`](../packages/server/src/routes/connections.ts), faz nesta ordem:

1. **Confere se o outro canal ainda usa a mesma Página.** Instagram e Messenger da mesma Página dividem uma única assinatura. Se existe outra conexão ainda ligada (Instagram ou Messenger) apontando para aquela Página, a assinatura fica onde está, e só a conexão pedida é desligada. Ligada quer dizer ativa, bloqueada ou esperando novo login.
2. **Se era o último canal da Página, tira a assinatura** com `DELETE /ID_DA_PAGINA/subscribed_apps`, usando o token da Página.
3. **Confere o `success` da resposta.** Um 200 não basta: a Meta pode responder `success: false`, e aí a assinatura continua lá. A rota devolve `unsubscribed: true` só quando veio `success: true`.
4. **Desliga a conexão**: status `disconnected` e token apagado. O histórico de conversas fica.

A retirada da assinatura é de melhor esforço. Se o token já morreu e a chamada falha, a falha vai para o log e a desconexão segue: token morto não pode impedir ninguém de desconectar. Nesse caso `unsubscribed` volta falso, e a assinatura pode ter ficado para trás na Meta.

Um limite do exemplo: quando a assinatura fica porque o outro canal ainda usa a Página, a lista de campos não é reduzida. Desligar o Messenger e manter o Instagram deixa a Página assinada com a lista maior, do Messenger.

No `core`, a chamada isolada é `unsubscribePageFromApp`, em [`packages/core/src/pages/connection.ts`](../packages/core/src/pages/connection.ts). Ela também confere o `success` e lança erro se ele não vier verdadeiro.

## Receber

O webhook chega com `object: "instagram"`. Os eventos ficam em `entry[].messaging[]`.

| Evento | Como reconhecer |
|---|---|
| Mensagem de texto | `message.text` |
| Anexo | `message.attachments[]`, com `type` e `payload.url` |
| Resposta a story | `message.reply_to.story` |
| Menção em story | Anexo com `type: "story_mention"` |
| Reação | `reaction`, com `action` (`react` ou `unreact`), `emoji` e `mid` |
| Leitura | `read`, com `mid` ou marca d'água |
| Mensagem apagada | `message.is_deleted: true` |
| Mídia que a API não entrega | `message.is_unsupported: true`. Mostre um aviso |
| Eco (enviada pela conta) | `message.is_echo: true` |
| Clique em botão | `postback` |
| Origem | `referral` |

Cuidados:

- `sender.id` é um ID da pessoa **válido só para aquela conta** do Instagram. Não é o nome de usuário e não serve em outra conta.
- O `timestamp` pode vir em segundos ou em milissegundos.
- As URLs de anexo expiram. Baixe e guarde no seu armazenamento logo.
- Líamos só o primeiro anexo de cada mensagem. Um envio com várias fotos perdia as demais. Leia todos.
- A menção em story traz uma URL que some quando o story expira.
- Ecos: ignore os que o seu sistema enviou (o `mid` já existe no banco) e guarde os outros como mensagens enviadas pelo app. Pela [documentação](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks), no Instagram eles vêm no próprio campo `messages`, sem assinatura à parte. Nós descartávamos os ecos, então não temos prova disso. O kit os lê, venham por onde vierem.

**O que este kit faz.** O leitor é `parsePageWebhook`, em [`packages/core/src/pages/webhook.ts`](../packages/core/src/pages/webhook.ts), o mesmo para Instagram e Messenger. Ele lê todos os anexos, aceita `timestamp` em segundos ou milissegundos e nunca lança erro: o que não reconhece volta como evento `unknown` ou `unsupported`, com o conteúdo cru. O servidor de exemplo grava a referência do anexo como veio. Ele não baixa nem guarda o arquivo, então a URL expira ([capítulo 17](17-checklist-de-producao.md)).

**Mensagem editada.** O kit só recebe edição no Messenger e na coexistência do WhatsApp. O Instagram não tem esse aviso na lista de webhooks da documentação, então o texto gravado fica como chegou.

### Nome e foto de quem escreveu

```
GET /vXX.0/ID_DA_PESSOA?fields=name,username,profile_pic
```

Com o app em modo de desenvolvimento, essa consulta falha para quem não é testador do app. Não é defeito: depois do acesso avançado passa a funcionar. Trate a falha e mostre o contato sem nome.

No kit, `getUserProfile` devolve vazio em vez de lançar erro quando a Meta recusa. O servidor de exemplo pergunta fora do webhook, para a mensagem não esperar pelo nome: a cada 15 segundos, `lookupNames`, em [`packages/server/src/connections/names.ts`](../packages/server/src/connections/names.ts), pega até 20 conversas sem nome e grava `contact_name` e `contact_username`. Se a Meta recusar, tenta de novo depois de 5 minutos, 1 hora e 1 dia, e para. Conectar a conta de novo recomeça a contagem, que é o que você faz depois de o acesso avançado sair. A foto não é gravada, porque a URL expira.

> **Da documentação.** A Meta só responde sobre quem já escreveu para a conta, ou tocou numa pergunta inicial ou no menu ([perfil no Instagram](https://developers.facebook.com/docs/messenger-platform/instagram/features/user-profile)). Um comentário não basta.

## Enviar

```
POST /vXX.0/me/messages
Authorization: Bearer TOKEN_DA_PAGINA
```

```json
{
  "recipient": { "id": "ID_DA_PESSOA" },
  "message": { "text": "Olá" }
}
```

**Use `/me/messages` com o token da Página.** Tentamos `POST /ID_DO_INSTAGRAM/messages` e a resposta foi "Application does not have the capability to make this API call".

O token vai no cabeçalho, nunca na URL. Na URL ele aparece em log de servidor e em mensagem de erro de rede.

**O que este kit faz.** O envio é `sendPageMessage` (exportado como `instagram.sendMessage`) e os construtores são `buildPageText`, `buildPageAttachment` e `buildPageReaction`, em [`packages/core/src/pages/send.ts`](../packages/core/src/pages/send.ts). Os construtores sempre acrescentam `messaging_type` ao corpo, também no Instagram: `RESPONSE` no envio comum e `MESSAGE_TAG` com `tag` quando há marcação. O corpo do exemplo acima, sem esse campo, é o que o sistema de origem enviava.

### Limites e diferenças

| Ponto | Instagram |
|---|---|
| Texto | Até 1.000 **bytes**, não caracteres. Acento e emoji contam mais. Passou disso: erro `100`, subcódigo `2534038` |
| Legenda em mídia | Não existe. Mande a mídia e o texto em duas mensagens |
| Áudio | Não aceita OGG/Opus. Erro `100`, subcódigo `2534080` |
| Reação | Só o coração (`love`) |
| Responder citando | `"reply_to": { "mid": "..." }` ao lado de `message`, nunca dentro ([capítulo 12](12-messenger.md)). Se a Meta recusar, reenvie sem a citação |

Texto longo: corte por bytes respeitando o limite de caractere (não quebre um emoji no meio) e envie em partes, em ordem.

No kit, o corte é `splitText` e os limites são `TEXT_LIMITS`. O construtor de texto recusa o que passa do limite em vez de cortar sozinho, e o servidor de exemplo divide antes de chamar o construtor: `POST /messages` com texto acima de 1.000 bytes no Instagram vira várias mensagens, enviadas em ordem ([capítulo 12](12-messenger.md)). A citação (`replyToMid`) existe nos construtores de texto e de anexo, sem o reenvio automático sem citação. A rota de envio do exemplo não a expõe.

### Áudio

Como o OGG/Opus é recusado, convertemos para WAV no servidor e enviamos em dois passos:

1. `POST /me/message_attachments?platform=instagram`, com o arquivo. Devolve `attachment_id`.
2. `POST /me/messages` com `attachment: { "type": "audio", "payload": { "attachment_id": "..." } }`.

Um erro nosso: o `2534080` era tratado como falha temporária e a fila tentou de novo por 17 horas. Erro de formato é definitivo. Classifique antes de repetir.

No kit: `uploadAttachment` faz o primeiro passo, `instagramPlaysAudio` diz se o tipo é aceito, e o `2534080` é classificado como definitivo. A conversão de áudio não está no kit.

### Mídia por URL

Ao enviar mídia por URL, é a Meta que baixa o arquivo. Então:

- A URL precisa ser pública, ou assinada com validade suficiente. Armazenamento privado sem assinatura falha.
- Erros `2018047` e `2018007` querem dizer que a Meta não conseguiu baixar ou não aceitou o tipo. O catálogo do kit trata os dois como passageiros e tenta de novo até o limite de tentativas.

### Reagir

```json
{
  "recipient": { "id": "ID_DA_PESSOA" },
  "sender_action": "react",
  "payload": { "message_id": "MID", "reaction": "love" }
}
```

Para tirar: `"sender_action": "unreact"`.

No kit, `buildPageReaction` devolve vazio para qualquer emoji que não seja o coração no Instagram, e o servidor responde 422 em vez de enviar algo que a Meta recusaria.

### Respostas rápidas, botões, cards e resposta a comentário

Funcionam no Instagram com menos opções que no Messenger, e não aparecem na versão web. Os limites, os construtores do kit e a resposta privada a comentário estão no [capítulo 12](12-messenger.md).

## A janela de 24 horas

No Instagram, fora da janela a resposta é erro `10`, e o subcódigo documentado é `2534022` ([códigos de erro](https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes)). Nosso código procurava o `2534015`, que na tabela da Meta é outra coisa: conteúdo que não serve para o tipo da mensagem. Atenção: no WhatsApp, o código `10` quer dizer permissão. O mesmo número tem significados diferentes por produto.

Regras e a marcação de atendimento humano estão no [capítulo 13](13-janela-de-24h.md).

## Erros que mais vimos

| Código | Significado real |
|---|---|
| `10` | Fora da janela de 24 horas, quase sempre. O subcódigo confirma: `2534022` |
| `100` / `2534038` | Texto acima de 1.000 bytes |
| `100` / `2534080` | Formato de áudio não aceito |
| `190` | Token inválido. O cliente trocou a senha, removeu o app ou perdeu o acesso à Página |
| `551` | A pessoa não pode receber mensagens agora (bloqueou ou desativou a conta) |
| `2018047`, `2018007` | A Meta não conseguiu baixar ou aceitar a mídia |

Tabela completa no [capítulo 15](15-erros.md).

## Próximo passo

Messenger: [capítulo 12](12-messenger.md).
