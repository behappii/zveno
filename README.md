# Zveno

**English** · [Русский](README.ru.md)

Zveno is a modular content management system built with TypeScript, Bun and
PostgreSQL. Editors manage pages and media in the admin panel. Developers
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

Install Bun 1.4.4 and create a dedicated PostgreSQL 17 database for the site.
Set the site name and enabled modules in [site.config.ts](site.config.ts).
Define locales and content types in [cms.config.ts](cms.config.ts).

From the site root, install dependencies and create the environment file.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Set `DATABASE_URL` in `.env`. If the site runs behind a reverse proxy,
set `PUBLIC_ORIGIN` to the public origin. Build the assets and start the site.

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

## Project checks

`bun run check` checks types and source files, builds both themes, the admin
panel and client components, then runs the tests. PostgreSQL and S3 integration
tests require separate test resources. Run them with `bun run test:auth-db`,
`bun run test:media-db` and `bun run test:s3`.

## Contact form

Publish a privacy policy and prepare the consent text. Supply the actual
text and the local path of the published policy in `site.config.ts`.

```ts
createCmsModule({
  contact: {
    enabled: true,
    consent: {
      [defaultLocale]: { text: consentText, privacyUrl: publishedPrivacyPath },
    },
  },
})
```

Define `consentText` and `publishedPrivacyPath` in the site configuration.
Generate a unique `REQUEST_TOKEN_SECRET` for this installation with
`openssl rand -hex 32`. Restart the site and open `/contact`. Administrators
can review submissions in the admin panel under “Обращения” (Inquiries).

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
