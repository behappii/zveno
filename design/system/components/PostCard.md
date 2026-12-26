# PostCard

**English** · [Русский](PostCard.ru.md)

A journal card shows category, date, linked title, summary and a Read link.

- `zv-post-card` uses 28px padding, `line`, a 16px radius and 12px gaps. Use a 300px grid minimum and 20px between cards.
- `zv-meta` uses 14px `ink-3`. Pair a category (News `--blue` or Article `--violet`) with a full date in `<time>`, e.g. “6 October 2026”.
- Use `title-card-lg` at 24/600 with `ink` and `link-hover`. Let the card grow for long titles and use `overflow-wrap: anywhere` for unbroken words.
- Align “Read →” links at the bottom with `margin-top: auto`.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad"><div class="zv-grid zv-grid--wide">
<article class="zv-post-card"><div class="zv-meta"><span class="zv-tag zv-tag--blue">News</span><time datetime="2026-10-06">6 October 2026</time></div><h2><a href="#">Launching Zveno 0.1</a></h2><p>The first release includes the core, CMS module, interchangeable themes and two languages.</p><a class="zv-link" href="#">Read →</a></article>
<article class="zv-post-card"><div class="zv-meta"><span class="zv-tag zv-tag--violet">Article</span><time datetime="2026-09-25">25 September 2026</time></div><h2><a href="#">How storing structured blocks instead of HTML affects theme changes</a></h2><a class="zv-link" href="#">Read →</a></article>
</div></div>
```
