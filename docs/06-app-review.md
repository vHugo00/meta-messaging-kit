Português · [English](en/06-app-review.md)

# 06. App Review

O App Review é a análise em que uma pessoa da Meta assiste ao seu vídeo, lê as suas notas e decide se cada permissão passa para acesso avançado. É a etapa em que mais perdemos tempo. Este capítulo é o que gostaríamos de ter lido antes do primeiro envio.

## O que aconteceu com a gente

| Quando | O que enviamos | Resultado |
|---|---|---|
| Julho de 2026 | Cinco permissões: as três `pages_*` do Messenger e duas de anúncios | **As cinco rejeitadas**, todas pelo mesmo motivo: Política 1.6, o vídeo não demonstrava a experiência completa |
| Agosto de 2026 | Vídeos regravados e textos reescritos | Pacote refeito do zero (o roteiro está abaixo) |
| Agosto a setembro de 2026 | As duas permissões do WhatsApp, como Provedor de Tecnologia | Aprovadas em pouco mais de 3 semanas |
| Novembro a dezembro de 2026 | `business_management` e `pages_read_engagement` | Aprovadas em cerca de 18 dias |

Um detalhe importante da rejeição de julho: a Meta disse por escrito que o **caso de uso era permitido**. O problema era só o vídeo. Leia o texto da rejeição com calma antes de mexer no produto.

## Os três motivos reais de rejeição

### 1. A tela "Reconectar"

No vídeo rejeitado, aos 22 segundos, a tela da Meta perguntava se queríamos **reconectar** a conta ao app, com um botão `Reconectar`. Isso acontece quando a conta que grava já autorizou o app antes: a Meta mostra um fluxo abreviado, sem a lista de permissões.

O revisor precisa ver a pessoa **concedendo** a permissão. No fluxo abreviado ele não vê. Era literalmente o texto da rejeição.

**Como resolver:** antes de gravar, revogue o app na conta do Facebook que vai aparecer no vídeo (o caminho está no pré-voo, abaixo) e grave em janela anônima.

### 2. As notas prometiam o que o produto não fazia

O texto que escrevemos dizia que o sistema mostrava a lista de Páginas e que a pessoa selecionava uma. O produto, na verdade, pegava a primeira Página da lista e conectava sozinho. Havia até um comentário no código prometendo o seletor para o futuro.

Divergência entre o que o vídeo mostra e o que as notas afirmam é motivo de rejeição por si só.

**Como resolver:** construímos a janela de escolha de Página. O servidor guarda a lista por 15 minutos e a conexão só nasce quando a pessoa clica. Esse clique é a demonstração de `pages_show_list`. Mantivemos o clique obrigatório mesmo quando a pessoa tem uma Página só.

**O que este kit faz.** Os exemplos têm essa janela: o `server` guarda a lista por 15 minutos e o `web` a mostra, com o clique obrigatório também quando há uma Página só ([capítulo 11](11-instagram.md), passo 7). O que o exemplo `web` não tem é caixa de entrada nem tela de templates. Sozinho, ele não serve para gravar as cenas de `pages_messaging`, `instagram_manage_messages` e das duas permissões do WhatsApp.

### 3. O vídeo mostrava o que não devia

Logo no começo da gravação, o preenchimento automático do navegador abriu a lista de contas salvas. Não foi citado na rejeição, mas é o tipo de coisa que não pode ir para um revisor.

**Como resolver:** janela anônima resolve este e o anterior de uma vez.

## O que o revisor quer ver

Para cada permissão, três coisas, na ordem, sem corte:

1. **O login da Meta acontecendo na tela.** E-mail, senha mascarada e, se houver, a verificação em duas etapas resolvida ali.
2. **A tela de consentimento completa**, com as permissões escritas por extenso.
3. **A permissão em uso dentro do seu produto.** Não basta o login: o revisor quer ver o efeito.

O que conta como "em uso":

| Permissão | A cena que prova |
|---|---|
| `pages_show_list` | A sua janela listando as Páginas da pessoa, alguns segundos em quadro, antes do clique |
| `pages_manage_metadata` | O instante logo depois da escolha da Página, quando o servidor assina os webhooks. Como não aparece na tela, diga isso nas notas |
| `pages_messaging` | Uma mensagem chegando na caixa de entrada e a resposta chegando no Messenger, com as duas telas visíveis |
| `instagram_basic` | O nome de usuário da conta do Instagram aparecendo como conectada |
| `instagram_manage_messages` | Um Direct chegando e a resposta chegando no Instagram |
| `whatsapp_business_management` | A conexão do número e a tela de templates |
| `whatsapp_business_messaging` | Mensagem recebida e resposta entregue no WhatsApp |
| `business_management` | A Página de um portfólio empresarial aparecendo na sua lista de escolha |

## Regras de gravação

Aprendemos estas na rejeição e nas regravações.

- **Vídeo contínuo.** Sem corte entre login, consentimento e uso.
- **Barra de endereço visível** o tempo todo.
- **Até 5 minutos** por vídeo. Os nossos ficaram entre 2 e 3 minutos.
- **1080p.** Se gravar duas janelas lado a lado, normalize a exportação para 1920 x 1080.
- **Legendas em inglês queimadas no vídeo** quando a interface não é em inglês. A nossa é em português e continuou em português. A legenda explica cada tela e cada botão ("the user clicks Conectar, which opens Meta's login dialog").
- **A legenda não pode cobrir nada.** Usamos uma tarja preta no rodapé, para a legenda não tampar a barra de endereço nem o campo de digitar.
- **Uma aba só**, em janela anônima.
- **O mesmo vídeo pode ser anexado a mais de uma permissão**, quando mostra todas.

Este guia não tem o registro da ferramenta usada para gravar e legendar.

## Pré-voo: faça na ordem, antes de gravar

1. **Revogue o app na conta do Facebook que vai gravar.** No Facebook: `Configurações e privacidade` › `Configurações` › `Integrações comerciais` › remova o seu app. Sem isso aparece a tela "Reconectar".
2. **Saiba o efeito colateral.** Revogar o app mata os tokens de todas as conexões feitas por aquela conta. As chamadas passam a responder código 190 com subcódigo 460. Não use a conta que sustenta conexões de produção.
3. **Apague a conexão antiga na conta de demonstração do seu sistema.** Se o seu produto já mostra aquela Página como conectada, o vídeo começa pelo fim.
4. **Confira a conta do Facebook que vai gravar:**
   - tem papel no app (administrador, desenvolvedor ou testador), porque o app ainda não tem acesso avançado;
   - é administradora de uma Página real;
   - a Página **não** está num portfólio empresarial do qual essa conta não é membro. Perdemos três tentativas num mesmo dia assim (a lista de Páginas vinha vazia) e gravamos com outra Página.
5. **Prepare a segunda ponta.** Um celular com outra conta, para mandar a mensagem de teste e mostrar a resposta chegando.
6. **Prepare a tela.** Janela anônima, uma aba, resolução certa, notificações do sistema desligadas.
7. **Ensaie uma vez sem gravar.** E reveja o vídeo inteiro antes de enviar: foi assim que achamos o defeito descrito mais abaixo.

## Roteiro cena a cena (Messenger)

Este é o vídeo que regravamos em agosto de 2026, com 2 minutos e 38 segundos, duas janelas lado a lado: à esquerda o Messenger de quem escreve, à direita o nosso sistema.

| Tempo | O que aparece |
|---|---|
| 00:00 | Login no sistema, em janela anônima, com a conta de demonstração |
| 00:10 | Tela de conexões, com os cartões dos canais ainda vazios |
| 00:20 | Clique em conectar o Messenger. O navegador vai para `facebook.com`, com a URL de login visível |
| 00:30 | Login do Facebook na tela: e-mail e senha mascarada. Não é "Reconectar" |
| 00:40 | Verificação em duas etapas do Facebook, resolvida na tela |
| 01:00 | "Continuar como..." |
| 01:10 | Seletor de ativos da Meta: Páginas, com uma marcada |
| 01:20 | Seletor de contas do Instagram |
| 01:28 | **A tela de consentimento com as três permissões escritas**: mostrar a lista das Páginas, gerenciar as conversas da Página no Messenger, gerenciar contas, configurações e webhooks da Página. Era a cena que faltava no vídeo rejeitado |
| 01:40 | Volta ao sistema |
| 01:47 | A janela "Selecionar Página", com o nome, a categoria e o ID da Página |
| 01:52 | Aviso de Página conectada. O cartão passa a mostrar uma conexão |
| 02:10 | A caixa de entrada recebendo o "Oi" enviado pelo Messenger |
| 02:30 | As duas telas: a resposta sai do sistema e chega no Messenger |

### O defeito que o próprio vídeo revelou

Ao rever a gravação, vimos que aos 1:40 a volta do login caía na aba errada do sistema (a de perfil). A janela de escolha de Página só apareceu porque quem gravava clicou na aba de conexões. Um revisor que não clicasse ficaria parado, e concluiria que a conexão falhou.

Corrigimos para a volta do login cair sempre na tela que mostra o resultado. **Reveja o seu vídeo como se fosse o revisor**, sem saber onde clicar.

Outro ponto de julgamento: a tela da Meta mostra o nome de todas as Páginas que a conta administra. Se a sua conta administra Páginas de clientes, elas aparecem. Grave com uma conta que tenha poucos ativos.

## Roteiro para o Instagram e o WhatsApp

Os roteiros abaixo são os que planejamos. Este guia não tem a confirmação de que foram estes, cena a cena, os vídeos aprovados.

**Instagram** (mesmo esqueleto do Messenger):

1. Login no sistema com a conta de demonstração.
2. Tela de conexões › conectar Instagram.
3. Login do Facebook na tela e consentimento completo, marcando a Página que tem a conta do Instagram vinculada.
4. De volta ao sistema, a janela de escolha mostra a conta com o nome de usuário. Selecionar.
5. De outra conta do Instagram, enviar um Direct. Ele aparece na caixa de entrada.
6. Responder pelo sistema. A resposta aparece no Instagram.

**WhatsApp:**

1. Login no sistema com a conta de demonstração.
2. Tela de conexões › conectar WhatsApp oficial.
3. O fluxo de conexão do número até aparecer como conectado.
4. De um celular, enviar mensagem para o número. Ela aparece na caixa de entrada.
5. Responder pelo sistema. A resposta chega no celular.
6. Abrir a tela de templates, criar um template e mostrar o status em análise e depois aprovado.

Se alguma parte roda de servidor para servidor, sem tela de login (por exemplo, um token de usuário de sistema), **declare nas notas**. Senão o revisor procura um login que não existe.

## Como preencher no painel

Caminho que usamos: painel do app › `Casos de uso` › `Personalizar` no caso de uso › aba `Permissões e recursos` › `Ações` › `+ Adicionar à análise do app`.

Para cada permissão adicionada, o painel pede:

| Campo | O que escrever |
|---|---|
| Como o app vai usar a permissão (`How will your app use this permission?`) | Um parágrafo: o que o produto é, qual chamada da Graph usa a permissão e o que **não** faz com ela |
| Instruções passo a passo | Passos numerados, na mesma ordem do vídeo, com o nome do botão como aparece na tela e a tradução entre parênteses |
| Gravação de tela | O vídeo |
| Credenciais de teste | Login e senha da conta de demonstração |

Depois de preencher todas, o envio fica na área de `Análise do app`.

## Textos de exemplo, em inglês

Os textos abaixo seguem os que escrevemos para o pacote de agosto de 2026. Troque `YOUR_PRODUCT` e os nomes de tela pelos seus, e ajuste cada passo ao que o **seu** vídeo mostra.

### `pages_show_list`

Como o app usa:

```text
YOUR_PRODUCT is a customer service inbox for small businesses in Brazil. We use
pages_show_list only to list the Facebook Pages the logged-in user manages
(GET /me/accounts), so they can choose which Page to connect to the shared inbox.
The list is shown once, on the connection screen. We store only the id, the name
and the access token of the Page the user selects. The product UI is in Brazilian
Portuguese; the screencast has English captions for every step.
```

Passo a passo:

```text
1. Log in at https://app.exemplo.com.br with the test credentials provided below.
2. Open "Configurações" (Settings) > "Conexões" (Connections) and, on the
   "Facebook Messenger" card, click "Conectar" (Connect).
3. Complete the Facebook login and grant access to at least one Facebook Page.
4. Back in YOUR_PRODUCT, the "Selecionar Página" (Select Page) dialog lists the
   Pages you manage. This is pages_show_list in use.
5. Select a Page and click "Conectar Página" (Connect Page).
6. From another account, send a Messenger message to that Page. It appears in the
   inbox ("Atendimentos"). Reply from YOUR_PRODUCT and the reply is delivered on
   Messenger.
```

### `pages_messaging`

```text
We send and receive Messenger messages on behalf of the connected Page
(POST /me/messages with the Page access token) so that human agents can answer
customers from the shared inbox. The screencast shows an incoming message
arriving in the inbox and the agent's reply being delivered on Messenger. We only
reply to conversations started by the customer.
```

### `pages_manage_metadata`

```text
Used once, at connection time, to subscribe the selected Page to messaging
webhooks (POST /{page-id}/subscribed_apps), so that incoming messages reach the
inbox. This is a server-side step that runs right after the user selects the Page
in the screencast. Without it no message is received. We do not change any other
Page setting.
```

### As demais

Os próximos são modelos escritos para este guia. Não são os textos de um envio real nosso, então trate como ponto de partida.

`instagram_basic`:

```text
We use instagram_basic to find the Instagram professional account linked to the
Facebook Page the user selects (the instagram_business_account field of
GET /me/accounts) and to show the username of the connected account on the
connection screen. We also read the name and username of the person who sent a
direct message, so the agent knows who they are talking to. We do not read media,
followers or insights.
```

`instagram_manage_messages`:

```text
We send and receive Instagram direct messages on behalf of the connected
professional account (POST /me/messages with the Page access token) so that human
agents can answer customers from the shared inbox. The screencast shows a direct
message arriving in the inbox and the reply being delivered on Instagram.
```

`whatsapp_business_management`:

```text
YOUR_PRODUCT is a Tech Provider. Our customers connect their own WhatsApp Business
Account through Embedded Signup. We use whatsapp_business_management to list the
phone numbers of the customer's account, subscribe our app to its webhooks
(POST /{waba-id}/subscribed_apps), register the phone number and manage message
templates (list, create, delete) on the customer's behalf. The screencast shows
the connection flow and the template screen.
```

`whatsapp_business_messaging`:

```text
We send and receive WhatsApp messages on behalf of our customers
(POST /{phone-number-id}/messages) so that their agents can answer from the shared
inbox. Free-form messages are only sent inside the 24-hour customer service
window; outside it, only approved templates are sent. The screencast shows an
incoming message and the reply being delivered on WhatsApp.
```

`business_management`:

```text
Most of our customers keep their Facebook Page inside a business portfolio. For
those Pages, GET /me/accounts returns an empty list unless the app has
business_management. We use it only to read the Pages owned by, or shared with,
the user's business portfolios (GET /me/businesses, owned_pages, client_pages),
so the Page appears in the selection dialog. We do not create, edit or remove any
business asset.
```

`pages_read_engagement`:

```text
Used only to read the basic fields of the Page the user granted
(GET /{page-id}?fields=id,name,access_token), which is required to obtain the Page
access token when the Page belongs to a business portfolio. We do not read posts,
comments or reactions.
```

### Quando a permissão vem com cadeado

Se você for obrigado a enviar uma permissão que o caso de uso inclui e o produto não usa por inteiro, some ao texto:

```text
This permission is requested because it is bundled with this use case and cannot
be removed. Our product experience is strictly read-only, as shown in the
screencast: nothing in the UI creates or edits these assets.
```

## A conta de teste do revisor

O revisor entra no seu sistema com as credenciais que você informa. Quatro cuidados, todos aprendidos na prática:

1. **Precisa ter o papel de administrador no seu sistema.** No nosso, as telas de conexão são só para administradores. Com um papel menor o revisor nem veria o menu.
2. **Só dados fictícios.** Crie uma empresa de demonstração com conversas e contatos inventados.
3. **Sem verificação em duas etapas que dependa de caixa de e-mail.** O revisor não lê o código que chega por e-mail. Dispense só essa conta, com uma data em que a dispensa vence sozinha.
4. **Limpe depois.** Aprovada a análise, desconecte a Página que ficou na conta de demonstração e confira que a dispensa venceu.

## Checklist antes de enviar

- [ ] O vídeo está anexado em **cada** permissão do envio.
- [ ] O passo a passo escrito espelha o vídeo, um para um.
- [ ] O vídeo mostra o login do Facebook e a tela de consentimento completa, não "Reconectar".
- [ ] O vídeo mostra cada permissão em uso no produto.
- [ ] Legendas em inglês, sem cobrir a barra de endereço.
- [ ] Credenciais de teste preenchidas e testadas em janela anônima.
- [ ] Nenhuma permissão extra adicionada à análise.
- [ ] Campos de webhook assinados só os que o código trata.
- [ ] Declaração de tratamento de dados igual à lista real de fornecedores.
- [ ] O app continua não publicado. Publique depois das aprovações. Exceção: se o vídeo mostra comentário de Página, ele só chega com o app publicado ([capítulo 02](02-criar-o-app.md)).

## Prazos

- Nas rodadas menores, a resposta veio entre 5 e 7 dias.
- A do WhatsApp como Provedor de Tecnologia levou pouco mais de 3 semanas.
- A de novembro levou cerca de 18 dias.

Não há prazo garantido. Uma rejeição custa a rodada inteira mais o tempo de regravar. Vale mais uma semana preparando do que duas esperando de novo.

## Depois da aprovação

1. **Confirme pela Graph**, não pelo e-mail: `GET /SEU_APP_ID/permissions` (capítulo 03).
2. **Ajuste a Configuração do login** para pedir as permissões novas.
3. **Teste com alguém sem papel no app.** Administrador do app testando não prova nada. Depois da aprovação de dezembro, o nosso teste com a conta administradora passou, e ainda faltava ver a conexão de um cliente de verdade.
4. **Atualize os textos de erro do produto.** Tínhamos uma mensagem dizendo que a Meta ainda não tinha liberado um acesso. Depois da aprovação ela deixou de ser verdade.
5. **Publique o app** quando todas as permissões necessárias estiverem aprovadas.

## Próximo passo

Receber eventos sem perder nenhum: [capítulo 07](07-webhooks.md).
