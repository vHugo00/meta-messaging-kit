Português · [English](en/02-create-the-app.md)

# 02. Criar o app e os produtos

Um app só atende os três canais. O painel fica em `https://developers.facebook.com/apps`.

Para ver o caminho inteiro de cada canal, com as armadilhas de um teste real, leia o passo a passo no blog: [WhatsApp](https://vhugo.com.br/blog/criar-app-meta-whatsapp/), [Instagram](https://vhugo.com.br/blog/criar-app-meta-instagram/) e [Messenger](https://vhugo.com.br/blog/criar-app-meta-messenger/).

## Antes de criar

Tenha em mãos:

- Um portfólio empresarial (`https://business.facebook.com`) da sua empresa. O app precisa pertencer a ele para a verificação da empresa valer.
- Um domínio com HTTPS válido. Webhook e login exigem certificado válido.
- As páginas públicas de política de privacidade, termos de uso e instruções de exclusão de dados (capítulo 16). O painel pede as URLs e o App Review confere.
- Um ícone do app de 1024 x 1024 pixels.

## Criar o app

> **Da documentação.** O assistente de criação de app muda de cara com frequência (tipos de app, casos de uso). Este guia não descreve as telas do assistente porque não temos o registro delas. Siga o assistente escolhendo o que envolve mensagens de negócio e vincule o app ao portfólio da sua empresa.

O app que usamos terminou com quatro produtos adicionados:

| Produto no painel | Para quê |
|---|---|
| WhatsApp Business Platform | Cloud API e webhooks do WhatsApp |
| Messenger | Mensagens da Página e webhooks do objeto `page` |
| Instagram (Messaging API) | Webhooks do objeto `instagram` |
| Login do Facebook para Empresas (`Facebook Login for Business`) | A tela de autorização e as Configurações que definem as permissões |

## Configurações básicas

Caminho: painel do app › `Configurações` › `Básico`.

| Campo | O que colocar |
|---|---|
| ID do app | Público. Vai no front e nas URLs de login |
| Chave secreta do app (botão `Mostrar`) | Só no servidor. Guarde em variável de ambiente |
| Domínios do app | `exemplo.com.br` e os subdomínios que servem o sistema e a API |
| URL da Política de Privacidade | Página pública |
| URL dos Termos de Serviço | Página pública |
| Instruções de exclusão de dados | Página pública ou URL de retorno (capítulo 16) |
| Ícone do app | 1024 x 1024, PNG |
| Categoria | No nosso caso, a de negócios e Páginas |

O painel também cobra a **Verificação de Uso de Dados**, que aparece como ação pendente. Responda antes do App Review.

## Login do Facebook para Empresas

Este produto é o coração da conexão de Instagram e Messenger, e também do Embedded Signup do WhatsApp.

### Configurações (`Configurations`)

Caminho: `Login do Facebook para Empresas` › `Configurações`.

Uma Configuração é um pacote de permissões e tipos de ativo, com um identificador: o `config_id`. A tela de autorização pede exatamente o que a Configuração diz.

**A regra que mais confunde:** quando o login leva `config_id`, o parâmetro `scope` do seu código é ignorado. As permissões vêm da Configuração do painel. Mudar o código não muda o que o token recebe. A única forma de saber o que chegou ao token é perguntar ao `debug_token` (capítulo 14).

Como organizamos:

| Configuração | Ativos | Permissões |
|---|---|---|
| Mensagens (Instagram e Messenger juntos) | Páginas, com o Instagram vinculado | As da tabela do capítulo 05 para os dois canais |
| Embedded Signup do WhatsApp | Contas do WhatsApp | `whatsapp_business_management`, `whatsapp_business_messaging` |

Uma Configuração só para Instagram e Messenger basta, porque o Instagram passa pela Página.

> **Da documentação.** Para o Embedded Signup a Meta oferece modelos prontos de Configuração. Um deles gera token com validade de 60 dias (`WhatsApp Embedded Signup Configuration With 60 Expiration Token`). O token de integração de negócio não vence por padrão e passa a vencer em 60 dias quando a Configuração pede. Confira qual modelo você escolheu, porque isso decide se você precisa de renovação (capítulo 14).

### Configurações do login

Caminho: `Login do Facebook` › `Configurações`.

| Campo | O que colocar | O que acontece se faltar |
|---|---|---|
| URIs de redirecionamento do OAuth válidos | A URL exata do seu callback, por exemplo `https://api.exemplo.com.br/oauth/pages/callback` (é o caminho que o pacote `server` usa), e o domínio do front se usar o SDK | A Meta recusa o login com erro de URL |
| Domínios permitidos para o SDK JavaScript | `https://app.exemplo.com.br` | O popup do Embedded Signup não abre |
| Login com o SDK JavaScript | Ligado | O popup do Embedded Signup não abre |

No nosso caso o popup do Embedded Signup não abria e o motivo eram estes campos: a lista de domínios do SDK estava vazia e só o domínio da API estava nos URIs, não o do front.

> **Da documentação.** Para o Embedded Signup, a Meta pede ligados, nas configurações de OAuth do cliente: `Client OAuth login`, `Web OAuth login`, `Enforce HTTPS`, `Embedded Browser OAuth Login`, `Use Strict Mode for redirect URIs` e `Login with the JavaScript SDK`. Só domínio com HTTPS é aceito ([implementação](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)).

## Webhooks de cada produto

Cada produto tem a própria tela de webhook, com URL de retorno e token de verificação. Os detalhes estão no capítulo 07. O resumo:

| Produto | Onde configurar | Objeto do webhook |
|---|---|---|
| WhatsApp | `WhatsApp` › `Configuração` | `whatsapp_business_account` |
| Messenger | `Messenger` › `Webhooks`, na parte de Página | `page` |
| Instagram | `Instagram` › `Webhooks` | `instagram` |

Use um token de verificação diferente por produto. Gere cada um com um gerador de bytes aleatórios (32 bytes em hexadecimal servem).

## Variáveis que saem do painel

| Variável | De onde vem | Onde fica |
|---|---|---|
| `SEU_APP_ID` | `Configurações` › `Básico` | Servidor e front |
| `SEU_APP_SECRET` | `Configurações` › `Básico` | Só servidor |
| `ID_DA_CONFIGURACAO` de mensagens | `Login do Facebook para Empresas` › `Configurações` | Servidor |
| `ID_DA_CONFIGURACAO` do Embedded Signup | Idem | Front (é público) |
| Tokens de verificação, um por produto | Você gera | Servidor e painel |
| Versão da Graph | Você escolhe | Constante `GRAPH_API_VERSION` |

**O que este kit faz.** O pacote `server` lê o ambiente com validação e se recusa a subir se faltar ou estiver malformada alguma variável obrigatória. A função é `loadEnv`, em [`packages/server/src/env.ts`](../packages/server/src/env.ts), e a mensagem de erro lista o nome das variáveis, nunca os valores. O modelo comentado é o [`packages/server/.env.example`](../packages/server/.env.example).

| Marcador deste guia | Variável no `server` | Variável no `web` |
|---|---|---|
| `SEU_APP_ID` | `META_APP_ID` | `VITE_META_APP_ID` |
| `SEU_APP_SECRET` | `META_APP_SECRET` | Não existe no navegador |
| `ID_DA_CONFIGURACAO` de mensagens | `META_PAGES_LOGIN_CONFIG_ID` (opcional: sem ela o login pede os escopos direto) | |
| `ID_DA_CONFIGURACAO` do Embedded Signup | | `VITE_WHATSAPP_CONFIG_ID` |
| Tokens de verificação | `WHATSAPP_VERIFY_TOKEN`, `INSTAGRAM_VERIFY_TOKEN`, `MESSENGER_VERIFY_TOKEN` | |
| Versão da Graph | `META_GRAPH_VERSION` (opcional: o padrão é a constante `GRAPH_API_VERSION`, em [`packages/core/src/constants.ts`](../packages/core/src/constants.ts)) | `VITE_GRAPH_VERSION` |

O servidor ainda pede segredos que não saem do painel: `API_KEY`, `OAUTH_STATE_SECRET` (que não pode ser igual à chave secreta do app) e `TOKEN_ENCRYPTION_KEY`.

## Modo de desenvolvimento e modo ao vivo

Enquanto o app não está publicado, só quem tem papel no app (administrador, desenvolvedor, testador) consegue autorizar e receber webhooks. Isso tem quatro efeitos:

1. Dá para desenvolver e gravar o vídeo do App Review sem aprovação nenhuma, usando contas com papel no app. Os papéis ficam em `Funções do app`.
2. **Funcionar com a sua conta não prova nada sobre o cliente.** Administrador do app recebe permissões que um cliente sem papel só recebe com acesso avançado. Vimos isso duas vezes (capítulos 03 e 11).
3. Algumas leituras falham para quem não é testador. Por exemplo, buscar o nome de quem escreveu no Messenger falhava por permissão quando a pessoa não tinha papel no app.
4. **Comentário de Página não chega, nem os do administrador.** Vimos em dezembro de 2026, com uma Página de teste: as mensagens chegavam e o campo `feed` não, sem erro nenhum. A assinatura aparecia certa e o botão `Teste` do painel funcionava. Depois de publicar o app, o comentário seguinte chegou em segundos. Os feitos antes não vieram.

Publicar o app (passar para o modo ao vivo) foi o último passo, depois das aprovações. Num app só de teste dá para publicar antes: com Messenger e Instagram e sem portfólio, o painel só exigiu a URL da política de privacidade, e a mesma tela tira o app do ar. Publicar não substitui o acesso avançado. O WhatsApp traz um número de teste no painel, que serve para validar a chamada à API e o webhook. Em um teste de dezembro de 2026 com esse número, que é dos Estados Unidos, o envio para um celular brasileiro foi aceito pela API e falhou no webhook com `130497` ([capítulo 15](15-erros.md)), inclusive a resposta dentro da janela de 24 horas. O recebimento funcionou.

## Próximo passo

Verificação da empresa e níveis de acesso: [capítulo 03](03-verificacao-e-acesso-avancado.md).
