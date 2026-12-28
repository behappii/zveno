# Зависимости исходной установки Zveno

Срез коммита `bf0c5ad` для [N1](2026-12-28-zveno-architecture.md#n1-зафиксировать-исходное-поведение).
Пути и импорты ниже относятся к этому коммиту. Изменение границы Site Users
описано в конце документа.

Чтобы повторить инвентаризацию, прочитайте дерево коммита напрямую. Команды
разделяют ссылки на исходники, декларации сборки, ресурсы и миграции.

```bash
git ls-tree -r --name-only bf0c5ad -- scripts packages modules examples
git show bf0c5ad:site.config.ts bf0c5ad:cms.config.ts bf0c5ad:Dockerfile
git show bf0c5ad:package.json bf0c5ad:bun.lock bf0c5ad:scripts/create-site.ts
git grep -n -E '(^|[[:space:]])(import|export)[[:space:]]|import\(' bf0c5ad -- scripts packages modules examples
git grep -n -E 'new URL\(|\.svelte|\.css|\.woff2|\.sql|extraAssets|templateAssets' bf0c5ad -- scripts packages modules examples
```

В таблицах пакетов `db`, `module-kit`, `admin`, `kernel`, `block-kit`,
`theme-kit`, `theme-default` и `theme-plain` обозначают каталоги в `packages/`.
`cms`, `builder` и `site-users` находятся в `modules/`. Смешанные импорты
значений и типов отнесены к исполняемому коду.

## Исполняемый код между пакетами

| Потребитель | Зависимости и точки входа |
| --- | --- |
| `site.config.ts` | `db/src/core-migrations.ts`, `module-kit/src/index.ts`, `cms/src/index.ts` и локали из `cms.config.ts`. Массив содержит один `createCmsModule()`. |
| `cms.config.ts` | `cms/src/config.ts` поставляет типы контента, таксономии, функции схем и валидации демоданных. Корневой файл задаёт `ru` и `en` и вычисляет `contentSchemas` и `entrySeedSchema`. |
| `kernel` | `db/src/index.ts` для БД и общих таблиц. `module-kit/src/{index,registry,islands,logging}.ts` для реестра, `ApiError`, прав и журналов. `theme-kit/src/{manifest,islands}.ts` для схемы темы и манифеста islands. Темы импортируются динамически из установленного `server/index.js` через `theme-loader.ts`. Прямого импорта CMS из ядра в этом срезе нет. |
| `db`, `module-kit` | Межпакетные связи через типы. Объекты Drizzle и `postgres` исполняются в `db`. |
| `block-kit` | `module-kit/src/{index,logging}.ts` для логирования блоков и `theme-kit/src/index.ts` для проверки и рендера контента. |
| `theme-kit` | `block-kit/src/layout.ts` в `BuilderTree.svelte`. Вместе с рендером в `block-kit` получается связь между пакетами в обе стороны. |
| `admin` | `block-kit/src/{layout,rich-text-tree}.ts` для конструктора и редактора, `theme-kit/src/source-notice.ts` для сборки. Запасная точка входа `admin/vite.config.ts` читает корневую `site.config.ts`. |
| `cms` | `db/src/{index,schema}.ts` для общих таблиц. `module-kit/src/{index,logging}.ts`, `theme-kit/src/{index,head}.ts`. `block-kit/src/` для каталога и реестра блоков, схем полей, изображений, дерева форматированного текста и безопасных URL. `kernel/src/settings/{service,store-postgres}.ts` используются при чтении настроек для публичного рендера. Редакторы используют `admin/src/kit/`, его редактор текста, поля блоков и команды конструктора. `public-fixtures.ts` получает основную локаль из корневого `cms.config.ts`. |
| `builder` | `db/src/schema.ts` для `users`. `module-kit/src/index.ts` предоставляет `defineModule`, контракты и ошибку API. `block-kit/src/{catalog,define,document,images}.ts`, `theme-kit/src/index.ts` и `admin/src/{lib/api,kit/}` дают операции с документом, рендер и редактор. `withBuilder()` вызывает `builder.activate` модулей через контракт, собирает их блоки и цели. |
| `site-users` | `module-kit/src/index.ts` для `defineModule` и `ApiError`, `module-kit/src/logging.ts` для `requestLogFields`. `db/src/users.ts` для `normalizeEmail` в `http.ts` и `service.ts`. `theme-kit/src/index.ts` для HTML в `public.ts` и `public-view.ts`. Модуль получает БД и операции с учётными данными через `ModuleContext` и создаёт `PostgresSiteUsersStore`. |
| `theme-default` и `theme-plain` | SSR импортирует `theme-kit/src/index` и виртуальный реестр сайта. У Plain `scripts/verify.mjs` загружает собранный `dist/themes/plain/0.1.0/server/index.js` и использует Playwright. Связи с модулями через Svelte и файлы описаны ниже. |
| `examples/real-estate` | `site.config.ts` собирает Builder и `realEstate` через `withBuilder()`, миграции ядра и `defineSiteConfig`. Модуль использует `defineBlock`, `defineModule` и `theme-kit/src/index.ts`. `dev.ts` динамически читает конфигурацию примера и через `db`, `kernel` и `ModuleRegistry` применяет миграции и запускает приложение. `build.ts` использует `scripts/lib/build-site-assets.ts`. |

Корневая композиция загружает CMS транзитивно при чтении `site.config.ts`.
Конфигурация примера описывает самостоятельный состав Builder и `realEstate`.
Site Users доступен как отдельный модуль и отсутствует в обоих составах.

## Импорты типов

| Потребитель | Типы из соседних пакетов |
| --- | --- |
| `site-users` | `Database` из `db/src/index.ts` в `index.ts` и `store-postgres.ts`. `ModuleContext` из `module-kit/src/index.ts` в `http.ts` и `routes.ts`. `ModuleContext`, `PublicModuleContext` и `RenderResult` также встречаются в смешанных импортах. |
| `cms`, `builder` | `Database`, контракты модулей, блоков, документов и тем из исходников `db`, `module-kit`, `block-kit`, `theme-kit`. Обе админки импортируют типы полей или представлений конструктора из `admin/src/kit/`. CMS также использует тип `MigrationDatabase` из `db/src/migrate.ts` в задачах заполнения данных. |
| `kernel`, `db` | Ядро импортирует `Database`, `ModuleContext`, `SiteConfig` и контракты рендера, настроек и темы из `db`, `module-kit`, `theme-kit`. `db` импортирует `Migration` и `Role` из `module-kit/src/index.ts`. |
| `module-kit`, `block-kit`, `theme-kit` | `module-kit/src/builder.ts` импортирует типы документа и полей из `block-kit/src/types.ts`. `block-kit` импортирует контракты блоков из `module-kit` и рендера из `theme-kit`. `theme-kit` импортирует типы раскладки из `block-kit/src/layout.ts`. |
| `admin`, темы, пример | `admin` импортирует типы документа, каталога и раскладки из `block-kit/src/` и определения модулей из `module-kit`. Темы и `real-estate` импортируют типы подготовленных данных из `theme-kit/src/index.ts`. |
| `scripts` | Тип модуля и роли из `module-kit`, `Database` из `db`, `AdminBuildModule` из `admin/src/build/registry-source.ts`. |

В исходниках общие внешние типы также поступают из Fastify,
`fastify-type-provider-zod`, Svelte, Vite, Drizzle, Zod и Tiptap в составе
их импортов. Такие ссылки важны для проверки типов за пределами workspace.

## Шаблоны, компоненты и сборочные пути

| Владелец | Что использует сборка |
| --- | --- |
| CMS | `modules/cms/src/index.ts` объявляет шесть Svelte-блоков `hero`, `rich-text`, `image`, `cta`, `cards`, `code` и обязательные шаблоны `page`, `post`, `archive`, `404`. `contact`, `search`, `taxonomy` объявлены как необязательные. Точки входа админки находятся в `src/index.ts` и `src/editorial.ts`. Страницы используют Svelte-компоненты оболочки из `admin/src/kit/`. Шаблоны и блоки используют `Blocks`, `Picture` и `RichText` из `theme-kit`. |
| Builder | `src/admin.ts` указывает на `admin/{Pages,EditorPage}.svelte`, `src/blocks.ts` на `blocks/{Layout,Heading,Text,Button}.svelte`, `src/index.ts` на `templates/Page.svelte`. Шаблон использует `theme-kit/src/BuilderTree.svelte`, редактор берёт `Workspace.svelte` и `ViewControls.svelte` из Admin. |
| Site Users | `src/index.ts` объявляет `optionalTemplates.auth` как абсолютный путь к `templates/VisitorAuth.svelte` в том же модуле. На запросе `public.ts` проверяет поддержку `site-users/auth` у темы и использует свой HTML при его отсутствии. |
| Default и Plain | `src/server.ts` входит в Vite SSR, а `templates/` и `blocks/` дают переопределения реестра. Обе темы напрямую импортируют `modules/cms/templates/Contact.svelte` из собственного `templates/cms/contact.svelte` и пользуются компонентами Theme Kit. |
| Real Estate | Четыре компонента `Catalog`, `Filter`, `Gallery`, `Price` лежат в `examples/real-estate/blocks/` и объявлены в `examples/real-estate/index.ts`. Сборка использует тему Default и Plain и выпускает отдельную админку примера. |

`admin/src/build/registry-source.ts` генерирует импорты по абсолютным
`admin.pages[].component` для `virtual:zveno-admin`. `theme-kit/src/build.ts`
читает `templates`, `optionalTemplates` и `blocks` зарегистрированных модулей,
ищет переопределения в каталоге темы и генерирует `virtual:zveno-registry`.
Эти зависимости возникают при сборке, включая пути из `new URL(…, import.meta.url)`.
Для islands `scripts/build-islands.ts` читает абсолютные пути из `module.islands`,
подключает `theme-kit/src/hydrate-island.ts` и создаёт манифест ресурсов.
Штатная конфигурация CMS не объявляет islands.

## Ресурсы и выходы сборки

- `admin/src/main.ts` импортирует `design/system/{tokens,zveno}.css`,
  `design/fonts.css` и `admin.css`. Оболочка использует SVG-иконки и варианты
  знака из `design/`. CMS использует также `zveno-logo.svg` и `zveno-mark.svg`.
- Резервный рендер CMS обслуживает `/cms-assets/*` из списка в
  `modules/cms/src/public/fallback.ts`. В нём общие токены, CSS, шрифты
  Onest, `block-kit/src/canvas.css`, собственные `contact.css`, `search.css`
  и `fallback.css`. Site Users обслуживает `/site-users-assets/*` по аналогичному
  списку своего `public.ts`, в который входят токены, `zveno.css`, `fonts.css`,
  файлы Onest и `templates/auth.css`. Эти источники нужны серверу во время запроса.
- Темы хранят `theme.json`, `src/server.ts` и собственные `assets/`.
  `scripts/lib/build-site-assets.ts` читает `zveno.extraAssets` и
  `zveno.templateAssets` из `package.json` темы и копирует исходники от корня
  проекта. Для обеих тем это лицензии, уведомления и токены, для Default
  также шрифты Onest и логотипы. При наличии шаблонов `cms/search`,
  `cms/taxonomy`, `builder/page` добавляются стили из соответствующих модулей
  и `block-kit/src/canvas.css`. ZIP и каталог содержат `theme.json`,
  `server/index.js` и `assets/`.
- Пример Real Estate читает `images/{sea,park}.jpg` относительно
  `photos.ts` при запросе `/real-estate/images/*.jpg`. Его сборки находятся
  в `dist/examples/real-estate/`, общий вывод ядра использует `dist/admin`,
  `dist/islands` и выбранный путь темы.
- `scripts/lib/site-transfer/site.ts` читает `bun.lock`, `site.config.ts`,
  `cms.config.ts` и SQL-файлы зарегистрированных миграций, чтобы вычислить
  `buildId`. Изменение любого из этих файлов меняет совместимость переноса.

## SQL и порядок запуска миграций

| Источник | Набор и зависимости |
| --- | --- |
| `packages/db/src/core-migrations.ts` | Семь SQL-файлов `packages/db/migrations/0000_core.sql` … `0006_session_role.sql` с ID `core-0000-base` … `core-0006-session-role`. Включают базовые таблицы, административные сессии, медиа, темы и лимиты. |
| `modules/cms/src/index.ts` | Десять файлов `modules/cms/migrations/0000_content.sql` … `0009_public_queries.sql`. Схема записей и ревизий ссылается на общую `users`. `0004_localized_settings.sql` оставляет заполнение данных для отдельной операции над существующей таблицей `settings`. |
| `modules/builder/src/schema.ts` | `builder-0000-documents` читает `modules/builder/migrations/0000_documents.sql`. `published_by` и `author_id` ссылаются на `users`. |
| `modules/site-users/src/index.ts` | `site-users-0000` читает `modules/site-users/migrations/0000_site_users.sql`. `site_user_sessions.user_id` ссылается на `site_users.id`. Схема посетителей самостоятельна по отношению к административным `users` и `sessions`. |

`runMigrations` из `db/src/migrate.ts` берёт блокировку схемы, читает SQL по
`Migration.path` и записывает применённые ID в `_zveno_migrations`.
`scripts/migrate.ts`, `scripts/dev.ts` и `examples/real-estate/dev.ts` ставят
core перед миграциями активных модулей. `scripts/migrate.ts` отдельно
импортирует и вызывает `cms/src/search/backfill.ts` и
`cms/src/site/backfill.ts`, если в составе есть CMS. В режиме развёртывания
тот же скрипт выдаёт права роли приложения и исключает журнал миграций.
`scripts/deploy-roles.sql` относится к подготовке ролей PostgreSQL.
Конфигурации Drizzle Kit для `db`, CMS и Site Users указывают на их
исходники схем и каталоги SQL.

## Скрипты и CLI

| Точка входа | Зависимости помимо Node/Bun |
| --- | --- |
| `scripts/server.ts`, `scripts/dev.ts` | Сервер размещает конфигурацию сайта в `kernel.createApp`, подготавливает тему через `kernel/src/themes/bootstrap.ts`. Dev зависит от Docker Compose, списка SQL, `scripts/seed.ts` и процесса сервера. Корневая команда `dev` на `bf0c5ad` сначала строит тему, Admin и islands. |
| `scripts/build-{admin,theme,islands}.ts`, `scripts/check-theme.ts` | Состав модулей из корневой конфигурации, Vite/Svelte, прямые точки входа из `admin`, `theme-kit` и `module-kit`. Проверка тем использует загрузчик и распаковщик ядра. `scripts/measure-admin.ts` также строит состав из CMS, Builder и Real Estate. |
| `scripts/seed.ts`, `scripts/lib/seed-*.ts`, `scripts/lib/benchmark-load.mjs` | `cms.config.ts`, CMS fixtures, схема, пути, блокировка записи и создание ревизий. Общие настройки и учётные записи приходят из `db`, операции с паролями из ядра. `scripts/measure-bun.mjs` динамически подключает benchmark-загрузчик для сравнения под нагрузкой. |
| `scripts/user.ts`, `scripts/media-rekey.ts`, `scripts/purge-submissions.ts`, `scripts/reset.ts` | Операции с общими пользователями, паролями, хранилищем и медиа используют `db` и `kernel`. Очистка обращений напрямую импортирует правила хранения и PostgreSQL store CMS. Reset работает со схемой разработки через `postgres`. |
| `scripts/site-transfer.ts`, `scripts/lib/site-transfer/` | Конфигурации сайта и CMS, описания схемы и модулей, файлы и SQL, хранилища и реестр тем. На этапе переноса нужны CLI PostgreSQL для дампа и восстановления. |
| `scripts/cms.mjs` | Корневые `bin.cms` и `scripts.cms` ведут сюда. После проверки команды скрипт динамически импортирует `create-site.ts`, `migrate.ts`, `build-theme.ts`, `user.ts` или `site-transfer.ts`. |
| `scripts/create-site.ts` | CLI создаёт исходный проект по файловому шаблону. Копирует корневые конфигурации, `.env`-примеры, Compose/Docker, Bun и TypeScript/Svelte файлы, `package.json`, `bun.lock`, документы и лицензии. Копирует `design/`, `examples/`, `scripts/`, `tests/`, `types/`, `modules/`, `packages/`, формирует README из `scripts/templates/`. Каталоги установки и сгенерированные файлы исключаются, в результате появляются пустые `themes/` и `uploads/`. Требование скрипта к соседним путям совпадает с формой исходного workspace. |

## Манифесты, lockfile и Docker

- Корень использует Bun 1.5.0 и регистрирует `packages/*` и `modules/*`.
  Все 11 workspace-пакетов приватные. Их манифесты на `bf0c5ad`
  не объявляют собственных `dependencies`. `bun.lock` формата 2 хранит имена
  пакетов и узлы `@zveno/*@workspace:…`. Внешние зависимости перечислены
  у корневого проекта. В исходниках межпакетные импорты идут по относительным
  путям и используют установку зависимостей в общем дереве.
- Публичный `.` объявлен у Builder, CMS, Site Users, Block Kit, DB, Kernel,
  Module Kit и Theme Kit. Дополнительные экспорты есть у CMS (`./config`,
  `./schema`), Site Users (`./schema`), DB (`./schema`, `./migrate`) и
  Theme Kit (`./Picture.svelte`). Манифесты Admin, Default и Plain не задают
  `exports`. Прямой доступ в `src` шире объявленного API.
- Исполняемые внешние зависимости установлены в корне. Fastify и его
  адаптеры обслуживают HTTP и WebSocket, Drizzle и `postgres` обеспечивают
  доступ к БД, Zod проверяет входные данные. Ядро также использует SDK S3,
  Argon2, Sharp, XML-парсер и ZIP-reader `yauzl`. CMS и Admin используют
  Tiptap, CMS и Theme Kit используют `parse5`. `devDependencies` включают
  TypeScript, Vite, Svelte, `svelte-check`, Bits UI, Drizzle Kit и Playwright.
- `Dockerfile` копирует все `packages/` и `modules/` в слой workspace с
  `package.json`, `bun.lock`, `bunfig.toml`, устанавливает их на Bun 1.5.0.
  Сборочный слой добавляет конфигурации, `scripts/`, `design/`, Real Estate
  и лицензии, компилирует Default, Admin и islands. Слой `production-deps`
  использует тот же lockfile с `--production`.
- Runtime берёт `node_modules`, исходные `db`, `block-kit`, `kernel`,
  `module-kit`, `theme-kit`, все `modules/`, конфигурации и выбранные
  исходники скриптов, `design` CSS и шрифты, Real Estate, готовые `dist/admin`,
  `dist/islands`, `builtin/default`. Точка входа — `bun scripts/server.ts`.
  `THEMES_DIR` и `UPLOADS_DIR` вынесены под `/data`. Слой `transfer` копирует
  `/app` и Bun в образ PostgreSQL 17 с его инструментами и запускает
  `scripts/cms.mjs`. `create-site.ts` и сборщик темы доступны в исходной
  поставке, но их нет среди скриптов, копируемых в runtime-образ.

## Проверка границы Site Users в N1

В `bf0c5ad` Site Users обращается напрямую к исходникам Module Kit шесть раз.
`http.ts` и `routes.ts` импортируют только типы. `index.ts`, `service.ts` и
`public.ts` используют значения `defineModule`, `ApiError` и `requestLogFields`.
В N1 эти обращения переведены на `@zveno/module-kit` и добавлена зависимость
`workspace:*`. `requestLogFields` уже экспортировалась публичной точкой входа.
В образе runtime каталог модулей теперь берётся из слоя `production-deps`
вместе с локальными ссылками на зависимости пакетов. Слой transfer наследует
этот каталог. Остальные связи из таблиц описывают работу для последующих этапов.

```bash
bun install --frozen-lockfile
bun test --isolate tests/package-boundaries.test.ts
```

Проверка показывает равенство конструктора `ApiError` из Site Users и места,
откуда его получает обработчик ядра. Запуск Fastify с тестовыми хранилищами
проверяет готовность, список модулей, публичную и API-страницы посетителя
и вход администратора с модулем и без него. Для этих сценариев запросы
к PostgreSQL не нужны.

## Границы пакетов после N2

Сайт, CLI, пример Real Estate, сервер, админка и модули теперь обращаются
к другим пакетам через явные `exports`. Прямые импорты внутри пакета остаются
относительными. Для разработки Bun связывает зависимости по `workspace:*`.
Версии CMS и Site Users в манифестах совпадают с версиями модулей `0.1.0`,
у Builder это `1.0.0`. Пакеты остаются приватными.

| Владелец | Что получает потребитель |
| --- | --- |
| `@zveno/module-kit` | Контракты модулей и полей блока, единый конструктор `ApiError`, реестр, проверка объявлений islands и журналирование. |
| `@zveno/block-kit` | Каталог, проверка блоков, правила URL, данные изображений, CSS рабочего поля. Типы полей доступны и по прежним именам. |
| `@zveno/theme-kit` | Компоненты, рендер, манифест и отдельные точки сборки. `ImageData`, `safeUrl` и `isSafeMailto` доступны через прежний интерфейс. |
| `@zveno/db`, `@zveno/kernel` | Схема и миграции ядра, запуск сервера, настройки, хранилища и операции CLI. Миграции модулей по-прежнему поставляются с модулями. |
| `@zveno/admin`, `@zveno/design` | Компоненты админки и конфигурация Vite, локальные шрифты, стили и графика. Внешняя сборка берёт лицензии и уведомления из корня проекта. Его можно передать в `adminViteConfig` через `projectRoot`. |
| `@zveno/cms`, `@zveno/builder`, `@zveno/site-users` | Модули с SQL, шаблонами и ресурсами. Для замеров CMS выделена точка `@zveno/cms/benchmark`. |

Публичные описания полей вынесены в Module Kit, а общие для блоков и тем
правила URL и тип данных изображения находятся в Block Kit. Поэтому Module Kit
устанавливается независимо от Block Kit, а Block Kit независимо от Theme Kit.
Сборка тем по-прежнему принимает пути от корня сайта. Для стилей шаблонов
CMS и Builder обе темы используют экспорты пакетов. Тема, исходники сайта
и архивы модулей пока обновляются через сборку. На этапе N3 обе темы перешли
на объявленный модулем шаблон `cms/contact`. Сборщик сопоставляет
[короткие ключи блоков](../../THEME_AUTHORING.ru.md#имена-блоков-и-совместимость)
с компонентами по декларации владельца.

В Docker сборка админки выполняется с полным набором зависимостей.
При установке для сервера исключён workspace админки. Образ получает
готовые ресурсы, исходники рабочих пакетов и их ссылки из `production-deps`.
Для проверки TypeScript вне репозитория установите `svelte` как
`devDependency`. В интерфейсе темы используется тип `Snippet`, к которому
обращаются и серверные потребители. Выполнение сервера после сборки
обходится без Svelte, Vite и Bits UI.

Для обновления исходной установки выполните `bun install --frozen-lockfile`
и пересоберите ресурсы. Изменения `bun.lock` и `site.config.ts` влияют на
`buildId`. Архив переноса v1 восстанавливайте на той сборке, где он создан,
по [инструкции переноса](../../SITE_TRANSFER.ru.md#подготовка-переноса).

Проверки из корня проекта на Bun 1.5.0 выполняются отдельно.

```bash
bun test --isolate tests/package-boundaries.test.ts tests/builder-install.test.ts
bun run packages:check
bun run check
```

[Проверка границ](../../../tests/package-boundaries.test.ts) разбирает
TS, JS, Svelte, HTML и CSS, проверяет манифесты, файловые ссылки и циклы.
[Отдельная установка](../../../scripts/check-packages.ts) собирает локальные
архивы через `bun pm pack`, устанавливает их вне workspace, проверяет типы,
единственность `ApiError`, доступность SQL и компонентов, собирает админку
и запрашивает её файлы через Fastify. Для стартовой выборки CMS используется
пустой результат. Работу с PostgreSQL проверяет отдельный набор тестов.
