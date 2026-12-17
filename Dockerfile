FROM node:26-alpine AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

# Node.js 25+ no longer bundles Corepack; install a pinned copy so
# package.json "packageManager" keeps selecting the pnpm version.
RUN npm install --global corepack@0.37.0 && corepack enable
WORKDIR /app

FROM base AS dependencies

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile

FROM dependencies AS migrator

COPY drizzle ./drizzle
COPY drizzle.config.ts tsconfig.json ./
COPY src ./src

CMD ["pnpm", "db:migrate"]

FROM migrator AS worker
RUN addgroup --system --gid 1001 reminder \
  && adduser --system --uid 1001 reminder
USER reminder
CMD ["./node_modules/.bin/tsx", "src/workers/action-reminders.ts"]

FROM base AS builder

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS="--max-old-space-size=1024"

COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM node:26-alpine AS runner

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

WORKDIR /app

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
