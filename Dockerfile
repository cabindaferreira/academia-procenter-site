# Self-hosted build (academia.procenter.co.ao): site React + API Express num só contentor.
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --config.strict-dep-builds=false
ENV NODE_ENV=production PORT=3000 BASE_PATH=/
RUN pnpm --filter @workspace/education-theme run build \
 && pnpm --filter @workspace/api-server run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 STATIC_DIR=/app/public MEDIA_DIR=/data/media
COPY --from=build /app/artifacts/api-server/dist ./dist
COPY --from=build /app/artifacts/education-theme/dist/public ./public
RUN mkdir -p /data/media && chown -R node:node /data
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
