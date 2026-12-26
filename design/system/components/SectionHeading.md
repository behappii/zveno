# SectionHeading

**English** · [Русский](SectionHeading.ru.md)

A section heading combines an uppercase eyebrow, large H2 and optional paragraph.

- Stack `zv-section-head` with 10px gaps up to `heading-width` (720px).
- Use `zv-eyebrow` at 14/600 with 0.06em tracking, uppercase `blue` text and a short menu label such as “Features”.
- `zv-h2` uses `h2`, scaling from 40px to 28px at 390px.
- `zv-section__in` uses `content-width` and `space-88` padding (48px at 390px). Separate the heading and grid by `space-36`. Alternate `bg` and `bg-soft`.
- Write a complete one-line heading, such as “What the first release includes”.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad"><div class="zv-section-head"><div class="zv-eyebrow">Principles</div><h2 class="zv-h2">Four principles behind the system</h2></div></div>
```
