# Deploy Zveno on Linux

**English** · [Русский](DEPLOYMENT.ru.md)

Compose runs one Bun 1.5.0 process and PostgreSQL 17. A reverse proxy on
the host terminates HTTPS. PostgreSQL is available on the Compose network.
Zveno publishes its port on the host's IPv4 loopback interface.

## Prerequisites

Use Docker Engine 28 or later for loopback port binding, Docker Compose with
`--wait` support, a domain with a TLS certificate and an S3-compatible bucket.
See [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/).

Build the image and create the deployment environment file from the repository root.

```bash
docker build -t zveno:base .
install -m 600 .env.deploy.example .env.deploy
```

Configure `.env.deploy`.

- Set `PUBLIC_ORIGIN` to the exact HTTPS origin visitors use, with no path
  or trailing slash. `ZVENO_HTTP_PORT` is the host loopback port (default 3000).
- Generate three distinct passwords with separate calls to `openssl rand -hex 32`.
  Use `POSTGRES_PASSWORD` for the PostgreSQL bootstrap account. Preserve
  the current password for an existing volume. Use new 64-character
  lowercase hex strings for `ZVENO_OWNER_PASSWORD` and `ZVENO_APP_PASSWORD`.
  No URL encoding is needed.
- Generate a separate, persistent 64-character hexadecimal `REQUEST_TOKEN_SECRET`
  with another call to `openssl rand -hex 32`. Rotating it invalidates issued tokens.
- For staging and production keep `STORAGE=s3` and set `S3_BUCKET`,
  `S3_REGION` and `MEDIA_PUBLIC_URL`. For compatible services set `S3_ENDPOINT`
  and, if required, `S3_FORCE_PATH_STYLE=1`. Supply `S3_ACCESS_KEY_ID` and
  `S3_SECRET_ACCESS_KEY` together when using these credentials. Grant the
  app read, upload and delete access to objects in its bucket. Browsers
  fetch media over HTTPS from `MEDIA_PUBLIC_URL`, for example
  `https://media.example.com/zveno`. Use an origin separate from the admin
  panel. To test disk storage, set `STORAGE=disk`.
- `TRUST_PROXY=1` matches the single proxy below. It sets the client IP
  from the connection address. For other topologies, specify the trusted
  proxy addresses or CIDR ranges.
- `HTML_CACHE=1` enables caching of published CMS HTML. The default is `HTML_CACHE=0`.

Keep the environment file and secret backups separate from the source and image.
The project option `-p zveno` determines persistent volume names. Use the same
project name and environment file throughout.

## First launch

```bash
zveno_compose() {
  docker compose -p zveno --env-file .env.deploy -f compose.deploy.yml "$@"
}

zveno_compose config --quiet
zveno_compose up -d --wait postgres
zveno_compose run --rm -T bootstrap
zveno_compose run --rm operator bun run cms migrate
zveno_compose run --rm operator bun run cms user create --email admin@example.com --role admin
zveno_compose up -d --wait app
```

Enter the administrator password at the hidden prompt. With redirected input,
the CLI reads the first line of stdin. On a fresh installation migrations
create the schema. The CMS profile registers the Default theme on startup.
Create and publish content at `/admin`. Build the Empty image from a site
directory created with `--profile empty`. A site with no public modules or
required templates runs without a theme. Skip the theme and CMS sections
of this guide for Empty.

`bun run db:migrate` runs the same migration process. Concurrent runs on
one PostgreSQL schema wait until the current run finishes, including CMS
data updates. Fix any failure and rerun the command. The migration log
allows already committed migrations to be skipped.

### Updating the search index

When upgrading an installation without the `cms-search-index-v1` marker,
allow time for a one-time rebuild across all entries. The CMS then updates
the index as publications change. Migrations skip completed versions of
each backfill. Each task commits its changes and journal marker in the same
transaction. After a failure, fix the cause and retry.

To repair missing or damaged search rows, pause content writes and run
the following command as part of the usual upgrade procedure. It also
applies pending site migrations.

```bash
zveno_compose run --rm operator bun run cms migrate --force-backfill cms-search-index
```

From source, run `bun run cms migrate --force-backfill cms-search-index`.
Only tasks that explicitly support a forced rerun accept this option.
Rebuilding search preserves localized settings. If the journal contains a
newer task version, use a compatible build or follow the rollback procedure.

### Upgrading routes for additional types

For sites with [additional CMS types](../README.md#additional-content-types),
verify route prefixes, back up the site, pause content writes and run the
usual migration. Sites with only pages and posts skip both tasks.

- `cms-entry-routes-v1` moves legacy redirects using the owning entry's type
  and locale. For example, a product redirect from `/old` to `/camera` moves
  to `/products/old` with destination `/products/camera`, freeing `/old` for
  a page. A conflict with another entry or redirect rolls back the task.
  Check the reported ID and path, resolve the conflict and retry.
- `cms-search-extra-types-v1` checks publications of additional types and
  restores missing or stale search documents from published revisions.
  It keeps current documents intact.

If you re-enable a type or locale that was disabled during migration, rerun
the redirect task. From source, run
`bun run cms migrate --force-backfill cms-entry-routes`. With Compose, use
the `operator` service with the database owner's permissions.

```bash
zveno_compose run --rm operator bun run cms migrate --force-backfill cms-entry-routes
```

Plan a separate link migration if you change an existing prefix. To render
products with slugs `home` and `about` as ordinary entries, upgrade an
installed Default theme with the ZIP for version 1.1.1 or later. In custom themes check
`entry.type === 'page'` before applying special layouts for those pages.

## PostgreSQL roles and existing volumes

| Service | Role | Purpose |
| --- | --- | --- |
| `postgres`, one-off `bootstrap` | `zveno` | Initialize a dedicated cluster, provision roles and transfer ownership |
| `operator` | `zveno_owner` | Own the database, migrate, back up and transfer sites |
| `app` | `zveno_app` | Read and change site rows and use sequences |

After migration 0009 the web role reads admin accounts. For row locking on
login it has update permission only on `users.created_at`. Use `operator`
to create administrators, change roles or passwords, or
[transfer ownership](EXTENSIONS.md#installation-owner). For ownership
and retained media, the web role can read only the three owner state fields
and the IDs of protected files.

Use `run --rm` for `bootstrap` and `operator`. A regular `up` skips them.
The app receives only its own database password via `PGPASSWORD`. Restrict
access to Docker and the environment file. Use `config --quiet` to validate
settings because the full configuration contains secrets.

`bootstrap` passes passwords in SQL. It disables built-in
[PostgreSQL statement logging](https://www.postgresql.org/docs/17/runtime-config-logging.html)
for those commands in its own connection. Before running it, verify that
external audit tools, activity monitors and proxies do not capture those
commands. Restrict access to the administrative connection and logs.

On the dedicated Compose cluster, `bootstrap` transfers tables and sequences
owned by `zveno` in `public` to the new owner. If role names are already
in use outside this deployment, stop and investigate ownership. Use a
separate DBA procedure for shared databases. Rerunning the command sets
both role passwords from the environment. Run `cms migrate` as `operator`
after every bootstrap and restore, before starting the application. This
removes the previous [default privileges](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html).
New tables and sequences receive grants during migration reconciliation.
The `extension_` prefix is reserved for operator data. The web role can
read release membership and submit requests. It cannot change trusted
versions, grants, the active generation or operation history. It cannot
access migration history, create tables or administer roles.

[Extension packages](EXTENSIONS.md) require Compose support for
`volume.subpath`. Run `operator` first to initialize the `releases` volume.
The application mounts only its `extensions` directory, read-only. Keep
accepted packages with the corresponding database backup.

1. Keep the previous Compose file, image and environment. Stop writes
   and take a consistent backup as shown below using the old role
   `-U zveno`. Rehearse on a copy with incoming traffic disabled. Keep
   the same project and volume. Add the two new passwords and remove
   `POSTGRES_PASSWORD_URLENCODED` from the new environment file.
2. Follow the first launch steps through migration. Skip administrator
   creation. Start the app and check sign-in, editing, publication, search,
   themes and media upload before routing traffic. Repeat on the target
   volume during the scheduled maintenance window.
3. On incompatibility restore the old image, Compose file, environment
   and data snapshot together. To restore into a new cluster, run
   `bootstrap` first and restore into the empty database with
   `zveno_compose exec -T postgres pg_restore -U zveno_owner -d zveno --no-owner --no-acl --single-transaction < "$backup_dir/database.dump"`.
   Restore themes and media, migrate with `operator`, then repeat the checks
   before accepting traffic.
4. After verification and the rollback window, rotate the superuser
   password previously supplied in the app URL. Open
   `zveno_compose exec postgres psql -U zveno -d zveno`, run
   `\password zveno` and update `POSTGRES_PASSWORD` in the protected
   environment file. Recreate the PostgreSQL container on the same
   volume during maintenance. Editing the environment file alone leaves
   the existing password unchanged. Retire old containers and restrict
   access to previous backups.

## Theme access after an upgrade

Migration `core-0006-session-role` requires a new admin sign-in. Rebuild the
image including the admin UI. Administrators retain `themes.manage` for
appearance settings and selecting installed themes. The default
`THEME_CODE_INSTALL=0` disables ZIP uploads and theme removal. With an empty
`THEME_PIN` the server still runs all installed themes at startup, including
inactive ones. Review them before upgrading.

To temporarily allow installation, leave `THEME_PIN` empty, set
`THEME_CODE_INSTALL=1` and recreate the app with `zveno_compose up -d --wait app`.
Only the [installation owner](EXTENSIONS.md#installation-owner) who signs
in after startup receives `themes.install`. Assign an owner before uploading a ZIP.
Sign in again after each restart to install a theme. Only use reviewed
archives. Check `theme.code` events, restore `0` and recreate the app.

To run only the reviewed theme in the image, set `THEME_PIN=builtin` with
`THEME_CODE_INSTALL=0` and recreate the app. It loads `/app/builtin/default`
without importing code from the volume or changing the registry selection.
Appearance settings remain available. Switching and previews are disabled.
Theme code has the server's privileges. Protect the image and bundle from
writes by the web process. Review the entire volume before clearing the pin.
See [theme permissions and rollback](THEME_AUTHORING.md#pinning-a-theme-and-rolling-back).

## Contact submission retention

If the contact form is enabled, schedule daily cleanup after the first
migration. Both the app and operator images include the command. The
`zveno_app` role has sufficient privileges. Check the count and UTC cutoff
first. Only `--apply` deletes submissions older than 90 days. A submission
exactly at the cutoff remains until a later run.

```bash
zveno_compose exec -T app bun run forms:purge --dry-run
zveno_compose exec -T app bun run forms:purge --apply
```

The CMS module owns this command. Running `bun run forms:purge` without
arguments only counts expired submissions. The equivalent module command
is `bun run cms maintenance cms forms:purge --dry-run`. If the module is
disabled or the command is missing, both invocations return JSON with
status `unavailable` and exit code 1 before opening a database connection.
Before disabling the CMS, stop the job and arrange how to enforce retention
for submissions already collected.

This host crontab entry runs daily at 03:15 local time. Adjust the path and
project name. Monitor missed runs and nonzero exit codes.

```cron
15 3 * * * cd /srv/zveno && docker compose -p zveno --env-file .env.deploy -f compose.deploy.yml exec -T app bun run forms:purge --apply
```

The container has no built-in scheduler. Pause the job for transfers and
restores. Purging leaves existing dumps and exports unchanged. Restrict
access and expire backups according to the site's retention policy. After
restoration, review and purge expired submissions before reopening the site.

## HTML cache

Set `HTML_CACHE=1` or `true` to enable the cache, `false` or `0` to disable
it. Caching is off by default. A single Zveno process caches published pages,
posts and the CMS archive for anonymous GET requests without query parameters.
Entries expire after 60 seconds at most. Limits are 256 documents, 16 MiB of
HTML in total and 256 KiB per document. Browser and proxy HTTP headers stay intact.

Admin changes invalidate the running process's cache. After manual database
edits, run `zveno_compose restart app`. To troubleshoot, set `HTML_CACHE=0`
in `.env.deploy` and apply with `zveno_compose up -d --wait app`.

## RSS and sitemaps

RSS queries up to 50 of the latest indexable posts in the requested language.
Both RSS and sitemaps keep the `Cache-Control: no-store` response header.

Each CMS process caches the sitemap index and file boundaries for up to
60 seconds. It keeps up to 16 MiB of sitemap file XML in total. For files
that do not fit, the CMS queries the corresponding range of entries and their
translations. This cache operates independently of `HTML_CACHE`.

Publishing, unpublishing or deleting an entry in the CMS invalidates the cache
in that process. Saving a draft leaves the sitemap unchanged. After manual
database edits or writes from another process, wait for the cache to expire
or run `zveno_compose restart app`.

## HTTPS and WebSocket

This example uses Nginx on the same host. Put `map` and `server` in the
`http` context. Adjust the domain, port and certificate paths. Preserve
Upgrade forwarding for the private board. See [WebSocket proxying](https://nginx.org/en/docs/http/websocket.html).

```nginx
log_format zveno_safe '$status $request_time';

map $http_upgrade $zveno_connection {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl;
    server_name zveno.example.com;
    access_log /var/log/nginx/zveno-access.log zveno_safe;
    ssl_certificate /etc/ssl/zveno/fullchain.pem;
    ssl_certificate_key /etc/ssl/zveno/privkey.pem;

    client_max_body_size 60m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $zveno_connection;
    }
}
```

The request body limit must accommodate files and multipart overhead.
Check the proxy limit when increasing `MEDIA_MAX_BYTES`.

### Logging

Put `log_format` and `map` in the `http` context. This example logs only
status and duration. Check inherited settings and individual `location`
blocks. Proxy errors and CDN, database or S3 logs can include client
addresses and URLs. Restrict access, retention and forwarding to third parties.

The web server generates a `requestId` to correlate events. Completion
records include the event, route template and status. Raw URLs, client
addresses, headers and exception text are excluded. Arbitrary Fastify
messages become `framework_log`. In extensions use `logFields` and
`requestLogFields` with fixed event names and trusted metadata. Direct
console output and separate loggers are outside this filter. Startup
failure events distinguish configuration, theme bootstrap, application
initialization and listening on the port.

### Verification

```bash
zveno_compose ps
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS https://zveno.example.com/api/ready
```

`/api/health` checks HTTP availability even during a database outage.
Compose uses `/api/ready` to check access to the PostgreSQL tables for users,
sessions, settings, media, ownership and retained file references.
If the site requires a theme, it also checks
the manifest, server entry and a sample render. Success returns HTTP 200.
Failures and timeouts return 503. Asynchronous operations share a 1.5-second
deadline. Synchronous code in a trusted theme can block the whole process.

Separately, check a published URL and a media file from outside the container.
For example, after publishing the home page run
`curl -fsS https://zveno.example.com/`. Empty returns 404 at the root URL.
Sign in at `/admin`, upload an image and check its public URL. For S3 that URL
should start with `MEDIA_PUBLIC_URL`.

## Data, upgrades and recovery

| Location | Contents |
| --- | --- |
| `postgres-data` volume | Users, content, settings, theme and extension registries, active theme and accepted generation |
| `themes` volume | Installed themes under `/data/themes/<name>/<version>` |
| `releases` volume | Installed extension archives and extracted files under `/data/extensions` |
| S3 bucket | Images, variants and SVG theme logos |
| `uploads` volume | Test media with `STORAGE=disk` |

The image includes Default at `/app/builtin/default`. With an empty
`THEME_PIN`, a fresh installation
copies it to the themes volume and registers the version from the manifest.
Recreating the container preserves installed versions and the active theme.

To move to a clean installation, stop the app and follow the export, check
and import steps in [Site transfer](SITE_TRANSFER.md). The guide covers the
operator image and switching storage adapters. Export v1 omits extension files.
Keep a full backup to restore the accepted generation.

Build a separately tagged image before upgrading. Stop the app and pause extension installations for the
consistent backup and migrations. Use an absolute path to a private backup
directory outside the repository.

```bash
backup_root="$HOME/.local/state/zveno/backups"
install -d -m 700 "$backup_root"
backup_dir=$(mktemp -d "$backup_root/zveno-backup.XXXXXXXX")
zveno_compose stop app
zveno_compose exec -T postgres pg_dump -U zveno_owner -d zveno -Fc --no-acl > "$backup_dir/database.dump"
zveno_compose run --rm --no-deps -T app tar -C /data --exclude=themes/.runtime -cf - themes > "$backup_dir/themes.tar"
zveno_compose run --rm --no-deps -T operator tar -C /data -cf - extensions > "$backup_dir/extensions.tar"
```

Only `extensions` belongs in the archive. Keep `staging` temporary.
Test recovery in a separate project with an empty `releases` volume and
the app stopped. Restore the database, themes and media from the same
backup. Before starting the app, extract the trusted archive with
`zveno_compose run --rm --no-deps -T operator tar -C /data -xf - < "$backup_dir/extensions.tar"`.
Check the generation with `zveno_compose run --rm operator bun run cms extension compare`
and verify that each accepted version has a matching hash directory in the volume.

Back up S3 objects or archive the `uploads` volume the same way for disk
storage. Keep the dump, themes, extensions, media backup, image version and deployment
settings together in secure storage. Test restoration in a separate Compose
project. Set `ZVENO_IMAGE` to the new tag, run
`zveno_compose run --rm operator bun run cms migrate` followed by
`zveno_compose up -d --wait app` and repeat the HTTPS checks.
To roll back an incompatible migration, restore the pre-upgrade data set
and run the matching image version.

Reuse the existing volumes when recreating containers. **`docker compose down -v`
deletes project volumes.** With an empty `THEME_PIN`, if the registry references a missing theme version,
the server stops with `server_initialization_failed`. Restore themes and the database
from the same backup, check file ownership in the themes volume and restart.
If an empty database encounters an existing themes directory, restore the
matching database or use a new volume for a fresh installation. A single
complete Default build can be left by an interrupted first installation.
In this case the server registers the version from its manifest.

## Media migration and deletion retries

Stop earlier processes and run `bun run cms migrate` before starting a release
with `core-0005-media-deletion`. Existing rows start with the deletion flag off.
No disk or S3 key changes are required. Older writers do not check the flag
and must not run alongside this release.

An interrupted deletion leaves its record in the media library for retry.
New content cannot reference it. Restore storage access and retry deletion
of the same item. Export stops and reports the pending ID. Do not clear the
flag manually because some variants may already be gone. Run media rekey
with the application stopped.

Modules that write media references check new IDs with
`context.media.exists(ids, { transaction: tx })` in the transaction that
commits the references. Read through the supplied `context.db` in
`mediaUsage`. Verify physical files outside transactions. Pass
`context.media` as the second argument when constructing
`PostgresBuilderStore` directly. The standard `withBuilder` does this
automatically. If you inject built-in PostgreSQL stores for CMS, builder,
media or themes, construct them with the same `database.db` object passed
to `createApp`. A second Drizzle wrapper counts as a separate instance.
Startup fails on a mismatch. When overriding `findByMediaId`, forward its
second argument to the base implementation.
Custom media adapters should implement `existingIds` and
`reserveRemoval` with the locking guarantees of PostgresMediaStore.
