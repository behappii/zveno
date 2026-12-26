# ThemeCard

**English** · [Русский](ThemeCard.ru.md)

An installed theme card shows a schematic thumbnail, name, version and actions.

- `zv-theme` uses `bg`, a `line` border, 12px radius and `overflow: hidden`. The active theme uses a 2px `blue` border and an Active `zv-tag--solid` in place of actions.
- Draw the 170px preview with blocks on `blue-soft`, `violet-soft` or `cyan-soft`. Use a 12px accent bar in `blue`, `violet` or `cyan-mid` with `radius-bar` and white blocks with `radius-chip`.
- Give the body 16px padding, an 18/600 name, 13px `ink-3` metadata such as “Version 1.0.0 · purpose” and two columns for Preview and Activate.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-soft"><div style="display:flex;flex-wrap:wrap;gap:20px">
<article class="zv-theme zv-theme--active" style="flex:1 1 260px"><div class="zv-theme__thumb zv-tint-blue" aria-hidden="true"><i class="bar" style="width:40%;background:var(--blue)"></i><i style="height:54px"></i><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;flex-grow:1"><i></i><i></i><i></i></div></div>
<div class="zv-theme__body"><div class="zv-card__head"><h2>Default</h2><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--solid">Active</span></div><div class="zv-theme__meta">Version 1.0.0 · default Zveno theme</div></div></article>
<article class="zv-theme" style="flex:1 1 260px"><div class="zv-theme__thumb zv-tint-violet" aria-hidden="true"><i class="bar" style="width:30%;background:var(--violet)"></i><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;flex-grow:1"><i></i><i style="background:transparent"></i></div></div>
<div class="zv-theme__body"><h2>Journal</h2><div class="zv-theme__meta">Version 0.9.1 · for blogs and publications</div><div class="zv-theme__actions zv-admin"><button class="zv-btn zv-btn--admin zv-btn--secondary">Preview</button><button class="zv-btn zv-btn--admin zv-btn--primary">Activate</button></div></div></article>
</div></div>
```
