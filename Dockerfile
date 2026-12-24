# syntax=docker/dockerfile:1

# --- build web ---
FROM node:22-alpine AS web-build
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# --- build api ---
FROM node:22-alpine AS api-build
WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
RUN npm ci
COPY api/ ./
RUN npx tsc -p tsconfig.build.json

# --- runtime ---
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV WEB_DIST_DIR=/app/api/web-dist
WORKDIR /app/api
RUN addgroup -S kitchenpulse && adduser -S -G kitchenpulse kitchenpulse
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=api-build /app/api/dist ./dist
COPY api/migrations ./migrations
COPY --from=web-build /app/web/dist ./web-dist
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
  && chmod +x /usr/local/bin/docker-entrypoint.sh \
  && mkdir -p /app/api/data/uploads \
  && chown -R kitchenpulse:kitchenpulse /app/api /app
USER kitchenpulse
EXPOSE 3002
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/server.js"]