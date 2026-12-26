# AboutRows

**English** · [Русский](AboutRows.ru.md)

The About page pairs a heading on the left with definitions or a roadmap on the right.

- In `zv-split` give the H2 (`h2-side`, 32px) `flex: 1 1 240px` and the content `flex: 3 1 420px`. Use a 16px 48px gap and 64px between sections.
- Give `zv-dl` rows a `line-soft` top border and 16px 0 padding. Close the last row with a bottom border. Use weight 600 for terms and `ink-2` for descriptions.
- In `zv-roadmap` pair each stage tag with a line at weight 600. Use `zv-tag--solid` for Now and `--gray` for Next and Later.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack" style="gap:40px">
<section class="zv-split"><h2>Architecture</h2><dl class="zv-dl"><div><dt>Core</dt><dd>Node.js and Fastify handle requests, sessions, roles, media and theme loading.</dd></div><div><dt>Themes</dt><dd>Svelte templates packaged in an archive.</dd></div></dl></section>
<section class="zv-split"><h2>Roadmap</h2><ol class="zv-roadmap"><li><span class="zv-tag zv-tag--sm zv-tag--solid">Now</span><span style="font-weight:600">Version 0.1 includes the core, CMS module, interchangeable themes and two languages</span></li><li><span class="zv-tag zv-tag--sm zv-tag--gray">Next</span><span style="font-weight:600">Site users, task board</span></li></ol></section>
</div>
```
