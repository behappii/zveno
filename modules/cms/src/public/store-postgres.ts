import { alias } from 'drizzle-orm/pg-core';
import { isCanonicalContentPath, resolvePublishedRedirect, type RedirectLogger } from '../redirects/resolve.ts';
import type { ResolveSite } from '../site/service.ts';
import { and, asc, count, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { type Database } from '@zveno/db';
import type { ContentEntry, TranslationLink } from '@zveno/theme-kit';
import type { PublishedSeoEntry, RssEntry, SeoFields, SitemapEntry, SitemapRange } from '../seo/types.ts';
import type { RevisionSnapshot } from '../revisions/types.ts';
import { entries, revisions, redirects } from '../schema.ts';
import { parsePublicPath, publicPath } from '../paths.ts';
import { assertPublicRouteAvailability, publicTypes, type ArchivePage, type PublicContentStore, type PublicStoreConfig } from './store.ts';

const publishedRevision = and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId));
const publishedFields = {
  id: entries.id, type: entries.type, locale: entries.locale, translationGroup: entries.translationGroup,
  publishedAt: entries.publishedAt, snapshot: revisions.snapshot, publishedRevisionAt: revisions.createdAt,
};

// Each query owns its decoded JSON. Never fetch the working copy or clone the full block tree.
function publishedEntry(row: Pick<typeof entries.$inferSelect, 'id' | 'type' | 'locale' | 'translationGroup' | 'publishedAt'> & {
  snapshot: RevisionSnapshot; publishedRevisionAt: Date;
}): PublishedSeoEntry {
  const { snapshot, ...entry } = row;
  return {
    ...entry, status: 'published', title: snapshot.title, slug: snapshot.slug,
    data: snapshot.data, blocks: snapshot.blocks, seo: snapshot.seo ?? { noindex: false },
    ...(snapshot.termIds === undefined ? {} : { termIds: snapshot.termIds }),
  };
}

// Keep the predicate literal so PostgreSQL can use the partial indexes with generic plans.
const published = and(sql`${entries.status} = 'published'`, isNotNull(entries.publishedRevisionId));
const indexable = sql`(${revisions.snapshot}->'seo'->'noindex') is distinct from 'true'::jsonb`;

export class PostgresPublicContentStore implements PublicContentStore {
  private readonly db: Database;
  private readonly config: PublicStoreConfig;
  private readonly log?: RedirectLogger;
  private readonly types: readonly string[];
  constructor(db: Database, config: PublicStoreConfig, log?: RedirectLogger) {
    this.db = db;
    this.config = config;
    this.log = log;
    this.types = publicTypes(config);
  }

  get routes() { return this.config.routes; }
  get taxonomies() { return this.config.taxonomies; }

  async find(path: string): Promise<PublishedSeoEntry | null> {
    const route = parsePublicPath(path, this.config.locales, this.config.defaultLocale, this.config.routes);
    if ('reserved' in route || 'notFound' in route || 'archive' in route
      || !this.config.locales.includes(route.locale) || !this.allowsType(route.type)) return null;
    const [row] = await this.db.select(publishedFields).from(entries).innerJoin(revisions, publishedRevision)
      .where(and(this.filter(route.locale, route.type), eq(entries.publishedSlug, route.slug))).limit(1);
    return row?.snapshot.slug === route.slug ? publishedEntry(row) : null;
  }

  async resolveRedirect(path: string, log = this.log) {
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
    return resolvePublishedRedirect(row.redirect, target, row.next !== null, this.config, log);
  }

  private allowsType(type: string) {
    return this.types.includes(type);
  }

  private filter(locale: string, type: string) {
    return and(published, eq(entries.locale, locale), eq(entries.type, type));
  }

  async postNeighbours(entry: Pick<ContentEntry, 'id' | 'locale' | 'slug'>) {
    if (!this.config.locales.includes(entry.locale) || !this.allowsType('post')) return undefined;
    // Comparing against the stored timestamp preserves PostgreSQL's microsecond precision.
    // The two scans traverse entries_public_order_idx in opposite directions.
    const current = alias(entries, 'current_post');
    const date = sql`coalesce(${entries.publishedAt}, 'infinity'::timestamptz)`;
    const currentDate = sql`coalesce(${current.publishedAt}, 'infinity'::timestamptz)`;
    const neighbour = (direction: 'previous' | 'next') => {
      const order = direction === 'previous' ? desc : asc;
      const compare = direction === 'previous' ? sql`<` : sql`>`;
      return this.db.select({
        title: sql<string | null>`${revisions.snapshot}->>'title'`.as(`${direction}_title`),
        slug: sql<string | null>`${revisions.snapshot}->>'slug'`.as(`${direction}_slug`),
      }).from(entries).innerJoin(revisions, publishedRevision)
        .where(and(this.filter(entry.locale, 'post'),
          sql`(${date}, ${entries.id}) ${compare} (${currentDate}, ${current.id})`))
        .orderBy(order(date), order(entries.id)).limit(1).as(direction);
    };
    const previous = neighbour('previous');
    const next = neighbour('next');
    const [row] = await this.db.select({
      previousTitle: previous.title, previousSlug: previous.slug,
      nextTitle: next.title, nextSlug: next.slug,
    }).from(current)
      .leftJoinLateral(previous, sql`true`).leftJoinLateral(next, sql`true`)
      .where(and(eq(current.id, entry.id), eq(current.publishedSlug, entry.slug),
        eq(current.type, 'post'), eq(current.locale, entry.locale),
        eq(current.status, 'published'), isNotNull(current.publishedRevisionId)));
    if (!row) return undefined;
    return {
      previous: row.previousSlug === null || row.previousTitle === null ? undefined : { title: row.previousTitle, slug: row.previousSlug },
      next: row.nextSlug === null || row.nextTitle === null ? undefined : { title: row.nextTitle, slug: row.nextSlug },
    };
  }

  async list(query: { locale: string; type: string; page: number; perPage: number }) {
    if (!this.config.locales.includes(query.locale) || !this.allowsType(query.type)) return { items: [], total: 0 };
    if (!Number.isSafeInteger(query.page) || query.page < 1 || !Number.isSafeInteger(query.perPage) || query.perPage < 1
      || !Number.isSafeInteger((query.page - 1) * query.perPage)) throw new Error('Invalid public pagination');
    const filter = this.filter(query.locale, query.type);
    const [total] = await this.db.select({ value: count() }).from(entries).where(filter);
    const rows = await this.db.select(publishedFields).from(entries).innerJoin(revisions, publishedRevision).where(filter)
      .orderBy(desc(entries.publishedAt), desc(entries.id)).limit(query.perPage).offset((query.page - 1) * query.perPage);
    return { items: rows.map(publishedEntry), total: total.value };
  }

  async archivePage({ locale, type, page, perPage }: { locale: string; type: string; page: number; perPage: number }): Promise<ArchivePage> {
    if (!this.config.locales.includes(locale) || !this.allowsType(type)) return { items: [], total: 0, translations: [] };
    const offset = (page - 1) * perPage;
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(perPage) || perPage < 1
      || !Number.isSafeInteger(offset)) throw new Error('Invalid public pagination');

    const filter = this.filter(locale, type);
    const others = this.config.locales.filter((code) => code !== locale);
    return this.db.transaction(async (tx) => {
      const [{ total }] = await tx.select({ total: count() }).from(entries).where(filter);
      if (offset >= total) return { items: [], total, translations: [] };

      // Use the public order index to page entry metadata before touching revision snapshots.
      const orderDate = sql`coalesce(${entries.publishedAt}, 'infinity'::timestamptz)`;
      const archive = tx.select({
        id: entries.id, type: entries.type, locale: entries.locale, translationGroup: entries.translationGroup,
        publishedAt: entries.publishedAt, publishedRevisionId: entries.publishedRevisionId, orderDate: orderDate.as('order_date'),
      }).from(entries).where(filter).orderBy(desc(orderDate), desc(entries.id)).limit(perPage).offset(offset).as('archive_page');
      const translationLocales = tx.select({ locale: entries.locale }).from(entries)
        .where(and(published, eq(entries.type, archive.type), eq(entries.translationGroup, archive.translationGroup), inArray(entries.locale, others)))
        .orderBy(entries.locale);
      const rows = await tx.select({
        id: archive.id, type: archive.type, locale: archive.locale, translationGroup: archive.translationGroup,
        publishedAt: archive.publishedAt,
        title: sql<string>`${revisions.snapshot}->>'title'`,
        slug: sql<string>`${revisions.snapshot}->>'slug'`,
        data: sql<RevisionSnapshot['data']>`${revisions.snapshot}->'data'`,
        locales: others.length ? sql<string[]>`array(${translationLocales.getSQL()})` : sql<string[]>`array[]::text[]`,
      }).from(archive).innerJoin(revisions, and(eq(revisions.entryId, archive.id), eq(revisions.id, archive.publishedRevisionId)))
        .orderBy(desc(archive.orderDate), desc(archive.id));

      return {
        items: rows.map(({ locales: _locales, ...item }) => item),
        total,
        translations: rows.flatMap((row) => row.locales.map((locale) => ({ group: row.translationGroup, locale }))),
      };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  // Custom archive themes can read every field, including blocks, on every published entry.
  async all(locale: string, type: string): Promise<PublishedSeoEntry[]> {
    if (!this.config.locales.includes(locale) || !this.allowsType(type)) return [];
    const rows = await this.db.select(publishedFields).from(entries).innerJoin(revisions, publishedRevision).where(this.filter(locale, type))
      .orderBy(desc(entries.publishedAt), desc(entries.id));
    return rows.map(publishedEntry);
  }

  async archiveTranslations(locale: string, type: string) {
    const others = this.config.locales.filter((code) => code !== locale);
    if (!others.length || !this.config.locales.includes(locale) || !this.allowsType(type)) return [];
    // Join in PostgreSQL instead of binding a parameter per archive entry.
    const source = alias(entries, 'archive_entry');
    return this.db.select({ group: entries.translationGroup, locale: entries.locale }).from(entries)
      .innerJoin(source, and(eq(source.translationGroup, entries.translationGroup), eq(source.type, entries.type),
        eq(source.locale, locale), eq(source.status, 'published'), isNotNull(source.publishedRevisionId)))
      .where(and(published, eq(entries.type, type), inArray(entries.locale, others)));
  }

  async seoTranslations(group: string): Promise<PublishedSeoEntry[]> {
    const rows = await this.db.select(publishedFields).from(entries).innerJoin(revisions, publishedRevision)
      .where(and(published, eq(entries.translationGroup, group), inArray(entries.type, this.types),
        inArray(entries.locale, this.config.locales)));
    return rows.map(publishedEntry)
      .sort((a, b) => this.config.locales.indexOf(a.locale) - this.config.locales.indexOf(b.locale));
  }

  async rssEntries(locale: string): Promise<RssEntry[]> {
    if (!this.config.locales.includes(locale) || !this.allowsType('post')) return [];

    // Sort entry metadata at JavaScript Date precision before looking up revision snapshots.
    const date = sql`date_trunc('milliseconds', ${entries.publishedAt})`;
    const candidates = this.db.select({
      id: entries.id, type: entries.type, locale: entries.locale, publishedAt: entries.publishedAt,
      publishedRevisionId: entries.publishedRevisionId, orderDate: date.as('order_date'),
    }).from(entries).where(this.filter(locale, 'post'))
      .orderBy(sql`${date} desc nulls last`, desc(entries.id)).as('rss_candidates');

    // The lateral lookup lets the outer limit stop reading revisions after 50 indexable posts.
    const revision = this.db.select({
      title: sql<string>`${revisions.snapshot}->>'title'`.as('title'),
      slug: sql<string>`${revisions.snapshot}->>'slug'`.as('slug'),
      excerpt: sql<string>`case when jsonb_typeof(${revisions.snapshot}->'data'->'excerpt') = 'string'
        then ${revisions.snapshot}->'data'->>'excerpt' else '' end`.as('excerpt'),
    }).from(revisions).where(and(eq(revisions.entryId, candidates.id), eq(revisions.id, candidates.publishedRevisionId), indexable))
      .limit(1).as('rss_revision');

    return this.db.select({
      id: candidates.id, type: candidates.type, locale: candidates.locale, publishedAt: candidates.publishedAt,
      title: revision.title, slug: revision.slug, excerpt: revision.excerpt,
    }).from(candidates).innerJoinLateral(revision, sql`true`)
      .orderBy(sql`${candidates.orderDate} desc nulls last`, desc(candidates.id)).limit(50);
  }

  async sitemapEntries(range?: SitemapRange): Promise<SitemapEntry[]> {
    const types = this.types;
    if (!this.config.locales.length || !types.length) return [];
    if (range && (!this.config.locales.includes(range.locale) || !Number.isSafeInteger(range.firstId)
      || !Number.isSafeInteger(range.lastId) || range.firstId < 1 || range.lastId < range.firstId)) return [];

    const eligible = and(published, inArray(entries.type, types));
    const locales = inArray(entries.locale, this.config.locales);
    const slug = sql<string>`${revisions.snapshot}->>'slug'`;
    const fields = {
      id: entries.id, type: entries.type, locale: entries.locale, translationGroup: entries.translationGroup,
    };
    if (!range) return this.db.select({ ...fields, slug, publishedRevisionAt: revisions.createdAt })
      .from(entries).innerJoin(revisions, publishedRevision).where(and(eligible, locales, indexable)).orderBy(asc(entries.id));

    const source = this.db.select({ id: revisions.id }).from(revisions)
      .where(and(publishedRevision, indexable)).limit(1).as('sitemap_source');
    const groups = this.db.select({ group: entries.translationGroup })
      .from(entries).innerJoinLateral(source, sql`true`)
      .where(and(eligible, eq(entries.locale, range.locale), sql`${entries.id} between ${range.firstId}::bigint and ${range.lastId}::bigint`))
      .groupBy(entries.translationGroup).as('sitemap_groups');
    // OFFSET 0 prevents PostgreSQL from flattening this lookup into a scan of all revisions.
    // Bind zero through a placeholder because Drizzle omits a literal .offset(0).
    const candidates = this.db.select({ ...fields, publishedRevisionId: entries.publishedRevisionId })
      .from(entries).where(and(eligible, locales, eq(entries.translationGroup, groups.group)))
      .offset(sql.placeholder('groupOffset')).as('sitemap_candidates');
    const revision = this.db.select({ slug: slug.as('slug'), createdAt: revisions.createdAt }).from(revisions)
      .where(and(eq(revisions.entryId, candidates.id), eq(revisions.id, candidates.publishedRevisionId), indexable))
      .limit(1).as('sitemap_revision');
    return this.db.select({
      id: candidates.id, type: candidates.type, locale: candidates.locale, translationGroup: candidates.translationGroup,
      slug: revision.slug, publishedRevisionAt: revision.createdAt,
    }).from(groups).innerJoinLateral(candidates, sql`true`).innerJoinLateral(revision, sql`true`)
      .orderBy(asc(candidates.id)).execute({ groupOffset: 0 });
  }

  async translationLocales(groups: readonly string[]) {
    if (!groups.length) return [];
    return this.db.select({ group: entries.translationGroup, locale: entries.locale }).from(entries).where(and(
      inArray(entries.translationGroup, groups), inArray(entries.locale, this.config.locales), inArray(entries.type, this.types),
      eq(entries.status, 'published'), isNotNull(entries.publishedRevisionId),
    ));
  }

  async translationData(group: string) {
    const rows = await this.db.select({
      type: entries.type, locale: entries.locale, status: entries.status,
      slug: sql<string>`${revisions.snapshot}->>'slug'`,
      seo: sql<SeoFields>`${revisions.snapshot}->'seo'`,
    }).from(entries).innerJoin(revisions, publishedRevision)
      .where(and(published, eq(entries.translationGroup, group), inArray(entries.type, this.types),
        inArray(entries.locale, this.config.locales)));
    // Index changes must not change the first translation selected by a theme.
    rows.sort((a, b) => this.config.locales.indexOf(a.locale) - this.config.locales.indexOf(b.locale));
    const translations = rows.map((row) => ({
      locale: row.locale, label: row.locale.toUpperCase(), href: publicPath(row, this.config.defaultLocale, this.config.routes),
    }));
    return { translations, seoEntries: rows };
  }

  async translations(group: string): Promise<TranslationLink[]> {
    return (await this.translationData(group)).translations;
  }

  async assertRoutesAvailable(): Promise<void> {
    const rows = await this.db.select({ id: entries.id, type: entries.type, locale: entries.locale, slug: entries.slug })
      .from(entries).where(and(eq(entries.type, 'page'), inArray(entries.locale, [...this.config.locales])));
    assertPublicRouteAvailability(rows, this.config.locales, this.config.defaultLocale);
  }
}

// Route extensions receive the same site resolver as contact and preview pages.
export class CmsPublicStore extends PostgresPublicContentStore {
  constructor(db: Database, config: PublicStoreConfig, readonly siteData: ResolveSite) {
    super(db, config);
  }

  async settings(locale: string): Promise<Record<string, unknown>> {
    return (await this.siteData(locale)).values;
  }
}
