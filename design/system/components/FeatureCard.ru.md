# FeatureCard

[English](FeatureCard.md) · **Русский**

Карточка возможности: иконка в цветной плитке, заголовок, одно-два предложения.

- `zv-card zv-card--feature`: padding 24px, рамка `line`, радиус `radius-card`, фон `bg`, зазор 12px. Сетка `zv-grid--wide` (minmax 300px), зазор 20px, на фоне `bg-soft`.
- Плитка `zv-icon-tile` 44px, радиус 12px; тона по кругу синий → фиолетовый → голубой: `--blue` (иконка `blue`), `--violet` (`violet-icon`), `--cyan` (`cyan-icon`).
- Иконка 24px, линия 2px, скруглённые концы, цвет `currentColor` (см. ассеты Icons).
- Заголовок `h3` (20/600), текст `body-card` `ink-2`.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad"><div class="zv-grid zv-grid--wide">
<article class="zv-card zv-card--feature"><div class="zv-icon-tile zv-icon-tile--blue"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/></svg></div><h3 class="zv-h3">CMS</h3><p>Записи, типы контента, рубрики и меню. Редактор собирает страницу из блоков.</p></article>
<article class="zv-card zv-card--feature"><div class="zv-icon-tile zv-icon-tile--violet"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg></div><h3 class="zv-h3">Сменные темы</h3><p>Тема ставится архивом и включается без пересборки и перезапуска сервера.</p></article>
<article class="zv-card zv-card--feature"><div class="zv-icon-tile zv-icon-tile--cyan"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3 3 15 0 18"/><path d="M12 3c-3 3-3 15 0 18"/></svg></div><h3 class="zv-h3">Мультиязычность</h3><p>У каждого перевода свой адрес и статус.</p></article>
</div></div>
```
