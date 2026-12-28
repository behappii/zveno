// Both fallback servers serve only the local faces referenced by fonts.css.
export const onestFonts = [
  'latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'math', 'vietnamese', 'symbols',
].map((name) => {
  const file = `fonts/onest-${name}.woff2`;
  return { file, url: new URL(file, import.meta.url) };
});
