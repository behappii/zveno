import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const siteUsers = pgTable('site_users', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  email: text('email').notNull().unique('site_users_email_key'),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const siteUserSessions = pgTable('site_user_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => siteUsers.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => [
  index('site_user_sessions_expires_at_idx').on(table.expiresAt),
]);
