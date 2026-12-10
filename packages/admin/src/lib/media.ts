export type MediaVariantView = { format: 'webp' | 'avif'; width: number; url: string };

export type MediaItem = {
  id: number;
  url: string;
  width: number;
  height: number;
  mime: string;
  size: number;
  originalName: string;
  alt: Record<string, string>;
  uploadedBy: number | null;
  createdAt: string;
  variants: MediaVariantView[];
  usage?: Array<{ label: string; href?: string }>;
};

export type UploadFailure = { name: string; message: string };

const decimal = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return String(rounded).replace('.', ',');
};

// «240 КБ», «1,2 МБ»: до 1 КБ — байты, далее одна значащая десятая.
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${decimal(bytes / 1024)} КБ`;
  return `${decimal(bytes / (1024 * 1024))} МБ`;
}

export function mediaCaption(item: Pick<MediaItem, 'width' | 'height' | 'size'>): string {
  return `${item.width} × ${item.height} · ${formatSize(item.size)}`;
}

// Превью для сетки: WebP шириной 480, иначе оригинал (например, GIF без вариантов).
export function thumbnailUrl(item: Pick<MediaItem, 'url' | 'variants'>): string {
  return item.variants.find((variant) => variant.format === 'webp' && variant.width === 480)?.url ?? item.url;
}

export function defaultAlt(item: Pick<MediaItem, 'alt'>, locale: string): string {
  return item.alt[locale] ?? '';
}

export type MediaPageResult = {
  items: MediaItem[];
  total: number;
  page: number;
  perPage: number;
  locales: string[];
};

export const uploadAccept = 'image/jpeg,image/png,image/webp,image/avif,image/gif';

export type UploadRow = {
  id: number;
  name: string;
  state: 'queued' | 'uploading' | 'processing' | 'done' | 'error';
  percent: number;
  message?: string;
};

// Текст строки очереди загрузки: «В очереди», «37 %», «Обработка…», «Готово» или сообщение об ошибке.
export function uploadLabel(row: Pick<UploadRow, 'state' | 'percent' | 'message'>): string {
  if (row.state === 'queued') return 'В очереди';
  if (row.state === 'uploading') return `${Math.max(0, Math.min(100, Math.round(row.percent)))} %`;
  if (row.state === 'processing') return 'Обработка…';
  if (row.state === 'done') return 'Готово';
  return row.message || 'Не удалось загрузить файл.';
}
