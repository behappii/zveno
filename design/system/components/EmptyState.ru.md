# EmptyState

[English](EmptyState.md) · **Русский**

Пустой архив: приглушённый знак, заголовок, пояснение и одна второстепенная кнопка.

- `zv-empty`: пунктир 1px `line-dashed`, фон `bg-soft`, радиус 16px, отступы 40px 28px, всё по центру, зазор 12px.
- Знак 56px в приглушённых цветах: контур и точка `line-dashed`, звено-модуль `line-control` (файл `zveno-mark-muted.svg`).
- Заголовок 24/600 — что пусто; текст 16px `ink-2`, до 26em — когда появится и почему могло не быть. Кнопка — `zv-btn--secondary`, ведёт туда, где что-то есть.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad"><div class="zv-empty"><svg width="56" height="56" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--line-dashed)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--line-control)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--line-dashed)"/></svg><div class="zv-empty__title">В журнале пока нет записей</div><div class="zv-empty__text">Первые публикации появятся здесь. На этом языке записи могут выйти позже.</div><button class="zv-btn zv-btn--secondary" type="button">Вернуться на главную</button></div></div>
```
