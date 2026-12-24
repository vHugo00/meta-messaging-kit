Português · [English](en/03-verification-and-advanced-access.md)

# 03. Verificação da empresa e acesso avançado

Duas coisas separam um app de testes de um app que atende clientes: a empresa verificada e as permissões em acesso avançado. As duas demoram e nenhuma depende de código. Comece cedo.

## Os dois níveis de acesso

Cada permissão do app tem um nível.

| Nível | Quem consegue usar | Como se obtém |
|---|---|---|
| Acesso padrão | Só pessoas com papel no app (administrador, desenvolvedor, testador) e só ativos da própria empresa | Vem de fábrica |
| Acesso avançado | Qualquer cliente, sobre os ativos dele | App Review aprovado, com a empresa verificada |

Essa diferença explica os três sustos que tivemos.

### Susto 1: tudo funciona, mas só para você

Com acesso padrão, o administrador do app conecta a própria Página e o próprio Instagram sem problema. Um cliente sem papel no app não conecta. Testar com a sua conta não prova a liberação para o cliente.

### Susto 2: o WhatsApp só age na sua própria conta

Com acesso padrão, a Cloud API só alcança ativos da empresa dona do app. Por isso, no começo, todo número de cliente nascia dentro da nossa conta do WhatsApp, com o nosso token, e a Meta cobrava de nós cada disparo do cliente. Não foi escolha de arquitetura: era o que o nível de acesso permitia.

Uma chamada sobre a WABA de outra empresa sem acesso avançado volta com erro de permissão. E criar número por API numa WABA exigia ser provedor: a Graph respondia que a ação requer que a empresa dona do app seja provedora de soluções do WhatsApp.

### Susto 3: o Instagram conectava e o Messenger não

Em agosto de 2026, com o mesmo login, o Instagram conectava e o Messenger voltava "nenhuma Página". A causa estava nos níveis: as permissões do Instagram já estavam em acesso avançado, e as três `pages_*` tinham ficado em acesso padrão, herança de uma análise rejeitada.

## Como conferir o nível de cada permissão

Não confie na memória nem no que o painel parece dizer. Pergunte à Graph com o token do app (`SEU_APP_ID|SEU_APP_SECRET`):

```bash
curl -s "https://graph.facebook.com/vXX.0/SEU_APP_ID/permissions" \
  -H "Authorization: Bearer SEU_APP_ID|SEU_APP_SECRET"
```

A resposta lista cada permissão e o estado dela. Foi assim que confirmamos, em dezembro de 2026, que duas permissões recém-aprovadas estavam mesmo liberadas, antes de avisar qualquer cliente.

> **Da documentação.** O formato exato dessa resposta e os nomes dos estados podem mudar. Olhe a resposta real em vez de programar contra um valor fixo.

## Verificação da empresa

A verificação prova à Meta que o portfólio empresarial é de uma empresa real. Ela é pré-requisito para o acesso avançado das permissões de mensagens e para virar Provedor de Tecnologia.

O que sabemos por experiência:

- Ela aparece no portfólio em `Configurações do negócio` › `Central de segurança`.
- No nosso caso ela já estava concluída em maio de 2026, antes do primeiro envio ao App Review.
- Dá para ler o estado pela Graph, na WABA: `GET /ID_DA_WABA?fields=account_review_status,business_verification_status`. O esperado é a conta aprovada e a empresa verificada.
- Ela muda limites práticos: empresa não verificada só registra 2 números de WhatsApp. Verificada, 20. Vimos isso ao preparar a migração de um cliente com vários números.

Este guia não tem o relato detalhado dessa etapa: quais documentos foram enviados, quantas tentativas e o que travou.

> **Da documentação.** A Meta costuma pedir o nome legal e o endereço como constam no cadastro oficial da empresa, um documento que comprove os dois, e a confirmação de um telefone, e-mail ou domínio da empresa. Divergência entre o nome no documento e o nome no portfólio é causa comum de recusa. Confira a lista atual de documentos aceitos para o Brasil na central de ajuda da Meta antes de enviar.

## A verificação do cliente também conta

No Embedded Signup e na conta compartilhada, a WABA é do cliente. Então valem para ele:

- O limite de 2 números sem verificação.
- A necessidade de forma de pagamento na WABA. Uma WABA sem método de pagamento nem devolve o campo `currency` (capítulo 10).
- O nome de exibição passa por análise da Meta na conta dele.

Coloque isso no texto de preparação da sua tela de conexão: empresa verificada, cartão da empresa à mão e quem vai clicar precisa ser administrador do portfólio.

## Ordem que recomendamos

1. Crie o portfólio e o app (capítulo 02).
2. Envie a verificação da empresa no mesmo dia.
3. Enquanto espera, desenvolva com contas que têm papel no app.
4. Monte a tela de conexão pensando no vídeo (capítulo 06).
5. Envie o App Review só com as permissões que o produto usa de verdade (capítulo 05).

## Próximo passo

Para atender números de WhatsApp de clientes na conta deles: [capítulo 04](04-provedor-de-tecnologia.md).
