import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file: string) => readFileSync(file, 'utf8');

test('Base identifies the covered code and ships the MPL text', () => {
  assert.match(read('LICENSE'), /Mozilla Public License Version 2\.0/);
  assert.match(read('LICENSE'), /Exhibit B/);
  assert.match(read('LICENSE'), /Zveno Base/);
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
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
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
