FROM node:26.13.1-alpine AS base
RUN apk add --no-cache openssl gcompat
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@10.34.8
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY services/pdf-renderer/package.json ./services/pdf-renderer/
RUN pnpm install --filter @sra/pdf-renderer... --filter .

FROM base AS build
COPY --from=deps /app ./
COPY packages ./packages
COPY scripts ./scripts
COPY services/pdf-renderer ./services/pdf-renderer
RUN pnpm --filter @sra/pdf-renderer run build

FROM node:26.13.1-alpine AS runner
RUN apk add --no-cache openssl gcompat
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3010
ENV TECTONIC_CACHE_DIR=/app/services/pdf-renderer/.tectonic-cache

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

COPY --from=build --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=nodejs:nodejs /app/services/pdf-renderer ./services/pdf-renderer

USER nodejs
EXPOSE 3010

CMD ["node", "services/pdf-renderer/src/server.js"]
