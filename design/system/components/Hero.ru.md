# Hero

[English](Hero.md) · **Русский**

Первый экран главной: метка, H1, лид, две кнопки и панель с крупным знаком и легендой его частей.

- Фон `bg-soft`, отступы 96px (48px на 390). Текст — `flex: 3 1 420px`, панель — `flex: 2 1 300px`, зазор 40px 56px; на узком экране панель уходит под текст.
- Колонка текста: зазор 22px; метка `zv-tag--hero`, `zv-h1`, `zv-lead` (`ink-2`, до 34em), кнопки primary + secondary.
- Панель: `bg`, рамка `line`, радиус `radius-panel` (24px), отступы 36px 28px 28px. Знак 200px. Легенда объясняет цвета знака: `violet` — Ядро, `blue` — Сайт, `cyan` — Модуль; точки 12px.
- Это единственное место, где знак работает как иллюстрация. Других картинок на главной нет.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<section class="zv-hero"><div class="zv-hero__in" style="padding:48px 24px">
<div class="zv-hero__text"><span class="zv-tag zv-tag--blue zv-tag--hero">Модульный конструктор сайтов</span><h1 class="zv-h1">Сайт, собранный из звеньев</h1>
<p class="zv-lead">Zveno — конструктор сайтов на Node.js. Небольшое ядро даёт общие сервисы, а сам сайт собирается из независимых модулей и сменной темы.</p>
<div class="zv-row"><a class="zv-btn zv-btn--primary" href="#">Смотреть возможности</a><a class="zv-btn zv-btn--secondary" href="#">Читать журнал</a></div></div>
<div class="zv-hero__panel"><svg width="200" height="200" viewBox="0 0 96 96" role="img" aria-label="Знак Zveno: ядро в звене и подключаемый модуль"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--violet)"/></svg>
<div class="zv-legend"><span><i style="background:var(--violet)"></i>Ядро</span><span><i style="background:var(--blue)"></i>Сайт</span><span><i style="background:var(--cyan)"></i>Модуль</span></div></div>
</div></section>
```
