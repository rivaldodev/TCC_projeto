# Gerenciamento adaptativo de tarefas pessoais

Projeto de TCC: sistema que recomenda reorganizações de tarefas com um LLM e exige confirmação explícita para aplicá-las.

## Estado atual

Fase 5: LlmProvider isolado para llama.cpp, com health check, informação de modelo, saída estruturada validada, timeout, cancelamento e métricas. O transporte RabbitMQ mantém publicação confirmada, consumer interno, retry limitado, fila de falhas e reconexão. A interface React/Vite para tarefas, categorias e preferências é servida pela aplicação TypeScript executada com Bun. A API mantém persistência Prisma/PostgreSQL, controle de versão, conflitos de horário e isolamento por usuário. Bun gerencia dependências e comandos; `bun.lock` fixa a instalação. Health checks de PostgreSQL, Redis/Dragonfly e RabbitMQ permanecem disponíveis.

Conforme orientação do usuário, a aplicação utiliza os serviços externos do `.env`, sem Docker Compose. Decisões e evidências estão no [dev.md](dev.md). O consumer foi implementado e testado; sua ativação para recomendações depende do motor da Fase 6. O provider llama.cpp foi implementado; o motor de recomendações pertence à Fase 6. Consulte [llama.cpp — Fase 5](docs/llm-phase5.md). Consulte [RabbitMQ — Fase 4](docs/rabbitmq-phase4.md). Laya está previsto como extensão posterior no [PLAN.md](PLAN.md).

## Executar

Requisito para os scripts atuais: Bun 1.4.2 ou superior (packageManager fixado em 1.4.2). Por solicitação posterior do usuário, Bun executa a aplicação, testes, Prisma e ferramentas; TypeScript roda nativamente, sem precisar do Node no PATH. Essa mudança de runtime está registrada no dev.md; o histórico das fases anteriores permanece validado com Node.js 24/26. As APIs Node utilizadas continuam no código e há suporte ao runner Node nos subprocessos de teste quando escolhido manualmente.

```sh
bun install --frozen-lockfile
bun run db:migrate
bun run dev
```

Com o `.env` preenchido, a API inicia em `http://127.0.0.1:3000`. O Bun carrega o .env nativamente; variáveis já definidas no ambiente têm precedência. Não substituir o `.env` existente ao atualizar o projeto.

`db:migrate` aplica somente migrations pendentes ao schema `DATABASE_SCHEMA` (padrão `task_manager`). Não executar reset/db push no banco fornecido. O servidor não aplica migrations no bootstrap. `dev` e `build` geram o Prisma Client, que não é versionado.

Para usar a interface, provisione um usuário com `bun run user:create --name "Seu nome" --timezone "America/Fortaleza"` e informe o token retornado na tela de acesso. Se já possui usuário e token, reutilize-os: o comando cria outro usuário a cada execução. O token permanece apenas na memória da página; sair ou recarregar exige novo acesso. Clientes HTTP devem usar o header Authorization. Consulte os exemplos e contratos completos em [docs/api.md](docs/api.md).

Para executar a compilação:

```sh
bun run build
bun run start
```

A interface está disponível em `/`, com filtros, paginação, criação, edição, detalhes, conclusão e exclusão confirmada de tarefas. Preferências e categorias possuem cadastro, edição e exclusão. Os horários usam o fuso do usuário; horários locais ambíguos ou inexistentes são rejeitados. A tela de reorganização informa que a geração está indisponível e não envia nem armazena o texto informado. Consultar os endpoints de saúde:

| Endpoint            | Resultado                                                                              |
| ------------------- | -------------------------------------------------------------------------------------- |
| `GET /health/live`  | HTTP 200: processo ativo, sem consultar infraestrutura                                 |
| `GET /health/ready` | HTTP 200: todos os três serviços acessíveis e autenticados; HTTP 503: falha ou timeout |

Readiness executa `SELECT 1`, `PING` e abertura/fechamento AMQP com o virtual host configurado. Não cria tabelas, filas ou dados. Respostas incluem estado, instante da verificação e latência por serviço; erros são apenas `TIMEOUT` ou `UNAVAILABLE`, sem credenciais ou mensagens brutas de drivers. Requisições concorrentes compartilham uma rodada e o resultado tem cache em memória de 1 segundo. Cada rodada abre conexões curtas e as encerra, inclusive após timeout. Essa estratégia é específica dos health checks; não substitui os pools/conexões funcionais das fases seguintes.

O processo continua disponível se um serviço cair: liveness permanece 200 e readiness indica a falha. SIGINT/SIGTERM iniciam encerramento do servidor com limite de tempo. Readiness nesta fase **não** verifica llama.cpp, migrations, permissão de escrita no banco ou permissão de criação/publicação em filas.

## Verificar

```sh
bun run check
bun run infra:check
bun run test:integration
```

`check` gera o Prisma Client e executa TypeScript, ESLint, Prettier, testes unitários e build. Os testes unitários não usam os serviços do `.env`. `infra:check` imprime um diagnóstico seguro e termina com código 1 em caso de falha. `test:integration` usa health checks reais, sockets TCP locais e **um schema PostgreSQL temporário exclusivo** para migrations, CRUD e concorrência; apenas esse schema de teste é removido ao final. Também executa cenários RabbitMQ em duas filas e duas exchanges temporárias com prefixo exclusivo phase4-test-<UUID>, removidas ao final. Precisa de acesso aos serviços e permissões para esses recursos e para criar/remover schemas. Não insere fixtures nas tabelas de tarefas da aplicação.

Comandos individuais: `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run format` e `bun run test`. O formatador exclui AGENTS.md, PLAN.md e o histórico dev.md para preservá-los.

## Arquitetura proposta

Monólito modular TypeScript estrito, Fastify e Zod, com Prisma e adaptador `pg` para persistência. O runtime dos scripts atuais é Bun, conforme a decisão posterior registrada no dev.md. Consultas e transações ficam nos repositórios/infraestrutura; serviços aplicam regras de negócio; rotas validam e delegam. O health check PostgreSQL mantém uma conexão diagnóstica curta separada do pool do ORM. React/TypeScript/Vite é compilado e servido pelo mesmo processo da aplicação. O build fixa NODE_ENV=production para não herdar development do .env. O transporte e seu consumer RabbitMQ pertencem a esse processo; não existe worker separado. PostgreSQL, Redis/Dragonfly, RabbitMQ e llama.cpp são infraestrutura externa.

Veja [a proposta técnica](docs/architecture.md), [o modelo de dados](docs/data-model.md) e os [diagramas](docs/diagrams/architecture.mmd).

## Configuração

O `.env` local contém as conexões fornecidas pelo usuário e está coberto pelo `.gitignore`. Para outro ambiente, copiar `.env.example` para `.env` e preencher os valores. Nunca copiar credenciais para documentação ou commits. O repositório Git está inicializado; credenciais e artefatos locais permanecem ignorados.

- `DATABASE_URL`: conexão PostgreSQL.
- `DATABASE_SCHEMA`: namespace exclusivo da aplicação, padrão `task_manager`; usado pelo ORM e migrations, prevalecendo sobre um parâmetro schema na URL.
- `REDIS_URL`: conexão Redis compatível com Dragonfly.
- `RABBITMQ_URL`: conexão AMQP, com usuário, senha, host, porta e virtual host. O virtual host inicial assumido é `/` (codificado `%2F`). Configurações do transporte (ativação, prefixo, tentativas e prazos) estão em `.env.example` e [docs/rabbitmq-phase4.md](docs/rabbitmq-phase4.md). O bootstrap declara filas/exchanges duráveis, sem consumir recomendações até existir o handler de negócio.
- `HOST` e `PORT`: interface e porta HTTP, inicialmente `127.0.0.1:3000`; não são o endereço do RabbitMQ.
- `LOG_LEVEL`: nível de logs estruturados, inicialmente `info`.
- `HEALTH_TIMEOUT_MS`: limite de cada verificação, inicialmente 5000 ms.
- `HEALTH_CACHE_TTL_MS`: validade do diagnóstico em memória, inicialmente 1000 ms; 0 desativa o cache.
- `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`: configurar conforme o llama-server real; o modelo deve coincidir com um ID anunciado por `/v1/models`. O diagnóstico rejeita divergências sem escolher outro modelo automaticamente.
- `LLM_TIMEOUT`: prazo HTTP em milissegundos, incluindo o corpo; `LLM_TEMPERATURE`: temperatura configurada, sem avaliação experimental nesta etapa. `LLM_MAX_TOKENS` limita geração e `LLM_MAX_RESPONSE_BYTES` limita a leitura da resposta. Execute `bun run llm:check` para saúde/modelo ou `bun run llm:check --generate` para uma inferência mínima de conectividade, sem dados pessoais.

A porta 5672 atende AMQP sem TLS por padrão; 15672 atende administração HTTP. O HTTPS configurado no proxy do painel não configura TLS AMQP automaticamente. Referência: [RabbitMQ Networking](https://www.rabbitmq.com/docs/networking). O host e o virtual host configurados no `.env` foram validados com autenticação nesta fase.

## Incremento atual da Fase 6

Implementados o RecommendationContextBuilder, o prompt task-recommendation-v1 e o contrato estrutural de propostas. O contexto consulta tarefas por proprietário e intervalo explícito (até 14 dias), aplica limites de dados e seleciona preferências relevantes. O validador semântico e o serviço de geração já estão implementados e testados: a agenda e as preferências atuais são relidas após a inferência antes de aceitar uma proposta. São verificados IDs, versões, horários, prazos, conflitos e restrições estruturadas; texto livre não verificável impede ações. Essas peças ainda não estão conectadas a endpoints ou ao consumer: faltam persistência/outbox e aplicação transacional com confirmação. O modelo previsto antes das migrations está em [docs/data-model-phase6.md](docs/data-model-phase6.md). A reorganização permanece indisponível na interface.

Os horários de preferências usam seletores de horas/minutos em formato de 24 horas, incluindo fim de janela às 24:00; não dependem do formato regional AM/PM do navegador.

## Próxima fase

Fase 6: motor de recomendações, contexto selecionado, prompt de tarefas versionado, schemas, persistência/outbox, interface de decisão e aplicação somente após confirmação. Redis será usado funcionalmente para cache, rate limiting e idempotência nas fases correspondentes; por enquanto existe somente o diagnóstico de conexão. A validação real do provider depende de configuração compatível com o modelo anunciado pelo servidor. A Fase 4 foi validada com RabbitMQ real em namespace temporário e com a suíte de integração existente. A geração de recomendações e sua persistência/outbox continuam previstas para a Fase 6.
