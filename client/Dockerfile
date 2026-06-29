# Build context must be the project root (set in docker-compose.yml)

# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:20-slim AS builder

WORKDIR /app

# Root package.json must exist here so that client/package.json's
# "molecular-vr": "file:.." dependency resolves correctly during npm ci
COPY package.json ./

COPY client/package*.json ./client/
RUN cd client && npm ci

COPY client/ ./client/

# VITE_SERVER_URL is intentionally empty — the client uses relative URLs,
# and nginx proxies /api to the server container at runtime.
RUN cd client && npm run build

FROM node:20-slim
RUN npm install -g serve
WORKDIR /app
COPY --from=builder /app/client/dist ./dist
COPY client/entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh
EXPOSE 5000
ENTRYPOINT ["./entrypoint.sh"]