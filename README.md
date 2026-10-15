# Gerenciamento adaptativo de tarefas pessoais

Projeto de TCC: sistema que recomenda reorganizações de tarefas com um LLM e exige confirmação explícita para aplicá-las.

## Estado atual

Fase 3: interface React/Vite para tarefas, categorias e preferências, servida pela aplicação Node.js/TypeScript. A API mantém persistência Prisma/PostgreSQL, controle de versão, conflitos de horário e isolamento por usuário. Bun gerencia dependências e comandos; `bun.lock` fixa a instalação. Health checks de PostgreSQL, Redis/Dragonfly e RabbitMQ permanecem disponíveis.

Conforme orientação do usuário, a aplicação utiliza os serviços externos do `.env`, sem Docker Compose. Decisões e evidências estão no [dev.md](dev.md). Consumer, integração llama.cpp e geração de recomendações pertencem às próximas fases. Laya está previsto como extensão posterior no [PLAN.md](PLAN.md).

## Executar

Requisitos: Bun 1.3.14 e Node.js 24 ou 26. O Bun é o gerenciador de pacotes e comandos; os scripts executam a aplicação e os testes em Node.js, preservando a stack do projeto. Histórico validado com Node.js 26.5.0; a Fase 3 foi verificada com Node.js 24.22.0 portátil e Bun 1.4.2.

```sh
bun install --frozen-lockfile
bun run db:migrate
bun run dev
```

Com o `.env` preenchido, a API inicia em `http://127.0.0.1:3000`. O Node carrega o arquivo; variáveis já definidas no ambiente têm precedência. Não substituir o `.env` existente ao atualizar o projeto.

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

`check` gera o Prisma Client e executa TypeScript, ESLint, Prettier, testes unitários e build. Os testes unitários não usam os serviços do `.env`. `infra:check` imprime um diagnóstico seguro e termina com código 1 em caso de falha. `test:integration` usa health checks reais, sockets TCP locais e **um schema PostgreSQL temporário exclusivo** para migrations, CRUD e concorrência; apenas esse schema de teste é removido ao final. Precisa de acesso aos serviços e permissão para criar/remover schemas. Não insere fixtures nas tabelas de tarefas da aplicação.

Comandos individuais: `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run format` e `bun run test`. O formatador exclui AGENTS.md, PLAN.md e o histórico dev.md para preservá-los.

## Arquitetura proposta

Monólito modular Node.js/TypeScript estrito, Fastify e Zod, com Prisma e adaptador `pg` para persistência. Consultas e transações ficam nos repositórios/infraestrutura; serviços aplicam regras de negócio; rotas validam e delegam. O health check PostgreSQL mantém uma conexão diagnóstica curta separada do pool do ORM. React/TypeScript/Vite é compilado e servido pelo mesmo processo Node.js. O futuro consumer RabbitMQ iniciará nesse processo; não haverá worker separado. PostgreSQL, Redis/Dragonfly, RabbitMQ e llama.cpp são infraestrutura externa.

Veja [a proposta técnica](docs/architecture.md), [o modelo de dados](docs/data-model.md) e os [diagramas](docs/diagrams/architecture.mmd).

## Configuração

O `.env` local contém as conexões fornecidas pelo usuário e está coberto pelo `.gitignore`. Para outro ambiente, copiar `.env.example` para `.env` e preencher os valores. Nunca copiar credenciais para documentação ou commits. Não há repositório Git inicializado nesta etapa.

- `DATABASE_URL`: conexão PostgreSQL.
- `DATABASE_SCHEMA`: namespace exclusivo da aplicação, padrão `task_manager`; usado pelo ORM e migrations, prevalecendo sobre um parâmetro schema na URL.
- `REDIS_URL`: conexão Redis compatível com Dragonfly.
- `RABBITMQ_URL`: conexão AMQP, com usuário, senha, host, porta e virtual host. O virtual host inicial assumido é `/` (codificado `%2F`).
- `HOST` e `PORT`: interface e porta HTTP, inicialmente `127.0.0.1:3000`; não são o endereço do RabbitMQ.
- `LOG_LEVEL`: nível de logs estruturados, inicialmente `info`.
- `HEALTH_TIMEOUT_MS`: limite de cada verificação, inicialmente 5000 ms.
- `HEALTH_CACHE_TTL_MS`: validade do diagnóstico em memória, inicialmente 1000 ms; 0 desativa o cache.
- `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`: preencher conforme o llama-server real. Endereço e modelo ainda não foram fornecidos.
- `LLM_TIMEOUT`: milissegundos; `LLM_TEMPERATURE`: parâmetro inicial proposto, ainda não avaliado.

A porta 5672 atende AMQP sem TLS por padrão; 15672 atende administração HTTP. O HTTPS configurado no proxy do painel não configura TLS AMQP automaticamente. Referência: [RabbitMQ Networking](https://www.rabbitmq.com/docs/networking). O host e o virtual host configurados no `.env` foram validados com autenticação nesta fase.

## Próxima fase

Fase 4: conexão funcional RabbitMQ, producer e consumer internos, retry e tratamento de erros. Redis será usado funcionalmente para cache, rate limiting e idempotência nas fases correspondentes; por enquanto existe somente o diagnóstico de conexão. Endereço e modelo llama.cpp continuam pendentes para a Fase 5. A validação da Fase 3 usou configuração fictícia e API simulada local: nesta rodada não foram testados serviços externos nem persistência real através do navegador.
