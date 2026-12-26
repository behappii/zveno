import { fileURLToPath } from 'node:url';
import { defineModule, type BuilderBlock, type BuilderTarget } from '../../packages/module-kit/src/index.ts';
import { defineBlock } from '../../packages/block-kit/src/define.ts';
import { properties, publicCards, selectedCity, type Property } from './data.ts';
import { registerPropertyPhotos } from './photos.ts';

export function createRealEstateModule(source: readonly Property[] = properties) {
  const property: BuilderTarget = {
    name: 'property', label: 'Квартира', path: '/properties/:slug',
    async samples() {
      return source.filter(item => item.published).map(({ slug, title }) => ({ slug, label: title }));
    },
    async resolve({ slug }) {
      const item = source.find(candidate => candidate.published && candidate.slug === slug);
      if (!item) return null;
      return { title: item.title, price: item.price, photos: item.photos ?? [] };
    },
  };
  const price = defineBlock<BuilderBlock>({
    name: 'price', label: 'Цена', category: 'Недвижимость', version: 1, fields: [],
    target: 'real-estate/property',
    async load({ record }) {
      return { price: record?.price };
    },
  });
  const gallery = defineBlock<BuilderBlock>({
    name: 'gallery', label: 'Галерея', category: 'Недвижимость', version: 1, fields: [],
    target: 'real-estate/property',
    async load({ record }) {
      return { title: record?.title, photos: record?.photos };
    },
  });
  const group = { name: 'group', label: 'Группа фильтра и каталога', type: 'text', maxLength: 32 } as const;
  const queryKeys = ['city', 'page'];
  const filter = defineBlock<BuilderBlock>({
    name: 'filter', label: 'Фильтр по городу', category: 'Недвижимость', version: 1,
    fields: [group], queryKeys,
    async load({ query }) {
      return { city: selectedCity(query.city) };
    },
  });
  const catalog = defineBlock<BuilderBlock>({
    name: 'catalog', label: 'Каталог квартир', category: 'Недвижимость', version: 1,
    queryKeys, fields: [{
      name: 'limit', label: 'Количество карточек', type: 'select', required: true,
      options: [{ value: '3', label: '3' }, { value: '6', label: '6' }],
    }, group, { type: 'boolean', name: 'details', label: 'Ссылки на опубликованный шаблон квартиры' }],
    async load({ props, query }) {
      return publicCards(source, props.limit === '6' ? 6 : 3, query);
    },
  });
  return defineModule({
    name: 'real-estate', version: '1.0.0',
    blocks: {
      catalog: fileURLToPath(new URL('./blocks/Catalog.svelte', import.meta.url)),
      filter: fileURLToPath(new URL('./blocks/Filter.svelte', import.meta.url)),
      gallery: fileURLToPath(new URL('./blocks/Gallery.svelte', import.meta.url)),
      price: fileURLToPath(new URL('./blocks/Price.svelte', import.meta.url)),
    },
    builder: { blocks: [catalog, filter, gallery, price], targets: [property] },
    public(app) {
      registerPropertyPhotos(app);
    },
  });
}

export const realEstate = createRealEstateModule();
