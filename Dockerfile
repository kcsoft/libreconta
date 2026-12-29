# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage 1: Build the React + Vite production web bundle
# ---------------------------------------------------------------------------
FROM oven/bun:1-alpine AS web-builder
WORKDIR /app

COPY package.json ./
COPY packages ./packages
COPY apps/web/package.json ./apps/web/

RUN cd apps/web && bun install --frozen-lockfile || bun install

COPY apps/web ./apps/web
RUN cd apps/web && bun run build

# ---------------------------------------------------------------------------
# Stage 2: Minimal Alpine API runtime (`@libreconta/app-server` + SQLite)
# Zero third-party runtime npm dependencies required.
# ---------------------------------------------------------------------------
FROM oven/bun:1-alpine AS api
WORKDIR /app

RUN mkdir -p /data && chown -R bun:bun /data

COPY --chown=bun:bun package.json tsconfig.json ./
COPY --chown=bun:bun packages ./packages

USER bun

ENV NODE_ENV=production \
    LIBRECONTA_HOST=0.0.0.0 \
    LIBRECONTA_PORT=4310 \
    LIBRECONTA_DATA_DIR=/data

EXPOSE 4310
VOLUME ["/data"]

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4310/health || exit 1

CMD ["bun", "run", "packages/app-server/src/cli.ts"]

# ---------------------------------------------------------------------------
# Stage 3: Minimal Alpine Nginx web frontend + `/api/` reverse proxy
# ---------------------------------------------------------------------------
FROM nginx:1.27-alpine AS web

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-builder /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:80/ >/dev/null || exit 1
