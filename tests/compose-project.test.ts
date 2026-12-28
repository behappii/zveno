import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { assertComposeProject } from '../scripts/lib/compose-project.ts';

test('a stopped postgres service from another Compose file is never silently replaced', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zveno-project-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'docker'), `#!/bin/sh
case "$*" in
  *"ps -a -q"*) echo "abcdef123456" ;;
  *inspect*) echo "$LABEL" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  const dev = { PATH: dir, LABEL: resolve('docker-compose.yml') };
  const prod = { PATH: dir, LABEL: resolve('compose.deploy.yml') };
  assert.doesNotThrow(() => assertComposeProject(dev, 'docker-compose.yml'));
  assert.doesNotThrow(() => assertComposeProject(prod, 'compose.deploy.yml', 'zveno'));
  assert.throws(() => assertComposeProject(dev, 'compose.deploy.yml', 'zveno'), /Compose/);
  assert.throws(() => assertComposeProject(prod, 'docker-compose.yml'), /Compose/);
  for (const LABEL of [
    '/another site/docker-compose.yml',
    dev.LABEL + ',/another site/compose.override.yml',
    '',
  ]) {
    assert.throws(() => assertComposeProject({ PATH: dir, LABEL }, 'docker-compose.yml'), /Compose/);
  }
});
