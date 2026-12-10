# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Loyalty web image (Next.js 16)
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS build
WORKDIR /app

# NEXT_PUBLIC_* values are inlined at build time, so the public API URL is an
# argument: docker build --build-arg NEXT_PUBLIC_API_URL=https://pilot.example.com
ARG NEXT_PUBLIC_API_URL=http://localhost:3001
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/package.json ./
COPY --from=build /app/next.config.ts ./

EXPOSE 3000
CMD ["npm", "start"]
