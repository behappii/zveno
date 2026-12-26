# AboutRows

[English](AboutRows.md) · **Русский**

Раскладка страницы «О проекте»: заголовок слева, содержимое справа — строки-определения или план.

- `zv-split`: H2 (`h2-side`, 32px) `flex: 1 1 240px`, содержимое `flex: 3 1 420px`, зазор 16px 48px. Секции через 64px.
- Строки `zv-dl`: каждая с линией `line-soft` сверху (последняя и снизу), padding 16px 0; термин 600, описание `ink-2`.
- План `zv-roadmap`: метка этапа + строка 600; «Сейчас» — `zv-tag--solid`, «Дальше», «Потом» — `--gray`.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack" style="gap:40px">
<section class="zv-split"><h2>Архитектура</h2><dl class="zv-dl"><div><dt>Ядро</dt><dd>Node.js и Fastify: запросы, сессии, роли, медиа, загрузка тем.</dd></div><div><dt>Темы</dt><dd>Шаблоны на Svelte, собранные в архив.</dd></div></dl></section>
<section class="zv-split"><h2>Планы развития</h2><ol class="zv-roadmap"><li><span class="zv-tag zv-tag--sm zv-tag--solid">Сейчас</span><span style="font-weight:600">Версия 0.1: ядро, модуль CMS, сменные темы, два языка</span></li><li><span class="zv-tag zv-tag--sm zv-tag--gray">Дальше</span><span style="font-weight:600">Пользователи сайта, доска задач</span></li></ol></section>
</div>
```
