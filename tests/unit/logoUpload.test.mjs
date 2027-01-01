// Run with: node --test tests/unit/logoUpload.test.mjs
// An organization's logo follows the rules of every other picture: recognised by its content, never by
// what the browser says it is. Calls the route with stand-ins for the database and the storage: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
Object.assign(process.env, { CLOUDFLARE_ACCOUNT_ID: 'account', R2_TOKEN: 'token' });
let calls = [];
globalThis.fetch = async (url, { method, headers, body } = {}) => { calls.push({ method, name: String(url).split('/objects/')[1], type: headers['Content-Type'], body }); return new Response('{}', { status: 200 }); };

const { STORAGE_PUBLIC_BASE } = await import('../../src/lib/constants.js');
const EARLIER = `${STORAGE_PUBLIC_BASE}/organizations/org-a_1.svg`;
let store;
useAsSharedClient(() => store);
const route = (await import('../../src/pages/api/organization/upload-logo.js')).default;
const saved = () => store.tables.organizations[0].logo_url;
async function upload(body) {
  calls = [];
  store = createSchemaDb({ organizations: [{ id: 'org-a', title: 'Own', logo_url: EARLIER }] });
  return callRoute(route, 'POST', { body, orgContext: { organizationId: 'org-a', userId: 'user_a', subOrganizationIds: [1] } });
}

const PICTURES = {
  jpg: ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])],
  png: ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3])],
  webp: ['image/webp', Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'latin1')]
};
const text = (words) => Buffer.from(words).toString('base64');
const ofLength = (length) => Buffer.concat([PICTURES.png[1], Buffer.alloc(length - PICTURES.png[1].length)]).toString('base64');
const LIMIT = 2 * 1024 * 1024;

test('a real picture is stored as what it is, whatever the browser says', async () => {
  for (const [extension, [type, bytes]] of Object.entries(PICTURES)) {
    for (const said of [type, 'image/svg+xml', 'text/html', undefined]) {
      const { statusCode, body } = await upload({ imageData: bytes.toString('base64'), contentType: said, organizationId: 'org-a' });
      assert.equal(statusCode, 200, JSON.stringify(body));
      const [put, removed] = calls;
      assert.match(put.name, new RegExp(`^organizations/org-a_\\d+\\.${extension}$`));
      assert.deepEqual([put.method, put.type, Buffer.compare(put.body, bytes)], ['PUT', type, 0]);
      assert.equal(saved(), `${STORAGE_PUBLIC_BASE}/${put.name}`);
      // One from before, an SVG, is still cleared away when it is replaced
      assert.deepEqual([removed.method, removed.name], ['DELETE', 'organizations/org-a_1.svg']);
    }
  }
});

test('what is no picture, is too large, or moves is refused with a sentence, and the logo stays', async () => {
  const types = 'Only JPEG, PNG or WebP images';
  for (const [imageData, sentence] of [
    [text('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'), types],
    [text('<html><body>page</body></html>'), types],
    [text('GIF89a......'), types],
    [text('short'), types],
    [ofLength(LIMIT + 1), 'Image too large: at most 2 MB'],
    ['A'.repeat(4 * 1024 * 1024), 'Image too large: at most 2 MB'],
    ['not base64 !!', 'Invalid image data'],
    [undefined, 'The picture is missing'],
    [{ length: 5 }, 'The picture can\'t be read']
  ]) {
    const { statusCode, body } = await upload({ imageData, contentType: 'image/png', organizationId: 'org-a' });
    assert.deepEqual([statusCode, body.error], [400, sentence]);
    assert.deepEqual([calls, saved()], [[], EARLIER]);
  }
  assert.equal((await upload({ imageData: ofLength(LIMIT) })).statusCode, 200, 'exactly 2 MB');
});

test('the other upload keeps its own rules: 3 MB, and a GIF too', async () => {
  const { readUploadedImage } = await import('../../src/lib/images/safeImages.js');
  assert.equal(readUploadedImage(text('GIF89a......')).contentType, 'image/gif');
  assert.equal(readUploadedImage(ofLength(LIMIT + 1)).bytes.length, LIMIT + 1);
  assert.throws(() => readUploadedImage(text('<svg></svg>.....')), /Only JPEG, PNG, GIF or WebP images/);
});
