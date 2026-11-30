# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev && npm cache clean --force

# sequelize-cli is a development dependency, available only in this one-off image.
FROM dependencies AS migrations
ENV NODE_ENV=production
COPY .sequelizerc ./
COPY src ./src
USER node
CMD ["node", "node_modules/sequelize-cli/lib/sequelize", "db:migrate"]

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev && npm cache clean --force

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /app
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY scripts/create-platform-admin.js ./scripts/create-platform-admin.js
RUN mkdir -p storage/uploads storage/exports && chown -R node:node storage
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:4000/health/ready', { signal: AbortSignal.timeout(4000) }).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "src/server.js"]

