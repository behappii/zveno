# Сайт на Zveno

[English](site-readme.md) · **Русский**

## Быстрый старт

Установите Bun 1.5.0 и подготовьте отдельную базу PostgreSQL 17 для этого
сайта. Укажите название и подключённые модули в [site.config.ts](../../site.config.ts),
языки в [cms.config.ts](../../cms.config.ts). Страницы, записи, категории и
теги описаны в [конфигурации CMS](../../modules/cms/src/config.ts).

В корне сайта установите зависимости и создайте файл окружения.

```bash
bun install --frozen-lockfile
cp .env.example .env
```

Укажите в `.env` адрес существующей базы в `DATABASE_URL`. Для локального
Compose с Docker Engine 28 или новее задайте в `POSTGRES_PASSWORD` пароль,
сгенерированный командой `openssl rand -hex 32`. Адрес `DATABASE_URL` из
примера использует этот пароль и `POSTGRES_PORT`. Запустите PostgreSQL на
loopback командой `docker compose --env-file .env up -d --wait postgres`.
[Публикация портов в Docker](https://docs.docker.com/engine/network/port-publishing/)

Для существующего тома Compose сохраните прежние проект и том. Чтобы
сменить пароль, откройте `docker compose --env-file .env exec postgres psql -U zveno -d zveno`,
выполните `\password zveno` и дважды введите пароль из `.env`. Выйдите
командой `\q`, обновите `DATABASE_URL` и перезапустите сайт.

Для запуска за прокси задайте публичный адрес `PUBLIC_ORIGIN`. Затем
соберите ресурсы и запустите сайт.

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
[руководство по развёртыванию](../../docs/DEPLOYMENT.ru.md).

Экспорт и восстановление на чистой установке описаны в
[инструкции по переносу сайта](../../docs/SITE_TRANSFER.ru.md).

## Визуальный редактор

Подключение блоков и шаблонов описано в [руководстве по конструктору](../../docs/page-builder.ru.md).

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
