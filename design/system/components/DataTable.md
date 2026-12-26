# DataTable

**English** · [Русский](DataTable.ru.md)

Admin lists combine linked titles, muted metadata, language chips and status labels.

- `zv-table-wrap` uses `bg`, a `line` border, a 12px radius and `overflow-x: auto`. The 780px minimum table width allows horizontal scrolling inside the wrapper.
- Headers use 13/500 `ink-3`, 12px 16px padding and `line`. Cells use 14px 16px padding, `line-faint` and `ink-3`. First-column links use `ink` at 600.
- Use `zv-chip--lang` and StatusBadge. Show dates as “today, 15:20”, “yesterday” or “2 Oct”.
- Below the table show a 13px `ink-3` count such as “6 entries” or “8 files”.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack zv-soft"><div class="zv-table-wrap"><table class="zv-table"><thead><tr><th scope="col">Heading</th><th scope="col">Type</th><th scope="col">Languages</th><th scope="col">Status</th><th scope="col">Modified</th></tr></thead><tbody>
<tr><td><a href="#">Launching Zveno 0.1</a></td><td>News</td><td><span class="zv-chip zv-chip--lang">RU</span></td><td><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Draft</span></td><td>today, 15:20</td></tr>
<tr><td><a href="#">About</a></td><td>Page</td><td><span class="zv-chip zv-chip--lang">RU</span> <span class="zv-chip zv-chip--lang">EN</span></td><td><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--blue">Published</span></td><td>yesterday</td></tr>
<tr><td><a href="#">How to write a module</a></td><td>Article</td><td><span class="zv-chip zv-chip--lang">RU</span></td><td><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">In review</span></td><td>2 Oct</td></tr>
</tbody></table></div><div class="zv-count">3 entries</div></div>
```
