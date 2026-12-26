import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { siteConfig } from '../../site.config.ts';
import { adminViteConfig } from './src/build/config.ts';

export default defineConfig(adminViteConfig({
  modules: siteConfig.modules,
  outDir: resolve(import.meta.dirname, '../../dist/admin'),
}));
