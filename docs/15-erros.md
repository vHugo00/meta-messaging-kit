Português · [English](en/15-errors.md)

# 15. Erros comuns da Graph

## Como ler um erro

A resposta de erro tem este formato:

```json
{
  "error": {
    "message": "(#131030) Recipient phone number not in allowed list",
    "type": "OAuthException",
    "code": 131030,
    "error_subcode": 0,
    "error_data": { "details": "..." },
    "error_user_title": "...",
    "error_user_msg": "...",
    "fbtrace_id": "..."
  }
}
```

Regras que aprendemos:

1. **O texto útil costuma estar em `error_user_msg` ou em `error_data.details`**, não em `message`. O `message` muitas vezes é só "Invalid parameter".
2. **A chave para interpretar é canal, operação, `code` e `error_subcode` juntos.** O código `10` é permissão no WhatsApp e, quase sempre, janela fechada no Instagram e no Messenger. O `133015` muda de sentido conforme a operação. O `100` é genérico: só o subcódigo diz o que foi.
3. **Código desconhecido: não invente explicação.** Mostre uma mensagem neutra, com o código e o `fbtrace_id` para o suporte. Traduzir no palpite já nos fez dar a orientação errada ao cliente.
4. **A resposta pode não ser JSON.** Em instabilidade, a Meta ou um intermediário devolvem HTML. Trate a falha de parse como erro passageiro.
5. **Guarde o `fbtrace_id`.** É o que o suporte da Meta pede.
6. **No WhatsApp, muita falha de envio não vem na chamada.** Vem depois, no webhook, em `statuses[].errors[]` ([capítulo 09](09-whatsapp-mensagens.md)).
7. **Limpe antes de gravar.** A mensagem de erro pode repetir um token ou um código ([capítulo 14](14-tokens.md)).

**O que este kit faz.** A classificação é a função `classifyMetaError`, sobre a tabela `META_ERROR_CATALOGUE`, em [`packages/core/src/errors.ts`](../packages/core/src/errors.ts). Ela recebe o erro e o contexto (canal e operação) e devolve um motivo estável, uma frase escrita por nós e uma de cinco ações:

| Ação | O que a fila de saída do `server` faz |
|---|---|
| `retry` | Tenta de novo com intervalo crescente |
| `retry_later` | Tenta de novo, esperando pelo menos 15 minutos |
| `fail` | Marca a mensagem como falha e não repete |
| `suspend` | Marca a mensagem como falha e a conexão como `blocked`: o problema é da conta que envia, e a próxima mensagem falharia igual |
| `reauthorize` | Marca a mensagem como falha e a conexão como `needs_reauth` |

Quem liga a classificação à fila é `classifySendFailure`, em [`packages/server/src/outbox/sender.ts`](../packages/server/src/outbox/sender.ts). O erro tipado, com `code`, `subcode`, `fbtraceId` e os textos da Meta já limpos, é a classe `GraphApiError`, em [`packages/core/src/graph.ts`](../packages/core/src/graph.ts). Timeout e falha de rede viram `GraphNetworkError`, e resposta 5xx ou resposta de sucesso que não é JSON saem marcadas como passageiras (`isTransient`).

Duas diferenças entre o kit e as tabelas deste capítulo, que contam o que fizemos em produção:

- **Código desconhecido é tentado de novo** até acabar o número de tentativas. A escolha foi não perder mensagem por ignorância. A explicação mostrada continua neutra.
- **Problema de pagamento não cala o atendimento.** Com `131042`, ou `141006` na saúde do número, o kit segura os templates e deixa sair resposta comum, porque a Meta ainda a entrega enquanto dura a franquia do mês ([capítulo 10](10-whatsapp-templates-e-precos.md)).

Uma conexão `blocked` não volta sozinha. Alguém resolve a causa e chama `POST /connections/:id/check`, que pergunta à Meta (`checkConnection`, em [`packages/server/src/connections/check.ts`](../packages/server/src/connections/check.ts)). A mesma recusa vale quando chega pelo webhook de status, que é como o `131042` costuma vir.

## Três classes de erro

| Classe | O que fazer | Exemplos |
|---|---|---|
| Passageiro | Tentar de novo com intervalo crescente | `130429`, 5xx, falha de rede, resposta que não é JSON |
| Definitivo da mensagem | Marcar a mensagem como falha. Não repetir | `131047`, `131026`, erros de template, formato de mídia |
| Da conexão | Parar a fila daquela conexão e avisar o cliente | `190`, `102`, `133010`, `131042`, `131031`, `368` |

O erro mais caro que cometemos foi tratar definitivo como passageiro: uma mensagem com formato de áudio recusado ficou 17 horas sendo repetida.

## WhatsApp: envio

| Código | Significado real | O que fazer |
|---|---|---|
| `131047` | Passaram mais de 24 horas desde a última mensagem da pessoa | Enviar um template. Não repetir |
| `131026` | A mensagem não pôde ser entregue: número sem WhatsApp, versão antiga do app ou a pessoa não aceitou os termos | Definitivo. Conferir o número |
| `131030` | Número de teste: o destinatário não está na lista permitida | Adicionar o número na lista do painel, ou usar um número de produção |
| `131042` | Problema de pagamento na conta | Parar a fila. O cliente precisa regularizar a forma de pagamento |
| `131049` | A Meta decidiu não entregar este template de marketing para esta pessoa agora | Não insistir. Esperar pelo menos 24 horas |
| `131050` | A pessoa pediu para não receber marketing | Definitivo para marketing. Marcar o contato |
| `131051` | Tipo de mensagem não suportado | Na entrada, mostrar aviso, menos no álbum ([capítulo 09](09-whatsapp-mensagens.md)). Na saída, corrigir o tipo |
| `131060` | Só na entrada: a mensagem da pessoa não pôde ser lida. Esperado na coexistência, na primeira mensagem de alguém | Mostrar aviso e conferir no celular ([capítulo 09](09-whatsapp-mensagens.md)) |
| `131053` | Falha no envio da mídia: tamanho, formato ou download | Conferir limites. Só repetir se a causa foi download |
| `131056` | Muitas mensagens para o mesmo destinatário em pouco tempo | Esperar pelo menos 15 minutos para esse par |
| `130429` | Vazão acima do limite do número | Diminuir o ritmo e repetir com intervalo |
| `130472` | O número do destinatário está num experimento da Meta e não vai receber | Não é erro seu. Pode tentar em outro momento |
| `133010` | O número não está registrado na Cloud API | Registrar de novo com o mesmo PIN ([capítulo 08](08-whatsapp-conexao.md)) |
| `100`, subcódigo `33` (HTTP 400) | O objeto não existe ou o token não o alcança | Conferir o ID e a que conta o token pertence |
| `#100` no envio | Parâmetro inválido. Inclui enviar para o próprio número | Ler `error_data.details` |
| `10` | O app não tem a permissão para essa chamada | Conferir acesso avançado e ativos do token |
| `200` | Falta permissão. Vimos ao tentar alcançar a WABA de outra empresa sem acesso avançado | Conferir o nível de acesso ([capítulo 03](03-verificacao-e-acesso-avancado.md)) |

> **Da documentação.** Estes o kit também trata, e nós não os vimos acontecer ([códigos de erro](https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes/)):
>
> | Código | Significado | O que fazer |
> |---|---|---|
> | `0` | A API não conseguiu autenticar | Tratar como token morto |
> | `33` | O número que envia foi apagado | Parar a fila |
> | `130403` | A própria empresa bloqueou essa pessoa no WhatsApp | Não insistir. Desbloquear para voltar a escrever |
> | `130497` | A conta não pode enviar para o país do destinatário. Cita o Brasil: compare o país do endereço do portfólio com o do cliente | Não insistir com esse número |
> | `131005` | Permissão não concedida ou retirada | Conferir as permissões do token |
> | `131031` | Conta restrita ou desativada por política. Também aparece quando um dado não confere, como o PIN | Parar a fila. Ver o motivo na conta |
> | `131037` | O número que envia precisa de um nome de exibição aprovado. Acontece com os números `555` que a Meta oferece no cadastro | Parar a fila até o nome ser aprovado |
> | `131045` | Problema no registro do número | Registrar de novo |
> | `131048` | Número segurado por bloqueios ou denúncias de spam | Conferir a qualidade antes de voltar a disparar |
> | `131057` | Conta em manutenção, às vezes por aumento de vazão | Esperar |
> | `131062` | A mensagem não pode ir para um `BSUID`. É o caso do template de autenticação ([capítulo 09](09-whatsapp-mensagens.md)) | Enviar para o telefone |
> | `131063` | A empresa desligou os templates de marketing da Cloud API nessa conta | Religar essa opção na conta, ou enviar pela API de mensagens de marketing |
> | `131064` | Conta limitada por classificar template na categoria errada. A restrição sai sozinha | Rever as categorias. Não insistir |
> | `131066` | A partir de março de 2027: template de marketing não entregue por causa da qualidade ou do preço máximo dele. Hoje esses casos vêm como `131049` | Melhorar o template. Não insistir |

## WhatsApp: templates

| Código | Significado real | O que fazer |
|---|---|---|
| `132000` | Número de parâmetros diferente do número de variáveis | Corrigir o envio |
| `132001` | O template não existe com esse nome e idioma, ou não está aprovado | Conferir nome, `pt_BR` e status |
| `132005` | Com as variáveis preenchidas, o texto passou do limite | Encurtar o valor |
| `132007` | O conteúdo violou política | Rever o texto |
| `132012` | Formato de parâmetro errado (tipo, ou mídia ausente no cabeçalho) | Corrigir o componente |
| `132015` | Template pausado por qualidade baixa | Editar para melhorar o texto e usar de novo depois de aprovado |
| `132016` | Template desativado para sempre, depois de pausado vezes demais | Criar outro, com conteúdo diferente |
| `132018` | Problema nos parâmetros do template | Ler `error_data.details` e corrigir |
| `2388026` | Já existe ou existiu um template com esse nome e categoria | Usar outro nome |
| `2388024` | Já existe um template com esse nome nesse idioma (da documentação) | Usar outro nome, ou editar o que existe |
| `10`, subcódigo `2388184` | Custo não disponível para conta cobrada pelo parceiro | Tirar `metric_types` da consulta ([capítulo 10](10-whatsapp-templates-e-precos.md)) |

Os significados de `132001` a `132018` são os da documentação. Tratamos a faixa inteira como "erro de template, definitivo": repetir não resolve nenhum deles.

## WhatsApp: conexão e número

| Código | Significado real | O que fazer |
|---|---|---|
| `133005` | O PIN informado não é o PIN do número | Usar o PIN guardado. Sem ele, o cliente redefine no painel |
| `133008` | PIN errado vezes demais (da documentação) | Esperar o tempo que vem em `error_data.details` |
| `133016` | O número foi registrado 10 vezes em 72 horas (da documentação) | Parar. A Meta recusa o registro pelas 72 horas seguintes |
| `133015` | Depende da operação. No registro logo depois do código por SMS: cedo demais | Esperar alguns minutos e repetir |
| `141000` | Aparece em `health_status`: o número foi desregistrado. Não está na lista pública da Meta | Registrar de novo. Avisar o cliente |
| `141006` | Aparece em `health_status`: a forma de pagamento da conta tem problema. Também não está na lista pública | O mesmo do `131042` |
| `136024`, subcódigo `2388091` | Número inacessível ao pedir o código. No nosso caso, o número foi digitado sem o `55` e o DDD virou código de outro país | Normalizar o número antes |
| `136025` | Nome de exibição fora das diretrizes | Ajustar o nome |
| `136026` | O código por SMS expirou | Pedir outro |
| `2388001`, `2388103` | O número está em uso no app do WhatsApp | Coexistência, ou apagar a conta no app |
| `100`, subcódigo `2388362` | Verificação do nome de exibição já em andamento | Esperar. No nosso caso, ficou travado por mais de uma semana |
| `2388386` | Limite de números da conta atingido | Verificar a empresa ou pedir aumento |
| `200000`, subcódigo `3095008` | O número não pertence a essa conta | Conferir a WABA |
| `2593109` | O cliente não compartilhou o histórico na coexistência | Seguir sem histórico |
| `migrate_phone_number must be false` | Parâmetro de migração enviado fora de uma migração | Tirar o parâmetro |
| `138024`, `138025` | Avisos em `health_status` que, no nosso caso, não impediam nada | Ignorar |

## Instagram e Messenger

| Código | Significado real | O que fazer |
|---|---|---|
| `10` | Fora da janela de 24 horas, ou falta de permissão. Ler o subcódigo e a mensagem | Definitivo. Não repetir |
| `100`, subcódigo `2534038` | Texto acima de 1.000 bytes (Instagram) | Dividir o texto |
| `100`, subcódigo `2534080` | Formato de áudio não aceito (Instagram) | Converter. Definitivo |
| `551` | A pessoa não pode receber mensagens agora | Definitivo para essa mensagem |
| `2018047` | A Meta não conseguiu baixar a mídia da URL | Conferir se a URL é pública e não expirou |
| `2018007` | Tipo de mídia não aceito | Converter |
| `10900` | O comentário já teve a sua resposta privada | Definitivo ([capítulo 12](12-messenger.md)) |
| `10903` | A Meta não aceita resposta privada a esse comentário, por exemplo o de uma Página | Definitivo |
| `100`, subcódigo `1893060` | O comentário não existe | Definitivo |
| `200` | Falta permissão ou função de mensagens na Página | Reconectar com um administrador |
| "Application does not have the capability" | Chamada no endpoint errado (`/ID_DO_INSTAGRAM/messages`) ou sem acesso avançado | Usar `/me/messages` com o token da Página |

> **Da documentação.** Só o subcódigo separa a janela fechada de um problema da conta ([códigos de erro](https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes)). O catálogo do kit classifica todos estes:
>
> | Código | Significado | O que fazer |
> |---|---|---|
> | `10`, subcódigos `2534022` (Instagram) e `2018278` (Messenger) | Fora da janela de 24 horas | Definitivo. Não repetir |
> | `10`, subcódigo `1893063` | O envio da Página está restrito por um tempo, por causa das mensagens dela | Parar a fila. O `page_status` da Página diz até quando ([capítulo 12](12-messenger.md)) |
> | `100`, subcódigo `2534029` | A empresa está impedida de enviar no Instagram | Parar a fila. Resolver a violação de política |
> | `10`, subcódigo `2018300` (Messenger), e `100`, subcódigo `2534037` (Instagram) | Outro app está com a conversa, por exemplo o agente de IA da Meta | Não repetir. Esperar a conversa voltar ([capítulo 12](12-messenger.md)) |
> | `10`, subcódigo `2534077`, e `100`, subcódigo `2534013` | A Página não está ligada à conta do Instagram, ou falta a verificação em duas etapas | O cliente confere o vínculo |
> | `200`, subcódigo `2534041` | O dono da conta do Instagram desligou o acesso às mensagens | O cliente religa a opção ([capítulo 11](11-instagram.md)) |
> | `10`, subcódigo `2018108`, e `200`, subcódigo `1545041` | A pessoa não pode receber mensagens agora | Definitivo para essa mensagem |
> | `100`, subcódigos `2018001` (Messenger) e `2534014` (Instagram) | A Meta não achou ninguém com esse ID | Conferir se o ID é daquela Página ou conta |
> | `100`, subcódigos `2018008`, `2018109` e `2018294` | A Meta não baixou o arquivo, ele passa do tamanho, ou o vídeo demorou ou está corrompido | Conferir a URL e o arquivo |

## Token (todos os canais)

| Código | Significado real | O que fazer |
|---|---|---|
| `190` (HTTP 401) | Token inválido ou vencido | Marcar "precisa reconectar". Parar a fila |
| `190`, subcódigo `460` | A pessoa trocou a senha. App removido é o `458` ([capítulo 14](14-tokens.md)) | Reconectar |
| `102` | A sessão de login por trás do token acabou | Reconectar |
| `4`, `17`, `32`, `613` | Limite de taxa do app, do usuário ou da Página | Esperar e repetir com intervalo |
| `1`, `2` | Erro interno ou serviço indisponível | Passageiro |
| `368` | A conta foi bloqueada temporariamente por política | Parar. Ler o aviso no painel |

A linha dos limites de taxa e as de `102`, `1`, `2` e `368` são da documentação. Não as vimos em produção.

## Cadastro incorporado

Estes não vêm da Graph, vêm da janela do cadastro ([capítulo 08](08-whatsapp-conexao.md)).

| Sinal | Significado | O que fazer |
|---|---|---|
| Evento `CANCEL` com `current_step` | O cliente fechou a janela naquela etapa | Guardar a etapa. Oferecer ajuda |
| Evento `ERROR` | A janela falhou | Guardar a mensagem e mostrar ao suporte |
| O SDK nunca responde | Bloqueador de anúncio ou CSP | Limite de tempo próprio e aviso |
| O retorno do `FB.login` nunca vem | O navegador barrou a janela, e o SDK não avisa | Botão de cancelar sempre visível. Abrir a janela direto do clique |
| Os IDs chegam e o código não | A pessoa fechou no X da última tela | Pedir para abrir de novo e concluir no botão |
| Troca do código falha | Código vencido (vale 5 minutos) ou `redirect_uri` enviado sem dever | Trocar na hora, sem `redirect_uri` |

## Como mostrar erro para o cliente

O que funcionou para nós:

1. Uma frase que diz o que aconteceu, em português, sem código.
2. Uma frase que diz o que fazer.
3. O código e a referência (`fbtrace_id`) em letra pequena, para o suporte.

E o que não funcionou: mostrar o `message` da Meta em inglês, ou uma frase genérica igual para todos os erros. O cliente não sabe se o problema é dele, seu ou da Meta.

## Próximo passo

Conformidade: [capítulo 16](16-conformidade.md).
