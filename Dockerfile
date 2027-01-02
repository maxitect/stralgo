FROM node:26.15.1-slim AS base
RUN npm install --global pnpm@12.9.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json ./web/

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY web ./web
# The licences of the font and of the styles, which the build of the bundle does not list
RUN pnpm build \
  && cp web/node_modules/@fontsource-variable/bricolage-grotesque/LICENSE dist/web/LICENSE-bricolage-grotesque \
  && cp web/node_modules/tw-animate-css/LICENSE dist/web/LICENSE-tw-animate-css

FROM base AS prod-deps
# The server's packages alone: the front end arrives built
RUN pnpm install --frozen-lockfile --prod --filter stralgo

FROM node:26.15.1-slim
# pg_dump and psql for the backup job and a restore, from the PostgreSQL project's repository: the major
# version matches the server's (compose.yaml). apt checks the signature, and the slim image has no CA store
ADD --chmod=644 https://www.postgresql.org/media/keys/ACCC4CF8.asc /usr/share/keyrings/pgdg.asc
RUN . /etc/os-release \
  && echo "deb [signed-by=/usr/share/keyrings/pgdg.asc] http://apt.postgresql.org/pub/repos/apt $VERSION_CODENAME-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install --yes --no-install-recommends postgresql-client-19 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production PORT=8080
# The licence of stralgo. Those of the packages come with them, and `licenses.md` in dist/web holds the front end's
COPY LICENSE package.json docker-entrypoint.sh ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# tsc copies no SQL: the runtime migrator reads these
COPY src/db/migrations ./dist/db/migrations
# The curator and dossier-refresh jobs read their prompts
COPY curator/prompt.md curator/dossier-prompt.md ./curator/
# Where a job keeps what it holds between two runs: the compose file mounts a volume, which takes this owner
RUN mkdir work && chown node:node work
USER node
EXPOSE 8080
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["serve"]
# What the image is. Its source is the commit of the release's tag (AGPL section 6)
LABEL org.opencontainers.image.title="stralgo" \
  org.opencontainers.image.source="https://github.com/maxitect/stralgo" \
  org.opencontainers.image.licenses="AGPL-3.0-only"
# x-release-please-start-version
LABEL org.opencontainers.image.version="0.5.0"
# x-release-please-end
