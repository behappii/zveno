# InfoCard

[English](InfoCard.md) · **Русский**

Четыре вида карточек главной и «О проекте»: принцип, часть системы, модуль и тёмная карточка с кодом.

- Принцип `zv-card--soft`: фон `bg-soft` без рамки; номер «01» 14/600 `blue`. Номер — только потому, что принципов ровно четыре и они перечисляются.
- Часть `zv-card--plain`: рамка `line`, без фона; заголовок и метка технологии в одной строке (`zv-card__head`).
- Модуль: `bg` с рамкой; текущий модуль `zv-card--current` — рамка 2px `blue` и метка `zv-tag--solid` «В версии 0.1»; остальные — метка `--gray` «В планах».
- Код `zv-card--code`: `bg-night`, заголовок `night-ink`, код моно 14px `night-text`, горизонтальная прокрутка вместо переноса.
- Все: padding 24px (на «О проекте» 22px), радиус 16px, зазор 10px, сетка `zv-grid` (minmax 240px).

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack" style="gap:20px"><div class="zv-grid">
<article class="zv-card zv-card--soft"><div class="zv-card__num">01</div><h3 class="zv-h3">Ядро отдельно</h3><p>Ядро отвечает за запросы, пользователей, базу и файлы.</p></article>
<article class="zv-card zv-card--plain"><div class="zv-card__head"><h3 class="zv-h3">Ядро</h3><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">Node.js</span></div><p>Принимает запросы, проверяет права, подключает модули.</p></article>
<article class="zv-card zv-card--current"><span class="zv-tag zv-tag--sm zv-tag--solid" style="align-self:flex-start">В версии 0.1</span><h3 class="zv-h3">CMS</h3><p>Записи, блоки, рубрики, меню, переводы и редактор.</p></article>
<article class="zv-card zv-card--code"><h3 class="zv-h3">Ваш модуль</h3><pre>defineModule({
  name: 'catalog',
  schema,
})</pre></article>
</div></div>
```
