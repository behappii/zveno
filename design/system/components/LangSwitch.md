# LangSwitch

**English** · [Русский](LangSwitch.ru.md)

The RU / EN switcher appears in the header and footer. Posts can also link to a translation.

- Give `zv-lang` a `role="group"` and localized `aria-label`. Mark the current language with `aria-current` and `ink` at 600 without a link. Use `ink-3` at 500 for the alternative.
- Hide the slash from assistive technology with `aria-hidden` and use `line-dashed`. In `zv-lang--night` use `night-ink`, `night-text` and `night-sep` respectively.
- Omit the alternate language and translation row when no translation is published.
- Use `zv-translation` (15px `ink-3`) and `zv-link` with `lang` and `hreflang`.
- Display uppercase language codes RU and EN without flags.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack" style="gap:6px">
<div class="zv-count">Translation available</div>
<div class="zv-lang"><a href="#" aria-current="true" lang="ru">RU</a><span class="zv-lang__sep" aria-hidden="true">/</span><a href="#" lang="en">EN</a></div>
<div class="zv-count">Translation unavailable</div>
<div class="zv-lang"><a href="#" aria-current="true" lang="ru">RU</a></div>
<div class="zv-translation"><span>This post is available in another language</span><a class="zv-link" href="#" lang="en" hreflang="en">Read in English</a></div>
</div>
```
