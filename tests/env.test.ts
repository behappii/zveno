import assert from 'node:assert/strict';
import test from 'node:test';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';

test('validates runtime environment and applies defaults', () => {
  assert.equal(readRuntimeEnv({}).databaseUrl, 'postgres://zveno@127.0.0.1:5432/zveno');
  assert.deepEqual(readRuntimeEnv({ DATABASE_URL: 'postgres://zveno:zveno@localhost:5432/zveno' }), {
    databaseUrl: 'postgres://zveno:zveno@localhost:5432/zveno',
    host: '127.0.0.1',
    port: 3000,
    publicOrigin: 'http://127.0.0.1:3000',
    themesDir: 'themes',
    themeCodeInstall: false,
    trustProxy: false,
    production: false,
    htmlCache: false,
    storage: { kind: 'disk', uploadsDir: 'uploads' },
    mediaMaxBytes: 20 * 1024 * 1024,
  });
  assert.throws(() => readRuntimeEnv({ DATABASE_URL: 'sqlite://zveno' }), /DATABASE_URL/);
  assert.throws(() => readRuntimeEnv({
    DATABASE_URL: 'postgres://zveno@localhost/zveno',
    PORT: '70000',
  }), /PORT/);
});

test('theme code changes need an explicit opt-in and cannot override a pin', () => {
  for (const value of ['1', 'true']) assert.equal(readRuntimeEnv({ THEME_CODE_INSTALL: value }).themeCodeInstall, true);
  for (const value of [undefined, '', '0', 'false']) {
    assert.equal(readRuntimeEnv({ THEME_CODE_INSTALL: value, THEME_PIN: '' }).themeCodeInstall, false);
  }
  const pinned = { BUILTIN_THEME_DIR: '/app/builtin/default', THEME_PIN: 'builtin' };
  assert.equal(readRuntimeEnv(pinned).themePin, 'builtin');
  assert.throws(() => readRuntimeEnv({ THEME_CODE_INSTALL: 'yes' }), /THEME_CODE_INSTALL/);
  assert.throws(() => readRuntimeEnv({ THEME_PIN: 'default' }), /THEME_PIN/);
  assert.throws(() => readRuntimeEnv({ THEME_PIN: 'builtin' }), /BUILTIN_THEME_DIR/);
  assert.throws(() => readRuntimeEnv({ ...pinned, THEME_CODE_INSTALL: '1' }), /THEME_CODE_INSTALL/);
});

test('HTML_CACHE opts in and rejects unsupported values', () => {
  for (const value of ['1', 'true']) assert.equal(readRuntimeEnv({ HTML_CACHE: value }).htmlCache, true);
  for (const value of ['', '0', 'false']) assert.equal(readRuntimeEnv({ HTML_CACHE: value }).htmlCache, false);
  assert.throws(() => readRuntimeEnv({ HTML_CACHE: 'yes' }), /HTML_CACHE/);
});

test('reads independent locations for installed and built-in themes', () => {
  const env = readRuntimeEnv({
    THEMES_DIR: '/data/installed themes',
    BUILTIN_THEME_DIR: '/app/builtin/default',
  });
  assert.equal(env.themesDir, '/data/installed themes');
  assert.equal(env.builtinThemeDir, '/app/builtin/default');
  assert.equal(readRuntimeEnv({ THEMES_DIR: '', BUILTIN_THEME_DIR: '' }).themesDir, 'themes');
  assert.equal(readRuntimeEnv({ BUILTIN_THEME_DIR: '' }).builtinThemeDir, undefined);
});

test('reads public origin, proxy trust and production flag', () => {
  const base = { DATABASE_URL: 'postgres://zveno:zveno@localhost:5432/zveno' };
  assert.equal(
    readRuntimeEnv({ ...base, PUBLIC_ORIGIN: 'https://zveno.example' }).publicOrigin,
    'https://zveno.example',
  );
  assert.throws(() => readRuntimeEnv({ ...base, PUBLIC_ORIGIN: 'https://zveno.example/admin' }), /PUBLIC_ORIGIN/);
  assert.throws(() => readRuntimeEnv({ ...base, PUBLIC_ORIGIN: 'ftp://zveno.example' }), /PUBLIC_ORIGIN/);
  assert.equal(readRuntimeEnv({ ...base, NODE_ENV: 'production' }).production, true);
});

test('requires PUBLIC_ORIGIN for wildcard hosts', () => {
  const base = { DATABASE_URL: 'postgres://zveno:zveno@localhost:5432/zveno' };
  for (const host of ['0.0.0.0', '::', '[::]']) {
    assert.throws(() => readRuntimeEnv({ ...base, HOST: host }), /PUBLIC_ORIGIN.*браузер|PUBLIC_ORIGIN/);
    assert.throws(() => readRuntimeEnv({ ...base, HOST: host, PUBLIC_ORIGIN: '' }), /PUBLIC_ORIGIN/);
  }
  assert.equal(
    readRuntimeEnv({ ...base, HOST: '0.0.0.0', PUBLIC_ORIGIN: 'https://zveno.example' }).publicOrigin,
    'https://zveno.example',
  );
  assert.equal(readRuntimeEnv({ ...base, HOST: '10.0.0.5', PORT: '8080' }).publicOrigin, 'http://10.0.0.5:8080');
});

test('reads TRUST_PROXY as off, a hop count or a list of proxy addresses', () => {
  const base = { DATABASE_URL: 'postgres://zveno:zveno@localhost:5432/zveno' };
  for (const value of [undefined, '', '0', 'false']) {
    assert.equal(readRuntimeEnv({ ...base, TRUST_PROXY: value }).trustProxy, false);
  }
  assert.equal(readRuntimeEnv({ ...base, TRUST_PROXY: '1' }).trustProxy, 1);
  assert.equal(readRuntimeEnv({ ...base, TRUST_PROXY: '2' }).trustProxy, 2);
  assert.deepEqual(
    readRuntimeEnv({ ...base, TRUST_PROXY: '10.0.0.1, 192.168.0.0/16,::1' }).trustProxy,
    ['10.0.0.1', '192.168.0.0/16', '::1'],
  );
  for (const bad of ['true', 'maybe', '-1', '1.5', '10.0.0.1,nope', '10.0.0.1/99', '10.0.0.1,']) {
    assert.throws(() => readRuntimeEnv({ ...base, TRUST_PROXY: bad }), /TRUST_PROXY/, bad);
  }
  assert.throws(() => readRuntimeEnv({ ...base, TRUST_PROXY: 'true' }), /hop|адрес/i);
});

test('reads storage settings', () => {
  const base = { DATABASE_URL: 'postgres://zveno:zveno@localhost:5432/zveno' };
  assert.deepEqual(readRuntimeEnv(base).storage, { kind: 'disk', uploadsDir: 'uploads' });
  assert.equal(readRuntimeEnv(base).mediaMaxBytes, 20 * 1024 * 1024);
  assert.deepEqual(readRuntimeEnv({
    ...base, STORAGE: 's3', S3_BUCKET: 'media', S3_REGION: 'us-east-1', S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's', S3_FORCE_PATH_STYLE: '1',
    MEDIA_PUBLIC_URL: 'http://127.0.0.1:9000/media/',
  }).storage, {
    kind: 's3', bucket: 'media', region: 'us-east-1', endpoint: 'http://127.0.0.1:9000',
    accessKeyId: 'k', secretAccessKey: 's', forcePathStyle: true, publicUrl: 'http://127.0.0.1:9000/media',
  });
  assert.throws(() => readRuntimeEnv({ ...base, STORAGE: 's3', S3_BUCKET: 'm', S3_REGION: 'r' }), /MEDIA_PUBLIC_URL/);
  assert.throws(() => readRuntimeEnv({ ...base, STORAGE: 's3', MEDIA_PUBLIC_URL: 'https://cdn.example' }), /S3_BUCKET/);
  assert.throws(() => readRuntimeEnv({ ...base, STORAGE: 'ftp' }), /STORAGE/);
  assert.throws(() => readRuntimeEnv({ ...base, MEDIA_MAX_BYTES: '-1' }), /MEDIA_MAX_BYTES/);
  assert.throws(() => readRuntimeEnv({ ...base, STORAGE: 's3', S3_BUCKET: 'm', S3_REGION: 'r', MEDIA_PUBLIC_URL: 'javascript:x' }), /MEDIA_PUBLIC_URL/);
});

test('validates MEDIA_PUBLIC_URL shape, MEDIA_MAX_BYTES digits and S3 key pair', () => {
  const base = { DATABASE_URL: 'postgres://zveno:zveno@localhost:5432/zveno' };
  const s3 = { ...base, STORAGE: 's3', S3_BUCKET: 'm', S3_REGION: 'r' };
  for (const url of ['https://u:p@cdn.example', 'https://cdn.example/x?a=1', 'https://cdn.example/x#y']) {
    assert.throws(() => readRuntimeEnv({ ...s3, MEDIA_PUBLIC_URL: url }), /MEDIA_PUBLIC_URL/, url);
  }
  const storage = readRuntimeEnv({ ...s3, MEDIA_PUBLIC_URL: 'https://cdn.example/media/' }).storage;
  assert.equal(storage.kind === 's3' && storage.publicUrl, 'https://cdn.example/media');
  const bare = readRuntimeEnv({ ...s3, MEDIA_PUBLIC_URL: 'https://cdn.example/' }).storage;
  assert.equal(bare.kind === 's3' && bare.publicUrl, 'https://cdn.example');
  for (const value of ['1e3', '0x10', '0', '1.5', ' 5']) {
    assert.throws(() => readRuntimeEnv({ ...base, MEDIA_MAX_BYTES: value }), /MEDIA_MAX_BYTES/, value);
  }
  assert.equal(readRuntimeEnv({ ...base, MEDIA_MAX_BYTES: '1000' }).mediaMaxBytes, 1000);
  const withUrl = { ...s3, MEDIA_PUBLIC_URL: 'https://cdn.example' };
  assert.throws(() => readRuntimeEnv({ ...withUrl, S3_ACCESS_KEY_ID: 'k' }), /S3_SECRET_ACCESS_KEY/);
  assert.throws(() => readRuntimeEnv({ ...withUrl, S3_SECRET_ACCESS_KEY: 's' }), /S3_ACCESS_KEY_ID/);
});
