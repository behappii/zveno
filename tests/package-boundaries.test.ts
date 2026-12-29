import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ApiError } from '@zveno/module-kit';
import { siteUsersModule } from '@zveno/site-users';
import { parse as parseHtml, type DefaultTreeAdapterMap } from 'parse5';
import { parse as parseComponent } from 'svelte/compiler';
import ts from 'typescript';
import { unauthenticated } from '../modules/site-users/src/service.ts';
import { createTestApp } from './helpers/app.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const siteUsersDir = join(root, 'modules/site-users');
const packageDirs = [
  'modules/cms', 'modules/builder', 'modules/site-users',
  'packages/db', 'packages/block-kit', 'packages/theme-kit', 'packages/admin',
  'packages/module-kit', 'packages/extension-kit', 'packages/extension-runtime', 'packages/kernel', 'design',
];

type Manifest = {
  name: string;
  types?: string;
  exports?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

async function manifest(dir: string): Promise<Manifest> {
  return JSON.parse(await readFile(join(root, dir, 'package.json'), 'utf8'));
}

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(entries.map((entry) => {
    const path = join(dir, entry.name);
    if (entry.isFile() && /\.(?:[cm]?[jt]sx?|svelte|css|html)$/.test(path)) return [path];
    if (entry.isDirectory() && !['node_modules', 'dist', '.git'].includes(entry.name)) return sourceFiles(path);
    return [];
  }));
  return files.flat();
}

type Reference = { value: string; kind: 'import' | 'file' | 'style'; fromRoot?: boolean; pattern?: RegExp };
const fileReaders = new Set([
  'readFile', 'readFileSync', 'createReadStream', 'open', 'openSync',
  'stat', 'statSync', 'access', 'accessSync', 'existsSync', 'Bun.file',
]);

function references(file: string, contents: string): Reference[] {
  const found: Reference[] = [];
  const add = (kind: Reference['kind'], value?: string, fromRoot?: boolean) => {
    if (value) found.push({ kind, value, fromRoot });
  };
  const addImport = (node?: ts.Node) => {
    if (node && ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map(({ literal }) => literal.text)];
      const pattern = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
      found.push({ kind: 'import', value: parts[0], pattern: new RegExp(`^${pattern}$`) });
    } else {
      add('import', pathLiteral(node));
    }
  };
  const scanScript = (script: string) => {
    const source = ts.createSourceFile(file.endsWith('.svelte') ? file + '.ts' : file, script, ts.ScriptTarget.Latest);
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add('import', pathLiteral(node.moduleSpecifier));
      if (ts.isExternalModuleReference(node)) add('import', pathLiteral(node.expression));
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add('import', pathLiteral(node.argument.literal));
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const args = node.arguments ?? [];
        const callee = node.expression.getText(source);
        if (['import', 'require', 'require.resolve', 'import.meta.require', 'import.meta.resolve', 'Bun.resolve', 'Bun.resolveSync'].includes(callee)) {
          addImport(args[0]);
        } else if (callee === 'URL' || callee === 'URL.parse' || callee === 'pathToFileURL') {
          add('file', pathLiteral(args[0]));
        } else if (fileReaders.has(callee.replace(/^fs\.(?:promises\.)?/, ''))) {
          add('file', pathLiteral(args[0]), true);
        } else if (['resolve', 'join', 'path.resolve', 'path.join'].includes(callee)) {
          // Also catch paths built from separate arguments such as resolve(base, 'packages', 'db', 'src').
          let segments: string[] = [];
          for (const arg of args) {
            const value = pathLiteral(arg);
            if (value !== undefined) segments.push(value);
            else {
              add('file', segments.join('/'), true);
              segments = [];
            }
          }
          add('file', segments.join('/'), true);
        }
      }
      ts.forEachChild(node, visit);
    };
    for (const reference of source.referencedFiles) add('file', reference.fileName);
    visit(source);
  };
  const scanStyle = (style: string) => {
    for (const match of style.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(
      /(?:@import\s+(?!url\()|\burl\(\s*)(?:"([^"]+)"|'([^']+)'|([^\s);]+))/g,
    )) {
      add('style', match[1] ?? match[2] ?? match[3]);
    }
  };
  if (file.endsWith('.html')) {
    const visit = (node: DefaultTreeAdapterMap['node']) => {
      if ('attrs' in node) {
        for (const { name, value } of node.attrs) {
          if (['src', 'href', 'poster'].includes(name)) add(value.startsWith('@zveno/') ? 'import' : 'file', value);
        }
      }
      if ('childNodes' in node) node.childNodes.forEach(visit);
    };
    visit(parseHtml(contents));
  } else if (file.endsWith('.svelte')) {
    const component = parseComponent(contents, { filename: file, modern: true });
    for (const script of [component.module, component.instance]) {
      if (!script) continue;
      const { content } = script;
      if ('start' in content && typeof content.start === 'number' && 'end' in content && typeof content.end === 'number') {
        scanScript(contents.slice(content.start, content.end));
      }
    }
    if (component.css) scanStyle(component.css.content.styles);
    const scanMarkup = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(scanMarkup);
        return;
      }
      if ('loc' in node && 'start' in node && typeof node.start === 'number'
        && 'end' in node && typeof node.end === 'number') {
        // The markup parser supplies source ranges for embedded JavaScript expressions.
        scanScript('(' + contents.slice(node.start, node.end) + ')');
        return;
      }
      if ('type' in node && node.type === 'Attribute' && 'name' in node
        && ['src', 'href', 'poster'].includes(String(node.name))
        && 'value' in node && Array.isArray(node.value) && node.value.length === 1 && node.value[0].type === 'Text') {
        add('file', node.value[0].data);
      }
      Object.values(node).forEach(scanMarkup);
    };
    scanMarkup(component.fragment);
  } else if (file.endsWith('.css')) scanStyle(contents);
  else scanScript(contents);
  return found;
}

function pathLiteral(node?: ts.Node): string | undefined {
  if (!node) return;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text;
  if (ts.isParenthesizedExpression(node)) return pathLiteral(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = pathLiteral(node.left);
    const right = pathLiteral(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
}

function isWithin(dir: string, path: string): boolean {
  return path === dir || path.startsWith(dir + sep);
}

test('boundary scanner reads type imports, dynamic imports and asset paths in Svelte', () => {
  const found = references('Consumer.svelte', [
    '<script module lang="ts">',
    '  type Contract = import("@zveno/module-kit/src/index.ts").ModuleDefinition;',
    '  const path = resolve(import.meta.dirname, "..", "db", "src", "schema.ts");',
    '</script>',
    '<script lang="ts">',
    '  const icon = new URL(`../admin/src/kit/mark.svg`, import.meta.url);',
    '</script>',
    '{#await import(`../theme-kit/src/Picture.svelte`)}<img src={icon.href} alt="" />{/await}',
    '<style>img { background: url(../admin/src/kit/mark.svg); }</style>',
  ].join('\n'));
  assert.deepEqual(found.map(({ kind, value }) => [kind, value]).sort(), [
    ['file', '../admin/src/kit/mark.svg'],
    ['file', '../db/src/schema.ts'],
    ['import', '../theme-kit/src/Picture.svelte'],
    ['import', '@zveno/module-kit/src/index.ts'],
    ['style', '../admin/src/kit/mark.svg'],
  ]);
});

test('boundary scanner reads HTML assets and literal filesystem calls', () => {
  const html = '<link href="../../design/zveno-mark.svg"><script src="@zveno/admin/api"></script>';
  assert.deepEqual(references('index.html', html).map(({ value }) => value), [
    '../../design/zveno-mark.svg', '@zveno/admin/api',
  ]);
  const source = "readFile('modules/cms/src/config.ts'); Bun.file('packages/db/src/schema.ts');";
  assert.deepEqual(references('cli.ts', source).map(({ value, fromRoot }) => [value, fromRoot]), [
    ['modules/cms/src/config.ts', true], ['packages/db/src/schema.ts', true],
  ]);
});

test('template styles in both bundled themes use public package entries', async () => {
  for (const theme of ['theme-default', 'theme-plain']) {
    const file = join(root, 'packages', theme, 'package.json');
    const { zveno } = JSON.parse(await readFile(file, 'utf8'));
    for (const assets of Object.values<Record<string, string>>(zveno.templateAssets)) {
      for (const source of Object.values(assets)) {
        assert.match(source, /^@zveno\//);
        assert.ok((await stat(new URL(import.meta.resolve(source)))).isFile(), source);
      }
    }
  }
});

test('shared maintenance scripts do not import a CMS or its site adapter', async () => {
  for (const path of [
    'seed.ts', 'purge-submissions.ts', 'migrate.ts', 'cms.mjs', 'lib/maintenance.ts',
    'lib/seed-settings.ts', 'lib/seed-users.ts', 'lib/site-transfer/site.ts',
  ]) {
    const source = await readFile(join(root, 'scripts', path), 'utf8');
    assert.doesNotMatch(source, /(?:modules\/|@zveno\/cms\b|cms\.config\b)/, path);
  }
});

test('installing a package does not pull in a cycle of Zveno dependencies', async () => {
  const dependencies = new Map<string, string[]>();
  for (const dir of packageDirs) {
    const pkg = await manifest(dir);
    dependencies.set(pkg.name, Object.keys(pkg.dependencies ?? {}).filter(name => name.startsWith('@zveno/')));
  }
  const checked = new Set<string>();
  function visit(name: string, path: string[]) {
    if (checked.has(name)) return;
    assert.ok(!path.includes(name), [...path, name].join(' -> '));
    for (const child of dependencies.get(name) ?? []) visit(child, [...path, name]);
    checked.add(name);
  }
  for (const name of dependencies.keys()) visit(name, []);
});

test('workspace consumers use declared dependencies and public package exports', async () => {
  const violations = new Set<string>();
  const packages = await Promise.all(packageDirs.map(async (dir) => ({
    dir: join(root, dir),
    manifest: await manifest(dir).catch((error: NodeJS.ErrnoException): Manifest => {
      if (error.code !== 'ENOENT') throw error;
      violations.add(`${dir} needs package.json`);
      return { name: '@zveno/' + dir.split('/').at(-1) };
    }),
  })));
  const rootPackage = { dir: root, manifest: await manifest('.') };

  for (const pkg of packages) {
    const { name, exports, types } = pkg.manifest;
    if (!exports || typeof exports !== 'object' || Object.keys(exports).length === 0) {
      violations.add(`${name} needs explicit exports`);
    }
    if (!types || !/\.ts$/.test(types) || !exports?.['.']) {
      violations.add(`${name} needs a public root export and a TypeScript entry point in types`);
    }
    const targets = Object.entries(exports ?? {});
    if (types) targets.push(['types', types]);
    for (const [key, value] of targets) {
      const target = typeof value === 'string' && value.startsWith('./') ? resolve(pkg.dir, value) : undefined;
      const explicitEntry = key === '.' || key === 'types' || key.startsWith('./') && !key.includes('*');
      if (!explicitEntry || !target || !isWithin(pkg.dir, target)
        || !(await stat(target).catch(() => undefined))?.isFile()) {
        violations.add(`${name} has an invalid ${key} target: ${JSON.stringify(value)}`);
      }
    }
  }

  // The example site and the CLI are part of the root workspace.
  const files = [
    ...(await Promise.all([...packageDirs, 'scripts', 'examples'].map((dir) => sourceFiles(join(root, dir))))).flat(),
    ...['site.config.ts', 'cms.config.ts', 'site.locales.ts', 'svelte.config.js'].map((file) => join(root, file)),
  ];
  for (const file of files) {
    const owner = packages.find(({ dir }) => isWithin(dir, file)) ?? rootPackage;
    const declared = {
      ...owner.manifest.dependencies,
      ...owner.manifest.devDependencies,
      ...owner.manifest.optionalDependencies,
      ...owner.manifest.peerDependencies,
    };
    const display = relative(root, file);
    for (const { value, kind, fromRoot, pattern } of references(file, await readFile(file, 'utf8'))) {
      const specifier = value.split(/[?#]/, 1)[0];
      const fileUrl = specifier.startsWith('file:');
      if (!specifier || isBuiltin(specifier) || (!fileUrl && /^(?:\/\/|[a-z][\w+.-]*:)/i.test(specifier))) continue;
      const local = specifier.startsWith('.') || isAbsolute(specifier) || fileUrl;
      if (local || kind === 'file') {
        const linkedPackage = /(?:^|\/)node_modules\/(@zveno\/[^/]+)/.exec(specifier)?.[1];
        if (linkedPackage) violations.add(`${display} accesses ${value} directly. Use ${linkedPackage} exports.`);
        const paths = [fileUrl ? fileURLToPath(specifier) : resolve(dirname(file), specifier)];
        if (fromRoot) paths.push(resolve(root, specifier));
        for (const target of paths) {
          const dependency = packages.find(({ dir }) => isWithin(dir, target));
          if (dependency && dependency !== owner) {
            violations.add(`${display} accesses ${value} directly. Use ${dependency.manifest.name} exports.`);
            break;
          }
          const localAdminConfig = display === 'packages/admin/vite.config.ts' && target === join(root, 'site.config.ts');
          if (owner !== rootPackage && !dependency && kind === 'import' && !localAdminConfig) {
            violations.add(`${display} imports ${value} from outside its package.`);
          }
        }
        continue;
      }
      if (kind === 'style' && !specifier.startsWith('@')) continue;
      const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
      if (name !== owner.manifest.name && !Object.hasOwn(declared, name)) {
        violations.add(`${display} uses undeclared dependency ${name}`);
      }
      const dependency = packages.find(({ manifest }) => manifest.name === name);
      const publicEntries = dependency && Object.keys(dependency.manifest.exports ?? {}).map(
        (key) => key === '.' ? name : name + key.slice(1),
      );
      if (publicEntries && !publicEntries.some((entry) => pattern ? pattern.test(entry) : entry === specifier)) {
        violations.add(`${display} uses unexported package entry ${value}`);
      }
      if (owner.manifest.name === '@zveno/kernel' && name === '@zveno/cms') {
        violations.add(`${display} imports CMS into the kernel.`);
      }
    }
  }

  assert.equal(violations.size, 0, [...violations].sort().join('\n'));
});

test('Site Users declares module-kit and uses the same ApiError constructor as the kernel', async () => {
  const manifest = JSON.parse(await readFile(join(siteUsersDir, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies?.['@zveno/module-kit'], 'workspace:*');
  assert.equal(unauthenticated().constructor, ApiError);
});

for (const enabled of [false, true]) {
  test(`server starts ${enabled ? 'with' : 'without'} Site Users`, async (t) => {
    const { app, login } = await createTestApp({
      modules: enabled ? [siteUsersModule] : [],
      public: { assetBase: '', render() { throw new Error('Unexpected theme template'); } },
    });
    t.after(() => app.close());
    await app.ready();

    const health = await app.inject('/api/health');
    assert.equal(health.statusCode, 200);
    assert.deepEqual(health.json().modules, enabled ? [`${siteUsersModule.name}@${siteUsersModule.version}`] : []);
    const session = await app.inject('/_site/auth/session');
    assert.equal(session.statusCode, enabled ? 401 : 404);
    if (enabled) assert.equal(session.json().error.code, 'unauthenticated');
    const account = await app.inject('/account/login');
    assert.equal(account.statusCode, enabled ? 200 : 404);
    const admin = await login('admin@zveno.local');
    assert.equal(admin.user.role, 'admin');
  });
}

test('runtime ships the workspace links installed for production modules', async () => {
  const dockerfile = await readFile(join(root, 'Dockerfile'), 'utf8');
  const runtime = dockerfile.split(' AS runtime\n')[1]?.split('\nFROM ')[0] ?? '';
  const copies = new Set(runtime.split('\n'));
  // The isolated linker installs dependency links inside each workspace.
  for (const dir of ['modules', 'packages/db', 'packages/kernel', 'packages/block-kit', 'packages/module-kit', 'packages/theme-kit']) {
    assert.ok(copies.has(`COPY --from=production-deps /app/${dir}/ ./${dir}/`), `Missing installed workspace ${dir}`);
  }
  assert.ok(copies.has('COPY design/package.json design/fonts.css ./design/'), 'Missing runtime design exports');
});
