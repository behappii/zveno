import {
  check,
  customType,
  index,
  foreignKey,
  unique,
  type PgTableExtraConfigValue,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from '../../../packages/db/src/schema.ts';

export const entries = pgTable('entries', {
  id: serial('id').primaryKey(),
  version: integer('version').notNull().default(1),
  type: text('type').notNull(),
  locale: text('locale').notNull(),
  translationGroup: uuid('translation_group').notNull(),
  slug: text('slug').notNull(),
  status: text('status').notNull().default('draft'),
  title: text('title').notNull(),
  data: jsonb('data').notNull().default({}),
  blocks: jsonb('blocks').notNull().default([]),
  seo: jsonb('seo').$type<import('./revisions/types.ts').SeoFields>().notNull().default({ noindex: false }),
  publishedRevisionId: integer('published_revision_id'),
  publishedSlug: text('published_slug'),
  authorId: integer('author_id').references(() => users.id),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table): PgTableExtraConfigValue[] => [
  check('entries_version_check', sql`${table.version} > 0`),
  uniqueIndex('entries_type_locale_slug_idx').on(table.type, table.locale, table.slug),
  uniqueIndex('entries_type_locale_group_idx').on(table.type, table.locale, table.translationGroup),
  uniqueIndex('entries_published_slug_idx').on(table.type, table.locale, table.publishedSlug),
  foreignKey({ name: 'entries_own_published_revision_fk', columns: [table.id, table.publishedRevisionId], foreignColumns: [revisions.entryId, revisions.id] }),
  index('entries_status_published_at_idx').on(table.status, table.publishedAt),
  index('entries_public_order_idx')
    .on(table.type, table.locale, sql`coalesce(${table.publishedAt}, 'infinity'::timestamptz)`, table.id)
    .where(sql`${table.status} = 'published' and ${table.publishedRevisionId} is not null`),
  index('entries_public_group_idx').on(table.translationGroup, table.locale)
    .where(sql`${table.status} = 'published' and ${table.publishedRevisionId} is not null`),
]);

export const terms = pgTable('terms', {
  id: serial('id').primaryKey(),
  taxonomy: text('taxonomy').notNull(),
  locale: text('locale').notNull(),
  translationGroup: uuid('translation_group').notNull(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  parentId: integer('parent_id'),
}, (table): PgTableExtraConfigValue[] => [
  foreignKey({ name: 'terms_parent_id_fkey', columns: [table.parentId], foreignColumns: [terms.id] }).onDelete('set null'),
  uniqueIndex('terms_taxonomy_locale_group_idx').on(table.taxonomy, table.locale, table.translationGroup),
  uniqueIndex('terms_taxonomy_locale_slug_idx').on(table.taxonomy, table.locale, table.slug),
]);

export const revisions = pgTable('revisions', {
  id: serial('id').primaryKey(),
  entryId: integer('entry_id').notNull(),
  version: integer('version').notNull(),
  snapshot: jsonb('snapshot').$type<import('./revisions/types.ts').RevisionSnapshot>().notNull(),
  authorId: integer('author_id'),
  action: text('action').$type<import('./revisions/types.ts').RevisionAction>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  foreignKey({ name: 'revisions_entry_id_fkey', columns: [table.entryId], foreignColumns: [entries.id] }).onDelete('cascade'),
  foreignKey({ name: 'revisions_author_id_fkey', columns: [table.authorId], foreignColumns: [users.id] }).onDelete('set null'),
  check('revisions_version_check', sql`${table.version} > 0`),
  check('revisions_action_check', sql`${table.action} IN ('create','update','publish','unpublish','restore','translate','backfill')`),
  unique('revisions_entry_id_version_key').on(table.entryId, table.version),
  unique('revisions_entry_id_id_key').on(table.entryId, table.id),
]);

export const redirects = pgTable('redirects', {
  fromPath: text('from_path').primaryKey(),
  toPath: text('to_path').notNull(),
  code: integer('code').notNull().default(301),
  entryId: integer('entry_id').notNull().references(() => entries.id, { onDelete: 'cascade' }),
}, (table) => [
  check('redirects_code_check', sql`${table.code} = 301`),
  check('redirects_check', sql`${table.fromPath} <> ${table.toPath}`),
  index('redirects_entry_id_idx').on(table.entryId),
]);

export const entryTerms = pgTable('entry_terms', {
  entryId: integer('entry_id').notNull().references(() => entries.id, { onDelete: 'cascade' }),
  termId: integer('term_id').notNull().references(() => terms.id, { onDelete: 'restrict' }),
}, (table) => [
  primaryKey({ columns: [table.entryId, table.termId] }),
  index('entry_terms_term_id_idx').on(table.termId),
]);

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
export const entrySearch = pgTable('entry_search', {
  entryId: integer('entry_id').primaryKey().references(() => entries.id, { onDelete: 'cascade' }),
  locale: text('locale').notNull(),
  revisionId: integer('revision_id').notNull(),
  document: tsvector('document').notNull(),
}, (table) => [
  foreignKey({ name: 'entry_search_own_revision_fk', columns: [table.entryId, table.revisionId], foreignColumns: [revisions.entryId, revisions.id] }).onDelete('cascade'),
  index('entry_search_document_idx').using('gin', table.document),
]);


export const formSubmissions = pgTable('form_submissions', {
  id: serial('id').primaryKey(),
  formKey: text('form_key').notNull(),
  locale: text('locale').notNull(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  message: text('message').notNull(),
  status: text('status').notNull().default('new'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  nonceHash: text('nonce_hash').notNull().unique(),
}, (table) => [
  index('form_submissions_created_at_idx').on(table.createdAt.desc(), table.id.desc()),
  check('form_submissions_form_key_check', sql`${table.formKey} = 'contact'`),
  check('form_submissions_locale_check', sql`char_length(${table.locale}) > 0`),
  check('form_submissions_name_check', sql`char_length(${table.name}) BETWEEN 1 AND 100`),
  check('form_submissions_email_check', sql`char_length(${table.email}) BETWEEN 1 AND 320`),
  check('form_submissions_message_check', sql`char_length(${table.message}) BETWEEN 1 AND 5000`),
  check('form_submissions_status_check', sql`${table.status} IN ('new','read')`),
  check('form_submissions_nonce_hash_check', sql`${table.nonceHash} ~ '^[a-f0-9]{64}$'`),
]);

export const formSubmissionNonces = pgTable('form_submission_nonces', {
  nonceHash: text('nonce_hash').primaryKey(),
  submissionId: integer('submission_id'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => [
  index('form_submission_nonces_expiry_idx').on(table.expiresAt, table.nonceHash),
  check('form_submission_nonces_nonce_hash_check', sql`${table.nonceHash} ~ '^[a-f0-9]{64}$'`),
  check('form_submission_nonces_submission_id_check', sql`${table.submissionId} > 0`),
]);
