import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { zip } from './helpers/zip.ts';
import { extractThemeArchive, defaultArchiveLimits } from '../packages/kernel/src/themes/archive.ts';
const manifest = await readFile('packages/theme-default/theme.json', 'utf8');
const valid = [{ name: 'theme.json', data: manifest }, { name: 'server/index.js', data: 'export function render() {}' }, { name: 'assets/a.css', data: 'body{}' }];
async function check(files: Parameters<typeof zip>[0] | Buffer, error?: RegExp, limits = defaultArchiveLimits) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-archive-'));
  const target = join(root, 'theme');
  try {
    const action = () => extractThemeArchive(Buffer.isBuffer(files) ? files : zip(files), target, limits);
    if (error) {
      await assert.rejects(action, error);
      await assert.rejects(access(target), { code: 'ENOENT' });
    } else {
      assert.equal((await action()).name, 'default');
      assert.equal(await readFile(join(target, 'assets/a.css'), 'utf8'), 'body{}');
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}
test('extracts a valid theme and returns its manifest', () => check(valid));
test('rejects an archive wrapped in a folder', () => check(valid.map((file) => ({ ...file, name: `wrapped/${file.name}` })), /В корне архива должен лежать theme.json/));
test('rejects path traversal and absolute paths', async () => {
  for (const name of ['../x', '/etc/x', 'assets/../../x', 'assets\\x', 'assets/./x', 'assets//x']) await check([...valid, { name }], /путь|имя/i);
});
test('rejects symlinks', () => check([...valid, { name: 'assets/link', mode: 0o120777, data: '/etc/passwd' }], /ссылк/i));
test('rejects unexpected top-level files', async () => {
  for (const name of ['README.md', 'node_modules/x']) await check([...valid, { name }], new RegExp(name));
});
test('rejects duplicate names', () => check([...valid, valid[0]], /повтор/i));
test('requires server/index.js', () => check(valid.filter((file) => !file.name.startsWith('server/')), /server\/index.js/));
test('rejects an invalid theme.json', () => check([{ name: 'theme.json', data: '{}' }, valid[1]], /Описание темы theme.json неверно:.*name/s));
test('enforces file count and unpacked size', async () => {
  await check(valid, /файл/i, { ...defaultArchiveLimits, maxFiles: 2 });
  await check(valid, /объём/i, { ...defaultArchiveLimits, maxUnpackedBytes: 10 });
  await check(valid, /архив/i, { ...defaultArchiveLimits, maxArchiveBytes: 10 });
});
test('rejects data that is not zip', () => check(Buffer.from('not zip'), /Файл не похож на zip-архив/));
