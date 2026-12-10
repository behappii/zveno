// Дизайн-система подключает Onest с Google Fonts. Админка берёт локальные файлы
// из design/fonts.css, поэтому внешний импорт при сборке убирается.
export function stripRemoteFonts(css: string): string {
  return css.replace(/@import\s+url\((['"]?)https?:\/\/fonts\.googleapis\.com[^)]*\1\)\s*;\s*/g, '');
}
