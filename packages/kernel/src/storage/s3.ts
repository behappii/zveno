import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, NoSuchKey, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { Readable } from 'node:stream';
import type { RuntimeEnv } from '../env.ts';
import { assertStorageKey, StorageNotFound, type Storage } from './storage.ts';

type S3Settings = Extract<RuntimeEnv['storage'], { kind: 's3' }>;

export class S3Storage implements Storage {
  private readonly client: S3Client;
  private readonly settings: S3Settings;

  constructor(settings: S3Settings) {
    this.settings = settings;
    this.client = new S3Client({
      region: settings.region,
      endpoint: settings.endpoint,
      forcePathStyle: settings.forcePathStyle,
      credentials: settings.accessKeyId && settings.secretAccessKey
        ? { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey }
        : undefined,
    });
  }

  async put(key: string, body: Readable, options: { contentType: string }) {
    assertStorageKey(key);
    await new Upload({
      client: this.client,
      params: {
        Bucket: this.settings.bucket,
        Key: key,
        Body: body,
        ContentType: options.contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      },
    }).done();
  }

  async get(key: string) {
    assertStorageKey(key);
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.settings.bucket, Key: key }));
      return result.Body as Readable;
    } catch (error) {
      if (error instanceof NoSuchKey || (error as { name?: string }).name === 'NoSuchKey') throw new StorageNotFound(key);
      throw error;
    }
  }

  async delete(key: string) {
    assertStorageKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.settings.bucket, Key: key }));
  }

  async isEmpty() {
    const result = await this.client.send(new ListObjectsV2Command({ Bucket: this.settings.bucket, MaxKeys: 1 }));
    return !result.Contents?.length && !result.KeyCount && !result.IsTruncated;
  }

  publicUrl(key: string) {
    assertStorageKey(key);
    return `${this.settings.publicUrl}/${key}`;
  }
}
