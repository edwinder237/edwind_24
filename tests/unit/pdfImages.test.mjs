// Run with: node --test tests/unit/pdfImages.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LOGO_STORAGE_BASE, MAX_PDF_IMAGE_BYTES, embedImage, fetchImageAsData, ownLogoAddress, ownLogoAsData, schedulePageForPdf } from '../../src/lib/projects/pdfImages.js';
import { buildTrainerScheduleHtml } from '../../src/lib/projects/trainerScheduleHtml.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ORG = 'org-a';
const OWN = `${LOGO_STORAGE_BASE}/organizations/org-a_1700000000000.png`;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
const WEBP = Uint8Array.from([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP'), 1]);

function answer({ status = 200, type = 'image/png', bytes = PNG, length } = {}) {
  const headers = new Map([['content-type', type]]);
  if (length !== undefined) headers.set('content-length', String(length));
  return { status, headers: { get: name => headers.get(name) ?? null }, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}

test('only a logo this organization uploaded to our storage is accepted', () => {
  assert.equal(ownLogoAddress(OWN, ORG), OWN);
  for (const url of [
    `${LOGO_STORAGE_BASE}/organizations/org-b_1700000000000.png`,
    `${LOGO_STORAGE_BASE}/organizations/org-a_1700000000000.png?x=1`,
    `${LOGO_STORAGE_BASE}/organizations/org-a_17.png/../../secret`,
    `${LOGO_STORAGE_BASE}/other/org-a_1700000000000.png`,
    `${LOGO_STORAGE_BASE}.evil.test/organizations/org-a_1700000000000.png`,
    `${LOGO_STORAGE_BASE}@evil.test/organizations/org-a_1700000000000.png`,
    // a foreign host exactly as long as our storage address
    `${'https://' + 'x'.repeat(LOGO_STORAGE_BASE.length - 'https://'.length)}/organizations/org-a_1700000000000.png`,
    // dot segments where the digits belong
    `${LOGO_STORAGE_BASE}/organizations/org-a_../../other/secret.png`,
    `${LOGO_STORAGE_BASE}/organizations/org-a_1/../2.png`,
    `${LOGO_STORAGE_BASE}/organizations/org-a_..png`,
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost:3000/organizations/org-a_1.png',
    'https://evil.test/organizations/org-a_1700000000000.png',
    'file:///etc/passwd',
    '', null, undefined, 5, { href: OWN }
  ]) {
    assert.equal(ownLogoAddress(url, ORG), null, String(url));
  }
  assert.equal(ownLogoAddress(OWN, ''), null);
});

test('a small PNG, JPEG or WebP comes back as data', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push([url, options.redirect, typeof options.signal]); return answer(); };
  assert.equal(await fetchImageAsData({ url: OWN, fetchImpl }), `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
  assert.deepEqual(calls, [[OWN, 'error', 'object']]);
  assert.match(await fetchImageAsData({ url: OWN, fetchImpl: async () => answer({ type: 'image/jpeg; charset=binary', bytes: JPEG }) }), /^data:image\/jpeg;base64,/);
  assert.match(await fetchImageAsData({ url: OWN, fetchImpl: async () => answer({ type: 'IMAGE/WEBP', bytes: WEBP }) }), /^data:image\/webp;base64,/);
  // JPEGs stored under the older name
  assert.match(await fetchImageAsData({ url: OWN, fetchImpl: async () => answer({ type: 'image/jpg', bytes: JPEG }) }), /^data:image\/jpeg;base64,/);
  assert.equal(await fetchImageAsData({ url: OWN, fetchImpl: async () => answer({ type: 'image/jpg', bytes: PNG }) }), null);
});

test('anything unexpected gives nothing, and never throws', async () => {
  const cases = {
    'not found': async () => answer({ status: 404 }),
    'a redirect answer': async () => answer({ status: 302 }),
    'a page instead of an image': async () => answer({ type: 'text/html', bytes: Uint8Array.from(Buffer.from('<script>')) }),
    'an SVG': async () => answer({ type: 'image/svg+xml', bytes: Uint8Array.from(Buffer.from('<svg/>')) }),
    'a type that does not match the bytes': async () => answer({ type: 'image/png', bytes: JPEG }),
    'declared too large': async () => answer({ length: MAX_PDF_IMAGE_BYTES + 1 }),
    'really too large': async () => answer({ bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...new Uint8Array(MAX_PDF_IMAGE_BYTES)]) }),
    'empty': async () => answer({ bytes: new Uint8Array(0) }),
    'no answer': async () => undefined,
    'a network error': async () => { throw new Error('connection refused'); }
  };
  for (const [name, fetchImpl] of Object.entries(cases)) {
    assert.equal(await fetchImageAsData({ url: OWN, fetchImpl }), null, name);
  }
});

test('a slow answer is given up on', async () => {
  const fetchImpl = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  assert.equal(await fetchImageAsData({ url: OWN, fetchImpl, timeoutMs: 20 }), null);
});

test('the image address in the page is replaced by its data', () => {
  const data = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`;
  const html = `<img src="${OWN}" alt="Organization Logo"><img src="https://other.test/x.png">`;
  assert.equal(embedImage(html, OWN, data), `<img src="${data}" alt="Organization Logo"><img src="https://other.test/x.png">`);
  assert.equal(embedImage(html, '', data), html);
});

test('without usable data the image is taken out of the page', () => {
  const other = '<img src="https://other.test/x.png">';
  const html = `<td><img class="logo" src="${OWN}" style="max-width: 225px" alt="Organization Logo"></td>${other}`;
  for (const unusable of [null, undefined, '', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/png;base64,AA"onerror="x', 'data:image/svg+xml;base64,PHN2Zy8+']) {
    const page = embedImage(html, OWN, unusable);
    assert.equal(page, `<td></td>${other}`, String(unusable));
    assert.ok(!page.includes(OWN));
  }
  // an address with characters that mean something in a pattern is matched as written
  const odd = 'https://files.example.test/a+b(1).png?x=1&amp;y=[2]';
  assert.equal(embedImage(`<p><img src="${odd}"></p>`, odd, null), '<p></p>');
  assert.equal(embedImage(`<p><img src="https://files.example.test/aab(1).png"></p>`, odd, null), '<p><img src="https://files.example.test/aab(1).png"></p>');
});

// A fetch that records what it was asked for and answers with a PNG
function recordingFetch(options) {
  const asked = [];
  return { asked, fetchImpl: async url => { asked.push(url); return answer(options); } };
}
const OTHERS = [
  `${LOGO_STORAGE_BASE}/organizations/../private/file.png`,
  `${LOGO_STORAGE_BASE}/organizations/org-a_1.png/../../private/file.png`,
  `${LOGO_STORAGE_BASE}/organizations/%2e%2e/private/file.png`,
  `${LOGO_STORAGE_BASE}/organizations/org-b_1700000000000.png`,
  `${LOGO_STORAGE_BASE}/../../organizations/org-a_x.png`,
  'http://169.254.169.254/latest/meta-data/',
  'https://elsewhere.example.test/logo.png'
];

test('a stored logo address, dot segments included, never makes the server fetch anything but an own logo', async () => {
  for (const logoUrl of [...OTHERS, null, undefined, 5, 'not an address']) {
    const { asked, fetchImpl } = recordingFetch();
    assert.equal(await ownLogoAsData({ logoUrl, organizationId: ORG, fetchImpl }), null, String(logoUrl));
    assert.deepEqual(asked, [], String(logoUrl));
  }
  // Segments that lead to the own logo are resolved first: that very address is fetched
  for (const logoUrl of [OWN, OWN.replace('/organizations/', '/x/../organizations/')]) {
    const { asked, fetchImpl } = recordingFetch();
    assert.match(await ownLogoAsData({ logoUrl, organizationId: ORG, fetchImpl }), /^data:image\/png;base64,/);
    assert.deepEqual(asked, [OWN]);
  }
});

test('the PDF page gets the own logo as data, and loses any other one', async () => {
  const page = logoUrl => buildTrainerScheduleHtml({ projectTitle: 'P', events: [], timezone: 'UTC', organizationLogoUrl: logoUrl });
  const own = await schedulePageForPdf({ html: page(OWN), logoUrl: OWN, organizationId: ORG, fetchImpl: recordingFetch().fetchImpl });
  assert.match(own, /<img src="data:image\/png;base64,[^"]+"[^>]*alt="Organization Logo">/);
  assert.ok(!own.includes(LOGO_STORAGE_BASE));
  for (const logoUrl of OTHERS) {
    const html = page(logoUrl);
    assert.match(html, /alt="Organization Logo"/);
    const { asked, fetchImpl } = recordingFetch();
    assert.doesNotMatch(await schedulePageForPdf({ html, logoUrl, organizationId: ORG, fetchImpl }), /alt="Organization Logo"/, logoUrl);
    assert.deepEqual(asked, []);
  }
  assert.equal(await schedulePageForPdf({ html: '<p>x</p>', logoUrl: null, organizationId: ORG }), '<p>x</p>');
});

test('the schedule and the training report take their logo from here and fetch nothing themselves', () => {
  const schedule = readFileSync(`${root}src/pages/api/projects/trainer-schedule.js`, 'utf8');
  assert.match(schedule, /await placeableLogo\(await ownLogoAsData\(\{ logoUrl: organizationLogoUrl, organizationId: req\.orgContext\.organizationId \}\)\)/);
  assert.match(schedule, /const pdfBuffer = await withinTime\(renderTrainerSchedulePdf\(\{ \.\.\.pdfParams, logoData \}\), PDF_TIMEOUT_MS\);/);
  const report = readFileSync(`${root}src/pages/api/projects/training-report-data.js`, 'utf8');
  assert.match(report, /await ownLogoAsData\(\{\s*logoUrl: organization\?\.logo_url,\s*organizationId: req\.orgContext\.organizationId\s*\}\)/);
  // Without data, only an own address reaches the browser
  assert.match(report, /logoUrl: logoDataUrl \|\| ownLogoAddress\(safeHttpUrl\(organization\.logo_url\), req\.orgContext\.organizationId\)/);
  for (const source of [schedule, report]) assert.ok(!/\bfetch\(/.test(source));
});
