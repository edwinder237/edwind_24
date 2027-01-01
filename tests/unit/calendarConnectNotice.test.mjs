// Run with: node --test tests/unit/calendarConnectNotice.test.mjs
// Whoever comes back from connecting Google or Microsoft reads how it ended, once, and only in the app's own words.
// The page's part is the real one, the server a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { drawInApp, load, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const { default: axios } = await load('utils/axios.js');
axios.defaults.adapter = async (config) => ({ status: 200, headers: {}, config, data: { integrations: [] } });
const PAGE = '/apps/profiles/user/[tab]';
const open = async (t, came) => {
  const replaced = [];
  await drawInApp(t, 'sections/apps/profiles/user/TabIntegrations.js', { tab: 'integrations', ...came }, {}, { pathname: PAGE, replace: (...to) => replaced.push(to) });
  return { said: shown('Alert').map(({ severity, children }) => [severity, children]), tab: shown('Tabs')[0].value, replaced };
};
const WITHOUT = [[{ pathname: PAGE, query: { tab: 'integrations' } }, undefined, { shallow: true }]];

const FAILED = 'The connection did not work. Please try again later.';
const NOT_FINISHED = 'The connection could not be finished. Please start it again from this page.';
const LIST = [
  ['success', 'google_connected', 'Your Google calendar is connected.', 0],
  ['success', 'microsoft_connected', 'Your Microsoft calendar is connected.', 1],
  ['error', 'google_denied', 'The connection was not allowed at Google. Nothing was connected.', 0],
  ['error', 'microsoft_denied', 'The connection was not allowed at Microsoft. Nothing was connected.', 1],
  ['error', 'google_failed', FAILED, 0],
  ['error', 'microsoft_failed', FAILED, 1],
  ['error', 'expired_state', 'That took longer than 15 minutes. Please connect again.', 0],
  ['error', 'invalid_state', NOT_FINISHED, 0],
  ['error', 'missing_params', NOT_FINISHED, 0]
];
for (const [kind, code, sentence, tab] of LIST) {
  test(`${kind}=${code} is said, and taken out of the address`, async (t) => {
    assert.deepEqual(await open(t, { [kind]: code }), { said: [[kind, sentence]], tab, replaced: WITHOUT });
  });
}

test('what is not in the list isn\'t shown', async (t) => {
  for (const came of [{ error: 'Call 555 now' }, { success: 'google_failed' }, { error: 'constructor' }, { error: ['google_denied', 'x'] }]) {
    await t.test(JSON.stringify(came), async (each) => {
      const { said, replaced } = await open(each, came);
      assert.deepEqual([said, replaced], [[], WITHOUT]);
    });
  }
});

test('without a result nothing is said, and the address stays', async (t) => {
  assert.deepEqual(await open(t), { said: [], tab: 0, replaced: [] });
});

test('every result of the server is in the list', () => {
  const api = (file) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
  const sent = [
    ...['google', 'microsoft'].flatMap((provider) => ['callback', 'connect'].flatMap((step) => [...api(`pages/api/calendar-integrations/${provider}/${step}.js`).matchAll(/\?error=(\w+)|'success', '(\w+)'/g)])),
    ...api('lib/calendar/connectState.js').matchAll(/ok: false, error: '(\w+)' }/g)
  ].map(([, error, success]) => error ?? success);
  assert.deepEqual([...new Set(sent)].sort(), LIST.map(([, code]) => code).sort());
});
