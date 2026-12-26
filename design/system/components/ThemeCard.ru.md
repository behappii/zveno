# ThemeCard

[English](ThemeCard.md) · **Русский**

Карточка установленной темы: схематичная миниатюра, имя, версия, действия.

- `zv-theme`: `bg`, рамка `line`, радиус 12px, `overflow: hidden`. Активная — рамка 2px `blue` и метка «Активна» (`zv-tag--solid`) вместо кнопок.
- Миниатюра 170px — не скриншот, а схема из плашек: фон-тинт (`blue-soft`, `violet-soft`, `cyan-soft`), полоса 12px цвета темы (`blue`, `violet`, `cyan-mid`) с радиусом `radius-bar`, белые плашки с радиусом `radius-chip`.
- Тело: padding 16px, имя 18/600, мета 13px `ink-3` «Версия 1.0.0 · назначение»; кнопки «Предпросмотр» и «Активировать» в две колонки.

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-soft"><div style="display:flex;flex-wrap:wrap;gap:20px">
<article class="zv-theme zv-theme--active" style="flex:1 1 260px"><div class="zv-theme__thumb zv-tint-blue" aria-hidden="true"><i class="bar" style="width:40%;background:var(--blue)"></i><i style="height:54px"></i><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;flex-grow:1"><i></i><i></i><i></i></div></div>
<div class="zv-theme__body"><div class="zv-card__head"><h2>Default</h2><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--solid">Активна</span></div><div class="zv-theme__meta">Версия 1.0.0 · базовая тема Zveno</div></div></article>
<article class="zv-theme" style="flex:1 1 260px"><div class="zv-theme__thumb zv-tint-violet" aria-hidden="true"><i class="bar" style="width:30%;background:var(--violet)"></i><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;flex-grow:1"><i></i><i style="background:transparent"></i></div></div>
<div class="zv-theme__body"><h2>Journal</h2><div class="zv-theme__meta">Версия 0.9.1 · для блога и издания</div><div class="zv-theme__actions zv-admin"><button class="zv-btn zv-btn--admin zv-btn--secondary">Предпросмотр</button><button class="zv-btn zv-btn--admin zv-btn--primary">Активировать</button></div></div></article>
</div></div>
```
