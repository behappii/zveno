import plainManifest from '../packages/theme-plain/theme.json' with { type: 'json' };
import defaultManifest from '../packages/theme-default/theme.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { extractThemeArchive } from '../packages/kernel/src/themes/archive.ts';

const source = resolve('.');
const launcher = join(source, 'scripts/cms.mjs');

async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function cli(cwd: string, args: string[], entry = launcher, env = {}) {
  const result = spawnSync(process.execPath, ['--no-env-file', entry, ...args], {
    cwd, env: { ...process.env, THEMES_DIR: '', ...env }, encoding: 'utf8', timeout: 15_000,
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

test('maintenance fails safely for undeclared commands and invalid arguments', () => {
  const env = { DATABASE_URL: 'postgres://user:PRIVATE_TEST_VALUE@127.0.0.1:1/unused' };
  const unknown = cli(source, ['maintenance', 'cms', 'seed'], launcher, env);
  assert.equal(unknown.status, 1);
  assert.deepEqual(JSON.parse(unknown.output), { status: 'unavailable', module: 'cms', command: 'seed' });
  for (const [entry, args] of [
    [launcher, ['maintenance', 'cms', 'forms:purge', '--apply', '--dry-run']],
    [join(source, 'scripts/purge-submissions.ts'), ['--apply', '--bogus']],
  ] as const) {
    const failed = cli(source, [...args], entry, env);
    assert.equal(failed.status, 1);
    assert.doesNotMatch(failed.output, /PRIVATE_TEST_VALUE|postgres:|ECONNREFUSED|    at /);
  }
});

test('demo seed refuses production and short passwords before opening the database', () => {
  const seed = join(source, 'scripts/seed.ts');
  const env = { DATABASE_URL: 'postgres://127.0.0.1:1/unused', DEV_SEED_PASSWORD: 'short' };
  for (const [mode, pattern] of [['production', /unavailable.*production/], ['development', /at least/]] as const) {
    const failed = cli(source, [], seed, { ...env, NODE_ENV: mode });
    assert.equal(failed.status, 1);
    assert.match(failed.output, pattern);
    assert.doesNotMatch(failed.output, /ECONNREFUSED/);
  }
});

test('create-site builds an independent source tree at a relative path with spaces', async (t) => {
  const root = await workspace(t);
  const target = join(root, 'new site');
  const created = cli(root, ['create-site', 'new site']);
  assert.equal(created.status, 0, created.output);
  for (const required of [
    '.bun-version', '.env.example', 'bun.lock', 'site.config.ts', 'site.locales.ts', 'cms.config.ts', 'README.md',
    'tsconfig.svelte.json', 'scripts/cms.mjs', 'packages/db/migrations/0000_core.sql',
    'LICENSE', 'TRADEMARKS.md', 'THIRD_PARTY_NOTICES', 'design/fonts/OFL.txt',
    'modules/cms/migrations/0000_content.sql', 'design/system/tokens.css', 'docs/DEPLOYMENT.md',
    'packages/block-kit/src/catalog.ts', 'examples/real-estate/index.ts', 'examples/real-estate/images/sea.jpg',
    'docs/page-builder.ru.md', 'docs/page-builder-acceptance.ru.md',
  ]) await access(join(target, required));
  for (const suffix of ['.md', '.ru.md']) {
    const readme = await readFile(join(target, 'README' + suffix), 'utf8');
    assert.ok(readme.includes(suffix === '.md' ? '](README.ru.md)' : '](README.md)'));
    assert.ok(readme.includes('](docs/DEPLOYMENT' + suffix + ')'));
    for (const match of readme.matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      assert.ok(!match[1].startsWith('..'));
      const [path, section] = match[1].split('#');
      const file = join(target, path);
      await access(file);
      if (section) {
        const document = await readFile(file, 'utf8');
        const headings = [...document.matchAll(/^#+ (.+)$/gm)].map(([, text]) => text.toLowerCase().replaceAll(' ', '-'));
        assert.ok(headings.includes(section), match[1]);
      }
    }
    for (const name of ['DEPLOYMENT', 'SITE_TRANSFER', 'DESIGN', 'THEME_AUTHORING']) {
      await access(join(target, 'docs', name + suffix));
    }
  }
  assert.equal(await readFile(join(target, 'bun.lock'), 'utf8'), await readFile(join(source, 'bun.lock'), 'utf8'));
  for (const forbidden of ['.git', '.agents', '.env', '.env.deploy', '.superpowers', 'node_modules', 'dist', 'STATUS.md']) {
    await assert.rejects(access(join(target, forbidden)), { code: 'ENOENT' });
  }
  assert.deepEqual(await readdir(join(target, 'themes')), ['.gitkeep']);
  assert.deepEqual(await readdir(join(target, 'uploads')), ['.gitkeep']);

  const cloneLauncher = join(target, 'scripts/cms.mjs');
  await writeFile(join(target, '.env.local'), 'REQUEST_TOKEN_SECRET=private-developer-value');
  await writeFile(join(target, 'uploads/private.txt'), 'private upload');
  await writeFile(join(target, 'scripts/.env.local'), 'secret=private-developer-value');
  await mkdir(join(target, 'packages/kernel/dist'));
  await writeFile(join(target, 'packages/kernel/dist/output.txt'), 'generated');
  await symlink(join(target, '.env.local'), join(target, 'scripts/leak.txt'));
  const installed = 'packages/installed themes';
  const uploaded = 'modules/private uploads';
  await mkdir(join(target, installed));
  await writeFile(join(target, installed, 'server.js'), 'installed theme');
  await mkdir(join(target, uploaded));
  await writeFile(join(target, uploaded, 'private.txt'), 'media file');
  const second = cli(root, ['create-site', 'second site'], cloneLauncher, {
    THEMES_DIR: join(target, installed), UPLOADS_DIR: uploaded,
  });
  assert.equal(second.status, 0, second.output);
  for (const forbidden of ['.env.local', 'uploads/private.txt', 'scripts/.env.local', 'packages/kernel/dist',
    'scripts/leak.txt', installed, uploaded]) {
    await assert.rejects(access(join(root, 'second site', forbidden)), { code: 'ENOENT' });
  }
  const repeat = cli(root, ['create-site', 'new site']);
  assert.equal(repeat.status, 1, repeat.output);
  assert.equal(await readFile(join(target, 'uploads/private.txt'), 'utf8'), 'private upload');
});

test('a generated site reads its configured locales without the CMS compatibility file', async (t) => {
  const root = await workspace(t);
  const result = cli(root, ['create-site', 'project']);
  assert.equal(result.status, 0, result.output);
  const project = join(root, 'project');
  await symlink(join(source, 'node_modules'), join(project, 'node_modules'));
  await writeFile(join(project, 'site.locales.ts'), `
    export const defaultLocale = 'fr';
    export const locales = [defaultLocale, 'de'] as const;
  `);
  await rm(join(project, 'cms.config.ts'));

  const config = cli(project, [`
    import { siteConfig } from './site.config.ts';
    import { inspectBuild } from './scripts/lib/site-transfer/site.ts';
    const { defaultLocale, locales } = siteConfig;
    const { metadata } = await inspectBuild();
    console.log(JSON.stringify({ defaultLocale, locales, transferLocales: metadata.locales }));
  `], '--eval');
  assert.equal(config.status, 0, config.output);
  assert.deepEqual(JSON.parse(config.output), { defaultLocale: 'fr', locales: ['fr', 'de'], transferLocales: ['fr', 'de'] });
  const second = cli(root, ['create-site', 'second'], join(project, 'scripts/cms.mjs'));
  assert.equal(second.status, 0, second.output);
  await access(join(root, 'second/site.locales.ts'));
  await assert.rejects(access(join(root, 'second/cms.config.ts')), { code: 'ENOENT' });
  const dockerfile = await readFile(join(project, 'Dockerfile'), 'utf8');
  assert.doesNotMatch(dockerfile, /^COPY .*\bcms\.config\.ts\b/m);
});

test('cms.config preserves the locale, content type, taxonomy and schema exports', async () => {
  const legacy = await import('../cms.config.ts');
  const config = await import('../site.locales.ts');
  const cms = await import('../modules/cms/src/config.ts');
  assert.equal(legacy.defaultLocale, config.defaultLocale);
  assert.equal(legacy.locales, config.locales);
  assert.equal(legacy.contentTypes, cms.contentTypes);
  assert.equal(legacy.taxonomies, cms.taxonomies);
  assert.deepEqual(Object.keys(legacy.contentSchemas), ['page', 'post']);
  assert.equal(legacy.contentSchemas.page.safeParse({ subtitle: 'Intro' }).success, true);

  const entry = {
    type: 'page', locale: config.defaultLocale, translationGroup: '2dd80740-d983-4187-8fa0-7c70869809dc',
    slug: 'example', status: 'draft', title: 'Example', data: {}, blocks: [],
  };
  assert.equal(legacy.entrySeedSchema.safeParse(entry).success, true);
  assert.equal(legacy.entrySeedSchema.safeParse({ ...entry, locale: 'xx' }).success, false);
});

test('create-site keeps an existing file and cleans up after an incomplete source tree', async (t) => {
  const root = await workspace(t);
  await writeFile(join(root, 'target.txt'), 'keep');
  assert.equal(cli(root, ['create-site', 'target.txt']).status, 1);
  assert.equal(await readFile(join(root, 'target.txt'), 'utf8'), 'keep');
  const made = cli(root, ['create-site', 'template']);
  assert.equal(made.status, 0, made.output);
  await rm(join(root, 'template/bun.lock'));
  const incomplete = cli(root, ['create-site', 'partial'], join(root, 'template/scripts/cms.mjs'));
  assert.equal(incomplete.status, 1, incomplete.output);
  assert.deepEqual((await readdir(root)).sort(), ['target.txt', 'template']);
});

test('create-site refuses data directories that would remove required source', async (t) => {
  const root = await workspace(t);
  for (const env of [
    { THEMES_DIR: 'packages/theme-default' },
    { UPLOADS_DIR: 'modules/cms' },
    { UPLOADS_DIR: 'packages/db/migrations' },
    { UPLOADS_DIR: 'examples/real-estate' },
  ]) {
    const result = cli(root, ['create-site', 'broken'], launcher, env);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /overlaps the site template/);
    assert.deepEqual(await readdir(root), []);
  }
});

test('only one concurrent create-site can publish the same destination', async (t) => {
  const root = await workspace(t);
  const create = () => new Promise<number | null>((accept, reject) => {
    const child = spawn(process.execPath, ['--no-env-file', launcher, 'create-site', 'shared'], {
      cwd: root, stdio: 'ignore',
    });
    child.once('error', reject);
    child.once('close', accept);
  });
  assert.deepEqual((await Promise.all([create(), create()])).sort(), [0, 1]);
  assert.deepEqual(await readdir(root), ['shared']);
  await access(join(root, 'shared/bun.lock'));
});

test('invalid CLI arguments exit before resolving a theme or connecting to a database', async (t) => {
  const root = await workspace(t);
  for (const flags of [
    ['create-site'], ['create-site', 'side effect', '--unknown'],
    ['migrate', '--unknown'], ['theme', 'build', '--unknown'],
    ['migrate', '--force-backfill'], ['migrate', '--force-backfill', 'cms-search-index', 'extra'],
    ['theme', 'build', '--install', '--install'],
    ['theme', 'build', 'one', 'two'], ['user', 'unknown'],
  ]) {
    const result = cli(root, flags, launcher, { DATABASE_URL: 'sqlite://invalid' });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /usage|использован|аргумент|неизвестн/i, result.output);
  }
  assert.deepEqual(await readdir(root), []);
});

test('migrate refuses unavailable backfills before connecting to PostgreSQL', async (t) => {
  const root = await workspace(t);
  for (const id of ['other-index', 'cms-localized-settings']) {
    const result = cli(root, ['migrate', '--force-backfill', id], launcher, { DATABASE_URL: 'postgres://127.0.0.1:1/unreachable' });
    assert.equal(result.status, 1, result.output);
    assert.ok(result.output.includes(id), result.output);
    assert.doesNotMatch(result.output, /ECONNREFUSED|connect EPERM/);
  }
});

test('cms theme build makes a working ZIP and installs only with the flag', async (t) => {
  const workspaceRoot = await workspace(t);
  const made = cli(workspaceRoot, ['create-site', 'project']);
  assert.equal(made.status, 0, made.output);
  const root = join(workspaceRoot, 'project');
  await symlink(join(source, 'node_modules'), join(root, 'node_modules'));
  const entry = join(root, 'scripts/cms.mjs');
  const first = cli(root, ['theme', 'build'], entry);
  assert.equal(first.status, 0, first.output);
  const archive = await readFile(join(root, `dist/default-${defaultManifest.version}.zip`));
  const manifest = await extractThemeArchive(archive, join(root, 'unpacked'));
  assert.equal(manifest.name, 'default');
  for (const file of ['LICENSE.txt', 'TRADEMARKS.txt', 'TRADEMARKS.ru.txt', 'THIRD_PARTY_NOTICES.txt', 'fonts/OFL.txt']) {
    await access(join(root, 'unpacked/assets', file));
  }
  const server = await readFile(join(root, 'unpacked/server/index.js'), 'utf8');
  assert.match(server, /render/);
  assert.ok(server.includes('https://github.com/behappii/zveno'));
  await assert.rejects(access(join(root, 'themes/default')), { code: 'ENOENT' });

  const second = cli(root, ['theme', 'build', './packages/theme-plain', '--install'], entry,
    { THEMES_DIR: join(root, 'installed themes') });
  assert.equal(second.status, 0, second.output);
  const plain = JSON.parse(await readFile(join(root, `installed themes/plain/${plainManifest.version}/theme.json`), 'utf8'));
  assert.equal(plain.name, 'plain');
  for (const file of ['LICENSE.txt', 'TRADEMARKS.txt', 'TRADEMARKS.ru.txt', 'THIRD_PARTY_NOTICES.txt']) {
    await access(join(root, `installed themes/plain/${plainManifest.version}/assets`, file));
  }
  await access(join(root, `dist/plain-${plainManifest.version}.zip`));
  await assert.rejects(access(join(root, 'themes/plain')), { code: 'ENOENT' });

  const legacy = cli(root, [], join(root, 'scripts/build-theme.ts'), { THEMES_DIR: join(root, 'legacy override') });
  assert.equal(legacy.status, 0, legacy.output);
  await access(join(root, `themes/default/${defaultManifest.version}/theme.json`));
  await assert.rejects(access(join(root, 'legacy override/default')), { code: 'ENOENT' });
});
