# Prose

[English](Prose.md) · **Русский**

Тело записи: абзацы, подзаголовки, списки, рисунок, код, цитата, врезка с призывом и соседние записи.

- Колонка 760px (`post-width` 712 + поля), текст `body` 17/1.6, элементы через 22px.
- Подзаголовок `h2-post` с отступом 14px сверху. Списки — отступ 22px (нумерованный 24px), пункты через 8px; в пункте ключевое слово `<strong>`.
- Рисунок: радиус 16px; подпись 14px `ink-3`. Пока картинки нет — плейсхолдер `zv-placeholder` (пунктир `line-dashed`, `bg-soft`, 16:9) с текстом в квадратных скобках: «[ИЗОБРАЖЕНИЕ: …]».
- Код `zv-code`: `night-text` на `bg-night`, моно 15px, радиус 12px, прокрутка по горизонтали.
- Цитата `zv-quote`: `violet-ink` на `violet-soft`, `quote` 21/1.45/500, радиус 16px. Одна на запись.
- Врезка `zv-aside-cta`: рамка `line`, заголовок 20/600, одна основная кнопка.
- Соседние записи `zv-post-nav`: две карточки с радиусом 12px, вторая выровнена вправо; над ними линия `line-soft`.

## Разметка-образец

Корень страницы — `.zv-site`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-prose" style="padding:24px">
<p>Тема в Zveno — это собранный архив. Внутри уже скомпилированные шаблоны.</p>
<h2>Что лежит в архиве</h2>
<ul><li><strong>theme.json</strong> — имя, версия, список блоков и настройки темы.</li><li><strong>assets/</strong> — стили, шрифты и картинки.</li></ul>
<figure><div class="zv-placeholder" style="aspect-ratio:auto;height:120px">[ИЗОБРАЖЕНИЕ: экран «Темы» в админке Zveno]</div><figcaption>Установленные темы и настройки активной темы.</figcaption></figure>
<pre class="zv-code">zveno theme build</pre>
<blockquote class="zv-quote">Контент при смене темы не меняется: записи хранятся блоками.</blockquote>
<aside class="zv-aside-cta"><div><strong>Что ещё умеет Zveno</strong><span>Модули, блоки, переводы и серверный рендеринг.</span></div><a class="zv-btn zv-btn--primary" href="#">Смотреть возможности</a></aside>
<nav class="zv-post-nav" aria-label="Соседние записи"><a href="#"><small>← Предыдущая</small><b>Почему мы храним контент блоками</b></a><a href="#"><small>Следующая →</small><b>Как написать свой модуль</b></a></nav>
</div>
```
