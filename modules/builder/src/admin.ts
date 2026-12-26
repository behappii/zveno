import { fileURLToPath } from 'node:url';
import type { AdminDefinition } from '../../../packages/module-kit/src/index.ts';

export const builderAdmin: AdminDefinition = {
  group: { label: 'Конструктор' },
  menu: [{ label: 'Страницы', path: 'pages', permission: 'builder.edit' }],
  pages: [
    { path: 'pages', component: fileURLToPath(new URL('../admin/Pages.svelte', import.meta.url)) },
    { path: 'pages/:id', component: fileURLToPath(new URL('../admin/EditorPage.svelte', import.meta.url)), standalone: true },
  ],
};
