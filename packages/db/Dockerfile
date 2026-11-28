# =============================================================================
# @aq/db — production migrations runner. BUILD CONTEXT = REPO ROOT.
#   docker build -f packages/db/Dockerfile -t atrigrid-migrate .
# Only runtime dependencies ship: migrations run with drizzle-orm's migrator
# (src/migrate.ts), so drizzle-kit and its esbuild binaries stay out of the image.
# =============================================================================

FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @aq/db... build
RUN pnpm --filter @aq/db deploy --prod /app

FROM node:24-alpine AS runner
WORKDIR /app
COPY --from=build /app ./
ENV NODE_ENV=production
CMD ["node", "dist/migrate.js"]
