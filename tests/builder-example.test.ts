import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('example migrations cannot use the main installation database by default', () => {
  const run = spawnSync(process.execPath, ['--no-env-file', 'examples/real-estate/dev.ts', 'migrate'], {
    env: { ...process.env, BUILDER_DATABASE_URL: '', DATABASE_URL: 'postgres://localhost:1/unreachable' },
    encoding: 'utf8',
  });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /BUILDER_DATABASE_URL/);
});

test('example site registers the builder and its provider without CMS', async () => {
  const { siteConfig } = await import('../examples/real-estate/site.config.ts');
  assert.deepEqual(siteConfig.modules.map((m) => m.name).sort(), ['builder', 'real-estate']);
  const builder = siteConfig.modules.find((m) => m.name === 'builder');
  assert.ok(builder?.templates?.page);
  assert.ok(builder.migrations?.length);
  assert.equal(siteConfig.defaultLocale, 'ru');
});
