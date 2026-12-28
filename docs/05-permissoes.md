Português · [English](en/05-permissions.md)

# 05. Permissões

A regra de ouro: peça só o que o produto usa, e saiba dizer qual chamada da Graph usa cada permissão. O revisor do App Review procura exatamente essa ligação no vídeo.

## De onde vêm as permissões do token

Com o Login do Facebook para Empresas, a lista de permissões mora na Configuração do painel (`config_id`), não no código.

- Com `config_id` na URL de login, o parâmetro `scope` é ignorado.
- Marcar uma permissão na Configuração não a libera para clientes. Ela precisa estar em acesso avançado (capítulo 03).
- Pedir na Configuração uma permissão que o app não tem liberada cria uma tela de consentimento que promete o que o token não entrega. Mantenha a Configuração igual à lista aprovada.
- O que o token realmente recebeu só aparece em `debug_token`, nos campos `scopes` e `granular_scopes` (capítulo 14).

## Tabela principal

"Precisa de App Review" quer dizer: precisa de acesso avançado para funcionar com cliente que não tem papel no app.

| Permissão | Canal | Para que serve | Chamadas da Graph que a usam | Precisa de App Review |
|---|---|---|---|---|
| `whatsapp_business_messaging` | WhatsApp | Enviar e receber mensagens | `POST /{ID_DO_NUMERO}/messages`, `POST /{ID_DO_NUMERO}/media`, `GET /{id-da-mídia}`, webhook `messages` | Sim, para números de clientes |
| `whatsapp_business_management` | WhatsApp | Gerir a conta: números, templates, assinatura do webhook | `GET /{ID_DA_WABA}/phone_numbers`, `POST /{ID_DA_WABA}/subscribed_apps`, `GET`, `POST` e `DELETE /{ID_DA_WABA}/message_templates`, `POST /{ID_DO_NUMERO}/register`, `POST /{ID_DO_NUMERO}/request_code`, `POST /{ID_DO_NUMERO}/verify_code`, `GET /{ID_DO_NUMERO}?fields=...`, `GET /{ID_DA_WABA}?fields=pricing_analytics...` | Sim, para WABAs de clientes |
| `pages_show_list` | Messenger e Instagram | Listar as Páginas que a pessoa administra, para ela escolher | `GET /me/accounts` | Sim |
| `pages_manage_metadata` | Messenger e Instagram | Assinar a Página nos eventos de webhook | `POST /{ID_DA_PAGINA}/subscribed_apps`, `DELETE /{ID_DA_PAGINA}/subscribed_apps` | Sim |
| `pages_messaging` | Messenger e Instagram | Enviar e receber mensagens pela Página | `POST /me/messages` com o token da Página, webhooks de mensagem, `GET /{PSID}?fields=first_name,last_name` | Sim |
| `instagram_basic` | Instagram | Achar a conta do Instagram ligada à Página e ler o perfil de quem escreveu | `GET /me/accounts?fields=...,instagram_business_account{...}`, `GET /{IGSID}?fields=name,username,profile_pic` | Sim |
| `instagram_manage_messages` | Instagram | Enviar e receber Direct | `POST /me/messages` com o token da Página, webhooks do objeto `instagram` | Sim |
| `business_management` | Messenger e Instagram | Enxergar Páginas que pertencem a um portfólio empresarial | `GET /me/businesses`, `GET /{id-do-portfólio}/owned_pages`, `GET /{id-do-portfólio}/client_pages`. Também faz o `GET /me/accounts` listar essas Páginas | Sim |
| `pages_read_engagement` | Messenger e Instagram | Ler o nó de uma Página direto, pelo ID | `GET /{ID_DA_PAGINA}?fields=id,name,access_token` | Sim |

`public_profile` e `email` aparecem na lista do app sem que você faça nada. Não as adicione à análise por conta própria.

> **Da documentação.** Se o seu app usa o produto novo de Instagram, os nomes mudam para `instagram_business_basic` e `instagram_business_manage_messages`. No painel aparecem as duas famílias. Use a que corresponde ao caminho que você escolheu no capítulo 01 e não misture.

## A história de `business_management` e `pages_read_engagement`

Esta é a lição mais cara do capítulo.

Em maio de 2026 fizemos uma auditoria: listamos cada permissão pedida e procuramos a chamada que a usava. `business_management` e `pages_read_engagement` não tinham chamada nenhuma. Tiramos as duas da Configuração, para chegar ao App Review com o mínimo.

Meses depois, clientes reais tentavam conectar o Messenger e recebiam "nenhuma Página encontrada". Entre outubro e novembro de 2026 foram 15 tentativas de dois clientes, todas com o mesmo resultado. O que estava acontecendo:

1. O token tinha `pages_show_list`, e o `debug_token` mostrava a Página certa nos alvos da permissão.
2. `GET /me/accounts` devolvia `{"data":[]}` com HTTP 200. Sem erro.
3. `GET /{ID_DA_PAGINA}` direto respondia erro `(#100)` pedindo `pages_read_engagement`.
4. `GET /me/businesses` respondia `(#100) Missing Permission`.

A causa: a Página pertencia a um **portfólio empresarial**. Página de portfólio só aparece em `/me/accounts` quando o app tem `business_management` em acesso avançado, e a leitura direta do nó exige `pages_read_engagement`. Quase todo negócio que anuncia tem a Página dentro de um portfólio. Ou seja, era o caso comum, não a exceção.

Marcamos as duas na Configuração e enviamos ao App Review em meados de novembro. Foram aprovadas no começo de dezembro de 2026.

O que tirar disso:

- A auditoria "sem chamada, sem permissão" está certa como método, mas a chamada que faltava era uma que ainda não tínhamos escrito.
- Teste a conexão com uma Página de portfólio, e com uma conta que não é administradora do app, antes de considerar o fluxo pronto.
- `{"data":[]}` com HTTP 200 não é "a pessoa não tem Página". O capítulo 11 mostra como diferenciar os casos.

**Para testar com uma Página fora de portfólio.** Com `business_management` no pedido, a tela de login obriga a pessoa a escolher ao menos uma empresa. Sem ela, a pergunta some e a Página conecta normalmente (dezembro de 2026). No servidor de exemplo, `PAGE_PORTFOLIOS=false` tira a permissão do login. Deixe ligado para clientes, pelo motivo acima. Com `META_PAGES_LOGIN_CONFIG_ID` a variável não faz efeito: quem decide é a Configuração, então desmarque a permissão nela.

## O que não pedir

Não adicione à análise o que o produto não usa. Cada permissão extra pede vídeo e justificativa, e aumenta a chance de rejeição.

| Não pedir | Por quê |
|---|---|
| `pages_manage_posts` | Só para publicar no feed da Página |
| `pages_manage_engagement` | Só para responder comentários e reações em posts |
| `pages_read_user_content` | Só para ler conteúdo de usuários em posts |
| `paid_marketing_messages`, `marketing_messages_messenger` | Só para enviar marketing pago no Messenger, que este tipo de atendimento não envia |
| `pages_utility_messaging` | Só para enviar modelos de utilidade no Messenger |
| `instagram_content_publish` | Só para publicar no feed ou nos stories |
| `instagram_manage_comments` | Só para moderar comentários ou responder um comentário em privado ([capítulo 12](12-messenger.md)). No kit, só é pedida com `PAGE_COMMENTS=true` |
| `instagram_manage_insights` | Só para métricas do perfil |
| `leads_retrieval`, `catalog_management` | Outros produtos |
| `ads_management` | Só para criar ou editar anúncios. Se o seu produto só lê métricas, a de leitura basta |

## Permissões com cadeado

Ao escolher um caso de uso, o painel traz permissões marcadas como necessárias para aquele caso. Elas vêm com cadeado e não dá para remover. Vimos isso com uma permissão de anúncios e com `business_management` no caso de uso do Messenger.

O que fazer:

- Não tente remover. Basta não clicar em `Adicionar à análise do app` nas que você não vai usar.
- Se for obrigado a enviar uma delas junto, escreva na justificativa, com todas as letras, que ela vem no pacote do caso de uso e que o produto não a usa além do que o vídeo mostra.

Em um dos nossos envios, a lista de coisas a deixar fora da análise incluía `pages_read_engagement`, `business_management`, `whatsapp_business_management`, a variante nova do Instagram e um recurso chamado "Business Asset User Profile Access". Depois precisamos de três delas. A lista certa é a do seu produto naquele momento.

## Campos de webhook também contam

O revisor olha os campos de webhook assinados. Campo assinado que o código não trata é visto como coleta além do necessário.

Em maio de 2026 achamos no painel do Instagram dois campos assinados que não usávamos: `comments` e `live_comments`. Desligamos antes de enviar. Faça a mesma conferência com a tabela do capítulo 07.

## Declaração de tratamento de dados

O App Review inclui perguntas sobre tratamento de dados e sobre terceiros que recebem os dados (operadores). Mantenha a lista igual aos fornecedores reais. Fornecedor que saiu do produto precisa sair da declaração, e é fácil esquecer.

## Como conferir o que chegou ao token

```bash
curl -s "https://graph.facebook.com/vXX.0/debug_token?input_token=TOKEN_A_CONFERIR" \
  -H "Authorization: Bearer SEU_APP_ID|SEU_APP_SECRET"
```

Olhe três campos:

| Campo | O que diz |
|---|---|
| `scopes` | As permissões concedidas |
| `granular_scopes[].target_ids` | Em quais Páginas, contas ou WABAs cada permissão vale |
| `app_id` | Se o token é mesmo do seu app |

**O que este kit faz.** A inspeção é a função `debugToken`, em [`packages/core/src/oauth.ts`](../packages/core/src/oauth.ts). O token do app vai no cabeçalho `Authorization`, como no exemplo acima. No mesmo arquivo, `missingScopes` diz quais permissões faltam, `scopeTargets` devolve os `target_ids` de uma permissão e `belongsToApp` confere o `app_id`. O pacote `server` usa `belongsToApp` e `missingScopes` no login de Página, antes de aceitar o token: se falta uma permissão sem a qual o canal não funciona, o login volta com `missing_permissions` em vez de criar uma conexão pela metade. A lista mínima de cada canal é a constante `REQUIRED_SCOPES`, em [`packages/server/src/connections/pages.ts`](../packages/server/src/connections/pages.ts).

## Próximo passo

Como enviar tudo isso para análise: [capítulo 06](06-app-review.md).
