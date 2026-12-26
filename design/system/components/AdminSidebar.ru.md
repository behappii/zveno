# AdminSidebar

[English](AdminSidebar.md) · **Русский**

Тёмный сайдбар админки: знак, группы разделов ядра и модулей, профиль внизу.

- `zv-sidebar`: `bg-night`, ширина `sidebar-width` (248px), padding 20px 14px, группы через 22px.
- Заголовок группы 12/500, трекинг 0.06em, капс, `night-muted`. Группа модуля помечена чипом `zv-chip--night` «модуль»: так видно, что раздел принёс модуль, а не ядро.
- Пункт: высота 44px, padding 0 10px, радиус 8px, `night-text`. Текущий — `aria-current="page"`, заливка `blue`, текст `on-blue` 600.
- Внизу: имя роли `night-text` и «Выйти» `night-muted`, над ними линия `night-line`.
- Каркас: `zv-shell` (фон `bg-soft`) = сайдбар + `zv-main` (padding 28px 32px 40px, зазор 20px).

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div style="width:248px"><nav class="zv-sidebar" aria-label="Разделы админки" style="min-height:540px">
<a class="zv-sidebar__brand" href="#"><svg width="32" height="32" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--night-blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--night-cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--night-violet)"/></svg><span class="zv-logo__word">Zveno</span></a>
<div class="zv-sidebar__group"><div class="zv-sidebar__label">Сайт</div><a class="zv-sidebar__item" href="#">Обзор</a><a class="zv-sidebar__item" href="#">Медиа</a><a class="zv-sidebar__item" href="#">Темы</a></div>
<div class="zv-sidebar__group"><div class="zv-sidebar__label">CMS <span class="zv-chip zv-chip--night">модуль</span></div><a class="zv-sidebar__item" href="#" aria-current="page">Записи</a><a class="zv-sidebar__item" href="#">Таксономии</a><a class="zv-sidebar__item" href="#">Меню</a></div>
<div class="zv-sidebar__foot"><span>Администратор</span><a href="#">Выйти</a></div>
</nav></div>
```
