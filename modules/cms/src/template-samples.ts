import type { ContentEntry, TemplateSample } from '@zveno/module-kit';
import { getBlockVersions, type BlockRegistry } from './blocks/registry.ts';
import { postTypes } from './content-types.ts';
import { blogArchivePerPage } from './public/blog.ts';
import type { SiteValues } from './site/types.ts';
import type { ContentFieldType, ContentTypeDefinition } from './types.ts';

function sampleProps(locale: string, entry: ContentEntry | null = null) {
  const russian = locale.startsWith('ru');
  const settings: SiteValues = {
    'site.name': russian ? 'Пример сайта' : 'Sample site',
    'site.tagline': russian ? 'Сайт на Zveno' : 'A site built with Zveno',
    'site.description': russian ? 'Пример описания сайта.' : 'A sample description of the site.',
    'site.contactEmail': '',
  };
  const home = { label: russian ? 'Главная' : 'Home', href: '/' };
  return { entry, settings, menus: { header: [home], footer: [{ ...home }] } };
}

function sampleEntry(definition: ContentTypeDefinition, locale: string): ContentEntry {
  const russian = locale.startsWith('ru');
  const fieldValues: Record<ContentFieldType, string | number | boolean> = {
    text: russian ? 'Пример текста' : 'Sample text',
    textarea: russian ? 'Пример описания материала.' : 'A sample description of the entry.',
    slug: 'sample',
    number: 1,
    boolean: true,
  };
  const data = Object.fromEntries(definition.fields.flatMap(field => {
    const cover = definition.name === 'post' && field.name === 'imageMediaId';
    if (cover && !field.required) return [];
    return [[field.name, cover ? 1 : fieldValues[field.type]]];
  }));
  return {
    id: 1,
    type: definition.name,
    locale,
    translationGroup: '00000000-0000-4000-8000-000000000001',
    slug: 'sample-entry',
    status: 'published',
    title: russian ? 'Пример материала' : 'Sample entry',
    data,
    blocks: [],
    publishedAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

export function createCmsTemplateSamples(types: readonly ContentTypeDefinition[], blocks: BlockRegistry) {
  const pages = types.filter(({ name }) => name !== 'post');
  // The post template still belongs to the required set on sites without posts.
  const post = types.find(({ name }) => name === 'post') ?? postTypes[0];
  const entryProps = (definition: ContentTypeDefinition, locale: string) => ({
    ...sampleProps(locale, sampleEntry(definition, locale)),
    blockVersions: getBlockVersions(blocks),
  });
  return {
    page({ locale }) {
      const samples = pages.map(definition => entryProps(definition, locale));
      return samples.length === 1 ? samples[0] : samples;
    },
    post: ({ locale }) => entryProps(post, locale),
    archive({ archiveMode, locale }) {
      const entry = sampleEntry(post, locale);
      entry.data.availableLocales = [locale.toUpperCase()];
      if (archiveMode === 'full') {
        return [{ ...sampleProps(locale), entries: [entry] }, { ...sampleProps(locale), entries: [] }];
      }

      const { id, type, translationGroup, slug, title, data, publishedAt } = entry;
      const item = { id, type, locale, translationGroup, slug, title, data, publishedAt };
      const pagination = { page: 1, perPage: blogArchivePerPage, pages: 1 };
      return [
        { ...sampleProps(locale), archive: { items: [item], pagination: { ...pagination, total: 1 } } },
        { ...sampleProps(locale), archive: { items: [], pagination: { ...pagination, total: 0 } } },
      ];
    },
    '404': ({ locale }) => sampleProps(locale),
  } satisfies Record<string, TemplateSample>;
}
