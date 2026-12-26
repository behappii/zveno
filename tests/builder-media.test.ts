import assert from 'node:assert/strict';
import test from 'node:test';
import { withBuilder } from '../modules/builder/src/index.ts';
import type { ModuleContext } from '../packages/module-kit/src/index.ts';
import { createTestApp } from './helpers/app.ts';
import { MemoryBuilderStore } from './helpers/builder.ts';

test('builder media references include active drafts and published trees but not obsolete revisions', async (t) => {
  const store = new MemoryBuilderStore();
  const [builder] = withBuilder([], { store });
  assert.ok(builder.mediaUsage);
  let context: ModuleContext;
  const { app } = await createTestApp({ modules: [builder, {
    name: 'probe', version: '1', register(_app, ctx) { context = ctx; },
  }] });
  t.after(() => app.close());
  const usage = (id: number) => builder.mediaUsage!(id, context);
  const document = (mediaId: number) => ({
    schemaVersion: 1 as const, roots: [{
      id: crypto.randomUUID(), type: 'builder/section', props: {}, version: 1,
      children: [{
        id: crypto.randomUUID(), type: 'missing/cards', version: 1,
        props: { items: [{ image: { mediaId } }, { image: { mediaId } }] },
      }],
    }],
  });
  const first = await store.create({
    kind: 'template', key: 'estate/property', locale: 'ru', title: 'Квартиры', document: document(1),
  }, 1);
  await store.publish(first.id, 1, 1);
  await store.save(first.id, 1, document(2), 'Дома', 1);
  const place = [{ label: 'Дома (RU)', href: '/admin/builder/pages/' + first.id }];
  assert.deepEqual(await usage(1), place);
  assert.deepEqual(await usage(2), place);
  assert.deepEqual(await usage(3), []);
  await store.publish(first.id, 2, 1);
  assert.deepEqual(await usage(1), []);
  assert.deepEqual(await usage(2), place);
});
