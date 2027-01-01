// Run with: node --test tests/unit/imageRoutes.test.mjs
// Image saving: only place photos from Google's photo service, only real
// pictures by content, each route in its own folder, names made by the server.
// Calls both route handlers with a fake network (no real request is made).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

process.env.GOOGLE_MAPS_API_KEY = 'test-maps-key';
process.env.CLOUDFLARE_ACCOUNT_ID = 'test-account';
process.env.R2_TOKEN = 'test-token';
globalThis.prisma = { usage_logs: model([]) };

const images = await import('../../src/lib/images/safeImages.js');
const { sniffImageType, imageKey, IMAGE_KEY_PATTERN, readUploadedImage, readPlacePhotoRequest, fetchPlacePhoto, MAX_REDIRECTS } = images;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const GIF = Buffer.from('GIF89a......', 'latin1');
const WEBP = Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'latin1');
const HTML = Buffer.from('<html><body>page</body></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
const REF = 'Aap_uEA7vb0DDYVJWEaX3O-AtYp77AaswQKSGtDaimt3gt7QCNpdjp1BkdM6acJ96xTec3tsV_ZJNL_JP-lqsVxydG3nh739RE_hepOOL05tfJh2_ranjMadb3VoBYFvF0ma6S24qZ6QJUuV6sSRrhCskSBP5C1myCzsebztMfGvm7ij3gZT';

test('real pictures are recognised by content; HTML and SVG never pass', () => {
  assert.equal(sniffImageType(PNG), 'image/png');
  assert.equal(sniffImageType(JPEG), 'image/jpeg');
  assert.equal(sniffImageType(GIF), 'image/gif');
  assert.equal(sniffImageType(WEBP), 'image/webp');
  assert.equal(sniffImageType(HTML), null);
  assert.equal(sniffImageType(SVG), null);
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8])), null);
});

test('names are made by the server, in one of two folders and with the organisation in them', () => {
  for (const bad of ['../places', 'places/x', 'images', '', null]) assert.throws(() => imageKey(bad, 'org-1', 'image/png'), /Cannot name the image/, String(bad));
  const key = imageKey('places', 'org-1234', 'image/png');
  assert.match(key, /^places\/org-1234\/[a-z0-9]+\.png$/);
  assert.match(key, IMAGE_KEY_PATTERN);
  assert.notEqual(imageKey('places', 'org-1234', 'image/png'), key, 'a new name each time');
  assert.match(imageKey('places', 'org/x', 'image/jpeg'), /^places\/orgx\/[a-z0-9]+\.jpg$/);
  assert.throws(() => imageKey('places', 'org-1', 'image/svg+xml'));
  assert.throws(() => imageKey('places', '', 'image/png'));
  for (const bad of ['places/../x.png', 'places/org/a.svg', 'other/org/a.png', 'places/org/a.png.x']) {
    assert.doesNotMatch(bad, IMAGE_KEY_PATTERN, bad);
  }
});

test('an uploaded image is checked by content, never by its declared type', () => {
  assert.equal(readUploadedImage(`data:image/png;base64,${PNG.toString('base64')}`).contentType, 'image/png');
  assert.equal(readUploadedImage(JPEG.toString('base64')).contentType, 'image/jpeg');
  // Declared as a picture, but HTML or SVG inside
  assert.throws(() => readUploadedImage(`data:image/png;base64,${HTML.toString('base64')}`), /Only JPEG/);
  assert.throws(() => readUploadedImage(`data:image/svg+xml;base64,${SVG.toString('base64')}`), /Only JPEG/);
  assert.throws(() => readUploadedImage(`data:text/html;base64,${HTML.toString('base64')}`), /Only JPEG/);
  assert.throws(() => readUploadedImage(''), /No image data/);
  assert.throws(() => readUploadedImage({}), /No image data/);
  assert.throws(() => readUploadedImage('not base64 !!'), /Invalid image data/);
  assert.throws(() => readUploadedImage('A'.repeat(14 * 1024 * 1024)), /too large/);
});

test('only the place picker\'s photo address is accepted', () => {
  assert.deepEqual(readPlacePhotoRequest(`/api/maps/photo?photoReference=${REF}&maxWidth=1200`), { photoReference: REF, maxWidth: 1200 });
  assert.equal(readPlacePhotoRequest(`/api/maps/photo?photoReference=${REF}&maxWidth=99999`).maxWidth, 1600);
  for (const bad of [
    'https://other.example/x.png',
    'http://other.example/photo.png',
    '//other.example/api/maps/photo?photoReference=' + REF,
    '/api/other?photoReference=' + REF,
    '/api/maps/photo?photoReference=../../x',
    '/api/maps/photo?photoReference=short',
    'file:///etc/passwd',
    undefined,
  ]) {
    assert.throws(() => readPlacePhotoRequest(bad), /Only place photos/, String(bad));
  }
});

// A fake network: each address answers with a scripted response
function fakeFetch(script) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const answer = script(new URL(url));
    if (answer.redirect) return new Response(null, { status: 302, headers: { location: answer.redirect } });
    return new Response(answer.body, { status: answer.status || 200, headers: answer.headers || {} });
  };
  fn.calls = calls;
  return fn;
}

test('a place photo is fetched only from Google, redirects only to Google\'s photo hosts', async () => {
  const ok = fakeFetch((url) => (url.hostname === 'maps.googleapis.com' ? { redirect: 'https://lh3.googleusercontent.com/p/abc=s1200' } : { body: PNG }));
  const photo = await fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: ok });
  assert.equal(photo.contentType, 'image/png');
  assert.deepEqual(ok.calls.map((c) => new URL(c.url).hostname), ['maps.googleapis.com', 'lh3.googleusercontent.com']);
  assert.ok(ok.calls.every((c) => c.init.redirect === 'manual' && c.init.signal));

  for (const target of ['https://other.example/x.png', 'http://lh3.googleusercontent.com/p/abc', 'https://other.example/', 'https://lh3.googleusercontent.com:8443/p', 'https://lh3.googleusercontent.com.other.example/p']) {
    const bad = fakeFetch((url) => (url.hostname === 'maps.googleapis.com' ? { redirect: target } : { body: PNG }));
    await assert.rejects(fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: bad }), /not allowed/, target);
    assert.equal(bad.calls.length, 1, `${target} never contacted`);
  }

  const loop = fakeFetch(() => ({ redirect: 'https://maps.googleapis.com/maps/api/place/photo?x=1' }));
  await assert.rejects(fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: loop }), /not available/);
});

test('a place photo must be a real picture and within the size limit', async () => {
  for (const body of [HTML, SVG]) {
    const f = fakeFetch(() => ({ body, headers: { 'content-type': 'image/png' } }));
    await assert.rejects(fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: f }), /Only JPEG/);
  }
  const big = fakeFetch(() => ({ body: PNG, headers: { 'content-length': String(11 * 1024 * 1024) } }));
  await assert.rejects(fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: big }), /too large/);
  const streamed = fakeFetch(() => ({ body: Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]) }));
  await assert.rejects(fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: streamed }), /too large/);
});

// ---------- the routes, called directly ----------

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const saveFromUrl = await load('images/save-from-url.js');
const upload = await load('images/upload.js');
const photoRoute = await load('maps/photo.js');
const ORG = { subOrganizationIds: [1], organizationId: 'org-a1', userId: 'user_a' };

function withNetwork(script) {
  const original = globalThis.fetch;
  const f = fakeFetch(script);
  globalThis.fetch = f;
  return { calls: f.calls, restore: () => { globalThis.fetch = original; } };
}
const storage = (url) => url.hostname === 'api.cloudflare.com';

test('save-from-url: a place photo is stored under a server-made name; anything else is refused without a request', async () => {
  const net = withNetwork((url) => {
    if (storage(url)) return { body: '{}' };
    if (url.hostname === 'maps.googleapis.com') return { redirect: 'https://lh5.googleusercontent.com/p/x' };
    return { body: JPEG };
  });
  try {
    const ok = await callRoute(saveFromUrl, 'POST', { orgContext: ORG, body: { imageUrl: `/api/maps/photo?photoReference=${REF}&maxWidth=1200`, prefix: 'places' } });
    assert.equal(ok.statusCode, 200);
    assert.match(ok.body.data.r2Key, /^places\/org-a1\/[a-z0-9]+\.jpg$/);
    const put = net.calls.find((c) => storage(new URL(c.url)));
    assert.equal(put.init.method, 'PUT');
    assert.equal(put.init.headers['Content-Type'], 'image/jpeg');
    assert.ok(put.url.endsWith(`/objects/${ok.body.data.r2Key}`));

    const before = net.calls.length;
    for (const body of [
      { imageUrl: 'http://other.example/photo.png' },
      { imageUrl: 'https://other.example/x.png' },
      { imageUrl: null },
      { imageUrl: [`/api/maps/photo?photoReference=${REF}`] },
      { imageUrls: ['https://other.example/a.png'] },
    ]) {
      const refused = await callRoute(saveFromUrl, 'POST', { orgContext: ORG, body });
      assert.equal(refused.statusCode, 400, JSON.stringify(body));
      assert.ok(!JSON.stringify(refused.body).includes('other.example'));
    }
    assert.equal(net.calls.length, before, 'no request was made for a refused call');

    // The folder is the route's own, whatever the request says
    const other = await callRoute(saveFromUrl, 'POST', { orgContext: ORG, body: { imageUrl: `/api/maps/photo?photoReference=${REF}`, prefix: 'training-recipients' } });
    assert.match(other.body.data.r2Key, /^places\/org-a1\//);
  } finally {
    net.restore();
  }
});

test('upload: only real pictures, in its own folder, under a server-made name', async () => {
  const net = withNetwork(() => ({ body: '{}' }));
  try {
    const ok = await callRoute(upload, 'POST', { orgContext: ORG, body: { image: `data:image/jpeg;base64,${PNG.toString('base64')}`, fileName: 'picture.svg', prefix: 'training-recipients' } });
    assert.equal(ok.statusCode, 200);
    assert.match(ok.body.data.r2Key, /^training-recipients\/org-a1\/[a-z0-9]+\.png$/, 'type by content, name by the server');
    assert.equal(net.calls[0].init.headers['Content-Type'], 'image/png');

    for (const body of [
      { image: `data:image/png;base64,${HTML.toString('base64')}` },
      { image: `data:image/svg+xml;base64,${SVG.toString('base64')}` },
      { image: [PNG.toString('base64')] },
      {},
    ]) {
      assert.equal((await callRoute(upload, 'POST', { orgContext: ORG, body })).statusCode, 400, JSON.stringify(body).slice(0, 60));
    }
    // A picture over the limit is refused with the limit, not with a number of characters
    const tooLarge = await callRoute(upload, 'POST', { orgContext: ORG, body: { image: 'A'.repeat(4_499_000) } });
    assert.deepEqual([tooLarge.statusCode, tooLarge.body.error], [400, 'Image too large: at most 3 MB']);
    assert.equal(net.calls.length, 1, 'nothing stored for a refused call');

    // The folder is the route's own, whatever the request says
    const other = await callRoute(upload, 'POST', { orgContext: ORG, body: { image: PNG.toString('base64'), prefix: '../x' } });
    assert.match(other.body.data.r2Key, /^training-recipients\/org-a1\//);
  } finally {
    net.restore();
  }
});

test('storage failure: no storage detail in the answer', async () => {
  const net = withNetwork((url) => (storage(url) ? { status: 500, body: 'internal bucket detail' } : { body: PNG }));
  try {
    const { putImageToR2 } = await import('../../src/lib/r2-client-cloudflare.js');
    await assert.rejects(putImageToR2('places/org-a1/abc.png', PNG, 'image/png'), (error) => {
      assert.equal(error.message, 'Image could not be stored');
      return true;
    });
    await assert.rejects(putImageToR2('images/picture.png', PNG, 'image/png'), /Refusing/);
  } finally {
    net.restore();
  }
});

test('a place photo follows at most MAX_REDIRECTS redirects', async () => {
  assert.equal(MAX_REDIRECTS, 3);
  // Google's own hosts sending the request round and round
  const endless = fakeFetch((url) => ({ redirect: url.hostname === 'lh3.googleusercontent.com' ? 'https://lh4.googleusercontent.com/p/x' : 'https://lh3.googleusercontent.com/p/x' }));
  await assert.rejects(fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: endless }), /not available/);
  assert.equal(endless.calls.length, MAX_REDIRECTS + 1, 'the first request and three redirects, no more');

  // Exactly the limit still works
  let hops = 0;
  const three = fakeFetch(() => (hops++ < MAX_REDIRECTS ? { redirect: 'https://lh5.googleusercontent.com/p/y' } : { body: PNG }));
  assert.equal((await fetchPlacePhoto({ photoReference: REF, maxWidth: 800 }, { apiKey: 'k', fetchImpl: three })).contentType, 'image/png');
});

test('maps/photo: the same reading rules as saving a place photo', async () => {
  const net = withNetwork((url) => (url.hostname === 'maps.googleapis.com' ? { redirect: 'https://lh3.googleusercontent.com/p/abc' } : { body: PNG, headers: { 'content-type': 'text/html' } }));
  try {
    for (const query of [{}, { photoReference: 'short' }, { photoReference: `${REF}&key=x` }, { photoReference: [REF, REF] }, { photoReference: REF, maxWidth: 'wide' }]) {
      assert.equal((await callRoute(photoRoute, 'GET', { query })).statusCode, 400, JSON.stringify(query).slice(0, 40));
    }
    assert.equal(net.calls.length, 0, 'no request for a refused reference');

    const ok = await callRoute(photoRoute, 'GET', { query: { photoReference: REF, maxWidth: '99999' } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.headers['Content-Type'], 'image/png', 'type read from the picture, not the header');
    assert.equal(ok.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(new URL(net.calls[0].url).searchParams.get('maxwidth'), '1600', 'width held to 1600');
    assert.ok(net.calls.every((c) => c.init.redirect === 'manual'));
    for (const [maxWidth, asked] of [['1200', '1200'], ['', '800'], [undefined, '800'], ['-5', '1']]) {
      const before = net.calls.length;
      assert.equal((await callRoute(photoRoute, 'GET', { query: { photoReference: REF, maxWidth } })).statusCode, 200);
      assert.equal(new URL(net.calls[before].url).searchParams.get('maxwidth'), asked, String(maxWidth));
    }
  } finally {
    net.restore();
  }

  for (const [script, why] of [
    [(url) => (url.hostname === 'maps.googleapis.com' ? { redirect: 'https://other.example/x.png' } : { body: PNG }), 'another host'],
    [() => ({ body: Buffer.from('<html>page</html>') }), 'not a picture'],
  ]) {
    const bad = withNetwork(script);
    try {
      assert.equal((await callRoute(photoRoute, 'GET', { query: { photoReference: REF } })).statusCode, 400, why);
    } finally {
      bad.restore();
    }
  }
});

test('upload limit: what the screen allows fits the host\'s 4.5 MB request limit', async () => {
  const { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } = await import('../../src/lib/images/uploadLimit.js');
  assert.equal(MAX_UPLOAD_BYTES, 3 * 1024 * 1024);
  assert.equal(MAX_UPLOAD_LABEL, '3 MB');

  // The largest picture allowed, as the screen sends it, stays under the host's limit
  const largest = Buffer.concat([PNG, Buffer.alloc(MAX_UPLOAD_BYTES - PNG.length)]);
  const body = JSON.stringify({ image: `data:image/png;base64,${largest.toString('base64')}`, fileName: 'x.png', prefix: 'training-recipients' });
  assert.ok(Buffer.byteLength(body) < 4.5 * 1000 * 1000, `${Buffer.byteLength(body)} bytes`);
  assert.equal(readUploadedImage(`data:image/png;base64,${largest.toString('base64')}`).bytes.length, MAX_UPLOAD_BYTES);

  // One byte more is refused with a message that names the limit
  const tooLarge = Buffer.concat([largest, Buffer.alloc(1)]);
  assert.throws(() => readUploadedImage(`data:image/png;base64,${tooLarge.toString('base64')}`), /at most 3 MB/);

  const { readFile } = await import('node:fs/promises');
  const route = await readFile(new URL('../../src/pages/api/images/upload.js', import.meta.url), 'utf8');
  assert.match(route, /sizeLimit: '4\.5mb'/);
  const screen = await readFile(new URL('../../src/pages/project-manager/training-recipients/[id].js', import.meta.url), 'utf8');
  assert.match(screen, /if \(file\.size > MAX_UPLOAD_BYTES\)/);
  assert.match(screen, /message: `Image size must be at most \$\{MAX_UPLOAD_LABEL\}`/);
  assert.ok(!/10 ?MB/i.test(screen), 'no 10 MB left on the screen');
});
