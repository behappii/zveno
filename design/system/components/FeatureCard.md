# FeatureCard

**English** · [Русский](FeatureCard.ru.md)

A feature card pairs a tinted icon tile with a title and one or two sentences.

- `zv-card zv-card--feature` uses 24px padding, a `line` border, `radius-card`, `bg` and 12px gaps. Arrange cards in `zv-grid--wide` with a 300px minimum, 20px gaps and `bg-soft` behind the grid.
- Cycle 44px `zv-icon-tile` squares with 12px corners through `--blue` (`blue` icon), `--violet` (`violet-icon`) and `--cyan` (`cyan-icon`).
- Use a 24px icon with a rounded 2px `currentColor` stroke.
- Use `h3` (20/600) and `body-card` in `ink-2`.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad"><div class="zv-grid zv-grid--wide">
<article class="zv-card zv-card--feature"><div class="zv-icon-tile zv-icon-tile--blue"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/></svg></div><h3 class="zv-h3">CMS</h3><p>Entries, content types, topics and menus. Editors assemble pages from blocks.</p></article>
<article class="zv-card zv-card--feature"><div class="zv-icon-tile zv-icon-tile--violet"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg></div><h3 class="zv-h3">Interchangeable themes</h3><p>Install and activate a theme from an archive without rebuilding or restarting the server.</p></article>
<article class="zv-card zv-card--feature"><div class="zv-icon-tile zv-icon-tile--cyan"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3 3 15 0 18"/><path d="M12 3c-3 3-3 15 0 18"/></svg></div><h3 class="zv-h3">Multiple languages</h3><p>Each translation has its own URL and status.</p></article>
</div></div>
```
