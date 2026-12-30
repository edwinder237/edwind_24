// Run with: node --test tests/unit/signInState.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATE_MAX_AGE_SECONDS,
  stateCookieName,
  createSignInState,
  isSignInState,
  buildStateCookie,
  buildClearStateCookie,
  readStateCookie,
  checkSignInReturn,
  describeSignInReturn
} from '../../src/lib/auth/signInState.js';

const DEV = { env: { NODE_ENV: 'development' } };
const PROD = { env: { NODE_ENV: 'production' } };

test('each state is new, long and of a fixed shape', () => {
  const states = new Set(Array.from({ length: 500 }, () => createSignInState()));
  assert.equal(states.size, 500);
  for (const state of states) {
    assert.match(state, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(isSignInState(state), true);
  }

  const retry = createSignInState({ retry: true });
  assert.match(retry, /^[A-Za-z0-9_-]{43}\.r$/);
  assert.equal(isSignInState(retry), true);
});

test('values that are not states are recognised as such', () => {
  for (const value of [undefined, null, '', 'short', 'x'.repeat(43) + '.x', 'x'.repeat(44), `${'x'.repeat(43)}.r.r`, 'a b'.repeat(15), 42, {}, ['x'.repeat(43)], `${'x'.repeat(42)};`]) {
    assert.equal(isSignInState(value), false, JSON.stringify(value)?.slice(0, 30));
  }
});

test('the cookie is HttpOnly, ten minutes, same-site Lax, and host-bound in production', () => {
  const state = createSignInState();

  assert.equal(stateCookieName(DEV.env), 'edbahn_signin_state');
  assert.equal(buildStateCookie(state, DEV), `edbahn_signin_state=${state}; HttpOnly; Path=/; Max-Age=${STATE_MAX_AGE_SECONDS}; SameSite=Lax`);

  assert.equal(stateCookieName(PROD.env), '__Host-edbahn_signin_state');
  assert.equal(buildStateCookie(state, PROD), `__Host-edbahn_signin_state=${state}; HttpOnly; Path=/; Max-Age=${STATE_MAX_AGE_SECONDS}; SameSite=Lax; Secure`);

  assert.equal(buildClearStateCookie(PROD), '__Host-edbahn_signin_state=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure');
  assert.throws(() => buildStateCookie('not-a-state', DEV), /valid state/);
});

test('the cookie is read back only when exactly one well-formed value is present', () => {
  const state = createSignInState();
  const other = createSignInState();

  assert.equal(readStateCookie(`a=b; edbahn_signin_state=${state}; c=d`, DEV), state);
  assert.equal(readStateCookie(` edbahn_signin_state = ${state} `, DEV), state);
  assert.equal(readStateCookie([`a=b`, `edbahn_signin_state=${state}`], DEV), state);
  assert.equal(readStateCookie(`edbahn_signin_state=${state}; edbahn_signin_state=${state}`, DEV), state);

  // Two different values, a malformed one, another name, or nothing at all: no state.
  assert.equal(readStateCookie(`edbahn_signin_state=${state}; edbahn_signin_state=${other}`, DEV), null);
  assert.equal(readStateCookie('edbahn_signin_state=tampered', DEV), null);
  assert.equal(readStateCookie(`Edbahn_Signin_State=${state}`, DEV), null);
  assert.equal(readStateCookie(`xedbahn_signin_state=${state}`, DEV), null);
  assert.equal(readStateCookie('', DEV), null);
  assert.equal(readStateCookie(undefined, DEV), null);

  // In production only the host-bound name counts.
  assert.equal(readStateCookie(`edbahn_signin_state=${state}`, PROD), null);
  assert.equal(readStateCookie(`__Host-edbahn_signin_state=${state}`, PROD), state);
});

test('only a cookie with exactly our name counts, whatever a wider trim would make of it', () => {
  const planted = createSignInState();
  const real = createSignInState();
  const name = '__Host-edbahn_signin_state';

  // Characters a general-purpose trim removes but a Cookie header does not treat as padding.
  // A name carrying one of them is a different cookie, which browsers do not hold to the __Host- rules.
  const lookalikes = ['\u00a0', '\ufeff', '\u2003', '\u3000', '\u2028', '\u2029', '\u1680', '\u000b', '\u000c', '\r', '\n'];
  for (const character of lookalikes) {
    const code = character.codePointAt(0).toString(16);
    assert.equal(readStateCookie(`${character}${name}=${planted}`, PROD), null, `before the name: U+${code}`);
    assert.equal(readStateCookie(`${name}${character}=${planted}`, PROD), null, `after the name: U+${code}`);
    assert.equal(readStateCookie(`a=b; ${character}${name}=${planted}; c=d`, PROD), null, `among other cookies: U+${code}`);
    assert.equal(readStateCookie(`${name}=${character}${planted}`, PROD), null, `before the value: U+${code}`);
    assert.equal(readStateCookie(`${name}=${planted}${character}`, PROD), null, `after the value: U+${code}`);

    // Next to the real cookie the lookalike is simply ignored, in either order.
    assert.equal(readStateCookie(`${character}${name}=${planted}; ${name}=${real}`, PROD), real, `lookalike first: U+${code}`);
    assert.equal(readStateCookie(`${name}=${real}; ${character}${name}=${planted}`, PROD), real, `lookalike last: U+${code}`);
  }

  // Space and tab are the padding a Cookie header allows, and are still set aside.
  assert.equal(readStateCookie(`a=b;  \t${name}=${real}\t ; c=d`, PROD), real);
  assert.equal(readStateCookie(`\t ${name} \t=\t ${real}`, PROD), real);

  // A lookalike can never complete a sign-in: with only it present, the return has no cookie to match.
  const cookieState = readStateCookie(`\u00a0${name}=${planted}`, PROD);
  assert.equal(checkSignInReturn({ cookieState, queryState: planted }), 'retry');
});

test('a return that matches the cookie completes the sign-in', () => {
  const state = createSignInState();
  assert.equal(checkSignInReturn({ cookieState: state, queryState: state }), 'match');

  const retry = createSignInState({ retry: true });
  assert.equal(checkSignInReturn({ cookieState: retry, queryState: retry }), 'match');
});

test('a first return that does not match starts one fresh sign-in', () => {
  const mine = createSignInState();
  const theirs = createSignInState();

  const cases = [
    { cookieState: null, queryState: undefined }, // the provider started it: no state of ours anywhere
    { cookieState: null, queryState: theirs }, // a link carrying someone else's state, no cookie here
    { cookieState: mine, queryState: theirs }, // a link carrying someone else's state, our own sign-in in progress
    { cookieState: mine, queryState: undefined },
    { cookieState: mine, queryState: '' },
    { cookieState: mine, queryState: [mine] }, // state given twice in the address
    { cookieState: mine, queryState: `${mine}x` },
    { cookieState: mine, queryState: mine.slice(0, -1) },
    { cookieState: 'tampered', queryState: 'tampered' }, // equal, but not states made here
    {}
  ];

  for (const input of cases) {
    assert.equal(checkSignInReturn(input), 'retry', JSON.stringify(input).slice(0, 80));
  }
  assert.equal(checkSignInReturn(), 'retry');
});

test('a second attempt that still does not match stops', () => {
  const retry = createSignInState({ retry: true });
  const otherRetry = createSignInState({ retry: true });

  assert.equal(checkSignInReturn({ cookieState: null, queryState: retry }), 'stop');
  assert.equal(checkSignInReturn({ cookieState: otherRetry, queryState: retry }), 'stop');
  assert.equal(checkSignInReturn({ cookieState: createSignInState(), queryState: retry }), 'stop');
  // A made-up marker can only ever stop a sign-in, never complete one.
  assert.equal(checkSignInReturn({ cookieState: null, queryState: 'anything.r' }), 'stop');
});

test('once the cookie carries the second-attempt mark, a return that does not match stops', () => {
  const marked = createSignInState({ retry: true });
  const unmarked = createSignInState();

  // The mark in the cookie alone is enough, whatever the address carries.
  const cases = [
    { cookieState: marked, queryState: undefined }, // sent back without any state
    { cookieState: marked, queryState: '' },
    { cookieState: marked, queryState: null },
    { cookieState: marked, queryState: unmarked }, // sent back with some other state
    { cookieState: marked, queryState: [marked] }, // state given twice in the address
    { cookieState: marked, queryState: 'not-a-state' },
    { cookieState: marked, queryState: marked.slice(0, -2) } // the same value without its mark
  ];
  for (const input of cases) {
    assert.equal(checkSignInReturn(input), 'stop', JSON.stringify(input).slice(0, 80));
  }

  // The match is still checked first: the marked state coming back as sent completes the sign-in.
  assert.equal(checkSignInReturn({ cookieState: marked, queryState: marked }), 'match');

  // Without the mark in the cookie or in the address, a first miss still gets its one fresh sign-in.
  assert.equal(checkSignInReturn({ cookieState: unmarked, queryState: undefined }), 'retry');
  assert.equal(checkSignInReturn({ cookieState: null, queryState: undefined }), 'retry');

  // A cookie value that only ends like the mark but is not a state made here does not count as one.
  assert.equal(checkSignInReturn({ cookieState: 'anything.r', queryState: undefined }), 'retry');
});

test('following the decisions, a sign-in takes at most one extra hop', () => {
  // The provider starts a sign-in by itself: no cookie, no state.
  let decision = checkSignInReturn({ cookieState: null, queryState: undefined });
  assert.equal(decision, 'retry');

  // We start again with a marked state; the provider returns it, and the cookie holds it.
  const second = createSignInState({ retry: true });
  decision = checkSignInReturn({ cookieState: second, queryState: second });
  assert.equal(decision, 'match');

  // If the browser kept no cookie, the marked state arrives alone: stop, never a third attempt.
  decision = checkSignInReturn({ cookieState: null, queryState: second });
  assert.equal(decision, 'stop');

  // If instead the return comes back without any state, the cookie's mark stops it: never a third attempt.
  decision = checkSignInReturn({ cookieState: second, queryState: undefined });
  assert.equal(decision, 'stop');
});

test('someone who starts on one address and returns on another takes one extra hop and gets in', () => {
  // The state cookie was set on the first address, so the second address sees the state but no cookie.
  const startedElsewhere = createSignInState();
  assert.equal(checkSignInReturn({ cookieState: null, queryState: startedElsewhere }), 'retry');

  // The fresh sign-in is started on the address they returned to, where the cookie now lives.
  const second = createSignInState({ retry: true });
  assert.equal(checkSignInReturn({ cookieState: second, queryState: second }), 'match');
});

test('two tabs: the tab whose state was replaced takes one extra hop and gets in', () => {
  const firstTab = createSignInState();
  const secondTab = createSignInState(); // started later: the one cookie now holds this

  assert.equal(checkSignInReturn({ cookieState: secondTab, queryState: firstTab }), 'retry');
  assert.equal(checkSignInReturn({ cookieState: secondTab, queryState: secondTab }), 'match');

  const again = createSignInState({ retry: true });
  assert.equal(checkSignInReturn({ cookieState: again, queryState: again }), 'match');
});

test('the reason written to the log names the situation and never a value', () => {
  const mine = createSignInState();
  const theirs = createSignInState();

  assert.equal(describeSignInReturn({ cookieState: null, queryState: undefined }), 'no state and no cookie');
  assert.equal(describeSignInReturn({ cookieState: mine, queryState: undefined }), 'no state');
  assert.equal(describeSignInReturn({ cookieState: mine, queryState: '' }), 'no state');
  assert.equal(describeSignInReturn({ cookieState: null, queryState: theirs }), 'no cookie');
  assert.equal(describeSignInReturn({ cookieState: mine, queryState: theirs }), 'different state');
  assert.equal(describeSignInReturn({ cookieState: mine, queryState: 'made-up.r' }), 'state not made here');
  assert.equal(describeSignInReturn({ cookieState: mine, queryState: [mine, theirs] }), 'state not made here');
  assert.equal(describeSignInReturn(), 'no state and no cookie');

  const allowed = new Set(['no state and no cookie', 'no cookie', 'no state', 'state not made here', 'different state']);
  for (const input of [{ cookieState: mine, queryState: theirs }, { cookieState: 'x', queryState: '<script>' }, { cookieState: null, queryState: `${theirs}\nforged log line` }]) {
    assert.ok(allowed.has(describeSignInReturn(input)));
  }
});
