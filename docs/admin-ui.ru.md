# Компоненты админки для модулей Zveno

Панели, подсказки и меню доступны через [UI Kit](../packages/admin/src/kit/index.ts).
Внутри они используют [Bits UI](https://bits-ui.com/docs/introduction). Модулю
достаточно Svelte 5 и API Zveno. Для обычных кнопок, ссылок, полей и списков
используйте HTML и [классы дизайн-системы](DESIGN.ru.md).

## Как выбрать компонент

| Задача | Компонент | Параметры |
| --- | --- | --- |
| Показать форму, ссылку или настройки рядом с кнопкой | `Popover` | `label`, `bind:open`, `children`, необязательный `onopen` |
| Подписать кнопку с иконкой | `Tooltip` | `text`, фрагмент `trigger(props)`, необязательный `onclick` |
| Выбрать команду для записи | `DropdownMenu` | `label`, `items` |
| Показать те же команды в точке вызова | `ContextMenu` | `target`, `items`, `onclose`, необязательный `label` |

## Пример модуля

В файле `modules/notes/admin/NoteActions.svelte` можно добавить меню заметки
и панель с её адресом. Компонент получает команды от владельца записи.

```svelte
<script lang="ts">
  import { DropdownMenu, Popover, type MenuAction } from '../../../packages/admin/src/kit/index.ts';

  let { id, busy, oncopy }: {
    id: number;
    busy: boolean;
    oncopy: (id: number) => void;
  } = $props();

  let open = $state(false);
  function actionsFor(noteId: number): MenuAction[] {
    return [{
      id: 'copy',
      label: 'Дублировать',
      disabled: busy,
      run: () => { if (!busy && id === noteId) oncopy(noteId); },
    }];
  }
</script>

<DropdownMenu label="Действия заметки" items={actionsFor(id)} />
<Popover label="Адрес" bind:open>
  <a class="zv-link" href={`/notes/${id}`}>Открыть заметку</a>
</Popover>
```

У команды есть стабильный `id`, подпись `label`, признак недоступности
`disabled` и обработчик `run()`. Проверяйте целевой объект и доступность
команды при выполнении. На сервере проверяйте права на сам объект.
[Пример в конструкторе](../packages/admin/src/kit/builder/block-actions.ts)
защищает от действия над устаревшим выбором.

## Фокус и размещение

- `Popover` сохраняет содержимое смонтированным, пока панель закрыта. Это позволяет
  [шаблону](../modules/builder/admin/Samples.svelte) получить данные ещё до первого
  раскрытия. Для загрузки при открытии передавайте `onopen`.
- Для `Tooltip` передайте атрибуты через `{...props}` единственной кнопке.
  Сохраните `aria-label` у иконки и уберите дублирующий `title`.
  Объедините соседние подсказки в `TooltipProvider`, чтобы при переходе
  от клавиатуры к мыши отображалась только одна подпись.
  [Пример с историей изменений](../packages/admin/src/kit/builder/ViewControls.svelte).
- Для `ContextMenu` задайте `target` типа `ContextTarget` с полями `{ id, x, y }`.
  Для заметки укажите `label="Действия заметки"`, чтобы скринридер озвучил
  назначение меню. По умолчанию используется подпись «Действия блока».
  Передавайте координаты окна редактора в CSS-пикселях. В `onclose` сбросьте
  цель в `null`. При нажатии Escape обработчик получает `true`. Верните фокус
  исходному элементу, если он ещё существует. При смене документа закройте меню.
  Предоставьте доступ к этим же действиям с клавиатуры и через видимую кнопку.
- Для модального редактора проверяйте, что меню находится в активном
  `<dialog>`. Escape должен закрывать верхний элемент и возвращать фокус.
  Сохраняйте CSP админки. Подключайте стили из CSS и токенов проекта.

## Проверка

```sh
bun tests/browser/admin-ui.ts
bun scripts/measure-admin.ts
bun test --isolate --timeout 120000 tests/builder-install.test.ts
bun run check
```

Браузерные проверки используют Chromium из Playwright или путь из
`CHROMIUM_PATH`. Фикстура запускает админку на локальном порту с тестовыми
ответами API. Замер сборки выводит байты JS и CSS для начальной загрузки и
всех файлов, включая редактор. Сценарии для ручной проверки приведены в
[инструкции приёмки](page-builder-acceptance.ru.md).
