import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  unique,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('admin'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  roleAtLogin: text('role_at_login'),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const settings = pgTable('settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull(),
  locale: text('locale').notNull().default(''),
  value: jsonb('value').notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('settings_key_locale_idx').on(table.key, table.locale),
]);

export const loginAttempts = pgTable('login_attempts', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  email: text('email').notNull(),
  ip: text('ip').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('login_attempts_pair_idx').on(table.email, table.ip, table.createdAt),
  index('login_attempts_ip_idx').on(table.ip, table.createdAt),
]);

export const media = pgTable('media', {
  id: serial('id').primaryKey(),
  deleting: boolean('deleting').notNull().default(false),
  key: text('key').notNull().unique(),
  originalName: text('original_name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  alt: jsonb('alt').notNull().default({}),
  variants: jsonb('variants').notNull().default([]),
  uploadedBy: integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('media_created_at_idx').on(table.createdAt.desc(), table.id.desc()),
]);

export const themes = pgTable('themes', {
  name: text('name').primaryKey(),
  version: text('version').notNull(),
  manifest: jsonb('manifest').notNull(),
  installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const requestRateLimits = pgTable('request_rate_limits', {
  scope: text('scope').notNull(),
  key: text('key').notNull(),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  hits: integer('hits').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => [
  unique('request_rate_limits_scope_key_window_unique').on(table.scope, table.key, table.windowStart),
  index('request_rate_limits_expires_at_idx').on(table.expiresAt),
  check('request_rate_limits_hits_check', sql`${table.hits} > 0`),
]);

export const schema = {
  requestRateLimits,
  themes,
  users,
  sessions,
  settings,
  loginAttempts,
  media,
};
