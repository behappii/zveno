# A site powered by Zveno

**English** · [Русский](site-readme.ru.md)

## Quick start

Install Bun 1.5.0 and create a dedicated PostgreSQL 17 database for the site.
Set the site name and enabled modules in [site.config.ts](../../site.config.ts).
Set locales in [cms.config.ts](../../cms.config.ts). The [CMS configuration](../../modules/cms/src/config.ts)
defines pages, posts, categories and tags.

From the site root, install dependencies and create the environment file.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Set `DATABASE_URL` in `.env` for an existing database. To use local Docker
Compose on Docker Engine 28 or newer, set `POSTGRES_PASSWORD` to a password
generated with `openssl rand -hex 32`. The example `DATABASE_URL` uses
this password and `POSTGRES_PORT`. Start PostgreSQL on loopback with
`docker compose --env-file .env up -d --wait postgres`.
[Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)

For an existing Compose volume, keep the same project and volume. To change
its password, open `docker compose --env-file .env exec postgres psql -U zveno -d zveno`,
run `\password zveno`, and enter the password from `.env` twice. Exit with
`\q`, update `DATABASE_URL`, and restart the site.

If the site runs behind a reverse proxy, set `PUBLIC_ORIGIN` to the public
origin. Build the assets and start the site.

```bash
bun run cms theme build --install
bun run admin:build
bun run islands:build
bun run cms migrate
bun run cms user create --email admin@example.com --role admin
bun run start
```

Enter the administrator password at the hidden prompt. Open the admin panel
at `http://127.0.0.1:3000/admin` to create and publish content. Check
`/api/health` for server readiness and the list of enabled modules.

Run `bun run cms theme build ./packages/theme-plain` to package the second
theme as `dist/plain-0.1.0.zip`. Add `--install` to install it in `themes`
or the directory specified by `THEMES_DIR`.

For Linux, Docker Compose, HTTPS and S3, see the [deployment guide](../../docs/DEPLOYMENT.md).
For exports and restores on a clean installation, see [site transfer](../../docs/SITE_TRANSFER.md).

## Licensing

Copyright (c) 2026 Stepan Boyarkin

[Zveno](https://github.com/behappii/zveno) source code is available
under the [Mozilla Public License 2.0](../../LICENSE).
See [TRADEMARKS.md](../../TRADEMARKS.md) for the name and logos,
[THIRD_PARTY_NOTICES](../../THIRD_PARTY_NOTICES) for third-party components
and the [SIL Open Font License 1.1](../../design/fonts/OFL.txt) for Onest.

If you distribute a build with changes to MPL-2.0 files, make the corresponding
source files available to recipients and tell them where to obtain them.
The Zveno mirror contains the upstream project without your local changes.
