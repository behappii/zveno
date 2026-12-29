# Zveno extension packages

**English** · [Русский](EXTENSIONS.ru.md)

You can build a server module, verify its ZIP offline and compare versions. The
server still reads `site.config.ts`. Building a ZIP does not install code,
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
  from `src/`. The host supplies shared dependencies. X1 supports built-ins,
  `@zveno/db`, `@zveno/design`, `@zveno/module-kit`, `@zveno/theme-kit`,
  `drizzle-orm`, `drizzle-orm/pg-core` and `zod`. The current builder rejects
  native addons, dynamic dependencies and separate admin or SSR entry points.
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
The server performs the same comparison once at startup. When a generation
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
