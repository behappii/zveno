import { defineBlock } from './define.ts';
import type { BlockDefinition } from './define.ts';
import type { BlockField } from './fields.ts';

export const cardIcons = [
  { value: 'document', label: 'Документ' },
  { value: 'layers', label: 'Слои' },
  { value: 'globe', label: 'Глобус' },
  { value: 'server', label: 'Сервер' },
  { value: 'bolt', label: 'Молния' },
] as const;

const anchor: BlockField = { name: 'id', label: 'Якорь (id)', type: 'text', maxLength: 60 };

export const cmsBlocks: readonly BlockDefinition[] = [
  defineBlock({
    name: 'hero', label: 'Первый экран', version: 1,
    fields: [
      { name: 'variant', label: 'Вид', type: 'select', options: [{ value: 'home', label: 'Главная' }] },
      { name: 'eyebrow', label: 'Надзаголовок', type: 'text' },
      { name: 'title', label: 'Заголовок', type: 'text' },
      { name: 'text', label: 'Текст', type: 'textarea' },
      { name: 'primaryLabel', label: 'Текст основной кнопки', type: 'text' },
      { name: 'primaryHref', label: 'Адрес основной кнопки', type: 'url' },
      { name: 'secondaryLabel', label: 'Текст второй кнопки', type: 'text' },
      { name: 'secondaryHref', label: 'Адрес второй кнопки', type: 'url' },
    ],
  }),
  defineBlock({
    name: 'cards', label: 'Карточки', version: 1,
    fields: [
      anchor,
      { name: 'eyebrow', label: 'Надзаголовок', type: 'text' },
      { name: 'title', label: 'Заголовок', type: 'text' },
      { name: 'intro', label: 'Вступление', type: 'textarea' },
      { name: 'layout', label: 'Раскладка', type: 'select', options: [{ value: 'roadmap', label: 'План' }] },
      { name: 'inset', label: 'Внутри страницы', type: 'boolean' },
      {
        name: 'items', label: 'Карточки', type: 'group', max: 24, itemLabel: 'Карточка',
        fields: [
          { name: 'icon', label: 'Иконка', type: 'select', options: cardIcons },
          { name: 'label', label: 'Метка', type: 'text' },
          { name: 'title', label: 'Заголовок', type: 'text' },
          { name: 'text', label: 'Текст', type: 'textarea' },
          { name: 'code', label: 'Код', type: 'textarea' },
          { name: 'dark', label: 'Тёмная карточка', type: 'boolean' },
        ],
      },
    ],
  }),
  defineBlock({
    name: 'cta', label: 'Призыв', version: 1,
    fields: [
      { name: 'variant', label: 'Вид', type: 'select', options: [
        { value: 'dark', label: 'Тёмная полоса' },
        { value: 'panel', label: 'Панель' },
        { value: 'panel-dark', label: 'Тёмная панель' },
      ] },
      { name: 'title', label: 'Заголовок', type: 'text' },
      { name: 'text', label: 'Текст', type: 'textarea' },
      { name: 'label', label: 'Текст кнопки', type: 'text' },
      { name: 'href', label: 'Адрес кнопки', type: 'url' },
      { name: 'secondaryLabel', label: 'Текст второй кнопки', type: 'text' },
      { name: 'secondaryHref', label: 'Адрес второй кнопки', type: 'url' },
    ],
  }),
  defineBlock({
    name: 'code', label: 'Код', version: 1,
    fields: [{ name: 'code', label: 'Код', type: 'textarea' }],
  }),
  defineBlock({
    name: 'image', label: 'Изображение', version: 2,
    // Поля версии 1 — подмножество версии 2.
    migrations: { 1: (props) => props },
    fields: [
      { name: 'image', label: 'Картинка', type: 'image' },
      { name: 'src', label: 'Внешний адрес картинки', type: 'url' },
      { name: 'alt', label: 'Описание внешней картинки (alt)', type: 'text' },
      { name: 'caption', label: 'Подпись', type: 'text' },
      { name: 'placeholder', label: 'Текст заглушки', type: 'text' },
    ],
  }),
  defineBlock({
    name: 'rich-text', label: 'Текст', version: 1,
    fields: [
      { name: 'heading', label: 'Заголовок раздела', type: 'text' },
      { name: 'doc', label: 'Текст', type: 'richText' },
      { name: 'text', label: 'Простой текст', type: 'textarea' },
    ],
  }),
];
