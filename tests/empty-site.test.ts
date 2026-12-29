import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const source = resolve(fileURLToPath(new URL('../', import.meta.url)));
const excludedPackages = ['cms', 'builder', 'site-users', 'theme-default', 'theme-plain'];

async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-empty-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function createSite(target: string, args: string[] = [], cwd = source) {
  const result = spawnSync(process.execPath, ['--no-env-file', 'run', 'cms', 'create-site', target, ...args], {
    cwd, env: { ...process.env, THEMES_DIR: '', UPLOADS_DIR: '' }, encoding: 'utf8', timeout: 15_000,
  });
  if (result.error) throw result.error;
  return result;
}

test('create-site produces an independent Empty profile with no module or theme workspace', async (t) => {
  const root = await workspace(t);
  const target = join(root, 'empty site');
  const created = createSite(target, ['--profile', 'empty']);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  const config = await readFile(join(target, 'site.config.ts'), 'utf8');
  assert.match(config, /modules:\s*\[\s*\]/);
  assert.doesNotMatch(config, /@zveno\/cms|theme-default|theme-plain/);

  const manifest = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
  for (const name of excludedPackages) {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      assert.equal(manifest[field]?.['@zveno/' + name], undefined, field);
    }
  }
  assert.ok(manifest.dependencies['@zveno/kernel']);
  assert.ok(manifest.dependencies['@zveno/db']);
  const lock = await readFile(join(target, 'bun.lock'), 'utf8');
  for (const name of excludedPackages) assert.ok(!lock.includes('"@zveno/' + name + '"'), name);
  assert.doesNotMatch(lock, /"modules\/|workspace:modules\//);
  assert.match(lock, /"@zveno\/kernel"/);
  assert.match(lock, /"@zveno\/db"/);
  for (const file of [lock, config, JSON.stringify(manifest)]) assert.ok(!file.includes(source));

  for (const path of ['modules', 'cms.config.ts', 'packages/theme-default', 'packages/theme-plain',
    '.git', '.env', '.env.deploy', 'node_modules', 'dist']) {
    await assert.rejects(lstat(join(target, path)), { code: 'ENOENT' });
  }
  const entries = await readdir(target, { recursive: true, withFileTypes: true });
  assert.deepEqual(entries.filter((entry) => entry.isSymbolicLink()).map((entry) => entry.name), []);
  for (const suffix of ['.md', '.ru.md']) {
    const readme = await readFile(join(target, 'README' + suffix), 'utf8');
    assert.ok(readme.includes('](docs/DEPLOYMENT' + suffix + ')'));
    const guide = await readFile(join(target, 'docs/DEPLOYMENT' + suffix), 'utf8');
    assert.doesNotMatch(guide, /\]\((?:THEME_AUTHORING|\.\.\/README[^)]*#)/);
    await lstat(join(target, 'docs/SITE_TRANSFER' + suffix));
  }
});

test('create-site keeps CMS as the default and omits local installation data from Empty', async (t) => {
  const root = await workspace(t);
  const template = join(root, 'cms site');
  const created = createSite(template);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  for (const path of ['modules/cms/package.json', 'cms.config.ts', 'packages/theme-default/theme.json']) {
    assert.ok((await lstat(join(template, path))).isFile());
  }
  const privateFiles = ['.env', '.env.deploy', 'uploads/private.txt', 'themes/private.txt', 'scripts/.env.local'];
  for (const path of privateFiles) await writeFile(join(template, path), 'PRIVATE_SCAFFOLD_FIXTURE=1\n');
  await symlink(join(template, '.env'), join(template, 'scripts/local-link.txt'));

  const target = join(root, 'empty site');
  const empty = createSite(target, ['--profile', 'empty'], template);
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  for (const path of [...privateFiles, 'scripts/local-link.txt']) {
    await assert.rejects(lstat(join(target, path)), { code: 'ENOENT' });
  }
});

for (const directory of ['packages', 'scripts/templates']) {
  test('Empty rejects a symlinked ' + directory + ' directory', async t => {
    const root = await workspace(t);
    const template = join(root, 'template');
    const created = createSite(template);
    assert.equal(created.status, 0, created.stdout + created.stderr);
    const outside = join(root, 'outside');
    await rename(join(template, directory), outside);
    await symlink(outside, join(template, directory), 'dir');
    const result = createSite(join(root, 'empty'), ['--profile', 'empty'], template);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.deepEqual((await readdir(root)).sort(), ['outside', 'template']);
  });
}

test('create-site rejects an unknown profile without creating a destination', async (t) => {
  const root = await workspace(t);
  const result = createSite(join(root, 'unknown site'), ['--profile', 'unavailable-profile']);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr.split('\n').slice(1).join('\n'), /profile/i);
  assert.deepEqual(await readdir(root), []);
});

async function availablePort() {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      assert.ok(address && typeof address !== 'string');
      probe.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

function runSiteStep(cwd: string, args: string[], env: NodeJS.ProcessEnv, reportOutput = false) {
  const result = spawnSync(process.execPath, ['--no-env-file', ...args], {
    cwd, env, encoding: 'utf8', stdio: reportOutput ? 'pipe' : 'ignore', timeout: 45_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, args.join(' ') + (reportOutput ? '\n' + result.stdout + result.stderr : ''));
}

test('a fresh Empty site installs, builds, migrates, seeds and serves the core APIs', {
  skip: process.env.TEST_EMPTY_DB !== '1',
}, async (t) => {
  const root = await workspace(t);
  const target = join(root, 'empty site');
  const created = createSite(target, ['--profile', 'empty']);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  const buildEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR,
  };
  runSiteStep(target, ['install', '--frozen-lockfile', '--offline'], buildEnv, true);
  const dev = spawnSync(process.execPath, ['--no-env-file', 'run', 'dev', '--external-db'], {
    cwd: target, env: buildEnv, encoding: 'utf8', timeout: 15_000,
  });
  assert.match(dev.stderr, /DEV_DATABASE_URL must contain/, 'Empty must load the Dev launcher without a Default theme dependency');
  const marker = join(target, 'uploads', 'keep');
  await writeFile(marker, 'original');
  await mkdir(join(target, 'dist'));
  for (const [command, output] of [['admin:build', 'admin'], ['islands:build', 'islands']]) {
    const link = join(target, 'dist', output);
    await symlink(join(target, 'uploads'), link, 'dir');
    const build = spawnSync(process.execPath, ['--no-env-file', 'run', command], {
      cwd: target, env: buildEnv, encoding: 'utf8', timeout: 45_000,
    });
    assert.notEqual(build.status, 0, command);
    assert.match(build.stderr, /overlaps media storage/);
    assert.equal(await readFile(marker, 'utf8'), 'original');
    await unlink(link);
  }
  runSiteStep(target, ['run', 'admin:build'], buildEnv, true);
  runSiteStep(target, ['run', 'islands:build'], buildEnv, true);
  await lstat(join(target, 'dist/admin/index.html'));
  assert.deepEqual(JSON.parse(await readFile(join(target, 'dist/islands/manifest.json'), 'utf8')).islands, {});
  await assert.rejects(lstat(join(target, 'dist/themes')), { code: 'ENOENT' });

  const { testSchema } = await import('./helpers/database.ts');
  const { coreMigrations } = await import('../packages/db/src/core-migrations.ts');
  const { url, client } = await testSchema(t);
  const port = await availablePort();
  const origin = 'http://127.0.0.1:' + port;
  const password = randomUUID();
  const env = {
    ...buildEnv, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port), PUBLIC_ORIGIN: origin,
    DATABASE_URL: url, DEV_SEED_PASSWORD: password,
  };
  runSiteStep(target, ['run', 'db:migrate'], env);
  const migrations = await client<{ id: string }[]>`SELECT id FROM _zveno_migrations ORDER BY id`;
  assert.deepEqual(migrations.map(({ id }) => id), coreMigrations.map(({ id }) => id).sort());
  runSiteStep(target, ['run', 'db:seed'], env);

  const [accepted] = await client`INSERT INTO extension_generations DEFAULT VALUES RETURNING id`;
  await client`INSERT INTO extension_active (generation_id) VALUES (${accepted.id})`;
  const server = spawn(process.execPath, ['--no-env-file', 'scripts/server.ts'], { cwd: target, env, stdio: ['ignore', 'pipe', 'ignore'] });
  let logs = '';
  server.stdout.on('data', chunk => { logs += chunk; });
  const exited = new Promise<number | null>((resolve) => {
    server.once('error', () => resolve(null));
    server.once('close', resolve);
  });
  const request = (path: string, init?: RequestInit) =>
    fetch(origin + path, { signal: AbortSignal.timeout(3_000), ...init });
  try {
    const deadline = Date.now() + 15_000;
    let health: Response | undefined;
    while (!health && Date.now() < deadline) {
      const response = await Promise.race([request('/api/health').catch(() => undefined), exited]);
      if (typeof response === 'number' || response === null) assert.fail('Empty server exited before accepting HTTP requests');
      health = response;
      if (!health) await delay(50);
    }
    assert.ok(health, 'Empty server did not accept HTTP requests');
    assert.equal(health.status, 200);
    assert.deepEqual((await health.json()).modules, []);
    assert.match(logs, /"event":"release_configuration_match"/);
    await client`ALTER TABLE extension_active RENAME TO inaccessible_after_startup`;
    assert.equal((await request('/api/ready')).status, 200);
    for (const table of ['extension_site', 'extension_retained_media']) {
      await client`ALTER TABLE ${client(table)} RENAME TO unavailable_auth_or_media`;
      try {
        assert.equal((await request('/api/ready')).status, 503, table);
        assert.equal((await request('/api/health')).status, 200);
      } finally {
        await client`ALTER TABLE unavailable_auth_or_media RENAME TO ${client(table)}`;
      }
    }
    await client`ALTER TABLE settings RENAME TO unavailable_settings`;
    try {
      assert.equal((await request('/api/ready')).status, 503);
      assert.equal((await request('/api/health')).status, 200);
    } finally {
      await client`ALTER TABLE unavailable_settings RENAME TO settings`;
    }
    assert.equal((await request('/api/ready')).status, 200);
    assert.equal((await request('/admin')).status, 200);
    assert.equal((await request('/missing-test-page')).status, 404);

    const login = await request('/api/auth/login', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@zveno.local', password }),
    });
    assert.equal(login.status, 200);
    const { user, csrfToken } = await login.json();
    assert.equal(user.email, 'admin@zveno.local');
    assert.equal(user.role, 'admin');
    for (const permission of ['site.manage', 'media.upload']) assert.ok(user.permissions.includes(permission));
    assert.ok(!user.permissions.includes('themes.manage'));
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const headers = { cookie, origin, 'x-csrf-token': csrfToken };

    const media = await request('/api/media', { headers });
    assert.equal(media.status, 200);
    assert.deepEqual((await media.json()).items, []);
    const form = new FormData();
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    form.append('file', new Blob([gif], { type: 'image/gif' }), 'pixel.gif');
    const upload = await request('/api/media', { method: 'POST', headers, body: form });
    assert.equal(upload.status, 201);
    const { created: [image], failed } = await upload.json();
    assert.deepEqual(failed, []);
    assert.equal(image.originalName, 'pixel.gif');
    const file = await request(image.url);
    assert.equal(file.status, 200);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), gif);
    const listing = await request('/api/media', { headers });
    assert.equal(listing.status, 200);
    assert.deepEqual((await listing.json()).items.map((item: { id: number }) => item.id), [image.id]);

    // A site may still have theme settings after disabling its last public module.
    const savedLogo = { $pinned: ['brand'], brand: { kind: 'media', id: image.id } };
    await client`INSERT INTO settings (key, value) VALUES ('theme.settings.previous', ${client.json(savedLogo)})`;
    const remove = () => request('/api/media/' + image.id, { method: 'DELETE', headers });
    const conflict = await remove();
    assert.equal(conflict.status, 409);
    assert.deepEqual((await conflict.json()).error.details.usage, [{ label: 'Логотип темы previous' }]);
    await client`DELETE FROM settings WHERE key = 'theme.settings.previous'`;
    assert.equal((await remove()).status, 204);

    const settings = await request('/api/settings/site', { headers });
    assert.equal(settings.status, 200);
    const { locale, values } = await settings.json();
    assert.ok(values['site.name']);
    const path = '/api/settings/site/' + locale;
    const edited = { ...values, 'site.name': 'Independent Empty site' };
    const saved = await request(path, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ values: edited }),
    });
    assert.equal(saved.status, 200);
    const updated = await request(path, { headers });
    assert.equal(updated.status, 200);
    assert.deepEqual((await updated.json()).values, edited);
    assert.equal(logs.split('"event":"release_configuration_match"').length, 2);
  } finally {
    server.kill('SIGTERM');
    const force = setTimeout(() => server.kill('SIGKILL'), 3_000);
    await exited;
    clearTimeout(force);
  }
});
