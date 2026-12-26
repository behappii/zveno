import { fileURLToPath } from 'node:url';
import { defineBlock } from '../../../packages/block-kit/src/define.ts';
import type { BuilderBlock } from '../../../packages/module-kit/src/index.ts';

export const builderBlocks = [
  defineBlock<BuilderBlock>({
    name: 'heading',
    label: 'Заголовок',
    category: 'Основные',
    version: 1,
    fields: [{ type: 'text', name: 'text', label: 'Текст заголовка', maxLength: 300 }],
  }),
  defineBlock<BuilderBlock>({
    name: 'text',
    label: 'Текст',
    category: 'Основные',
    version: 1,
    fields: [{ type: 'textarea', name: 'text', label: 'Текст' }],
  }),
  defineBlock<BuilderBlock>({
    name: 'button',
    label: 'Кнопка',
    category: 'Основные',
    version: 1,
    fields: [
      { type: 'text', name: 'label', label: 'Подпись', maxLength: 120 },
      { type: 'url', name: 'href', label: 'Адрес ссылки' },
    ],
  }),
] satisfies readonly BuilderBlock[];

export const builderComponents = {
  heading: fileURLToPath(new URL('../blocks/Heading.svelte', import.meta.url)),
  text: fileURLToPath(new URL('../blocks/Text.svelte', import.meta.url)),
  button: fileURLToPath(new URL('../blocks/Button.svelte', import.meta.url)),
};
