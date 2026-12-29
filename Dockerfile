FROM oven/bun:1.5.0-debian AS sources
WORKDIR /app
# .dockerignore limits the context to source files. Keep the optional COPY
# inputs available even when the site has no module or example directories.
COPY . .
RUN mkdir -p modules examples/real-estate

FROM oven/bun:1.5.0-debian AS workspaces
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY design/package.json ./design/
COPY packages/ ./packages/
COPY --from=sources /app/modules/ ./modules/

FROM workspaces AS build
RUN bun install --frozen-lockfile
COPY *.config.ts site.locales.ts svelte.config.js tsconfig.json tsconfig.svelte.json ./
COPY LICENSE TRADEMARKS.md TRADEMARKS.ru.md THIRD_PARTY_NOTICES ./
COPY design/ ./design/
COPY --from=sources /app/examples/real-estate/ ./examples/real-estate/
COPY scripts/ ./scripts/
RUN bun scripts/build-builtin.ts \
    && bun run admin:build \
    && bun run islands:build

FROM workspaces AS production-deps
# The runtime serves the compiled admin. Its workspace pulls in the build toolchain.
RUN bun install --frozen-lockfile --production --filter '!@zveno/admin'

FROM oven/bun:1.5.0-debian AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NODE_PATH=/app/node_modules \
    HOST=0.0.0.0 \
    PORT=3000 \
    THEMES_DIR=/data/themes \
    BUILTIN_THEME_DIR=/app/builtin/default \
    UPLOADS_DIR=/data/uploads

COPY --from=production-deps /app/node_modules/ ./node_modules/
COPY package.json bun.lock *.config.ts site.locales.ts ./
COPY LICENSE TRADEMARKS.md TRADEMARKS.ru.md THIRD_PARTY_NOTICES ./
COPY --from=production-deps /app/packages/db/ ./packages/db/
COPY --from=production-deps /app/packages/extension-kit/ ./packages/extension-kit/
COPY --from=production-deps /app/packages/extension-runtime/ ./packages/extension-runtime/
COPY --from=production-deps /app/packages/block-kit/ ./packages/block-kit/
COPY --from=production-deps /app/packages/kernel/ ./packages/kernel/
COPY --from=production-deps /app/packages/module-kit/ ./packages/module-kit/
COPY --from=production-deps /app/packages/theme-kit/ ./packages/theme-kit/
COPY --from=production-deps /app/modules/ ./modules/
COPY --from=sources /app/examples/real-estate/ ./examples/real-estate/
COPY design/system/tokens.css design/system/zveno.css ./design/system/
COPY design/package.json design/fonts.css ./design/
COPY design/fonts.ts ./design/
COPY design/fonts/ ./design/fonts/
COPY scripts/server.ts scripts/migrate.ts scripts/cms.mjs scripts/user.ts scripts/site-transfer.ts scripts/purge-submissions.ts ./scripts/
COPY scripts/extension-owner.ts scripts/adopt-site.ts scripts/extension-service.ts ./scripts/
COPY scripts/lib/service-sdk.ts scripts/lib/extension-platform.ts ./scripts/lib/
COPY scripts/lib/extension-inbox.ts scripts/lib/extension-lifecycle.ts scripts/lib/extension-updates.ts scripts/lib/extension-services.ts scripts/lib/managed-migrations.ts ./scripts/lib/
COPY scripts/lib/adoption-source.ts scripts/lib/extension-storage.ts scripts/lib/operator-catalog.ts ./scripts/lib/
COPY scripts/lib/read-password.ts scripts/lib/user-command.ts scripts/lib/maintenance.ts scripts/lib/site-source.ts ./scripts/lib/
COPY scripts/lib/site-transfer/ ./scripts/lib/site-transfer/
COPY --from=build /app/dist/admin/ ./dist/admin/
COPY --from=build /app/dist/islands/ ./dist/islands/
COPY --from=build /app/builtin/ ./builtin/

RUN rmdir --ignore-fail-on-non-empty modules examples/real-estate examples \
    && install -d -o bun -g bun /data/themes /data/uploads /data/extensions /data/staging
USER bun
EXPOSE 3000
ENTRYPOINT []
CMD ["bun", "--no-install", "scripts/server.ts"]

FROM postgres:17-bookworm AS transfer
WORKDIR /app
ENV NODE_ENV=production \
    NODE_PATH=/app/node_modules \
    HOST=0.0.0.0 \
    PORT=3000 \
    THEMES_DIR=/data/themes \
    BUILTIN_THEME_DIR=/app/builtin/default \
    UPLOADS_DIR=/data/uploads

COPY --from=runtime /usr/local/bin/bun /usr/local/bin/bun
COPY --from=runtime /app/ /app/
RUN groupadd --gid 1000 bun \
    && useradd --uid 1000 --gid bun --create-home bun \
    && install -d -o bun -g bun /data/themes /data/uploads /data/extensions /data/staging
USER bun
ENTRYPOINT []
CMD ["bun", "scripts/cms.mjs"]

FROM runtime AS app
