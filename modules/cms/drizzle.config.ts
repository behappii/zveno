import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './modules/cms/src/schema.ts',
  out: './modules/cms/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://zveno:zveno@127.0.0.1:5432/zveno',
  },
});
