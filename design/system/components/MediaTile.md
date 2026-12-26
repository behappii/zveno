# MediaTile

**English** · [Русский](MediaTile.ru.md)

The media library pairs file tiles with a drop zone above the grid.

- `zv-dropzone` has a minimum height of 72px, dashed `line-dashed-blue` border, 12px radius and `blue-hover` text at 500. Offer both drag and drop and file selection.
- Use `zv-media-grid` with auto-fill, a 180px minimum and 16px gaps.
- Each `zv-media` button has `aria-pressed` and a 2px `blue` border when selected. Give previews 120px. Until loaded, show a type tint and a 13/600 label such as [JPG], [PNG], [PDF] or [MP4].
- Use weight 600 and ellipsis for filenames. Show dimensions and size in 13px `ink-3`, e.g. “1920 × 1080 · 240 KB”.
- Use a separate Panel on the right with alt fields per language and a `zv-btn--danger` delete action.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack zv-soft" style="gap:16px"><button class="zv-dropzone" type="button">Drop files here or choose files from your computer</button>
<div class="zv-media-grid"><button class="zv-media" type="button" aria-pressed="true"><span class="zv-media__thumb zv-tint-soft"><svg width="56" height="56" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--violet)"/></svg></span><span class="zv-media__cap"><b>logo-zveno.svg</b><span>SVG · 1 KB</span></span></button>
<button class="zv-media" type="button" aria-pressed="false"><span class="zv-media__thumb zv-tint-blue">[JPG]</span><span class="zv-media__cap"><b>hero-zveno.jpg</b><span>1920 × 1080 · 240 KB</span></span></button>
<button class="zv-media" type="button" aria-pressed="false"><span class="zv-media__thumb zv-tint-gray">[PDF]</span><span class="zv-media__cap"><b>roadmap.pdf</b><span>PDF · 310 KB</span></span></button></div></div>
```
