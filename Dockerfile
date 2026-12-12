# One image, two entry points: the api (default command) and the worker
# (deployed with --command node --args dist/worker.js). Built in Cloud Build by infra/deploy.sh.

# ---------- build: install, compile every package the api needs, copy out a production-only tree ----------
FROM node:24-slim AS build
RUN npm install --global pnpm@11.22.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@research-service/api..."
RUN pnpm --filter "@research-service/api..." run build
# Copies the api with its production dependencies, workspace packages included (as compiled dist/), into /out.
RUN pnpm --filter @research-service/api deploy --prod --legacy /out

# ---------- run ----------
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
# node runs as PID 1 with no shell in between, so it receives Cloud Run's SIGTERM directly.
CMD ["node", "dist/api.js"]
