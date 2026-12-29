import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { loadRelease } from '@zveno/extension-runtime';
import { createTestApp } from './helpers/app.ts';
import { publishIsland } from './helpers/extension-island.ts';
import { buildFixture } from './helpers/extension-build.ts';

test('a signed island works offline after the source disappears, with versioned assets and no site build', { timeout: 30_000 }, async t => {
  const publisher = await buildFixture(t);
  const { root, temp } = publisher;
  const pkg = await publishIsland(publisher);
  const generation = randomUUID();
  const { site, runtime } = await loadRelease(
    { name: 'Counter', modules: [], locales: ['ru'], defaultLocale: 'ru', coreMigrations: [] },
    { generation, packages: [pkg] }, root,
  );
  const { app } = await createTestApp({ modules: site.modules, runtime });
  t.after(() => app.close());
  const { head, body } = (await app.inject('/api/counter/markup')).json();
  assert.match(body, /<!--\[-->.*<button[^>]*>1<\/button>.*<!--\]-->/s);
  const base = '/_extensions/' + generation + '/' + pkg.sha256 + '/islands/';
  const urls = Array.from(String(head).matchAll(/(?:src|href)="([^"]+)"/g), m => m[1]);
  assert.equal(urls.length, 2);
  for (const url of urls) {
    assert.ok(url.startsWith(base), url);
    const file = await app.inject(url);
    assert.equal(file.statusCode, 200);
    assert.match(String(file.headers['cache-control']), /immutable/);
    assert.ok(!file.body.includes(temp));
    assert.ok(!file.body.includes('/_site/islands/'));
    assert.equal(file.body, await readFile(join(pkg.directory, 'islands', url.slice(base.length)), 'utf8'));
  }
  assert.equal((await app.inject(base + 'manifest.json')).statusCode, 404);
});
