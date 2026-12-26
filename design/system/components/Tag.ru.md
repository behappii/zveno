# Tag

[English](Tag.md) · **Русский**

Капсула-метка: категория записи, технология, этап плана, рубрика.

- База `zv-tag`: 14/600, padding 3px 10px, `radius-pill`. Размер `zv-tag--sm` (13px), вес `zv-tag--md` (500), надпись над hero `zv-tag--hero` (4px 12px), рубрика `zv-tag--rubric` (13/500, 5px 12px).
- Тона: `--blue` (`blue-deep` на `blue-soft`), `--violet`, `--cyan`, `--gray`, `--solid` (`on-blue` на `blue`).
- **Цвет закреплён за смыслом:** «Новость» — синий, «Статья» — фиолетовый; в «Как устроено» Node.js — фиолетовый, модуль — голубой, Svelte — синий, Postgres — серый; «В версии 0.1» / «Сейчас» — сплошной синий, «В планах» / «Дальше» / «Потом» — серый.
- Текст — одно-три слова, с маленькой буквы для технических («модуль»), с заглавной для категорий.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack">
<div class="zv-row" style="gap:10px"><span class="zv-tag zv-tag--blue zv-tag--hero">Модульный конструктор сайтов</span><span class="zv-tag zv-tag--blue">Новость</span><span class="zv-tag zv-tag--violet">Статья</span></div>
<div class="zv-row" style="gap:10px"><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">Node.js</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--cyan">модуль</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--blue">Svelte</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Postgres</span>
<span class="zv-tag zv-tag--sm zv-tag--solid">В версии 0.1</span><span class="zv-tag zv-tag--sm zv-tag--gray">В планах</span></div>
<div class="zv-row" style="gap:8px"><span class="zv-tag zv-tag--rubric zv-tag--blue">Новости</span><span class="zv-tag zv-tag--rubric zv-tag--blue">Релизы</span></div>
</div>
```
