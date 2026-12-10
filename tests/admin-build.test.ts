import assert from 'node:assert/strict';
import test from 'node:test';
import { stripRemoteFonts } from '../packages/admin/src/build/fonts.ts';
import { buildAdminRegistrySource } from '../packages/admin/src/build/registry-source.ts';
import { defineModule, type AdminDefinition } from '../packages/module-kit/src/index.ts';

const notes = defineModule({
  name: 'notes',
  version: '0.0.1',
  admin: {
    group: { label: 'Заметки' },
    menu: [{ label: 'Все заметки', path: 'list', permission: 'notes.edit' }],
    pages: [
      { path: 'list', component: '/abs/notes/ListPage.svelte' },
      { path: 'list/new', component: '/abs/notes/ItemPage.svelte' },
      { path: 'list/:id', component: '/abs/notes/ItemPage.svelte' },
    ],
  },
});

test('builds menu and page registry source from module definitions', () => {
  const source = buildAdminRegistrySource([defineModule({ name: 'plain', version: '0.0.1' }), notes]);
  assert.equal(source.match(/^import /gm)?.length, 2, 'один импорт на компонент');
  assert.ok(source.includes('import Page0 from "/abs/notes/ListPage.svelte";'));
  assert.ok(source.includes('import Page1 from "/abs/notes/ItemPage.svelte";'));
  assert.ok(source.includes(
    'export const menuGroups = [{"module":"notes","label":"Заметки","items":[{"label":"Все заметки","href":"/admin/notes/list","permission":"notes.edit"}]}];',
  ));
  assert.ok(source.includes('{ pattern: "/notes/list", component: Page0 }'));
  assert.ok(source.includes('{ pattern: "/notes/list/new", component: Page1 }'));
  assert.ok(source.includes('{ pattern: "/notes/list/:id", component: Page1 }'));
  assert.equal(buildAdminRegistrySource([]).includes('export const pages = [];'), true);
});

test('rejects broken admin definitions at build time', () => {
  const base: AdminDefinition = notes.admin!;
  const broken = (admin: AdminDefinition) =>
    () => buildAdminRegistrySource([{ ...notes, admin }]);
  assert.throws(broken({
    ...base, menu: [{ label: 'Нет страницы', path: 'missing' }],
  }), /menu item "missing" has no page/);
  assert.throws(broken({
    ...base, pages: [...base.pages, { path: 'list', component: '/abs/x.svelte' }],
  }), /Duplicate admin page: \/notes\/list/);
  assert.throws(broken({
    ...base, pages: [{ path: '/list', component: '/abs/x.svelte' }], menu: [],
  }), /Invalid admin page path/);
  assert.throws(broken({
    ...base, pages: [{ path: 'login', component: 'relative/x.svelte' }], menu: [],
  }), /must be an absolute path/);
});

test('removes only the remote font import from the design system stylesheet', () => {
  const css = "@import url('https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600&display=swap');\n\nbody { margin: 0; }\n";
  assert.equal(stripRemoteFonts(css), 'body { margin: 0; }\n');
  assert.equal(stripRemoteFonts('@import url("./local.css");\nbody{}'), '@import url("./local.css");\nbody{}');
  assert.equal(stripRemoteFonts('body{}'), 'body{}');
});
