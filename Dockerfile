# ── Stage 1: Build ──────────────────────────────────────
FROM node:20-slim AS builder
WORKDIR /app

# Install deps first (layer cache)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy source and build
COPY tsconfig.json ./
COPY src/ ./src/
COPY skills/ ./skills/
RUN npm run build

# ── Stage 2: Runtime ────────────────────────────────────
FROM node:20-slim
WORKDIR /app

# System deps for native modules (better-sqlite3, speech-sdk)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ libssl-dev ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Copy package files and install ALL deps (need devDeps for native builds)
COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force

# Copy built JS
COPY --from=builder /app/dist ./dist

# Copy runtime files
COPY skills/ ./skills/
COPY scripts/ ./scripts/
COPY .env.example ./

# Create data dir for SQLite + logs
RUN mkdir -p data

# Non-root user for security
RUN groupadd -r gclaw && useradd -r -g gclaw gclaw \
    && chown -R gclaw:gclaw /app
USER gclaw

ENV NODE_ENV=production

CMD ["node", "dist/index.js"]
