import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TestContext } from 'node:test';
import { stageReleasePackage } from '@zveno/extension-runtime';

export async function publisherWorkspace() {
  const temp = await mkdtemp(join(tmpdir(), 'zveno-publisher-'));
  const root = join(temp, 'extensions');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const key = join(temp, 'key.pem');
  await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  await symlink(resolve('node_modules'), join(temp, 'node_modules'), 'dir');
  const trust = { publishers: new Map([['zveno', { publicKey }]]) };
  const clean = () => rm(temp, { recursive: true, force: true });
  async function publish(source: string) {
    const { kind, name, version } = JSON.parse(await readFile(join(source, 'extension.json'), 'utf8'));
    const child = spawnSync(process.execPath, [
      '--no-env-file', '--no-install', resolve('scripts/cms.mjs'), 'extension', 'build', resolve(source),
    ], {
      cwd: temp, encoding: 'utf8', timeout: 90_000,
      env: { PATH: process.env.PATH, ZVENO_EXTENSION_SIGNING_KEY_FILE: key, DATABASE_URL: 'must-not-be-inherited' },
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, child.stderr.slice(-1800));
    const bytes = await readFile(join(temp, 'dist', kind + '-' + name + '-' + version + '.zip'));
    const pkg = await stageReleasePackage(root, bytes, trust);
    return { ...pkg, grants: [...pkg.manifest.capabilities], enabled: true, source: 'offline' };
  }
  return { temp, root, publish, clean, trust };
}

export async function buildFixture(t: TestContext) {
  const fixture = await publisherWorkspace();
  t.after(fixture.clean);
  return fixture;
}
