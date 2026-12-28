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

Install Bun 1.5.0 and create a dedicated PostgreSQL 17 database for the site.
Set the site name and enabled modules in [site.config.ts](site.config.ts).
Set locales in [cms.config.ts](cms.config.ts). The [CMS configuration](modules/cms/src/config.ts)
defines content types and taxonomies.

From the site root, install dependencies and create the environment file.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Set `DATABASE_URL` in `.env` for an existing database, or
[start PostgreSQL locally with Compose](#local-postgresql-with-compose).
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

For Linux, Docker Compose, HTTPS and S3, see the [deployment guide](docs/DEPLOYMENT.md).
For exports and restores on a clean installation, see [site transfer](docs/SITE_TRANSFER.md).

Run `bun run cms create-site /path/to/site` to create a separate site from
this template. See the [theme guide](docs/THEME_AUTHORING.md) to build your
own theme. Site search is available at `/search`.

### Local PostgreSQL with Compose

Generate a password with `openssl rand -hex 32` and put it in `POSTGRES_PASSWORD`
in `.env`. The `DATABASE_URL` from `.env.example` uses this password and
`POSTGRES_PORT`, which defaults to 5432. The database is published on IPv4
loopback. Use Docker Engine 28 or newer for loopback isolation.
[Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)

```bash
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d --wait postgres
```

When updating an existing development Compose installation, back up the database and
keep the same project and volume. Add `POSTGRES_PASSWORD` to the existing
`.env` and run the commands above. The image applies the password only
when it initializes a fresh volume. To change the password on an existing
volume, open `docker compose --env-file .env exec postgres psql -U zveno -d zveno`,
run `\password zveno`, and enter the new password twice. Exit with `\q`,
update `DATABASE_URL` to match `.env.example`, and restart Zveno.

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
English URLs use the `/en/` prefix. For a single-language site, keep
`export const locales = [defaultLocale] as const;` in `cms.config.ts`.
When upgrading, check contact form consent for every enabled language, rebuild
assets, run `bun run cms migrate` and restart the server. For more about the CMS
editors, see the [builder guide in Russian](docs/page-builder.ru.md).

## Project checks

`bun run check` checks types and source files, builds both themes, the admin
panel and client components, then runs the tests.

For PostgreSQL integration tests, set `TEST_DATABASE_URL` to a separate test
database with permission to create schemas. Each test migrates and removes its
own schema. The tests never fall back to the site's `DATABASE_URL`.

```bash
bun run test:auth-db
bun run test:media-db
bun run test:cms-db
TEST_BUILDER_DB=1 bun test --isolate tests/builder-db.test.ts
TEST_RESET_DB=1 bun test --isolate --timeout 30000 tests/db-safety.test.ts
```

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
