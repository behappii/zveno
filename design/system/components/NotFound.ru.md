# NotFound

[English](NotFound.md) · **Русский**

Страница 404: огромная синяя цифра, заголовок, причина и два выхода.

- Фон `bg-soft`, контент прижат влево и по центру по вертикали, зазор 18px.
- «404» — стиль `display-404` (168px → 88px), цвет `blue`. Заголовок — `h2`. Текст `ink-2`, до 32em.
- Кнопки: основная «Вернуться на главную», второстепенная «Открыть журнал». EN: «Page not found», «Back to home», «Open the journal».

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-404"><div class="zv-404__in" style="padding:48px 24px"><div class="zv-404__code">404</div><h1 class="zv-h2">Страница не найдена</h1><p>Возможно, адрес изменился или запись ещё не опубликована на этом языке.</p>
<div class="zv-row" style="padding-top:6px"><a class="zv-btn zv-btn--primary" href="#">Вернуться на главную</a><a class="zv-btn zv-btn--secondary" href="#">Открыть журнал</a></div></div></div>
```
