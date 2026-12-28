import type { SiteContext } from './index.ts';

/** The operator runs each version once under the migration lock. */
export type ModuleBackfill = {
  /** Stable identifier prefixed with the module name and a hyphen. */
  id: string;
  version: number;
  /** Opt in only when the operation can safely rebuild existing data. */
  allowForce?: boolean;
  /** Use the supplied transaction for all writes, including derived data. */
  run(tx: unknown, site: SiteContext): Promise<void>;
};

export type ModuleMaintenance = {
  backfills?: readonly ModuleBackfill[];
};
