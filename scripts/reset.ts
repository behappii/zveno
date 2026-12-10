import postgres from 'postgres';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';

const sql = postgres(readRuntimeEnv().databaseUrl);
await sql`DROP TABLE IF EXISTS entry_terms, revisions, entries, terms, media, login_attempts, settings, sessions, users, _zveno_migrations CASCADE`;
await sql.end();
console.log('Development database reset.');
