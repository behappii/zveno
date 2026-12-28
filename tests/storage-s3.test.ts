import defaultManifest from '../packages/theme-default/theme.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import {
  AbortMultipartUploadCommand, CreateBucketCommand, DeleteObjectsCommand, HeadBucketCommand, HeadObjectCommand,
  ListMultipartUploadsCommand, ListObjectsV2Command, PutBucketPolicyCommand, S3Client,
} from '@aws-sdk/client-s3';
import { S3Storage } from '../packages/kernel/src/storage/s3.ts';
import { storageContract } from './helpers/storage-contract.ts';
import { MemoryMediaStore } from '../packages/kernel/src/media/store.ts';
import { createMediaService } from '../packages/kernel/src/media/service.ts';

const skip = process.env.TEST_S3 !== '1';
const endpoint = process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9000';
const bucket = process.env.TEST_S3_BUCKET ?? 'zveno-test';
const settings = {
  kind: 's3' as const,
  bucket,
  region: 'us-east-1',
  endpoint,
  accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID ?? 'zveno',
  secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY ?? 'zveno-minio-dev',
  forcePathStyle: true,
  publicUrl: `${endpoint}/${bucket}`,
};

function assertTestBucket() {
  if (!settings.bucket.startsWith('zveno-test')) {
    throw new Error(`TEST_S3_BUCKET must start with "zveno-test" (got "${settings.bucket}"): the test makes the bucket public and writes into it`);
  }
}

async function ensureBucket() {
  assertTestBucket();
  const client = new S3Client({
    region: settings.region, endpoint: settings.endpoint, forcePathStyle: true,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
  });
  try {
    await client.send(new HeadBucketCommand({ Bucket: settings.bucket }));
  } catch (error) {
    const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (e.name !== 'NotFound' && e.name !== 'NoSuchBucket' && e.$metadata?.httpStatusCode !== 404) throw error;
    await client.send(new CreateBucketCommand({ Bucket: settings.bucket }));
  }
  await client.send(new PutBucketPolicyCommand({
    Bucket: settings.bucket,
    Policy: JSON.stringify({
      Version: '2012-10-17',
      Statement: [{ Effect: 'Allow', Principal: '*', Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${settings.bucket}/*`] }],
    }),
  }));
  return client;
}

async function removePrefix(client: S3Client, prefix: string) {
  for (;;) {
    const listed = await client.send(new ListObjectsV2Command({ Bucket: settings.bucket, Prefix: prefix }));
    const keys = (listed.Contents ?? []).flatMap((item) => (item.Key ? [{ Key: item.Key }] : []));
    if (keys.length === 0) break;
    await client.send(new DeleteObjectsCommand({ Bucket: settings.bucket, Delete: { Objects: keys } }));
  }
  const uploads = await client.send(new ListMultipartUploadsCommand({ Bucket: settings.bucket, Prefix: prefix }));
  for (const upload of uploads.Uploads ?? []) {
    if (upload.Key && upload.UploadId) {
      await client.send(new AbortMultipartUploadCommand({ Bucket: settings.bucket, Key: upload.Key, UploadId: upload.UploadId }));
    }
  }
}

storageContract('s3 (MinIO)', async () => {
  const client = await ensureBucket();
  return { storage: new S3Storage(settings), cleanup: () => removePrefix(client, 'contract/') };
}, { skip });

test('s3: content type, cache header and public URL work', { skip }, async () => {
  const client = await ensureBucket();
  const storage = new S3Storage(settings);
  const key = `contract/${Date.now()}/public.txt`;
  await storage.put(key, Readable.from(Buffer.from('public')), { contentType: 'text/plain' });
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: settings.bucket, Key: key }));
    assert.equal(head.ContentType, 'text/plain');
    assert.equal(head.CacheControl, 'public, max-age=31536000, immutable');
    const response = await fetch(storage.publicUrl(key));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'public');
  } finally {
    await storage.delete(key);
  }
});

test('s3: physical media verification detects externally deleted original and variant objects', { skip }, async () => {
  const client = await ensureBucket();
  const storage = new S3Storage(settings);
  const prefix = `contract/revision-${Date.now()}`;
  const key = `${prefix}/original.png`, variant = `${prefix}/w8.webp`;
  const store = new MemoryMediaStore();
  const media = createMediaService({ store, storage, locales: ['ru'], usage: async () => [] });
  try {
    await storage.put(key, Readable.from(Buffer.from('original')), { contentType: 'image/png' });
    await storage.put(variant, Readable.from(Buffer.from('variant')), { contentType: 'image/webp' });
    const record = await store.insert({ key, originalName: 'original.png', mime: 'image/png', size: 8,
      width: 8, height: 8, alt: {}, uploadedBy: null,
      variants: [{ key: variant, format: 'webp', width: 8, height: 8, size: 7 }],
    });
    assert.deepEqual(await media.services.exists([record.id], { verifyFiles: true }), new Set([record.id]));
    await storage.delete(variant);
    assert.deepEqual(await media.services.exists([record.id], { verifyFiles: true }), new Set());
    await storage.put(variant, Readable.from(Buffer.from('variant')), { contentType: 'image/webp' });
    await storage.delete(key);
    assert.deepEqual(await media.services.exists([record.id], { verifyFiles: true }), new Set());
    assert.deepEqual(await media.services.exists([record.id]), new Set([record.id]), 'metadata-only callers retain existing semantics');
    assert.ok(await store.findById(record.id));
  } finally { await removePrefix(client, prefix); client.destroy(); }
});

test('s3: a failed put leaves no object and no multipart upload', { skip }, async () => {
  const client = await ensureBucket();
  const storage = new S3Storage(settings);
  const prefix = `contract/${Date.now()}/failed`;
  const key = `${prefix}/big.bin`;
  async function* broken() {
    yield Buffer.alloc(6 * 1024 * 1024, 1);
    yield Buffer.alloc(6 * 1024 * 1024, 2);
    throw new Error('stream failed');
  }
  try {
    await assert.rejects(() => storage.put(key, Readable.from(broken()), { contentType: 'application/octet-stream' }), /stream failed/);
    const objects = await client.send(new ListObjectsV2Command({ Bucket: settings.bucket, Prefix: prefix }));
    assert.equal(objects.KeyCount, 0);
    const uploads = await client.send(new ListMultipartUploadsCommand({ Bucket: settings.bucket, Prefix: prefix }));
    assert.equal((uploads.Uploads ?? []).length, 0);
  } finally {
    await removePrefix(client, prefix);
  }
});

test('theme SVG logo API writes sanitized public SVG to S3 and deletes a replaced logo', { skip }, async () => {
  const { cp, mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createTestApp } = await import('./helpers/app.ts');
  const { multipart } = await import('./helpers/multipart.ts');
  const client = await ensureBucket();
  const root = await mkdtemp(join(tmpdir(), 'zveno-theme-s3-'));
  let app: Awaited<ReturnType<typeof createTestApp>>['app'] | undefined;
  let key: string | undefined;
  try {
    await cp(`dist/themes/default/${defaultManifest.version}`, join(root, `default/${defaultManifest.version}`), { recursive: true });
    const ctx = await createTestApp({ modules: [], themesRoot: root, wrapStorage: () => new S3Storage(settings) });
    app = ctx.app;
    const { headers } = await ctx.login('admin@zveno.local');
    const form = multipart([{ name: 'file', filename: 'logo.svg', type: 'image/svg+xml', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><script>alert(1)</script><path d="M0 0h40v20z"/></svg>') }]);
    const response = await app.inject({ method: 'POST', url: '/api/themes/default/logo', headers: { ...headers, 'content-type': form.contentType }, payload: form.payload });
    assert.equal(response.statusCode, 201, response.body);
    const payload = response.json();
    key = payload.logo.key;
    const object = await fetch(payload.url);
    assert.equal(object.status, 200);
    assert.match(object.headers.get('content-type') ?? '', /image\/svg\+xml/);
    assert.ok(!(await object.text()).includes('<script'));
    assert.equal((await app.inject({ method: 'PUT', url: '/api/themes/default/settings', headers, payload: { values: { logo: payload.logo } } })).statusCode, 200);
    assert.equal((await app.inject({ method: 'PUT', url: '/api/themes/default/settings', headers, payload: { values: { logo: null } } })).statusCode, 200);
    assert.equal((await fetch(payload.url)).status, 404);
  } finally {
    if (key) await new S3Storage(settings).delete(key);
    await app?.close();
    await rm(root, { recursive: true, force: true });
    client.destroy();
  }
});
