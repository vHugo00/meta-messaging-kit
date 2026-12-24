Português · [English](en/04-tech-provider.md)

# 04. Virar Provedor de Tecnologia

Provedor de Tecnologia (`Tech Provider`) é o nome que a Meta dá ao app que opera o WhatsApp de outras empresas. Se o seu sistema atende só os números da sua própria empresa, pule este capítulo.

## Por que importa

Sem esse estado, o número do seu cliente precisa morar na sua WABA. Com ele, o cliente cria a WABA na conta dele, paga a Meta com o cartão dele e autoriza o seu app numa janela da própria Meta, o Embedded Signup.

O que ganhamos ao virar provedor:

| Antes | Depois |
|---|---|
| A Meta cobrava de nós cada disparo do cliente | A Meta cobra o cliente direto |
| O nome de exibição com a marca do cliente era recusado na nossa conta | O nome é analisado na conta do próprio cliente |
| Adicionar número era manual, no WhatsApp Manager, por alguém da nossa equipe | O cliente faz sozinho no popup |
| Sair dependia de nós liberarmos o número | O número é do cliente |

## O que a Meta exigiu

O painel do app mostra o progresso em duas etapas. No dia da aprovação, em setembro de 2026, a mensagem era de parabéns por ter virado Provedor de Tecnologia, com 2 de 2 etapas concluídas:

1. **Verificação da empresa** (capítulo 03).
2. **App Review** com acesso avançado a duas permissões:

| Permissão | Para que serve no papel de provedor |
|---|---|
| `whatsapp_business_messaging` | Enviar e receber mensagens em nome dos clientes |
| `whatsapp_business_management` | Acessar as WABAs dos clientes: números, templates, assinatura de webhook |

Enviamos a análise como provedor independente, sem parceiro de soluções. Ela foi submetida na terceira semana de agosto de 2026 e aprovada na segunda semana de setembro, pouco mais de 3 semanas depois.

> **Da documentação.** A verificação de acesso, uma etapa à parte, deixou de ser exigida de quem quer virar Provedor de Tecnologia em 03/10/2025 ([mudanças do WhatsApp](https://developers.facebook.com/documentation/business-messaging/whatsapp/changelog)).

Este guia não tem o relato do passo a passo no painel: onde clicar para iniciar e quais formulários aparecem.

O capítulo 06 traz um roteiro de vídeo para essas duas permissões, escrito a partir do que planejamos. Ele está marcado como não confirmado.

## O que muda nas suas obrigações

> **Da documentação.** O cliente que entrou pelo provedor precisa adicionar uma forma de pagamento à conta dele ([cadastro do cliente, passo 6](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider)). Sem ela, a WABA não envia mensagem cobrada. Para conferir: `GET /ID_DA_WABA?fields=primary_funding_id`. Se o campo não vier, falta a forma de pagamento ([contas de mensagens](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/messaging)).

Avise isso na tela de sucesso da conexão. No nosso caso, uma WABA de cliente ficou semanas sem forma de pagamento sem ninguém perceber, e o sinal foi indireto: a Graph não devolvia a moeda da conta.

## O que muda no código

A mudança de modelo pegou quatro pontos do nosso sistema. Vale nascer certo.

1. **Token por conexão, nunca global.** O token de usuário de sistema do provedor não alcança a WABA de um cliente que entrou pelo popup. Envio, templates, saúde do número e leitura de preços usam o token gravado naquela conexão. Tivemos um caminho esquecido que ainda lia o token global e falhava só para cliente novo.
2. **WABA por conexão.** Nada de "a WABA do sistema" em variável de ambiente.
3. **Assinar o app em cada WABA.** `POST /ID_DA_WABA/subscribed_apps` com o token do cliente. Sem isso o número conecta e não recebe nada.
4. **Renovação de token.** Se a Configuração do Embedded Signup gera token de 60 dias, alguém precisa renovar (capítulo 14).

**O que este kit faz.** A parte do servidor do Embedded Signup é a função `completeEmbeddedSignup`, em [`packages/core/src/whatsapp/signup.ts`](../packages/core/src/whatsapp/signup.ts), chamada pela rota `POST /connections/whatsapp/embedded-signup` em [`packages/server/src/routes/connections.ts`](../packages/server/src/routes/connections.ts). Ela assina o app na WABA com `subscribeAppToWaba` e devolve o token daquele cliente, que o servidor grava cifrado na linha da conexão (`saveConnection`, em [`packages/server/src/connections/store.ts`](../packages/server/src/connections/store.ts)). Não existe token global nem WABA em variável de ambiente. Quem abre a janela da Meta no navegador é `runEmbeddedSignup`, em [`packages/web/src/lib/signup.ts`](../packages/web/src/lib/signup.ts). A renovação é `refreshTokens`, em [`packages/server/src/connections/refresh.ts`](../packages/server/src/connections/refresh.ts).

## O plano B: conta compartilhada

Antes de construir o popup, tiramos clientes da nossa WABA por outro caminho, que continua útil quando o Embedded Signup não serve.

1. O cliente cria a conta do WhatsApp na empresa dele: `Configurações do negócio` › `Contas` › `Contas do WhatsApp` › `Adicionar`.
2. O cliente cadastra o cartão no WhatsApp Manager dessa conta, em `Configurações de pagamento`.
3. O cliente abre a conta, vai em `Parceiros` › `Atribuir parceiro`, informa o ID do portfólio do provedor e dá controle total.
4. O provedor libera a conta ao usuário de sistema: `Configurações do negócio` › `Usuários` › `Usuários do sistema` › o usuário › `Atribuir ativos` › `Contas do WhatsApp` › a conta do cliente › controle total.
5. O sistema acha o número listando as contas compartilhadas: `GET /ID_DO_PORTFOLIO/client_whatsapp_business_accounts`, e depois os números de cada uma.

> **Da documentação.** Esses passos são de antes de a WABA virar duas contas ([capítulo 01](01-visao-geral.md)). Hoje o painel tem `WhatsApp accounts` e `Messaging accounts`, e o cliente precisa criar e atribuir a você **as duas**. Com uma só, o envio não funciona ([contas](https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts)).

Dois avisos sobre esse modelo:

- **O token do provedor passa a alcançar todas as contas compartilhadas.** Sem trava, qualquer administrador de qualquer cliente conectaria o número de outra empresa só digitando o telefone. Quem segue por aqui precisa escrever travas por empresa. O kit não implementa esse modelo: ele usa sempre o token do próprio cliente.
- **Conta do tipo "Aplicativo WhatsApp Business" não aceita parceiro.** O botão fica desativado. Para número que vive no app do celular, o caminho é a coexistência (capítulo 08).

A listagem de contas compartilhadas é paginada. Siga a paginação: com um limite fixo de 100, a conta 101 fica invisível.

## Próximo passo

As permissões, uma a uma: [capítulo 05](05-permissoes.md).
