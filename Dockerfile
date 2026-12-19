# Conforge API (Forge Remote backend).
# Build:   docker build -t conforge-api .
# Run:     docker run -d --name conforge-api --restart unless-stopped \
#            -p 127.0.0.1:3001:3001 --env-file .env.production conforge-api
# Migrate: docker run --rm --env-file .env.production conforge-api \
#            node apps/api/dist/database/migrate.js

FROM node:24-slim AS build
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/frontend/package.json apps/frontend/
COPY packages/contracts/package.json packages/contracts/
COPY packages/readiness/package.json packages/readiness/
RUN npm ci --workspace @conforge/api --include-workspace-root

COPY packages packages
COPY apps/api apps/api
RUN npm run build --workspace @conforge/contracts --workspace @conforge/readiness \
  && npm run build --workspace @conforge/api

FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3001
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/frontend/package.json apps/frontend/
COPY packages/contracts/package.json packages/contracts/
COPY packages/readiness/package.json packages/readiness/
RUN npm ci --omit=dev --workspace @conforge/api && npm cache clean --force

COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/packages/readiness/dist packages/readiness/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY migrations migrations

USER node
EXPOSE 3001
CMD ["node", "apps/api/dist/main.js"]
