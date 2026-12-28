import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string) => readFileSync(file, 'utf8');

test('Zveno identifies the covered code and ships the MPL text', () => {
  assert.match(read('LICENSE'), /Mozilla Public License Version 2\.0/);
  assert.match(read('LICENSE'), /Exhibit B/);
  assert.match(read('LICENSE'), /^Zveno — MPL-2\.0/m);
});

test('Onest retains attribution and the full OFL', () => {
  const font = read('design/fonts/OFL.txt');
  assert.match(font, /Copyright 2021 The Onest Project Authors/);
  assert.match(font, /SIL OPEN FONT LICENSE Version 1\.1/i);
  assert.match(font, /DISCLAIMER/);
});

test('distribution includes third-party notices and Docker copies them', () => {
  const notices = read('THIRD_PARTY_NOTICES');
  for (const name of ['sharp-libvips', 'Onest', 'svelte', 'drizzle-orm', 'LGPL-3.0', 'Apache License']) {
    assert.ok(notices.includes(name), name);
  }
  for (const file of ['LICENSE', 'TRADEMARKS.md', 'TRADEMARKS.ru.md', 'THIRD_PARTY_NOTICES']) {
    assert.ok(read('Dockerfile').includes(file));
    assert.ok(read('.dockerignore').includes('!' + file));
  }
});

test('notices index covers the locked external versions', () => {
  const versions = new Set<string>();
  for (const match of read('bun.lock').matchAll(/^    "[^"]+": \["([^"]+)"/gm)) {
    if (!match[1].includes('@workspace:')) versions.add(match[1]);
  }
  assert.ok(versions.size > 0);
  const index = read('THIRD_PARTY_NOTICES').split('\n').filter(line =>
    / \| (production|full-only|registry-only)$/.test(line));
  assert.deepEqual(new Set(index.map(line => line.split(' | ')[0])), versions);
});

test('Zveno identifies the author, public source and logo terms', () => {
  const license = read('LICENSE');
  assert.ok(license.includes('Copyright (c) 2026 Stepan Boyarkin'));
  assert.ok(license.includes('https://github.com/behappii/zveno'));
  assert.ok(license.includes('TRADEMARKS.md'));
  assert.ok(read('TRADEMARKS.md').includes('MPL-2.0'));
});

test('Zveno package manifests declare MPL-2.0', () => {
  const packages = [
    'packages/admin', 'packages/db', 'packages/kernel', 'packages/module-kit',
    'packages/theme-default', 'packages/theme-kit', 'packages/theme-plain',
    'packages/block-kit', 'modules/builder', 'modules/cms', 'modules/site-users', 'design',
  ];
  for (const dir of packages) {
    const path = dir + '/package.json';
    assert.equal(JSON.parse(read(path)).license, 'MPL-2.0', path);
  }
});
