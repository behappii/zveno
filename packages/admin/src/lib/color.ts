/** WCAG 2.x relative luminance for opaque sRGB colors. */
function luminance(color: string): number {
  if (!/^#[\da-f]{6}$/i.test(color)) throw new TypeError('Ожидается цвет #RRGGBB');
  const channels = [1, 3, 5].map((start) => {
    const channel = parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
export function contrastRatio(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function contrastWarnings(color: string, against: readonly string[], min = 4.5): Array<{ against: string; ratio: number }> {
  return against.map((background) => ({ against: background, ratio: contrastRatio(color, background) }))
    .filter(({ ratio }) => ratio < min);
}
export function formatRatio(ratio: number): string {
  return `${ratio.toFixed(1).replace('.', ',')} : 1`;
}
