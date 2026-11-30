# Base Stage
FROM node:24.22.1-alpine AS base
RUN apk add --no-cache openssl
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@10.34.8
WORKDIR /app

# Stage 1: Dependencies
FROM base AS deps

# Copy root package files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Copy workspace package files
COPY backend/package.json ./backend/
# Copy Prisma schema for generation
COPY backend/prisma ./backend/prisma/
COPY backend/prisma.config.js ./backend/

# Install dependencies using workspaces
RUN pnpm install --filter backend... --filter .

# Stage 2: Build
FROM base AS build
COPY --from=deps /app ./
COPY . .
RUN pnpm --filter backend run prisma:generate

# Stage 3: Runner
FROM node:24.22.1-alpine AS runner
RUN apk add --no-cache openssl gcompat
WORKDIR /app

ENV NODE_ENV=production

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

ENV TECTONIC_CACHE_DIR="/app/.tectonic-cache"
RUN mkdir -p "$TECTONIC_CACHE_DIR" && chown nodejs:nodejs "$TECTONIC_CACHE_DIR"

COPY --from=build --chown=nodejs:nodejs /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build --chown=nodejs:nodejs /app/packages ./packages
COPY --from=build --chown=nodejs:nodejs /app/backend/package.json ./backend/
COPY --from=build --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=nodejs:nodejs /app/backend/node_modules ./backend/node_modules
COPY --from=build --chown=nodejs:nodejs /app/backend/src ./backend/src
COPY --from=build --chown=nodejs:nodejs /app/backend/prisma ./backend/prisma
COPY --from=build --chown=nodejs:nodejs /app/backend/prisma.config.js ./backend/

# Best-effort pre-warm Tectonic cache during image build so runtime containers do not block fetching TeX bundles
RUN node -e "import('./backend/src/services/pdfExportService.js').then(m => m.compileLatexToPdf({ tex: '\\\\documentclass{article}\\\\begin{document}ok\\\\end{document}' })).catch(() => {})" || true

USER nodejs

EXPOSE 3000

CMD ["node", "backend/src/server.js"]
