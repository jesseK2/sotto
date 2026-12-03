# syntax=docker/dockerfile:1

# ---- Build stage ----
FROM oven/bun:1 AS builder
WORKDIR /app

# Install dependencies (bun.lock is the lockfile)
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Build the Next.js app
COPY . .
RUN bun run build

# ---- Runtime stage ----
FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATABASE_FILE=/data/app.db

# Bring over the built app + deps
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/server.js ./server.js
COPY --from=builder /app/next.config.mjs ./next.config.mjs
COPY --from=builder /app/next-env.d.ts ./next-env.d.ts

# Persistent data lives on a mounted volume at /data
RUN mkdir -p /data
VOLUME ["/data"]

EXPOSE 3000

# Health-ish: server.js prints "Sotto ready on http://..."
CMD ["node", "server.js"]
