import { inArray, sql } from 'drizzle-orm';
import type { Database } from '@zveno/db';
import { publicPath } from '../paths.ts';
import { publicTypes, type PublicStoreConfig } from '../public/store.ts';
import type { RevisionSnapshot } from '../revisions/types.ts';
import { extractSearchText } from './extract.ts';
import { searchConfig } from './indexing.ts';
import { validateSearchQuery } from './service.ts';
import type { SearchQuery, SearchResult, SearchStore } from './types.ts';

export class PostgresSearchStore implements SearchStore {
  private readonly db: Database;
  private readonly config: PublicStoreConfig;
  constructor(db: Database, config: PublicStoreConfig) { this.db = db; this.config = config; }

  async search(query: SearchQuery): Promise<SearchResult> {
    const checked = validateSearchQuery(query, this.config.locales);
    if (!checked.q) return { items: [], total: 0 };
    // One statement gives total and page the same MVCC snapshot, including an
    // empty page beyond the end. Only the limited page fetches snapshot bodies.
    const rows = await this.db.execute(buildSearchStatement(checked, this.config));
    return {
      total: Number(rows[0]?.total ?? 0),
      items: rows.filter((row) => row.snapshot !== null).map((row) => {
        const snapshot = row.snapshot as RevisionSnapshot;
        const body = Array.from(extractSearchText(snapshot.blocks));
        const entry = { type: row.type as string, locale: row.locale as string, slug: snapshot.slug };
        return {
          title: snapshot.title,
          href: publicPath(entry, this.config.defaultLocale, this.config.routes),
          excerpt: body.slice(0, 240).join('') + (body.length > 240 ? '…' : ''),
        };
      }),
    };
  }
}

// Shared with EXPLAIN tooling: the exact statement executed by the store.
export function buildSearchStatement(query: SearchQuery, config: PublicStoreConfig) {
  const checked = validateSearchQuery(query, config.locales);
  return sql`
      WITH query AS (SELECT websearch_to_tsquery(${searchConfig(checked.locale)}::regconfig, ${checked.q}) AS value),
      matches AS MATERIALIZED (
        SELECT s.entry_id, ts_rank_cd(s.document, query.value) AS rank
        FROM entry_search s
        JOIN entries e ON e.id = s.entry_id AND e.locale = s.locale
        JOIN revisions r ON r.entry_id = e.id AND r.id = e.published_revision_id AND r.id = s.revision_id
        CROSS JOIN query
        WHERE e.status = 'published' AND ${inArray(sql`e.type`, publicTypes(config))}
          AND e.locale = ${checked.locale} AND s.locale = ${checked.locale}
          AND (r.snapshot->'seo'->'noindex') IS DISTINCT FROM 'true'::jsonb
          AND s.document @@ query.value
      ), page AS (
        SELECT entry_id, rank FROM matches ORDER BY rank DESC, entry_id DESC
        LIMIT ${checked.perPage} OFFSET ${(checked.page - 1) * checked.perPage}
      )
      SELECT totals.total, e.type, e.locale, r.snapshot
      FROM (SELECT count(*)::integer AS total FROM matches) totals
      LEFT JOIN page ON true
      LEFT JOIN entries e ON e.id = page.entry_id
      LEFT JOIN revisions r ON r.entry_id = e.id AND r.id = e.published_revision_id
      ORDER BY page.rank DESC, page.entry_id DESC
  `;
}
