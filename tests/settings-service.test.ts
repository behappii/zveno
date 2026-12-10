import assert from 'node:assert/strict';
import test from 'node:test';
import { MemorySettingsStore } from '../packages/kernel/src/settings/store.ts';
import { createSettingsService } from '../packages/kernel/src/settings/service.ts';

test('generic settings use exact locale and preserve JSON isolation', async () => {
  const service = createSettingsService(new MemorySettingsStore());
  await service.setMany({ name: 'common' }, '');
  await service.setMany({ name: 'RU', object: { nested: [1] }, 'theme.test': true }, 'ru');
  assert.deepEqual(await service.getMany(['name'], 'en'), {});
  assert.deepEqual(await service.getMany([], 'ru'), {});
  assert.deepEqual(await service.getMany(['name', 'missing'], 'ru'), { name: 'RU' });
  const result = await service.getMany(['object'], 'ru');
  (result.object as { nested: number[] }).nested.push(2);
  assert.deepEqual(await service.getMany(['object'], 'ru'), { object: { nested: [1] } });
  await service.setMany({}, 'ru');
  assert.deepEqual(await service.getMany(['theme.test'], 'ru'), { 'theme.test': true });
});
