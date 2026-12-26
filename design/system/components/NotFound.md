# NotFound

**English** · [Русский](NotFound.ru.md)

The 404 page offers a short explanation and two ways back.

- Align content left and center it vertically on `bg-soft` with an 18px gap.
- Use `display-404` (168px to 88px) in `blue`, an `h2` heading and `ink-2` text up to 32em wide.
- Use “Page not found”, a primary “Back to home” action and a secondary “Open the journal” action.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-404"><div class="zv-404__in" style="padding:48px 24px"><div class="zv-404__code">404</div><h1 class="zv-h2">Page not found</h1><p>The address may have changed or this post may not be available in your language yet.</p>
<div class="zv-row" style="padding-top:6px"><a class="zv-btn zv-btn--primary" href="#">Back to home</a><a class="zv-btn zv-btn--secondary" href="#">Open the journal</a></div></div></div>
```
