# TX EVENTS API — built and started by ../compose.yaml (database + API + admin console).
# Runs with NODE_ENV=development so the frontend/Flutter teams get OTP codes in responses,
# the mock payment simulator and the demo seed. Dev dependencies (pino-pretty, sequelize-cli)
# are therefore installed on purpose.
FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force

COPY .sequelizerc ./
COPY src ./src
COPY scripts ./scripts

# Uploads and CSV exports live here; mounted as a named volume by compose.
RUN mkdir -p storage/uploads storage/exports && chown -R node:node /app/storage

USER node
ENV NODE_ENV=development \
    PORT=4000
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Apply pending migrations, then start the API.
CMD ["sh", "-c", "npx sequelize-cli db:migrate && node src/server.js"]
