# Prose

**English** · [Русский](Prose.ru.md)

Post content includes paragraphs, headings, lists, figures, code, a quote, a call to action and adjacent posts.

- Use a 760px column (712px `post-width` plus gutters), `body` at 17/1.6 and 22px gaps.
- Give `h2-post` 14px extra space above. Indent lists 22px (24px for numbered lists), separate items by 8px and use `<strong>` for key terms.
- Figures use a 16px radius and 14px `ink-3` captions. Use `zv-placeholder` with a dashed `line-dashed` border, `bg-soft`, 16:9 aspect ratio and [IMAGE: …] text until an image is available.
- `zv-code` uses 15px monospace `night-text` on `bg-night` with 12px corners and horizontal scrolling.
- Limit `zv-quote` to one per post. Use `violet-ink` on `violet-soft`, `quote` at 21/1.45/500 and 16px corners.
- `zv-aside-cta` uses a `line` border, 20/600 title and one primary button.
- `zv-post-nav` has two cards below a `line-soft` divider. Use 12px corners and align the second card right.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-prose" style="padding:24px">
<p>A Zveno theme is an archive containing precompiled templates.</p>
<h2>Inside the archive</h2>
<ul><li><strong>theme.json</strong> — name, version, block list and theme settings.</li><li><strong>assets/</strong> — styles, fonts and images.</li></ul>
<figure><div class="zv-placeholder" style="aspect-ratio:auto;height:120px">[IMAGE: Themes screen in the Zveno admin panel]</div><figcaption>Installed themes and active theme settings.</figcaption></figure>
<pre class="zv-code">zveno theme build</pre>
<blockquote class="zv-quote">Entries are stored in blocks, so changing themes preserves content.</blockquote>
<aside class="zv-aside-cta"><div><strong>What else Zveno can do</strong><span>Modules, blocks, translations and server-side rendering.</span></div><a class="zv-btn zv-btn--primary" href="#">View features</a></aside>
<nav class="zv-post-nav" aria-label="Adjacent posts"><a href="#"><small>← Previous</small><b>Why we store content in blocks</b></a><a href="#"><small>Next →</small><b>How to write a module</b></a></nav>
</div>
```
