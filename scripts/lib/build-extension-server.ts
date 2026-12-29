import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { platform } from './extension-platform.ts';
import { z } from 'zod';
import { defaultArchiveLimits, type ExtensionDescriptor } from '@zveno/extension-kit';

const buildInfo = z.object({
  inputs: z.record(z.string(), z.object({
    imports: z.array(z.object({ path: z.string(), external: z.boolean().optional() })),
  })),
  outputs: z.record(z.string(), z.object({ exports: z.array(z.string()) })),
});

const designResources = new Set([
  '@zveno/block-kit/canvas.css', '@zveno/design/fonts.css', '@zveno/design/system/tokens.css', '@zveno/design/system/zveno.css',
]);
const developmentInput = /(?:^|[\/._-])(?:tests?|specs?|fixtures?|node_modules|config|local)(?:[\/._-]|$)/i;

export async function sourceFile(root: string, path: string) {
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
export const localPath = /(?:^|[\s"'(=])(?:[Ff][Ii][Ll][Ee]:\/|[a-zA-Z]:[\\/]|\\\\|\/(?:Users|home|private|srv|tmp|var|etc|opt|usr|mnt|Volumes)\/)/;

// Bun may rename multiple imports of fileURLToPath from different source files.
function pathBindings(source: ts.SourceFile) {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
      || !['url', 'node:url'].includes(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const binding of bindings.elements) {
      if ((binding.propertyName ?? binding.name).text === 'fileURLToPath') names.add(binding.name.text);
    }
  }
  return names;
}

function componentPath(node: ts.CallExpression, source: ts.SourceFile) {
  const [url] = node.arguments;
  if (node.arguments.length !== 1 || !ts.isNewExpression(url) || url.expression.getText(source) !== 'URL'
    || url.arguments?.length !== 2) return;
  const [path, base] = url.arguments;
  if (!ts.isStringLiteralLike(path) || base.getText(source) !== 'import.meta.url') return;
  const match = /^\.\.\/(admin|islands|templates|blocks)\/([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)\.svelte$/.exec(path.text);
  if (!match) return;
  const [, group, component] = match;
  return { group, component, file: path.text.slice(3) };
}

// Bun's import graph omits resource URLs and import.meta.resolve calls. Validate
// these against the published layout, where the entry lives in server/. Compilers
// consume the original Svelte paths, but a running server sees only opaque IDs.
async function prepareReferences(
  root: string, code: string, payload: ReadonlyMap<string, Buffer>, { name, entrypoints }: ExtensionDescriptor,
) {
  const source = ts.createSourceFile('index.js', code, ts.ScriptTarget.Latest, true);
  const bindings = pathBindings(source);
  const components = new Set<string>();
  const parts: string[] = [];
  let start = 0;
  function visit(node: ts.Node) {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) && (localPath.test(node.text)
      || /^file:/i.test(node.text) || /\.(?:svelte|node)\b/i.test(node.text)
      || /^\/.*\.(?:[cm]?[jt]sx?|sql|json)$/i.test(node.text))) {
      throw new Error('The server bundle contains a local path');
    }
    if (ts.isCallExpression(node)) {
      const call = node.expression.getText(source);
      const path = bindings.has(call) && componentPath(node, source);
      if (path) {
        const { group, component, file } = path;
        const role = group === 'admin' || group === 'islands' ? group : 'ssr';
        if (!entrypoints[role] || developmentInput.test(file)) throw new Error('Unsupported component: ' + file);
        components.add(file);
        parts.push(code.slice(start, node.getStart(source)), JSON.stringify(`zveno:${name}/${group}/${component}`));
        start = node.end;
        return;
      }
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
  for (const path of components) await sourceFile(root, path);
  parts.push(code.slice(start));
  return parts.join('');
}

export async function bundleServer(
  root: string, payload: ReadonlyMap<string, Buffer>, descriptor: ExtensionDescriptor, role: 'server' | 'service' = 'server',
) {
  const temp = await mkdtemp(join(tmpdir(), 'zveno-module-'));
  try {
    // Bun synthesizes a default export even for an empty CommonJS input.
    const input = role === 'service' ? 'src/service.ts' : 'src/extension.ts';
    const entry = await sourceFile(root, input);
    const source = ts.createSourceFile(entry, await readFile(entry, 'utf8'), ts.ScriptTarget.Latest);
    if (!ts.isExternalModule(source)) throw new Error('Expected an ESM entry point in ' + input);
    const js = join(temp, 'index.js');
    const metadata = join(temp, 'build.json');
    await promisify(execFile)(process.execPath, [
      '--no-env-file', '--no-install', 'build', input, '--target=bun', '--format=esm',
      '--packages=external', '--external=../locales/*.json', '--env=disable', '--outfile=' + js, '--metafile=' + metadata,
    ], { cwd: root, env: { PATH: process.env.PATH }, timeout: 30_000 });
    const { inputs, outputs } = buildInfo.parse(JSON.parse(await readFile(metadata, 'utf8')));
    const built = Object.values(outputs);
    if (built.length !== 1 || !built[0].exports.includes('default')) {
      throw new Error(`Expected one ESM ${role} bundle with a default export`);
    }
    for (const [path, { imports }] of Object.entries(inputs)) {
      // Check the whole graph, including transitive re-exports, without evaluating either entry.
      if (role === 'service' && /^src\/(?:extension|index)\.ts$/i.test(path)) {
        throw new Error('Service cannot import an application entry: ' + path);
      }
      if (role === 'server' && descriptor.entrypoints.service && path.toLowerCase() === 'src/service.ts') {
        throw new Error('Application cannot import the service entry');
      }
      if (!/^src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.ts$/.test(path) || developmentInput.test(path)) {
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
    const code = await prepareReferences(root, await readFile(js, 'utf8'), payload, descriptor);
    if (code.includes(root) || code.includes(temp) || /\.svelte\b/.test(code)) {
      throw new Error('The server bundle contains a local path or native dependency');
    }
    return Buffer.from(code);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
