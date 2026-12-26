# PostCard

[English](PostCard.md) · **Русский**

Карточка записи в журнале: категория и дата, заголовок-ссылка, анонс, «Читать →».

- `zv-post-card`: padding 28px, рамка `line`, радиус 16px, зазор 12px. Сетка minmax(300px), зазор 20px.
- Мета `zv-meta`: 14px `ink-3`; метка категории («Новость» `--blue`, «Статья» `--violet`), дата `<time>` полностью: «6 октября 2026».
- Заголовок `title-card-lg` 24/600; ссылка `ink`, при наведении `link-hover`. **Длинный заголовок не обрезается** — карточка растёт; слово без пробелов рвётся (`overflow-wrap: anywhere`).
- «Читать →» прижата к низу (`margin-top: auto`), чтобы ряд карточек выравнивался.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad"><div class="zv-grid zv-grid--wide">
<article class="zv-post-card"><div class="zv-meta"><span class="zv-tag zv-tag--blue">Новость</span><time datetime="2026-10-06">6 октября 2026</time></div><h2><a href="#">Запуск Zveno 0.1</a></h2><p>Первая версия: ядро, модуль CMS, сменные темы и два языка.</p><a class="zv-link" href="#">Читать →</a></article>
<article class="zv-post-card"><div class="zv-meta"><span class="zv-tag zv-tag--violet">Статья</span><time datetime="2026-09-25">25 сентября 2026</time></div><h2><a href="#">Почему мы храним контент как структуру блоков, а не как HTML, и что это даёт при смене темы</a></h2><a class="zv-link" href="#">Читать →</a></article>
</div></div>
```
