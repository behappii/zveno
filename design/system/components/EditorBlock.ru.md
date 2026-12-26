# EditorBlock

[English](EditorBlock.md) · **Русский**

Блок в редакторе записи: шапка с типом и кнопками порядка, поля или текст внутри; внизу — «+ Добавить блок».

- `zv-block`: `bg`, рамка `line`, радиус 12px. Выбранный — `zv-block--selected`, рамка 2px `blue`.
- Шапка: padding 6px 8px 6px 16px, линия `line-faint`; чип типа (Hero `--blue`, Текст `--violet`, Изображение `--cyan`) и подпись 13px `ink-3`; справа три `zv-icon-btn` 44px с иконками 18px: выше, ниже, удалить — у каждой `aria-label`.
- Панель форматирования (только у текстового блока): кнопки 44px, активная — фон `line-faint`. Подписи по-русски: Ж, К, Ссылка, Список, Заголовок.
- Тело: текст 16/1.6 или сетка полей в две колонки, зазор 14px.
- «+ Добавить блок» `zv-btn--add`: 52px, пунктир `line-dashed-blue`, текст `blue-hover` 600.

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack zv-soft" style="gap:16px">
<section class="zv-block zv-block--selected" aria-label="Блок Текст"><div class="zv-block__head"><div class="zv-block__title"><span class="zv-chip zv-chip--violet">Текст</span>Выбран</div><div class="zv-block__tools"><button class="zv-icon-btn" aria-label="Переместить блок выше"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button><button class="zv-icon-btn" aria-label="Переместить блок ниже"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><button class="zv-icon-btn" aria-label="Удалить блок"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div></div>
<div class="zv-block__format" role="toolbar" aria-label="Форматирование"><button type="button" aria-pressed="true" aria-label="Полужирный">Ж</button><button type="button" aria-label="Курсив" style="font-style:italic">К</button><button type="button">Ссылка</button><button type="button">Список</button><button type="button">Заголовок</button></div>
<div class="zv-block__body"><p>Zveno — модульный конструктор сайтов. Ядро даёт общие сервисы, а сайт собирается из <strong>модулей</strong> и темы.</p></div></section>
<section class="zv-block" aria-label="Блок Hero"><div class="zv-block__head"><div class="zv-block__title"><span class="zv-chip zv-chip--blue">Hero</span>Первый экран</div><div class="zv-block__tools"><button class="zv-icon-btn" aria-label="Переместить блок выше"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button><button class="zv-icon-btn" aria-label="Переместить блок ниже"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><button class="zv-icon-btn" aria-label="Удалить блок"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div></div>
<div class="zv-block__grid"><label class="zv-field">Заголовок<input class="zv-input" value="Сайт из звеньев"></label><label class="zv-field">Текст кнопки<input class="zv-input" value="Попробовать"></label></div></section>
<button class="zv-btn zv-btn--add" type="button">+ Добавить блок</button></div>
```
