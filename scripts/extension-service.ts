import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { createDb } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { packageKey } from '@zveno/extension-kit';
import type { MigrationQueries } from '@zveno/db/migrate';
import { pendingUpdate, readReleaseDirectory, readUpdateOperation, verifyGeneration } from '@zveno/extension-runtime';
import { assertExtensionActor } from '@zveno/kernel/auth/extension-actor';
import { planReleaseChange, releaseChange } from './lib/extension-lifecycle.ts';
import { runManagedMigrations } from './lib/managed-migrations.ts';
import { digest, inspectCandidate, readOperatorCatalog } from './lib/operator-catalog.ts';
import { assertServiceSdk } from './lib/service-sdk.ts';
import { deployGrants } from './migrate.ts';

const message = z.strictObject({
  url: z.string().min(1), deploy: z.boolean(), root: z.string().min(1), dir: z.string().min(1),
  site: z.strictObject({ name: z.string(), locales: z.array(z.string()), defaultLocale: z.string() }),
  request: releaseChange, digest, operationId: z.uuid().optional(),
});

async function apply(input: unknown) {
  const { root, dir, url, deploy, site, request, digest, operationId } = message.parse(input);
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
    async function checkOperation(tx: MigrationQueries) {
      const current = await pendingUpdate(tx);
      if (!current && !operationId) return;
      if (!operationId || current?.id !== operationId) throw new Error('Unexpected update operation');
      const op = await readUpdateOperation(tx, operationId);
      if (op.stage !== 'migrating' || !op.backupRef || op.digest !== digest || op.generation !== plan.generation) {
        throw new Error('Stale update operation');
      }
      await assertExtensionActor(tx, op.actor);
      if (op.targetDigest !== plan.targetDigest) throw new Error('Updated plan changed');
      await verifyGeneration(tx, root, op.target, plan.packages);
    }
    const { policy } = candidate;
    await runManagedMigrations({
      url, root, site, pkg, generation: plan.generation, owner: plan.owner,
      sqlApproved: !!policy.sql, serviceApproved: !!policy.service,
      async reauthorize(tx) { await checkOperation(tx); await approvedPlan(); },
      async loadService(directory) {
        const entry = pkg.manifest.entrypoints.service;
        if (entry !== 'service/index.js' || !policy.service || policy.sha256 !== pkg.sha256) {
          throw new Error('Missing service approval');
        }
        const file = await realpath(join(directory, entry));
        assertServiceSdk(file);
        return (await import(pathToFileURL(file).href)).default;
      },
      async verifyCatalog(tx) {
        // The transaction may now own DDL locks. Only inspect operator
        // files here, without querying the site on a second connection.
        const catalog = await readOperatorCatalog(dir);
        for (const [sha256, original] of plan.candidates) {
          const current = await inspectCandidate(catalog, sha256);
          if (!isDeepStrictEqual(current.policy, original.policy)) throw new Error('Release approval changed');
          await readReleaseDirectory(root, current.entry);
        }
        await checkOperation(tx);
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
