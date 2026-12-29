# Zveno extension packages

**English** · [Русский](EXTENSIONS.ru.md)

X1 supports building a server module and verifying its ZIP offline. The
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

The command creates `dist/module-site-users-0.1.0.zip` and prints its SHA-256
digest. Verify it with the public key in the same terminal.

```bash
bun --no-env-file -e '
  import { readFileSync } from "node:fs";
  import { createPublicKey } from "node:crypto";
  import { verifyExtensionArchive } from "@zveno/extension-kit";
  const publicKey = createPublicKey(readFileSync(process.env.KEY_DIR + "/verify.pem"));
  const bytes = readFileSync("dist/module-site-users-0.1.0.zip");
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
Version resolution is planned for X2.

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
