# ColorPicker

[English](ColorPicker.md) · **Русский**

Выбор акцентного цвета темы из фиксированного набора бренда.

- `<fieldset>` с `<legend>` в стиле подписи поля. Образцы `zv-swatch`: круг 44px, белая рамка 3px; выбранный — `aria-pressed="true"` и обводка 2px `blue`.
- Набор: `blue`, `violet`, `cyan`, `ink` — у каждой кнопки `aria-label` с названием цвета по-русски.

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad"><fieldset style="margin:0;padding:0;border:0"><legend class="zv-field" style="padding:0">Акцентный цвет</legend><div class="zv-swatches">
<button class="zv-swatch" type="button" aria-label="Синий" aria-pressed="true" style="background:var(--blue)"></button><button class="zv-swatch" type="button" aria-label="Фиолетовый" aria-pressed="false" style="background:var(--violet)"></button><button class="zv-swatch" type="button" aria-label="Голубой" aria-pressed="false" style="background:var(--cyan)"></button><button class="zv-swatch" type="button" aria-label="Тёмно-синий" aria-pressed="false" style="background:var(--ink)"></button></div></fieldset></div>
```

## Настройки установленной темы

Образцы берутся из `presets` поля манифеста: подпись — `label`, цвет —
`value`. Не ограничивайте список цветами бренда Zveno. После образцов —
кнопка «Свой цвет» с `aria-pressed`; она открывает подписанное текстовое поле
`#RRGGBB` и системный `input type="color"`. Введённый неполный цвет не
применяется к примеру и не сохраняется; ошибка связана через `aria-describedby`.

При контрасте ниже 4,5 : 1 с любым фоном из `contrastWith` покажите рядом
`role="status"`: «На этом цвете белый текст кнопок читается плохо: контраст
1,6 : 1, нужно хотя бы 4,5 : 1.» Для другого фона: «Ссылки этого цвета на
фоне страницы будут бледными: контраст …». Это подсказка: сохранение доступно.

Под полем — живой пример: заголовок, ссылка и кнопка с белым текстом.
Цвета образцов и примера задаются клиентскими директивами Svelte `style:`;
атрибут `style` и блок `<style>` в админке не используются. Структура,
отступы, границы и фокус — из токенов. На узком экране образцы и действия
переносятся, поле занимает доступную ширину. Минимальная зона нажатия — 44px.
