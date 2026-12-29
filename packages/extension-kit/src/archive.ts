import { createHash, verify, type KeyObject } from 'node:crypto';
import { crc32, createInflateRaw } from 'node:zlib';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';
import { assertPayloadPath, parseExtensionManifest, type ExtensionManifest } from './manifest.ts';

export type ArchiveLimits = {
  maxArchiveBytes: number;
  maxUnpackedBytes: number;
  maxFiles: number;
  maxManifestBytes: number;
};
export const defaultArchiveLimits: Readonly<ArchiveLimits> = Object.freeze({
  maxArchiveBytes: 50 * 1024 * 1024, maxUnpackedBytes: 200 * 1024 * 1024,
  maxFiles: 2000, maxManifestBytes: 1024 * 1024,
});
export type ArchiveTrust = {
  publishers: ReadonlyMap<string, { publicKey: KeyObject; revoked?: boolean }>;
  expectedSha256?: string;
};
export type VerifiedExtensionArchive = { manifest: ExtensionManifest; files: Map<string, Buffer>; sha256: string };

type Entry = { name: string; packed: Buffer; size: number; crc: number; method: number };
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// Format 1 uses single-disk ZIP32 with no comments, extras or data descriptors.
// The directory and local records must account for every byte exactly once.
function directory(input: Buffer, limits: ArchiveLimits): Map<string, Entry> {
  const end = input.length - 22;
  if (end < 0 || input.readUInt32LE(end) !== 0x06054b50 || input.readUInt32LE(end + 4)
    || input.readUInt16LE(end + 20)) throw new Error('Неверный формат ZIP');
  const count = input.readUInt16LE(end + 10);
  const start = input.readUInt32LE(end + 16);
  if (count !== input.readUInt16LE(end + 8) || start + input.readUInt32LE(end + 12) !== end) {
    throw new Error('Повреждён каталог ZIP');
  }
  if (count > limits.maxFiles) throw new Error('Слишком много файлов в ZIP');

  const entries = new Map<string, Entry>();
  const ranges: { start: number; end: number }[] = [];
  let cursor = start;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || input.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Неверная запись каталога ZIP');
    const header = input.subarray(cursor, cursor + 46);
    const version = header.readUInt16LE(6);
    const flags = header.readUInt16LE(8);
    const method = header.readUInt16LE(10);
    const length = header.readUInt16LE(28);
    const attributes = header.readUInt32LE(38);
    const mode = (attributes >>> 16) & 0o170000;
    const offset = header.readUInt32LE(42);
    // UTF-8 flag plus the compression-level bits for Deflate. ZIP 1.0 only supports Store.
    const allowedFlags = method === 8 ? 0x806 : 0x800;
    if ((version !== 20 && !(version === 10 && method === 0)) || (method !== 0 && method !== 8) || (flags & ~allowedFlags)
      || header.readUInt32LE(30) || header.readUInt16LE(34) || !length || cursor + 46 + length > end) {
      throw new Error('Неподдерживаемый формат записи ZIP');
    }
    if ((mode && mode !== 0o100000) || (attributes & 0x18)) throw new Error('Недопустимый тип файла в ZIP');
    const rawName = input.subarray(cursor + 46, cursor + 46 + length);
    const name = utf8.decode(rawName);
    if (name !== 'extension.json' && name !== 'extension.sig') assertPayloadPath(name);
    if (entries.has(name)) throw new Error(`Повтор файла в ZIP: ${name}`);

    // Both headers contain the same 26 bytes from version through extra field length.
    const dataStart = offset + 30 + length;
    const dataEnd = dataStart + header.readUInt32LE(20);
    if (dataEnd > start || input.readUInt32LE(offset) !== 0x04034b50
      || !input.subarray(offset + 4, offset + 30).equals(header.subarray(6, 32))
      || !input.subarray(offset + 30, dataStart).equals(rawName)) throw new Error('Заголовки ZIP не совпадают');
    ranges.push({ start: offset, end: dataEnd });
    const size = header.readUInt32LE(24);
    total += size;
    if (total > limits.maxUnpackedBytes) throw new Error('Превышен распакованный объём ZIP');
    if ((name === 'extension.json' || name === 'theme.json') && size > limits.maxManifestBytes) {
      throw new Error(`Превышен размер ${name}`);
    }
    if (name === 'extension.sig' && size !== 64) throw new Error('Неверный размер extension.sig');
    entries.set(name, { name, packed: input.subarray(dataStart, dataEnd), size, crc: header.readUInt32LE(16), method });
    cursor += 46 + length;
  }
  let next = 0;
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    if (range.start !== next) throw new Error('Недопустимое расположение записей ZIP');
    next = range.end;
  }
  if (next !== start || cursor !== end) throw new Error('Лишние байты в ZIP');
  return entries;
}

async function unpack({ name, packed, size, crc, method }: Entry): Promise<Buffer> {
  if (method === 0 && packed.length !== size) throw new Error(`Неверный размер файла ZIP: ${name}`);
  // Keep the backing store private to this entry even for uncompressed data.
  const data = Buffer.alloc(size);
  if (method === 8) {
    // Each entry is bounded by its exact size, already charged against the total.
    let written = 0;
    const stream = createInflateRaw();
    stream.end(packed);
    for await (const chunk of stream) {
      if (written + chunk.length > size) throw new Error(`Превышен размер файла ZIP: ${name}`);
      written += chunk.copy(data, written);
    }
    if (stream.bytesWritten !== packed.length || written !== size) throw new Error(`Неверный размер файла ZIP: ${name}`);
  } else packed.copy(data);
  if (crc32(data) !== crc) throw new Error(`Неверный CRC файла ZIP: ${name}`);
  return data;
}

function validatePayload(manifest: ExtensionManifest, files: Map<string, Buffer>) {
  for (const path of [...Object.values(manifest.entrypoints), ...manifest.migrations.map(step => step.path)]) {
    if (!path) continue;
    const data = files.get(path);
    if (!data || data.includes(0) || !utf8.decode(data).trim()) throw new Error(`Пустой или неверный файл: ${path}`);
  }
  for (const locale of manifest.locales) {
    const path = `locales/${locale}.json`;
    const messages = JSON.parse(utf8.decode(files.get(path)));
    if (!messages || typeof messages !== 'object' || Array.isArray(messages)) throw new Error(`Неверный словарь: ${path}`);
  }
  if (manifest.kind === 'theme') {
    const theme = themeManifestSchema.safeParse(JSON.parse(utf8.decode(files.get('theme.json'))));
    if (!theme.success || theme.data.name !== manifest.name || theme.data.version !== manifest.version) {
      throw new Error('Неверное описание темы или несовпадение имени и версии в theme.json');
    }
    for (const field of Object.values(theme.data.settings)) {
      if (field.type !== 'logo') continue;
      const path = `assets/${field.default.src}`;
      if (!files.get(path)?.length) throw new Error(`Логотип темы отсутствует или пуст: ${path}`);
    }
  }
}

export async function verifyExtensionArchive(
  input: Buffer, trust: ArchiveTrust, limits: ArchiveLimits = defaultArchiveLimits,
): Promise<VerifiedExtensionArchive> {
  for (const name of Object.keys(defaultArchiveLimits) as (keyof ArchiveLimits)[]) {
    if (!Number.isSafeInteger(limits[name]) || limits[name] < 0) throw new Error(`Неверный лимит ZIP: ${name}`);
  }
  if (input.length > limits.maxArchiveBytes) throw new Error('Превышен размер ZIP');
  // Keep the catalog hash, headers and data tied to one snapshot across awaits.
  const snapshot = Buffer.from(input);
  const digest = sha256(snapshot);
  if (trust.expectedSha256 !== undefined && trust.expectedSha256 !== digest) throw new Error('Не совпадает SHA-256 ZIP');
  const entries = directory(snapshot, limits);
  const metadata = entries.get('extension.json');
  const signature = entries.get('extension.sig');
  if (!metadata || !signature) throw new Error('В корне ZIP нужны extension.json и extension.sig');
  const bytes = await unpack(metadata);
  const raw = JSON.parse(utf8.decode(bytes));
  const publisher = trust.publishers.get(raw?.publisher);
  if (!publisher || publisher.revoked) throw new Error('Неизвестный или отозванный издатель');
  const { publicKey } = publisher;
  if (publicKey.type !== 'public' || publicKey.asymmetricKeyType !== 'ed25519'
    || !verify(null, bytes, publicKey, await unpack(signature))) throw new Error('Неверный ключ или подпись издателя');
  const manifest = parseExtensionManifest(raw);
  if (entries.size !== manifest.files.length + 2) throw new Error('Состав ZIP не совпадает с extension.json');
  const files = new Map<string, Buffer>();
  for (const { path, size, sha256: expected } of manifest.files) {
    const entry = entries.get(path);
    if (!entry || entry.size !== size) throw new Error(`Отсутствует файл или не совпадает размер: ${path}`);
    const data = await unpack(entry);
    if (sha256(data) !== expected) throw new Error(`Не совпадает SHA-256: ${path}`);
    files.set(path, data);
  }
  validatePayload(manifest, files);
  return { manifest, files, sha256: digest };
}
