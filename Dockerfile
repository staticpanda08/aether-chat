# syntax=docker/dockerfile:1

# Stage 1: Build the React/Vite frontend into /app/public
FROM node:20-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Install production server dependencies (with native build toolchain for bcrypt/better-sqlite3)
FROM node:20-bookworm-slim AS server-deps
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev

# Stage 3: Minimal runtime image (no build compilers or frontend source)
FROM node:20-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3210 \
    HTTPS_PORT=3211 \
    DATA_DIR=/app/data

COPY --from=server-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=frontend-builder --chown=node:node /app/public ./public
COPY --chown=node:node package.json package-lock.json server.js database.js ./

RUN mkdir -p /app/data && chown -R node:node /app/data

USER node

VOLUME ["/app/data"]
EXPOSE 3210 3211

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "const http = require('http'); const port = process.env.PORT || 3210; http.get('http://127.0.0.1:' + port + '/api/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1));"

CMD ["node", "server.js"]
