import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import type { ExtensionManifest } from '@zveno/extension-kit';
import { zip } from '../../scripts/lib/zip.ts';

export function testPublisher(publisher = 'example') {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const trust = { publishers: new Map([[publisher, { publicKey }]]) };
  function build(fields: Pick<ExtensionManifest, 'name' | 'version'> & Partial<ExtensionManifest>,
    files: Record<string, Buffer | string> = { 'server/index.js': 'throw Error("unexpected import")' }) {
    const payload = Object.entries(files).map(([name, data]) => ({ name, data }));
    const manifest: ExtensionManifest = {
      formatVersion: 1, kind: 'module', publisher,
      requires: { core: '^0.1.0', moduleKit: '^0.1.0' },
      dependencies: {}, optionalDependencies: {}, capabilities: [], locales: [], migrations: [],
      entrypoints: { server: 'server/index.js' },
      ...fields,
      files: payload.map(({ name: path, data }) => ({
        path, size: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex'),
      })),
    };
    const bytes = Buffer.from(JSON.stringify(manifest) + '\n');
    return zip([{ name: 'extension.json', data: bytes }, { name: 'extension.sig', data: sign(null, bytes, privateKey) }, ...payload]);
  }
  return { trust, build };
}
