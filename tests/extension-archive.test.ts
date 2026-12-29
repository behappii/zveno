import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { verifyExtensionArchive } from '../packages/extension-kit/src/archive.ts';
import { zip } from '../scripts/lib/zip.ts';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const trust = { publishers: new Map([['zveno', { publicKey }]]) };
const server = { name: 'server/index.js', data: 'throw new Error("module executed")' };
const migration = { id: 'site-users-0000', path: 'migrations/0000_site_users.sql' };
const moduleFields = {
  formatVersion: 1, kind: 'module', name: 'site-users', version: '1.0.0', publisher: 'zveno',
  requires: { core: '^1.3.0', moduleKit: '^1.0.0' }, dependencies: {}, optionalDependencies: {},
  capabilities: [], locales: [], entrypoints: { server: server.name }, migrations: [],
};
type File = { name: string; data: string | Buffer; mode?: number };
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
function signed(payload: File[] = [server], fields: Record<string, unknown> = {}) {
  const files = payload.map(({ name: path, data }) => ({ path, size: Buffer.byteLength(data), sha256: sha256(data) }));
  const manifest = Buffer.from(JSON.stringify({ ...moduleFields, files, ...fields }, null, 2) + '\n');
  return [
    { name: 'extension.json', data: manifest },
    { name: 'extension.sig', data: sign(null, manifest, privateKey) },
    ...payload,
  ];
}

test('verifies the exact signed bytes and returns only the payload, without executing it', async () => {
  const sql = { name: migration.path, data: 'SELECT 1 / 0;' };
  const locale = { name: 'locales/ru.json', data: '{"title":"Пользователи"}' };
  const entries = signed([locale, sql, server], { migrations: [migration], locales: ['ru'] });
  const input = zip(entries.reverse());
  const expectedSha256 = sha256(input);
  const result = await verifyExtensionArchive(input, { ...trust, expectedSha256 });
  assert.equal(result.sha256, expectedSha256);
  assert.equal(result.manifest.name, 'site-users');
  assert.deepEqual(result.files, new Map([locale, sql, server].map(file => [file.name, Buffer.from(file.data)])));
});

test('rejects unknown, revoked and mismatched publishers, malformed signatures and catalog mismatches', async () => {
  const [manifest, signature] = signed();
  const input = zip([manifest, signature, server]);
  await assert.rejects(verifyExtensionArchive(input, { publishers: new Map() }), /издател/i);
  for (const publisher of [{ publicKey, revoked: true }, { publicKey: privateKey },
    { publicKey: generateKeyPairSync('ed25519').publicKey }]) {
    await assert.rejects(verifyExtensionArchive(input, { publishers: new Map([['zveno', publisher]]) }), /издател|подпис|ключ/i);
  }
  await assert.rejects(verifyExtensionArchive(input, { ...trust, expectedSha256: '0'.repeat(64) }), /SHA-256/i);
  for (const entries of [[signature, server], [manifest, server],
    [manifest, { ...signature, data: Buffer.alloc(63) }, server],
    [{ ...manifest, data: manifest.data.toString().trimEnd() }, signature, server]]) {
    await assert.rejects(verifyExtensionArchive(zip(entries), trust), /extension\.(json|sig)|подпис/i);
  }
});

test('checks manifest format, payload size, hashes and exact membership', async () => {
  const [manifest, signature] = signed();
  for (const entries of [
    signed([server], { formatVersion: 2 }),
    [manifest, signature],
    [manifest, signature, server, { name: 'LICENSE', data: 'ok' }],
    [manifest, signature, { ...server, data: 'x'.repeat(server.data.length) }],
    [manifest, signature, { ...server, data: server.data + ' ' }],
  ]) await assert.rejects(verifyExtensionArchive(zip(entries), trust));
});

test('forbids duplicate names, unsafe paths, links, directories and special files', async () => {
  const entries = signed();
  for (const invalid of [entries[0], server, ...['../x', '/tmp/x', 'assets\\x', 'assets//x', 'assets/./x', 'assets/'].map(name => ({ name }))]) {
    await assert.rejects(verifyExtensionArchive(zip([...entries, invalid]), trust));
  }
  for (const mode of [0o120777, 0o040755, 0o010644, 0o060644]) {
    await assert.rejects(verifyExtensionArchive(zip(signed([{ ...server, mode }])), trust), /тип|ссылк/i);
  }
});

test('rejects whitespace, non-UTF-8 entrypoints and migrations, and invalid locale JSON', async () => {
  for (const data of ['', ' \t\r\n', Buffer.from([0xff])]) {
    await assert.rejects(verifyExtensionArchive(zip(signed([{ ...server, data }])), trust));
    const files = signed([server, { name: migration.path, data }], { migrations: [migration] });
    await assert.rejects(verifyExtensionArchive(zip(files), trust));
  }
  for (const data of ['{', '[]', 'null']) {
    const files = signed([server, { name: 'locales/ru.json', data }], { locales: ['ru'] });
    await assert.rejects(verifyExtensionArchive(zip(files), trust));
  }
});

test('validates theme.json and matches its name and version to the signed manifest', async () => {
  const theme = {
    name: 'plain', version: '1.0.0', label: 'Plain', description: 'Theme', templates: ['cms/page'], blocks: [], settings: {},
  };
  const fields = { kind: 'theme', name: theme.name, requires: { ...moduleFields.requires, ssr: '^1.0.0' } };
  const pack = (value: unknown) => zip(signed([server, { name: 'theme.json', data: JSON.stringify(value) }], fields));
  assert.equal((await verifyExtensionArchive(pack(theme), trust)).manifest.kind, 'theme');
  for (const invalid of [{}, { ...theme, name: 'other' }, { ...theme, version: '2.0.0' }]) {
    await assert.rejects(verifyExtensionArchive(pack(invalid), trust), /theme\.json/);
  }
  await assert.rejects(verifyExtensionArchive(zip(signed([server], fields)), trust));
});

for (const state of ['missing', 'empty', 'present']) {
  test(`checks every default logo when the second theme asset is ${state}`, async () => {
    const logo = (src: string) => ({ type: 'logo', label: 'Logo', default: { src, width: 32, height: 32 } });
    const theme = {
      name: 'plain', version: '1.0.0', label: 'Plain', description: 'Theme', templates: ['cms/page'], blocks: [],
      settings: { logo: logo('logo.svg'), footerLogo: logo('footer/logo.svg') },
    };
    const fields = { kind: 'theme', name: theme.name, requires: { ...moduleFields.requires, ssr: '^1.0.0' } };
    const files = [server, { name: 'theme.json', data: JSON.stringify(theme) }, { name: 'assets/logo.svg', data: '<svg/>' }];
    if (state !== 'missing') files.push({ name: 'assets/footer/logo.svg', data: state === 'empty' ? '' : '<svg/>' });
    const result = verifyExtensionArchive(zip(signed(files, fields)), trust);
    if (state === 'present') await result;
    else await assert.rejects(result, /assets\/footer\/logo\.svg/);
  });
}

test('bounds archive bytes, entries and total unpacked bytes including metadata', async () => {
  const entries = signed();
  const input = zip(entries);
  const limits = {
    maxArchiveBytes: input.length, maxFiles: entries.length,
    maxUnpackedBytes: entries.reduce((sum, file) => sum + Buffer.byteLength(file.data), 0),
    maxManifestBytes: entries[0].data.length,
  };
  await verifyExtensionArchive(input, trust, limits);
  for (const [key, value] of Object.entries(limits)) {
    await assert.rejects(verifyExtensionArchive(input, trust, { ...limits, [key]: value - 1 }), /размер|объём|файл|лимит/i);
  }
});

test('rejects malformed, ambiguous or incomplete ZIP headers and incorrect CRC or inflated lengths', async () => {
  const input = zip(signed());
  const directory = input.readUInt32LE(input.length - 6);
  for (const invalid of [Buffer.from('not a zip'), input.subarray(0, -1), Buffer.concat([input, Buffer.from('extra')])]) {
    await assert.rejects(verifyExtensionArchive(invalid, trust));
  }
  for (const offsets of [[30], [8], [14], [18], [22], [6, directory + 8], [14, directory + 16],
    [22, directory + 24], [directory + 42], [input.length - 10]]) {
    const invalid = Buffer.from(input);
    for (const offset of offsets) invalid[offset] ^= 1;
    await assert.rejects(verifyExtensionArchive(invalid, trust), /ZIP|CRC|размер|распаков/i);
  }
});

test('checks stored data and the exact boundary of a Deflate stream', async () => {
  const input = zip(signed());
  const directory = input.readUInt32LE(input.length - 6);
  const record = input.indexOf(server.name, directory) - 46;
  const local = input.readUInt32LE(record + 42);
  const data = local + 30 + server.name.length;
  function replaceServer(method: number, packed: Buffer) {
    const result = Buffer.concat([input.subarray(0, data), packed, input.subarray(directory)]);
    const moved = record + data + packed.length - directory;
    result.writeUInt32LE(data + packed.length, result.length - 6);
    result.writeUInt16LE(method, moved + 10);
    result.writeUInt16LE(method, local + 8);
    result.writeUInt32LE(packed.length, moved + 20);
    result.writeUInt32LE(packed.length, local + 18);
    return result;
  }
  const stored = replaceServer(0, Buffer.from(server.data));
  const result = verifyExtensionArchive(stored, { ...trust, expectedSha256: sha256(stored) });
  stored.fill(0);
  const file = (await result).files.get(server.name)!;
  assert.equal(file.toString(), server.data);
  assert.equal(file.buffer.byteLength, file.byteLength, 'a stored file must not expose the archive snapshot');
  await assert.rejects(verifyExtensionArchive(replaceServer(0, Buffer.from('short')), trust), /размер/i);
  const padded = Buffer.concat([input.subarray(data, directory), Buffer.from('extra')]);
  await assert.rejects(verifyExtensionArchive(replaceServer(8, padded), trust), /размер/i);
});

test('refuses unsupported ZIP versions, reserved flags and extra directory data', async () => {
  const input = zip(signed());
  const directory = input.readUInt32LE(input.length - 6);
  for (const [offsets, value] of [
    [[4, directory + 6], 0], [[6, directory + 8], 8], [[8, directory + 10], 99],
    [[directory + 30], 2], [[directory + 34], 1], [[directory + 38], 0x10],
  ] as const) {
    const invalid = Buffer.from(input);
    for (const offset of offsets) invalid.writeUInt16LE(value, offset);
    await assert.rejects(verifyExtensionArchive(invalid, trust), /ZIP/i);
  }
});
