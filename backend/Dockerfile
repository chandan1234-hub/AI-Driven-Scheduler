FROM node:22-alpine AS build

WORKDIR /app

# Prisma engines need OpenSSL on Alpine.
RUN apk add --no-cache openssl

COPY package*.json ./
RUN npm ci && npm cache clean --force

COPY prisma ./prisma
RUN ./node_modules/.bin/prisma generate \
  && find node_modules/.prisma -type f -name '*.map' -delete

FROM node:22-alpine AS deps

WORKDIR /app

# Production dependencies only (no Prisma CLI or build tooling).
RUN apk add --no-cache openssl

COPY package*.json ./
RUN npm ci --omit=dev --omit=optional \
  && find node_modules -type f -name '*.map' -delete \
  && npm cache clean --force

FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production

RUN apk add --no-cache openssl \
  && addgroup -S studyflow \
  && adduser -S studyflow -G studyflow

COPY --from=deps --chown=studyflow:studyflow /app/node_modules ./node_modules
COPY --from=build --chown=studyflow:studyflow /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build --chown=studyflow:studyflow /app/package*.json ./
COPY --from=build --chown=studyflow:studyflow /app/prisma ./prisma
COPY --chown=studyflow:studyflow src ./src

USER studyflow
EXPOSE 3000

# Apply pending migrations before starting the API.
CMD ["sh", "-c", "node src/db/migrate.js && exec node src/server.js"]
