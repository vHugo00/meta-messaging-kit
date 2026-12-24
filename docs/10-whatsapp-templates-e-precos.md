Português · [English](en/10-whatsapp-templates-and-pricing.md)

# 10. WhatsApp: templates e preços

## O que é um template

Template é uma mensagem com texto fixo e variáveis, aprovada pela Meta antes do uso. É o único jeito de escrever para alguém fora da janela de 24 horas.

Templates pertencem à conta do WhatsApp Business (WABA), não ao número. Todos os números da WABA usam os mesmos.

## Categorias

| Categoria | Para quê | Exemplo |
|---|---|---|
| `MARKETING` | Promoção, novidade, convite, reativação | "Voltamos com 20% de desconto" |
| `UTILITY` | Algo ligado a uma ação que a pessoa já fez | "Seu pedido saiu para entrega" |
| `AUTHENTICATION` | Código de acesso | "Seu código é 123456" |

A categoria define o preço. E é a Meta quem decide: se você cadastra como `UTILITY` um texto que ela lê como promoção, ela muda a categoria. O aviso chega pelo webhook `template_category_update`.

> **Da documentação.** Num template já aprovado, esse webhook costuma chegar duas vezes ([referência](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/template_category_update)). Um dia antes da mudança ele traz `correct_category`, a categoria que vai valer, e `category_update_timestamp`. **Nesse primeiro aviso, `new_category` ainda é a categoria atual.** Depois da mudança ele traz `previous_category` e `new_category`. Quem já foi advertido por errar categoria não recebe o primeiro aviso.

No kit, o primeiro aviso sai em `upcomingCategory` e `upcomingAt`, e `newCategory` só vem preenchido quando a troca já valeu.

No nosso caso, 8 templates que eram de utilidade estavam cadastrados como `MARKETING`, pagando mais caro sem necessidade. Revise a categoria ao criar. Texto de utilidade não tem chamada de venda, cupom nem "aproveite".

## Regras de criação

Encontramos cada uma destas por recusa.

| Regra | Detalhe |
|---|---|
| Nome | Só minúsculas, números e sublinhado: `^[a-z0-9_]+$` |
| Variáveis | Numeradas, `{{1}}`, `{{2}}`, em sequência e sem pular. Com nome, `{{primeiro_nome}}`, o template volta com `INVALID_FORMAT` |
| Corpo | Não pode começar nem terminar com variável |
| Exemplos | Obrigatórios para cada variável (`example`) |
| Cabeçalho de texto | Até 60 caracteres |
| Corpo | Até 1.024 caracteres |
| Rodapé | Até 60 caracteres |
| Botões | Até 10. Texto de cada botão até 40 caracteres |
| Idioma | Código como `pt_BR`. Cada idioma é um template separado com o mesmo nome |

Os limites são os da documentação ([componentes](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components)) e mudam: o do texto do botão era 25 quando montamos a nossa lista. Confira antes de fixar na sua validação.

> **Da documentação.** Variável com nome é aceita quando a criação manda `parameter_format: "named"`, e aí o envio leva `parameter_name` em cada parâmetro ([formatos](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview#parameter-formats)). Não usamos, e o kit só cria e envia template com variável numerada.

Criação:

```
POST /vXX.0/ID_DA_WABA/message_templates
```

```json
{
  "name": "lembrete_consulta",
  "language": "pt_BR",
  "category": "UTILITY",
  "components": [
    {
      "type": "BODY",
      "text": "Olá, {{1}}. Sua consulta é dia {{2}}. Responda para confirmar.",
      "example": { "body_text": [["Maria", "10/03 às 14h"]] }
    }
  ]
}
```

### Cabeçalho com imagem, vídeo ou documento

O exemplo da mídia do cabeçalho não aceita URL. Pede um identificador (`header_handle`) obtido pelo envio retomável da Graph. São duas chamadas.

1. Abrir a sessão:
   ```
   POST /vXX.0/SEU_APP_ID/uploads?file_name=NOME&file_length=BYTES&file_type=MIME
   ```
   Devolve um `id` de sessão, no formato `upload:...`.
2. Enviar os bytes:
   ```
   POST /vXX.0/ID_DA_SESSAO
   Authorization: OAuth TOKEN
   file_offset: 0
   ```
   Devolve `h`, que é o `header_handle`.

Três detalhes que custaram tempo:

- O cabeçalho de autorização aqui é `OAuth TOKEN`, não `Bearer TOKEN`.
- O `id` da sessão vai cru no caminho, com os dois-pontos. Codificar quebra.
- O `header_handle` vale só para o exemplo da análise. **No envio de cada mensagem, a mídia do cabeçalho precisa ser mandada de novo**, por `id` ou `link`, nos parâmetros do componente `header`.

## Análise

| `status` | Significado |
|---|---|
| `PENDING` | Em análise |
| `APPROVED` | Pode usar |
| `REJECTED` | Recusado. O motivo vem em `rejected_reason` |
| `PAUSED` | Pausado pela Meta por qualidade baixa |
| `DISABLED` | Desativado |

No nosso caso a análise levou de minutos a algumas horas. A documentação fala em até 24 horas.

O resultado chega pelo webhook `message_template_status_update`. Se o campo não estiver assinado no painel, você só descobre consultando ([capítulo 07](07-webhooks.md)).

Pegadinha: template aprovado vem com `rejected_reason: "NONE"`. É texto, não é vazio. Não mostre "NONE" como motivo de rejeição.

> **Da documentação.** Um template aprovado ainda pode parar sozinho:
>
> - **Pausa por qualidade** ([regras](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing)): 3 horas na primeira vez, 6 na segunda, desativado na terceira. A pausa acaba sozinha.
> - **Envio segurado** ([ritmo](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pacing)): com template novo ou sem boa avaliação, a Meta entrega uma parte e segura o resto até ver a reação das pessoas. A resposta do envio traz `message_status: "held_for_quality_assessment"`. Se a avaliação for ruim, o que ficou segurado falha depois, no webhook, com `132015`.
> - **Arquivamento** ([regras](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-archival)): 12 meses sem uso arquivam o template, e 28 dias depois ele é apagado. Dá para desarquivar nesse prazo. O aviso é o mesmo webhook de status, com `ARCHIVED`.

## Listar, editar e apagar

```
GET /vXX.0/ID_DA_WABA/message_templates?fields=name,language,status,category,components,rejected_reason,quality_score
```

- A lista é paginada. Siga `paging.next` até o fim.
- O filtro `name` casa por **prefixo**, não por igualdade. Buscar `lembrete` devolve `lembrete_consulta` também. Compare o nome exato no seu código.
- Se você sincroniza a lista com o seu banco e apaga os órfãos, só faça isso com a lista **completa e não vazia**. Uma página que falhou no meio não pode virar "apagar todos".

> **Da documentação.** Editar é `POST /ID_DO_TEMPLATE` com a lista **inteira** de componentes: o que faltar é removido ([gestão](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management)). Só vale para template aprovado, recusado ou pausado. O aprovado não muda de categoria e aceita 1 edição por dia, até 10 em 30 dias. O kit não tem função de editar.

Apagar:

| Chamada | Efeito |
|---|---|
| `DELETE /ID_DA_WABA/message_templates?name=NOME` | Apaga **todos os idiomas** daquele nome |
| `DELETE /ID_DA_WABA/message_templates?hsm_id=ID&name=NOME` | Apaga só aquele idioma |

A Meta guarda o nome depois de apagar: 30 dias, pela documentação, se o template estava aprovado. Recriar com o mesmo nome dá o erro `2388026`. Mude o nome (por exemplo, com um sufixo de versão).

Se o `DELETE` responde `(#100) Need permission on WhatsApp Business Account`, o usuário de sistema dono do token não tem a WABA como ativo atribuído. Não é falta de permissão do app.

## Enviar um template

```json
{
  "messaging_product": "whatsapp",
  "to": "5511999999999",
  "type": "template",
  "template": {
    "name": "lembrete_consulta",
    "language": { "code": "pt_BR" },
    "components": [
      {
        "type": "body",
        "parameters": [
          { "type": "text", "text": "Maria" },
          { "type": "text", "text": "10/03 às 14h" }
        ]
      }
    ]
  }
}
```

- O número de parâmetros precisa bater com o número de variáveis. Senão, `132000`.
- Parâmetro vazio é recusado. Valide antes: um nome em branco no cadastro vira erro de envio.
- Template sem variável: omita `components`. Mandar a lista de parâmetros vazia é recusado.
- Quebra de linha, tabulação e mais de quatro espaços seguidos dentro de um parâmetro são recusados.

Erros de template ficam na faixa `132000` a `132018`. A tabela está no [capítulo 15](15-erros.md).

## Preços

O que vale neste guia é o que medimos na nossa conta. Preço muda por país, por categoria e por data.

> **Da documentação.** A cobrança é por mensagem entregue, e o que é grátis mudou em 1º de outubro de 2026 ([preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)):
>
> | Mensagem | De 1º de julho de 2025 a 30 de setembro de 2026 | Desde 1º de outubro de 2026 |
> |---|---|---|
> | Resposta comum dentro da janela (serviço) | Grátis | Grátis até 1.000 por mês em cada número. A partir daí, cobrada. A sobra não acumula |
> | Template de utilidade dentro da janela | Grátis | Cobrado. Não entra na franquia |
>
> Duas exceções na mensagem de serviço: órgão público e organização sem fins lucrativos, se a Meta aprovar o pedido, seguem sem pagar acima da franquia até 31 de dezembro de 2027; e provedor de IA tem [política própria](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers).
>
> Confira a tabela de preços oficial do seu país e moeda.

### O que medimos

| Item | Valor medido |
|---|---|
| Moeda da conta | Dólar (campo `currency` da WABA) |
| Marketing, Brasil | US$ 0,0625 por mensagem |
| Utilidade e serviço, Brasil | US$ 0,0068 por mensagem |
| Franquia grátis | Cerca de 1.000 por número por mês. Medimos 1.009 num mês |

O que medimos bate com a regra nova: a partir de outubro de 2026, respostas de atendimento e utilidade dentro da janela passaram a aparecer como cobradas depois da franquia. Muito tutorial ainda diz que responder dentro da janela é sempre grátis. Não é mais. Meça na sua conta.

### Ler o custo pela API

```
GET /vXX.0/ID_DA_WABA?fields=pricing_analytics.start(INICIO).end(FIM).granularity(DAILY).dimensions(["PHONE","PRICING_CATEGORY","PRICING_TYPE"])
```

`INICIO` e `FIM` são marcas de tempo em segundos.

| Dimensão | Valores vistos |
|---|---|
| `PRICING_CATEGORY` | `SERVICE`, `UTILITY`, `MARKETING` (e `AUTHENTICATION`) |
| `PRICING_TYPE` | `REGULAR` (cobrada), `FREE_CUSTOMER_SERVICE` (dentro da franquia) |

Pegadinhas:

1. **Não envie `metric_types`.** Numa WABA cobrada pelo parceiro, isso devolve erro `10` com subcódigo `2388184`.
2. **O dia começa às 03:00 UTC**, que é meia-noite em Brasília, o fuso da nossa conta. Pela documentação, o mês da franquia também vira à meia-noite no fuso da conta.
3. **Os números mudam depois.** Releia os últimos 3 dias a cada coleta.
4. **Sem dado, a chave é omitida.** Não vem zero. Trate a ausência.
5. **Custo desconhecido é nulo, nunca zero.** Mostrar "R$ 0,00" quando você não sabe é pior do que mostrar um traço.
6. **WABA sem forma de pagamento não devolve `currency`.**

### O custo por mensagem, no webhook

Os status de entrega trazem um bloco `pricing`, com `type`, `category` e `billable`. Guarde junto da mensagem. É o jeito mais simples de mostrar "esta mensagem foi cobrada como marketing".

> **Da documentação.** `type` diz se a mensagem é cobrada: `regular` sim, `free_customer_service` e `free_entry_point` não. `category` diz a tarifa. Numa mensagem de serviço grátis, `subtype` diz o motivo, e `free_tier` é a franquia do mês. O campo `billable` vai sair numa versão futura da API: decida por `type` e `category` ([status](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status), [preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).

### Quando o pagamento falha

Sem forma de pagamento válida, o envio é aceito e falha depois com `131042`, pelo webhook de status. No nosso caso foram 1.065 recusas em 1 hora e 24 minutos antes de alguém notar, porque a chamada de envio respondia sucesso.

Ao ver `131042`, pare os disparos daquela conta e avise o cliente. Tentar de novo não resolve.

> **Da documentação.** Sem forma de pagamento, a Meta ainda entrega as mensagens de serviço enquanto dura a franquia do mês, e para de entregar quando ela acaba ([preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)).

**O que este kit faz.** Um `131042`, na resposta do envio ou no webhook de status, marca a conexão como `blocked`, com o motivo `payment_issue`. Daí em diante o servidor recusa template e deixa sair resposta comum, para um problema de cartão não deixar sem resposta quem escreveu. A regra é `sendRefusal`, em [`packages/server/src/connections/state.ts`](../packages/server/src/connections/state.ts). Depois que o cliente regulariza, `POST /connections/:id/check` pergunta à Meta e libera: nenhum webhook avisa que o problema acabou.

## Próximo passo

Instagram: [capítulo 11](11-instagram.md).
