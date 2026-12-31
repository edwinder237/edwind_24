// Run with: node --test tests/unit/pdfLogo.test.mjs
// The schedule's PDF places the organization's logo as PNG or JPEG. A WebP logo is turned into a
// PNG within limits (bytes, pixels, time, one frame); anything else, or any failure, gives no logo.
// Made-up pictures only, made here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import sharp from 'sharp';

register('../helpers/routeLoader.mjs', import.meta.url);
const { placeableLogo, MAX_WEBP_PIXELS, MAX_WEBP_BYTES, WEBP_TIME_LIMIT_MS } = await import('../../src/lib/projects/pdfLogo.js');

const asData = (type, bytes) => `data:image/${type};base64,${bytes.toString('base64')}`;
const picture = (width, height, color = '#1d4f91') => sharp({ create: { width, height, channels: 3, background: color } });
const pngOf = async (data) => Buffer.from(data.split(',')[1], 'base64');

test('PNG and JPEG are placed as they are', async () => {
  const png = asData('png', await picture(300, 100).png().toBuffer());
  const jpeg = asData('jpeg', await picture(300, 100).jpeg().toBuffer());
  assert.equal(await placeableLogo(png), png);
  assert.equal(await placeableLogo(jpeg), jpeg);
});

test('a WebP logo becomes a PNG of the same picture, no larger than needed', async () => {
  const webp = asData('webp', await picture(300, 100).webp().toBuffer());
  const placed = await placeableLogo(webp);
  assert.match(placed, /^data:image\/png;base64,/);
  const meta = await sharp(await pngOf(placed)).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ['png', 300, 100]);
  const { dominant } = await sharp(await pngOf(placed)).stats();
  [0x1d, 0x4f, 0x91].forEach((value, i) => assert.ok(Math.abs([dominant.r, dominant.g, dominant.b][i] - value) <= 16, 'the same colour'));

  const large = asData('webp', await picture(2400, 800).webp({ quality: 10 }).toBuffer());
  const shrunk = await sharp(await pngOf(await placeableLogo(large))).metadata();
  assert.deepEqual([shrunk.width, shrunk.height], [600, 200]);
});

test('an animated WebP gives its first frame only', async () => {
  const frames = await Promise.all(['#ff0000', '#00ff00', '#0000ff'].map((color) => picture(60, 40, color).png().toBuffer()));
  const animated = await sharp(frames, { join: { animated: true } }).webp({ loop: 0, delay: [100, 100, 100] }).toBuffer();
  assert.ok((await sharp(animated).metadata()).pages >= 3, 'the made-up file is animated');
  const placed = await pngOf(await placeableLogo(asData('webp', animated)));
  const meta = await sharp(placed).metadata();
  assert.deepEqual([meta.width, meta.height, meta.pages ?? 1], [60, 40, 1], 'one frame, not the frames stacked');
  const { dominant } = await sharp(placed).stats();
  assert.ok(dominant.r > 200 && dominant.g < 50, 'the first frame (red)');
});

test('too many pixels, too many bytes, too long, or not a picture: no logo, and no failure', async () => {
  assert.equal(MAX_WEBP_PIXELS, 16_000_000);
  assert.equal(MAX_WEBP_BYTES, 512 * 1024);
  assert.equal(WEBP_TIME_LIMIT_MS, 3000);
  // Small in bytes, huge in pixels
  const huge = await picture(5000, 5000, '#ffffff').webp({ quality: 1 }).toBuffer();
  assert.ok(huge.length < MAX_WEBP_BYTES, `${huge.length} bytes`);
  assert.equal(await placeableLogo(asData('webp', huge)), null);
  assert.equal(await placeableLogo(asData('webp', await picture(100, 100).webp().toBuffer()), { maxBytes: 10 }), null);
  // A picture that takes longer than the time it is given
  const slow = asData('webp', await picture(3900, 3900, '#808080').webp({ quality: 1 }).toBuffer());
  assert.equal(await placeableLogo(slow, { timeLimitMs: 1 }), null);
  for (const data of [
    'data:image/webp;base64,UklGRiQAAABXRUJQ', // cut short
    'data:image/webp;base64,',
    asData('svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="#1d4f91"/></svg>')), // a picture sharp could draw: still never placed
    'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    'https://example.test/logo.webp',
    null,
    42,
  ]) assert.equal(await placeableLogo(data), null, String(data));
});
