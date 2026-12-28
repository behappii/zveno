export type MediaVariant = {
  format: 'webp' | 'avif';
  width: number;
  height: number;
  key: string;
  size: number;
};

export type MediaRecord = {
  id: number;
  key: string;
  originalName: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  alt: Record<string, string>;
  variants: MediaVariant[];
  uploadedBy: number | null;
  createdAt: Date;
};

export type NewMedia = Omit<MediaRecord, 'id' | 'createdAt'> & { createdAt?: Date };

export type MediaListQuery = { q?: string; page: number; perPage: number };

export interface MediaStore {
  insert(media: NewMedia): Promise<MediaRecord>;
  findById(id: number): Promise<MediaRecord | null>;
  findMany(ids: readonly number[]): Promise<MediaRecord[]>;
  existingIds?(ids: readonly number[], transaction?: unknown): Promise<Set<number>>;
  list(query: MediaListQuery): Promise<{ items: MediaRecord[]; total: number }>;
  updateAlt(id: number, alt: Record<string, string>): Promise<MediaRecord | null>;
  remove(id: number): Promise<void>;
  // Для переноса ключей: строки, где ключ оригинала или варианта начинается с prefix.
  findByKeyPrefix(prefix: string): Promise<MediaRecord[]>;
  // Один атомарный UPDATE: ключ оригинала и ключи вариантов меняются вместе.
  replaceKeys(id: number, key: string, variants: MediaVariant[]): Promise<void>;
}

export class MemoryMediaStore implements MediaStore {
  private rows: MediaRecord[] = [];
  private nextId = 1;

  async insert(media: NewMedia) {
    const row: MediaRecord = {
      ...structuredClone(media),
      id: this.nextId++,
      createdAt: media.createdAt ? new Date(media.createdAt) : new Date(),
    };
    this.rows.push(row);
    return structuredClone(row);
  }

  async findById(id: number) {
    const row = this.rows.find((candidate) => candidate.id === id);
    return row ? structuredClone(row) : null;
  }

  async findMany(ids: readonly number[]) {
    return this.rows.filter((row) => ids.includes(row.id)).map((row) => structuredClone(row));
  }

  async list(query: MediaListQuery) {
    const needle = query.q?.toLowerCase();
    const matched = this.rows
      .filter((row) => !needle || row.originalName.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
    const start = (query.page - 1) * query.perPage;
    return {
      items: matched.slice(start, start + query.perPage).map((row) => structuredClone(row)),
      total: matched.length,
    };
  }

  async updateAlt(id: number, alt: Record<string, string>) {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row) return null;
    row.alt = structuredClone(alt);
    return structuredClone(row);
  }

  async remove(id: number) {
    this.rows = this.rows.filter((row) => row.id !== id);
  }

  async findByKeyPrefix(prefix: string) {
    return this.rows
      .filter((row) => row.key.startsWith(prefix) || row.variants.some((variant) => variant.key.startsWith(prefix)))
      .map((row) => structuredClone(row));
  }

  async replaceKeys(id: number, key: string, variants: MediaVariant[]) {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row) return;
    row.key = key;
    row.variants = structuredClone(variants);
  }
}
