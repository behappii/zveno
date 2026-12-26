# LangSwitch

[English](LangSwitch.md) · **Русский**

Переключатель языка сайта RU / EN в шапке и подвале и строка-ссылка на перевод в записи.

- Обёртка `zv-lang` с `role="group" aria-label="Язык сайта"`; текущий язык — `aria-current`, `ink` 600 и никуда не ведёт; другой — `ink-3` 500.
- Разделитель «/» — `line-dashed`, `aria-hidden`. В подвале `zv-lang--night`: текущий `night-ink`, другой `night-text`, разделитель `night-sep`.
- **Нет перевода — нет ссылки.** Второй язык и строка «Эта запись есть на другом языке» не выводятся вовсе.
- Строка в записи: `zv-translation` (15px, `ink-3`) + `zv-link` с `lang` и `hreflang`.
- Подписи — коды языков заглавными: RU, EN. Флаги не используются.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack" style="gap:6px">
<div class="zv-count">Перевод есть</div>
<div class="zv-lang"><a href="#" aria-current="true" lang="ru">RU</a><span class="zv-lang__sep" aria-hidden="true">/</span><a href="#" lang="en">EN</a></div>
<div class="zv-count">Перевода нет</div>
<div class="zv-lang"><a href="#" aria-current="true" lang="ru">RU</a></div>
<div class="zv-translation"><span>Эта запись есть на другом языке:</span><a class="zv-link" href="#" lang="en" hreflang="en">Read in English</a></div>
</div>
```
