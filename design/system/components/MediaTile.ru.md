# MediaTile

[English](MediaTile.md) · **Русский**

Плитка файла в медиатеке и зона загрузки над сеткой.

- Зона `zv-dropzone`: от 72px, пунктир `line-dashed-blue`, радиус 12px, текст `blue-hover` 500 — «Перетащите файлы сюда или выберите на компьютере».
- Сетка `zv-media-grid`: auto-fill minmax(180px), зазор 16px.
- Плитка `zv-media` — кнопка с `aria-pressed`; выбранная — рамка 2px `blue`. Превью 120px; пока нет картинки — тинт по типу и метка [JPG]/[PNG]/[PDF]/[MP4] 13/600.
- Подпись: имя 600 с многоточием, ниже 13px `ink-3` — размеры и вес через « · »: «1920 × 1080 · 240 КБ».
- Свойства файла — справа отдельной панелью (Panel) с полями alt на каждом языке и кнопкой «Удалить» (`zv-btn--danger`).

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack zv-soft" style="gap:16px"><button class="zv-dropzone" type="button">Перетащите файлы сюда или выберите на компьютере</button>
<div class="zv-media-grid"><button class="zv-media" type="button" aria-pressed="true"><span class="zv-media__thumb zv-tint-soft"><svg width="56" height="56" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--violet)"/></svg></span><span class="zv-media__cap"><b>logo-zveno.svg</b><span>SVG · 1 КБ</span></span></button>
<button class="zv-media" type="button" aria-pressed="false"><span class="zv-media__thumb zv-tint-blue">[JPG]</span><span class="zv-media__cap"><b>hero-zveno.jpg</b><span>1920 × 1080 · 240 КБ</span></span></button>
<button class="zv-media" type="button" aria-pressed="false"><span class="zv-media__thumb zv-tint-gray">[PDF]</span><span class="zv-media__cap"><b>roadmap.pdf</b><span>PDF · 310 КБ</span></span></button></div></div>
```
