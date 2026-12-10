import { createDb } from '../packages/db/src/index.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { rekeyMedia } from '../packages/kernel/src/media/rekey.ts';
import { PostgresMediaStore } from '../packages/kernel/src/media/store-postgres.ts';
import { createStorage } from '../packages/kernel/src/storage/factory.ts';

const dryRun = process.argv.includes('--dry-run');
const env = readRuntimeEnv();
const connection = createDb(env.databaseUrl);
try {
  console.log(`Хранилище: ${env.storage.kind}${dryRun ? ' (dry-run, ничего не меняется)' : ''}`);
  const result = await rekeyMedia({
    store: new PostgresMediaStore(connection.db),
    storage: createStorage(env.storage),
    dryRun,
    log: (line) => console.log(line),
  });
  console.log(
    `Строк: ${result.rows}, объектов: ${result.objects}, скопировано: ${result.copied}, `
    + `уже на месте: ${result.alreadyThere}, удалено старых: ${result.deleted}, ошибок: ${result.failed.length}.`,
  );
  for (const failure of result.failed) console.error(`Ошибка #${failure.id}: ${failure.error}`);
  for (const key of result.leftovers) console.error(`Не удалён старый файл (удалите вручную): ${key}`);
  if (result.failed.length || result.leftovers.length) process.exitCode = 1;
} finally {
  await connection.close();
}
