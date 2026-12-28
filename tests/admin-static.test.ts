import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import { registerAdmin } from '../packages/kernel/src/admin-static.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { resolveInside } from '../packages/kernel/src/static.ts';
import { siteConfig } from '../site.config.ts';

async function setup(withBuild = true) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-admin-'));
  const adminDir = join(root, 'admin');
  await writeFile(join(root, 'secret.txt'), 'TOP SECRET');
  if (withBuild) {
    await mkdir(join(adminDir, 'assets'), { recursive: true });
    await writeFile(join(adminDir, 'index.html'), '<!doctype html><title>Zveno — админка</title>');
    await writeFile(join(adminDir, 'assets', 'app-abc123.js'), 'console.log("admin")');
    await writeFile(join(adminDir, 'assets', 'app-abc123.css'), 'body{}');
  }
  const { app } = await createApp(
    { ...siteConfig, modules: [] },
    { authStore: new MemoryAuthStore(), logger: false, adminDir },
  );
  return { app, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('resolveInside keeps paths inside the root', () => {
  assert.equal(resolveInside('/srv/admin', 'assets/app.js'), '/srv/admin/assets/app.js');
  assert.equal(resolveInside('/srv/admin', '../secret.txt'), null);
  assert.equal(resolveInside('/srv/admin', '..%2Fsecret.txt'), null);
  assert.equal(resolveInside('/srv/admin', 'assets/../../secret.txt'), null);
  assert.equal(resolveInside('/srv/admin', '%E0%A4%A'), null, 'битая кодировка');
  assert.equal(resolveInside('/srv/admin', 'a%00b'), null);
  assert.equal(resolveInside('/srv/admin-other', '../admin/x'), null);
});

test('serves the shell for every admin address and assets with a long cache', async () => {
  const { app, cleanup } = await setup();
  try {
    for (const url of ['/admin', '/admin/', '/admin/login', '/admin/cms/anything/42?x=1']) {
      const response = await app.inject(url);
      assert.equal(response.statusCode, 200, url);
      assert.match(String(response.headers['content-type']), /text\/html; charset=utf-8/);
      assert.equal(response.headers['cache-control'], 'no-cache');
      assert.equal(response.headers['content-security-policy'], "default-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'self'");
      assert.equal(response.headers['x-frame-options'], 'DENY');
      assert.equal(response.headers['x-content-type-options'], 'nosniff');
      assert.ok(response.body.includes('Zveno — админка'));
    }
    const script = await app.inject('/admin/assets/app-abc123.js');
    assert.equal(script.statusCode, 200);
    assert.match(String(script.headers['content-type']), /text\/javascript/);
    assert.equal(script.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.match(String((await app.inject('/admin/assets/app-abc123.css')).headers['content-type']), /text\/css/);
    assert.equal((await app.inject('/admin/assets/missing.js')).statusCode, 404);
    assert.equal((await app.inject('/admin/assets/')).statusCode, 404);
  } finally {
    await app.close();
    await cleanup();
  }
});

test('old site settings bookmarks redirect without CMS and carry only the locale', async () => {
  const { app, cleanup } = await setup();
  try {
    for (const [url, location] of [
      ['/admin/cms/site', '/admin/settings'],
      ['/admin/cms/site/?locale=en&next=other', '/admin/settings?locale=en'],
      ['/admin/cms/site?locale=en%26extra%3D1', '/admin/settings?locale=en%26extra%3D1'],
    ]) {
      const response = await app.inject(url);
      assert.equal(response.statusCode, 302);
      assert.equal(response.headers.location, location);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    assert.equal((await app.inject('/admin/cms/site-details')).statusCode, 200);
  } finally {
    await app.close();
    await cleanup();
  }
});

test('never leaves the build directory and never crashes on a broken path', async () => {
  const { app, cleanup } = await setup();
  try {
    for (const url of [
      '/admin/assets/..%2f..%2fsecret.txt',
      '/admin/assets/%2e%2e/%2e%2e/secret.txt',
      '/admin/assets/..%252f..%252fsecret.txt',
      '/admin/assets/%E0%A4%A',
      '/admin/assets/a%00b.js',
    ]) {
      const response = await app.inject(url);
      assert.ok([400, 404].includes(response.statusCode), `${url}: ${response.statusCode}`);
      assert.equal(response.body.includes('TOP SECRET'), false, url);
    }
  } finally {
    await app.close();
    await cleanup();
  }
});

test('answers 404 when the admin is not built or is switched off', async () => {
  const missing = await setup(false);
  try {
    assert.equal((await missing.app.inject('/admin')).statusCode, 404);
    assert.equal((await missing.app.inject('/admin/assets/app.js')).statusCode, 404);
  } finally {
    await missing.app.close();
    await missing.cleanup();
  }
  const { app } = await createApp(
    { ...siteConfig, modules: [] },
    { authStore: new MemoryAuthStore(), logger: false, adminDir: null },
  );
  try {
    assert.equal((await app.inject('/admin')).statusCode, 404);
  } finally {
    await app.close();
  }
});

test('allows images from the external storage origin in the admin CSP', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-admin-csp-'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>Zveno</title>');
  const app = Fastify({ logger: false });
  registerAdmin(app, root, { imageSources: ['https://cdn.example'] });
  try {
    const response = await app.inject('/admin/media');
    assert.equal(
      response.headers['content-security-policy'],
      "default-src 'self'; img-src 'self' https://cdn.example; frame-ancestors 'none'; base-uri 'self'",
    );
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('createApp allows only the origin of MEDIA_PUBLIC_URL for S3 images', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-admin-s3-'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>Zveno</title>');
  const storage = {
    put: async () => {},
    get: async () => { throw new Error('unused'); },
    delete: async () => {},
    publicUrl: (key: string) => `https://cdn.example/bucket/path/${key}`,
  };
  const { app } = await createApp(
    { ...siteConfig, modules: [] },
    {
      authStore: new MemoryAuthStore(),
      logger: false,
      adminDir: root,
      storage,
      storageEnv: {
        kind: 's3', bucket: 'bucket', region: 'us-east-1', forcePathStyle: true,
        publicUrl: 'https://cdn.example/bucket/path',
      },
    },
  );
  try {
    const csp = String((await app.inject('/admin')).headers['content-security-policy']);
    assert.ok(csp.includes("img-src 'self' https://cdn.example;"), csp);
    assert.equal(csp.includes('/bucket'), false, 'в CSP только источник, без пути');
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
