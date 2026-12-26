# SiteFooter

**English** · [Русский](SiteFooter.ru.md)

The dark footer contains the mark, a short menu, the language switcher and copyright.

- Use `bg-night` and a `night-line` top border directly below the matching home page CTA.
- Use 36px 24px 28px padding and 22px row gaps. Pair a 30px dark-background mark (`night-blue`, `night-cyan`, `night-violet`) with a 22px `night-ink` wordmark.
- Use `zv-navlink--night` and `zv-lang--night`.
- Set “© 2026 Zveno” in 14px `night-muted` with 20px above it below a `night-line` divider.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<footer class="zv-footer zv-on-night"><div class="zv-footer__in"><div class="zv-footer__row">
<a class="zv-logo" href="#" aria-label="Zveno, home"><svg width="30" height="30" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--night-blue)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--night-cyan)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--night-violet)"/></svg><span class="zv-logo__word">Zveno</span></a>
<nav aria-label="Footer navigation"><a class="zv-navlink zv-navlink--night" href="#">Home</a><a class="zv-navlink zv-navlink--night" href="#">Journal</a><a class="zv-navlink zv-navlink--night" href="#">About</a></nav>
<div class="zv-lang zv-lang--night" role="group" aria-label="Site language"><a href="#" aria-current="true" lang="ru">RU</a><span class="zv-lang__sep" aria-hidden="true">/</span><a href="#" lang="en">EN</a></div>
</div><div class="zv-footer__copy">© 2026 Zveno</div></div></footer>
```
