import type { TestContext } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUser } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { createReleaseRegistry } from '@zveno/extension-runtime';
import type { ExtensionManifest } from '@zveno/extension-kit';
import { assignSiteOwner, readSiteOwner } from '@zveno/kernel/auth/owner';
import { applyReleaseChange, planReleaseChange, type ReleaseChange } from '../../scripts/lib/extension-lifecycle.ts';
import type { OperatorApproval } from '../../scripts/lib/operator-catalog.ts';
import { testSchema } from './database.ts';
import { testPublisher } from './extension.ts';

export const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

export async function updateFixture(t: TestContext) {
  const { url, connect, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const db = connect();
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'zveno-update-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'extensions');
  const dir = join(temp, 'catalog');
  await mkdir(dir);
  const { build, trust } = testPublisher();
  const publicKey = trust.publishers.get('example')!.publicKey.export({ type: 'spki', format: 'pem' });
  const approvals: OperatorApproval[] = [];
  const save = async (revoked = false) => writeFile(join(dir, 'catalog.json'), JSON.stringify({
    formatVersion: 1, publishers: [{ name: 'example', publicKey, revoked }], packages: approvals,
  }));
  async function add(
    fields: Pick<ExtensionManifest, 'name' | 'version'> & Partial<ExtensionManifest>,
    files: Record<string, string>, policy: Partial<Omit<OperatorApproval, 'sha256'>> = {},
  ) {
    const bytes = build(fields, files);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(dir, sha256 + '.zip'), bytes);
    const approval: OperatorApproval = { sha256, grants: fields.capabilities ?? [], ...policy };
    approvals.push(approval);
    await save();
    const key = (fields.kind || 'module') + '/' + fields.name;
    return { key, sha256, approval, install: { key, sha256, action: 'install' as const } };
  }
  const ownerId = (await createUser(db, { email: 'owner@example.test', role: 'admin', passwordHash: null })).id;
  const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
  const owner = await assignSiteOwner(db, { siteId, expectedEpoch, ownerId, actorId: 'test' });
  const site = { modules: [], locales: ['ru'], defaultLocale: 'ru', name: 'Empty', coreMigrations };
  const ctx = { db, site, dir, root };
  const registry = createReleaseRegistry(db, root);
  const initial = await registry.acceptRelease([], { actorId: 'installer', expectedGeneration: null });
  const plan = (request: ReleaseChange) => planReleaseChange(ctx, request);
  const change = async (request: ReleaseChange) =>
    applyReleaseChange(ctx, request, { confirm: (await plan(request)).digest, backup: async () => '0'.repeat(64) });
  return { ...ctx, owner: { ...owner, ownerId }, initial, ctx, registry, url, temp, add, save, change, plan, client };
}
