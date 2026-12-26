# StatusBadge

**English** · [Русский](StatusBadge.ru.md)

Admin status pills and compact chips identify languages, modules and block types.

- Use `zv-tag zv-tag--sm zv-tag--md` for Draft (`--gray`), Published (`--blue`), In review (`--violet`) and Active theme (`--solid`). Always show the word alongside its color.
- `zv-chip` uses 12px text, 2px 8px padding and `radius-chip`. Use `--lang` for languages (`ink-2` on `line-faint` at 500). Map CMS to `--blue`, Core to `--gray` and Task board to `--cyan`. Map Hero to `--blue`, Text to `--violet` and Image to `--cyan`.
- The sidebar's `zv-chip--night` module pill uses `night-line-2` and `night-muted`.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack zv-admin">
<div class="zv-row" style="gap:10px"><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Draft</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--blue">Published</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">In review</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--solid">Active</span></div>
<div class="zv-row" style="gap:8px"><span class="zv-chip zv-chip--lang">RU</span><span class="zv-chip zv-chip--lang">EN</span><span class="zv-chip zv-chip--blue">CMS</span><span class="zv-chip zv-chip--gray">Core</span><span class="zv-chip zv-chip--cyan">Task board</span><span class="zv-chip zv-chip--blue">Hero</span><span class="zv-chip zv-chip--violet">Text</span><span class="zv-chip zv-chip--cyan">Image</span></div>
</div>
```
