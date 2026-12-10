import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './modules/site-users/src/schema.ts',
  out: './modules/site-users/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://zveno:zveno@127.0.0.1:5432/zveno',
  },
});
