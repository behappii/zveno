import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { createDb } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { packageKey } from '@zveno/extension-kit';
import { readReleaseDirectory } from '@zveno/extension-runtime';
import { planReleaseChange, releaseChange } from './lib/extension-lifecycle.ts';
import { runManagedMigrations } from './lib/managed-migrations.ts';
import { digest, inspectCandidate, readOperatorCatalog } from './lib/operator-catalog.ts';
import { assertServiceSdk } from './lib/service-sdk.ts';
import { deployGrants } from './migrate.ts';

const message = z.strictObject({
  url: z.string().min(1), deploy: z.boolean(), root: z.string().min(1), dir: z.string().min(1),
  site: z.strictObject({ name: z.string(), locales: z.array(z.string()), defaultLocale: z.string() }),
  request: releaseChange, digest,
});

async function apply(input: unknown) {
  const { root, dir, url, deploy, site, request, digest } = message.parse(input);
  const { db, close } = createDb(url);
  try {
    // Use only the Empty host contract and the operator's catalog. Never
    // import site.config, the app entry, UI, theme or SSR in this process.
    const ctx = { root, dir, db, site: { ...site, modules: [], coreMigrations } };
    async function approvedPlan() {
      const current = await planReleaseChange(ctx, request);
      if (current.digest !== digest) throw new Error('Stale plan');
      return current;
    }
    const plan = await approvedPlan();
    const pkg = plan.packages.find(item => item.enabled && packageKey(item) === request.key);
    const candidate = pkg && plan.candidates.get(pkg.sha256);
    if (!pkg || !candidate) throw new Error('Missing candidate');
    const { policy } = candidate;
    await runManagedMigrations({
      url, root, site, pkg, generation: plan.generation, owner: plan.owner,
      sqlApproved: !!policy.sql, serviceApproved: !!policy.service,
      async reauthorize() { await approvedPlan(); },
      async loadService(directory) {
        const entry = pkg.manifest.entrypoints.service;
        if (entry !== 'service/index.js' || !policy.service || policy.sha256 !== pkg.sha256) {
          throw new Error('Missing service approval');
        }
        const file = await realpath(join(directory, entry));
        assertServiceSdk(file);
        return (await import(pathToFileURL(file).href)).default;
      },
      async verifyCatalog() {
        // The transaction may now own DDL locks. Only inspect operator
        // files here, without querying the site on a second connection.
        const catalog = await readOperatorCatalog(dir);
        for (const [sha256, original] of plan.candidates) {
          const current = await inspectCandidate(catalog, sha256);
          if (!isDeepStrictEqual(current.policy, original.policy)) throw new Error('Release approval changed');
          await readReleaseDirectory(root, current.entry);
        }
      },
      deployGrants: deploy ? deployGrants : undefined,
    });
  } finally { await close(); }
}

if (import.meta.main) {
  if (!process.connected) process.exit(1);
  process.once('disconnect', () => process.exit(1));
  process.once('message', input => {
    void apply(input).then(() => {
      process.send?.('applied', () => process.exit(0));
    }).catch(() => process.exit(1));
  });
}
