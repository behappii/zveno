# Panel

**English** · [Русский](Panel.ru.md)

An overview panel combines a heading, source chip, metrics, items awaiting action and key-value pairs.

- `zv-panel` uses `bg`, `line`, a 12px radius, 20px padding and a 16px gap. Pair the 18/600 heading with a right-aligned CMS, Core or Task board chip.
- `zv-stat` uses `bg-soft` with 10px corners and 14px padding. Set tabular numbers to 30/600 and labels to 13px `ink-3`.
- `zv-list` rows are at least 48px tall with a `line-faint` top border, an `ink` link at 600 and a status or time in 13px `ink-3`.
- `zv-kv` pairs an `ink-3` key with a right-aligned value. Use [VERSION] or [DATE] for missing values.
- Finish with a weight 500 `link` such as “All entries” or “Open board”.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-soft"><section class="zv-panel" style="max-width:620px"><div class="zv-panel__head"><h2>Entries</h2><span class="zv-chip zv-chip--blue">CMS</span></div>
<div class="zv-stats"><div class="zv-stat"><b>3</b><span>Published</span></div><div class="zv-stat"><b>2</b><span>Drafts</span></div><div class="zv-stat"><b>1</b><span>In review</span></div></div>
<div class="zv-list"><div class="zv-count" style="padding-bottom:4px;border:0;min-height:0">Awaiting your action</div><div><a href="#">How to write a module</a><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">In review</span></div><div><a href="#">Launching Zveno 0.1</a><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Draft</span></div></div>
<dl class="zv-kv"><dt>Theme</dt><dd>Default 1.0.0</dd><dt>Modules</dt><dd>CMS, Task board</dd></dl></section></div>
```
