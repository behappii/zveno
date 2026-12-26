import { fileURLToPath } from 'node:url';
import { integer, jsonb, pgTable, primaryKey, serial, text, timestamp, unique } from 'drizzle-orm/pg-core';
import type { BuilderDocument } from '../../../packages/block-kit/src/document.ts';
import { users } from '../../../packages/db/src/schema.ts';
import type { DocumentKind } from './store.ts';

export const builderMigrations = [{
  id: 'builder-0000-documents',
  path: fileURLToPath(new URL('../migrations/0000_documents.sql', import.meta.url)),
}];

// Составные внешние ключи к редакциям определены в SQL, один из них отложенный.
export const builderDocuments = pgTable('builder_documents', {
  id: serial('id').primaryKey(),
  kind: text('kind').$type<DocumentKind>().notNull(),
  key: text('key').notNull(),
  locale: text('locale').notNull(),
  revision: integer('revision').notNull().default(1),
  publishedRevision: integer('published_revision'),
  publishedBy: integer('published_by').references(() => users.id, { onDelete: 'set null' }),
  publishedAt: timestamp('published_at', { withTimezone: true }),
}, (table) => [unique().on(table.kind, table.key, table.locale)]);

export const builderRevisions = pgTable('builder_revisions', {
  documentId: integer('document_id').notNull().references(() => builderDocuments.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(),
  title: text('title').notNull(),
  document: jsonb('document').$type<BuilderDocument>().notNull(),
  authorId: integer('author_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.documentId, table.revision] })]);
