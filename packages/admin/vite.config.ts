import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { siteConfig } from '../../site.config.ts';
import { adminViteConfig } from '@zveno/admin/build';

export default defineConfig(adminViteConfig({
  modules: siteConfig.modules,
  projectRoot: resolve(import.meta.dirname, '../..'),
  outDir: resolve(import.meta.dirname, '../../dist/admin'),
}));
