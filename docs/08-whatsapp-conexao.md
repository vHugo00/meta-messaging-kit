Português · [English](en/08-whatsapp-connection.md)

# 08. WhatsApp: conectar o número

Este capítulo cobre o cadastro incorporado (`Embedded Signup`), o registro do número, o PIN, a coexistência com o app do celular e o que acontece quando a Meta ou o cliente desfazem a conexão.

Pré-requisitos: app com acesso avançado e aprovação como Provedor de Tecnologia ([capítulo 04](04-provedor-de-tecnologia.md)), uma Configuração do Login para Empresas ([capítulo 02](02-criar-o-app.md)) e o webhook funcionando ([capítulo 07](07-webhooks.md)).

## O que é o Embedded Signup

É uma janela da Meta que abre dentro do seu sistema. Nela o cliente entra com o Facebook dele, escolhe ou cria o portfólio empresarial, a conta do WhatsApp Business (WABA) e o número. No fim, você recebe um código e os IDs do que ele escolheu.

A conta e o número são do cliente. Você recebe um token que só alcança o que ele compartilhou.

> **Da documentação.** As versões 2 e 3 do cadastro foram descontinuadas em 15 de outubro de 2026. Valem a 4 e a 5, e pedido de versão antiga ou sem versão é atendido como 4 ([versões](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions)). Confira a data de qualquer tutorial antes de copiar.

## No navegador

### Carregar o SDK

1. Carregue o SDK de JavaScript da Meta: `https://connect.facebook.net/pt_BR/sdk.js`.
2. **Só libere o botão depois do `window.fbAsyncInit`.** O `sdk.js` é a primeira metade: cria um `window.FB` provisório, que só enfileira chamadas, e baixa um segundo arquivo. É o segundo que chama o `fbAsyncInit`. Um `FB.login` feito antes disso entra na fila, roda fora do clique, e o navegador barra a janela.
3. Dentro do `fbAsyncInit`, chame `FB.init` com `appId`, `version`, `status: false` e `autoLogAppEvents: false`. Sem o `status: false`, o SDK pergunta ao Facebook quem está visitando a cada abertura da página.
4. **Carregue o SDK quando a tela abre, não no clique.** O navegador só deixa abrir janela dentro do gesto do usuário. Se você espera o SDK baixar depois do clique, o bloqueador de pop-up barra.
5. **Tenha o seu próprio limite de tempo.** Com bloqueador de anúncio ou política de segurança de conteúdo (CSP) mal configurada, o SDK falha em silêncio. O evento `onerror` do script só cobre o primeiro arquivo. Usamos 8 segundos, e depois disso mostramos uma mensagem pedindo para desligar o bloqueador.

O `window.FB` provisório e o segundo arquivo não estão na documentação que lemos. Vieram da leitura do código público do SDK, em dezembro de 2026.

> **Da documentação.** A página que abre a janela precisa estar em HTTPS, e o domínio dela tem de constar nos domínios permitidos e nos URIs de redirecionamento do login ([capítulo 02](02-criar-o-app.md)). Sem isso a Meta não devolve nem o código nem os IDs ([implementação](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)). Para testar na sua máquina, use um túnel com HTTPS.

Se o seu site usa CSP, libere:

| Diretiva | Origem |
|---|---|
| Scripts | `connect.facebook.net` |
| Frames | `www.facebook.com`, `web.facebook.com`, `staticxx.facebook.com` |

### Abrir a janela

Chame `FB.login` com estas opções:

| Opção | Valor | Por quê |
|---|---|---|
| `config_id` | `SEU_CONFIG_ID` | A Configuração define as permissões. O `scope` é ignorado |
| `response_type` | `'code'` | Você quer um código, não um token no navegador |
| `override_default_response_type` | `true` | Sem isso o SDK devolve token |
| `extras` | `{ setup: {} }` | Escolhe a versão do cadastro e o que ele oferece. Assim, sem mais nada, é a versão 4 |

> **Da documentação.** O `extras` também decide se a janela oferece a coexistência ([versões](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions), [coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/)):
>
> | Versão | Sem coexistência | Com coexistência |
> |---|---|---|
> | 4 | `{ setup: {} }` | `{ setup: {}, featureType: 'whatsapp_business_app_onboarding' }` |
> | 5 | `{ version: 'v5', features: [{ name: 'whatsapp_business_app_onboarding', enabled: false }] }` | `{ version: 'v5' }` |
>
> O exemplo oficial da coexistência ainda traz `sessionInfoVersion: '3'`. Na versão 5 esse campo não existe, e na 4 os IDs voltam em todos os fluxos.

### Os dois retornos

O resultado chega por dois caminhos, **em qualquer ordem**.

| Caminho | O que traz | Observação |
|---|---|---|
| Retorno do `FB.login` | `authResponse.code` | O código vale 5 minutos, pela documentação. Troque na hora |
| Evento `message` da janela | `waba_id`, `phone_number_id`, `business_id` | Vem como JSON com `type: 'WA_EMBEDDED_SIGNUP'` |

Regras para o evento `message`:

1. Aceite só de `https://www.facebook.com` e `https://web.facebook.com`. Confira a origem antes de ler.
2. Faça o parse com cuidado: outras mensagens passam pelo mesmo canal e nem todas são JSON.
3. Espere os dois caminhos antes de chamar o seu servidor. Não assuma qual vem primeiro.

Eventos que vimos nesse canal:

| `event` | Significado |
|---|---|
| `FINISH` e variações | Cadastro concluído, com os IDs |
| `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` | Concluído em coexistência. Traz só `waba_id`, sem `phone_number_id` |
| `CANCEL` | O cliente fechou. Traz `current_step`, que diz em que tela ele desistiu |
| `ERROR` | A janela falhou. Traz `error_message`, `error_code`, `session_id` e `timestamp` |

Guarde o `current_step` das desistências. É o melhor dado para saber onde os clientes travam.

### Quando a janela não devolve o que você espera

Dois casos deixam a sua tela esperando para sempre, ou dizendo que deu certo sem ter dado.

**A janela nem abriu.** Se o navegador barra o pop-up, o SDK não avisa: o retorno do `FB.login` nunca é chamado, nem com erro. Vimos isso testando o SDK real, em dezembro de 2026. Deixe um botão de cancelar visível enquanto espera, com uma frase que ensine a liberar pop-ups.

**A pessoa fechou no X da última tela.**

> **Da documentação.** Na última tela, clicar em concluir e fechar a janela contam os dois como cadastro concluído, e os IDs chegam nos dois casos. Mas o código só vem para quem clicou em concluir ([implementação](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)).

Sem o código não há token: para a Meta o cadastro terminou, e do seu lado nada foi conectado. Peça para a pessoa abrir de novo e ir até o último botão.

**O que este kit faz.** No pacote `web`:

- `watchFacebookSdk`, em [`packages/web/src/lib/fbSdk.ts`](../packages/web/src/lib/fbSdk.ts), carrega o SDK quando a página abre e libera o botão depois do `fbAsyncInit`. Se o arquivo é bloqueado, ou passam 8 segundos, a tela diz o motivo.
- `runEmbeddedSignup`, em [`packages/web/src/lib/signup.ts`](../packages/web/src/lib/signup.ts), abre a janela direto do clique e junta os dois retornos, em qualquer ordem. Antes de abrir, a tela pergunta onde o número vai ser usado: no celular e no sistema, ou só no sistema. A resposta escolhe o `extras` da tabela, sempre na versão 4. Na coexistência vai também o `sessionInfoVersion: '3'` do exemplo oficial. Os dois casos acima têm saída: o botão `Cancel` fica na tela enquanto a janela está aberta, e quem fecha no X da última tela recebe a instrução de voltar e concluir.
- `parseSignupMessage`, em [`packages/web/src/lib/embeddedSignup.ts`](../packages/web/src/lib/embeddedSignup.ts), lê o evento `message`. Ele confere a origem antes de olhar o conteúdo e aceita qualquer evento que comece com `FINISH`, porque os nomes mudaram entre versões.

A tela que usa os três é [`packages/web/src/App.tsx`](../packages/web/src/App.tsx). Onde ela difere do relato acima:

| Ponto | O que contamos acima | O que o exemplo `web` faz |
|---|---|---|
| Endereço do SDK | `pt_BR` | `en_US` |
| Origem aceita | Dois endereços fixos | `https://facebook.com` e qualquer subdomínio dele |
| Desistência | Guardar o `current_step` | Lê o `current_step`, mas não guarda |

## No servidor

Sequência que usamos. A ordem importa.

1. **Valide o formato.** `waba_id`, `phone_number_id` e `business_id` são só dígitos. Recuse o resto.
2. **Troque o código pelo token.**
   ```
   GET /vXX.0/oauth/access_token?client_id=SEU_APP_ID&client_secret=SEU_APP_SECRET&code=CODIGO
   ```
   **Sem `redirect_uri`.** No fluxo do SDK ele não existe, e enviar um faz a troca falhar.
3. **Liste os números com o token novo.**
   ```
   GET /vXX.0/ID_DA_WABA/phone_numbers?fields=id,display_phone_number,verified_name,last_onboarded_time
   ```
   Nunca confie nos IDs que vieram do navegador. Se a WABA informada não responde com esse token, ou o número não está na lista, recuse. É isso que impede alguém de ligar a conta de outra empresa à própria.
4. **Assine o webhook na WABA.** `POST /ID_DA_WABA/subscribed_apps`.
5. **Descubra o modo.**
   ```
   GET /vXX.0/ID_DO_NUMERO?fields=is_on_biz_app,platform_type
   ```
   `is_on_biz_app` verdadeiro quer dizer coexistência: o número continua no app do celular.
6. **Só se NÃO for coexistência, registre o número.**
   ```
   POST /vXX.0/ID_DO_NUMERO/register
   { "messaging_product": "whatsapp", "pin": "PIN_DE_6_DIGITOS" }
   ```
7. **Consulte a validade do token** com `debug_token` e guarde a data ([capítulo 14](14-tokens.md)).
8. **Grave tudo cifrado**, amarrado à conta do cliente no seu sistema.

**O que este kit faz.** A sequência inteira é a função `completeEmbeddedSignup`, em [`packages/core/src/whatsapp/signup.ts`](../packages/core/src/whatsapp/signup.ts). Cada passo é uma função do mesmo arquivo, que você pode chamar sozinha: `listPhoneNumbers`, `pickSignupPhoneNumber`, `subscribeAppToWaba`, `getPhoneNumber`, `decideRegistration`, `generatePin` e `registerPhoneNumber`. A troca do código é `exchangeCode` e a validade vem de `debugToken`, as duas em [`packages/core/src/oauth.ts`](../packages/core/src/oauth.ts).

A rota é `POST /connections/whatsapp/embedded-signup`, em [`packages/server/src/routes/connections.ts`](../packages/server/src/routes/connections.ts). Ela recebe `code`, `wabaId` e `phoneNumberId` (o `business_id` não é usado), e grava com `saveConnection`, em [`packages/server/src/connections/store.ts`](../packages/server/src/connections/store.ts): token e PIN cifrados, cada um amarrado à linha da conexão.

Três detalhes do código que a lista acima não diz:

- Sem `phoneNumberId` (coexistência), o número é escolhido assim: o único da WABA, ou o único cadastrado nos últimos 15 minutos. Caso ambíguo é recusado com 422.
- Número que já está `CONNECTED` e saudável não é registrado de novo. Só o que está pendente ou foi desregistrado.
- Se o `debug_token` falhar depois de tudo dar certo, a conexão é gravada assim mesmo, com a validade que veio na troca do código, se veio alguma. A rotina de renovação pergunta de novo na rodada seguinte ([capítulo 14](14-tokens.md)).

### Nunca registre um número em coexistência

Chamar `/register` num número em coexistência **tira o número do app do celular**. O cliente perde o WhatsApp Business no aparelho. Por isso o passo 5 vem antes do 6, sempre.

## O PIN

O registro pede um PIN de 6 dígitos. É a confirmação em duas etapas do número.

- A Meta recusa sequências e repetições (`123456`, `000000`).
- **Guarde o PIN, cifrado.** A Meta não devolve. Se você registrar de novo com outro PIN, recebe o erro `133005`.
- **Grave antes de chamar o registro, não depois.** Se a resposta se perder no caminho, a Meta pode ter aceitado aquele PIN, e só ele serve dali em diante.
- Para definir ou trocar o PIN de um número já registrado: `POST /ID_DO_NUMERO` com `{ "pin": "NOVO_PIN" }`.
- Não existe endpoint para desligar a confirmação em duas etapas. Só pelo painel.
- O erro `133015` logo depois de confirmar o código por SMS quer dizer "espere". No nosso caso, alguns minutos resolveram.

> **Da documentação.** A Meta está aposentando esse PIN aos poucos, número a número. Quando chega a vez de um número, a aba de confirmação em duas etapas some do painel, e o registro não confere o PIN nem cria outro. Continue mandando um PIN válido em `/register` até a Meta avisar que mudou, que é o que o kit faz ([modelo novo](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)).

Gere o PIN no servidor, por conexão, com gerador aleatório seguro. Não use um PIN fixo para todos os clientes.

No kit: `generatePin` e `isAcceptablePin` (recusa sequência e repetição), e `setTwoStepPin` para trocar, em [`packages/core/src/whatsapp/signup.ts`](../packages/core/src/whatsapp/signup.ts). O servidor guarda o PIN cifrado na coluna `connections.encrypted_pin`. Ao registrar de novo (`POST /connections/:id/check`), grava antes da chamada. No primeiro cadastro a conexão ainda não existe, então ele só é gravado depois: se a resposta da Meta se perder ali, o número fica registrado com um PIN que ninguém tem, e um registro futuro vai pedir que o cliente o redefina no painel.

## Número adicionado direto no painel

Um número adicionado pelo Gerenciador do WhatsApp chega verificado, mas com status `PENDING`. Ele ainda precisa do `/register`. Sem isso, o envio falha.

## Coexistência

Coexistência é o cliente usar o mesmo número no app WhatsApp Business do celular e na API ao mesmo tempo.

O que apuramos, entre documentação e teste:

| Ponto | Situação |
|---|---|
| Versão mínima do app | 2.24.17 |
| Vazão | 20 mensagens por segundo, contra 80 no modo normal |
| O que o cliente perde no app | Listas de transmissão, mensagens temporárias, visualização única e localização em tempo real |
| Grupos | Não sincronizam com a API |
| Mensagens enviadas pelo app | Chegam no webhook `smb_message_echoes`. Não são cobradas |
| Conta do tipo "Aplicativo WhatsApp Business" sem coexistência | Não aceita parceiro |

Confira os valores na documentação oficial, porque isso muda.

> **Da documentação.** Três avisos para dar ao cliente antes de conectar ([coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)):
>
> - **Os aparelhos vinculados caem.** WhatsApp Web e os outros são desligados na hora da conexão. Dá para vincular de novo, menos o aplicativo de Windows e o do relógio (WearOS).
> - **O celular precisa continuar em uso.** Cerca de 14 dias parado derrubam a conexão. Trocar de número ou registrar o número no WhatsApp comum também. O motivo vem em `disconnection_info`, no aviso `PARTNER_REMOVED`.
> - **Quem desliga é o cliente, no app:** `Settings` › `Account` › `Business Platform` › `Disconnect Account`. O `/deregister` não serve para esse número.

> **Da documentação.** Só na coexistência a edição e a exclusão de uma mensagem chegam com o ID da original. As da pessoa vêm no campo `messages`, com `type` igual a [`edit`](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/edit) ou [`revoke`](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/revoke). As que a empresa faz no celular vêm em [`smb_message_echoes`](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes). Fora da coexistência, vimos as duas chegarem vazias, como `unsupported` ([capítulo 09](09-whatsapp-mensagens.md)).

### Importar contatos e histórico

Depois de conectar em coexistência, você pode pedir a sincronização:

```
POST /vXX.0/ID_DO_NUMERO/smb_app_data
{ "messaging_product": "whatsapp", "sync_type": "smb_app_state_sync" }
```

Depois, a mesma chamada com `"sync_type": "history"`.

Regras que encontramos:

1. Cada tipo só pode ser pedido **uma vez**, e só nas primeiras 24 horas depois da conexão. Para pedir de novo, o cliente desliga no app e refaz o cadastro.
2. Os campos `history` e `smb_app_state_sync` precisam estar ligados no painel do app ([capítulo 07](07-webhooks.md)), a conexão precisa estar gravada e os tratadores dos webhooks `smb_app_state_sync` e `history` precisam estar no ar, tudo **antes** do pedido. O que chega e não é guardado não volta.
3. O cliente pode recusar o compartilhamento do histórico na janela. O erro `2593109` chega pelo webhook `history`, porque a resposta da chamada só diz que o pedido foi aceito. Não é falha sua: siga sem histórico.
4. O histórico pode trazer até 180 dias, em fases. No nosso sistema cortamos em 60 dias, para não inundar a caixa de entrada.

> **Da documentação.** Na sincronização de contatos, o telefone falta quando a pessoa o esconde atrás de um nome de usuário. Identifique o contato pelo `user_id`, que vem sempre ([referência](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_app_state_sync)).

> **Da documentação.** Como o histórico chega ([referência](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/history)):
>
> - Em pedaços, que podem vir fora de ordem. `progress` igual a 100 quer dizer que acabou. Fase sem conversa não gera aviso.
> - Foto, áudio e documento vêm primeiro como `media_placeholder`, sem conteúdo. O arquivo chega depois, em outro webhook `history` de **formato diferente**: a mensagem vem direto em `messages` (ou em `message_echoes`, se foi a empresa que enviou), com o mesmo ID. Só para mídia dos últimos 14 dias.
> - Conversa de grupo não vem.

**O que este kit faz.** O servidor pede sozinho, primeiro os contatos e depois o histórico, assim que grava a conexão:

- O pedido fica na tabela `app_syncs`. Se a Meta estiver fora do ar, ele tenta de novo sozinho, com intervalos cada vez maiores, até o prazo de 24 horas. O código está em [`packages/server/src/connections/appSync.ts`](../packages/server/src/connections/appSync.ts).
- O histórico entra nas mesmas tabelas `conversations` e `messages`, sem repetir o que já existe, e o arquivo ocupa o lugar do `media_placeholder`. O código está em [`packages/server/src/inbox/history.ts`](../packages/server/src/inbox/history.ts). A leitura do formato da Meta é a função `readHistory`, do `core`.
- Mensagem importada **não abre a janela de 24 horas**. A documentação que lemos não diz se o que a pessoa escreveu para o celular antes da conexão conta, então o servidor não conta.
- `HISTORY_IMPORT_DAYS` limita a idade do que é importado. O padrão é 180, tudo o que a Meta manda.
- A agenda do celular vai para a tabela `contacts`, e segue atualizada quando o cliente cria, muda ou apaga um contato.
- A tela mostra o andamento, a recusa do cliente ou a falha.

Se você usa só o `core`: a opção `requestHistory` de `completeEmbeddedSignup` faz os pedidos antes de devolver o resultado, ou seja, antes de você gravar a conexão. Deixe desligada, grave, e então chame `requestBusinessAppSync`.

### O que não validamos

A coexistência foi construída e testada em ambiente de teste, contra uma Meta simulada a partir da documentação, mas até a data deste guia não foi validada com um chip real em uso de produção. A documentação diverge sobre como o cliente confirma o número: a página da coexistência descreve um código de verificação para copiar e colar, e a lista de etapas do evento `CANCEL` tem uma chamada `WHATSAPP_BUSINESS_APP_ONBOARDING_QR_CODE`. Teste com um número seu antes de oferecer a um cliente.

### Erros ao tentar conectar um número que está no app

| Código | Significado real |
|---|---|
| `2388001` | O número está em uso no app do WhatsApp. Ou usa coexistência, ou apaga a conta do app antes |
| `2388103` | Mesma causa, em outra etapa do cadastro |

## O nono dígito

A Meta costuma listar números brasileiros **sem** o nono dígito. O usuário digita **com**. Ao comparar um número do seu cadastro com o que a Meta devolve, compare as duas formas.

Outro erro comum: o usuário digita o número sem o `55`, e o sistema lê o DDD como código de país. Normalize antes de enviar.

No kit, `brazilianNumberVariants` e `samePhoneLine`, em [`packages/core/src/whatsapp/identity.ts`](../packages/core/src/whatsapp/identity.ts), dão as duas formas, e o servidor as usa para achar a conversa na hora de enviar (`recipientCandidates`, em [`packages/server/src/outbox/compose.ts`](../packages/server/src/outbox/compose.ts)). Já `normalizeRecipient` só tira o que não é dígito: ele **não** acrescenta o `55`. Essa parte é sua.

## Depois de conectado: a conexão pode cair

"Conectado" no seu banco não quer dizer conectado na Meta.

### A Meta pode desregistrar o número sozinha

Aconteceu com a gente: a Meta desregistrou um número sem aviso. O sistema mostrou "Conectado" por 20 horas enquanto todos os envios eram recusados com `133010`.

O sinal está no campo `health_status` do número. O erro `141000` aparece ali, e pode aparecer mesmo com o status `CONNECTED`. Esse código não está na lista pública de erros da Meta: nós o vimos na resposta.

```
GET /vXX.0/ID_DO_NUMERO?fields=status,health_status,quality_rating
```

O que fazer:

1. Consulte `health_status` de tempos em tempos e ao receber `133010`.
2. Ao ver `141000` ou `133010`, marque a conexão como caída na sua tela e avise o cliente.
3. Registre o número de novo com o **mesmo PIN** guardado.

> **Da documentação.** Também pode não ter sido a Meta. Num número dividido entre provedores, qualquer um deles pode desregistrá-lo ([modelo novo](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)).

> **Da documentação.** Não ponha o registro numa repetição automática. São no máximo 10 pedidos por número a cada 72 horas. Depois disso a resposta é `133016`, e o número fica 72 horas sem poder ser registrado ([registro](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration)).

Os códigos `138024` e `138025` no `health_status` podem ser ignorados: no nosso caso não impediam nada.

> **Da documentação.** Eles falam de chamada de voz, não de mensagem. No exemplo da própria Meta para um número sem chamada configurada, o `can_send_message` geral vem `BLOCKED` e o de cada nó vem `AVAILABLE`. Decida pelo dos nós, em `entities`, e só trate `errors` como bloqueio quando o nó estiver `BLOCKED` ([saúde do número](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/health-status)).

**O que este kit faz.** Quem lê `health_status` é `assessPhoneNumberHealth`, usada por `getPhoneNumber`, em [`packages/core/src/whatsapp/signup.ts`](../packages/core/src/whatsapp/signup.ts). No servidor de exemplo:

1. Um envio recusado com `133010`, na resposta ou no webhook de status, marca a conexão como `blocked`, com o motivo `phone_not_registered`. Nada mais sai dela, e a tela diz por quê.
2. `POST /connections/:id/check` pergunta a saúde do número à Meta e o registra de novo, com o PIN guardado (`checkConnection`, em [`packages/server/src/connections/check.ts`](../packages/server/src/connections/check.ts)). Na tela é o botão `Register again`. Número em coexistência nunca é registrado. Se a conta também tiver problema de pagamento (`141006` na mesma resposta), o número é registrado e a conexão segue `blocked`, agora com esse motivo. Se a Meta bloquear o número por algo que o kit não conhece, também: o motivo vira `sending_blocked`, e você confere de novo depois. Sem registro a refazer, uma resposta que não diz se o número envia não muda nada.
3. Nada disso acontece sozinho. Não há consulta periódica: enquanto ninguém envia, o exemplo não percebe que o número caiu.

### O cliente pode remover você

O webhook `account_update` avisa.

| `event` | Significado | O que fazer |
|---|---|---|
| `PARTNER_REMOVED` | O cliente removeu o seu app da conta | Desative a conexão. O token morreu |
| `PARTNER_APP_UNINSTALLED` | O cliente desinstalou o seu app ou tirou a autorização dele | O mesmo |
| `ACCOUNT_OFFBOARDED` | A conta saiu da plataforma, ou a coexistência foi desfeita | Desative a conexão |
| `ACCOUNT_DELETED` | A conta foi apagada | Desative a conexão |
| `ACCOUNT_RECONNECTED` | A coexistência voltou | Reative |

O `PARTNER_APP_UNINSTALLED` e o `ACCOUNT_DELETED` vêm da documentação, nós não os vimos chegar ([referência](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update)). Nos dois `PARTNER_*`, a conta do cliente está em `value.waba_info.waba_id`. Nos `ACCOUNT_*`, só em `entry[0].id`.

Sem tratar esses eventos, o seu sistema segue tentando enviar com token morto e recebendo `190`.

No kit, `handleInboxEvent`, em [`packages/server/src/inbox/handlers.ts`](../packages/server/src/inbox/handlers.ts), trata todos, menos o último: marca como `disconnected` todas as conexões daquela WABA e apaga o token e o PIN guardados. O histórico fica. Aviso atrasado não derruba quem já conectou de novo: ele só vale para conexão ativada antes da hora do evento. `ACCOUNT_RECONNECTED` não é tratado: como o token foi apagado, voltar exige conectar de novo.

> **Da documentação.** O mesmo webhook avisa quando a Meta pune a conta. `ACCOUNT_VIOLATION` é a violação, `ACCOUNT_RESTRICTION` diz em `restriction_info` o que ficou proibido e até quando, e `DISABLED_UPDATE` é o banimento, com os detalhes em `ban_info`. O kit guarda esses avisos na `inbox` e não faz nada com eles: a conexão só vira `blocked` quando a Meta recusa um envio ([capítulo 15](15-erros.md)).

### Quando é você quem desconecta

`DELETE /connections/:id` marca a conexão como `disconnected` e apaga o token e o PIN. Antes disso, o servidor tira a assinatura do app na WABA (`DELETE /ID_DA_WABA/subscribed_apps`), mas só se nenhuma outra conexão de WhatsApp ainda ligada usa a mesma WABA: dois números da mesma conta dividem a assinatura. A resposta traz `unsubscribed`, que só é verdadeiro quando a Meta respondeu `success: true`.

## Migrar um número que já está em outro provedor

> **Da documentação.** Não se migra mais número de um provedor para outro ([modelo novo](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)). O cliente passa pelo seu Embedded Signup com o número que já usa e compartilha com você a conta do WhatsApp dele. O número não sai do lugar, as conversas não param, e tirar o provedor antigo é decisão do cliente. Os templates não vêm junto: cada conta de mensagens tem os seus.

Fizemos uma migração antes dessa mudança. O que vivemos, para quem encontrar algo parecido:

- A Meta rejeitou o nome de exibição com a marca do cliente dentro de uma WABA do provedor. O nome precisa ter relação com a empresa dona da WABA. Com a WABA do próprio cliente, isso deixa de ser problema.
- A resposta `migrate_phone_number must be false` aparece quando o parâmetro de migração é enviado num contexto que não é de migração.
- Apagar o número pela lixeira do Gerenciador do WhatsApp funcionou, apesar de a documentação falar em espera de 30 dias em alguns casos. Depois de apagar, esperamos cerca de 3 minutos antes de cadastrar de novo.
- Apagar o número perde nome de exibição aprovado, qualidade, limite de envio e o vínculo com os templates.
- **Templates pertencem à WABA, não ao número.** Mudou de WABA, recrie os templates.

## Limites de quantidade de números

| Situação da empresa | Números por portfólio |
|---|---|
| Não verificada | 2 |
| Verificada | 20 |

Foi o que encontramos na documentação na época. Confira, porque isso muda.

## Próximo passo

Enviar e receber mensagens: [capítulo 09](09-whatsapp-mensagens.md).
