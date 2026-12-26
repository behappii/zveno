# AdminSidebar

**English** · [Русский](AdminSidebar.ru.md)

The dark sidebar groups core and module navigation above the user profile.

- `zv-sidebar` uses `bg-night`, `sidebar-width` (248px), 20px 14px padding and 22px between groups.
- Set group headings in uppercase 12/500 `night-muted` with 0.06em tracking. A `zv-chip--night` module chip identifies sections contributed by modules.
- Items are 44px tall with 0 10px padding, an 8px radius and `night-text`. Give the current item `aria-current="page"` and `on-blue` text at 600 on `blue`.
- Below a `night-line` divider, show the role in `night-text` and Sign out in `night-muted`.
- The `zv-shell` layout uses `bg-soft` and contains the sidebar and `zv-main` (28px 32px 40px padding, 20px gap).

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div style="width:248px"><nav class="zv-sidebar" aria-label="Admin sections" style="min-height:540px">
<a class="zv-sidebar__brand" href="#"><svg width="32" height="32" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--night-blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--night-cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--night-violet)"/></svg><span class="zv-logo__word">Zveno</span></a>
<div class="zv-sidebar__group"><div class="zv-sidebar__label">Site</div><a class="zv-sidebar__item" href="#">Overview</a><a class="zv-sidebar__item" href="#">Media</a><a class="zv-sidebar__item" href="#">Themes</a></div>
<div class="zv-sidebar__group"><div class="zv-sidebar__label">CMS <span class="zv-chip zv-chip--night">module</span></div><a class="zv-sidebar__item" href="#" aria-current="page">Entries</a><a class="zv-sidebar__item" href="#">Taxonomies</a><a class="zv-sidebar__item" href="#">Menu</a></div>
<div class="zv-sidebar__foot"><span>Administrator</span><a href="#">Sign out</a></div>
</nav></div>
```
