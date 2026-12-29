# Пакеты расширений Zveno

[English](EXTENSIONS.md) · **Русский**

На этапе X1 можно собрать серверный модуль и проверить ZIP автономно.
Обычный сервер читает `site.config.ts`. Команда сборки не устанавливает
пакет, не применяет SQL и не меняет работающий сайт. Для установки тем
через панель пока используется [прежний формат](THEME_AUTHORING.ru.md).

## Пробная сборка Site Users

Работайте в корне исходного проекта с Bun 1.5.0 после
`bun install --frozen-lockfile`. Команды создают временную пару ключей
для локального примера. Первый ключ нужен только издателю. В рабочем
процессе храните его отдельно от проекта и машины, обслуживающей сайт.

```bash
export KEY_DIR="$(mktemp -d)"
bun --no-env-file -e '
  import { generateKeyPairSync } from "node:crypto";
  import { writeFileSync } from "node:fs";
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(process.env.KEY_DIR + "/sign.pem",
    privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  writeFileSync(process.env.KEY_DIR + "/verify.pem",
    publicKey.export({ type: "spki", format: "pem" }), { flag: "wx" });
'
ZVENO_EXTENSION_SIGNING_KEY_FILE="$KEY_DIR/sign.pem" bun run cms module build modules/site-users
```

Команда создаёт `dist/module-site-users-0.1.0.zip` и печатает SHA-256.
В том же терминале можно проверить архив с открытым ключом.

```bash
bun --no-env-file -e '
  import { readFileSync } from "node:fs";
  import { createPublicKey } from "node:crypto";
  import { verifyExtensionArchive } from "@zveno/extension-kit";
  const publicKey = createPublicKey(readFileSync(process.env.KEY_DIR + "/verify.pem"));
  const bytes = readFileSync("dist/module-site-users-0.1.0.zip");
  const { manifest, sha256 } = await verifyExtensionArchive(bytes, {
    publishers: new Map([["zveno", { publicKey }]]),
  });
  console.log(manifest.name, manifest.version, sha256);
'
```

Имя `zveno` в этом примере связано только с тестовым ключом. Для чужого
архива оператор получает доверенный открытый ключ по отдельному каналу.
В `publishers` отозванный ключ помечают `revoked: true`. Если есть
доверенная запись каталога, дополнительно передайте её SHA-256 всего ZIP
как `expectedSha256`. После проверки удалите временные ключи из `$KEY_DIR`.

## Исходники издателя

- [extension.json](../modules/site-users/extension.json) содержит описание
  выпуска без `files`. Версия должна совпадать с `package.json`.
- [src/extension.ts](../modules/site-users/src/extension.ts) экспортирует
  серверный модуль по умолчанию. Сборка использует Bun и включённые в
  граф локальные файлы TypeScript из `src/`. Общие зависимости поставляет
  хост. Допускаются встроенные модули, `@zveno/db`, `@zveno/design`,
  `@zveno/module-kit`, `@zveno/theme-kit`, `drizzle-orm`, `drizzle-orm/pg-core`
  и `zod`. Сборщик X1 не поддерживает нативные дополнения, динамические
  зависимости и отдельные точки входа панели или SSR.
- SQL перечисляется в `migrations` по возрастанию номера. Для каждого
  языка нужен JSON-объект в `locales/<код>.json`. Статические файлы
  перечисляются в `package.json` в массиве `zveno.extensionAssets`.
  Модули в `modules/` этого проекта используют общие `LICENSE` и
  `THIRD_PARTY_NOTICES`. При сборке вне проекта оба файла нужны в каталоге модуля.
- Site Users поддерживает шаблон темы `site-users/auth` и собственный
  серверный HTML. Ссылка на исходник Svelte остаётся в статической сборке.
  Чтобы проверить миграцию и вход, задайте `TEST_DATABASE_URL` и
  `TEST_DATABASE_URL_SECOND` для двух отдельных тестовых БД PostgreSQL с
  правом создания схем и выполните `bun run test:site-users-db`.

## Формат 1

В корне ZIP лежат `extension.json` в UTF-8 и `extension.sig` с 64 байтами
подписи Ed25519 над точными байтами манифеста. В `files` для каждого
остального файла записаны `path`, `size` в байтах и `sha256` в нижнем
регистре. Оба служебных файла исключены из инвентаря.

`parseExtensionManifest(raw)` проверяет структуру. Обязательны
`formatVersion`, `kind` (`module`, `theme`, `plugin`), `name`, `version`,
`publisher`, `requires`, `dependencies`, `optionalDependencies`,
`capabilities`, `entrypoints`, `locales`, `migrations` и `files`.
В `requires` указывают `core` и `moduleKit`, для панели и SSR отдельно
`admin` и `ssr`. Ключ зависимости имеет вид `kind/name`. Поддерживаются
точные версии SemVer и диапазоны с `^` или `~`. Подбор версий относится к X2.

Для модуля и темы обязателен `server/index.js`. У темы проверяются также
имя, версия и логотипы из `theme.json`. Для декларативного плагина
серверная точка входа необязательна. Проверка не предоставляет запрошенные
возможности и не изолирует доверенный серверный код.

`verifyExtensionArchive` сверяет издателя, подпись, инвентарь и содержимое
в памяти. Она возвращает `manifest`, `files` и `sha256`, не выполняя код.
Формат использует ZIP32 с методами Store или Deflate, без каталогов,
ссылок, шифрования, комментариев, дополнительных полей и дескрипторов
данных. По умолчанию допустимы 50 МиБ ZIP, 200 МиБ после распаковки,
2 000 записей вместе со служебными и по 1 МиБ на каждый манифест.
Имена файлов ограничены 512 символами ASCII и 16 сегментами пути.
