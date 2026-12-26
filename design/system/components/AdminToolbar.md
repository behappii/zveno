# AdminToolbar

**English** · [Русский](AdminToolbar.ru.md)

The admin toolbar places the heading and actions above the filter tabs.

- In `zv-toolbar` align the H1 (28/600, −0.02em) left. Align `zv-toolbar__actions` right with 10px gaps and the primary action last.
- `zv-segmented` selects the content language. Use `line-soft`, 10px radius, 3px padding and 38px buttons. The selected button uses `bg`, `ink` at 600 and `aria-pressed`.
- The 240×44px `zv-input--search` placeholder matches its `aria-label`.
- Give `zv-tabs` a 44px height and `line` bottom border. Mark the selected tab with a 2px `blue` line and `ink` at 600. Use `ink-3` for other tabs.

## Example markup

Use `.zv-admin` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack zv-soft" style="gap:20px"><div class="zv-toolbar"><h1>Entries</h1><div class="zv-toolbar__actions">
<div class="zv-segmented" role="group" aria-label="Content language"><button type="button" aria-pressed="true">RU</button><button type="button" aria-pressed="false">EN</button></div>
<input class="zv-input zv-input--search" type="search" aria-label="Search entries" placeholder="Search entries"><a class="zv-btn zv-btn--admin zv-btn--primary" href="#">New entry</a></div></div>
<div class="zv-tabs"><button type="button" aria-pressed="true">All</button><button type="button" aria-pressed="false">Published</button><button type="button" aria-pressed="false">Drafts</button><button type="button" aria-pressed="false">In review</button></div></div>
```
