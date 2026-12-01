# Imagem única da aplicação (backend + frontend compilado), conforme o monólito modular.
# A versão do Bun acompanha `packageManager`, pois o runtime é variável dos experimentos (DEC-032).
FROM oven/bun:1.4.2

WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
# O build precisa das devDependencies (TypeScript, Vite, Prisma CLI) mesmo que o
# provedor injete NODE_ENV=production como argumento de build.
RUN NODE_ENV=development bun install --frozen-lockfile

COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY web ./web
COPY scripts ./scripts
# Fixtures usadas por `bun run recommendation:check` dentro da rede interna do Coolify.
COPY tests/fixtures ./tests/fixtures
# Suíte de integração executada na rede interna do Coolify, onde PostgreSQL, Redis e
# RabbitMQ são acessíveis; usa schemas, filas e prefixos temporários (dev.md, 19/11/2026).
COPY tests/integration ./tests/integration

# Valores fictícios só satisfazem a validação de configuração do Prisma durante o build;
# nenhum serviço é contatado e as credenciais reais chegam pelo ambiente em execução.
# `env -i` isola o build das variáveis que o Coolify injeta como ARG: as que estão
# vazias no painel chegariam como texto vazio e seriam recusadas pela validação.
RUN env -i PATH="$PATH" HOME="$HOME" \
    DATABASE_URL=postgresql://build:build@localhost:5432/build \
    REDIS_URL=redis://localhost:6379/0 \
    RABBITMQ_URL=amqp://localhost:5672 \
    bun run build

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:3000/health/live'); process.exit(r.ok ? 0 : 1)"]

CMD ["bun", "dist/server/main.js"]
