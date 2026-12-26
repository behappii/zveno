# EditorBlock

**English** · [Русский](EditorBlock.ru.md)

An entry block has a type label, reorder controls, fields or text, and an Add block action below.

- `zv-block` uses `bg`, a `line` border and 12px radius. `zv-block--selected` has a 2px `blue` border.
- Header padding is 6px 8px 6px 16px with a `line-faint` divider. Pair a type chip (Hero `--blue`, Text `--violet`, Image `--cyan`) with 13px `ink-3` text. On the right place three 44px `zv-icon-btn` controls with 18px icons and `aria-label` for moving up, moving down and deleting.
- Text blocks have a formatting toolbar with 44px buttons and `line-faint` for active states. Include bold, italic, link, list and heading.
- Use 16/1.6 text or a two-column field grid with 14px gaps.
- The 52px `zv-btn--add` uses a dashed `line-dashed-blue` border and `blue-hover` text at 600.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack zv-soft" style="gap:16px">
<section class="zv-block zv-block--selected" aria-label="Text block"><div class="zv-block__head"><div class="zv-block__title"><span class="zv-chip zv-chip--violet">Text</span>Selected</div><div class="zv-block__tools"><button class="zv-icon-btn" aria-label="Move block up"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button><button class="zv-icon-btn" aria-label="Move block down"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><button class="zv-icon-btn" aria-label="Delete block"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div></div>
<div class="zv-block__format" role="toolbar" aria-label="Formatting"><button type="button" aria-pressed="true" aria-label="Bold">B</button><button type="button" aria-label="Italic" style="font-style:italic">I</button><button type="button">Link</button><button type="button">List</button><button type="button">Heading</button></div>
<div class="zv-block__body"><p>Zveno is a modular site builder. The core provides common services. A site consists of <strong>modules</strong> and a theme.</p></div></section>
<section class="zv-block" aria-label="Hero block"><div class="zv-block__head"><div class="zv-block__title"><span class="zv-chip zv-chip--blue">Hero</span>Hero</div><div class="zv-block__tools"><button class="zv-icon-btn" aria-label="Move block up"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button><button class="zv-icon-btn" aria-label="Move block down"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><button class="zv-icon-btn" aria-label="Delete block"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div></div>
<div class="zv-block__grid"><label class="zv-field">Heading<input class="zv-input" value="A site built from links"></label><label class="zv-field">Button label<input class="zv-input" value="Try it"></label></div></section>
<button class="zv-btn zv-btn--add" type="button">+ Add block</button></div>
```
