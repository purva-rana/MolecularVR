# Build context must be the project root (set in docker-compose.yml)
FROM node:20-slim

# --- System deps ---
# build-essential: needed for better-sqlite3 native compilation
# python3 + pip: MDAnalysis sidecar (spawned as subprocess by Node)
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    python3 \
    python3-pip \
    python3-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/server

# --- Node deps (includes native build for better-sqlite3) ---
COPY server/package*.json ./
RUN npm ci

# --- Compile TypeScript ---
COPY server/ ./
RUN npm run build

# Copy Python scripts into dist/ — compiled JS resolves them relative to __dirname
# dist/src/{routes,services}/ → ../../ = dist/
RUN cp parse_trajectory.py dssp_only.py dist/

# --- Python deps ---
RUN pip3 install --no-cache-dir --break-system-packages -r requirements.txt

# Strip devDependencies after build to shrink image
RUN npm prune --production

# --- Runtime ---
ENV NODE_ENV=production
ENV PORT=3001
# DB_PATH and UPLOAD_DIR are set by docker-compose to /data/...
# Falls back to dist-relative paths when running outside Docker

EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
    CMD curl -sf http://localhost:3001/health || exit 1

CMD ["node", "dist/index.js"]
