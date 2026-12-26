# Panel

[English](Panel.md) · **Русский**

Панель «Обзора»: заголовок с чипом источника, плитки чисел, список «ждут действия» и пары ключ-значение.

- `zv-panel`: `bg`, рамка `line`, радиус 12px, padding 20px, зазор 16px. Заголовок 18/600; справа чип, из какого модуля данные (CMS, Ядро, Доска задач).
- Плитки `zv-stat`: `bg-soft`, радиус 10px, padding 14px; число 30/600 (табличные цифры), подпись 13px `ink-3`.
- Список `zv-list`: строки от 48px с линией `line-faint` сверху; ссылка `ink` 600 + статус или время 13px `ink-3`.
- Пары `zv-kv`: ключ `ink-3`, значение справа. Неизвестное значение — плейсхолдер в скобках: [ВЕРСИЯ], [ДАТА].
- Ссылка-продолжение внизу панели: «Все записи», «Открыть доску» (500, `link`).

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-soft"><section class="zv-panel" style="max-width:620px"><div class="zv-panel__head"><h2>Записи</h2><span class="zv-chip zv-chip--blue">CMS</span></div>
<div class="zv-stats"><div class="zv-stat"><b>3</b><span>Опубликовано</span></div><div class="zv-stat"><b>2</b><span>Черновики</span></div><div class="zv-stat"><b>1</b><span>На проверке</span></div></div>
<div class="zv-list"><div class="zv-count" style="padding-bottom:4px;border:0;min-height:0">Ждут вашего действия</div><div><a href="#">Как написать свой модуль</a><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">На проверке</span></div><div><a href="#">Запуск Zveno 0.1</a><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Черновик</span></div></div>
<dl class="zv-kv"><dt>Тема</dt><dd>Default 1.0.0</dd><dt>Модули</dt><dd>CMS, Доска задач</dd></dl></section></div>
```
