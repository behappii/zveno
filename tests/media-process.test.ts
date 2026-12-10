import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { MAX_INPUT_PIXELS, processImage, UnsupportedImage, variantWidths } from '../packages/kernel/src/media/process.ts';
import { animatedGif, animatedWebp, avif, gif, jpeg, noisyJpeg, png, svg, webp } from './helpers/images.ts';

test('creates WebP and AVIF variants not wider than the original', async () => {
  const result = await processImage(await jpeg(2000, 1000));
  assert.deepEqual([result.mime, result.ext, result.width, result.height], ['image/jpeg', 'jpg', 2000, 1000]);
  const widths = [...new Set(result.variants.map((variant) => variant.width))];
  assert.deepEqual(widths, [480, 960, 1600, 2000]);
  for (const variant of result.variants) {
    const meta = await sharp(variant.buffer).metadata();
    assert.equal(meta.width, variant.width);
    assert.equal(variant.format === 'webp' ? meta.format : meta.compression, variant.format === 'webp' ? 'webp' : 'av1');
  }
  assert.deepEqual(variantWidths, [480, 960, 1600, 2400]);
});

test('small images get one variant at their own width', async () => {
  const result = await processImage(await png(300, 200));
  assert.deepEqual(result.variants.map((v) => `${v.format}:${v.width}`).sort(), ['avif:300', 'webp:300']);
});

test('rotates by EXIF and strips metadata', async () => {
  const result = await processImage(await jpeg(300, 200, { orientation: 6, exifMarker: 'secret-marker' }));
  assert.deepEqual([result.width, result.height], [200, 300]);
  const meta = await sharp(result.original).metadata();
  assert.equal(meta.exif, undefined);
  assert.equal(result.original.includes('secret-marker'), false);
  for (const variant of result.variants) assert.equal(variant.buffer.includes('secret-marker'), false);
});

test('keeps GIF as is without variants', async () => {
  const input = await gif(40, 30);
  const result = await processImage(input);
  assert.deepEqual([result.mime, result.ext, result.width, result.height, result.variants.length], ['image/gif', 'gif', 40, 30, 0]);
});

test('refuses non-images, SVG and pixel bombs', async () => {
  await assert.rejects(() => processImage(Buffer.from('just text pretending to be a jpg')), UnsupportedImage);
  await assert.rejects(() => processImage(svg), UnsupportedImage);
  const huge = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(8000 * 6000 > MAX_INPUT_PIXELS);
  await assert.rejects(() => processImage(huge), { name: 'UnsupportedImage', message: 'Картинка слишком большая: больше 40 мегапикселей.' });
});

test('counts pixels over all animation frames', async () => {
  const input = await animatedGif(3, 4000, 4000);
  await assert.rejects(() => processImage(input), { name: 'UnsupportedImage', message: 'Картинка слишком большая: больше 40 мегапикселей.' });
});

test('rejects animations with too many frames', async () => {
  const input = await animatedGif(1001, 1, 1);
  await assert.rejects(() => processImage(input), { name: 'UnsupportedImage', message: 'Слишком много кадров в анимации.' });
});

test('accepts a small animated GIF as is, with per-frame height', async () => {
  const input = await animatedGif(3, 40, 30);
  const result = await processImage(input);
  assert.deepEqual([result.mime, result.width, result.height, result.variants.length], ['image/gif', 40, 30, 0]);
  assert.equal(result.original, input);
});

test('rejects animated WebP', async () => {
  const input = await animatedWebp(3, 40, 30);
  await assert.rejects(() => processImage(input), {
    name: 'UnsupportedImage',
    message: 'Анимированные WebP и AVIF пока не поддерживаются. Загрузите GIF.',
  });
});

test('rejects a truncated GIF', async () => {
  const input = await animatedGif(3, 200, 200);
  await assert.rejects(() => processImage(input.subarray(0, Math.floor(input.length / 2))), UnsupportedImage);
  await assert.rejects(() => processImage(input.subarray(0, input.length - 1)), UnsupportedImage);
  await assert.rejects(() => processImage(input.subarray(0, 100)), UnsupportedImage);
});

test('detects WebP, AVIF and PNG and makes variants', async () => {
  for (const [input, mime] of [[await webp(300, 200), 'image/webp'], [await avif(300, 200), 'image/avif'], [await png(300, 200), 'image/png']] as const) {
    const result = await processImage(input);
    assert.equal(result.mime, mime);
    assert.deepEqual(result.variants.map((v) => `${v.format}:${v.width}`).sort(), ['avif:300', 'webp:300']);
  }
});

test('keeps the re-encoded JPEG original at high quality', async () => {
  // Heuristic: on noisy content, quality 90 + mozjpeg is clearly larger than a plain quality 85 encode.
  const input = await noisyJpeg(2000, 1000);
  const result = await processImage(input);
  const reference = await sharp(input).jpeg({ quality: 85 }).toBuffer();
  assert.ok(result.original.length > reference.length, `${result.original.length} <= ${reference.length}`);
});

test('wide images get only the standard widths, never a variant wider than 2400', async () => {
  const result = await processImage(await jpeg(3000, 100));
  assert.deepEqual([...new Set(result.variants.map((variant) => variant.width))], [480, 960, 1600, 2400]);
});
