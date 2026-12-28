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

/** Only the configured site and the current database are passed to maintenance handlers. */
export type MaintenanceContext = {
  db: unknown;
  site: SiteContext;
};

export type MaintenanceCommand = {
  /** Local to the owning module, for example "forms:purge". */
  name: string;
  /** Validate all arguments before writing. Return a JSON-serializable report. */
  run(context: MaintenanceContext, args: readonly string[]): Promise<unknown>;
};

export type ModuleMaintenance = {
  backfills?: readonly ModuleBackfill[];
  /** Dev-only fixture installation. Preserve edits on repeated runs. */
  seed?(context: MaintenanceContext & { authorId: number }): Promise<string | void>;
  commands?: readonly MaintenanceCommand[];
};
