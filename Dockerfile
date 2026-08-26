FROM node:22-slim

# build-essential + python3: better-sqlite3 compiles its native binding from
# source for the container's platform (glibc/arch differ from the host).
RUN apt-get update && apt-get install -y --no-install-recommends \
	build-essential python3 \
	&& rm -rf /var/lib/apt/lists/*

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
# Real secrets (OPENROUTER_API_KEY etc.) are supplied at `docker run` time via
# --env-file — the build itself doesn't need them, just something that
# satisfies env.ts's required-var check.
ENV SKIP_ENV_VALIDATION=true
RUN pnpm build

ENV NODE_ENV=production
ENV SKIP_ENV_VALIDATION=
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
