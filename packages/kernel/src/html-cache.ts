import type { HtmlCache, HtmlCacheKey } from '../../module-kit/src/index.ts';

type Options = {
  now?: () => number;
  ttlMs?: number;
  maxDocuments?: number;
  maxBytes?: number;
  maxEntryBytes?: number;
};

type Entry = { html: string; bytes: number; expiresAt: number };

function encodeKey({ path, locale, theme }: HtmlCacheKey): string {
  return JSON.stringify([path, locale, theme]);
}

export function createHtmlCache({
  now = () => performance.now(),
  ttlMs = 60_000,
  maxDocuments = 256,
  maxBytes = 16 * 1024 * 1024,
  maxEntryBytes = 256 * 1024,
}: Options = {}): HtmlCache {
  const documents = new Map<string, Entry>();
  let generation = 0;
  let totalBytes = 0;

  function remove(key: string, entry: Entry) {
    documents.delete(key);
    totalBytes -= entry.bytes;
  }

  function overBudget() {
    return documents.size > maxDocuments || totalBytes > maxBytes;
  }

  return {
    begin() {
      const current = generation;
      return {
        get(key) {
          if (current !== generation) return undefined;
          const id = encodeKey(key);
          const entry = documents.get(id);
          if (!entry) return undefined;
          if (entry.expiresAt <= now()) {
            remove(id, entry);
            return undefined;
          }
          documents.delete(id);
          documents.set(id, entry);
          return entry.html;
        },
        set(key, html) {
          if (current !== generation) return;
          const bytes = Buffer.byteLength(html);
          if (bytes > maxEntryBytes || bytes > maxBytes) return;
          const id = encodeKey(key);
          const previous = documents.get(id);
          if (previous) remove(id, previous);
          const time = now();
          documents.set(id, { html, bytes, expiresAt: time + ttlMs });
          totalBytes += bytes;
          if (!overBudget()) return;
          for (const [expiredId, entry] of documents) {
            if (entry.expiresAt <= time) remove(expiredId, entry);
          }
          for (const [oldestId, entry] of documents) {
            if (!overBudget()) break;
            remove(oldestId, entry);
          }
        },
      };
    },
    invalidate() {
      generation++;
      documents.clear();
      totalBytes = 0;
    },
  };
}
