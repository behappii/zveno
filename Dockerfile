FROM oven/bun:1.4.4-debian AS workspaces
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY packages/ ./packages/
COPY modules/ ./modules/

FROM workspaces AS build
RUN bun install --frozen-lockfile
COPY cms.config.ts site.config.ts svelte.config.js tsconfig.json tsconfig.svelte.json ./
COPY LICENSE TRADEMARKS.md TRADEMARKS.ru.md THIRD_PARTY_NOTICES ./
COPY design/ ./design/
COPY scripts/ ./scripts/
RUN bun run theme:build packages/theme-default \
    && bun run admin:build \
    && bun run islands:build \
    && mkdir -p /app/builtin \
    && version="$(bun -p 'require("./packages/theme-default/theme.json").version')" \
    && cp -R "dist/themes/default/$version" /app/builtin/default

FROM workspaces AS production-deps
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.4.4-debian AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    THEMES_DIR=/data/themes \
    BUILTIN_THEME_DIR=/app/builtin/default \
    UPLOADS_DIR=/data/uploads

COPY --from=production-deps /app/node_modules/ ./node_modules/
COPY package.json bun.lock cms.config.ts site.config.ts ./
COPY LICENSE TRADEMARKS.md TRADEMARKS.ru.md THIRD_PARTY_NOTICES ./
COPY packages/db/ ./packages/db/
COPY packages/block-kit/ ./packages/block-kit/
COPY packages/kernel/ ./packages/kernel/
COPY packages/module-kit/ ./packages/module-kit/
COPY packages/theme-kit/ ./packages/theme-kit/
COPY modules/builder/package.json ./modules/builder/
COPY modules/builder/src/ ./modules/builder/src/
COPY modules/builder/migrations/ ./modules/builder/migrations/
COPY modules/cms/package.json ./modules/cms/
COPY modules/cms/src/ ./modules/cms/src/
COPY modules/cms/migrations/ ./modules/cms/migrations/
COPY modules/cms/templates/contact.css modules/cms/templates/search.css ./modules/cms/templates/
COPY modules/site-users/package.json ./modules/site-users/
COPY modules/site-users/src/ ./modules/site-users/src/
COPY modules/site-users/migrations/ ./modules/site-users/migrations/
COPY modules/site-users/templates/auth.css ./modules/site-users/templates/
COPY design/system/tokens.css design/system/zveno.css ./design/system/
COPY design/fonts.css ./design/
COPY design/fonts/ ./design/fonts/
COPY scripts/server.ts scripts/migrate.ts scripts/cms.mjs scripts/user.ts scripts/site-transfer.ts ./scripts/
COPY scripts/lib/read-password.ts scripts/lib/user-command.ts ./scripts/lib/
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
