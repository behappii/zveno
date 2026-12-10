import { safeUrl } from '../../../../packages/theme-kit/src/index.ts';

const notSafe = '\u0000';

// Та же политика, что у safeUrl в теме: http, https, адрес сайта, #якорь.
export function isSafeBlockUrl(value: string): boolean {
  return value === value.trim() && value !== '' && safeUrl(value, notSafe) !== notSafe;
}
