# InfoCard

**English** · [Русский](InfoCard.ru.md)

Home and About pages use cards for principles, system parts, modules and code.

- `zv-card--soft` has a borderless `bg-soft` background. Number the four principles in 14/600 `blue` starting at 01.
- `zv-card--plain` uses a `line` border and no fill. Put the heading and technology tag in `zv-card__head`.
- Module cards have a border and `bg`. Mark `zv-card--current` with a 2px `blue` border and a `zv-tag--solid` version tag. Use `--gray` for planned modules.
- `zv-card--code` uses `bg-night`, a `night-ink` heading and horizontally scrolling 14px monospace `night-text`.
- Use 24px padding (22px on About), 16px corners, 10px gaps and a `zv-grid` with a 240px minimum.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack" style="gap:20px"><div class="zv-grid">
<article class="zv-card zv-card--soft"><div class="zv-card__num">01</div><h3 class="zv-h3">Independent core</h3><p>The core handles requests, users, the database and files.</p></article>
<article class="zv-card zv-card--plain"><div class="zv-card__head"><h3 class="zv-h3">Core</h3><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">Node.js</span></div><p>Handles requests, checks permissions and loads modules.</p></article>
<article class="zv-card zv-card--current"><span class="zv-tag zv-tag--sm zv-tag--solid" style="align-self:flex-start">In version 0.1</span><h3 class="zv-h3">CMS</h3><p>Entries, blocks, topics, menus, translations and editor.</p></article>
<article class="zv-card zv-card--code"><h3 class="zv-h3">Your module</h3><pre>defineModule({
  name: 'catalog',
  schema,
})</pre></article>
</div></div>
```
