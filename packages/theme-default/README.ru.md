# Default theme

[English](README.md) · **Русский**

Базовая тема Zveno. Исходники — `src/`, переопределения шаблонов —
`templates/`, статические файлы — `assets/`. Настройки цвета и логотипа
описаны в `theme.json` и передаются шаблону как `props.themeSettings`.

`bun run theme:build` собирает тему в `dist/themes/default/1.0.0/`,
создаёт `dist/default-1.0.0.zip` и устанавливает копию в `themes/`.
Сборка использует общий `themeViteConfig` из `theme-kit`.
