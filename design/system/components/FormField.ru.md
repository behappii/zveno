# FormField

[English](FormField.md) · **Русский**

Поля админки: подпись над полем, поле 44px, крупное поле заголовка, чекбокс и выбор файла.

- `zv-field` — `<label>` колонкой, зазор 6px, подпись 13/500 `ink-3`. Внутри `zv-input`: 44px, padding 0 12px (селект 0 10px), рамка `line-control`, радиус 8px, 15/400 `ink`.
- Заголовок записи — `zv-input--title`: 60px, радиус 12px, 28/600.
- Чекбокс `zv-check`: 20px, `accent-color: blue`, строка 44px, зазор 12px.
- Выбор из медиатеки `zv-pick`: пунктир `line-dashed`, фон `bg-soft`.
- Подпись говорит, что ввести, человеческими словами: «Описание для незрячих (alt)», «Адрес», «Шрифт заголовков».

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack" style="gap:14px;max-width:560px">
<input class="zv-input zv-input--title" type="text" aria-label="Заголовок записи" value="Запуск Zveno 0.1">
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px"><label class="zv-field">Адрес<input class="zv-input" type="text" value="/news/zapusk-zveno-0-1"></label>
<label class="zv-field">Тип<select class="zv-input"><option>Новость</option><option>Статья</option></select></label></div>
<label class="zv-check"><input type="checkbox" checked> Проверить статью о модулях</label>
<div class="zv-field">Логотип сайта<button class="zv-pick" type="button">Выбрать из медиатеки</button></div>
</div>
```
