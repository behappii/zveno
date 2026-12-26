# Квартиры у моря

Самостоятельный пример конструктора с модулем недвижимости. Сайт собирается без CMS.
Запускайте команды из корня Zveno. Понадобятся Bun 1.4.4 и отдельная пустая база
PostgreSQL 17. Подставьте адрес этой базы вместо примера.

```sh
bun install --frozen-lockfile
export BUILDER_DATABASE_URL='postgres://user:password@127.0.0.1:5432/zveno_example'
bun examples/real-estate/build.ts
bun examples/real-estate/dev.ts migrate
DATABASE_URL="$BUILDER_DATABASE_URL" bun run cms user create --email admin@example.test --role admin
DATABASE_URL="$BUILDER_DATABASE_URL" bun run cms user create --email editor@example.test --role editor
bun examples/real-estate/dev.ts
```

Задайте пароли по запросу. Откройте [админку](http://127.0.0.1:3100/admin).
Для смены порта задайте `BUILDER_PORT` и откройте тот же адрес с новым портом.
Редактор сохраняет черновики, администратор может их публиковать.

Конфигурация находится в [site.config.ts](site.config.ts), регистрация блоков
в [index.ts](index.ts), тестовые данные в [data.ts](data.ts).
Сборка создаёт админку и обе темы в `dist/examples/real-estate/`.
После изменения компонентов пересоберите пример и перезапустите сервер.
Для повторного запуска с той же базой создавать пользователей заново не нужно.

## Фотографии

Демонстрационные интерьеры взяты с Pexels — [квартира у моря](https://www.pexels.com/photo/1571460/) и [студия у парка](https://www.pexels.com/photo/1643383/). Для фотографий действует [лицензия Pexels](https://www.pexels.com/license/). В примере они раздаются локально, браузер посетителя не обращается к Pexels.
