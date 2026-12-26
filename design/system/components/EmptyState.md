# EmptyState

**English** · [Русский](EmptyState.ru.md)

An empty archive shows a muted mark, heading, explanation and one secondary action.

- Center `zv-empty` on `bg-soft` with a 1px dashed `line-dashed` border, 16px radius, 40px 28px padding and 12px gaps.
- The 56px `zveno-mark-muted.svg` uses `line-dashed` for the outline and dot and `line-control` for the module link.
- State what is empty in a 24/600 heading. Explain why and when content might appear in 16px `ink-2` up to 26em wide. Link to available content with `zv-btn--secondary`.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad"><div class="zv-empty"><svg width="56" height="56" viewBox="0 0 96 96" aria-hidden="true"><path d="M40 16 H36 A20 20 0 0 0 16 36 V60 A20 20 0 0 0 36 80 H60 A20 20 0 0 0 80 60 V56" fill="none" style="stroke:var(--line-dashed)" stroke-width="14" stroke-linecap="round"/><path d="M62 10 H66 A20 20 0 0 1 86 30 V34" fill="none" style="stroke:var(--line-control)" stroke-width="14" stroke-linecap="round"/><circle cx="48" cy="48" r="9" style="fill:var(--line-dashed)"/></svg><div class="zv-empty__title">No journal entries yet</div><div class="zv-empty__text">The first posts will appear here. Posts in this language may be published later.</div><button class="zv-btn zv-btn--secondary" type="button">Back to home</button></div></div>
```
