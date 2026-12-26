# Button

[English](Button.md) · **Русский**

Кнопка действия: основная синяя, второстепенная с рамкой, светлая на тёмном фоне и красная для удаления.

**Классы:** `zv-btn` + вариант `zv-btn--primary` · `zv-btn--secondary` · `zv-btn--on-night` · `zv-btn--danger`; размер админки `zv-btn--admin`. Ставится на `<a>` (переход) или `<button>` (действие).

| | Сайт | Админка |
|---|---|---|
| Высота | 52px (`control-site`) | 44px (`control-admin`) |
| Поля | 0 24px | 0 16px, основная 0 18px |
| Радиус | 12px (`radius-button`) | 8px (`radius-control`) |
| Шрифт | 17/600 | 15/500, основная 600 |

- Основная: `blue`, текст `on-blue`; при наведении `blue-hover`. Одна основная кнопка на экран или секцию.
- Второстепенная: `bg`, рамка `line-control`, текст `ink`; при наведении фон `line-faint`.
- На `bg-night`: прозрачная, рамка `night-border`, текст `night-text` → `night-ink` при наведении.
- Удаление (только админка): рамка `danger-line`, текст `danger`.
- Фокус: кольцо 3px `focus` с отступом 3px, только `:focus-visible`; на тёмном фоне `focus-night`.
- Подпись — глагол или «что откроется»: «Смотреть возможности», «Опубликовать», «Загрузить тему (.zip)». Без иконок и стрелок.
- Рамки `line-control` и `night-border` светлее 3:1 — так в макетах; на светлом фоне кнопку отличает текст и форма.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack" style="gap:20px">
<div class="zv-row"><a class="zv-btn zv-btn--primary" href="#">Смотреть возможности</a><a class="zv-btn zv-btn--primary is-hover" href="#">Наведение</a><a class="zv-btn zv-btn--primary zv-is-focus" href="#">Фокус</a>
<a class="zv-btn zv-btn--secondary" href="#">Читать журнал</a><a class="zv-btn zv-btn--secondary is-hover" href="#">Наведение</a></div>
<div class="zv-row zv-night zv-on-night" style="padding:20px;border-radius:var(--radius-button)"><a class="zv-btn zv-btn--primary" href="#">Читать журнал</a><a class="zv-btn zv-btn--on-night" href="#">О проекте</a><a class="zv-btn zv-btn--on-night is-hover" href="#">Наведение</a></div>
<div class="zv-row zv-admin"><button class="zv-btn zv-btn--admin zv-btn--primary">Опубликовать</button><button class="zv-btn zv-btn--admin zv-btn--secondary">Предпросмотр</button><button class="zv-btn zv-btn--admin zv-btn--danger">Удалить</button></div>
</div>
```
