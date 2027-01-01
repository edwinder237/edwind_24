// Run with: node --test tests/unit/reportSummary.test.mjs
// The training report when its AI summary can't be made: the report still comes, and says so in a sentence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { callRoute, makeRes } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.GOOGLE_GEMINI_API_KEY = 'placeholder';
process.env.WORKOS_API_KEY = 'sk_test_placeholder';

const CONTEXT = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], permissions: [] };
const NOTE = { id: 1, projectId: 10, date: new Date('2027-01-04'), sessionNotes: 'What we did', keyHighlights: ['One'], challenges: [], author: 'A', authorRole: 'Lead' };
const DAYS = [{ dayNumber: 1, theme: 'Start', topics: [{ title: 'One', description: 'Done' }] }];
const NOTICE = 'The AI summary of the daily notes could not be made this time. The report lists their key highlights and challenges instead.';

let store;
let service; // how the AI service answers
let asked;
// In place before the route is loaded: the sign-in service's library keeps the one it finds then
globalThis.fetch = async (address, ...rest) => {
  if (String(address).includes('workos')) return Response.json({ object: 'user', id: 'user_a', email: 'a@example.test' });
  asked += 1;
  return service(address, ...rest);
};
useAsSharedClient(() => ({ db: store.db }));
const { default: route } = await import('../../src/pages/api/projects/training-report-data.js');

/** The report's summary and notice, with the AI service answering in this way, and how often that was asked */
async function report(t, answers, notes = [NOTE]) {
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'Own' }],
    sub_organizations: [{ id: 1, title: 'Team', organizationId: 'org-a' }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }],
    daily_training_notes: notes
  });
  service = answers;
  asked = 0;
  t.mock.method(console, 'error', () => {});
  const { GET } = route;
  const res = makeRes();
  await GET({ method: 'GET', query: { projectId: '10' }, headers: {}, cookies: { workos_user_id: 'user_a' }, orgContext: CONTEXT }, res);
  const { statusCode, body } = res;
  assert.equal(statusCode, 200, JSON.stringify(body));
  assert.equal(body.data.dailyNotes.length, notes.length);
  const result = [body.data.learningSummary, body.data.summaryNotice, asked];
  console.error.mock.restore();
  return result;
}
const says = (text) => async () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });

test('a summary that was made comes without a notice, and without notes nothing is asked', async (t) => {
  assert.deepEqual(await report(t, says(JSON.stringify({ days: DAYS }))), [DAYS, null, 1]);
  assert.deepEqual(await report(t, says('')), [[], NOTICE, 1]);
  assert.deepEqual(await report(t, says('{}'), []), [[], null, 0]);
});

test('without a summary the report still comes, with a sentence', async (t) => {
  for (const answers of [says('No JSON'), says('{"days":[]}'), async () => Response.json({ error: { message: 'Gone' } }, { status: 404 }), async () => { throw new TypeError('fetch failed'); }]) {
    assert.deepEqual(await report(t, answers), [[], NOTICE, 1]);
  }
});

test('the summary is in the language that is asked for, else in the project\'s, else in English', async (t) => {
  await report(t, says('')); // the project and its note
  let prompt;
  service = async (address, { body }) => { prompt = JSON.parse(body).contents[0].parts[0].text; return says(JSON.stringify({ days: DAYS }))(); };
  const inLanguage = async (own, query) => {
    prompt = null;
    store.tables.projects[0].language = own;
    const { statusCode, body } = await callRoute(route, 'GET', { query: { projectId: '10', ...query }, orgContext: CONTEXT });
    return statusCode === 200 ? /entire response in (\w+)/.exec(prompt)?.[1] ?? 'as it is' : body.details.fields;
  };
  assert.deepEqual([await inLanguage('es', { language: 'fr' }), await inLanguage('es', {}), await inLanguage('es', { language: '' }), await inLanguage(null, {})], ['French', 'Spanish', 'Spanish', 'as it is']);
  assert.deepEqual([await inLanguage('es', { language: 'Klingon' }), prompt], [{ language: 'The language isn\'t one of: en, fr, es, pt, de' }, null]);
});

test('a service that never answers is left after ten seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // What is seen in here is checked below: the route catches whatever goes wrong while it asks
  const seen = [];
  const never = (_, { signal }) => new Promise((_done, stop) => {
    signal?.addEventListener('abort', () => stop(signal.reason));
    for (const ms of [9999, 1]) { t.mock.timers.tick(ms); seen.push(signal?.aborted); }
    if (!signal?.aborted) stop(new Error('Still waiting'));
  });
  assert.deepEqual(await report(t, never), [[], NOTICE, 1]);
  assert.deepEqual(seen, [false, true], 'it gets its ten seconds, and no more');
});
