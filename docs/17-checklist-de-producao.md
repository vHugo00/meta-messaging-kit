Português · [English](en/17-production-checklist.md)

# 17. Checklist de produção

Cada item aponta para o capítulo que explica. Os marcados com (vivido) são coisas que quebraram com a gente em produção.

A lista é do que um sistema em produção precisa, não do que o servidor de exemplo entrega. O que o exemplo deixa por fazer está no fim, em [O que o servidor de exemplo ainda não faz](#o-que-o-servidor-de-exemplo-ainda-não-faz).

## App e painel

- [ ] App em modo ao vivo, com ícone, categoria, política de privacidade e termos no ar ([02](02-criar-o-app.md), [16](16-conformidade.md)).
- [ ] Empresa verificada ([03](03-verificacao-e-acesso-avancado.md)).
- [ ] Acesso avançado aprovado em **todas** as permissões que o código usa. Conferido com `GET /SEU_APP_ID/permissions`, não pela tela ([03](03-verificacao-e-acesso-avancado.md)).
- [ ] Nenhuma permissão pedida que o produto não usa ([05](05-permissoes.md)). (vivido)
- [ ] Aprovação como Provedor de Tecnologia, se usa o cadastro incorporado ([04](04-provedor-de-tecnologia.md)).
- [ ] URIs de retorno do OAuth e domínios do SDK cadastrados para produção, sem endereço de teste ([02](02-criar-o-app.md)).
- [ ] Versão da Graph em uma constante só (`GRAPH_API_VERSION`), com lembrete da data em que a versão sai de linha.

## Webhooks

- [ ] Um token de verificação por produto, aleatório, comparado em tempo constante ([07](07-webhooks.md)).
- [ ] Assinatura conferida sobre os bytes crus, em tempo constante, sem plano B ([07](07-webhooks.md)).
- [ ] Sem chave secreta ou token de verificação configurado, o servidor nem sobe. Nunca aceita por falta de configuração.
- [ ] Assinatura inválida responde 401 com corpo vazio.
- [ ] 200 só depois de gravar. Falha de gravação responde 503 com `Retry-After`. (vivido)
- [ ] Chave de idempotência estável: uma por evento, ou uma por lote com todos os IDs ordenados. Nunca a hora atual. (vivido)
- [ ] Evento sem ID estável ainda tem chave (hash dos bytes crus do corpo).
- [ ] Índice único de ID de mensagem **por conta**, não global.
- [ ] Campos assinados no painel conferidos com `GET /SEU_APP_ID/subscriptions`. (vivido)
- [ ] `subscribed_apps` chamado em cada WABA e em cada Página, e a falha dele impede a conexão de ficar ativa. (vivido)
- [ ] Nomes de campo válidos em `subscribed_fields`. (vivido)
- [ ] Status só sobe, e `failed` sobrescreve. Status desconhecido é ignorado.
- [ ] `messages` e `statuses` lidos do mesmo evento. (vivido)
- [ ] Mensagem apagada perde o conteúdo no seu banco, mesmo quando o aviso chega antes dela ([07](07-webhooks.md)).
- [ ] Trabalhador com novas tentativas, estado final de falha e recuperação de item preso.
- [ ] Limite de tamanho do corpo, com resposta 413.

## WhatsApp

- [ ] O SDK carrega quando a tela abre, com limite de tempo, e a tela tem como cancelar quando a janela da Meta não responde ([08](08-whatsapp-conexao.md)).
- [ ] O servidor relista os números com o token novo antes de gravar a conexão ([08](08-whatsapp-conexao.md)).
- [ ] `is_on_biz_app` consultado antes de qualquer `/register`. Número em coexistência nunca é registrado.
- [ ] PIN gerado por conexão e guardado cifrado.
- [ ] `health_status` consultado periodicamente e ao receber `133010`. (vivido)
- [ ] `account_update` tratado: `PARTNER_REMOVED`, `PARTNER_APP_UNINSTALLED`, `ACCOUNT_OFFBOARDED`, `ACCOUNT_DELETED`.
- [ ] Evento de um número que ninguém conectou não cai em outro número da mesma WABA ([07](07-webhooks.md)).
- [ ] Números normalizados: com `55`, e comparação com e sem o nono dígito. (vivido)
- [ ] Tamanho de mídia validado antes do envio ([09](09-whatsapp-mensagens.md)).
- [ ] Download de mídia só de domínios da Meta, com limite de tamanho e sem seguir redirecionamento para endereço privado.
- [ ] Motivo da falha de `statuses[].errors[]` guardado na mensagem.
- [ ] Mensagem `unsupported` aparece na tela como aviso e abre a janela. O envelope de um álbum, não ([09](09-whatsapp-mensagens.md)). (vivido)
- [ ] Categoria dos templates revisada ([10](10-whatsapp-templates-e-precos.md)). (vivido)
- [ ] Sincronização de templates só apaga órfãos com lista completa e não vazia.
- [ ] `131042` para os disparos da conta e avisa o cliente. (vivido)
- [ ] Custo desconhecido aparece como desconhecido, não como zero.
- [ ] Saída de marketing respeitada (botão de parar e `131050`).

## Instagram e Messenger

- [ ] `state` assinado, com valor de uso único, validade e amarrado a quem iniciou ([11](11-instagram.md)).
- [ ] A URL pública de retorno não cria conexão. Quem conclui é uma rota autenticada, para a mesma pessoa que iniciou.
- [ ] Busca de Páginas pelos três caminhos, com a causa da lista vazia separada. (vivido)
- [ ] Erro da Graph nunca vira lista vazia. (vivido)
- [ ] Uma Página ativa em uma conta só.
- [ ] Etapa de escolha da Página quando a pessoa concede mais de uma.
- [ ] Desconexão confere se o outro canal ainda usa a mesma Página, chama `DELETE subscribed_apps` só quando sai o último canal e confere o `success` da resposta.
- [ ] Token de Página no cabeçalho, nunca na URL.
- [ ] Texto do Instagram dividido por bytes. Áudio convertido. (vivido)
- [ ] Todos os anexos lidos, não só o primeiro.
- [ ] Mídia enviada por URL pública ou assinada.

## Janela e erros

- [ ] Relógio da janela pelo `timestamp` da mensagem recebida, e só anda para frente ([13](13-janela-de-24h.md)).
- [ ] A tela impede texto livre com a janela fechada.
- [ ] Erro classificado em passageiro, definitivo ou da conexão antes de qualquer nova tentativa ([15](15-erros.md)). (vivido)
- [ ] Código desconhecido mostra mensagem neutra com o código e o `fbtrace_id`.
- [ ] Resposta que não é JSON tratada.

## Tokens e segredos

- [ ] Tokens cifrados em repouso, com a chave fora do banco ([14](14-tokens.md)).
- [ ] Decifragem que falha lança erro.
- [ ] Validade lida com `debug_token`. `expires_at` em segundos, `0` é "não vence".
- [ ] Renovação diária, que só desativa a conexão nos códigos de token inválido (`190` e `102`). Qualquer outro erro mantém a conexão e tenta de novo. (vivido)
- [ ] `190` marca "precisa reconectar", para a fila e avisa o cliente.
- [ ] `190` numa chamada feita com o token do app (`debug_token`) é segredo errado no servidor: avisa você e não mexe em conexão nenhuma.
- [ ] Nenhum token, chave, assinatura, telefone ou texto de mensagem em log. Mensagens de erro da Meta limpas antes de gravar.
- [ ] A URL das chamadas `oauth/access_token` e `debug_token` nunca é registrada, nem dentro de uma mensagem de erro de rede.
- [ ] Nenhuma mensagem crua de erro devolvida ao navegador. Só código estável e frase escrita por você.
- [ ] Chave secreta do app só no servidor.

## Isolamento entre contas

- [ ] Toda leitura e toda escrita filtradas pela conta dona.
- [ ] Evento de webhook acha a conta pelo ID do ativo (número, WABA, Página) antes de escrever.
- [ ] Atualização que não achou linha é detectada.
- [ ] Teste automatizado que tenta ler e escrever dado de outra conta e espera falha.

## Conformidade

- [ ] Exclusão de dados: a URL de instruções **ou** o retorno automático no ar. Um dos dois é obrigatório ([16](16-conformidade.md)).
- [ ] Retorno de desautorização, se você decidiu ter (é opcional na Meta), validando `signed_request`.
- [ ] Você sabe dizer o que cada retorno faz: a desautorização desliga e mantém o histórico, a exclusão de dados apaga.
- [ ] Prazo de limpeza do evento cru definido e rodando.
- [ ] Jeito de apagar os dados de um contato a pedido.
- [ ] Política de privacidade descreve o que o app faz de verdade.

## Observação

- [ ] Alerta para fila de entrada crescendo e para itens no estado final de falha.
- [ ] Alerta para taxa de erro de envio por conexão.
- [ ] Alerta para conexão que não recebe evento há tempo demais para o padrão dela.
- [ ] Tela, para o cliente, do estado real da conexão: registrada, qualidade, limite, validade do token.
- [ ] Um roteiro de teste de ponta a ponta com número e Página reais antes de cada mudança grande.

## Antes de ligar o primeiro cliente

1. Conecte um número e uma Página seus, em produção.
2. Receba e envie cada tipo de mensagem: texto, imagem, áudio, documento, reação.
3. Deixe a janela fechar e confira a tela e o erro.
4. Derrube o banco por um minuto e confira que nenhuma mensagem se perdeu.
5. Remova o app pela conta da Meta e confira que a tela deixa de mostrar "Conectado".
6. Só então convide o cliente.

## O que o servidor de exemplo ainda não faz

O pacote `server` é um exemplo para ler e adaptar. Estes são os limites conhecidos, ditos sem enfeite. Cada um é trabalho seu antes de pôr um cliente em cima. A lista em inglês, mais curta, está no fim do [`packages/server/README.md`](../packages/server/README.md).

### Envio

- [ ] **O envio é "pelo menos uma vez", não "exatamente uma vez".** A Graph não tem chave de idempotência para envio. Se o processo morre depois de a Meta aceitar a mensagem e antes de o banco confirmar a gravação, o trabalho volta para a fila depois de 5 minutos e a mesma mensagem **é enviada de novo**. A chave `Idempotency-Key` de `POST /messages` protege contra o seu cliente repetir o pedido, não contra essa queda. Decida o que fazer: aceitar a duplicata rara, ou conferir pelo eco antes de reenviar.
- [ ] **Sem controle de ritmo.** A fila reage aos erros de vazão da Meta (`130429`, `131056`), mas não se segura antes.
- [ ] **Comentário só tem resposta privada, uma, em texto.** Não há resposta pública, nem moderação, nem tela. Com `PAGE_COMMENTS`, o `feed` traz também posts e curtidas, que ficam na `inbox` até a limpeza ([12](12-messenger.md)).
- [ ] **Texto longo só é dividido no Instagram e no Messenger.** No WhatsApp, acima de 4.096 caracteres o pedido é recusado.

### Conexão

- [ ] **Quem termina um login de Página é quem tem a chave da API.** O retorno público não conecta nada, mas, sem usuários, também não há como conferir que quem escolhe as Páginas é quem iniciou. Com login, amarre o `state` e a escolha à pessoa ([11](11-instagram.md)).
- [ ] **Uma conta só.** Toda linha tem `account_id`, mas não há como criar outra conta nem trava de "uma Página ativa em uma conta por vez".
- [ ] **A saúde do número só é conferida quando alguém pede.** Um envio recusado bloqueia a conexão, e `POST /connections/:id/check` consulta a Meta e registra o número de novo. Não há consulta periódica: sem envio, o exemplo não percebe que o número caiu ([08](08-whatsapp-conexao.md)).
- [ ] **Ninguém é avisado.** A tela do pacote `web` mostra qual conexão parou e por quê, para quem a abre. Não há alerta nem métrica, e trabalho no estado final de falha é só uma linha no banco.
- [ ] **O envio não leva `messaging_account_id`.** Faz diferença se um cliente compartilhar com você duas contas de mensagens do mesmo número: a Meta pode cobrar da conta errada ou recusar o envio ([01](01-visao-geral.md)).
- [ ] **A coexistência nunca rodou com um chip real.** O cadastro, o pedido de contatos e histórico e a importação seguem a documentação e têm teste contra uma Meta simulada. Teste com um número seu antes de oferecer ([08](08-whatsapp-conexao.md)).
- [ ] **Reação e edição do histórico não são importadas**, e o arquivo de mídia não é baixado: só a referência dele é guardada.

### Contato

- [ ] **Um identificador por conversa.** No WhatsApp a conversa é achada pelo telefone, ou pelo `BSUID` quando o telefone não vem. Quem troca de número, ou passa a esconder o dele, abre outra conversa. O `core` entrega o antes e o depois em `identity_change`, e o exemplo não trata ([09](09-whatsapp-mensagens.md)).

### Acesso e segredos

- [ ] **A chave da API do exemplo vai parar no navegador.** O pacote `web` lê `VITE_API_KEY`, e tudo que começa com `VITE_` entra no pacote de JavaScript, onde qualquer pessoa lê. **Serve só para uso local.** Num produto, o navegador fala com o seu servidor usando a sessão do usuário, e a chave nunca sai do servidor.
- [ ] **Sem usuários, sessões nem papéis.** `API_KEY` é só um substituto da sua camada de acesso.
- [ ] **Sem limite de taxa** nas rotas.

### O que não tem rota

- [ ] **Download de mídia.** Não há rota nem armazenamento. A referência da mídia é gravada como veio e a URL expira. As funções estão no `core` ([09](09-whatsapp-mensagens.md)).
- [ ] **Gestão de templates.** Não há rota para criar, listar, apagar ou sincronizar template, e a atualização de status que chega por webhook é gravada e encerrada sem tratamento. O envio de template existe. As funções de gestão estão em [`packages/core/src/whatsapp/templates.ts`](../packages/core/src/whatsapp/templates.ts) ([10](10-whatsapp-templates-e-precos.md)).
- [ ] **Busca do nome e da foto** de quem escreveu ([11](11-instagram.md), [12](12-messenger.md)).
- [ ] **Apagar os dados de um contato** a pedido, e prazo de limpeza para conversas e mensagens ([16](16-conformidade.md)).

Nenhum item desta lista garante aprovação ou estabilidade. É a lista do que nos custou tempo.
