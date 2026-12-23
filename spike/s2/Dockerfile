FROM node:26.15.1-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.ts ./
USER node
EXPOSE 8080
CMD ["node", "server.ts"]
