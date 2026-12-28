# Default theme

**English** · [Русский](README.ru.md)

Zveno's default theme keeps source files in `src/`, template overrides in
`templates/` and static files in `assets/`. The template receives the color
and logo settings defined in `theme.json` through `props.themeSettings`.

`bun run theme:build` builds the theme in `dist/themes/default/1.1.1/`,
creates `dist/default-1.1.1.zip` and installs a copy in `themes/`.
The build uses the shared `themeViteConfig` from `theme-kit`.
