import { fileURLToPath } from 'node:url';
import { defineModule, type BuilderBlock } from '../../packages/module-kit/src/index.ts';
import { defineBlock } from '../../packages/block-kit/src/define.ts';
import { properties, publicCards, type Property } from './data.ts';

export function createRealEstateModule(source: readonly Property[] = properties) {
  const catalog = defineBlock<BuilderBlock>({
    name: 'catalog', label: 'Каталог квартир', category: 'Недвижимость', version: 1,
    fields: [{
      name: 'limit', label: 'Количество карточек', type: 'select', required: true,
      options: [{ value: '3', label: '3' }, { value: '6', label: '6' }],
    }],
    async load({ props }) {
      return { cards: publicCards(source, props.limit === '6' ? 6 : 3) };
    },
  });
  return defineModule({
    name: 'real-estate', version: '1.0.0',
    blocks: { catalog: fileURLToPath(new URL('./blocks/Catalog.svelte', import.meta.url)) },
    builder: { blocks: [catalog] },
  });
}

export const realEstate = createRealEstateModule();
