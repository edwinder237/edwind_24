// Run with: node --test tests/unit/placeFields.test.mjs
// The routes that look up addresses and that search say what they accept: what the address fields and the search
// window send arrives, and nothing else is asked of the map service. No request leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.GOOGLE_MAPS_API_KEY = 'made-up';
let asked;
globalThis.fetch = async (url) => {
  const { pathname, searchParams } = new URL(url);
  asked.push([pathname.split('/').at(-2), Object.fromEntries(searchParams)]);
  return Response.json({ status: 'OK', predictions: [{ place_id: 'p-1' }], result: { place_id: 'p-1' } });
};

let store;
useAsSharedClient(() => store);
const ORG = { organizationId: 'org-a', subOrganizationIds: [1], userId: 'user_SAM' };
const route = Object.fromEntries(await Promise.all(['maps/autocomplete', 'maps/place-details', 'maps/load', 'search/global'].map(async (path) => [path, (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default])));
const get = async (path, query) => { const { statusCode, body } = await callRoute(route[path], 'GET', { orgContext: ORG, query }); return [statusCode, body.details?.fields ?? body]; };

test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  asked = [];
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Spring training', sub_organizationId: 1 }, { id: 90, title: 'Spring elsewhere', sub_organizationId: 9 }],
    participants: [{ id: 'p-1', firstName: 'Ann', lastName: 'Spring', email: 'ann@one.test', sub_organization: 1 }, { id: 'p-9', firstName: 'Far', lastName: 'Spring', sub_organization: 9 }]
  });
});

test('an address, as the two fields ask for it', async () => {
  const { searchParams } = new URL('http://x/?input=Main+street&sessionToken=&types=establishment%7Cgeocode&components=country%3Aus%7Ccountry%3Aca');
  assert.equal((await get('maps/autocomplete', Object.fromEntries(searchParams)))[0], 200);
  assert.equal((await get('maps/autocomplete', { input: 'Main street', sessionToken: 's-1' }))[0], 200);
  assert.deepEqual(asked, [
    ['autocomplete', { input: 'Main street', types: 'establishment|geocode', components: 'country:us|country:ca', key: 'made-up' }],
    ['autocomplete', { input: 'Main street', sessiontoken: 's-1', key: 'made-up' }],
  ]);
  asked = [];
  assert.deepEqual(await get('maps/autocomplete', {}), [400, { input: 'The address is missing' }]);
  assert.deepEqual(await get('maps/autocomplete', { input: ['a', 'b'], types: ['x', 'y'] }), [400, { input: 'The address can\'t be read', types: 'The kinds of places can\'t be read' }]);
  assert.deepEqual(asked, []);
});

test('a place: what is asked about it is the same for every screen, whatever the request says', async () => {
  const fields = 'place_id,formatted_address,name,geometry,address_components,types,photos';
  for (const query of [{ placeId: 'p-1', sessionToken: 's-1', fields }, { placeId: 'p-1', sessionToken: 's-1', fields: 'reviews,opening_hours' }, { placeId: 'p-1', sessionToken: 's-1' }]) {
    asked = [];
    assert.equal((await get('maps/place-details', query))[0], 200);
    assert.deepEqual(asked, [['details', { place_id: 'p-1', fields, key: 'made-up', sessiontoken: 's-1' }]]);
  }
  asked = [];
  assert.deepEqual(await get('maps/place-details', { fields }), [400, { placeId: 'The place is missing' }]);
  assert.deepEqual(asked, []);
});

test('a map that is shown is counted, also when nothing is sent with it', async () => {
  for (const body of [{ page: 'timeline' }, undefined, '']) {
    assert.deepEqual((await callRoute(route['maps/load'], 'POST', { orgContext: ORG, body })).body, { tracked: true });
  }
});

test('the search: from two letters, and only in the organization itself', async () => {
  const [status, { results, totalCount }] = await get('search/global', { q: ' spring ' });
  assert.deepEqual([status, totalCount, results.projects.map(({ id }) => id), results.participants.map(({ id }) => id)], [200, 2, [10], ['p-1']]);
  assert.deepEqual((await get('search/global', { q: 'Ann Spring' }))[1].results.participants.map(({ id }) => id), ['p-1']);
  assert.deepEqual(await get('search/global', { q: ' a ' }), [400, { error: 'Search query must be at least 2 characters' }]);
  assert.deepEqual([await get('search/global', {}), await get('search/global', { q: ['spring', 'ann'] })], [[400, { q: 'The search is missing' }], [400, { q: 'The search can\'t be read' }]]);
});
