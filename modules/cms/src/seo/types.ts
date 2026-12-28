import { z } from 'zod';
import type { ContentEntry } from '../../../../packages/theme-kit/src/index.ts';

export const seoSchema = z.object({
  noindex: z.boolean({ error: 'Укажите, нужно ли запретить индексацию.' }).default(false),
  title: z.string({ error: 'Введите заголовок для поиска.' }).trim()
    .max(300, 'Заголовок для поиска должен содержать не более 300 символов.').optional(),
  description: z.string({ error: 'Введите описание для поиска.' }).trim()
    .max(500, 'Описание для поиска должно содержать не более 500 символов.').optional(),
  imageMediaId: z.number({ error: 'Выберите картинку из медиатеки.' })
    .int('Выберите картинку из медиатеки.').positive('Выберите картинку из медиатеки.')
    .max(2147483647, 'Выберите картинку из медиатеки.').optional(),
}).strict();

export const basicSeoWriteSchema = seoSchema.pick({ title: true, description: true })
  .transform((value) => ({ ...value, noindex: false }));

export type SeoFields = z.infer<typeof seoSchema>;
export type PublishedSeoEntry = ContentEntry & { seo: SeoFields; publishedRevisionAt: Date };
export type SitemapRange = { locale: string; firstId: number; lastId: number };
export type SitemapEntry = Pick<PublishedSeoEntry, 'id' | 'type' | 'locale' | 'slug' | 'translationGroup' | 'publishedRevisionAt'>;
export type RssEntry = Pick<PublishedSeoEntry, 'id' | 'type' | 'locale' | 'slug' | 'title'> & {
  publishedAt: Date | null;
  excerpt: string;
};
export type SitemapItem = {
  loc: string;
  lastmod: string;
  alternates: readonly { locale: string; href: string }[];
};
export type RssChannel = {
  title: string;
  description: string;
  link: string;
  locale: string;
  items: readonly { title: string; link: string; guid: string; pubDate?: string; description: string }[];
};
