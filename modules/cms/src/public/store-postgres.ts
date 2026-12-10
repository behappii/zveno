import { alias } from 'drizzle-orm/pg-core';
import { isCanonicalContentPath, resolvePublishedRedirect, type RedirectLogger } from '../redirects/resolve.ts';
import { createSiteService } from '../site/service.ts';
import { PostgresSiteEntryReader } from '../site/store-postgres.ts';
import { createSettingsService } from '../../../../packages/kernel/src/settings/service.ts';
import { PostgresSettingsStore } from '../../../../packages/kernel/src/settings/store-postgres.ts';
import { and, count, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { type Database } from '../../../../packages/db/src/index.ts';
import type { ContentEntry, TranslationLink } from '../../../../packages/theme-kit/src/index.ts';
import type { PublishedSeoEntry } from '../seo/types.ts';
import type { EntryRecord } from '../entries/store.ts';
import { entries, revisions, redirects } from '../schema.ts';
import { parsePublicPath, publicPath } from '../paths.ts';
import { assertPublicRouteAvailability, toPublicEntry, type PublicContentStore, type PublicStoreConfig } from './store.ts';

export class PostgresPublicContentStore implements PublicContentStore {
  private readonly db: Database;
  private readonly config: PublicStoreConfig;
  private readonly log?: RedirectLogger;
  constructor(db: Database, config: PublicStoreConfig, log?: RedirectLogger) { this.db = db; this.config = config; this.log = log; }

  async find(path: string): Promise<PublishedSeoEntry | null> {
    const route = parsePublicPath(path, this.config.locales, this.config.defaultLocale);
    if ('reserved' in route || 'notFound' in route || 'archive' in route || !this.allowsType(route.type)) return null;
    const [row] = await this.db.select({ entry: entries, snapshot: revisions.snapshot, publishedRevisionAt: revisions.createdAt }).from(entries).innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId))).where(and(
      eq(entries.type, route.type), eq(entries.locale, route.locale),
      sql`${revisions.snapshot}->>'slug' = ${route.slug}`, eq(entries.status, 'published'),
    )).limit(1);
    return row ? toPublicEntry({ ...row.entry, ...row.snapshot } as EntryRecord, this.config.locales, row.publishedRevisionAt) : null;
  }

  async resolveRedirect(path: string) {
    if (!isCanonicalContentPath(path, this.config)) return null;
    const destination = alias(redirects, 'redirect_destination');
    // A single statement observes the redirect, pointer and snapshot atomically.
    // No recursive lookup: any destination that is itself a source is rejected.
    const [row] = await this.db.select({ redirect: redirects, entry: entries, snapshot: revisions.snapshot, next: destination.fromPath })
      .from(redirects)
      .leftJoin(entries, eq(entries.id, redirects.entryId))
      .leftJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId)))
      .leftJoin(destination, eq(destination.fromPath, redirects.toPath))
      .where(eq(redirects.fromPath, path)).limit(1);
    if (!row || (row.entry && !this.allowsType(row.entry.type))) return null;
    const target = row.entry && row.snapshot && typeof row.snapshot.slug === 'string'
      ? { ...row.entry, slug: row.snapshot.slug } : null;
    return resolvePublishedRedirect(row.redirect, target, row.next !== null, this.config, this.log);
  }

  private allowsType(type: string) {
    return this.config.types?.includes(type) ?? true;
  }

  private filter(locale: string, type: string) {
    return and(isNotNull(entries.publishedRevisionId), eq(entries.status, 'published'), eq(entries.locale, locale), eq(entries.type, type));
  }

  async list(query: { locale: string; type: string; page: number; perPage: number }) {
    if (!this.config.locales.includes(query.locale) || !this.allowsType(query.type)) return { items: [], total: 0 };
    if (!Number.isSafeInteger(query.page) || query.page < 1 || !Number.isSafeInteger(query.perPage) || query.perPage < 1
      || !Number.isSafeInteger((query.page - 1) * query.perPage)) throw new Error('Invalid public pagination');
    const filter = this.filter(query.locale, query.type);
    const [total] = await this.db.select({ value: count() }).from(entries).where(filter);
    const rows = await this.db.select({ entry: entries, snapshot: revisions.snapshot, publishedRevisionAt: revisions.createdAt }).from(entries).innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId))).where(filter)
      .orderBy(desc(entries.publishedAt), desc(entries.id)).limit(query.perPage).offset((query.page - 1) * query.perPage);
    return { items: rows.map((row) => toPublicEntry({ ...row.entry, ...row.snapshot } as EntryRecord, this.config.locales, row.publishedRevisionAt)!), total: total.value };
  }

  // Archives and adjacent-post navigation must retain the complete published set.
  async all(locale: string, type: string): Promise<PublishedSeoEntry[]> {
    if (!this.config.locales.includes(locale) || !this.allowsType(type)) return [];
    const rows = await this.db.select({ entry: entries, snapshot: revisions.snapshot, publishedRevisionAt: revisions.createdAt }).from(entries).innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId))).where(this.filter(locale, type))
      .orderBy(desc(entries.publishedAt), desc(entries.id));
    return rows.map((row) => toPublicEntry({ ...row.entry, ...row.snapshot } as EntryRecord, this.config.locales, row.publishedRevisionAt)!);
  }

  async seoTranslations(group: string): Promise<PublishedSeoEntry[]> {
    const rows = await this.db.select({
      entry: entries,
      snapshot: revisions.snapshot,
      publishedRevisionAt: revisions.createdAt,
    }).from(entries)
      .innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId)))
      .where(and(
        eq(entries.translationGroup, group), eq(entries.status, 'published'),
        inArray(entries.locale, [...this.config.locales]),
      ));
    return rows
      .map((row) => toPublicEntry({ ...row.entry, ...row.snapshot } as EntryRecord, this.config.locales, row.publishedRevisionAt)!)
      .sort((a, b) => this.config.locales.indexOf(a.locale) - this.config.locales.indexOf(b.locale));
  }

  async feedEntries(): Promise<PublishedSeoEntry[]> {
    const rows = await this.db.select({ entry: entries, snapshot: revisions.snapshot, publishedRevisionAt: revisions.createdAt }).from(entries).innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId))).where(and(eq(entries.status, 'published'), inArray(entries.locale, [...this.config.locales]), inArray(entries.type, [...(this.config.types ?? ['page', 'post'])]))).orderBy(entries.id);
    return rows.map(row => toPublicEntry({ ...row.entry, ...row.snapshot } as EntryRecord, this.config.locales, row.publishedRevisionAt)!);
  }

  async translationLocales(groups: readonly string[]) {
    if (!groups.length) return [];
    return this.db.select({ group: entries.translationGroup, locale: entries.locale }).from(entries).where(and(
      inArray(entries.translationGroup, [...groups]), inArray(entries.locale, [...this.config.locales]), eq(entries.status, 'published'), isNotNull(entries.publishedRevisionId),
    ));
  }

  async translations(group: string): Promise<TranslationLink[]> {
    const rows = await this.db.select({ type: entries.type, slug: sql<string>`${revisions.snapshot}->>'slug'`, locale: entries.locale }).from(entries).innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId))).where(and(
      eq(entries.translationGroup, group), eq(entries.status, 'published'), isNotNull(entries.publishedRevisionId), inArray(entries.locale, [...this.config.locales]),
    ));
    return rows.map((row) => ({ locale: row.locale, label: row.locale.toUpperCase(), href: publicPath({ ...row, slug: row.slug! }, this.config.defaultLocale) }));
  }

  async siteData(locale: string) {
    return createSiteService({ settings: createSettingsService(new PostgresSettingsStore(this.db)), entries: new PostgresSiteEntryReader(this.db, this.config.types), ...this.config }).resolve(locale);
  }
  async settings(locale: string): Promise<Record<string, unknown>> { return (await this.siteData(locale)).values; }

  async assertRoutesAvailable(): Promise<void> {
    const rows = await this.db.select({ id: entries.id, type: entries.type, locale: entries.locale, slug: entries.slug })
      .from(entries).where(and(eq(entries.type, 'page'), inArray(entries.locale, [...this.config.locales])));
    assertPublicRouteAvailability(rows, this.config.locales, this.config.defaultLocale);
  }
}
