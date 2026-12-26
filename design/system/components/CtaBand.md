# CtaBand

**English** · [Русский](CtaBand.ru.md)

The dark call to action spans the home page above the footer or sits inside a card on the About page.

- `zv-cta` shares the footer's `bg-night`. Use `night-ink` for the H2, `night-text` up to 34em wide and primary and `zv-btn--on-night` buttons.
- `zv-cta-card` uses `bg-night`, a 16px radius, 28px padding, 20/1.3/600 `night-ink` text and one primary button.
- Use `focus-night` and limit the band to one per page.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<section class="zv-cta zv-on-night"><div class="zv-cta__in" style="padding:48px 24px"><div class="zv-cta__text"><h2 class="zv-h2">Zveno is in development</h2><p>Our journal covers what works today and what is coming in future versions.</p></div>
<div class="zv-row"><a class="zv-btn zv-btn--primary" href="#">Read the journal</a><a class="zv-btn zv-btn--on-night" href="#">About</a></div></div></section>
<div class="zv-pad zv-on-night"><div class="zv-cta-card"><div>We publish release details in the journal</div><a class="zv-btn zv-btn--primary" href="#">Read the journal</a></div></div>
```
