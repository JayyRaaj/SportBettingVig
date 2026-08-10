# Multi-stage build for apps/scanner — the single long-lived process
# (scheduler + read-only status HTTP server). Built from the repo root so
# the pnpm workspace lockfile resolves correctly.

FROM node:20-slim AS build
WORKDIR /repo
RUN corepack enable

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/scanner/package.json apps/scanner/package.json
RUN pnpm install --frozen-lockfile

COPY apps/scanner apps/scanner
RUN pnpm --filter @sportbettingvig/scanner build

FROM node:20-slim AS runtime
WORKDIR /app
RUN corepack enable
ENV NODE_ENV=production

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/scanner/package.json apps/scanner/package.json
RUN pnpm install --frozen-lockfile --prod

COPY --from=build /repo/apps/scanner/dist apps/scanner/dist

WORKDIR /app/apps/scanner
CMD ["node", "dist/index.js"]
