import { adminEntryBase } from '../../src/paths.ts';

const pages = {
  type: 'page', base: adminEntryBase('page'), title: 'Страницы', create: 'Создать страницу',
  search: 'Поиск по страницам', titleInput: 'Заголовок страницы', newLabel: 'Новая страница',
  missing: 'Страница не найдена', all: 'Все страницы', back: '← Страницы',
  empty: 'Страниц пока нет', emptyText: 'На этом языке ещё нет страниц. Создайте первую страницу.',
  filteredText: 'Под этот фильтр и поиск не подходит ни одна страница на выбранном языке.',
  editorTab: 'Страница', settings: 'Настройки страницы', loadError: 'Не удалось загрузить страницу.',
  count: ['страница', 'страницы', 'страниц'] as [string, string, string],
};
const posts = {
  type: 'post', base: adminEntryBase('post'), title: 'Записи', create: 'Создать запись',
  search: 'Поиск по записям', titleInput: 'Заголовок записи', newLabel: 'Новая запись',
  missing: 'Запись не найдена', all: 'Все записи', back: '← Записи',
  empty: 'Записей пока нет', emptyText: 'На этом языке ещё нет записей. Создайте первую запись.',
  filteredText: 'Под этот фильтр и поиск не подходит ни одна запись на выбранном языке.',
  editorTab: 'Запись', settings: 'Настройки записи', loadError: 'Не удалось загрузить запись.',
  count: ['запись', 'записи', 'записей'] as [string, string, string],
};

export function contentSection(pathname: string, types?: readonly { name: string; label: string }[]) {
  if (pathname === pages.base || pathname.startsWith(`${pages.base}/`)) return pages;
  const type = /^\/admin\/cms\/content\/([a-z][a-z0-9-]*)(?:\/|$)/.exec(pathname)?.[1];
  if (!type) return posts;
  const label = types?.find((item) => item.name === type)?.label;
  const title = label ?? 'Материалы';
  return {
    type, base: adminEntryBase(type), title, create: 'Создать материал',
    search: 'Поиск по материалам', titleInput: 'Заголовок материала', newLabel: 'Новый материал',
    missing: 'Материал не найден', all: 'Все материалы', back: `← ${title}`,
    empty: 'Материалов пока нет', emptyText: 'На этом языке ещё нет материалов. Создайте первый материал.',
    filteredText: 'Под этот фильтр и поиск не подходит ни один материал на выбранном языке.',
    editorTab: label ?? 'Материал', settings: 'Настройки материала', loadError: 'Не удалось загрузить материал.',
    count: ['материал', 'материала', 'материалов'] as [string, string, string],
  };
}
