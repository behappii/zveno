# Button

**English** · [Русский](Button.ru.md)

Use a blue primary button, an outlined secondary button, a light variant on dark surfaces and red for deletion.

Use `zv-btn` with `zv-btn--primary`, `zv-btn--secondary`, `zv-btn--on-night` or `zv-btn--danger`. Add `zv-btn--admin` in the admin panel. Use `<a>` for navigation and `<button>` for actions.

| Property | Site | Admin |
|---|---|---|
| Height | 52px (`control-site`) | 44px (`control-admin`) |
| Padding | 0 24px | 0 16px, primary 0 18px |
| Radius | 12px (`radius-button`) | 8px (`radius-control`) |
| Type | 17/600 | 15/500, primary 600 |

- Use one primary action per screen or section with `on-blue` on `blue` and `blue-hover` on hover.
- Secondary buttons use `bg`, `line-control` and `ink`. On hover use `line-faint`.
- On `bg-night` use a transparent background, `night-border` and `night-text` that changes to `night-ink` on hover.
- Delete is admin-only with `danger-line` and `danger`.
- For `:focus-visible` use a 3px `focus` ring with 3px offset, or `focus-night` on dark surfaces.
- Name the action or destination, such as “View features”, “Publish” or “Upload theme (.zip)”. Omit icons and arrows.
- `line-control` and `night-border` fall below 3:1 contrast. Shape and text help identify buttons on light surfaces.

## Example markup

Use `.zv-site` as the page root. The `zv-pad` and `zv-soft` wrappers and inline `padding` or `max-width` styles are for the demo only. Omit them in production.

```html
<div class="zv-pad zv-stack" style="gap:20px">
<div class="zv-row"><a class="zv-btn zv-btn--primary" href="#">View features</a><a class="zv-btn zv-btn--primary is-hover" href="#">Hover</a><a class="zv-btn zv-btn--primary zv-is-focus" href="#">Focus</a>
<a class="zv-btn zv-btn--secondary" href="#">Read the journal</a><a class="zv-btn zv-btn--secondary is-hover" href="#">Hover</a></div>
<div class="zv-row zv-night zv-on-night" style="padding:20px;border-radius:var(--radius-button)"><a class="zv-btn zv-btn--primary" href="#">Read the journal</a><a class="zv-btn zv-btn--on-night" href="#">About</a><a class="zv-btn zv-btn--on-night is-hover" href="#">Hover</a></div>
<div class="zv-row zv-admin"><button class="zv-btn zv-btn--admin zv-btn--primary">Publish</button><button class="zv-btn zv-btn--admin zv-btn--secondary">Preview</button><button class="zv-btn zv-btn--admin zv-btn--danger">Delete</button></div>
</div>
```
