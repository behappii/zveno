# Сайт Zveno без модулей

[English](empty-readme.md) · **Русский**

Для разработки установите Bun 1.5.0 и Docker Compose. Из каталога сайта выполните

```sh
bun install --frozen-lockfile
bun run dev
```

Откройте `http://127.0.0.1:3000/admin`. Войдите как `admin@zveno.local`
с паролем из `DEV_SEED_PASSWORD` в созданном файле `.env`. Сохраните этот
файл и том PostgreSQL. Перед перезапуском нажмите `Ctrl+C`.

Для разработки доверенного модуля в соседней папке выполните
`bun run cms module link ../notes`. Отключите его по имени из
`extension.json` командой `bun run cms module unlink notes`.
Список ссылок в `.zveno/modules.json` действует только в Dev.

В панели доступны медиатека и настройки сайта. Пока в `site.config.ts`
нет публичных модулей, тема не требуется, а корневой адрес возвращает
404. Маршрут `/api/health` показывает состояние процесса, `/api/ready`
проверяет готовность к обслуживанию. Языки задаются в `site.locales.ts`.

Для проверки кода и сборки выполните `bun run check`. Для установки
в контейнере см. [развёртывание](../../docs/DEPLOYMENT.ru.md).
