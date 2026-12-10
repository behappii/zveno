import { createDb } from '../packages/db/src/index.ts';
import { parsePurgeArgs, purgeSubmissions } from '../modules/cms/src/forms/retention.ts';
import { PostgresFormSubmissionStore } from '../modules/cms/src/forms/store-postgres.ts';

async function run() {
  const { apply } = parsePurgeArgs(process.argv.slice(2));
  const connection = createDb();
  try {
    return await purgeSubmissions({
      store: new PostgresFormSubmissionStore(connection.db), now: new Date(), apply,
    });
  } finally {
    await connection.close();
  }
}

try {
  console.log(JSON.stringify(await run()));
} catch {
  console.error('Не удалось выполнить очистку обращений. Допустимые параметры: --dry-run или --apply.');
  process.exitCode = 1;
}
