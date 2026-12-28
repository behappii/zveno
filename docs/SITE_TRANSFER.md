# Transfer a Zveno site

**English** · [Русский](SITE_TRANSFER.ru.md)

## Estimate before downtime

Run `bun run cms export --estimate` on the live source with the operator
configuration. In Compose, use the same transfer service and variables as
for export. The command reads the PostgreSQL catalog and installed themes.
It creates no dump and downloads no S3 objects.

The JSON field `files` counts the dump, distinct media objects and logos
(`objects`), and theme files (`themeFiles`). Exceeding 100,000 files exits
with status 1 and a message on stderr. If `manifestBytesUpperBound` exceeds
32 MiB, the command prints JSON with `fits: false` and exits with status 1.
The bound reserves space for the digits of unknown sizes.

`knownFileBytes` includes theme files and object sizes recorded in the
catalog. `unknownObjectSizes` counts objects with missing sizes.
`databaseBytesOnDisk` measures physical database storage. Compressed dump
size and disk space needs depend on the data. The `fits` flag concerns
format limits only. Repeat the estimate if the site changes. The final
export checks the limits and actual files again.

## Prepare the transfer

Stop the source and destination apps for the entire transfer. Stop jobs and
operator commands that write to PostgreSQL, the media library or the themes
directory. Only one operator should work on the destination until verification
is complete. Keep PostgreSQL running on both installations.

Prepare the destination with the same build and site configuration.
Use a dedicated empty PostgreSQL 17 database, a separate themes directory
and an empty disk volume or a new dedicated bucket. Check the connection
environment before every command. Do not run migrations, seed data or start
the server on the destination before importing. Disk directories may be absent
or contain only the standard empty `.gitkeep` file. Use separate, non-overlapping
paths for data and backups.

Version 1 bundles require an exact `buildId` match. Keep the original build
and configuration before upgrading. Restore an older bundle with the build
that created it, upgrade the restored installation and export again.
Never edit the manifest's `buildId` by hand.

The ID covers the site name, locales, module versions, each module's
`transferConfig`, `bun.lock`, `site.config.ts` and SQL migrations. It also
covers `site.locales.ts` and active modules' `<module>.config.ts` files
when present in the project root. The CMS contributes the active content
types and taxonomies. For custom modules, supply stable JSON data without
secrets. The manifest contains the resulting hash. Configure database and
storage connections separately.

Set the new `PUBLIC_ORIGIN`, PostgreSQL credentials, `REQUEST_TOKEN_SECRET`
and storage settings on the destination. For S3, set `MEDIA_PUBLIC_URL` for
the new bucket and grant the operator permission to list the bucket and write
objects. The operator needs read access to source S3 objects. You can switch
storage adapters in either direction. The new installation computes media
and logo URLs from its settings. Absolute links entered by authors stay unchanged.

If the source uses `THEME_PIN=builtin`, transfer the reviewed image or
bundle in `BUILTIN_THEME_DIR` separately. The export includes the registry
and installed themes. Supply the pinned bundle, set `THEME_PIN=builtin`,
its directory and `THEME_CODE_INSTALL=0` before starting the destination.
Verify the version and logos on the site.

## From source

In both working directories run `bun install --frozen-lockfile`. Check
`pg_dump --version` and `pg_restore --version`. Both tools and both servers
must use PostgreSQL 17. The CLI uses `DATABASE_URL` for one PostgreSQL instance
and the standard `public` schema for Zveno tables. The Zveno user may own
the destination database and must be able to create schemas and objects in `public`.

Prepare a secure parent directory. The final path `/secure/zveno-copy/site`
must not exist before export. Run this in the source installation.

```bash
bun run cms export /secure/zveno-copy/site
```

Transfer the entire directory over a private channel. In the destination
working directory run the following commands.

```bash
bun run cms import /secure/zveno-copy/site --check
bun run cms import /secure/zveno-copy/site --apply
bun run cms migrate
```

`--check` validates backup contents, compatibility and an empty destination.
`--apply` repeats the checks, places the files and restores the PostgreSQL
dump in one database transaction. `migrate` checks the log against the current
build and runs pending versions of CMS backfills. A restored search index
with a matching journal entry is preserved. If necessary, you can
[rebuild it explicitly](DEPLOYMENT.md#updating-the-search-index).
Before starting from source, build
the admin panel and islands with `bun run admin:build` and `bun run islands:build`.

## With Docker Compose

Build the operator image from the same checkout as the site image.
The standard `docker build -t zveno:base .` command builds the server image.

```bash
docker build --target transfer -t zveno:transfer .
```

The example uses `.env.source` and `.env.target` for the two installations.
Use the actual source Compose project name to stop its server and access its
volumes. Choose another project name for the destination. Create a private
host directory for the bind mount, writable by the operator's UID/GID 1000.
This example assumes a local user with UID/GID 1000.

```bash
transfer_root="$HOME/.local/state/zveno/transfer"
install -d -m 700 "$transfer_root"

source_compose() {
  docker compose -p zveno-source --env-file .env.source -f compose.deploy.yml "$@"
}
target_compose() {
  docker compose -p zveno-target --env-file .env.target -f compose.deploy.yml "$@"
}

source_compose stop app
ZVENO_IMAGE=zveno:transfer source_compose run --rm --no-deps -T \
  -v "$transfer_root:/transfer" operator bun run cms export /transfer/site

target_compose stop app
target_compose up -d --wait postgres
target_compose run --rm --no-deps -T bootstrap
ZVENO_IMAGE=zveno:transfer target_compose run --rm --no-deps -T \
  -v "$transfer_root:/transfer:ro" operator bun run cms import /transfer/site --check
ZVENO_IMAGE=zveno:transfer target_compose run --rm --no-deps -T \
  -v "$transfer_root:/transfer:ro" operator bun run cms import /transfer/site --apply
target_compose run --rm --no-deps -T operator bun run cms migrate
```

The Compose `operator` service exports, imports and migrates as
`zveno_owner`. Start only `postgres` and `bootstrap` before importing
on the destination. Role setup leaves the database empty for `--check`.
After restoration the migration grants the web role access to restored
objects. On an older source deployment complete the
[role transition](DEPLOYMENT.md#postgresql-roles-and-existing-volumes) before exporting.

For a separate host, transfer the backup directory and set `transfer_root`
there. With SELinux enabled, configure bind mount access. For example, use
`:Z` for writes and `:ro,Z` for reads if only these disposable containers
use the backup.

## Backup contents and first startup

A v1 directory contains `manifest.json`, `database.dump`, `objects/` and
`themes/`. The dump includes data from active and previously disabled
modules, schema, migration history, IDs and sequences. It excludes sessions,
login attempts, request counters and single-use form keys. Accounts, permissions
and password hashes are preserved. Users sign in again after cutover.
Normal theme cleanup handles copied pending SVG logos at startup.

The dump contains personal data and password hashes. Restrict access to
exports and restore only trusted backups. Restoration runs commands from
the dump and the server loads installed theme code. Store operator environment
secrets separately.

If `--apply` fails, the command indicates where uploaded files may remain.
Keep the destination stopped. Prepare a new clean destination or restore
the dedicated database, directories and bucket to a known empty state.
Repeat `--check` and `--apply` with the same backup.

Start the destination for verification before switching public traffic.
With Compose, run `target_compose up -d --wait app`. Check published pages
in the configured locales, admin and user sign-in, access to the existing
board, the active theme, media and logos at the new address. Create an entry
and verify it receives a new ID. Switch traffic after verification.

Rehearse the transfer with separate Compose projects and synthetic data.
See [deployment and recovery](DEPLOYMENT.md#data-upgrades-and-recovery).
