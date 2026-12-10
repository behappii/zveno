export interface FormRetentionStore {
  countExpired(cutoff: Date): Promise<number>;
  deleteExpired(cutoff: Date): Promise<number>;
}

const retentionMilliseconds = 90 * 24 * 60 * 60 * 1000;

export function parsePurgeArgs(args: readonly string[]): { apply: boolean } {
  if (args.length === 0 || (args.length === 1 && args[0] === '--dry-run')) return { apply: false };
  if (args.length === 1 && args[0] === '--apply') return { apply: true };
  throw new Error('Expected --dry-run or --apply');
}

export async function purgeSubmissions({ store, now, apply }: {
  store: FormRetentionStore;
  now: Date;
  apply: boolean;
}): Promise<{ cutoff: string; matched: number; deleted: number; dryRun: boolean }> {
  const cutoff = new Date(now.getTime() - retentionMilliseconds);
  const timestamp = cutoff.toISOString();
  if (apply) {
    const deleted = await store.deleteExpired(cutoff);
    return { cutoff: timestamp, matched: deleted, deleted, dryRun: false };
  }
  const matched = await store.countExpired(cutoff);
  return { cutoff: timestamp, matched, deleted: 0, dryRun: true };
}
