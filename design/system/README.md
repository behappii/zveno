# Zveno design system

**English** · [Русский](README.ru.md)

Use this reference for the public site and the admin panel. Both share
Onest, a blue palette and a mark made of two links and a central dot.

## Files

| File | Contents |
|---|---|
| `tokens.css` | Load first for CSS variables such as `--blue`, `--space-24` and `--radius-card` and `.t-*` text styles. |
| `zveno.css` | Onest (Google Fonts) and `zv-*` classes. Load after `tokens.css`. |
| `tokens.json` | The same tokens as data. Check `usage` to choose between them. |
| `components/*.md` | Rules and HTML examples for each component. |
| `../zveno-*.svg` | Logos and marks. See [icons](../icons/README.md) for interface assets. |

## Implementation

- Reference colors, spacing, radii and dimensions through `var(--token)`. Use literal values only where the token documentation specifies them.
- Check `components/` first. Reuse existing markup and `zv-*` classes. Build missing components from tokens following adjacent patterns.
- Use `.zv-site` (17/1.6) for the public root and `.zv-admin` (15/1.45) for admin.
- Separate surfaces with 1px `--line` borders or `--bg-soft` fills. Show selection with a 2px `--blue` border. Avoid gradients and shadows.
- Use `:focus-visible` with a 3px `--focus` outline and 3px offset. Use `--focus-night` on `--bg-night`. Keep targets at least 44px.
- Follow the [writing guidelines](#writing-guidelines) for interface copy.

## Components

- [`AboutRows`](components/AboutRows.md) — The About page pairs a heading on the left with definitions or a roadmap on the right.
- [`AdminSidebar`](components/AdminSidebar.md) — The dark sidebar groups core and module navigation above the user profile.
- [`AdminToolbar`](components/AdminToolbar.md) — The admin toolbar places the heading and actions above the filter tabs.
- [`Button`](components/Button.md) — Use a blue primary button, an outlined secondary button, a light variant on dark surfaces and red for deletion.
- [`ColorPicker`](components/ColorPicker.md) — The basic theme accent picker offers a fixed brand palette.
- [`CtaBand`](components/CtaBand.md) — The dark call to action spans the home page above the footer or sits inside a card on the About page.
- [`DataTable`](components/DataTable.md) — Admin lists combine linked titles, muted metadata, language chips and status labels.
- [`EditorBlock`](components/EditorBlock.md) — An entry block has a type label, reorder controls, fields or text, and an Add block action below.
- [`EmptyState`](components/EmptyState.md) — An empty archive shows a muted mark, heading, explanation and one secondary action.
- [`FeatureCard`](components/FeatureCard.md) — A feature card pairs a tinted icon tile with a title and one or two sentences.
- [`FormField`](components/FormField.md) — Admin fields include labeled inputs, a large title field, checkboxes and a media picker.
- [`Hero`](components/Hero.md) — The home page opens with a tag, H1, lead, two buttons and an illustrated panel with a legend.
- [`InfoCard`](components/InfoCard.md) — Home and About pages use cards for principles, system parts, modules and code.
- [`LangSwitch`](components/LangSwitch.md) — The RU / EN switcher appears in the header and footer. Posts can also link to a translation.
- [`MediaTile`](components/MediaTile.md) — The media library pairs file tiles with a drop zone above the grid.
- [`NotFound`](components/NotFound.md) — The 404 page offers a short explanation and two ways back.
- [`Panel`](components/Panel.md) — An overview panel combines a heading, source chip, metrics, items awaiting action and key-value pairs.
- [`PostCard`](components/PostCard.md) — A journal card shows category, date, linked title, summary and a Read link.
- [`PostHeader`](components/PostHeader.md) — A post header links back to the journal and includes category, date, H1, lead and an optional translation.
- [`Prose`](components/Prose.md) — Post content includes paragraphs, headings, lists, figures, code, a quote, a call to action and adjacent posts.
- [`SectionHeading`](components/SectionHeading.md) — A section heading combines an uppercase eyebrow, large H2 and optional paragraph.
- [`SiteFooter`](components/SiteFooter.md) — The dark footer contains the mark, a short menu, the language switcher and copyright.
- [`SiteHeader`](components/SiteHeader.md) — The site header places the Zveno mark and name on the left and navigation and language controls on the right.
- [`StatusBadge`](components/StatusBadge.md) — Admin status pills and compact chips identify languages, modules and block types.
- [`Tag`](components/Tag.md) — Pill tags identify categories, technologies, roadmap stages and topics.
- [`TextLink`](components/TextLink.md) — Links use blue in body text, dark text in menus and light text on dark surfaces.
- [`ThemeCard`](components/ThemeCard.md) — An installed theme card shows a schematic thumbnail, name, version and actions.

## Writing guidelines

- Write short sentences with one idea each. For example, “The core handles requests, users, the database and files. Modules define your content.”
- Describe behavior precisely. “Install the theme from a ZIP and activate it without rebuilding or restarting the server.”
- Address readers as “you” and refer to the project team as “we”. In Russian, use lowercase “вы”.
- Use sentence case for headings and controls. Apply uppercase through CSS only to eyebrows and sidebar group labels.
- Describe the action or destination in button text, such as “Publish”, “Upload theme (.zip)” and “Back to home”.
- Avoid exclamation marks and emoji. Use text arrows such as “Read →” and “← Journal”.
- In Russian use guillemets, spaced dashes and the letter ё. Use full site dates and shorter admin dates such as “today, 15:20”, “yesterday” and “2 Oct”.
- Use consistent terms for core, module, theme, block, entry, journal, media library and translation. Keep technology names such as Node.js, Svelte and Postgres intact.
- Use uppercase bracketed placeholders such as [IMAGE: Themes screen in the Zveno admin panel] and [VERSION].
- Each translation has its own URL. Link only to published translations.

## Color

- Use `bg` for white surfaces and `bg-soft` for the hero, alternate sections and admin workspace. Alternate them on the home page and finish with `bg-night` for the CTA and footer. Use the same dark surface for code and the sidebar.
- Use `ink` for headings and body text, `ink-2` for leads and descriptions and `ink-3` for dates, captions and metadata. On dark surfaces use `night-ink`, `night-text` and `night-muted`.
- Use `blue` for primary actions, links, eyebrows, selection and focus. Hover colors are `blue-hover` for buttons and `link-hover` (`blue-deep`) for links.
- Pair tinted backgrounds with dark text using `blue-soft`/`blue-deep`, `violet-soft`/`violet-deep`, `cyan-soft`/`cyan-deep` and `gray-soft`/`gray-deep`. Reserve pure `violet` and `cyan` for the mark.
- Blue identifies News, Published and CMS. Violet identifies Article, In review and Core. Cyan identifies modules, images and the task board. Gray identifies Draft, Planned and Postgres.
- Use `line` for cards and panels, `line-soft` for headers and row dividers, `line-faint` for table rows, `line-control` for controls, and `line-dashed` or `line-dashed-blue` for placeholders and drop zones.
- Reserve `danger` for deletion. The designs define no success or warning colors. Use `night-*` within the light theme for dark sections.
- Text contrast is at least 4.5:1. Examples include `ink-3` on `bg-soft` (5.6:1) and `blue` on `bg` (5.5:1). Darken `line-control` (1.5:1) and `night-border` (2.1:1) where control boundaries require 3:1 contrast.

## Typography

- Use Onest 400/500/600 with `system-ui` fallback. Reserve `ui-monospace`, SF Mono, Menlo and Consolas for code.
- Use weight 600 for headings. Tracking is −0.035em for `h1`, −0.025em for `h2`, −0.02em for `h2-post` and `h2-side`, −0.015em for 24px cards and −0.04em for the wordmark.
- Public `body` uses 17/1.6. Use `ink-2` and a 34em maximum for `lead` (20px) and `lead-post` (21px). Use 16px for `body-card` and 14/1.5 for `small`.
- Use `admin-body` 15/1.45, `admin-h1` 28px, `admin-h2` 18px and `admin-label` 13/500.
- Scale with `clamp()` and container width. Ranges are 64–38px for `h1`, 40–28px for `h2` and 168–88px for `display-404`. See token usage notes for formulas.
- Use `eyebrow` at 14/600, 0.06em tracking, uppercase and `blue`.

## Spacing and grid

- Limit `content-width` to 1120px with `space-24` gutters, `post-width` to 712px and `heading-width` to 720px.
- The scale uses `space-4`, `space-8`, `space-12`, `space-20`, `space-24`, `space-36`, `space-48` and `space-88`. Section padding goes from 88px at 1440px to 48px at 390px. Leave 36px before grids and 20px between cards.
- Use `repeat(auto-fit, minmax(240px, 1fr))` for four cards and `minmax(300px, 1fr)` for features and journal entries. Combine `flex-wrap` with `flex-basis` for fluid rows.
- Minimum target size is 44px (`control-admin`). Site buttons use 52px (`control-site`).

## Shape and states

- Use `radius-button` (12px) for site buttons and code, `radius-card` (16px) for cards and quotes, `radius-panel` (24px) for the hero panel and `radius-pill` for tags. Admin controls use `radius-control` (8px), panels and blocks 12px, `radius-tile` 10px and `radius-chip` 6px.
- Use 2px `blue` borders for current modules, active themes, selected blocks and files. Placeholders and drop zones use a 1px dashed border.
- Hover uses `blue-hover`, `line-faint`, `link-hover` or `night-ink` for primary buttons, secondary buttons, links or dark surfaces respectively. Give focused links a 6px radius.
- Use weight 600 and `aria-current` for the current menu item and language, a 2px blue underline for tabs, a white fill for selected segments and blue for sidebar items.
- Let cards grow. Use `overflow-wrap: anywhere` for long words and ellipsis only for filenames in the media library.
- Use EmptyState with a muted mark and one useful action. If adding motion, respect `prefers-reduced-motion`.

## Icons, images and logos

Use 24px line icons with rounded 2px strokes, 44px tinted tiles for features
and 18px bare icons in the editor. Image placeholders use a 16:9 ratio,
`line-dashed`, `bg-soft` and bracketed text. There is no prescribed photography style.

The 200px hero illustration identifies the core in `violet`, site in `blue`
and module in `cyan`. Use `night-blue`, `night-cyan` and `night-violet` with
a white wordmark on dark surfaces. Mark and type sizes are 34/24px for the
header, 30/22px for the footer and 32/22px for the sidebar. Keep the original
colors and reserve the muted mark for empty states. See [logo usage](logos.md).
