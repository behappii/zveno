# Zveno extension packages

**English** · [Русский](EXTENSIONS.ru.md)

You can build modules and themes, verify their ZIP files offline and run
an accepted generation on Empty. The server reads `site.config.ts` by default.
Building a ZIP does not install code,
run SQL or change a running site. The admin panel continues to use the
[existing theme format](THEME_AUTHORING.md).

## Try Site Users

Run these commands from the source project root with Bun 1.5.0 after
`bun install --frozen-lockfile`. This example creates a temporary key pair.
For real releases, keep the publisher's private key outside the source tree
and off the server that runs the site.

```bash
export KEY_DIR="$(mktemp -d)"
bun --no-env-file -e '
  import { generateKeyPairSync } from "node:crypto";
  import { writeFileSync } from "node:fs";
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(process.env.KEY_DIR + "/sign.pem",
    privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  writeFileSync(process.env.KEY_DIR + "/verify.pem",
    publicKey.export({ type: "spki", format: "pem" }), { flag: "wx" });
'
ZVENO_EXTENSION_SIGNING_KEY_FILE="$KEY_DIR/sign.pem" bun run cms module build modules/site-users
```

The command creates `dist/module-site-users-0.1.1.zip` and prints its SHA-256
digest. Verify it with the public key in the same terminal.

```bash
bun --no-env-file -e '
  import { readFileSync } from "node:fs";
  import { createPublicKey } from "node:crypto";
  import { verifyExtensionArchive } from "@zveno/extension-kit";
  const publicKey = createPublicKey(readFileSync(process.env.KEY_DIR + "/verify.pem"));
  const bytes = readFileSync("dist/module-site-users-0.1.1.zip");
  const { manifest, sha256 } = await verifyExtensionArchive(bytes, {
    publishers: new Map([["zveno", { publicKey }]]),
  });
  console.log(manifest.name, manifest.version, sha256);
'
```

The name `zveno` here refers only to the example key. For a third-party
archive, obtain the trusted public key through a separate channel. In
`publishers`, set `revoked: true` for a revoked key. If a trusted catalog
entry exists, also pass its SHA-256 digest of the entire ZIP as
`expectedSha256`. Remove the temporary keys in `$KEY_DIR` after testing.

## Publisher inputs

- [extension.json](../modules/site-users/extension.json) describes the
  release without `files`. Its version must match `package.json`.
- [src/extension.ts](../modules/site-users/src/extension.ts) provides the
  server module as its default export. Bun bundles local TypeScript files
  from `src/`. The host supplies shared dependencies. Supported imports
  include built-ins, SDK entry points listed in the [host dependency list](../scripts/lib/extension-platform.ts),
  `drizzle-orm`, `drizzle-orm/pg-core`, `parse5` and `zod`. The builder
  rejects native addons and dynamic dependencies.
- List SQL files in `migrations` in ascending numeric order. Supply a JSON
  object in `locales/<code>.json` for each language. List static assets
  under `zveno.extensionAssets` in `package.json`. Modules in this project's
  `modules/` directory use the shared `LICENSE` and `THIRD_PARTY_NOTICES`.
  For a standalone build, supply both files in the module directory.
- Site Users supports the theme's `site-users/auth` template and its own
  server-rendered HTML. Only the static build needs the Svelte source.
  To test migration and login, set `TEST_DATABASE_URL` and
  `TEST_DATABASE_URL_SECOND` to two dedicated PostgreSQL databases with
  schema creation privileges and run `bun run test:site-users-db`.

## Format 1

The ZIP root contains UTF-8 `extension.json` and `extension.sig`, a raw
64-byte Ed25519 signature over the exact manifest bytes. Each other file
has a `path`, byte `size` and lowercase `sha256` in `files`. The two
metadata files are excluded from this inventory.

`parseExtensionManifest(raw)` checks the structure. Required fields are
`formatVersion`, `kind` (`module`, `theme`, `plugin`), `name`, `version`,
`publisher`, `requires`, `dependencies`, `optionalDependencies`,
`capabilities`, `entrypoints`, `locales`, `migrations` and `files`.
Specify `core` and `moduleKit` in `requires` and use separate `admin`
and `ssr` requirements for those interfaces. Dependency keys have the
form `kind/name`. Versions support exact SemVer, caret and tilde ranges.

Modules and themes require `server/index.js`. For themes, verification also
checks the name, version and logo references in `theme.json`. Declarative
plugins may omit the server entry point. Verification does not grant
capabilities or sandbox trusted server code.

`verifyExtensionArchive` checks the publisher, signature, inventory and
payload in memory and returns `manifest`, `files` and `sha256` without
executing code. Use ZIP32 with Store or Deflate and no directory entries,
links, encryption, comments, extra fields or data descriptors. Default
limits are 50 MiB compressed, 200 MiB unpacked, 2,000 entries including
metadata and 1 MiB per manifest. Paths allow up to 512 ASCII characters
and 16 segments.

## How versions are selected

After migration `core-0007-extension-registry`, set the site's `DATABASE_URL`
and run `bun run cms extension compare`. It reports the accepted generation
ID and differences between enabled modules and `site.config.ts` by name
and version. A `null` generation means that the site has no recorded
release yet. An accepted empty release has its own ID. The command leaves
both the database and files unchanged.
In `source` mode the server performs the same comparison once at startup. When a generation
exists it logs `release_configuration_match` or `release_configuration_mismatch`.
After a failed migration, rerun it successfully to restore read access to
the registry before restarting the app.

`resolveRelease` from `@zveno/extension-kit` takes the current packages,
explicit changes, verified candidates and host API versions. It keeps
pinned versions and selects the highest compatible version of each new
required dependency. Conflicts report the dependency chain. The result
lists skipped integrations and reasons in `skippedOptional`. Resolution
needs no network and never imports extension code. If the search exceeds
4,096 attempts, supply exact versions for the reported chain.

Optional manifest fields include `requires.platforms` (such as
`["linux-arm64"]`), `publicPrefixes`, `permissions`, `blocks`, `builderBlocks`, `blockAliases`
and `templates`. These declarations allow early checks of platform support,
reserved paths, permissions and block names. Themes use the signed
`theme.json` file. Requested `capabilities` and approved `grants` are separate.

## Release storage

The operator verifies the ZIP and prepares it in `/data/staging`. It moves
the complete directory to `/data/extensions/<kind>/<name>/<version>/<sha256>/`.
The directory contains the payload, a normalized manifest and the original
signed `archive.zip`. The app sees only the finished packages, read-only.
Reusing a version requires an identical SHA-256 digest. Publisher changes
need explicit operator approval, including after removal. The source is
a local identifier without an address or credentials.

Each generation records exact versions, order, sources, grants and enabled
state. `readActiveRelease()` reads this snapshot with one query.
`readReleaseDirectory` checks the files. The active pointer and operation
history change in one transaction. A request using an obsolete generation
ID fails.

To test the registry, configure two test databases as for Site Users and run
`bun run test:extensions-db`. See the [deployment guide](DEPLOYMENT.md)
for database roles.

## Prepared admin pages, themes and islands

Publishers build trusted sources. While the example key above is still
available, run the following commands in the source project.

```bash
export ZVENO_EXTENSION_SIGNING_KEY_FILE="$KEY_DIR/sign.pem"
bun run cms extension build modules/cms
bun run cms extension build modules/builder
bun run cms extension build packages/theme-default
bun run cms extension build packages/theme-plain
```

Archives appear as `dist/<kind>-<name>-<version>.zip`. Bump the version
when releasing changed contents. A standalone theme declares its name
and version in both `theme.json` and `extension.json`. The original
`bun run cms theme build` command still supports source installations.

Each admin, SSR or island entry requires a matching capability and
operator grant. A standalone theme requires `ssr`. The build worker
receives paths to the sources and SDK without site configuration variables
or the signing key. It executes author code with the current user's access.
Use `verifyExtensionArchive` to check a ZIP from another party.
Running the publisher build on untrusted sources is unsafe.

| Purpose | Archive path | Behavior |
| --- | --- | --- |
| Module | `server/index.js` | Default export is a `ModuleDefinition`. Optional `compose(owners)` returns the same set of modules including this one. |
| Admin | `admin/index.js` | `mount(target, context)` loads the selected page and returns a disposer. Context version `0.1.0` includes locale, parameters, session API, navigation and an abort signal. |
| Module templates | `ssr/index.js` | A compatible theme override takes precedence over the module component. Required templates must pass startup probes. |
| Theme | `server/index.js` | Provides SSR and a shared Svelte server runtime. Theme and module compiler versions must match. |
| Islands | `islands/manifest.json` | Only used components add assets to HTML. Pass actual Svelte SSR output and matching props to `context.islands.render` for hydration. |

Reference source components with
`fileURLToPath(new URL('../admin/Edit.svelte', import.meta.url))`
or a corresponding path under `templates`, `blocks` or `islands`. The
server bundle uses an identifier such as `zveno:notes/admin/Edit`.
Keep site settings, tests and sibling module sources outside the import
graph. Set `zveno.extensionCanvas` in `package.json` to include SDK canvas
styles and tokens. Use `moduleAssetBase` for module fallback styles,
falling back to `assetBase` on a source installation.

A Builder target owner declares, for example,
`"builderTargets": [{"name": "property", "path": "/properties/:slug"}]`.
Only one active module may set `"builderHost": true`. That host reserves
the `properties` prefix. Omit the prefix from the target owner's `publicPrefixes`.

## Running an accepted generation

The default is `ZVENO_RELEASE_MODE=source`. To test on Empty, set
`ZVENO_RELEASE_MODE=registry`, configure `EXTENSIONS_DIR` (default
`/data/extensions`) and turn off `THEME_PIN` and `THEME_CODE_INSTALL`.
The external volume needs the host SDK. The image sets
`NODE_PATH=/app/node_modules`. When running from the project root, set
`NODE_PATH="$PWD/node_modules"` before `bun run start`. The operator must
first accept a generation and apply compatible migrations. Building a ZIP
does not perform these steps.

The server checks all active files and grants before importing code.
Changing executable code requires a new process. Shutdown closes subscriptions
and the next process uses a fresh HTML cache. To complete pages already
in flight, the server verifies assets from one prior generation. Previous
module files are retired when the module is disabled, the publisher changes
or grants are withdrawn. Server code is never served over HTTP.

After login the shell reads `GET /api/extensions/runtime`. Writes use the
`X-Zveno-Generation` captured by that tab. On `409 stale_generation`,
copy unsaved edits from the form before reloading. The client never
automatically retries a mutation.

- `server_release_sdk_mismatch` means the module cannot resolve the host
  SDK or a different copy shadows it. Check `NODE_PATH` before startup.
- On `server_release_ssr_incompatible`, rebuild the module and theme with
  SDK SSR 0.1.0 and the same Svelte compiler version. An old theme can
  still be used with its original source installation.
- On `server_registry_failed`, check the accepted generation, digests,
  volume access and empty module list in the Empty configuration.
  To return to source mode, restore the complete previous site and its
  matching database, then start with `source`. The switch is explicit.

## Installation owner

Migrate the source installation with the new core migrations first. Set
`DATABASE_URL` to an operator connection. Existing sites start without an
owner. Use a trusted terminal to view or change the assignment.

```sh
bun run cms extension owner show
bun run cms extension owner assign <site-id> <epoch> <admin-id>
bun run cms extension owner revoke <site-id> <epoch>
```

Verify the database and site. Substitute the current `siteId` and `epoch`
from `show`, and the numeric ID of an existing administrator in `users`.
Every assignment or revocation rotates the epoch. To transfer ownership,
use `assign` with another ID and sign in again.

Only one administrator may own the installation. A change invalidates both
users' sessions and pending confirmations. Demotion revokes ownership.
Promotion alone cannot restore it. Operators can audit `extension_owner_log`.
In source mode the owner can install executable themes only with
`THEME_CODE_INSTALL=1` after signing in since the server started.
Registry mode disallows that setting.

In Compose, use the `operator` service after
[preparing database roles](DEPLOYMENT.md). For example, run
`zveno_compose run --rm operator bun run cms extension owner show`.

## Adopting an existing site

Rehearse on a copy first. Keep the original sources, image, environment
and a [v1 backup](SITE_TRANSFER.md). Stop writes and background workers.
Run migrations from the current source checkout with the original module
selection. Check the owner with `extension owner show`. Adoption preserves
ownership. If the site has no owner, assign an existing administrator
separately. Installing code in the panel requires this assignment.

Use the operator's `DATABASE_URL` and the original source build. Set the
actual theme directory, media storage and, when applicable, `THEME_PIN=builtin`
and `BUILTIN_THEME_DIR`. Compose passes `THEME_PIN` to both services.
Applying requires PostgreSQL 17 with `public` as its current schema and
`pg_dump` 17. With Docker, use the original build's `transfer` target with
the site volumes, a read-only catalog mount and a separate protected
backup directory.

```sh
bun run cms extension adopt --inspect
bun run cms extension adopt --check /catalog
bun run cms extension adopt --apply /catalog --confirm <digest> --backup /backups/before-registry
```

1. Compare `siteId` and `sourceHash` from the first command with a reviewed
   installation and build. The fingerprint covers the v1 build configuration,
   module sources, migrations, theme files and pin. The report hashes state
   without printing setting values. The first two commands make no database
   changes. Review local edits, extra migrations and old ZIPs separately.
   A customized CMS needs a release supporting the same types, forms and rules.
   Check external imports and environment flags separately. Contact form
   options, for example, might depend on the environment and be absent
   from `transferConfig`. The hash covers declared build files, sources
   under `modules/<name>` and exported configuration. Check actual behavior
   on a copy.
2. Place the operator-approved files in `/catalog`. Only the operator may
   write this directory. Verify the source build and the new artifacts
   independently. Never automatically approve hashes from an unverified site.
3. Review the packages, versions, publishers, grants and active theme in
   `--check`. Supply the returned `digest`. Use a new backup destination
   outside the extension volume, uploads and themes. Applying creates and
   verifies the backup, stages packages and accepts the initial generation.
   The original SQL IDs stay in the journal. Repeating the same confirmation
   with unchanged inputs returns the same generation and `changed: false`.
4. If checks disagree, keep running in `source` mode and investigate the
   report. Test v1 restore on another empty installation with the original
   build. After adoption start Empty with the same locales and
   `ZVENO_RELEASE_MODE=registry`. Preserve the `EXTENSIONS_DIR` volume.
   Clear `THEME_PIN` and `THEME_CODE_INSTALL` in that process. The accepted
   generation carries the pinned theme selection. Check `/api/ready`, login,
   public pages, translations and logos before opening writes.

### Offline operator catalog

- `catalog.json` declares `formatVersion: 1`, a `publishers` array with
  `name`, `publicKey` (Ed25519, PEM SPKI) and optional `revoked`, and a
  `packages` array. Each package entry gives the full archive `sha256` and
  the list of `grants` for a single `<sha256>.zip` file. The publisher keeps
  the private signing key.
- For modules with storage, include `data` and `media` objects in that entry.
  See `modules/cms/data-policy.json` and `modules/cms/media-policy.json`
  for examples. These define the ordered list of tables to clear, retention
  periods and columns to inspect for media references. Review these rules
  independently of the ZIP supplier. Grant `sql: true` for new migrations
  and `service: true` for a service entry point separately per digest.
- `adoption.json` declares `formatVersion: 1` and a `sources` array. Each
  item maps a reviewed `sourceHash` to `packages`, an array of SHA-256
  digests for all matching module and theme archives. Exactly one entry
  must match. Old theme code gains no trust through adoption. The site
  retains `theme.active`, `theme.settings.*`, `$pinned` and custom SVGs.

### Module backfills during updates

For post-SQL data work, declare `entrypoints.service` as `service/index.js`,
request `database` and sign the `backfills` array. Use a unique
`<module-name>-` prefixed `id` and a positive integer `version` per task.
[The source file](../modules/cms/src/service.ts) default-exports a matching
array of `ModuleBackfill` objects in the same order. Keep the application
entry, admin and demo fixtures out of this build. Archives without a
service declaration remain supported.

The operator verifies the exact ZIP and the storage policy for every package
with database access. It checks approvals again under the migration lock.
Planning never runs package code. A release that only needs new SQL can
proceed with an explicit `sql` grant for that digest. Completed tasks need
no new JS grant. Service handlers receive the transaction, site name,
locales and default locale. Service bundles run privileged code. Review
both code and dependencies before granting `service` or `sql`. Migration
files cannot control the transaction. The operator verifies catalog files
again before commit. File changes and PostgreSQL cannot commit atomically.
Keep backfill work inside the database transaction. A rollback cannot undo
filesystem writes or calls to external systems.

Run `bun run cms migrate` on the source build before adoption. The
confirmation binds each task owner, ID and version. Adoption preserves the
existing `<id>-v<version>` markers. Core migration 0013 maps old markers
from the adopted release and adoption time. An ambiguous match blocks an
update until the operator verifies ownership against the original source
configuration and journal. Keep the markers intact. CMS 0.1.1 reuses
`cms-localized-settings-v1` and `cms-search-index-v1`.

### Confirmation and update journal

The operator's `planUpdate` binds a decision to a generation, owner and
specific administrator session. Plans expire after ten minutes and include
an `expiresAt` date of type `Date`. The session must be less than fifteen
minutes old during application. Sign-in
or ownership changes require a new confirmation. `applyUpdate` accepts
the plan ID and expected generation. Duplicate submissions of that plan
before publication return one operation ID. Use the ID to follow progress.

Core migration 0014 adds the plan and event history. Only one operation
may be in progress. Publishing the pointer and the `published` event shares
a transaction. The operator verifies the actual packages and approvals
again before `ready`. An unresolved operation keeps the slot occupied.
Keep the candidate files and journal intact. The journal uses the backup's
digest as `backup_ref` and omits paths, SQL, passwords and tokens.

A direct rollback requires an unchanged surrounding composition, the same
publisher, an approved previous ZIP and a compatible migration history.
Restore incompatible schemas to a separate destination.

### Requests from the application

After migration 0015, `postExtensionCommand` submits an action, extension
key, generation and, for version selection, the ZIP digest. Applying a
plan takes its ID and digest, the original generation and explicit consent
to any new grants. The server resolves the owner from the login session.
The protocol accepts no shell commands, SQL, paths or publisher keys.

The operator handles up to 128 outstanding requests with
`processExtensionCommand`. Each expires in two minutes. `readExtensionReply`
matches a reply to the request and original session. Cleanup keeps up to
256 replies for 15 minutes. An exact retry from the same fresh
session returns the existing operation ID even after the reply expires. Use `readExtensionStatus`
to follow progress. The web role cannot modify replies, generations or
the operation journal. Migrate the site before enabling the operator.
Legacy submissions without a session remain inert.

Owner verification relies on the application's login and session service.
Compromising the web process or its database role invalidates that trust.
Treat all server code in a release as trusted. Catalog approval and the
separate SQL and backfill grants remain under operator control. Keep the
operator's credentials, configuration and keys outside the application.

### Disabling, removing and retaining data

Installation saves verified files. Enabling separately activates code.
Stop the serving process and jobs before changing the composition.
Disabling preserves tables, revisions, unknown blocks, media references
and SQL history. Incomplete reference coverage aborts the change.
Write guards can prevent physical deletion of a document's author. Role
demotion remains available.

Only a disabled package with no mandatory dependents can have its files
removed. Data and publisher history remain. If an interruption leaves
`<EXTENSIONS_DIR>/<kind>/<name>/.retiring`, acceptance of this package is
blocked. Stop all operator processes, compare the journal, current and
previous generations, volume and backup. Confirm that the current generation
excludes the package and the previous one had it disabled. Only then use
`rmdir` on that exact empty marker directory and finish retirement for the
same generation. Never follow links or expire markers on a timer. If
uncertain keep the site in maintenance.

A separate data purge requires
a table and row count inventory, owner confirmation, a verified backup and
no live form reservations. It preserves tables and files in the media library.

Keep the existing form cleanup schedule. On an adopted site, use the
operator command even after removing CMS. Check the row counts first.
The command removes submissions older than 90 days and expired replay
reservations without loading CMS code.

```sh
bun run cms extension retention --dry-run
bun run cms extension retention --apply
```

## Develop a module in a neighboring directory

Run these commands from a source site. The neighboring `../notes` directory
must provide `extension.json` with `kind: "module"` and `src/extension.ts`
with a default `ModuleDefinition` export. Use the host `@zveno/module-kit`
SDK. A second copy can shadow it. Link trusted code only. It runs with the
developer's access to local files and the database.

```sh
bun run cms module link ../notes
bun run dev
```

The private `.zveno/modules.json` stays out of exports, generated sites and
images. Keep source directories separate from build output. In another
terminal, run `bun run cms module unlink notes` using the manifest name.
Unlink works even after the code has moved. If an update was interrupted,
make sure no other command is running before removing `.zveno/modules.json.tmp`.
Applied migrations and data remain in the database.

Vite uses a random port on `127.0.0.1` for local HTTP development. Visit the
exact admin URL printed in the terminal. Server edits start a new process.
Review any pending SQL and restart `bun run dev` to apply it. Unlink retires
the old process even if the remaining configuration is broken. Fix the
configuration and save again.

Svelte updates can restore text fields for up to five seconds. Restoration
skips ambiguous fields, passwords and payment fields. Navigation, further
typing or a `role="alert"` message cancels it. Save rich text before editing
the component. Pages with a custom CSP keep their built island files.
Restart Dev after editing an island on one of these pages.
