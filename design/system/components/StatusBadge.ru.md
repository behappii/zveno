# StatusBadge

[English](StatusBadge.md) · **Русский**

Статус записи в админке и квадратные чипы: язык, модуль, тип блока.

- Статус — капсула `zv-tag zv-tag--sm zv-tag--md`: «Черновик» `--gray`, «Опубликовано» `--blue`, «На проверке» `--violet`, «Активна» (тема) `--solid`. Слово всегда видно, цвет — только подсказка.
- Чип `zv-chip` (12px, padding 2px 8px, `radius-chip`): язык `--lang` (`ink-2` на `line-faint`, 500); модуль — «CMS» `--blue`, «Ядро» `--gray`, «Доска задач» `--cyan`; тип блока — Hero `--blue`, Текст `--violet`, Изображение `--cyan`.
- В сайдбаре пометка «модуль» — `zv-chip--night`: капсула с рамкой `night-line-2`, текст `night-muted`.

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack zv-admin">
<div class="zv-row" style="gap:10px"><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Черновик</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--blue">Опубликовано</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">На проверке</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--solid">Активна</span></div>
<div class="zv-row" style="gap:8px"><span class="zv-chip zv-chip--lang">RU</span><span class="zv-chip zv-chip--lang">EN</span><span class="zv-chip zv-chip--blue">CMS</span><span class="zv-chip zv-chip--gray">Ядро</span><span class="zv-chip zv-chip--cyan">Доска задач</span><span class="zv-chip zv-chip--blue">Hero</span><span class="zv-chip zv-chip--violet">Текст</span><span class="zv-chip zv-chip--cyan">Изображение</span></div>
</div>
```
