# Сайт на Zveno

[English](site-readme.md) · **Русский**

## Быстрый старт

Укажите название сайта и подключённые модули в [site.config.ts](../../site.config.ts),
языки в [site.locales.ts](../../site.locales.ts). Страницы, записи, категории и
теги описаны в [конфигурации CMS](../../modules/cms/src/config.ts).

### Локальная разработка

Установите Bun 1.5.0 и Docker Compose с поддержкой `--wait`. Для изоляции
loopback используйте Docker Engine 28 или новее. Выполните команды из корня сайта.

```bash
bun install --frozen-lockfile
bun run dev
```

На чистой копии `dev` создаёт закрытый `.env` с отдельными секретами
PostgreSQL, демовхода и подписанных запросов. Затем команда собирает
ресурсы, запускает локальную PostgreSQL 17, применяет миграции, добавляет
демоданные и запускает сервер. Откройте `http://127.0.0.1:3000/admin` и
войдите как `admin@zveno.local` с паролем `DEV_SEED_PASSWORD` из `.env`.
Переменные, заданные в оболочке, имеют приоритет над `.env`.

Для локальной PostgreSQL выберите локальный сокет Docker. При удалённом
контексте команда остановится до запуска Compose. После изменения исходников
Default запустите `bun run dev` заново. Если совпадают версия и схема настроек, сервер
использует свежую сборку из `dist`, сохраняя установленную копию. Явная
настройка `BUILTIN_THEME_DIR` отключает эту подстановку.

При повторном запуске сохраняйте проект Compose и `.env`. Команда берёт
пароль и порт из существующего локального `DATABASE_URL`. Если также
заданы `POSTGRES_PASSWORD` или `POSTGRES_PORT`, их значения должны
совпадать с URL. Для второй копии задайте отдельные `COMPOSE_PROJECT_NAME`,
`POSTGRES_PORT` и HTTP-порт `PORT`. При смене порта в существующей копии
обновите и `DATABASE_URL`.

### Существующая база для разработки

Укажите отдельную тестовую базу в `DEV_DATABASE_URL` и запустите
`bun run dev --external-db`. Для загрузки демоданных добавьте `--seed`.
Команда применяет миграции к выбранной базе и запускается без Compose.
Если заданы оба URL, обычный `bun run dev` использует локальную настройку
из `DATABASE_URL`.

### Ручная настройка

Для сайта с отдельно управляемой PostgreSQL 17 создайте `.env` из примера
и задайте `DATABASE_URL`. Для запуска за прокси задайте публичный адрес
`PUBLIC_ORIGIN`. Затем соберите ресурсы и запустите сайт.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Выполните следующие команды после настройки `.env`.

```bash
bun run cms theme build --install
bun run admin:build
bun run islands:build
bun run cms migrate
bun run cms user create --email admin@example.com --role admin
bun run start
```

Введите пароль администратора в скрытом приглашении. По умолчанию
панель доступна на `http://127.0.0.1:3000/admin`. Создайте и опубликуйте
материалы через CMS. Готовность сервера и подключённые модули можно
проверить на `/api/health`.

Для сборки ZIP второй темы используйте
`bun run cms theme build ./packages/theme-plain`. Архив появится в
`dist/plain-0.2.0.zip`. Установка на диск выполняется с флагом
`--install` и использует каталог `themes` или путь из `THEMES_DIR`.

Для уже установленной темы используйте ZIP. Флаг `--install` копирует
файлы на диск без обновления реестра. Темы без `archiveMode` или со значением
`full` сохраняют полный архив. Default 1.1.1 и Plain 0.2.0 показывают по 20 записей на страницу.
Перед заменой сохраните прежний ZIP и проверьте новую версию на тестовом
сайте. Установка одноимённой активной темы сразу меняет сайт.
См. [обновление и откат](../../docs/THEME_AUTHORING.ru.md#постраничный-архив-журнала).

Для установки на Linux с Docker Compose, HTTPS и S3 см.
[руководство по развёртыванию](../../docs/DEPLOYMENT.ru.md).

Экспорт и восстановление на чистой установке описаны в
[инструкции по переносу сайта](../../docs/SITE_TRANSFER.ru.md).

### Ручной запуск локальной PostgreSQL через Compose

Для ручной настройки через Compose сгенерируйте пароль командой
`openssl rand -hex 32` и запишите его в `POSTGRES_PASSWORD` в `.env`.
Адрес `DATABASE_URL` из `.env.example` использует этот пароль и
`POSTGRES_PORT`, по умолчанию 5432. Порт базы опубликован на IPv4
loopback. Для изоляции loopback используйте Docker Engine 28 или новее.
[Публикация портов в Docker](https://docs.docker.com/engine/network/port-publishing/)

```bash
docker compose --env-file .env config --quiet
docker compose --env-file .env up -d --wait postgres
```

Для существующего тома сохраните имя проекта и действующий пароль базы.
Для ручных команд выше укажите этот пароль в `POSTGRES_PASSWORD`.
Образ применяет значение при инициализации пустого тома. Чтобы сменить
пароль на действующем томе, откройте
`docker compose --env-file .env exec postgres psql -U zveno -d zveno`,
выполните `\password zveno` и дважды введите новый пароль. Выйдите
командой `\q`, обновите `POSTGRES_PASSWORD` и `DATABASE_URL` в `.env`
и перезапустите Zveno.

## Визуальный редактор

Подключение блоков и шаблонов описано в [руководстве по конструктору](../../docs/page-builder.ru.md).

## Дополнительные типы материалов

В [site.config.ts](../../site.config.ts) расширьте стандартную конфигурацию CMS
и укажите полученный модуль в `modules: [cms]`. Так можно добавить товары,
сохранив страницы и блог.

```ts
import { createCmsModule, defineType, editorial } from '@zveno/cms';

const product = defineType({
  name: 'product', label: 'Товары', path: '/products/:slug', fields: [],
});
const cms = createCmsModule({
  entryExtension: { ...editorial, contentTypes: [...editorial.contentTypes, product] },
});
```

Для товара с адресом `camera` получатся `/products/camera` и, при таком же
адресе перевода, `/en/products/camera`. Страница `/camera` и запись
`/blog/camera` сохранят свои адреса. Раздел «Товары» появится в панели по
адресу `/admin/cms/content/product`. На сайте товар использует шаблон
`cms/page`. Страницу списка `/products` можно создать отдельно.

Без `path` CMS берёт имя типа, в примере получится `/product/:slug`.
Допускается один фиксированный сегмент из строчных латинских букв, цифр
и дефисов с буквой в начале. Двухбуквенные коды, локали и служебные пути
зарезервированы. Модули объявляют свои префиксы в `publicPrefixes`, например
`['shop']`. Реестр проверяет конфликты до регистрации обработчиков.

Пересоберите панель и тему, выполните `bun run cms migrate` и перезапустите
сайт. Для ранее опубликованных материалов см.
[порядок обновления](../../docs/DEPLOYMENT.ru.md#обновление-маршрутов-дополнительных-типов).

## Лицензии

Copyright (c) 2026 Stepan Boyarkin

Исходный код [Zveno](https://github.com/behappii/zveno)
распространяется по [Mozilla Public License 2.0](../../LICENSE).
Права на название и логотипы описаны в [TRADEMARKS.md](../../TRADEMARKS.ru.md).
Условия сторонних компонентов приведены в [THIRD_PARTY_NOTICES](../../THIRD_PARTY_NOTICES),
шрифта Onest — в [SIL Open Font License 1.1](../../design/fonts/OFL.txt).

Если вы распространяете сборку с изменениями файлов под MPL-2.0,
предоставьте получателям доступ к соответствующим исходникам этих файлов
и укажите, где их получить. Ссылка на зеркало Zveno ведёт к исходному
проекту и не содержит ваших локальных изменений.
