# SiteHeader

**English** · [Русский](SiteHeader.ru.md)

The site header places the Zveno mark and name on the left and navigation and language controls on the right.

- Use `bg` with a 1px `line-soft` bottom border. Give the `content-width` container 14px vertical and `space-24` horizontal padding.
- Pair a 34px mark with a 24/600 wordmark, −0.04em tracking and a 10px gap. Link home with `aria-label="Zveno, home"`.
- Separate `zv-navlink` items by 24px and the language control by 28px. The four items are Features, How it works, Journal and About.
- At 390px use `flex-wrap` to wrap the rows without introducing a hamburger menu.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<header class="zv-header"><div class="zv-header__in">
<a class="zv-logo" href="#" aria-label="Zveno, home"><svg width="34" height="34" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--violet)"/></svg><span class="zv-logo__word">Zveno</span></a>
<div class="zv-header__right"><nav aria-label="Main navigation"><a class="zv-navlink" href="#">Features</a><a class="zv-navlink" href="#">How it works</a><a class="zv-navlink" href="#">Journal</a><a class="zv-navlink" href="#">About</a></nav>
<div class="zv-lang" role="group" aria-label="Site language"><a href="#" aria-current="true" lang="ru">RU</a><span class="zv-lang__sep" aria-hidden="true">/</span><a href="#" lang="en">EN</a></div></div>
</div></header>
```
