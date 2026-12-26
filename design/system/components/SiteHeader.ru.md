# SiteHeader

[English](SiteHeader.md) · **Русский**

Шапка сайта: знак со словом Zveno слева, меню и переключатель языка справа.

- Фон `bg`, нижняя линия 1px `line-soft`. Контейнер `content-width`, поля 14px `space-24`.
- Логотип: знак 34px + слово 24/600, трекинг −0.04em, зазор 10px; ссылка на главную с `aria-label="Zveno, на главную"`.
- Меню: `zv-navlink`, зазор 24px; от меню до языка 28px. Четыре пункта: Возможности, Как устроено, Журнал, О проекте (EN: Features, How it works, Journal, About).
- На 390px строки переносятся (`flex-wrap`), отдельного бургер-меню в макетах нет.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<header class="zv-header"><div class="zv-header__in">
<a class="zv-logo" href="#" aria-label="Zveno, на главную"><svg width="34" height="34" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--violet)"/></svg><span class="zv-logo__word">Zveno</span></a>
<div class="zv-header__right"><nav aria-label="Основная навигация"><a class="zv-navlink" href="#">Возможности</a><a class="zv-navlink" href="#">Как устроено</a><a class="zv-navlink" href="#">Журнал</a><a class="zv-navlink" href="#">О проекте</a></nav>
<div class="zv-lang" role="group" aria-label="Язык сайта"><a href="#" aria-current="true" lang="ru">RU</a><span class="zv-lang__sep" aria-hidden="true">/</span><a href="#" lang="en">EN</a></div></div>
</div></header>
```
