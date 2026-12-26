import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'svelte/store';
import { blockActions } from '../packages/admin/src/kit/builder/block-actions.ts';
import { createView } from '../packages/admin/src/kit/builder/view.ts';
import { validateDocument, type BuilderDocument, type BuilderNode } from '../packages/block-kit/src/document.ts';
import type { Catalog } from '../packages/block-kit/src/catalog.ts';
import { ApiFailure } from '../packages/admin/src/lib/api.ts';
import {
  apply, createHistory, editorCommands, runCommand, undo, redo, endEdit,
} from '../modules/builder/admin/commands.ts';
import { createEditorSession, type DraftInput, type EditorTransport } from '../modules/builder/admin/session.ts';
import { createPreviewRequester } from '../modules/builder/admin/preview.ts';
import type { DocumentRecord } from '../modules/builder/src/store.ts';

const id = (n: number) => `f89ba83d-f83a-4f20-9f8c-${String(n).padStart(12, '0')}`;
const heading: BuilderNode = { id: id(1), type: 'builder/heading', version: 1, props: { text: 'Привет' } };
const unknown: BuilderNode = {
  id: id(2), type: 'unavailable/card', version: 3, props: { data: { values: ['A', 1, false] } },
};
const catalog: Catalog = new Map([
  [heading.type, {
    name: 'heading', label: 'Заголовок', category: 'Основные', version: 1,
    fields: [{ type: 'text', name: 'text', label: 'Текст заголовка' }],
  }],
  ['builder/group', {
    name: 'group', label: 'Группа', category: 'Основные', version: 1, fields: [], container: true,
  }],
]);
const initial: BuilderDocument = { schemaVersion: 1, roots: [heading, unknown] };
const original: DocumentRecord = {
  id: 1, kind: 'page', key: 'hello', locale: 'ru', title: 'Привет',
  revision: 1, publishedRevision: null, document: initial,
};
const update = (text: string) => ({ kind: 'update', id: heading.id, props: { text } } as const);

test('commands move, duplicate, and remove by id without changing neighboring data', () => {
  const moveResult = runCommand(createHistory(initial, original.title), {
    kind: 'move', id: unknown.id, beforeId: heading.id,
  });
  assert.deepEqual(moveResult.document.roots, [unknown, heading]);
  assert.deepEqual(undo(moveResult).document, initial);
  const duplicate = apply(initial, { kind: 'duplicate', id: heading.id, ids: [id(3)] });
  assert.deepEqual(duplicate.roots, [heading, { ...heading, id: id(3) }, unknown]);
  assert.deepEqual(apply(duplicate, { kind: 'remove', id: id(3) }), initial);
  assert.equal(apply(initial, { kind: 'duplicate', id: unknown.id, ids: [heading.id] }), initial);
  assert.equal(apply(initial, update('Новый текст')).roots[1], unknown);
});

function actionEditor(document: BuilderDocument, blocks: Catalog = catalog) {
  let history = createHistory(document, original.title);
  let disabled = false;
  const editor = editorCommands(() => history, (next) => { history = next; }, blocks, () => disabled);
  const focused: (string | undefined)[] = [];
  return {
    editor,
    history: () => history,
    lock: () => { disabled = true; },
    undo: () => { history = undo(history); },
    actionsFor(blockId: string) {
      const actions = blockActions(blockId, { history, editor, disabled: () => disabled, focus: (id) => focused.push(id) });
      return new Map(actions.map((action) => [action.id, action]));
    },
    focused,
  };
}

test('block actions cannot act on a different selection or on a block removed while its menu is open', () => {
  const fixture = actionEditor(initial);
  fixture.editor.select(heading.id);
  const actions = fixture.actionsFor(heading.id);
  const duplicate = actions.get('duplicate')!;
  const remove = actions.get('remove')!;
  assert.equal(duplicate.disabled, false);
  assert.equal(remove.disabled, false);
  fixture.editor.select(unknown.id);
  remove.run();
  assert.equal(fixture.history().document, initial);
  assert.equal(fixture.history().past.length, 0);

  fixture.editor.select(heading.id);
  assert.equal(fixture.editor.command({ kind: 'remove', id: heading.id }), true);
  duplicate.run();
  assert.deepEqual(fixture.history().document.roots, [unknown]);
  assert.equal(fixture.history().past.length, 1);

  fixture.undo();
  assert.equal(fixture.history().selectedId, heading.id);
  fixture.actionsFor(heading.id).get('duplicate')!.run();
  assert.equal(fixture.history().past.length, 1);
  assert.deepEqual(fixture.history().document.roots.map(({ props }) => props), [heading.props, heading.props, unknown.props]);
  assert.deepEqual(fixture.focused, [fixture.history().selectedId]);
  fixture.undo();
  assert.equal(fixture.history().document, initial);
});

test('block actions recheck the selected block and saving state before executing', () => {
  const fixture = actionEditor(initial);
  fixture.editor.select(heading.id);
  const stale = fixture.actionsFor(heading.id).get('remove')!;
  fixture.editor.command(update('Изменение после открытия меню'));
  stale.run();
  assert.equal(fixture.history().past.length, 1);

  const actions = fixture.actionsFor(heading.id);
  fixture.lock();
  for (const action of actions.values()) action.run();
  assert.equal(fixture.history().past.length, 1);
  assert.ok([...fixture.actionsFor(heading.id).values()].every(({ disabled }) => disabled));
});

test('block actions protect opaque subtrees and required columns', () => {
  const first: BuilderNode = { id: id(3), type: 'builder/column', version: 1, props: {} };
  const second: BuilderNode = { ...first, id: id(4), children: [unknown] };
  const columns: BuilderNode = { id: id(5), type: 'builder/columns', version: 1, props: {}, children: [first, second] };
  const layoutCatalog = new Map(catalog);
  for (const name of ['column', 'columns']) {
    layoutCatalog.set(`builder/${name}`, { name, label: name, category: 'Макет', version: 1, fields: [], container: true });
  }
  const document = { ...initial, roots: [columns] };
  const fixture = actionEditor(document, layoutCatalog);
  for (const column of [first, second]) {
    fixture.editor.select(column.id);
    const actions = fixture.actionsFor(column.id);
    assert.equal(actions.get('remove')!.disabled, true);
    assert.equal(actions.get('duplicate')!.disabled, column === second);
    actions.get('remove')!.run();
    assert.equal(fixture.history().document, document);
  }
  const opaqueActions = fixture.actionsFor(second.id);
  opaqueActions.get('duplicate')!.run();
  assert.equal(fixture.history().document, document);
  assert.equal(opaqueActions.get('move-up')!.disabled, false);
  opaqueActions.get('move-up')!.run();
  assert.deepEqual(fixture.history().document.roots[0].children, [second, first]);
  assert.equal(fixture.history().past.length, 1);

  const unavailable = { ...document, roots: [{ ...columns, version: 2 }] };
  const readOnly = actionEditor(unavailable, layoutCatalog);
  readOnly.editor.select(first.id);
  for (const action of readOnly.actionsFor(first.id).values()) {
    assert.equal(action.disabled, true);
    action.run();
  }
  assert.equal(readOnly.history().document, unavailable);
  assert.equal(readOnly.history().past.length, 0);
});

test('moving an ancestor into its own subtree is a no-op', () => {
  const document = { ...initial, roots: [{ ...heading, children: [unknown] }] };
  assert.equal(apply(document, { kind: 'move', id: heading.id, parentId: unknown.id }), document);
});

test('undo groups text input in one field and clears redo after a new command', () => {
  const start = createHistory(initial, original.title);
  const first = runCommand(start, update('A'), `${heading.id}:text`);
  const second = runCommand(first, update('AB'), `${heading.id}:text`);
  assert.equal(undo(second).document, initial);
  assert.equal(redo(undo(second)).document, second.document);
  const afterBlur = runCommand(endEdit(second), update('ABC'), `${heading.id}:text`);
  assert.equal(undo(afterBlur).document, second.document);
  assert.equal(redo(runCommand(undo(second), update('Ветка'))).document.roots[0].props.text, 'Ветка');
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const saved = (input: DraftInput): DocumentRecord => ({
  ...original, document: input.document, title: input.title, revision: input.expectedRevision + 1,
});

const noPublish = async () => { throw new Error('Unexpected publish'); };

test('only the most recent preview response is accepted, even when the previous one finishes last', async () => {
  const previous = deferred<{ html: string }>();
  const newest = deferred<{ html: string }>();
  const displayed: string[] = [];
  const preview = createPreviewRequester(({ title }) => title === 'Старая' ? previous.promise : newest.promise,
    ({ html }) => { if (html !== undefined) displayed.push(html); });
  const slow = preview.request({ title: 'Старая', document: initial });
  const fast = preview.request({ title: 'Новая', document: initial });
  newest.resolve({ html: 'new' });
  await fast;
  previous.resolve({ html: 'old' });
  await slow;
  assert.deepEqual(displayed, ['new']);
});

test('autosave serializes edits during a save, and publication uses the last saved revision', async () => {
  const started = deferred<DraftInput>();
  const complete = deferred<DocumentRecord>();
  const drafts: DraftInput[] = [];
  const publications: number[] = [];
  const session = createEditorSession(original, {
    async save(input) {
      drafts.push(input);
      if (drafts.length === 1) {
        started.resolve(input);
        return complete.promise;
      }
      return saved(input);
    },
    async publish(revision) {
      publications.push(revision);
      return { ...saved(drafts.at(-1)!), publishedRevision: revision };
    },
  }, catalog, 0);
  try {
    session.command(update('Первый'));
    const first = await started.promise;
    session.command(update('Второй'));
    const publish = session.publish();
    assert.equal(drafts.length, 1);
    assert.deepEqual(publications, []);
    complete.resolve(saved(first));
    assert.equal(await publish, true);
    assert.deepEqual(drafts.map(({ expectedRevision }) => expectedRevision), [1, 2]);
    assert.deepEqual(publications, [3]);
    assert.equal(get(session).history.document.roots[0].props.text, 'Второй');
    assert.equal(get(session).state, 'saved');
  } finally {
    session.dispose();
  }
});

for (const { status, retryFails, state } of [
  { status: 400, retryFails: false, state: 'saved' },
  { status: 400, retryFails: true, state: 'error' },
  { status: 409, retryFails: false, state: 'conflict' },
]) {
  test(`autosave handles a newer edit after error ${status} with final state ${state}`, async () => {
    const started = deferred<void>();
    const failFirst = deferred<void>();
    const drafts: DraftInput[] = [];
    const session = createEditorSession(original, {
      async save(input) {
        drafts.push(input);
        if (drafts.length === 1) {
          started.resolve();
          await failFirst.promise;
          throw new ApiFailure(status, status === 409 ? 'conflict' : 'validation_failed', 'Ошибка');
        }
        if (retryFails) throw new ApiFailure(400, 'validation_failed', 'Проверьте исправленное значение.');
        return saved(input);
      },
      publish: noPublish,
    }, catalog, 0);
    try {
      session.command(update('Неверное значение'));
      await started.promise;
      session.command(update('Исправленное значение'));
      await new Promise<void>((done) => setTimeout(done, 0));
      failFirst.resolve();
      await new Promise<void>((done) => setTimeout(done, 0));

      assert.deepEqual(drafts.map(({ document }) => document.roots[0].props.text),
        status === 400 ? ['Неверное значение', 'Исправленное значение'] : ['Неверное значение']);
      assert.equal(get(session).state, state);
    } finally {
      session.dispose();
    }
  });
}

test('an edit undone to the original snapshot during autosave is saved again after the first response', async () => {
  const complete = deferred<DocumentRecord>();
  const started = deferred<DraftInput>();
  const drafts: DraftInput[] = [];
  const session = createEditorSession(original, {
    async save(input) {
      drafts.push(input);
      if (drafts.length === 1) {
        started.resolve(input);
        return complete.promise;
      }
      return saved(input);
    }, publish: noPublish,
  }, catalog);
  try {
    session.command(update('Новый текст'));
    const saving = session.flush();
    const first = await started.promise;
    session.undo();
    assert.equal(get(session).dirty, true);
    complete.resolve(saved(first));
    assert.equal(await saving, true);
    assert.deepEqual(drafts.map(({ document }) => document.roots[0].props.text), ['Новый текст', 'Привет']);
  } finally {
    session.dispose();
  }
});

test('saving a removal and undoing it preserves unavailable blocks and their ancestors', async () => {
  const group: BuilderNode = {
    id: id(3), type: 'builder/group', version: 1, props: {},
    children: [{ ...heading, id: id(4), version: 2 }],
  };
  const document = { ...initial, roots: [heading, unknown, group] };
  let server = { ...original, document };
  const session = createEditorSession(server, {
    async save(input) {
      const issues = validateDocument(input.document, catalog, server.document);
      if (issues.length) throw new ApiFailure(400, issues[0].code, issues[0].code);
      server = saved(input);
      return server;
    },
    publish: noPublish,
  }, catalog);
  try {
    session.command({ kind: 'remove', id: unknown.id });
    session.command({ kind: 'remove', id: group.id });
    session.command({ kind: 'remove', id: heading.id });
    assert.equal(await session.flush(), true);
    const persistedWithoutHeading = server.document;
    session.undo();
    session.undo();
    session.undo();
    assert.equal(await session.flush(), true);
    assert.deepEqual(persistedWithoutHeading.roots, [unknown, group]);
    assert.deepEqual(server.document, document);
  } finally {
    session.dispose();
  }
});

test('a concurrent tab keeps local changes on conflict until an explicit reload', async () => {
  let server = original;
  let saveCalls = 0;
  const transport: EditorTransport = {
    async save(input) {
      saveCalls++;
      if (input.expectedRevision !== server.revision) throw new ApiFailure(409, 'conflict', 'Конфликт');
      server = saved(input);
      return server;
    },
    publish: noPublish,
  };
  const editor = createEditorSession(original, transport, catalog);
  const otherTab = createEditorSession(original, transport, catalog);
  try {
    editor.command(update('Сервер'));
    assert.equal(await editor.flush(), true);
    otherTab.command(update('Локальный'));
    assert.equal(await otherTab.flush(), false);
    assert.equal(get(otherTab).state, 'conflict');
    otherTab.command(update('Ещё локальный'));
    assert.equal(await otherTab.flush(), false);
    assert.equal(saveCalls, 2);
    assert.equal(get(otherTab).history.document.roots[0].props.text, 'Ещё локальный');
    otherTab.reload(server);
    assert.equal(get(otherTab).history.document.roots[0].props.text, 'Сервер');
    assert.equal(get(otherTab).revision, 2);
    assert.equal(get(otherTab).state, 'saved');
  } finally {
    editor.dispose();
    otherTab.dispose();
  }
});

test('network failure leaves a dirty draft available for retry and blocks publication', async () => {
  let offline = true;
  let published = false;
  const session = createEditorSession(original, {
    async save(input) {
      if (offline) throw new ApiFailure(0, 'network', 'Сеть недоступна');
      return saved(input);
    },
    async publish() { published = true; return original; },
  }, catalog);
  try {
    session.command(update('Локальный текст'));
    assert.equal(await session.publish(), false);
    assert.equal(published, false);
    assert.equal(get(session).state, 'error');
    assert.equal(get(session).dirty, true);
    assert.equal(get(session).error?.message, 'Сеть недоступна');
    assert.equal(get(session).history.document.roots[0].props.text, 'Локальный текст');
    offline = false;
    assert.equal(await session.flush(), true);
    assert.equal(get(session).state, 'saved');
  } finally {
    session.dispose();
  }
});

test('the editor only offers compatible blocks and links to the selected localized example', async () => {
  const template = { ...original, kind: 'template' as const, key: 'real-estate/property' };
  const { availableBlocks, publicPath } = await import('../modules/builder/admin/pages.ts');
  const block = { key: 'builder/heading', version: 1, category: 'Основные', label: 'Заголовок', fields: [] };
  const price = { ...block, key: 'real-estate/price', target: template.key };
  const catalog = {
    blocks: [block, price, { ...price, key: 'shop/price', target: 'shop/product' }],
    locales: ['ru', 'en'], defaultLocale: 'ru',
    targets: [{ key: template.key, label: 'Квартира', path: '/properties/:slug' }],
  };
  assert.deepEqual(availableBlocks(catalog, template), [block, price]);
  assert.deepEqual(availableBlocks(catalog, { ...template, kind: 'page' }), [block]);
  assert.equal(publicPath(template, catalog), '');
  assert.equal(publicPath(template, catalog, 'sea'), '/properties/sea');
  assert.equal(publicPath({ ...template, locale: 'en' }, catalog, 'park'), '/en/properties/park');
});

test('a late sample preview cannot replace the selected property', async () => {
  const sea = deferred<{ html: string }>();
  const frames: string[] = [];
  const preview = createPreviewRequester(async ({ slug }) => slug === 'sea' ? sea.promise : { html: String(slug) },
    ({ html }) => { if (html) frames.push(html); });
  const slow = preview.request({ ...original, slug: 'sea' });
  await preview.request({ ...original, slug: 'park' });
  sea.resolve({ html: 'sea' });
  await slow;
  assert.deepEqual(frames, ['park']);
});

test('canvas fills the workspace by default and desktop panels toggle independently', () => {
  const view = createView();
  assert.deepEqual(get(view), { width: 'auto', compact: false, left: true, right: true });
  view.toggle('left');
  assert.equal(get(view).right, true);
  view.toggle('right');
  assert.deepEqual(get(view), { width: 'auto', compact: false, left: false, right: false });
  view.showLibrary();
  view.showLibrary();
  assert.equal(get(view).left, true);
  assert.equal(get(view).right, false);
});

test('compact drawers are exclusive and preserve the desktop layout and preview width', () => {
  const view = createView();
  view.toggle('left');
  view.setWidth('390');
  const desktop = get(view);
  view.setCompact(true);
  assert.deepEqual(get(view), { width: '390', compact: true, left: false, right: false });
  view.toggle('right');
  view.showLibrary();
  assert.deepEqual(get(view), { width: '390', compact: true, left: true, right: false });
  view.closeDrawer();
  assert.equal(get(view).left, false);
  view.setCompact(false);
  assert.deepEqual(get(view), desktop);
});
