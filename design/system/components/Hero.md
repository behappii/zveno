# Hero

**English** · [Русский](Hero.ru.md)

The home page opens with a tag, H1, lead, two buttons and an illustrated panel with a legend.

- Use `bg-soft` with 96px padding (48px at 390px). Set text to `flex: 3 1 420px` and the panel to `flex: 2 1 300px` with a 40px 56px gap. Stack the panel below the text on small screens.
- Space `zv-tag--hero`, `zv-h1`, `zv-lead` (`ink-2`, max 34em) and primary and secondary actions 22px apart.
- Use `bg`, `line`, `radius-panel` (24px) and 36px 28px 28px padding. The 200px mark is the home page's only illustration. Label the core, site and module with 12px dots in `violet`, `blue` and `cyan` respectively.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<section class="zv-hero"><div class="zv-hero__in" style="padding:48px 24px">
<div class="zv-hero__text"><span class="zv-tag zv-tag--blue zv-tag--hero">Modular site builder</span><h1 class="zv-h1">A site assembled from links</h1>
<p class="zv-lead">Zveno is a modular site builder. A small core provides common services, while independent modules and a replaceable theme form the site.</p>
<div class="zv-row"><a class="zv-btn zv-btn--primary" href="#">View features</a><a class="zv-btn zv-btn--secondary" href="#">Read the journal</a></div></div>
<div class="zv-hero__panel"><svg width="200" height="200" viewBox="0 0 96 96" role="img" aria-label="Zveno mark with a core inside a link and an attached module"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--violet)"/></svg>
<div class="zv-legend"><span><i style="background:var(--violet)"></i>Core</span><span><i style="background:var(--blue)"></i>Site</span><span><i style="background:var(--cyan)"></i>Module</span></div></div>
</div></section>
```
