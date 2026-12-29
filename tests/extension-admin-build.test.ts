import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ModuleDefinition } from '@zveno/module-kit';
import type { Rollup } from 'vite';
import { withBuilder } from '../modules/builder/src/index.ts';
import { cmsModule } from '../modules/cms/src/index.ts';
import { buildExtensionAdmin } from '../scripts/lib/build-extension-admin.ts';

function checkPageLoads(module: ModuleDefinition, chunks: Rollup.OutputChunk[]) {
  const cms = module.name === 'cms';
  const components = new Set(module.admin!.pages.map(page => page.component));
  const byFile = new Map(chunks.map(chunk => [chunk.fileName, chunk]));
  const entry = chunks.find(chunk => chunk.isEntry);
  const editor = module.admin!.pages.find(page => page.path === (cms ? 'pages/new' : 'pages/:id'))!.component;
  const canvas = chunks.find(chunk => chunk.moduleIds.some(id => id.endsWith(cms ? '/VisualBlocks.svelte' : '/Editor.svelte')));
  assert.ok(entry && canvas);
  assert.ok(entry.exports.includes('mount'), 'The entry must export the admin mount function');

  // Запрашиваются точка входа, выбранная страница и, в редакторе, ленивый холст.
  // Остальные динамические импорты (например, Tiptap) не открываем.
  for (const component of components) {
    const needed = new Set<Rollup.OutputChunk>();
    function include(chunk: Rollup.OutputChunk) {
      if (needed.has(chunk)) return;
      needed.add(chunk);
      for (const name of chunk.imports) include(byFile.get(name)!);
    }
    include(entry);
    const page = chunks.find(chunk => chunk.moduleIds.includes(component));
    assert.ok(page && !needed.has(page), 'Admin pages must be lazy');
    assert.ok([...needed].some(chunk => chunk.dynamicImports.includes(page.fileName)));
    include(page);
    if (component === editor) {
      assert.ok([...needed].some(chunk => chunk.dynamicImports.includes(canvas.fileName)));
      include(canvas);
    }
    const loaded = [...needed].flatMap(chunk => chunk.moduleIds.filter(id => components.has(id)));
    assert.deepEqual(loaded, [component]);
    const css = new Set([...needed].flatMap(chunk => [...chunk.viteMetadata!.importedCss]));
    if (component === editor) assert.ok(css.size > 0);
    const count = needed.size + css.size;
    const limit = component === editor && cms ? 10 : 6;
    assert.ok(count <= limit, `${component} loads ${count} JS/CSS files, limit ${limit}`);
    if (component !== editor) {
      const bytes = [...needed].reduce((sum, chunk) => sum + Buffer.byteLength(chunk.code), 0);
      assert.ok(bytes <= (cms ? 72 : 64) * 1024, `${component} loads ${bytes} JS bytes`);
    }
  }
}

test('a publisher can compile a standalone page without the original workspace tsconfig', async t => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-external-admin-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'tsconfig.json'), '{"extends":"../../tsconfig.svelte.json"}');
  await writeFile(join(root, 'label.ts'), 'export const label: string = "Заголовок";');
  const component = join(root, 'Page.svelte');
  await writeFile(component, '<script lang="ts">import { label } from "./label.ts";</script><h1>{label}</h1>');
  const result = await buildExtensionAdmin({
    name: 'notes', version: '1.0.0',
    admin: { group: { label: 'Заметки' }, menu: [], pages: [{ path: 'list', component }] },
  }, join(root, 'admin'));
  assert.ok('output' in result && result.output.some(chunk =>
    chunk.type === 'chunk' && chunk.isEntry && chunk.exports.includes('mount')));
  const entry = await readFile(join(root, 'admin/index.js'), 'utf8');
  assert.ok(!entry.includes(root));
});

for (const module of withBuilder([cmsModule])) {
  test(`${module.name} ships a portable, lazy admin entry with external local styles`, { timeout: 30000 }, async () => {
    const output = await mkdtemp(join(tmpdir(), 'zveno-extension-admin-'));
    try {
      const result = await buildExtensionAdmin(module, output, join(import.meta.dirname, '../modules', module.name));
      assert.ok('output' in result);
      checkPageLoads(module, result.output.filter(file => file.type === 'chunk'));
      const files = await readdir(output, { recursive: true });
      const entry = await readFile(join(output, 'index.js'), 'utf8');
      assert.match(entry, /["']\.\/chunks\//);
      assert.ok(files.some(name => name.endsWith('.css')));
      for (const file of files.filter(name => /\.(js|css)$/.test(name))) {
        const source = await readFile(join(output, file), 'utf8');
        assert.equal(source.includes(process.cwd()), false, file);
        assert.equal(source.match(/node_modules|\.svelte\b|sourceMappingURL|X-CSRF-Token|X-Zveno-Generation|["']popstate["']/)?.[0], undefined, file);
        if (file.endsWith('.css')) assert.doesNotMatch(source, /url\(["']?(?:data:|https?:|\/)/);
      }
    } finally { await rm(output, { recursive: true, force: true }); }
  });
}
