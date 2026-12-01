# Gerenciamento adaptativo de tarefas pessoais

Projeto de TCC: sistema que recomenda reorganizações de tarefas com um LLM e exige confirmação explícita para aplicá-las.

## Estado atual

Fases 0–9 e 11 concluídas, e Fase 10 (LAYA) encerrada com conclusão negativa (DEC-057), sem integração no código. Em 23/11/2026, a pedido do autor, foi aberta a Fase 12 (DEC-060): contas com usuário e senha, hobbies no perfil e prompt v4, com a EXP-002. O estado de cada critério está no [dev.md](dev.md).

- **Funcionalidade:** CRUD de tarefas, categorias e preferências com conflitos de horário e isolamento por usuário; fluxo de recomendação assíncrono (PostgreSQL/outbox → RabbitMQ → consumer interno → llama.cpp → validação estrutural e semântica → decisão explícita do usuário). Nenhuma tarefa muda sem confirmação.
- **Histórico científico:** cada tentativa de geração fica em `LlmInteraction`; `bun run history:export` exporta solicitação, tentativas, recomendação e decisão.
- **Contas:** cadastro e login por usuário e senha, sessões com expiração e perfil com hobbies.
- **Planejar dia ou semana (DEC-063):** sem tarefas cadastradas, o usuário pede sugestões para hoje, amanhã ou os próximos 7 dias. O sistema calcula blocos livres de 1 hora, o modelo escolhe entre eles (prompt `task-plan-v1`, gramática `plan-decoding-v1`) usando categorias, preferências, hobbies e um texto opcional que orienta só o conteúdo, e as tarefas só são criadas para os itens que o usuário confirmar.
- **Experimentos:** EXP-001 (prompt v3; 11 cenários × 5 repetições) e EXP-002 (prompt v4 com perfil fixo; `--prompt v4`), com avaliação humana cega e relatório gerado a partir dos dados persistidos (ver [Reproduzir os experimentos](#reproduzir-os-experimentos)).

Em desenvolvimento, a aplicação utiliza os serviços externos do `.env`, sem Docker Compose. Para implantação no Coolify existe `docker-compose.yml`, por solicitação do usuário (ver [Implantar no Coolify](#implantar-no-coolify)). Decisões e evidências estão no [dev.md](dev.md).

## Executar

Requisito para os scripts atuais: Bun 1.4.2 ou superior (packageManager fixado em 1.4.2). Por solicitação posterior do usuário, Bun executa a aplicação, testes, Prisma e ferramentas; TypeScript roda nativamente, sem precisar do Node no PATH. Essa mudança de runtime está registrada no dev.md; o histórico das fases anteriores permanece validado com Node.js 24/26. As APIs Node utilizadas continuam no código e há suporte ao runner Node nos subprocessos de teste quando escolhido manualmente.

```sh
bun install --frozen-lockfile
bun run db:migrate
bun run dev
```

Com o `.env` preenchido, a API inicia em `http://127.0.0.1:3000`. O Bun carrega o .env nativamente; variáveis já definidas no ambiente têm precedência. Não substituir o `.env` existente ao atualizar o projeto.

`db:migrate` aplica somente migrations pendentes ao schema `DATABASE_SCHEMA` (padrão `task_manager`). Não executar reset/db push no banco fornecido. O servidor não aplica migrations no bootstrap. `dev` e `build` geram o Prisma Client, que não é versionado.

Para usar a interface, crie uma conta na tela inicial (nome, usuário, senha, fuso e, se quiser, hobbies) e entre com usuário e senha (DEC-060). O login devolve um token de sessão com validade de `SESSION_TTL_HOURS` horas, guardado apenas na memória da página; sair encerra a sessão no servidor, e recarregar exige novo acesso. Tentativas de login e cadastro são limitadas no Redis por usuário e por IP (`AUTH_RATE_*`). Os hobbies podem ser editados em **Perfil** e são enviados ao modelo apenas como critério para escolher entre horários válidos. Desde o prompt `task-recommendation-v5` (DEC-061), o sistema calcula esses horários, passando cada início possível pelo próprio validador, e o modelo só escolhe entre eles; a resposta continua sendo validada antes de qualquer decisão. Para scripts e testes, `bun run user:create --name "Seu nome" --timezone "America/Fortaleza"` continua provisionando um token individual, aceito pela API mas não mais pela tela. Clientes HTTP devem usar o header Authorization. Consulte os exemplos e contratos completos em [docs/api.md](docs/api.md).

Para executar a compilação:

```sh
bun run build
bun run start
```

A interface está disponível em `/`, com filtros, paginação, criação, edição, detalhes, conclusão e exclusão confirmada de tarefas. Preferências e categorias possuem cadastro, edição e exclusão. Os horários usam o fuso do usuário; horários locais ambíguos ou inexistentes são rejeitados. A tela de reorganização solicita recomendações, acompanha o processamento e exige confirmação explícita para aplicar; texto livre é enviado como contexto, com aviso de que não pode ser validado como restrição formal. Consultar os endpoints de saúde:

| Endpoint            | Resultado                                                                              |
| ------------------- | -------------------------------------------------------------------------------------- |
| `GET /health/live`  | HTTP 200: processo ativo, sem consultar infraestrutura                                 |
| `GET /health/ready` | HTTP 200: todos os três serviços acessíveis e autenticados; HTTP 503: falha ou timeout |

Readiness executa `SELECT 1`, `PING` e abertura/fechamento AMQP com o virtual host configurado. Não cria tabelas, filas ou dados. Respostas incluem estado, instante da verificação e latência por serviço; erros são apenas `TIMEOUT` ou `UNAVAILABLE`, sem credenciais ou mensagens brutas de drivers. Requisições concorrentes compartilham uma rodada e o resultado tem cache em memória de 1 segundo. Cada rodada abre conexões curtas e as encerra, inclusive após timeout. Essa estratégia é específica dos health checks; não substitui os pools/conexões funcionais das fases seguintes.

O processo continua disponível se um serviço cair: liveness permanece 200 e readiness indica a falha. SIGINT/SIGTERM iniciam encerramento do servidor com limite de tempo. Readiness nesta fase **não** verifica llama.cpp, migrations, permissão de escrita no banco ou permissão de criação/publicação em filas.

## Implantar no Coolify

Esta branch (`feat/s21-ultra`, DEC-064) adapta a implantação para o Coolify de um Samsung Galaxy S21 Ultra (ARM64, 8 núcleos, 16 GB de RAM). A branch `main` mantém a implantação no servidor x86-64, com o Gemma 4 26B A4B no próprio Compose.

`docker-compose.yml` define um serviço na rede externa `coolify`, sem portas publicadas no host:

| Serviço   | Função                                                                   | Endereço interno      |
| --------- | ------------------------------------------------------------------------ | --------------------- |
| `app_tcc` | Aplicação (API, frontend compilado, publicador e consumer), `Dockerfile` | `http://app_tcc:3000` |

PostgreSQL, Redis (Dragonfly) e RabbitMQ continuam externos ao Compose: são recursos criados no Coolify do aparelho. `DATABASE_URL`, `REDIS_URL` e `RABBITMQ_URL` são obrigatórias e devem ser preenchidas nas variáveis do recurso com os endereços internos desses serviços. As demais variáveis têm os padrões do `.env.example`, exceto `LLM_TIMEOUT`, que usa o teto aceito (600000) até que a latência no aparelho seja observada. O domínio público é atribuído ao serviço `app_tcc`, porta 3000.

### llama.cpp fora do Coolify

Por solicitação do usuário, o `llama-server` com o Gemma 4 não é gerenciado pelo Coolify: roda como container próprio no aparelho, na rede `coolify`, com o alias `gemma4_tcc`. Assim uma reimplantação da aplicação não reinicia nem recarrega o modelo. A aplicação o alcança em `LLM_BASE_URL=http://gemma4_tcc:8080` (padrão do Compose), sem passar pelo proxy HTTPS.

```sh
docker run -d --name gemma4_tcc --restart unless-stopped --init \
  --network coolify --network-alias gemma4_tcc \
  -e LLAMA_CACHE=/models -v gemma4-models:/models \
  ghcr.io/ggml-org/llama.cpp:server \
  --hf-repo ggml-org/gemma-4-E2B-it-GGUF:Q4_0 --alias gemma4 \
  --host 0.0.0.0 --port 8080 --threads 4 --threads-batch 8 \
  --ctx-size 16384 --parallel 1 --reasoning off --no-mmproj
```

A imagem oficial é multi-arquitetura; o binário compilado no host da `main` é x86-64 e não executa no aparelho. O Exynos 2100 tem 4 núcleos de desempenho, daí `--threads 4`. Os pesos são baixados no primeiro início para o volume `gemma4-models`, e o projetor de visão não é carregado. Para trocar de modelo, recrie o container com outro `--hf-repo`.

### Primeira implantação

O container não aplica migrations no bootstrap. Como o banco desta implantação nasce vazio, execute `bun run db:migrate` no terminal do container `app_tcc` antes do primeiro uso. A verificação operacional ponta a ponta (`bun run recommendation:check`) também roda nesse terminal, pois só ele alcança `gemma4_tcc`; ela cria e remove um schema temporário e filas próprias, sem tocar nos dados da aplicação.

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
- `RABBITMQ_URL`: conexão AMQP, com usuário, senha, host, porta e virtual host. O virtual host inicial assumido é `/` (codificado `%2F`). Configurações do transporte (ativação, prefixo, tentativas e prazos) estão em `.env.example` e [docs/rabbitmq-phase4.md](docs/rabbitmq-phase4.md). O bootstrap declara filas/exchanges duráveis e ativa o consumer interno de recomendações (passo 6.12).
- `HOST` e `PORT`: interface e porta HTTP, inicialmente `127.0.0.1:3000`; não são o endereço do RabbitMQ.
- `LOG_LEVEL`: nível de logs estruturados, inicialmente `info`.
- `HEALTH_TIMEOUT_MS`: limite de cada verificação, inicialmente 5000 ms.
- `HEALTH_CACHE_TTL_MS`: validade do diagnóstico em memória, inicialmente 1000 ms; 0 desativa o cache.
- `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`: configurar conforme o llama-server real; o modelo deve coincidir com um ID anunciado por `/v1/models`. O diagnóstico rejeita divergências sem escolher outro modelo automaticamente.
- `LLM_TIMEOUT`: prazo HTTP em milissegundos, incluindo o corpo; `LLM_TEMPERATURE`: temperatura configurada, sem avaliação experimental nesta etapa. `LLM_MAX_TOKENS` limita geração e `LLM_MAX_RESPONSE_BYTES` limita a leitura da resposta. Execute `bun run llm:check` para saúde/modelo ou `bun run llm:check --generate` para uma inferência mínima de conectividade, sem dados pessoais.

A porta 5672 atende AMQP sem TLS por padrão; 15672 atende administração HTTP. O HTTPS configurado no proxy do painel não configura TLS AMQP automaticamente. Referência: [RabbitMQ Networking](https://www.rabbitmq.com/docs/networking). O host e o virtual host configurados no `.env` foram validados com autenticação nesta fase.

## Motor de recomendações — Fase 6

Fluxo integrado no monólito: solicitação autenticada/idempotente → PostgreSQL/outbox → RabbitMQ → contexto selecionado → llama.cpp → validação estrutural e semântica → proposta persistida → decisão explícita. O aceite relê agenda e preferências sob bloqueio e aplica todas as ações em transação única; rejeitar só registra a decisão. A interface permite acompanhar solicitações e consultar o histórico por tarefa; nenhuma geração altera tarefas automaticamente.

O contexto mantém horizonte de até 14 dias e até 100 tarefas/preferências relevantes. A agenda autoritativa inclui todas as tarefas ativas do proprietário, inclusive adjacentes ao horizonte, com limites explícitos de 1000 tarefas e 100 preferências. Indisponibilidades devem ser estruturadas; texto livre não verificável ou ADDITIONAL_CONSTRAINT ativa impede ações verificadas. Prompt atual: task-recommendation-v3; validador: recommendation-validation-v1. O contrato continua somente RESCHEDULE ou lista vazia de ações. Versões anteriores de prompt permanecem preservadas.

Redis tem função concreta de rate limiting por usuário para novas solicitações (3 por 300 s por padrão). RECOMMENDATION_RATE_LIMIT e RECOMMENDATION_RATE_WINDOW_SECONDS configuram a política; RECOMMENDATION_RATE_PREFIX define o namespace. Excesso retorna 429 com Retry-After; indisponibilidade Redis retorna 503 apenas nas novas solicitações. Idempotência e bloqueios permanecem no PostgreSQL. RECOMMENDATION_POLL_MS e RECOMMENDATION_MAX_ATTEMPTS configuram publicação e tentativas; leases são derivados dos timeouts com margem.

Configure LLM_BASE_URL, LLM_MODEL e habilite RabbitMQ para gerar recomendações. Ausência de configuração mantém o CRUD funcional e responde indisponibilidade apenas em novas solicitações. A outbox recupera mensagens após quedas e o consumer tolera duplicações com claims/token/lease. Consulte [contrato da API](docs/api.md), [modelo persistido](docs/data-model-phase6.md), [fluxo](docs/diagrams/recommendation-flow.mmd) e o [registro de verificações](dev.md).

Os horários de preferências usam seletores de horas/minutos em formato de 24 horas, incluindo fim de janela às 24:00; não dependem do formato regional AM/PM do navegador.

## Reproduzir os experimentos

Os experimentos usam o fluxo real de geração e validação, **sem aplicar** ações, e gravam cada execução em `ExperimentResult` (tabela imutável). Protocolo e rubrica estão em `docs/experiments/protocol.v1.md` e `docs/experiments/rubric.v1.md`; os cenários, em `src/modules/evaluation/scenarios/scenario-set.v1.ts`.

1. Aplicar as migrations (`bun run db:migrate`) e conferir o llama-server (`bun run llm:check`).
2. Executar: `bun run experiment:run --experiment EXP-NNN`. Opções: `--repetitions N` (1–20; padrão do protocolo: 5), `--scenarios CEN-01,CEN-02` (subconjunto) e `--seed-repetition N` (fixa a semente de uma repetição, usado na verificação de determinismo EXP-000) e `--prompt v3|v4|v5` (padrão v3, que reproduz a EXP-001; v4 envia os hobbies do perfil fixo `experiment-profile-v1`; v5 também envia os horários candidatos já aprovados pelo validador, `candidate-slots-v1`, usado na EXP-003; v6 acrescenta a gramática que obriga a escolher um candidato, usado na EXP-004). Um código já usado não é sobrescrito.
   - Planejamento (EXP-005): `bun scripts/run-plan-experiment.ts --experiment EXP-NNN [--repetitions N] [--scenarios PLN-01,...]`, com os cenários `plan-scenario-set-v1`.
3. Avaliar: `bun run experiment:evaluate --experiment EXP-NNN` gera a ficha cega (JSON) com hash; as notas são gravadas com `--evaluator NOME --sheet HASH --scores A01=212,...` (adequação, coerência e utilidade, de 0 a 2), em `ExperimentEvaluation`.
4. Agregar: `bun run experiment:report --experiment EXP-NNN > EXP-NNN-report.json` lê somente os dados persistidos.
5. Renderizar: `bun run experiment:render --input EXP-NNN-report.json --out-dir docs/figures` gera tabelas em Markdown e duas figuras SVG legíveis em preto e branco, sem sobrescrever arquivos.

No Coolify, os passos 2 a 4 foram executados como tarefa temporária no `app_tcc`, que alcança `gemma4_tcc` pela rede interna.

## Verificação operacional integrada da Fase 6

`bun run recommendation:check` executa o fluxo real com os serviços configurados e somente fixtures artificiais em schema/filas exclusivos; não é teste unitário nem experimento. O comando requer permissão de criar/remover schema temporário (a mesma usada pela suíte de integração) e mantém intactos os dados da aplicação. Faz uma tentativa de geração, verifica tarefa intacta antes da decisão, aceita explicitamente a proposta artificial e verifica a aplicação; limpa schema/filas ao terminar. A saída JSON contém métricas seguras e pode ser guardada como evidência local. Timeout/modelo/parâmetros vêm do ambiente; versões de prompt, schema de decodificação e validador são informadas na saída.

Os prompts task-recommendation-v2 e task-recommendation-v3 usam `recommendation-decoding-v1` para o subconjunto de JSON Schema aceito pelo servidor observado: preserva a estrutura, formatos, mínimos e até 10 ações; omite pattern/maxLength apenas da gramática de geração. A resposta continua validada pelo schema Zod completo, sem relaxar UUID, data, limite de texto ou regras semânticas. Falhas de gramática, saída inválida, limite de tokens e timeout aparecem como FAILED seguro; nenhuma delas modifica tarefas. Consulte o dev.md para falhas e medidas operacionais observadas, sem tratá-las como benchmark científico.
