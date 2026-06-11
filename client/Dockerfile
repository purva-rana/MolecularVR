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


# ── Stage 2: Serve ────────────────────────────────────────────────────────────
FROM nginx:alpine

COPY --from=builder /app/client/dist /usr/share/nginx/html
COPY client/nginx.conf /etc/nginx/conf.d/default.conf

# SSL certs are bind-mounted at runtime via docker-compose (machine-specific IP SANs)
# Expected mount: ./certs/cert.pem and ./certs/key.pem → /etc/nginx/ssl/

EXPOSE 80 443
