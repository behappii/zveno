import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { siteUsersModule } from '../modules/site-users/src/index.ts';
import { unauthenticated } from '../modules/site-users/src/service.ts';
import { ApiError } from '../packages/module-kit/src/index.ts';
import { createTestApp } from './helpers/app.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const siteUsersDir = join(root, 'modules/site-users');
const moduleKitSrc = join(root, 'packages/module-kit/src');

test('shared maintenance scripts do not import a CMS or its site adapter', async () => {
  for (const path of [
    'seed.ts', 'purge-submissions.ts', 'migrate.ts', 'cms.mjs', 'lib/maintenance.ts',
    'lib/seed-settings.ts', 'lib/seed-users.ts', 'lib/site-transfer/site.ts',
  ]) {
    const source = await readFile(join(root, 'scripts', path), 'utf8');
    assert.doesNotMatch(source, /(?:modules\/|@zveno\/cms\b|cms\.config\b)/, path);
  }
});

test('Site Users imports module-kit through its public package exports', async () => {
  const entries = await readdir(siteUsersDir, { recursive: true, withFileTypes: true });
  const violations: string[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|svelte)$/.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    if (relative(siteUsersDir, file).split(sep).includes('node_modules')) continue;
    const contents = await readFile(file, 'utf8');
    const source = file.endsWith('.svelte')
      ? [...contents.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]).join('\n')
      : contents;
    for (const { fileName: specifier } of ts.preProcessFile(source, true, true).importedFiles) {
      if (specifier.startsWith('@zveno/module-kit/')) violations.push(`${relative(root, file)} imports ${specifier}`);
      if (!specifier.startsWith('.') && !isAbsolute(specifier)) continue;
      const target = resolve(dirname(file), specifier);
      if (target === moduleKitSrc || target.startsWith(moduleKitSrc + sep)) {
        violations.push(`${relative(root, file)} imports ${specifier}`);
      }
    }
  }

  assert.deepEqual(violations.sort(), [], 'Use @zveno/module-kit instead of direct source imports');
});

test('Site Users declares module-kit and uses the same ApiError constructor as the kernel', async () => {
  const manifest = JSON.parse(await readFile(join(siteUsersDir, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies?.['@zveno/module-kit'], 'workspace:*');
  assert.equal(unauthenticated().constructor, ApiError);
});

for (const enabled of [false, true]) {
  test(`server starts ${enabled ? 'with' : 'without'} Site Users`, async (t) => {
    const { app, login } = await createTestApp({
      modules: enabled ? [siteUsersModule] : [],
      public: { assetBase: '', render() { throw new Error('Unexpected theme template'); } },
    });
    t.after(() => app.close());
    await app.ready();

    const health = await app.inject('/api/health');
    assert.equal(health.statusCode, 200);
    assert.deepEqual(health.json().modules, enabled ? [`${siteUsersModule.name}@${siteUsersModule.version}`] : []);
    const session = await app.inject('/_site/auth/session');
    assert.equal(session.statusCode, enabled ? 401 : 404);
    if (enabled) assert.equal(session.json().error.code, 'unauthenticated');
    const account = await app.inject('/account/login');
    assert.equal(account.statusCode, enabled ? 200 : 404);
    const admin = await login('admin@zveno.local');
    assert.equal(admin.user.role, 'admin');
  });
}

test('runtime ships the workspace links installed for production modules', async () => {
  const dockerfile = await readFile(join(root, 'Dockerfile'), 'utf8');
  const runtime = dockerfile.split(' AS runtime\n')[1]?.split('\nFROM ')[0] ?? '';
  // With the isolated linker the package link lives under modules/site-users/node_modules.
  assert.match(runtime, /^COPY --from=production-deps \/app\/modules\/ \.\/modules\/$/m);
});
