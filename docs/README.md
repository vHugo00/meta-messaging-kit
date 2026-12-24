Português · [English](en/README.md)

# Guia das APIs oficiais de mensagens da Meta

Este guia é para quem vai conectar WhatsApp oficial, Instagram e Messenger no próprio sistema pela primeira vez. Ele conta o caminho inteiro: criar o app, pedir as permissões certas, passar no App Review, receber webhooks sem perder mensagem, enviar sem ser recusado e manter tudo no ar.

O conteúdo vem de um sistema de atendimento em produção, que passou por tudo isso entre maio e dezembro de 2026, com rejeição no App Review, número que ficou mudo, token que venceu e template recusado. O que deu errado está escrito aqui com a causa e a saída.

## Como ler

Três tipos de trecho aparecem no guia. Vale saber a diferença, porque a Meta muda as regras com frequência.

| Trecho | O que significa |
|---|---|
| Texto normal, em primeira pessoa ("no nosso caso", "medimos") | Aconteceu de verdade no sistema de origem. Datas aparecem como mês e ano. |
| Bloco que começa com **Da documentação** | Vem da documentação pública da Meta e não foi provado por nós em produção. Confira na fonte oficial antes de confiar. |
| Frase "este guia não tem o relato dessa etapa" | Passamos pela etapa, mas o detalhe não ficou registrado. Preferimos dizer isso a inventar. |

Prazos, preços e limites citados são os que vimos na data indicada. Nada aqui é promessa de aprovação nem de prazo: quem decide é a Meta.

## Capítulos

| Nº | Capítulo | Para quê |
|---|---|---|
| 01 | [Visão geral e qual API escolher](01-visao-geral.md) | Entender os três canais, a diferença para bibliotecas não oficiais e o tempo que o processo leva |
| 02 | [Criar o app e os produtos](02-criar-o-app.md) | Montar o app no painel, com os campos que a Meta cobra depois |
| 03 | [Verificação da empresa e acesso avançado](03-verificacao-e-acesso-avancado.md) | Saber o que o acesso padrão não deixa fazer |
| 04 | [Virar Provedor de Tecnologia](04-provedor-de-tecnologia.md) | Atender números de clientes na conta deles, e não na sua |
| 05 | [Permissões](05-permissoes.md) | Cada permissão, a chamada que a usa e o que não pedir |
| 06 | [App Review](06-app-review.md) | Textos, vídeo cena a cena, conta de teste, rejeições reais |
| 07 | [Webhooks](07-webhooks.md) | Verificação, assinatura, campos por produto, fila e duplicatas |
| 08 | [WhatsApp: conectar o número](08-whatsapp-conexao.md) | Embedded Signup, registro e PIN, coexistência, migração |
| 09 | [WhatsApp: mensagens, mídia e saúde do número](09-whatsapp-mensagens.md) | Tipos recebidos, envio, status, limites e qualidade |
| 10 | [WhatsApp: templates e preços](10-whatsapp-templates-e-precos.md) | Categorias, análise, erros de template e como ler a cobrança |
| 11 | [Instagram](11-instagram.md) | Conexão pela Página, eventos, envio e limites |
| 12 | [Messenger](12-messenger.md) | Conexão da Página, eventos e envio |
| 13 | [Janela de 24 horas e tags](13-janela-de-24h.md) | Quando dá para responder e o que fazer fora da janela |
| 14 | [Tokens](14-tokens.md) | Tipos, validade de 60 dias, renovação e guarda |
| 15 | [Erros comuns da Graph](15-erros.md) | Tabela de códigos com o significado real e o que fazer |
| 16 | [Conformidade](16-conformidade.md) | Desautorização, exclusão de dados, privacidade e LGPD |
| 17 | [Checklist de produção](17-checklist-de-producao.md) | A lista para conferir antes de ligar para clientes |

## Ordem sugerida

1. Leia o capítulo 01 inteiro antes de abrir o painel da Meta.
2. Faça os capítulos 02 a 04 na ordem. A verificação da empresa demora e não depende de código: comece por ela.
3. Leia o 05 e o 06 juntos, antes de escrever a tela de conexão. O App Review avalia a tela, então ela precisa nascer do jeito que o revisor espera.
4. Os capítulos 07 a 15 acompanham o desenvolvimento.
5. O 16 e o 17 fecham antes de ir a produção.

## Relação com o código do kit

O guia cita os módulos do pacote `core` pelo nome e os exemplos dos pacotes `server` e `web`. Onde uma regra tem um ponto correspondente no código, o capítulo traz o link para o arquivo e o nome da função, num trecho que começa com **O que este kit faz**. O que vem fora desses trechos é relato do sistema de origem ou documentação da Meta, e pode não estar no código de exemplo.

| Módulo do `core` | Arquivo | Capítulo |
|---|---|---|
| `signature` | [`packages/core/src/signature.ts`](../packages/core/src/signature.ts) | 07 |
| `oauth` | [`packages/core/src/oauth.ts`](../packages/core/src/oauth.ts) | 05, 11, 14 |
| `graph` | [`packages/core/src/graph.ts`](../packages/core/src/graph.ts) | 14, 15 |
| `errors` | [`packages/core/src/errors.ts`](../packages/core/src/errors.ts) | 15 |
| `whatsapp` | [`packages/core/src/whatsapp/`](../packages/core/src/whatsapp/index.ts) | 08, 09, 10 |
| `instagram` | [`packages/core/src/instagram.ts`](../packages/core/src/instagram.ts) e [`packages/core/src/pages/`](../packages/core/src/pages/connection.ts) | 11 |
| `messenger` | [`packages/core/src/messenger.ts`](../packages/core/src/messenger.ts) e [`packages/core/src/pages/`](../packages/core/src/pages/connection.ts) | 12 |
| `window` | [`packages/core/src/window.ts`](../packages/core/src/window.ts) | 13 |
| `tokens` | [`packages/core/src/tokens.ts`](../packages/core/src/tokens.ts) | 14 |
| `compliance` | [`packages/core/src/compliance.ts`](../packages/core/src/compliance.ts) | 16 |

Instagram e Messenger dividem o mesmo código, na pasta `pages/`: conexão, envio e leitura do webhook. Os módulos `instagram` e `messenger` só fixam o canal.

Os dois exemplos têm o próprio README, em inglês: [`packages/server/README.md`](../packages/server/README.md) (rotas, tabelas, como rodar) e [`packages/web/README.md`](../packages/web/README.md). O do `core` está em [`packages/core/README.md`](../packages/core/README.md). O que o servidor de exemplo deixa de fora está listado no fim do [capítulo 17](17-checklist-de-producao.md).

## Convenções dos exemplos

- `SEU_APP_ID`, `SEU_APP_SECRET`, `SEU_TOKEN`, `ID_DA_WABA`, `ID_DO_NUMERO`, `ID_DA_PAGINA` e `ID_DA_CONFIGURACAO` são marcadores. Troque pelos seus.
- `5511999999999` é um telefone de exemplo e `exemplo.com.br` é um domínio de exemplo.
- `vXX.0` é a versão da Graph API. No kit ela é uma constante só (`GRAPH_API_VERSION`). No sistema de origem usamos a `v25.0`.
- Token nunca vai na URL nos exemplos: vai no cabeçalho `Authorization: Bearer`. As exceções são as chamadas de troca de código, em que a própria Meta documenta o segredo do app na query, e a `debug_token`, que recebe ali o token conferido. O capítulo 14 explica o cuidado.
