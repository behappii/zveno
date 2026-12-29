# Zveno site without modules

**English** · [Русский](empty-readme.ru.md)

Install Bun 1.5.0 and Docker Compose for development. Run these commands
from the site directory.

```sh
bun install --frozen-lockfile
bun run dev
```

Open `http://127.0.0.1:3000/admin`. Sign in as `admin@zveno.local` with
the password in `DEV_SEED_PASSWORD` in the generated `.env`. Keep that
file and the PostgreSQL volume. Press `Ctrl+C` before restarting.

To work on a trusted module next to your checkout, run
`bun run cms module link ../notes`. Use the name from `extension.json`
to detach it with `bun run cms module unlink notes`. The private link
list in `.zveno/modules.json` applies only in Dev.

The admin panel includes the media library and site settings. With no
public modules in `site.config.ts`, the site requires no theme and its
root URL returns 404. Use `/api/health` to check the process and
`/api/ready` to check readiness. Configure languages in `site.locales.ts`.

Run `bun run check` to check and build the project. For container setup,
see [deployment](../../docs/DEPLOYMENT.md).
