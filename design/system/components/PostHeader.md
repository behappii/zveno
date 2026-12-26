# PostHeader

**English** · [Русский](PostHeader.ru.md)

A post header links back to the journal and includes category, date, H1, lead and an optional translation.

- Use `bg-soft`, a 760px column (`post-width` is 712px), 56px top and 64px bottom padding (32px and 36px at 390px), and an 18px gap.
- Use a single “← Journal” breadcrumb at 15/500, `h1-post` for the title and `lead-post` in `ink-2`.
- Only show the translation row for published translations. See LangSwitch.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-post-head"><div class="zv-post-head__in" style="padding:32px 24px 40px">
<nav class="zv-crumbs" aria-label="Breadcrumbs"><a href="#">← Journal</a></nav>
<div class="zv-meta"><span class="zv-tag zv-tag--violet">Article</span><time datetime="2026-09-28">28 September 2026</time></div>
<h1 class="zv-h1-post">Installing and configuring themes</h1>
<p class="zv-lead-post">How to package a theme, upload it in the admin panel and activate it without restarting the server.</p>
<div class="zv-translation"><span>This post is available in another language</span><a class="zv-link" href="#" lang="en">Read in English</a></div>
</div></div>
```
