const pages = {
  type: 'page', base: '/admin/cms/pages', title: 'Страницы', create: 'Создать страницу',
  search: 'Поиск по страницам', titleInput: 'Заголовок страницы', newLabel: 'Новая страница',
  missing: 'Страница не найдена', all: 'Все страницы', back: '← Страницы',
  empty: 'Страниц пока нет', emptyText: 'На этом языке ещё нет страниц. Создайте первую страницу.',
  filteredText: 'Под этот фильтр и поиск не подходит ни одна страница на выбранном языке.',
  count: ['страница', 'страницы', 'страниц'] as [string, string, string],
};
const posts = {
  type: 'post', base: '/admin/cms/entries', title: 'Записи', create: 'Создать запись',
  search: 'Поиск по записям', titleInput: 'Заголовок записи', newLabel: 'Новая запись',
  missing: 'Запись не найдена', all: 'Все записи', back: '← Записи',
  empty: 'Записей пока нет', emptyText: 'На этом языке ещё нет записей. Создайте первую запись.',
  filteredText: 'Под этот фильтр и поиск не подходит ни одна запись на выбранном языке.',
  count: ['запись', 'записи', 'записей'] as [string, string, string],
};
export function contentSection(pathname: string) {
  return /^\/admin\/cms\/pages(?:\/|$)/.test(pathname) ? pages : posts;
}
