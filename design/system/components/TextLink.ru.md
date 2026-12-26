# TextLink

[English](TextLink.md) · **Русский**

Ссылка: синяя в тексте и в «Читать →», тёмная в меню, светлая на тёмном фоне.

- `zv-link` — `link`, 600. «Читать →», «Read in English», «← Журнал» (500).
- `zv-navlink` — `ink`, 500, высота зоны 44px. Меню шапки, ссылки-действия в админке («Все записи», «История изменений» — те синие, `zv-link` с 500).
- `zv-navlink--night` — `night-text`, 400 на `bg-night`.
- Наведение: светлые ссылки темнеют до `link-hover`, на тёмном фоне светлеют до `night-ink`. Без подчёркивания.
- Фокус: outline 3px, отступ 3px, радиус 6px (`radius-chip`); на тёмном — `focus-night`.
- Стрелки только текстом: «Читать →», «← Журнал», «← Предыдущая». Иконки-стрелки не используются.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack">
<div class="zv-row" style="gap:28px"><a class="zv-navlink" href="#">Журнал</a><a class="zv-navlink is-hover" href="#">Журнал</a><a class="zv-navlink zv-is-focus" href="#">Журнал</a>
<a class="zv-link" href="#">Читать →</a><a class="zv-link is-hover" href="#">Читать →</a><a class="zv-link zv-is-focus" href="#">Читать →</a></div>
<div class="zv-row zv-night zv-on-night" style="gap:28px;padding:12px 20px;border-radius:var(--radius-button)"><a class="zv-navlink zv-navlink--night" href="#">Журнал</a><a class="zv-navlink zv-navlink--night is-hover" href="#">Журнал</a><a class="zv-navlink zv-navlink--night zv-is-focus" href="#">Журнал</a></div>
</div>
```
