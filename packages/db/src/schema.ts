import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  foreignKey,
  unique,
  index,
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
  ownerEpoch: uuid('owner_epoch'),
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

export const extensionPublishers = pgTable('extension_publishers', {
  packageKey: text('package_key').primaryKey(),
  publisher: text('publisher').notNull(),
}, (table) => [
  check('extension_publishers_package_key_check', sql`${table.packageKey} ~ '^(module|plugin|theme)/[a-z][a-z0-9-]{0,63}$'`),
  check('extension_publishers_publisher_check', sql`${table.publisher} ~ '^[a-z][a-z0-9-]{0,63}$'`),
]);

export const extensionVersions = pgTable('extension_versions', {
  packageKey: text('package_key').notNull(),
  version: text('version').notNull(),
  publisher: text('publisher').notNull(),
  sha256: text('sha256').notNull(),
  manifest: jsonb('manifest').notNull(),
}, (table) => [
  primaryKey({ columns: [table.packageKey, table.version] }),
  check('extension_versions_package_key_check', sql`${table.packageKey} ~ '^(module|plugin|theme)/[a-z][a-z0-9-]{0,63}$'`),
  check('extension_versions_publisher_check', sql`${table.publisher} ~ '^[a-z][a-z0-9-]{0,63}$'`),
  check('extension_versions_sha256_check', sql`${table.sha256} ~ '^[a-f0-9]{64}$'`),
  check('extension_versions_manifest_check', sql`jsonb_typeof(${table.manifest}) = 'object'`),
]);

export const extensionGenerations = pgTable('extension_generations', {
  id: uuid('id').defaultRandom().primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const extensionPackages = pgTable('extension_packages', {
  generationId: uuid('generation_id').notNull().references(() => extensionGenerations.id),
  packageKey: text('package_key').notNull(),
  version: text('version').notNull(),
  source: text('source').notNull(),
  enabled: boolean('enabled').notNull(),
  grants: jsonb('grants').$type<readonly string[]>().notNull(),
  position: integer('position').notNull(),
}, (table) => [
  primaryKey({ columns: [table.generationId, table.packageKey] }),
  unique().on(table.generationId, table.position),
  foreignKey({
    columns: [table.packageKey, table.version],
    foreignColumns: [extensionVersions.packageKey, extensionVersions.version],
  }),
  check('extension_packages_grants_check', sql`jsonb_typeof(${table.grants}) = 'array'`),
  check('extension_packages_position_check', sql`${table.position} >= 0`),
]);

export const extensionActive = pgTable('extension_active', {
  singleton: boolean('singleton').default(true).primaryKey(),
  generationId: uuid('generation_id').notNull().references(() => extensionGenerations.id),
  previousGeneration: uuid('previous_generation').references(() => extensionGenerations.id),
}, (table) => [
  check('extension_active_singleton_check', sql`${table.singleton}`),
]);

export const extensionOperations = pgTable('extension_operations', {
  id: uuid('id').defaultRandom().primaryKey(),
  planId: uuid('plan_id').unique(),
  stage: text('stage').notNull(),
  actorId: text('actor_id').notNull(),
  previousGeneration: uuid('previous_generation').references(() => extensionGenerations.id),
  targetGeneration: uuid('target_generation').references(() => extensionGenerations.id),
  planDigest: text('plan_digest').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  backupRef: text('backup_ref'),
  confirmedGrants: boolean('confirmed_grants'),
  result: jsonb('result'),
}, (table) => [
  check('extension_operations_plan_digest_check', sql`${table.planDigest} ~ '^[a-f0-9]{64}$'`),
]);

export const extensionRequests = pgTable('extension_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  planId: uuid('plan_id'),
  actorId: text('actor_id'),
  packageKey: text('package_key'),
  version: text('version'),
  action: text('action'),
  siteId: uuid('site_id'),
  ownerId: integer('owner_id'),
  ownerEpoch: uuid('owner_epoch'),
  sessionId: uuid('session_id'),
  command: jsonb('command'),
  queueNumber: bigint('queue_number', { mode: 'bigint' }).generatedAlwaysAsIdentity(),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
}, (table) => [
  check('extension_requests_package_key_check', sql`${table.packageKey} ~ '^(module|plugin|theme)/[a-z][a-z0-9-]{0,63}$'`),
  check('extension_requests_action_check', sql`${table.action} IN ('install', 'update', 'enable', 'disable', 'remove', 'purge', 'rollback')`),
]);

export const schema = {
  extensionPublishers,
  extensionVersions,
  extensionGenerations,
  extensionPackages,
  extensionActive,
  extensionOperations,
  extensionRequests,
  requestRateLimits,
  themes,
  users,
  sessions,
  settings,
  loginAttempts,
  media,
};
