# Zveno

[English](README.md) · **Русский**

Zveno — модульная система управления контентом на TypeScript, Bun и
PostgreSQL. Редакторы работают со страницами и медиатекой в панели
управления. Разработчики определяют типы материалов, локали и состав
модулей в конфигурации сайта.

В поставку входят серверное ядро, модуль CMS, панель управления на Svelte
и две темы, Default и Plain. Сервер формирует HTML страниц. Для
интерактивных компонентов можно подключать клиентский JavaScript отдельно.

[Исходный код на GitHub](https://github.com/behappii/zveno) ·
[Развёртывание](docs/DEPLOYMENT.ru.md) ·
[Создание темы](docs/THEME_AUTHORING.ru.md) ·
[Визуальный конструктор страниц](docs/page-builder.ru.md) ·
[Перенос сайта](docs/SITE_TRANSFER.ru.md)

GitHub служит публичным зеркалом основного репозитория в Gitea.
Для запуска сайта доступ к Gitea не требуется.

## Быстрый старт

Скачайте исходники или клонируйте публичное зеркало.

```bash
git clone https://github.com/behappii/zveno.git
cd zveno
```

Установите Bun 1.4.4 и подготовьте отдельную базу PostgreSQL 17 для этого
сайта. Укажите название и подключённые модули в [site.config.ts](site.config.ts),
локали и типы контента в [cms.config.ts](cms.config.ts).

В корне сайта установите зависимости и создайте файл окружения.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Укажите в `.env` адрес базы `DATABASE_URL`. Для запуска за прокси задайте
публичный адрес `PUBLIC_ORIGIN`. Затем соберите ресурсы и запустите сайт.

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
`dist/plain-0.1.0.zip`. Установка на диск выполняется с флагом
`--install` и использует каталог `themes` или путь из `THEMES_DIR`.

Для установки на Linux с Docker Compose, HTTPS и S3 см.
[руководство по развёртыванию](docs/DEPLOYMENT.ru.md).

Экспорт и восстановление на чистой установке описаны в
[инструкции по переносу сайта](docs/SITE_TRANSFER.ru.md).

Чтобы создать отдельный сайт из этого шаблона, выполните
`bun run cms create-site /путь/к/сайту`.

Руководство по созданию темы — в [документации тем](docs/THEME_AUTHORING.ru.md).
Поиск доступен по адресу `/search`.

## Проверка проекта

Команда `bun run check` проверяет типы и исходный код, собирает обе темы,
панель управления и клиентские компоненты, затем запускает тесты.
Интеграционные проверки PostgreSQL и S3 требуют отдельных тестовых ресурсов.
Для них предусмотрены команды `bun run test:auth-db`, `bun run test:media-db`
и `bun run test:s3`.

## Контактная форма

Опубликуйте страницу с политикой обработки данных и подготовьте текст
согласия для неё. Передайте фактический текст и локальный адрес
опубликованной политики в настройки CMS в `site.config.ts`.

```ts
createCmsModule({
  contact: {
    enabled: true,
    consent: {
      [defaultLocale]: { text: consentText, privacyUrl: publishedPrivacyPath },
    },
  },
})
```

Задайте `consentText` и `publishedPrivacyPath` в конфигурации сайта. Для
`REQUEST_TOKEN_SECRET` в окружении установки сгенерируйте отдельное
значение командой `openssl rand -hex 32`. Перезапустите сайт и откройте
`/contact`. Отправленные обращения доступны администратору в разделе
«Обращения».

## Лицензии

Copyright (c) 2026 Stepan Boyarkin

Исходный код [Zveno](https://github.com/behappii/zveno)
распространяется по [Mozilla Public License 2.0](LICENSE).
Права на название и логотипы описаны в [TRADEMARKS.ru.md](TRADEMARKS.ru.md).
Условия сторонних компонентов приведены в [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES),
шрифта Onest — в [SIL Open Font License 1.1](design/fonts/OFL.txt).

Если вы распространяете сборку с изменениями файлов под MPL-2.0,
предоставьте получателям доступ к соответствующим исходникам этих файлов
и укажите, где их получить. Ссылка на зеркало Zveno ведёт к исходному
проекту и не содержит ваших локальных изменений.
