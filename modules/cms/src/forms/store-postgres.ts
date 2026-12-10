import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { formSubmissionNonces, formSubmissions } from '../schema.ts';
import { contactTokenLifetimeMs, type FormSubmissionInput, type FormSubmissionStore, type SubmissionAdminStore, type SubmissionDetail, type SubmissionListItem, type SubmissionQuery, type SubmissionStatus } from './types.ts';
import type { FormRetentionStore } from './retention.ts';

const nonceExpiry = sql`clock_timestamp() + ${contactTokenLifetimeMs}::integer * interval '1 millisecond'`;

const listFields = {
  id: formSubmissions.id,
  formKey: formSubmissions.formKey,
  locale: formSubmissions.locale,
  name: formSubmissions.name,
  status: formSubmissions.status,
  createdAt: formSubmissions.createdAt,
};
const detailFields = { ...listFields, email: formSubmissions.email, message: formSubmissions.message };

function serialize<T extends { status: string; createdAt: Date }>(row: T): Omit<T, 'status' | 'createdAt'> & { status: SubmissionStatus; createdAt: string } {
  return { ...row, status: row.status as SubmissionStatus, createdAt: row.createdAt.toISOString() };
}

export class PostgresFormSubmissionStore implements FormSubmissionStore, FormRetentionStore, SubmissionAdminStore {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }
  async insertOnce(input: FormSubmissionInput): Promise<{ id: number }> {
    const { nonceHash } = input;
    // Cleanup holds no reservation locks while waiting on another insert.
    await this.db.execute(sql`
      DELETE FROM form_submission_nonces
      WHERE nonce_hash IN (
        SELECT nonce_hash FROM form_submission_nonces
        WHERE expires_at <= statement_timestamp()
        ORDER BY expires_at, nonce_hash
        LIMIT 100 FOR UPDATE SKIP LOCKED
      )
    `);
    return this.db.transaction(async (tx) => {
      const [claimed] = await tx.insert(formSubmissionNonces)
        .values({ nonceHash, expiresAt: nonceExpiry })
        .onConflictDoNothing({ target: formSubmissionNonces.nonceHash })
        .returning({ nonceHash: formSubmissionNonces.nonceHash });
      if (!claimed) {
        // READ COMMITTED sees the concurrent winner, including after PII deletion.
        const [existing] = await tx.select({ id: formSubmissionNonces.submissionId })
          .from(formSubmissionNonces).where(eq(formSubmissionNonces.nonceHash, nonceHash));
        if (!existing?.id) throw new Error('Contact submission nonce reservation failed');
        return { id: existing.id };
      }

      const [inserted] = await tx.insert(formSubmissions).values(input)
        .onConflictDoNothing({ target: formSubmissions.nonceHash }).returning({ id: formSubmissions.id });
      // An older submission can still exist after its short-lived reservation expires.
      const row = inserted ?? (await tx.select({ id: formSubmissions.id })
        .from(formSubmissions).where(eq(formSubmissions.nonceHash, nonceHash)))[0];
      if (!row) throw new Error('Contact submission deduplication failed');
      await tx.update(formSubmissionNonces).set({ submissionId: row.id, expiresAt: nonceExpiry })
        .where(eq(formSubmissionNonces.nonceHash, nonceHash));
      return row;
    }, { isolationLevel: 'read committed' });
  }

  async list({ page, perPage, formKey, locale, status }: SubmissionQuery): Promise<{ items: SubmissionListItem[]; total: number }> {
    const filter = and(
      formKey === undefined ? undefined : eq(formSubmissions.formKey, formKey),
      locale === undefined ? undefined : eq(formSubmissions.locale, locale),
      status === undefined ? undefined : eq(formSubmissions.status, status),
    );
    return this.db.transaction(async (tx) => {
      const total = await tx.$count(formSubmissions, filter);
      const records = await tx.select(listFields).from(formSubmissions).where(filter)
        .orderBy(desc(formSubmissions.createdAt), desc(formSubmissions.id))
        .limit(perPage).offset((page - 1) * perPage);
      return { items: records.map(serialize), total };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  }

  async get(id: number): Promise<SubmissionDetail | null> {
    const [row] = await this.db.select(detailFields).from(formSubmissions).where(eq(formSubmissions.id, id));
    return row ? serialize(row) : null;
  }

  async markRead(id: number): Promise<SubmissionDetail | null> {
    const [row] = await this.db.update(formSubmissions).set({ status: 'read' })
      .where(eq(formSubmissions.id, id)).returning(detailFields);
    return row ? serialize(row) : null;
  }

  async remove(id: number): Promise<boolean> {
    const [row] = await this.db.delete(formSubmissions)
      .where(eq(formSubmissions.id, id)).returning({ id: formSubmissions.id });
    return row !== undefined;
  }

  async countExpired(cutoff: Date): Promise<number> {
    return this.db.$count(formSubmissions, lt(formSubmissions.createdAt, cutoff));
  }

  async deleteExpired(cutoff: Date): Promise<number> {
    const [result] = await this.db.execute<{ count: string }>(sql`
      WITH deleted AS (
        DELETE FROM ${formSubmissions}
        WHERE ${lt(formSubmissions.createdAt, cutoff)}
        RETURNING 1
      )
      SELECT count(*) AS count FROM deleted
    `);
    return Number(result.count);
  }
}
