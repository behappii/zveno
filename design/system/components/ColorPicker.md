# ColorPicker

**English** · [Русский](ColorPicker.ru.md)

The basic theme accent picker offers a fixed brand palette.

- Use a `<fieldset>` with a field-label `<legend>`. Make `zv-swatch` circles 44px with a 3px white border. Mark selection with `aria-pressed="true"` and a 2px `blue` outline.
- Give the `blue`, `violet`, `cyan` and `ink` buttons localized color names in `aria-label`.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad"><fieldset style="margin:0;padding:0;border:0"><legend class="zv-field" style="padding:0">Accent color</legend><div class="zv-swatches">
<button class="zv-swatch" type="button" aria-label="Blue" aria-pressed="true" style="background:var(--blue)"></button><button class="zv-swatch" type="button" aria-label="Violet" aria-pressed="false" style="background:var(--violet)"></button><button class="zv-swatch" type="button" aria-label="Cyan" aria-pressed="false" style="background:var(--cyan)"></button><button class="zv-swatch" type="button" aria-label="Navy" aria-pressed="false" style="background:var(--ink)"></button></div></fieldset></div>
```

## Installed theme settings

Read each swatch's `label` and `value` from the manifest field's `presets`.
Allow the full theme palette. Follow the swatches with a Custom color button
using `aria-pressed` that opens a labeled `#RRGGBB` field and native
`input type="color"`. Never preview or save incomplete values. Associate
errors via `aria-describedby`.

If contrast against any `contrastWith` background falls below 4.5:1, display
a nearby `role="status"` message identifying the affected text (white button
text or links on the page), measured ratio and target. Keep Save available.

Show a live heading, link and button with white text below the field.
Set swatch and preview colors with Svelte client-side `style:` directives.
Avoid HTML `style` attributes and `<style>` blocks. Use tokens for layout,
spacing, borders and focus. On narrow screens wrap actions and swatches,
let the input fill the width and maintain 44px targets.
