import { createDb } from '@zveno/db';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { rekeyMedia } from '@zveno/kernel/media/rekey';
import { PostgresMediaStore } from '@zveno/kernel/media/store-postgres';
import { createStorage } from '@zveno/kernel/storage/factory';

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
