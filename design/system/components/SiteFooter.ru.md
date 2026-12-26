# SiteFooter

[English](SiteFooter.md) · **Русский**

Тёмный подвал: знак для тёмного фона, короткое меню, язык и копирайт.

- Фон `bg-night`, верхняя линия `night-line`; на главной идёт сразу за CTA того же цвета.
- Отступы 36px 24px 28px; ряды через 22px. Знак — версия для тёмного фона (`night-blue`, `night-cyan`, `night-violet`), 30px, слово 22px `night-ink`.
- Ссылки `zv-navlink--night`; язык `zv-lang--night`.
- Копирайт: 14px `night-muted`, над ним линия `night-line` и отступ 20px. Текст «© 2026 Zveno».

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<footer class="zv-footer zv-on-night"><div class="zv-footer__in"><div class="zv-footer__row">
<a class="zv-logo" href="#" aria-label="Zveno, на главную"><svg width="30" height="30" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--night-blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--night-cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--night-violet)"/></svg><span class="zv-logo__word">Zveno</span></a>
<nav aria-label="Навигация в подвале"><a class="zv-navlink zv-navlink--night" href="#">Главная</a><a class="zv-navlink zv-navlink--night" href="#">Журнал</a><a class="zv-navlink zv-navlink--night" href="#">О проекте</a></nav>
<div class="zv-lang zv-lang--night" role="group" aria-label="Язык сайта"><a href="#" aria-current="true" lang="ru">RU</a><span class="zv-lang__sep" aria-hidden="true">/</span><a href="#" lang="en">EN</a></div>
</div><div class="zv-footer__copy">© 2026 Zveno</div></div></footer>
```
