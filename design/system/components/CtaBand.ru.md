# CtaBand

[English](CtaBand.md) · **Русский**

Тёмный призыв перед подвалом: полоса на всю ширину на главной и карточка внутри страницы «О проекте».

- Полоса `zv-cta`: `bg-night`, H2 `night-ink`, текст `night-text` до 34em; кнопки основная + `zv-btn--on-night`. Сливается с подвалом того же цвета.
- Карточка `zv-cta-card`: `bg-night`, радиус 16px, padding 28px, текст 20/1.3/600 `night-ink`, одна основная кнопка.
- Фокус внутри — `focus-night`. Одна такая полоса на страницу.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<section class="zv-cta zv-on-night"><div class="zv-cta__in" style="padding:48px 24px"><div class="zv-cta__text"><h2 class="zv-h2">Zveno сейчас в разработке</h2><p>В журнале мы рассказываем, что уже работает и что появится в следующих версиях.</p></div>
<div class="zv-row"><a class="zv-btn zv-btn--primary" href="#">Читать журнал</a><a class="zv-btn zv-btn--on-night" href="#">О проекте</a></div></div></section>
<div class="zv-pad zv-on-night"><div class="zv-cta-card"><div>Подробности о каждой версии публикуем в журнале</div><a class="zv-btn zv-btn--primary" href="#">Читать журнал</a></div></div>
```
