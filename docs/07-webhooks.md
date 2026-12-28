Português · [English](en/07-webhooks.md)

# 07. Webhooks

Webhook é a única porta de entrada. A Cloud API não tem endpoint para reler mensagens: o que você respondeu com 200 e não guardou está perdido para sempre. Este capítulo é sobre nunca perder, nunca duplicar e nunca confiar em quem não é a Meta.

## As duas rotas

Cada produto chama a mesma URL de duas formas.

| Método | Quando | O que você faz |
|---|---|---|
| `GET` | Uma vez, quando você salva a URL no painel | Confere o token de verificação e devolve o desafio |
| `POST` | A cada evento | Confere a assinatura, guarda e responde 200 |

Use uma rota por produto (WhatsApp, Messenger, Instagram), cada uma com o próprio token de verificação.

## Verificação (GET)

A Meta chama a sua URL com três parâmetros.

| Parâmetro | Valor |
|---|---|
| `hub.mode` | `subscribe` |
| `hub.verify_token` | O texto que você digitou no painel |
| `hub.challenge` | Um valor que você devolve |

Regras:

1. Se `hub.mode` é `subscribe` e o token confere, responda 200 com o `hub.challenge` em texto puro, sem JSON e sem aspas.
2. Senão, responda 403.
3. Nunca aceite por falta de configuração. Token vazio no servidor não pode virar "qualquer token serve".
4. Compare o token em tempo constante.
5. Não grave em log o token recebido. Se o painel mandar o token certo com outro `hub.mode`, o token verdadeiro vai parar no log.

**O que este kit faz.** A conferência é a função `verifySubscription`, em [`packages/core/src/signature.ts`](../packages/core/src/signature.ts): compara em tempo constante e nunca devolve o token recebido no resultado, então ele não tem como parar num log. A rota `GET /webhooks/:canal` fica em [`packages/server/src/routes/webhooks.ts`](../packages/server/src/routes/webhooks.ts) e responde 403 sem corpo quando o desafio não confere.

A falta de configuração é tratada antes, na subida: as variáveis `WHATSAPP_VERIFY_TOKEN`, `INSTAGRAM_VERIFY_TOKEN` e `MESSENGER_VERIFY_TOKEN` são obrigatórias, com pelo menos 16 caracteres, e sem elas o servidor se recusa a iniciar (`loadEnv`, em [`packages/server/src/env.ts`](../packages/server/src/env.ts)). Não existe resposta 503 "token não configurado" em tempo de requisição, porque o processo nem chega a escutar.

Teste antes de salvar no painel:

```bash
curl -s "https://api.exemplo.com.br/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=SEU_TOKEN_DE_VERIFICACAO&hub.challenge=teste123"
# esperado: teste123, com HTTP 200
```

| Resposta | Causa mais provável |
|---|---|
| 403 | O token do servidor e o do painel são diferentes, ou `hub.mode` não é `subscribe` |
| Conexão recusada | O servidor não subiu. Leia o erro da subida: ele lista o nome das variáveis que faltam, nunca os valores |

## Assinatura (POST)

Todo POST da Meta traz o cabeçalho `X-Hub-Signature-256`, no formato `sha256=<hex>`. É um HMAC-SHA256 do corpo, com a chave secreta do app.

Regras:

1. **Calcule sobre os bytes crus do corpo.** Leia o corpo como bytes antes de qualquer parse de JSON. Se o framework converte para texto e você converte de volta, um caractere fora do padrão muda os bytes e a assinatura deixa de bater. O engano passa nos testes, porque a Meta costuma mandar UTF-8 válido, e aparece no pior dia.
2. **Compare em tempo constante.**
3. **Assinatura obrigatória, sem plano B.** Sem a chave secreta configurada, nada pode ser processado. Nunca aceite evento sem assinatura "só em desenvolvimento".
4. **Assinatura inválida: 401, com corpo vazio.** A mesma resposta para cabeçalho ausente, malformado ou errado, sem detalhe que ajude quem está tentando adivinhar.
5. **Não grave em log nenhum pedaço da assinatura calculada.** Ela é material derivado do segredo. Nem os primeiros caracteres, que é o que se costuma registrar para depurar.
6. **Limite o tamanho do corpo** antes de ler tudo na memória. Acima do limite, a resposta é 413.
7. **Limite de taxa, se houver, depois da assinatura.** A Meta chama de poucos endereços. Um limite por IP antes da assinatura pode recusar evento verdadeiro num pico.

No Fastify e em outros frameworks, peça o corpo bruto explicitamente.

**O que este kit faz.** A função `verifySignature`, em [`packages/core/src/signature.ts`](../packages/core/src/signature.ts), calcula o HMAC sobre os bytes recebidos e compara em tempo constante. As três rotas `POST /webhooks/:canal` saem da função `webhookRoutes`, em [`packages/server/src/routes/webhooks.ts`](../packages/server/src/routes/webhooks.ts):

- O corpo chega como `Buffer` (o leitor de conteúdo do Fastify é trocado por um que não faz parse), e o JSON só é lido depois de a assinatura conferir.
- Assinatura ausente, malformada ou errada: 401 com corpo vazio. Nada é gravado.
- Corpo acima de `WEBHOOK_BODY_LIMIT_BYTES` (3 MB por padrão): 413, antes de ler tudo.
- `META_APP_SECRET` é obrigatória na subida. Sem ela o servidor não inicia, então não existe o caminho "sem chave secreta" em tempo de requisição.
- O exemplo não tem limite de taxa. Se você puser um, ponha depois da assinatura.

## O tipo de objeto

O corpo traz o campo `object`. Cada rota só aceita o seu.

| Rota | `object` esperado | `entry[].id` |
|---|---|---|
| WhatsApp | `whatsapp_business_account` | Normalmente o ID da WABA (há exceções, veja abaixo) |
| Messenger | `page` | ID da Página |
| Instagram | `instagram` | ID da conta do Instagram |

Outro objeto: responda 200 e ignore.

## Campos por produto

Há dois lugares em que se assina, e os dois são necessários.

1. **No painel do app**, os campos que o app quer receber.
2. **No ativo**, a ligação entre o app e aquela WABA ou aquela Página, com `subscribed_apps`.

Sem o segundo, a conexão "nasce muda": aparece ativa e não recebe nada. Aconteceu com a gente nos dois canais.

### WhatsApp

No painel: `WhatsApp` › `Configuração`, URL de retorno, token de verificação e os campos.

| Campo | O que traz | Precisa? |
|---|---|---|
| `messages` | Mensagens recebidas e os status das enviadas (`sent`, `delivered`, `read`, `failed`) | Sempre |
| `message_template_status_update` | Template aprovado, rejeitado, pausado | Se usa templates |
| `message_template_quality_update` | Mudança de qualidade do template | Se usa templates |
| `template_category_update` | A Meta mudou a categoria do template | Se usa templates |
| `phone_number_quality_update` | Mudança da vazão do número e do limite de envio | Recomendado |
| `business_capability_update` | Mudança do limite de envio e de quantos números o portfólio pode ter | Vem da documentação, não assinávamos. O kit guarda sem tratar |
| `user_preferences` | A pessoa parou de aceitar marketing, ou voltou a aceitar | Se envia marketing. Vem da [documentação](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/user_preferences), não assinávamos. O kit guarda sem tratar |
| `phone_number_name_update` | Resultado da análise do nome de exibição | Recomendado. Não tratávamos, e o motivo de uma recusa de nome se perdeu |
| `business_username_updates` | Mudança do nome de usuário do negócio | Se usa nome de usuário |
| `account_update` | Conta desconectada pelo cliente, parceiro removido | Obrigatório com Embedded Signup |
| `smb_message_echoes` | O que a equipe enviou pelo app do celular | Obrigatório na coexistência |
| `history` | Histórico de conversas do app | Coexistência, antes do primeiro cadastro |
| `smb_app_state_sync` | Contatos da agenda do app | Coexistência, antes do primeiro cadastro |

Em maio de 2026 descobrimos que os três campos de template estavam **cancelados** no painel, embora o código os tratasse. Ninguém percebe até um template mudar de status.

No ativo: `POST /ID_DA_WABA/subscribed_apps`, sem corpo, com o token que alcança a WABA. Repetir a chamada não faz mal.

### Messenger

No painel: `Messenger` › `Webhooks`, na parte de Página.

No ativo: `POST /ID_DA_PAGINA/subscribed_apps` com a lista em `subscribed_fields`.

| Campo | O que traz | Usamos |
|---|---|---|
| `messages` | Mensagens recebidas | Sim |
| `messaging_postbacks` | Clique em botão | Sim |
| `message_reads` | Recibo de leitura | Sim |
| `message_reactions` | Reação | Sim |
| `messaging_optins` | Aceite de receber mensagens | Sim |
| `messaging_referrals` | Origem (anúncio, link) | Tratávamos o evento, mas a assinatura da Página não o pedia |
| `message_echoes` | Mensagens enviadas pela própria Página | Não assinamos |
| `feed` | Comentários, e também posts, curtidas e reações ([capítulo 12](12-messenger.md)) | Não assinamos |
| `messaging_handovers` | Troca de controle entre apps | Não assinamos |
| `standby` | Mensagens de uma conversa que está com outro app, por exemplo o agente de IA da Meta ([capítulo 12](12-messenger.md)) | Não assinamos |

### Instagram

No painel: `Instagram` › `Webhooks`.

Em app criado por casos de uso, visto em dezembro de 2026, o webhook do login do Facebook fica em `Casos de uso` › `Messenger` › `Configurações do Instagram`. Se a lista de campos não abrir, assine pela API, com o token do app: `POST /SEU_APP_ID/subscriptions` com `object=instagram`, `callback_url`, `verify_token` e `fields`. A Meta chama o endereço na hora, então o servidor precisa estar no ar.

No ativo: o mesmo `POST /ID_DA_PAGINA/subscribed_apps`, na Página ligada à conta.

| Campo em `subscribed_fields` da Página | O que traz |
|---|---|
| `messages` | Mensagens recebidas, inclusive menção e resposta a story. Pela documentação, também o eco das enviadas ([capítulo 11](11-instagram.md)) |
| `message_reads` | Recibo de leitura |
| `message_reactions` | Reação |
| `messaging_postbacks` | Clique em botão |
| `messaging_referrals` | Origem (anúncio, link) |

Comentário (`comments`, `live_comments`) não entra nessa lista: assina-se só no painel ([capítulo 12](12-messenger.md)).

**Cuidado com os nomes.** Na tela de webhooks do produto Instagram, em maio de 2026, os campos ativos apareciam com outra grafia: `messaging_seen`, `messaging_referral` (no singular) e `message_edit`. Na chamada `subscribed_apps` da Página, os nomes válidos são os da tabela. Não copie de uma tela para a outra.

### A pegadinha do nome inválido

`subscribed_apps` **recusa a chamada inteira** se um único nome de campo for inválido. Não assina os outros.

Nós mandávamos `messaging_seen` e `messaging_reactions` na lista do Messenger. Esses nomes não existem ali: os certos são `message_reads` e `message_reactions`. A Página ficou meses sem assinatura nenhuma, e como a falha só gerava um aviso, ninguém viu.

Trate a recusa do `subscribed_apps` como erro de verdade: não marque a conexão como ativa se a assinatura falhou.

**O que este kit faz.** A lista de nomes válidos é a constante `PAGE_SUBSCRIPTION_FIELDS`, em [`packages/core/src/pages/connection.ts`](../packages/core/src/pages/connection.ts), exportada pelos módulos `messenger` e `instagram`. A função `subscribePageToApp`, no mesmo arquivo, confere os nomes com `invalidSubscriptionFields` antes de chamar a Meta e lança erro dizendo qual nome trocar (`messaging_seen` vira `message_reads`, por exemplo). No pacote `server`, a Página cuja assinatura falha não é gravada como conexão (`connectSelectedPages`, em [`packages/server/src/connections/pages.ts`](../packages/server/src/connections/pages.ts)).

As listas que o kit assina por padrão não são as do sistema de origem:

| Constante | Campos |
|---|---|
| `MESSENGER_DEFAULT_FIELDS` | `messages`, `messaging_postbacks`, `messaging_referrals`, `messaging_optins`, `message_reads`, `message_deliveries`, `message_reactions`, `message_echoes`, `message_edits` |
| `INSTAGRAM_DEFAULT_FIELDS` | `messages`, `messaging_postbacks`, `messaging_referrals`, `message_reads`, `message_reactions` |

Para o WhatsApp, a constante `WHATSAPP_WEBHOOK_FIELDS`, em [`packages/core/src/whatsapp/webhook.ts`](../packages/core/src/whatsapp/webhook.ts), lista os campos a ligar no painel. Ela não inclui `phone_number_name_update` nem `business_username_updates`, embora o leitor do webhook entenda os dois. Se você usa esses campos, ligue no painel por conta própria.

### Conferir o que está assinado

```bash
curl -s "https://graph.facebook.com/vXX.0/SEU_APP_ID/subscriptions" \
  -H "Authorization: Bearer SEU_APP_ID|SEU_APP_SECRET"
```

> **Da documentação.** `GET /ID_DA_PAGINA/subscribed_apps`, com o token da Página, lista os apps e os campos assinados naquela Página. Use para conferir depois de conectar.

## Responder rápido e processar depois

O desenho que funciona:

1. A rota confere a assinatura.
2. Grava o evento numa tabela de entrada, com uma chave de idempotência.
3. Responde 200.
4. Um trabalhador separado processa.

**O que este kit faz.** A gravação é a função `storeDelivery`, em [`packages/server/src/inbox/ingest.ts`](../packages/server/src/inbox/ingest.ts). Ela grava na tabela `inbox` **uma linha por evento**, não uma linha por entrega: um POST com três mensagens vira três linhas, todas na mesma transação. O que fica na coluna `payload` é o evento já normalizado pelo `core`, com o conteúdo cru da Meta dentro dele (campo `raw`). A tabela está em [`packages/server/migrations/001_init.sql`](../packages/server/migrations/001_init.sql).

### A regra do 200

**200 significa "recebi e guardei".** Só responda 200 depois de a gravação dar certo.

| Situação | Resposta no pacote `server` |
|---|---|
| Assinatura ausente ou inválida | 401, corpo vazio |
| Corpo acima do limite | 413 |
| Gravou na fila | 200 |
| Evento repetido (a chave já existe) | 200 |
| `object` de outro produto | 200, nada gravado |
| Evento de um ativo que ninguém conectou neste servidor | 200, nada gravado (contado como `unowned` no log) |
| Falha ao gravar (banco fora, por exemplo) | 503, com `Retry-After`, para a Meta reentregar |
| Corpo ilegível depois de a assinatura conferir | 503, com `Retry-After`, nunca 200 |

Até agosto de 2026 os nossos três webhooks faziam o contrário: se a gravação falhava, registravam o erro e respondiam 200, com a ideia de evitar "retry infinito". A premissa era falsa. A Meta reentrega com intervalos crescentes por um tempo limitado ([até 7 dias no WhatsApp](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview)) e desiste sozinha. Responder 200 numa falha era jogar a mensagem fora sem ninguém saber.

### Não processe na rota

Baixar mídia, transcrever áudio e chamar outros serviços dentro da rota segura a resposta e convida a reentrega. No nosso caso, baixar e transcrever antes de gravar segurava cada mensagem de 3 a 6 segundos. A regra virou: grave a linha primeiro, enriqueça depois.

## Duplicatas

A Meta reentrega. Trate todo evento como possivelmente repetido.

### Primeira barreira: a chave de idempotência da fila

O que aconteceu em produção: guardávamos uma linha por entrega, com uma chave montada a partir de **todos** os identificadores do lote, **ordenados**, porque um lote reentregue pode vir com os itens em outra ordem. No começo a chave só existia quando o lote tinha um item, e lote maior duplicava.

**O que este kit faz.** Como a tabela `inbox` guarda uma linha por evento, a chave também é por evento (`dedupeKey`, calculada pelos leitores do `core`), e a ordem do lote deixa de importar. A coluna é única por `(account_id, channel, dedupe_key)` e o `insert` usa `on conflict do nothing`: a repetição não é erro, só é contada como duplicata.

- Para status, a chave inclui o ID da mensagem e o status. Senão `sent`, `delivered` e `read` da mesma mensagem se anulam.
- Recibo de leitura do Instagram e do Messenger: a chave sai do `mid`, quando vem, ou da marca d'água (`watermark`).
- `account_update` e as atualizações de template e de número não trazem ID próprio: a chave usa o tipo do evento, o ativo e o `time` da entrada.
- **Evento sem identificador estável, ou com um grande demais:** uma sincronização com centenas de contatos não cabe num índice do PostgreSQL, que recusa chave acima de uns 2,7 KB. O leitor devolve a chave vazia de propósito, e o servidor monta uma a partir do hash SHA-256 dos **bytes crus do corpo** mais a posição do evento no lote. Uma reentrega idêntica, byte a byte, continua sendo descartada. Se a Meta reentregar o mesmo fato com bytes diferentes, esse evento entra duas vezes: é o limite dessa saída.
- Nunca use a hora atual na chave. Ela cria uma chave diferente a cada reentrega.

Para quem prefere guardar uma linha por entrega, o `core` tem `batchDedupeKey`, em [`packages/core/src/events.ts`](../packages/core/src/events.ts): junta as chaves de todos os eventos, ordenadas, e devolve vazio se algum evento não tiver chave. O pacote `server` não usa essa função.

### Segunda barreira: o ID da mensagem

O `wamid` do WhatsApp e o `mid` do Instagram e do Messenger ficam numa coluna com índice único **por conta**, não global. No kit é o índice `messages_external_id`, sobre `(account_id, channel, external_id)`.

Com um índice global, a mensagem de uma empresa pode ser descartada como duplicata da mensagem de outra. Todo índice e toda busca por ID externo precisam do identificador da conta junto.

## A ordem em que as coisas chegam

Nada chega na ordem que você espera. Tudo isto foi visto em produção.

| O que acontece | O que fazer |
|---|---|
| O mesmo `value` traz `messages` e `statuses` juntos | Leia os dois sempre. Classificar o evento por "tem mensagem?" descartava os status |
| `delivered` chega antes de `sent` (165 ms de diferença num caso medido) | O status só sobe: `sent`, depois `delivered`, depois `read`. `failed` sobrescreve qualquer um |
| O status chega antes de a mensagem existir no banco (cerca de 25 ms) | Guarde o recibo pendente e aplique depois |
| O eco da mensagem enviada chega antes de a resposta do envio ser gravada | A colisão no índice único não é erro: grave só o status |
| Mensagem entregue com horas de atraso (2 horas e meia num caso) | Use o `timestamp` da mensagem. A prévia da conversa só anda para frente |
| Status novo que você não conhece (`played`, nota de voz ouvida) | Trate `played` como `read`. O que for desconhecido, ignore, não grave |
| O Instagram manda `timestamp` em segundos ou em milissegundos | Valor menor que 1e12 é segundo |
| O mesmo campo vem como número num evento e como texto em outro | Normalize ao ler |

O sistema de origem não ordenava por conversa: eventos do mesmo lote rodavam em paralelo.

**O que este kit faz.**

- **Ordem por conversa.** Cada conversa tem uma linha na tabela `queue_lanes`. A função `claim`, dentro de `createQueueWorker` em [`packages/server/src/queue/worker.ts`](../packages/server/src/queue/worker.ts), pega raias livres com `FOR UPDATE SKIP LOCKED`, marca como ocupadas e tira o evento mais antigo de cada uma, pela hora da Meta (`order_at`). Conversas diferentes rodam em paralelo. Dois eventos da mesma conversa, nunca. Um evento esperando nova tentativa segura os seguintes da mesma raia.
- **Um de cada vez, por mensagem.** A resposta do envio, o eco, o recibo e a reação da mesma mensagem podem estar em trabalhadores diferentes ao mesmo tempo. Uma trava pelo ID da Meta (`lockMessages`, em [`packages/server/src/receipts.ts`](../packages/server/src/receipts.ts)) faz um esperar o outro. É o que garante o mesmo resultado em qualquer ordem.
- **Status só sobe.** A regra é `shouldApplyState`, em [`packages/core/src/events.ts`](../packages/core/src/events.ts), aplicada por `applyReceipt`, em [`packages/server/src/receipts.ts`](../packages/server/src/receipts.ts).
- **Recibo que chega antes da mensagem.** Ele não volta para a fila para ser tentado de novo. `applyReceipt` guarda o recibo na tabela `pending_statuses`, e `applyEarlyReceipts` o aplica quando a mensagem ganha o ID da Meta: no registro do envio ou na chegada do eco. Recibo guardado e não reclamado é apagado depois de um dia.
- **Exclusão que chega antes da mensagem.** Acontece quando a entrega da mensagem falha e a do aviso não. `eraseMessage`, no mesmo arquivo, guarda o aviso em `pending_statuses` por 8 dias, porque a Meta tenta reentregar por até 7 no WhatsApp. Quando a mensagem chega, perde o conteúdo na mesma transação em que é gravada.
- **Edição e reação que chegam antes da mensagem.** `applyChange`, no mesmo arquivo, guarda as duas em `pending_statuses`, também por 8 dias. A edição troca o texto (ou a legenda) e preenche `messages.edited_at`. Uma edição mais antiga que chega atrasada não desfaz a mais nova, e nenhuma traz de volta uma mensagem apagada.
- **Eco que chega antes da resposta do envio.** O eco grava uma linha própria. Quando o envio é registrado, `recordSent`, em [`packages/server/src/outbox/sender.ts`](../packages/server/src/outbox/sender.ts), apaga essa linha duplicada e mantém a do envio, com o que a outra já tinha: estado, hora, reação, edição e exclusão.
- **Leitura vale para trás.** No Instagram e no Messenger, um recibo de leitura cobre tudo o que foi enviado antes. A confirmação de entrega do Messenger que vem sem os IDs funciona igual. A conversa guarda até onde foi lida e entregue (colunas `read_until` e `delivered_until`), então uma mensagem registrada depois do recibo também muda de estado. A comparação usa a hora da Meta, que chega no eco: até lá, a mensagem enviada fica com a hora da resposta do envio. Se o eco não vier, ela fica com essa hora para sempre. No Instagram isso não atrapalha: o recibo de leitura de lá diz qual mensagem foi lida.
- **Tratadores.** `handleInboxEvent`, em [`packages/server/src/inbox/handlers.ts`](../packages/server/src/inbox/handlers.ts), trata mensagem (também a que a API não entrega), clique em botão, eco, status, leitura, entrega, reação, mensagem editada ou apagada, comentário, histórico e contatos da coexistência e `account_update`. Os outros tipos (atualização de template e de número, por exemplo) ficam gravados na `inbox` e são encerrados sem efeito: é ali que você liga o seu tratamento.

## O trabalhador

O desenho que recomendamos, em PostgreSQL:

- Reserva de lote com `FOR UPDATE SKIP LOCKED`.
- `LISTEN/NOTIFY` para acordar, com uma consulta periódica de reserva.
- Tentativas com intervalo crescente.
- Estado final de falha (`dead letter`) com o último erro guardado.
- Um recuperador para o que ficou preso em processamento. Sem ele, um processo que morre no meio deixa o evento travado para sempre. Usamos 5 minutos.

Uma lição de desempenho: subir um processo novo a cada evento dava um piso de 2 a 5 segundos por mensagem. Um trabalhador sempre ligado resolveu.

**O que este kit faz.** O trabalhador genérico é `createQueueWorker`, em [`packages/server/src/queue/worker.ts`](../packages/server/src/queue/worker.ts), usado pela fila de entrada ([`packages/server/src/inbox/worker.ts`](../packages/server/src/inbox/worker.ts)) e pela de saída. Os números do exemplo:

| Ponto | Valor | Onde muda |
|---|---|---|
| Tentativas antes do estado `dead` | 6 | `QUEUE_MAX_ATTEMPTS` |
| Intervalo entre tentativas | Dobra a cada vez, de 2 segundos até 10 minutos, com sorteio | `backoffDelay`, em [`packages/server/src/queue/backoff.ts`](../packages/server/src/queue/backoff.ts) |
| Consulta periódica de reserva | 2 segundos | `WORKER_POLL_MS` |
| Trabalhos ao mesmo tempo | 8 | `WORKER_CONCURRENCY` |
| Item preso em processamento | Volta para a fila depois de 5 minutos | `stuckAfterMs` |
| Limpeza de eventos já processados | 30 dias | `INBOX_RETENTION_DAYS` |

As escritas de um evento rodam na mesma transação que marca o trabalho como concluído. Um processo que morre no meio não deixa meio evento aplicado.

## Eventos que não trazem o que você espera

- **`phone_number_quality_update`, `business_username_updates` e alguns `account_update` não trazem `phone_number_id`.** Só `display_phone_number`. Compare os dígitos.
- **`entry.id` nem sempre é a WABA.** Em `account_update` pode ser o negócio parceiro. Quando o evento traz `waba_info.waba_id`, é esse que vale.
- **Uma atualização que não acha linha nenhuma volta sem erro.** Peça o retorno das linhas alteradas para saber se escreveu.
- **A assinatura é da WABA inteira.** Chegam eventos de todos os números daquela conta, inclusive dos que ninguém conectou no seu sistema. Se você não conhece o número do evento, não procure pela WABA como segunda opção: a mensagem de um número iria parar na conversa de outro. No kit, `findConnection`, em [`packages/server/src/inbox/ingest.ts`](../packages/server/src/inbox/ingest.ts), procura por um ID só, e evento sem dono não é gravado.
- **Todo evento precisa achar a conta dona antes de escrever.** Uma atualização de template que procura só pelo nome, quando o ID falta, atinge os templates de mesmo nome de todas as empresas. No kit, toda escrita leva o identificador da conta.

## O que não vai para o log

- O corpo do evento (tem telefone, nome e texto de pessoas).
- Tokens, a chave secreta e a assinatura.
- O token de verificação recebido.

Guarde o evento cru na tabela da fila, com acesso restrito e prazo de limpeza, e no log só identificadores e códigos.

**O que este kit faz.** A configuração do log fica em `loggerOptions`, em [`packages/server/src/logger.ts`](../packages/server/src/logger.ts): a URL é registrada sem a query (onde viajam o token de verificação e o código do OAuth), de um erro só saem nome, código e motivo, e há uma lista de campos censurados como rede de segurança.

Uma armadilha do outro lado: o motivo de uma recusa da Meta precisa ficar em algum lugar que persista. No nosso caso ele ia para um nível de log que não era guardado, e o diagnóstico evaporava.

## Próximo passo

Conectar o número do WhatsApp: [capítulo 08](08-whatsapp-conexao.md).
