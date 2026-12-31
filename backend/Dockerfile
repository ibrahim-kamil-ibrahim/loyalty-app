# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Loyalty API image (NestJS + Prisma 7, PostgreSQL via driver adapter)
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run prisma:generate && npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates tesseract-ocr tesseract-ocr-eng \
  && rm -rf /var/lib/apt/lists/*

# The prisma CLI stays available so the entrypoint can run `migrate deploy`.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma.config.ts ./
COPY --from=build /app/package.json ./
COPY docker-entrypoint.sh ./

RUN chmod +x docker-entrypoint.sh
EXPOSE 3001
ENTRYPOINT ["sh", "docker-entrypoint.sh"]
