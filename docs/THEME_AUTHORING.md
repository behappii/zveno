# Authoring Zveno themes

**English** · [Русский](THEME_AUTHORING.ru.md)

Start from Plain, test your theme on a staging site and deliver a ZIP with
the compiled server renderer. You need the Zveno source, Bun 1.5.0 and
`unzip` to inspect the archive. Follow the [quick start](../README.md#quick-start)
to prepare the test site.

## Build a theme from Plain

From the Zveno root, install dependencies and copy Plain to a new sibling
directory. This example assumes `theme-example` is available.

```bash
bun install --frozen-lockfile
test ! -e packages/theme-example && cp -R packages/theme-plain packages/theme-example
```

In the copy, set a theme name, version, admin label and separate package
name. Preserve the remaining fields, including `zveno.extraAssets`.

```bash
bun -e '
const path = "packages/theme-example/";
const manifest = await Bun.file(path + "theme.json").json();
Object.assign(manifest, { name: "theme-example", version: "0.1.1", label: "Theme Example" });
await Bun.write(path + "theme.json", JSON.stringify(manifest, null, 2) + "\n");
const pkg = await Bun.file(path + "package.json").json();
pkg.name = "@zveno/theme-example";
await Bun.write(path + "package.json", JSON.stringify(pkg, null, 2) + "\n");
'
```

For a visible change, replace `· Plain` with `· Theme Example` in
`packages/theme-example/src/Theme.svelte`. Build and inspect the archive.

```bash
bun run cms theme build ./packages/theme-example
unzip -t dist/theme-example-0.1.1.zip
unzip -Z1 dist/theme-example-0.1.1.zip
unzip -p dist/theme-example-0.1.1.zip theme.json
```

The ZIP must contain `theme.json` at its root, `server/index.js` and the
`assets/` files, including `plain.css`, `tokens.css` and `plain-logo.png`.
Check that the manifest says `theme-example` and `0.1.1`. Deliver the entire
ZIP. Zveno imports compiled JavaScript during installation, so administrators
should only upload archives from trusted authors.

## Permissions and upgrades

Apply core migrations and [assign an owner](EXTENSIONS.md#installation-owner).
Rebuild the admin with `bun run admin:build` and restart the server.
Administrators retain
`themes.manage` for colors, logos, previews and activation of installed themes.
Uploading, replacing and removing themes also requires `themes.install`. Rename
any third-party permission using this name before upgrading. A change in letter
case alone (such as `1.0.0-rc.1` to `1.0.0-RC.1`) cannot replace a release.

The default is `THEME_CODE_INSTALL=0`. The server still imports all installed
themes at startup, including inactive ones. Review the entire catalog before
upgrading. Pin a bundle if you trust only that build. To temporarily
allow installation in source mode, set `THEME_CODE_INSTALL=1`, leave `THEME_PIN` empty
and restart the server. Only the owner who signs in after startup can
install server code. Sign in again after each restart to install
a theme. Renewing a previous session does not grant this permission.
After installing, restore `0`, restart the server and reload the admin page.

Application logs record `theme.code` events with the action, user ID, outcome
and HTTP status. A validated manifest supplies the theme name and version.
The SHA-256 digest identifies the uploaded ZIP. Requests denied before body
handling have no archive metadata. Removal has no ZIP digest.

### Pinning a theme and rolling back

With `THEME_PIN=builtin`, the server loads one operator-reviewed bundle directly
from `BUILTIN_THEME_DIR`. The supplied image uses `/app/builtin/default`. Keep
the directory separate from uploaded themes and deny writes by the web process.
On a standalone test site, use the bundle from the previous section.

```bash
BUILTIN_THEME_DIR=dist/themes/theme-example/0.1.1 THEME_PIN=builtin THEME_CODE_INSTALL=0 bun run start
```

The server skips imports from the registry, leaves an empty volume untouched
and preserves the previous selection. Startup fails if the bundle cannot load
or ZIP installation is enabled. Administrators can still change settings.
Switching and previews are disabled. Versions sharing a theme name also share
its settings. To preserve logos for rollback, avoid reusing installed logo
field keys for color fields.

Save the reviewed bundle or image separately from the site backup. To roll
back, restore the previous bundle or clear `THEME_PIN` and restore the old
`BUILTIN_THEME_DIR`, then restart the server. Check all registered themes and
files before clearing the pin. A fresh installation without a registry needs
Default for normal startup.

### Custom theme stores

Add `listThemeSettings(): Promise<Map<string, unknown>>` to custom
`ThemeStore` implementations and the store returned by `forTransaction`.
Read all non-localized `theme.settings.*` values in the same transaction,
including themes outside the registry. Key the map by the theme name without
the prefix. Preserve the internal `$pinned` array of field names saved while
pinned. Existing settings without this array are supported. This protects
hidden colors and media references during rollback. To release a logo, clear
it in a theme version that exposes its field.

## Install and test the theme

To test ZIP installation, start a separate staging site with uploads enabled.

```bash
THEME_PIN= THEME_CODE_INSTALL=1 bun run start
```

1. Sign in as the installation owner and open `/admin/themes`. Click **Upload theme (.zip)**, select `dist/theme-example-0.1.1.zip` and check that the Theme Example card shows `0.1.1`.
2. Click **Preview**. At `/?theme=theme-example` you should see a Theme Example preview banner. Visit another published page in the same session and verify the banner remains. Open the same preview URL in a private window while signed out. The active site theme should appear without the banner.
3. Exit preview, return to **Themes** and click **Activate** on Theme Example. Refresh `/` without `?theme=` in the private window. The page should now load `/themes/theme-example/0.1.1/assets/plain.css`.
4. Check the home page, a published page and a 404 page at 390 and 1440 px. Disable client JavaScript in the public tab and reload. Content, menus and translation links should remain accessible. Follow a published translation link if available.
5. To restore the test site's original appearance, activate Default or the previously active theme.

After edits, increment `version` and upload a new ZIP. The name and version
form part of `themes/<name>/<version>` and the asset URLs. Zveno rejects
duplicate versions. For rollback, use an earlier version of the theme.

## Theme structure

| Path in [Plain](../packages/theme-plain/) | Purpose |
| --- | --- |
| `theme.json` | Name, version, label, description, supported templates and blocks, settings fields |
| `src/server.ts` | SSR entry point exporting `render(template, props)`, which returns `{ head, body }` |
| `src/Theme.svelte` | Shared layout with header, menu, language switcher and asset links |
| `templates/cms/*.svelte` | Module page templates overridden by Plain |
| `blocks/cms/*.svelte`, `src/Entry.svelte` | Block components and the call to the shared `Blocks` component |
| `assets/`, `package.json` | Theme files and `zveno.extraAssets` entries. Use paths relative to the project root or public `@zveno/` package exports. Use `zveno.templateAssets` for files specific to a template, such as `@zveno/cms/search.css` for `cms/search` |

`name` starts with a lowercase ASCII letter and allows lowercase ASCII letters,
digits and hyphens up to 64 characters in total. Use `X.Y.Z` for `version`,
for example `0.1.1`. A prerelease suffix such as `0.2.0-rc.1` is valid.
Names must be unique within each of `templates` and `blocks`. The `settings`
object supports `color` and `logo` fields. Use `{}` for no settings. Default
installer limits are 50 MiB compressed, 200 MiB extracted and 2,000 entries.
See the [manifest schema](../packages/theme-kit/src/manifest.ts) and
[ZIP validation](../packages/kernel/src/themes/archive.ts).

### Templates and fallbacks

The CMS requires `cms/page`, `cms/post`, `cms/archive` and `cms/404`.
Optional templates include `cms/taxonomy`, `cms/search` and `cms/contact`.
Other modules can have additional requirements. At build time,
`virtual:zveno-registry` collects templates from enabled modules and applies
any theme override at `templates/<module>/<template>.svelte`. Default and Plain
use the CMS templates for `cms/contact`, `cms/search` and `cms/taxonomy`.
To customize the form, add `templates/cms/contact.svelte` to your theme.
See the [registry builder](../packages/theme-kit/src/build.ts) and
[CMS templates](../modules/cms/src/index.ts).

An existing ZIP with the four required templates can be installed and
activated if it matches the current format. When an optional template is
absent from the manifest, the CMS renders its own search page, form or
term archive with styles from `/cms-assets/`. The `/contact` route and its
fallback require `contact.enabled` and consent settings in `createCmsModule`.
Fallback styling may differ from the active theme. To use the theme's
template, list it in the manifest, check it with CMS data and rebuild the ZIP.
See [renderer selection](../modules/cms/src/public/render.ts),
[CMS configuration](../modules/cms/src/index.ts) and [form routes](../modules/cms/src/forms/routes.ts).

### Block names and compatibility

Include the owner of each block in `theme.json`. For example, Plain selects
`["cms/hero", "cms/rich-text", "cms/image"]`. The build uses
[Plain’s override](../packages/theme-plain/blocks/cms/hero.svelte) for
`cms/hero`. When `blocks/<module>/<block>.svelte` is absent, it uses the
component supplied by the module.

A module can preserve short keys used in existing entries. For example,
a `news` module with a `blocks.lead` component can declare
`blockAliases: { hero: 'lead' }`. Selecting `news/lead` registers both
`news/lead` and `hero` for the same component. Each alias must point to a
local component of the declaring module. Alias names must be unique across
the site. This example would conflict with [the CMS alias for `hero`](../modules/cms/src/blocks/aliases.ts).

An older manifest listing a short key still selects that key. Modules without
`blockAliases` retain implicit short names for components outside Builder.
Builder always uses qualified keys. The theme’s `blocks` list does not
restrict the Builder catalog.

Update the build tools and modules before rebuilding themes with qualified
names. Existing ZIPs still work. No database migration is needed. The CMS
validates supported versions in either format and stores them under short
keys. Editing adjacent blocks preserves the original `type`, `version` and
`props` of unknown versions. The [Blocks component](../packages/theme-kit/src/Blocks.svelte)
renders a placeholder for unsupported types and versions, including `cta`
in Plain.

### Probing required templates

If your module provides templates, define one function in `templateSamples`
for each key in `templates`. The local key for `shop/product` is `product`.
Include the required fields that a theme reads.

```ts
import { fileURLToPath } from 'node:url';
import { defineModule, type TemplateSample } from '@zveno/module-kit';

const product: TemplateSample = ({ locale }) => ({
  entry: {
    id: 1, type: 'product', locale, slug: 'camera', status: 'published',
    translationGroup: '00000000-0000-4000-8000-000000000001',
    title: 'Camera', data: { sku: 'CAM-1', price: 2500 }, blocks: [],
  },
});

export const shop = defineModule({
  name: 'shop', version: '1.0.0',
  templates: { product: fileURLToPath(new URL('./Product.svelte', import.meta.url)) },
  templateSamples: { product },
});
```

The function receives the site's default language as `locale` and the
theme's archive mode as `archiveMode`. Older themes without that field use
`full`. Return one object containing `entry` or a nonempty array of such
objects. Use `entry: null` for lists or 404 pages. For example, the
[CMS samples](../modules/cms/src/template-samples.ts) cover every content
type and both populated and empty archives. Full archives use `entries`.
Paged archives use `archive.items` and `archive.pagination`.

Generate the data synchronously without database or network access. Use
values that `structuredClone` can copy. The kernel supplies the site,
locale, asset path and default theme settings. It skips `optionalTemplates`.
Modules that omit `templateSamples` keep the previous generic check.

Run `bun run theme:check --build` for both bundled themes. The server also
probes required templates when loading, installing or activating a theme.
If any sample fails during an upgrade, the installed version remains
available. See the [sample types](../packages/module-kit/src/templates.ts).

### Paginated journal archive

With `archiveMode` omitted from the root of `theme.json` or set to `"full"`,
`cms/archive` receives every published entry for the current locale in
`props.entries`, including blocks. The CMS ignores the `page` parameter in
this mode. Installed themes keep that behavior when you upgrade the server.

Upgrade Zveno first. Older manifest validators reject new fields. To switch
a theme to pagination, make these changes in its source.

1. Add `"archiveMode": "paged"` and increment the theme version.
2. Render `props.archive.items`. Each card has `id`, `type`, `locale`,
   `translationGroup`, `slug`, `title`, `publishedAt` and `data` with
   `availableLocales`. Blocks and `props.entries` are absent. To support
   both modes, iterate over `props.archive?.items ?? props.entries ?? []`.
3. Read `page`, `perPage`, `pages` and `total` from `props.archive.pagination`.
   Render regular links for `previous` and `next` when present. Apply
   `safeUrl` as in [Plain](../packages/theme-plain/templates/cms/archive.svelte).
   Installation also tests an empty first page.
4. Keep the previous ZIP and test the upgrade on a staging site. If ZIP
   installation is enabled, upload the release under **Themes**. Updating
   the active theme by name switches the site immediately and removes the
   old files. Use a different name to preview a separate copy alongside it.
   For a pinned theme, follow the [pinning guide](#pinning-a-theme-and-rolling-back).

Build Default 1.1.2 with `bun run cms theme build` and Plain 0.2.1 with
`bun run cms theme build ./packages/theme-plain`. To restore the full archive,
install a saved ZIP that omits `archiveMode` or sets it to `full`. Before
rolling back to a server that lacks support for this field, restore compatible
ZIPs without `archiveMode` for **every** registered theme, including
inactive ones. Older servers validate manifests stored in the database.
Restore a compatible pinned bundle too if you use one.

The CMS serves 20 cards per page, newest posts first. The first page exists
even when empty. Invalid, repeated and out-of-range numbers return 404.
The canonical URL for `/blog?page=1` ends in `/blog`. The second page uses
`/blog?page=2`. Both retain the locale prefix. Language links go to the
first page of the selected locale. Only first pages include `hreflang`
because the contents and lengths of archives can differ across locales.
URLs with query parameters bypass the HTML cache.

### Template data and settings

`TemplateProps` provides data ready to render. Use `entry` for pages and
posts, `entries`, `taxonomy` or `search` for lists, and `form` for forms.
Check for missing data, including a possible `null` entry.

- `settings` contains localized site values such as `site.name`. The CMS supplies
  links with `label` and `href` in `menus.header` and `menus.footer`. Keep their
  order and duplicates. Entry links point to published versions in the current
  language, including in previews. Unpublishing an entry hides its links in
  both menus.
- `themeSettings` combines defaults from `theme.json` with current admin settings. Plain uses `accent` and a `logo` object with `src`, `width`, `height` and `alt`. See the [theme host](../packages/kernel/src/themes/host.ts).
- The site supplies `locale`, `site.locales` and `site.defaultLocale`. The default language has no URL prefix. Other paths start with `/<locale>/`. Use `translations[].href` for language links. Missing translations return 404. A dictionary can hold theme UI strings, as in Plain.
- `assetBase` contains `/themes/<name>/<version>/assets`. Use it for theme assets, for example ``href={`${assetBase}/plain.css`}`` in Svelte.

Keep templates within the `theme-kit` contract. Leave PostgreSQL queries,
Drizzle and internal core APIs to modules. Render JSON rich text with
`RichText`. Use `safeUrl` for URLs and `safeLinkUrl` for text links.
See [theme-kit](../packages/theme-kit/src/index.ts), [Plain's layout](../packages/theme-plain/src/Theme.svelte)
and [locale configuration](../site.locales.ts).

### Design, assets and CSP

Use Zveno components and CSS tokens. Keep CSS, fonts, images and logos local.
Plain includes `tokens.css` via `zveno.extraAssets`. For local Onest and logos,
copy the relevant entries from Default and reference the CSS via `assetBase`.
See the [design system](../design/system/README.md), [design guide](DESIGN.md)
and [Default assets](../packages/theme-default/package.json).

Standard CMS pages render on the server and work without client JavaScript
by default. The contact form's CSP forbids scripts. Use a standard HTML form
and local resources as in the CMS template. Check route-specific CSP before adding remote
resources. The admin CSP blocks inline styles and can allow a separate media
origin for S3. See [the CMS form](../modules/cms/templates/Contact.svelte),
[form CSP](../modules/cms/src/forms/render.ts) and [admin CSP](../packages/kernel/src/admin-static.ts).
