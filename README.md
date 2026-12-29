# Zveno

**English** · [Русский](README.ru.md)

Zveno is a modular content management system built with TypeScript, Bun and
PostgreSQL. Editors manage pages, posts and media in the admin panel. Developers
configure content types, locales and modules for each site.

Zveno includes the server core, the CMS module, a Svelte admin panel
and two themes, Default and Plain. The server renders pages as HTML.
Interactive components can load their own client-side JavaScript.

[Source on GitHub](https://github.com/behappii/zveno) ·
[Deployment](docs/DEPLOYMENT.md) ·
[Theme authoring](docs/THEME_AUTHORING.md) ·
[Site transfer](docs/SITE_TRANSFER.md)

GitHub hosts a public mirror of the main repository on Gitea.
You can run a site without access to Gitea.

## Quick start

Download the source or clone the public mirror.

```bash
git clone https://github.com/behappii/zveno.git
cd zveno
```

Set the site name and enabled modules in [site.config.ts](site.config.ts).
Set locales in [site.locales.ts](site.locales.ts). The [CMS configuration](modules/cms/src/content-types.ts)
defines content types and taxonomies.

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

`bun run db:seed` prepares development users, adds missing settings for
the site's languages and runs each active module's `maintenance.seed` in
dependency order. The CMS restores missing demo entries and preserves edits
to existing ones. With the CMS disabled, the command still prepares core
data and runs other active modules. It refuses to run in production.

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
[upgrades and rollback](docs/THEME_AUTHORING.md#paginated-journal-archive).

For Linux, Docker Compose, HTTPS and S3, see the [deployment guide](docs/DEPLOYMENT.md).
For exports and restores on a clean installation, see [site transfer](docs/SITE_TRANSFER.md).

Run `bun run cms create-site /path/to/site` to create a separate site from
this template with CMS. To start without any modules or themes, choose Empty.

```bash
bun run cms create-site "../empty site" --profile empty
cd "../empty site"
bun install --frozen-lockfile
bun run dev
```

Empty includes admin sign-in, site settings and the media library.
The module list in `site.config.ts` is empty, so `/` returns 404. To run
multiple sites concurrently, give each site its own `PORT`, `POSTGRES_PORT`
and `COMPOSE_PROJECT_NAME` before first launch. Keep the existing project
name and database volume when restarting a site.

See the [theme guide](docs/THEME_AUTHORING.md) to build your
own theme. Site search is available at `/search`.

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

## Using the CMS

Use Pages (Страницы) for standalone pages, including `home` for the front page.
Pages open directly on the canvas. Add blocks, adjust their properties and save
manually. Posts (Записи) open in a rich text editor with links, images and a
separate cover. After the first manual save, the text editor saves the working
copy four seconds after you stop typing. Both editors can preview unsaved content.

Editors manage nested categories and tags in Terms (Термины). Authors can assign
them to their posts. Save a draft to create a translation or browse revision
history. Translations start as drafts.
Select terms in the target language and review SEO settings, including the social
image and indexing preferences. Restoring a revision updates the working copy.
Publish it to change the public version.

The blog lives at `/blog`, with posts at `/blog/:slug`, term archives at
`/category/:slug` and `/tag/:slug`, and RSS at `/rss.xml`. Russian is the default.
English URLs use the `/en/` prefix, including `/en/rss.xml`. The sitemap index
at `/sitemap.xml` links to `/sitemap-ru.xml`, `/sitemap-en.xml` and any additional
parts. For a single-language site, keep
`export const locales = [defaultLocale] as const;` in `site.locales.ts`.
When upgrading, move your existing `defaultLocale` and `locales` values
from the previous `cms.config.ts` to [site.locales.ts](site.locales.ts).
Preserve the order and default language to keep URLs stable. The compatibility
file [cms.config.ts](cms.config.ts) still exports the locales and CMS schemas.
Repeated seeding preserves saved site names and taglines.

When upgrading, check contact form consent for every enabled language, rebuild
assets, run `bun run cms migrate` and restart the server. For more about the CMS
editors, see the [builder guide in Russian](docs/page-builder.ru.md).

### Additional content types

In [site.config.ts](site.config.ts), extend the built-in CMS configuration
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
[upgrade instructions](docs/DEPLOYMENT.md#upgrading-routes-for-additional-types).

## Building a module

To try the portable format with Site Users, set `ZVENO_EXTENSION_SIGNING_KEY_FILE`
to the path of the publisher's Ed25519 private key. Run
`bun run cms module build modules/site-users`. The command writes
`dist/module-site-users-0.1.1.zip` and prints its SHA-256 digest.
`site.config.ts` determines which modules run by default. An Empty test site
can also boot an accepted generation with prepared CMS, Builder, Site Users and theme packages.

See the [format, temporary key example and ZIP verification](docs/EXTENSIONS.md).

## Project checks

`bun run check` checks types and source files, builds both themes, the admin
panel and client components, then runs the tests.

After changing package exports or dependencies, run `bun run packages:check`.
It installs Zveno packages from local tarballs in a temporary project
outside the repository, checks types, builds the admin panel and tests server
responses with CMS, Builder and Site Users enabled. Third-party dependencies
may require npm access. The temporary project is removed after the check.

For PostgreSQL integration tests, set `TEST_DATABASE_URL` to a separate test
database with permission to create schemas. Each test migrates and removes its
own schema. The tests never fall back to the site's `DATABASE_URL`.

```bash
bun run test:auth-db
bun run test:media-db
bun run test:cms-db
bun run test:empty-db
TEST_BUILDER_DB=1 bun test --isolate tests/builder-db.test.ts
TEST_RESET_DB=1 bun test --isolate --timeout 30000 tests/db-safety.test.ts
```

For `bun run test:site-users-db`, set `TEST_DATABASE_URL_SECOND` to a second
test database. The suite checks the packaged Site Users migration and sign-in,
visitor and editor sessions, isolation between
two sites, permission revocation and WebSocket shutdown. Two schemas in the
same database will fail this check.

To test the images, set `TEST_DEPLOY_IMAGE` to the CMS image and
`TEST_DEPLOY_EMPTY_IMAGE` to the image built in the Empty directory.
Run `bun test --isolate --timeout 150000 tests/deploy-roles.test.ts` from the
repository root. The suite uses disposable Compose projects and restarts
PostgreSQL in the Empty project.

Run `bun run test:s3` only with a dedicated test bucket. The tests grant public
read access to its objects.

To clear **all tables** in a disposable development schema, set
`DEV_DATABASE_URL` to a separate database URL with a single
`?search_path=zveno_dev_local`. The schema must already exist and its name
must start with `zveno_dev_`. Confirm the exact name with
`NODE_ENV=development bun run db:reset --confirm=zveno_dev_local`.
The command refuses schemas that contain partitioned tables or partitions.
To rebuild the tables, run `DATABASE_URL="$DEV_DATABASE_URL" bun run db:migrate`.

## Contact form

Publish a privacy policy and prepare the consent text. Supply the actual
text and the local path of the published policy in `site.config.ts`.

```ts
createCmsModule({
  contact: {
    enabled: true,
    consent: {
      ru: { text: consentTextRu, privacyUrl: '/privacy' },
      en: { text: consentTextEn, privacyUrl: '/en/privacy' },
    },
  },
})
```

Define `consentTextRu` and `consentTextEn` and replace the example paths with your own.
Generate a unique `REQUEST_TOKEN_SECRET` for this installation with
`openssl rand -hex 32`. Restart the site and open `/contact`. Administrators
can review submissions in the admin panel under “Обращения” (Inquiries).

## Admin sessions

When upgrading, stop the old Zveno processes, run `bun run cms migrate`,
then start the new version. Migration `core-0006-session-role` adds the
role at sign-in to `sessions`. Earlier sessions lack this information,
so everyone using the admin panel must sign in again. Accounts and
passwords are preserved.

A session lasts seven days. When less than six days remain, an API request
extends the session to seven days from that request. Even with continuous
activity, the session ends 30 days after sign-in.

Use the corresponding command to change a password or role.

```bash
bun run cms user password --email editor@example.com
bun run cms user role --email editor@example.com --role editor
```

Changing the password or role revokes all sessions for that account in
the same transaction. New privileges take effect on the next sign-in.
Direct edits to `users` bypass revocation. If you supply a custom
[`AuthStore`](packages/kernel/src/auth/store.ts), have `createSession`
recheck the verified account under a lock and return `false` on a mismatch.
In `findSession`, read the session and user together, include the creation
time, and reject sessions whose original role is missing or has changed.

## Licensing

Copyright (c) 2026 Stepan Boyarkin

[Zveno](https://github.com/behappii/zveno) source code is available
under the [Mozilla Public License 2.0](LICENSE).
See [TRADEMARKS.md](TRADEMARKS.md) for the name and logos,
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES) for third-party components
and the [SIL Open Font License 1.1](design/fonts/OFL.txt) for Onest.

If you distribute a build with changes to MPL-2.0 files, make the corresponding
source files available to recipients and tell them where to obtain them.
The Zveno mirror contains the upstream project without your local changes.
