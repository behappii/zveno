import sharp from 'sharp';
import type { Metadata, Sharp } from 'sharp';

export const variantWidths = [480, 960, 1600, 2400] as const;
export const MAX_INPUT_PIXELS = 40_000_000;

export const MAX_FRAMES = 1000;

const TOO_BIG = 'Картинка слишком большая: больше 40 мегапикселей.';

export class UnsupportedImage extends Error {
  constructor(message = 'Файл не похож на картинку JPEG, PNG, WebP, AVIF или GIF.', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'UnsupportedImage';
  }
}

export type ProcessedImage = {
  mime: string; ext: string; width: number; height: number; original: Buffer;
  variants: Array<{ format: 'webp' | 'avif'; width: number; height: number; buffer: Buffer }>;
};

const formats = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' },
  avif: { mime: 'image/avif', ext: 'avif' },
  gif: { mime: 'image/gif', ext: 'gif' },
} as const;

type Format = keyof typeof formats;

function detect(meta: Metadata): Format {
  if (meta.format === 'heif' && meta.compression === 'av1') return 'avif';
  if (meta.format && meta.format in formats && meta.format !== 'heif') return meta.format as Format;
  throw new UnsupportedImage();
}

// sharp/libvips report decoder, format and limit problems with these messages
// ("Input buffer contains unsupported image format", "...corrupt header: gifload_buffer: ...",
// "Input image exceeds pixel limit", "...load_buffer: ..."). Anything else (encoder
// failures such as "webpsave: ...", out of memory, programming errors) is not the
// uploader's fault and propagates unchanged.
function isLimitError(error: unknown): boolean {
  return error instanceof Error && /exceeds pixel limit/i.test(error.message);
}

function isDecoderError(error: unknown): boolean {
  return error instanceof Error
    && /unsupported image format|corrupt header|^Input (buffer|file)|\w+load(_buffer)?:|VipsJpeg|premature end|truncated|Unexpected end/i.test(error.message);
}

function toUnsupported(error: unknown): never {
  if (error instanceof UnsupportedImage) throw error;
  if (isLimitError(error)) throw new UnsupportedImage(TOO_BIG, { cause: error });
  if (isDecoderError(error)) throw new UnsupportedImage(undefined, { cause: error });
  throw error;
}

export async function processImage(input: Buffer): Promise<ProcessedImage> {
  const options = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' as const };
  let meta: Metadata;
  try {
    meta = await sharp(input, { ...options, animated: true }).metadata();
  } catch (error) {
    return toUnsupported(error);
  }
  const format = detect(meta);
  const pages = meta.pages ?? 1;
  const frameHeight = meta.pageHeight ?? meta.height ?? 0;
  if (pages > MAX_FRAMES) throw new UnsupportedImage('Слишком много кадров в анимации.');
  if ((meta.width ?? 0) * frameHeight * pages > MAX_INPUT_PIXELS) throw new UnsupportedImage(TOO_BIG);
  if (pages > 1 && format !== 'gif') {
    throw new UnsupportedImage('Анимированные WebP и AVIF пока не поддерживаются. Загрузите GIF.');
  }
  if (format === 'gif') {
    // Decode every frame once so truncated or corrupt files are refused.
    // Known limitation: GIF bytes are stored as is (spec 3.4), so comment and
    // application extension sections inside the file are not stripped.
    // libvips silently accepts a GIF cut at a frame boundary, so also require the trailer byte (0x3B).
    if (input[input.length - 1] !== 0x3b) throw new UnsupportedImage();
    try {
      await sharp(input, { ...options, animated: true }).raw().toBuffer();
    } catch (error) {
      return toUnsupported(error);
    }
    return { ...formats.gif, width: meta.width!, height: frameHeight, original: input, variants: [] };
  }
  try {
    const base = sharp(input, options).rotate();
    // Re-encoding is the only way to drop metadata (EXIF, GPS, XMP, ICC), so the
    // original is re-encoded at high quality; PNG stays lossless.
    const { data: original, info } = await encodeOriginal(base.clone(), format).toBuffer({ resolveWithObject: true });
    // Ширина оригинала добавляется, только пока он уже самой широкой версии (3.4).
    const widest = variantWidths[variantWidths.length - 1];
    const widths: number[] = variantWidths.filter((width) => width <= info.width);
    if (info.width < widest && !widths.includes(info.width)) widths.push(info.width);
    const variants: ProcessedImage['variants'] = [];
    for (const width of widths) {
      for (const target of ['webp', 'avif'] as const) {
        const resized = base.clone().resize({ width, withoutEnlargement: true });
        const { data, info: out } = await (target === 'webp' ? resized.webp({ quality: 80 }) : resized.avif({ quality: 50 }))
          .toBuffer({ resolveWithObject: true });
        variants.push({ format: target, width: out.width, height: out.height, buffer: data });
      }
    }
    return { ...formats[format], width: info.width, height: info.height, original, variants };
  } catch (error) {
    return toUnsupported(error);
  }
}

function encodeOriginal(image: Sharp, format: Format): Sharp {
  switch (format) {
    case 'jpeg': return image.jpeg({ quality: 90, mozjpeg: true });
    case 'webp': return image.webp({ quality: 90 });
    case 'avif': return image.avif({ quality: 70 });
    default: return image.png();
  }
}
