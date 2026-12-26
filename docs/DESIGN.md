# Zveno design resources

**English** · [Русский](DESIGN.ru.md)

Keep the original design assets in `design/` unchanged.

## Files

| File | Purpose |
| --- | --- |
| `system/tokens.css` | Design tokens as CSS variables |
| `system/tokens.json` | The same tokens as JSON |
| `system/zveno.css` | Base styles and component classes |
| `system/components/*.md` | Components and states |
| `icons/*.svg` | Interface icons |
| `zveno-logo.svg`, `zveno-logo-dark.svg` | Full logos for light and dark backgrounds |
| `zveno-mark.svg`, `zveno-mark-dark.svg` | Standalone marks for light and dark backgrounds |
| `zveno-mark-muted.svg` | Muted standalone mark |

Full logos use `viewBox="0 0 272.61 96"` and marks use `viewBox="0 0 96 96"`.
Preserve the proportions of the supplied SVGs.

## Visual reference

Use the tokens from `system/tokens.css` and the component guides in
`system/components/`. Reference `var(--…)` instead of copying hex values.

- Use Onest with `system-ui, sans-serif` as the fallback.
- Set base shell text to 15px with 1.45 line height and primary screen headings to 28px at weight 600.
- Use a 248px sidebar with `--bg-night`, a `--bg-soft` workspace and `--bg` surfaces.
- Use `--ink` for primary text, `--ink-3` for secondary text and `--blue` for accents.
- Pad main content by 28px at the top, 32px on the sides and 40px at the bottom.

See the individual component guides for sizes and states.

## Layout rules

1. Use the specified design system components, compositions and `zv-*` classes.
2. Share reusable shell, navigation, button, field, table and panel components.
3. Use the supplied logos and local fonts and assets. Avoid remote URLs and `style` attributes.
4. Check component specifications at 1440px. Adapt to narrower screens without losing content. The application width is flexible.
5. Check keyboard navigation, focus, field labels, `alt` text and semantic controls.
6. Only present actions as available once implemented. The task board belongs to stage 6.

## Stage 2 admin panel

- AdminSidebar, AdminToolbar (title, segmented locale control, search and tabs), DataTable, FormField, Panel and StatusBadge follow the design system.
- The sign-in screen, entry layout with side panels, errors, notifications and empty states use token-based `adm-*` classes in `packages/admin/src/admin.css`.
- Buttons, tables, statuses and chips use `zv-btn`, `zv-table`, `zv-tag` and `zv-chip` directly. This narrows stage 2 specification section 4.3. Only Field, Toolbar, Tabs, Segmented and EmptyState have Svelte components in `kit/`.
- Onest loads locally via `design/fonts.css`. The `design/system/tokens.*` files remain unchanged.

## Stage 3 admin panel

- EditorBlock uses `zv-block`, a type chip and `zv-icon-btn` reorder and remove controls, `zv-block__grid` fields and a `zv-btn--add` button. The `zv-block__format` toolbar supports bold, italic, links, lists, numbered lists, headings and quotes.
- The media library uses MediaTile and Panel. It combines `zv-dropzone` with a `zv-media-grid` of `zv-media` tiles (480px WebP previews and captions such as “1920 × 1080 · 240 KB”). The right panel contains alt text for each language.
- The image picker opens a `<dialog>` via `showModal()` with a title, search, shared upload area and grid, Select and Cancel. Its `::backdrop` uses `color-mix` with `--bg-night`. The link URL field also uses tokens. The `adm-dialog*` and `adm-rich-text*` classes live in `packages/admin/src/admin.css` without dedicated design system components.
- Image blocks use `zv-pick` to choose media, then show a preview, filename, Replace, Remove and a block-specific alt field.
- Tiptap headings, lists, quotes and links use tokens with `injectCSS: false`. No tokens or other files in `design/system/` changed.

## Stage 1 scope

Build the public theme and admin panel from Svelte components, the
[design system](../design/system/README.md), SVGs and fonts. The repository
no longer keeps or uses HTML mockups as references.

The theme and admin panel share Onest in `design/fonts/` through local
URLs in `design/fonts.css`. CMS fixtures store page content as JSON blocks.
Placeholder illustrations in the examples do not imply upload support.
