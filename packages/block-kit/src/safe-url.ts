// Relative URLs are allowed only within this site, never protocol-relative.
export function safeUrl(value: unknown, fallback = '#'): string {
  if (typeof value !== 'string') return fallback;
  const url = value.trim();
  if (/[\u0000-\u0020\u007f\\]/.test(url)) return fallback;
  if ((url.startsWith('/') && !url.startsWith('//')) || url.startsWith('#')) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : fallback;
  } catch {
    return fallback;
  }
}

// mailto:<address> without whitespace or control characters and with exactly one "@".
const MAILTO = /^mailto:[^\s\u0000-\u001f\u007f@]+@[^\s\u0000-\u001f\u007f@]+$/i;

export function isSafeMailto(value: string): boolean {
  return MAILTO.test(value);
}

const notSafe = '\u0000';

// Та же политика, что у safeUrl в теме: http, https, адрес сайта, #якорь.
export function isSafeBlockUrl(value: string): boolean {
  return value === value.trim() && value !== '' && safeUrl(value, notSafe) !== notSafe;
}
