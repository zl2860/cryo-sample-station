FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 SAAS_MODE=1 DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY scripts/subscription.mjs scripts/backup.mjs ./scripts/
COPY package.json ./
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8787
CMD ["node", "server/index.mjs"]
