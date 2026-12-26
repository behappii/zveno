# Tag

**English** · [Русский](Tag.ru.md)

Pill tags identify categories, technologies, roadmap stages and topics.

- `zv-tag` uses 14/600, 3px 10px padding and `radius-pill`. Use `zv-tag--sm` for 13px, `zv-tag--md` for 500, `zv-tag--hero` for 4px 12px padding and `zv-tag--rubric` for 13/500 with 5px 12px padding.
- Choose `--blue` (`blue-deep` on `blue-soft`), `--violet`, `--cyan`, `--gray` or `--solid` (`on-blue` on `blue`).
- News is blue and Article violet. In How it works, Node.js is violet, modules cyan, Svelte blue and Postgres gray. Version 0.1 and Now use solid blue. Planned, Next and Later use gray.
- Use one to three words. Lowercase generic technical labels and capitalize categories.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack">
<div class="zv-row" style="gap:10px"><span class="zv-tag zv-tag--blue zv-tag--hero">Modular site builder</span><span class="zv-tag zv-tag--blue">News</span><span class="zv-tag zv-tag--violet">Article</span></div>
<div class="zv-row" style="gap:10px"><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">Node.js</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--cyan">module</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--blue">Svelte</span><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Postgres</span>
<span class="zv-tag zv-tag--sm zv-tag--solid">In version 0.1</span><span class="zv-tag zv-tag--sm zv-tag--gray">Planned</span></div>
<div class="zv-row" style="gap:8px"><span class="zv-tag zv-tag--rubric zv-tag--blue">News</span><span class="zv-tag zv-tag--rubric zv-tag--blue">Releases</span></div>
</div>
```
