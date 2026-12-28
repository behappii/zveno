import { runMaintenanceCli } from './lib/maintenance.ts';

try {
  await runMaintenanceCli('cms', 'forms:purge', process.argv.slice(2));
} catch {
  console.error('Не удалось выполнить очистку обращений. Допустимые параметры: --dry-run или --apply.');
  process.exitCode = 1;
}
