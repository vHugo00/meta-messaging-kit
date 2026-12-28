Português · [English](en/01-overview.md)

# 01. Visão geral e qual API escolher

## O que são os três canais

Os três canais usam a mesma Graph API e o mesmo app da Meta, mas cada um tem conta, identificador e regras próprias.

| Canal | API | Quem é a "conta" | Como o cliente final aparece | Endpoint de envio |
|---|---|---|---|---|
| WhatsApp | WhatsApp Cloud API | Um número de telefone dentro de uma conta do WhatsApp Business (a `WABA`) | Telefone, ou um identificador `BSUID` quando ele esconde o número | `POST /{ID_DO_NUMERO}/messages` |
| Messenger | Messenger Platform | Uma Página do Facebook | `PSID`, um identificador da pessoa válido só para aquela Página | `POST /me/messages` com o token da Página |
| Instagram | Instagram Messaging pela Página | Uma conta profissional do Instagram ligada a uma Página | `IGSID`, um identificador da pessoa válido só para aquela conta | `POST /me/messages` com o token da Página |

Alguns nomes que aparecem no guia inteiro:

- **WABA** (`WhatsApp Business Account`): a conta do WhatsApp Business na Meta. Templates e cobrança são da WABA, não do número.
- **`phone_number_id`**: o identificador do número na API. Não é o telefone. Ele muda quando o número troca de WABA.
- **Portfólio empresarial** (antigo Business Manager): a "empresa" na Meta, dona de Páginas, WABAs e apps.
- **App Secret**: o segredo do app. Assina os webhooks e troca códigos por tokens. Nunca vai para o navegador.

### A WABA virou duas contas

> **Da documentação.** Desde 23 de setembro de 2026 a Meta divide a WABA em duas ([modelo novo](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution)):
>
> - **Conta do WhatsApp** (`WhatsApp account`, ou WAAC): guarda um número e o perfil dele. É sempre da empresa dona do número.
> - **Conta de mensagens** (`Messaging account`): guarda os templates, a forma de pagamento e a assinatura do webhook. Fica com o ID da WABA antiga.
>
> Os IDs, as rotas e os tokens de hoje continuam valendo. Onde este guia diz WABA, leia conta de mensagens.

O que muda para quem constrói, também segundo a documentação:

- **Um número pode ter vários provedores**, cada um com a própria conta de mensagens. Por padrão, todos recebem todas as mensagens dos clientes e podem responder. Quem decide quem atende o quê é a empresa, no painel dela ([roteamento](https://developers.facebook.com/documentation/business-messaging/whatsapp/conversation-routing/overview)).
- **Primeiro semestre de 2027:** uma versão nova da API passa a exigir `messaging_account_id` no envio, quando o seu token alcança mais de uma conta de mensagens no mesmo número.
- **Primeiro semestre de 2028:** a exigência vale em todas as versões, e as rotas que levam o `phone_number_id` passam a levar o ID da conta do WhatsApp.

## API oficial ou biblioteca não oficial

No Brasil é comum conectar o WhatsApp por bibliotecas que imitam o WhatsApp Web, lendo um QR code. Elas não são a API da Meta.

| Ponto | API oficial (Cloud API) | Biblioteca não oficial (QR code) |
|---|---|---|
| Quem pode falar primeiro | Só o cliente abre a conversa. Fora de 24 horas da última mensagem dele, só sai template aprovado | Envia quando quiser |
| Custo por mensagem | A Meta cobra (capítulo 10) | Não há cobrança da Meta |
| Celular | Não depende de aparelho ligado. Com coexistência, o app continua funcionando junto | Depende da sessão do aparelho |
| Histórico | Não existe endpoint para reler mensagens: perdeu o webhook, perdeu a mensagem | Varia |
| Aprovação | Verificação da empresa e App Review | Nenhuma |
| Estabilidade e risco | Contrato com a Meta, com regras claras | Sem contrato. Fere os termos do WhatsApp e o número pode ser banido |
| Recursos | Templates, botões, selo, métricas de qualidade, vários atendentes sem aparelho | O que o app comum faz |

Três consequências práticas, que vale dizer ao cliente antes de migrar:

1. **Time reativo quase não sente a janela de 24 horas.** Suporte responde quem escreveu. Para prospecção ativa a regra muda o jogo, porque cada abordagem vira template pago.
2. **A API oficial recusa mais envios, e isso não é instabilidade.** Texto livre fora da janela de 24 horas falha sempre, porque é a regra. Quem vem de uma biblioteca não oficial estranha: avise antes e trate isso na tela (capítulo 13).
3. **Sair do app tem custo.** Sem coexistência, o número deixa de existir no aplicativo do celular e o cliente perde o histórico daquele aparelho.

Este kit cobre só as APIs oficiais.

## Coexistência em uma frase

Coexistência é o número funcionar ao mesmo tempo no app WhatsApp Business do celular e na Cloud API. A equipe continua respondendo pelo telefone e o seu sistema enxerga tudo. Tem limites próprios e um prazo de 24 horas para pedir o histórico. Está no capítulo 08.

## Instagram: pela Página ou pelo Instagram Login

A Meta oferece dois caminhos para mensagens do Instagram.

| Caminho | Login | Token | Host | Permissões |
|---|---|---|---|---|
| Pela Página do Facebook (o deste kit) | Login do Facebook para Empresas | Token da Página | `graph.facebook.com` | `instagram_basic`, `instagram_manage_messages` e as `pages_*` |
| Instagram Login | Login do próprio Instagram | Token da conta do Instagram | `graph.instagram.com` | `instagram_business_basic`, `instagram_business_manage_messages` |

Usamos o caminho pela Página porque ele divide tudo com o Messenger: o mesmo login, o mesmo token, o mesmo endpoint de envio e quase o mesmo webhook. Um fluxo de conexão atende os dois canais.

O preço é exigir que a conta do Instagram seja profissional e esteja ligada a uma Página que a pessoa administra. Quem não tem Página não conecta.

> **Da documentação.** A Meta hoje destaca o Instagram Login, que dispensa a Página. Nós não o avaliamos nem o usamos em produção, e este kit não o cobre. Se o seu público tem Instagram sem Página do Facebook, leia a documentação desse caminho antes de decidir.

**O que o painel diz.** Em dezembro de 2026, na tela do caso de uso do Instagram, o caminho pelo login do Facebook aparece com o aviso de que ainda funciona, mas está obsoleto. O recomendado ali é o "login unificado", que exige portfólio empresarial e é o único que recebe novidades. Não vimos data para o fim do caminho pela Página, que é o deste kit. Confira o aviso no seu painel antes de começar um projeto novo.

## WhatsApp: onde o número do cliente vai morar

Esta é a decisão que mais custa caro se for tomada tarde.

| Modelo | Como funciona | O que acontece |
|---|---|---|
| Número na sua WABA | Você adiciona o número do cliente na conta do WhatsApp da sua empresa, com um token seu | A Meta cobra você por tudo o que o cliente dispara. A Meta recusa o nome de exibição com a marca do cliente numa conta que é sua. O cliente depende de você para sair |
| Número na WABA do cliente, com Embedded Signup | O cliente cria a WABA dele numa janela da Meta aberta de dentro do seu sistema, e autoriza o seu app | A Meta cobra o cliente no cartão dele. O número é dele. Exige ser Provedor de Tecnologia (capítulo 04) |
| Conta compartilhada (plano B) | O cliente cria a WABA e a compartilha com o seu portfólio como parceiro | Funciona sem a janela da Meta. O seu token alcança todas as contas compartilhadas, então o isolamento entre clientes passa a depender só do seu código |

Começamos pelo primeiro modelo, não por escolha: com acesso padrão, a Cloud API só age sobre ativos da própria empresa. Durou alguns meses e gerou as três dores da tabela. Depois de virar Provedor de Tecnologia, tirar os números de lá deu trabalho (capítulo 08, seção de migração).

Se você vai atender mais de uma empresa, planeje o segundo modelo desde o início.

## Quanto tempo leva

Estes foram os nossos prazos. Sirva-se deles como ordem de grandeza.

| Etapa | No nosso caso |
|---|---|
| Auditoria de permissões e configuração do painel | Maio de 2026 |
| Primeiro envio ao App Review (Messenger e outras) | Rejeitado em julho de 2026 |
| Regravação dos vídeos e novo pacote | Agosto de 2026 |
| App Review do WhatsApp como Provedor de Tecnologia | Enviado na terceira semana de agosto, aprovado na segunda semana de setembro de 2026 |
| Embedded Signup construído | Outubro de 2026 |
| Permissões extras para Página de portfólio empresarial | Enviadas em meados de novembro, aprovadas no começo de dezembro de 2026 |

Cada rodada de análise levou de 5 dias a pouco mais de 3 semanas. O que mais atrasou não foi a Meta: foi enviar errado e ter de voltar.

## O que este kit não cobre

- Agentes de IA, automações, funil de vendas e cobrança de planos.
- API de Conversões e API de Marketing (anúncios).
- Qualquer biblioteca não oficial do WhatsApp.
- Chamadas de voz, catálogo, pagamentos e WhatsApp Flows. O leitor do webhook entende um pedido de catálogo e a resposta de um Flow, mas o kit não envia nenhum dos dois.
- Grupos do WhatsApp.

## Próximo passo

Crie o app e os produtos: [capítulo 02](02-criar-o-app.md).
