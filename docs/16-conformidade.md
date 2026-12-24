Português · [English](en/16-compliance.md)

# 16. Conformidade

Aviso: este capítulo não é orientação jurídica. Ele mostra o que a Meta exige do app e os pontos da LGPD que tocam uma integração de mensagens. Seguir o que está aqui não garante adequação à lei. Consulte um profissional para o seu caso.

Outra honestidade: esta é a parte do guia com menos relato próprio. O que está abaixo sobre desautorização e exclusão de dados vem da documentação da Meta e é o que o kit implementa, não uma história de produção.

Por isso este capítulo separa três coisas com cuidado: o que a Meta **exige**, o que é **opcional**, e o que o código do kit faz de fato. Nada aqui é desativado ou apagado "automaticamente" a não ser o que está escrito, com o nome da rota.

## O que a Meta pede no painel

Em `Configurações do app` › `Básico`:

| Campo | Para quê |
|---|---|
| URL da política de privacidade | Obrigatória para o modo ao vivo e para o App Review |
| URL dos termos de serviço | Pedida no cadastro como Provedor de Tecnologia |
| Exclusão de dados do usuário | Obrigatório informar **uma** das duas: uma URL com instruções de como pedir a exclusão, **ou** uma URL de retorno chamada pela Meta |
| Ícone, categoria e contato do app | Aparecem na janela de login |

Nas configurações do Login do Facebook, existe também a URL de retorno de desautorização. Ela é **opcional**: o campo pode ficar vazio.

Resumo do que é obrigatório:

| Item | Na Meta | No kit |
|---|---|---|
| Retorno de desautorização | Opcional | Implementado |
| Exclusão de dados | Obrigatório ter um caminho. O retorno automático é opcional, porque a URL de instruções o substitui | Retorno automático implementado |

O kit implementa os dois retornos porque o caminho automático é melhor para quem pede. Você pode publicar sem nenhum deles, usando só a URL de instruções.

O revisor abre a política de privacidade. Ela precisa estar no ar, sem login, no mesmo domínio do produto, e dizer o que o app faz com os dados que as permissões liberam.

## Política de privacidade: o que precisa constar

Uma lista mínima, tirada do que a Meta confere e do que a LGPD pede. Adapte ao seu caso.

1. Quem é o responsável e como falar com ele.
2. Que dados você recebe pela Meta: nome, identificador ou telefone de quem escreve, conteúdo das mensagens, mídias, dados da Página ou do número conectado.
3. Para que usa: exibir e responder conversas em nome da empresa que conectou.
4. Com quem compartilha: provedores de hospedagem, por exemplo.
5. Por quanto tempo guarda.
6. Como alguém pede a exclusão dos dados.
7. Que você não vende os dados e não os usa para outra finalidade.

Se a sua política diz uma coisa e o seu vídeo do App Review mostra outra, a rejeição vem por aí.

## Desautorização

> **Da documentação.** Quando alguém remove o seu app nas configurações do Facebook, a Meta faz um `POST` na URL de desautorização com um campo `signed_request`.

O que fazer ao receber:

1. Validar o `signed_request` (abaixo).
2. Achar as conexões criadas por aquele usuário (`user_id`).
3. Desativar e apagar os tokens.
4. Responder 200.

O token já morreu do lado da Meta. Esse aviso serve para o seu sistema parar de mostrar "Conectado".

O retorno é opcional. Sem ele, o seu sistema descobre do jeito lento: no primeiro envio ou na primeira renovação, quando a Meta responder `190` ([capítulo 14](14-tokens.md)).

**O que este kit faz, exatamente.** A rota é `POST /compliance/deauthorize`, em [`packages/server/src/routes/compliance.ts`](../packages/server/src/routes/compliance.ts):

1. Valida o `signed_request`. Se não confere, responde 400 e não toca em nada.
2. Acha as conexões cuja coluna `authorized_by_user_id` é o `user_id` do pedido.
3. Nessas conexões: muda o status para `revoked`, com o motivo `deauthorized`, e apaga o token e o PIN guardados.
4. Apaga as escolhas de Página que aquela pessoa deixou pela metade, com os tokens que havia nelas ([capítulo 11](11-instagram.md), passo 7).
5. Responde 200 com a quantidade de conexões revogadas.

O aviso pode chegar depois de a mesma pessoa ter entrado de novo. Por isso só conta para o que existia na hora da remoção (`issued_at`, dentro do `signed_request`): uma conexão ativada depois disso fica como está. A exclusão de dados não faz essa distinção: apaga tudo daquela pessoa.

O que ela **não** faz:

- **Não apaga histórico.** Conversas, mensagens e eventos continuam no banco. Quem apaga é só a exclusão de dados, abaixo.
- Não chama a Meta. A assinatura da Página (`subscribed_apps`) não é retirada, até porque o token já não vale.
- Não avisa ninguém. A mudança aparece no status da conexão em `GET /connections`.
- Não conte com ela para o WhatsApp. O token do cadastro incorporado é do portfólio do cliente, não de uma pessoa, e a documentação não diz que a Meta chama este retorno para ele. O servidor guarda o usuário que o `debug_token` informar, também no WhatsApp, e se o pedido vier com ele a conexão é encontrada. Só não planeje em cima disso.

No WhatsApp, quem avisa é o webhook `account_update`, com `PARTNER_REMOVED` ou `PARTNER_APP_UNINSTALLED` ([capítulo 08](08-whatsapp-conexao.md)). O primeiro nós tratamos em produção. No kit, o tratador marca as conexões daquela WABA como `disconnected` e apaga o token, também sem tocar no histórico.

## Exclusão de dados

> **Da documentação.** Quando alguém pede a exclusão dos dados pelo Facebook, a Meta faz um `POST` na URL de retorno com `signed_request`. A sua resposta precisa ser um JSON com uma URL de acompanhamento e um código de confirmação:
>
> ```json
> { "url": "https://app.exemplo.com.br/exclusao/ABC123", "confirmation_code": "ABC123" }
> ```

O que fazer:

1. Validar o `signed_request`.
2. Registrar o pedido com um código de confirmação aleatório.
3. Apagar ou anonimizar o que pertence àquele usuário da Meta: tokens, conexões e dados de perfil.
4. Responder com a URL e o código.
5. A URL de acompanhamento mostra o estado do pedido, sem login e sem expor dado pessoal.

Atenção a quem é o "usuário" aqui. Esse retorno fala da pessoa que **fez login com o Facebook** no seu sistema, ou seja, quem conectou a Página. Não fala do consumidor que mandou mensagem para a empresa. O pedido de exclusão de um consumidor chega por outro caminho: ele pede à empresa, e a empresa precisa de um jeito de apagar aquele contato no seu sistema.

A alternativa mais simples, também aceita pela Meta: uma URL com instruções de como pedir a exclusão. Ela **substitui** o retorno automático: com a URL de instruções cadastrada, você não precisa da rota. Serve para começar. O retorno automático é melhor.

**O que este kit faz, exatamente.** A rota é `POST /compliance/data-deletion`, no mesmo arquivo:

1. Valida o `signed_request`. Se não confere, responde 400.
2. Numa transação só, **apaga** as conexões cuja coluna `authorized_by_user_id` é o `user_id` do pedido. Com elas vai tudo o que depende delas no banco: conversas, mensagens, eventos da `inbox` e envios da `outbox`. As raias dessas conversas em `queue_lanes` e as escolhas de Página pela metade também são apagadas. Se a transação esbarrar num trabalhador que segura as mesmas linhas, ela é refeita (`retryOnDeadlock`, em [`packages/server/src/db.ts`](../packages/server/src/db.ts)).
3. Grava uma linha em `deletion_requests` com o código de confirmação, o estado `completed` e a quantidade de conexões apagadas. Essa linha não guarda quem pediu.
4. Responde com a URL de acompanhamento e o código, no formato que a Meta espera (`buildDataDeletionResponse`).

A URL de acompanhamento é `GET /compliance/data-deletion/:code`. Ela é pública e devolve um JSON com o código, o estado e as datas, sem dado pessoal. É JSON, não uma página: se você quer algo legível para a pessoa, escreva a página.

A diferença entre os dois retornos, numa linha: **a desautorização mantém o histórico e só desliga a conexão. Só a exclusão de dados apaga.**

Os limites dessa rota:

- A exclusão é imediata e na própria requisição. Não há fila, prazo nem estado intermediário.
- Vale o mesmo recorte da desautorização: não conte com ela para achar uma conexão de WhatsApp.
- Ela não chama a Meta e não retira a assinatura da Página.
- Recibos parados em `pending_statuses` não são apagados aqui. Eles só têm o ID da mensagem e o status, e somem sozinhos depois de um dia, ou de 8 quando avisam de uma exclusão.
- Apagar os dados de **um contato** (o consumidor que escreveu para a empresa) não está implementado.

## Validar o `signed_request`

> **Da documentação.** O `signed_request` são duas partes separadas por ponto: `assinatura.conteudo`, as duas em base64 para URL.

1. Separe no ponto.
2. Decodifique a assinatura (base64 para URL, sem preenchimento).
3. Calcule o HMAC-SHA256 da **segunda parte, como veio**, com a chave secreta do app.
4. Compare em tempo constante.
5. Só então decodifique o conteúdo e leia `user_id` e `algorithm`.
6. Recuse se `algorithm` não for `HMAC-SHA256`.

Sem essa validação, qualquer pessoa na internet pode chamar a sua URL e apagar a conexão de um cliente.

**O que este kit faz.** A validação é `parseSignedRequest`, em [`packages/core/src/compliance.ts`](../packages/core/src/compliance.ts), que segue os seis passos acima e ainda aceita um limite de idade do pedido (`maxAgeSeconds`, desligado por padrão, e o servidor de exemplo não o liga). No mesmo arquivo: `signedRequestFromForm` tira o campo do corpo do formulário, `generateConfirmationCode` gera o código e `buildDataDeletionResponse` monta a resposta, recusando URL que não seja `https`. As rotas estão em `complianceRoutes`, em [`packages/server/src/routes/compliance.ts`](../packages/server/src/routes/compliance.ts), e não pedem a chave da API: a credencial é o próprio `signed_request`.

## Declaração de tratamento de dados

No App Review, a Meta pergunta como o app trata os dados: quem são os operadores, em que países os dados ficam e se há pedido de autoridade pública. Há também a verificação anual de uso de dados (`Data Use Checkup`), em que você reconfirma que usa cada permissão.

Responda com o que é verdade hoje. Permissão que você declarou e não usa é a que a Meta retira.

## LGPD, em linhas gerais

Sem prometer adequação, os pontos que tocam esta integração:

| Ponto | Na prática |
|---|---|
| Papéis | A empresa que atende os clientes costuma ser a controladora. Você, que fornece o sistema, costuma ser o operador. Isso pede um contrato que diga isso |
| Finalidade | Use as mensagens para o atendimento. Reusar para outra coisa (treinar modelo, vender lista) pede outra base legal |
| Minimização | Não guarde o que não usa. O evento cru do webhook tem mais dado do que a tela mostra |
| Retenção | Defina prazo para o evento cru, para a mídia e para a conversa. "Para sempre" não é prazo |
| Direitos do titular | A empresa precisa conseguir achar, exportar e apagar os dados de um contato |
| Segurança | Tokens cifrados, acesso por conta, nada de dado pessoal em log |
| Incidente | Tenha um jeito de saber quais contas foram afetadas |
| Dados sensíveis | Saúde, por exemplo, tem regra mais dura. Atendimento de clínica por mensagem cai aqui |
| Transferência internacional | Os dados passam pela Meta, fora do Brasil. Diga isso na política |

Do lado do código, o que o kit faz para ajudar:

- Toda escrita leva o identificador da conta dona, e as leituras da API são filtradas por ele.
- O evento do webhook fica numa tabela separada (`inbox`), com limpeza: eventos já processados são apagados depois de `INBOX_RETENTION_DAYS` (30 por padrão), pela função `housekeeping`, em [`packages/server/src/connections/refresh.ts`](../packages/server/src/connections/refresh.ts). Eventos no estado final de falha não são apagados, para você poder olhar.
- O conteúdo de uma mensagem apagada some na hora de `messages` e, se foi enviada pela API, também da `outbox`. O evento original continua na `inbox` até essa limpeza.
- Tokens cifrados com chave fora do banco.
- Logs sem corpo de mensagem, sem telefone e sem token.

Conversas e mensagens **não** têm prazo de limpeza no exemplo. Ficam até alguém apagar.

O que o kit **não** faz por você: contrato, política, registro das operações, prazo de retenção certo para o seu negócio e resposta a titular.

## Consentimento para mensagens ativas

No WhatsApp, a política da Meta pede que a pessoa tenha aceitado receber mensagens da empresa antes de um template de marketing. Isso é independente da LGPD e os dois valem ao mesmo tempo.

Guarde, por contato, quando e como o aceite foi dado. E respeite a saída: o botão "Parar promoções" e o erro `131050` dizem que a pessoa saiu ([capítulo 09](09-whatsapp-mensagens.md)).

## Próximo passo

O checklist de produção: [capítulo 17](17-checklist-de-producao.md).
