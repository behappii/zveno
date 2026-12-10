import { defaultLocale } from '../../../cms.config.ts';

export const publicFixtures = [{
  type: 'page',
  locale: defaultLocale,
  translationGroup: '00000000-0000-4000-8000-000000000001',
  slug: 'home',
  status: 'published',
  title: 'Сайт на Zveno',
  data: { subtitle: 'Откройте админку, чтобы добавить материалы.' },
  blocks: [{ type: 'rich-text', version: 1, props: { doc: { type: 'doc', content: [] } } }],
}];
