# FormField

**English** · [Русский](FormField.ru.md)

Admin fields include labeled inputs, a large title field, checkboxes and a media picker.

- `zv-field` is a column `<label>` with 6px gaps and 13/500 `ink-3` text. Use a 44px `zv-input` with 0 12px padding (0 10px for selects), `line-control`, 8px radius and 15/400 `ink`.
- Entry titles use `zv-input--title` at 60px with 12px corners and 28/600 type.
- `zv-check` is 20px with `accent-color: blue` in a 44px row with a 12px gap.
- `zv-pick` uses `line-dashed` and `bg-soft` for media selection.
- Use clear labels such as “Image description (alt)”, “Address” or “Heading font”.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack" style="gap:14px;max-width:560px">
<input class="zv-input zv-input--title" type="text" aria-label="Entry title" value="Launching Zveno 0.1">
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px"><label class="zv-field">Address<input class="zv-input" type="text" value="/news/zapusk-zveno-0-1"></label>
<label class="zv-field">Type<select class="zv-input"><option>News</option><option>Article</option></select></label></div>
<label class="zv-check"><input type="checkbox" checked> Review the article on modules</label>
<div class="zv-field">Site logo<button class="zv-pick" type="button">Choose from media library</button></div>
</div>
```
