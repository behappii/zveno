# Визуальный конструктор страниц Zveno

Конструктор хранит страницы и шаблоны в PostgreSQL. Модуль сайта объявляет
блоки, доступные поля и правила загрузки данных. Тема выводит HTML на сервере.
CMS подключается по желанию.

## Запуск демонстрации

Для [примера с квартирами](../examples/real-estate/README.md) нужны Bun 1.4.4
и отдельная пустая база PostgreSQL 17. Из корня репозитория выполните команды,
подставив адрес этой базы.

```sh
bun install --frozen-lockfile
export BUILDER_DATABASE_URL='postgres://user:password@127.0.0.1:5432/zveno_example'
bun examples/real-estate/build.ts
bun examples/real-estate/dev.ts migrate
DATABASE_URL="$BUILDER_DATABASE_URL" bun run cms user create --email admin@example.test --role admin
DATABASE_URL="$BUILDER_DATABASE_URL" bun run cms user create --email editor@example.test --role editor
bun examples/real-estate/dev.ts
```

Команды создания пользователей запрашивают пароль скрытым вводом. Войдите в
[админку](http://127.0.0.1:3100/admin/builder/pages). В новой базе список пуст.
Создайте страницу с адресом `find`, добавьте «Заголовок» и «Каталог квартир».
Редактор может сохранять черновики. Публиковать может администратор.
После публикации откройте [страницу](http://127.0.0.1:3100/pages/ru/find).
Для `/properties/sea` отдельно создайте и опубликуйте шаблон «Квартира».

## Как подключить собственный модуль

Создайте файл `modules/notes/index.ts`. Пример даёт один обычный блок
и один блок, который работает только в шаблоне заметки.

```ts
import { fileURLToPath } from 'node:url';
import { defineModule, type BuilderBlock } from '../../packages/module-kit/src/index.ts';
import { defineBlock } from '../../packages/block-kit/src/define.ts';

const note = defineBlock<BuilderBlock>({
  name: 'note', label: 'Заметка', category: 'Заметки', version: 1,
  fields: [{ type: 'textarea', name: 'text', label: 'Текст', maxLength: 2000 }],
});
const body = defineBlock<BuilderBlock>({
  name: 'body', label: 'Текст из модуля', category: 'Заметки', version: 1,
  target: 'notes/detail', fields: [],
  async load({ record }) {
    return { text: record?.text };
  },
});

const component = fileURLToPath(new URL('./Note.svelte', import.meta.url));
export const notes = defineModule({
  name: 'notes', version: '1.0.0',
  blocks: { note: component, body: component },
  builder: {
    blocks: [note, body],
    targets: [{
      name: 'detail', label: 'Заметка', path: '/notes/:slug',
      async samples() { return [{ slug: 'first', label: 'Первая заметка' }]; },
      async resolve({ slug }) {
        return slug === 'first' ? { text: 'Текст первой заметки' } : null;
      },
    }],
  },
});
```

Рядом создайте `modules/notes/Note.svelte`. Svelte экранирует пользовательский текст.

```svelte
<script lang="ts">
  let { props, data }: { props: { text?: string }; data?: { text?: string } } = $props();
</script>

<p>{data?.text ?? props.text ?? 'Заметка'}</p>
```

В [конфигурации примера](../examples/real-estate/site.config.ts) добавьте
`import { notes } from '../../modules/notes/index.ts';` и укажите
`modules: withBuilder([realEstate, notes])`. Пересоберите пример, повторите
миграции и перезапустите сервер. Создайте шаблон «Заметка», добавьте «Текст из
модуля» и опубликуйте. Откройте `/notes/first`. Блок «Заметка» можно вставить
и на обычную страницу. Для замены компонента темой создайте
`blocks/notes/body.svelte` в её каталоге и пересоберите тему.

В основном проекте список модулей находится в [site.config.ts](../site.config.ts).
Импортируйте `withBuilder` из `./modules/builder/src/index.ts`, оберните им
список модулей сайта и выполните миграции и сборку из
[быстрого старта](../README.ru.md#быстрый-старт). Для уже установленной темы
проверьте, что активная версия собрана с тем же набором модулей и шаблоном
`builder/page`.

Для Docker размещайте код стороннего модуля в `modules/`. При сборке
содержимое этого каталога попадает в рабочий образ. Храните секреты и
пользовательские загрузки отдельно от исходного кода. Сборка также включает
пример `examples/real-estate/`. Состав сайта по-прежнему задаёт `site.config.ts`.

## Данные и маршруты

- Ключ блока состоит из имени модуля и локального имени, например `notes/body`.
  Изменяя формат настроек, поднимите `version` и задайте миграции старых версий.
  Если поставщик отключён, конструктор сохраняет неизвестные блоки. Подключите
  прежний модуль с подходящей версией и пересоберите тему и админку, чтобы
  восстановить редактирование. Сами документы при отключении не удаляются.
- `load` получает настройки `props`, локаль `locale` и параметры `query`.
  Поле `record` доступно только блокам с подходящим `target`. Сервер вызывает
  `resolve` один раз для объекта при каждом показе. Предпросмотр тоже проверяет
  объект. Возвращайте только публичные данные. Для скрытого объекта верните
  `null`, чтобы посетитель получил 404. Список `samples` должен содержать только
  доступные объекты. Выбранный пример не записывается в шаблон.
- Маршрут цели содержит один фиксированный сегмент и `:slug`. Первым символом
  сегмента должна быть строчная латинская буква, дальше допустимы также цифры
  и дефис. Зарезервированы `pages`, `api`, `admin`, `themes`, `media`, локали
  и префиксы, заявленные модулями через `builder.reservesPath`. Для дополнительного
  языка путь получает префикс локали, например `/en/notes/first`. Опубликуйте
  отдельный шаблон для этого языка. Повторно регистрировать маршрут в модуле
  не нужно.
- Фильтру и каталогу задайте одинаковую группу, например `rent`. При
  `queryKeys: ['city', 'page']` адрес `?rent.city=sea&rent.page=2` даёт
  загрузчику `{ city: 'sea', page: '2' }`. Проверяйте значения в модуле.
  При отсутствии группы используются `city` и `page`. Компонент получает
  `navigation.prefix`, `navigation.preserved` для переноса параметров других
  групп и `navigation.preview` для отключения формы на холсте. См.
  [фильтр](../examples/real-estate/blocks/Filter.svelte) и
  [каталог](../examples/real-estate/blocks/Catalog.svelte).
- Доступны поля `text`, `textarea`, `url`, `boolean`, `select`, `image`,
  `group` и `richText`. Для `richText` укажите серверную схему, например
  `richTextSchema` из [Block Kit](../packages/block-kit/src/rich-text.ts).
  Изображения задаются через `mediaId`. Медиатека учитывает и черновик, и
  опубликованную редакцию.

## Совместимость с CMS

При `modules: withBuilder([createCmsModule()])` откройте «Страницы» или
«Записи» в CMS. Сохраните черновик и нажмите «Визуальный редактор».
Оба режима работают с одним списком блоков. Для настройки категорий и тегов,
переводов, истории правок и SEO вернитесь к форме CMS. Правами и публикацией
управляет CMS. Смена режима или сохранение начинают новую
локальную историю отмены. Совместимы плоские блоки CMS с компонентом. Для
вложенной компоновки и стилей создайте страницу конструктора. Если передать
в `createCmsModule` параметр `entryExtension`, он заменит встроенное расширение
и будет использовать свой редактор.

[Сценарий приёмки](page-builder-acceptance.ru.md)
