import sharp from 'sharp';

export function jpeg(width: number, height: number, options: { orientation?: number; exifMarker?: string } = {}) {
  let image = sharp({ create: { width, height, channels: 3, background: '#336699' } }).jpeg();
  if (options.orientation || options.exifMarker) {
    image = image.withMetadata({
      orientation: options.orientation,
      exif: options.exifMarker ? { IFD0: { Copyright: options.exifMarker, Artist: options.exifMarker } } : undefined,
    });
  }
  return image.toBuffer();
}

export const png = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 4, background: '#ffffff00' } }).png().toBuffer();
export const gif = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#ff0000' } }).gif().toBuffer();
export const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');

const solid = (color: string, w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();

async function frames(count: number, w: number, h: number) {
  const colors = ['#ff0000', '#00ff00', '#0000ff'];
  return Promise.all(Array.from({ length: count }, (_, index) => solid(colors[index % 3]!, w, h)));
}

export async function animatedGif(count: number, w: number, h: number) {
  return sharp(await frames(count, w, h), { join: { animated: true } }).gif().toBuffer();
}

export async function animatedWebp(count: number, w: number, h: number) {
  return sharp(await frames(count, w, h), { join: { animated: true } }).webp().toBuffer();
}

export const webp = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#336699' } }).webp().toBuffer();
export const avif = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#336699' } }).avif().toBuffer();

export const noisyJpeg = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 40 } } })
    .jpeg({ quality: 100 }).toBuffer();
