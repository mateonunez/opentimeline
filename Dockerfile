FROM node:26-trixie-slim AS build
WORKDIR /workspace
# Node 25+ no longer bundles Corepack; it still installs the pnpm version pinned in package.json.
RUN npm install --global corepack@0.36.0 && corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/mcp/package.json ./apps/mcp/package.json
COPY apps/ask-worker/package.json ./apps/ask-worker/package.json
COPY packages/events/package.json ./packages/events/package.json
COPY packages/attention/package.json ./packages/attention/package.json
COPY apps/website/package.json ./apps/website/package.json
RUN --mount=type=cache,id=timeline-pnpm,target=/pnpm/store pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY . .
# Dates render in this zone; it is fixed at build time (docker build --build-arg NEXT_PUBLIC_TIMELINE_TIME_ZONE=…).
ARG NEXT_PUBLIC_TIMELINE_TIME_ZONE=UTC
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_TIMELINE_TIME_ZONE=$NEXT_PUBLIC_TIMELINE_TIME_ZONE
# The marketing site is a separate static build; the image ships only the product.
RUN pnpm -r --if-present --filter '!@opentimeline/website' build
RUN --mount=type=cache,id=timeline-pnpm,target=/pnpm/store pnpm --store-dir=/pnpm/store --filter @opentimeline/api deploy --legacy --prod /out/api

FROM node:26-trixie-slim AS api
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=4431
WORKDIR /app
COPY --from=build --chown=node:node /out/api .
COPY --from=build --chown=node:node /workspace/scripts/bootstrap.ts /workspace/scripts/maintenance.ts ./scripts/
# Video bytes live under .local/media; mount a persistent volume there and back it up with PostgreSQL.
RUN mkdir -p /app/.local/media && chown -R node:node /app/.local
USER node
EXPOSE 4431
CMD ["node", "dist/index.js"]

FROM node:26-trixie-slim AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=4430 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /workspace/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /workspace/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /workspace/apps/web/public ./apps/web/public
USER node
EXPOSE 4430
CMD ["node", "apps/web/server.js"]
