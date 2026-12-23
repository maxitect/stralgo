FROM node:26.15.1-slim AS base
RUN npm install --global pnpm@12.9.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm build

FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod

FROM node:26.15.1-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY package.json docker-entrypoint.sh ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# tsc copies no SQL: the runtime migrator reads these
COPY src/db/migrations ./dist/db/migrations
USER node
EXPOSE 8080
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["serve"]
