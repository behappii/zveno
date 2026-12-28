import { and, asc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';
import type { MigrationQueries } from '@zveno/db/migrate';
import type { CmsContentProfile } from '../entry-extension.ts';
import { lockEntryWrites } from '../entries/store-postgres.ts';
import { publicPath, publicPathPrefix, slugPattern } from '../paths.ts';
import { entries, redirects } from '../schema.ts';

// Before typed routes, extra types wrote redirects in the page namespace.
// Only the owning entry can disambiguate these from genuine page redirects.
function legacySlug(path: string, locale: string, defaultLocale: string) {
  const prefix = publicPathPrefix('page', locale, defaultLocale);
  if (!path.startsWith(prefix)) return null;
  const slug = path.slice(prefix.length) || 'home';
  return slugPattern.test(slug) && publicPath({ type: 'page', locale, slug }, defaultLocale) === path ? slug : null;
}

export async function backfillEntryRoutes(tx: MigrationQueries, profile: CmsContentProfile) {
  const { types, locales, defaultLocale } = profile;
  const extra = types.map(type => type.name).filter(name => name !== 'page' && name !== 'post');
  await lockEntryWrites(tx);
  let cursor = '';
  for (;;) {
    const batch = await tx.select({
      fromPath: redirects.fromPath, toPath: redirects.toPath, entryId: redirects.entryId,
      type: entries.type, locale: entries.locale,
    }).from(redirects).innerJoin(entries, eq(redirects.entryId, entries.id))
      .where(and(gt(redirects.fromPath, cursor), inArray(entries.type, extra), inArray(entries.locale, locales)))
      .orderBy(asc(redirects.fromPath)).limit(200);
    if (!batch.length) return;
    for (const row of batch) {
      const { locale, type, entryId } = row;
      const slug = legacySlug(row.fromPath, locale, defaultLocale);
      if (slug === null) continue;
      const fromPath = publicPath({ type, locale, slug }, defaultLocale, types);
      // Re-publishing an old entry may already have updated the destination.
      const prefix = publicPathPrefix(type, locale, defaultLocale, types);
      const target = row.toPath.startsWith(prefix)
        ? row.toPath.slice(prefix.length) : legacySlug(row.toPath, locale, defaultLocale);
      if (!target || !slugPattern.test(target) || target === slug) {
        throw new Error(`Invalid CMS redirect target for entry ${entryId} at ${row.fromPath}`);
      }
      const toPath = publicPath({ type, locale, slug: target }, defaultLocale, types);
      const [owner] = await tx.select({ id: entries.id }).from(entries).where(and(
        eq(entries.type, type), eq(entries.locale, locale), ne(entries.id, entryId),
        or(eq(entries.slug, slug), eq(entries.publishedSlug, slug)),
      )).limit(1);
      const [alias] = await tx.select({ path: redirects.fromPath }).from(redirects)
        .where(inArray(redirects.fromPath, [fromPath, toPath])).limit(1);
      if (owner || alias) throw new Error(`CMS redirect conflict for entry ${entryId} at ${alias?.path ?? fromPath}`);
      await tx.execute(sql`UPDATE ${redirects} SET from_path = ${fromPath}, to_path = ${toPath}
        WHERE ${redirects.fromPath} = ${row.fromPath} AND ${redirects.entryId} = ${entryId}`);
    }
    cursor = batch[batch.length - 1].fromPath;
  }
}
