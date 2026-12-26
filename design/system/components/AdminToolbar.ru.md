# AdminToolbar

[English](AdminToolbar.md) · **Русский**

Верх экрана админки: заголовок и действия, под ним вкладки-фильтры.

- `zv-toolbar`: H1 28/600 (−0.02em) слева, справа `zv-toolbar__actions` с зазором 10px; основное действие — последним.
- Сегментный переключатель `zv-segmented` (язык контента): подложка `line-soft`, радиус 10px, padding 3px; кнопки 38px, выбранная — `bg`, `ink` 600, `aria-pressed`.
- Поиск `zv-input--search`: 44px, ширина 240px, плейсхолдер повторяет `aria-label`.
- Вкладки `zv-tabs`: 44px, нижняя линия `line`; выбранная — линия 2px `blue`, `ink` 600; остальные `ink-3`.

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack zv-soft" style="gap:20px"><div class="zv-toolbar"><h1>Записи</h1><div class="zv-toolbar__actions">
<div class="zv-segmented" role="group" aria-label="Язык контента"><button type="button" aria-pressed="true">RU</button><button type="button" aria-pressed="false">EN</button></div>
<input class="zv-input zv-input--search" type="search" aria-label="Поиск по записям" placeholder="Поиск по записям"><a class="zv-btn zv-btn--admin zv-btn--primary" href="#">Новая запись</a></div></div>
<div class="zv-tabs"><button type="button" aria-pressed="true">Все</button><button type="button" aria-pressed="false">Опубликованные</button><button type="button" aria-pressed="false">Черновики</button><button type="button" aria-pressed="false">На проверке</button></div></div>
```
