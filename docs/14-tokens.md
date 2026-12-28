Português · [English](en/14-tokens.md)

# 14. Tokens

Token é o que mais derruba integração em silêncio. Ele vence, é revogado, e o seu sistema segue mostrando "Conectado".

## Os tipos que você vai encontrar

| Token | De onde vem | Validade | Usado para |
|---|---|---|---|
| De usuário, curto | Troca do código no login | Cerca de 1 a 2 horas | Só para trocar pelo longo |
| De usuário, longo | Troca do curto | Cerca de 60 dias | Listar Páginas e gerar tokens de Página |
| De Página | `GET /me/accounts`, com o token longo | Na prática não vence, enquanto a pessoa mantiver o acesso | Messenger e Instagram |
| De negócio, do Embedded Signup | Troca do código do cadastro | Sem vencimento por padrão, ou 60 dias se a Configuração pedir | WhatsApp do cliente |
| De usuário de sistema | Criado no portfólio empresarial | Sem vencimento, ou 60 dias (o que o painel recomenda) | Os seus próprios ativos |
| Do app | `SEU_APP_ID\|SEU_APP_SECRET` | Não vence | `debug_token`, assinaturas do app |

As validades são as que observamos. A Meta não garante nenhuma delas.

## Trocar o curto pelo longo

```
GET /vXX.0/oauth/access_token?grant_type=fb_exchange_token&client_id=SEU_APP_ID&client_secret=SEU_APP_SECRET&fb_exchange_token=TOKEN_CURTO
```

Faça logo depois do login. Peça os tokens de Página **com o token longo**: um token de Página gerado a partir do curto herda a validade curta.

## Descobrir a validade

Não chute. Pergunte.

```
GET /vXX.0/debug_token?input_token=TOKEN_A_CONFERIR
Authorization: Bearer SEU_APP_ID|SEU_APP_SECRET
```

| Campo | O que diz |
|---|---|
| `is_valid` | Se ainda vale |
| `expires_at` | Quando vence, em **segundos**. `0` quer dizer que não vence |
| `data_access_expires_at` | Quando vence o acesso aos dados do usuário |
| `scopes` | Permissões concedidas |
| `granular_scopes` | Permissões por ativo, com `target_ids` |

Dois erros fáceis:

- Tratar `expires_at` como milissegundos. A data vai parar em 1970.
- Tratar `0` como "já venceu". É o contrário.

**O que este kit faz.** Quem chama e lê a resposta é `debugToken` (com `parseTokenInfo`), em [`packages/core/src/oauth.ts`](../packages/core/src/oauth.ts): `expires_at` em segundos vira data, e `0` vira "não vence". O módulo `tokens`, em [`packages/core/src/tokens.ts`](../packages/core/src/tokens.ts), faz a conta em cima disso: `tokenStatus`, `shouldRefreshToken` (faltam menos de 10 dias) e `needsReconnect` (já venceu, e token vencido não se troca mais). As trocas do curto pelo longo e a renovação são `exchangeLongLivedToken`, também em `oauth.ts`.

## Renovar

Para o token do Embedded Signup com validade de 60 dias, renovamos quando faltam menos de 10 dias:

```
GET /vXX.0/oauth/access_token?grant_type=fb_exchange_token&client_id=SEU_APP_ID&client_secret=SEU_APP_SECRET&set_token_expires_in_60_days=true&fb_exchange_token=TOKEN_ATUAL
```

Regras da rotina de renovação:

1. Rode todo dia. Uma rotina semanal com margem de 10 dias perde tokens se falhar uma vez.
2. **Erro passageiro não desativa a conexão.** Rede fora, resposta 5xx e limite de taxa: tente amanhã. No sistema de origem, uma primeira versão desativava a conexão em qualquer erro, e uma instabilidade da Meta derrubou conexões sadias.
3. Só desative quando a Meta disser que o token morreu: os códigos de token inválido, `190` e `102`.
4. **O `190` do `debug_token` fala do seu app, não do cliente.** Essa chamada vai autenticada com `SEU_APP_ID|SEU_APP_SECRET`, e uma credencial recusada responde o mesmo `190` (conferimos em 23/12/2026). O token do cliente, quando morreu, não derruba a chamada: volta `is_valid: false`. A troca não tem essa armadilha: ali, um app que a Meta não conhece responde `101`. Quem mistura os dois marca todas as conexões como mortas no dia em que o segredo do app é trocado só no painel.
5. Depois de renovar, consulte `debug_token` de novo e grave a nova data.
6. Avise o cliente antes do vencimento se a renovação falhou. Reconectar leva um minuto. Descobrir pelo atendimento parado custa um dia.

**O que este kit faz.** A rotina é `refreshTokens`, em [`packages/server/src/connections/refresh.ts`](../packages/server/src/connections/refresh.ts). Ela roda na subida e depois a cada `TOKEN_REFRESH_INTERVAL_HOURS` (24 por padrão), e pode ser chamada na mão por `POST /admin/tokens/refresh`. Olha as conexões ativas ou bloqueadas em dois casos: as que têm data de validade e as que o `debug_token` não conseguiu descrever na hora de conectar (coluna `token_checked_at` vazia), para perguntar de novo. Token de Página, que não vence, fica de fora.

| O que acontece na renovação | O que o servidor faz com a conexão |
|---|---|
| A troca responde `190` (token inválido) ou `102` (sessão morta) | Marca `needs_reauth`. São os **únicos** dois códigos que desativam |
| O `debug_token` responde `is_valid: false` | Idem |
| A data guardada já passou | Marca `needs_reauth` sem chamar a Meta |
| O `debug_token` devolve `190` como erro da chamada | Mantém ativa e grava `app_credentials_refused`: o segredo do app está errado no servidor (`AppCredentialsError`, em [`oauth.ts`](../packages/core/src/oauth.ts)) |
| Qualquer outro erro da Graph, conhecido ou não | Mantém ativa, grava só o rótulo do erro em `last_refresh_error` e tenta na próxima rodada |
| Falha de rede, timeout, 5xx, limite de taxa | Idem: mantém e tenta de novo |
| `debug_token` falha depois de a troca dar certo | Usa a validade que veio na resposta da troca |

A separação entre token morto e dia ruim da Meta é `classifyRefreshFailure`, em [`packages/core/src/tokens.ts`](../packages/core/src/tokens.ts). Enquanto a Meta responde, alguém pode desconectar ou conectar de novo, e a rotina não pode desfazer isso: ela só grava por cima do mesmo token que leu. O item 6, avisar o cliente, não está no exemplo. O estado aparece em `GET /connections` e na tela do pacote `web`, para quem a abre.

## Quando o token morre antes da hora

| Sinal | Causa |
|---|---|
| `190`, subcódigo `460` | A pessoa trocou a senha do Facebook |
| `190`, subcódigo `463` | Venceu |
| `190`, subcódigo `458` | A pessoa removeu o app |
| `190`, sem subcódigo conhecido | Trate como inválido |
| Webhook `account_update` com `PARTNER_REMOVED` ou `PARTNER_APP_UNINSTALLED` | O cliente removeu você da conta do WhatsApp |
| Página some de `/me/accounts` | A pessoa perdeu a função na Página |

Os subcódigos `463` e `458` são da documentação. O `460` nós vimos.

Um ponto que pega no Messenger e no Instagram: o token da Página depende **da pessoa** que conectou. Se ela sai da empresa e perde o acesso à Página, o token morre junto. Oriente o cliente a conectar com um administrador estável.

> **Da documentação.** No WhatsApp é diferente: o token do Embedded Signup é do portfólio do cliente, não de quem clicou ([Login para Empresas](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business)). A saída de uma pessoa não o derruba.

Ao receber `190`:

1. Marque a conexão como "precisa reconectar".
2. Pare a fila de envio daquela conexão.
3. Avise o cliente, com o botão de reconectar.
4. Não apague o histórico.

No kit, `190` ou `102` num envio marca a mensagem como falha e a conexão como `needs_reauth` (`createOutboxWorker`, em [`packages/server/src/outbox/sender.ts`](../packages/server/src/outbox/sender.ts)). No WhatsApp o código `0` faz o mesmo: a documentação da Cloud API o lista como falha de autenticação. Daí em diante `POST /messages` responde 409 para aquela conexão, e o que já estava na fila falha sem chamar a Meta. O histórico fica. O aviso ao cliente não está no exemplo.

## Usuário de sistema

Usuário de sistema é um usuário que não é pessoa, criado dentro do portfólio empresarial. O token dele não depende da senha de ninguém, e a validade é escolhida na hora de gerar: 60 dias, que o painel recomenda, ou sem vencimento.

Serve para os **seus** ativos: a sua WABA de teste, a sua Página, as suas rotinas internas.

O que ele **não** faz: alcançar a WABA de um cliente conectada pelo Embedded Signup. Para isso só o token daquela conexão. Passamos um tempo tentando usar um token único para tudo, e não funciona nem deve.

Lembre do erro do [capítulo 10](10-whatsapp-templates-e-precos.md): se uma chamada com token de usuário de sistema responde que falta permissão na WABA, confira se a WABA está nos ativos atribuídos a ele.

No painel de dezembro de 2026 há dois tipos de ativo para isso, `Contas do WhatsApp` e `Contas de mensagens`, e atribuir um não atribui o outro. Num teste com o número de teste, só com o primeiro o token lia o número, mas listar modelos e assinar o app na conta respondiam `100`, e o envio, `10` (`Viewer cannot access the provided Paid Message Account`). Atribua os dois.

## Guardar

Token dá acesso à conversa de pessoas. Trate como senha.

1. **Cifrado em repouso.** O pacote `server` usa AES-256-GCM, com a chave fora do banco.
2. **Decifrar tem que falhar alto.** Uma função que devolve a própria entrada quando não consegue decifrar manda o texto cifrado como `Bearer` para a Meta, e o erro que aparece é um `190` enganoso. No kit, decifragem que falha lança erro e a chamada não sai.
3. **No cabeçalho, nunca na URL.** `Authorization: Bearer TOKEN`. Token em `?access_token=` aparece em log de servidor, de proxy e em mensagem de erro de rede.
4. **Nunca no navegador.** A troca de código acontece no servidor. A lista de Páginas vai para a tela sem os tokens.
5. **Nunca no log.** E isso é mais difícil do que parece. Veja abaixo.

**O que este kit faz.** O cofre é `createVault`, em [`packages/server/src/vault.ts`](../packages/server/src/vault.ts). A chave vem de `TOKEN_ENCRYPTION_KEY` (32 bytes em base64), com um identificador (`TOKEN_ENCRYPTION_KEY_ID`) gravado na frente de cada valor, o que permite trocar a chave e manter as antigas só para decifrar (`TOKEN_ENCRYPTION_OLD_KEYS`). Cada valor é amarrado à linha da conexão: um texto cifrado copiado para outra linha não decifra lá. Chave ausente, desconhecida ou valor alterado lançam `VaultError`, e nada devolve a entrada como saída. `GET /connections` nunca seleciona as colunas de token (`listConnections`, em [`packages/server/src/connections/store.ts`](../packages/server/src/connections/store.ts)).

### Onde a Graph obriga a pôr segredo na URL

A regra do cabeçalho tem duas exceções que não dependem de você, porque a Graph só aceita esses valores como parâmetro da query:

| Chamada | O que vai na query | O que vai no cabeçalho |
|---|---|---|
| `oauth/access_token` (troca de código, troca pelo longo, renovação) | `client_secret`, `code`, `fb_exchange_token` | Nada |
| `debug_token` | `input_token`, o token conferido | O token do app (`SEU_APP_ID\|SEU_APP_SECRET`) |

Nessas chamadas a regra muda de "não ponha na URL" para **"a URL nunca é registrada"**. O motivo é concreto: em alguns ambientes de execução, a mensagem do erro que o `fetch` lança numa falha de rede traz a URL inteira, com a query. Quem grava essa mensagem no log grava a chave secreta do app.

No kit, o cliente da Graph ([`packages/core/src/graph.ts`](../packages/core/src/graph.ts)) descarta o erro original do `fetch` e lança um `GraphNetworkError` que só tem o método e o caminho, sem a query. Nenhum erro do cliente carrega a URL. Do lado do servidor, o log registra o caminho da requisição sem a query, e de um erro só saem nome, código e motivo ([`packages/server/src/logger.ts`](../packages/server/src/logger.ts)).

### O token vaza por onde você não espera

- **A Meta ecoa segredos na mensagem de erro.** Algumas respostas de erro repetem o parâmetro recebido, inclusive o token ou o código. Gravar `error.message` cru no log grava o segredo.
- **Erro de rede traz a URL.** Se o token está na URL, a exceção do cliente HTTP mostra a URL inteira.
- **O corpo da troca de token** traz o token em claro. Não registre respostas de `oauth/access_token`.

**O que este kit faz.** A limpeza fica no módulo `graph`, não no `errors`: `redactSecrets`, em [`packages/core/src/graph.ts`](../packages/core/src/graph.ts), tira segredos por nome de campo, por valor e por formato (parâmetros como `access_token=` e `client_secret=`, e qualquer coisa com cara de token da Meta). `toGraphApiError` passa os textos da Meta por ela antes de guardá-los. A mensagem do `GraphApiError` só tem códigos. O texto da Meta fica em campos separados (`metaMessage`, `userMessage`, `details`), já limpos.

**Nunca devolva a mensagem crua de um erro ao navegador.** Nem a da Meta, nem a de uma exceção qualquer do seu servidor: as duas podem carregar token, código, telefone ou a URL de uma chamada. No pacote `server`, a resposta de erro é sempre um código estável, às vezes com uma frase escrita por nós, tirada do catálogo do `core`. A função `metaFailure`, em [`packages/server/src/routes/connections.ts`](../packages/server/src/routes/connections.ts), devolve o motivo, essa frase e um rótulo para o suporte (por exemplo `Meta 100/2388026`). O tratador geral, em [`packages/server/src/app.ts`](../packages/server/src/app.ts), responde `bad_request` ou `internal_error` e mais nada. No retorno do login de Página, o navegador recebe só um código na URL.

## A chave secreta do app

A chave secreta assina webhooks e troca códigos. Se vazar, alguém pode forjar eventos para o seu sistema.

- Só no servidor, em variável de ambiente ou cofre.
- Nunca em repositório, nem em exemplo.
- Trocar a chave no painel invalida a anterior. Planeje: o webhook para de validar até o servidor receber a nova.

## Próximo passo

Erros comuns: [capítulo 15](15-erros.md).
