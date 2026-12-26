# TextLink

**English** · [Русский](TextLink.ru.md)

Links use blue in body text, dark text in menus and light text on dark surfaces.

- `zv-link` uses `link` at 600 for “Read →” and “Read in English”. Use 500 for “← Journal”.
- `zv-navlink` uses `ink` at 500 with a 44px target. Use blue `zv-link` at 500 for admin actions such as “All entries” and “Change history”.
- `zv-navlink--night` uses `night-text` at 400 on `bg-night`.
- On hover use `link-hover` on light surfaces and `night-ink` on dark ones without underlining.
- Use a 3px focus outline with 3px offset and 6px `radius-chip` corners. Use `focus-night` on dark surfaces.
- Set arrows as text, as in “Read →”, “← Journal” and “← Previous”.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack">
<div class="zv-row" style="gap:28px"><a class="zv-navlink" href="#">Journal</a><a class="zv-navlink is-hover" href="#">Journal</a><a class="zv-navlink zv-is-focus" href="#">Journal</a>
<a class="zv-link" href="#">Read →</a><a class="zv-link is-hover" href="#">Read →</a><a class="zv-link zv-is-focus" href="#">Read →</a></div>
<div class="zv-row zv-night zv-on-night" style="gap:28px;padding:12px 20px;border-radius:var(--radius-button)"><a class="zv-navlink zv-navlink--night" href="#">Journal</a><a class="zv-navlink zv-navlink--night is-hover" href="#">Journal</a><a class="zv-navlink zv-navlink--night zv-is-focus" href="#">Journal</a></div>
</div>
```
