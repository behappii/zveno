import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fromBuffer, type Entry, type ZipFile } from 'yauzl';
import { themeManifestSchema } from '../../../theme-kit/src/manifest.ts';
import type { ThemeManifest } from '../../../theme-kit/src/index.ts';

export type ArchiveLimits = { maxArchiveBytes: number; maxFiles: number; maxUnpackedBytes: number };
export const defaultArchiveLimits: ArchiveLimits = { maxArchiveBytes: 52_428_800, maxFiles: 2000, maxUnpackedBytes: 209_715_200 };
export class ThemeArchiveError extends Error {
  constructor(message: string) { super(message); this.name = 'ThemeArchiveError'; }
}
const invalid = (message: string): never => { throw new ThemeArchiveError(message); };
function open(buffer: Buffer): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true, autoClose: false }, (error, file) => {
      if (error || !file) reject(new ThemeArchiveError('Файл не похож на zip-архив'));
      else resolve(file);
    });
  });
}
function directory(file: ZipFile, maxFiles: number): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    const result: Entry[] = [];
    const onError = (error: Error) => { cleanup(); reject(error); };
    const onEnd = () => { cleanup(); resolve(result); };
    const onEntry = (item: Entry) => {
      result.push(item);
      if (result.length > maxFiles) onError(new ThemeArchiveError('Слишком много файлов в архиве'));
      else file.readEntry();
    };
    const cleanup = () => { file.off('error', onError); file.off('end', onEnd); file.off('entry', onEntry); };
    file.on('error', onError).on('end', onEnd).on('entry', onEntry);
    file.readEntry();
  });
}
function readItem(file: ZipFile, item: Entry, budget: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    file.openReadStream(item, (error, stream) => {
      if (error || !stream) { reject(error ?? new Error('Нет потока файла')); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > budget || size > item.uncompressedSize) {
          stream.destroy(new ThemeArchiveError('Превышен распакованный объём архива'));
        } else chunks.push(chunk);
      });
      stream.once('error', reject);
      stream.once('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}
export async function extractThemeArchive(buffer: Buffer, targetDir: string, limits = defaultArchiveLimits): Promise<ThemeManifest> {
  let file: ZipFile | undefined;
  let ownTarget = false;
  try {
    if (buffer.length > limits.maxArchiveBytes) invalid('Превышен размер zip-архива');
    file = await open(buffer);
    if (file.entryCount > limits.maxFiles) invalid('Слишком много файлов в архиве');
    const items = await directory(file, limits.maxFiles);
    const names = new Set<string>();
    let declared = 0;
    for (const item of items) {
      const name = item.fileName;
      const parts = name.replace(/\/$/, '').split('/');
      if (!name || name.includes('\\') || name.includes('\0') || name.includes(':')
        || parts.some((part) => !part || part === '.' || part === '..')) invalid(`Небезопасный путь файла: ${name}`);
      const mode = (item.externalFileAttributes >>> 16) & 0o170000;
      if (mode && mode !== 0o100000 && mode !== 0o040000) invalid(`Ссылки и специальные файлы запрещены: ${name}`);
      if (mode === 0o040000 && !name.endsWith('/')) invalid(`Неверное имя каталога: ${name}`);
      if (item.generalPurposeBitFlag & 1) invalid('Зашифрованные архивы не поддерживаются');
      const normalized = name.replace(/\/$/, '');
      if (names.has(normalized)) invalid(`Повторяющееся имя файла: ${name}`);
      names.add(normalized);
      declared += item.uncompressedSize;
      if (declared > limits.maxUnpackedBytes) invalid('Превышен распакованный объём архива');
    }
    if (!names.has('theme.json')) invalid('В корне архива должен лежать theme.json');
    if (!items.some((item) => item.fileName === 'server/index.js')) invalid('В архиве отсутствует server/index.js');
    for (const item of items) {
      if (item.fileName !== 'theme.json' && !/^(server|assets)\//.test(item.fileName)) invalid(`Недопустимый файл в корне архива: ${item.fileName}`);
    }
    await mkdir(targetDir);
    ownTarget = true;
    let actual = 0;
    let manifest: ThemeManifest | undefined;
    for (const item of items) {
      if (item.fileName.endsWith('/')) continue;
      const content = await readItem(file, item, limits.maxUnpackedBytes - actual);
      actual += content.length;
      if (item.fileName === 'theme.json') {
        try { manifest = themeManifestSchema.parse(JSON.parse(content.toString('utf8'))); }
        catch (error) { invalid(`Описание темы theme.json неверно: ${error instanceof Error ? error.message : String(error)}`); }
      }
      const path = join(targetDir, item.fileName);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content, { flag: 'wx' });
    }
    if (!manifest) throw new ThemeArchiveError('В корне архива должен лежать theme.json');
    return manifest;
  } catch (error) {
    if (ownTarget) await rm(targetDir, { recursive: true, force: true });
    if (error instanceof ThemeArchiveError) throw error;
    if (error instanceof Error && /invalid relative path|absolute path|invalid characters in fileName/.test(error.message)) {
      throw new ThemeArchiveError('Небезопасный путь или имя файла в архиве');
    }
    throw new ThemeArchiveError(`Не удалось распаковать архив: ${error instanceof Error ? error.message : String(error)}`);
  } finally { file?.close(); }
}
