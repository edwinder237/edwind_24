// Run with: node --test tests/unit/signupLimits.test.mjs
// How often a code can be asked for and tried: per address, per caller and for everybody together,
// counted in one step, without the address itself in the database, and gone from there within a day.
// Nothing reaches the network.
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
};
// Another machine has a memory of its own
export const resolve = async (name, context, next) => {
  const found = await next(name, context);
  return name === './turns.js' && context.parentURL.endsWith('?another-machine') ? { ...found, url: found.url + '?another-machine' } : found;
};`)}`);
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up';
process.env.PLATFORM_ADMIN_USER_IDS = 'user_platformAdmin1';
const SECRET = 'made-up-'.repeat(10);
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();

let store;
let asked; // what the services were asked
let sentTo; // the addresses that got an email
let mail; // what the mail service answers
globalThis.fetch = async (request, options = {}) => {
  const what = new URL(String(request?.url ?? request)).pathname.split('/').at(-1);
  asked.push(what);
  if (what === 'emails') {
    sentTo.push(...JSON.parse(options.body).to);
    return Response.json(mail, { status: mail.statusCode ?? 200 });
  }
  if (options.method === 'POST') return Response.json({ object: 'user', id: 'w-1', ...JSON.parse(options.body) });
  return Response.json({ object: 'list', data: [], list_metadata: {} });
};
useAsSharedClient(() => store);
const { codeSentCookie } = await import('../../src/lib/signup/signupPass.js');
const { callerOf, countOnce, LIMIT_ROWS_KEPT, LIMIT_ROWS_PER_RUN, LIMIT_WINDOW, LIMITS, mailboxOf, MOST_REMEMBERED, reserveEmail, SIGN_IN, SIGN_UP, TRIES_ROWS_KEPT, TRIES_WINDOW } = await import('../../src/lib/signup/signupLimits.js');
const { LONGEST_WAIT, MOST_WAITING, TURNS_AT_ONCE } = await import('../../src/lib/signup/turns.js');
const { onlyUsage } = await import('../../src/lib/usage/limitRows.js');

const HOUR = 60 * 60 * 1000;
const EMAIL_LIMITS = SIGN_UP.most;
const ROWS = { send: 2, try: 3 }; // for one with an IPv4 address
let logged;
let clock = Date.now(); // each test starts two days after the last one, when nobody is over a limit any more
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: clock += 48 * HOUR });
  process.env.WORKOS_COOKIE_PASSWORD = SECRET;
  store = createSchemaDb(twoOrganizations());
  store.tables.usage_logs = [];
  asked = [];
  sentTo = [];
  mail = { id: 'mail-1' };
  logged = [];
  globalThis.pauseSignups?.(false);
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...words) => logged.push(words.join(' ')));
});
const rows = () => store.tables.usage_logs;
const counts = () => rows().filter(({ provider }) => provider === 'signup-limit');
const emails = () => rows().filter(({ provider }) => provider === 'resend');
const CODE = '123456';
const from = (address) => ({ headers: { 'x-vercel-forwarded-for': address } });

const NEWEST = 1e9; // the number of an email after all others
async function ask(path, email, { caller = '192.0.2.1', code = '000000', emailId = NEWEST, userId, headers = {} } = {}) {
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const res = makeRes();
  const cookie = codeSentCookie({ email, code: CODE, emailId }).split(';')[0];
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

for (const [what, path, most, status] of [
  ['codes sent', 'signup/code', LIMITS.send, 200],
  ['codes tried', 'signup/confirm', LIMITS.try, 400],
  ['codes tried by somebody who is signed in', 'onboarding/confirm-email', LIMITS.try, 400],
]) {
  const sent = (count) => (path === 'signup/code' ? count : 0);
  const [span, inWords, seconds] = path === 'signup/code' ? [HOUR, 'an hour', '3600'] : [7.5 * HOUR, '8 hours', '28800'];
  test(`${what}: ${most.address} for an address in ${span / HOUR} hours, whoever asks and however it is typed`, async (t) => {
    const other = (i) => [i % 2 ? 'sam@two.test' : ' Sam@Two.test ', { caller: `192.0.2.${i + 1}` }];
    assert.deepEqual(await several(most.address + 2, path, other), [...times(most.address, status), 429, 429]);
    assert.deepEqual(asked, times(sent(most.address), 'emails'), 'nothing is sent any more');
    assert.deepEqual([counts().length, emails().length], [ROWS[path === 'signup/code' ? 'send' : 'try'] * most.address, sent(most.address)], 'and what is refused is not counted');
    assert.equal((await ask(path, 'pat@two.test')).statusCode, status, 'another address');

    const refused = await ask(path, 'sam@two.test', { code: CODE });
    assert.equal(refused.headers['Retry-After'], seconds);
    assert.match(refused.body.error, new RegExp(`^Too many codes were (asked for|tried)\\. Please try again in ${inWords}\\.$`));
    t.mock.timers.tick(span - 1);
    assert.equal((await ask(path, 'sam@two.test')).statusCode, 429, 'just before');
    t.mock.timers.tick(1 + 60 * 1000);
    assert.equal((await ask(path, 'sam@two.test')).statusCode, status, 'after it');
  });

  test(`${what}: ${most.caller} an hour for a caller, whatever the address`, async () => {
    const same = (i) => [`person-${i}@two.test`];
    assert.deepEqual(await several(most.caller, path, same), times(most.caller, status));
    const first = await ask(path, 'one-more@two.test');
    assert.equal(asked.length, sent(most.caller));
    assert.equal((await ask(path, 'one-more@two.test', { caller: '192.0.2.2' })).statusCode, status, 'somebody else');
    for (const refused of [first, await ask(path, 'one-more@two.test')]) { // the second one from memory
      assert.deepEqual([refused.statusCode, refused.headers['Retry-After']], [429, '3600']);
      assert.match(refused.body.error, /Please try again in an hour\.$/);
    }
  });

  test(`${what}: when it can't be counted, nothing is sent or tried`, async () => {
    const { usage_logs: table } = store.db;
    const { $transaction, usage_logs: { groupBy, createManyAndReturn } } = store.db;
    const down = async () => { throw Object.assign(new Error('Their words about sam@two.test'), { code: 'P1001' }); };
    for (const [why, before, after] of [
      ['no database', () => { store.db.$transaction = down; }, () => { store.db.$transaction = $transaction; }],
      ['no count', () => { table.groupBy = down; }, () => { table.groupBy = groupBy; }],
      ['nothing written', () => { table.createManyAndReturn = down; }, () => { table.createManyAndReturn = createManyAndReturn; }],
    ]) {
      before();
      const { statusCode, body } = await ask(path, 'sam@two.test', { code: CODE });
      after();
      assert.equal(statusCode, 503, why);
      assert.match(body.error, /right now\. Please try again in a/, why);
    }
    assert.equal((await ask(path, 'sam@two.test', { caller: '' })).statusCode, 503, 'no caller');
    assert.deepEqual([asked, rows()], [[], []]);
    assert.ok(logged.length >= 4 && logged.every((line) => !line.includes('sam@') && !line.includes('192.0.2')), logged.join('\n'));
  });
}

/** Waits until something has happened, and fails when it doesn't */
async function reached(happened) {
  for (let i = 0; !happened(); i += 1) { assert.ok(i < 10000, 'it never came to that'); await new Promise(setImmediate); }
}
/** Holds everybody who is counting in the database, until each is let through by hand or the test ends */
let openGate = () => {};
test.afterEach(async () => { openGate(); await new Promise(setImmediate); });
function gate() {
  const { groupBy } = store.db.usage_logs;
  const held = [];
  let most = 0;
  let all = 0;
  let isOpen = false;
  store.db.usage_logs.groupBy = async (args) => {
    all += 1;
    if (!isOpen) await new Promise((go) => { most = Math.max(most, held.push(go)); });
    return groupBy(args);
  };
  openGate = () => { isOpen = true; for (const go of held.splice(0)) go(); };
  return { held, next: () => held.shift()(), most: () => most, all: () => all };
}
/** One count, in a word */
const count = async (what, email, caller) => (await countOnce(store.db, what, { email, req: from(caller) })).refused ?? 'counted';
const WAIT = 'Too many codes in a short time. Please wait a minute, then ask for a new one.';

test('many at once for one address: one is counted, the others are told at once', async () => {
  const { held, next, all } = gate();
  const answers = [];
  const asking = Array.from({ length: 50 }, (_, i) => ask('signup/code', 'sam@two.test', { caller: `192.0.2.${i + 1}` }).then((res) => answers.push(res)));
  await reached(() => answers.length === 49 && held.length === 1);
  for (const { statusCode, headers, body } of answers) assert.deepEqual([statusCode, headers['Retry-After'], body.error], [429, '60', WAIT]);
  next();
  await Promise.all(asking);
  assert.deepEqual([answers.at(-1).statusCode, all(), asked], [200, 1, ['emails']]);
});

for (const [whose, one] of [
  ['caller', (i) => [`person-${i}@two.test`, { caller: '198.51.100.1' }]],
  ['larger network', (i) => [`person-${i}@two.test`, { caller: `2001:db8:1:${i}::1` }]],
]) {
  test(`many at once from one ${whose}: one is counted, one waits, and the others are told at once`, async () => {
    const { held, next, most, all } = gate();
    const answers = [];
    const asking = Array.from({ length: 50 }, (_, i) => ask('signup/code', ...one(i)).then(({ statusCode }) => answers.push(statusCode)));
    await reached(() => answers.length === 48 && held.length === 1);
    assert.deepEqual(answers, times(48, 429));
    // Somebody else who tries a code doesn't wait for them
    const other = ask('signup/confirm', 'pat@two.test', { caller: '192.0.2.1' });
    await reached(() => held.length === 2);
    held.pop()();
    assert.equal((await other).statusCode, 400);
    next();
    await reached(() => held.length === 1);
    next();
    await Promise.all(asking);
    assert.deepEqual([answers.slice(48), all(), most()], [[200, 200], 3, 2]);
  });
}

for (const [what, atOnce] of [['try', TURNS_AT_ONCE], ['send', 1]]) {
  test(`many at once from everywhere (${what}): a few are counted, a few wait, and the rest of the app keeps its connections`, async () => {
    const { held, next, most, all } = gate();
    const answers = [];
    const asking = Array.from({ length: 50 }, (_, i) => count(what, `other-${i}@two.test`, `203.0.113.${i}`).then((answer) => answers.push(`${i} ${answer}`)));
    const served = atOnce + MOST_WAITING;
    await reached(() => answers.length === 50 - served && held.length === atOnce);
    assert.deepEqual(answers, Array.from({ length: 50 - served }, (_, i) => `${served + i} wait`));
    const may = what === 'send' ? EMAIL_LIMITS.hour : served;
    for (let i = 0; i < served; i += 1) { await reached(() => held.length > 0); next(); }
    await Promise.all(asking);
    assert.deepEqual(answers.slice(50 - served), Array.from({ length: served }, (_, i) => `${i} ${i < may ? 'counted' : 'full'}`), 'in the order in which they came');
    assert.deepEqual([all(), most(), TURNS_AT_ONCE], [served, atOnce, 2]);
  });
}

test('nobody waits long for a turn, and who gave up is not counted later', async (t) => {
  const { held, next, all } = gate();
  const one = (i) => count('try', `other-${i}@two.test`, `203.0.113.${i}`);
  const slow = [one(1), one(2)];
  let answer;
  const late = one(3).then((given) => { answer = given; });
  await reached(() => held.length === 2);
  t.mock.timers.tick(LONGEST_WAIT - 1);
  await new Promise(setImmediate);
  assert.equal(answer, undefined);
  t.mock.timers.tick(1);
  await late;
  assert.equal(answer, 'wait');
  next(); next();
  assert.deepEqual(await Promise.all(slow), ['counted', 'counted']);
  assert.equal(all(), 2);
  const after = [one(3), one(4)];
  await reached(() => held.length === 2);
  next(); next();
  assert.deepEqual(await Promise.all(after), ['counted', 'counted'], 'and all turns are free again');
});

test('somebody over a limit is refused from memory for a minute, so that they take no turn from others', async (t) => {
  const { $transaction } = store.db;
  let asks = 0;
  store.db.$transaction = (...work) => { asks += 1; return $transaction(...work); };
  for (const [by, one] of [
    ['address', (i) => ['sam@two.test', `192.0.2.${i}`]], ['caller', (i) => [`person-${i}@two.test`, '198.51.100.1']], ['network', (i) => [`user-${i}@two.test`, `2001:db8:1:${i.toString(16)}::1`]],
  ]) {
    const again = (i) => count('try', ...one(i));
    const most = LIMITS.try[by];
    for (let i = 0; i < most; i += 1) assert.equal(await again(i), 'counted');
    let before = asks;
    assert.equal(await again(most), 'limit');
    assert.equal(asks - before, 1, 'the database says so once');
    assert.deepEqual(await Promise.all(Array.from({ length: 100 }, (_, i) => again(most + i))), times(100, 'limit'));
    assert.equal(asks - before, 1, `and is not asked again: ${by}`);
    if (by === 'address') assert.equal(await count('try', 'pat@two.test', one(most)[1]), 'counted', 'their caller is not over a limit');
    t.mock.timers.tick(60 * 1000);
    before = asks;
    assert.equal(await again(most), 'limit');
    assert.equal(asks - before, 1, 'a minute later it is');
  }
  t.mock.timers.tick(HOUR);
  assert.equal(await count('try', 'kim@two.test', '198.51.100.1'), 'counted', 'an hour later');
  assert.equal(await count('try', 'sam@two.test', '198.51.100.2'), 'limit', 'but not for the address');
});

test('only so many are remembered: the oldest one is looked up again', async () => {
  let questions = 0;
  store.db.usage_logs.groupBy = async ({ where }) => { questions += 1; return [{ action: where.OR[0].action, _count: { _all: 99 } }]; };
  const one = (i) => count('try', `other-${i}@two.test`, '192.0.2.1');
  for (let i = 0; i <= MOST_REMEMBERED; i += 1) await one(i);
  assert.equal(questions, MOST_REMEMBERED + 1);
  await one(1);
  assert.equal(questions, MOST_REMEMBERED + 1, 'remembered');
  await one(0);
  assert.equal(questions, MOST_REMEMBERED + 2, 'the oldest one is not');
});

test('two who ask without end keep nobody else out', async () => {
  let done = false;
  const endless = async (caller) => { let i = 0; while (!done) { i += 1; await count('try', `${i}-${caller}@two.test`, caller); await new Promise(setImmediate); } return i; };
  const both = [endless('198.51.100.1'), endless('198.51.100.2')];
  const answers = [];
  for (let i = 0; i < 200; i += 1) { answers.push(await count('try', `person-${i}@two.test`, `203.0.113.${i}`)); await new Promise(setImmediate); }
  done = true;
  assert.ok((await Promise.all(both)).every((asks) => asks > LIMITS.try.caller), 'both went over their limit');
  assert.deepEqual(answers, times(200, 'counted'));
});

test('somebody who clicks twice gets one code, and both clicks count as one', async () => {
  const { held, next } = gate();
  for (const [path, first, second] of [
    ['signup/code', [200, undefined, undefined], [429, undefined, WAIT]],
    ['signup/confirm', [400, 'wrong', 'This isn\'t the right code. Please check the newest email and try again.'], [429, 'wait', 'Too many tries in a short time. Please wait a minute, then try again.']],
  ]) {
    const told = ({ statusCode, body }) => [statusCode, body.reason, body.error];
    const one = ask(path, 'sam@two.test');
    await reached(() => held.length === 1);
    const other = await ask(path, 'sam@two.test');
    assert.deepEqual([told(other), other.headers['Set-Cookie']], [second, undefined]);
    next();
    assert.deepEqual(told(await one), first);
  }
  assert.deepEqual([asked, counts().length, emails().length], [['emails'], ROWS.send + ROWS.try, 1]);
});

test('two machines at once: the second one is refused right away, not made to wait', async () => {
  const other = await import('../../src/lib/signup/signupLimits.js?another-machine');
  const { held, next } = gate();
  const there = async (what, email, caller) => (await other.countOnce(store.db, what, { email, req: from(caller) })).refused ?? 'counted';
  const slow = count('try', 'sam@two.test', '2001:db8:1:1::1');
  await reached(() => held.length === 1);
  for (const [why, ...one] of [
    ['the address', 'Sam+1@two.test', '192.0.2.9'], ['the caller', 'pat@two.test', '2001:db8:1:1::2'], ['the network', 'pat@two.test', '2001:db8:1:2::1'],
  ]) assert.equal(await there('try', ...one), 'wait', `the same: ${why}`);
  const nothing = there('try', 'pat@two.test', '2001:db8:2:1::1');
  await reached(() => held.length === 2);
  next(); next();
  assert.deepEqual(await Promise.all([slow, nothing]), ['counted', 'counted']);

  const sending = count('send', 'sam@two.test', '192.0.2.1');
  await reached(() => held.length === 1);
  assert.equal(await there('send', 'pat@two.test', '192.0.2.2'), 'wait', 'one email at a time for everybody');
  next();
  assert.equal(await sending, 'counted');
});

test('a failure keeps nobody out afterwards', async () => {
  const { $transaction } = store.db;
  store.db.$transaction = async () => { throw new Error('x'); };
  assert.equal((await ask('signup/code', 'sam@two.test')).statusCode, 503);
  store.db.$transaction = $transaction;
  assert.equal((await ask('signup/code', 'sam@two.test')).statusCode, 200);
});

test('a larger IPv6 network has a limit of its own, however many callers it has', async () => {
  for (const [what, most] of Object.entries(LIMITS)) {
    assert.ok(most.address < most.caller && 2 * most.caller <= most.network, 'one caller leaves as much for the others in their network');
    store.tables.usage_logs = [];
    const answers = [];
    for (let i = 0; i <= most.network; i += 1) answers.push(await count(what, `person-${i}@two.test`, `2001:db8:1:${i.toString(16)}::1`));
    assert.deepEqual(answers, [...times(most.network, 'counted'), 'limit'], what);
    const each = ROWS[what] + 1;
    assert.equal(counts().length, each * most.network);
    assert.deepEqual([await count(what, 'pat@two.test', '2001:db8:2::1'), await count(what, 'pat@two.test', '192.0.2.1')], ['counted', 'counted'], 'others');
    assert.equal(counts().length, (each * most.network) + each + ROWS[what], 'an IPv4 caller has no larger network');
  }
});

test('one mailbox counts as one, however its address is written; the code goes to the address that was given', async () => {
  for (const [mailbox, ...ways] of [
    ['sam@two.test', ' Sam@Two.test ', 'sam+1@two.test', 'SAM+a+b@two.test', 'sam@two.test.', '\uff53am@two.test'],
    ['s.am@two.test', 'S.am+x@two.test'],
    ['samsmith@gmail.com', 'Sam.Smith@gmail.com', 's.a.m.smith+news@Gmail.com', 'samsmith@googlemail.com'],
    ['\u00f6zg\u00fcr@two.test', '\u00d6ZG\u00dcR@two.test', 'O\u0308zgu\u0308r@two.test'],
    ['+sam@two.test', '+Sam@two.test'],
    ['"a@b"@two.test', '"A@b"@two.test'],
  ]) for (const way of [mailbox, ...ways]) assert.equal(mailboxOf(way), mailbox, way);
  for (const text of ['', 'sam', '@', '+@', '@two.test']) assert.equal(typeof mailboxOf(text), 'string');

  const ways = ['sam@two.test', 'Sam+1@two.test', 'sam+2@two.test', 'SAM@two.test', 'sam+3@two.test', 'sam+4@two.test'];
  assert.deepEqual(await several(6, 'signup/code', (i) => [ways[i], { caller: `192.0.2.${i + 1}` }]), [...times(5, 200), 429]);
  assert.deepEqual(sentTo, ways.slice(0, 5).map((way) => way.toLowerCase()));
});

for (const [where, callerAt, least, most] of [
  ['from one network about 20', () => '198.51.100.1', 20, 28],
  ['from one large network about 20 too', (i) => `2001:db8:1:${i}::1`, 20, 28],
  ['from everywhere three times as many', (i) => `198.51.100.${i}`, 60, 84],
]) {
  test(`codes tried for an address in a day, however they are spread: ${where}`, async (t) => {
    let tried = 0;
    for (let i = 0; i < 24 * 6; i += 1) {
      const { statusCode } = await ask('signup/confirm', 'sam@two.test', { caller: callerAt(i) });
      if (statusCode === 400) tried += 1;
      if (i % 48 === 2) await cleanUpRoute();
      t.mock.timers.tick(10 * 60 * 1000);
    }
    assert.ok(tried >= least && tried <= most, `${tried} in a day`);
  });
}

test('who tries wrong codes for an address uses up only the tries from their own network', async () => {
  const wrong = (caller) => several(8, 'signup/confirm', () => ['sam@two.test', { caller }]);
  assert.deepEqual(await wrong('198.51.100.1'), [...times(7, 400), 429]);
  assert.deepEqual(await wrong('2001:db8:1:1::1'), [...times(7, 400), 429]);
  assert.equal((await ask('signup/confirm', 'sam@two.test', { caller: '2001:db8:1:2::1' })).statusCode, 429, 'the same customer');
  const { statusCode, body } = await ask('signup/confirm', 'sam@two.test', { caller: '192.0.2.1', code: CODE });
  assert.deepEqual([statusCode, body.confirmed], [200, true], 'the person themself');
  assert.equal((await ask('signup/confirm', 'pat@two.test', { caller: '198.51.100.1' })).statusCode, 400, 'another address');
  assert.deepEqual(await several(7, 'signup/confirm', () => ['sam@two.test', { caller: '203.0.113.1' }]), [...times(6, 400), 429], '21 from all networks together');
});

test('the codes of a sign-up and of a first sign-in are counted apart', async () => {
  const one = (what, use, i, email = 'sam@two.test') => countOnce(store.db, what, { email, req: from(`192.0.2.${i}`), use }).then(({ refused }) => refused ?? 'counted');
  for (const [what, most] of [['send', LIMITS.send.address], ['try', LIMITS.try.address]]) {
    for (const use of [SIGN_UP, SIGN_IN]) {
      const answers = [];
      for (let i = 0; i <= most; i += 1) answers.push(await one(what, use, i));
      assert.deepEqual(answers, [...times(most, 'counted'), 'limit'], `${what}, ${use.name}`);
    }
  }
  assert.deepEqual(['signup_code', 'signin_code'].map((action) => emails().filter((row) => row.action === action).length), [5, 0], 'at a first sign-in only an email that goes out is recorded');
  // For everybody together too: sign-ups that used up theirs leave the other one as it is
  store.tables.usage_logs = [];
  for (let i = 0; i < SIGN_UP.most.hour; i += 1) assert.equal(await one('send', SIGN_UP, i, `a-${i}@two.test`), 'counted');
  assert.deepEqual([await one('send', SIGN_UP, 90, 'b@two.test'), await one('send', SIGN_IN, 90, 'b@two.test')], ['full', 'counted']);
  const reserved = [];
  for (let i = 0; i <= SIGN_IN.most.hour; i += 1) reserved.push(await reserveEmail(store.db, SIGN_IN));
  assert.deepEqual([reserved.slice(0, -1).includes(null), reserved.at(-1)], [false, null]);
  assert.match(logged.at(-1), /^The sign-in sent 20 emails in an hour and 20 in a day/);
  assert.equal(await one('send', SIGN_IN, 91, 'c@two.test'), 'counted', 'nobody is told');
  assert.ok(SIGN_UP.most.day + SIGN_IN.most.day <= 80, 'the other emails need the rest');
  assert.ok(LIMITS.send.caller <= SIGN_IN.most.hour / 2 && LIMITS.send.network <= SIGN_IN.most.hour * 0.8, 'nobody can use it up alone');
});

test('only the newest code for an address works, whichever browser asked for it', async () => {
  const numberOf = async (email, caller) => { assert.equal((await ask('signup/code', email, { caller })).statusCode, 200); return emails().at(-1).id; };
  const tried = async (emailId, { code = CODE, email = 'sam@two.test' } = {}) => { const { statusCode, body } = await ask('signup/confirm', email, { code, emailId }); return body.confirmed ?? [statusCode, body.reason]; };
  const first = await numberOf('sam@two.test', '192.0.2.1');
  await numberOf('pat@two.test', '192.0.2.2');
  assert.equal(await tried(first), true, 'a code for somebody else changes nothing');
  const second = await numberOf('Sam+1@two.test', '192.0.2.3');
  const before = counts().length;
  assert.deepEqual([await tried(first), await tried(first, { code: '000000' })], [[400, 'old'], [400, 'old']], 'the same mailbox, and right or wrong is not told');
  assert.equal(counts().length, before + 2 * ROWS.try, 'they count as tries');
  assert.equal(await tried(second, { email: 'Sam+1@two.test' }), true);
  await numberOf('sam@two.test', '192.0.2.4');
  assert.deepEqual(await tried(second, { email: 'Sam+1@two.test' }), [400, 'old'], 'the other way round too');
  assert.deepEqual(await tried(null), [400, 'old'], 'a cookie without a number');
  // One that was refused was not sent, so the one before it still works
  store.tables.usage_logs = emails();
  assert.deepEqual(await several(LIMITS.send.address, 'signup/code', (i) => ['kim@two.test', { caller: `192.0.2.${i}` }]), times(LIMITS.send.address, 200));
  const last = emails().at(-1).id;
  assert.equal((await ask('signup/code', 'kim@two.test', { caller: '192.0.2.99' })).statusCode, 429);
  assert.equal(await tried(last, { email: 'kim@two.test' }), true);
});

test('a new code, or another cookie, gives no extra tries', async () => {
  const most = LIMITS.try['address-network'];
  assert.equal((await ask('signup/confirm', 'sam@two.test', { code: CODE })).statusCode, 200);
  assert.deepEqual(await several(most - 2, 'signup/confirm', () => ['sam@two.test']), times(most - 2, 400));
  await ask('signup/code', 'sam@two.test');
  assert.equal((await ask('signup/confirm', 'sam@two.test')).statusCode, 400);
  const { statusCode, body } = await ask('signup/confirm', 'sam@two.test', { code: CODE });
  assert.deepEqual([statusCode, body.reason], [429, 'limit'], 'not even the right one');
});

test('everybody together: a number of emails an hour and a day, well above what one caller can ask for', async (t) => {
  assert.ok(LIMITS.send.caller <= EMAIL_LIMITS.hour / 2 && LIMITS.send.network <= EMAIL_LIMITS.hour * 0.8, 'nobody can use it up alone');
  assert.ok(EMAIL_LIMITS.hour < EMAIL_LIMITS.day && EMAIL_LIMITS.day <= 50, 'the other emails need the rest');
  const next = (() => { let number = 0; return () => { number += 1; return [`person-${number}@two.test`, { caller: `198.51.100.${number}` }]; }; })();
  const older = (hours) => t.mock.timers.tick(hours * HOUR);
  assert.deepEqual(await several(EMAIL_LIMITS.hour + 1, 'signup/code', next), [...times(EMAIL_LIMITS.hour, 200), 503]);
  const refused = await ask('signup/code', ...next());
  assert.deepEqual([refused.headers['Retry-After'], refused.body.error], ['3600', 'We can\'t send a code right now. Please try again later.']);
  assert.ok(logged.includes('The sign-up sent 20 emails in an hour and 20 in a day: no more for now'));
  assert.deepEqual([counts().length, emails().length, asked.length], [2 * EMAIL_LIMITS.hour, EMAIL_LIMITS.hour, EMAIL_LIMITS.hour]);
  assert.equal((await ask('signup/confirm', 'person-1@two.test', { code: CODE })).statusCode, 200, 'a code that was sent still works');

  let looks = 0;
  const { findMany } = store.db.usage_logs;
  store.db.usage_logs.findMany = (args) => { looks += 1; return findMany(args); };
  assert.deepEqual(await several(5, 'signup/code', next), times(5, 503));
  assert.equal(looks, 0, 'known for a minute, without a question to the database');
  older(0.02);
  assert.deepEqual([(await ask('signup/code', ...next())).statusCode, looks], [503, 1], 'then it is looked up again');

  older(2);
  assert.deepEqual(await several(EMAIL_LIMITS.hour, 'signup/code', next), times(EMAIL_LIMITS.hour, 200));
  older(2);
  await cleanUpRoute();
  assert.deepEqual([counts().filter(({ action }) => action.startsWith('send')).length, emails().length], [0, 40], 'the emails stay counted when the rows about people are gone');
  assert.deepEqual(await several(11, 'signup/code', next), [...times(10, 200), 503], '50 in a day');
  assert.ok(logged.includes('The sign-up sent 10 emails in an hour and 50 in a day: no more for now'));
  older(20.5);
  assert.equal((await ask('signup/code', ...next())).statusCode, 200, 'a day after the first ones');
});

test('an email that surely was not sent is not counted for everybody; the app\'s other emails never are', async () => {
  for (let i = 0; i < 60; i += 1) rows().push({ ...row(0, 'resend'), action: 'send_calendar_invites', success: true });
  assert.equal((await ask('signup/code', 'sam@two.test')).statusCode, 200);
  mail = { statusCode: 422, name: 'validation_error', message: 'Their words about sam@two.test' };
  assert.equal((await ask('signup/code', 'sam@two.test')).statusCode, 400);
  const own = emails().filter(({ action }) => action === 'signup_code');
  assert.deepEqual(own.map(({ success, inputSize, estimatedCostUsd, errorCode = null }) => [success, inputSize, estimatedCostUsd, errorCode]), [[true, 1, 0.001, null], [false, 0, 0, '422 validation_error']]);
  assert.equal(counts().length, 4, 'but it counts for the address and the caller');
  for (let i = 0; i < 60; i += 1) rows().push({ ...row(0, 'resend'), action: 'signup_code', success: false });
  mail = { id: 'mail-2' };
  assert.equal((await ask('signup/code', 'sam@two.test')).statusCode, 200);
});

test('who is refused anyway never reaches the counting', async () => {
  const no = async () => { throw new Error('no question'); };
  store.db.$transaction = no;
  store.db.usage_logs.groupBy = no;
  assert.equal((await ask('signup/code', 'no address')).statusCode, 400);
  assert.equal((await ask('signup/code', 'Win<sam@two.test>')).statusCode, 400);
  assert.equal((await ask('signup/confirm', 'sam@two.test', { headers: { cookie: '' } })).body.reason, 'old');
  globalThis.pauseSignups(true);
  assert.deepEqual([(await ask('signup/code', 'pat@two.test')).statusCode, (await ask('signup/confirm', 'pat@two.test')).statusCode], [503, 503]);
  assert.deepEqual(logged, []);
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
  const actions = counts().map(({ action }) => action);
  assert.deepEqual(actions.map((action) => action.replace(/[A-Za-z0-9_-]{43}$/, '#')), ['send:address:#', 'send:caller:#', 'try:address:#', 'try:address-network:#', 'try:caller:#']);
  assert.equal(new Set(actions.map((action) => action.split(':')[2])).size, 5, 'no two are alike');
  for (const { id, provider, action, createdAt, success, ...rest } of counts()) {
    assert.deepEqual([typeof id, provider, success, createdAt instanceof Date], ['number', 'signup-limit', true, true]);
    assert.ok(Object.values(rest).every((value) => value === null), JSON.stringify(rest));
  }
  // Only its own rows count
  for (let i = 0; i < 50; i += 1) rows().push({ ...row(0, 'gemini'), action: actions[0] });
  assert.equal(await count('send', 'sam@two.test', '192.0.2.77'), 'counted');
  store.tables.usage_logs = rows().filter(({ provider }) => provider !== 'gemini').slice(0, 6);
  // Without the key nobody can work it out: with another one it is something else
  process.env.WORKOS_COOKIE_PASSWORD = 'another-'.repeat(10);
  await countOnce(store.db, 'send', { email: 'sam@two.test', req: from('192.0.2.77') });
  assert.ok(!actions.includes(counts().at(-1).action));
  for (const name of ['WORKOS_COOKIE_PASSWORD', 'WORKOS_API_KEY']) process.env[name] = '';
  assert.equal(await count('send', 'sam@two.test', '192.0.2.77'), 'unavailable', 'and without any it is not counted');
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

const row = (age, provider = 'signup-limit', action = 'send:address:x') => ({ id: rows().length + 1, provider, action, createdAt: new Date(Date.now() - age) });
async function cleanUpRoute(method = 'POST') {
  const { default: route } = await import('../../src/pages/api/signup/clean-up.js');
  const res = Object.assign(makeRes(), { end() { return this; } });
  await route[method]({ method, headers: {}, query: {}, body: {}, cookies: {}, auth: null }, res);
  return res;
}

test('the clean-up deletes its own rows that no limit needs any more, and nothing else', async () => {
  assert.ok(LIMIT_ROWS_KEPT > LIMIT_WINDOW && TRIES_ROWS_KEPT > TRIES_WINDOW, 'never one that still counts');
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

test('the clean-up leaves the tries of an address for as long as they count, and only those', async () => {
  const kinds = ['try:address:x', 'try:address-network:x', 'try:caller:x', 'try:network:x', 'send:address:x', 'send:caller:x', 'send:network:x'];
  const left = async (age) => { store.tables.usage_logs = []; for (const kind of kinds) rows().push(row(age, 'signup-limit', kind)); await cleanUpRoute(); return rows().map(({ action }) => action); };
  assert.deepEqual(await left(LIMIT_ROWS_KEPT - 1000), kinds);
  assert.deepEqual(await left(LIMIT_ROWS_KEPT + 1000), kinds.slice(0, 2));
  assert.deepEqual(await left(TRIES_ROWS_KEPT - 1000), kinds.slice(0, 2));
  assert.deepEqual(await left(TRIES_ROWS_KEPT + 1000), []);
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
  assert.deepEqual(rows().map(({ createdAt }) => Date.now() - createdAt < HOUR), [true, true, true]);
});

test('the host runs the clean-up every eight hours, and its file sets nothing else', async () => {
  // The host ignores a main word it doesn't know, so a slip here would mean that it never runs
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')), {
    buildCommand: 'bash scripts/vercel-build.sh', // migrations, then the build (docs/operations.md)
    regions: ['cle1'], // the functions run next to the database (docs/hosting.md)
    schedules: { 'signup-limits': { schedule: '17 */8 * * *', path: '/api/signup/clean-up' } },
    git: { deploymentEnabled: { main: true, '**': false } }, // only main deploys (docs/operations.md)
  });
  const { default: route } = await import('../../src/pages/api/signup/clean-up.js');
  assert.equal(typeof route.POST, 'function', 'which is how it is called');
  assert.ok(TRIES_ROWS_KEPT > LIMIT_ROWS_KEPT && TRIES_ROWS_KEPT + 2 * 8 * HOUR + 15 * 60 * 1000 < 24 * HOUR, 'within a day, also when one run is left out');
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
