# A site powered by Zveno

**English** · [Русский](site-readme.ru.md)

## Quick start

Set the site name and enabled modules in [site.config.ts](../../site.config.ts).
Set locales in [site.locales.ts](../../site.locales.ts). The [CMS configuration](../../modules/cms/src/content-types.ts)
defines pages, posts, categories and tags.

### Local development

Install Bun 1.5.0 and Docker Compose with support for `--wait`. Use Docker
Engine 28 or newer for loopback isolation. Run these commands from the site root.

```bash
bun install --frozen-lockfile
bun run dev
```

On an unconfigured checkout, `dev` creates a private `.env` with separate
PostgreSQL, demo login and request token secrets. It builds the assets,
starts the local PostgreSQL 17 service, applies migrations, loads demo
content and starts the server. Open `http://127.0.0.1:3000/admin` and sign in
as `admin@zveno.local` with `DEV_SEED_PASSWORD` from `.env`. Environment
variables set in the shell take precedence over `.env`.

Use a local Docker socket for local PostgreSQL. The command stops before
starting Compose if the Docker context is remote. When the version and
settings schema match, the server uses the freshly built Default theme
and preserves the installed copy. Explicitly setting `BUILTIN_THEME_DIR`
disables this override.

Over local HTTP, Vite updates admin and island Svelte components and CSS.
It restores focus and drafts in uniquely identifiable text fields on the
same page. Save your work before editing server code or configuration.
Those changes restart the server. Editing a Default template rebuilds the
theme and refreshes the open public page. Review new migrations before
restarting `bun run dev` to apply them.
On pages with their own Content Security Policy (CSP), islands use the
standard build. Restart Dev after editing a component on these pages.

To work on a trusted module next to your checkout, run
`bun run cms module link ../notes`. Use the name from `extension.json`
to detach it with `bun run cms module unlink notes`. The private link
list in `.zveno/modules.json` applies only in Dev.

Before restarting, press `Ctrl+C` in the terminal running `bun run dev`.
If the HTTP port is busy, the command stops before building or migrating.
The admin URL appears once the server starts listening.

Keep the same Compose project and `.env` when restarting. `dev` reuses
the password and port from an existing local `DATABASE_URL`. If
`POSTGRES_PASSWORD` or `POSTGRES_PORT` is set as well, it must agree
with the URL. For a second checkout, set a distinct `COMPOSE_PROJECT_NAME`,
`POSTGRES_PORT` and HTTP `PORT`. When adjusting an existing checkout, update
the port in `DATABASE_URL` as well.

### An existing development database

Set `DEV_DATABASE_URL` to an explicitly chosen test database. Select it with
`bun run dev --external-db` and add `--seed` if you want demo content. The
command migrates that database and runs without Compose. When both URLs
are set, plain `bun run dev` uses the local configuration from `DATABASE_URL`.

### Manual setup

For a site with a separately managed PostgreSQL 17 database, create `.env`
from the example and set `DATABASE_URL`. For a reverse proxy, set
`PUBLIC_ORIGIN` to the public origin. Build the assets and start the site.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Run the following commands after configuring `.env`.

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
`/api/health` for HTTP availability and the list of enabled modules.
Use `/api/ready` to check site readiness.

Run `bun run cms theme build ./packages/theme-plain` to package the second
theme as `dist/plain-0.2.1.zip`. Add `--install` to install it in `themes`
or the directory specified by `THEMES_DIR`.

For an installed theme, use a ZIP update. The `--install` flag copies files
without updating the registry. Themes that omit `archiveMode` or set it to
`full` keep the full archive.
Default 1.1.2 and Plain 0.2.1 show 20 posts per page. Save the previous ZIP
and test the new version on a staging site first. Installing an update to
the active theme switches the site immediately. See
[upgrades and rollback](../../docs/THEME_AUTHORING.md#paginated-journal-archive).

See the [extension package guide](../../docs/EXTENSIONS.md) to build a signed
Site Users ZIP and verify it independently of the site.

For Linux, Docker Compose, HTTPS and S3, see the [deployment guide](../../docs/DEPLOYMENT.md).
For exports and restores on a clean installation, see [site transfer](../../docs/SITE_TRANSFER.md).

### Start local PostgreSQL manually with Compose

For manual setup with Compose, generate a password with `openssl rand -hex 32`
and put it in `POSTGRES_PASSWORD` in `.env`. The example `DATABASE_URL` uses
this password and `POSTGRES_PORT`, which defaults to 5432. The database is
published on IPv4 loopback. Use Docker Engine 28 or newer for loopback
isolation. [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)

```bash
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d --wait postgres
```

With an existing Compose volume, keep the same project and credentials.
For the manual commands above, set `POSTGRES_PASSWORD` to the existing
database password. The image applies the value when initializing an empty
volume. To change the password on an existing volume, open
`docker compose --env-file .env exec postgres psql -U zveno -d zveno`,
run `\password zveno`, and enter the new password twice. Exit with `\q`,
update `POSTGRES_PASSWORD` and `DATABASE_URL` in `.env`, and restart Zveno.

## Additional content types

In [site.config.ts](../../site.config.ts), extend the built-in CMS configuration
and set `modules: [cms]`. This example adds products alongside pages and posts.

```ts
import { createCmsModule, defineType, editorial } from '@zveno/cms';

const product = defineType({
  name: 'product', label: 'Products', path: '/products/:slug', fields: [],
});
const cms = createCmsModule({
  entryExtension: { ...editorial, contentTypes: [...editorial.contentTypes, product] },
});
```

A product and its English translation can use `/products/camera` and
`/en/products/camera` while a page and a post keep `/camera` and
`/blog/camera`. The admin adds a Products section at
`/admin/cms/content/product`. The site uses the `cms/page` template for each
product. You can create a separate listing page at `/products`.

Omitting `path` gives `/product/:slug` in this example. Use a single static
segment starting with a lowercase ASCII letter, followed by lowercase
letters, digits or hyphens. Two-letter codes, site locales and service
paths are reserved. Modules declare their prefixes in `publicPrefixes`,
for example `['shop']`. The registry rejects conflicts before registering handlers.

Rebuild the admin and theme, run `bun run cms migrate` and restart the site.
For existing publications see the
[upgrade instructions](../../docs/DEPLOYMENT.md#upgrading-routes-for-additional-types).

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
