import { access, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extractThemeArchive } from '../packages/kernel/src/themes/archive.ts';
import { resolve } from 'node:path';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';

const root = process.cwd();
const theme = await loadTheme('default', '1.0.0');
const files = [
  resolve(root, 'themes/default/1.0.0/theme.json'),
  resolve(root, 'themes/default/1.0.0/server/index.js'),
  resolve(root, 'themes/default/1.0.0/assets/theme.css'),
  resolve(root, 'themes/default/1.0.0/assets/zveno-logo.svg'),
  resolve(root, 'themes/default/1.0.0/assets/zveno-mark.svg'),
];

for (const file of files) await access(file);
const server = await readFile(files[1], 'utf8');
const css = await readFile(files[2], 'utf8');
if (!server.includes('svelte') || !css.includes('#2F5BEA')) {
  throw new Error('Theme bundle does not contain the expected renderer or styles');
}

const builderOnly = !theme.manifest.templates.includes('cms/page') && theme.manifest.templates.includes('builder/page');
const rendered = await theme.render(builderOnly ? 'builder/page' : 'cms/page', {
  builderPage: builderOnly ? { title: '<Проверка>', roots: [{ type: 'unknown', props: {} }] } : undefined,
  entry: builderOnly ? null : {
    id: 1,
    type: 'page',
    locale: 'ru',
    translationGroup: '00000000-0000-4000-8000-000000000001',
    slug: 'home',
    status: 'published',
    title: '<Проверка>',
    data: { subtitle: 'Safe text' },
    blocks: [{ type: 'unknown', version: 1, props: {} }],
  },
  site: { name: 'Zveno', locales: ['ru', 'en'], defaultLocale: 'ru' },
  settings: {},
  locale: 'ru',
  assetBase: theme.assetBase,
  translations: [],
});

if (!rendered.head.includes('&lt;Проверка>')
  || !rendered.body.includes(builderOnly ? 'builder/page' : 'theme/cms/page')
  || !rendered.body.includes('Неподдерживаемый блок: unknown')) {
  throw new Error('Theme escaping or fallback block check failed');
}

const archive = resolve(root, 'dist/default-1.0.0.zip');
await access(archive);
const temporary = await mkdtemp(resolve(tmpdir(), 'zveno-theme-check-'));
try {
  await extractThemeArchive(await readFile(archive), resolve(temporary, 'theme'));
  await access(resolve(temporary, 'theme/assets/theme.css'));
} finally { await rm(temporary, { recursive: true, force: true }); }

console.log(`Theme check passed for ${theme.name}@${theme.version}.`);
