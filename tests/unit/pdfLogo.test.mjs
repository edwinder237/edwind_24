// Run with: node --test tests/unit/pdfLogo.test.mjs
// The schedule's PDF places the organization's logo only as a PNG that sharp made. Every logo (PNG,
// JPEG or WebP by its real signature) goes through sharp within limits: bytes, a header read first,
// pixels, time, one frame. Anything else, or any failure, gives no logo.
// Made-up pictures only, made here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import sharp from 'sharp';

register('../helpers/routeLoader.mjs', import.meta.url);
const { placeableLogo, imageSignature, MAX_LOGO_PIXELS, MAX_LOGO_BYTES, LOGO_TIME_LIMIT_MS } = await import('../../src/lib/projects/pdfLogo.js');

const asData = (type, bytes) => `data:image/${type};base64,${bytes.toString('base64')}`;
const picture = (width, height, color = '#1d4f91') => sharp({ create: { width, height, channels: 3, background: color } });
const pngOf = async (data) => Buffer.from(data.split(',')[1], 'base64');

test('PNG and JPEG are redrawn by sharp too: only its own PNG reaches the document', async () => {
  for (const [type, bytes] of [['png', await picture(300, 100).png({ compressionLevel: 0 }).toBuffer()], ['jpeg', await picture(300, 100).jpeg().toBuffer()]]) {
    const placed = await placeableLogo(asData(type, bytes));
    assert.match(placed, /^data:image\/png;base64,/, type);
    assert.notEqual(placed, asData(type, bytes), `${type} is not passed through as it came`);
    const meta = await sharp(await pngOf(placed)).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['png', 300, 100], type);
  }
});

/** A PNG of a few bytes whose header claims a huge picture. */
function hugeHeaderPng(width, height) {
  const crc = (buffer) => { let c = ~0; for (const byte of buffer) { c ^= byte; for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])), chunk('IEND', Buffer.alloc(0))]);
}

test('a tiny PNG that claims 30000 x 30000 pixels is refused at its header, quickly and without the memory', async () => {
  const bomb = hugeHeaderPng(30000, 30000);
  assert.ok(bomb.length < 100, `${bomb.length} bytes`);
  const before = process.memoryUsage().rss;
  const started = Date.now();
  assert.equal(await placeableLogo(asData('png', bomb)), null);
  // Refused at the header, not by the time limit: well before it, whatever the machine
  assert.ok(Date.now() - started < LOGO_TIME_LIMIT_MS, `${Date.now() - started} ms`);
  assert.ok(process.memoryUsage().rss - before < 200 * 1024 * 1024, 'no picture was drawn');
  // Just under the limit in each side, but over it in pixels
  assert.equal(await placeableLogo(asData('png', hugeHeaderPng(5000, 5000))), null);
});

test('the real signature decides: other formats, and a type that does not match, give no logo', async () => {
  const png = await picture(30, 10).png().toBuffer();
  assert.equal(imageSignature(png), 'png');
  assert.equal(imageSignature(await picture(30, 10).jpeg().toBuffer()), 'jpeg');
  assert.equal(imageSignature(await picture(30, 10).webp().toBuffer()), 'webp');
  assert.equal(await placeableLogo(asData('jpeg', png)), null, 'a PNG called JPEG');
  assert.equal(await placeableLogo(asData('webp', png)), null, 'a PNG called WebP');
  const others = {
    gif: await picture(30, 10).gif().toBuffer(),
    tiff: await picture(30, 10).tiff().toBuffer(),
    svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>'),
  };
  for (const [name, bytes] of Object.entries(others)) {
    assert.equal(imageSignature(bytes), null, name);
    for (const declared of ['png', 'jpeg', 'webp']) assert.equal(await placeableLogo(asData(declared, bytes)), null, `${name} called ${declared}`);
  }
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
  assert.equal(MAX_LOGO_PIXELS, 16_000_000);
  assert.equal(MAX_LOGO_BYTES, 512 * 1024);
  assert.equal(LOGO_TIME_LIMIT_MS, 3000);
  // Small in bytes, huge in pixels
  const huge = await picture(5000, 5000, '#ffffff').webp({ quality: 1 }).toBuffer();
  assert.ok(huge.length < MAX_LOGO_BYTES, `${huge.length} bytes`);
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
