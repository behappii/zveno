import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const packages = [
  'packages/module-kit', 'packages/extension-kit', 'packages/extension-runtime', 'packages/block-kit', 'packages/theme-kit', 'packages/db',
  'packages/kernel', 'packages/admin', 'design', 'modules/cms', 'modules/builder', 'modules/site-users',
];

const consumer = String.raw`
import assert from 'node:assert/strict';
import { access, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { adminViteConfig } from '@zveno/admin/build';
import { collectBlocks } from '@zveno/block-kit';
import { withBuilder } from '@zveno/builder';
import { createCmsModule } from '@zveno/cms';
import type { Database } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { createApp } from '@zveno/kernel';
import { ApiError, defineSiteConfig, type SiteConfig } from '@zveno/module-kit';
import { siteUsersModule } from '@zveno/site-users';
import { escapeHtml } from '@zveno/theme-kit';

// Check every exported file, including styles and build entries not loaded by this site.
const installed = await realpath('node_modules');
const { dependencies } = JSON.parse(await readFile('package.json', 'utf8'));
for (const name of Object.keys(dependencies)) {
  const pkg = JSON.parse(await readFile(join(installed, name, 'package.json'), 'utf8'));
  assert.equal(pkg.name, name);
  for (const key of Object.keys(pkg.exports)) {
    const entry = name + key.slice(1);
    const path = await realpath(fileURLToPath(import.meta.resolve(entry)));
    assert.ok(path.startsWith(installed + sep), entry);
  }
}

const site: SiteConfig = defineSiteConfig({
  name: 'Packed site', locales: ['ru'], defaultLocale: 'ru', coreMigrations,
  modules: withBuilder([createCmsModule(), siteUsersModule]),
});
assert.ok(collectBlocks(site.modules).size > 0);
assert.equal(escapeHtml('<'), '&lt;');
for (const name of ['@zveno/kernel', '@zveno/cms', '@zveno/builder', '@zveno/site-users']) {
  const fromPackage = createRequire(import.meta.resolve(name));
  assert.equal((await import(fromPackage.resolve('@zveno/module-kit'))).ApiError, ApiError, name);
}
for (const migration of [...site.coreMigrations, ...site.modules.flatMap(m => m.migrations ?? [])]) {
  await access(migration.path);
}
for (const module of site.modules) {
  for (const files of [module.templates, module.optionalTemplates, module.blocks, module.islands]) {
    for (const file of Object.values(files ?? {})) await access(file);
  }
}

await build(adminViteConfig({ modules: site.modules, outDir: 'dist/admin' }));
// No existing pages conflict with CMS routes at startup. Static requests need no database.
const db = { select: () => ({ from: () => ({ where: async () => [] }) }) } as unknown as Database;
const { app } = await createApp(site, {
  logger: false, database: { db, close: async () => {} },
  public: { assetBase: '', render() { throw new Error('Unexpected theme render'); } },
});
async function checkAsset(url: string, type: string) {
  const asset = await app.inject(url);
  assert.equal(asset.statusCode, 200, url);
  assert.equal(asset.headers['content-type']?.split(';')[0], type, url);
  assert.ok(asset.rawPayload.length > 0, url);
}
try {
  await checkAsset('/cms-assets/canvas.css', 'text/css');
  await checkAsset('/cms-assets/fonts/onest-cyrillic.woff2', 'font/woff2');
  await checkAsset('/cms-assets/zveno.css', 'text/css');
  await checkAsset('/site-users-assets/fonts/onest-cyrillic.woff2', 'font/woff2');
  const admin = await app.inject('/admin');
  assert.equal(admin.statusCode, 200);
  const icon = admin.body.match(/<link\b[^>]*rel="icon"[^>]*href="([^"]+)"/)?.[1];
  assert.ok(icon && /^\/admin\/assets\/[\w-]+\.svg$/.test(icon), admin.body);
  await checkAsset(icon, 'image/svg+xml');
  const session = await app.inject('/_site/auth/session');
  assert.equal(session.statusCode, 401);
  assert.equal(session.json().error.code, 'unauthenticated');
} finally {
  await app.close();
}
`;

function bun(cwd: string, ...args: string[]) {
  execFileSync(process.execPath, args, { cwd, stdio: 'inherit', env: { ...process.env, NODE_PATH: '' } });
}

const temp = await realpath(tmpdir());
if (temp === root || temp.startsWith(root + sep)) throw new Error('Set TMPDIR outside the workspace.');
const site = await mkdtemp(join(temp, 'zveno-packages-'));
try {
  const archives: Record<string, string> = {};
  for (const directory of packages) {
    const name = basename(directory);
    bun(join(root, directory), 'pm', 'pack', '--ignore-scripts', '--quiet', '--filename', join(site, name + '.tgz'));
    archives['@zveno/' + name] = 'file:./' + name + '.tgz';
  }
  for (const file of ['bun.lock', 'LICENSE', 'TRADEMARKS.md', 'TRADEMARKS.ru.md', 'THIRD_PARTY_NOTICES']) {
    await copyFile(join(root, file), join(site, file));
  }
  const { devDependencies } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const { typescript, vite, svelte, '@types/node': node } = devDependencies;
  // Bun packs workspace:* as a version. Resolve those transitive references to the same local archives.
  await writeFile(join(site, 'package.json'), JSON.stringify({
    private: true, type: 'module', dependencies: archives, overrides: archives,
    devDependencies: { typescript, vite, svelte, '@types/node': node },
  }));
  await writeFile(join(site, 'site.ts'), consumer);
  bun(site, 'install', '--prefer-offline', '--ignore-scripts', '--linker', 'isolated');
  bun(site, '--no-install', 'node_modules/typescript/bin/tsc', '--strict', '--noEmit', '--skipLibCheck',
    '--target', 'ES2022', '--module', 'NodeNext', '--allowImportingTsExtensions', 'site.ts');
  bun(site, '--no-install', 'site.ts');
  console.log('Packed site check passed.');
} finally {
  await rm(site, { recursive: true, force: true });
}
