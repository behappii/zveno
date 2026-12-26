import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { withBuilder } from '../modules/builder/src/index.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { matchRoute } from '../packages/admin/src/lib/router.ts';
import type { ModuleDefinition } from '../packages/module-kit/src/index.ts';

function adminComponent(cms: ModuleDefinition, path: string) {
  const pages = cms.admin?.pages.map((page) => ({ ...page, pattern: `/cms/${page.path}` })) ?? [];
  const match = matchRoute(pages, `/cms/${path}`);
  assert.ok(match, `missing admin route ${path}`);
  assert.ok(existsSync(match.route.component), `missing component for ${path}`);
  return match.route.component;
}

test('CMS mounts the editorial UI for pages and posts, with the visual editor available after creation', () => {
  const cms = createCmsModule();
  const [withVisualEditor] = withBuilder([cms]);

  for (const section of ['pages', 'entries']) {
    assert.match(adminComponent(cms, `${section}/new`), /\/EditorialEntryPage\.svelte$/);
    assert.match(adminComponent(cms, `${section}/1`), /\/EditorialEntryPage\.svelte$/);
    assert.equal(adminComponent(withVisualEditor, `${section}/new`), adminComponent(cms, `${section}/new`));
    assert.match(adminComponent(withVisualEditor, `${section}/1`), /\/VisualEntryPage\.svelte$/);
  }
});

test('CMS routes term management to the list and the term form', () => {
  const cms = createCmsModule();
  assert.deepEqual(cms.admin?.menu.find(({ path }) => path === 'terms'), {
    label: 'Термины', path: 'terms', permission: 'terms.manage',
  });
  assert.match(adminComponent(cms, 'terms'), /\/TermsPage\.svelte$/);
  for (const path of ['terms/new', 'terms/1', 'terms/1/translate']) {
    assert.match(adminComponent(cms, path), /\/TermPage\.svelte$/);
  }
});
