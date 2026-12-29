import { execFile } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  assertPayloadPath, defaultArchiveLimits, parseExtensionDescriptor, parseExtensionManifest, verifyExtensionArchive,
} from '@zveno/extension-kit';
import { assertBuildOutputs } from './lib/build-paths.ts';
import { bundleServer, localPath, sourceFile } from './lib/build-extension-server.ts';
import { zip } from './lib/zip.ts';

const packageInfo = z.object({
  version: z.string().optional(),
  zveno: z.object({ extensionAssets: z.array(z.string()).optional(), extensionCanvas: z.boolean().optional() }).optional(),
});

export async function buildExtension(directory: string, moduleOnly = false) {
  const keyFile = process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE;
  if (!keyFile) throw new Error('Set ZVENO_EXTENSION_SIGNING_KEY_FILE to the publisher’s Ed25519 PEM key file.');
  const root = await realpath(directory);
  const descriptor = parseExtensionDescriptor(JSON.parse(await readFile(await sourceFile(root, 'extension.json'), 'utf8')));
  if (descriptor.kind === 'plugin' || (moduleOnly && descriptor.kind !== 'module')) {
    throw new Error('Unexpected extension kind');
  }
  for (const role of ['admin', 'ssr', 'islands'] as const) {
    if ((descriptor.entrypoints[role] || (descriptor.kind === 'theme' && role === 'ssr'))
      && !descriptor.capabilities.includes(role)) throw new Error('Missing capability: ' + role);
  }
  const pkg = packageInfo.parse(JSON.parse(await readFile(await sourceFile(root, 'package.json'), 'utf8')));
  if ((descriptor.kind === 'module' || pkg.version) && pkg.version !== descriptor.version) {
    throw new Error('Version mismatch between package.json and extension.json');
  }
  const filename = `${descriptor.kind}-${descriptor.name}-${descriptor.version}.zip`;
  const output = resolve('dist', filename);
  await assertBuildOutputs([output]);
  const signingFile = await stat(keyFile);
  const existing = await stat(output).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!signingFile.isFile() || (existing?.dev === signingFile.dev && existing.ino === signingFile.ino)) {
    throw new Error('Expected a signing key file separate from the output');
  }

  const payload = new Map<string, Buffer>();
  let total = 0;
  function add(path: string, content: Buffer) {
    assertPayloadPath(path);
    if (payload.has(path)) throw new Error('Duplicate extension file: ' + path);
    if (content.includes('PRIVATE KEY-----')) throw new Error('Refusing to publish private key material');
    total += content.length;
    if (total > defaultArchiveLimits.maxUnpackedBytes || payload.size + 3 > defaultArchiveLimits.maxFiles) {
      throw new Error('Extension exceeds archive limits');
    }
    payload.set(path, content);
  }
  async function include(base: string, path: string) {
    assertPayloadPath(path);
    const data = await readFile(await sourceFile(base, path));
    if (/\.(?:css|svg|txt|sql|json)$/i.test(path) && (data.includes(root) || localPath.test(data.toString('utf8')))) {
      throw new Error('The resource contains a local path: ' + path);
    }
    add(path, data);
  }
  const project = resolve(import.meta.dirname, '..');
  const legal = [join(project, 'modules'), join(project, 'packages')].includes(dirname(root)) ? project : root;
  for (const path of ['LICENSE', 'THIRD_PARTY_NOTICES']) await include(legal, path);
  for (const path of pkg.zveno?.extensionAssets ?? []) {
    if (!path.startsWith('assets/')) throw new Error('Expected an assets/ path');
    await include(root, path);
  }
  for (const locale of descriptor.locales) await include(root, 'locales/' + locale + '.json');
  for (const { path } of descriptor.migrations) await include(root, path);
  if (pkg.zveno?.extensionCanvas) {
    add('assets/builder-canvas.css', await readFile(new URL(import.meta.resolve('@zveno/block-kit/canvas.css'))));
    add('assets/tokens.css', await readFile(new URL(import.meta.resolve('@zveno/design/system/tokens.css'))));
  }
  const { service, admin, ssr, islands } = descriptor.entrypoints;
  if (descriptor.kind === 'module') {
    const server = await bundleServer(root, payload, descriptor);
    if (service) add(service, await bundleServer(root, payload, descriptor, 'service'));
    add('server/index.js', server);
  }
  if (descriptor.kind === 'theme' || admin || ssr || islands) {
    const stage = await mkdtemp(join(tmpdir(), 'zveno-ui-'));
    try {
      // Only a publisher builds trusted source. Neither the signing key nor the site's
      // environment is needed by the process which imports the author's module.
      await promisify(execFile)(process.execPath, [
        '--no-env-file', '--no-install', join(import.meta.dirname, 'lib/build-extension-ui.ts'), root, stage,
      ], {
        cwd: stage, env: { PATH: process.env.PATH, NODE_PATH: join(project, 'node_modules'), NODE_ENV: 'production' },
        timeout: 90_000,
      });
      for (const file of await readdir(stage, { recursive: true, withFileTypes: true })) {
        if (file.isDirectory()) continue;
        const path = relative(stage, join(file.parentPath, file.name)).split(sep).join('/');
        if (!file.isFile()) throw new Error('Expected regular build output: ' + path);
        const content = await readFile(await sourceFile(stage, path));
        const pathPattern = path.endsWith('.js') ? /(?:^|[\s"'(=])(?:file:\/\/\/|\/(?:Users|home|private|var|tmp)\/)/i : localPath;
        if (/\.(?:js|css|json|svg|txt)$/i.test(path)
          && ([root, stage, project].some(s => content.includes(s)) || pathPattern.test(content.toString('utf8')))) {
          throw new Error('Generated resource contains a local path: ' + path);
        }
        add(path, content);
      }
    } finally { await rm(stage, { recursive: true, force: true }); }
  }

  const files = [...payload.keys()].sort().map(path => {
    const data = payload.get(path)!;
    return { path, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
  });
  const manifest = parseExtensionManifest({ ...descriptor, files });
  const bytes = Buffer.from(JSON.stringify(manifest) + '\n');
  const key = createPrivateKey(await readFile(keyFile));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 signing key');
  const archive = zip([
    { name: 'extension.json', data: bytes },
    { name: 'extension.sig', data: sign(null, bytes, key) },
    ...files.map(({ path }) => ({ name: path, data: payload.get(path)! })),
  ]);
  const { sha256 } = await verifyExtensionArchive(archive, {
    publishers: new Map([[manifest.publisher, { publicKey: createPublicKey(key) }]]),
  });

  await mkdir(dirname(output), { recursive: true });
  const stage = await mkdtemp(join(dirname(output), '.zveno-module-'));
  try {
    await writeFile(join(stage, filename), archive, { flag: 'wx' });
    await rename(join(stage, filename), output);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  console.log(`Built ${output}\nSHA-256 ${sha256}`);
}
