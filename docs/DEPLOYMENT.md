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
- Put the PostgreSQL password in `POSTGRES_PASSWORD` and its URL component
  encoding in `POSTGRES_PASSWORD_URLENCODED`. Both values are identical for
  passwords generated with `openssl rand -hex 32`. For special characters,
  single-quote the original value according to Compose environment file syntax.
  Encode `@` as `%40`, `:` as `%3A` and `%` as `%25`. The app connects to
  the database at `postgres`. PostgreSQL initializes the password when
  creating an empty database volume.
- Generate a separate, persistent 64-character hexadecimal `REQUEST_TOKEN_SECRET`
  with a second call to `openssl rand -hex 32`. Rotating it invalidates issued tokens.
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
zveno_compose run --rm app bun run cms migrate
zveno_compose run --rm app bun run cms user create --email admin@example.com --role admin
zveno_compose up -d --wait app
```

Enter the administrator password at the hidden prompt. With redirected input,
the CLI reads the first line of stdin. On a fresh installation migrations
create the schema and the server registers the Default theme on startup.
Create and publish content at `/admin`.

`bun run db:migrate` runs the same migration process. Concurrent runs on
one PostgreSQL schema wait until the current run finishes, including CMS
data updates. Fix any failure and rerun the command. The migration log
allows already committed migrations to be skipped.

## HTML cache

Set `HTML_CACHE=1` or `true` to enable the cache, `false` or `0` to disable
it. Caching is off by default. A single Zveno process caches published pages,
posts and the CMS archive for anonymous GET requests without query parameters.
Entries expire after 60 seconds at most. Limits are 256 documents, 16 MiB of
HTML in total and 256 KiB per document. Browser and proxy HTTP headers stay intact.

Admin changes invalidate the running process's cache. After manual database
edits, run `zveno_compose restart app`. To troubleshoot, set `HTML_CACHE=0`
in `.env.deploy` and apply with `zveno_compose up -d --wait app`.

## HTTPS and WebSocket

This example uses Nginx on the same host. Put `map` and `server` in the
`http` context. Adjust the domain, port and certificate paths. Preserve
Upgrade forwarding for the private board. See [WebSocket proxying](https://nginx.org/en/docs/http/websocket.html).

```nginx
map $http_upgrade $zveno_connection {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl;
    server_name zveno.example.com;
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

### Verification

```bash
zveno_compose ps
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS https://zveno.example.com/api/health
curl -fsS https://zveno.example.com/
```

`/api/health` checks HTTP availability. Wait for PostgreSQL readiness,
confirm that migrations succeeded and open a working route. Sign in at
`/admin` and upload an image to the media library. Check that the browser
loads it from `MEDIA_PUBLIC_URL`.

## Data, upgrades and recovery

| Location | Contents |
| --- | --- |
| `postgres-data` volume | Users, content, settings, theme registry and active theme selection |
| `themes` volume | Installed themes under `/data/themes/<name>/<version>` |
| S3 bucket | Images, variants and SVG theme logos |
| `uploads` volume | Test media with `STORAGE=disk` |

The image includes Default at `/app/builtin/default`. An empty installation
copies it to the themes volume and registers the version from the manifest.
Recreating the container preserves installed versions and the active theme.
Install a ZIP in the admin panel to change an installed theme version.

To move to a clean installation, stop the app and follow the export, check
and import steps in [Site transfer](SITE_TRANSFER.md). The guide covers the
operator image and switching storage adapters.

Build a separately tagged image before upgrading. Stop the app for the
consistent backup and migrations. Use an absolute path to a private backup
directory outside the repository.

```bash
backup_root="$HOME/.local/state/zveno/backups"
install -d -m 700 "$backup_root"
backup_dir=$(mktemp -d "$backup_root/zveno-backup.XXXXXXXX")
zveno_compose stop app
zveno_compose exec -T postgres pg_dump -U zveno -d zveno -Fc > "$backup_dir/database.dump"
zveno_compose run --rm --no-deps -T app tar -C /data --exclude=themes/.runtime -cf - themes > "$backup_dir/themes.tar"
```

Back up S3 objects or archive the `uploads` volume the same way for disk
storage. Keep the dump, themes, media backup, image version and deployment
settings together in secure storage. Test restoration in a separate Compose
project. Set `ZVENO_IMAGE` to the new tag, run
`zveno_compose run --rm app bun run cms migrate` followed by
`zveno_compose up -d --wait app` and repeat the HTTPS checks.
To roll back an incompatible migration, restore the pre-upgrade data set
and run the matching image version.

Reuse the existing volumes when recreating containers. **`docker compose down -v`
deletes project volumes.** If the registry references a missing theme version,
the server stops and logs its name and version. Restore themes and the database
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
