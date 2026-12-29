import { execFile } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { z } from 'zod';
import {
  assertPayloadPath, defaultArchiveLimits, parseExtensionDescriptor, parseExtensionManifest, verifyExtensionArchive,
} from '@zveno/extension-kit';
import { assertBuildOutputs } from './lib/build-paths.ts';
import { zip } from './lib/zip.ts';

const packageInfo = z.object({
  version: z.string(),
  zveno: z.object({ extensionAssets: z.array(z.string()) }).optional(),
});
const buildInfo = z.object({
  inputs: z.record(z.string(), z.object({
    imports: z.array(z.object({ path: z.string(), external: z.boolean().optional() })),
  })),
  outputs: z.record(z.string(), z.object({ exports: z.array(z.string()) })),
});

// Shared instances are supplied by the production host, including the SDK's ApiError.
const platform = new Set([
  '@zveno/db', '@zveno/design', '@zveno/module-kit', '@zveno/theme-kit', 'drizzle-orm', 'drizzle-orm/pg-core', 'zod',
]);
const designResources = new Set([
  '@zveno/design/fonts.css', '@zveno/design/system/tokens.css', '@zveno/design/system/zveno.css',
]);

async function sourceFile(root: string, path: string) {
  const segments = path.split('/');
  let current = root;
  for (const [index, segment] of segments.entries()) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('\\')) throw new Error('Invalid source path');
    current = join(current, segment);
    const stat = await lstat(current);
    if (index < segments.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) {
      throw new Error(`Expected a regular file without symbolic links: ${path}`);
    }
    if (stat.size > defaultArchiveLimits.maxUnpackedBytes) throw new Error('File exceeds the extension size limit');
  }
  return current;
}

// A leading slash can also be a public site URL, e.g. /media/logo.svg.
const localPath = /(?:^|[\s"'(=])(?:[Ff][Ii][Ll][Ee]:\/|[a-zA-Z]:[\\/]|\\\\|\/(?:Users|home|private|srv|tmp|var|etc|opt|usr|mnt|Volumes)\/)/;

// Bun's import graph omits resource URLs and import.meta.resolve calls. Validate
// these against the published layout, where the entry lives in server/.
function checkReferences(code: string, payload: ReadonlyMap<string, Buffer>) {
  const source = ts.createSourceFile('index.js', code, ts.ScriptTarget.Latest, true);
  function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node) && (localPath.test(node.text) || /^file:/i.test(node.text)
      || /^\/.*\.(?:[cm]?[jt]sx?|svelte|node|sql|json)$/i.test(node.text))) {
      throw new Error('The server bundle contains a local path');
    }
    if (ts.isCallExpression(node)) {
      const call = node.expression.getText(source);
      if (call === 'import.meta.resolve') {
        const [name] = node.arguments;
        if (node.arguments.length !== 1 || !ts.isStringLiteralLike(name) || !designResources.has(name.text)) {
          throw new Error('Unsupported platform resource');
        }
      } else if (['import', 'require', 'require.resolve', 'import.meta.require', 'Bun.resolve', 'Bun.resolveSync'].includes(call)) {
        throw new Error('Unsupported dynamic dependency');
      }
    }
    if (ts.isNewExpression(node) && node.expression.getText(source) === 'URL') {
      const [path, base] = node.arguments ?? [];
      if (base?.getText(source) === 'import.meta.url'
        && (!ts.isStringLiteralLike(path) || !path.text.startsWith('../') || !payload.has(path.text.slice(3)))) {
        throw new Error('Missing bundled resource referenced by the server');
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

async function bundleServer(root: string, payload: ReadonlyMap<string, Buffer>) {
  const temp = await mkdtemp(join(tmpdir(), 'zveno-module-'));
  try {
    // Bun synthesizes a default export even for an empty CommonJS input.
    const entry = await sourceFile(root, 'src/extension.ts');
    const source = ts.createSourceFile(entry, await readFile(entry, 'utf8'), ts.ScriptTarget.Latest);
    if (!ts.isExternalModule(source)) throw new Error('Expected an ESM entry point in src/extension.ts');
    const js = join(temp, 'index.js');
    const metadata = join(temp, 'build.json');
    await promisify(execFile)(process.execPath, [
      '--no-env-file', '--no-install', 'build', 'src/extension.ts', '--target=bun', '--format=esm',
      '--packages=external', '--external=../locales/*.json', '--env=disable', '--outfile=' + js, '--metafile=' + metadata,
    ], { cwd: root, env: { PATH: process.env.PATH }, timeout: 30_000 });
    const { inputs, outputs } = buildInfo.parse(JSON.parse(await readFile(metadata, 'utf8')));
    const built = Object.values(outputs);
    if (built.length !== 1 || !built[0].exports.includes('default')) {
      throw new Error('Expected one ESM server bundle with a default export');
    }
    for (const [path, { imports }] of Object.entries(inputs)) {
      if (!/^src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.ts$/.test(path)
        || /(?:^|[\/._-])(?:tests?|specs?|fixtures?|node_modules|config|local)(?:[\/._-]|$)/i.test(path)) {
        throw new Error('Unsupported module input: ' + path);
      }
      await sourceFile(root, path);
      for (const dependency of imports) {
        const name = dependency.path;
        const dictionary = name.startsWith('../locales/') && payload.has(name.slice(3));
        if (dependency.external && !isBuiltin(name) && !platform.has(name) && !dictionary) {
          throw new Error('Unsupported external dependency: ' + name);
        }
      }
    }
    const code = await readFile(js, 'utf8');
    if (code.includes(root) || code.includes(temp) || /\.(?:svelte|node)\b/.test(code)) {
      throw new Error('The server bundle contains a local path or native dependency');
    }
    checkReferences(code, payload);
    return Buffer.from(code);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function buildExtension(directory: string) {
  const keyFile = process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE;
  if (!keyFile) throw new Error('Set ZVENO_EXTENSION_SIGNING_KEY_FILE to the publisher’s Ed25519 PEM key file.');
  const root = await realpath(directory);
  const descriptor = parseExtensionDescriptor(JSON.parse(await readFile(await sourceFile(root, 'extension.json'), 'utf8')));
  if (descriptor.kind !== 'module' || descriptor.entrypoints.admin || descriptor.entrypoints.ssr) {
    throw new Error('This builder only supports server modules');
  }
  const pkg = packageInfo.parse(JSON.parse(await readFile(await sourceFile(root, 'package.json'), 'utf8')));
  if (pkg.version !== descriptor.version) throw new Error('Version mismatch between package.json and extension.json');
  const filename = `module-${descriptor.name}-${descriptor.version}.zip`;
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
  const legal = dirname(root) === join(project, 'modules') ? project : root;
  for (const path of ['LICENSE', 'THIRD_PARTY_NOTICES']) await include(legal, path);
  for (const path of pkg.zveno?.extensionAssets ?? []) {
    if (!path.startsWith('assets/')) throw new Error('Expected an assets/ path');
    await include(root, path);
  }
  for (const locale of descriptor.locales) await include(root, 'locales/' + locale + '.json');
  for (const { path } of descriptor.migrations) await include(root, path);
  add('server/index.js', await bundleServer(root, payload));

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
