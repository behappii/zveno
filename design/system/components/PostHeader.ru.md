# PostHeader

[English](PostHeader.md) · **Русский**

Шапка записи на светлом фоне: возврат в журнал, категория и дата, H1, лид и ссылка на перевод.

- Фон `bg-soft`; колонка 760px (текст 712px, `post-width`), отступы 56px сверху и 64px снизу (на 390 — 32/36px), зазор 18px.
- Крошки — одна ссылка «← Журнал» (15/500). Заголовок `h1-post`, лид `lead-post` `ink-2`.
- Строка перевода выводится только если перевод опубликован (см. LangSwitch).

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-post-head"><div class="zv-post-head__in" style="padding:32px 24px 40px">
<nav class="zv-crumbs" aria-label="Хлебные крошки"><a href="#">← Журнал</a></nav>
<div class="zv-meta"><span class="zv-tag zv-tag--violet">Статья</span><time datetime="2026-09-28">28 сентября 2026</time></div>
<h1 class="zv-h1-post">Темы: установка и настройка</h1>
<p class="zv-lead-post">Как собрать тему в архив, загрузить её в админке и включить без перезапуска сервера.</p>
<div class="zv-translation"><span>Эта запись есть на другом языке:</span><a class="zv-link" href="#" lang="en">Read in English</a></div>
</div></div>
```
