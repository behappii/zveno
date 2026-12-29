import { sql } from 'drizzle-orm';
import { createDb } from '@zveno/db';
import { needsTheme } from '@zveno/module-kit';
import { siteMigrationPlan } from '../migrate.ts';
import { devLinks, sourceSite } from './site-source.ts';
import type { SiteConfig } from '@zveno/module-kit';
import type { DevSources } from './dev-reload.ts';

export type DevCheck = DevSources & { theme: boolean; pending: readonly string[] };

// Inspect in a short-lived Bun process. Its module cache must not survive the next edit.
// Do not run backfills or SQL when re-evaluating the source graph.
export async function inspectDev(sources: SiteConfig, checkPending: boolean): Promise<DevCheck> {
  const links = devLinks();
  const { migrations, backfills } = siteMigrationPlan(sources);
  const pending: string[] = [];
  if (checkPending) {
    if (!process.env.DATABASE_URL) throw new Error('Missing development database');
    const { db, close } = createDb(process.env.DATABASE_URL);
    try {
      const journal = await db.execute<{ id: string }>(sql`SELECT id FROM _zveno_migrations`);
      const applied = new Set(journal.map(m => m.id));
      for (const id of [...migrations.map(m => m.id), ...backfills.map(b => b.id + '-v' + b.version)]) {
        if (!applied.has(id)) pending.push(id);
      }
    } finally { await close(); }
  }
  return {
    root: process.cwd(), linkedRoots: links.map(link => link.directory), theme: needsTheme(sources), pending,
    renderSources: sources.modules.flatMap(module => [
      ...Object.values(module.templates ?? {}), ...Object.values(module.optionalTemplates ?? {}),
      ...Object.values(module.blocks ?? {}),
    ]),
  };
}

if (import.meta.main) {
  if (!process.connected || process.env.NODE_ENV !== 'development' || process.env.ZVENO_DEV_MODULES !== '1') {
    throw new Error('Run this check through bun run dev.');
  }
  await import('../../site.config.ts').then(({ siteConfig }) => sourceSite(siteConfig))
    .then(site => inspectDev(site, process.argv.includes('--pending')))
    .then(result => process.send?.(result)).catch(() => {
    console.error('Cannot load the development configuration. Check your last change and linked modules.');
    process.exitCode = 1;
  });
}
