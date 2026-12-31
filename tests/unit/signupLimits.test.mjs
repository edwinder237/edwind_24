// Run with: node --test tests/unit/signupLimits.test.mjs
// How often a code can be asked for and tried: per address and per caller, counted in one step, without
// the address itself in the database, and gone from there within a day. Nothing reaches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
register(`data:text/javascript,${encodeURIComponent(`export const load = async (url, context, next) => {
  const loaded = await next(url, context);
  return url.endsWith('/signupPause.js') ? { ...loaded, source: String(loaded.source).replace('export const NEW_SIGNUPS_PAUSED = true;', 'export let NEW_SIGNUPS_PAUSED = false; globalThis.pauseSignups = (value) => { NEW_SIGNUPS_PAUSED = value; };') } : loaded;
};`)}`);
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
process.env.PLATFORM_ADMIN_USER_IDS = 'user_platformAdmin1';
const SECRET = 'made-up-'.repeat(10);
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();

let store;
let asked; // what the sign-in service was asked
globalThis.fetch = async (request, options = {}) => {
  const what = new URL(String(request?.url ?? request)).pathname.split('/').at(-1);
  asked.push(what);
  if (what === 'magic_auth') return Response.json({ object: 'magic_auth', id: 'ma-1', user_id: 'w-1', email: JSON.parse(options.body).email, code: '123456' });
  return Response.json({ code: 'invalid_one_time_code', message: 'x' }, { status: 400 });
};
useAsSharedClient(() => store);
const { signupPassCookie } = await import('../../src/lib/signup/signupPass.js');
const { callerOf, cleanUpLimits, countOnce, LIMIT_ROWS_KEPT, LIMIT_ROWS_PER_RUN, LIMIT_WINDOW, LIMITS } = await import('../../src/lib/signup/signupLimits.js');
const { onlyUsage } = await import('../../src/lib/usage/limitRows.js');

const HOUR = 60 * 60 * 1000;
let logged;
test.beforeEach((t) => {
  process.env.WORKOS_COOKIE_PASSWORD = SECRET;
  store = createSchemaDb(twoOrganizations());
  store.tables.usage_logs = [];
  asked = [];
  logged = [];
  globalThis.pauseSignups?.(false);
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...words) => logged.push(words.join(' ')));
});
const rows = () => store.tables.usage_logs;
const from = (address) => ({ headers: { 'x-vercel-forwarded-for': address } });

async function ask(path, email, { caller = '192.0.2.1', code = '000000', userId, headers = {} } = {}) {
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const res = makeRes();
  const cookie = signupPassCookie({ email }).split(';')[0];
  await route.POST({ method: 'POST', url: '/', query: {}, body: { email, code }, headers: { cookie, 'x-vercel-forwarded-for': caller, ...headers }, cookies: {}, auth: userId ? { userId } : null }, res);
  return res;
}
/** Asks `times` times, each time as `next` says, and gives the statuses in a row */
async function several(times, path, next) {
  const statuses = [];
  for (let i = 0; i < times; i += 1) statuses.push((await ask(path, ...next(i))).statusCode);
  return statuses;
}
const times = (count, status) => Array(count).fill(status);

for (const [what, path, most, status, question] of [
  ['codes sent', 'signup/code', LIMITS.send, 200, 'magic_auth'],
  ['codes tried', 'signup/confirm', LIMITS.try, 400, 'authenticate'],
  ['codes tried by somebody who is signed in', 'onboarding/confirm-email', LIMITS.try, 400, 'authenticate'],
]) {
  test(`${what}: ${most.address} an hour for an address, whoever asks and however it is typed`, async () => {
    const other = (i) => [i % 2 ? 'sam@two.test' : ' Sam@Two.test ', { caller: `192.0.2.${i + 1}` }];
    assert.deepEqual(await several(most.address + 2, path, other), [...times(most.address, status), 429, 429]);
    assert.deepEqual(asked, times(most.address, question), 'the service is not asked any more');
    assert.equal(rows().length, 2 * most.address, 'and what is refused is not counted');
    assert.equal((await ask(path, 'pat@two.test')).statusCode, status, 'another address');

    const refused = await ask(path, 'sam@two.test');
    assert.equal(refused.headers['Retry-After'], '3600');
    assert.match(refused.body.error, /^Too many codes were (asked for|tried)\. Please try again in an hour\.$/);
    for (const row of rows()) row.createdAt = new Date(row.createdAt.getTime() - HOUR);
    assert.equal((await ask(path, 'sam@two.test')).statusCode, status, 'an hour later');
  });

  test(`${what}: ${most.caller} an hour for a caller, whatever the address`, async () => {
    const same = (i) => [`person-${i}@two.test`];
    assert.deepEqual(await several(most.caller + 1, path, same), [...times(most.caller, status), 429]);
    assert.equal(asked.length, most.caller);
    assert.equal((await ask(path, 'one-more@two.test', { caller: '192.0.2.2' })).statusCode, status, 'somebody else');
  });

  test(`${what}: when it can't be counted, nothing is sent or tried`, async () => {
    const { usage_logs: table } = store.db;
    const { $transaction, usage_logs: { count, createMany } } = store.db;
    const down = async () => { throw Object.assign(new Error('Their words about sam@two.test'), { code: 'P1001' }); };
    for (const [why, before, after] of [
      ['no database', () => { store.db.$transaction = down; }, () => { store.db.$transaction = $transaction; }],
      ['no count', () => { table.count = down; }, () => { table.count = count; }],
      ['nothing written', () => { table.createMany = down; }, () => { table.createMany = createMany; }],
    ]) {
      before();
      const { statusCode, body } = await ask(path, 'sam@two.test');
      after();
      assert.equal(statusCode, 503, why);
      assert.match(body.error, /right now\. Please try again in a/, why);
    }
    assert.equal((await ask(path, 'sam@two.test', { caller: '' })).statusCode, 503, 'no caller');
    assert.deepEqual([asked, rows()], [[], []]);
    assert.ok(logged.length >= 4 && logged.every((line) => !line.includes('sam@') && !line.includes('192.0.2')), logged.join('\n'));
  });
}

test('many at once: only as many pass as one after the other', async () => {
  const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => ask('signup/code', 'sam@two.test', { caller: `192.0.2.${i + 1}` })));
  assert.deepEqual(answers.map(({ statusCode }) => statusCode).sort(), [...times(5, 200), ...times(7, 429)]);
  const crowd = await Promise.all(Array.from({ length: 25 }, (_, i) => ask('signup/code', `person-${i}@two.test`, { caller: '198.51.100.1' })));
  assert.equal(crowd.filter(({ statusCode }) => statusCode === 200).length, 20);
});

test('a code that is no code, or for an address without a pass, counts for nobody', async () => {
  assert.equal((await ask('signup/confirm', 'sam@two.test', { code: 'abc' })).statusCode, 400);
  assert.equal((await ask('signup/confirm', 'sam@two.test', { headers: { cookie: '' } })).body.reason, 'old');
  assert.equal((await ask('signup/code', 'no address')).statusCode, 400);
  assert.deepEqual(rows(), []);
});

test('the answers are the same for an address with an account and one without', async () => {
  const known = store.tables.user[0].email;
  const told = [];
  for (const [email, caller] of [[known, '192.0.2.1'], ['nobody@two.test', '192.0.2.2']]) {
    const answers = [];
    for (let i = 0; i < 6; i += 1) { const { statusCode, body, headers } = await ask('signup/code', email, { caller }); answers.push([statusCode, body, headers['Retry-After']]); }
    told.push(answers);
  }
  assert.deepEqual(told[0], told[1]);
});

test('while sign-ups are paused nobody is counted, except a platform admin who tries one', async () => {
  globalThis.pauseSignups(true);
  assert.equal((await ask('signup/code', 'sam@two.test')).statusCode, 503);
  assert.equal(rows().length, 0);
  Object.assign(store.tables.user[0], { workos_user_id: 'user_platformAdmin1', isActive: true });
  assert.deepEqual(await several(6, 'signup/code', () => ['sam@two.test', { userId: 'user_platformAdmin1' }]), [...times(5, 200), 429]);
});

test('a row says nothing about who it is for', async () => {
  await ask('signup/code', 'sam@two.test', { caller: '192.0.2.77' });
  await ask('signup/confirm', 'sam@two.test', { caller: '192.0.2.77' });
  const actions = rows().map(({ action }) => action);
  assert.deepEqual(actions.map((action) => action.replace(/[A-Za-z0-9_-]{43}$/, '#')), ['send:address:#', 'send:caller:#', 'try:address:#', 'try:caller:#']);
  assert.equal(new Set(actions.map((action) => action.split(':')[2])).size, 4, 'no two are alike');
  for (const { id, provider, action, createdAt, success, ...rest } of rows()) {
    assert.deepEqual([typeof id, provider, success, createdAt instanceof Date], ['number', 'signup-limit', true, true]);
    assert.ok(Object.values(rest).every((value) => value === null), JSON.stringify(rest));
  }
  // Without the key nobody can work it out: with another one it is something else
  process.env.WORKOS_COOKIE_PASSWORD = 'another-'.repeat(10);
  await countOnce(store.db, 'send', { email: 'sam@two.test', req: from('192.0.2.77') });
  assert.ok(!actions.includes(rows()[4].action));
  for (const name of ['WORKOS_COOKIE_PASSWORD', 'WORKOS_API_KEY']) process.env[name] = '';
  assert.equal(await countOnce(store.db, 'send', { email: 'sam@two.test', req: from('192.0.2.77') }), 'unavailable', 'and without any it is not counted');
  assert.equal(logged.at(-1), 'A sign-up limit could not be counted: NO_KEY');
  process.env.WORKOS_API_KEY = 'made-up';
});

test('the caller: what the host says, and for IPv6 the customer', () => {
  for (const [given, caller] of [
    ['192.0.2.1', '192.0.2.1'], [' 192.0.2.1 , 198.51.100.7', '192.0.2.1'], ['::ffff:192.0.2.1', '192.0.2.1'], ['::FFFF:c000:201', '192.0.2.1'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'], ['2001:DB8:1:2::9', '2001:db8:1:2::/64'], ['2001:0db8:0001:0002:ffff::', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'], ['2001:db8:1:3::9', '2001:db8:1:3::/64'], ['::1', '0:0:0:0::/64'], ['fe80::1%eth0', 'fe80:0:0:0::/64'],
  ]) assert.equal(callerOf(from(given)), caller, given);
  for (const given of [undefined, '', 'unknown', '192.0.2', '1.2.3.4.5', '[::1]', '192.0.2.1:443']) assert.throws(() => callerOf(from(given)), { code: 'NO_CALLER' }, String(given));

  // Not from a header that a visitor can fill in, and on the host not from the machine in between
  const others = { 'x-forwarded-for': '198.51.100.7', 'x-real-ip': '198.51.100.7', forwarded: 'for=198.51.100.7', 'cf-connecting-ip': '198.51.100.7' };
  assert.equal(callerOf({ headers: { ...others, 'x-vercel-forwarded-for': '192.0.2.1' } }), '192.0.2.1');
  assert.equal(callerOf({ headers: others, socket: { remoteAddress: '::1' } }), '0:0:0:0::/64', 'on a computer of our own');
  const { NODE_ENV } = process.env;
  process.env.NODE_ENV = 'production';
  try {
    assert.throws(() => callerOf({ headers: others, socket: { remoteAddress: '192.0.2.1' } }), { code: 'NO_CALLER' });
    assert.equal(callerOf({ headers: { 'x-vercel-forwarded-for': '192.0.2.1' }, socket: { remoteAddress: '198.51.100.7' } }), '192.0.2.1');
  } finally {
    if (NODE_ENV === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = NODE_ENV;
  }
});

const row = (age, provider = 'signup-limit') => ({ id: rows().length + 1, provider, action: 'send:address:x', createdAt: new Date(Date.now() - age) });
async function cleanUpRoute(method = 'POST') {
  const { default: route } = await import('../../src/pages/api/signup/clean-up.js');
  const res = Object.assign(makeRes(), { end() { return this; } });
  await route[method]({ method, headers: {}, query: {}, body: {}, cookies: {}, auth: null }, res);
  return res;
}

test('the clean-up deletes its own rows that no limit needs any more, and nothing else', async () => {
  assert.ok(LIMIT_ROWS_KEPT > LIMIT_WINDOW, 'never one that still counts');
  for (const args of [[LIMIT_ROWS_KEPT + 1000], [LIMIT_ROWS_KEPT - 1000], [LIMIT_WINDOW], [0], [90 * 24 * HOUR, 'gemini'], [90 * 24 * HOUR, 'resend']]) rows().push(row(...args));
  const { statusCode, body } = await cleanUpRoute();
  assert.deepEqual([statusCode, body], [204, undefined], 'no answer');
  assert.deepEqual(rows().map(({ id }) => id), [2, 3, 4, 5, 6]);
  assert.deepEqual(logged, ['Sign-up limits: 1 old rows deleted']);

  await cleanUpRoute();
  assert.equal(rows().length, 5);
  assert.equal(logged.length, 1, 'nothing due: nothing said');
  assert.equal(store.writes.filter(({ op }) => op === 'deleteMany').length, 2, 'one question to the database each time');
});

test('the clean-up has a maximum, and one that fails says only that', async () => {
  store.tables.usage_logs = Array.from({ length: LIMIT_ROWS_PER_RUN + 3 }, (_, i) => ({ ...row(2 * HOUR), id: i + 1 }));
  await cleanUpRoute();
  assert.equal(rows().length, 3);

  store.db.usage_logs.deleteMany = async () => { throw Object.assign(new Error('Their words about sam@two.test'), { code: 'P1001' }); };
  logged = [];
  const { statusCode, body } = await cleanUpRoute();
  assert.deepEqual([statusCode, body, logged], [204, undefined, ['Old rows of the sign-up limits could not be deleted: P1001']]);
  assert.equal((await ask('signup/code', 'sam@two.test')).statusCode, 200, 'and a code is sent all the same');
});

test('somebody who asks for a code has the old rows deleted too', async () => {
  rows().push(row(2 * HOUR));
  await ask('signup/code', 'sam@two.test');
  assert.deepEqual(rows().map(({ createdAt }) => Date.now() - createdAt < HOUR), [true, true]);
});

test('the host runs the clean-up every eight hours, and its file sets nothing else', async () => {
  // The host ignores a main word it doesn't know, so a slip here would mean that it never runs
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')), {
    schedules: { 'signup-limits': { schedule: '17 */8 * * *', path: '/api/signup/clean-up' } },
  });
  const { default: route } = await import('../../src/pages/api/signup/clean-up.js');
  assert.equal(typeof route.POST, 'function', 'which is how it is called');
  assert.ok(LIMIT_ROWS_KEPT + 2 * 8 * HOUR + 15 * 60 * 1000 < 24 * HOUR, 'within a day, also when one run is left out');
});

// Everything that reads usage_logs, and how it leaves the counts of the limits out
const READERS = {
  'lib/features/subscriptionService.js': ["provider: 'resend'", "provider: 'gemini'"],
  'lib/usage/emailUsage.js': ["provider: 'resend'"],
  'pages/api/internal/usage/gemini.js': Array(10).fill("provider: 'gemini'"),
  'pages/api/internal/usage/logs.js': ['where', 'where'],
  'pages/api/internal/usage/maps.js': Array(4).fill("provider: 'maps'"),
  'pages/api/internal/usage/r2.js': Array(5).fill("provider: 'r2'"),
  'pages/api/internal/usage/resend.js': Array(4).fill("provider: 'resend'"),
  'pages/api/internal/usage/stats.js': ['where', 'where', '...where', '...where', 'where', '...globalWhere'],
};
test('every reader of usage_logs asks for a provider of its own, or leaves these rows out', () => {
  const src = new URL('../../src/', import.meta.url);
  const found = {};
  for (const file of readdirSync(src, { recursive: true }).filter((name) => /\.(js|jsx|ts|tsx|mjs)$/.test(name) && name !== 'lib/signup/signupLimits.js')) {
    const text = readFileSync(new URL(file, src), 'utf8');
    const reads = [...text.matchAll(/usage_logs\s*\.\s*(findMany|findFirst|findUnique|count|aggregate|groupBy)\w*\(\{?([^]*?)(?=usage_logs|$)/g)];
    if (reads.length > 0) found[file] = reads.map(([, , rest]) => rest.match(/provider: '\w+'|where: \{ (\.\.\.\w+)|\b(where)(?=,| \})/)).map((match) => match?.[1] ?? match?.[2] ?? match?.[0]);
    for (const [query] of text.matchAll(/FROM usage_logs[^]*?`/g)) assert.match(query, /provider = '\w+'|provider <> \$\{LIMIT_PROVIDER\}/, `a query in ${file}`);
  }
  assert.deepEqual(found, READERS);
  for (const file of ['stats', 'logs']) {
    const text = readFileSync(new URL(`pages/api/internal/usage/${file}.js`, src), 'utf8');
    for (const [, start] of text.matchAll(/const (?:where|globalWhere) = \{([^\n]*)/g)) assert.match(start, /provider: onlyUsage\(provider\)/, file);
  }
  assert.ok(existsSync(new URL('lib/usage/limitRows.js', src)));
});

test('the log of the usage shows none of these rows, also when somebody asks for them', async () => {
  rows().push(row(0), row(0, 'gemini'), row(0, 'maps'));
  const { default: route } = await import('../../src/pages/api/internal/usage/logs.js');
  const shown = async (query) => { const res = makeRes(); await route.GET({ method: 'GET', headers: {}, query, cookies: {} }, res); return [res.body.logs.map(({ provider }) => provider).sort(), res.body.pagination.totalCount]; };
  assert.deepEqual(await shown({}), [['gemini', 'maps'], 2]);
  assert.deepEqual(await shown({ provider: 'maps' }), [['maps'], 1]);
  assert.deepEqual(await shown({ provider: 'signup-limit' }), [[], 0]);
  assert.deepEqual(onlyUsage('maps'), { equals: 'maps', not: 'signup-limit' });
});
