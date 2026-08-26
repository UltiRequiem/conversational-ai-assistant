FROM node:22-slim AS base
RUN corepack enable
WORKDIR /app

# ---- deps: full install (incl. devDependencies), used to build the app ----
FROM base AS deps
# build-essential + python3: better-sqlite3 compiles its native binding from
# source for the container's platform (glibc/arch differ from the host).
RUN apt-get update && apt-get install -y --no-install-recommends \
	build-essential python3 \
	&& rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# ---- builder: compile the Next.js app ----
FROM deps AS builder
COPY . .
# Real secrets (OPENROUTER_API_KEY etc.) are supplied at `docker run` time via
# --env-file — the build itself doesn't need them, just something that
# satisfies env.ts's required-var check.
ENV SKIP_ENV_VALIDATION=true
RUN pnpm build

# ---- prod-deps: production-only install (same native compile step) ----
FROM base AS prod-deps
RUN apt-get update && apt-get install -y --no-install-recommends \
	build-essential python3 \
	&& rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile

# ---- runtime: slim image, no build toolchain or devDependencies ----
FROM node:22-slim AS runtime
RUN corepack enable
WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
# drizzle-kit push (run at container start, below) reads the schema/env
# straight from source, not from the .next build output.
COPY --from=builder /app/src ./src
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next ./.next

ENV NODE_ENV=production
ENV DATABASE_PATH=/app/data/sqlite.db
# @xenova/transformers caches the embedding model here on first run (~90MB).
ENV TRANSFORMERS_CACHE=/app/.cache/transformers

# Run as non-root. If you bind-mount a host directory for the data volume
# (`-v $(pwd)/data:/app/data`), make sure that host directory is writable by
# this UID/GID (or run the container with a matching --user).
RUN groupadd --system app && useradd --system --gid app --home /app app \
	&& mkdir -p /app/data "$TRANSFORMERS_CACHE" \
	&& chown -R app:app /app
USER app

VOLUME ["/app/data"]
EXPOSE 3000

CMD ["sh", "-c", "pnpm db:push && pnpm start"]
