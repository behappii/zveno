FROM oven/bun:1.5.0-debian AS workspaces
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY design/package.json ./design/
COPY packages/ ./packages/
COPY modules/ ./modules/

FROM workspaces AS build
RUN bun install --frozen-lockfile
COPY *.config.ts site.locales.ts svelte.config.js tsconfig.json tsconfig.svelte.json ./
COPY LICENSE TRADEMARKS.md TRADEMARKS.ru.md THIRD_PARTY_NOTICES ./
COPY design/ ./design/
COPY examples/real-estate/ ./examples/real-estate/
COPY scripts/ ./scripts/
RUN bun run theme:build packages/theme-default \
    && bun run admin:build \
    && bun run islands:build \
    && mkdir -p /app/builtin \
    && version="$(bun -p 'require("./packages/theme-default/theme.json").version')" \
    && cp -R "dist/themes/default/$version" /app/builtin/default

FROM workspaces AS production-deps
# The runtime serves the compiled admin. Its workspace pulls in the build toolchain.
RUN bun install --frozen-lockfile --production --filter '!@zveno/admin'

FROM oven/bun:1.5.0-debian AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    THEMES_DIR=/data/themes \
    BUILTIN_THEME_DIR=/app/builtin/default \
    UPLOADS_DIR=/data/uploads

COPY --from=production-deps /app/node_modules/ ./node_modules/
COPY package.json bun.lock *.config.ts site.locales.ts ./
COPY LICENSE TRADEMARKS.md TRADEMARKS.ru.md THIRD_PARTY_NOTICES ./
COPY --from=production-deps /app/packages/db/ ./packages/db/
COPY --from=production-deps /app/packages/block-kit/ ./packages/block-kit/
COPY --from=production-deps /app/packages/kernel/ ./packages/kernel/
COPY --from=production-deps /app/packages/module-kit/ ./packages/module-kit/
COPY --from=production-deps /app/packages/theme-kit/ ./packages/theme-kit/
COPY --from=production-deps /app/modules/ ./modules/
COPY examples/real-estate/ ./examples/real-estate/
COPY design/system/tokens.css design/system/zveno.css ./design/system/
COPY design/package.json design/fonts.css ./design/
COPY design/fonts.ts ./design/
COPY design/fonts/ ./design/fonts/
COPY scripts/server.ts scripts/migrate.ts scripts/cms.mjs scripts/user.ts scripts/site-transfer.ts scripts/purge-submissions.ts ./scripts/
COPY scripts/lib/read-password.ts scripts/lib/user-command.ts scripts/lib/maintenance.ts ./scripts/lib/
COPY scripts/lib/site-transfer/ ./scripts/lib/site-transfer/
COPY --from=build /app/dist/admin/ ./dist/admin/
COPY --from=build /app/dist/islands/ ./dist/islands/
COPY --from=build /app/builtin/ ./builtin/

RUN mkdir -p /data/themes /data/uploads && chown bun:bun /data/themes /data/uploads
USER bun
EXPOSE 3000
ENTRYPOINT []
CMD ["bun", "scripts/server.ts"]

FROM postgres:17-bookworm AS transfer
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    THEMES_DIR=/data/themes \
    BUILTIN_THEME_DIR=/app/builtin/default \
    UPLOADS_DIR=/data/uploads

COPY --from=runtime /usr/local/bin/bun /usr/local/bin/bun
COPY --from=runtime /app/ /app/
RUN groupadd --gid 1000 bun \
    && useradd --uid 1000 --gid bun --create-home bun \
    && install -d -o bun -g bun /data/themes /data/uploads
USER bun
ENTRYPOINT []
CMD ["bun", "scripts/cms.mjs"]

FROM runtime AS app
