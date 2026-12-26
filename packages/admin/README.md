# Admin

**English** · [Русский](README.ru.md)

The admin panel is a Svelte 5 and Vite application. The build writes to
`dist/admin/` and the core serves it at `/admin`.

## Commands

- `bun run admin:build` builds the panel and checks CSP compliance. It checks
  for inline scripts and styles, `data:` URLs and requests to Google Fonts.
- `bun run admin:watch` rebuilds the panel when files change.

## Module pages

Modules enabled in `site.config.ts` provide menus and pages through
`defineModule({ admin })`. The build collects them in the virtual module
`virtual:zveno-admin` as `menuGroups` and `pages`. Use absolute paths for
page components. A page with `standalone: true` uses the full width without
the sidebar. Provide a way back to the admin panel on that page, including
its loading and error states.

## Styling

- The panel uses `Content-Security-Policy: default-src 'self'`. Use classes
  instead of HTML `style` attributes. Dynamic theme colors use the client
  CSSOM through `style:`, tested in Chrome.
- Custom classes start with `adm-` in `src/admin.css` and `src/theme-settings.css`.
  Use only tokens from the [design system](../../design/system/README.md).
- Load Onest locally through `design/fonts.css`.
