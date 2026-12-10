const months = [
  'янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.',
  'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.',
];

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const pad = (value: number) => String(value).padStart(2, '0');

// «сегодня, 15:20», «вчера», «2 окт.», для прошлых лет — «31 дек. 2025».
export function relativeDate(value: string | Date, now: Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) return `сегодня, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (days === 1) return 'вчера';
  const short = `${date.getDate()} ${months[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? short : `${short} ${date.getFullYear()}`;
}

export function plural(count: number, forms: readonly [string, string, string]): string {
  const tens = Math.abs(count) % 100;
  const units = tens % 10;
  const form = tens > 10 && tens < 20 ? forms[2]
    : units === 1 ? forms[0]
      : units >= 2 && units <= 4 ? forms[1] : forms[2];
  return `${count} ${form}`;
}
